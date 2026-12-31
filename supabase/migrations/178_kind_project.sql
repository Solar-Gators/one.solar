select public.migration_begin(178);

-- =============================================================================
-- draft_kind_project: the kind of work "Epic" is called "Project"
-- =============================================================================
-- "Epic" was Jira's word. A big piece of work with items under it is a Project now; a Space is where a subsystem works.
--
--   * The team's kind called Epic (any capitals), and a Space's own kind called that, get the new name. Icon, color,
--     level, items, their keys and what goes under what stay: items and forms know their kind by its id.
--   * Two places know a kind by its name: the conditions of rules, moves and saved views ("Kind is Epic"), and
--     templates. Those change too, also in earlier versions of a workflow, so restoring one keeps working.
--   * New Spaces and the starting templates come with "Project". A set-up saved to a file before today still says Epic:
--     it becomes Project when it is put into a Space.
--   * What people wrote (titles, the names of views and rules, comments) and the history stay as they are.
--
-- A team that has another kind called Project already (on the list, or in one Space beside Epic) keeps Epic, everywhere: two
-- kinds with one name would be worse. It can rename one of them under Kinds of work.
-- =============================================================================

/** What the kind at the top is called: Project, unless this team has a kind called Epic. */
create or replace function public.pmx_top_kind()
returns text language sql stable security definer set search_path = public, pg_temp
as $$ select case when exists (select 1 from pm_kinds where archived_at is null and lower(trim(name)) = 'epic') then 'Epic' else 'Project' end; $$;

