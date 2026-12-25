select public.migration_begin(126);

-- 126: 119 also counts the Treasurer's edit of an approved request.
--
-- An approver has a $50 request open. Someone else approves it, and the Treasurer changes its items to $5,000, which
-- sends it back for approval. 119 didn't look at that kind of change, so the first approver's old page could still
-- approve it without showing the new total.

/** What changed in a request since p_seen_at, in words; null = nothing the approver needs to see again. */
create or replace function public.request_changes_since(p_id uuid, p_seen_at timestamptz)
returns text[]
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_seen  timestamptz := date_trunc('milliseconds', p_seen_at);   -- browsers keep milliseconds
  v_old   jsonb;
  v_was   numeric;
  v_now   numeric := request_total(p_id);
  v_out   text[] := '{}';
  v_event request_events;
  v_found boolean := false;
begin
  for v_event in
    select * from request_events
    where request_id = p_id and date_trunc('milliseconds', created_at) > v_seen
      and kind in ('submitted', 'resubmitted', 'edited', 'items_edited', 'budget_line')
      and actor_id is distinct from auth.uid()   -- your own change never counts (as in assert_unchanged)
    order by id
  loop
    v_found := true;
    if v_event.kind in ('edited', 'items_edited') then   -- 126: the Treasurer's edit (its last line is the old and new total)
      v_out := v_out || v_event.changes;
    elsif v_event.kind = 'budget_line' then
      v_out := array_append(v_out, format('Budget line: %s → %s', coalesce(nullif(v_event.changes[1], ''), '(blank)'),
                                                                 coalesce(nullif(v_event.changes[2], ''), '(blank)')));
    else
      -- Submitted again: compare with the version they had open, however many times it changed in between.
      v_out := '{}';
      select snapshot into v_old from request_events
      where request_id = p_id and snapshot is not null and date_trunc('milliseconds', created_at) <= v_seen
      order by id desc limit 1;
      if v_old is not null then
        v_out := describe_request_changes(v_old, v_event.snapshot, (select value from app_settings where key = 'form'));
        select coalesce(sum(coalesce((i ->> 'quantity')::numeric, 0) * coalesce((i ->> 'unit_price')::numeric, 0)
                            + coalesce((i ->> 'shipping_cost')::numeric, 0)), 0)
          into v_was from jsonb_array_elements(coalesce(v_old -> 'items', '[]')) i;
      end if;
    end if;
  end loop;
  if not v_found then return null; end if;
  if round(v_was, 2) <> round(v_now, 2) then
    v_out := format('Total: %s → %s', fmt_money(v_was), fmt_money(v_now)) || v_out;
  end if;
  if cardinality(v_out) = 0 then v_out := array['It was withdrawn and submitted again.']; end if;
  return v_out;
end;
$$;

revoke execute on function public.request_changes_since(uuid, timestamptz) from public, anon, authenticated;

select public.migration_done(126, '126_approve_treasurer_edits.sql');
