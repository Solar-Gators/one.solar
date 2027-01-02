select public.migration_begin(200);

-- 200: the E-board goes with a position.
--
--   * Everybody on the E-board has another position too, so nobody is given "E-board" by hand any more. Each position has a tick,
--     "Part of the E-board" (Admin → Roles & permissions). Whoever has a ticked position is on the E-board, and it goes along
--     when the position is handed over.
--   * The role 'eboard' and its rows in profile_roles stay: permissions, event invites and evaluation rules go on using them.
--     The database keeps the rows right by itself (eboard_follows), whichever way a role comes or goes.
--     profile_roles.auto: this row came along with a position. It is never shown, compared or written down beside it.
--   * Whoever had the E-board without a ticked position keeps it, until somebody takes it away (People → Edit).
--   * Chief Engineers are on the E-board now, but have their own evaluation: an E-board that only comes from Chief Engineer
--     doesn't count in evaluations (profile_roles.in_evals), in running ones neither, and gives nothing about them: no evals.*
--     permission (role_gives). Which position that is, is kept in roles.eboard_evals.
--   * Who may edit roles and permissions may tick. Nobody is told anything by this update.

-- ---- What is kept ------------------------------------------------------------
alter table public.roles add column if not exists in_eboard boolean not null default false;
alter table public.roles add column if not exists eboard_evals boolean not null default true;
alter table public.profile_roles add column if not exists auto boolean not null default false;
alter table public.profile_roles add column if not exists in_evals boolean not null default true;
comment on column public.roles.in_eboard is 'Whoever has this position is on the E-board';
comment on column public.roles.eboard_evals is 'False: being on the E-board through this position counts for nothing in evaluations (Chief Engineer). After a change: eboard_settle for who has it';
comment on column public.profile_roles.auto is 'The E-board that came along with a position (200)';
comment on column public.profile_roles.in_evals is 'False: this role doesn''t count in evaluations (the E-board of somebody who is only Chief Engineer)';
update public.roles set eboard_evals = false where key = eval_seed_key('ce');

/**
 * Does this permission count? Not one about evaluations that only comes from the E-board of a Chief Engineer: they could change
 * who reads and writes the evaluations of the E-board. p_all: profile_roles.in_evals or not auto (by hand it gives everything),
 * or roles.eboard_evals for a position.
 * Everything that asks what somebody may do asks this; the pages have the same line in shared/positions.js. (No "set", so that
 * it costs nothing.)
 */
create or replace function public.role_gives(p_all boolean, p_permission text)
returns boolean
language sql immutable parallel safe
as $$ select p_all or p_permission not like 'evals.%' $$;

