select public.migration_begin(101);

-- =============================================================================
-- 101: counts above lists, one Inbox (Waiting on you / Updates), and Space updates
-- =============================================================================
--
--   1. pm_counts(): how many items each of several filters finds, for the numbers above a List.
--   2. "No owner" also means an owner who left the team.
--   3. my_inbox() is only what's waiting on you (now with approvals you can decide); my_updates() is what changed:
--      Workbench notices and @mentions from every app, kept after you read them. my_updates_read() marks them read.
--   4. pm_space_updates: a Space's "On track / At risk / Off track" with a few words. Everyone who can see the Space
--      reads them; people who manage the Space post them. Older ones are kept.
-- =============================================================================

-- ---- 1. counts --------------------------------------------------------------------------------------------

create or replace function public.pm_counts(p_project uuid, p_filters jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_vis uuid[] := pm_visible();
  r     record;
  n     int;
  out   jsonb := '{}';
begin
  perform pmx_open();
  if jsonb_typeof(p_filters) is distinct from 'object' then return out; end if;
  for r in select key, value from jsonb_each(p_filters) limit 12 loop
    execute format('select count(*) from pm_items i where i.project_id = any($1) and ($2 is null or i.project_id = $2) and i.archived_at is null and %s',
      pmx_where(r.value)) into n using v_vis, p_project;
    out := out || jsonb_build_object(r.key, n);
  end loop;
  return out;
end;
$$;
revoke execute on function public.pm_counts(uuid, jsonb) from public, anon;
grant execute on function public.pm_counts(uuid, jsonb) to authenticated;

-- ---- 2. an owner who left counts as no owner ------------------------------------------------------------------

create or replace function public.pmx_where(c jsonb, p_depth integer DEFAULT 0)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
as $$
declare
  v_parts text[] := '{}';
  v_el    jsonb;
  f       text;
  op      text;
  v       jsonb;
  col     text;
  kind    text;
  k       text;
  s       text;
  lits    text;
  n       numeric;
begin
  if c is null or jsonb_typeof(c) <> 'object' or c = '{}'::jsonb then return 'true'; end if;
  if p_depth > 6 then raise exception 'That filter is nested too deeply.'; end if;
  if c ? 'all' or c ? 'any' then
    v := coalesce(c -> 'all', c -> 'any');
    if jsonb_typeof(v) <> 'array' then return 'true'; end if;
    if jsonb_array_length(v) > 40 then raise exception 'That filter has too many conditions.'; end if;
    for v_el in select * from jsonb_array_elements(v) loop
      v_parts := v_parts || pmx_where(v_el, p_depth + 1);
    end loop;
    if cardinality(v_parts) = 0 then return 'true'; end if;
    return '(' || array_to_string(v_parts, case when c ? 'all' then ' and ' else ' or ' end) || ')';
  end if;
  if c ? 'not' then return '(not ' || pmx_where(c -> 'not', p_depth + 1) || ')'; end if;

  f := coalesce(c ->> 'f', '');
  op := coalesce(c ->> 'op', 'eq');
  v := c -> 'v';
  -- 069: has been in a status (now, or any move to or from it in the item's history), by status name
  if f = 'been_in' then
    if op not in ('eq', 'ne', 'in', 'nin') then raise exception 'Unknown filter operator "%".', left(op, 20); end if;
    if jsonb_typeof(v) <> 'array' then v := jsonb_build_array(v); end if;
    if jsonb_array_length(v) > 200 then raise exception 'That filter has too many values.'; end if;
    select string_agg(format('%L', x), ', ') into lits from jsonb_array_elements_text(v) x where x is not null;
    if lits is null then raise exception 'The filter on "%" needs a value.', f; end if;
    col := format('exists (select 1 from pm_statuses hs where hs.project_id = i.project_id and hs.name in (%s) and (hs.id = i.status_id'
      || ' or exists (select 1 from pm_events he where he.item_id = i.id and he.kind = ''status'''
      || ' and (he.data ->> ''to'' = hs.id::text or he.data ->> ''from'' = hs.id::text))))', lits);
    return case when op in ('ne', 'nin') then '(not ' || col || ')' else col end;
  end if;
  if f in ('project', 'type', 'status', 'owner', 'reporter', 'division', 'subsystem', 'sprint', 'parent') then
    kind := 'uuid'; col := 'i.' || f || '_id';
  elsif f = 'program' then kind := 'uuid'; col := 'i.program_id';   -- 074: the item's own car
  elsif f in ('priority', 'category', 'vehicle', 'key', 'title') then kind := 'text'; col := 'i.' || f;
  elsif f = 'type_name' then kind := 'text'; col := '(select tt.name from pm_types tt where tt.id = i.type_id)';
  elsif f = 'status_name' then kind := 'text'; col := '(select ss.name from pm_statuses ss where ss.id = i.status_id)';
  elsif f = 'parent_status' then kind := 'text';   -- 069
    col := '(select ps.name from pm_items pi join pm_statuses ps on ps.id = pi.status_id where pi.id = i.parent_id)';
  elsif f in ('due', 'start') then kind := 'date'; col := 'i.' || f || '_date';
  elsif f in ('created', 'updated', 'completed') then kind := 'date'; col := '(i.' || f || '_at)::date';
  elsif f = 'progress' then kind := 'num'; col := 'i.progress';
  elsif f = 'estimate' then kind := 'num'; col := 'i.estimate_hours';
  elsif f = 'blocked' then kind := 'bool'; col := 'i.blocked';
  elsif f = 'unassigned' then kind := 'bool'; col := '(i.owner_id is null or not is_member(i.owner_id))';
  elsif f = 'accepted' then kind := 'bool'; col := '(i.accepted_at is not null)';
  elsif f = 'overdue' then kind := 'bool'; col := '(i.due_date < current_date and i.category <> ''done'')';
  elsif f = 'milestone' then kind := 'bool'; col := '(select tt.is_milestone from pm_types tt where tt.id = i.type_id)';
  elsif f = 'open_deps' then kind := 'bool';
    col := 'exists (select 1 from pm_deps dd join pm_items xx on xx.id = dd.from_item where dd.to_item = i.id and xx.category <> ''done'' and xx.archived_at is null)';
  elsif f = 'awaiting' then kind := 'bool'; col := 'exists (select 1 from pm_approvals aa where aa.item_id = i.id and aa.status = ''pending'')';
  elsif f = 'mine' then kind := 'bool';
    col := '(i.owner_id = auth.uid() or exists (select 1 from pm_people pe where pe.item_id = i.id and pe.user_id = auth.uid() and pe.kind = ''collab''))';
  elsif f = 'children_done' then kind := 'bool';   -- 069: every item under it is done (true when there are none)
    col := '(not exists (select 1 from pm_items ci where ci.parent_id = i.id and ci.archived_at is null and ci.category <> ''done''))';
  elsif f = 'worked_on' then kind := 'bool';   -- 069: I changed it (anything in its history) in the last 30 days
    col := 'exists (select 1 from pm_events we where we.item_id = i.id and we.actor_id = auth.uid() and we.created_at > now() - interval ''30 days'')';
  elsif f = 'watching' then kind := 'bool';
    col := 'exists (select 1 from pm_people pe where pe.item_id = i.id and pe.user_id = auth.uid() and pe.kind = ''watch'')';
  elsif f = 'labels' then kind := 'array'; col := 'i.labels';
  elsif f = 'text' then kind := 'search';
  elsif f ~ '^cf\.[a-z][a-z0-9_]{0,39}$' then kind := 'cf'; k := substr(f, 4); col := format('(i.custom ->> %L)', k);
  else raise exception 'Unknown filter field "%".', left(f, 40);
  end if;

  if op not in ('eq', 'ne', 'in', 'nin', 'lt', 'lte', 'gt', 'gte', 'contains', 'empty', 'notempty', 'is', 'within', 'past', 'last') then
    raise exception 'Unknown filter operator "%".', left(op, 20);
  end if;
  s := case when jsonb_typeof(v) in ('string', 'number', 'boolean') then v #>> '{}' else null end;

  if kind = 'bool' then
    return case when s = 'false' or op = 'ne' then '(not coalesce(' || col || ', false))' else 'coalesce(' || col || ', false)' end;
  end if;
  if kind = 'search' then
    if coalesce(s, '') = '' then return 'true'; end if;
    s := '%' || replace(replace(replace(left(s, 100), '\', '\\'), '%', '\%'), '_', '\_') || '%';
    return format('(i.title ilike %L or i.key ilike %L or i.description ilike %L)', s, s, s);
  end if;
  if op in ('empty', 'notempty') then
    col := case kind when 'text' then format('(coalesce(%s, '''') = '''')', col) when 'array' then format('(cardinality(%s) = 0)', col)
                     when 'cf' then format('(coalesce(%s, '''') in ('''', ''[]''))', col) else format('(%s is null)', col) end;
    return case when op = 'empty' then col else '(not ' || col || ')' end;
  end if;

  if kind = 'date' and op in ('within', 'past', 'last') then
    n := coalesce(pmx_num(s), 0)::int;
    return case op when 'within' then format('(%s between current_date and current_date + %s)', col, n)
                   when 'past' then format('(%s < current_date - %s)', col, n)
                   else format('(%s between current_date - %s and current_date)', col, n) end;
  end if;

  -- a list of values
  if op in ('in', 'nin') or (kind = 'array' and jsonb_typeof(v) = 'array') then
    if jsonb_typeof(v) <> 'array' then v := jsonb_build_array(v); end if;
    if jsonb_array_length(v) > 200 then raise exception 'That filter has too many values.'; end if;
    select string_agg(case when kind = 'uuid' then case when x = 'me' then 'auth.uid()' else format('%L::uuid', pmx_uuid(x)) end else format('%L', x) end, ', ')
      into lits from jsonb_array_elements_text(v) x;
    if lits is null then return case when op = 'nin' then 'true' else 'false' end; end if;
    if kind = 'array' then
      return case when op = 'nin' then format('(not %s && array[%s]::text[])', col, lits) else format('(%s && array[%s]::text[])', col, lits) end;
    elsif kind = 'cf' then
      return case when op = 'nin' then format('(%s is null or (%s not in (%s) and not (i.custom -> %L) ?| array[%s]))', col, col, lits, k, lits)
                  else format('(%s in (%s) or (i.custom -> %L) ?| array[%s])', col, lits, k, lits) end;
    elsif kind = 'uuid' then
      return case when op = 'nin' then format('(%s is null or %s not in (%s))', col, col, lits) else format('(%s in (%s))', col, lits) end;
    else
      return case when op = 'nin' then format('(%s is null or %s::text not in (%s))', col, col, lits) else format('(%s::text in (%s))', col, lits) end;
    end if;
  end if;

  if s is null then raise exception 'The filter on "%" needs a value.', f; end if;
  if kind = 'uuid' then
    lits := case when s = 'me' then 'auth.uid()' else format('%L::uuid', pmx_uuid(s)) end;
    return case when op = 'ne' then format('(%s is distinct from %s)', col, lits) else format('(%s = %s)', col, lits) end;
  elsif kind = 'array' then
    return case when op = 'ne' then format('(not %L = any(%s))', s, col) else format('(%L = any(%s))', s, col) end;
  elsif kind = 'date' then
    lits := case when s = 'today' then 'current_date' else format('%L::date', s::date) end;
    return format('(%s %s %s)', col, case op when 'lt' then '<' when 'lte' then '<=' when 'gt' then '>' when 'gte' then '>=' when 'ne' then '<>' else '=' end, lits);
  elsif kind = 'num' then
    if pmx_num(s) is null then raise exception '"%" isn''t a number.', left(s, 40); end if;
    return format('(%s %s %s)', col, case op when 'lt' then '<' when 'lte' then '<=' when 'gt' then '>' when 'gte' then '>=' when 'ne' then '<>' else '=' end, pmx_num(s));
  elsif op = 'contains' then
    lits := '%' || replace(replace(replace(left(s, 100), '\', '\\'), '%', '\%'), '_', '\_') || '%';
    return case when kind = 'cf' then format('(%s ilike %L or (i.custom -> %L) ? %L)', col, lits, k, s) else format('(%s ilike %L)', col, lits) end;
  elsif op in ('lt', 'lte', 'gt', 'gte') then
    if kind = 'cf' and pmx_num(s) is not null then
      return format('(pmx_num(%s) %s %s)', col, case op when 'lt' then '<' when 'lte' then '<=' when 'gt' then '>' else '>=' end, pmx_num(s));
    end if;
    return format('(%s %s %L)', col, case op when 'lt' then '<' when 'lte' then '<=' when 'gt' then '>' else '>=' end, s);
  elsif kind = 'cf' then
    return case when op = 'ne' then format('(%s is distinct from %L and not coalesce((i.custom -> %L) ? %L, false))', col, s, k, s)
                else format('(%s = %L or (i.custom -> %L) ? %L)', col, s, k, s) end;
  else
    return case when op = 'ne' then format('(%s is distinct from %L)', col, s) else format('(%s = %L)', col, s) end;
  end if;
end;
$$;

create or replace function public.pm_rollup()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
as $$
  with vis as (select p.id from pm_projects p where p.id = any(pm_visible()) and p.archived_at is null and pm_can_open()),
  it as (select i.*, t.is_milestone from pm_items i join pm_types t on t.id = i.type_id where i.project_id in (select id from vis) and i.archived_at is null)
  select jsonb_build_object(
    'groups', coalesce((select jsonb_agg(g) from (
      select project_id, division_id, subsystem_id, count(*) as total,
        count(*) filter (where category = 'todo') as todo, count(*) filter (where category = 'doing') as doing, count(*) filter (where category = 'done') as done,
        count(*) filter (where category <> 'done' and due_date < current_date) as overdue,
        count(*) filter (where blocked and category <> 'done') as blocked,
        count(*) filter (where category <> 'done' and (owner_id is null or not is_member(owner_id))) as unassigned,
        coalesce(sum(estimate_hours), 0) as est_total, coalesce(sum(estimate_hours) filter (where category = 'done'), 0) as est_done,
        count(*) filter (where estimate_hours is null) as est_missing,
        count(*) filter (where is_milestone) as ms_total, count(*) filter (where is_milestone and category = 'done') as ms_done,
        count(*) filter (where is_milestone and category <> 'done' and due_date < current_date) as ms_late,
        min(due_date) filter (where is_milestone and category <> 'done') as next_ms
      from it group by project_id, division_id, subsystem_id) g), '[]'::jsonb),
    'trend', coalesce((select jsonb_agg(w) from (
      select project_id, to_char(date_trunc('week', completed_at), 'YYYY-MM-DD') as week, count(*) as done
      from it where completed_at > now() - interval '12 weeks' group by 1, 2 order by 2) w), '[]'::jsonb));
$$;

-- ---- 3. one Inbox ----------------------------------------------------------------------------------------------

create or replace function public.my_inbox_075()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
as $$
declare
  me   uuid := auth.uid();
  out  jsonb := '[]'::jsonb;
  part jsonb;
  n    int;
  today date := (now() at time zone 'America/New_York')::date;
begin
  if me is null then return out; end if;

  -- ---- Orders: my own requests ---------------------------------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.urgent desc, r.due), '[]') into part from (
      select 'orders' as app, 'request' as kind,
             coalesce(nullif(title, ''), 'Untitled request') as title,
             case when status = 'Changes Requested' then request_number || ' · sent back: make the changes and resubmit'
                  else request_number || ' · draft: not submitted yet' end as note,
             'orders/#/requests/' || request_number as href, null::int as count,
             updated_at::date as due, status = 'Changes Requested' as urgent
      from requests
      where created_by = me and status in ('Changes Requested', 'Draft')
      order by updated_at desc
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Orders: the queues -------------------------------------------------------------------------------
  begin
    if has_permission('request.review') then
      select count(*) into n from requests where status = 'Submitted';
      if n > 0 then
        out := out || jsonb_build_object('app', 'orders', 'kind', 'queue', 'title', n || case when n = 1 then ' request' else ' requests' end || ' to approve',
          'note', 'Orders › Queue › To approve', 'href', 'orders/#/approvals', 'count', n, 'due', null, 'urgent', false);
      end if;
    end if;
    if has_permission('request.order') then
      select count(*) into n from requests where status = 'Approved';
      if n > 0 then
        out := out || jsonb_build_object('app', 'orders', 'kind', 'queue', 'title', n || case when n = 1 then ' approved request' else ' approved requests' end || ' to order',
          'note', 'Orders › Queue › To order', 'href', 'orders/#/treasurer', 'count', n, 'due', null, 'urgent', false);
      end if;
      select count(*) into n from requests where status = 'Ordered';
      if n > 0 then
        out := out || jsonb_build_object('app', 'orders', 'kind', 'queue', 'title', n || case when n = 1 then ' order' else ' orders' end || ' awaiting delivery',
          'note', 'Orders › Queue › Awaiting delivery', 'href', 'orders/#/treasurer', 'count', n, 'due', null, 'urgent', false);
      end if;
    end if;
  exception when insufficient_privilege or undefined_table or undefined_column or undefined_function then null;
  end;

  -- ---- Sponsors: follow-ups due on cards I lead or watch ----------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'sponsors' as app, 'follow_up' as kind, 'Follow up with ' || c.name as title,
             case when c.follow_up < today then 'Sponsors · follow-up was due ' || to_char(c.follow_up, 'Mon FMDD')
                  else 'Sponsors · follow-up due today' end as note,
             'sponsors/#/sponsors/' || c.id as href, null::int as count, c.follow_up as due, c.follow_up < today as urgent
      from sponsor_cards c
      where c.follow_up is not null and c.follow_up <= today
        and (c.owner_id = me or exists (select 1 from sponsor_watchers w where w.card_id = c.id and w.user_id = me))
        and coalesce(
              (select s ->> 'kind' from app_settings a, jsonb_array_elements(case when jsonb_typeof(a.value -> 'stages') = 'array' then a.value -> 'stages' else '[]' end) s
               where a.key = 'sponsors' and s ->> 'key' = c.stage limit 1),
              case when c.stage in ('received', 'thanked', 'declined') then 'closed' else 'open' end) = 'open'
      order by c.follow_up
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Solar Evals: evaluations I'm writing --------------------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'evals' as app, 'eval' as kind,
             case when e.kind = 'self' then 'Finish your self-evaluation' else 'Finish ' || coalesce(nullif(e.member_name, ''), 'an') || '''s evaluation' end as title,
             concat_ws(' · ', 'Solar Evals', nullif(e.semester, ''), 'draft') as note,
             'evals/#/evals/' || e.id as href, null::int as count, e.updated_at::date as due, false as urgent
      from evals e
      where e.evaluator_id = me and e.status = 'draft'
      order by e.updated_at
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Projects: my work due soon, unread notifications ----------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'projects' as app, 'item' as kind, i.key || ' · ' || i.title as title,
             case when i.due_date < today then 'Projects · overdue since ' || to_char(i.due_date, 'Mon FMDD')
                  when i.due_date = today then 'Projects · due today'
                  else 'Projects · due ' || to_char(i.due_date, 'Dy Mon FMDD') end as note,
             'projects/#/projects/item/' || i.key as href, null::int as count, i.due_date as due, i.due_date < today as urgent
      from pm_items i
      where i.owner_id = me and i.category <> 'done' and i.archived_at is null
        and exists (select 1 from pm_projects p where p.id = i.project_id and p.archived_at is null) and i.due_date is not null and i.due_date <= today + 7
      order by i.due_date
      limit 10) r;
    out := out || part;
    -- 101: approvals I can decide (the same ones as in My work). Notices and mentions are in my_updates() instead.
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'projects' as app, 'approval' as kind, i.key || ' · ' || i.title as title,
             coalesce(nullif((select pr.full_name from profiles pr where pr.id = a.requested_by), ''), 'Someone') || ' asked for approval' as note,
             'projects/#/projects/item/' || i.key as href, null::int as count, a.requested_at::date as due, true as urgent
      from pm_approvals a join pm_items i on i.id = a.item_id
      where a.status = 'pending' and a.requested_by is distinct from me and i.archived_at is null
        and exists (select 1 from pm_projects p where p.id = a.project_id and p.archived_at is null)
        and coalesce(pm_my_caps() -> a.project_id::text, '[]') ? 'approve'
      order by a.requested_at
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Events: invitations I haven't answered --------------------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'events' as app, 'rsvp' as kind, 'Are you coming? ' || e.title as title,
             'Events · ' || to_char(e.starts_at at time zone 'America/New_York', 'Dy Mon FMDD, FMHH12:MI AM') as note,
             'events/#/events/e/' || e.id as href, null::int as count, (e.starts_at at time zone 'America/New_York')::date as due, false as urgent
      from ev_events e
      join ev_invitees v on v.event_id = e.id and v.user_id = me and not v.excused
      where e.ask_rsvp and e.cancelled_at is null and e.starts_at > now() and e.starts_at < now() + interval '14 days'
        and not exists (select 1 from ev_rsvps x where x.event_id = e.id and x.user_id = me)
      order by e.starts_at
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Events (075): polls to answer, shifts to confirm, shifts offered to me, sign-ups to approve -----------
  begin
    select coalesce(jsonb_agg(r order by r.due nulls last), '[]') into part from (
      select 'events' as app, 'poll' as kind,
             case when p.grid = 'shifts' then 'Which shifts can you do? ' else 'When are you free? ' end || p.title as title,
             'Events · ' || case when p.deadline is not null then 'answer by ' || to_char(p.deadline at time zone p.tz, 'Dy Mon FMDD, FMHH12:MI AM') else 'poll' end as note,
             'events/#/events/poll/' || p.id as href, null::int as count, (p.deadline at time zone p.tz)::date as due,
             coalesce(p.deadline < now() + interval '1 day', false) as urgent
      from ev_polls p join ev_poll_invitees i on i.poll_id = p.id and i.user_id = me
      where p.closed_at is null and p.event_id is null and (p.deadline is null or p.deadline > now())
        and not exists (select 1 from ev_availability a where a.poll_id = p.id and a.user_id = me)
      limit 10) r;
    out := out || part;
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'events' as app, 'shift' as kind, 'Confirm your shift: ' || e.title as title,
             'Events · ' || to_char(e.starts_at at time zone 'America/New_York', 'Dy Mon FMDD, FMHH12:MI AM') as note,
             'events/#/events' as href, null::int as count, (e.starts_at at time zone 'America/New_York')::date as due,
             e.starts_at < now() + interval '2 days' as urgent
      from ev_commitments c join ev_events e on e.id = c.event_id
      where c.user_id = me and c.status = 'pending' and e.cancelled_at is null and e.starts_at > now()
      order by e.starts_at limit 10) r;
    out := out || part;
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'events' as app, 'swap' as kind, 'Can you take a shift? ' || e.title as title,
             'Events · ' || to_char(e.starts_at at time zone 'America/New_York', 'Dy Mon FMDD, FMHH12:MI AM') as note,
             'events/#/events' as href, null::int as count, (e.starts_at at time zone 'America/New_York')::date as due, false as urgent
      from ev_swaps w join ev_events e on e.id = w.event_id
      where w.to_user = me and w.status = 'offered' and e.starts_at > now()
      order by e.starts_at limit 10) r;
    out := out || part;
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'events' as app, 'approve' as kind, count(*) || case when count(*) = 1 then ' sign-up' else ' sign-ups' end || ' to approve: ' || s.title as title,
             'Events · shift schedule' as note, 'events/#/events/s/' || s.id as href, count(*)::int as count, null::date as due, false as urgent
      from ev_commitments c join ev_schedules s on s.id = c.schedule_id
      where c.status = 'requested' and (s.host_id = me or me = any(s.cohosts))
      group by s.id, s.title limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- most urgent first, then soonest
  select coalesce(jsonb_agg(x order by (x ->> 'urgent')::boolean desc, x ->> 'due' nulls last), '[]') into out from jsonb_array_elements(out) x;
  return out;
end;
$$;

create or replace function public.my_inbox()
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select my_inbox_075(); $$;

/** What changed on things I follow, newest first: { unread, items: [{ id, app, kind, title, note, href, at, unread }] }. */
create or replace function public.my_updates()
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  me     uuid := auth.uid();
  v_rows jsonb := '[]';
  part   jsonb;
begin
  if me is null then return jsonb_build_object('unread', 0, 'items', '[]'::jsonb); end if;
  begin
    select coalesce(jsonb_agg(x), '[]') into part from (
      select 'n' || n.id as id, 'projects' as app, n.kind, n.title, n.body as note,
             'projects/#/projects' || coalesce('/item/' || i.key, '') as href, n.created_at as at, n.read_at is null as unread
      from pm_notifications n left join pm_items i on i.id = n.item_id
      where n.user_id = me order by n.read_at is null desc, n.id desc limit 100) x;
    v_rows := v_rows || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  begin
    -- each join reads the record with the person's own access, so a record they can't see leaves no trace
    select coalesce(jsonb_agg(x), '[]') into part from (
      select 'm' || m.id as id, r.app, 'mentioned' as kind,
             coalesce(nullif(c.author_name, ''), 'Someone') || ' mentioned you on ' || r.what as title,
             left(os_plain_text(c.body), 300) as note, r.href, m.created_at as at, m.read_at is null as unread
      from os_mentions m join os_comments c on c.id = m.comment_id
      cross join lateral (
        select 'orders' as app, q.request_number as what, 'orders/#/requests/' || q.request_number as href
          from requests q where m.kind = 'request' and q.id = m.ref_id
        union all
        select 'inventory', p.sku, 'inventory/#/inventory/items/' || p.id from inventory_items p where m.kind = 'part' and p.id = m.ref_id
        union all
        select 'events', '"' || e.title || '"', 'events/#/events/e/' || e.id from ev_events e where m.kind = 'event' and e.id = m.ref_id) r
      where m.user_id = me order by m.read_at is null desc, m.id desc limit 100) x;
    v_rows := v_rows || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  return jsonb_build_object(
    'unread', (select count(*) from jsonb_array_elements(v_rows) x where (x ->> 'unread')::boolean),
    'items', (select coalesce(jsonb_agg(x order by (x ->> 'at')::timestamptz desc), '[]') from (
      select x from jsonb_array_elements(v_rows) x order by (x ->> 'unread')::boolean desc, (x ->> 'at')::timestamptz desc limit 100) y));
end;
$$;
revoke execute on function public.my_updates() from public, anon;
grant execute on function public.my_updates() to authenticated;
grant execute on function public.os_plain_text(text) to authenticated;   -- my_updates reads as the person

/** Mark these as read (ids from my_updates), or all of them (null). Only ever my own. */
create or replace function public.my_updates_read(p_ids text[])
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then return; end if;
  update pm_notifications set read_at = now() where user_id = auth.uid() and read_at is null and (p_ids is null or 'n' || id = any(p_ids));
  update os_mentions set read_at = now() where user_id = auth.uid() and read_at is null and (p_ids is null or 'm' || id = any(p_ids));
end;
$$;
revoke execute on function public.my_updates_read(text[]) from public, anon;
grant execute on function public.my_updates_read(text[]) to authenticated;
revoke execute on function public.pm_mark_read(bigint[]) from authenticated;   -- replaced by my_updates_read

-- ---- 4. Space updates ---------------------------------------------------------------------------------------------

create table public.pm_space_updates (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references public.pm_projects(id) on delete cascade,
  health      text not null check (health in ('on_track', 'at_risk', 'off_track')),
  body        text not null check (length(trim(body)) between 1 and 4000),
  author_id   uuid references public.profiles(id) on delete set null,
  author_name text not null default '',
  created_at  timestamptz not null default now()
);
create index pm_space_updates_idx on public.pm_space_updates (project_id, created_at desc);
alter table public.pm_space_updates enable row level security;
create policy "project read" on public.pm_space_updates for select to authenticated using (project_id = any((select public.pm_visible())::uuid[]));
revoke all on public.pm_space_updates from anon, authenticated;
grant select on public.pm_space_updates to authenticated;

/** Post an update on a Space (people who manage it). */
create or replace function public.pm_post_space_update(p_project uuid, p_health text, p_body text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform pmx_need(p_project, 'configure');
  if exists (select 1 from pm_projects where id = p_project and archived_at is not null) then raise exception 'This Space is archived. Bring it back first.'; end if;
  if coalesce(p_health, '') not in ('on_track', 'at_risk', 'off_track') then raise exception 'Pick On track, At risk or Off track.'; end if;
  if trim(coalesce(p_body, '')) = '' then raise exception 'Write a line about what changed or what you need.'; end if;
  if length(trim(p_body)) > 4000 then raise exception 'That''s too long: 4,000 characters at most.'; end if;
  insert into pm_space_updates (project_id, health, body, author_id, author_name)
  values (p_project, p_health, trim(p_body), auth.uid(), coalesce(my_display_name(), ''));
end;
$$;
revoke execute on function public.pm_post_space_update(uuid, text, text) from public, anon;
grant execute on function public.pm_post_space_update(uuid, text, text) to authenticated;

/** The newest update of each Space I can see: { project id: { health, body, author_name, created_at } }. */
create or replace function public.pm_latest_updates()
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select coalesce(jsonb_object_agg(project_id, to_jsonb(u) - 'project_id' - 'id'), '{}') from (
    select distinct on (project_id) * from pm_space_updates order by project_id, created_at desc) u;
$$;
revoke execute on function public.pm_latest_updates() from public, anon;
grant execute on function public.pm_latest_updates() to authenticated;

select public.migration_done(101, '101_inbox_and_space_updates.sql');
