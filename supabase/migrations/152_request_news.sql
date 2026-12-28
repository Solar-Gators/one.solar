select public.migration_begin(152);

-- =============================================================================
-- 152: your request was approved, your request was ordered
-- =============================================================================
--
--   1. Inbox -> Updates tells the requester when their request is approved and when it's ordered (113 told them when it was
--      rejected, cancelled or arrived; Help already promised these two). Still one row per person and request: "ordered"
--      takes the place of "approved". Never whoever did it, never for an import, and nothing about earlier requests. An
--      approval or order that is undone goes away if it wasn't read yet, and says it was put back if it was. Each can be
--      turned off in My account (the Inbox column).
--   2. A change that blocks an item says so: "marked BAT-12 blocked: waiting for cells", not "changed Blocked, Blocked
--      Reason on BAT-12". The item's history says it the same way.
-- =============================================================================

-- ---- 1. approved and ordered ------------------------------------------------------------------------------------

/**
 * 113, 149 and 152: 'order' notices: title is the status they tell about ('Back' once it was undone), body the reason, or where it is.
 * What somebody paid for already is Received once it's approved (149): it never "arrived", so its title is Approved.
 */
create or replace function public.os_notice_request()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_was_paid constant boolean := new.already_paid and new.status = 'Received';
  v_event text := case
    when v_was_paid then case when old.status in ('Draft', 'Submitted', 'Changes Requested') then 'approved' end   -- null: put back
    when new.status = 'Rejected' then 'rejected' when new.status = 'Cancelled' then 'cancelled' when new.status = 'Received' then 'received'
    -- only on the way forward: undoing "ordered", or putting a cancelled one back, isn't a new approval
    when new.status = 'Approved' and old.status in ('Draft', 'Submitted', 'Changes Requested') then 'approved'
    when new.status = 'Ordered' and old.status in ('Draft', 'Submitted', 'Changes Requested', 'Approved') then 'ordered' end;
  v_said  constant text := case when v_was_paid then 'Approved' else new.status end;
  v_body  text;
begin
  if v_event is null then   -- put back
    -- sent back for changes: "Waiting on you" says so already
    delete from os_notices where kind = 'order' and ref_id = new.id and (read_at is null or user_id = auth.uid() or new.status = 'Changes Requested');
    update os_notices set title = 'Back', body = '', actor_name = coalesce(my_display_name(), ''), created_at = now(), read_at = null
    where kind = 'order' and ref_id = new.id;
    return null;
  end if;
  v_body := case v_said
    when 'Approved' then (select comment from approvals where request_id = new.id and decision = 'approve' order by created_at desc limit 1)
    when 'Rejected' then (select comment from approvals where request_id = new.id and decision = 'reject' order by created_at desc limit 1)
    when 'Cancelled' then (select note from request_events where request_id = new.id and kind = 'cancelled' order by id desc limit 1)
    when 'Received' then (select received_notes from order_information where request_id = new.id) end;
  insert into os_notices (user_id, kind, ref_id, actor_name, title, body)
  select u, 'order', new.id, coalesce(my_display_name(), ''), v_said, left(os_plain_text(coalesce(v_body, '')), 300) from (
    select p.id as u from (
      select new.created_by as id, v_event as ev
      union all
      select user_id, 'request_update' from request_watchers
      where v_event in ('rejected', 'cancelled', 'received') and request_id = new.id and user_id is distinct from new.created_by) t
    join profiles p on p.id = t.id
    where (p.notify_events -> t.ev -> 'inbox') is distinct from 'false'::jsonb
    union
    select o.id from (
      select distinct coalesce(i.owner_id, j.lead_id) as id, i.project_id
      from pm_refs f join pm_items i on i.id = f.item_id join pm_projects j on j.id = i.project_id
      where v_event in ('rejected', 'cancelled') and f.kind = 'order' and f.ref_id = new.id
        and i.archived_at is null and i.category <> 'done' and j.archived_at is null) o
    where 'view' = any(pmx_caps_for(o.project_id, o.id))
      and (select notify -> 'dependency' -> 'inapp' from pm_prefs where user_id = o.id) is distinct from 'false'::jsonb) x
  where u is distinct from auth.uid() and is_member(u)
  on conflict (user_id, kind, ref_id) do update
    set created_at = now(), read_at = null, actor_name = excluded.actor_name, title = excluded.title, body = excluded.body;
  return null;
end;
$$;
drop trigger if exists os_notice_request on public.requests;
create trigger os_notice_request after update of status on public.requests for each row
  when (old.status is distinct from new.status
    and (old.status in ('Approved', 'Ordered', 'Rejected', 'Cancelled', 'Received') or new.status in ('Approved', 'Ordered', 'Rejected', 'Cancelled', 'Received')))
  execute function public.os_notice_request();

