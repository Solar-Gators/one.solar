
select public.migration_begin(159);

-- =============================================================================
-- 159: who may do what in a Space, in four levels instead of roles with tick boxes.
--   1. Can see and comment   the whole team (a private Space: only people added to it)
--   2. Works here            people in its subsystem, and people added by name
--   3. Runs it               its lead, the Subsystem Lead, a Chief Engineer of its division, and people added by name
--   4. Builders              only where things are made (148): a list for each process
-- Admins can do everything, and only they archive a Space, move it, make it private or delete an item.
--
-- pm_roles stays as the place a level is written down (members, moves and the whole team point at a row), but each Space has
-- the same rows with the same abilities: viewer, contributor (works here), manager (runs it), and in a making Space requester
-- and builder. pm_save_role and pm_delete_role are gone. A set-up made before this is turned into levels as it's applied.
-- A move only some people may make now asks what the person can do, so whoever runs the Space can make its moves too.
--
-- Someone who can't do something can ask for it (pm_ask_access); whoever runs the Space allows it or not. A refused action
-- carries the question in its hint, "access:<space>:<works|runs>", and the pages offer it.
--
-- A Space can't be deleted any more (pm_delete_project is gone), only archived.
-- =============================================================================

-- ---- The levels ------------------------------------------------------------------------------------
create or replace function public.pmx_level_caps(p_key text)
returns text[] language sql immutable set search_path = public, pg_temp
as $$
  select case p_key
    when 'manager' then pmx_lead_caps()
    when 'contributor' then array['view', 'create', 'edit', 'assign', 'transition', 'comment']
    when 'requester' then array['view', 'create', 'transition', 'comment']
    when 'builder' then array['view', 'create', 'transition', 'comment']
    else array['view', 'comment'] end;
$$;

create or replace function public.pmx_level_name(p_key text)
returns text language sql immutable set search_path = public, pg_temp
as $$ select case p_key when 'manager' then 'Runs it' when 'contributor' then 'Works here' when 'requester' then 'Requester' when 'builder' then 'Builder' else 'Can see and comment' end; $$;

/** The level a role from before becomes for the people who have it: never more than they had, except that running a Space is one level. */
create or replace function public.pmx_level_of(p_key text, p_caps text[])
returns text language sql immutable set search_path = public, pg_temp
as $$
  select case
    when p_key in ('viewer', 'contributor', 'requester', 'builder') then p_key
    when p_caps && array['members', 'configure', 'workflows'] then 'manager'
    when p_caps && array['create', 'edit', 'assign', 'transition'] then 'contributor'
    else 'viewer' end;
$$;

/** The level a move limited to a role from before is limited to: when in doubt, whoever runs the Space. */
create or replace function public.pmx_level_of_move(p_key text)
returns text language sql immutable set search_path = public, pg_temp
as $$ select case when p_key in ('contributor', 'requester', 'builder') then p_key when p_key = 'viewer' then 'contributor' else 'manager' end; $$;

/** The row of a level in a Space, made if it isn't there. */
create or replace function public.pmx_level(p_project uuid, p_key text)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_id uuid;
begin
  insert into pm_roles (project_id, key, name, caps, sort)
  values (p_project, p_key, pmx_level_name(p_key), pmx_level_caps(p_key), case p_key when 'viewer' then 1 when 'requester' then 2 when 'contributor' then 3 when 'builder' then 4 else 5 end)
  on conflict (project_id, key) do update set name = excluded.name, caps = excluded.caps, sort = excluded.sort returning id into v_id;
  return v_id;
end;
$$;

