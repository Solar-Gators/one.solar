select public.migration_begin(150);

-- 150: a making Space. People ask for a 3D print (or whatever else the Space's lead adds) and its builders make it.
-- !! 150 IS A STAND-IN NUMBER: give it its real one before pushing.
--
-- Each process is a kind of work in one Space. They share one workflow, and each has its own request form. A move marked for
-- the role with the key "builder" can only be made by that process's builders (pm_builders) and by whoever manages the
-- Space's people. A Space without that role works exactly as before.

create table if not exists public.pm_builders (
  type_id    uuid not null references public.pm_types(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  project_id uuid not null references public.pm_projects(id) on delete cascade,
  added_by   uuid references public.profiles(id) on delete set null,
  added_at   timestamptz not null default now(),
  primary key (type_id, user_id)
);
create index if not exists pm_builders_project_idx on public.pm_builders (project_id);
create index if not exists pm_builders_user_idx on public.pm_builders (user_id);
alter table public.pm_builders enable row level security;
revoke all on public.pm_builders from anon, authenticated;
grant select on public.pm_builders to authenticated;
drop policy if exists "project read" on public.pm_builders;
create policy "project read" on public.pm_builders for select to authenticated using (project_id = any((select public.pm_visible())::uuid[]));

/** May the person signed in make a builder's moves for this process? */
create or replace function public.pmx_may_build(p_type uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from pm_builders where type_id = p_type and user_id = auth.uid())
    or coalesce('members' = any(pmx_caps_for((select project_id from pm_types where id = p_type), auth.uid())), false);
$$;

/** Is this kind of work a process: does its workflow have moves only builders make? */
create or replace function public.pmx_is_process(p_type uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from pm_types t join pm_transitions m on m.workflow_id = t.workflow_id
                 join pm_roles r on r.id = any(m.role_ids) and r.key = 'builder' where t.id = p_type);
$$;
revoke execute on function public.pmx_may_build(uuid), public.pmx_is_process(uuid) from public, anon, authenticated;

/** Put someone on a process's list of builders, or take them off. */
create or replace function public.pm_set_builder(p_type uuid, p_user uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  t      pm_types;
  v_name text := (select coalesce(nullif(full_name, ''), email) from profiles where id = p_user);
begin
  select * into t from pm_types where id = p_type;
  if t.id is null then raise exception 'That process doesn''t exist.'; end if;
  perform pmx_need(t.project_id, 'members');
  if not coalesce(p_on, false) then
    delete from pm_builders where type_id = p_type and user_id = p_user;
    if not found then return; end if;
  else
    if not pmx_is_process(p_type) then raise exception '"%" has no moves for builders.', t.name; end if;
    if t.archived_at is not null then raise exception '"%" is archived.', t.name; end if;
    if v_name is null or not is_member(p_user) then raise exception 'Only people on the team can be builders.'; end if;
    if not (pmx_caps_for(t.project_id, p_user) @> array['view', 'transition']) then
      raise exception '% can''t move requests in this Space yet. Add them under People and roles first.', v_name;
    end if;
    insert into pm_builders (type_id, user_id, project_id, added_by) values (p_type, p_user, t.project_id, auth.uid()) on conflict do nothing;
    if not found then return; end if;
  end if;
  perform pmx_log(t.project_id, null, 'members', coalesce(v_name, 'Someone') || case when p_on then ' is now a builder for "' else ' is no longer a builder for "' end || t.name || '"',
    jsonb_build_object('user', p_user, 'type', p_type, 'builder', coalesce(p_on, false)));
end;
$$;

/**
 * Add a process: the same workflow as an existing one, and a copy of its request form to change afterwards. Nobody builds it
 * until someone is put on its list. p: { name, icon, color, copy_from }
 */
create or replace function public.pm_add_process(p_project uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o pm_types;
  v pm_types;
begin
  perform pmx_need(p_project, 'configure');
  select * into o from pm_types where id = pmx_uuid(p ->> 'copy_from') and project_id = p_project and archived_at is null;
  if o.id is null or not pmx_is_process(o.id) then raise exception 'Pick one of this Space''s processes to copy the form from.'; end if;
  if trim(coalesce(p ->> 'name', '')) = '' then raise exception 'Give the process a name.'; end if;
  if exists (select 1 from pm_types where project_id = p_project and archived_at is null and lower(trim(name)) = lower(trim(p ->> 'name'))) then
    raise exception 'This Space already has "%".', trim(p ->> 'name') using errcode = 'OS412';
  end if;
  insert into pm_types (project_id, name, icon, color, level, workflow_id, defaults, sort)
  values (p_project, trim(p ->> 'name'), trim(coalesce(p ->> 'icon', '')), coalesce(nullif(p ->> 'color', ''), o.color), o.level, o.workflow_id, o.defaults,
    (select max(sort) + 10 from pm_types where project_id = p_project))
  returning * into v;
  update pm_fields set type_ids = type_ids || v.id where project_id = p_project and o.id = any(type_ids);
  insert into pm_layouts (project_id, type_id, kind, transition_id, sections, updated_by)
  select project_id, v.id, kind, transition_id, sections, auth.uid() from pm_layouts where project_id = p_project and type_id = o.id;
  perform pmx_log(p_project, null, 'config', 'Added the process "' || v.name || '"', jsonb_build_object('type', v.id, 'copy_from', o.id));
  return to_jsonb(v);
end;
$$;
revoke execute on function public.pm_set_builder(uuid, uuid, boolean), public.pm_add_process(uuid, jsonb) from public, anon;
grant execute on function public.pm_set_builder(uuid, uuid, boolean), public.pm_add_process(uuid, jsonb) to authenticated;

/** A new request tells that process's builders; with nobody on the list yet, the Space's lead. */
create or replace function public.pmx_tell_builders()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_to uuid[];
begin
  if not pmx_is_process(new.type_id) then return null; end if;
  select array_agg(user_id) into v_to from pm_builders where type_id = new.type_id;
  if v_to is null then v_to := array(select lead_id from pm_projects where id = new.project_id and lead_id is not null); end if;
  perform pmx_notify(v_to, 'review', new.id, 'New request: ' || new.title,
    coalesce(my_display_name(), 'Someone') || ' asked for ' || new.key || ' (' || (select name from pm_types where id = new.type_id) || ')'
    || coalesce(', needed by ' || to_char(new.due_date, 'FMMon FMDD'), '') || '.');
  return null;
end;
$$;
revoke execute on function public.pmx_tell_builders() from public, anon, authenticated;
drop trigger if exists pm_items_tell_builders on public.pm_items;
create trigger pm_items_tell_builders after insert on public.pm_items for each row execute function public.pmx_tell_builders();
drop trigger if exists pm_items_tell_builders_kind on public.pm_items;
create trigger pm_items_tell_builders_kind after update of type_id on public.pm_items
  for each row when (old.type_id is distinct from new.type_id and new.category <> 'done') execute function public.pmx_tell_builders();

-- 051's; a builder's move asks for that process's list instead of a role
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
  v_build  uuid;      -- 150: the "Builder" role, when this move is a builder's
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
  select id into v_build from pm_roles where id = any(t.role_ids) and key = 'builder';
  if cardinality(t.role_ids) > 0 and not has_permission('projects.manage') and not (v_build is not null and pmx_may_build(v_type.id)) and not exists (
      select 1 from pm_members m where m.project_id = o.project_id and m.user_id = auth.uid() and m.role_id = any(array_remove(t.role_ids, v_build))
      union all select 1 from pm_projects pp where pp.id = o.project_id and pp.visibility = 'team' and pp.team_role_id = any(array_remove(t.role_ids, v_build))) then
    if v_build is not null then
      raise exception 'Only a builder for "%" can make the move "%". The Space''s lead keeps that list.', v_type.name, t.name using errcode = '42501';
    end if;
    raise exception 'Only % can make the move "%".', (select string_agg(name, ' or ') from pm_roles where id = any(t.role_ids)), t.name using errcode = '42501';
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
      select coalesce(array_agg(distinct u), '{}') into v_who from (
        select m.user_id as u from pm_members m join pm_roles r on r.id = m.role_id where m.project_id = o.project_id and 'approve' = any(r.caps)
        union select lead_id from pm_projects where id = o.project_id) x
      where u is not null and not (t.no_self_approval and u = o.owner_id);
      perform pmx_notify(v_who, 'review', p_id, 'Needs your approval: ' || o.title,
        coalesce(my_display_name(), 'Someone') || ' asked to move ' || o.key || ' with "' || t.name || '". It needs an approval.');
      return jsonb_build_object('pending', true, 'approval_id', v_appr, 'item', to_jsonb(o));
    end if;
  end if;
  return to_jsonb(pmx_set_status(p_id, t, p ->> 'comment', case when t.require_approval then 'approved' else 'transition' end));
end;
$$;

-- 051's; the notice says what the comment said
create or replace function public.pmx_set_status(p_item uuid, p_tr pm_transitions, p_comment text, p_how text)
returns pm_items language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o       pm_items;
  n       pm_items;
  v_from  pm_statuses;
  v_to    pm_statuses;
  v_event bigint;
  r       record;
  v_quiet text := coalesce(current_setting('pm.quiet', true), '');
begin
  select * into o from pm_items where id = p_item for update;
  select * into v_from from pm_statuses where id = o.status_id;
  select * into v_to from pm_statuses where id = p_tr.to_status;
  update pm_items set status_id = v_to.id, category = v_to.category, version = version + 1, updated_at = now(),
    completed_at = case when v_to.category = 'done' then coalesce(completed_at, now()) else null end,
    actual_start = case when v_to.category <> 'todo' then coalesce(actual_start, os_today()) else actual_start end,
    progress = case when v_to.category = 'done' then 100 else progress end,
    accepted_at = case when v_to.category = 'done' then accepted_at else null end,
    accepted_by = case when v_to.category = 'done' then accepted_by else null end
  where id = p_item returning * into n;
  if p_how <> 'approval' then
    update pm_approvals set status = 'cancelled', note = 'The item moved to "' || v_to.name || '" another way.', decided_at = now() where item_id = p_item and status = 'pending';
  end if;
  if trim(coalesce(p_comment, '')) <> '' then
    insert into pm_comments (item_id, project_id, author_id, body) values (p_item, o.project_id, auth.uid(), left(trim(p_comment), 10000));
  end if;
  v_event := pmx_log(o.project_id, p_item, 'status', '"' || v_from.name || '" → "' || v_to.name || '"',
    jsonb_build_object('from', v_from.id, 'to', v_to.id, 'from_name', v_from.name, 'to_name', v_to.name, 'transition', p_tr.name, 'how', p_how, 'comment', coalesce(p_comment, '')));
  perform pmx_notify(pmx_audience(p_item), 'status', p_item, '"' || v_to.name || '": ' || n.title,
    coalesce(my_display_name(), 'A rule') || ' moved ' || n.key || ' from "' || v_from.name || '" to "' || v_to.name || '".'
      || case when trim(coalesce(p_comment, '')) <> '' then ' "' || left(trim(p_comment), 500) || '"' else '' end);   -- 150: the reason, or where it is
  if jsonb_array_length(p_tr.actions) > 0 then
    -- 150: "whoever makes this move owns it" isn't worth a second notice on top of the one above
    if p_tr.actions = '[{"type": "assign", "user": "actor"}]'::jsonb then perform set_config('pm.quiet', '1', true); end if;
    perform pmx_run_actions(p_item, p_tr.actions, 'transition');
    perform set_config('pm.quiet', v_quiet, true);
  end if;
  perform pmx_fire('status', p_item, jsonb_build_object('from', v_from.id, 'to', v_to.id, 'event', v_event));
  if v_to.category = 'done' and v_from.category <> 'done' then
    if (select is_milestone from pm_types where id = n.type_id) then perform pmx_fire('milestone', p_item, jsonb_build_object('event', v_event)); end if;
    -- what was waiting on this
    for r in select i.* from pm_deps d join pm_items i on i.id = d.to_item where d.from_item = p_item and i.archived_at is null and i.category <> 'done' loop
      if not exists (select 1 from pm_deps d2 join pm_items x on x.id = d2.from_item where d2.to_item = r.id and x.category <> 'done' and x.archived_at is null) then
        perform pmx_notify(array[r.owner_id], 'dependency', r.id, 'Ready to start: ' || r.title, n.key || ' "' || n.title || '" is done, so nothing is holding up ' || r.key || ' any more.');
        perform pmx_fire('dependency_done', r.id, jsonb_build_object('event', v_event));
      end if;
    end loop;
  end if;
  select * into n from pm_items where id = p_item;
  return n;
end;
$$;

-- 063's; a making Space doesn't get the team's kinds of work
create or replace function public.pmx_kind_into(p_project uuid, k pm_kinds)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_wf uuid;
begin
  if exists (select 1 from pm_types where project_id = p_project and kind_id = k.id) then return; end if;
  if exists (select 1 from pm_roles where project_id = p_project and key = 'builder') then return; end if;   -- 150: a making Space's kinds are its processes
  perform set_config('pm.kind_sync', 'on', true);
  update pm_types set kind_id = k.id, icon = k.icon, color = k.color
  where id = (select id from pm_types where project_id = p_project and archived_at is null and lower(trim(name)) = lower(trim(k.name)) limit 1);
  if not found then
    v_wf := pmx_main_workflow(p_project);
    if v_wf is not null then
      insert into pm_types (project_id, name, icon, color, description, level, workflow_id, is_milestone, sort, kind_id)
      values (p_project, k.name, k.icon, k.color, k.description, k.level, v_wf, k.is_milestone,
              (select coalesce(max(sort), 0) + 10 from pm_types where project_id = p_project), k.id);
    end if;
  end if;
  perform set_config('pm.kind_sync', 'off', true);
end;
$$;

-- 098's; the "Builder" role holds the builder moves, so it stays
create or replace function public.pm_delete_role(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare o pm_roles;
begin
  select * into o from pm_roles where id = p_id;
  if o.id is null then return; end if;
  perform pmx_need(o.project_id, 'members');
  if not (pmx_role_gives(o.caps) <@ pmx_caps_for(o.project_id, auth.uid())) then raise exception 'You can''t delete a role that can do more than yours.' using errcode = '42501'; end if;
  if o.key = 'builder' then raise exception 'The builder moves need this role. The list of builders is under Processes and builders.'; end if;   -- 150
  if exists (select 1 from pm_members where role_id = p_id) then raise exception 'People still have the role "%". Give them another role first.', o.name; end if;
  update pm_transitions set role_ids = array_remove(role_ids, p_id) where project_id = o.project_id and p_id = any(role_ids);
  delete from pm_roles where id = p_id;
  perform pmx_log(o.project_id, null, 'config', 'Deleted the role "' || o.name || '"', '{}');
end;
$$;

-- ---- "Making": the starting point in New space ------------------------------------------------------
insert into public.pm_templates (name, description, config)
select 'Making (3D prints)', 'People ask for a 3D print and the builders you pick make it: Requested → Reviewing → In progress → Ready to pickup → Done. You can add other processes, like waterjet or machining, afterwards.',
  jsonb_build_object('format', 1, 'visibility', 'team', 'team_role', r.requester,
    'settings', jsonb_build_object('working_days', jsonb_build_array(1, 2, 3, 4, 5), 'holidays', '[]'::jsonb, 'sprints', false, 'sprint_days', 14),
    'roles', jsonb_build_array(
      jsonb_build_object('id', r.admin, 'key', 'admin', 'name', 'Project Administrator', 'sort', 1, 'caps', to_jsonb(public.pmx_all_caps())),
      jsonb_build_object('id', r.requester, 'key', 'requester', 'name', 'Requester', 'sort', 2, 'caps', '["view", "comment", "create", "transition"]'::jsonb),
      jsonb_build_object('id', r.builder, 'key', 'builder', 'name', 'Builder', 'sort', 3, 'caps', '["view", "comment", "create", "transition"]'::jsonb)),
    'workflows', jsonb_build_array(jsonb_build_object('id', r.wf, 'name', 'Making', 'description', 'Shared by every process in this Space.',
      'statuses', (select jsonb_agg(jsonb_build_object('id', r.st[s.n], 'name', s.name, 'category', s.cat, 'color', s.color, 'sort', s.n * 10, 'x', 40 + (s.n - 1) * 190, 'y', 70) order by s.n)
        from (values (1, 'Requested', 'todo', 'gray'), (2, 'Reviewing', 'todo', 'amber'), (3, 'In progress', 'doing', 'blue'), (4, 'Ready to pickup', 'doing', 'purple'),
                     (5, 'Done', 'done', 'green'), (6, 'Not made', 'done', 'gray')) s(n, name, cat, color)),
      'transitions', (select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'name', m.name, 'from_status', r.st[m.a], 'to_status', r.st[m.b], 'description', m.about, 'sort', m.n * 10,
          'role_ids', case when m.builder then jsonb_build_array(r.builder) else '[]'::jsonb end, 'require_comment', m.why, 'require_fields', m.needs::jsonb,
          'actions', case when m.owns then '[{"type": "assign", "user": "actor"}]'::jsonb else '[]'::jsonb end, 'conditions', m.cond::jsonb) order by m.n)
        from (values
          (1, 'Review', 1, 2, 'You check that it can be made from this file by that date.', true, false, '[]', true, null),
          (2, 'Start', 2, 3, '', true, false, '[]', true, null),
          (3, 'Ready to pickup', 3, 4, 'Say in the comment where it is. The requester gets it in their Inbox.', true, true, '["cf.good_pieces"]', false, null),
          (4, 'Try again', 3, 2, 'Say what went wrong.', true, true, '[]', false, null),
          (5, 'Got it', 4, 5, 'For the requester, or the builder who made it.', false, false, '[]', false, r.either),
          (6, 'Doesn''t fit', 4, 2, 'For the requester, or the builder who made it. Say what is wrong.', false, true, '[]', false, r.either),
          (7, 'Can''t make it', 1, 6, 'Say why. The requester gets it in their Inbox.', true, true, '[]', false, null),
          (8, 'Can''t make it', 2, 6, 'Say why. The requester gets it in their Inbox.', true, true, '[]', false, null),
          (9, 'Can''t make it', 3, 6, 'Say why. The requester gets it in their Inbox.', true, true, '[]', false, null),
          (10, 'Withdraw', 1, 6, 'For the requester, before a builder looks at it.', false, false, '[]', false, r.mine)
        ) m(n, name, a, b, about, builder, why, needs, owns, cond)))),
    'types', jsonb_build_array(jsonb_build_object('id', r.print, 'name', '3D print', 'icon', '▦', 'color', 'blue', 'level', 1, 'workflow_id', r.wf, 'sort', 10)),
    'fields', '[{"id": "00000000-0000-4000-8000-000000000001", "key": "how_many", "name": "How many", "type": "integer", "default_value": 1, "validation": {"min": 1}, "sort": 10},
      {"id": "00000000-0000-4000-8000-000000000002", "key": "material", "name": "Material", "type": "text", "sort": 20},
      {"id": "00000000-0000-4000-8000-000000000003", "key": "color", "name": "Color", "type": "text", "sort": 30},
      {"id": "00000000-0000-4000-8000-000000000004", "key": "file_version", "name": "File version", "type": "text", "sort": 40},
      {"id": "00000000-0000-4000-8000-000000000005", "key": "file_link", "name": "Link to the file", "type": "url", "sort": 50},
      {"id": "00000000-0000-4000-8000-000000000006", "key": "good_pieces", "name": "Good pieces", "type": "integer", "validation": {"min": 0}, "sort": 60}]'::jsonb,
    'layouts', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'type_id', r.print, 'kind', 'create', 'sections',
      '[{"title": "", "fields": [{"key": "cf.how_many", "required": true}, {"key": "due_date", "required": true}, {"key": "cf.material", "required": true}, {"key": "cf.color"},
         {"key": "cf.file_version"}, {"key": "cf.file_link"}, {"key": "description"}]}]'::jsonb)),
    'views', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'kind', 'board', 'name', 'Requests', 'is_default', true, 'config', jsonb_build_object(
      'columns', jsonb_build_array(jsonb_build_object('name', 'Requested', 'status_ids', jsonb_build_array(r.st[1])), jsonb_build_object('name', 'Reviewing', 'status_ids', jsonb_build_array(r.st[2])),
        jsonb_build_object('name', 'In progress', 'status_ids', jsonb_build_array(r.st[3])), jsonb_build_object('name', 'Ready to pickup', 'status_ids', jsonb_build_array(r.st[4])),
        jsonb_build_object('name', 'Done', 'status_ids', jsonb_build_array(r.st[5], r.st[6]))),
      'card_fields', '["cf.how_many", "cf.material"]'::jsonb, 'hide_parent', true))),
    'automations', '[]'::jsonb, 'items', '[]'::jsonb, 'deps', '[]'::jsonb)
from (select gen_random_uuid() as admin, gen_random_uuid() as requester, gen_random_uuid() as builder, gen_random_uuid() as wf, gen_random_uuid() as print,
        array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()] as st,
        '{"f": "reporter", "op": "eq", "v": "me"}' as mine, '{"any": [{"f": "reporter", "op": "eq", "v": "me"}, {"f": "owner", "op": "eq", "v": "me"}]}' as either) r
where not exists (select 1 from public.pm_templates where lower(trim(name)) = 'making (3d prints)' and archived_at is null);

-- ---- 3D files can be attached ------------------------------------------------------------------------
do $storage$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  update storage.buckets set allowed_mime_types = array(select distinct x from unnest(allowed_mime_types || array['model/stl', 'model/step', 'model/3mf']) x)
  where id = 'attachments' and allowed_mime_types is not null;
end;
$storage$;

select public.migration_done(150, '150_making_space.sql');