/** Make one person's E-board row right. One given by hand stays that as long as no position brings all of it. The lock lets two changes to the same person go one after the other. */
create or replace function public.eboard_settle(p_user uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_on boolean; v_evals boolean;
begin
  perform 1 from profiles where id = p_user for no key update;
  select count(*) > 0, coalesce(bool_or(r.eboard_evals), false) into v_on, v_evals
  from profile_roles q join roles r on r.key = q.role and r.in_eboard where q.user_id = p_user;
  if v_on then
    insert into profile_roles (user_id, role, auto, in_evals) select p_user, key, true, v_evals from roles where key = 'eboard'
    on conflict (user_id, role) do update set auto = profile_roles.auto or excluded.in_evals, in_evals = excluded.in_evals
    where profile_roles.in_evals <> excluded.in_evals or (excluded.in_evals and not profile_roles.auto);
  else
    delete from profile_roles where user_id = p_user and role = 'eboard' and auto;
    update profile_roles set in_evals = true where user_id = p_user and role = 'eboard' and not in_evals;
  end if;
end;
$$;

/** After any role comes or goes. "for share": a tick being changed right now is waited for. */
create or replace function public.eboard_follows()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_role text := coalesce(new.role, old.role); v_in boolean;
begin
  if tg_op <> 'UPDATE' and v_role <> 'eboard' then
    select in_eboard into v_in from roles where key = v_role for share;
    if found and not v_in then return null; end if;   -- (a role that was just deleted may have been ticked)
  end if;
  perform eboard_settle(coalesce(new.user_id, old.user_id));
  return null;
end;
$$;
drop trigger if exists zz_eboard_follows on public.profile_roles;
create trigger zz_eboard_follows after insert or delete or update of user_id, role on public.profile_roles
  for each row execute function public.eboard_follows();

/**
 * The roles to give, without an E-board that comes along by itself (also from a page or an AI that still sends it).
 * By itself it can't be given any more; who has it that way keeps it while it is sent.
 */
create or replace function public.eboard_given(p_user uuid, p_roles text[])
returns text[]
language plpgsql stable set search_path = public, pg_temp
as $$
begin
  if auth.uid() is not null then perform ai_team_only(); end if;
  if not 'eboard' = any(coalesce(p_roles, '{}')) or not exists (select 1 from roles where key = 'eboard') then return p_roles; end if;
  if exists (select 1 from roles where in_eboard and eboard_evals and key = any(p_roles)) then return array_remove(p_roles, 'eboard'); end if;
  if exists (select 1 from profile_roles where user_id = p_user and role = 'eboard' and not auto) then return p_roles; end if;
  if exists (select 1 from profile_roles where user_id = p_user and role = 'eboard') or exists (select 1 from roles where in_eboard and key = any(p_roles)) then
    return array_remove(p_roles, 'eboard');   -- it goes with the position
  end if;
  raise exception 'The E-board goes with a position. Give them one that is part of it.';
end;
$$;

/** A list of role keys as it is shown: without the E-board beside a position that is part of it. */
create or replace function public.eboard_hidden(p_roles jsonb)
returns jsonb
language sql stable set search_path = public, pg_temp
as $$
  select case when exists (select 1 from roles where in_eboard and eboard_evals and p_roles ? key) then p_roles - 'eboard' else p_roles end;
$$;

-- ---- The tick ----------------------------------------------------------------
/** Who would join (or leave) the E-board if this position's tick is set (or taken off): also a Chief Engineer who gets, or loses, the part about evaluations. */
create or replace function public.eboard_would(p_role text, p_on boolean)
returns uuid[]
language plpgsql stable set search_path = public, pg_temp
as $$
declare v_evals boolean := (select eboard_evals from roles where key = p_role);
begin
  if p_role in ('member', 'guest', 'alumni', 'eboard') then raise exception 'That isn''t a position on the E-board.'; end if;
  if not exists (select 1 from roles where key = p_role) then raise exception 'Unknown role "%".', p_role; end if;
  return array(select h.user_id from profile_roles h where h.role = p_role and case when p_on
      then not exists (select 1 from profile_roles e where e.user_id = h.user_id and e.role = 'eboard' and (e.in_evals or not e.auto or not v_evals))
      else exists (select 1 from profile_roles e where e.user_id = h.user_id and e.role = 'eboard' and e.auto)
        and not exists (select 1 from profile_roles q join roles r on r.key = q.role and r.in_eboard where q.user_id = h.user_id and q.role <> p_role and (r.eboard_evals or not v_evals)) end
    order by h.user_id);
end;
$$;

/** Which positions are ticked, in the settings history. */
create or replace function public.eboard_record()
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_now  jsonb := (select coalesce(jsonb_object_agg(key, true), '{}') from roles where in_eboard);
  v_last jsonb := (select value from settings_history where key = 'eboard' order by id desc limit 1);
begin
  if v_last is distinct from v_now then
    insert into settings_history (key, value, changed_by, changed_by_name)
    values ('eboard', v_now, auth.uid(), coalesce(my_display_name(), 'Database update'));
  end if;
end;
$$;

/** Tick a position, or take the tick off. p_people: who the page said joins or leaves; if that changed meanwhile, nothing is saved. */
create or replace function public.set_role_eboard(p_role text, p_on boolean, p_people uuid[])
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_was boolean; v_who uuid;
begin
  perform require_permission('roles.edit');
  if p_on is null then raise exception 'Say whether it is part of the E-board.'; end if;
  if not exists (select 1 from roles where key = 'eboard') then raise exception 'There is no E-board role any more.'; end if;
  select in_eboard into v_was from roles where key = p_role for update;
  if v_was is not distinct from p_on then return; end if;
  if p_people is not null and array(select unnest(p_people) order by 1) <> eboard_would(p_role, p_on) then
    raise exception 'Who has this position changed just now. Look again, then save.' using errcode = 'OS409';
  end if;
  perform eboard_would(p_role, p_on);   -- refuses Member, Guest, Alumni and E-board
  update roles set in_eboard = p_on where key = p_role;
  for v_who in select user_id from profile_roles where role = p_role order by user_id loop
    perform eboard_settle(v_who);
  end loop;
  perform assert_someone_can_manage_users();
  perform eboard_record();
end;
$$;

revoke execute on function public.eboard_settle(uuid), public.eboard_follows(), public.eboard_record(), public.eboard_hidden(jsonb) from public, anon, authenticated;
revoke execute on function public.role_gives(boolean, text) from public, anon;
grant execute on function public.role_gives(boolean, text) to authenticated;
revoke execute on function public.eboard_given(uuid, text[]), public.eboard_would(text, boolean), public.set_role_eboard(text, boolean, uuid[]) from public, anon;
grant execute on function public.eboard_given(uuid, text[]), public.eboard_would(text, boolean), public.set_role_eboard(text, boolean, uuid[]) to authenticated;


-- ---- A person's roles: their positions -------------------------------------

-- What is shown, compared and written down never has the E-board that came along with a position.

create or replace function public.roles_of(p_user uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(array_agg(role order by role), '{}') from profile_roles where user_id = p_user and not auto;
$function$;

create or replace function public.aix_roles_of(p uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$ select coalesce(array_agg(role order by role), '{}') from profile_roles where user_id = p and not auto $function$;

-- What giving a position gives: with the tick, the E-board's permissions too. So the guards of 042 and 115 see them.

create or replace function public.role_permission_list(p_role text)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(array_agg(distinct permission order by permission), '{}') from role_permissions
  where role = p_role or (role = 'eboard' and exists (select 1 from roles r where r.key = p_role and r.in_eboard and role_gives(r.eboard_evals, permission)));
$function$;

create or replace function public.role_is_privileged(p_role text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select p_role = 'admin' or exists (
    select 1 from unnest(role_permission_list(p_role)) x(permission) where permission in ('users.manage', 'roles.edit', 'workflow.edit', 'site.admin'));
$function$;

create or replace function public.ai_roles_allow(p_roles text[])
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$ select coalesce(jsonb_agg(p order by p), '[]') from (select distinct permission as p from role_permissions where role = any(p_roles) or role = 'member'
  or (role = 'eboard' and exists (select 1 from roles r where r.key = any(p_roles) and r.in_eboard and role_gives(r.eboard_evals, permission)))) x $function$;

create or replace function public.log_unlogged_role_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_user uuid := coalesce(new.user_id, old.user_id);
  v_role text := coalesce(new.role, old.role);
  v_now  text[] := roles_of(v_user);
  v_p    profiles;
begin
  if coalesce(current_setting('onesolar.roles_logged', true), '') = 'on' then return null; end if;
  if coalesce(new.auto, old.auto) then return null; end if;   -- 200: the E-board that goes with a position
  select * into v_p from profiles where id = v_user;
  insert into role_changes (actor_id, actor_name, target_id, target_name, target_email, old_roles, new_roles, via, note)
  values (auth.uid(), coalesce(my_display_name(), ''), v_user, coalesce(v_p.full_name, ''), coalesce(v_p.email, ''),
          case when tg_op = 'INSERT' then array_remove(v_now, v_role) else (select array_agg(r order by r) from unnest(v_now || v_role) r) end,
          v_now,
          case when tg_op = 'INSERT' and v_role = 'guest' and auth.uid() is null then 'sign-up' else 'database' end,
          case when tg_op = 'INSERT' then 'added ' else 'removed ' end || v_role);
  return null;
end;
$function$;


-- ---- What somebody may do --------------------------------------------------

create or replace function public.has_permission(p_permission text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select exists (
    select 1
    from profile_roles pr
    join role_permissions rp on rp.role = pr.role or (rp.role = 'member' and pr.role not in ('guest', 'alumni'))
    where pr.user_id = auth.uid() and rp.permission = p_permission and role_gives(pr.in_evals or not pr.auto, rp.permission)
  );
$function$;

create or replace function public.user_has_permission(p_user uuid, p_permission text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select exists (
    select 1 from profile_roles pr
    join role_permissions rp on rp.role = pr.role or (rp.role = 'member' and pr.role not in ('guest', 'alumni'))
    where pr.user_id = p_user and rp.permission = p_permission and role_gives(pr.in_evals or not pr.auto, rp.permission)
  );
$function$;

create or replace function public.users_with_permission(p_permission text)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(array_agg(distinct pr.user_id), '{}')
  from profile_roles pr join role_permissions rp on rp.role = pr.role or (rp.role = 'member' and pr.role not in ('guest', 'alumni'))
  where rp.permission = p_permission and role_gives(pr.in_evals or not pr.auto, rp.permission);
$function$;


-- ---- Giving roles ----------------------------------------------------------

create or replace function public.set_user_roles(p_user_id uuid, p_roles text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_had text[] := (select array_agg(role || '|' || coalesce(sub::text, '')) from role_holders() where user_id = p_user_id);
begin
  perform require_permission('users.manage');
  perform set_user_roles_044(p_user_id, eboard_given(p_user_id, p_roles));
  -- 115 decides which subsystem a new lead leads at the end of the save: now, so the message can say it
  set constraints person_lead_settle immediate;
  set constraints person_lead_settle deferred;
  perform role_notes_tell(p_user_id, v_had);
end;
$function$;

create or replace function public.reactivate_person(p_user uuid, p_roles text[] DEFAULT '{}'::text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_roles   text[] := coalesce(p_roles, '{}');
  v_old     text[];
  v_role    text;
  v_problem text;
begin
  perform require_permission('users.manage');
  if not is_former_member(p_user) then raise exception 'They aren''t deactivated.'; end if;
  if exists (select 1 from unnest(v_roles) r where r in ('guest', 'alumni')) then raise exception 'Choose the roles they should have.'; end if;
  if exists (select 1 from unnest(v_roles) r where r not in (select key from roles)) then raise exception 'Unknown role.'; end if;
  v_roles := eboard_given(p_user, v_roles);
  if cardinality(v_roles) = 0 then v_roles := array['member']; end if;
  foreach v_role in array v_roles loop
    v_problem := role_change_problem(v_role);
    if v_problem <> '' then raise exception '%', v_problem; end if;
  end loop;

  v_old := roles_of(p_user);
  perform set_config('onesolar.roles_logged', 'on', true);
  insert into profile_roles (user_id, role) select distinct p_user, r from unnest(v_roles) r;   -- replaces Former member
  perform log_role_change(p_user, v_old, roles_of(p_user), 'reactivate_person');
  perform set_config('onesolar.roles_logged', 'off', true);
  perform set_sign_in_blocked(p_user, false);
end;
$function$;

create or replace function public.delete_role(p_key text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  perform require_permission('roles.edit');
  if p_key in ('member', 'ce', 'treasurer', 'admin') then
    raise exception 'Built-in roles can''t be deleted.';
  end if;
  if p_key = 'eboard' and exists (select 1 from roles where in_eboard) then
    raise exception 'Positions are part of the E-board. Take every "Part of the E-board" tick off first.';
  end if;
  delete from roles where key = p_key;
  if not found then raise exception 'Unknown role "%".', p_key; end if;
  insert into profile_roles (user_id, role)
  select p.id, 'member' from profiles p
  where not exists (select 1 from profile_roles pr where pr.user_id = p.id);
  perform assert_someone_can_manage_users();
  perform record_permissions_snapshot();
  perform eboard_record();
end;
$function$;


-- ---- Handing over and the new season ---------------------------------------

-- The E-board is never handed over by itself: it goes along with the position.

create or replace function public.role_holders()
 RETURNS TABLE(user_id uuid, role text, sub uuid)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select p.user_id, p.role, null::uuid from profile_roles p
  where not p.auto and p.role not in ('member', 'guest', 'alumni') and p.role is distinct from eval_seed_key('subsystem_lead')
  union all
  select p.user_id, p.role, o.subsystem_id from profile_roles p join person_org o on o.user_id = p.user_id
    join org_subsystems s on s.id = o.subsystem_id and s.archived_at is null
  where p.role = eval_seed_key('subsystem_lead') and o.leads;
$function$;

create or replace function public.role_move_problem(p_by uuid, p_role text, p_from uuid, p_to uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select case
    when p_role in ('member', 'guest', 'alumni', 'eboard') then 'That isn''t a role to hand over.'
    when p_by is null or not user_has_permission(p_by, 'users.manage') then 'needs someone who can manage people'
    when p_by in (p_to, p_from) and not is_admin(p_by) then 'You can''t change your own roles. Ask an Admin.'
    when role_change_problem_for(p_by, p_role) <> '' then role_change_problem_for(p_by, p_role)
    when (is_admin(p_to) or is_admin(p_from)) and not is_admin(p_by) then 'Only an Admin can change an Admin''s roles.'
    else '' end;
$function$;

create or replace function public.hand_over_role_now_109(p_role text, p_sub uuid, p_to uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  me     uuid := auth.uid();
  v_lead boolean := p_role is not distinct from eval_seed_key('subsystem_lead');
  v_sub  uuid := case when v_lead then p_sub end;
  v_was  text[];
  v_note text;
  v_name text;
begin
  if me is null or not is_member() then raise exception 'Only people on the team can hand over a role.'; end if;
  -- held until the end, so two hand-overs of the same role can't both go through
  perform 1 from profile_roles where user_id = me and role = p_role for update;
  if not found or p_role in ('member', 'guest', 'alumni', 'eboard') then raise exception 'You can only hand over a role you have.'; end if;
  if v_lead and (v_sub is null or not exists (select 1 from person_org where user_id = me and leads and subsystem_id = v_sub)) then
    raise exception 'You can only hand over a subsystem you lead.';
  end if;
  if p_to is null or p_to = me or not is_member(p_to) then raise exception 'Pick someone else on the team.'; end if;
  select coalesce(nullif(full_name, ''), email) into v_name from profiles where id = p_to;
  if exists (select 1 from profile_roles where user_id = p_to and role = p_role)
     and (not v_lead or exists (select 1 from person_org where user_id = p_to and leads and subsystem_id = v_sub)) then
    raise exception '% already has this role. Pick someone else.', v_name;
  end if;
  v_note := 'Handed over by ' || coalesce(nullif(my_display_name(), ''), 'the person who had it')
    || coalesce(': ' || (select name from org_subsystems where id = v_sub), '');

  perform set_config('onesolar.roles_logged', 'on', true);
  if not exists (select 1 from profile_roles where user_id = p_to and role = p_role) then
    v_was := roles_of(p_to);
    insert into profile_roles (user_id, role) values (p_to, p_role);
    perform log_role_change(p_to, v_was, roles_of(p_to), 'hand over', v_note);
  end if;
  if not v_lead or leave_led_subsystem(me, v_sub) is null then
    v_was := roles_of(me);
    insert into profile_roles (user_id, role) values (me, 'member') on conflict do nothing;
    delete from profile_roles where user_id = me and role = p_role;
    perform log_role_change(me, v_was, roles_of(me), 'hand over', v_note);
  end if;
  perform set_config('onesolar.roles_logged', 'off', true);
  perform assert_someone_can_manage_users();

  if v_lead then
    insert into person_org (user_id, division_id, subsystem_id, main, updated_by_name)
    select p_to, s.division_id, s.id, not exists (select 1 from person_org where user_id = p_to and main), coalesce(my_display_name(), '')
    from org_subsystems s where s.id = v_sub and not exists (select 1 from person_org where user_id = p_to and subsystem_id = v_sub);
    perform person_stop_leading(me, v_sub);
    update person_org set leads = true, leads_by_name = coalesce(my_display_name(), '') where user_id = p_to and subsystem_id = v_sub;
    update pm_projects set lead_id = p_to, version = version + 1, updated_at = now()
    where subsystem_id = v_sub and archived_at is null and lead_id = me;
  end if;

  -- Season picks from me, or to me from someone who no longer has the role: "Finish these now" would undo this.
  delete from season_handovers h where h.role = p_role and h.sub is not distinct from v_sub and (h.from_user = me
    or (h.to_user = me and not exists (select 1 from profile_roles where user_id = h.from_user and role = p_role)));
  update season_plans set updated_at = now(), choices = choices || jsonb_build_object('leads', (
    select coalesce(jsonb_agg(l), '[]') from jsonb_array_elements(choices -> 'leads') l
    where not (l ->> 'role' = p_role and coalesce(l ->> 'sub', '') = coalesce(v_sub::text, '') and (coalesce(l ->> 'from', '') = me::text
      or (l ->> 'to' = me::text and not exists (select 1 from profile_roles where user_id::text = l ->> 'from' and role = p_role))))))
  where jsonb_typeof(choices -> 'leads') = 'array';
end;
$function$;

create or replace function public.season_hand_over(p_season text, p_role text, p_sub uuid, p_to uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare me uuid := auth.uid();
begin
  if me is null or not is_member() then raise exception 'Only people on the team can hand over a role.'; end if;
  delete from season_handovers where season = p_season and from_user = me and role = p_role and sub is not distinct from p_sub;
  if p_to is null or p_to = me then return; end if;
  if p_role in ('member', 'guest', 'alumni', 'eboard') or not exists (select 1 from profile_roles where user_id = me and role = p_role) then
    raise exception 'You can only hand over a role you have.';
  end if;
  if p_role = eval_seed_key('subsystem_lead') and (p_sub is null or not exists (select 1 from person_org where user_id = me and leads and subsystem_id = p_sub)) then
    raise exception 'You can only hand over a subsystem you lead.';
  end if;
  if not is_member(p_to) then raise exception 'Pick someone on the team.'; end if;
  insert into season_handovers (season, role, sub, from_user, to_user) values (p_season, p_role, p_sub, me, p_to);
end;
$function$;

create or replace function public.my_positions()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  me       uuid := auth.uid();
  v_season text := season_planned();
  v_lead   text := eval_seed_key('subsystem_lead');
  v_rows   jsonb;
begin
  if me is null or not is_member() then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('role', x.key, 'sub', coalesce(x.sub::text, ''), 'label', x.label, 'to', (
      select l ->> 'to' from jsonb_array_elements(season_leads(v_season)) l
      where l ->> 'role' = x.key and coalesce(l ->> 'sub', '') = coalesce(x.sub::text, '') and l ->> 'from' = me::text limit 1)) order by x.sort, x.label), '[]') into v_rows
  from (
    select r.key, null::uuid as sub, r.label, r.sort from profile_roles p join roles r on r.key = p.role
      where p.user_id = me and r.key not in ('member', 'guest', 'alumni', 'eboard') and r.key is distinct from v_lead
    union all
    select r.key, s.id, s.name || ' lead', r.sort from profile_roles p join roles r on r.key = p.role
      join person_org o on o.user_id = me and o.leads join org_subsystems s on s.id = o.subsystem_id and s.archived_at is null
      where p.user_id = me and r.key = v_lead) x;
  return jsonb_build_object('positions', v_rows, 'people', case when v_rows = '[]' then '[]'::jsonb else (
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.full_name, ''), p.email)) order by p.full_name), '[]')
    from profiles p where p.id <> me and is_member(p.id)
      and not exists (select 1 from season_answers a where a.season = v_season and a.user_id = p.id and a.answer <> 'back')) end);
end;
$function$;

-- A pick made for the E-board before this update isn't carried out.

create or replace function public.season_leads(p_season text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with plan as (select coalesce((select jsonb_agg(l order by o) from season_plans s, jsonb_array_elements(s.choices -> 'leads') with ordinality e(l, o)
    where s.season = p_season and l ->> 'role' is distinct from 'eboard'), '[]') as leads)
  select plan.leads || coalesce((select jsonb_agg(jsonb_build_object('role', h.role, 'sub', coalesce(h.sub::text, ''), 'from', h.from_user, 'to', h.to_user) order by h.id)
    from season_handovers h where h.season = p_season and h.role <> 'eboard' and not exists (select 1 from jsonb_array_elements(plan.leads) l
      where l ->> 'role' = h.role and coalesce(l ->> 'sub', '') = coalesce(h.sub::text, '') and l ->> 'from' = h.from_user::text)), '[]')
  from plan;
$function$;

create or replace function public.season_plan_107()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_season text := season_planned();
  v_change season_changes;
  v_seen   uuid[] := pm_visible();
begin
  perform require_permission('seasons.manage');
  if v_season = '' then raise exception 'Set the current season first.'; end if;
  if v_season = current_season() then select * into v_change from season_changes where undone_at is null order by id desc limit 1; end if;
  return jsonb_build_object(
    'season', v_season,
    'from', case when v_change.id is null then current_season() else v_change.from_season end,
    'started', case when v_change.id is not null then jsonb_build_object('by', v_change.started_by_name, 'at', v_change.started_at, 'undo_problem', season_undo_problem()) end,
    'choices', coalesce((select choices from season_plans where season = v_season), '{}'),
    'done', coalesce((select done from season_plans where season = v_season), '{}'),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.full_name, ''), p.email), 'roles', to_jsonb(roles_of(p.id)),
        'answer', a.answer, 'items', (select count(*) from pm_items i where i.owner_id = p.id and i.archived_at is null and i.category <> 'done')) order by p.full_name), '[]')
      from profiles p left join season_answers a on a.user_id = p.id and a.season = v_season where is_member(p.id)),
    'roles', (select coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'label', r.label, 'problem', case when has_permission('users.manage') then role_change_problem(r.key) else 'Needs someone who can manage people.' end,
        'lead', r.key = eval_seed_key('subsystem_lead')) order by r.sort, r.label), '[]')
      from roles r where r.key not in ('member', 'guest', 'alumni', 'eboard')),
    'places', (select coalesce(jsonb_agg(jsonb_build_object('user', o.user_id, 'sub', s.id, 'name', s.name) order by s.name), '[]')
      from person_org o join org_subsystems s on s.id = o.subsystem_id where s.archived_at is null),
    'subsystems', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by d.sort, d.name, s.sort, s.name), '[]')
      from org_subsystems s left join org_divisions d on d.id = s.division_id where s.archived_at is null),
    'requests', (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'number', q.request_number, 'title', q.title, 'requester', q.requester, 'status', q.status,
        'season', q.season, 'total', request_total(q.id), 'at', q.created_at) order by q.created_at), '[]')
      from requests q where q.season is distinct from v_season and q.status in ('Draft', 'Changes Requested', 'Submitted', 'Approved', 'Ordered')),
    'spaces', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'open', n.open, 'late', n.late, 'unowned', n.unowned,
        'mine', 'archive' = any(pmx_caps_for(p.id, auth.uid()))) order by p.name), '[]')
      from pm_projects p cross join lateral (
        select count(*)::int as open, count(*) filter (where due_date < (now() at time zone 'America/New_York')::date)::int as late, count(*) filter (where owner_id is null)::int as unowned
        from pm_items i where i.project_id = p.id and i.archived_at is null and i.category <> 'done') n
      where p.archived_at is null and p.id = any(v_seen) and n.open > 0));