/** Turn a Space's roles into the levels: its people, its moves (earlier versions of its workflows too) and what the whole team may do. */
create or replace function public.pmx_level_space(p_project uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r       record;
  v_move  uuid;
begin
  perform pmx_level(p_project, k) from unnest(array['viewer', 'contributor', 'manager']) k;
  perform pmx_level(p_project, key) from pm_roles where project_id = p_project and key in ('requester', 'builder');
  for r in select * from pm_roles where project_id = p_project and key not in ('viewer', 'contributor', 'manager', 'requester', 'builder') loop
    update pm_members set role_id = pmx_level(p_project, pmx_level_of(r.key, r.caps)) where role_id = r.id;
    update pm_projects set team_role_id = pmx_level(p_project, case when pmx_level_of(r.key, r.caps) = 'viewer' then 'viewer' else 'contributor' end) where team_role_id = r.id;
    v_move := pmx_level(p_project, pmx_level_of_move(r.key));
    update pm_transitions set role_ids = array(select distinct case when x = r.id then v_move else x end from unnest(role_ids) x) where project_id = p_project and r.id = any(role_ids);
    update pm_workflow_versions set snapshot = replace(snapshot::text, r.id::text, v_move::text)::jsonb where project_id = p_project and position(r.id::text in snapshot::text) > 0;
    delete from pm_roles where id = r.id;
  end loop;
  -- the whole team never runs a Space
  update pm_projects set team_role_id = pmx_level(p_project, 'contributor') where id = p_project and team_role_id = (select id from pm_roles where project_id = p_project and key in ('manager', 'builder') and id = team_role_id);
end;
$$;

select public.pmx_level_space(id) from public.pm_projects;

/** The same for a set-up (a template or a file): its roles become the levels before it's put into a Space. */
create or replace function public.pmx_level_config(c jsonb)
returns jsonb language plpgsql immutable set search_path = public, pg_temp
as $$
declare
  v_text  text;
  v_ids   jsonb := '{}';      -- level → its id in this document
  v_team  text;
  v_keep  text[];
  r       record;
begin
  if jsonb_typeof(c) is distinct from 'object' or jsonb_typeof(coalesce(c -> 'roles', '[]')) <> 'array' then return c; end if;
  v_keep := array['viewer', 'contributor', 'manager'] || array(select e ->> 'key' from jsonb_array_elements(coalesce(c -> 'roles', '[]')) e where e ->> 'key' in ('requester', 'builder'));
  select jsonb_object_agg(k, coalesce((select e ->> 'id' from jsonb_array_elements(coalesce(c -> 'roles', '[]')) e where e ->> 'key' = k limit 1), gen_random_uuid()::text)) into v_ids from unnest(v_keep) k;
  select case when e ->> 'key' = 'requester' then 'requester' when pmx_level_of(e ->> 'key', pmx_texts(e -> 'caps')) = 'viewer' then 'viewer' else 'contributor' end into v_team
  from jsonb_array_elements(coalesce(c -> 'roles', '[]')) e where e ->> 'id' = c ->> 'team_role' limit 1;
  v_text := (c - 'roles' - 'team_role')::text;
  for r in select e ->> 'id' as id, e ->> 'key' as key from jsonb_array_elements(coalesce(c -> 'roles', '[]')) e where not (coalesce(e ->> 'key', '') = any(v_keep)) and e ->> 'id' is not null loop
    perform pmx_uuid(r.id);
    v_text := replace(v_text, r.id, v_ids ->> pmx_level_of_move(r.key));
  end loop;
  return v_text::jsonb || jsonb_build_object('team_role', v_ids -> coalesce(v_team, 'viewer'),
    'roles', (select jsonb_agg(jsonb_build_object('id', v_ids -> k, 'key', k, 'name', pmx_level_name(k), 'caps', to_jsonb(pmx_level_caps(k)),
      'sort', case k when 'viewer' then 1 when 'requester' then 2 when 'contributor' then 3 when 'builder' then 4 else 5 end)) from unnest(v_keep) k));
end;
$$;

alter function public.pmx_apply_config(uuid, jsonb, text[], boolean, date) rename to pmx_apply_config_051;
create or replace function public.pmx_apply_config(p_project uuid, p_config jsonb, p_parts text[], p_dry boolean, p_start date)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_out jsonb := pmx_apply_config_051(p_project, pmx_level_config(p_config), p_parts, p_dry, p_start);
begin
  update pm_transitions set role_ids = array(select distinct x from unnest(role_ids) x) where project_id = p_project and cardinality(role_ids) > 1 and not coalesce(p_dry, false);
  -- the levels are the same everywhere: nothing to say about them
  return coalesce((select jsonb_agg(x order by n) from jsonb_array_elements(v_out) with ordinality y(x, n) where x ->> 'part' <> 'roles'), '[]');
end;
$$;

drop function public.pm_save_role(uuid, uuid, jsonb);
drop function public.pm_delete_role(uuid);
drop function public.pm_delete_project(uuid, text);

-- ---- Who runs it, and who may make a move -----------------------------------------------------------
/** Who gets asked: the lead, the people added to run it and the Subsystem Lead; with none of those a Chief Engineer of the division; then the Admins. */
create or replace function public.pmx_ask_whom(p_project uuid, p_except uuid default null)
returns uuid[] language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v uuid[];
begin
  select array_agg(distinct u) into v from (
    select lead_id as u from pm_projects where id = p_project
    union select m.user_id from pm_members m join pm_roles r on r.id = m.role_id where m.project_id = p_project and r.key = 'manager'
    union select o.user_id from pm_projects p join person_org o on o.subsystem_id = p.subsystem_id and o.leads where p.id = p_project) x
  where u is not null and u is distinct from p_except and 'members' = any(pmx_caps_for(p_project, u));
  if v is null then
    select array_agg(distinct user_id) into v from profile_roles r where r.role = eval_seed_key('ce') and r.user_id is distinct from p_except
      and pmx_leads_space(p_project, r.user_id) and 'members' = any(pmx_caps_for(p_project, r.user_id));
  end if;
  if v is null then select array_agg(id) into v from profiles where id is distinct from p_except and is_member(id) and pmx_has(id, 'projects.manage'); end if;
  return coalesce(v, '{}');
end;
$$;

/** May the person signed in make a move with these levels on it? None: everyone who can move items here. */
create or replace function public.pmx_may_press(p_project uuid, p_type uuid, p_roles uuid[])
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select cardinality(p_roles) = 0 or has_permission('projects.manage') or exists (
    select 1 from pm_roles r where r.id = any(p_roles) and r.project_id = p_project and case r.key
      when 'builder' then pmx_may_build(p_type)
      when 'manager' then pmx_can(p_project, 'members')
      when 'contributor' then pmx_can(p_project, 'edit')
      else pmx_can(p_project, 'transition') end);
$$;

-- 098's, in words about levels, with the way to ask
create or replace function public.pmx_need(p_project uuid, p_cap text)
returns void language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_caps text[];
begin
  perform pmx_open();
  v_caps := pmx_caps_for(p_project, auth.uid());
  if not ('view' = any(v_caps)) then raise exception 'That project doesn''t exist, or you can''t see it.' using errcode = '42501'; end if;
  if p_cap = any(v_caps) then return; end if;
  if p_cap in ('delete', 'space') then
    raise exception 'Only an Admin can %.', case p_cap when 'delete' then 'delete items' else 'move, hide or archive a Space' end using errcode = '42501';
  elsif p_cap = any(pmx_level_caps('contributor')) then
    raise exception 'Only people who work in this Space can do this. You can ask for access.' using errcode = '42501', hint = 'access:' || p_project || ':works';
  end if;
  raise exception 'Only whoever runs this Space can do this. You can ask for access.' using errcode = '42501', hint = 'access:' || p_project || ':runs';
end;
$$;

create or replace function public.pm_save_project(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o        pm_projects;
  v        pm_projects;
  v_config jsonb;
  v_key    text := upper(trim(coalesce(p ->> 'key', '')));
  v_role   uuid;
  v_sub    org_subsystems;
begin
  perform pmx_open();
  if p_id is null then
    if not (has_permission('projects.create') or has_permission('projects.manage')) then
      raise exception 'Your role can''t create projects (it needs "Create projects").' using errcode = '42501';
    end if;
    if v_key !~ '^[A-Z][A-Z0-9]{1,9}$' then raise exception 'The project key is 2 to 10 capital letters or numbers, starting with a letter (e.g. BAT).'; end if;
    if exists (select 1 from pm_projects where key = v_key) then raise exception 'Another project already uses the key %.', v_key using errcode = 'OS412'; end if;
    if trim(coalesce(p ->> 'name', '')) = '' then raise exception 'Give the project a name.'; end if;
    insert into pm_projects (key, name, created_by, lead_id) values (v_key, trim(p ->> 'name'), auth.uid(), auth.uid()) returning * into o;
    v_config := case
      when coalesce(p ->> 'template_id', '') <> '' then (select config from pm_templates where id = pmx_uuid(p ->> 'template_id') and archived_at is null)
      when jsonb_typeof(p -> 'config') = 'object' then p -> 'config'
      else pmx_default_config() end;
    if v_config is null then raise exception 'That template doesn''t exist any more.'; end if;
    perform pmx_apply_config(o.id, v_config, array['roles', 'workflows', 'types', 'fields', 'layouts', 'views', 'automations', 'settings']
      || case when pmx_bool(p, 'include_items', true) then array['items'] else '{}'::text[] end, false, coalesce(nullif(p ->> 'start_date', '')::date, os_today()));
    if not exists (select 1 from pm_types where project_id = o.id) then raise exception 'That configuration has no work-item types.'; end if;
    v_role := pmx_level(o.id, 'manager');   -- 159: whoever makes a Space runs it
    insert into pm_members (project_id, user_id, role_id, added_by) values (o.id, auth.uid(), v_role, auth.uid());
    perform pmx_log(o.id, null, 'project', 'Created the project', jsonb_build_object('template', p ->> 'template_id'));
    select * into o from pm_projects where id = o.id;
  else
    select * into o from pm_projects where id = p_id for update;
    perform pmx_need(p_id, 'configure');
    if p ? 'version' and (p ->> 'version')::int <> o.version then
      raise exception 'Someone else changed this project''s settings while you had them open. Reload and try again.' using errcode = 'OS409';
    end if;
    if (p ? 'visibility' and p ->> 'visibility' <> o.visibility) or (p ? 'team_role_id' and pmx_uuid(p ->> 'team_role_id') is distinct from o.team_role_id) then
      perform pmx_need(p_id, 'members');
    end if;
  end if;

  v := o;
  if p_id is not null and p ? 'name' then v.name := trim(p ->> 'name'); end if;
  if p ? 'description' then v.description := coalesce(p ->> 'description', ''); end if;
  if p ? 'program_id' then v.program_id := pmx_uuid(p ->> 'program_id'); end if;
  if p ? 'lead_id' then v.lead_id := pmx_uuid(p ->> 'lead_id'); end if;
  if p ? 'division_id' then v.division_id := pmx_uuid(p ->> 'division_id'); end if;
  if p ? 'subsystem_id' then v.subsystem_id := pmx_uuid(p ->> 'subsystem_id'); end if;
  if p ? 'vehicle' then v.vehicle := coalesce(p ->> 'vehicle', ''); end if;
  if p ? 'visibility' then v.visibility := p ->> 'visibility'; end if;
  if p ? 'team_role_id' then v.team_role_id := pmx_uuid(p ->> 'team_role_id'); end if;
  if p ? 'settings' then v.settings := o.settings || pmx_check_settings(p -> 'settings'); end if;
  if p ? 'participants' then
    v.participants := coalesce((select jsonb_agg(jsonb_build_object('division_id', pmx_uuid(x ->> 'division_id'), 'subsystem_id', pmx_uuid(x ->> 'subsystem_id')))
      from jsonb_array_elements(p -> 'participants') x where coalesce(x ->> 'division_id', '') <> ''), '[]');
  end if;
  if p ? 'archived' then v.archived_at := case when pmx_bool(p, 'archived', false) then coalesce(o.archived_at, now()) end; end if;

  if v.lead_id is not null and not is_member(v.lead_id) then raise exception 'The project manager has to be someone on the team.'; end if;
  if v.subsystem_id is not null then
    select * into v_sub from org_subsystems where id = v.subsystem_id;
    if v_sub.id is null then raise exception 'That subsystem doesn''t exist.'; end if;
    v.division_id := v_sub.division_id;
  end if;
  if p_id is not null then
    -- 098: leading a Space isn't enough to move it, hide it or archive it
    if v.subsystem_id is distinct from o.subsystem_id or (v.subsystem_id is null and v.division_id is distinct from o.division_id)
       or v.visibility is distinct from o.visibility or (v.archived_at is null) <> (o.archived_at is null) then
      perform pmx_need(p_id, 'space');
    end if;
    -- 098: the project manager manages the Space, so choosing them is handing that out
    if v.lead_id is distinct from o.lead_id then
      perform pmx_need(p_id, 'members');
      if not (pmx_lead_caps() <@ pmx_caps_for(p_id, auth.uid())) then
        raise exception 'You can''t change the project manager: they can do more in this Space than you can.' using errcode = '42501';
      end if;
    end if;
  end if;
  if v.team_role_id is not null then
    -- 159: the whole team sees and comments, or works there too (in a making Space: sends requests)
    if not exists (select 1 from pm_roles where id = v.team_role_id and project_id = o.id and key in ('viewer', 'contributor', 'requester')) then
      raise exception 'The whole team can look at a Space or work in it, nothing more.';
    end if;
    -- the whole team can't be handed more than the person setting it has
    if v.team_role_id is distinct from o.team_role_id and p_id is not null
       and not (select pmx_role_gives(r.caps) <@ pmx_caps_for(o.id, auth.uid()) from pm_roles r where r.id = v.team_role_id) then
      raise exception 'You can''t give the whole team a role that can do more than yours.' using errcode = '42501';
    end if;
  end if;
  update pm_projects set name = v.name, description = v.description, program_id = v.program_id, lead_id = v.lead_id, division_id = v.division_id,
    subsystem_id = v.subsystem_id, participants = v.participants, vehicle = v.vehicle, visibility = v.visibility, team_role_id = v.team_role_id,
    settings = v.settings, archived_at = v.archived_at, version = o.version + 1, updated_at = now()
  where id = o.id returning * into v;
  if p_id is not null then perform pmx_log(o.id, null, 'project', 'Changed the project''s settings', '{}'); end if;
  return to_jsonb(v);
end;
$$;

create or replace function public.pm_transition(p_id uuid, p_transition uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o        pm_items;
  t        pm_transitions;
  v_type   pm_types;
  v_miss   text[];
  v_ok     boolean;
  v_appr   uuid;
  v_who    uuid[];
begin
  select * into o from pm_items where id = p_id for update;
  if o.id is null then raise exception 'That item doesn''t exist.'; end if;
  perform pmx_need(o.project_id, 'transition');
  if o.archived_at is not null then raise exception '% is archived.', o.key; end if;
  select * into v_type from pm_types where id = o.type_id;
  select * into t from pm_transitions where id = p_transition and workflow_id = v_type.workflow_id;
  if t.id is null then raise exception 'That move isn''t part of this item''s workflow.'; end if;
  if p ? 'version' and (p ->> 'version')::int <> o.version then
    raise exception '% was changed by someone else while you had it open. Reload to see their changes.', o.key using errcode = 'OS409';
  end if;
  if t.to_status = o.status_id then return to_jsonb(o); end if;
  if t.from_status is not null and t.from_status <> o.status_id then
    raise exception '% is now "%", so "%" doesn''t apply any more. Reload to see where it is.', o.key, (select name from pm_statuses where id = o.status_id), t.name using errcode = 'OS409';
  end if;
  if not pmx_may_press(o.project_id, v_type.id, t.role_ids) then   -- 159
    if exists (select 1 from pm_roles where id = any(t.role_ids) and key = 'builder') then
      raise exception 'Only a builder for "%" can make the move "%". The Space''s lead keeps that list.', v_type.name, t.name using errcode = '42501';
    elsif exists (select 1 from pm_roles where id = any(t.role_ids) and key = 'contributor') then
      raise exception 'Only people who work in this Space can make the move "%".', t.name using errcode = '42501', hint = 'access:' || o.project_id || ':works';
    end if;
    raise exception 'Only whoever runs this Space can make the move "%".', t.name using errcode = '42501', hint = 'access:' || o.project_id || ':runs';
  end if;
  if jsonb_typeof(p -> 'fields') = 'object' and p -> 'fields' <> '{}'::jsonb then
    perform pmx_update(p_id, null, p -> 'fields', true);
    select * into o from pm_items where id = p_id;
  end if;
  if not pmx_matches(p_id, t.conditions) then
    raise exception '% doesn''t meet the conditions for "%"%.', o.key, t.name, coalesce(': ' || nullif(t.description, ''), '');
  end if;
  v_miss := pmx_missing(o, t.require_fields || pmx_required(o.project_id, o.type_id, 'transition', t.id));
  if t.require_comment and trim(coalesce(p ->> 'comment', '')) = '' then v_miss := v_miss || 'comment'::text; end if;
  if cardinality(v_miss) > 0 then
    raise exception '"%" needs: %.', t.name, pmx_field_names(o.project_id, v_miss) using errcode = 'OS428', detail = to_jsonb(v_miss)::text;
  end if;
  if t.require_approval then
    v_ok := pmx_can(o.project_id, 'approve') and not (t.no_self_approval and o.owner_id = auth.uid());
    if not v_ok then
      if exists (select 1 from pm_approvals where item_id = p_id and status = 'pending') then
        raise exception '% is already waiting for an approval.', o.key;
      end if;
      insert into pm_approvals (item_id, project_id, transition_id, requested_by, payload)
      values (p_id, o.project_id, t.id, auth.uid(), jsonb_build_object('comment', coalesce(p ->> 'comment', ''))) returning id into v_appr;
      perform pmx_log(o.project_id, p_id, 'approval', 'Asked for approval: "' || t.name || '"', jsonb_build_object('transition', t.name, 'approval', v_appr));
      v_who := pmx_ask_whom(o.project_id, case when t.no_self_approval then o.owner_id end);   -- 159
      perform pmx_notify(v_who, 'review', p_id, 'Needs your approval: ' || o.title,
        coalesce(my_display_name(), 'Someone') || ' asked to move ' || o.key || ' with "' || t.name || '". It needs an approval.');
      return jsonb_build_object('pending', true, 'approval_id', v_appr, 'item', to_jsonb(o));
    end if;
  end if;
  return to_jsonb(pmx_set_status(p_id, t, p ->> 'comment', case when t.require_approval then 'approved' else 'transition' end));
end;
$$;

create or replace function public.pmx_easy_move(p_item pm_items, p_to text)
returns pm_transitions language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_wf  uuid := (select workflow_id from pm_types where id = p_item.type_id);
  v_to  uuid;
  t     pm_transitions;
begin
  if p_item.archived_at is not null or p_item.category in (p_to, 'done') or p_to not in ('doing', 'done') or pmx_is_process(p_item.type_id)
     or not coalesce('transition' = any(pmx_caps_for(p_item.project_id, auth.uid())), false) then return null; end if;
  select s.id into v_to from pm_transitions m join pm_statuses s on s.id = m.to_status
  where m.workflow_id = v_wf and (m.from_status = p_item.status_id or m.from_status is null) and s.category = p_to order by s.sort, s.name limit 1;
  for t in select * from pm_transitions m where m.workflow_id = v_wf and m.to_status = v_to and (m.from_status = p_item.status_id or m.from_status is null)
           order by m.from_status nulls last, m.sort, m.name loop
    if pmx_may_press(p_item.project_id, p_item.type_id, t.role_ids)   -- 159
       and pmx_matches(p_item.id, t.conditions) then return t; end if;
  end loop;
  return null;
end;
$$;

-- ---- Asking for access ------------------------------------------------------------------------------
create table if not exists public.pm_access_requests (
  id              uuid primary key default gen_random_uuid(),
  project_id      uuid not null references public.pm_projects(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  level           text not null check (level in ('works', 'runs')),
  note            text not null default '',
  state           text not null default 'waiting' check (state in ('waiting', 'allowed', 'declined', 'closed')),
  asked_at        timestamptz not null default now(),
  decided_at      timestamptz,
  decided_by_name text not null default ''
);
create unique index if not exists pm_access_one_waiting on public.pm_access_requests (project_id, user_id) where state = 'waiting';
create index if not exists pm_access_user on public.pm_access_requests (user_id, asked_at desc);
alter table public.pm_access_requests enable row level security;
revoke all on public.pm_access_requests from public, anon, authenticated;

alter table public.os_notices drop constraint if exists os_notices_kind_check;
alter table public.os_notices add constraint os_notices_kind_check
  check (kind in ('eval_shared', 'event_cancelled', 'role', 'order', 'sponsor_lead', 'joined', 'wiring', 'paid_back', 'handover', 'event_moved', 'event_ask', 'space_access'));

create or replace function public.pmx_person(p_user uuid)
returns text language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select coalesce(nullif(btrim(full_name), ''), email) from profiles where id = p_user), 'Someone') $$;

create or replace function public.pmx_access_tell(p_user uuid, p_project uuid, p_title text, p_body text)
returns void language sql security definer set search_path = public, pg_temp
as $$
  insert into os_notices (user_id, kind, ref_id, actor_name, title, body)
  select p_user, 'space_access', p_project, pmx_person(auth.uid()), p_title, p_body where p_user is distinct from auth.uid() and is_member(p_user)
  on conflict (user_id, kind, ref_id) do update set created_at = now(), read_at = null, actor_name = excluded.actor_name, title = excluded.title, body = excluded.body;
$$;

/** Does this person have what they asked for? */
create or replace function public.pmx_has_level(p_project uuid, p_user uuid, p_level text)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((case p_level when 'runs' then 'members' else 'edit' end) = any(pmx_caps_for(p_project, p_user)), false) $$;

/**
 * "Can I work here?" (or run it). p_space: a Space's id or key, or an item's name. One waiting per Space; after a "not now", again from
 * three days later. For a Space the person can't see, the answer is always the same, so asking never tells whether it exists.
 */
create or replace function public.pm_ask_access(p_space text, p_level text, p_note text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_key   text := upper(btrim(coalesce(p_space, '')));
  p       pm_projects;
  r       pm_access_requests;
  v_sees  boolean;
  v_level text := coalesce(nullif(p_level, ''), 'works');
  v_same  constant jsonb := '{"state": "waiting"}';
begin
  perform pmx_open();
  if v_level not in ('works', 'runs') then raise exception 'Ask to work in the Space, or to run it.'; end if;
  if not (has_permission('projects.view') or has_permission('projects.create') or has_permission('projects.manage')) then
    raise exception 'Your one.solar role can''t open Workbench yet. Ask an Admin.' using errcode = '42501';
  end if;
  select * into p from pm_projects where id::text = lower(v_key) or key = v_key or id = (select project_id from pm_items where key = v_key) limit 1;
  v_sees := p.id is not null and 'view' = any(pmx_caps_for(p.id, auth.uid()));
  if p.id is null or (p.archived_at is not null and not v_sees) then return v_same; end if;
  if p.archived_at is not null then raise exception '% is archived.', p.name; end if;
  if pmx_has_level(p.id, auth.uid(), v_level) then return '{"state": "allowed"}'; end if;
  perform 1 from profiles where id = auth.uid() for update;   -- two clicks at once are one request
  select * into r from pm_access_requests where project_id = p.id and user_id = auth.uid() order by asked_at desc limit 1;
  if r.state = 'declined' and r.decided_at > now() - interval '3 days' and not (r.level = 'runs' and v_level = 'works') then
    if not v_sees then return v_same; end if;
    raise exception '% said not now. You can ask again on %.', coalesce(nullif(r.decided_by_name, ''), 'Someone'), to_char((r.decided_at + interval '3 days') at time zone 'America/New_York', 'Mon FMDD');
  end if;
  if r.state = 'waiting' then
    update pm_access_requests set level = v_level, note = case when btrim(coalesce(p_note, '')) = '' then note else left(btrim(p_note), 300) end where id = r.id;
  else
    insert into pm_access_requests (project_id, user_id, level, note) values (p.id, auth.uid(), v_level, left(btrim(coalesce(p_note, '')), 300));
  end if;
  return case when v_sees then v_same || jsonb_build_object('asked', (select coalesce(jsonb_agg(pmx_person(u) order by pmx_person(u)), '[]') from unnest(pmx_ask_whom(p.id)) u)) else v_same end;
end;
$$;

/** For the question's pop-up: who will be asked, and whether I'm already waiting. */
create or replace function public.pm_my_access(p_project uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare r pm_access_requests;
begin
  perform pmx_need(p_project, 'view');
  select * into r from pm_access_requests where project_id = p_project and user_id = auth.uid() and state in ('waiting', 'declined') order by asked_at desc limit 1;
  return jsonb_build_object('whom', (select coalesce(jsonb_agg(pmx_person(u) order by pmx_person(u)), '[]') from unnest(pmx_ask_whom(p_project)) u),
    'waiting', case when r.state = 'waiting' and not pmx_has_level(p_project, auth.uid(), r.level) then jsonb_build_object('level', r.level, 'at', r.asked_at) end);
end;
$$;

-- 098's, for levels: people are added to see (a private Space), work or run. Someone waiting for it hears.
create or replace function public.pm_set_member(p_project uuid, p_user uuid, p_role uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_new   pm_roles;
  v_name  text := (select coalesce(nullif(full_name, ''), email) from profiles where id = p_user);
  v_space text := (select name from pm_projects where id = p_project);
begin
  perform pmx_need(p_project, 'members');
  if p_role is null then
    delete from pm_members where project_id = p_project and user_id = p_user;
  else
    select * into v_new from pm_roles where id = p_role and project_id = p_project;
    if v_new.id is null then raise exception 'That isn''t one of this Space''s levels.'; end if;
    if v_new.key = 'builder' then raise exception 'Builders are picked under Processes and builders.'; end if;
    if v_name is null or not is_member(p_user) then raise exception 'Only people on the team can be added to a project.'; end if;
    if not (pmx_has(p_user, 'projects.view') or pmx_has(p_user, 'projects.create') or pmx_has(p_user, 'projects.manage')) then
      raise exception '%''s one.solar role can''t open Projects yet. An Admin has to give it "See projects" first.', v_name;
    end if;
    insert into pm_members (project_id, user_id, role_id, added_by) values (p_project, p_user, p_role, auth.uid())
    on conflict (project_id, user_id) do update set role_id = excluded.role_id;
    update pm_access_requests set state = 'allowed', decided_at = now(), decided_by_name = pmx_person(auth.uid())
    where project_id = p_project and user_id = p_user and state = 'waiting' and pmx_has_level(p_project, p_user, level);
    if found then
      perform pmx_access_tell(p_user, p_project, case v_new.key when 'manager' then 'You help run ' else 'You can work in ' end || v_space || ' now', pmx_person(auth.uid()) || ' gave you access.');
    end if;
  end if;
  perform pmx_log(p_project, null, 'members', case when p_role is null then 'Took ' || coalesce(v_name, 'someone') || ' off the list of people'
    else coalesce(v_name, 'Someone') || case v_new.key when 'manager' then ' runs it now' when 'viewer' then ' can see it now' when 'requester' then ' can send requests now' else ' works here now' end end,
    jsonb_build_object('user', p_user, 'role', p_role));
end;
$$;

create or replace function public.pm_answer_access(p_id uuid, p_yes boolean)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare r pm_access_requests;
begin
  if p_yes is null then raise exception 'Allow it, or say not now.'; end if;
  select * into r from pm_access_requests where id = p_id for update;
  if r.id is null or not pmx_can(r.project_id, 'members') then raise exception 'That request isn''t there any more, or someone else answers it.' using errcode = '42501'; end if;
  if r.state <> 'waiting' then raise exception '% already answered this.', coalesce(nullif(r.decided_by_name, ''), 'Someone') using errcode = 'OS409'; end if;
  if p_yes then
    perform pm_set_member(r.project_id, r.user_id, pmx_level(r.project_id, case r.level when 'runs' then 'manager' else 'contributor' end));
    return;
  end if;
  update pm_access_requests set state = 'declined', decided_at = now(), decided_by_name = pmx_person(auth.uid()) where id = r.id;
  perform pmx_access_tell(r.user_id, r.project_id, (select name from pm_projects where id = r.project_id) || ': not now', pmx_person(auth.uid()) || ' can''t give you access right now. You can ask again in a few days.');
end;
$$;

/** Settings → People: everyone who can do more than look, and why; and who is asking (for those who may answer). */
create or replace function public.pm_space_people(p_project uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare p pm_projects;
begin
  perform pmx_need(p_project, 'view');
  select * into p from pm_projects where id = p_project;
  return jsonb_build_object(
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'level', x.level, 'why', x.why, 'role_id', x.role_id) order by (x.level = 'runs') desc, (x.level = 'works') desc, x.name), '[]') from (
      select w.id, pmx_person(w.id) as name, w.role_id, to_jsonb(array_remove(array[w.a, w.b, w.c, w.d, w.e], null)) as why,
        case when 'members' = any(pmx_caps_for(p_project, w.id)) then 'runs' when 'edit' = any(pmx_caps_for(p_project, w.id)) then 'works' else 'sees' end as level
      from (select pr.id, m.role_id, case when p.lead_id = pr.id then 'lead' end as a,
          case when o.leads and exists (select 1 from profile_roles r where r.user_id = pr.id and r.role = eval_seed_key('subsystem_lead')) then 'subsystem_lead' end as b,
          case when exists (select 1 from person_org q join profile_roles r on r.user_id = q.user_id and r.role = eval_seed_key('ce') where q.user_id = pr.id and q.division_id = p.division_id) then 'ce' end as c,
          case when o.user_id is not null then 'subsystem' end as d, case when m.user_id is not null then 'added' end as e
        from profiles pr
        left join pm_members m on m.project_id = p_project and m.user_id = pr.id
        left join person_org o on p.subsystem_id is not null and o.subsystem_id = p.subsystem_id and o.user_id = pr.id
        where is_member(pr.id)) w
      where coalesce(w.a, w.b, w.c, w.d, w.e) is not null and 'view' = any(pmx_caps_for(p_project, w.id))) x),
    'waiting', case when pmx_can(p_project, 'members') then (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'user', r.user_id, 'level', r.level, 'note', r.note, 'at', r.asked_at) order by r.asked_at), '[]')
      from pm_access_requests r where r.project_id = p_project and r.state = 'waiting' and is_member(r.user_id) and not pmx_has_level(p_project, r.user_id, r.level)) else '[]' end);