/**
 * 113's lines about orders and sponsors, which 118, 134, 149 and 150 add theirs to (this one keeps its name and place under them).
 * New: "was approved" stays while something somebody paid for already is waiting to be paid back.
 */
create or replace function public.my_notice_updates_113()
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  me     uuid := auth.uid();
  v_rows jsonb := '[]';
  part   jsonb;
begin
  if me is null then return v_rows; end if;
  begin
    with mine as (
      select s.id, s.title as what, s.actor_name, s.created_at, s.read_at, r.request_number as num, r.title as name, coalesce(r.created_by = me, false) as own, w.n, w.key,
             case s.title when 'Received' then 'has arrived' when 'Back' then 'was put back: it''s ' || r.status else 'was ' || lower(s.title) end as did,
             nullif(concat_ws(': ', nullif(s.actor_name, ''), nullif(s.body, '')), '') as why,
             case when w.n between 1 and 3 then w.keys || case when w.n = 1 then ' is' else ' are' end || ' waiting on it'
                  when w.n > 3 then w.n || ' of your items are waiting on it' end as waits
      from (select * from os_notices where user_id = me and kind = 'order' order by read_at is null desc, created_at desc limit 300) s
      -- only while it's still true
      join requests r on r.id = s.ref_id and (r.status = s.title or (s.title = 'Approved' and r.already_paid and r.status = 'Received') or (s.title = 'Back' and r.status not in ('Draft', 'Rejected', 'Cancelled', 'Received')))
      left join lateral (
        select count(*)::int as n, min(i.key) as key, string_agg(i.key, ', ' order by i.key) as keys
        from pm_refs f join pm_items i on i.id = f.item_id join pm_projects p on p.id = i.project_id
        where s.title in ('Rejected', 'Cancelled') and f.kind = 'order' and f.ref_id = r.id and coalesce(i.owner_id, p.lead_id) = me
          and i.archived_at is null and i.category <> 'done' and p.archived_at is null) w on true),
    lines as (
      select min(id) as id, count(*)::int as n, max(what) as what, max(actor_name) as actor_name, created_at as at, bool_or(read_at is null) as unread,
             bool_or(own) as own, max(num) as num, max(did) as did, max(name) as name, max(why) as why, max(waits) as waits, max(key) as key, max(mine.n) as waiting,
             jsonb_agg(jsonb_build_object('title', concat_ws(' · ', num, nullif(name, ''), waits), 'href', 'orders/#/requests/' || num) order by num) as list
      from mine group by mine.what, mine.actor_name, created_at)
    select coalesce(jsonb_agg(x), '[]') into part from (
      select 's' || id as id, case when n = 1 and not own and waiting > 0 then 'projects' else 'orders' end as app,
             case when n > 1 then 'orders' when not own and waiting > 0 then 'item' else 'request' end as kind,
             case when n > 1 then n || case what when 'Received' then ' orders have arrived' when 'Back' then ' orders were put back' else ' orders were ' || lower(what) end
                  when own then case what when 'Received' then 'Your order ' else 'Your request ' end || num || ' ' || did
                  when waiting > 0 then 'This part isn''t coming: ' || num || ' ' || did
                  else num || ' ' || did end as title,
             case when n > 1 then coalesce(why, '') else concat_ws(' · ', nullif(name, ''), why, waits) end as note,
             case when n > 1 then 'orders/#/requests' when not own and waiting = 1 then 'projects/#/projects/item/' || key else 'orders/#/requests/' || num end as href,
             at, unread, case when n > 1 then list end as list
      from lines order by unread desc, at desc limit 100) x;
    v_rows := v_rows || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  begin
    select coalesce(jsonb_agg(x), '[]') into part from (
      select 's' || s.id as id, 'sponsors' as app, 'follow_up' as kind, 'You''re now the lead for ' || c.name as title,
             concat_ws(' · ', case when s.actor_name <> '' then s.actor_name || ' asked you to reach out to them' end,
                       'follow up by ' || to_char(c.follow_up, 'Mon FMDD')) as note,
             'sponsors/#/sponsors/' || c.id as href, s.created_at as at, s.read_at is null as unread
      from os_notices s join sponsor_cards c on c.id = s.ref_id and c.owner_id = me
      where s.user_id = me and s.kind = 'sponsor_lead' order by s.read_at is null desc, s.created_at desc limit 50) x;
    v_rows := v_rows || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  return v_rows;
end;
$$;

-- ---- 2. blocked, in words ---------------------------------------------------------------------------------------

