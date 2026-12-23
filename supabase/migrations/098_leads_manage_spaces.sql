select public.migration_begin(98);

-- =============================================================================
-- 098: leads and Chief Engineers manage their own Spaces (docs/specs/2026-12-leads-manage-spaces.md)
-- =============================================================================
--
--   * Whoever leads a Space (091's pmx_leads_space: its project manager, a Subsystem Lead in its subsystem, a Chief
--     Engineer in its division) can do everything there except delete for good and "space".
--   * "space" is new: move the Space to another subsystem, hide it, archive it. Like "archive" it isn't a tick box: it
--     comes with a role that has both "Space settings" and "Archive and delete items", so a lead can't hand it out.
--     A role that has the first without the second could do this until now, and is given "space" to keep it.
--   * Choosing the project manager needs "Members and roles". Importing a set-up can't bring in roles that do more than
--     the importer could do on the People & roles page.
--   * A lead can add the first person to a Space nobody was added to (the subsystems' Spaces start like that).
--   * Subsystem Leads and Chief Engineers can't put themselves in a new division or subsystem, directly or by an eval.
-- =============================================================================

create or replace function public.pmx_all_caps()
returns text[] language sql immutable set search_path = public, pg_temp
as $$ select array['view', 'create', 'edit', 'assign', 'transition', 'approve', 'comment', 'delete', 'plan', 'boards',
                   'configure', 'workflows', 'automations', 'members', 'archive', 'space']; $$;

/** What leading a Space lets you do there. */
create or replace function public.pmx_lead_caps()
returns text[] language sql immutable set search_path = public, pg_temp
as $$ select array(select c from unnest(pmx_all_caps()) c where c not in ('delete', 'space')); $$;

/** The abilities in a role kept as json (to_jsonb of a pm_roles row). */
create or replace function public.pmx_role_caps_in(p_role jsonb)
returns text[] language sql immutable set search_path = public, pg_temp
as $$ select array(select jsonb_array_elements_text(coalesce(p_role -> 'caps', '[]'))); $$;

/** What a role's abilities add up to: some come with others. Compare this, not the list, with what the person giving it can do. */
create or replace function public.pmx_role_gives(p_caps text[])
returns text[] language sql immutable set search_path = public, pg_temp
as $$
  select p_caps || case when 'delete' = any(p_caps) then array['archive'] else '{}'::text[] end
                || case when 'delete' = any(p_caps) and 'configure' = any(p_caps) then array['space'] else '{}'::text[] end;
$$;

/** 091's, by the division the subsystem is in now (a subsystem can move to another one). */
create or replace function public.pmx_leads_space(p_project uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select p_user is not null and exists (
    select 1 from pm_projects p
    left join org_subsystems s on s.id = p.subsystem_id
    where p.id = p_project and (
      p.lead_id = p_user
      or (p.subsystem_id is not null
          and exists (select 1 from profile_roles r where r.user_id = p_user and r.role = eval_seed_key('subsystem_lead'))
          and exists (select 1 from person_org po where po.user_id = p_user and po.subsystem_id = p.subsystem_id))
      or (coalesce(s.division_id, p.division_id) is not null
          and exists (select 1 from profile_roles r where r.user_id = p_user and r.role = eval_seed_key('ce'))
          and exists (select 1 from person_org po where po.user_id = p_user and po.division_id = coalesce(s.division_id, p.division_id)))));
$$;

update public.pm_roles set caps = caps || 'space'::text
where 'configure' = any(caps) and not ('delete' = any(caps)) and not ('space' = any(caps));
-- the same for the roles kept in templates
update public.pm_templates t set config = jsonb_set(t.config, '{roles}', (
    select jsonb_agg(case when r -> 'caps' ? 'configure' and not (r -> 'caps' ? 'delete') and not (r -> 'caps' ? 'space')
      then jsonb_set(r, '{caps}', (r -> 'caps') || '["space"]') else r end order by n)
    from jsonb_array_elements(t.config -> 'roles') with ordinality x(r, n)))
where jsonb_typeof(t.config -> 'roles') = 'array' and exists (
  select 1 from jsonb_array_elements(t.config -> 'roles') r where r -> 'caps' ? 'configure' and not (r -> 'caps' ? 'delete'));

/**
 * 091's, with everything a Space's leads can do, and "space". What comes with other abilities is worked out for each role
 * by itself: two harmless roles, or a role and leading the Space, don't add up to "space".
 */
create or replace function public.pmx_caps_for(p_project uuid, p_user uuid)
returns text[] language sql stable security definer set search_path = public, pg_temp
as $$
  with base as (
    select case
      when p_user is null or not is_member(p_user) then '{}'::text[]
      when pmx_has(p_user, 'projects.manage') then pmx_all_caps()
      when not (pmx_has(p_user, 'projects.view') or pmx_has(p_user, 'projects.create')) then '{}'::text[]
      else coalesce((select array_agg(distinct c) from (
          select unnest(pmx_role_gives(r.caps)) as c from pm_members m join pm_roles r on r.id = m.role_id
          where m.project_id = p_project and m.user_id = p_user
          union
          select unnest(pmx_role_gives(r.caps)) from pm_projects p join pm_roles r on r.id = p.team_role_id
          where p.id = p_project and p.visibility = 'team'
          union
          select 'view' from pm_projects p where p.id = p_project and p.visibility = 'team'
          union
          select unnest(pmx_role_gives(r.caps)) from pm_projects p join pm_roles r on r.project_id = p.id and r.key = 'contributor'
          where p.id = p_project and p.subsystem_id is not null
            and exists (select 1 from person_org po where po.user_id = p_user and po.subsystem_id = p.subsystem_id)
          union
          select 'view' from pm_projects p where p.id = p_project and p.subsystem_id is not null
            and exists (select 1 from person_org po where po.user_id = p_user and po.subsystem_id = p.subsystem_id)
        ) x where c = any(pmx_all_caps())), '{}'::text[])
    end as caps)
  select case
    when not ('view' = any(b.caps)) then b.caps
    else array(select distinct c from unnest(b.caps || case when pmx_leads_space(p_project, p_user) then pmx_lead_caps() else '{}'::text[] end) c)
    end
  from base b;
$$;

-- 091's, naming "space"
create or replace function public.pmx_need(p_project uuid, p_cap text)
returns void language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_caps text[];
begin
  perform pmx_open();
  v_caps := pmx_caps_for(p_project, auth.uid());
  if not ('view' = any(v_caps)) then raise exception 'That project doesn''t exist, or you can''t see it.' using errcode = '42501'; end if;
  if not (p_cap = any(v_caps)) then
    raise exception 'Your role in this project can''t do this (it needs "%").',
      case p_cap when 'create' then 'Create items' when 'edit' then 'Edit items' when 'assign' then 'Assign people'
        when 'transition' then 'Move items between statuses' when 'approve' then 'Approve' when 'comment' then 'Comment'
        when 'delete' then 'Archive and delete items' when 'archive' then 'Archive and delete items'
        when 'plan' then 'Plan and schedule' when 'boards' then 'Shared boards and views'
        when 'configure' then 'Project settings, types and fields' when 'workflows' then 'Workflows'
        when 'automations' then 'Automation rules' when 'members' then 'Members and roles'
        when 'space' then 'Move, hide or archive the Space' else p_cap end
      using errcode = '42501';
  end if;
end;
$$;

/** 051's; moving, hiding and archiving need "space", and choosing the project manager needs "members". */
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
      || case when pmx_bool(p, 'include_items', true) then array['items'] else '{}'::text[] end, false, coalesce(nullif(p ->> 'start_date', '')::date, current_date));
    if not exists (select 1 from pm_types where project_id = o.id) then raise exception 'That configuration has no work-item types.'; end if;
    select id into v_role from pm_roles where project_id = o.id order by (key = 'admin') desc, cardinality(caps) desc limit 1;
    if v_role is null or not (select caps @> array['members', 'configure'] from pm_roles where id = v_role) then
      insert into pm_roles (project_id, key, name, caps, sort) values (o.id, 'admin', 'Project Administrator', pmx_all_caps(), 1)
      on conflict (project_id, key) do update set caps = pmx_all_caps() returning id into v_role;
    end if;
    update pm_roles set caps = caps || 'space'::text where id = v_role and not ('space' = any(caps));   -- 098: whoever makes a Space can archive it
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
    if not exists (select 1 from pm_roles where id = v.team_role_id and project_id = o.id) then raise exception 'That role isn''t one of this project''s roles.'; end if;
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

-- 051's; only refuses when this change takes away the last person who manages members
create or replace function public.pm_save_role(p_project uuid, p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_caps text[] := array(select x from unnest(pmx_texts(p -> 'caps')) x where x = any(pmx_all_caps()));
  v_mine text[];
  o      pm_roles;
  v      pm_roles;
  v_had  boolean := exists (select 1 from pm_members m join pm_roles r on r.id = m.role_id where m.project_id = p_project and r.caps @> array['members']);
begin
  perform pmx_need(p_project, 'members');
  v_mine := pmx_caps_for(p_project, auth.uid());
  if not ('view' = any(v_caps)) then v_caps := v_caps || 'view'::text; end if;
  if not (pmx_role_gives(v_caps) <@ v_mine) then raise exception 'You can''t give a role something your own role can''t do.' using errcode = '42501'; end if;
  if trim(coalesce(p ->> 'name', '')) = '' then raise exception 'Give the role a name.'; end if;
  if p_id is null then
    insert into pm_roles (project_id, key, name, caps, sort)
    values (p_project, coalesce(nullif(p ->> 'key', ''), 'r' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10)), trim(p ->> 'name'), v_caps, coalesce((p ->> 'sort')::int, 100))
    returning * into v;
  else
    select * into o from pm_roles where id = p_id and project_id = p_project for update;
    if o.id is null then raise exception 'That role doesn''t exist.'; end if;
    if not (pmx_role_gives(o.caps) <@ v_mine) then raise exception 'You can''t change a role that can do more than yours.' using errcode = '42501'; end if;
    -- 098: "archive" and "space" have no tick box; they go when what they came with is unticked
    if 'delete' = any(o.caps) and not ('delete' = any(v_caps)) then v_caps := array_remove(array_remove(v_caps, 'archive'), 'space'); end if;
    if not ('configure' = any(v_caps)) then v_caps := array_remove(v_caps, 'space'); end if;
    update pm_roles set name = trim(p ->> 'name'), caps = v_caps, sort = coalesce((p ->> 'sort')::int, sort) where id = p_id returning * into v;
    if v_had and not exists (select 1 from pm_members m join pm_roles r on r.id = m.role_id where m.project_id = p_project and r.caps @> array['members']) then
      raise exception 'Someone in the project has to be able to manage members. Keep "Members and roles" on a role somebody has.';
    end if;
  end if;
  perform pmx_log(p_project, null, 'config', 'Saved the role "' || v.name || '"', jsonb_build_object('caps', v.caps));
  return to_jsonb(v);
end;
$$;

create or replace function public.pm_set_member(p_project uuid, p_user uuid, p_role uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_mine text[];
  v_old  pm_roles;
  v_new  pm_roles;
  v_name text := (select coalesce(nullif(full_name, ''), email) from profiles where id = p_user);
  v_had  boolean := exists (select 1 from pm_members m join pm_roles r on r.id = m.role_id where m.project_id = p_project and r.caps @> array['members']);
begin
  perform pmx_need(p_project, 'members');
  v_mine := pmx_caps_for(p_project, auth.uid());
  select r.* into v_old from pm_members m join pm_roles r on r.id = m.role_id where m.project_id = p_project and m.user_id = p_user;
  if v_old.id is not null and not (pmx_role_gives(v_old.caps) <@ v_mine) then
    raise exception 'You can''t change someone whose role can do more than yours.' using errcode = '42501';
  end if;
  if p_role is null then
    delete from pm_members where project_id = p_project and user_id = p_user;
  else
    select * into v_new from pm_roles where id = p_role and project_id = p_project;
    if v_new.id is null then raise exception 'That role isn''t one of this project''s roles.'; end if;
    if not (pmx_role_gives(v_new.caps) <@ v_mine) then raise exception 'You can''t give someone a role that can do more than yours.' using errcode = '42501'; end if;
    if v_name is null or not is_member(p_user) then raise exception 'Only people on the team can be added to a project.'; end if;
    if not (pmx_has(p_user, 'projects.view') or pmx_has(p_user, 'projects.create') or pmx_has(p_user, 'projects.manage')) then
      raise exception '%''s one.solar role can''t open Projects yet. An Admin has to give it "See projects" first.', v_name;
    end if;
    insert into pm_members (project_id, user_id, role_id, added_by) values (p_project, p_user, p_role, auth.uid())
    on conflict (project_id, user_id) do update set role_id = excluded.role_id;
  end if;
  if v_had and not exists (select 1 from pm_members m join pm_roles r on r.id = m.role_id where m.project_id = p_project and r.caps @> array['members']) then
    raise exception 'Someone in the project has to be able to manage members.';
  end if;
  perform pmx_log(p_project, null, 'members', case when p_role is null then 'Removed ' || coalesce(v_name, 'someone') || ' from the project'
    else coalesce(v_name, 'Someone') || ' is now ' || v_new.name end, jsonb_build_object('user', p_user, 'role', p_role));
end;
$$;

-- 051's, comparing what the role adds up to
create or replace function public.pm_delete_role(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare o pm_roles;
begin
  select * into o from pm_roles where id = p_id;
  if o.id is null then return; end if;
  perform pmx_need(o.project_id, 'members');
  if not (pmx_role_gives(o.caps) <@ pmx_caps_for(o.project_id, auth.uid())) then raise exception 'You can''t delete a role that can do more than yours.' using errcode = '42501'; end if;
  if exists (select 1 from pm_members where role_id = p_id) then raise exception 'People still have the role "%". Give them another role first.', o.name; end if;
  update pm_transitions set role_ids = array_remove(role_ids, p_id) where project_id = o.project_id and p_id = any(role_ids);
  delete from pm_roles where id = p_id;
  perform pmx_log(o.project_id, null, 'config', 'Deleted the role "' || o.name || '"', '{}');
end;
$$;

/** 051's; what comes with an import can't go past what the importer could do by hand. */
create or replace function public.pm_apply_config(p_project uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_config jsonb;
  v_parts  text[] := pmx_texts(p -> 'parts');
  v_out    jsonb;
  v_mine   text[];
  v_old    jsonb;
  v_team   uuid;
  r        record;
begin
  perform pmx_need(p_project, 'configure');
  v_mine := pmx_caps_for(p_project, auth.uid());
  if v_parts && array['workflows', 'types', 'layouts', 'items', 'views', 'automations'] then perform pmx_need(p_project, 'workflows'); end if;
  if 'roles' = any(v_parts) then perform pmx_need(p_project, 'members'); end if;
  if 'automations' = any(v_parts) then perform pmx_need(p_project, 'automations'); end if;
  if exists (select 1 from unnest(v_parts) x where x not in ('roles', 'workflows', 'types', 'fields', 'layouts', 'views', 'automations', 'settings', 'items')) then
    raise exception 'Unknown part of a configuration.';
  end if;
  if coalesce(p ->> 'template_id', '') <> '' then
    select config into v_config from pm_templates where id = pmx_uuid(p ->> 'template_id');
  elsif coalesce(p ->> 'from_project', '') <> '' then
    perform pmx_need(pmx_uuid(p ->> 'from_project'), 'view');
    v_config := pmx_export(pmx_uuid(p ->> 'from_project'), false);
  else
    v_config := p -> 'config';
  end if;
  if v_config is null then raise exception 'Nothing to apply.'; end if;
  select coalesce(jsonb_object_agg(t.id, to_jsonb(t)), '{}') into v_old from pm_roles t where t.project_id = p_project;
  select team_role_id into v_team from pm_projects where id = p_project;
  v_out := pmx_apply_config(p_project, v_config, v_parts, pmx_bool(p, 'dry_run', false), coalesce(nullif(p ->> 'start_date', '')::date, current_date));
  -- 098: roles come along with workflows and more. What the importer couldn't do on the People & roles page doesn't happen here:
  -- refused if they asked for the roles; otherwise the Space keeps its own, and a new role can do no more than they can.
  if not ('roles' = any(v_parts)) then
    select coalesce(jsonb_agg(case when x ->> 'part' = 'roles' and x ->> 'action' = 'update' and exists (
        select 1 from pm_roles t, jsonb_array_elements(coalesce(v_config -> 'roles', '[]')) e
        where t.project_id = p_project and t.key = e ->> 'key' and e ->> 'name' = x ->> 'name'
          and not (('members' = any(v_mine)) and pmx_role_gives(pmx_role_caps_in(v_old -> t.id::text)) <@ v_mine
               and pmx_role_gives(pmx_texts(e -> 'caps')) <@ v_mine))
      then x || '{"action": "same"}' else x end order by n), '[]') into v_out
    from jsonb_array_elements(v_out) with ordinality y(x, n);
  end if;
  for r in select t.id, t.name, t.caps, v_old -> t.id::text as old from pm_roles t where t.project_id = p_project loop
    continue when r.old is not null and r.old ->> 'name' = r.name and pmx_role_caps_in(r.old) <@ r.caps and r.caps <@ pmx_role_caps_in(r.old);
    continue when 'members' = any(v_mine) and pmx_role_gives(r.caps) <@ v_mine and (r.old is null or pmx_role_gives(pmx_role_caps_in(r.old)) <@ v_mine);
    if 'roles' = any(v_parts) then
      raise exception 'You can''t bring in the role "%": it can do more than yours.', r.name using errcode = '42501';
    elsif r.old is null then
      update pm_roles set caps = array(select c from unnest(r.caps) c where c = any(v_mine)
        and (c <> 'delete' or 'space' = any(v_mine) or not ('configure' = any(r.caps)))) where id = r.id;
    else
      update pm_roles set name = r.old ->> 'name', caps = pmx_role_caps_in(r.old), sort = (r.old ->> 'sort')::int where id = r.id;
    end if;
  end loop;
  update pm_projects set team_role_id = v_team where id = p_project and team_role_id is distinct from v_team
    and not ('members' = any(v_mine) and coalesce((select pmx_role_gives(t.caps) <@ v_mine from pm_roles t where t.id = team_role_id), true));
  if not pmx_bool(p, 'dry_run', false) then
    perform pmx_log(p_project, null, 'config', 'Applied a configuration (' || array_to_string(v_parts, ', ') || ')', jsonb_build_object('changes', v_out));
  end if;
  return jsonb_build_object('changes', v_out, 'dry_run', pmx_bool(p, 'dry_run', false));
end;
$$;

/** Someone whose role makes them manage the Spaces of the places they're in (Admins manage every Space already). */
create or replace function public.person_org_needs_other(p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select not pmx_has(p_user, 'projects.manage')
    and exists (select 1 from profile_roles where user_id = p_user and role in (eval_seed_key('subsystem_lead'), eval_seed_key('ce')));
$$;

-- 056's, with the check on leads
create or replace function public.set_person_org(p_user uuid, p_items jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_new jsonb := '[]';
  it jsonb;
  v_sub org_subsystems;
  v_div org_divisions;
  v_main_key text;
  v_bad text;
begin
  if auth.uid() is null then raise exception 'You must be signed in.'; end if;
  if not is_member() then raise exception 'Your account hasn''t been accepted into the team yet.'; end if;
  if not exists (select 1 from profiles where id = p_user) then raise exception 'That person''s account no longer exists.'; end if;
  if jsonb_typeof(coalesce(p_items, '[]')) <> 'array' or jsonb_array_length(coalesce(p_items, '[]')) > 20 then
    raise exception 'Pick up to 20 subsystems.';
  end if;

  -- What they'll be in: {d, s, main}, each checked.
  for it in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    if nullif(it ->> 'subsystem_id', '') is not null then
      select * into v_sub from org_subsystems where id = (it ->> 'subsystem_id')::uuid;
      if v_sub.id is null then raise exception 'That subsystem doesn''t exist any more.'; end if;
      select * into v_div from org_divisions where id = v_sub.division_id;
    else
      v_sub := null;
      select * into v_div from org_divisions where id = nullif(it ->> 'division_id', '')::uuid;
      if v_div.id is null then raise exception 'That division doesn''t exist any more.'; end if;
    end if;
    -- Archived ones can stay where they were, but nobody is newly put in one.
    if (v_div.archived_at is not null or v_sub.archived_at is not null) and not exists (
         select 1 from person_org where user_id = p_user and division_id = v_div.id and subsystem_id is not distinct from v_sub.id) then
      raise exception '% has been archived. Pick another one.', coalesce(v_sub.name, v_div.name);
    end if;
    if not exists (select 1 from jsonb_array_elements(v_new) x where x ->> 'd' = v_div.id::text and (x ->> 's') is not distinct from v_sub.id::text) then
      v_new := v_new || jsonb_build_array(jsonb_build_object('d', v_div.id, 's', v_sub.id, 'main', coalesce((it ->> 'main')::boolean, false)));
    end if;
  end loop;

  -- Every place added or taken away has to be one they may change.
  select coalesce(d.name, '?') into v_bad
  from (
    select (x ->> 'd')::uuid d, nullif(x ->> 's', '')::uuid s from jsonb_array_elements(v_new) x
    except select division_id, subsystem_id from person_org where user_id = p_user
    union
    (select division_id, subsystem_id from person_org where user_id = p_user
     except select (x ->> 'd')::uuid, nullif(x ->> 's', '')::uuid from jsonb_array_elements(v_new) x)
  ) ch left join org_divisions d on d.id = ch.d
  where not person_org_may_edit(p_user, ch.d)
  limit 1;
  if v_bad is not null then
    raise exception 'You can only change subsystems in your own divisions (not %). Ask an Admin.', v_bad;
  end if;

  -- 098: leads manage the Spaces of the places they're in, so they can't put themselves in a new one.
  if p_user = auth.uid() and person_org_needs_other(p_user) then
    select case when s.id is null then d.name else s.name end into v_bad
    from (select (x ->> 'd')::uuid d, nullif(x ->> 's', '')::uuid s from jsonb_array_elements(v_new) x
          ) ch
    join org_divisions d on d.id = ch.d left join org_subsystems s on s.id = ch.s
    where not exists (select 1 from person_org po where po.user_id = p_user
        and ((po.subsystem_id = ch.s and (po.division_id = ch.d or not exists (   -- (for a Chief Engineer it is: they lead by division)
               select 1 from profile_roles where user_id = p_user and role = eval_seed_key('ce')))) or (ch.s is null and po.subsystem_id is null and po.division_id = ch.d)))   -- a subsystem that changed division isn't new
      and not (has_permission('people.subsystems') and exists (select 1 from person_org where user_id = p_user and division_id = ch.d))
    limit 1;
    if v_bad is not null then
      raise exception 'Subsystem Leads and Chief Engineers can''t add themselves to a new place, because they manage its Spaces. Ask an Admin, or a Chief Engineer in that division, to add you to %.', v_bad using errcode = '42501';
    end if;
  end if;

  -- The main one: the one marked main, else the one that was, else the first.
  v_main_key := coalesce(
    (select (x ->> 'd') || '/' || coalesce(x ->> 's', '') from jsonb_array_elements(v_new) x where (x ->> 'main')::boolean limit 1),
    (select division_id::text || '/' || coalesce(subsystem_id::text, '') from person_org p where user_id = p_user and main
       and exists (select 1 from jsonb_array_elements(v_new) x where x ->> 'd' = p.division_id::text and (x ->> 's') is not distinct from p.subsystem_id::text)),
    (select (x ->> 'd') || '/' || coalesce(x ->> 's', '') from jsonb_array_elements(v_new) x limit 1));
  if v_main_key is not null and exists (select 1 from person_org p where user_id = p_user and main
       and p.division_id::text || '/' || coalesce(p.subsystem_id::text, '') <> v_main_key)
     and not person_org_may_edit(p_user, (select division_id from person_org where user_id = p_user and main)) then
    raise exception 'You can only change subsystems in your own divisions. Ask an Admin.';
  end if;

  delete from person_org where user_id = p_user;
  insert into person_org (user_id, division_id, subsystem_id, main, updated_by_name)
  select p_user, (x ->> 'd')::uuid, nullif(x ->> 's', '')::uuid,
         (x ->> 'd') || '/' || coalesce(x ->> 's', '') = v_main_key, coalesce(my_name(), '')
  from jsonb_array_elements(v_new) x;
end;
$$;

-- 057's, never placing leads (an eval's text is something they can write themselves)
create or replace function public.person_org_fill(p_user uuid)
returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare m record;
begin
  if p_user is null or exists (select 1 from person_org where user_id = p_user)
     or not exists (select 1 from profiles where id = p_user) then
    return false;
  end if;
  if person_org_needs_other(p_user) then return false; end if;   -- 098: they manage Spaces there, so someone places them on purpose
  select x.division_id, x.subsystem_id into m
  from evals e, lateral person_org_match(e.division, e.subsystem) x
  where coalesce(e.subject_id, e.member_id) = p_user and x.division_id is not null
  order by (e.subsystem <> '') desc, e.updated_at desc
  limit 1;
  if m.division_id is null then return false; end if;
  insert into person_org (user_id, division_id, subsystem_id, main, updated_by_name)
  values (p_user, m.division_id, m.subsystem_id, true, 'From Solar Evals')
  on conflict do nothing;
  return true;
end;
$$;

revoke execute on function public.pmx_role_gives(text[]) from public, anon, authenticated;
revoke execute on function public.pmx_lead_caps() from public, anon, authenticated;
revoke execute on function public.pmx_role_caps_in(jsonb) from public, anon, authenticated;
revoke execute on function public.person_org_needs_other(uuid) from public, anon, authenticated;

select public.migration_done(98, '098_leads_manage_spaces.sql');