end;
$function$;

create or replace function public.season_keep()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if new.undone_at is not null then return null; end if;
  if trim(coalesce(new.from_season, '')) = '' then return null; end if;
  delete from season_people where season = new.from_season;
  insert into season_people (season, user_id, roles, places)
  select new.from_season, p.id,
    (select coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'label', r.label) order by r.sort, r.label), '[]') from profile_roles q join roles r on r.key = q.role where q.user_id = p.id and not q.auto),
    (select coalesce(jsonb_agg(jsonb_build_object('division', coalesce(d.name, ''), 'subsystem', coalesce(s.name, ''), 'leads', o.leads, 'main', o.main) order by o.main desc, d.sort, s.sort), '[]')
     from person_org o left join org_subsystems s on s.id = o.subsystem_id left join org_divisions d on d.id = o.division_id where o.user_id = p.id)
  from profiles p where is_member(p.id);
  insert into season_kept (season, change_id, kept_at, finances)
  values (new.from_season, new.id, new.started_at, jsonb_build_object('budgets', coalesce((select value -> 'budgets' from app_settings where key = 'workflow'), '{}')))
  on conflict (season) do update set change_id = excluded.change_id, kept_at = excluded.kept_at, finances = excluded.finances;
  perform set_config('onesolar.season_fix', 'on', true);   -- the start itself still moves what was chosen
  return null;
end;
$function$;

-- Undo compares with what was written down when the season started, which may still have the E-board beside the position.

create or replace function public.season_undo_after()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_after jsonb := '{}';
  r       record;
begin
  for r in
    select e.x, e.x ->> 'user' as who from season_applied a, jsonb_array_elements(coalesce(a.data -> 'roles', '[]')) with ordinality e(x, o)
    where a.change_id = (select id from season_changes where undone_at is null order by id desc limit 1) order by e.o desc
  loop
    continue when coalesce(v_after -> r.who, to_jsonb(roles_of(r.who::uuid))) <> eboard_hidden(r.x -> 'now') or not exists (select 1 from profiles where id = r.who::uuid);
    v_after := v_after || jsonb_build_object(r.who, (select coalesce(jsonb_agg(k order by k), '[]') from jsonb_array_elements_text(eboard_hidden(r.x -> 'was')) k where exists (select 1 from roles where key = k)));
  end loop;
  return v_after;
end;
$function$;

create or replace function public.undo_new_season_107()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  c    season_changes;
  g    jsonb;
  d    jsonb;
  why  text;
  r    record;
  v_now text[];
begin
  perform require_permission('seasons.manage');
  select value into g from app_settings where key = 'general' for update;
  why := season_undo_problem();
  if why <> '' then raise exception 'This can''t be undone any more. %', why; end if;
  select * into c from season_changes where undone_at is null order by id desc limit 1 for update;
  d := coalesce((select data from season_applied where change_id = c.id), '{}');

  g := (g - 'seasonPrefix' - 'seasonStarted') || jsonb_build_object('season', c.from_season)
    || case when c.from_prefix is null then '{}'::jsonb else jsonb_build_object('seasonPrefix', c.from_prefix) end
    || case when c.from_started is null then '{}'::jsonb else jsonb_build_object('seasonStarted', c.from_started) end;
  update app_settings set value = g, updated_at = now(), updated_by = auth.uid() where key = 'general';   -- 097 puts the budgets back

  -- Requests: the old numbers first, then drafts begun since get new ones.
  for r in select x from jsonb_array_elements(coalesce(d -> 'moved', '[]')) x loop
    update requests set season = r.x ->> 'season', request_number = r.x ->> 'number',
      former_numbers = array(select jsonb_array_elements_text(r.x -> 'former')) where id = (r.x ->> 'id')::uuid and season = c.to_season;
    update finance_purchases set season = r.x ->> 'season' where request_id = (r.x ->> 'id')::uuid;
    delete from request_events where request_id = (r.x ->> 'id')::uuid and kind = 'moved' and created_at >= c.started_at;
  end loop;
  for r in select id from requests where season = c.to_season order by created_at, request_number loop
    update requests set season = c.from_season, request_number = next_request_number(),
           former_numbers = array_append(former_numbers, request_number) where id = r.id;
  end loop;
  delete from request_counters where season = c.to_season;
  for r in select x from jsonb_array_elements(coalesce(d -> 'cancelled', '[]')) x loop
    if exists (select 1 from requests where id = (r.x ->> 'id')::uuid and status = 'Cancelled') then
      insert into request_events (request_id, kind, actor_id, actor_name, note) values ((r.x ->> 'id')::uuid, 'restored', auth.uid(), coalesce(my_display_name(), ''), 'Approved');
      update requests set status = 'Approved', updated_at = now() where id = (r.x ->> 'id')::uuid;
      update notification_outbox set status = 'cancelled', error = 'The season change was undone before this was sent.'
      where request_id = (r.x ->> 'id')::uuid and event = 'cancelled' and status = 'pending';
    end if;
  end loop;
  for r in select x::bigint as id from jsonb_array_elements_text(coalesce(d -> 'deleted', '[]')) x loop perform season_put_back_request(r.id); end loop;

  -- Workbench
  update pm_items i set archived_at = null, version = i.version + 1, updated_at = now()
  from jsonb_array_elements_text(coalesce(d -> 'archived', '[]')) x where i.id = x::uuid and i.archived_at is not null;
  update pm_items i set due_date = (x ->> 'due')::date, start_date = coalesce(i.start_date, (x ->> 'start')::date), version = i.version + 1, updated_at = now()
  from jsonb_array_elements(coalesce(d -> 'dates', '[]')) x where i.id = (x ->> 'id')::uuid and i.due_date is null;
  update pm_items i set owner_id = (x ->> 'from')::uuid, version = i.version + 1, updated_at = now()
  from jsonb_array_elements(coalesce(d -> 'owners', '[]')) x where i.id = (x ->> 'id')::uuid and i.owner_id is not distinct from (x ->> 'to')::uuid;
  update pm_projects p set lead_id = (x ->> 'from')::uuid, version = p.version + 1, updated_at = now()
  from jsonb_array_elements(coalesce(d -> 'spaces', '[]')) x where p.id = (x ->> 'id')::uuid and p.lead_id = (x ->> 'to')::uuid;

  -- People: newest change first, and only where nobody changed their roles since
  delete from person_org where id in (select x::uuid from jsonb_array_elements_text(coalesce(d -> 'places', '[]')) x);
  perform set_config('onesolar.roles_logged', 'on', true);
  for r in select x, o from jsonb_array_elements(coalesce(d -> 'roles', '[]')) with ordinality e(x, o) order by o desc loop
    v_now := roles_of((r.x ->> 'user')::uuid);
    continue when to_jsonb(v_now) <> eboard_hidden(r.x -> 'now') or not exists (select 1 from profiles where id = (r.x ->> 'user')::uuid);
    delete from profile_roles where user_id = (r.x ->> 'user')::uuid;
    insert into profile_roles (user_id, role) select (r.x ->> 'user')::uuid, k from jsonb_array_elements_text(eboard_hidden(r.x -> 'was')) k where exists (select 1 from roles where key = k);
    perform log_role_change((r.x ->> 'user')::uuid, v_now, roles_of((r.x ->> 'user')::uuid), 'new season', 'Undone: back to ' || c.from_season);
    if 'alumni' = any(v_now) then
      perform set_sign_in_blocked((r.x ->> 'user')::uuid, false);
      insert into request_watchers select w.* from jsonb_populate_recordset(null::request_watchers, coalesce(r.x -> 'requests', '[]')) w
        where exists (select 1 from requests q where q.id = w.request_id) on conflict do nothing;
      insert into sponsor_watchers select w.* from jsonb_populate_recordset(null::sponsor_watchers, coalesce(r.x -> 'sponsors', '[]')) w
        where exists (select 1 from sponsor_cards q where q.id = w.card_id) on conflict do nothing;
    end if;
  end loop;
  perform set_config('onesolar.roles_logged', 'off', true);
  perform assert_someone_can_manage_users();

  -- the plan is kept, to start again; the money was set up for a season that isn't there any more
  update season_plans set done = done - '6', choices = choices - 'money' where season = c.to_season;
  update season_changes set undone_at = now(), undone_by_name = coalesce(my_display_name(), '') where id = c.id;
  return c.from_season;
end;
$function$;


-- ---- Evaluations -----------------------------------------------------------

-- Every rule about a role reads in_evals: a Chief Engineer has their own evaluation, so they don't count as E-board here.

