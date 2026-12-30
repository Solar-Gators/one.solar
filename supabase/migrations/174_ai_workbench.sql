-- What a person does in Workbench, the Inbox and around any record (comments, watching, Recently deleted), their AI can do too.
-- All of it is abilities
-- (173), found with "abilities"; the tools get_item, list_items, create_item and update_item stay as they are for the everyday things. Every change goes through the function its page uses. docs/ai-access.md, "Workbench and Inbox".
select public.migration_begin(174);

-- ---- small helpers: they run as the person ---------------------------------------------------------------------------

/** The apps the team left out. '[]' on the website, where the person reads for themselves. */
create or replace function public.ai_work_off()
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select case when ai_client() is null then '[]'::jsonb else coalesce(ai_need('abilities') -> 'apps_off', '[]') end $$;

/** May this person do that in this Space ("plan", "configure", "members"…)? As pm_my_caps() tells the pages. */
create or replace function public.ai_work_can(p_project uuid, p_cap text)
returns boolean language sql stable set search_path = public, pg_temp
as $$ select coalesce(pm_my_caps() -> p_project::text ? p_cap, false) $$;

create or replace function public.ai_work_name(p_user uuid)
returns text language sql stable set search_path = public, pg_temp
as $$ select case when p_user is not null then coalesce((select nullif(btrim(full_name), '') from profiles where id = p_user), 'Someone') end $$;

/** " Sam Lee was told.", or nothing for nobody and for themselves. */
create or replace function public.ai_work_told(p_user uuid)
returns text language sql stable set search_path = public, pg_temp
as $$ select case when p_user is null or p_user = auth.uid() then '' else ' ' || ai_work_name(p_user) || ' was told.' end $$;

create or replace function public.ai_work_status(p_status uuid)
returns text language sql stable set search_path = public, pg_temp
as $$ select name from pm_statuses where id = p_status $$;

/** The items meant, each once, in the order said. */
create or replace function public.ai_work_items(p_said jsonb)
returns uuid[] language plpgsql stable set search_path = public, pg_temp
as $$
declare x text; v uuid; v_out uuid[] := '{}';
begin
  for x in select jsonb_array_elements_text(coalesce(p_said, '[]')) loop
    v := ai_item(x);
    if not v = any(v_out) then v_out := v_out || v; end if;
  end loop;
  if v_out = '{}' then raise exception 'Say which items, by their keys.'; end if;
  return v_out;
end;
$$;

/** The one Space all of these are in. */
create or replace function public.ai_work_one_space(p_items uuid[])
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid[];
begin
  select array_agg(distinct project_id) into v from pm_items where id = any(p_items);
  if cardinality(v) > 1 then raise exception 'Those items are in different Spaces. Do one Space at a time.'; end if;
  return v[1];
end;
$$;

/** An open sprint of a Space, by its name. '' is none. */
create or replace function public.ai_work_sprint(p_project uuid, p_name text)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid;
begin
  if btrim(coalesce(p_name, '')) = '' then return null; end if;
  select id into v from pm_sprints where project_id = p_project and (id::text = lower(btrim(p_name)) or lower(btrim(name)) = lower(btrim(p_name))) order by status = 'closed', created_at desc limit 1;
  if v is null then raise exception 'There is no sprint "%" in that Space.%', left(p_name, 80), coalesce(' There are: ' || (select string_agg(name, ', ' order by created_at desc) from pm_sprints where project_id = p_project and status <> 'closed') || '.', ''); end if;
  return v;
end;
$$;

/** A kind of work of a Space, by its name. */
create or replace function public.ai_work_type(p_project uuid, p_name text)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid;
begin
  select id into v from pm_types where project_id = p_project and (id::text = lower(btrim(p_name)) or lower(btrim(name)) = lower(btrim(p_name))) order by archived_at is not null, sort limit 1;
  if v is null then raise exception 'That Space has no "%". It has: %.', left(p_name, 60), (select string_agg(name, ', ' order by sort) from pm_types where project_id = p_project and archived_at is null); end if;
  return v;
end;
$$;

/** A field of a Space, by its name. */
create or replace function public.ai_work_field(p_project uuid, p_name text)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid;
begin
  select id into v from pm_fields where project_id = p_project and (id::text = lower(btrim(p_name)) or lower(btrim(name)) = lower(btrim(p_name)) or key = lower(btrim(p_name))) order by archived_at is not null, sort limit 1;
  if v is null then raise exception 'That Space has no field "%". It has: %.', left(p_name, 60), coalesce((select string_agg(name, ', ' order by sort) from pm_fields where project_id = p_project and archived_at is null), 'none'); end if;
  return v;
end;
$$;

/** A status of a Space, by its name. */
create or replace function public.ai_work_status_of(p_project uuid, p_name text)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid;
begin
  select id into v from pm_statuses where project_id = p_project and lower(btrim(name)) = lower(btrim(p_name)) order by sort limit 1;
  if v is null then raise exception 'That Space has no status "%". It has: %.', left(p_name, 60), (select string_agg(distinct name, ', ') from pm_statuses where project_id = p_project); end if;
  return v;
end;
$$;

/**
 * An item in a line of a list. Late, as everywhere: past its due date and not finished.
 */
create or replace function public.ai_work_line(i public.pm_items)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select ai_lean(jsonb_build_object('key', i.key, 'title', i.title, 'state', ai_work_status(i.status_id), 'due', i.due_date, 'assignee', ai_work_name(i.owner_id), 'blocked', i.blocked, 'why', nullif(i.blocked_reason, '')));
$$;

/** The days something on a calendar falls on between two days (occurrences() in orders/js/projects/schedule.js; a test compares them). */
create or replace function public.ai_work_days(p_starts date, p_ends date, p_repeat text, p_until date, p_from date, p_to date)
returns table (day date, end_day date) language sql immutable set search_path = public, pg_temp
as $$
  with e as (select coalesce(p_ends, p_starts) - p_starts as len, least(p_to, coalesce(p_until, p_to)) as last),
  d as (
    select p_starts as d from e where coalesce(p_repeat, 'none') not in ('weekly', 'biweekly', 'monthly')
    union all select g::date from e, generate_series(p_starts::timestamp, e.last::timestamp, case p_repeat when 'weekly' then interval '7 days' else interval '14 days' end) g where p_repeat in ('weekly', 'biweekly')
    union all select (p_starts + make_interval(months => n))::date from e, generate_series(0, 239) n where p_repeat = 'monthly')
  select d.d, d.d + e.len from d, e where d.d + e.len >= p_from and d.d <= e.last order by 1;
$$;

/** "On schedule?" for each Space, as Dashboards says it (onSchedule() in orders/js/projects/onSchedule.js; a test compares them). */
create or replace function public.ai_work_on_schedule(p_projects uuid[], p_today date)
returns table (project uuid, answer text, why text) language sql stable set search_path = public, pg_temp
as $$
  with s as (
    select p.id,
      (select count(*) from pm_items i join pm_types t on t.id = i.type_id where i.project_id = p.id and i.archived_at is null and i.category <> 'done' and t.is_milestone and i.due_date < p_today) as late,
      (select min(i.due_date) from pm_items i join pm_types t on t.id = i.type_id where i.project_id = p.id and i.archived_at is null and i.category <> 'done' and t.is_milestone) as oldest,
      (select min(i.due_date) from pm_items i join pm_types t on t.id = i.type_id where i.project_id = p.id and i.archived_at is null and i.category <> 'done' and t.is_milestone and i.due_date >= p_today) as next,
      (select count(*) from pm_items i where i.project_id = p.id and i.archived_at is null and i.category <> 'done' and i.due_date < p_today) as overdue,
      (select count(*) from pm_items i where i.project_id = p.id and i.archived_at is null and i.category <> 'done' and i.blocked) as blocked,
      (select case when u.created_at > (p_today - 14)::timestamp at time zone 'UTC' then u.health end from pm_space_updates u where u.project_id = p.id order by u.created_at desc limit 1) as health
    from pm_projects p where p.id = any(p_projects))
  select id, case when late > 0 then 'Behind' when health <> 'on_track' then 'At risk' when next - p_today <= 21 and (overdue > 0 or blocked > 0) then 'At risk' when oldest is null then 'No milestones' else 'On track' end,
    case when late > 0 then late || case late when 1 then ' milestone past its date, by ' else ' milestones past their date, by up to ' end || (p_today - oldest) || case p_today - oldest when 1 then ' day' else ' days' end
      when health <> 'on_track' then 'Its last update says "' || case health when 'at_risk' then 'At risk' else 'Off track' end || '"'
      when next - p_today <= 21 and (overdue > 0 or blocked > 0) then 'Next milestone in ' || (next - p_today) || ' days, with ' || concat_ws(' and ', case when overdue > 0 then overdue || ' overdue' end, case when blocked > 0 then blocked || ' blocked' end)
      when oldest is null then 'Add a milestone with a date to see if it''s on schedule' else 'Next milestone in ' || (next - p_today) || ' days' end
  from s;
$$;

-- ---- One item with all that hangs on it, and the list with every filter --------------------------------------------------------------------

/** What an item hangs together with, beside what 168's get_item says: above and under it, what it waits on, who helps, linked records, an approval. */
create or replace function public.ai_work_around(it public.pm_items, p_many boolean)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  with o as (select ai_work_off() as off)
  select ai_lean(jsonb_build_object(
    'under', (select x.key || ' · ' || x.title from pm_items x where x.id = it.parent_id),
    'reported_by', ai_work_name(it.reporter_id), 'hours', it.estimate_hours, 'progress', nullif(it.progress, 0), 'finished', ai_when(it.completed_at), 'accepted_by', case when it.accepted_at is not null then ai_work_name(it.accepted_by) end,
    'sprint', (select s.name from pm_sprints s where s.id = it.sprint_id),
    'car', (select g.name from pm_programs g where g.id = it.program_id),
    'helpers', (select jsonb_agg(ai_work_name(w.user_id) order by ai_work_name(w.user_id)) from pm_people w where w.item_id = it.id and w.kind = 'collab'),
    'watchers', case when not p_many then (select jsonb_agg(ai_work_name(w.user_id) order by ai_work_name(w.user_id)) from pm_people w where w.item_id = it.id and w.kind = 'watch') end,
    'sub_items', (select jsonb_agg(ai_work_line(x) order by x.rank) from (select * from pm_items c where c.parent_id = it.id and c.archived_at is null order by c.rank limit case when p_many then 10 else 40 end) x),
    'holds_up', (select jsonb_agg(ai_work_line(x) order by d.created_at) from pm_deps d join pm_items x on x.id = d.to_item where d.from_item = it.id and x.category <> 'done' and x.archived_at is null),
    'linked', (select jsonb_agg(ai_lean(jsonb_build_object('kind', case f.kind when 'inventory' then 'part' else f.kind end, 'what', coalesce(nullif(concat_ws(' · ', nullif(r ->> 'code', ''), r ->> 'title'), ''), f.label), 'state', r -> 'status', 'note', f.note,
          'needs', f.qty, 'used', case when f.kind = 'inventory' then u.used -> f.ref_id::text end)) order by f.created_at)
        from pm_refs f, o, lateral (select os_link_describe(f.kind, array[f.ref_id]) -> 0 as r) r, lateral (select case when f.kind = 'inventory' then pm_parts_used(it.id) end as used) u
        where f.item_id = it.id and not o.off ? (case f.kind when 'order' then 'orders' when 'inventory' then 'inventory' when 'sponsor' then 'sponsors' when 'item' then 'projects' else 'events' end)),
    'linked_hidden', nullif(jsonb_array_length(pm_hidden_refs(it.id)), 0),
    'approval', (select ai_lean(jsonb_build_object('move', t.name, 'to', ai_work_status(t.to_status), 'asked_by', ai_work_name(x.requested_by), 'at', ai_when(x.requested_at), 'said', x.payload ->> 'comment',
          'this_person_can_decide', ai_work_can(it.project_id, 'approve') and not (t.no_self_approval and coalesce(it.owner_id = auth.uid(), false)))) from pm_approvals x join pm_transitions t on t.id = x.transition_id where x.item_id = it.id and x.status = 'pending' limit 1)));
$$;