/** What a change did, after a name: "marked BAT-12 blocked: waiting for cells", "changed Due Date on BAT-12". p_key null: in the item's own history. */
create or replace function public.pmx_change_says(p_item pm_items, p_keys text[], p_key text)
returns text language sql stable set search_path = public, pg_temp
as $$
  select case when 'blocked' = any(p_keys) then
      'marked ' || coalesce(p_key, 'it') || case when p_item.blocked then ' blocked' else ' not blocked any more' end
        || case when cardinality(r.rest) > 0 then ', and changed ' || pmx_field_names(p_item.project_id, r.rest) else '' end
        || case when p_item.blocked and p_item.blocked_reason <> '' then ': ' || rtrim(p_item.blocked_reason, '. ') else '' end
    else 'changed ' || replace(pmx_field_names(p_item.project_id, p_keys), 'Blocked Reason', 'why it''s blocked') || coalesce(' on ' || p_key, '') end
  from (select array_remove(array_remove(p_keys, 'blocked'), 'blocked_reason') as rest) r;
$$;

/** 074, and 152: says what changed with pmx_change_says(). */
create or replace function public.pmx_update(p_id uuid, p_version int, p jsonb, p_internal boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o         pm_items;
  n         pm_items;
  v_patch   jsonb := pmx_patch(p);
  v_changes jsonb := '{}';
  v_keys    text[];
  v_type    pm_types;
  v_st      pm_statuses;
  v_before  text[];
  v_miss    text[];
  v_req     text[];
  k         text;
  v_says    text;
  v_people  boolean := false;
  v_quiet   boolean := coalesce(current_setting('pm.quiet', true), '') = '1';
begin
  select * into o from pm_items where id = p_id for update;
  if o.id is null then raise exception 'That item doesn''t exist.'; end if;
  if not p_internal then
    perform pmx_need(o.project_id, 'view');
    if not pmx_may_edit(o) then
      -- planners may still set dates, sprint and order
      if pmx_can(o.project_id, 'plan') and not exists (select 1 from jsonb_object_keys(p) x where x not in ('start_date', 'due_date', 'sprint_id', 'rank', 'parent_id')) then null;
      else perform pmx_need(o.project_id, 'edit');
      end if;
    end if;
  end if;
  if o.archived_at is not null then raise exception '% is archived. Restore it to change it.', o.key; end if;
  if p_version is not null and p_version <> o.version then
    raise exception '% was changed by someone else while you had it open. Reload to see their changes, then make yours again.', o.key using errcode = 'OS409';
  end if;

  n := jsonb_populate_record(o, v_patch);
  if not p_internal then
    if n.owner_id is distinct from o.owner_id and n.owner_id is distinct from auth.uid() then perform pmx_need(o.project_id, 'assign'); end if;
    if n.sprint_id is distinct from o.sprint_id then perform pmx_need(o.project_id, 'plan'); end if;
  end if;
  if p ? 'type_id' and pmx_uuid(p ->> 'type_id') <> o.type_id then
    select * into v_type from pm_types where id = pmx_uuid(p ->> 'type_id') and project_id = o.project_id and archived_at is null;
    if v_type.id is null then raise exception 'Pick one of this project''s work-item types.'; end if;
    n.type_id := v_type.id;
    if not exists (select 1 from pm_statuses where id = o.status_id and workflow_id = v_type.workflow_id) then
      select * into v_st from pm_statuses where id = pmx_uuid(p ->> 'status_id') and workflow_id = v_type.workflow_id;
      if v_st.id is null then
        raise exception '% items use another workflow. Pick the status it should have there.', v_type.name using errcode = 'OS428', detail = '["status_id"]';
      end if;
      n.status_id := v_st.id;
      n.category := v_st.category;
      update pm_approvals set status = 'cancelled', note = 'The item''s type changed.', decided_at = now() where item_id = o.id and status = 'pending';
    end if;
    -- values of fields the new type doesn't use are kept in the history, not on the item
    n.custom := coalesce((select jsonb_object_agg(e.key, e.value) from jsonb_each(o.custom) e join pm_fields f on f.project_id = o.project_id and f.key = e.key
      where cardinality(f.type_ids) = 0 or v_type.id = any(f.type_ids)), '{}');
  end if;
  n := pmx_check_item(n, o);
  if p ? 'custom' then n.custom := pmx_clean_custom(o.project_id, n.type_id, p -> 'custom', n.custom); end if;

  -- a required field can't be emptied (one that was already empty doesn't block unrelated edits)
  v_req := pmx_required(o.project_id, n.type_id, 'edit', null);
  v_before := pmx_missing(o, v_req);
  select coalesce(array_agg(x), '{}') into v_miss from unnest(pmx_missing(n, v_req)) x where not (x = any(v_before));
  if cardinality(v_miss) > 0 and not p_internal then
    raise exception '% can''t be left empty.', pmx_field_names(o.project_id, v_miss) using errcode = 'OS428', detail = to_jsonb(v_miss)::text;
  end if;

  foreach k in array array['title', 'description', 'priority', 'owner_id', 'division_id', 'subsystem_id', 'vehicle', 'start_date', 'due_date', 'estimate_hours',
                           'progress', 'actual_start', 'blocked', 'blocked_reason', 'acceptance', 'labels', 'sprint_id', 'parent_id', 'type_id', 'status_id', 'program_id'] loop
    if (to_jsonb(o) -> k) is distinct from (to_jsonb(n) -> k) then
      v_changes := v_changes || jsonb_build_object(k, case when k in ('description', 'acceptance') then '[true]'::jsonb else jsonb_build_array(to_jsonb(o) -> k, to_jsonb(n) -> k) end);
    end if;
  end loop;
  select v_changes || coalesce(jsonb_object_agg('cf.' || kk, jsonb_build_array(o.custom -> kk, n.custom -> kk)), '{}') into v_changes
  from (select jsonb_object_keys(o.custom || n.custom) as kk) x where (o.custom -> kk) is distinct from (n.custom -> kk);

  if p ? 'collaborators' then
    delete from pm_people where item_id = o.id and kind = 'collab' and not (user_id = any(pmx_uuids(p -> 'collaborators')));
    if found then v_people := true; end if;
    insert into pm_people (item_id, user_id, kind, project_id) select o.id, x, 'collab', o.project_id from unnest(pmx_uuids(p -> 'collaborators')) x where is_member(x)
    on conflict do nothing;
    if found then v_people := true; end if;
  end if;
  if p ? 'watchers' then
    delete from pm_people where item_id = o.id and kind = 'watch' and not (user_id = any(pmx_uuids(p -> 'watchers')));
    insert into pm_people (item_id, user_id, kind, project_id) select o.id, x, 'watch', o.project_id from unnest(pmx_uuids(p -> 'watchers')) x where is_member(x)
    on conflict do nothing;
  end if;
  if v_people then v_changes := v_changes || jsonb_build_object('collaborators', '[true]'::jsonb); end if;

  if v_changes = '{}'::jsonb and n.rank is not distinct from o.rank then return to_jsonb(o); end if;
  update pm_items set title = n.title, description = n.description, priority = n.priority, owner_id = n.owner_id, division_id = n.division_id,
    subsystem_id = n.subsystem_id, vehicle = n.vehicle, start_date = n.start_date, due_date = n.due_date, estimate_hours = n.estimate_hours,
    progress = n.progress, actual_start = n.actual_start, blocked = n.blocked, blocked_reason = n.blocked_reason, acceptance = n.acceptance,
    labels = n.labels, sprint_id = n.sprint_id, parent_id = n.parent_id, rank = n.rank, type_id = n.type_id, status_id = n.status_id, category = n.category, program_id = n.program_id,
    custom = n.custom, version = case when v_changes = '{}'::jsonb then version else version + 1 end,
    updated_at = case when v_changes = '{}'::jsonb then updated_at else now() end
  where id = o.id returning * into n;
  if v_changes = '{}'::jsonb then return to_jsonb(n); end if;   -- only its place in the list moved

  select array_agg(x) into v_keys from jsonb_object_keys(v_changes) x;
  v_says := pmx_change_says(n, v_keys, null);   -- 152
  perform pmx_log(o.project_id, o.id, 'updated', upper(left(v_says, 1)) || substr(v_says, 2), jsonb_build_object('changes', v_changes));
  if n.owner_id is distinct from o.owner_id and n.owner_id is not null then
    perform pmx_notify(array[n.owner_id], 'assigned', o.id, 'Assigned to you: ' || n.title, coalesce(my_display_name(), 'Someone') || ' gave you ' || n.key || ' "' || n.title || '".');
  end if;
  if not v_quiet and v_keys && array['due_date', 'start_date', 'blocked', 'priority', 'title', 'owner_id'] then
    perform pmx_notify(pmx_audience(o.id), 'updated', o.id, 'Changed: ' || n.title,
      coalesce(my_display_name(), 'Someone') || ' ' || pmx_change_says(n, v_keys, n.key) || '.');
  end if;
  if n.owner_id is distinct from o.owner_id then perform pmx_fire('assigned', o.id, '{}'); end if;
  perform pmx_fire('updated', o.id, jsonb_build_object('changed', to_jsonb(v_keys)));
  return to_jsonb(n);
end;
$$;

revoke execute on function public.pmx_change_says(pm_items, text[], text), public.os_notice_request() from public, anon, authenticated;

select public.migration_done(152, '152_request_news.sql');