create or replace function public.eval_rule_match(p_rule jsonb, p_user uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select p_user is not null and exists (select 1 from profiles where id = p_user) and is_member(p_user) and
    case coalesce(p_rule ->> 'rule', 'none')
      when 'anyone'     then true
      when 'permission' then user_has_permission(p_user, p_rule ->> 'value')
      when 'role'       then exists (select 1 from profile_roles where user_id = p_user and role = p_rule ->> 'value' and in_evals)
      when 'group'      then exists (select 1 from eval_groups where id = p_rule ->> 'value' and p_user = any(members))
      when 'person'     then p_user::text = p_rule ->> 'value'
      when 'chart'      then case when p_rule ->> 'side' = 'subject' then
          exists (select 1 from eval_chart_boxes(p_rule ->> 'value', p_user))
          or exists (select 1 from eval_assignments a where a.type_id = p_rule ->> 'value' and a.subject_kind = 'person' and a.subject_value = p_user::text)
        else
          exists (select 1 from eval_chart c join profile_roles r on r.user_id = p_user and r.in_evals and r.role = any(c.evaluators)
                  where c.type_id = p_rule ->> 'value')
          or exists (select 1 from eval_assignments a where a.type_id = p_rule ->> 'value' and a.evaluator_kind = 'person' and a.evaluator_value = p_user::text)
          or exists (select 1 from eval_assignments a join profile_roles r on r.user_id = p_user and r.in_evals and r.role = a.evaluator_value
                     where a.type_id = p_rule ->> 'value' and a.evaluator_kind = 'role')
        end
      else false
    end
    and not exists (select 1 from profile_roles r where r.user_id = p_user and r.in_evals and r.role = any(eval_rule_except(p_rule)))
    and (coalesce(p_rule ->> 'except_others', '') = '' or cardinality(eval_other_positions(p_rule ->> 'except_others', p_user)) = 0);
$function$;

create or replace function public.eval_holders(p_roles text[])
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(array_agg(distinct r.user_id), '{}') from profile_roles r
  where r.in_evals and r.role = any(coalesce(p_roles, '{}')) and is_member(r.user_id);
$function$;

create or replace function public.eval_chart_boxes(p_type text, p_user uuid)
 RETURNS SETOF eval_chart
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select c.* from eval_chart c
  where c.type_id = coalesce(p_type, 'member')
    and exists (select 1 from eval_types t where t.id = c.type_id and t.settings -> 'evaluators' ->> 'rule' = 'chart')
    and exists (select 1 from profile_roles r where r.user_id = p_user and r.role = c.role and r.in_evals);
$function$;

create or replace function public.eval_assigned_evaluators(p_type text, p_subject uuid)
 RETURNS uuid[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with own as (
    select a.* from eval_assignments a
    where a.type_id = coalesce(p_type, 'member') and a.subject_kind = 'person' and a.subject_value = p_subject::text
  ), pos as (
    select a.* from eval_assignments a
    where a.type_id = coalesce(p_type, 'member') and a.subject_kind = 'role' and not exists (select 1 from own)
      and exists (select 1 from profile_roles r where r.user_id = p_subject and r.role = a.subject_value and r.in_evals)
  ), rows_ as (select * from own union all select * from pos),
  who as (
    select p.id from rows_ m join profiles p on m.evaluator_kind = 'person' and p.id::text = m.evaluator_value
    union
    select r.user_id from rows_ m join profile_roles r on m.evaluator_kind = 'role' and r.role = m.evaluator_value and r.in_evals
    union
    select x from (select unnest(eval_holders(c.evaluators)) x from eval_chart_boxes(p_type, p_subject) c) z
    where not exists (select 1 from rows_)
  )
  select coalesce(array_agg(distinct id), '{}') from who where id is distinct from p_subject and is_member(id);
$function$;

create or replace function public.eval_other_positions(p_type text, p_user uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select coalesce(array_agg(distinct coalesce(ro.label, c.role)), '{}')
  from eval_chart c
  join profile_roles r on r.role = c.role and r.user_id = p_user and r.in_evals
  join eval_types t on t.id = c.type_id and t.active
  left join roles ro on ro.key = c.role
  where c.type_id <> coalesce(p_type, '');
$function$;

create or replace function public.eval_rule_check(p_type text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  t eval_types; s jsonb; e evals; v_subj uuid; v_writer uuid; v_who uuid[]; v_p text[]; v_ex text;
  v_out jsonb := '[]'; v_assigned boolean; v_strict boolean;
  nm text; wn text;
begin
  if auth.uid() is null then raise exception 'You must be signed in.'; end if;
  if not (has_permission('evals.types') or has_permission('evals.assign')) then
    raise exception 'Your role does not allow this action (evals.types).';
  end if;
  select * into t from eval_types where id = p_type;
  if t.id is null then raise exception 'That kind of eval doesn''t exist any more.'; end if;
  s := t.settings;
  v_assigned := eval_type_assigned(t.id);
  v_strict := eval_type_strict(t.id);
  for e in select * from evals where coalesce(type_id, 'member') = t.id order by updated_at desc loop
    continue when eval_closed(e);
    v_p := '{}';
    v_subj := case when e.kind = 'self' then e.evaluator_id else e.subject_id end;
    v_writer := case when e.kind = 'self' then e.ce_id else e.evaluator_id end;
    continue when v_subj is null or not is_member(v_subj);
    nm := coalesce((select nullif(trim(full_name), '') from profiles where id = v_subj), nullif(trim(e.member_name), ''), 'Someone');
    wn := coalesce((select nullif(trim(full_name), '') from profiles where id = v_writer), 'someone');
    if not eval_rule_match(s -> 'subjects', v_subj) then
      select string_agg(coalesce(ro.label, r.role), ', ' order by ro.sort) into v_ex
      from profile_roles r left join roles ro on ro.key = r.role
      where r.user_id = v_subj and r.in_evals and r.role = any(eval_rule_except(s -> 'subjects'));
      if v_ex is not null then v_ex := v_ex || ','; end if;
      if v_ex is null and coalesce(s -> 'subjects' ->> 'except_others', '') <> '' then
        v_ex := nullif(array_to_string(eval_other_positions(t.id, v_subj), ', '), '');
        if v_ex is not null then v_ex := v_ex || ', which has its own eval,'; end if;
      end if;
      v_p := v_p || case when v_ex is not null then format('%s is %s and %s is left out for them.', nm, v_ex, t.name)
                         else format('%s isn''t someone who gets %s.', nm, t.name) end;
    end if;
    if v_writer is not null and v_assigned then
      v_who := eval_assigned_evaluators(t.id, v_subj);
      if not (v_writer = any(v_who)) then
        if v_writer = any(eval_chart_feedback(t.id, v_subj)) then
          v_p := v_p || format('%s gives feedback on %s''s eval; %s.', wn, nm,
            case when cardinality(v_who) > 0 then format('%s should write it', eval_names(v_who)) else 'nobody is assigned to write it yet' end);
        elsif cardinality(v_who) > 0 then
          v_p := v_p || format('%s %s, but %s is assigned.', case when e.kind = 'self' then 'Goes to' else 'Written by' end, wn, eval_names(v_who));
        elsif v_strict then
          v_p := v_p || format('Nobody is assigned to evaluate %s.', nm);
        end if;
      end if;
    end if;
    if cardinality(v_p) > 0 then
      v_out := v_out || jsonb_build_array(jsonb_build_object('id', e.id, 'kind', e.kind, 'status', e.status, 'semester', e.semester,
        'subject', nm, 'writer', case when v_writer is null then '' else wn end, 'problems', to_jsonb(v_p)));
    end if;
  end loop;
  return v_out;
end;
$function$;

create or replace function public.aix_eval_form(t eval_types, p_user uuid, p_form text)
 RETURNS eval_templates
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_top text := t.settings -> 'form' ->> 'track'; v_track text; v eval_templates; d text;
begin
  if coalesce(p_form, '') <> '' then
    select k.id into v_track from eval_tracks k where k.id = lower(btrim(p_form)) or ai_plain_key(k.name) = ai_plain_key(p_form) or ai_plain_key(regexp_replace(k.name, '\s+(CE|members)$', '', 'i')) = ai_plain_key(p_form) order by k.id <> v_top, k.parent_id is distinct from v_top limit 1;
    if v_track is null then raise exception 'There is no form called "%". evals_setup lists them.', left(p_form, 60); end if;
  elsif coalesce((t.settings -> 'form' ->> 'variants')::boolean, false) and p_user is not null then
    if t.settings -> 'evaluators' ->> 'rule' = 'chart' then
      select c.form_id into v_track from eval_chart c where c.type_id = t.id and c.form_id is not null and exists (select 1 from profile_roles r where r.user_id = p_user and r.role = c.role and r.in_evals) order by c.sort limit 1;
    end if;
    select lower(btrim(x.name)) into d from person_org o join org_divisions x on x.id = o.division_id where o.user_id = p_user order by o.main desc limit 1;
    if v_track is null and d is not null then
      select k.id into v_track from eval_tracks k, lateral (select btrim(regexp_replace(lower(k.name), '\s*\m(ce|members)\s*$', '')) as bare) b where k.parent_id = v_top and (b.bare = d or strpos(lower(k.name), d) > 0 or strpos(d, b.bare) > 0) order by b.bare <> d, k.sort limit 1;
    end if;
  end if;
  select * into v from eval_templates where track_id = v_track order by created_at desc limit 1;
  if v.id is null and coalesce(p_form, '') <> '' then raise exception 'The form "%" has no saved version yet, so nothing can be written on it.', (select name from eval_tracks where id = v_track); end if;
  if v.id is null then select * into v from eval_templates where track_id = v_top order by created_at desc limit 1; end if;
  if v.id is null then raise exception '% evals need a form with a saved version first.', t.name; end if;
  return v;
end;
$function$;


-- ---- What an AI may look up and prepare ------------------------------------

create or replace function public.ai_ask(p_tool text, a jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  me        uuid := auth.uid();
  v_action  text;
  v_args    jsonb;
  v_basis   jsonb;
  v_summary text;
  v_who     uuid;
  v_roles   text[] := '{}';
  v_role    text;
  v_key     text;
  s         app_settings;
  v_field   text;
  o         requests;
  p         profiles;
  v_new     jsonb := a -> 'value';
begin
  perform ai_need(p_tool);
  if p_tool = 'request_role_change' then
    perform require_permission('users.manage');
    v_action := 'role_change';
    v_who := ai_person(a ->> 'person');
    select * into p from profiles where id = v_who;
    for v_role in select lower(btrim(x)) from jsonb_array_elements_text(a -> 'roles') x loop
      select key into v_key from roles where key = v_role or lower(label) = v_role order by (key = v_role) desc limit 1;
      if v_key is null then raise exception 'There is no role "%". The roles are: %.', left(v_role, 60), (select string_agg(label, ', ' order by sort) from roles where key not in ('guest', 'alumni')); end if;
      v_roles := v_roles || v_key;
    end loop;
    if v_roles = '{}' then v_roles := '{member}'; end if;
    v_roles := eboard_given(v_who, v_roles);
    select array_agg(distinct x order by x) into v_roles from unnest(v_roles) x;
    v_basis := jsonb_build_object('roles', to_jsonb(roles_of(v_who)), 'allow', ai_roles_allow(v_roles));
    if v_basis -> 'roles' = to_jsonb(v_roles) then raise exception 'They already have exactly those roles.'; end if;
    v_args := jsonb_build_object('user', v_who, 'roles', v_roles);
    v_summary := format(E'Change the roles of %s (%s)\nFrom: %s\nTo: %s', ai_plain(p.full_name), ai_plain(p.email), ai_role_names(roles_of(v_who)), ai_role_names(v_roles));

  elsif p_tool = 'request_setting_change' then
    v_action := 'setting_change';
    v_key := split_part(a ->> 'key', '.', 1);
    v_field := substr(a ->> 'key', length(v_key) + 2);
    if v_key not in ('general', 'form', 'lists', 'appearance', 'layout', 'exports', 'onesolar', 'workflow', 'notifications', 'ledger') then
      raise exception 'An AI can''t change that. Settings look like general.teamName.';
    end if;
    if (v_key = 'general' and v_field in ('schemaVersion', 'season', 'seasonPrefix', 'seasonStarted')) then raise exception 'That isn''t changed in the settings. Use the website.'; end if;
    perform require_permission(case when v_key in ('general', 'form') then 'settings.edit' when v_key = 'workflow' then 'workflow.edit' when v_key = 'notifications' then 'site.admin'
      when v_key = 'ledger' then 'finances.edit' else 'site.customize' end);
    select * into s from app_settings where key = v_key;
    v_basis := s.value -> v_field;
    if v_basis is null then raise exception 'There is no setting "%".', left(a ->> 'key', 120); end if;
    -- the person has to see all of what they approve, so only values that fit on a line
    if jsonb_typeof(v_basis) not in ('string', 'number', 'boolean') or jsonb_typeof(v_new) is distinct from jsonb_typeof(v_basis) or length(v_new::text) > 300 or length(v_basis::text) > 1000 then
      raise exception 'An AI can only ask for simple settings (short text, a number, or on/off, the same kind as now). Change this one on the website.';
    end if;
    if jsonb_typeof(v_new) = 'string' and ai_plain(v_new #>> '{}') <> v_new #>> '{}' then raise exception 'Use plain text on one line.'; end if;
    if v_new = v_basis then raise exception 'It is already set to that.'; end if;
    v_args := jsonb_build_object('group', v_key, 'field', v_field, 'value', v_new);
    v_summary := format(E'Change the setting %s\nFrom: %s\nTo: %s', ai_plain(a ->> 'key'), ai_shown(v_basis), ai_shown(v_new));

  elsif p_tool = 'request_order_decision' then
    v_action := 'order_decision';
    select * into o from requests where (upper(request_number) = upper(btrim(a ->> 'order')) or id::text = lower(btrim(a ->> 'order'))) and request_visible(id) limit 1;
    if o.id is null then raise exception 'There is no order "%" that this person can see.', left(a ->> 'order', 60); end if;
    if a ->> 'decision' <> 'mark_ordered' and (a ->> 'order_number' is not null or a ->> 'ordered_on' is not null) then raise exception '"order_number" and "ordered_on" go with mark_ordered.'; end if;
    v_basis := jsonb_build_object('print', ai_order_print(o.id));
    v_args := jsonb_strip_nulls(jsonb_build_object('order', o.id, 'note', ai_plain(a ->> 'note'),
      'decision', case a ->> 'decision' when 'send_back' then 'request_changes' when 'mark_ordered' then 'ordered' else a ->> 'decision' end,
      'number', case when a ->> 'decision' = 'mark_ordered' then ai_plain(a ->> 'order_number') end, 'on', case when a ->> 'decision' = 'mark_ordered' then coalesce(a ->> 'ordered_on', os_today()::text) end));
    v_summary := format(E'%s order %s: %s\nTotal: $%s · asked for by %s%s', case v_args ->> 'decision' when 'approve' then 'Approve' when 'reject' then 'Reject' when 'ordered' then 'Mark as ordered:' else 'Send back for changes' end,
      o.request_number, coalesce(nullif(ai_plain(o.title), ''), 'Untitled request'), to_char(request_total(o.id), 'FM999,999,990.00'), ai_plain(o.requester),
      case when v_args ->> 'note' <> '' then E'\nNote, written by your AI: "' || (v_args ->> 'note') || '"' else '' end);
  else
    raise exception 'There is no such tool.';
  end if;

  if (select count(*) from ai_requests where user_id = me and state = 'waiting' and created_at > now() - interval '1 day') >= 20 then
    raise exception '20 requests are waiting already. The person has to look at those first.';
  end if;
  if exists (select 1 from ai_requests where user_id = me and state = 'waiting' and created_at > now() - interval '1 day' and action = v_action and args = v_args and basis = v_basis) then
    raise exception 'That is already waiting for the person''s approval.';
  end if;
  -- Tried and undone, so something this person couldn't do is refused now, with the website's own words.
  begin
    perform ai_do(v_action, v_args, v_basis);
    raise exception 'undo' using errcode = 'AI000';
  exception when sqlstate 'AI000' then null;
  end;
  -- one waiting at most for each order, person or setting: a newer one takes the place of the last
  update ai_requests set state = 'expired', decided_at = now(), result = 'Replaced by a newer one.'
  where user_id = me and state = 'waiting' and action = v_action and case v_action when 'order_decision' then args ->> 'order' = v_args ->> 'order' when 'role_change' then args ->> 'user' = v_args ->> 'user'
    else args ->> 'group' = v_args ->> 'group' and args ->> 'field' = v_args ->> 'field' end;
  insert into ai_requests (user_id, client_id, action, args, basis, summary) values (me, ai_client(), v_action, v_args, v_basis, v_summary);
  return jsonb_build_object('waiting', true, 'summary', v_summary, 'done', 'Nothing has changed yet. The person has to approve this on the one.solar website, under Your AI, within a day.');
end;
$function$;

create or replace function public.ai_read(p_tool text, a jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_may jsonb := ai_need(p_tool);
  v_off jsonb := v_may -> 'apps_off';
  me    uuid := auth.uid();
  q     text := lower(btrim(coalesce(a ->> 'q', '')));
  v     jsonb;
  v_id  uuid;
  w     text[] := ai_words(a ->> 'q');
  s0    jsonb := case when a ->> 'subsystem' is not null then ai_org(a ->> 'subsystem') when p_tool = 'subsystem_overview' then ai_org(a ->> 'name') end;
  subs  uuid[] := case when s0 is not null then array(select jsonb_array_elements_text(s0 -> 'subs')::uuid) end;
  today date := os_day(now());
  v_fin   boolean := sees_finances() and not (v_off ? 'finances');
  v_not   jsonb := case when v_may -> 'tool' ->> 'app' in ('orders', '') then ai_not_shown() else '[]' end;
  v_many  boolean := coalesce((a ->> 'several')::boolean, false);   -- one of several opened at once: long texts are cut
  it      pm_items;
  v_season text := (select value ->> 'season' from app_settings where key = 'general');
begin
  if a ? 'q' and w = '{}' then raise exception 'Say what to look for.'; end if;
  if p_tool in ('get_item', 'get_order') then
    if jsonb_array_length(coalesce(nullif(a -> 'ids', 'null'), '[]')) > 0 then
      return jsonb_build_object(case p_tool when 'get_item' then 'items' else 'orders' end, (select jsonb_agg(ai_read(p_tool, jsonb_build_object('id', x, 'several', true)) order by o) from jsonb_array_elements_text(a -> 'ids') with ordinality j(x, o)));
    elsif btrim(coalesce(a ->> 'id', '')) = '' then raise exception '"id" is missing.'; end if;
  end if;

  if p_tool = 'whoami' then
    return (select jsonb_build_object('name', p.full_name, 'email', p.email, 'level', v_may ->> 'level', 'apps_left_out', nullif(v_off, '[]'), 'today', os_day(now()),
        'roles', (select coalesce(jsonb_agg(r.label order by r.sort), '[]') from profile_roles x join roles r on r.key = x.role where x.user_id = me and not x.auto),
        'subsystems', (select coalesce(jsonb_agg(concat_ws(' / ', d.name, s.name) order by o.main desc), '[]') from person_org o join org_divisions d on d.id = o.division_id left join org_subsystems s on s.id = o.subsystem_id where o.user_id = me))
      from profiles p where p.id = me);

  elsif p_tool = 'subsystem_overview' then
    v := subsystem_around(subs, 8);
    v := v - array(select case x when 'projects' then 'work' when 'inventory' then 'parts' when 'events' then 'dates' when 'finances' then 'budget' else x end from jsonb_array_elements_text(v_off) x);
    if v_not ?| array['request:needed_by', 'request:requester'] and v #> '{orders,rows}' is not null then
      v := jsonb_set(v, '{orders,rows}', (select coalesce(jsonb_agg(case when o.created_by = me then x.r else x.r - case when v_not ? 'request:needed_by' then 'due' else '' end - case when v_not ? 'request:requester' then 'who' else '' end end order by x.n), '[]')
        from jsonb_array_elements(v #> '{orders,rows}') with ordinality x(r, n) join requests o on o.id = (x.r ->> 'id')::uuid));
    end if;
    return jsonb_build_object('name', s0 ->> 'name', 'today', today, 'left_out', v_off) || v
      || case when v_off ? 'vault' then '{}' else jsonb_build_object('vault_projects', (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'name', n.name, 'subsystem', b.name) order by b.name, n.name), '[]')
           from vault_nodes n join org_subsystems b on b.id = n.subsystem_id where n.parent_id is null and n.archived_at is null and n.subsystem_id = any(subs))) end;

  elsif p_tool = 'spending' then
    return ai_spending(a, s0, coalesce(nullif(a ->> 'season', ''), v_season), v_fin);

  elsif p_tool = 'search' then
    v := search_everything(q, 20);
    -- an order by what's in it, and names that have the words apart ("M5 bolts" finds "Bolt, M5x20")
    if cardinality(w) > 1 or w[1] <> q then
      v := v || (select coalesce(jsonb_agg(r), '[]') from (select 'person' as kind, p.id::text as id, p.full_name as title from profiles p where is_member(p.id) and ai_has(p.full_name, w) order by 3 limit 20) r)
        || (select coalesce(jsonb_agg(r), '[]') from (select 'project' as kind, key as id, name as title, key as sub from pm_projects where ai_has(name, w) order by 3 limit 20) r)
        || (select coalesce(jsonb_agg(r), '[]') from (select 'item' as kind, key as id, key || ' · ' || title as title, category as sub from pm_items where ai_has(title, w) order by category = 'done', updated_at desc limit 20) r)
        || (select coalesce(jsonb_agg(r), '[]') from (select 'event' as kind, id::text as id, title, os_day(starts_at)::text as sub from ev_events where kind = 'event' and ai_has(title || ' ' || coalesce(location, ''), w) order by starts_at desc limit 20) r)
        || (select coalesce(jsonb_agg(r), '[]') from (select 'sponsor' as kind, id::text as id, name as title from sponsor_cards where ai_has(name, w) order by name limit 20) r)
        || (select coalesce(jsonb_agg(r), '[]') from (select 'request' as kind, request_number as id, request_number || ' · ' || title as title, request_state(o) as sub from requests o where ai_has(title, w) order by created_at desc limit 20) r);
      if inv_can_view() then
        v := v || (select coalesce(jsonb_agg(r), '[]') from (select 'part' as kind, id::text as id, name as title, sku as sub from inventory_items where status <> 'archived' and ai_has(concat_ws(' ', name, sku, mpn), w) order by name limit 20) r);
      end if;
    end if;
    v := v || (select coalesce(jsonb_agg(r), '[]') from (select distinct on (o.created_at, o.id) 'request' as kind, o.request_number as id, o.request_number || ' · ' || coalesce(nullif(o.title, ''), 'Untitled request') as title, o.status || ' · has: ' || left(x.item_name, 80) as sub
      from requests o join request_items x on x.request_id = o.id where ai_has(concat_ws(' ', x.item_name, case when ai_shows(v_not, o.created_by, 'item:part_number') then x.part_number end, case when ai_shows(v_not, o.created_by, 'item:vendor') then x.vendor end), w) order by o.created_at desc, o.id, x.position limit 20) r)
      -- 168: why it was asked for, and what was said about it
      || (select coalesce(jsonb_agg(r), '[]') from (select 'request' as kind, o.request_number as id, o.request_number || ' · ' || coalesce(nullif(o.title, ''), 'Untitled request') as title, o.status || ' · reason: ' || ai_around(o.justification, w) as sub
        from requests o where ai_shows(v_not, o.created_by, 'request:justification') and ai_has(os_picture_words(o.justification), w) order by o.created_at desc limit 20) r)
      || (select coalesce(jsonb_agg(r), '[]') from (select 'request' as kind, o.request_number as id, o.request_number || ' · ' || coalesce(nullif(o.title, ''), 'Untitled request') as title, o.status || ' · a comment: ' || ai_around(c.body, w) as sub
        from os_comments c join requests o on o.id = c.ref_id where c.kind = 'request' and c.deleted_at is null and ai_has(os_picture_words(c.body), w) order by c.created_at desc limit 20) r);
    if not (v_off ? 'vault') then
      v := v || (select coalesce(jsonb_agg(r), '[]') from (select 'vault_' || n.kind as kind, n.id::text as id, n.name as title, s.name as sub
        from vault_nodes n join org_subsystems s on s.id = n.subsystem_id
        where n.archived_at is null and ai_has(n.name, w) order by n.name limit 20) r);
    end if;
    if not (v_off ? 'evals') then
      v := v || (select coalesce(jsonb_agg(r), '[]') from (select 'eval' as kind, e.id::text as id, concat_ws(' · ', nullif(e.member_name, ''), coalesce(t.name, e.kind)) as title, concat_ws(' · ', nullif(e.semester, ''), e.status) as sub
        from evals e left join eval_types t on t.id = e.type_id
        where ai_eval_ok(e) and (ai_has(e.member_name, w) or ai_has(t.name, w)) order by e.updated_at desc limit 20) r);
    end if;
    select jsonb_agg(x order by o) into v from (
      select x, o, case when x ->> 'kind' in ('project', 'item') then 'projects' when x ->> 'kind' in ('event', 'schedule', 'poll', 'decision') then 'events' when x ->> 'kind' = 'request' then 'orders'
        when x ->> 'kind' = 'person' then 'people' when x ->> 'kind' = 'part' then 'inventory' when x ->> 'kind' = 'sponsor' then 'sponsors' when x ->> 'kind' = 'eval' then 'evals'
        when x ->> 'kind' like 'vault_%' then 'vault' end as app
      from (select distinct on (e ->> 'kind', e ->> 'id') e, n from jsonb_array_elements(v) with ordinality i(e, n) order by e ->> 'kind', e ->> 'id', n) j(x, o)) z
    where app is not null and not (v_off ? app) and (a ->> 'app' is null or app = a ->> 'app');
    if v is null and not a ? 'again' then
      if ai_loose(a ->> 'q') is not null then
        v := ai_read('search', a || jsonb_build_object('q', ai_loose(a ->> 'q'), 'again', true));
        if jsonb_array_length(v -> 'results') > 0 then return v || jsonb_build_object('looked_for', ai_loose(a ->> 'q')); end if;
        v := null;
      end if;
      -- 186: the closest, when nothing has every word
      v := ai_closest(a ->> 'q', v_off, a ->> 'app');
      if v is not null then
        return ai_list('results', v -> 'results', a) || jsonb_build_object('says', case when v -> 'complete' = 'true' then 'All the words are there, but in another form or not in one place.'
          else 'No full match: nothing has all of these words. These are the closest (five at most), and "missing" is what wasn''t found in each. Say so.'
            || case when a ->> 'app' is null and not v_off ? 'files' and exists (select 1 from sharepoint_files f where not f.is_folder and f.last_change not in ('deleted', 'gone') and ai_has(f.folder_path || '/' || f.name, ai_words(coalesce(ai_loose(a ->> 'q'), a ->> 'q'))))
              then ' Files of the team do have them all: team_files_find.' else '' end end);
      end if;
      if a ->> 'app' is null and not v_off ? 'files' and exists (select 1 from sharepoint_files f where not f.is_folder and f.last_change not in ('deleted', 'gone') and ai_has(f.folder_path || '/' || f.name, ai_words(coalesce(ai_loose(a ->> 'q'), a ->> 'q')))) then
        return '{"results": [], "total": 0, "says": "No record has these words, but files of the team do: team_files_find."}';
      end if;
    end if;
    -- each kind looks at 20 at most, so with that many there may be more
    return ai_list('results', v, a) || case when exists (select 1 from jsonb_array_elements(v) x group by x ->> 'kind' having count(*) >= 20) then '{"at_least": true}' else '{}'::jsonb end;

  elsif p_tool = 'my_work' then
    v := my_today();
    return (select jsonb_build_object('name', p.full_name, 'subsystems', (select coalesce(jsonb_agg(coalesce(s.name, d.name) order by o.main desc), '[]') from person_org o join org_divisions d on d.id = o.division_id left join org_subsystems s on s.id = o.subsystem_id where o.user_id = me)) from profiles p where p.id = me)
      || jsonb_build_object('season', v -> 'season', 'today', today, 'waiting_for_you', ai_waiting(v_off))
      || case when v_off ? 'events' then '{}' else jsonb_build_object('coming', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('kind', x -> 'kind', 'id', substring(x ->> 'href' from 'events/e/([0-9a-f-]{36})$'), 'title', x -> 'title',
          'starts_at', ai_when((x ->> 'starts_at')::timestamptz), 'ends_at', ai_when((x ->> 'ends_at')::timestamptz), 'location', x -> 'location', 'role', x -> 'role', 'answer', coalesce(x ->> 'going', case when x -> 'asks' = 'true' then 'not answered' end))) order by n), '[]') from jsonb_array_elements(v -> 'coming') with ordinality y(x, n))) end
      || case when v_off ? 'orders' then '{}' else jsonb_build_object('orders', (select coalesce(jsonb_agg(jsonb_build_object('number', x -> 'number', 'title', x -> 'title', 'status', x -> 'status') order by n), '[]') from jsonb_array_elements(v -> 'requests') with ordinality y(x, n))) end
      || case when v_off ? 'projects' then '{}' else ai_list('items', (select jsonb_agg(r) from (
           select i.key, i.title, s.name as state, i.priority, i.due_date as due, nullif(i.blocked, false) as blocked, p.name as space, count(*) over () as "of"
           from pm_items i join pm_statuses s on s.id = i.status_id join pm_projects p on p.id = i.project_id
           where i.owner_id = me and i.category <> 'done' and i.archived_at is null order by i.due_date nulls last, i.key limit 50) r), '{"more_in": "list_items with assignee me"}') end;

  elsif p_tool = 'list_items' then
    if a ->> 'space' is not null then v_id := ai_space(a ->> 'space'); end if;
    if lower(btrim(a ->> 'state')) in ('', 'open') then a := a - 'state'; end if;
    perform ai_work_state_known(lower(btrim(a ->> 'state')), v_id);
    if btrim(coalesce(a ->> 'car', '')) <> '' then a := a || jsonb_build_object('car_id', ai_work_car_said(a ->> 'car')); end if;
    if coalesce(a ->> 'finished_from', '') || coalesce(a ->> 'finished_to', '') <> '' then a := a || '{"by_finish": true}'; end if;
    if btrim(coalesce(a ->> 'assignee', '')) <> '' and lower(btrim(a ->> 'assignee')) <> 'nobody' then me := ai_person(a ->> 'assignee'); end if;
    return ai_list('items', (select jsonb_agg(r) from (
      select i.key, i.title, s.name as state, i.priority, i.due_date as due, nullif(i.blocked, false) as blocked, o.full_name as assignee, p.name as space, case when a ? 'by_finish' then os_day(i.completed_at) end as finished, count(*) over () as "of"
      from pm_items i join pm_statuses s on s.id = i.status_id join pm_projects p on p.id = i.project_id left join profiles o on o.id = i.owner_id
      where i.archived_at is null and p.archived_at is null and (v_id is null or i.project_id = v_id)
        and ((a -> 'mine' is distinct from 'true'::jsonb and btrim(coalesce(a ->> 'assignee', '')) = '') or (i.owner_id = me and lower(btrim(coalesce(a ->> 'assignee', ''))) <> 'nobody') or (lower(btrim(a ->> 'assignee')) = 'nobody' and i.owner_id is null))
        and (subs is null or coalesce(i.subsystem_id, p.subsystem_id) = any(subs) or (coalesce(i.subsystem_id, p.subsystem_id) is null and p.division_id = (s0 ->> 'division')::uuid))
        and (a ->> 'late' is null or (a ->> 'late')::boolean = coalesce(i.due_date < today and i.category <> 'done', false))
        and (a ->> 'blocked' is null or (a ->> 'blocked')::boolean = i.blocked)
        and (nullif(a ->> 'due_before', '') is null or i.due_date < (a ->> 'due_before')::date)
        and (nullif(a ->> 'changed_since', '') is null or os_day(i.updated_at) >= (a ->> 'changed_since')::date)
        and (not a ? 'car_id' or i.program_id = (a ->> 'car_id')::uuid)
        and (btrim(coalesce(a ->> 'label', '')) = '' or exists (select 1 from unnest(i.labels) l where lower(l) = lower(btrim(a ->> 'label'))))
        and (not a ? 'by_finish' or (i.category = 'done' and os_day(i.completed_at) between coalesce(nullif(a ->> 'finished_from', '')::date, '-infinity') and coalesce(nullif(a ->> 'finished_to', '')::date, 'infinity')))
        and case when a ->> 'state' is null then a ? 'by_finish' or i.category <> 'done' else lower(btrim(a ->> 'state')) in (i.category, lower(s.name)) end
      order by case when a ? 'by_finish' then i.completed_at end desc, i.due_date nulls last, i.key limit 50 + ai_skip(a)) r), a);

  elsif p_tool = 'get_item' then
    select * into it from pm_items where id = ai_item(a ->> 'id');
    v := ai_moves(it.id);
    return (select ai_lean(jsonb_build_object('key', it.key, 'title', it.title, 'state', s.name, 'space', p.name, 'type', t.name, 'priority', it.priority, 'assignee', o.full_name, 'start', it.start_date, 'due', it.due_date,
        'blocked', it.blocked, 'blocked_reason', it.blocked_reason, 'labels', to_jsonb(it.labels), 'archived', it.archived_at is not null, 'updated', ai_when(it.updated_at),
        -- the version is only given with the whole text, so a cut one can't be written back over it
        'description', case when v_many then ai_cut(it.description, 4000) else it.description end,
        'version', case when v_many and length(it.description) > 4000 then null else it.version end,
        'to_change_it', case when v_many and length(it.description) > 4000 then 'The description is cut. Open this item by itself to read all of it and to change it.' end,
        'done_means', ai_cut(it.acceptance, case when v_many then 1000 else 20000 end), 'answers', ai_answered(it, case when v_many then 1000 else 4000 end))
      || jsonb_build_object(
        'can_move_to', (select jsonb_agg(m -> 'to' order by n) from jsonb_array_elements(v) with ordinality x(m, n) where not (m ->> 'approval')::boolean),
        'moves_ask_for', (select jsonb_object_agg(m ->> 'to', m -> 'needs') from jsonb_array_elements(v) m where not (m ->> 'approval')::boolean and m ->> 'needs' is not null),
        'needs_approval', (select jsonb_agg(m -> 'to' order by n) from jsonb_array_elements(v) with ordinality x(m, n) where (m ->> 'approval')::boolean),
        'waits_for_approval', exists (select 1 from pm_approvals x where x.item_id = it.id and x.status = 'pending'),
        'steps', (select jsonb_agg(jsonb_build_object('n', c.n, 'step', c.text, 'done', c.done) order by c.n) from (select c.*, row_number() over (order by c.sort, c.id) as n from pm_checklist c where c.item_id = it.id) c),
        'files', (select jsonb_agg(r) from (
            select coalesce(nullif(x.label, ''), nullif(x.file_name, ''), 'A file') as name, coalesce(x.url, x.folder, 'on the item''s page') as at, (select q.name from ai_questions(it.type_id) q where q.key = 'cf.' || x.field_key limit 1) as answers
            from attachments x where x.pm_item_id = it.id and x.picture is null and not (v_off ? 'files' and coalesce(x.url, '') ~* 'sharepoint\.com')
            union all
            select coalesce(nullif(y.title, ''), y.url), y.url, null from pm_resource_links l join pm_resources y on y.id = l.resource_id where l.item_id = it.id and not (v_off ? 'files' and y.url ~* 'sharepoint\.com') limit 50) r),
        'pinned', (select jsonb_agg(jsonb_build_object('by', w.full_name, 'at', ai_when(c.created_at), 'text', ai_cut(c.body, case when v_many then 1000 else 2000 end)) order by c.pinned_at)
          from (select * from pm_comments c where c.item_id = it.id and c.deleted_at is null and c.pinned_at is not null order by c.pinned_at desc limit 10) c left join profiles w on w.id = c.author_id),
        'comments', (select jsonb_agg(jsonb_build_object('by', w.full_name, 'at', ai_when(c.created_at), 'text', ai_cut(c.body, case when v_many then 2000 else 10000 end)) order by c.created_at)
          from (select * from pm_comments c where c.item_id = it.id and c.deleted_at is null and c.pinned_at is null order by c.created_at desc limit case when v_many then 10 else 20 end) c left join profiles w on w.id = c.author_id),
        'comments_in_all', (select nullif(count(*), 0) from pm_comments c where c.item_id = it.id and c.deleted_at is null having count(*) > case when v_many then 10 else 20 end),
        'page', case when not v_many then ai_url('projects/#/projects/item/' || it.key) end) || ai_work_ties(it, v_many))
      from pm_statuses s, pm_projects p, pm_types t left join profiles o on o.id = it.owner_id where s.id = it.status_id and p.id = it.project_id and t.id = it.type_id);

  elsif p_tool = 'evals' then return ai_evals(a);   --M
  elsif p_tool = 'scope_map' then return ai_scope_map(a ->> 'q');   --K

  elsif p_tool in ('vault_list', 'vault_find') then
    v_id := (a ->> 'parent')::uuid;
    if v_id is not null and not exists (select 1 from vault_nodes where id = v_id and kind <> 'file' and archived_at is null) then raise exception 'That isn''t a folder in the Vault.'; end if;
    return ai_list('entries', (
      with recursive live as (   -- something in a removed folder is removed too
        select n.*, n.name as place from vault_nodes n where n.parent_id is null and n.archived_at is null
        union all select n.*, l.place || ' / ' || n.name from vault_nodes n join live l on n.parent_id = l.id where n.archived_at is null)
      select jsonb_agg(r) from (
        select n.id, n.kind, n.name, s.name as subsystem, n.place, nullif(n.link, '') as link, nullif(n.path, '') as path, nullif(n.number, '') as number, nullif(n.rev, '') as rev, nullif(n.state, '') as state, count(*) over () as "of"
        from live n join org_subsystems s on s.id = n.subsystem_id
        where case when p_tool = 'vault_list' then n.parent_id is not distinct from v_id
          else ai_has(concat_ws(' ', n.name, n.number, n.path), w) end
        order by s.name, n.sort, n.name, n.id limit 50 + ai_skip(a)) r), a);

  elsif p_tool = 'list_events' then
    return ai_list('events', (select jsonb_agg(r) from (
      select e.id, e.title, ai_when(e.starts_at) as starts_at, ai_when(e.ends_at) as ends_at, e.location, ai_cut(e.notes, 500) as notes, nullif(e.cancelled_at is not null, false) as cancelled,
        coalesce((select x.answer from ev_rsvps x where x.event_id = e.id and x.user_id = me), case when e.cancelled_at is null and e.ask_rsvp and exists (select 1 from ev_invitees x where x.event_id = e.id and x.user_id = me) then 'not answered' end) as my_answer, count(*) over () as "of"
      from ev_events e where e.kind = 'event' and (coalesce(e.ends_at, e.starts_at + interval '2 hours') > now() or coalesce(a ->> 'from', '') <> '' or nullif(a ->> 'to', '')::date < today)
        and (nullif(a ->> 'from', '') is null or os_day(coalesce(e.ends_at, e.starts_at)) >= (a ->> 'from')::date) and (nullif(a ->> 'to', '') is null or os_day(e.starts_at) <= (a ->> 'to')::date)
        and (a ->> 'q' is null or ai_has(concat_ws(' ', e.title, e.location, os_picture_words(e.notes)), w))
      order by case when coalesce(a ->> 'from', '') = '' and nullif(a ->> 'to', '')::date < today then e.starts_at end desc, e.starts_at, e.id limit 50 + ai_skip(a)) r), a);

  elsif p_tool = 'list_orders' then
    return ai_list('orders', (select jsonb_agg(r) from (
      select o.request_number as number, ai_cut(o.title, 120) as title, request_state(o) as status, nullif(o.already_paid, false) as already_paid_by_a_member, case when ai_shows(v_not, o.created_by, 'request:requester') then o.requester end as requester,
        case when ai_shows(v_not, o.created_by, 'request:subsystem') then o.subsystem end as subsystem, nullif(ai_order_category(o, v_fin, v_not), '') as category, o.priority,
        case when ai_shows(v_not, o.created_by, 'request:needed_by') then o.needed_by end as needed_by, o.season, os_day(o.created_at) as asked,
        (select round(coalesce(sum(order_line_total(quantity, unit_price) + coalesce(shipping_cost, 0)), 0), 2) from request_items x where x.request_id = o.id) as total, count(*) over () as "of"
      from requests o where (a ->> 'state' is null or o.status = a ->> 'state')
        and (subs is null or ai_order_within(o, s0, v_fin, v_not)) and (a ->> 'category' is null or lower(btrim(ai_order_category(o, v_fin, v_not))) = lower(btrim(a ->> 'category')))
        and (a ->> 'season' is null or a ->> 'season' = 'all' or o.season = a ->> 'season') and (a ->> 'requester' is null or (ai_shows(v_not, o.created_by, 'request:requester') and ai_has(o.requester, ai_words(a ->> 'requester'))))
        and (nullif(a ->> 'from', '') is null or os_day(o.created_at) >= (a ->> 'from')::date) and (nullif(a ->> 'to', '') is null or os_day(o.created_at) <= (a ->> 'to')::date)
        and (a ->> 'vendor' is null or (ai_shows(v_not, o.created_by, 'item:vendor') and exists (select 1 from request_items x where x.request_id = o.id and ai_same_vendor(x.vendor, a ->> 'vendor'))))
        and (a ->> 'q' is null or ai_has(o.title, w) or exists (select 1 from request_items x where x.request_id = o.id
          and ai_has(concat_ws(' ', x.item_name, case when ai_shows(v_not, o.created_by, 'item:part_number') then x.part_number end, case when ai_shows(v_not, o.created_by, 'item:vendor') then x.vendor end), w)))
        and (a -> 'not_arrived' is distinct from 'true'::jsonb or (o.status = 'Ordered' and (exists (select 1 from request_items x where x.request_id = o.id and x.arrived_on is null) or not exists (select 1 from request_items x where x.request_id = o.id))))
      order by o.created_at desc, o.id limit 50 + ai_skip(a)) r), a)
      || ai_not_shown_says(v_not, array_remove(array[case when a ? 'vendor' or a ? 'q' then 'item:vendor' end, case when a ? 'q' then 'item:part_number' end, 'request:requester', 'request:subsystem', 'request:needed_by', 'request:' || ai_line_field()], null));

  elsif p_tool = 'get_order' then
    v_id := ai_order(a ->> 'id');
    return (select ai_lean(jsonb_build_object('number', o.request_number, 'title', o.title, 'status', request_state(o), 'priority', o.priority,
        'requester', case when ai_shows(v_not, o.created_by, 'request:requester') then o.requester end, 'subsystem', case when ai_shows(v_not, o.created_by, 'request:subsystem') then o.subsystem end,
        'category', ai_order_category(o, v_fin, v_not), 'needed_by', case when ai_shows(v_not, o.created_by, 'request:needed_by') then o.needed_by end,
        'justification', case when ai_shows(v_not, o.created_by, 'request:justification') then ai_cut(o.justification, case when v_many then 2000 else 20000 end) end, 'season', o.season, 'created', ai_when(o.created_at))
      || jsonb_build_object('total', (select coalesce(sum(order_line_total(quantity, unit_price) + coalesce(shipping_cost, 0)), 0) from request_items x where x.request_id = o.id),
        'items', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('name', x.item_name, 'vendor', case when ai_shows(v_not, o.created_by, 'item:vendor') then x.vendor end, 'part_number', case when ai_shows(v_not, o.created_by, 'item:part_number') then x.part_number end,
            'link', case when ai_shows(v_not, o.created_by, 'item:product_link') then ai_link(x.product_link) end, 'quantity', case when ai_shows(v_not, o.created_by, 'item:quantity') then x.quantity end, 'unit_price', case when ai_shows(v_not, o.created_by, 'item:unit_price') then x.unit_price end,
            'shipping', case when ai_shows(v_not, o.created_by, 'item:shipping_cost') then x.shipping_cost end, 'notes', case when ai_shows(v_not, o.created_by, 'item:notes') then ai_cut(x.notes, 500) end, 'arrived_on', x.arrived_on)) order by x.position), '[]')
          from (select * from request_items x where x.request_id = o.id order by x.position limit 50) x),
        'items_in_all', (select count(*) from request_items x where x.request_id = o.id having count(*) > 50),
        'decisions', (select jsonb_agg(ai_lean(jsonb_build_object('by', x.approver, 'decision', x.decision, 'comment', ai_cut(x.comment, case when v_many then 1000 else 5000 end), 'at', ai_when(x.created_at))) order by x.created_at) from approvals x where x.request_id = o.id),
        'ordered', (select ai_lean(jsonb_build_object('on', x.order_date, 'order_number', x.department_order_number, 'received', x.received_date)) from order_information x where x.request_id = o.id and not o.already_paid),
        'already_paid', case when o.already_paid then ai_lean(jsonb_build_object('note', case when o.team_card then 'Bought with the team card, so nobody is owed for it. There is nothing to order or receive.' else 'A member paid for this themself. There is nothing to order or receive.' end, 'by', case when ai_shows(v_not, o.created_by, 'request:requester') then o.paid_by_name end, 'on', o.paid_on, 'paid_back_on', o.paid_back_on)) end,
        'comments', (select jsonb_agg(jsonb_build_object('by', x.author_name, 'at', ai_when(x.created_at), 'text', ai_cut(x.body, case when v_many then 2000 else 5000 end)) order by x.created_at)
          from (select * from os_comments x where x.kind = 'request' and x.ref_id = o.id and x.deleted_at is null order by x.created_at desc limit case when v_many then 10 else 20 end) x),
        'comments_in_all', (select count(*) from os_comments x where x.kind = 'request' and x.ref_id = o.id and x.deleted_at is null having count(*) > case when v_many then 10 else 20 end)))
      || ai_order_more(o, v_fin, v_not) || ai_work_linked('order', o.id, v_many) || case when o.created_by = me then '{}' else ai_not_shown_says(v_not, array(select jsonb_array_elements_text(v_not))) end
      from requests o where o.id = v_id);

  elsif p_tool = 'budget_summary' then
    v := budget_use(null);   -- refuses anyone who can't see Finances
    return jsonb_build_object('season', (select value ->> 'season' from app_settings where key = 'general'), 'budgets', (select coalesce(jsonb_agg(b || jsonb_build_object('used', round((b ->> 'used')::numeric, 2), 'pending', round((b ->> 'pending')::numeric, 2), 'parent', (select value -> 'budgets' -> 'parents' ->> (b ->> 'value') from app_settings where key = 'workflow_open')) order by o), '[]') from jsonb_array_elements(v) with ordinality y(b, o)),
      'funding', ai_funding(v_season, not (v_off ? 'sponsors')))
      || case when v_off ? 'sponsors' then jsonb_build_object('left_out', 'What sponsors gave: the team left Sponsors out for AIs.') else '{}' end;

  elsif p_tool = 'inventory_find' then
    if not inv_can_view() then raise exception 'This person can''t see the inventory.'; end if;
    return ai_list('parts', (select jsonb_agg(r) from (
      select i.id, i.sku, i.name, i.manufacturer, i.mpn, i.unit, i.status, i.unit_cost, case when count(*) over () <= 3 then ai_cut(i.description, 300) end as description, case when count(*) over () <= 3 then ai_work_linked('inventory', i.id, true) -> 'work' end as work, count(*) over () as "of",
        ai_part_usable(i.id) as available, nullif((select coalesce(sum(s.qty), 0) from inventory_stock s where s.item_id = i.id and s.status = 'available') - ai_part_usable(i.id), 0) as expired_or_bad,
        (select coalesce(jsonb_agg(jsonb_build_object('where', x.name, 'qty', x.qty, 'status', x.status)), '[]') from (select l.name, s.status, sum(s.qty) as qty from inventory_stock s join inventory_locations l on l.id = s.location_id
          where s.item_id = i.id and s.qty <> 0 group by 1, 2 order by 3 desc limit 10) x) as places
      from inventory_items i where i.status <> 'archived' and ai_has(concat_ws(' ', i.name, i.sku, i.mpn, i.manufacturer), w)
      order by i.name, i.id limit 50 + ai_skip(a)) r), a);

  elsif p_tool = 'people_find' then
    if s0 is null and a ->> 'q' is null and a ->> 'role' is null then raise exception 'Say a name, a subsystem or a role.'; end if;
    return ai_list('people', (select jsonb_agg(r) from (
      select p.full_name as name, p.email,
        (select jsonb_agg(x.label order by x.sort) from profile_roles y join roles x on x.key = y.role where y.user_id = p.id and not y.auto) as roles,
        (select jsonb_agg(concat_ws(' / ', d.name, s.name) order by o.main desc) from person_org o join org_divisions d on d.id = o.division_id left join org_subsystems s on s.id = o.subsystem_id where o.user_id = p.id) as subsystems,
        (select jsonb_agg(coalesce(b.name, d.name) order by coalesce(b.name, d.name)) from person_org o join org_divisions d on d.id = o.division_id left join org_subsystems b on b.id = o.subsystem_id where o.user_id = p.id and o.leads) as leads, count(*) over () as "of"
      from profiles p where is_member(p.id) and (a ->> 'q' is null or ai_has(concat_ws(' ', p.full_name, p.email), w))
        and (s0 is null or exists (select 1 from person_org o where o.user_id = p.id and (o.subsystem_id = any(subs) or (o.subsystem_id is null and o.division_id = (s0 ->> 'division')::uuid))))
        and (a ->> 'role' is null or exists (select 1 from profile_roles y join roles x on x.key = y.role where y.user_id = p.id and ai_has(x.label, ai_words(a ->> 'role'))))
      order by p.full_name, p.id limit 50 + ai_skip(a)) r), a);

  elsif p_tool = 'team_files_find' then
    -- nothing with these words in its name: with the folders, and the words' beginnings
    if not exists (select 1 from sharepoint_files f where not f.is_folder and f.last_change not in ('deleted', 'gone') and ai_has(f.name, w)) then
      w := ai_words(coalesce(ai_loose(a ->> 'q'), a ->> 'q'));
      return ai_list('files', (select jsonb_agg(r) from (
        select f.name, f.folder_path as folder, f.link, os_day(f.modified_at) as changed, count(*) over () as "of" from sharepoint_files f
        where not f.is_folder and f.last_change not in ('deleted', 'gone') and ai_has(f.folder_path || '/' || f.name, w)
        order by (select count(*) from unnest(w) x where strpos(lower(f.name), x) > 0) desc, f.modified_at desc nulls last, f.library, f.item_id limit 50 + ai_skip(a)) r), a)
        || jsonb_build_object('looked_for', array_to_string(w, ' ') || ', also in the names of folders');
    end if;
    return ai_list('files', (select jsonb_agg(r) from (
      select f.name, f.folder_path as folder, f.link, os_day(f.modified_at) as changed, count(*) over () as "of" from sharepoint_files f
      where not f.is_folder and f.last_change not in ('deleted', 'gone') and ai_has(f.name, w)
      order by f.modified_at desc nulls last, f.library, f.item_id limit 50 + ai_skip(a)) r), a);
  end if;
  raise exception 'There is no such tool.';