/** The same conditions, asking for Project where they asked for Epic by name: { "f": "type_name", "v": … } and a view's kind filter, however deep. */
create or replace function public.pmx_kind_words(j jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$
  select case jsonb_typeof(j)
    when 'array' then (select coalesce(jsonb_agg(pmx_kind_words(x) order by n), '[]') from jsonb_array_elements(j) with ordinality y(x, n))
    when 'object' then (select coalesce(jsonb_object_agg(k, case
        when not (k = 'v' and coalesce(j ->> 'f', '') = 'type_name' or k = 'type' and j ? 'owner' and j ? 'more') then pmx_kind_words(x)
        when jsonb_typeof(x) = 'array' then (select coalesce(jsonb_agg(case when lower(trim(e #>> '{}')) = 'epic' then '"Project"' else e end order by n), '[]') from jsonb_array_elements(x) with ordinality y(e, n))
        when lower(trim(x #>> '{}')) = 'epic' then '"Project"' else x end), '{}') from jsonb_each(j) z(k, x))
    else j end;
$$;

/** A set-up (a template, or a file) with its kind Epic called Project, unless it has a Project too, or the team or that Space still says Epic. */
create or replace function public.pmx_kind_names(c jsonb, p_project uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select case when jsonb_typeof(c) is distinct from 'object' or jsonb_typeof(c -> 'types') is distinct from 'array' or pmx_top_kind() = 'Epic'
      or exists (select 1 from jsonb_array_elements(c -> 'types') t where lower(trim(t ->> 'name')) = 'project')
      or not exists (select 1 from jsonb_array_elements(c -> 'types') t where lower(trim(t ->> 'name')) = 'epic')
      or exists (select 1 from pm_types where project_id = p_project and archived_at is null and lower(trim(name)) = 'epic') then c
    else pmx_kind_words(c) || jsonb_build_object('types', (
      select jsonb_agg(case when lower(trim(t ->> 'name')) = 'epic' then t || '{"name": "Project"}' else t end order by n) from jsonb_array_elements(c -> 'types') with ordinality y(t, n))) end;
$$;

-- 051's; the top kind has the name the team uses
create or replace function public.pmx_default_config()
returns jsonb language sql volatile set search_path = public, pg_temp
as $$
  select pmx_make_config(
    '[["To Do", "todo", "gray"], ["In Progress", "doing", "blue"], ["In Review", "doing", "purple"], ["Done", "done", "green"]]',
    jsonb_set('[["Project", "◆", "purple", 0, false], ["Task", "✓", "blue", 1, false], ["Subtask", "↳", "gray", 2, false], ["Milestone", "⚑", "orange", 1, true], ["Bug", "●", "red", 1, false]]',
      '{0,0}', to_jsonb(pmx_top_kind())),
    '[]', null, true);
$$;

-- 159's; a file from before today may still say Epic
create or replace function public.pmx_apply_config(p_project uuid, p_config jsonb, p_parts text[], p_dry boolean, p_start date)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_out jsonb := pmx_apply_config_051(p_project, pmx_kind_names(pmx_level_config(p_config), p_project), p_parts, p_dry, p_start);
begin
  update pm_transitions set role_ids = array(select distinct x from unnest(role_ids) x) where project_id = p_project and cardinality(role_ids) > 1 and not coalesce(p_dry, false);
  -- the levels are the same everywhere: nothing to say about them
  return coalesce((select jsonb_agg(x order by n) from jsonb_array_elements(v_out) with ordinality y(x, n) where x ->> 'part' <> 'roles'), '[]');
end;
$$;

-- 072's; its description says projects
create or replace function public.pmx_ensure_space(p_subsystem uuid)
returns uuid language plpgsql volatile security definer set search_path = public, pg_temp
as $$
declare
  s    org_subsystems;
  d    org_divisions;
  v_id uuid;
begin
  select * into s from org_subsystems where id = p_subsystem;
  if s.id is null or s.archived_at is not null then return null; end if;
  select id into v_id from pm_projects where subsystem_id = s.id and archived_at is null order by created_at limit 1;
  if v_id is not null then return v_id; end if;
  select * into d from org_divisions where id = s.division_id;
  insert into pm_projects (key, name, description, division_id, subsystem_id, visibility, created_by)
  values (pmx_space_key(s.name), left(trim(s.name), 120), 'The ' || trim(s.name) || ' subsystem''s Space' || coalesce(' (' || trim(d.name) || ')', '') || '. Its projects hold the work; people in the subsystem can add to it.',
          s.division_id, s.id, 'team', auth.uid())
  returning id into v_id;
  perform pmx_apply_config(v_id, pmx_default_config(), array['roles', 'workflows', 'types', 'fields', 'layouts', 'views', 'automations', 'settings'], false, os_today());
  perform pmx_log(v_id, null, 'project', 'Made for the ' || trim(s.name) || ' subsystem', jsonb_build_object('subsystem', s.id));
  return v_id;
end;
$$;

-- 122's; a Space somebody can't see is called a Space
create or replace function public.inventory_reserved(p_items uuid[])
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_seen uuid[] := pm_visible();
begin
  if not (inv_can_view() or pm_can_open()) then return '{}'::jsonb; end if;
  return coalesce((
    select jsonb_object_agg(item, jsonb_build_object('total', total, 'items', list))
    from (
      select f.ref_id item, sum(f.qty - u.used) total,
             jsonb_agg(jsonb_build_object('qty', f.qty - u.used, 'need', f.qty, 'used', u.used, 'ref', f.id,
               'item', case when p.id = any(v_seen) then i.id end, 'key', case when p.id = any(v_seen) then i.key end, 'title', case when p.id = any(v_seen) then i.title end,
               'project', case when p.id = any(v_seen) then p.name else 'A private Space' end,
               'start', i.start_date, 'due', i.due_date) order by coalesce(i.start_date, i.due_date) nulls last) list
      from pm_refs f
      join pm_items i on i.id = f.item_id and i.archived_at is null and i.category <> 'done'
      join pm_projects p on p.id = i.project_id and p.archived_at is null
      cross join lateral (select pmx_part_used(f.item_id, f.ref_id) used) u
      where f.kind = 'inventory' and f.qty > u.used and f.ref_id = any(p_items)
      group by f.ref_id
    ) q), '{}'::jsonb);
end;
$$;

-- 175's two: an AI that was told "epic" (an old chat, somebody's old habit) finds Project
create or replace function public.ai_work_type(p_project uuid, p_name text)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid;
begin
  select id into v from pm_types where project_id = p_project and (id::text = lower(btrim(p_name)) or lower(btrim(name)) = lower(btrim(p_name)) or lower(btrim(p_name)) = 'epic' and lower(btrim(name)) = 'project') order by lower(btrim(name)) = 'project' and lower(btrim(p_name)) = 'epic', archived_at is not null, sort limit 1;
  if v is null then raise exception 'That Space has no "%". It has: %.', left(p_name, 60), (select string_agg(name, ', ' order by sort) from pm_types where project_id = p_project and archived_at is null); end if;
  return v;
end;
$$;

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
    select * into v_type from pm_types where project_id = v_space.id and archived_at is null and (lower(btrim(name)) = lower(btrim(a ->> 'type')) or lower(btrim(a ->> 'type')) = 'epic' and lower(btrim(name)) = 'project') order by lower(btrim(name)) = lower(btrim(a ->> 'type')) desc, sort limit 1;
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

revoke execute on function public.pmx_top_kind(), public.pmx_kind_words(jsonb), public.pmx_kind_names(jsonb, uuid) from public, anon, authenticated;

-- ---- what is there now -------------------------------------------------------------------------------------
do $$
declare v_kind uuid; v_keeps uuid[];
begin
  select id into v_kind from pm_kinds where archived_at is null and lower(trim(name)) = 'epic';
  if v_kind is not null and (exists (select 1 from pm_kinds where archived_at is null and lower(trim(name)) = 'project')
      or exists (select 1 from pm_types where archived_at is null and lower(trim(name)) = 'project' and kind_id is distinct from v_kind)) then
    raise notice 'The team has another kind called Project already: Epic keeps its name.';
    return;
  end if;

  -- the team's list, and each Space's copy of it (as pm_save_kind does)
  perform set_config('pm.kind_sync', 'on', true);
  update pm_kinds set name = 'Project', updated_at = now()
  where lower(trim(name)) = 'epic' and (id = v_kind or not exists (select 1 from pm_kinds k where k.archived_at is null and lower(trim(k.name)) = 'project'));
  update pm_types t set name = k.name from pm_kinds k where k.id = t.kind_id and lower(trim(t.name)) = 'epic' and k.name = 'Project';
  -- a Space's own, where it has no other called Project
  update pm_types t set name = 'Project' where lower(trim(t.name)) = 'epic'
    and not exists (select 1 from pm_types x where x.project_id = t.project_id and x.id <> t.id and x.archived_at is null and lower(trim(x.name)) = 'project');
  perform set_config('pm.kind_sync', 'off', true);

  update pm_templates set config = pmx_kind_names(config, null), version = version + 1, updated_at = now() where pmx_kind_names(config, null) is distinct from config;
  update pm_templates set description = replace(replace(description, 'Epics, tasks, subtasks', 'Projects, tasks, subtasks'), 'A good start for most projects.', 'A good start for most Spaces.')
  where strpos(description, 'Epics, tasks, subtasks, milestones and bugs. A good start for most projects.') > 0;

  -- conditions; not in a Space that still has a kind called Epic beside its Project
  v_keeps := array(select project_id from pm_types where archived_at is null and lower(trim(name)) = 'epic');
  update pm_views set config = pmx_kind_words(config), version = version + 1
  where pmx_kind_words(config) is distinct from config and (project_id is null or project_id <> all (v_keeps));
  update pm_automations set conditions = pmx_kind_words(conditions), trigger_config = pmx_kind_words(trigger_config), actions = pmx_kind_words(actions), version = version + 1
  where (conditions, trigger_config, actions) is distinct from (pmx_kind_words(conditions), pmx_kind_words(trigger_config), pmx_kind_words(actions)) and project_id <> all (v_keeps);
  update pm_transitions set conditions = pmx_kind_words(conditions), actions = pmx_kind_words(actions)
  where (conditions, actions) is distinct from (pmx_kind_words(conditions), pmx_kind_words(actions)) and project_id <> all (v_keeps);
  update pm_workflow_versions set snapshot = pmx_kind_words(snapshot) where pmx_kind_words(snapshot) is distinct from snapshot and project_id <> all (v_keeps);

  -- the sentence every subsystem's Space started with (072)
  update pm_projects set description = replace(description, '. Its epics hold the work; people in the subsystem can add to it.', '. Its projects hold the work; people in the subsystem can add to it.')
  where strpos(description, '. Its epics hold the work; people in the subsystem can add to it.') > 0;
end;
$$;

-- what an AI searches for when somebody asks about kinds of work (175)
update public.ai_abilities set words = replace(words, 'type epic task', 'type project task') where name = 'workbench_save_kind';

select public.migration_done(178, '178_kind_project.sql');