end;
$$;

/** Someone left the team or their account is deleted: what they were waiting for closes. */
create or replace function public.pm_access_person_left()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if tg_table_name = 'profiles' then delete from pm_access_requests where user_id = new.id;
  else update pm_access_requests set state = 'closed', decided_at = now() where user_id = new.user_id and state = 'waiting'; end if;
  return new;
end;
$$;
drop trigger if exists pm_access_person_left on public.profile_roles;
create trigger pm_access_person_left after insert on public.profile_roles for each row when (new.role in ('alumni', 'guest')) execute function public.pm_access_person_left();
drop trigger if exists pm_access_person_deleted on public.profiles;
create trigger pm_access_person_deleted after update of deleted_at on public.profiles for each row when (new.deleted_at is not null and old.deleted_at is null) execute function public.pm_access_person_left();

-- ---- Inbox ------------------------------------------------------------------------------------------
create or replace function public.pm_access_inbox()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not exists (select 1 from pm_access_requests where state = 'waiting') or not is_member() then return '[]'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('app', 'projects', 'kind', 'space_access', 'title', pmx_person(r.user_id) || case r.level when 'runs' then ' asks to help run ' else ' asks to work in ' end || p.name,
      'note', case when r.note = '' then 'No reason given.' else r.note end, 'href', 'projects/#/projects/p/' || p.key || '/settings/people', 'count', null, 'due', os_day(r.asked_at), 'urgent', true, 'ask', r.id) order by r.asked_at)
    from pm_access_requests r join pm_projects p on p.id = r.project_id
    where r.state = 'waiting' and p.archived_at is null and is_member(r.user_id) and not pmx_has_level(p.id, r.user_id, r.level) and auth.uid() = any(pmx_ask_whom(p.id))), '[]');
