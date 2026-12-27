select public.migration_begin(134);

-- =============================================================================
-- 134: one place for the team's divisions, subsystems and people
-- =============================================================================
--
--   1. org_choose_leads(): Admin → Divisions & subsystems picks who leads a subsystem in one go. It gives the role and the
--      place through set_user_roles() and set_person_org(), so every rule of those two applies, and it's all or nothing.
-- =============================================================================

/**
 * Who leads this subsystem: exactly these people. set_user_roles and set_person_org
 * decide what the person pressing may do, as always. Someone new gets the Subsystem Lead role and a place in it; someone who
 * stops leading stays in it and keeps the role (they may lead another), as when their "Lead" is switched off.
 */
create or replace function public.org_choose_leads(p_subsystem uuid, p_people uuid[])
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_role  text := eval_seed_key('subsystem_lead');
  v_new   uuid[] := coalesce(p_people, '{}');
  v_items jsonb;
  v_why   text;
  v       uuid;
begin
  perform require_permission('users.manage');
  if v_role is null then raise exception 'There''s no Subsystem Lead role any more. Add it in Admin → Roles & permissions first.'; end if;
  v_why := role_change_problem(v_role);
  if v_why <> '' then raise exception '%', v_why using errcode = '42501'; end if;
  if not exists (select 1 from org_subsystems where id = p_subsystem) then raise exception 'That subsystem doesn''t exist any more.'; end if;

  foreach v in array array(select user_id from person_org where subsystem_id = p_subsystem and leads
                           union select unnest(v_new)) loop
    continue when (v = any(v_new)) = exists (select 1 from person_org where user_id = v and subsystem_id = p_subsystem and leads);
    -- what they're in and lead now, before the role is given (giving it can make them lead the one place they're in)
    select coalesce(jsonb_agg(jsonb_build_object('division_id', division_id, 'subsystem_id', subsystem_id, 'main', main,
             'leads', case when subsystem_id = p_subsystem then v = any(v_new) else leads end)), '[]')
      into v_items from person_org where user_id = v;
    if v = any(v_new) then
      if not is_member(v) then raise exception 'Accept them into the team first.'; end if;
      if not exists (select 1 from jsonb_array_elements(v_items) x where x ->> 'subsystem_id' = p_subsystem::text) then
        v_items := v_items || jsonb_build_array(jsonb_build_object('subsystem_id', p_subsystem, 'main', v_items = '[]', 'leads', true));
      end if;
      if not exists (select 1 from profile_roles where user_id = v and role = v_role) then
        perform set_user_roles(v, array(select role from profile_roles where user_id = v and role not in ('member', 'guest', 'alumni')) || v_role);
      end if;
    end if;
    perform set_person_org(v, v_items);
  end loop;
end;
$$;
revoke execute on function public.org_choose_leads(uuid, uuid[]) from public, anon;
grant execute on function public.org_choose_leads(uuid, uuid[]) to authenticated;

select public.migration_done(134, '134_people_and_org.sql');
