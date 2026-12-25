select public.migration_begin(111);

-- 111: a decision counts only for the version of the request the approver was looking at.
--
-- A requester can withdraw a request, change it and submit it again while an approver has it open. review_request
-- only checks that it's still waiting, so a $50 request could be approved at $5,000 without anyone seeing it.
-- Now the page sends the updated_at it read, as in 045. If the request was submitted again, reworded, or moved to
-- another budget line since, the decision is refused with OS409 and what changed (one line each, in DETAIL).
-- Another approver's approval isn't a change to the request, so it never gets in the way ("all of" rules).
--
-- Old pages keep working: review_request is unchanged, and this function calls it.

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
      and kind in ('submitted', 'resubmitted', 'edited', 'budget_line')
      and actor_id is distinct from auth.uid()   -- your own change never counts (as in assert_unchanged)
    order by id
  loop
    v_found := true;
    if v_event.kind = 'edited' then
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

/** review_request, refused if the request changed after the approver's page read it (p_expected_updated_at). */
create or replace function public.review_request_checked(p_id uuid, p_decision text, p_comment text, p_expected_updated_at timestamptz)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r         requests;
  v_changes text[];
begin
  select * into r from requests where id = p_id for update;
  -- Not waiting any more, or not a member: review_request says so in its own words.
  if found and r.status = 'Submitted' and p_expected_updated_at is not null and is_member() then
    v_changes := request_changes_since(p_id, p_expected_updated_at);
    if v_changes is not null then
      raise exception using errcode = 'OS409',
        message = format('%s changed after you opened it, so your decision was not saved. Check the new version, then decide again.', r.request_number),
        detail = array_to_string(v_changes, E'\n');
    end if;
  end if;
  perform review_request(p_id, p_decision, p_comment);
end;
$$;

revoke execute on function public.request_changes_since(uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.review_request_checked(uuid, text, text, timestamptz) from public, anon;
grant execute on function public.review_request_checked(uuid, text, text, timestamptz) to authenticated;

select public.migration_done(111, '111_approve_what_you_see.sql');