end;
$function$;

create or replace function public.aix_people_who_may(a jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare v_words text[] := ai_words(coalesce(a ->> 'q', '')); v jsonb; k text := case when a ? 'position' then aix_role(a ->> 'position') end;
begin
  perform ai_team_only();
  if k in ('guest', 'alumni') then   -- not on the team: nothing of what a Member may, and their names only for those who look after them
    return (select jsonb_build_object('position', r.label, 'on_the_team', false, 'may', (select coalesce(jsonb_agg(coalesce(p.label, x.permission) order by p.sort, x.permission), '[]') from role_permissions x left join permissions p on p.key = x.permission where x.role = k),
      'people', case when has_permission('users.manage') or k = 'guest' and has_permission('people.accept') then (select coalesce(jsonb_agg(aix_name(u.user_id) order by aix_name(u.user_id)), '[]') from profile_roles u where u.role = k) else to_jsonb('Only people who manage people see who they are.'::text) end) from roles r where r.key = k);
  end if;
  if a ? 'position' then
    return (select jsonb_build_object('position', r.label, 'may', (select coalesce(jsonb_agg(coalesce(p.label, x.permission) order by p.sort, x.permission), '[]') from (select distinct permission from role_permissions where role in (r.key, 'member') or (role = 'eboard' and r.in_eboard and role_gives(r.eboard_evals, permission))) x left join permissions p on p.key = x.permission),
      'people', (select coalesce(jsonb_agg(aix_name(u.user_id) order by aix_name(u.user_id)), '[]') from profile_roles u where u.role = r.key and is_member(u.user_id))) || case when r.in_eboard then '{"part_of_the_eboard": true}'::jsonb else '{}' end from roles r where r.key = k);
  end if;
  if v_words = '{}' then
    return jsonb_build_object('positions', (select jsonb_agg(ai_lean(jsonb_build_object('position', r.label, 'people', (select count(*) from profile_roles u where u.role = r.key and is_member(u.user_id)))) order by r.sort, r.label) from roles r where r.key not in ('guest', 'alumni')),
      'permissions', (select string_agg(label, ', ' order by sort, key) from permissions), 'note', 'Ask with q (like "approve") or position for who may do what.');
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('permission', p.label, 'means', p.description, 'positions', (select string_agg(r.label, ', ' order by r.sort, r.key) from role_permissions x join roles r on r.key = x.role where x.permission = p.key),
    'people', case when exists (select 1 from role_permissions where role = 'member' and permission = p.key) then '"Everyone on the team"'::jsonb else (select coalesce(jsonb_agg(distinct aix_name(u.user_id)), '[]') from profile_roles u join role_permissions x on x.role = u.role and x.permission = p.key and role_gives(u.in_evals or not u.auto, x.permission) where is_member(u.user_id)) end, 'of', p.of) order by p.sort, p.key), '[]') into v
  from (select *, count(*) over () as of from permissions where ai_has(key || ' ' || label || ' ' || coalesce(description, ''), v_words) order by sort, key limit 50 + ai_skip(a)) p;
  return ai_list('permissions', v, a);
