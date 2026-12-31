select public.migration_begin(183);

-- =============================================================================
-- An AI's everyday tools say more at once
-- =============================================================================
--   * get_item also says what is above and under an item, its car, what it holds up, what it is linked to, and which items link to it.
--     Several items at once get one short line for each of those.
--   * list_items also by car, by label, and finished between two days (workbench_items had all but the car). list_events also by words and between two days, past ones too.
--   * An order (get_order) and a part (inventory_find, inventory_part) name the Workbench work linked to them, as their pages do.
--     Work in a Space the person can't open isn't there at all: no name, no key, no number.
--   * budget_summary, request_role_change and request_setting_change aren't in the tool list of somebody they would always refuse. An AI
--     app that kept an older list can still call them, and gets the same plain refusal as before.
-- Nobody sees or does more than before: all of it is read as the person, through the same read rules as the pages.
-- Shared functions are changed in place, so what another update changed in them stays.

-- ---- 1. What hangs together ---------------------------------------------------------------------------------------------

-- Words somebody typed, for a line made of several: on one line, and in quotes nothing in them can close, so a title can't pass for the rest of the line.
create or replace function public.ai_work_quoted(p text)
returns text language sql immutable set search_path = public, pg_temp
as $$ select '"' || replace(btrim(regexp_replace(p, '[\s\u0001-\u001f\u0085\u2028\u2029]+', ' ', 'g')), '"', '''') || '"' $$;

-- Work as one line: BAT-12 · "Weld the tabs" · Doing · due 2027-01-10 · Mel Member. For answers with several records in them.
-- A status or a person's name with a "·" or a line break in it is quoted too.
create or replace function public.ai_work_text(x jsonb)
returns text language sql immutable set search_path = public, pg_temp
as $$
  select concat_ws(' · ', case when x ? 'what' then x ->> 'kind' end, coalesce(x ->> 'key', ai_work_quoted(x ->> 'what')), ai_work_quoted(x ->> 'title'),
    case when x ->> 'state' ~ '[·"\n\r\t\u2028\u2029]' then ai_work_quoted(x ->> 'state') else x ->> 'state' end, 'due ' || (x ->> 'due'),
    case when x ->> 'assignee' ~ '[·"\n\r\t\u2028\u2029]' then ai_work_quoted(x ->> 'assignee') else x ->> 'assignee' end,
    case when x -> 'blocked' = 'true' then 'blocked' || coalesce(': ' || ai_work_quoted(ai_cut(x ->> 'why', 100)), '') end, 'needs ' || (x ->> 'needs'), case when x -> 'finished' = 'true' then 'finished' end);
$$;

-- The first 10 of a list, a line each, and how many more there are.
create or replace function public.ai_work_texts(p jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$
  select jsonb_agg(t order by n) from (
    select n, ai_work_text(x) as t from jsonb_array_elements(p) with ordinality y(x, n) where n <= 10
    union all select 11, 'and ' || (jsonb_array_length(p) - 10) || ' more: open it by itself' where jsonb_array_length(p) > 10) z;
$$;

-- The Workbench work linked to a record, as its page shows it (linkedProjectItems in orders/js/related.js): open work first, at most 50,
-- and how many there are if that isn't all. As lines: at most 10, then "and 4 more", and opening the record by itself gives the rest. Read as the person, so work in a Space they can't open isn't there and isn't counted.
-- Archived work is left out, and all of it when the team left Workbench out for AIs.
create or replace function public.ai_work_linked(p_kind text, p_ref uuid, p_short boolean)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  with w as (
    select i as item, f.qty, row_number() over (order by i.category = 'done', i.due_date nulls last, i.key) as n, count(*) over () as "of"
    from pm_refs f join pm_items i on i.id = f.item_id join pm_projects p on p.id = i.project_id
    where f.kind = p_kind and f.ref_id = p_ref and i.archived_at is null and p.archived_at is null and not (select ai_work_off() ? 'projects')),
  l as (select n, "of", ai_work_line(item) || ai_lean(jsonb_build_object('needs', qty)) as x from w where n <= case when p_short then 10 else 50 end)
  select ai_lean(jsonb_build_object('work', jsonb_agg(case when p_short then to_jsonb(ai_work_text(x)) else x end order by n)
      || case when p_short and max("of") > 10 then jsonb_build_array('and ' || (max("of") - 10) || ' more: open it by itself') else '[]' end,
    'work_in_all', case when not p_short and max("of") > 50 then max("of") end)) from l;
$$;

-- What an item hangs together with, for get_item: in full for one, a line each when several are opened at once.
create or replace function public.ai_work_ties(it public.pm_items, p_many boolean)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  with l as (select ai_work_linked('item', it.id, p_many) as l),
  a as (select ai_lean(ai_work_around(it, p_many) || ai_work_waits(it.id)) as a)
  select ai_lean((select jsonb_object_agg(k, case when p_many then ai_work_texts(a -> k) else a -> k end) from unnest(array['sub_items', 'waits_on', 'holds_up', 'linked']) k)
    || jsonb_build_object('linked_from', l -> 'work', 'linked_from_in_all', l -> 'work_in_all', 'under', (select u.key || ' · ' || ai_work_quoted(u.title) from pm_items u where u.id = it.parent_id), 'car', a -> 'car', 'waits_on_hidden', a -> 'waits_on_hidden',
      'sub_items_in_all', (select count(*) from pm_items c where c.parent_id = it.id and c.archived_at is null having count(*) > case when p_many then 10 else 40 end)))
  from a, l;
$$;

-- The car somebody means, by its name or a part of it.
create or replace function public.ai_work_car_said(p text)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from pm_programs where id::text = lower(btrim(p)) or ai_has(name || ' ' || vehicle, ai_words(p))) then
    return ai_one((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'also', nullif(vehicle, ''))) from pm_programs), p, 'car');
  end if;
  raise exception 'There is no car "%". There are: %.', left(p, 60), coalesce((select string_agg(name, ', ' order by sort, name) from pm_programs where archived_at is null), 'none');
end;
$$;

-- ---- 2. The tool list ---------------------------------------------------------------------------------------------------

-- 133's, without the tools that would refuse this person whatever they ask ("permissions" and "may" in ai_catalog, as for abilities). Only the list: ai_run answers them as before.
create or replace function public.ai_tools()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v jsonb := ai_need('whoami');
begin
  return (select jsonb_agg(jsonb_build_object('name', t ->> 'name', 'title', t ->> 'title', 'description', t ->> 'description', 'level', t ->> 'level', 'inputSchema', ai_schema(t)) order by o)
    from jsonb_array_elements(ai_catalog()) with ordinality x(t, o)
    where ai_rank(t ->> 'level') <= ai_rank(v ->> 'level') and not (v -> 'apps_off' ? (t ->> 'app')) and (t ->> 'app' <> 'vault' or vaultx_in()) and ai_may(t));
end;
$$;

-- ---- 3. The tools themselves, changed in place --------------------------------------------------------------------------

do $patch$
declare p record; v text; n int;
begin
  for p in select * from (values
    -- who a tool always refuses: the checks of ai_ask and budget_use
    ('public.ai_catalog()', $x$"name":"budget_summary",$x$, $x$"name":"budget_summary","may":"sees_finances",$x$),
    ('public.ai_catalog()', $x$"name":"request_role_change",$x$, $x$"name":"request_role_change","permissions":["users.manage"],$x$),
    ('public.ai_catalog()', $x$"name":"request_setting_change",$x$, $x$"name":"request_setting_change","permissions":["settings.edit","workflow.edit","site.admin","finances.edit","site.customize"],$x$),
    -- what they say and take now
    ('public.ai_catalog()', $x$"An item with its description, form answers, steps, files, links, comments, what it waits on, and where this person can move it."$x$,
      $x$"An item with its description, form answers, steps, files, comments, linked orders, parts and other records, sub-items, what it waits on and holds up, and where this person can move it."$x$),
    ('public.ai_catalog()', $x$"An order request with its reason, items, costs, decisions and comments.$x$, $x$"An order request with its reason, items, costs, decisions, comments and linked Workbench items.$x$),
    ('public.ai_catalog()', $x$"Workbench items that aren't finished, soonest due first."$x$, $x$"Workbench items that aren't finished, soonest due first, or those finished between two dates."$x$),
    ('public.ai_catalog()', $x$"description":"todo, doing, done, or a status"},"mine"$x$, $x$"description":"todo, doing, done, or a status"},"car":{"type":"string","maxLength":120},"label":{"type":"string","maxLength":40},"finished_from":{"type":"string","format":"date"},"finished_to":{"type":"string","format":"date"},"mine"$x$),
    ('public.ai_catalog()', $x$"Events from now on that this person can see, with their own answer.","props":{$x$,
      $x$"Events from now on, or between two dates, that this person can see, with their own answer.","props":{"q":{"type":"string","minLength":2,"maxLength":100},"from":{"type":"string","format":"date"},"to":{"type":"string","format":"date"},$x$),
    -- get_item, get_order, inventory_find, inventory_part
    ('public.ai_read(text, jsonb)', $x$|| ai_work_waits(it.id))$x$, $x$|| ai_work_ties(it, v_many))$x$),
    ('public.ai_read(text, jsonb)', $x$|| ai_order_more(o, v_fin, v_not) ||$x$, $x$|| ai_order_more(o, v_fin, v_not) || ai_work_linked('order', o.id, v_many) ||$x$),
    ('public.ai_read(text, jsonb)', $x$ai_cut(i.description, 300) end as description,$x$, $x$ai_cut(i.description, 300) end as description, case when count(*) over () <= 3 then ai_work_linked('inventory', i.id, true) -> 'work' end as work,$x$),
    ('public.aix_inventory_part(jsonb)', $x$|| jsonb_build_object('version', ai_version(to_jsonb(i)),$x$, $x$|| ai_work_linked('inventory', v_id, false) || jsonb_build_object('version', ai_version(to_jsonb(i)),$x$),
    -- list_items: a car nobody has is said, like a state; finished work by the day it was finished, the last first
    ('public.ai_read(text, jsonb)', $x$perform ai_work_state_known(lower(btrim(a ->> 'state')), v_id);$x$,
      $x$perform ai_work_state_known(lower(btrim(a ->> 'state')), v_id);
    if btrim(coalesce(a ->> 'car', '')) <> '' then a := a || jsonb_build_object('car_id', ai_work_car_said(a ->> 'car')); end if;
    if coalesce(a ->> 'finished_from', '') || coalesce(a ->> 'finished_to', '') <> '' then a := a || '{"by_finish": true}'; end if;$x$),
    ('public.ai_read(text, jsonb)', $x$o.full_name as assignee, p.name as space, count(*) over () as "of"$x$,
      $x$o.full_name as assignee, p.name as space, case when a ? 'by_finish' then os_day(i.completed_at) end as finished, count(*) over () as "of"$x$),
    ('public.ai_read(text, jsonb)', $x$and case when a ->> 'state' is null then i.category <> 'done' else$x$,
      $x$and (not a ? 'car_id' or i.program_id = (a ->> 'car_id')::uuid)
        and (btrim(coalesce(a ->> 'label', '')) = '' or exists (select 1 from unnest(i.labels) l where lower(l) = lower(btrim(a ->> 'label'))))
        and (not a ? 'by_finish' or (i.category = 'done' and os_day(i.completed_at) between coalesce(nullif(a ->> 'finished_from', '')::date, '-infinity') and coalesce(nullif(a ->> 'finished_to', '')::date, 'infinity')))
        and case when a ->> 'state' is null then a ? 'by_finish' or i.category <> 'done' else$x$),
    ('public.aix_workbench_items(jsonb)', $x$perform ai_work_state_known(v_state, v_space);$x$, $x$perform ai_work_state_known(v_state, v_space);
  if btrim(coalesce(a ->> 'car', '')) <> '' then a := a || jsonb_build_object('car_id', ai_work_car_said(a ->> 'car')); end if;$x$),
    ('public.aix_workbench_items(jsonb)', $x$and (v_under is null or i.parent_id = v_under)$x$, $x$and (v_under is null or i.parent_id = v_under)
      and (not a ? 'car_id' or i.program_id = (a ->> 'car_id')::uuid)$x$),
    -- list_events: from a day on, past ones come too; only up to a day that is over, the last first
    ('public.ai_read(text, jsonb)', $x$coalesce(e.ends_at, e.starts_at + interval '2 hours') > now() order by e.starts_at$x$,
      $x$(coalesce(e.ends_at, e.starts_at + interval '2 hours') > now() or coalesce(a ->> 'from', '') <> '' or nullif(a ->> 'to', '')::date < today)
        and (nullif(a ->> 'from', '') is null or os_day(coalesce(e.ends_at, e.starts_at)) >= (a ->> 'from')::date) and (nullif(a ->> 'to', '') is null or os_day(e.starts_at) <= (a ->> 'to')::date)
        and (a ->> 'q' is null or ai_has(concat_ws(' ', e.title, e.location, os_picture_words(e.notes)), w))
      order by case when coalesce(a ->> 'from', '') = '' and nullif(a ->> 'to', '')::date < today then e.starts_at end desc, e.starts_at$x$)
  ) y(f, was, becomes) loop
    v := pg_get_functiondef(p.f::regprocedure);
    n := (length(v) - length(replace(v, p.was, ''))) / length(p.was);
    if n <> 1 then raise exception '% isn''t as expected (% times): %', p.f, n, left(p.was, 80); end if;
    execute replace(v, p.was, p.becomes);
  end loop;
  -- "spending" named a tool most people don't have
  execute replace(pg_get_functiondef('public.ai_catalog()'::regprocedure), ' Budgets are in budget_summary.', '');
  -- the order of finished work, whatever comes after it (a limit, a next page)
  v := pg_get_functiondef('public.ai_read(text, jsonb)'::regprocedure);
  select count(*) into n from regexp_matches(v, '(in \(i\.category, lower\(s\.name\)\) end\s+order by) i\.due_date', 'g');
  if n <> 1 then raise exception 'list_items isn''t as expected (% times)', n; end if;
  execute regexp_replace(v, '(in \(i\.category, lower\(s\.name\)\) end\s+order by) i\.due_date', '\1 case when a ? ''by_finish'' then i.completed_at end desc, i.due_date');
end $patch$;

update public.ai_abilities set takes = jsonb_set(takes, '{props,car}', '{"type": "string", "maxLength": 120}'), description = replace(description, 'and by label,', 'and by car, label,') where name = 'workbench_items';

-- The helpers run as whoever calls them, so they show nothing more than that person sees; not for who isn't signed in.
do $$
declare f regprocedure;
begin
  for f in select oid::regprocedure from pg_proc where pronamespace = 'public'::regnamespace and proname = any(array['ai_work_quoted', 'ai_work_text', 'ai_work_texts', 'ai_work_linked', 'ai_work_ties', 'ai_work_car_said']) loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

select public.migration_done(183, '183_ai_fuller_answers.sql');
