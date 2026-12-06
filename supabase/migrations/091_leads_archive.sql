select public.migration_begin(91);

-- =============================================================================
-- 091: leads can archive work items in their own Spaces
-- =============================================================================
--
--   Archiving (and restoring) an item needed "Archive and delete items" (the "delete" ability), which the
--   Contributors of a subsystem's Space don't have. Now archiving is its own ability, "archive":
--     * everyone with "Archive and delete items" still archives, as before;
--     * a Space's leads archive and restore there, without being able to delete for good:
--         - the Space's lead (its project manager, pm_projects.lead_id);
--         - a Subsystem Lead who is in the Space's subsystem (Admin → Divisions & people);
--         - a Chief Engineer who is in the Space's division.
--   "archive" isn't a tick box in a Space's roles: it comes with "delete" or with being a lead.
-- =============================================================================

create or replace function public.pmx_all_caps()
returns text[] language sql immutable set search_path = public, pg_temp
as $$ select array['view', 'create', 'edit', 'assign', 'transition', 'approve', 'comment', 'delete', 'plan', 'boards',
                   'configure', 'workflows', 'automations', 'members', 'archive']; $$;

/** Does p_user lead this Space: its lead, a Subsystem Lead in its subsystem, or a Chief Engineer in its division? */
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
      or (coalesce(p.division_id, s.division_id) is not null
          and exists (select 1 from profile_roles r where r.user_id = p_user and r.role = eval_seed_key('ce'))
          and exists (select 1 from person_org po where po.user_id = p_user and po.division_id = coalesce(p.division_id, s.division_id)))));
$$;

/** 072's abilities, plus "archive" for whoever can delete or leads the Space (and can see it). */
create or replace function public.pmx_caps_for(p_project uuid, p_user uuid)
returns text[] language sql stable security definer set search_path = public, pg_temp
as $$
  with base as (
    select case
      when p_user is null or not is_member(p_user) then '{}'::text[]
      when pmx_has(p_user, 'projects.manage') then pmx_all_caps()
      when not (pmx_has(p_user, 'projects.view') or pmx_has(p_user, 'projects.create')) then '{}'::text[]
      else coalesce((select array_agg(distinct c) from (
          select unnest(r.caps) as c from pm_members m join pm_roles r on r.id = m.role_id
          where m.project_id = p_project and m.user_id = p_user
          union
          select unnest(r.caps) from pm_projects p join pm_roles r on r.id = p.team_role_id
          where p.id = p_project and p.visibility = 'team'
          union
          select 'view' from pm_projects p where p.id = p_project and p.visibility = 'team'
          union
          select unnest(r.caps) from pm_projects p join pm_roles r on r.project_id = p.id and r.key = 'contributor'
          where p.id = p_project and p.subsystem_id is not null
            and exists (select 1 from person_org po where po.user_id = p_user and po.subsystem_id = p.subsystem_id)
          union
          select 'view' from pm_projects p where p.id = p_project and p.subsystem_id is not null
            and exists (select 1 from person_org po where po.user_id = p_user and po.subsystem_id = p.subsystem_id)
        ) x where c = any(pmx_all_caps())), '{}'::text[])
    end as caps)
  select case
    when 'view' = any(b.caps) and not ('archive' = any(b.caps))
         and ('delete' = any(b.caps) or pmx_leads_space(p_project, p_user)) then b.caps || 'archive'::text
    else b.caps end
  from base b;
$$;

-- 073's version, with "archive" (refused with the same name: a lead gets it without the role)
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
        when 'automations' then 'Automation rules' when 'members' then 'Members and roles' else p_cap end
      using errcode = '42501';
  end if;
end;
$$;

/** 051's, needing "archive" instead of "delete". Archive (or restore) an item and everything under it. Nothing is deleted. */
create or replace function public.pm_archive_item(p_id uuid, p_archived boolean)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare o pm_items; v_n int;
begin
  select * into o from pm_items where id = p_id for update;
  if o.id is null then raise exception 'That item doesn''t exist.'; end if;
  perform pmx_need(o.project_id, 'archive');
  with recursive tree as (select id from pm_items where id = p_id union all select i.id from pm_items i join tree t on i.parent_id = t.id)
  update pm_items set archived_at = case when p_archived then coalesce(archived_at, now()) end, version = version + 1, updated_at = now()
  where id in (select id from tree) and (archived_at is null) = p_archived;
  get diagnostics v_n = row_count;
  if p_archived then update pm_approvals set status = 'cancelled', note = 'The item was archived.', decided_at = now() where item_id = p_id and status = 'pending'; end if;
  perform pmx_log(o.project_id, p_id, 'archived', case when p_archived then 'Archived ' else 'Restored ' end || o.key || case when v_n > 1 then ' and ' || (v_n - 1) || ' under it' else '' end, '{}');
end;
$$;

revoke execute on function public.pmx_leads_space(uuid, uuid) from public, anon, authenticated;

select public.migration_done(91, '091_leads_archive.sql');