end;
$function$;

create or replace function public.aix_people_accept_shows(a jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare u uuid := aix_anyone(a ->> 'person'); w record; v_roles text[] := array(select aix_role(x) from aix_texts(a -> 'roles') x); v_lead jsonb; v_role boolean := aix_lead_role() = any(array(select aix_role(x) from aix_texts(a -> 'roles') x));
begin
  perform ai_team_only();
  v_lead := aix_lead_rows(u, case when a ?| array['join', 'main'] then aix_places_after(u, a) else '[]' end, v_role, v_role);
  if is_member(u) then raise exception '% is on the team already.', aix_name(u); end if;
  select * into w from waiting_people() where id = u;
  v_roles := eboard_given(u, v_roles);
  if w.id is null then raise exception '% isn''t waiting to join.', aix_name(u); end if;
  return jsonb_build_object('title', 'Accept this person into the team?', 'yes', 'Accept', 'name', aix_name(u), 'link', 'admin/#/admin/users', 'before', 'Waiting to join', 'after', 'On the team: ' || aix_role_names(coalesce(nullif(v_roles, '{}'), array['member'])),
    'rows', aix_rows('Email', w.email, 'Subsystems', case when a ?| array['join', 'main'] then aix_places_say(aix_places_after(u, a)) end, 'Removed before', (select string_agg(os_day(r.removed_at) || coalesce(': ' || nullif(r.note, ''), ''), ' · ' order by r.removed_at) from removed_people r where lower(r.email) = lower(w.email) and r.cleared_at is null)) || v_lead,
    'warning', 'They can open the team''s pages from then on.' || aix_lead_warning(v_lead), 'twice', true, 'record', jsonb_build_object('table', 'profiles', 'id', u), 'print', ai_version(to_jsonb(aix_roles_of(u))), 'fields', a || jsonb_build_object('person', u) || case when a ? 'roles' then jsonb_build_object('roles', to_jsonb(v_roles)) else '{}' end || case when a ?| array['join', 'main'] then jsonb_build_object('places', aix_places_after(u, a)) else '{}' end);
end;
$function$;

create or replace function public.aix_people_leave_shows(a jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare u uuid := aix_anyone(a ->> 'person'); v_what text := a ->> 'what'; v_former boolean := 'alumni' = any(aix_roles_of(aix_anyone(a ->> 'person'))); v_roles text[] := array(select aix_role(x) from aix_texts(a -> 'roles') x); v_held jsonb;
begin
  perform ai_team_only();
  if v_what = 'back' then v_roles := eboard_given(u, v_roles); end if;
  if v_what <> 'back' then perform aix_not_with(a, '{roles}', v_what); end if;
  if v_what not in ('graduated', 'left') then perform aix_not_with(a, '{note_for_the_log}', v_what); end if;
  if v_what in ('graduated', 'left') then
    if v_former then raise exception '% has left the team already.', aix_name(u); end if;
    if u = auth.uid() then raise exception 'You can''t deactivate yourself. Ask someone else who manages people.'; end if;
    v_held := aix_held(u);
  elsif not v_former then raise exception '% hasn''t left the team.', aix_name(u); end if;
  return jsonb_build_object('title', case v_what when 'graduated' then 'Make this person an alum?' when 'left' then 'Take this person off the team?' when 'back' then 'Let this person back in?' when 'alum' then 'Mark as an alum?' else 'Not an alum after all?' end,
    'yes', case v_what when 'graduated' then 'They graduated' when 'left' then 'Take them off the team' when 'back' then 'Let them back in' when 'alum' then 'Mark as alum' else 'Take the mark away' end, 'name', aix_name(u), 'link', 'people/#/people/' || u,
    'before', case when v_former then 'Not on the team' else aix_role_names(aix_roles_of(u)) end, 'after', case v_what when 'back' then aix_role_names(coalesce(nullif(v_roles, '{}'), array['member'])) when 'left' then 'Not on the team' when 'not_alum' then 'Not on the team, no Alumni page' else 'Alumni: opens the Alumni page only' end,
    'rows', aix_rows('Note', a ->> 'note_for_the_log', 'Still holds', (select nullif(string_agg((g ->> 'n') || ' ' || replace(aix_held_word(g ->> 'kind'), '_', ' '), ', '), '') from jsonb_array_elements(coalesce((v_held -> 'groups') || (v_held -> 'others'), '[]')) g)),
    'warning', case when v_what in ('graduated', 'left') then 'They lose every role and access to the team''s pages. Their history stays, and they can be let back in. Hand over their work first.' when v_what = 'back' then 'They can open the team''s pages again.' end, 'twice', true,
    'record', jsonb_build_object('table', 'profiles', 'id', u), 'print', ai_version(to_jsonb(aix_roles_of(u))), 'fields', a || jsonb_build_object('person', u) || case when a ? 'roles' then jsonb_build_object('roles', to_jsonb(v_roles)) else '{}' end);
end;
$function$;

create or replace function public.aix_admin_position(a jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare w text := a ->> 'action'; f jsonb := aix_admin_position_shows(a) -> 'fields'; k text := f ->> 'position';
begin
  perform ai_team_only();
  case w when 'add' then perform create_role(a ->> 'new_name'); when 'rename' then perform rename_role(k, a ->> 'new_name'); when 'delete' then perform delete_role(k);
    when 'eboard' then perform set_role_eboard(k, true, null); when 'not_eboard' then perform set_role_eboard(k, false, null);
    else perform set_permission_matrix(jsonb_build_object(k, (select coalesce(jsonb_agg(p), '[]') from (select permission as p from role_permissions where role = k and permission <> f ->> 'permission' union select f ->> 'permission' where w = 'allow') x))); end case;
  return '{}';
end;
$function$;

create or replace function public.aix_admin_position_shows(a jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare w text := a ->> 'action'; k text; l text; p text; v_has boolean; v_who jsonb;
begin
  perform ai_team_only();
  perform aix_admin_only('roles.edit', 'edit roles and permissions');
  if w = 'add' then perform aix_not_with(a, '{position,permission}', w); elsif w in ('rename', 'delete', 'eboard', 'not_eboard') then perform aix_not_with(a, '{permission}', w); end if;
  if w not in ('add', 'rename') then perform aix_not_with(a, '{new_name}', w); elsif btrim(coalesce(a ->> 'new_name', '')) = '' then raise exception 'Give the new_name.'; end if;
  if w = 'add' then return jsonb_build_object('title', 'Add this role?', 'yes', 'Add it', 'name', a ->> 'new_name', 'link', 'admin/#/admin/roles', 'before', 'Not there', 'after', 'A role that may do nothing extra yet', 'fields', a); end if;
  if not a ? 'position' then raise exception 'Say which role.'; end if;
  k := aix_role(a ->> 'position'); select label into l from roles where key = k;
  select coalesce(jsonb_agg(aix_name(user_id) order by aix_name(user_id)), '[]') into v_who from profile_roles where role = k;
  if w in ('eboard', 'not_eboard') then
    v_has := (select in_eboard from roles where key = k);
    select coalesce(jsonb_agg(aix_name(x) order by aix_name(x)), '[]') into v_who from unnest(eboard_would(k, w = 'eboard')) x;
    if v_has = (w = 'eboard') then raise exception 'It is like that already.'; end if;
    return jsonb_build_object('title', case when v_has then 'Take this position off the E-board?' else 'Make this position part of the E-board?' end, 'yes', case when v_has then 'Take it off' else 'Make it part' end, 'name', l, 'link', 'admin/#/admin/roles', 'before', aix_yes(v_has), 'after', aix_yes(not v_has),
      'rows', aix_rows(case when v_has then 'Leave the E-board' else 'Join the E-board' end, jsonb_array_length(v_who)::text), 'items', v_who,
      'warning', 'Whoever has this position ' || case when v_has then 'loses' else 'gets' end || ' what the E-board may do.', 'twice', true, 'print', v_who, 'fields', a || jsonb_build_object('position', k));
  end if;
  if w in ('allow', 'disallow') then
    if not a ? 'permission' then raise exception 'Say which permission.'; end if;
    p := aix_permission(a ->> 'permission'); v_has := exists (select 1 from role_permissions where role = k and permission = p);
    if v_has = (w = 'allow') then raise exception 'It is like that already.'; end if;
    return jsonb_build_object('title', case w when 'allow' then 'Let everyone in this role do this?' else 'Take this permission from this role?' end, 'yes', case w when 'allow' then 'Allow it' else 'Take it away' end, 'name', l || ': ' || (select label from permissions where key = p), 'link', 'admin/#/admin/roles', 'before', aix_yes(v_has), 'after', aix_yes(not v_has), 'rows', aix_rows('What it lets them do', (select description from permissions where key = p), 'People in this role now', jsonb_array_length(v_who)::text), 'items', v_who,
      'warning', 'This is for everyone who has or gets this role.', 'twice', true, 'print', (select jsonb_agg(permission order by permission) from role_permissions where role = k), 'fields', a || jsonb_build_object('position', k, 'permission', p));
  end if;
  return jsonb_build_object('title', case w when 'rename' then 'Rename this role?' else 'Delete this role?' end, 'yes', case w when 'rename' then 'Rename it' else 'Delete it' end, 'name', l, 'link', 'admin/#/admin/roles', 'before', l, 'after', case w when 'rename' then a ->> 'new_name' else 'Gone' end, 'items', case when w = 'delete' then v_who else '[]' end,
    'warning', case when w = 'delete' then 'Everyone listed loses it and what it lets them do. This can''t be undone.' end, 'twice', w = 'delete', 'print', v_who, 'fields', a || jsonb_build_object('position', k));
end;
$function$;


select public.ai_abilities_add($json$[
 {"name":"admin_position","app":"","kind":"prepare","title":"Change a role or what it may do","description":"Add, rename or delete a role, give it or take from it one permission, or make it part of the E-board or not (action eboard, not_eboard).","words":"admin position permission rights eboard board","props":{"action":{"type":"string","enum":["add","rename","delete","allow","disallow","eboard","not_eboard"]},"position":{"type":"string","maxLength":60,"description":"The role"},"new_name":{"type":"string","maxLength":60},"permission":{"type":"string","maxLength":120,"description":"Its label, from people_who_may"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["action"],"permissions":["roles.edit"]}
]$json$);

-- ---- The team as it is now ---------------------------------------------------
-- By key or by name, since some of these were added by hand. One that isn't there is left out.
update public.roles set in_eboard = true
where key not in ('member', 'guest', 'alumni', 'eboard', 'admin')
  and (key in ('president', 'vp', 'secretary', 'treasurer', 'integration_pm', 'coordinator', 'ce')
    or lower(trim(label)) in ('president', 'vice president', 'secretary', 'treasurer', 'integration project manager', 'business coordinator', 'chief engineer'));

do $$
declare r record;
begin
  for r in select distinct q.user_id from profile_roles q join roles x on x.key = q.role and x.in_eboard order by 1 loop
    perform eboard_settle(r.user_id);
  end loop;
  perform eboard_record();
end $$;

select public.migration_done(200, '200_eboard_by_position.sql');