end;
$$;

alter function public.my_inbox() rename to my_inbox_134;
create or replace function public.my_inbox()
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select pm_access_inbox() || my_inbox_134() $$;

alter function public.my_notice_updates() rename to my_notice_updates_158;
create or replace function public.my_notice_updates()
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select my_notice_updates_158() || coalesce((select jsonb_agg(jsonb_build_object('id', 's' || s.id, 'app', 'projects', 'kind', 'space_access', 'title', s.title, 'note', s.body,
      'href', coalesce((select 'projects/#/projects/p/' || p.key from pm_projects p where p.id = s.ref_id), 'projects/'), 'at', s.created_at, 'unread', s.read_at is null))
    from os_notices s where s.user_id = auth.uid() and s.kind = 'space_access'), '[]');
$$;

-- ---- What the website may call ----------------------------------------------------------------------
revoke execute on function public.pmx_level_caps(text), public.pmx_level_name(text), public.pmx_level_of(text, text[]), public.pmx_level_of_move(text), public.pmx_level(uuid, text), public.pmx_level_space(uuid),
  public.pmx_level_config(jsonb), public.pmx_apply_config(uuid, jsonb, text[], boolean, date), public.pmx_apply_config_051(uuid, jsonb, text[], boolean, date), public.pmx_ask_whom(uuid, uuid),
  public.pmx_may_press(uuid, uuid, uuid[]), public.pmx_person(uuid), public.pmx_access_tell(uuid, uuid, text, text), public.pmx_has_level(uuid, uuid, text), public.pm_access_person_left()
  from public, anon, authenticated;
revoke execute on function public.pm_ask_access(text, text, text), public.pm_my_access(uuid), public.pm_answer_access(uuid, boolean), public.pm_space_people(uuid), public.pm_access_inbox(),
  public.my_inbox(), public.my_inbox_134(), public.my_notice_updates(), public.my_notice_updates_158() from public, anon;
grant execute on function public.pm_ask_access(text, text, text), public.pm_my_access(uuid), public.pm_answer_access(uuid, boolean), public.pm_space_people(uuid), public.pm_access_inbox(),
  public.my_inbox(), public.my_inbox_134(), public.my_notice_updates(), public.my_notice_updates_158() to authenticated;

select public.migration_done(159, '159_space_levels.sql');