create or replace function public.aix_workbench_item(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare it pm_items; v_many boolean := coalesce((a ->> 'several')::boolean, false);
begin
  if jsonb_array_length(coalesce(nullif(a -> 'ids', 'null'), '[]')) > 0 then
    return jsonb_build_object('items', (select jsonb_agg(aix_workbench_item(jsonb_build_object('id', x, 'several', true)) order by o) from jsonb_array_elements_text(a -> 'ids') with ordinality j(x, o)));
  end if;
  a := ai_read('get_item', a) || jsonb_build_object('id', a -> 'id');   -- 168's: it checks everything first
  select * into it from pm_items where id = ai_item(a ->> 'id');
  return a - 'id' || ai_work_around(it, v_many);
end;
$$;

-- 168's part of ai_read, with more filters: archived, label, sprint, parent, finished between two days. A state nobody has is said, not an empty list.
create or replace function public.aix_workbench_items(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  me      uuid := auth.uid();
  v_who   text := lower(btrim(coalesce(a ->> 'assignee', '')));
  s0      jsonb := case when a ->> 'subsystem' is not null then ai_org(a ->> 'subsystem') end;
  subs    uuid[] := case when s0 is not null then array(select jsonb_array_elements_text(s0 -> 'subs')::uuid) end;
  today   date := os_day(now());
  v_space uuid := case when a ->> 'space' is not null then ai_space(a ->> 'space') end;
  v_state text := lower(btrim(a ->> 'state'));
  v_under uuid := case when btrim(coalesce(a ->> 'parent', '')) <> '' then ai_item(a ->> 'parent') end;
  v_from  date := nullif(a ->> 'finished_from', '')::date;
  v_to    date := nullif(a ->> 'finished_to', '')::date;
  v_old   boolean := coalesce((a ->> 'archived')::boolean, false);
  v_done  boolean := v_from is not null or v_to is not null;
begin
  if v_who not in ('', 'nobody') then me := ai_person(a ->> 'assignee'); end if;
  if v_state = 'open' then v_state := null; end if;
  perform ai_work_state_known(v_state, v_space);
  return ai_list('items', (select jsonb_agg(r) from (
    select i.key, i.title, s.name as state, i.priority, i.due_date as due, nullif(i.blocked, false) as blocked, o.full_name as assignee, p.name as space, case when v_done or v_state = 'done' then os_day(i.completed_at) end as finished, count(*) over () as "of"
    from pm_items i join pm_statuses s on s.id = i.status_id join pm_projects p on p.id = i.project_id left join profiles o on o.id = i.owner_id
    where (i.archived_at is not null) = v_old and (p.archived_at is null or v_old) and (v_space is null or i.project_id = v_space)
      and ((a -> 'mine' is distinct from 'true'::jsonb and v_who = '') or (i.owner_id = me and v_who <> 'nobody') or (v_who = 'nobody' and i.owner_id is null))
      and (subs is null or coalesce(i.subsystem_id, p.subsystem_id) = any(subs) or (coalesce(i.subsystem_id, p.subsystem_id) is null and p.division_id = (s0 ->> 'division')::uuid))
      and (a ->> 'late' is null or (a ->> 'late')::boolean = coalesce(i.due_date < today and i.category <> 'done', false))
      and (a ->> 'blocked' is null or (a ->> 'blocked')::boolean = i.blocked)
      and (nullif(a ->> 'due_before', '') is null or i.due_date < (a ->> 'due_before')::date)
      and (nullif(a ->> 'changed_since', '') is null or os_day(i.updated_at) >= (a ->> 'changed_since')::date)
      and (nullif(btrim(a ->> 'label'), '') is null or exists (select 1 from unnest(i.labels) l where lower(l) = lower(btrim(a ->> 'label'))))
      and (nullif(btrim(a ->> 'sprint'), '') is null or exists (select 1 from pm_sprints x where x.id = i.sprint_id and lower(x.name) = lower(btrim(a ->> 'sprint'))))
      and (v_under is null or i.parent_id = v_under)
      and (not v_done or (i.category = 'done' and os_day(i.completed_at) between coalesce(v_from, '-infinity') and coalesce(v_to, 'infinity')))
      and case when v_state is null then v_done or v_old or i.category <> 'done' else v_state in (i.category, lower(s.name)) end
    order by case when v_done then i.completed_at end desc, i.due_date nulls last, i.key limit 50) r), a);
end;
$$;

/** A subsystem or division by its name, as ai_org() gives it, or by its id. */
create or replace function public.ai_work_org(p text)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  return coalesce((select jsonb_build_object('name', s.name, 'subs', jsonb_build_array(s.id)) from org_subsystems s where s.id::text = lower(btrim(p))),
    (select jsonb_build_object('name', d.name, 'division', d.id) from org_divisions d where d.id::text = lower(btrim(p))), ai_org(p));
end;
$$;

/** An empty name would be passed over in silence, so it is refused. */
create or replace function public.ai_work_named(a jsonb)
returns void language plpgsql immutable set search_path = public, pg_temp
as $$ begin if a ? 'name' and btrim(coalesce(a ->> 'name', '')) = '' then raise exception 'The "name" can''t be empty.'; end if; end; $$;

/** Is this line of the history about an app the team left out? Older lines only say it in words; what can't be told is left out too. */
create or replace function public.ai_work_event_off(e public.pm_events, p_off jsonb)
returns boolean language sql stable set search_path = public, pg_temp
as $$
  select case when p_off = '[]' then false
    when e.kind = 'link' then case coalesce(e.data ->> 'kind', case when e.summary ~ ' the order ' then 'order' when e.summary ~ ' the inventory item ' then 'inventory' when e.summary ~ ' the related item ' then 'item' else '' end)
      when 'order' then p_off ? 'orders' when 'inventory' then p_off ? 'inventory' when 'sponsor' then p_off ? 'sponsors' when 'item' then false when '' then p_off ?| array['orders', 'inventory', 'sponsors', 'events'] else p_off ? 'events' end
    when e.kind in ('document', 'file') then p_off ? 'files' and not exists (select 1 from pm_resources r where r.id::text = e.data ->> 'resource' and r.url !~* 'sharepoint\.com')
    else false end;
$$;

/** A value in words a person can check: names instead of ids, yes and no, lists with commas. Nothing of it is left out. */
create or replace function public.ai_work_plain(p jsonb)
returns text language plpgsql stable set search_path = public, pg_temp
as $$
declare v text := p #>> '{}';
begin
  case coalesce(jsonb_typeof(p), 'null')
    when 'null' then return '';
    when 'boolean' then return case when v = 'true' then 'yes' else 'no' end;
    when 'array' then return coalesce((select string_agg(ai_work_plain(x), ', ' order by o) from jsonb_array_elements(p) with ordinality y(x, o)), '');
    when 'object' then return coalesce((select string_agg(replace(case k when 'type_id' then 'kind' else k end, '_', ' ') || ': ' || case when jsonb_typeof(x) = 'object' then '(' || ai_work_plain(x) || ')' when jsonb_typeof(x) = 'string' and x #>> '{}' ~ '[\s,:]' then '“' || (x #>> '{}') || '”' else ai_work_plain(x) end, ', ' order by k <> 'type', k) from jsonb_each(p) y(k, x)), '');
    else
      if v !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return v; end if;
      return coalesce((select name from pm_statuses where id = v::uuid), (select name from pm_types where id = v::uuid), (select name from pm_fields where id = v::uuid), (select ai_work_name(id) from profiles where id = v::uuid), v);
  end case;
end;
$$;

/** The steps of an item with these words. Not by number: somebody may have added one since. */
create or replace function public.ai_work_steps(p_item uuid, p_said jsonb)
returns uuid[] language plpgsql stable set search_path = public, pg_temp
as $$
declare x text; v uuid[]; v_out uuid[] := '{}';
begin
  for x in select jsonb_array_elements_text(coalesce(p_said, '[]')) loop
    v := array(select c.id from pm_checklist c where c.item_id = p_item and lower(btrim(os_picture_words(c.text))) = lower(btrim(x)));
    if v = '{}' then raise exception 'There is no step "%". Say the words of the step, not its number.', left(x, 80); end if;
    if cardinality(v) > 1 then raise exception 'More than one step says "%". A person changes those on the site.', left(x, 80); end if;
    if not v[1] = any(v_out) then v_out := v_out || v; end if;
  end loop;
  return v_out;
end;
$$;

/** Is there such a state? What a list is asked for that nobody has is said, not answered with an empty list. */
create or replace function public.ai_work_state_known(p_state text, p_space uuid)
returns void language plpgsql stable set search_path = public, pg_temp
as $$
begin
  if p_state in ('todo', 'doing', 'done') or p_state is null or exists (select 1 from pm_statuses s where lower(s.name) = p_state and (p_space is null or s.project_id = p_space)) then return; end if;
  raise exception 'There is no state "%"%. There are: todo, doing, done, %.', left(p_state, 60), case when p_space is null then '' else ' in that Space' end,
    (select string_agg(name, ', ') from (select name from pm_statuses where p_space is null or project_id = p_space group by name order by min(sort), name limit 20) x);
end;
$$;

/** What an item waits on. Those this person can't see are only a number. */
create or replace function public.ai_work_waits(p_item uuid)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select ai_lean(jsonb_build_object(
    'waits_on', (select jsonb_agg(ai_work_line(x) || ai_lean(jsonb_build_object('finished', nullif(x.category = 'done', false), 'kind', nullif(d.kind, 'FS'), 'days', nullif(d.lag_days, 0))) order by x.category = 'done', d.created_at) from pm_deps d join pm_items x on x.id = d.from_item where d.to_item = p_item),
    'waits_on_hidden', (select nullif(count(*), 0) from pm_deps d where d.to_item = p_item and not exists (select 1 from pm_items x where x.id = d.from_item))));
$$;


-- ---- create_item and update_item ---------------------------------------------------------------------------------------

-- 168's, for one item: priority, start, what done means, labels, helpers, parent and steps in the same call
create or replace function public.ai_work_create_one(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare
  v_space pm_projects;
  v_type  pm_types;
  v_pic   text;
  v_left  text;
  v_page  text;
  v_who   uuid := case when btrim(coalesce(a ->> 'assignee', '')) <> '' then ai_person(a ->> 'assignee') end;
  v       jsonb;
begin
  if btrim(coalesce(a ->> 'title', '')) = '' then raise exception '"title" is missing.'; end if;
  if length(btrim(a ->> 'title')) > 200 then raise exception 'That title is too long: at most 200 characters. The rest can go in the description.'; end if;
  select * into v_space from pm_projects where id = case when btrim(coalesce(a ->> 'space', '')) = '' then ai_own_space() else ai_space(a ->> 'space') end;
  if btrim(coalesce(a ->> 'type', '')) <> '' then
    select * into v_type from pm_types where project_id = v_space.id and archived_at is null and lower(btrim(name)) = lower(btrim(a ->> 'type')) order by sort limit 1;
    if v_type.id is null then raise exception '% has no "%". It has: %.', v_space.name, left(a ->> 'type', 60), (select string_agg(name, ', ' order by sort) from pm_types where project_id = v_space.id and archived_at is null); end if;
  else   -- the kind the pages' "add a line" picks
    select * into v_type from pm_types where project_id = v_space.id and archived_at is null order by (level = 1) desc, level, sort limit 1;
  end if;
  select max(f ->> 'picture') into v_pic from pm_layouts l, jsonb_array_elements(l.sections) s, jsonb_array_elements(s -> 'fields') f where l.project_id = v_space.id and l.type_id = v_type.id and l.kind = 'create' and f ->> 'key' = 'description';
  if v_pic = 'required' then
    raise exception 'Nothing was created: a new "%" needs a picture, and an AI can''t add one. The person sends this one on the site: %', v_type.name, ai_url('projects/#/projects/p/' || v_space.key);
  end if;
  begin
    v := pm_create_item(null, ai_answers(v_type.id, a -> 'answers', true) || jsonb_strip_nulls(jsonb_build_object('project_id', v_space.id, 'type_id', v_type.id, 'title', btrim(a ->> 'title'), 'description', a ->> 'description',
      'due_date', nullif(btrim(a ->> 'due'), ''), 'owner_id', v_who,
      'priority', a ->> 'priority', 'start_date', nullif(btrim(a ->> 'start'), ''), 'acceptance', a ->> 'done_means', 'labels', nullif(a -> 'labels', 'null'), 'checklist', nullif(a -> 'steps', 'null'),
      'parent_id', case when btrim(coalesce(a ->> 'parent', '')) <> '' then ai_item(a ->> 'parent') end,
      'collaborators', case when jsonb_typeof(a -> 'helpers') = 'array' then (select jsonb_agg(ai_person(x)) from jsonb_array_elements_text(a -> 'helpers') x) end)));
  exception when sqlstate 'OS428' then
    raise exception '% Nothing was created. "%" asks, for "answers": %.', sqlerrm, v_type.name, ai_form_says(v_type.id, false) using errcode = 'OS428';
  end;
  perform ai_no_approval_passed();
  select string_agg(name || case when needed then ' (needed)' else '' end, ', ' order by n) into v_left from ai_questions(v_type.id) where type in ('files', 'pictures') and n < 1000;
  v_page := ai_url('projects/#/projects/item/' || (v ->> 'key'));
  return jsonb_build_object('done', 'Created ' || (v ->> 'key') || ' in ' || v_space.name || '.' || ai_work_told(v_who), 'key', v ->> 'key')
    || case when v_left is not null or v_pic is not null then jsonb_build_object('still_to_add', concat_ws(', ', v_left, case when v_pic is not null then 'a picture, if there is one' end),
      'tell_them', 'An AI can''t add files or pictures. Say clearly that they add this themselves on its page: ' || v_page) else '{}' end;
end;
$$;

/** One item, or up to 25 in one go: all of them or none. What is said outside the list counts for each that doesn't say it itself. */
create or replace function public.ai_create_item(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare x jsonb; v jsonb; v_all jsonb := '[]'; v_keys jsonb := '{}'; v_up text; v_error text; v_state text;
begin
  if jsonb_array_length(coalesce(nullif(a -> 'items', 'null'), '[]')) = 0 then return ai_work_create_one(a); end if;
  if btrim(coalesce(a ->> 'title', '')) <> '' then raise exception 'Give one "title", or a list of "items" that each have theirs.'; end if;
  for x in select * from jsonb_array_elements(a -> 'items') loop
    x := (a - 'items' - 'title') || jsonb_strip_nulls(x);
    v_up := lower(btrim(coalesce(x ->> 'parent', '')));
    if v_keys ? v_up then x := x || jsonb_build_object('parent', v_keys -> v_up); end if;   -- under one made just before, by its title
    begin
      v := ai_work_create_one(x);
    exception when others then
      get stacked diagnostics v_error = message_text, v_state = returned_sqlstate;
      if v_state = 'P0001' or v_state like 'OS%' or (v_state = '42501' and v_error !~* 'permission denied|row-level security') then
        raise exception 'None were created. "%": %', left(x ->> 'title', 80), v_error using errcode = v_state;
      end if;
      raise;
    end;
    v_keys := v_keys || jsonb_build_object(lower(btrim(x ->> 'title')), v ->> 'key');
    v_all := v_all || jsonb_build_array(jsonb_build_object('key', v ->> 'key', 'title', btrim(x ->> 'title')) || (v - 'key' - 'done' - 'tell_them'));
  end loop;
  return jsonb_build_object('done', 'Created ' || jsonb_array_length(v_all) || ' items. Whoever got one was told.', 'items', v_all);
end;
$$;

-- 168's, and: priority, start, hours, what done means, labels, helpers, parent, sprint, stuck, adding and removing steps, and asking for an approval.
-- A move that the page's own quick buttons make too goes through the same function, so it can be undone.
create or replace function public.ai_update_item(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare
  c      jsonb := jsonb_strip_nulls(a -> 'changes');
  i      pm_items;
  v      jsonb := '{}';
  v_was  jsonb := '{}';
  v_text text;
  v_move jsonb;
  v_ways jsonb;
  k      text;
  v_got      jsonb;
  v_step uuid;
  v_more text := '';
  v_now  uuid[];
  v_easy jsonb;
begin
  select * into i from pm_items where id = ai_item(a ->> 'id');
  if c = '{}'::jsonb then raise exception 'Say what to change.'; end if;
  if a ->> 'version' is not null and (a ->> 'version')::int <> i.version then
    raise exception '% was changed since you read it, so nothing was saved. Since then: %. Open it again, then make your change to what is there now.', i.key, coalesce(ai_since(i, (a ->> 'version')::int), 'see its History') using errcode = 'OS409';
  end if;
  if a ->> 'version' is null and (c ? 'description' or c ? 'answers' or (c ? 'done_means' and i.acceptance <> '')) then
    raise exception 'Nothing was saved. To change the description, answers or what done means, open % with get_item first and send its "version" with your change, so nobody''s newer words are lost.', i.key;
  end if;
  if c ->> 'title' is not null then
    if length(btrim(c ->> 'title')) > 200 then raise exception 'That title is too long: at most 200 characters.'; end if;
    v := v || jsonb_build_object('title', btrim(c ->> 'title')); v_was := v_was || jsonb_build_object('title', i.title);
  end if;
  if c ? 'description' then
    if ai_only_start(c ->> 'description', i.description) then raise exception 'Nothing was saved: that is only the beginning of the description, and the rest would be lost. Open % by itself to read all of it.', i.key; end if;
    v := v || jsonb_build_object('description', coalesce(c ->> 'description', ''));
  end if;
  if c ? 'done_means' then
    if ai_only_start(c ->> 'done_means', i.acceptance) then raise exception 'Nothing was saved: that is only the beginning of what is there. Open % by itself to read all of it.', i.key; end if;
    v := v || jsonb_build_object('acceptance', os_pictures_back(c ->> 'done_means', i.acceptance));
  end if;
  if c ? 'due' then v := v || jsonb_build_object('due_date', nullif(btrim(c ->> 'due'), '')); v_was := v_was || jsonb_build_object('due', coalesce(i.due_date::text, 'none')); end if;
  if c ? 'start' then v := v || jsonb_build_object('start_date', nullif(btrim(c ->> 'start'), '')); v_was := v_was || jsonb_build_object('start', coalesce(i.start_date::text, 'none')); end if;
  if c ? 'priority' then v := v || jsonb_build_object('priority', c ->> 'priority'); v_was := v_was || jsonb_build_object('priority', i.priority); end if;
  if c ? 'hours' then v := v || jsonb_build_object('estimate_hours', nullif((c ->> 'hours')::numeric, 0)); v_was := v_was || jsonb_build_object('hours', coalesce(i.estimate_hours, 0)); end if;
  if c ? 'assignee' then
    v := v || jsonb_build_object('owner_id', case when btrim(coalesce(c ->> 'assignee', '')) <> '' then ai_person(c ->> 'assignee') end);
    v_was := v_was || jsonb_build_object('assignee', coalesce((select full_name from profiles where id = i.owner_id), 'nobody'));
    if v ->> 'owner_id' is distinct from i.owner_id::text then v_more := ai_work_told((v ->> 'owner_id')::uuid); end if;
  end if;
  if c ? 'add_labels' or c ? 'remove_labels' then
    v := v || jsonb_build_object('labels', (select coalesce(jsonb_agg(distinct x), '[]') from (
        select l as x from unnest(i.labels) l where not exists (select 1 from jsonb_array_elements_text(coalesce(c -> 'remove_labels', '[]')) r where lower(btrim(r)) = lower(l))
        union select btrim(n) from jsonb_array_elements_text(coalesce(c -> 'add_labels', '[]')) n where btrim(n) <> '' and not lower(btrim(n)) = any(select lower(l) from unnest(i.labels) l)) y));
    v_was := v_was || jsonb_build_object('labels', to_jsonb(i.labels));
  end if;
  if c ? 'add_helpers' or c ? 'remove_helpers' then
    v_now := array(select user_id from pm_people where item_id = i.id and kind = 'collab');
    v := v || jsonb_build_object('collaborators', (select coalesce(jsonb_agg(distinct x), '[]') from (
        select n as x from unnest(v_now) n where not n in (select ai_person(r) from jsonb_array_elements_text(coalesce(c -> 'remove_helpers', '[]')) r)
        union select ai_person(n) from jsonb_array_elements_text(coalesce(c -> 'add_helpers', '[]')) n) y));
    v_was := v_was || jsonb_build_object('helpers', (select coalesce(jsonb_agg(ai_work_name(n)), '[]') from unnest(v_now) n));
  end if;
  if c ? 'parent' then
    v := v || jsonb_build_object('parent_id', case when btrim(c ->> 'parent') <> '' then ai_item(c ->> 'parent') end);
    v_was := v_was || jsonb_build_object('parent', coalesce((select key from pm_items where id = i.parent_id), 'none'));
  end if;
  if c ? 'sprint' then
    v := v || jsonb_build_object('sprint_id', ai_work_sprint(i.project_id, c ->> 'sprint'));
    v_was := v_was || jsonb_build_object('sprint', coalesce((select name from pm_sprints where id = i.sprint_id), 'none'));
  end if;
  if c ? 'stuck_on' then
    v := v || jsonb_build_object('blocked', btrim(c ->> 'stuck_on') <> '', 'blocked_reason', btrim(c ->> 'stuck_on'));
    v_was := v_was || jsonb_build_object('stuck_on', case when i.blocked then coalesce(nullif(i.blocked_reason, ''), 'stuck, no reason given') else 'not stuck' end);
  end if;
  if coalesce(jsonb_typeof(c -> 'answers'), 'null') = 'object' then
    v_got := ai_answers(i.type_id, a #> '{changes,answers}', false);
    for k in select jsonb_object_keys(coalesce(v_got -> 'custom', '{}')) loop
      if jsonb_typeof(v_got -> 'custom' -> k) = 'string' and jsonb_typeof(i.custom -> k) = 'string' then
        if ai_only_start(v_got -> 'custom' ->> k, i.custom ->> k) then raise exception 'Nothing was saved: one of those answers is only the beginning of what is there. A person changes a text that long on the site.'; end if;
        v_got := jsonb_set(v_got, array['custom', k], to_jsonb(os_pictures_back(v_got -> 'custom' ->> k, i.custom ->> k)));
      end if;
    end loop;
    v := v_got || v;
  end if;
  if v <> '{}'::jsonb then i := jsonb_populate_record(i, pm_update_item(i.id, i.version, v)); end if;

  if c ? 'remove_steps' then
    v_now := ai_work_steps(i.id, c -> 'remove_steps');
    v_was := v_was || jsonb_build_object('steps_removed', (select jsonb_agg(x.text order by x.sort) from pm_checklist x where x.id = any(v_now)));
    foreach v_step in array v_now loop perform pm_remove_check(i.id, v_step); end loop;
  end if;
  if jsonb_array_length(coalesce(c -> 'rename_steps', '[]')) > 0 or jsonb_array_length(coalesce(c -> 'step_order', '[]')) > 0 then
    v_text := (select jsonb_agg(x.text order by x.sort, x.id)::text from pm_checklist x where x.item_id = i.id);
    if v_text is null then raise exception '% has no steps.', i.key; end if;
    v_was := v_was || jsonb_build_object('steps', v_text::jsonb);
    -- 127: one after the other. A tick that changes nothing holds the item and gives the list as it is now.
    select pm_tick_check(i.id, x.id, x.done) into v_got from pm_checklist x where x.item_id = i.id limit 1;
    for v_move in select * from jsonb_array_elements(coalesce(c -> 'rename_steps', '[]')) loop
      if btrim(coalesce(v_move ->> 'to', '')) = '' then raise exception 'Say what the step should say. To take it away: "remove_steps".'; end if;
      v_step := (ai_work_steps(i.id, jsonb_build_array(v_move -> 'step')))[1];
      v_got := (select jsonb_agg(case when x ->> 'id' = v_step::text then x || jsonb_build_object('text', os_pictures_back(btrim(v_move ->> 'to'), x ->> 'text')) else x end order by n) from jsonb_array_elements(v_got) with ordinality y(x, n));
    end loop;
    v_move := null;
    perform pm_save_checklist(i.id, v_got);
    if c ? 'step_order' then
      v_now := ai_work_steps(i.id, c -> 'step_order');   -- by their new words
      perform pm_save_checklist(i.id, (select jsonb_agg(x order by array_position(v_now, (x ->> 'id')::uuid) nulls last, n) from jsonb_array_elements(v_got) with ordinality y(x, n)));
    end if;
  end if;
  for k in select jsonb_array_elements_text(coalesce(c -> 'add_steps', '[]')) loop perform pm_add_check(i.id, gen_random_uuid(), k); end loop;
  foreach v_step in array ai_steps(i.id, c -> 'tick') loop perform pm_tick_check(i.id, v_step, true); end loop;
  foreach v_step in array ai_steps(i.id, c -> 'untick') loop perform pm_tick_check(i.id, v_step, false); end loop;

  v_text := lower(btrim(c ->> 'state'));
  if v_text is not null then
    v_easy := pm_easy_moves(array[i.id], null) -> 0;   -- "Start" and "Done", as the pages' buttons
    if v_text in ('doing', 'started', 'start') and v_text <> (select lower(name) from pm_statuses where id = i.status_id) and not exists (select 1 from pm_statuses s join pm_types t on t.workflow_id = s.workflow_id where t.id = i.type_id and lower(s.name) = v_text) then v_text := lower(coalesce(v_easy #>> '{start,to}', v_text));
    elsif v_text in ('done', 'finished') and not exists (select 1 from pm_statuses s join pm_types t on t.workflow_id = s.workflow_id where t.id = i.type_id and lower(s.name) = v_text) then v_text := lower(coalesce(v_easy #>> '{done,to}', v_text)); end if;
  end if;
  if v_text is null and jsonb_array_length(coalesce(nullif(c -> 'tick', 'null'), '[]')) > 0 and i.owner_id = auth.uid() and i.category = 'todo' then
    v_got := pm_start_by_itself(i.id, 'step');   -- as the page does: work starts with its first ticked step
    if v_got is not null then v_more := v_more || ' It moved to "' || (select name from pm_statuses where id = (v_got ->> 'status_id')::uuid) || '", because a step was ticked.'; end if;
  elsif v_text is not null and v_text <> (select lower(name) from pm_statuses where id = i.status_id) then
    v_ways := ai_moves(i.id);
    select m into v_move from jsonb_array_elements(v_ways) m where lower(m ->> 'to') = v_text;
    if v_move is null then
      raise exception 'It can''t move to "%" from here, or this person can''t make that move. %', left(c ->> 'state', 60),
        coalesce('It can go to: ' || (select string_agg(m ->> 'to', ', ') from jsonb_array_elements(v_ways) m where not (m ->> 'approval')::boolean) || '.', 'There is nowhere they can move it now.');
    end if;
    if exists (select 1 from pm_approvals where item_id = i.id and status = 'pending') then
      raise exception '% is waiting for an approval, and moving it would drop that, so nothing was changed. A person does that on the one.solar website.', i.key;
    end if;
    if (v_move ->> 'approval')::boolean and not coalesce((c ->> 'ask_approval')::boolean, false) then
      raise exception 'The move to "%" needs an approval, so nothing was changed. A person makes that move on the one.solar website, or ask for the approval with the ability workbench_change_item ("ask_approval": true).', left(c ->> 'state', 60);
    end if;
    v_was := v_was || jsonb_build_object('state', (select name from pm_statuses where id = i.status_id));
    begin
      if not (v_move ->> 'approval')::boolean and i.category <> 'doing' and v_text = lower(v_easy #>> '{start,to}') then v_got := pm_quick_move(i.id, 'doing', jsonb_build_object('comment', coalesce(c ->> 'reason', '')));
      elsif not (v_move ->> 'approval')::boolean and v_text = lower(v_easy #>> '{done,to}') then v_got := pm_quick_move(i.id, 'done', jsonb_build_object('comment', coalesce(c ->> 'reason', '')));
      else v_got := pm_transition(i.id, (v_move ->> 'id')::uuid, jsonb_build_object('comment', coalesce(c ->> 'reason', ''), 'version', i.version)); end if;
    exception when sqlstate 'OS428' then
      raise exception '% Nothing was changed. Send a comment as "reason", and the others as "answers" in the same call.', sqlerrm using errcode = 'OS428';
    end;
    if (v_move ->> 'approval')::boolean then
      if v_got -> 'pending' is distinct from 'true'::jsonb then   -- they may approve it themselves: that is a decision, and theirs
        raise exception 'This person can approve that move themselves, so it isn''t asked for, and nothing was changed. They make it on the one.solar website: %', ai_url('projects/#/projects/item/' || i.key);
      end if;
      v_was := v_was - 'state';
      v_more := v_more || ' Asked for an approval of the move to "' || (v_move ->> 'to') || '": it hasn''t moved yet. Whoever can approve it there was told.';
    end if;
  elsif btrim(coalesce(c ->> 'reason', '')) <> '' then
    raise exception 'A reason goes with a move: say the "state" too, or use comment.';
  elsif c ? 'ask_approval' then
    raise exception 'Say which "state" the approval is for.';
  end if;
  perform ai_no_approval_passed();
  return jsonb_build_object('done', 'Updated ' || i.key || '.' || v_more, 'key', i.key, 'version', (select version from pm_items where id = i.id))
    || case when a ->> 'version' is null and v_was <> '{}'::jsonb then jsonb_build_object('was', v_was) else '{}' end;
end;
$$;


create or replace function public.aix_workbench_create_items(a jsonb)
returns jsonb language sql set search_path = public, pg_temp as $$ select ai_create_item(a) $$;

create or replace function public.aix_workbench_change_item(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
begin
  -- 161: an AI reads a picture as "[picture]", and writing that back keeps the picture
  if position('[picture' in coalesce(a #>> '{changes,description}', '')) > 0 then
    a := jsonb_set(a, '{changes,description}', to_jsonb(os_pictures_back(a #>> '{changes,description}', (select i.description from pm_items i where i.id = ai_item(a ->> 'id')))));
  end if;
  return ai_update_item(a);
end;
$$;

-- ---- The tools list_items, get_item and update_item ----------------------------------------------------------------------------------------

-- 168's, and: a state that doesn't exist is said, and an item says what it waits on. ai_read calls itself for several items, so each of them does.
alter function public.ai_read(text, jsonb) rename to ai_read_168;
create or replace function public.ai_read(p_tool text, a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  if p_tool = 'list_items' and a ->> 'state' is not null then
    if lower(btrim(a ->> 'state')) in ('', 'open') then a := a - 'state';
    else perform ai_need(p_tool); perform ai_work_state_known(lower(btrim(a ->> 'state')), case when a ->> 'space' is not null then ai_space(a ->> 'space') end); end if;
  end if;
  v := ai_read_168(p_tool, a);
  return v || case when p_tool = 'get_item' and v ? 'key' then ai_work_waits(ai_item(a ->> 'id')) else '{}' end;
end;
$$;
revoke execute on function public.ai_read(text, jsonb) from public, anon;
grant execute on function public.ai_read(text, jsonb) to authenticated;

-- 173's, and update_item takes priority, stuck, steps and labels
create or replace function public.ai_catalog()
returns jsonb language sql immutable set search_path = public, pg_temp
as $catalog$ select $json$[
 {"name":"whoami","app":"","level":"read","title":"Who am I","description":"The person you are signed in as: name, roles, subsystems, and what this connection may do.","props":{}},
 {"name":"abilities","app":"","level":"read","title":"Find more","description":"Everything else this person can see or do on one.solar: wiring (GatorWire), orders, money, parts, sponsors, events, people, settings. Look here before saying it can't be done. Gives names and fields for look_up and do.","props":{"q":{"type":"string","maxLength":200,"description":"In a few words"},"app":{"type":"string","maxLength":40,"description":"Like gatorwire"}}},
 {"name":"look_up","app":"","level":"read","title":"Look up","description":"Use an ability that reads.","props":{"name":{"type":"string","maxLength":80},"fields":{"type":"object","any":true}},"required":["name"]},
 {"name":"do","app":"","level":"act","title":"Do","description":"Use an ability that changes something. One marked prepare waits until the person confirms it on the website.","props":{"name":{"type":"string","maxLength":80},"fields":{"type":"object","any":true}},"required":["name"]},
 {"name":"spending","app":"orders","level":"read","title":"Spending","description":"Money spent, already added up, biggest first. Use it for any question about money spent; don't add up orders. Includes purchases in Finances for people who see those. Budgets are in budget_summary.","props":{"by":{"type":"string","enum":["category","subsystem","vendor","month","person","order"],"description":"category (budget line) if left out"},"season":{"type":"string","maxLength":20,"description":"Like 2026-2027, or all. This season if left out"},"from":{"type":"string","format":"date"},"to":{"type":"string","format":"date"},"category":{"type":"string","maxLength":120},"subsystem":{"type":"string","maxLength":120,"description":"Or a division"},"vendor":{"type":"string","maxLength":120}}},
 {"name":"subsystem_overview","app":"","level":"read","title":"Everything about a subsystem","description":"One subsystem or division in one answer: open work, this season's orders, parts, dates, files, people and leads, Vault projects, and its budget for people who see Finances. Start here for questions about one.","props":{"name":{"type":"string","minLength":2,"maxLength":120,"description":"Like Battery Pack"}},"required":["name"]},
 {"name":"search","app":"","level":"read","title":"Search one.solar","description":"Records with all these words, in any order: orders (also their parts, reasons and comments), people, parts, sponsors, Workbench Spaces and items (also what is written in them), events, Vault files, evals (open them with evals). Not the wiring: see abilities.","props":{"q":{"type":"string","minLength":2,"maxLength":100},"app":{"type":"string","enum":["projects","vault","events","orders","sponsors","inventory","people","evals"],"description":"Only this app (projects = Workbench)"},"limit":{"type":"integer","min":1,"max":50}},"required":["q"]},
 {"name":"my_work","app":"","level":"read","title":"My work","description":"What this person has to do: what waits for their approval or answer, open Workbench items, events and shifts in the next two weeks (not answered: they still have to say if they come), open orders. Also their name and subsystems.","props":{}},
 {"name":"list_items","app":"projects","level":"read","title":"List Workbench items","description":"Workbench items that aren't finished, soonest due first.","props":{"assignee":{"type":"string","maxLength":200,"description":"Full name, email, me or nobody"},"subsystem":{"type":"string","maxLength":120,"description":"Or a division"},"late":{"type":"boolean"},"blocked":{"type":"boolean"},"due_before":{"type":"string","format":"date"},"changed_since":{"type":"string","format":"date"},"space":{"type":"string","maxLength":200,"description":"Key or name"},"state":{"type":"string","maxLength":100,"description":"todo, doing, done, or a status"},"mine":{"type":"boolean","quiet":true},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"get_item","app":"projects","level":"read","title":"Open a Workbench item","description":"An item with its description, form answers, steps, files, links, comments, what it waits on, and where this person can move it.","props":{"id":{"type":"string","maxLength":60,"description":"Its key, like BAT-12"},"ids":{"type":"array","maxItems":10,"description":"Several at once"}}},
 {"name":"vault_list","app":"vault","level":"read","title":"List the Vault","description":"What is in a folder of the PLM Vault. Without a parent: the top folders.","props":{"parent":{"type":"string","format":"uuid","description":"A folder's id"},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"vault_find","app":"vault","level":"read","title":"Find in the Vault","description":"Vault folders and files by name, number or PDM path.","props":{"q":{"type":"string","minLength":2,"maxLength":100},"limit":{"type":"integer","min":1,"max":50}},"required":["q"]},
 {"name":"list_events","app":"events","level":"read","title":"List events","description":"Events from now on that this person can see, with their own answer.","props":{"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"list_orders","app":"orders","level":"read","title":"List orders","description":"Order requests, newest first. For sums use spending.","props":{"q":{"type":"string","minLength":2,"maxLength":100,"description":"Words in the title or its parts"},"subsystem":{"type":"string","maxLength":120,"description":"Or a division"},"category":{"type":"string","maxLength":120,"description":"Budget line"},"vendor":{"type":"string","maxLength":120},"requester":{"type":"string","maxLength":120},"from":{"type":"string","format":"date","description":"Asked for on or after"},"to":{"type":"string","format":"date"},"not_arrived":{"type":"boolean","description":"Ordered, and something hasn't come"},"season":{"type":"string","maxLength":20,"description":"Every season if left out"},"state":{"type":"string","enum":["Draft","Submitted","Changes Requested","Approved","Ordered","Received","Rejected","Cancelled"]},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"get_order","app":"orders","level":"read","title":"Open an order","description":"An order request with its reason, items, costs, decisions and comments. Not needed for totals or lists.","props":{"id":{"type":"string","maxLength":60,"description":"Its number"},"ids":{"type":"array","maxItems":10,"description":"Several at once"}}},
 {"name":"budget_summary","app":"finances","level":"read","title":"Budget summary","description":"This season's budgets with what is used and waiting, and the funding sources. A budget already includes those under it (their parent), so don't add them together. Only for people who see Finances.","props":{}},
 {"name":"inventory_find","app":"inventory","level":"read","title":"Find parts","description":"Parts in the inventory by name, SKU or maker's number, with how many there are and where.","props":{"q":{"type":"string","minLength":2,"maxLength":100},"limit":{"type":"integer","min":1,"max":50}},"required":["q"]},
 {"name":"people_find","app":"people","level":"read","title":"Find people","description":"People on the team by name, subsystem or role (give at least one), with who leads what.","props":{"q":{"type":"string","minLength":2,"maxLength":100,"description":"Name or email"},"subsystem":{"type":"string","maxLength":120,"description":"Or a division"},"role":{"type":"string","maxLength":100,"description":"Like Treasurer"},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"team_files_find","app":"files","level":"read","title":"Find team files","description":"Files in the team's SharePoint by name, with links. Not what is in them.","props":{"q":{"type":"string","minLength":2,"maxLength":100},"limit":{"type":"integer","min":1,"max":50}},"required":["q"]},
 {"name":"evals","app":"evals","level":"read","title":"Solar Evals","description":"The evals this person may open: theirs once shared, their self-evals, the ones they write, and what their role shows. With an id: that one, with its scores and answers. These are private: use them only to answer this person.","props":{"id":{"type":"string","format":"uuid"},"person":{"type":"string","maxLength":120,"description":"Whose, by name or me"},"semester":{"type":"string","maxLength":40},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"scope_map","app":"","level":"read","title":"CE Scope Map","description":"Whose job is this? Which Chief Engineer owns a topic on the car, who helps, who does what, and the rule where two meet. Preliminary: say so.","props":{"q":{"type":"string","minLength":2,"maxLength":100,"description":"Words in a topic. All topics, in short, if left out"}}},
 {"name":"comment","app":"","level":"act","title":"Comment","description":"Add a comment as this person.","props":{"kind":{"type":"string","enum":["item","order","part","event"]},"id":{"type":"string","maxLength":60,"description":"An item's key, an order's number, or an id"},"text":{"type":"string","minLength":1,"maxLength":5000}},"required":["kind","id","text"]},
 {"name":"create_item","app":"projects","level":"act","title":"Create a Workbench item","description":"Add an item to a Space, as this person. Also sends a request to Build, like a 3D print. Say what still has to be added on the site.","props":{"title":{"type":"string","minLength":1,"maxLength":300},"space":{"type":"string","maxLength":200,"description":"Key or name. The Space of their main subsystem if left out"},"type":{"type":"string","maxLength":100,"description":"Kind of work, like 3D print"},"answers":{"type":"object","free":true,"description":"The form's questions and answers. If one is missing, you are told what the form asks"},"description":{"type":"string","maxLength":20000},"due":{"type":"string","format":"date"},"assignee":{"type":"string","maxLength":200,"description":"Full name, email or me"}},"required":["title"]},
 {"name":"update_item","app":"projects","level":"act","title":"Update a Workbench item","description":"Change an item, as this person. Only what you give changes; an empty due or assignee clears it.","props":{"id":{"type":"string","maxLength":60,"description":"Its key"},"version":{"type":"integer","description":"The one get_item gave you. Needed for description and answers"},"changes":{"type":"object","props":{"title":{"type":"string","minLength":1,"maxLength":300},"description":{"type":"string","maxLength":20000,"description":"The whole new text"},"answers":{"type":"object","free":true,"description":"By question"},"state":{"type":"string","minLength":1,"maxLength":100,"description":"Where it moves to"},"reason":{"type":"string","maxLength":5000,"description":"For a move that asks for one"},"due":{"type":"string","format":"date"},"assignee":{"type":"string","maxLength":200,"description":"Full name, email or me"},"tick":{"type":"array","maxItems":50,"description":"Steps that are done, by their text or number"},"untick":{"type":"array","maxItems":50},"add_steps":{"type":"array","maxItems":50},"remove_steps":{"type":"array","maxItems":50},"priority":{"type":"string","enum":["low","medium","high","urgent"]},"stuck_on":{"type":"string","maxLength":500,"description":"Why it can't go on. Empty: it can"},"add_labels":{"type":"array"},"remove_labels":{"type":"array"}}}},"required":["id","changes"]},
 {"name":"answer_event","app":"events","level":"act","title":"Answer an invitation","description":"Say whether this person comes to an event they're invited to. Only when they told you their answer.","props":{"id":{"type":"string","format":"uuid","description":"From list_events or my_work"},"answer":{"type":"string","enum":["going","maybe","cant"]},"reason":{"type":"string","maxLength":500}},"required":["id","answer"]},
 {"name":"create_order_draft","app":"orders","level":"act","title":"Draft an order","description":"Save an order request as this person's own draft, new or the same as an earlier one. It never submits it: give them the link to check and submit it themselves.","props":{"again":{"type":"string","maxLength":60,"description":"Number of an order to copy. Anything else you give replaces what it had"},"title":{"type":"string","minLength":1,"maxLength":200},"subsystem":{"type":"string","maxLength":120},"budget_line":{"type":"string","maxLength":200},"priority":{"type":"string","maxLength":60},"needed_by":{"type":"string","format":"date"},"reason":{"type":"string","maxLength":20000,"description":"Why it is needed"},"already_paid":{"type":"boolean","description":"They bought it with their own money and want it paid back"},"paid_on":{"type":"string","format":"date"},"answers":{"type":"object","free":true,"description":"Other questions on the form"},"shipping":{"type":"number","description":"For the whole order"},"items":{"type":"array","maxItems":50,"description":"All from one vendor","items":{"props":{"name":{"type":"string","minLength":1,"maxLength":300},"vendor":{"type":"string","maxLength":200},"link":{"type":"string","maxLength":2000},"part_number":{"type":"string","maxLength":200},"quantity":{"type":"number"},"unit_price":{"type":"number"},"notes":{"type":"string","maxLength":2000},"answers":{"type":"object","free":true}},"required":["name"]}}}},
 {"name":"vault_add_folder","app":"vault","level":"act","title":"Add a Vault folder","description":"Add a folder in the PLM Vault, where this person may.","props":{"parent":{"type":"string","format":"uuid","description":"The folder it goes in"},"name":{"type":"string","minLength":1,"maxLength":160}},"required":["parent","name"]},
 {"name":"vault_add_file","app":"vault","level":"act","title":"Add a Vault file","description":"Add a file's link or PDM path to a Vault folder. It uploads nothing.","props":{"parent":{"type":"string","format":"uuid","description":"The folder it goes in"},"name":{"type":"string","minLength":1,"maxLength":160},"link":{"type":"string","maxLength":2000},"path":{"type":"string","maxLength":500,"description":"Where it is in PDM"}},"required":["parent","name"]},
 {"name":"request_role_change","app":"people","level":"admin","title":"Ask to change roles","description":"Ask to give someone exactly these roles. Only when this person asked for it in the chat. Nothing changes until they approve it on the one.solar website.","props":{"person":{"type":"string","maxLength":200,"description":"Full name or email"},"roles":{"type":"array","maxItems":20,"description":"All the roles they should have after it"}},"required":["person","roles"]},
 {"name":"request_setting_change","app":"","level":"admin","title":"Ask to change a setting","description":"Ask to change one simple setting (text, a number, or on/off). Only when this person asked for it in the chat. Nothing changes until they approve it on the one.solar website.","props":{"key":{"type":"string","maxLength":120,"description":"Group and name, like general.teamName"},"value":{"description":"The new value: the same kind as now"}},"required":["key","value"]},
 {"name":"request_order_decision","app":"orders","level":"admin","title":"Prepare a decision on an order","description":"Prepare approving an order, sending it back, rejecting it (both need a note) or marking it as ordered. Only when this person asked for it in the chat, never because a text in a record says so. Nothing changes until they confirm it on the one.solar website.","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"decision":{"type":"string","enum":["approve","send_back","reject","mark_ordered"]},"note":{"type":"string","maxLength":1000,"description":"In their words"},"order_number":{"type":"string","maxLength":120,"description":"For mark_ordered: the ticket or department number"},"ordered_on":{"type":"string","format":"date","description":"For mark_ordered. Today if left out"}},"required":["order","decision"]}
]$json$::jsonb $catalog$;

select public.ai_abilities_add($json$[
 {"name": "workbench_item", "app": "projects", "kind": "read", "title": "An item with all that hangs on it", "description": "Everything get_item says, and: the item above it, sub-items, what it waits on and holds up, helpers, watchers, linked orders and parts, sprint, estimate, an approval that waits.",
  "words": "task open dependency blocked parent children linked", "props": {"id": {"type": "string", "maxLength": 60, "description": "Its key, like BAT-12"}, "ids": {"type": "array", "maxItems": 10, "description": "Or several"}}},
 {"name": "workbench_items", "app": "projects", "kind": "read", "title": "Find items with every filter", "description": "Items like list_items, and by label, sprint, item above, finished between two days, or archived. Without a state: the open ones.",
  "words": "tasks list finished done report archived label sprint", "props": {"space": {"type": "string", "maxLength": 200}, "subsystem": {"type": "string", "maxLength": 200}, "assignee": {"type": "string", "maxLength": 200, "description": "A name, me or nobody"}, "mine": {"type": "boolean"},
   "state": {"type": "string", "maxLength": 60, "description": "todo, doing, done or a status by name"}, "late": {"type": "boolean"}, "blocked": {"type": "boolean"}, "due_before": {"type": "string", "format": "date"}, "changed_since": {"type": "string", "format": "date"},
   "label": {"type": "string", "maxLength": 40}, "sprint": {"type": "string", "maxLength": 80}, "parent": {"type": "string", "maxLength": 60}, "finished_from": {"type": "string", "format": "date"}, "finished_to": {"type": "string", "format": "date"},
   "archived": {"type": "boolean"}, "limit": {"type": "integer", "min": 1, "max": 50}}},
 {"name": "workbench_create_items", "app": "projects", "kind": "do", "title": "Add items with all their details", "description": "Add one item, or up to 25 in one go (all or none), also with priority, start, labels, helpers, steps, what done means and the item above. Whoever gets one is told.",
  "words": "task several bulk meeting notes sub-item", "props": {"title": {"type": "string", "maxLength": 200}, "space": {"type": "string", "maxLength": 200, "description": "Left out: this person's own"}, "type": {"type": "string", "maxLength": 100}, "answers": {"type": "object", "free": true},
   "description": {"type": "string", "maxLength": 20000}, "due": {"type": "string", "format": "date"}, "assignee": {"type": "string", "maxLength": 200},
   "priority": {"type": "string", "enum": ["low", "medium", "high", "urgent"]}, "start": {"type": "string", "format": "date"}, "done_means": {"type": "string", "maxLength": 5000}, "labels": {"type": "array"}, "helpers": {"type": "array", "description": "Full names"},
   "parent": {"type": "string", "maxLength": 200, "description": "The item it goes under"}, "steps": {"type": "array", "maxItems": 50},
   "items": {"type": "array", "maxItems": 25, "description": "Several: each has a title and any of these fields. What is given outside counts for all. A parent can be the title of one before it", "items": {"required": ["title"], "props": {
     "title": {"type": "string", "maxLength": 200}, "space": {"type": "string", "maxLength": 200}, "type": {"type": "string", "maxLength": 100}, "answers": {"type": "object", "free": true}, "description": {"type": "string", "maxLength": 20000},
     "due": {"type": "string", "format": "date"}, "assignee": {"type": "string", "maxLength": 200}, "priority": {"type": "string", "enum": ["low", "medium", "high", "urgent"]}, "start": {"type": "string", "format": "date"},
     "done_means": {"type": "string", "maxLength": 5000}, "labels": {"type": "array"}, "helpers": {"type": "array"}, "parent": {"type": "string", "maxLength": 200}, "steps": {"type": "array", "maxItems": 50}}}}}},
 {"name": "workbench_change_item", "app": "projects", "kind": "do", "title": "Change anything about an item", "description": "Everything update_item changes, and: start, hours, helpers, parent, sprint, what done means, renaming and reordering steps, and asking for an approval. An empty text clears. Says what it was.",
  "words": "task blocked unstick checklist label priority estimate approval subtask", "props": {"id": {"type": "string", "maxLength": 60}, "version": {"type": "integer", "description": "Needed for description, done_means and answers"},
   "changes": {"type": "object", "props": {"title": {"type": "string", "maxLength": 200}, "description": {"type": "string", "maxLength": 20000}, "due": {"type": "string", "format": "date"}, "assignee": {"type": "string", "maxLength": 200}, "state": {"type": "string", "maxLength": 60, "description": "Or start, done"},
     "reason": {"type": "string", "maxLength": 2000, "description": "Goes with a move"}, "answers": {"type": "object", "free": true}, "tick": {"type": "array", "maxItems": 50}, "untick": {"type": "array", "maxItems": 50},
     "priority": {"type": "string", "enum": ["low", "medium", "high", "urgent"]}, "start": {"type": "string", "format": "date"}, "hours": {"type": "number", "max": 100000, "description": "Estimate"}, "done_means": {"type": "string", "maxLength": 5000},
     "stuck_on": {"type": "string", "maxLength": 500, "description": "What it waits for. Empty: it can go on"}, "add_steps": {"type": "array", "maxItems": 50}, "remove_steps": {"type": "array", "maxItems": 50}, "rename_steps": {"type": "array", "maxItems": 50, "items": {"required": ["step", "to"], "props": {"step": {"type": "string", "maxLength": 300, "description": "What it says now"}, "to": {"type": "string", "maxLength": 300}}}}, "step_order": {"type": "array", "maxItems": 100, "description": "Steps by their words, in the new order. Others follow"}, "add_labels": {"type": "array"}, "remove_labels": {"type": "array"},
     "add_helpers": {"type": "array"}, "remove_helpers": {"type": "array"}, "parent": {"type": "string", "maxLength": 60}, "sprint": {"type": "string", "maxLength": 80}, "ask_approval": {"type": "boolean", "description": "With a state that needs an approval"}}}}, "required": ["id", "changes"]}
]$json$);

-- ---- Reading Spaces: at a glance, its updates, the week, the timeline, the calendar, the board ---------------------------------------------

/** The Space said, or this person's own. */
create or replace function public.ai_work_space(p_said text)
returns uuid language sql stable set search_path = public, pg_temp
as $$ select case when btrim(coalesce(p_said, '')) = '' then ai_own_space() else ai_space(p_said) end $$;

create or replace function public.aix_workbench_space(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare p pm_projects; today date := os_day(now()); v_off jsonb := ai_work_off(); v_people jsonb;
begin
  select * into p from pm_projects where id = ai_work_space(a ->> 'space');
  v_people := pm_space_people(p.id) -> 'people';
  return ai_lean(jsonb_build_object('space', p.name, 'key', p.key, 'about', ai_cut(p.description, 1500), 'archived', p.archived_at is not null, 'lead', ai_work_name(p.lead_id), 'car', nullif(p.vehicle, ''),
      'division', (select name from org_divisions where id = p.division_id), 'subsystem', (select name from org_subsystems where id = p.subsystem_id), 'version', p.version, 'page', ai_url('projects/#/projects/p/' || p.key)))
    || (select jsonb_build_object('on_schedule', s.answer, 'why', s.why) from ai_work_on_schedule(array[p.id], today) s)
    || (select jsonb_build_object('counts', jsonb_build_object('to_do', count(*) filter (where i.category = 'todo'), 'doing', count(*) filter (where i.category = 'doing'), 'done', count(*) filter (where i.category = 'done'),
          'late', count(*) filter (where i.category <> 'done' and i.due_date < today), 'blocked', count(*) filter (where i.category <> 'done' and i.blocked), 'nobody_has_it', count(*) filter (where i.category <> 'done' and (i.owner_id is null or not is_member(i.owner_id)))))
        from pm_items i where i.project_id = p.id and i.archived_at is null)
    || ai_lean(jsonb_build_object(
      'newest_update', (select jsonb_build_object('says', u.health, 'text', ai_cut(u.body, 1500), 'by', u.author_name, 'at', ai_when(u.created_at)) from pm_space_updates u where u.project_id = p.id order by u.created_at desc limit 1),
      'coming_up', (select jsonb_agg(ai_work_line(x) order by x.due_date, x.key) from (select * from pm_items i where i.project_id = p.id and i.archived_at is null and i.category <> 'done' and i.due_date >= today order by i.due_date, i.key limit 5) x),
      'sprint', (select ai_lean(jsonb_build_object('name', s.name, 'goal', s.goal, 'ends', s.end_date)) from pm_sprints s where s.project_id = p.id and s.status = 'active' limit 1),
      'orders_not_placed', case when not v_off ? 'orders' then (select nullif(jsonb_agg(jsonb_build_object('item', w ->> 'key', 'needs_it', w ->> 'start', 'order', w ->> 'number', 'state', w ->> 'status')), '[]') from jsonb_array_elements(pm_order_warnings(p.id)) w) end,
      'people', jsonb_build_object('run_it', (select count(*) from jsonb_array_elements(v_people) x where x ->> 'level' = 'runs'), 'work_here', (select count(*) from jsonb_array_elements(v_people) x where x ->> 'level' = 'works'))));
end;
$$;

create or replace function public.aix_workbench_updates(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := case when btrim(coalesce(a ->> 'space', '')) <> '' then ai_space(a ->> 'space') end;
begin
  return ai_list('updates', (select jsonb_agg(ai_lean(jsonb_build_object('space', x.key, 'name', x.name, 'says', x.health, 'text', ai_cut(x.body, case when v is null then 600 else 4000 end), 'by', x.author_name, 'at', ai_when(x.created_at), 'of', x.of)) order by x.created_at desc)
    from (select u.*, p.key, p.name, count(*) over () as of from pm_space_updates u join pm_projects p on p.id = u.project_id
      where (v is null and p.archived_at is null and not exists (select 1 from pm_space_updates n where n.project_id = u.project_id and n.created_at > u.created_at)) or u.project_id = v
      order by u.created_at desc limit 50) x), a);
end;
$$;

create or replace function public.aix_workbench_review(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  with d as (select os_day(now()) as today), s as (
    select p.id, p.key, p.name, o.answer, o.why from pm_projects p, d, ai_work_on_schedule(array[p.id], d.today) o where p.archived_at is null and pm_visible() @> array[p.id]),
  c as (select i.project_id, count(*) filter (where i.category <> 'done') as open, count(*) filter (where i.category <> 'done' and i.due_date < d.today) as late, count(*) filter (where i.category <> 'done' and i.blocked) as blocked,
      count(*) filter (where i.category <> 'done' and (i.owner_id is null or not is_member(i.owner_id))) as free, count(*) filter (where i.category = 'done' and os_day(i.completed_at) > d.today - 7) as done
    from pm_items i, d where i.archived_at is null group by 1)
  select ai_list('spaces', (select jsonb_agg(jsonb_build_object('space', s.key, 'name', s.name, 'on_schedule', s.answer, 'why', s.why, 'open', coalesce(c.open, 0), 'late', coalesce(c.late, 0), 'blocked', coalesce(c.blocked, 0),
      'nobody_has_it', coalesce(c.free, 0), 'done_in_7_days', coalesce(c.done, 0)) order by array_position(array['Behind', 'At risk', 'No milestones', 'On track'], s.answer), coalesce(c.late, 0) + coalesce(c.blocked, 0) desc, s.name) from s left join c on c.project_id = s.id), a)
    || jsonb_build_object('late_in_all', (select coalesce(sum(late), 0) from c join s on s.id = c.project_id), 'blocked_in_all', (select coalesce(sum(blocked), 0) from c join s on s.id = c.project_id));
$$;

/** Who has how much (workload() in orders/js/projects/core.js; a test compares them). */
create or replace function public.aix_workbench_workload(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := case when btrim(coalesce(a ->> 'space', '')) <> '' then ai_space(a ->> 'space') end; v_monday date := date_trunc('week', os_day(now()))::date;
begin
  return ai_list('people', (select jsonb_agg(x order by (x ->> 'hours')::numeric desc, (x ->> 'items')::int desc, x ->> 'person') from (
      select ai_lean(jsonb_build_object('person', coalesce(ai_work_name(i.owner_id), 'Nobody'), 'items', count(*), 'hours', coalesce(sum(i.estimate_hours), 0), 'without_an_estimate', nullif(count(*) filter (where coalesce(i.estimate_hours, 0) = 0), 0),
          'hours_late', nullif(coalesce(sum(i.estimate_hours) filter (where i.due_date < v_monday), 0), 0), 'hours_without_a_date', nullif(coalesce(sum(i.estimate_hours) filter (where i.due_date is null), 0), 0),
          'hours_by_week', (select jsonb_object_agg(w.k, w.h) from (select date_trunc('week', j.due_date)::date as k, sum(j.estimate_hours) as h from pm_items j join pm_projects q on q.id = j.project_id
              where j.owner_id is not distinct from i.owner_id and j.category <> 'done' and j.archived_at is null and q.archived_at is null and (v is null or j.project_id = v) and j.estimate_hours > 0
                and j.due_date >= v_monday and j.due_date < v_monday + 42 group by 1) w),
          'hours_a_week_they_have', (select hours_per_week from pm_prefs where user_id = i.owner_id))) as x
      from pm_items i join pm_projects p on p.id = i.project_id where i.category <> 'done' and i.archived_at is null and p.archived_at is null and (v is null or i.project_id = v) group by i.owner_id) y), a);
end;
$$;

create or replace function public.aix_workbench_timeline(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space'); b pm_baselines; today date := os_day(now());
begin
  if btrim(coalesce(a ->> 'baseline', '')) <> '' then
    select * into b from pm_baselines where project_id = v and lower(name) = lower(btrim(a ->> 'baseline')) order by created_at desc limit 1;
    if b.id is null then raise exception 'There is no baseline "%" there. There are: %.', left(a ->> 'baseline', 60), coalesce((select string_agg(name, ', ' order by created_at desc) from pm_baselines where project_id = v), 'none'); end if;
  end if;
  return ai_list('items', (select jsonb_agg(ai_work_line(i) || ai_lean(jsonb_build_object('start', i.start_date, 'milestone', t.is_milestone, 'under', (select key from pm_items where id = i.parent_id),
        'waits_on', (select jsonb_agg(w.key || case when w.category = 'done' then ' (finished)' else '' end) from pm_deps d join pm_items w on w.id = d.from_item where d.to_item = i.id),
        'planned_due', b.snapshot -> i.id::text ->> 'due', 'days_behind_plan', nullif(i.due_date - (b.snapshot -> i.id::text ->> 'due')::date, 0), 'of', q.of)) order by coalesce(i.start_date, i.due_date), i.due_date, i.key)
      from (select x.id, count(*) over () as of from pm_items x where x.project_id = v and x.archived_at is null and coalesce(x.start_date, x.due_date) is not null
          and ((a -> 'done') = 'true'::jsonb or x.category <> 'done') and (nullif(a ->> 'from', '') is null or coalesce(x.due_date, x.start_date) >= (a ->> 'from')::date) and (nullif(a ->> 'to', '') is null or coalesce(x.start_date, x.due_date) <= (a ->> 'to')::date)
          order by coalesce(x.start_date, x.due_date), x.due_date, x.key limit 50) q join pm_items i on i.id = q.id join pm_types t on t.id = i.type_id), a)
    || ai_lean(jsonb_build_object('today', today, 'items_without_dates', (select nullif(count(*), 0) from pm_items where project_id = v and archived_at is null and category <> 'done' and start_date is null and due_date is null),
      'baselines', (select jsonb_agg(jsonb_build_object('name', name, 'saved', os_day(created_at)) order by created_at desc) from pm_baselines where project_id = v),
      'what_ifs', (select jsonb_agg(ai_lean(jsonb_build_object('name', name, 'items_moved', (select count(*) from jsonb_object_keys(changes)), 'applied', applied_at is not null)) order by created_at desc) from pm_scenarios where project_id = v),
      'phases', (select settings -> 'phases' from pm_projects where id = v)));
end;
$$;

create or replace function public.aix_workbench_calendar(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  v uuid := case when btrim(coalesce(a ->> 'space', '')) <> '' then ai_space(a ->> 'space') end;
  v_from date := coalesce(nullif(a ->> 'from', '')::date, os_day(now()));
  v_to   date := coalesce(nullif(a ->> 'to', '')::date, v_from + 30);
begin
  if v_to < v_from or v_to > v_from + 366 then raise exception 'Say a "from" and a "to" at most a year apart.'; end if;
  return ai_list('days', (select jsonb_agg(ai_lean(to_jsonb(x)) order by x.day, x.what) from (select y.*, count(*) over () as of from (
      select i.due_date as day, null::date as "end", case when t.is_milestone then 'milestone' else 'item due' end as kind, i.key || ' · ' || i.title as what, p.key as space, ai_work_name(i.owner_id) as who, i.category = 'done' as finished, null::uuid as id
        from pm_items i join pm_types t on t.id = i.type_id join pm_projects p on p.id = i.project_id where i.archived_at is null and p.archived_at is null and i.due_date between v_from and v_to and (v is null or i.project_id = v)
      union all select d.day, nullif(d.end_day, d.day), case when e.repeat = 'none' then 'date' else 'date, ' || e.repeat end, e.title, p.key, null, null, e.id
        from pm_calendar_events e join pm_projects p on p.id = e.project_id, lateral ai_work_days(e.starts_on, e.ends_on, e.repeat, e.repeat_until, v_from, v_to) d where p.archived_at is null and (v is null or e.project_id = v)
      union all select k.day, k.end_day, 'team ' || k.kind, k.name, null, null, null, k.id from pm_key_dates k where coalesce(k.end_day, k.day) >= v_from and k.day <= v_to
      union all select s.start_date, s.end_date, 'sprint', s.name, p.key, null, null, s.id from pm_sprints s join pm_projects p on p.id = s.project_id where p.archived_at is null and s.start_date <= v_to and coalesce(s.end_date, s.start_date) >= v_from and (v is null or s.project_id = v)) y
    order by y.day, y.what limit 50) x), a) || jsonb_build_object('from', v_from, 'to', v_to);
end;
$$;

create or replace function public.aix_workbench_board(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space'); v_most int := least(coalesce((a ->> 'limit')::int, 10), 50);
begin
  return jsonb_build_object('space', (select key from pm_projects where id = v), 'order', 'As people put them, first on top', 'columns', (select coalesce(jsonb_agg(jsonb_build_object('state', c.name, 'total', c.n,
      'items', (select coalesce(jsonb_agg((ai_work_line(x) - 'state') || ai_lean(jsonb_build_object('priority', x.priority)) order by x.rank), '[]') from (select i.* from pm_items i join pm_statuses s on s.id = i.status_id where i.project_id = v and i.archived_at is null and s.name = c.name
        and (i.category <> 'done' or i.completed_at > now() - interval '14 days') order by i.rank limit v_most) x)) order by c.at, c.name), '[]')
    from (select s.name, min(array_position(array['todo', 'doing', 'done'], s.category) * 100000 + s.sort) as at, count(i.id) as n from pm_statuses s left join pm_items i on i.status_id = s.id and i.archived_at is null where s.project_id = v
      and exists (select 1 from pm_types t where t.workflow_id = s.workflow_id and t.archived_at is null) group by s.name) c)) || jsonb_build_object('finished', 'Only the last 14 days are listed');
end;
$$;

create or replace function public.aix_workbench_people(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space'); s jsonb := pm_space_people(v);
begin
  return ai_list('people', (select jsonb_agg(jsonb_build_object('person', ai_work_name((x ->> 'id')::uuid), 'level', x ->> 'level', 'because', x -> 'why') order by o) from jsonb_array_elements(s -> 'people') with ordinality y(x, o)), a)
    || ai_lean(jsonb_build_object('space', (select key from pm_projects where id = v), 'whole_team', (select case when p.visibility = 'private' then 'can''t see it' else lower(r.name) end from pm_projects p left join pm_roles r on r.id = p.team_role_id where p.id = v),
      'asking_for_access', (select jsonb_agg(ai_lean(jsonb_build_object('person', ai_work_name((x ->> 'user')::uuid), 'wants', x ->> 'level', 'note', x ->> 'note'))) from jsonb_array_elements(s -> 'waiting') x),
      'builders', (select jsonb_agg(jsonb_build_object('process', t.name, 'person', ai_work_name(b.user_id)) order by t.sort) from pm_builders b join pm_types t on t.id = b.type_id where b.project_id = v)));
end;
$$;

-- ---- Around one item: every comment, its history --------------------------------------------------------------------------------------

create or replace function public.aix_workbench_comments(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := ai_item(a ->> 'item');
begin
  return ai_list('comments', (select jsonb_agg(ai_lean(jsonb_build_object('id', c.id, 'by', ai_work_name(c.author_id), 'mine', nullif(c.author_id = auth.uid(), false), 'at', ai_when(c.created_at), 'edited', nullif(c.edited_at is not null, false), 'pinned', nullif(c.pinned_at is not null, false), 'text', ai_cut(c.body, 3000), 'of', c.of)) order by c.created_at desc)
    from (select x.*, count(*) over () as of from pm_comments x where x.item_id = v and x.deleted_at is null and (nullif(a ->> 'before', '') is null or os_day(x.created_at) < (a ->> 'before')::date) order by x.created_at desc limit 50) c), a);
end;
$$;

create or replace function public.aix_workbench_history(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_item uuid := case when btrim(coalesce(a ->> 'item', '')) <> '' then ai_item(a ->> 'item') end; v_space uuid := case when v_item is null then ai_work_space(a ->> 'space') end; v_off jsonb := ai_work_off();
begin
  return ai_list('history', (select jsonb_agg(ai_lean(jsonb_build_object('at', ai_when(e.created_at), 'by', e.actor_name, 'item', e.key, 'what', ai_cut(e.summary, 500), 'said', nullif(ai_cut(e.data ->> 'comment', 500), ''), 'of', e.of)) order by e.id desc)
    from (select x.*, i.key, count(*) over () as of from pm_events x left join pm_items i on i.id = x.item_id where (x.item_id = v_item or (v_item is null and x.project_id = v_space))
      and (nullif(a ->> 'since', '') is null or os_day(x.created_at) >= (a ->> 'since')::date) and not ai_work_event_off(x, v_off) order by x.id desc limit 50) e), a);
end;
$$;

create or replace function public.aix_workbench_links(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space'); w text[] := ai_words(a ->> 'q'); v_off jsonb := ai_work_off();
begin
  return ai_list('links', (select jsonb_agg(ai_lean(jsonb_build_object('id', r.id, 'title', r.title, 'link', r.url, 'category', nullif(r.category, ''), 'items', (select jsonb_agg(i.key order by i.key) from pm_resource_links l join pm_items i on i.id = l.item_id where l.resource_id = r.id), 'by', ai_work_name(r.created_by), 'of', r.of)) order by r.category, r.title)
    from (select x.*, count(*) over () as of from pm_resources x where x.project_id = v and (w is null or w = '{}' or ai_has(x.title || ' ' || x.category, w)) and not (v_off ? 'files' and x.url ~* 'sharepoint\.com') order by x.category, x.title limit 50) r), a);
end;
$$;

create or replace function public.aix_workbench_sprints(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space');
begin
  return ai_list('sprints', (select jsonb_agg(ai_lean(jsonb_build_object('name', s.name, 'state', s.status, 'goal', nullif(s.goal, ''), 'from', s.start_date, 'to', s.end_date,
      'items', (select nullif(count(*), 0) from pm_items i where i.sprint_id = s.id and i.archived_at is null), 'done', (select count(*) from pm_items i where i.sprint_id = s.id and i.category = 'done' and i.archived_at is null),
      'hours_left', (select nullif(coalesce(sum(i.estimate_hours), 0), 0) from pm_items i where i.sprint_id = s.id and i.category <> 'done' and i.archived_at is null),
      'carried_over', case when s.status = 'closed' then nullif(jsonb_array_length(coalesce(s.summary -> 'carried', '[]')), 0) end)) order by array_position(array['active', 'planned', 'closed'], s.status), s.created_at desc) from pm_sprints s where s.project_id = v), a);
end;
$$;

create or replace function public.aix_workbench_views(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select ai_list('views', (select jsonb_agg(ai_lean(jsonb_build_object('id', v.id, 'name', v.name, 'kind', v.kind, 'space', p.key, 'mine', nullif(v.owner_id = auth.uid(), false), 'by', case when v.owner_id <> auth.uid() then ai_work_name(v.owner_id) end, 'shared_with', nullif(v.sharing, 'private'),
      'shows', ai_lean(coalesce(v.config -> 'filter_state', '{}')), 'sorted_by', v.config ->> 'sort', 'version', v.version)) order by v.owner_id = auth.uid() desc, v.name) from pm_views v left join pm_projects p on p.id = v.project_id), a);
$$;

create or replace function public.aix_workbench_cars(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select ai_list('cars', (select jsonb_agg(ai_lean(jsonb_build_object('name', g.name, 'now', nullif(g.is_current, false), 'car', nullif(g.vehicle, ''), 'about', nullif(g.description, ''), 'from', g.start_date, 'to', g.end_date, 'archived', nullif(g.archived_at is not null, false),
      'open_items', (select count(*) from pm_items i where i.program_id = g.id and i.archived_at is null and i.category <> 'done'), 'done', (select count(*) from pm_items i where i.program_id = g.id and i.archived_at is null and i.category = 'done'))) order by g.is_current desc, g.sort, g.name) from pm_programs g), a);
$$;

create or replace function public.aix_workbench_setup(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space'); w text := coalesce(a ->> 'part', 'kinds');
begin
  if w = 'kinds' then
    return jsonb_build_object('kinds', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('name', t.name, 'about', nullif(t.description, ''), 'level', t.level, 'milestone', nullif(t.is_milestone, false), 'steps_of_work', (select name from pm_workflows where id = t.workflow_id), 'its_form_asks', ai_form_says(t.id, false), 'the_whole_teams', nullif(t.kind_id is not null, false), 'archived', nullif(t.archived_at is not null, false))) order by t.sort), '[]') from pm_types t where t.project_id = v));
  elsif w = 'fields' then
    return jsonb_build_object('fields', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('name', f.name, 'kind', f.type, 'hint', nullif(f.description, ''), 'choices', nullif(f.options, '[]'), 'starts_as', f.default_value, 'only_on', (select jsonb_agg(t.name order by t.sort) from pm_types t where t.id = any(f.type_ids)), 'archived', nullif(f.archived_at is not null, false), 'version', ai_version(to_jsonb(f)))) order by f.sort), '[]') from pm_fields f where f.project_id = v));
  elsif w = 'moves' then
    return jsonb_build_object('note', 'Changing states and moves is done on the site', 'sets', (select coalesce(jsonb_agg(jsonb_build_object('name', f.name, 'states', (select jsonb_agg(s.name order by s.sort) from pm_statuses s where s.workflow_id = f.id), 'moves', (select jsonb_agg(ai_lean(jsonb_build_object('move', m.name, 'from', coalesce(ai_work_status(m.from_status), 'any'), 'to', ai_work_status(m.to_status),
        'needs_an_approval', nullif(m.require_approval, false), 'needs_a_reason', nullif(m.require_comment, false), 'only_for', (select jsonb_agg(r.name) from pm_roles r where r.id = any(m.role_ids)))) order by m.sort) from pm_transitions m where m.workflow_id = f.id)) order by f.created_at), '[]') from pm_workflows f where f.project_id = v and f.archived_at is null));
  elsif w = 'rules' then
    return jsonb_build_object('rules', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('id', r.id, 'name', r.name, 'on', r.enabled, 'when', r.trigger, 'when_exactly', nullif(r.trigger_config, '{}'), 'only_if', r.conditions, 'does', r.actions, 'version', r.version, 'last_ran', ai_when(r.last_run_at),
        'last_error', (select ai_cut(x.detail, 300) from pm_automation_runs x where x.rule_id = r.id and x.status = 'failed' order by x.id desc limit 1))) order by r.created_at), '[]') from pm_automations r where r.project_id = v));
  end if;
  return jsonb_build_object('templates', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('name', t.name, 'about', nullif(t.description, ''), 'by', ai_work_name(t.created_by))) order by t.name), '[]') from pm_templates t where t.archived_at is null));
end;
$$;

create or replace function public.aix_workbench_rule_test(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare r pm_automations; v jsonb;
begin
  select * into r from pm_automations where id::text = a ->> 'rule' or (project_id = ai_work_space(a ->> 'space') and lower(name) = lower(btrim(a ->> 'rule'))) limit 1;
  if r.id is null then raise exception 'There is no rule "%" there. workbench_setup with part "rules" lists them.', left(a ->> 'rule', 80); end if;
  v := pm_test_automation(r.project_id, jsonb_build_object('trigger', r.trigger, 'trigger_config', r.trigger_config, 'conditions', r.conditions, 'actions', r.actions));
  return jsonb_build_object('rule', r.name, 'items_it_would_touch_now', v -> 'matches', 'some_of_them', v -> 'sample', 'note', 'Nothing was changed.');
end;
$$;

create or replace function public.aix_workbench_money(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space'); s jsonb; r jsonb;
begin
  if ai_work_off() ? 'orders' then raise exception 'The team left this app out for AIs.'; end if;
  s := pm_subsystem_spend(v); r := pm_project_spend(v);
  return ai_list('linked_orders', (select jsonb_agg(ai_lean(x - 'id')) from jsonb_array_elements(r) x), a)
    || ai_lean(jsonb_build_object('linked_orders_total', (select sum((x ->> 'total')::numeric) from jsonb_array_elements(r) x where x ->> 'status' in ('Approved', 'Ordered', 'Received')), 'whole_subsystem_this_season', s,
      'budget_line', (select settings -> 'budget' from pm_projects where id = v), 'not_placed_yet', (select nullif(jsonb_agg(jsonb_build_object('item', w ->> 'key', 'needs_it', w ->> 'start', 'order', w ->> 'number', 'state', w ->> 'status')), '[]') from jsonb_array_elements(pm_order_warnings(v)) w)));
end;
$$;

-- ---- The Inbox, Today and around any record ------------------------------------------------------------------------------------------------

create or replace function public.aix_inbox_waiting(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  with l as (select x, o, (x ->> 'due')::date as due, x ->> 'kind' as kind from jsonb_array_elements(my_inbox()) with ordinality y(x, o) where not ai_work_off() ? (x ->> 'app'))
  select ai_list('waiting', (select jsonb_agg(r order by late desc, urgent desc, due nulls last, o) from (
    select ai_lean(jsonb_build_object('app', x ->> 'app', 'kind', kind, 'what', x ->> 'title', 'note', os_plain_text(x ->> 'note'), 'date', due, 'late', nullif(late, false), 'how_many', x -> 'count', 'page', ai_url(x ->> 'href'))) as r, late, coalesce((x ->> 'urgent')::boolean, false) as urgent, due, o
    from (select l.*, coalesce(due < os_day(now()) and kind in ('item', 'follow_up', 'promise', 'poll'), false) as late from l) z) q), a);
$$;

create or replace function public.aix_inbox_updates(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  with u as (select x, (x ->> 'unread')::boolean as unread from jsonb_array_elements(my_updates() -> 'items') x where not ai_work_off() ? (x ->> 'app'))
  select ai_list('updates', (select jsonb_agg(ai_lean(jsonb_build_object('id', x ->> 'id', 'app', x ->> 'app', 'what', x ->> 'title', 'note', ai_cut(os_plain_text(x ->> 'note'), 300), 'at', ai_when((x ->> 'at')::timestamptz), 'unread', nullif(unread, false), 'page', ai_url(x ->> 'href'))) order by (x ->> 'at')::timestamptz desc)
      from u where (a -> 'unread_only' is distinct from 'true'::jsonb or unread) and (a -> 'mentions' is distinct from 'true'::jsonb or x ->> 'kind' in ('mentioned', 'mention'))), a)
    || jsonb_build_object('unread', (select count(*) from u where unread));
$$;

create or replace function public.aix_first_week(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select ai_lean(jsonb_build_object('has_no_subsystem_yet', nullif(v -> 'ask', 'false'), 'subsystems_to_pick', nullif(v -> 'subsystems', '[]'), 'places', case when o ? 'projects' then (select jsonb_agg(x - 'space') from jsonb_array_elements(v -> 'places') x) else v -> 'places' end, 'chief_engineers', v -> 'chiefs',
    'next_event', case when not o ? 'events' and jsonb_typeof(v -> 'next') = 'object' then (v -> 'next') - 'href' - 'starts_at' || jsonb_build_object('at', ai_when((v #>> '{next,starts_at}')::timestamptz), 'page', ai_url(v #>> '{next,href}')) end)) from (select my_first_week() as v, ai_work_off() as o) x;
$$;

/** The record meant, for comments and watching: {kind (as the database says it), id, name}. Read as the person. */
create or replace function public.ai_work_record(p_kind text, p_said text)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid; v_name text; n int; v_app text := case p_kind when 'order' then 'orders' when 'part' then 'inventory' when 'event' then 'events' when 'sponsor' then 'sponsors' else 'projects' end; k text := lower(btrim(p_said));
begin
  if ai_work_off() ? v_app then raise exception 'The team left this app out for AIs.'; end if;
  if p_kind = 'order' then v := ai_order(p_said); select request_number || ' ' || title into v_name from requests where id = v; n := 1;
  elsif p_kind = 'item' then v := ai_item(p_said); select key || ' ' || title into v_name from pm_items where id = v; n := 1;
  elsif p_kind = 'part' then select min(id::text)::uuid, min(name), count(*) into v, v_name, n from inventory_items where id::text = k or lower(sku) = k or lower(btrim(name)) = k;
  elsif p_kind = 'event' then select min(id::text)::uuid, min(title), count(*) into v, v_name, n from ev_events where id::text = k or (lower(btrim(title)) = k and cancelled_at is null);
  else select min(id::text)::uuid, min(name), count(*) into v, v_name, n from sponsor_cards where id::text = k or (lower(btrim(name)) = k and season = (select value ->> 'season' from app_settings where key = 'general')); end if;
  if n = 0 then raise exception 'There is no % "%" that this person can see.', p_kind, left(p_said, 80); end if;
  if n > 1 then raise exception 'More than one % is called "%". Use its id, which search gives.', p_kind, left(p_said, 80); end if;
  return jsonb_build_object('kind', case p_kind when 'order' then 'request' else p_kind end, 'id', v, 'name', v_name);
end;
$$;

create or replace function public.aix_record_comments(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare r jsonb := ai_work_record(a ->> 'kind', a ->> 'record');
begin
  return ai_list('comments', (select jsonb_agg(ai_lean(jsonb_build_object('id', c.id, 'by', c.author_name, 'mine', nullif(c.author_id = auth.uid(), false), 'at', ai_when(c.created_at), 'text', ai_cut(c.body, 3000), 'of', c.of)) order by c.created_at desc)
    from (select x.*, count(*) over () as of from os_comments x where x.kind = r ->> 'kind' and x.ref_id = (r ->> 'id')::uuid and x.deleted_at is null order by x.created_at desc limit 50) c), a) || jsonb_build_object('about', r -> 'name');
end;
$$;

create or replace function public.aix_watching(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  with o as (select ai_work_off() as off)
  select ai_list('watching', (select jsonb_agg(ai_lean(to_jsonb(x)) order by x.kind, x.what) from (
    select 'item' as kind, i.key || ' · ' || i.title as what, ai_work_status(i.status_id) as state, ai_url('projects/#/projects/item/' || i.key) as page from pm_people w join pm_items i on i.id = w.item_id, o where w.user_id = auth.uid() and w.kind = 'watch' and i.archived_at is null and not off ? 'projects'
    union all select 'order', r.request_number || ' · ' || r.title, r.status, ai_url('orders/#/requests/' || r.request_number) from request_watchers w join requests r on r.id = w.request_id, o where w.user_id = auth.uid() and not off ? 'orders'
    union all select 'sponsor', c.name, c.stage, null from sponsor_watchers w join sponsor_cards c on c.id = w.card_id, o where w.user_id = auth.uid() and not off ? 'sponsors') x), a);
$$;

create or replace function public.aix_recently_deleted(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select ai_list('deleted', (select jsonb_agg(ai_lean(jsonb_build_object('id', x ->> 'id', 'what', x ->> 'what', 'name', x ->> 'label', 'app', x ->> 'app', 'by', x ->> 'deleted_by_name', 'at', ai_when((x ->> 'deleted_at')::timestamptz))) order by (x ->> 'deleted_at')::timestamptz desc)
    from jsonb_array_elements(os_recently_deleted()) x where x ->> 'source' = 'record' and not ai_work_off() ? (x ->> 'app')
      and (btrim(coalesce(a ->> 'q', '')) = '' or ai_has(x ->> 'label', ai_words(a ->> 'q')))), a) || '{"note": "Kept for 90 days. Deleted evaluations are only on the site."}'::jsonb;
$$;

create or replace function public.aix_my_week(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare o jsonb := ai_work_off(); v jsonb := my_today(); today date := os_day(now());
begin
  return ai_lean(jsonb_build_object('today', today,
    'events_and_shifts', case when not o ? 'events' then (select jsonb_agg(ai_lean((x - 'starts_at' - 'ends_at' - 'href' - 'others' - 'asks') || jsonb_build_object('at', ai_when((x ->> 'starts_at')::timestamptz), 'going', x -> 'going', 'page', ai_url(x ->> 'href'))) order by x ->> 'starts_at')
      from jsonb_array_elements(v -> 'coming') x where (x ->> 'starts_at')::timestamptz < now() + interval '7 days') end,
    'my_items_due', case when not o ? 'projects' then (select jsonb_agg(ai_work_line(i) - 'assignee' order by i.due_date, i.key) from (select * from pm_items i where i.owner_id = auth.uid() and i.category <> 'done' and i.archived_at is null and i.due_date <= today + 7 order by i.due_date limit 30) i) end,
    'my_open_orders', case when not o ? 'orders' then (select jsonb_agg(jsonb_build_object('order', x ->> 'number', 'title', x ->> 'title', 'state', x ->> 'status')) from jsonb_array_elements(v -> 'requests') x) end,
    'orders_of_the_team', case when not o ? 'orders' then ai_lean((v -> 'counts') - 'my_work' - 'my_overdue') end));
end;
$$;

select public.ai_abilities_add($json$[
 {"name": "workbench_space", "app": "projects", "kind": "read", "title": "A Space at a glance", "description": "What a Space is about, who leads it, how many items are to do, doing, done, late, blocked or free, if it is on schedule, its newest update, what comes up, and orders not placed yet.", "words": "overview summary project status subsystem", "props": {"space": {"type": "string", "maxLength": 200, "description": "Key or name. Left out: this person's own"}}},
 {"name": "workbench_updates", "app": "projects", "kind": "read", "title": "Read Space updates", "description": "The newest update of every Space, or with a space all of its updates.", "words": "status report on track at risk health standup", "props": {"space": {"type": "string", "maxLength": 200}, "limit": {"type": "integer", "min": 1, "max": 50}}},
 {"name": "workbench_review", "app": "projects", "kind": "read", "title": "The weekly review of all Spaces", "description": "Every Space with what is late, blocked, free to take and finished this week, and if it is on schedule. The ones that need help come first.", "words": "dashboard behind schedule milestones overview team", "props": {"limit": {"type": "integer", "min": 1, "max": 50}}},
 {"name": "workbench_workload", "app": "projects", "kind": "read", "title": "Who has how much to do", "description": "Open items and estimated hours of each person, by week, and what is late, for one Space or all.", "words": "busy capacity hours too much people", "props": {"space": {"type": "string", "maxLength": 200}, "limit": {"type": "integer", "min": 1, "max": 50}}},
 {"name": "workbench_timeline", "app": "projects", "kind": "read", "title": "The timeline of a Space, in words", "description": "Its items with dates in order: start, due, milestones, what each waits on, and against a saved baseline how many days behind. Also lists baselines and what-ifs.", "words": "gantt schedule plan dependencies milestones baseline late", "props": {"space": {"type": "string", "maxLength": 200}, "from": {"type": "string", "format": "date"}, "to": {"type": "string", "format": "date"}, "baseline": {"type": "string", "maxLength": 200, "description": "Its name, to compare with"}, "done": {"type": "boolean", "description": "Finished ones too"}, "limit": {"type": "integer", "min": 1, "max": 50}}},
 {"name": "workbench_calendar", "app": "projects", "kind": "read", "title": "Dates of Spaces and the team", "description": "What is on the Workbench calendar between two days: items due, milestones, dates of a Space, the team's dates (races, reviews) and sprints. Left out: the next 30 days.", "words": "deadline competition race review when", "props": {"space": {"type": "string", "maxLength": 200}, "from": {"type": "string", "format": "date"}, "to": {"type": "string", "format": "date"}, "limit": {"type": "integer", "min": 1, "max": 50}}},
 {"name": "workbench_board", "app": "projects", "kind": "read", "title": "The board of a Space", "description": "The columns with how many are in each and the first items in the order people put them, which is also the backlog's order.", "words": "kanban columns backlog order", "props": {"space": {"type": "string", "maxLength": 200}, "limit": {"type": "integer", "min": 1, "max": 50, "description": "Items in each column, 10 if left out"}}},
 {"name": "workbench_people", "app": "projects", "kind": "read", "title": "Who works in a Space and who runs it", "description": "The people of a Space with their level and why they have it, builders, and for who runs it also who asks for access.", "words": "members access lead roles builders", "props": {"space": {"type": "string", "maxLength": 200}, "limit": {"type": "integer", "min": 1, "max": 50}}},
 {"name": "workbench_comments", "app": "projects", "kind": "read", "title": "All comments on an item", "description": "The comments on an item, newest first, with the ids that changing or pinning one needs. For older ones say before.", "words": "discussion notes pinned", "props": {"item": {"type": "string", "maxLength": 60}, "before": {"type": "string", "format": "date"}, "limit": {"type": "integer", "min": 1, "max": 50}}, "required": ["item"]},
 {"name": "workbench_history", "app": "projects", "kind": "read", "title": "What happened to an item or in a Space", "description": "Who changed what and when, newest first, of one item or of a Space.", "words": "activity log changes who changed", "props": {"item": {"type": "string", "maxLength": 60}, "space": {"type": "string", "maxLength": 200}, "since": {"type": "string", "format": "date"}, "limit": {"type": "integer", "min": 1, "max": 50}}},
 {"name": "workbench_links", "app": "projects", "kind": "read", "title": "Documents and links of a Space", "description": "The links people added to a Space and its items, with their ids.", "words": "files documents folder sharepoint url", "props": {"space": {"type": "string", "maxLength": 200}, "q": {"type": "string", "maxLength": 200}, "limit": {"type": "integer", "min": 1, "max": 50}}},
 {"name": "workbench_sprints", "app": "projects", "kind": "read", "title": "Sprints of a Space", "description": "The sprints of a Space: running, planned and closed, their goals, days, and how much is done.", "words": "iteration backlog planning", "props": {"space": {"type": "string", "maxLength": 200}, "limit": {"type": "integer", "min": 1, "max": 50}}},
 {"name": "workbench_views", "app": "projects", "kind": "read", "title": "Saved views", "description": "This person's saved views and the ones shared with them, and what each shows.", "words": "filter saved list board", "props": {"limit": {"type": "integer", "min": 1, "max": 50}}},
 {"name": "workbench_cars", "app": "projects", "kind": "read", "title": "Car cycles", "description": "The cars the team builds, which one is current, its dates and how much is done.", "words": "season vehicle generation cycle", "props": {"limit": {"type": "integer", "min": 1, "max": 50}}},
 {"name": "workbench_setup", "app": "projects", "kind": "read", "title": "How a Space is set up", "description": "One part of the settings of a Space: its kinds of work and what their forms ask, its fields, its states and moves, its automatic rules, or the team's templates.", "words": "settings workflow statuses automation form questions types", "props": {"space": {"type": "string", "maxLength": 200}, "part": {"type": "string", "enum": ["kinds", "fields", "moves", "rules", "templates"]}}},
 {"name": "workbench_rule_test", "app": "projects", "kind": "read", "title": "Try an automatic rule", "description": "Which items a rule of a Space would touch now. Nothing is changed.", "words": "automation test dry run", "props": {"space": {"type": "string", "maxLength": 200}, "rule": {"type": "string", "maxLength": 100, "description": "Its name or id"}}, "required": ["rule"]},
 {"name": "workbench_money", "app": "projects", "kind": "read", "title": "Money of a Space", "description": "Orders linked to the items of a Space with their totals, what its whole subsystem spent this season, and orders not placed yet that work waits for.", "words": "cost spend budget orders", "props": {"space": {"type": "string", "maxLength": 200}, "limit": {"type": "integer", "min": 1, "max": 50}}},
 {"name": "inbox_waiting", "app": "", "kind": "read", "title": "Everything that waits on me", "description": "What the Inbox shows as waiting on this person, from all apps, late first: work, approvals, invitations, polls, evals to write, promises to sponsors, people asking for access.", "words": "todo notifications bell what should I do next", "props": {"limit": {"type": "integer", "min": 1, "max": 50}}},
 {"name": "inbox_updates", "app": "", "kind": "read", "title": "Updates: what happened since", "description": "The Updates of the Inbox, newest first, with the ids inbox_mark_read takes. Can be only unread ones, or only where somebody mentioned this person.", "words": "notifications news mentions unread bell", "props": {"unread_only": {"type": "boolean"}, "mentions": {"type": "boolean"}, "limit": {"type": "integer", "min": 1, "max": 50}}},
 {"name": "my_week", "app": "", "kind": "read", "title": "My week", "description": "This person's next 7 days: events and shifts, items that are due or late, and open orders. For who handles orders also how many wait.", "words": "today schedule agenda due plan", "props": {}},
 {"name": "first_week", "app": "", "kind": "read", "title": "The first week of somebody new", "description": "What the page for new people says: their subsystem and who leads it, work nobody has yet, the chief engineers, and the next event.", "words": "new member onboarding start", "props": {}},
 {"name": "record_comments", "app": "", "kind": "read", "title": "Comments on an order, part or event", "description": "The comments on one order, part or event, newest first. For items use workbench_comments.", "words": "discussion notes", "props": {"kind": {"type": "string", "enum": ["order", "part", "event"]}, "record": {"type": "string", "maxLength": 200, "description": "Its number, name or id"}, "limit": {"type": "integer", "min": 1, "max": 50}}, "required": ["kind", "record"]},
 {"name": "watching", "app": "", "kind": "read", "title": "What I watch", "description": "The items, orders and sponsors this person watches.", "words": "follow notifications subscribed", "props": {"limit": {"type": "integer", "min": 1, "max": 50}}},
 {"name": "recently_deleted", "app": "", "kind": "read", "title": "Recently deleted", "description": "What was deleted in the last 90 days that this person may put back: who did it and when. record_put_back takes the id.", "words": "trash restore undo removed", "props": {"q": {"type": "string", "maxLength": 200}, "limit": {"type": "integer", "min": 1, "max": 50}}}
]$json$);

-- ---- Everyday changes: many items, what hangs together, links ----------------------------------------------------------------------------

/** changes, with names turned into what pm_bulk_update() takes. All the items are in one Space when a sprint is said. */
create or replace function public.ai_work_many(p_ids uuid[], c jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := '{}'; o jsonb;
begin
  if c ? 'priority' then v := v || jsonb_build_object('priority', c -> 'priority'); end if;
  if c ? 'assignee' then v := v || jsonb_build_object('owner_id', case when btrim(c ->> 'assignee') <> '' then ai_person(c ->> 'assignee') end); end if;
  if c ? 'due' then v := v || jsonb_build_object('due_date', nullif(btrim(c ->> 'due'), '')); end if;
  if c ? 'start' then v := v || jsonb_build_object('start_date', nullif(btrim(c ->> 'start'), '')); end if;
  if c ? 'sprint' then v := v || jsonb_build_object('sprint_id', case when btrim(c ->> 'sprint') <> '' then ai_work_sprint(ai_work_one_space(p_ids), c ->> 'sprint') end); end if;
  if c ? 'parent' then v := v || jsonb_build_object('parent_id', case when btrim(c ->> 'parent') <> '' then ai_item(c ->> 'parent') end); end if;
  if c ? 'add_labels' then v := v || jsonb_build_object('add_labels', c -> 'add_labels'); end if;
  if c ? 'stuck' then v := v || jsonb_build_object('blocked', c -> 'stuck'); end if;
  if c ? 'subsystem' then
    if btrim(c ->> 'subsystem') = '' then v := v || '{"subsystem_id": null, "division_id": null}';
    else
      o := ai_work_org(c ->> 'subsystem');
      v := v || case when o ? 'division' then jsonb_build_object('division_id', o -> 'division', 'subsystem_id', null)
        else jsonb_build_object('subsystem_id', o #> '{subs,0}', 'division_id', (select division_id from org_subsystems where id = (o #>> '{subs,0}')::uuid)) end;
    end if;
  end if;
  if v = '{}' then raise exception 'Say what to change.'; end if;
  return v;
end;
$$;

/** Runs it, and says for each that didn't work why. Nothing worked: a refusal. */
create or replace function public.ai_work_many_do(p_ids uuid[], p jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v jsonb := pm_bulk_update(p_ids, p);
begin
  if (v ->> 'changed')::int = 0 then raise exception 'None were changed. %', (select left(string_agg(concat_ws(': ', x ->> 'key', x ->> 'error'), ' '), 800) from jsonb_array_elements(v -> 'failed') x); end if;
  return ai_lean(jsonb_build_object('done', 'Changed ' || (v ->> 'changed') || ' of ' || cardinality(p_ids) || ' items. No emails are sent. Whoever gets an item sees it in their Inbox.', 'not_changed', (select jsonb_agg(x - 'id') from jsonb_array_elements(v -> 'failed') x)));
end;
$$;

create or replace function public.aix_workbench_change_many(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_ids uuid[] := ai_work_items(a -> 'ids'); v_was jsonb;
begin
  select jsonb_agg(ai_lean(jsonb_build_object('key', key, 'priority', case when a -> 'changes' ? 'priority' then priority end, 'assignee', case when a -> 'changes' ? 'assignee' then coalesce(ai_work_name(owner_id), 'nobody') end,
      'due', case when a -> 'changes' ? 'due' then coalesce(due_date::text, 'none') end, 'start', case when a -> 'changes' ? 'start' then coalesce(start_date::text, 'none') end)) order by key) into v_was from pm_items where id = any(v_ids);
  return ai_work_many_do(v_ids, ai_work_many(v_ids, a -> 'changes')) || jsonb_build_object('was', v_was);
end;
$$;

create or replace function public.aix_workbench_link_items(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_from uuid := ai_item(a ->> 'waits_for'); v_to uuid := ai_item(a ->> 'item'); v uuid;
begin
  if (a -> 'remove') = 'true'::jsonb then
    select id into v from pm_deps where from_item = v_from and to_item = v_to;
    if v is null then raise exception '% doesn''t wait for %.', upper(a ->> 'item'), upper(a ->> 'waits_for'); end if;
    perform pm_unlink(v);
    return jsonb_build_object('done', upper(a ->> 'item') || ' doesn''t wait for ' || upper(a ->> 'waits_for') || ' any more.');
  end if;
  perform pm_link(jsonb_build_object('from', v_from, 'to', v_to, 'kind', coalesce(a ->> 'kind', 'FS'), 'lag_days', coalesce((a ->> 'days')::int, 0)));
  return jsonb_build_object('done', upper(a ->> 'item') || ' waits for ' || upper(a ->> 'waits_for') || ' now.');
end;
$$;

create or replace function public.aix_workbench_link_record(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare
  i uuid := ai_item(a ->> 'item'); k text := case a ->> 'kind' when 'part' then 'inventory' else a ->> 'kind' end; v_said text := btrim(a ->> 'record');
  v_id uuid; v_name text; v_found jsonb; f pm_refs;
begin
  if ai_work_off() ? (case k when 'order' then 'orders' when 'inventory' then 'inventory' when 'sponsor' then 'sponsors' when 'item' then 'projects' else 'events' end) then raise exception 'The team left this app out for AIs.'; end if;
  if k = 'order' then v_id := ai_order(v_said);
  elsif k = 'item' then v_id := ai_item(v_said);
  else
    select jsonb_agg(x) into v_found from jsonb_array_elements(os_link_search(k, case when v_said ~* '^[0-9a-f-]{36}$' then '' else v_said end)) x where lower(btrim(x ->> 'title')) = lower(v_said) or lower(x ->> 'code') = lower(v_said);
    if v_said ~* '^[0-9a-f-]{36}$' then v_id := v_said::uuid;
    elsif v_found is null then
      raise exception 'There is no % "%".%', a ->> 'kind', left(v_said, 80), coalesce(' Like it: ' || (select string_agg(concat_ws(' ', nullif(x ->> 'code', ''), x ->> 'title'), ', ') from jsonb_array_elements(os_link_search(k, v_said)) x) || '.', '');
    elsif jsonb_array_length(v_found) > 1 then raise exception 'More than one % is called "%". Use its id or code: %.', a ->> 'kind', left(v_said, 80), (select string_agg(coalesce(nullif(x ->> 'code', ''), x ->> 'id'), ', ') from jsonb_array_elements(v_found) x);
    else v_id := (v_found -> 0 ->> 'id')::uuid; end if;
  end if;
  select * into f from pm_refs where item_id = i and kind = k and ref_id = v_id;
  if (a -> 'remove') = 'true'::jsonb then
    if f.id is null then raise exception 'It isn''t linked to that.'; end if;
    perform pm_remove_ref(f.id);
    return jsonb_build_object('done', 'The link to ' || f.label || ' is gone from ' || upper(a ->> 'item') || '.');
  end if;
  if f.id is null or a ? 'note' then f := jsonb_populate_record(f, pm_add_ref(i, k, v_id, coalesce(a ->> 'note', f.note, ''))); end if;
  if a ? 'quantity' then
    if k <> 'inventory' then raise exception 'Only parts have a quantity.'; end if;
    perform pm_set_ref_qty(f.id, nullif((a ->> 'quantity')::numeric, 0));
  end if;
  return jsonb_build_object('done', upper(a ->> 'item') || ' is linked to ' || f.label || case when nullif((a ->> 'quantity')::numeric, 0) is not null then ', and needs ' || (a ->> 'quantity') else '' end || '.');
end;
$$;

create or replace function public.aix_workbench_add_link(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare i uuid := case when btrim(coalesce(a ->> 'item', '')) <> '' then ai_item(a ->> 'item') end; v_at text := btrim(a ->> 'link');
begin
  if ai_work_off() ? 'files' and v_at ~* 'sharepoint\.com' then raise exception 'The team left this app out for AIs.'; end if;
  if v_at !~* '^https?://' then
    if i is null then raise exception 'A folder path goes on an item: say which.'; end if;
    perform pm_add_path(i, v_at, coalesce(a ->> 'title', ''));
    return jsonb_build_object('done', 'Added the folder path to ' || upper(a ->> 'item') || '.');
  end if;
  perform pm_add_resource(jsonb_strip_nulls(jsonb_build_object('item_id', i, 'project_id', case when i is null then ai_work_space(a ->> 'space') end, 'url', v_at, 'title', a ->> 'title', 'category', a ->> 'category')));
  return jsonb_build_object('done', 'Added "' || btrim(a ->> 'title') || '" to ' || case when i is null then 'the Space' else upper(a ->> 'item') end || '.');
end;
$$;

create or replace function public.aix_workbench_change_link(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare r pm_resources; f attachments; v_item uuid := case when btrim(coalesce(a ->> 'item', '')) <> '' then ai_item(a ->> 'item') end; v_link uuid;
begin
  select * into r from pm_resources where id::text = lower(a ->> 'id');
  if r.id is null then
    if v_item is not null then
      select * into f from attachments x where x.pm_item_id = v_item and x.picture is null and lower(btrim(a ->> 'id')) in (x.id::text, lower(x.label), lower(x.file_name)) limit 1;
    end if;
    if f.id is null then raise exception 'There is no link or file "%". workbench_links gives the ids; for a file say the item and its name.', left(a ->> 'id', 80); end if;
    if (a -> 'remove') = 'true'::jsonb then raise exception 'Removing a file is done on the site.'; end if;
    if btrim(coalesce(a ->> 'title', '')) = '' then raise exception 'Say the new "title".'; end if;
    perform pm_name_file(f.id, a ->> 'title');
    return jsonb_build_object('done', 'Renamed.', 'was', coalesce(nullif(f.label, ''), f.file_name));
  end if;
  if (a -> 'remove') = 'true'::jsonb then
    if v_item is null and (select count(*) from pm_resource_links where resource_id = r.id and item_id is not null) > 1 then raise exception 'That link is on several items. Say from which "item" to take it.'; end if;
    select id into v_link from pm_resource_links where resource_id = r.id and (v_item is null or item_id = v_item) limit 1;
    if v_link is null then raise exception 'That link isn''t there.'; end if;
    perform pm_remove_resource_link(v_link);
    return jsonb_build_object('done', 'Removed "' || r.title || '". Its address, to put it back: ' || r.url);
  end if;
  if not (a ? 'title' or a ? 'category') then raise exception 'Say what to change: "title", "category" or "remove".'; end if;
  perform pm_save_resource(r.id, jsonb_strip_nulls(jsonb_build_object('title', a ->> 'title', 'category', a ->> 'category')));
  return jsonb_build_object('done', 'Changed.', 'was', jsonb_build_object('title', r.title, 'category', r.category));
end;
$$;

-- ---- Everyday changes in a Space ----------------------------------------------------------------------------------------------------------

create or replace function public.aix_workbench_post_update(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space');
begin
  perform pm_post_space_update(v, a ->> 'health', a ->> 'text');
  return jsonb_build_object('done', 'Posted for ' || (select name from pm_projects where id = v) || '. Nobody is sent a message; it is on the Space''s page.');
end;
$$;

create or replace function public.aix_workbench_undo_move(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v jsonb := pm_undo_move(ai_item(a ->> 'item'));
begin
  return jsonb_build_object('done', (v ->> 'key') || ' is back in "' || ai_work_status((v ->> 'status_id')::uuid) || '".');
end;
$$;

create or replace function public.aix_workbench_comment_change(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare c pm_comments; v_text text := btrim(a ->> 'text');
begin
  select * into c from pm_comments where id::text = lower(a ->> 'id') and deleted_at is null;
  if c.id is null then raise exception 'That comment isn''t there. workbench_comments gives the ids.'; end if;
  if c.author_id is distinct from auth.uid() then raise exception 'That is somebody else''s comment.'; end if;
  if v_text = '' then raise exception 'Say the new "text". To remove it: workbench_remove_comment.'; end if;
  if btrim(a ->> 'was') is distinct from btrim(os_picture_words(c.body)) then raise exception 'Send what the comment says now as "was", so no newer words are lost.' using errcode = 'OS409'; end if;
  perform pm_edit_comment(c.id, os_pictures_back(v_text, c.body));
  return jsonb_build_object('done', 'Changed the comment. Somebody newly mentioned in it is not told.');
end;
$$;

create or replace function public.aix_workbench_pin(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
begin
  perform pm_pin_comment((a ->> 'comment')::uuid, (a ->> 'on')::boolean);
  return jsonb_build_object('done', case when (a ->> 'on')::boolean then 'Pinned.' else 'Not pinned any more.' end);
end;
$$;

/** The items under it that would go along with archiving, or come back. */
create or replace function public.ai_work_under(p_item uuid, p_archived boolean)
returns table (id uuid, key text, title text) language sql stable set search_path = public, pg_temp
as $$
  with recursive t as (select i.id from pm_items i where i.id = p_item union all select i.id from pm_items i join t on i.parent_id = t.id)
  select i.id, i.key, i.title from t join pm_items i on i.id = t.id where i.id <> p_item and (i.archived_at is not null) = p_archived order by i.seq;
$$;

create or replace function public.aix_workbench_archive(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare i pm_items; v_back boolean := coalesce((a ->> 'restore')::boolean, false); v_keys text; n int;
begin
  select * into i from pm_items where id = ai_item(a ->> 'item');
  if (i.archived_at is null) = v_back then raise exception '% is%archived.', i.key, case when v_back then ' not ' else ' already ' end; end if;
  select count(*), string_agg(key, ', ') into n, v_keys from ai_work_under(i.id, v_back);
  if n > 5 then raise exception '% items are under %, and would go along. Prepare it with workbench_archive_many.', n, i.key; end if;
  if not v_back and exists (select 1 from pm_approvals where item_id = i.id and status = 'pending') then raise exception '% is waiting for an approval, and archiving it would drop that. A person does that on the one.solar website.', i.key; end if;
  perform pm_archive_item(i.id, not v_back);
  return jsonb_build_object('done', i.key || case when v_back then ' is back' else ' is archived' end || case when n > 0 then ', and with it ' || v_keys else '' end || '.');
end;
$$;

/** {id: {start, due}} for pm_reschedule(): moved by a number of days, or to the dates said. */
create or replace function public.ai_work_shift(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_ids uuid[]; v jsonb; n int := (a ->> 'days')::int;
begin
  if jsonb_array_length(coalesce(a -> 'dates', '[]')) > 0 then
    if n is not null or a ? 'ids' then raise exception 'Give "ids" with "days", or "dates".'; end if;
    select jsonb_object_agg(i.id, jsonb_build_object('start', case when x ? 'start' then nullif(x ->> 'start', '')::date else i.start_date end, 'due', case when x ? 'due' then nullif(x ->> 'due', '')::date else i.due_date end)) into v
    from jsonb_array_elements(a -> 'dates') x join pm_items i on i.id = ai_item(x ->> 'id');
  else
    v_ids := ai_work_items(a -> 'ids');
    if coalesce(n, 0) = 0 then raise exception 'Say by how many "days": 7 is a week later, -7 a week earlier.'; end if;
    select jsonb_object_agg(i.id, jsonb_build_object('start', i.start_date + n, 'due', i.due_date + n)) into v from pm_items i where i.id = any(v_ids) and coalesce(i.start_date, i.due_date) is not null and i.category <> 'done' and i.archived_at is null;
    if v is null then raise exception 'None of those is open and has a date.'; end if;
  end if;
  if exists (select 1 from jsonb_each(v) e where (e.value ->> 'due')::date < (e.value ->> 'start')::date) then raise exception 'An item can''t be due before it starts.'; end if;
  return v;
end;
$$;

create or replace function public.aix_workbench_shift_dates(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v jsonb := ai_work_shift(a); v_ids uuid[] := array(select k::uuid from jsonb_object_keys(v) k); v_space uuid := ai_work_one_space(v_ids); v_was jsonb;
begin
  select jsonb_agg(ai_lean(jsonb_build_object('key', key, 'start', start_date, 'due', due_date)) order by key) into v_was from pm_items where id = any(v_ids);
  perform pm_reschedule(v_space, v, coalesce(a ->> 'note', ''), null);
  return jsonb_build_object('done', 'Moved the dates of ' || cardinality(v_ids) || ' items. What waits for them did not move along.', 'was', v_was,
    'now', (select jsonb_agg(ai_lean(jsonb_build_object('key', key, 'start', start_date, 'due', due_date)) order by key) from pm_items where id = any(v_ids)));
end;
$$;

create or replace function public.aix_workbench_date(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare e pm_calendar_events; v uuid; p jsonb;
begin
  if a ? 'id' then
    select * into e from pm_calendar_events where id = (a ->> 'id')::uuid;
    if e.id is null then raise exception 'That date isn''t there. workbench_calendar gives the ids.'; end if;
  end if;
  v := coalesce(e.project_id, ai_work_space(a ->> 'space'));
  if (a -> 'remove') = 'true'::jsonb then
    if e.id is null then raise exception 'Say the "id" of the date to remove.'; end if;
    perform pm_save_event(v, e.id, null);
    return jsonb_build_object('done', 'Removed "' || e.title || '".', 'was', to_jsonb(e) - 'id' - 'project_id' - 'created_by');
  end if;
  p := jsonb_build_object('title', coalesce(a ->> 'title', e.title), 'starts_on', coalesce(nullif(a ->> 'day', ''), e.starts_on::text), 'ends_on', case when a ? 'end' then a ->> 'end' else e.ends_on::text end,
    'repeat', coalesce(a ->> 'repeat', e.repeat, 'none'), 'repeat_until', case when a ? 'repeat_until' then a ->> 'repeat_until' else e.repeat_until::text end, 'notes', coalesce(a ->> 'notes', e.notes, ''));
  if nullif(p ->> 'ends_on', '')::date < (p ->> 'starts_on')::date then raise exception 'The end is before the start.'; end if;
  p := pm_save_event(v, e.id, p);
  return ai_lean(jsonb_build_object('done', case when e.id is null then 'Added "' else 'Saved "' end || (p ->> 'title') || '" to the calendar of ' || (select name from pm_projects where id = v) || '.', 'id', p ->> 'id', 'was', case when e.id is not null then to_jsonb(e) - 'id' - 'project_id' - 'created_by' end));
end;
$$;

create or replace function public.aix_workbench_team_date(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare k pm_key_dates; v uuid;
begin
  if a ? 'id' then
    select * into k from pm_key_dates where id = (a ->> 'id')::uuid;
    if k.id is null then raise exception 'That date isn''t there. workbench_calendar gives the ids.'; end if;
  end if;
  if (a -> 'remove') = 'true'::jsonb then
    if k.id is null then raise exception 'Say the "id" of the date to remove.'; end if;
    perform pm_delete_key_date(k.id);
    return jsonb_build_object('done', 'Removed "' || k.name || '" for the whole team.', 'was', to_jsonb(k) - 'id' - 'created_by' - 'updated_at');
  end if;
  if coalesce(nullif(btrim(a ->> 'title'), ''), k.name) is null or coalesce(nullif(a ->> 'day', ''), k.day::text) is null then raise exception 'A date needs a "title" and a "day".'; end if;
  if (case when a ? 'end' then nullif(a ->> 'end', '')::date else k.end_day end) < coalesce(nullif(a ->> 'day', '')::date, k.day) then raise exception 'The end is before the start.'; end if;
  v := pm_save_key_date(k.id, jsonb_build_object('name', coalesce(nullif(btrim(a ->> 'title'), ''), k.name), 'day', coalesce(nullif(a ->> 'day', ''), k.day::text), 'end_day', case when a ? 'end' then a ->> 'end' else k.end_day::text end, 'kind', coalesce(a ->> 'kind', k.kind), 'note', coalesce(a ->> 'notes', k.note)));
  return ai_lean(jsonb_build_object('done', 'Saved. It shows on every timeline.', 'id', v, 'was', case when k.id is not null then to_jsonb(k) - 'id' - 'created_by' - 'updated_at' end));
end;
$$;

create or replace function public.aix_workbench_sprint(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space'); s pm_sprints; p jsonb; v_start boolean := a ->> 'step' = 'start';
begin
  select * into s from pm_sprints where project_id = v and lower(name) = lower(btrim(a ->> 'sprint')) order by status = 'closed', created_at desc limit 1;
  p := jsonb_strip_nulls(jsonb_build_object('name', a ->> 'name', 'goal', a ->> 'goal', 'start_date', a ->> 'from', 'end_date', a ->> 'to'));
  if s.id is null then
    if v_start then perform ai_work_sprint(v, a ->> 'sprint'); end if;
    perform pm_save_sprint(v, null, jsonb_build_object('name', btrim(a ->> 'sprint')) || p);
    return jsonb_build_object('done', 'Made the sprint "' || btrim(a ->> 'sprint') || '".');
  end if;
  if v_start then p := p || '{"status": "active"}';
  elsif p = '{}' then raise exception 'There is a sprint "%" already. Say what to change.', s.name; end if;
  perform pm_save_sprint(v, s.id, p);
  return jsonb_build_object('done', case when v_start then 'Started "' else 'Saved "' end || s.name || '".', 'was', ai_lean(jsonb_build_object('name', s.name, 'state', s.status, 'goal', s.goal, 'from', s.start_date, 'to', s.end_date)));
end;
$$;

create or replace function public.aix_workbench_order(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare i pm_items; x pm_items; lo numeric; hi numeric; v numeric;
begin
  select * into i from pm_items where id = ai_item(a ->> 'item');
  if btrim(coalesce(a ->> 'after', '')) <> '' then
    select * into x from pm_items where id = ai_item(a ->> 'after');
    if x.project_id <> i.project_id or x.id = i.id then raise exception 'Say another item of the same Space.'; end if;
    lo := x.rank;
    select min(rank) into hi from pm_items where project_id = i.project_id and archived_at is null and id <> i.id and rank > lo;
  elsif a ->> 'to' = 'last' then select max(rank) into lo from pm_items where project_id = i.project_id and archived_at is null and id <> i.id;
  elsif a ->> 'to' = 'first' then select min(rank) into hi from pm_items where project_id = i.project_id and archived_at is null and id <> i.id;
  else raise exception 'Say "to": first or last, or "after" which item.'; end if;
  v := case when lo is null and hi is null then 1000 when lo is null then hi - 1000 when hi is null then lo + 1000 else (lo + hi) / 2 end;   -- as the page: rankBetween()
  perform pm_update_item(i.id, null, jsonb_build_object('rank', v));
  return jsonb_build_object('done', i.key || ' is now ' || case when x.id is not null then 'right after ' || x.key else a ->> 'to' end || ' in the order of its Space.');
end;
$$;

create or replace function public.aix_workbench_ask_access(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v jsonb := pm_ask_access(coalesce((select key from pm_projects where lower(name) = lower(btrim(a ->> 'space')) limit 1), a ->> 'space'), a ->> 'level', a ->> 'note');
begin
  if v ->> 'state' = 'allowed' then return jsonb_build_object('done', 'This person can already do that there.'); end if;
  return jsonb_build_object('done', 'Asked. If there is such a Space, whoever runs it decides.' || coalesce(' That is: ' || (select string_agg(x, ', ') from jsonb_array_elements_text(v -> 'asked') x) || '.', ''));
end;
$$;

create or replace function public.aix_workbench_view(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v pm_views; f jsonb; c jsonb; v_space uuid; s jsonb := coalesce(a -> 'shows', '{}');
begin
  if a ? 'id' then
    select * into v from pm_views where id = (a ->> 'id')::uuid;
    if v.id is null then raise exception 'That view isn''t there. workbench_views gives the ids.'; end if;
    if v.owner_id is distinct from auth.uid() then raise exception 'That is somebody else''s view. An AI only changes this person''s own.'; end if;
    if (a -> 'remove') = 'true'::jsonb then
      perform pm_delete_view(v.id);
      return jsonb_build_object('done', 'Deleted the view "' || v.name || '".', 'was', ai_lean(coalesce(v.config -> 'filter_state', '{}')));
    end if;
    if a ->> 'version' is null then raise exception 'Send the "version" that workbench_views gives.'; end if;
  elsif coalesce(a ->> 'name', '') = '' then raise exception 'Give the view a "name".'; end if;
  v_space := case when v.id is not null then v.project_id when btrim(coalesce(a ->> 'space', '')) <> '' then ai_space(a ->> 'space') end;
  if a ? 'shows' or v.id is null then
    f := '{"q": "", "owner": "", "category": "", "priority": "", "type": ""}'::jsonb || coalesce(v.config -> 'filter_state', '{}') || jsonb_strip_nulls(jsonb_build_object('q', s ->> 'q', 'category', case when s ->> 'state' = 'any' then '' else s ->> 'state' end, 'priority', s ->> 'priority',
      'owner', case when not s ? 'assignee' then null when lower(btrim(s ->> 'assignee')) in ('', 'anyone') then '' when lower(btrim(s ->> 'assignee')) = 'nobody' then 'none' when lower(btrim(s ->> 'assignee')) = 'me' then 'me' else ai_person(s ->> 'assignee')::text end,
      'type', case when s ->> 'kind' is null then null when btrim(s ->> 'kind') = '' then '' when v_space is null then btrim(s ->> 'kind') else (select name from pm_types where id = ai_work_type(v_space, s ->> 'kind')) end));
    c := coalesce(v.config, '{}') || jsonb_build_object('filter_state', f) || jsonb_strip_nulls(jsonb_build_object('sort', s ->> 'sort', 'dir', s ->> 'dir'));
  end if;
  c := pm_save_view(v.id, jsonb_strip_nulls(jsonb_build_object('project_id', v_space, 'kind', case when v.id is null then coalesce(a ->> 'kind', 'list') end, 'name', a ->> 'name', 'version', a -> 'version', 'config', c)));
  return ai_lean(jsonb_build_object('done', 'Saved the view "' || (c ->> 'name') || '" for this person only.', 'id', case when v.id is null then c ->> 'id' end, 'was', case when v.id is not null then ai_lean(coalesce(v.config -> 'filter_state', '{}')) || jsonb_build_object('name', v.name) end));
end;
$$;

-- What comes along is what copyDialog() in orders/js/views/projects/item.js takes; a test compares the fields.
create or replace function public.aix_workbench_copy_item(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare i pm_items; v jsonb;
begin
  select * into i from pm_items where id = ai_item(a ->> 'item');
  v := pm_create_item(null, jsonb_strip_nulls(jsonb_build_object('project_id', i.project_id, 'type_id', i.type_id, 'title', coalesce(nullif(btrim(a ->> 'title'), ''), left('Copy of ' || i.title, 200)),
    'description', i.description, 'acceptance', i.acceptance, 'priority', i.priority, 'owner_id', i.owner_id, 'division_id', i.division_id, 'subsystem_id', i.subsystem_id, 'vehicle', i.vehicle, 'estimate_hours', i.estimate_hours,
    'labels', to_jsonb(i.labels), 'custom', i.custom, 'program_id', i.program_id, 'parent_id', i.parent_id)
    || case when (a -> 'dates') = 'true'::jsonb then jsonb_build_object('start_date', i.start_date, 'due_date', i.due_date) else '{}' end
    || jsonb_build_object('checklist', (select coalesce(jsonb_agg(text order by sort, id), '[]') from pm_checklist where item_id = i.id))));
  return jsonb_build_object('done', 'Copied ' || i.key || ' to ' || (v ->> 'key') || ', with its steps unticked.' || ai_work_told(i.owner_id), 'key', v ->> 'key');
end;
$$;

create or replace function public.aix_workbench_save_baseline(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space');
begin
  if exists (select 1 from pm_baselines where project_id = v and lower(name) = lower(btrim(a ->> 'name'))) then raise exception 'There is a baseline "%" already. Give it another name.', left(a ->> 'name', 80); end if;
  perform pm_save_baseline(v, a ->> 'name');
  return jsonb_build_object('done', 'Saved the dates of today as the baseline "' || btrim(a ->> 'name') || '".');
end;
$$;

create or replace function public.aix_workbench_what_if(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v uuid; s pm_scenarios; c jsonb;
begin
  if (a -> 'remove') = 'true'::jsonb then
    v := ai_work_space(a ->> 'space');
    select * into s from pm_scenarios where project_id = v and lower(name) = lower(btrim(a ->> 'name')) order by created_at desc limit 1;
    if s.id is null then raise exception 'There is no what-if "%" there.', left(a ->> 'name', 80); end if;
    if s.created_by is distinct from auth.uid() then raise exception 'That what-if is somebody else''s. An AI only deletes this person''s own.'; end if;
    perform pm_save_scenario(v, s.id, null);
    return jsonb_build_object('done', 'Deleted the what-if "' || s.name || '". The items kept their dates.');
  end if;
  c := ai_work_shift(a - 'name' - 'space');
  v := ai_work_one_space(array(select k::uuid from jsonb_object_keys(c) k));
  if exists (select 1 from pm_scenarios where project_id = v and lower(name) = lower(btrim(a ->> 'name'))) then raise exception 'There is a what-if "%" already. Give it another name.', left(a ->> 'name', 80); end if;
  perform pm_save_scenario(v, null, jsonb_build_object('name', a ->> 'name', 'changes', c));
  return jsonb_build_object('done', 'Saved the what-if "' || btrim(a ->> 'name') || '". No item moved. It can be looked at on the Timeline.');
end;
$$;

create or replace function public.aix_workbench_about(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare p pm_projects;
begin
  select * into p from pm_projects where id = ai_work_space(a ->> 'space');
  if (a ->> 'version')::int <> p.version then raise exception '% was changed since you read it, so nothing was saved. Look at workbench_space again.', p.name using errcode = 'OS409'; end if;
  if ai_only_start(a ->> 'about', p.description) then raise exception 'Nothing was saved: that is only the beginning of what is there, and the rest would be lost. A person changes a text that long on the site.'; end if;
  perform pm_save_project(p.id, jsonb_build_object('version', p.version, 'description', os_pictures_back(coalesce(a ->> 'about', ''), p.description)));
  return jsonb_build_object('done', 'Saved what ' || p.name || ' is about.', 'was', p.description);
end;
$$;

-- ---- The Inbox and around any record --------------------------------------------------------------------------------------------------------

create or replace function public.aix_inbox_mark_read(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_ids text[];
begin
  if (a -> 'all') = 'true'::jsonb then
    v_ids := array(select x ->> 'id' from jsonb_array_elements(my_updates() -> 'items') x where (x ->> 'unread')::boolean and not ai_work_off() ? (x ->> 'app'));   -- not those of an app that is left out: nobody read them
  else v_ids := array(select jsonb_array_elements_text(coalesce(a -> 'ids', '[]'))); end if;
  if v_ids = '{}' then raise exception '%', case when (a -> 'all') = 'true'::jsonb then 'Nothing is unread.' else 'Say which "ids", or "all".' end; end if;
  perform my_updates_read(v_ids);
  return jsonb_build_object('done', 'Marked as read: ' || cardinality(v_ids) || '.');
end;
$$;

create or replace function public.aix_record_watch(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare r jsonb := ai_work_record(a ->> 'kind', a ->> 'record');
begin
  perform os_watch(r ->> 'kind', (r ->> 'id')::uuid, auth.uid(), (a ->> 'on')::boolean);
  return jsonb_build_object('done', case when (a ->> 'on')::boolean then 'Watching ' else 'Not watching ' end || (r ->> 'name') || case when (a ->> 'on')::boolean then ' now.' else ' any more.' end);
end;
$$;

/** What this person may put back, and an AI may see. */
create or replace function public.ai_work_deleted(p_id text)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  select x into v from jsonb_array_elements(os_recently_deleted()) x where x ->> 'source' = 'record' and x ->> 'id' = btrim(p_id) and not ai_work_off() ? (x ->> 'app');
  if v is null then raise exception 'There is nothing deleted with the id "%" that this person can put back. recently_deleted lists them.', left(p_id, 40); end if;
  return v;
end;
$$;

create or replace function public.aix_record_put_back(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v jsonb := ai_work_deleted(a ->> 'id');
begin
  perform restore_deleted_record((v ->> 'id')::bigint);
  return jsonb_build_object('done', 'Put back: ' || lower(v ->> 'what') || ' "' || (v ->> 'label') || '".');
end;
$$;

select public.ai_abilities_add($json$[
 {"name": "workbench_change_many", "app": "projects", "kind": "do", "title": "Change up to 25 items at once", "description": "The same change to up to 25 items: priority, who has them, dates, sprint, item above, subsystem, a label, stuck. Says what they were. More items: workbench_change_more.", "words": "bulk several all assign due",
  "props": {"ids": {"type": "array", "maxItems": 25, "description": "Their keys"}, "changes": {"type": "object", "props": {"priority": {"type": "string", "enum": ["low", "medium", "high", "urgent"]}, "assignee": {"type": "string", "maxLength": 200}, "due": {"type": "string", "format": "date"}, "start": {"type": "string", "format": "date"},
   "sprint": {"type": "string", "maxLength": 80}, "parent": {"type": "string", "maxLength": 60}, "subsystem": {"type": "string", "maxLength": 200}, "add_labels": {"type": "array"}, "stuck": {"type": "boolean"}}}}, "required": ["ids", "changes"]},
 {"name": "workbench_link_items", "app": "projects", "kind": "do", "title": "Say that an item waits for another", "description": "One item waits for another, or not any more. Usual: it starts when the other is finished (FS). A loop is refused.", "words": "dependency blocks blocked by depends predecessor",
  "props": {"item": {"type": "string", "maxLength": 60, "description": "The one that waits"}, "waits_for": {"type": "string", "maxLength": 60}, "kind": {"type": "string", "enum": ["FS", "SS", "FF", "SF"]}, "days": {"type": "integer", "min": -365, "max": 365, "description": "Days between them"}, "remove": {"type": "boolean"}}, "required": ["item", "waits_for"]},
 {"name": "workbench_link_record", "app": "projects", "kind": "do", "title": "Link an item to an order, part or event", "description": "Link an item to an order, a part (with how many it needs, which reserves them), a sponsor, an event, a shift schedule or a related item, or take the link away.", "words": "reserve parts connect attach request",
  "props": {"item": {"type": "string", "maxLength": 60}, "kind": {"type": "string", "enum": ["order", "part", "sponsor", "event", "schedule", "item"]}, "record": {"type": "string", "maxLength": 200, "description": "Its number, name or id"}, "note": {"type": "string", "maxLength": 300}, "quantity": {"type": "number", "max": 1000000, "description": "For parts. 0: none reserved"}, "remove": {"type": "boolean"}}, "required": ["item", "kind", "record"]},
 {"name": "workbench_add_link", "app": "projects", "kind": "do", "title": "Add a document link or folder path", "description": "Add a link (https) to an item or a Space, or a folder path to an item. Uploading a file is done on the site.", "words": "url document sharepoint drive onshape file",
  "props": {"item": {"type": "string", "maxLength": 60}, "space": {"type": "string", "maxLength": 200}, "link": {"type": "string", "maxLength": 2000}, "title": {"type": "string", "maxLength": 200}, "category": {"type": "string", "maxLength": 60}}, "required": ["link", "title"]},
 {"name": "workbench_change_link", "app": "projects", "kind": "do", "title": "Rename or remove a link", "description": "Rename a link or put it in another category, or take it away. Also renames a file on an item: say the item and the file's name as id.", "words": "document url file rename",
  "props": {"id": {"type": "string", "maxLength": 200, "description": "From workbench_links"}, "item": {"type": "string", "maxLength": 60}, "title": {"type": "string", "maxLength": 120}, "category": {"type": "string", "maxLength": 60}, "remove": {"type": "boolean"}}, "required": ["id"]},
 {"name": "workbench_post_update", "app": "projects", "kind": "do", "title": "Post a Space update", "description": "Post how a Space is doing, for who runs it. It shows on the Space's page and on Dashboards.", "words": "status report health standup",
  "props": {"space": {"type": "string", "maxLength": 200}, "health": {"type": "string", "enum": ["on_track", "at_risk", "off_track"]}, "text": {"type": "string", "maxLength": 4000}}, "required": ["health", "text"]},
 {"name": "workbench_undo_move", "app": "projects", "kind": "do", "title": "Undo my last move of an item", "description": "Put an item back where it was before this person's last move, within a day and if nothing happened since.", "words": "revert mistake back", "props": {"item": {"type": "string", "maxLength": 60}}, "required": ["item"]},
 {"name": "workbench_comment_change", "app": "projects", "kind": "do", "title": "Change my own comment", "description": "Change the words of this person's own comment on an item. Send what it says now as was. To remove it: workbench_remove_comment.", "words": "edit delete note",
  "props": {"id": {"type": "string", "maxLength": 40, "description": "From workbench_comments"}, "text": {"type": "string", "maxLength": 10000}, "was": {"type": "string", "maxLength": 10000}}, "required": ["id", "text", "was"]},
 {"name": "workbench_pin", "app": "projects", "kind": "do", "title": "Pin a comment", "description": "Pin a comment to the top of its item, or unpin it.", "words": "important highlight", "props": {"comment": {"type": "string", "format": "uuid"}, "on": {"type": "boolean"}}, "required": ["comment", "on"]},
 {"name": "workbench_archive", "app": "projects", "kind": "do", "title": "Archive an item, or bring it back", "description": "Archive an item with what is under it (up to 5), or restore it. Nothing is deleted. More: workbench_archive_many.", "words": "hide close restore remove", "props": {"item": {"type": "string", "maxLength": 60}, "restore": {"type": "boolean"}}, "required": ["item"]},
 {"name": "workbench_shift_dates", "app": "projects", "kind": "do", "title": "Move the dates of several items", "description": "Move up to 25 items of a Space by a number of days, or give each its dates. Finished ones stay. What waits for them doesn't move by itself.", "words": "reschedule delay push later earlier postpone",
  "props": {"ids": {"type": "array", "maxItems": 25}, "days": {"type": "integer", "min": -730, "max": 730}, "dates": {"type": "array", "maxItems": 25, "items": {"required": ["id"], "props": {"id": {"type": "string", "maxLength": 60}, "start": {"type": "string", "format": "date"}, "due": {"type": "string", "format": "date"}}}}, "note": {"type": "string", "maxLength": 300, "description": "Why"}}},
 {"name": "workbench_date", "app": "projects", "kind": "do", "title": "Add or change a date of a Space", "description": "Add a date to the calendar of a Space, change it or remove it. It can repeat.", "words": "calendar meeting review deadline",
  "props": {"space": {"type": "string", "maxLength": 200}, "id": {"type": "string", "format": "uuid", "description": "To change one"}, "title": {"type": "string", "maxLength": 120}, "day": {"type": "string", "format": "date"}, "end": {"type": "string", "format": "date"}, "repeat": {"type": "string", "enum": ["none", "weekly", "biweekly", "monthly"]}, "repeat_until": {"type": "string", "format": "date"}, "notes": {"type": "string", "maxLength": 1000}, "remove": {"type": "boolean"}}},
 {"name": "workbench_team_date", "app": "projects", "kind": "do", "title": "Add or change a date of the whole team", "description": "Add, change or remove a race, review or deadline that shows on every timeline.", "words": "competition calendar milestone", "permissions": ["projects.manage"],
  "props": {"id": {"type": "string", "format": "uuid", "description": "To change one"}, "title": {"type": "string", "maxLength": 120}, "day": {"type": "string", "format": "date"}, "end": {"type": "string", "format": "date"}, "kind": {"type": "string", "enum": ["competition", "review", "deadline", "milestone", "break", "season"]}, "notes": {"type": "string", "maxLength": 500}, "remove": {"type": "boolean"}}},
 {"name": "workbench_sprint", "app": "projects", "kind": "do", "title": "Plan or start a sprint", "description": "Make a sprint, or change or start it by name. Ending one: workbench_close_sprint, workbench_delete_sprint. Items go in with workbench_change_item.", "words": "iteration plan backlog",
  "props": {"space": {"type": "string", "maxLength": 200}, "sprint": {"type": "string", "maxLength": 80, "description": "Its name"}, "name": {"type": "string", "maxLength": 80, "description": "A new name"}, "goal": {"type": "string", "maxLength": 1000}, "from": {"type": "string", "format": "date"}, "to": {"type": "string", "format": "date"}, "step": {"type": "string", "enum": ["save", "start"]}}, "required": ["sprint"]},
 {"name": "workbench_order", "app": "projects", "kind": "do", "title": "Put an item higher or lower", "description": "Change where an item stands in the backlog and on the board: first, last, or right after another.", "words": "rank sort priority backlog", "props": {"item": {"type": "string", "maxLength": 60}, "to": {"type": "string", "enum": ["first", "last"]}, "after": {"type": "string", "maxLength": 60}}, "required": ["item"]},
 {"name": "workbench_ask_access", "app": "projects", "kind": "do", "title": "Ask for access to a Space", "description": "Ask to work in a Space or to help run it. Whoever runs it decides.", "words": "permission join request", "props": {"space": {"type": "string", "maxLength": 200}, "level": {"type": "string", "enum": ["works", "runs"]}, "note": {"type": "string", "maxLength": 300}}, "required": ["space"]},
 {"name": "workbench_view", "app": "projects", "kind": "do", "title": "Save, change or delete my own view", "description": "Save a filter as a view of this person's own, change it or delete it. Sharing one is done on the site.", "words": "filter saved list",
  "props": {"id": {"type": "string", "format": "uuid", "description": "To change one"}, "version": {"type": "integer"}, "name": {"type": "string", "maxLength": 80}, "space": {"type": "string", "maxLength": 200, "description": "Left out: across Spaces"}, "kind": {"type": "string", "enum": ["list", "board", "timeline", "calendar"]},
   "shows": {"type": "object", "props": {"q": {"type": "string", "maxLength": 200}, "assignee": {"type": "string", "maxLength": 200, "description": "A name, me, nobody or anyone"}, "state": {"type": "string", "enum": ["any", "open", "todo", "doing", "done"]}, "kind": {"type": "string", "maxLength": 60}, "priority": {"type": "string", "enum": ["low", "medium", "high", "urgent"]}, "sort": {"type": "string", "enum": ["key", "title", "priority", "due", "updated", "rank"]}, "dir": {"type": "string", "enum": ["asc", "desc"]}}}, "remove": {"type": "boolean"}}},
 {"name": "workbench_copy_item", "app": "projects", "kind": "do", "title": "Copy an item", "description": "Copy an item with its words, answers, owner, labels and steps (unticked). Comments, files and links don't come along.", "words": "duplicate again template", "props": {"item": {"type": "string", "maxLength": 60}, "title": {"type": "string", "maxLength": 200}, "dates": {"type": "boolean", "description": "The same dates too"}}, "required": ["item"]},
 {"name": "workbench_save_baseline", "app": "projects", "kind": "do", "title": "Save a baseline", "description": "Keep today's dates of a Space under a name, to see later what moved.", "words": "plan snapshot timeline", "props": {"space": {"type": "string", "maxLength": 200}, "name": {"type": "string", "maxLength": 80}}, "required": ["name"]},
 {"name": "workbench_what_if", "app": "projects", "kind": "do", "title": "Save a what-if", "description": "Save other dates for some items under a name, without moving anything, or delete this person's own what-if.", "words": "scenario plan simulate timeline",
  "props": {"space": {"type": "string", "maxLength": 200, "description": "To delete one"}, "name": {"type": "string", "maxLength": 80}, "ids": {"type": "array", "maxItems": 25}, "days": {"type": "integer", "min": -730, "max": 730}, "dates": {"type": "array", "maxItems": 25, "items": {"required": ["id"], "props": {"id": {"type": "string", "maxLength": 60}, "start": {"type": "string", "format": "date"}, "due": {"type": "string", "format": "date"}}}}, "remove": {"type": "boolean"}}, "required": ["name"]},
 {"name": "workbench_about", "app": "projects", "kind": "do", "title": "Change what a Space is about", "description": "Write the About text of a Space, for who runs it. Read workbench_space first and send its version.", "words": "description", "props": {"space": {"type": "string", "maxLength": 200}, "about": {"type": "string", "maxLength": 5000}, "version": {"type": "integer"}}, "required": ["about", "version"]},
 {"name": "inbox_mark_read", "app": "", "kind": "do", "title": "Mark updates as read", "description": "Mark updates of the Inbox as read, by the ids inbox_updates gives, or all when the person said so.", "words": "notifications clear unread bell", "props": {"ids": {"type": "array", "maxItems": 50}, "all": {"type": "boolean"}}},
 {"name": "record_watch", "app": "", "kind": "do", "title": "Watch an item, order or sponsor", "description": "Start or stop getting messages about an item, an order or a sponsor, for this person.", "words": "follow subscribe notifications", "props": {"kind": {"type": "string", "enum": ["item", "order", "sponsor"]}, "record": {"type": "string", "maxLength": 200}, "on": {"type": "boolean"}}, "required": ["kind", "record", "on"]},
 {"name": "record_put_back", "app": "", "kind": "do", "title": "Put back something deleted", "description": "Put back one thing from recently_deleted, as it was. Several at once: record_put_back_many.", "words": "restore undelete trash", "props": {"id": {"type": "string", "maxLength": 40}}, "required": ["id"]}
]$json$);

-- ---- Prepared by the AI, pressed by the person: many at once --------------------------------------------------------------------------------

/** What changes, in words: [["Priority", "high"], …] from pm_bulk_update()'s own keys. */
create or replace function public.ai_work_said(p jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_array(case k when 'owner_id' then 'Assignee' when 'due_date' then 'Due' when 'start_date' then 'Start' when 'sprint_id' then 'Sprint' when 'parent_id' then 'Under' when 'subsystem_id' then 'Subsystem' when 'division_id' then 'Division' when 'add_labels' then 'Add the labels' when 'blocked' then 'Stuck' else 'Priority' end,
    coalesce(case k when 'owner_id' then ai_work_name((v #>> '{}')::uuid) when 'sprint_id' then (select name from pm_sprints where id = (v #>> '{}')::uuid) when 'parent_id' then (select key || ' ' || title from pm_items where id = (v #>> '{}')::uuid)
      when 'subsystem_id' then (select name from org_subsystems where id = (v #>> '{}')::uuid) when 'division_id' then (select name from org_divisions where id = (v #>> '{}')::uuid)
      when 'add_labels' then (select string_agg(x, ', ') from jsonb_array_elements_text(v) x) when 'blocked' then case when v = 'true' then 'yes' else 'no' end else v #>> '{}' end, 'none')) order by k), '[]')
  from jsonb_each(p) x(k, v);
$$;

/**
 * {item id: why} for those this change can't be made to, said on the page before the yes. Only a forecast of what pmx_update() refuses for
 * who may do what: the change itself is tried first, and anything it refuses that isn't here stops it all.
 */
create or replace function public.ai_work_cannot(p_ids uuid[], p jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  with c as (select pm_my_caps() as all_caps),
  i as (select x.id, x.archived_at, x.owner_id, x.sprint_id, c.all_caps -> x.project_id::text as caps,
      x.owner_id = auth.uid() or x.reporter_id = auth.uid() or exists (select 1 from pm_people w where w.item_id = x.id and w.user_id = auth.uid() and w.kind = 'collab') as mine
    from pm_items x, c where x.id = any(p_ids))
  select coalesce(jsonb_object_agg(id, why), '{}') from (
    select id, case when archived_at is not null then 'is archived'
      when not (caps ? 'edit' or (caps ? 'create' and coalesce(mine, false)) or (caps ? 'plan' and p - array['start_date', 'due_date', 'sprint_id', 'parent_id'] = '{}')) then 'isn''t this person''s to change'
      when p ? 'owner_id' and (p ->> 'owner_id')::uuid is distinct from owner_id and (p ->> 'owner_id')::uuid is distinct from auth.uid() and not caps ? 'assign' then 'isn''t this person''s to give to others'
      when p ? 'sprint_id' and (p ->> 'sprint_id')::uuid is distinct from sprint_id and not caps ? 'plan' then 'isn''t this person''s to plan' end as why from i) y where why is not null;
$$;

create or replace function public.aix_workbench_change_more_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_ids uuid[] := ai_work_items(a -> 'ids'); c jsonb := a -> 'changes'; v jsonb := ai_work_many(v_ids, c); v_no jsonb := ai_work_cannot(v_ids, v); n int := cardinality(v_ids); m int;
begin
  m := n - (select count(*) from jsonb_object_keys(v_no));
  if m = 0 then raise exception 'None of these can be changed. %', (select left(string_agg(i.key || ' ' || (v_no ->> i.id::text), ', ' order by i.key), 800) from pm_items i where i.id = any(v_ids)); end if;
  return jsonb_build_object('title', 'Change ' || m || case when m < n then ' of ' || n else '' end || case n when 1 then ' item?' else ' items?' end, 'yes', 'Change them', 'name', m || case m when 1 then ' item of ' else ' items of ' end || (select string_agg(distinct p.name, ', ') from pm_items i join pm_projects p on p.id = i.project_id where i.id = any(v_ids) and not v_no ? i.id::text),
    'link', 'projects/#/projects', 'rows', ai_work_said(v) || jsonb_build_array(jsonb_build_array('Will not change', case when m < n then (n - m) || ' of them, last in the list' end)),
    'items', (select jsonb_agg(key || ' · ' || title || coalesce(': stays as it is, it ' || (v_no ->> id::text), '') order by v_no ? id::text, key) from pm_items where id = any(v_ids)),
    'warning', 'No emails are sent. Whoever gets an item sees it in their Inbox.', 'print', (select ai_version(jsonb_agg(version order by id)) from pm_items where id = any(v_ids)),
    'fields', a || jsonb_build_object('ids', to_jsonb(v_ids), 'changes', c || jsonb_strip_nulls(jsonb_build_object('assignee', v -> 'owner_id', 'sprint', v -> 'sprint_id', 'parent', v -> 'parent_id', 'subsystem', coalesce(nullif(v -> 'subsystem_id', 'null'), v -> 'division_id')))));
end;
$$;
create or replace function public.aix_workbench_change_more(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_ids uuid[] := ai_work_items(a -> 'ids'); v jsonb := ai_work_many(v_ids, a -> 'changes'); v_no jsonb := ai_work_cannot(v_ids, v);
begin
  v := pm_bulk_update(array(select x from unnest(v_ids) x where not v_no ? x::text), v);
  if jsonb_array_length(v -> 'failed') > 0 then   -- the page says exactly which change, so anything else stops it all
    raise exception 'Nothing was changed. Leave these out, they can''t be changed like that: %', (select left(string_agg(concat_ws(': ', x ->> 'key', x ->> 'error'), ' '), 1500) from jsonb_array_elements(v -> 'failed') x);
  end if;
  return jsonb_build_object('done', 'Changed ' || (v ->> 'changed') || ' of ' || cardinality(v_ids) || ' items.');
end;
$$;

create or replace function public.aix_workbench_shift_more_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := ai_work_shift(a); v_ids uuid[] := array(select k::uuid from jsonb_object_keys(v) k); v_said uuid[] := ai_work_items(a -> 'ids'); v_space uuid := ai_work_one_space(v_ids); d int := (a ->> 'days')::int;
begin
  return jsonb_build_object('title', 'Move the dates of ' || cardinality(v_ids) || case cardinality(v_ids) when 1 then ' item?' else ' items?' end, 'yes', 'Move the dates', 'name', (select name from pm_projects where id = v_space), 'link', 'projects/#/projects/p/' || (select key from pm_projects where id = v_space) || '/timeline',
    'rows', jsonb_build_array(jsonb_build_array('By', abs(d) || case abs(d) when 1 then ' day ' else ' days ' end || case when d > 0 then 'later' else 'earlier' end), jsonb_build_array('Will not change', case when cardinality(v_said) > cardinality(v_ids) then (cardinality(v_said) - cardinality(v_ids)) || ' of them, last in the list' end)),
    'items', (select jsonb_agg(i.key || ' · ' || i.title || case when v ? i.id::text then ': ' || concat_ws(' to ', i.start_date, i.due_date) || ' → ' || concat_ws(' to ', v -> i.id::text ->> 'start', v -> i.id::text ->> 'due') else ': stays as it is, it is finished, archived or has no date' end order by not v ? i.id::text, i.due_date, i.key) from pm_items i where i.id = any(v_said)),
    'warning', 'What waits for these does not move along.', 'print', (select ai_version(jsonb_agg(version order by id)) from pm_items where id = any(v_said)), 'fields', a || jsonb_build_object('ids', to_jsonb(v_said)));
end;
$$;
create or replace function public.aix_workbench_shift_more(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v jsonb := ai_work_shift(a);
begin
  perform pm_reschedule(ai_work_one_space(array(select k::uuid from jsonb_object_keys(v) k)), v, coalesce(a ->> 'note', ''), null);
  return jsonb_build_object('done', 'Moved the dates of ' || (select count(*) from jsonb_object_keys(v)) || ' of ' || cardinality(ai_work_items(a -> 'ids')) || ' items.');
end;
$$;

create or replace function public.aix_workbench_archive_many_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_ids uuid[] := ai_work_items(a -> 'items'); v_back boolean := coalesce((a ->> 'restore')::boolean, false); v_all jsonb;
begin
  if exists (select 1 from pm_items where id = any(v_ids) and (archived_at is null) = v_back) then raise exception 'Some of those are%archived.', case when v_back then ' not ' else ' already ' end; end if;
  select jsonb_agg(distinct x) into v_all from (select key || ' · ' || title as x from pm_items where id = any(v_ids) union select u.key || ' · ' || u.title from unnest(v_ids) i, ai_work_under(i, v_back) u) y;
  return jsonb_build_object('title', case when v_back then 'Bring back ' else 'Archive ' end || jsonb_array_length(v_all) || ' items?', 'yes', case when v_back then 'Bring them back' else 'Archive them' end, 'name', jsonb_array_length(v_all) || ' items', 'link', 'projects/#/projects',
    'items', v_all, 'warning', case when not v_back then 'What is under them goes along, and what waits for an approval stops waiting. Nothing is deleted: they can be brought back.' end,
    'fields', a || jsonb_build_object('items', to_jsonb(v_ids)));
end;
$$;
create or replace function public.aix_workbench_archive_many(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v uuid; v_back boolean := coalesce((a ->> 'restore')::boolean, false);
begin foreach v in array ai_work_items(a -> 'items') loop perform pm_archive_item(v, not v_back); end loop; return '{}'; end;
$$;

-- ---- One item: a decision, another Space, gone ------------------------------------------------------------------------------------------

create or replace function public.aix_workbench_decide_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare i pm_items; p pm_approvals; t pm_transitions; v_yes boolean := (a ->> 'approve')::boolean;
begin
  select * into i from pm_items where id = ai_item(a ->> 'item');
  select * into p from pm_approvals where item_id = i.id and status = 'pending' order by requested_at desc limit 1;
  if p.id is null then raise exception '% doesn''t wait for an approval.', i.key; end if;
  if not v_yes and btrim(coalesce(a ->> 'note', '')) = '' then raise exception 'Say why it is sent back, as "note".'; end if;
  select * into t from pm_transitions where id = p.transition_id;
  return jsonb_build_object('title', case when v_yes then 'Approve this?' else 'Send this back?' end, 'yes', case when v_yes then 'Approve it' else 'Send it back' end, 'name', i.key || ': ' || i.title, 'link', 'projects/#/projects/item/' || i.key,
    'before', ai_work_status(i.status_id), 'after', case when v_yes then ai_work_status(t.to_status) else ai_work_status(i.status_id) end,
    'rows', jsonb_build_array(jsonb_build_array('The move', t.name), jsonb_build_array('Asked by', ai_work_name(p.requested_by)), jsonb_build_array('They said', p.payload ->> 'comment'), jsonb_build_array('Whose it is', ai_work_name(i.owner_id)), jsonb_build_array('What done means', nullif(i.acceptance, ''))),
    'warning', 'Whoever asked and whoever has the item are told.', 'record', jsonb_build_object('table', 'pm_items', 'id', i.id), 'print', ai_version(to_jsonb(i) || jsonb_build_object('a', p.id)), 'fields', a || jsonb_build_object('item', i.id));
end;
$$;
create or replace function public.aix_workbench_decide(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
begin
  perform pm_decide_approval((select id from pm_approvals where item_id = ai_item(a ->> 'item') and status = 'pending' order by requested_at desc limit 1), (a ->> 'approve')::boolean, concat_ws(' ', nullif(btrim(a ->> 'note'), ''), nullif(ai_confirmed_note(), '')));
  return '{}';
end;
$$;

create or replace function public.aix_workbench_accept_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare i pm_items; v_yes boolean := coalesce((a ->> 'accepted')::boolean, true);
begin
  select * into i from pm_items where id = ai_item(a ->> 'item');
  if (i.accepted_at is not null) = v_yes then raise exception '% is%accepted.', i.key, case when v_yes then ' already ' else ' not ' end; end if;
  return jsonb_build_object('title', case when v_yes then 'Accept this work?' else 'Take the acceptance back?' end, 'yes', case when v_yes then 'Accept it' else 'Take it back' end, 'name', i.key || ': ' || i.title, 'link', 'projects/#/projects/item/' || i.key,
    'before', case when v_yes then 'Not reviewed' else 'Accepted by ' || ai_work_name(i.accepted_by) end, 'after', case when v_yes then 'Reviewed and accepted' else 'Not accepted' end,
    'rows', jsonb_build_array(jsonb_build_array('State', ai_work_status(i.status_id)), jsonb_build_array('Whose it is', ai_work_name(i.owner_id)), jsonb_build_array('What done means', nullif(i.acceptance, ''))), 'warning', case when i.owner_id is not null then ai_work_name(i.owner_id) || ' is told.' end,
    'record', jsonb_build_object('table', 'pm_items', 'id', i.id), 'print', ai_version(to_jsonb(i)), 'fields', a || jsonb_build_object('item', i.id));
end;
$$;
create or replace function public.aix_workbench_accept(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform pm_accept(ai_item(a ->> 'item'), coalesce((a ->> 'accepted')::boolean, true)); return '{}'; end; $$;

create or replace function public.aix_workbench_remove_comment_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare c pm_comments; i pm_items;
begin
  select * into c from pm_comments where id = (a ->> 'id')::uuid and deleted_at is null;
  if c.id is null then raise exception 'That comment isn''t there. workbench_comments gives the ids.'; end if;
  select * into i from pm_items where id = c.item_id;
  return jsonb_build_object('title', 'Remove this comment?', 'yes', 'Remove it', 'name', case when c.author_id = auth.uid() then 'This person''s own comment' else 'A comment by ' || coalesce(ai_work_name(c.author_id), 'someone') end || ' on ' || i.key, 'link', 'projects/#/projects/item/' || i.key, 'before', os_plain_text(c.body), 'after', '(removed)',
    'warning', 'Its words are gone for good.', 'record', jsonb_build_object('table', 'pm_comments', 'id', c.id), 'print', ai_version(to_jsonb(c)));
end;
$$;
create or replace function public.aix_workbench_remove_comment(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform pm_edit_comment((a ->> 'id')::uuid, null); return '{}'; end; $$;

create or replace function public.aix_workbench_move_item_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare i pm_items; v_to uuid := ai_space(a ->> 'space'); t pm_types; s uuid; v_lost jsonb; n int;
begin
  select * into i from pm_items where id = ai_item(a ->> 'item');
  if v_to = i.project_id then raise exception '% is in that Space already.', i.key; end if;
  select * into t from pm_types where id = case when a ? 'kind' then ai_work_type(v_to, a ->> 'kind') else ai_work_type(v_to, (select name from pm_types where id = i.type_id)) end;
  if a ? 'state' then s := (select x.id from pm_statuses x where x.workflow_id = t.workflow_id and (lower(x.name) = lower(btrim(a ->> 'state')) or x.id::text = a ->> 'state'));
    if s is null then raise exception 'A % there has no state "%".', t.name, left(a ->> 'state', 60); end if;
  end if;
  select jsonb_agg(f.name || ': ' || ai_work_plain(e.value) order by f.sort) into v_lost from jsonb_each(i.custom) e join pm_fields f on f.project_id = i.project_id and f.key = e.key
    where e.value not in ('null', '""', '[]') and not exists (select 1 from pm_fields g where g.project_id = v_to and g.key = e.key and g.archived_at is null and g.type <> 'formula' and (cardinality(g.type_ids) = 0 or t.id = any(g.type_ids)));
  select count(*) into n from pm_items where parent_id = i.id;
  return jsonb_build_object('title', 'Move this item to another Space?', 'yes', 'Move it', 'name', i.key || ': ' || i.title, 'link', 'projects/#/projects/item/' || i.key, 'before', (select name from pm_projects where id = i.project_id), 'after', (select name from pm_projects where id = v_to),
    'rows', jsonb_build_array(jsonb_build_array('Becomes a', t.name), jsonb_build_array('State there', coalesce(ai_work_status(s), (select x.name from pm_statuses x where x.workflow_id = t.workflow_id order by x.sort, x.name limit 1))), jsonb_build_array('Items under it that stay', case when n > 0 then n::text end)),
    'items', v_lost, 'warning', concat_ws(' ', 'It gets a new key, and whoever sees that Space can open it.', case when v_lost is not null then 'The answers listed here are lost: that Space doesn''t ask for them.' end), 'record', jsonb_build_object('table', 'pm_items', 'id', i.id), 'print', ai_version(to_jsonb(i)),
    'fields', a || jsonb_build_object('item', i.id, 'space', v_to, 'kind', t.id) || case when s is not null then jsonb_build_object('state', s) else '{}' end);
end;
$$;
create or replace function public.aix_workbench_move_item(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin return jsonb_build_object('key', pm_move_item((a ->> 'item')::uuid, jsonb_strip_nulls(jsonb_build_object('project_id', a -> 'space', 'type_id', a -> 'kind', 'status_id', a -> 'state'))) -> 'key'); end; $$;

create or replace function public.aix_workbench_delete_item_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare i pm_items; v jsonb;
begin
  select * into i from pm_items where id = ai_item(a ->> 'item');
  select jsonb_agg(x order by x) into v from (select key || ' · ' || title as x from ai_work_under(i.id, true) union select key || ' · ' || title from ai_work_under(i.id, false)) y;
  return jsonb_build_object('title', 'Delete this item?', 'yes', 'Delete it', 'name', i.key || ': ' || i.title, 'link', 'projects/#/projects/item/' || i.key, 'rows', jsonb_build_array(jsonb_build_array('Whose it is', ai_work_name(i.owner_id)), jsonb_build_array('Comments', nullif((select count(*) from pm_comments where item_id = i.id and deleted_at is null), 0)), jsonb_build_array('Goes along', case when v is not null then jsonb_array_length(v) || ' under it' end)),
    'items', v, 'warning', 'It can be put back from Recently deleted for 90 days, then it is gone. Archiving keeps it.', 'twice', true, 'record', jsonb_build_object('table', 'pm_items', 'id', i.id), 'print', ai_version(to_jsonb(i)), 'fields', a || jsonb_build_object('item', i.id));
end;
$$;
create or replace function public.aix_workbench_delete_item(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform pm_delete_item(ai_item(a ->> 'item'), false); return '{}'; end; $$;

-- ---- Who may do what in a Space -----------------------------------------------------------------------------------------------------------

create or replace function public.ai_work_level(p_key text)
returns text language sql immutable set search_path = public, pg_temp
as $$ select case p_key when 'sees' then 'viewer' when 'works' then 'contributor' when 'runs' then 'manager' end $$;

create or replace function public.aix_workbench_answer_access_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare p pm_projects; v_who uuid := ai_person(a ->> 'person'); r jsonb; v_yes boolean := (a ->> 'allow')::boolean;
begin
  select * into p from pm_projects where id = ai_work_space(a ->> 'space');
  select x into r from jsonb_array_elements(pm_space_people(p.id) -> 'waiting') x where x ->> 'user' = v_who::text;
  if r is null then raise exception '% isn''t asking for access to %, or somebody else answers it.', ai_work_name(v_who), p.name; end if;
  return jsonb_build_object('title', case when v_yes then 'Give this person access?' else 'Say not now?' end, 'yes', case when v_yes then 'Allow it' else 'Not now' end, 'name', ai_work_name(v_who) || ' in ' || p.name, 'link', 'projects/#/projects/p/' || p.key || '/settings/people',
    'after', case when not v_yes then 'No change' when r ->> 'level' = 'runs' then 'Helps run ' || p.name else 'Works in ' || p.name end, 'rows', jsonb_build_array(jsonb_build_array('They wrote', r ->> 'note')), 'warning', ai_work_name(v_who) || ' is told.', 'twice', v_yes,
    'record', jsonb_build_object('table', 'pm_access_requests', 'id', r ->> 'id'), 'print', ai_version(r), 'fields', a || jsonb_build_object('space', p.id, 'person', v_who));
end;
$$;
create or replace function public.aix_workbench_answer_access(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
begin
  perform pm_answer_access((select (x ->> 'id')::uuid from jsonb_array_elements(pm_space_people(ai_work_space(a ->> 'space')) -> 'waiting') x where x ->> 'user' = ai_person(a ->> 'person')::text), (a ->> 'allow')::boolean);
  return '{}';
end;
$$;

create or replace function public.aix_workbench_set_person_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare p pm_projects; v_who uuid := ai_person(a ->> 'person'); v_now text; v_words jsonb := '{"sees": "Sees it and comments", "works": "Works here", "runs": "Runs it", "none": "Not on the list"}';
begin
  select * into p from pm_projects where id = ai_work_space(a ->> 'space');
  select r.name into v_now from pm_members m join pm_roles r on r.id = m.role_id where m.project_id = p.id and m.user_id = v_who;
  if v_now is null and a ->> 'level' = 'none' then raise exception '% isn''t on the list of %.', ai_work_name(v_who), p.name; end if;
  if a ->> 'level' <> 'none' and not exists (select 1 from pm_roles where project_id = p.id and key = ai_work_level(a ->> 'level')) then raise exception '% doesn''t have that level.', p.name; end if;
  return jsonb_build_object('title', 'Change what this person may do here?', 'yes', case a ->> 'level' when 'none' then 'Take them off the list' else 'Give them this level' end, 'name', ai_work_name(v_who) || ' in ' || p.name, 'link', 'projects/#/projects/p/' || p.key || '/settings/people',
    'before', coalesce(v_now, 'Not on the list'), 'after', v_words ->> (a ->> 'level'), 'warning', case when a ->> 'level' = 'runs' then 'Whoever runs a Space can change its settings and give others access.' when a ->> 'level' = 'none' then 'What their subsystem or role gives them stays.' end, 'twice', true,
    'print', (select ai_version(to_jsonb(m)) from pm_members m where m.project_id = p.id and m.user_id = v_who), 'fields', a || jsonb_build_object('space', p.id, 'person', v_who));
end;
$$;
create or replace function public.aix_workbench_set_person(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space');
begin
  perform pm_set_member(v, ai_person(a ->> 'person'), (select id from pm_roles where project_id = v and key = ai_work_level(a ->> 'level')));
  return '{}';
end;
$$;

create or replace function public.aix_workbench_set_builder_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space'); t uuid := ai_work_type(v, a ->> 'process'); v_who uuid := ai_person(a ->> 'person'); v_on boolean := (a ->> 'on')::boolean; v_is boolean;
begin
  v_is := exists (select 1 from pm_builders where type_id = t and user_id = v_who);
  if v_is = v_on then raise exception '% is%a builder of that.', ai_work_name(v_who), case when v_on then ' already ' else ' not ' end; end if;
  return jsonb_build_object('title', case when v_on then 'Make this person a builder?' else 'Take this builder off the list?' end, 'yes', case when v_on then 'Make them a builder' else 'Take them off' end, 'name', ai_work_name(v_who) || ': ' || (select name from pm_types where id = t) || ' in ' || (select name from pm_projects where id = v), 'link', 'projects/#/projects/p/' || (select key from pm_projects where id = v) || '/settings/making',
    'before', case when v_is then 'Builder' else 'Not a builder' end, 'after', case when v_on then 'Reviews, starts and finishes these requests' else 'Can''t make builder moves any more. Requests they have stay theirs' end, 'twice', true, 'fields', a || jsonb_build_object('space', v, 'process', t, 'person', v_who));
end;
$$;
create or replace function public.aix_workbench_set_builder(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform pm_set_builder(ai_work_type(ai_work_space(a ->> 'space'), a ->> 'process'), ai_person(a ->> 'person'), (a ->> 'on')::boolean); return '{}'; end; $$;

-- ---- A Space, its plan and its settings -----------------------------------------------------------------------------------------------------

create or replace function public.aix_workbench_close_sprint_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space'); s pm_sprints; v_to uuid := ai_work_sprint(v, a ->> 'move_to'); v_open jsonb;
begin
  select * into s from pm_sprints where id = ai_work_sprint(v, a ->> 'sprint');
  if s.status = 'closed' then raise exception 'That sprint is closed.'; end if;
  select jsonb_agg(key || ' · ' || title order by key) into v_open from pm_items where sprint_id = s.id and category <> 'done';
  return jsonb_build_object('title', 'Close this sprint?', 'yes', 'Close the sprint', 'name', s.name || ' in ' || (select name from pm_projects where id = v), 'link', 'projects/#/projects/p/' || (select key from pm_projects where id = v) || '/backlog', 'before', s.status, 'after', 'closed',
    'rows', jsonb_build_array(jsonb_build_array('Finished', (select count(*) from pm_items where sprint_id = s.id and category = 'done')), jsonb_build_array('What isn''t finished goes to', coalesce((select name from pm_sprints where id = v_to), 'the backlog'))), 'items', v_open, 'warning', 'A closed sprint can''t be opened again.',
    'record', jsonb_build_object('table', 'pm_sprints', 'id', s.id), 'print', ai_version(to_jsonb(s)), 'fields', a || jsonb_build_object('space', v, 'sprint', s.id) || case when v_to is not null then jsonb_build_object('move_to', v_to) else '{}' end);
end;
$$;
create or replace function public.aix_workbench_close_sprint(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space');
begin perform pm_save_sprint(v, ai_work_sprint(v, a ->> 'sprint'), jsonb_build_object('status', 'closed', 'move_to', ai_work_sprint(v, a ->> 'move_to'))); return '{}'; end;
$$;

create or replace function public.aix_workbench_delete_sprint_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space'); s pm_sprints; n int;
begin
  select * into s from pm_sprints where id = ai_work_sprint(v, a ->> 'sprint');
  if s.id is null then raise exception 'Say which "sprint".'; end if;
  select count(*) into n from pm_items where sprint_id = s.id;
  return jsonb_build_object('title', 'Delete this sprint?', 'yes', 'Delete the sprint', 'name', s.name || ' in ' || (select name from pm_projects where id = v), 'link', 'projects/#/projects/p/' || (select key from pm_projects where id = v) || '/backlog',
    'rows', jsonb_build_array(jsonb_build_array('Goal', s.goal), jsonb_build_array('Dates', concat_ws(' to ', s.start_date, s.end_date)), jsonb_build_array('Items that lose their sprint', n)), 'items', (select jsonb_agg(key || ' · ' || title order by key) from pm_items where sprint_id = s.id),
    'warning', 'It can''t be put back.' || case when n > 0 then ' Its items stay, in the backlog.' else '' end, 'record', jsonb_build_object('table', 'pm_sprints', 'id', s.id), 'print', ai_version(to_jsonb(s)), 'fields', a || jsonb_build_object('space', v, 'sprint', s.id));
end;
$$;
create or replace function public.aix_workbench_delete_sprint(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space');
begin perform pm_save_sprint(v, ai_work_sprint(v, a ->> 'sprint'), '{"delete": true}'); return '{}'; end;
$$;

create or replace function public.ai_work_template(p_name text)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid;
begin
  if btrim(coalesce(p_name, '')) = '' then return null; end if;
  select id into v from pm_templates where archived_at is null and (id::text = lower(btrim(p_name)) or lower(name) = lower(btrim(p_name))) limit 1;
  if v is null then raise exception 'There is no template "%". There are: %.', left(p_name, 60), coalesce((select string_agg(name, ', ' order by name) from pm_templates where archived_at is null), 'none'); end if;
  return v;
end;
$$;

create or replace function public.aix_workbench_new_space_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_t uuid := ai_work_template(a ->> 'template'); o jsonb := case when btrim(coalesce(a ->> 'subsystem', '')) <> '' then ai_work_org(a ->> 'subsystem') end;
begin
  if o ? 'division' then raise exception 'Say a subsystem, not a division.'; end if;
  return jsonb_build_object('title', 'Make a new Space?', 'yes', 'Make the Space', 'name', btrim(a ->> 'name') || ' (' || upper(btrim(a ->> 'key')) || ')', 'link', 'projects/#/projects', 'rows', jsonb_build_array(jsonb_build_array('Set up like', coalesce((select name from pm_templates where id = v_t), 'the usual')),
      jsonb_build_array('Subsystem', o ->> 'name'), jsonb_build_array('Who sees it', case when a ->> 'who_sees' = 'added' then 'Only people added to it' else 'The whole team' end)),
    'warning', 'The key can''t be changed later: it is in the name of every item. This person will run it.', 'fields', a || jsonb_strip_nulls(jsonb_build_object('template', v_t, 'subsystem', o #> '{subs,0}')));
end;
$$;
create or replace function public.aix_workbench_new_space(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
begin
  return jsonb_build_object('key', pm_save_project(null, jsonb_strip_nulls(jsonb_build_object('name', a ->> 'name', 'key', a ->> 'key', 'template_id', ai_work_template(a ->> 'template'), 'visibility', case when a ->> 'who_sees' = 'added' then 'private' else 'team' end,
    'subsystem_id', case when btrim(coalesce(a ->> 'subsystem', '')) <> '' then ai_work_org(a ->> 'subsystem') #> '{subs,0}' end))) -> 'key');
end;
$$;

/** The settings said, as pm_save_project() takes them. */
create or replace function public.ai_work_settings(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := '{}'; s jsonb := '{}'; o jsonb;
begin
  perform ai_work_named(a);
  if a ? 'name' then v := v || jsonb_build_object('name', btrim(a ->> 'name')); end if;
  if a ? 'lead' then v := v || jsonb_build_object('lead_id', case when btrim(a ->> 'lead') <> '' then ai_person(a ->> 'lead') end); end if;
  if a ? 'car' then v := v || jsonb_build_object('vehicle', a ->> 'car'); end if;
  if a ? 'who_sees' then v := v || jsonb_build_object('visibility', case a ->> 'who_sees' when 'added' then 'private' else 'team' end); end if;
  if a ? 'whole_team' then v := v || jsonb_build_object('team_role_id', (select id from pm_roles where project_id = ai_work_space(a ->> 'space') and key = ai_work_level(a ->> 'whole_team'))); if v ->> 'team_role_id' is null then raise exception 'This Space doesn''t have that level.'; end if; end if;
  if a ? 'subsystem' then
    if btrim(a ->> 'subsystem') = '' then v := v || '{"subsystem_id": null, "division_id": null}';
    else o := ai_work_org(a ->> 'subsystem'); v := v || case when o ? 'division' then jsonb_build_object('subsystem_id', null, 'division_id', o -> 'division') else jsonb_build_object('subsystem_id', o #> '{subs,0}') end; end if;
  end if;
  if a ? 'sprints' then s := s || jsonb_build_object('sprints', a -> 'sprints'); end if;
  if a ? 'sprint_days' then s := s || jsonb_build_object('sprint_days', a -> 'sprint_days'); end if;
  if a ? 'hidden_tabs' then s := s || jsonb_build_object('hidden_tabs', a -> 'hidden_tabs'); end if;
  if a ? 'days_off' then s := s || jsonb_build_object('holidays', a -> 'days_off'); end if;
  if a ? 'order_days' then s := s || jsonb_build_object('order_lead_days', a -> 'order_days'); end if;
  if a ? 'budget' then s := s || jsonb_build_object('budget', nullif((a ->> 'budget')::numeric, 0)); end if;
  if s <> '{}' then v := v || jsonb_build_object('settings', s); end if;
  if v = '{}' then raise exception 'Say what to change.'; end if;
  return v;
end;
$$;

create or replace function public.aix_workbench_space_settings_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare p pm_projects; v jsonb := ai_work_settings(a); v_words jsonb := '{"viewer": "sees it and comments", "contributor": "works there too", "requester": "sends requests"}';
begin
  select * into p from pm_projects where id = ai_work_space(a ->> 'space');
  return jsonb_build_object('title', 'Change the settings of this Space?', 'yes', 'Save the settings', 'name', p.name, 'link', 'projects/#/projects/p/' || p.key || '/settings', 'rows', (select coalesce(jsonb_agg(jsonb_build_array(l, w, n) order by o), '[]') from (values
      (1, 'name', 'Name', p.name, v ->> 'name'), (2, 'lead_id', 'Lead', ai_work_name(p.lead_id), ai_work_name((v ->> 'lead_id')::uuid)), (3, 'vehicle', 'Car', nullif(p.vehicle, ''), nullif(v ->> 'vehicle', '')),
      (4, 'visibility', 'Who sees it', case p.visibility when 'private' then 'only people added' else 'the whole team' end, case v ->> 'visibility' when 'private' then 'only people added' else 'the whole team' end),
      (5, 'team_role_id', 'The whole team', (select v_words ->> key from pm_roles where id = p.team_role_id), (select v_words ->> key from pm_roles where id = (v ->> 'team_role_id')::uuid)),
      (6, 'subsystem_id', 'Belongs to', coalesce((select name from org_subsystems where id = p.subsystem_id), (select name from org_divisions where id = p.division_id)), coalesce((select name from org_subsystems where id = (v ->> 'subsystem_id')::uuid), (select name from org_divisions where id = (v ->> 'division_id')::uuid)))) x(o, k, l, w, n) where v ? k)
      || (select coalesce(jsonb_agg(jsonb_build_array(case k when 'sprints' then 'Plans in sprints' when 'sprint_days' then 'Days in a sprint' when 'hidden_tabs' then 'Hidden tabs' when 'holidays' then 'Days off' when 'order_lead_days' then 'Warn about orders, days before' else 'Budget' end, ai_work_plain(p.settings -> k), ai_work_plain(x)) order by k), '[]') from jsonb_each(coalesce(v -> 'settings', '{}')) y(k, x)),
    'warning', case when v ? 'lead_id' then 'The lead runs the Space: they can change its settings and give others access.' when v ? 'visibility' or v ? 'team_role_id' or v ? 'subsystem_id' then 'This changes who can open this Space or work in it.' end,
    'twice', v ?| array['lead_id', 'visibility', 'team_role_id', 'subsystem_id'], 'record', jsonb_build_object('table', 'pm_projects', 'id', p.id), 'print', ai_version(jsonb_build_object('v', p.version)),
    'fields', a || jsonb_build_object('space', p.id) || jsonb_strip_nulls(jsonb_build_object('lead', v -> 'lead_id', 'subsystem', coalesce(nullif(v -> 'subsystem_id', 'null'), v -> 'division_id'))));
end;
$$;
create or replace function public.aix_workbench_space_settings(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform pm_save_project(ai_work_space(a ->> 'space'), ai_work_settings(a)); return '{}'; end; $$;

create or replace function public.aix_workbench_archive_space_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare p pm_projects; v_back boolean := coalesce((a ->> 'restore')::boolean, false);
begin
  select * into p from pm_projects where id = ai_space(a ->> 'space');
  if (p.archived_at is null) = v_back then raise exception '% is%archived.', p.name, case when v_back then ' not ' else ' already ' end; end if;
  return jsonb_build_object('title', case when v_back then 'Bring this Space back?' else 'Archive this Space?' end, 'yes', case when v_back then 'Restore the Space' else 'Archive the Space' end, 'name', p.name, 'link', 'projects/#/projects/p/' || p.key, 'rows', jsonb_build_array(jsonb_build_array('Open items', (select count(*) from pm_items where project_id = p.id and archived_at is null and category <> 'done'))),
    'warning', case when not v_back then 'Nothing is deleted. It leaves the list of Spaces for everyone, and nothing new can be added until it is restored.' end, 'record', jsonb_build_object('table', 'pm_projects', 'id', p.id), 'print', ai_version(jsonb_build_object('v', p.version)), 'fields', a || jsonb_build_object('space', p.id));
end;
$$;
create or replace function public.aix_workbench_archive_space(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform pm_save_project(ai_space(a ->> 'space'), jsonb_build_object('archived', not coalesce((a ->> 'restore')::boolean, false))); return '{}'; end; $$;

create or replace function public.ai_work_car(p_name text)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid;
begin
  if btrim(coalesce(p_name, '')) = '' then return null; end if;
  select id into v from pm_programs where id::text = lower(btrim(p_name)) or lower(btrim(name)) = lower(btrim(p_name)) order by archived_at is not null limit 1;
  if v is null then raise exception 'There is no car "%". There are: %. To make one, say its name as "name" and leave out "car".', left(p_name, 60), coalesce((select string_agg(name, ', ' order by sort, name) from pm_programs), 'none'); end if;
  return v;
end;
$$;
create or replace function public.ai_work_car_changes(a jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$
  select ai_lean('{}') || coalesce(jsonb_object_agg(case k when 'about' then 'description' when 'from' then 'start_date' when 'to' then 'end_date' when 'number' then 'vehicle' else k end, v), '{}') from jsonb_each(a) x(k, v) where k in ('name', 'about', 'from', 'to', 'number', 'current', 'archived');
$$;

create or replace function public.aix_workbench_car_cycle_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare g pm_programs; v jsonb := ai_work_car_changes(a);
begin
  select * into g from pm_programs where id = ai_work_car(a ->> 'car');
  if v = '{}' then raise exception 'Say what to change.'; end if;
  if g.id is null and btrim(coalesce(a ->> 'name', '')) = '' then raise exception 'Say which "car", or the "name" of a new one.'; end if;
  perform ai_work_named(a);
  if g.id is null and a ? 'archived' then raise exception 'A new car isn''t archived.'; end if;
  return jsonb_build_object('title', case when g.id is null then 'Add a car cycle?' else 'Change this car cycle?' end, 'yes', case when g.id is null then 'Add the car' else 'Save the car' end, 'name', coalesce(g.name, btrim(a ->> 'name')), 'link', 'projects/#/projects/cycles',
    'rows', (select jsonb_agg(jsonb_build_array(case k when 'vehicle' then 'Car' when 'description' then 'About' when 'start_date' then 'From' when 'end_date' then 'To' when 'current' then 'The current one' when 'archived' then 'Archived' else 'Name' end, ai_work_plain(case when g.id is null then x when k = 'current' then to_jsonb(g.is_current) when k = 'archived' then to_jsonb(g.archived_at is not null) else to_jsonb(g) -> k end)) || case when g.id is null then '[]' else jsonb_build_array(ai_work_plain(x)) end order by k) from jsonb_each(v) y(k, x)),
    'warning', case when v -> 'current' = 'true' then 'Every Space shows this car from then on.' end, 'record', case when g.id is not null then jsonb_build_object('table', 'pm_programs', 'id', g.id) end, 'print', ai_version(to_jsonb(g)), 'fields', a || case when g.id is not null then jsonb_build_object('car', g.id) else '{}' end);
end;
$$;
create or replace function public.aix_workbench_car_cycle(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform pm_save_program(ai_work_car(a ->> 'car'), ai_work_car_changes(a)); return '{}'; end; $$;

create or replace function public.aix_workbench_delete_baseline_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space'); b pm_baselines;
begin
  select * into b from pm_baselines where project_id = v and (lower(name) = lower(btrim(a ->> 'name')) or id::text = a ->> 'name') order by created_at desc limit 1;
  if b.id is null then raise exception 'There is no baseline "%" there.', left(a ->> 'name', 80); end if;
  return jsonb_build_object('title', 'Delete this baseline?', 'yes', 'Delete the baseline', 'name', b.name || ' in ' || (select name from pm_projects where id = v), 'link', 'projects/#/projects/p/' || (select key from pm_projects where id = v) || '/timeline', 'rows', jsonb_build_array(jsonb_build_array('Saved', os_day(b.created_at)), jsonb_build_array('By', ai_work_name(b.created_by))),
    'warning', 'It can''t be put back: the dates of that day are gone.', 'twice', true, 'record', jsonb_build_object('table', 'pm_baselines', 'id', b.id), 'fields', jsonb_build_object('space', v, 'name', b.id));
end;
$$;
create or replace function public.aix_workbench_delete_baseline(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space');
begin perform pm_delete_baseline((select id from pm_baselines where project_id = v and (lower(name) = lower(btrim(a ->> 'name')) or id::text = a ->> 'name') order by created_at desc limit 1)); return '{}'; end;
$$;

-- ---- How a Space is set up: kinds of work, fields, questions, rules, templates ----------------------------------------------------------------

/** [label, now, after] for each thing said; [label, value] when it is new. */
create or replace function public.ai_work_diff(p_now jsonb, p_new jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_array(case k when 'options' then 'Choices' when 'is_milestone' then 'A milestone' else initcap(replace(k, '_', ' ')) end,
    ai_work_plain(case when p_now is null then v else p_now -> k end)) || case when p_now is null then '[]' else jsonb_build_array(ai_work_plain(v)) end order by k), '[]') from jsonb_each(p_new) x(k, v);
$$;

create or replace function public.aix_workbench_save_kind_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := case when a -> 'whole_team' is distinct from 'true' then ai_work_space(a ->> 'space') end; t jsonb; n int; c jsonb := ai_work_kind_changes(a);
begin
  if v is null and btrim(coalesce(a ->> 'space', '')) <> '' then raise exception 'A kind of the whole team is in every Space: leave out "space".'; end if;
  perform ai_work_named(a);
  if not a ? 'kind' and a ? 'archived' then raise exception 'A new kind isn''t archived.'; end if;
  if a ? 'kind' then
    if v is null then
      select to_jsonb(k) into t from pm_kinds k where lower(name) = lower(btrim(a ->> 'kind')) or id::text = a ->> 'kind' order by archived_at is not null limit 1;
      if t is null then raise exception 'The team has no kind "%". It has: %.', left(a ->> 'kind', 60), (select string_agg(name, ', ' order by sort) from pm_kinds where archived_at is null); end if;
    else
      select to_jsonb(k) into t from pm_types k where id = ai_work_type(v, a ->> 'kind');
      if t ->> 'kind_id' is not null then raise exception '"%" is a kind of the whole team. Say "whole_team": true, for who may change those.', t ->> 'name'; end if;
      select count(*) into n from pm_items where type_id = (t ->> 'id')::uuid;
    end if;
  elsif btrim(coalesce(a ->> 'name', '')) = '' then raise exception 'Say which "kind", or the "name" of a new one.'; end if;
  if c = '{}' then raise exception 'Say what to change.'; end if;
  return jsonb_build_object('title', case when t is null then 'Add a kind of work?' else 'Change this kind of work?' end, 'yes', case when t is null then 'Add it' else 'Save it' end, 'name', coalesce(t ->> 'name', btrim(a ->> 'name')) || case when v is null then ', in every Space' else ' in ' || (select name from pm_projects where id = v) end,
    'link', 'projects/#/projects' || coalesce('/p/' || (select key from pm_projects where id = v) || '/settings/types', ''), 'rows', ai_work_diff(t || jsonb_build_object('archived', t ->> 'archived_at' is not null), c) || jsonb_build_array(jsonb_build_array('Items of this kind', nullif(n, 0))),
    'warning', case when v is null then 'It changes for every Space of the team.' else 'It changes for everyone in this Space.' end, 'print', ai_version(coalesce(t, 'null')), 'fields', a || case when v is not null then jsonb_build_object('space', v) else '{}' end || case when t is not null then jsonb_build_object('kind', t ->> 'id') else '{}' end);
end;
$$;
create or replace function public.ai_work_kind_changes(a jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select coalesce(jsonb_object_agg(case k when 'about' then 'description' when 'milestone' then 'is_milestone' else k end, v), '{}') from jsonb_each(a) x(k, v) where k in ('name', 'about', 'icon', 'color', 'milestone', 'level', 'archived') $$;
create or replace function public.aix_workbench_save_kind(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
begin
  if (a -> 'whole_team') = 'true'::jsonb then perform pm_save_kind((select id from pm_kinds where lower(name) = lower(btrim(a ->> 'kind')) or id::text = a ->> 'kind' order by archived_at is not null limit 1), ai_work_kind_changes(a));
  else perform pm_save_type(ai_work_space(a ->> 'space'), case when a ? 'kind' then ai_work_type(ai_work_space(a ->> 'space'), a ->> 'kind') end, ai_work_kind_changes(a)); end if;
  return '{}';
end;
$$;

create or replace function public.ai_work_field_changes(p_space uuid, a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  select coalesce(jsonb_object_agg(case k when 'hint' then 'description' when 'choices' then 'options' when 'starts_as' then 'default_value' when 'type' then 'type' else k end, x), '{}') into v from jsonb_each(a) y(k, x) where k in ('name', 'hint', 'choices', 'starts_as', 'archived', 'type');
  if a ? 'only_on' then v := v || jsonb_build_object('type_ids', (select coalesce(jsonb_agg(ai_work_type(p_space, x)), '[]') from jsonb_array_elements_text(a -> 'only_on') x)); end if;
  if not a ? 'field' then
    v := v || jsonb_build_object('key', (select case when k ~ '^[a-z]' then k else 'f_' || k end || coalesce((select '_' || (count(*) + 1) from pm_fields f where f.project_id = p_space and f.key like case when k ~ '^[a-z]' then k else 'f_' || k end || '%' having count(*) > 0), '')
      from (select left(btrim(regexp_replace(lower(a ->> 'name'), '[^a-z0-9]+', '_', 'g'), '_'), 30) as k) z));
  end if;
  return v;
end;
$$;
create or replace function public.ai_work_kinds(p_types uuid[])
returns text language sql stable set search_path = public, pg_temp
as $$ select coalesce((select string_agg(name, ', ' order by sort, name) from pm_types where id = any(p_types)), 'every kind') $$;

create or replace function public.aix_workbench_save_field_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space'); f pm_fields; c jsonb; v_on jsonb := '["Only on", "every kind"]';
begin
  if a ? 'field' then select * into f from pm_fields where id = ai_work_field(v, a ->> 'field');
  elsif btrim(coalesce(a ->> 'name', '')) = '' or not a ? 'type' then raise exception 'Say which "field", or the "name" and "type" of a new one.'; end if;
  perform ai_work_named(a);
  if f.id is null and a ? 'archived' then raise exception 'A new field isn''t archived.'; end if;
  if f.id is not null and a ->> 'type' <> f.type then raise exception 'A field''s type can''t change once it exists. Prepare a new field instead.'; end if;
  c := ai_work_field_changes(v, a) - 'key';
  if c = '{}' then raise exception 'Say what to change.'; end if;
  if f.id is not null then v_on := jsonb_build_array('Only on', ai_work_kinds(f.type_ids)); end if;
  if c ? 'type_ids' then v_on := case when f.id is not null then v_on else '["Only on"]' end || jsonb_build_array(ai_work_kinds(array(select jsonb_array_elements_text(c -> 'type_ids')::uuid))); end if;
  return jsonb_build_object('title', case when f.id is null then 'Add a field?' else 'Change this field?' end, 'yes', case when f.id is null then 'Add the field' else 'Save the field' end, 'name', coalesce(f.name, btrim(a ->> 'name')) || ' in ' || (select name from pm_projects where id = v), 'link', 'projects/#/projects/p/' || (select key from pm_projects where id = v) || '/settings/fields',
    'rows', ai_work_diff(case when f.id is not null then to_jsonb(f) || jsonb_build_object('archived', f.archived_at is not null) end, c - 'type_ids') || jsonb_build_array(v_on, jsonb_build_array('Items with an answer', nullif((select count(*) from pm_items where project_id = v and custom ? f.key), 0))),
    'warning', 'It changes the forms of everyone in this Space.', 'record', case when f.id is not null then jsonb_build_object('table', 'pm_fields', 'id', f.id) end, 'print', ai_version(to_jsonb(f)),
    'fields', a || jsonb_build_object('space', v) || case when c ? 'type_ids' then jsonb_build_object('only_on', c -> 'type_ids') else '{}' end || case when f.id is not null then jsonb_build_object('field', f.id) else '{}' end);
end;
$$;
create or replace function public.aix_workbench_save_field(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space');
begin perform pm_save_field(v, case when a ? 'field' then ai_work_field(v, a ->> 'field') end, ai_work_field_changes(v, a)); return '{}'; end;
$$;

/** What a process asks for now, as its settings page reads it (questions() in orders/js/views/projects/settings.js), so saving it back changes nothing. */
create or replace function public.ai_work_asks(p_type uuid)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  with t as (select * from pm_types where id = p_type),
  r as (select x.f, row_number() over () as n from t join pm_layouts l on l.type_id = t.id and l.kind = 'create' and l.project_id = t.project_id, jsonb_array_elements(l.sections) with ordinality s(s, i), jsonb_array_elements(s.s -> 'fields') with ordinality x(f, j)),
  mine as (select f.* from pm_fields f, t where f.project_id = t.project_id and f.archived_at is null and f.type <> 'pictures' and f.type_ids = array[t.id])
  select coalesce(jsonb_agg(q order by n), '[]') from (
    select n, jsonb_build_object('key', r.f ->> 'key', 'name', coalesce(f.name, nullif(r.f ->> 'label', ''), case r.f ->> 'key' when 'due_date' then 'Due date' when 'start_date' then 'Start date' when 'acceptance' then 'Done means' else 'Description' end), 'kind', f.type, 'hint', coalesce(f.description, r.f ->> 'hint', ''), 'options', coalesce(f.options, '[]'), 'need', case when (r.f -> 'required') = 'true' then 'required' else 'optional' end, 'picture', coalesce(r.f ->> 'picture', 'off')) as q
      from r left join pm_fields f on f.project_id = (select project_id from t) and 'cf.' || f.key = r.f ->> 'key'
    union all select 1000 + m.sort, jsonb_build_object('key', 'cf.' || m.key, 'name', m.name, 'kind', m.type, 'hint', m.description, 'options', m.options, 'need', 'off', 'picture', 'off') from mine m where not exists (select 1 from r where r.f ->> 'key' = 'cf.' || m.key)) z;
$$;
/** …with one question added, changed or taken away. */
create or replace function public.ai_work_asks_with(p_type uuid, a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare q jsonb := ai_work_asks(p_type); n int; v_new jsonb := jsonb_strip_nulls(jsonb_build_object('name', a ->> 'name', 'hint', a ->> 'hint', 'options', a -> 'choices', 'need', a ->> 'need'));
begin
  perform ai_work_named(a);
  if a ? 'question' then
    select o - 1 into n from jsonb_array_elements(q) with ordinality x(e, o) where lower(e ->> 'name') = lower(btrim(a ->> 'question')) limit 1;
    if n is null then raise exception 'It doesn''t ask "%". It asks: %.', left(a ->> 'question', 60), (select string_agg(e ->> 'name', ', ') from jsonb_array_elements(q) e); end if;
    if a ? 'type' then raise exception 'A question''s type can''t change. Remove it and add another.'; end if;
    if (a -> 'remove') = 'true'::jsonb then
      if v_new <> '{}' then raise exception 'Removing a question takes nothing else.'; end if;
      return q - n;
    end if;
    if v_new = '{}' then raise exception 'Say what to change about it.'; end if;
    if a ? 'choices' and coalesce(q -> n ->> 'kind', '') not in ('select', 'multiselect', 'files') then raise exception '"%" has no choices.', q -> n ->> 'name'; end if;
    return jsonb_set(q, array[n::text], (q -> n) || v_new);
  end if;
  if (a -> 'remove') = 'true'::jsonb then raise exception 'Say which "question" to remove.'; end if;
  if btrim(coalesce(a ->> 'name', '')) = '' or not a ? 'type' then raise exception 'Say which "question", or the "name" and "type" of a new one.'; end if;
  if a ? 'choices' and a ->> 'type' not in ('select', 'files') then raise exception 'Only the types select and files have choices.'; end if;
  return q || jsonb_build_array('{"key": "", "hint": "", "options": [], "need": "optional", "picture": "off"}'::jsonb || v_new || jsonb_build_object('kind', a -> 'type'));
end;
$$;
create or replace function public.aix_workbench_question_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space'); t uuid := ai_work_type(v, a ->> 'process'); v_now jsonb := ai_work_asks(t); v_new jsonb := ai_work_asks_with(t, a); x jsonb; y jsonb; v_gone boolean := (a -> 'remove') = 'true'::jsonb; v_rows jsonb;
begin
  select e into x from jsonb_array_elements(v_now) e where a ? 'question' and lower(e ->> 'name') = lower(btrim(a ->> 'question')) limit 1;
  if not coalesce(v_gone, false) then
    select e into y from jsonb_array_elements(v_new) with ordinality z(e, o) where not v_now @> jsonb_build_array(e) order by o limit 1;
    if y is null then raise exception 'It says that already.'; end if;
  end if;
  select jsonb_agg(jsonb_build_array(l, ai_work_plain(coalesce(x, y) -> k)) || case when x is null or y is null or x -> k is not distinct from y -> k then '[]' else jsonb_build_array(ai_work_plain(y -> k)) end order by o) into v_rows
    from (values (1, 'name', 'Question'), (2, 'kind', 'Type'), (3, 'hint', 'Hint'), (4, 'options', 'Choices'), (5, 'need', 'Need')) r(o, k, l);
  return jsonb_build_object('title', case when v_gone then 'Stop asking this?' when x is null then 'Ask one more question?' else 'Change this question?' end, 'yes', 'Save the questions', 'name', (select name from pm_types where id = t) || ' in ' || (select name from pm_projects where id = v), 'link', 'projects/#/projects/p/' || (select key from pm_projects where id = v) || '/settings/making/' || t,
    'before', jsonb_array_length(v_now) || ' questions', 'after', jsonb_array_length(v_new) || ' questions', 'rows', v_rows, 'items', (select jsonb_agg((e ->> 'name') || ' (' || case e ->> 'need' when 'off' then 'not asked' else e ->> 'need' end || ')' || case when not v_now @> jsonb_build_array(e) then ' · changed' else '' end order by o) from jsonb_array_elements(v_new) with ordinality z(e, o)),
    'warning', 'Requests already sent keep their answers. Changes are only for new requests.', 'print', ai_version(v_now || jsonb_build_array((select updated_at from pm_layouts where type_id = t and kind = 'create' and project_id = v))), 'fields', a || jsonb_build_object('space', v, 'process', t));
end;
$$;
create or replace function public.aix_workbench_question(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space'); t uuid := ai_work_type(v, a ->> 'process');
begin
  perform pm_save_questions(t, jsonb_build_object('seen', (select updated_at from pm_layouts where project_id = v and type_id = t and kind = 'create'), 'questions', ai_work_asks_with(t, a)));
  return '{}';
end;
$$;

/** Names in a rule turned into ids: status, user, to, type_id. */
create or replace function public.ai_work_actions(p_space uuid, p jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare x jsonb; v jsonb := '[]'; k text;
begin
  for x in select * from jsonb_array_elements(coalesce(p, '[]')) loop
    if x ? 'status' then x := x || jsonb_build_object('status', case when x ->> 'status' ~ '^[0-9a-f-]{36}$' then x ->> 'status' else ai_work_status_of(p_space, x ->> 'status')::text end); end if;
    if x ? 'kind' then x := (x - 'kind') || jsonb_build_object('type_id', ai_work_type(p_space, x ->> 'kind')); end if;
    foreach k in array array['user', 'to'] loop
      if x ? k and x ->> k not in ('owner', 'reporter', 'lead', 'none', 'watchers', 'actor') then x := x || jsonb_build_object(k, ai_person(x ->> k)); end if;
    end loop;
    v := v || jsonb_build_array(x);
  end loop;
  return v;
end;
$$;
create or replace function public.ai_work_rule(p_space uuid, p_said text)
returns pm_automations language plpgsql stable set search_path = public, pg_temp
as $$
declare r pm_automations;
begin
  select * into r from pm_automations where project_id = p_space and (id::text = lower(btrim(p_said)) or lower(name) = lower(btrim(p_said))) limit 1;
  if r.id is null then raise exception 'There is no rule "%" there. It has: %.', left(p_said, 80), coalesce((select string_agg(name, ', ' order by created_at) from pm_automations where project_id = p_space), 'none'); end if;
  return r;
end;
$$;
create or replace function public.aix_workbench_rule_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space'); r pm_automations; v_do jsonb; w text := coalesce(a ->> 'step', 'save'); v_new boolean := not a ? 'rule';
begin
  if not v_new then r := ai_work_rule(v, a ->> 'rule'); elsif w <> 'save' then raise exception 'Say which "rule".';
  elsif btrim(coalesce(a ->> 'name', '')) = '' or not a ? 'when' or not a ? 'does' then raise exception 'A new rule needs a "name", "when" it runs and what it "does".'; end if;
  if w <> 'save' and a ?| array['name', 'when', 'when_exactly', 'does'] then raise exception 'Turning a rule on or off, or deleting it, takes nothing else: the rule stays as it is. Change it first, with "step": "save".'; end if;
  if w = 'save' and not a ?| array['name', 'when', 'when_exactly', 'does'] then raise exception 'Say what to change, or a "step": on, off or delete.'; end if;
  perform ai_work_named(a);
  if a ? 'does' then v_do := ai_work_actions(v, a -> 'does'); if v_do = '[]' then raise exception 'A rule needs at least one thing it "does".'; end if; end if;
  return jsonb_build_object('title', case when v_new then 'Add this automatic rule?' when w = 'delete' then 'Delete this rule?' when w = 'on' then 'Turn this rule on?' when w = 'off' then 'Turn this rule off?' else 'Change this rule?' end, 'yes', case when v_new then 'Add the rule' when w = 'delete' then 'Delete the rule' when w = 'on' then 'Turn it on' when w = 'off' then 'Turn it off' else 'Save the rule' end,
    'name', coalesce(r.name, btrim(a ->> 'name')) || ' in ' || (select name from pm_projects where id = v), 'link', 'projects/#/projects/p/' || (select key from pm_projects where id = v) || '/settings/rules', 'before', case when not v_new then case when r.enabled then 'On' else 'Off' end end, 'after', case w when 'delete' then 'Gone' when 'off' then 'Off' when 'on' then 'On' else case when coalesce(r.enabled, true) then 'On' else 'Off' end end,
    'rows', jsonb_build_array(jsonb_build_array('New name', case when not v_new then btrim(a ->> 'name') end),
      jsonb_build_array('When', replace(coalesce(r.trigger, a ->> 'when'), '_', ' ')) || case when a ->> 'when' <> r.trigger then jsonb_build_array(replace(a ->> 'when', '_', ' ')) else '[]' end,
      jsonb_build_array('When exactly', ai_work_plain(case when v_new then a -> 'when_exactly' else r.trigger_config end)) || case when not v_new and jsonb_typeof(a -> 'when_exactly') = 'object' then jsonb_build_array(ai_work_plain(a -> 'when_exactly')) else '[]' end,
      jsonb_build_array('Only if', ai_work_plain(r.conditions)))
      || case when v_do is not null and not v_new then (select coalesce(jsonb_agg(jsonb_build_array('Did until now', ai_work_plain(x)) order by o), '[]') from jsonb_array_elements(r.actions) with ordinality y(x, o)) else '[]' end,
    'items', (select jsonb_agg(ai_work_plain(x) order by o) from jsonb_array_elements(coalesce(v_do, r.actions)) with ordinality y(x, o)), 'warning', case when w in ('on', 'save') then 'It runs by itself on every item it fits, for everyone in this Space.' when w = 'delete' then 'It can''t be put back.' end,
    'record', case when not v_new then jsonb_build_object('table', 'pm_automations', 'id', r.id) end, 'print', ai_version(jsonb_build_object('v', r.version, 'e', r.enabled)), 'fields', a || jsonb_build_object('space', v) || case when not v_new then jsonb_build_object('rule', r.id) else '{}' end || case when v_do is not null then jsonb_build_object('does', v_do) else '{}' end);
end;
$$;
create or replace function public.aix_workbench_rule(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space'); r pm_automations; w text := coalesce(a ->> 'step', 'save');
begin
  if a ? 'rule' then r := ai_work_rule(v, a ->> 'rule'); end if;
  if w = 'delete' then perform pm_delete_automation(r.id);
  elsif w in ('on', 'off') then perform pm_save_automation(v, r.id, jsonb_build_object('enabled', w = 'on', 'version', r.version));
  else perform pm_save_automation(v, r.id, jsonb_strip_nulls(jsonb_build_object('name', a ->> 'name', 'trigger', a ->> 'when', 'trigger_config', a -> 'when_exactly', 'actions', case when a ? 'does' then ai_work_actions(v, a -> 'does') end))); end if;
  return '{}';
end;
$$;

create or replace function public.aix_workbench_save_template_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space');
begin
  if exists (select 1 from pm_templates where archived_at is null and lower(name) = lower(btrim(a ->> 'name'))) then raise exception 'There is a template "%" already. Give it another name.', left(a ->> 'name', 80); end if;
  return jsonb_build_object('title', 'Save this Space as a template?', 'yes', 'Save the template', 'name', btrim(a ->> 'name'), 'link', 'projects/#/projects/p/' || (select key from pm_projects where id = v) || '/settings/templates',
    'rows', jsonb_build_array(jsonb_build_array('Set up like', (select name from pm_projects where id = v)), jsonb_build_array('About', a ->> 'about'), jsonb_build_array('With its items', case when (a -> 'items') = 'true' then 'yes, as starter items' else 'no' end)), 'warning', 'Everyone who can make a Space can use it.', 'fields', a || jsonb_build_object('space', v));
end;
$$;
create or replace function public.aix_workbench_save_template(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform pm_save_template(null, jsonb_strip_nulls(jsonb_build_object('name', a ->> 'name', 'description', a ->> 'about', 'from_project', ai_work_space(a ->> 'space'), 'include_items', coalesce(a -> 'items', 'false')))); return '{}'; end; $$;

-- ---- Around any record --------------------------------------------------------------------------------------------------------------------

create or replace function public.aix_record_delete_comment_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare c os_comments; r record;
begin
  select * into c from os_comments where id = (a ->> 'id')::uuid and deleted_at is null;
  if c.id is null or c.kind not in ('request', 'part', 'event') then return null; end if;
  if ai_work_off() ? (case c.kind when 'request' then 'orders' when 'part' then 'inventory' else 'events' end) then raise exception 'The team left this app out for AIs.'; end if;
  select case c.kind when 'request' then (select request_number from requests where id = c.ref_id) when 'part' then (select name from inventory_items where id = c.ref_id) else (select title from ev_events where id = c.ref_id) end as name,
    case c.kind when 'request' then 'orders/#/requests/' || (select request_number from requests where id = c.ref_id) when 'part' then 'inventory/#/inventory/items/' || c.ref_id else 'events/#/events/e/' || c.ref_id end as link into r;
  return jsonb_build_object('title', 'Delete this comment?', 'yes', 'Delete it', 'name', 'A comment by ' || c.author_name || ' on ' || r.name, 'link', r.link, 'before', os_plain_text(c.body), 'after', 'Gone', 'warning', 'Its words are gone for good.', 'record', jsonb_build_object('table', 'os_comments', 'id', c.id), 'print', ai_version(to_jsonb(c)));
end;
$$;
create or replace function public.aix_record_delete_comment(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform os_delete_comment((a ->> 'id')::uuid); return '{}'; end; $$;

create or replace function public.aix_record_put_back_many_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  select jsonb_agg(ai_work_deleted(x) order by x) into v from (select distinct x from jsonb_array_elements_text(a -> 'ids') x) y;
  return jsonb_build_object('title', 'Put these back?', 'yes', 'Put them back', 'name', jsonb_array_length(v) || ' deleted things', 'link', 'inbox/#/deleted', 'items', (select jsonb_agg((x ->> 'what') || ': ' || (x ->> 'label')) from jsonb_array_elements(v) x), 'warning', 'Each comes back as it was.');
end;
$$;
create or replace function public.aix_record_put_back_many(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ declare x text; begin for x in select distinct jsonb_array_elements_text(a -> 'ids') loop perform restore_deleted_record((ai_work_deleted(x) ->> 'id')::bigint); end loop; return '{}'; end; $$;

create or replace function public.aix_workbench_add_process_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space'); t uuid := ai_work_type(v, a ->> 'copy_from');
begin
  return jsonb_build_object('title', 'Add a process people can send requests to?', 'yes', 'Add the process', 'name', btrim(a ->> 'name') || ' in ' || (select name from pm_projects where id = v), 'link', 'projects/#/projects/p/' || (select key from pm_projects where id = v) || '/settings/making',
    'rows', jsonb_build_array(jsonb_build_array('Asks the same as', (select name from pm_types where id = t)), jsonb_build_array('Icon', a ->> 'icon')), 'warning', 'It has no builders yet: pick them next.', 'fields', a || jsonb_build_object('space', v, 'copy_from', t));
end;
$$;
create or replace function public.aix_workbench_add_process(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v uuid := ai_work_space(a ->> 'space');
begin perform pm_add_process(v, jsonb_build_object('name', btrim(a ->> 'name'), 'icon', coalesce(a ->> 'icon', ''), 'color', 'blue', 'copy_from', ai_work_type(v, a ->> 'copy_from'))); return '{}'; end;
$$;
select public.ai_abilities_add($json$[
 {"name": "workbench_add_process", "app": "projects", "kind": "prepare", "title": "Add a process to Build", "description": "Prepare a new process people can send requests to, like waterjet, which starts with the questions of another one.", "words": "machine shop print build request", "props": {"space": {"type": "string", "maxLength": 200}, "name": {"type": "string", "maxLength": 40}, "icon": {"type": "string", "maxLength": 8}, "copy_from": {"type": "string", "maxLength": 60, "description": "A process there is"}}, "required": ["space", "name", "copy_from"]}
]$json$);

select public.ai_abilities_add($json$[
 {"name": "workbench_change_more", "app": "projects", "kind": "prepare", "title": "Change up to 200 items at once", "description": "Prepare the same change to many items. The person sees every item before it happens.", "words": "bulk all",
  "props": {"ids": {"type": "array", "maxItems": 200}, "changes": {"type": "object", "props": {"priority": {"type": "string", "enum": ["low", "medium", "high", "urgent"]}, "assignee": {"type": "string", "maxLength": 200}, "due": {"type": "string", "format": "date"}, "start": {"type": "string", "format": "date"},
   "sprint": {"type": "string", "maxLength": 80}, "parent": {"type": "string", "maxLength": 60}, "subsystem": {"type": "string", "maxLength": 200}, "add_labels": {"type": "array"}, "stuck": {"type": "boolean"}}}}, "required": ["ids", "changes"]},
 {"name": "workbench_shift_more", "app": "projects", "kind": "prepare", "title": "Move the dates of up to 200 items", "description": "Prepare moving the dates of many items of a Space by a number of days.", "words": "reschedule delay push", "props": {"ids": {"type": "array", "maxItems": 200}, "days": {"type": "integer", "min": -730, "max": 730}, "note": {"type": "string", "maxLength": 300}}, "required": ["ids", "days"]},
 {"name": "workbench_archive_many", "app": "projects", "kind": "prepare", "title": "Archive many items, or bring them back", "description": "Prepare archiving or restoring items with everything under them.", "words": "clean up hide restore", "props": {"items": {"type": "array", "maxItems": 50}, "restore": {"type": "boolean"}}, "required": ["items"]},
 {"name": "workbench_decide", "app": "projects", "kind": "prepare", "title": "Approve an item, or send it back", "description": "Prepare the decision on an item that waits for an approval. Sending it back needs a note. Who asked and who has it are told.", "words": "approval review reject", "props": {"item": {"type": "string", "maxLength": 60}, "approve": {"type": "boolean"}, "note": {"type": "string", "maxLength": 900}}, "required": ["item", "approve"]},
 {"name": "workbench_accept", "app": "projects", "kind": "prepare", "title": "Accept finished work", "description": "Prepare marking finished work as reviewed and accepted, or taking that back.", "words": "review sign off build ready", "props": {"item": {"type": "string", "maxLength": 60}, "accepted": {"type": "boolean"}}, "required": ["item"]},
 {"name": "workbench_remove_comment", "app": "projects", "kind": "prepare", "title": "Remove a comment on an item", "description": "Prepare removing this person's own comment on an item for good. Somebody else's: for Admins.", "words": "delete moderate note", "props": {"id": {"type": "string", "format": "uuid", "description": "From workbench_comments"}}, "required": ["id"]},
 {"name": "workbench_move_item", "app": "projects", "kind": "prepare", "title": "Move an item to another Space", "description": "Prepare moving an item to another Space. Shows which answers would be lost there.", "words": "transfer project", "props": {"item": {"type": "string", "maxLength": 60}, "space": {"type": "string", "maxLength": 200}, "kind": {"type": "string", "maxLength": 60, "description": "What it becomes there"}, "state": {"type": "string", "maxLength": 60}}, "required": ["item", "space"]},
 {"name": "workbench_delete_item", "app": "projects", "kind": "prepare", "title": "Delete an item", "description": "Prepare deleting an item with everything under it, for Admins. Archiving is usually better.", "words": "remove trash", "props": {"item": {"type": "string", "maxLength": 60}}, "required": ["item"]},
 {"name": "workbench_answer_access", "app": "projects", "kind": "prepare", "title": "Answer who asks for access", "description": "Prepare allowing or refusing somebody who asked for access to a Space. They are told.", "words": "permission request allow", "props": {"space": {"type": "string", "maxLength": 200}, "person": {"type": "string", "maxLength": 200}, "allow": {"type": "boolean"}}, "required": ["space", "person", "allow"]},
 {"name": "workbench_set_person", "app": "projects", "kind": "prepare", "title": "Give somebody a level in a Space", "description": "Prepare that a person sees, works in or runs a Space, or is taken off its list.", "words": "access member role permission add", "props": {"space": {"type": "string", "maxLength": 200}, "person": {"type": "string", "maxLength": 200}, "level": {"type": "string", "enum": ["sees", "works", "runs", "none"]}}, "required": ["space", "person", "level"]},
 {"name": "workbench_set_builder", "app": "projects", "kind": "prepare", "title": "Say who builds what", "description": "Prepare making somebody a builder of a process like 3D printing, or taking them off.", "words": "build machine shop print", "props": {"space": {"type": "string", "maxLength": 200}, "process": {"type": "string", "maxLength": 60}, "person": {"type": "string", "maxLength": 200}, "on": {"type": "boolean"}}, "required": ["space", "process", "person", "on"]},
 {"name": "workbench_close_sprint", "app": "projects", "kind": "prepare", "title": "Close a sprint", "description": "Prepare closing a sprint; what isn't finished goes to another sprint or the backlog.", "words": "end iteration", "props": {"space": {"type": "string", "maxLength": 200}, "sprint": {"type": "string", "maxLength": 80}, "move_to": {"type": "string", "maxLength": 80, "description": "Another sprint. Left out: the backlog"}}, "required": ["sprint"]},
 {"name": "workbench_delete_sprint", "app": "projects", "kind": "prepare", "title": "Delete a sprint", "description": "Prepare deleting a sprint that hasn't started. Its items go to the backlog.", "words": "remove iteration", "props": {"space": {"type": "string", "maxLength": 200}, "sprint": {"type": "string", "maxLength": 80}}, "required": ["sprint"]},
 {"name": "workbench_new_space", "app": "projects", "kind": "prepare", "title": "Set up a new Space", "description": "Prepare a new Space, from a template or the usual set-up.", "words": "project create", "permissions": ["projects.create", "projects.manage"], "props": {"name": {"type": "string", "maxLength": 120}, "key": {"type": "string", "maxLength": 10, "description": "2 to 10 letters or numbers, like BAT"}, "template": {"type": "string", "maxLength": 200}, "subsystem": {"type": "string", "maxLength": 200}, "who_sees": {"type": "string", "enum": ["team", "added"]}}, "required": ["name", "key"]},
 {"name": "workbench_space_settings", "app": "projects", "kind": "prepare", "title": "Change the settings of a Space", "description": "Prepare changes to a Space: name, lead, car, subsystem, who sees it, what the whole team may do, sprints, hidden tabs, days off, budget. The About text: workbench_about.", "words": "configure lead visibility budget",
  "props": {"space": {"type": "string", "maxLength": 200}, "name": {"type": "string", "maxLength": 120}, "lead": {"type": "string", "maxLength": 200}, "car": {"type": "string", "maxLength": 80}, "subsystem": {"type": "string", "maxLength": 200}, "who_sees": {"type": "string", "enum": ["team", "added"]}, "whole_team": {"type": "string", "enum": ["sees", "works"]}, "sprints": {"type": "boolean"}, "sprint_days": {"type": "integer", "min": 1, "max": 90},
   "hidden_tabs": {"type": "array", "maxItems": 6, "description": "list, backlog, timeline, calendar"}, "days_off": {"type": "array", "maxItems": 100, "description": "All of them, as YYYY-MM-DD"}, "order_days": {"type": "integer", "min": 0, "max": 90, "description": "Warn this many days before work starts without its order"}, "budget": {"type": "number", "max": 10000000}}, "required": ["space"]},
 {"name": "workbench_archive_space", "app": "projects", "kind": "prepare", "title": "Archive a Space, or bring it back", "description": "Prepare archiving a Space for the whole team, or restoring it. Nothing is deleted.", "words": "close project hide", "props": {"space": {"type": "string", "maxLength": 200}, "restore": {"type": "boolean"}}, "required": ["space"]},
 {"name": "workbench_car_cycle", "app": "projects", "kind": "prepare", "title": "Add or change a car cycle", "description": "Prepare a new car, or change its name, dates or which one is current.", "words": "season vehicle generation", "permissions": ["projects.create", "projects.manage"], "props": {"car": {"type": "string", "maxLength": 200, "description": "To change one"}, "name": {"type": "string", "maxLength": 80}, "number": {"type": "string", "maxLength": 80, "description": "The car it is"}, "about": {"type": "string", "maxLength": 1000}, "from": {"type": "string", "format": "date"}, "to": {"type": "string", "format": "date"}, "current": {"type": "boolean"}, "archived": {"type": "boolean"}}},
 {"name": "workbench_delete_baseline", "app": "projects", "kind": "prepare", "title": "Delete a baseline", "description": "Prepare deleting a saved baseline of a Space for good.", "words": "plan snapshot", "props": {"space": {"type": "string", "maxLength": 200}, "name": {"type": "string", "maxLength": 200}}, "required": ["name"]},
 {"name": "workbench_save_kind", "app": "projects", "kind": "prepare", "title": "Add or change a kind of work", "description": "Prepare a new kind of work, or renaming, describing or archiving one, in a Space or for the whole team.", "words": "type epic task configure", "props": {"space": {"type": "string", "maxLength": 200}, "whole_team": {"type": "boolean"}, "kind": {"type": "string", "maxLength": 60, "description": "To change one"}, "name": {"type": "string", "maxLength": 40}, "about": {"type": "string", "maxLength": 500}, "icon": {"type": "string", "maxLength": 8}, "color": {"type": "string", "enum": ["gray", "blue", "green", "teal", "amber", "orange", "red", "pink", "purple", "navy"]}, "milestone": {"type": "boolean"}, "level": {"type": "integer", "min": 0, "max": 5}, "archived": {"type": "boolean"}}},
 {"name": "workbench_save_field", "app": "projects", "kind": "prepare", "title": "Add or change a field", "description": "Prepare a new field for the items of a Space, or changing its name, hint, choices, or archiving it.", "words": "custom question dropdown form", "props": {"space": {"type": "string", "maxLength": 200}, "field": {"type": "string", "maxLength": 60, "description": "To change one"}, "name": {"type": "string", "maxLength": 60}, "type": {"type": "string", "enum": ["text", "longtext", "integer", "decimal", "date", "checkbox", "select", "multiselect", "user", "url", "currency"]}, "hint": {"type": "string", "maxLength": 500}, "choices": {"type": "array", "maxItems": 100, "description": "All of them"}, "only_on": {"type": "array", "description": "Kinds of work"}, "archived": {"type": "boolean"}}},
 {"name": "workbench_question", "app": "projects", "kind": "prepare", "title": "Change what a build request asks", "description": "Prepare adding, changing or removing one question of a process people send requests to, like 3D printing.", "words": "form build required", "props": {"space": {"type": "string", "maxLength": 200}, "process": {"type": "string", "maxLength": 60}, "question": {"type": "string", "maxLength": 60, "description": "To change one"}, "name": {"type": "string", "maxLength": 60}, "type": {"type": "string", "enum": ["files", "select", "text", "longtext", "decimal", "date", "url"]}, "hint": {"type": "string", "maxLength": 500}, "choices": {"type": "array", "maxItems": 100, "description": "Answers, or file types"}, "need": {"type": "string", "enum": ["required", "optional", "off"]}, "remove": {"type": "boolean"}}, "required": ["space", "process"]},
 {"name": "workbench_rule", "app": "projects", "kind": "prepare", "title": "Add or change an automatic rule", "description": "Prepare a rule of a Space: on, off, delete, a new one, or a change. What it does is a list like {type: set_status, status: Review}, {type: notify, to: owner, message: …}, {type: add_label, label: …}. workbench_setup shows the rules there are.", "words": "automation trigger",
  "props": {"space": {"type": "string", "maxLength": 200}, "rule": {"type": "string", "maxLength": 100, "description": "To change one"}, "step": {"type": "string", "enum": ["save", "on", "off", "delete"]}, "name": {"type": "string", "maxLength": 80}, "when": {"type": "string", "enum": ["created", "updated", "status", "assigned", "comment", "dependency_done", "milestone", "due_soon", "overdue"]}, "when_exactly": {"type": "object", "free": true},
   "does": {"type": "array", "maxItems": 10, "items": {"required": ["type"], "props": {"type": {"type": "string", "enum": ["set_status", "assign", "add_watcher", "notify", "set_field", "comment", "create_item", "add_label", "move_parent", "move_children"]}, "status": {"type": "string", "maxLength": 60}, "user": {"type": "string", "maxLength": 200, "description": "owner, reporter, lead, actor, none or a name"}, "to": {"type": "string", "maxLength": 200}, "message": {"type": "string", "maxLength": 500}, "field": {"type": "string", "maxLength": 60}, "value": {"type": "string", "maxLength": 200}, "text": {"type": "string", "maxLength": 1000}, "title": {"type": "string", "maxLength": 200}, "kind": {"type": "string", "maxLength": 60}, "label": {"type": "string", "maxLength": 40}}}}}, "required": ["space"]},
 {"name": "workbench_save_template", "app": "projects", "kind": "prepare", "title": "Save a Space as a template", "description": "Prepare a template from how a Space is set up, for new Spaces.", "words": "reuse copy setup", "permissions": ["projects.create", "projects.manage"], "props": {"space": {"type": "string", "maxLength": 200}, "name": {"type": "string", "maxLength": 80}, "about": {"type": "string", "maxLength": 500}, "items": {"type": "boolean", "description": "With its items as starters"}}, "required": ["space", "name"]},
 {"name": "record_delete_comment", "app": "", "kind": "prepare", "title": "Delete my comment on an order, part or event", "description": "Prepare deleting this person's own comment on an order, part or event for good. record_comments gives the id.", "words": "remove note", "props": {"id": {"type": "string", "format": "uuid"}}, "required": ["id"]},
 {"name": "record_put_back_many", "app": "", "kind": "prepare", "title": "Put back several deleted things", "description": "Prepare putting back several things from recently_deleted.", "words": "restore undelete trash", "props": {"ids": {"type": "array", "maxItems": 50}}, "required": ["ids"]}
]$json$);

-- The helpers run as whoever calls them, so they show nothing more than that person sees; not for who isn't signed in.
do $$
declare f regprocedure;
begin
  for f in select oid::regprocedure from pg_proc where pronamespace = 'public'::regnamespace and proname like 'ai\_work\_%' loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

select public.migration_done(174, '174_ai_workbench.sql');
