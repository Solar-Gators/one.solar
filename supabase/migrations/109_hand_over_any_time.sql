select public.migration_begin(109);

-- =============================================================================
-- 109: Hand over a role any time of the year, not only when the season changes
-- =============================================================================
--
--   1. hand_over_role_now(): the person who has a role gives it to their successor right away (My account). Same limits
--      as 108: only a role you have, only to someone on the team, and you don't keep a copy. It is in Role changes.
--      The successor can hand it back the same way.
--   2. Whoever leads more than one subsystem keeps the others: they leave only the one they hand over. The season start
--      took the role away altogether; it follows the same rule now, and its Undo puts the place back.
--   3. Picks for the next season that the hand-over makes out of date are dropped.
--   Nothing stored before this is changed.
-- =============================================================================

/**
 * p_user stops leading p_sub but still is in another subsystem, so keeps the role: take them out of p_sub.
 * Returns the place they left (for Undo), or null when this is their only one and the role itself has to go.
 */
create or replace function public.leave_led_subsystem(p_user uuid, p_sub uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v person_org;
begin
  if not exists (select 1 from person_org o join org_subsystems s on s.id = o.subsystem_id and s.archived_at is null
                 where o.user_id = p_user and o.subsystem_id <> p_sub) then return null; end if;
  delete from person_org where user_id = p_user and subsystem_id = p_sub returning * into v;
  if v.id is null then return null; end if;
  if v.main then
    update person_org set main = true where id = (select o.id from person_org o join org_subsystems s on s.id = o.subsystem_id and s.archived_at is null
      where o.user_id = p_user order by s.name limit 1);
  end if;
  return to_jsonb(v);
end;
$$;

/**
 * The people part of the plan: new leads first, then graduates and leavers (so the last Treasurer is replaced before
 * they go). Each one on its own, by the same rules as Admin → Users; returns what couldn't be done, in words.
 * Safe to run again: what's done is skipped. 108: a role its holder handed over themselves needs nobody else's permission.
 * 109: whoever leads another subsystem too leaves only the one handed over.
 */
create or replace function public.season_apply_people(p_change bigint, p_season text)
returns text[]
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_plan    jsonb := coalesce((select choices from season_plans where season = p_season), '{}');
  v_failed  text[] := '{}';
  v_lead    text := eval_seed_key('subsystem_lead');
  v_problem text;
  v_was     text[];
  v_from    uuid;
  v_to      uuid;
  v_sub     uuid;
  v_role    text;
  v_rows    jsonb;
  r         record;
  v_ok      boolean;
  v_left    jsonb;
  -- who held what before this run: a hand-over counts only from someone who really has the role
  v_held    text[] := (select array_agg(user_id || '|' || role) from profile_roles);
begin
  for r in select x from jsonb_array_elements(season_leads(p_season)) x loop
    v_role := r.x ->> 'role';
    v_from := nullif(r.x ->> 'from', '')::uuid;
    v_to := nullif(r.x ->> 'to', '')::uuid;
    v_sub := nullif(r.x ->> 'sub', '')::uuid;
    continue when v_to is null or v_to is not distinct from v_from or not exists (select 1 from roles where key = v_role);
    begin
      -- nothing left to do?
      if not exists (select 1 from profile_roles where user_id = v_to and role = v_role)
         or (v_from is not null and exists (select 1 from profile_roles where user_id = v_from and role = v_role)
             and (v_role is distinct from v_lead or exists (select 1 from person_org where user_id = v_from and subsystem_id is not distinct from v_sub))) then
        if not is_member(v_to) then raise exception 'they''re not on the team any more'; end if;
        v_ok := v_from || '|' || v_role = any(v_held) and exists (select 1 from season_handovers h
          where h.season = p_season and h.role = v_role and h.sub is not distinct from v_sub and h.from_user = v_from and h.to_user = v_to)
          and (v_sub is null or exists (select 1 from person_org where user_id = v_from and subsystem_id = v_sub));
        if v_ok is not true then
          -- the rules of set_user_roles (044)
          if not has_permission('users.manage') then raise exception 'needs someone who can manage people'; end if;
          if auth.uid() in (v_to, v_from) and not is_admin() then raise exception 'You can''t change your own roles. Ask an Admin.'; end if;
          v_problem := role_change_problem(v_role);
          if v_problem <> '' then raise exception '%', v_problem; end if;
          if (is_admin(v_to) or is_admin(v_from)) and not is_admin() then raise exception 'Only an Admin can change an Admin''s roles.'; end if;
        end if;
        perform set_config('onesolar.roles_logged', 'on', true);
        if not exists (select 1 from profile_roles where user_id = v_to and role = v_role) then
          v_was := roles_of(v_to);
          insert into profile_roles (user_id, role) values (v_to, v_role);
          perform log_role_change(v_to, v_was, roles_of(v_to), 'new season', p_season || case when v_ok then ' · handed over by ' || coalesce((select full_name from profiles where id = v_from), 'the person who had it') else '' end);
          perform season_note(p_change, 'roles', jsonb_build_array(jsonb_build_object('user', v_to, 'was', to_jsonb(v_was), 'now', to_jsonb(roles_of(v_to)))));
        end if;
        if v_from is not null and exists (select 1 from profile_roles where user_id = v_from and role = v_role) then
          v_left := case when v_role = v_lead and v_sub is not null then leave_led_subsystem(v_from, v_sub) end;
          if v_left is not null then perform season_note(p_change, 'left', jsonb_build_array(v_left)); end if;
          v_was := roles_of(v_from);
          if v_left is null then
            insert into profile_roles (user_id, role) values (v_from, 'member') on conflict do nothing;
            delete from profile_roles where user_id = v_from and role = v_role;
            perform log_role_change(v_from, v_was, roles_of(v_from), 'new season', p_season || case when v_ok then ' · handed over by ' || coalesce((select full_name from profiles where id = v_from), 'the person who had it') else '' end);
            perform season_note(p_change, 'roles', jsonb_build_array(jsonb_build_object('user', v_from, 'was', to_jsonb(v_was), 'now', to_jsonb(roles_of(v_from)))));
          end if;
        end if;
        perform set_config('onesolar.roles_logged', 'off', true);
        perform assert_someone_can_manage_users();
      end if;
      if v_role = v_lead and v_sub is not null then
        with put as (
          insert into person_org (user_id, division_id, subsystem_id, main, updated_by_name)
          select v_to, s.division_id, s.id, not exists (select 1 from person_org where user_id = v_to and main), coalesce(my_display_name(), '')
          from org_subsystems s where s.id = v_sub and not exists (select 1 from person_org where user_id = v_to and subsystem_id = v_sub)
          returning id)
        select jsonb_agg(id) into v_rows from put;
        if v_rows is not null then perform season_note(p_change, 'places', v_rows); end if;
        with led as (
          update pm_projects set lead_id = v_to, version = version + 1, updated_at = now()
          where subsystem_id = v_sub and archived_at is null and lead_id is not null and lead_id = v_from returning id)
        select jsonb_agg(jsonb_build_object('id', id, 'from', v_from, 'to', v_to)) into v_rows from led;
        if v_rows is not null then perform season_note(p_change, 'spaces', v_rows); end if;
      end if;
    exception when others then
      perform set_config('onesolar.roles_logged', 'off', true);
      v_failed := v_failed || format('%s as %s: %s', coalesce((select nullif(full_name, '') from profiles where id = v_to), 'Someone'),
                                     coalesce((select label from roles where key = v_role), v_role), sqlerrm);
    end;
  end loop;

  for r in
    select a.user_id, a.answer, p.full_name, v_plan -> 'leavers' ->> a.user_id::text as gets
    from season_answers a join profiles p on p.id = a.user_id
    where a.season = p_season and a.answer in ('graduating', 'leaving') and is_member(a.user_id)
    order by p.full_name
  loop
    begin
      v_was := roles_of(r.user_id);
      select jsonb_build_object('user', r.user_id, 'was', to_jsonb(v_was),
        'requests', (select coalesce(jsonb_agg(to_jsonb(w)), '[]') from request_watchers w where w.user_id = r.user_id),
        'sponsors', (select coalesce(jsonb_agg(to_jsonb(w)), '[]') from sponsor_watchers w where w.user_id = r.user_id)) into v_rows;
      if r.answer = 'graduating' then
        perform graduate_person(r.user_id, 'Graduated before ' || p_season);
      else
        perform deactivate_person(r.user_id, 'Left before ' || p_season);
      end if;
      perform season_note(p_change, 'roles', jsonb_build_array(v_rows || jsonb_build_object('now', to_jsonb(roles_of(r.user_id)))));
      if r.gets is not null then   -- 'none': without an owner; not chosen: as it is
        v_to := case when r.gets = 'none' then null else r.gets::uuid end;
        with moved as (
          update pm_items set owner_id = v_to, version = version + 1, updated_at = now()
          where owner_id = r.user_id and archived_at is null and category <> 'done' returning id)
        select jsonb_agg(jsonb_build_object('id', id, 'from', r.user_id, 'to', v_to)) into v_rows from moved;
        if v_rows is not null then perform season_note(p_change, 'owners', v_rows); end if;
      end if;
    exception when others then
      perform set_config('onesolar.roles_logged', 'off', true);
      v_failed := v_failed || format('%s (%s): %s', coalesce(nullif(r.full_name, ''), 'Someone'), r.answer, sqlerrm);
    end;
  end loop;
  return v_failed;
end;
$$;

/** 107, and 109: whoever left one of several subsystems is back in it. */
alter function public.undo_new_season() rename to undo_new_season_107;
create or replace function public.undo_new_season()
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_left jsonb;
  v_out  text;
  v      person_org;
  r      record;
begin
  perform require_permission('seasons.manage');
  select a.data -> 'left' into v_left from season_applied a
  where a.change_id = (select id from season_changes where undone_at is null order by id desc limit 1);
  v_out := undo_new_season_107();
  for r in select x from jsonb_array_elements(coalesce(v_left, '[]')) with ordinality e(x, o) order by o desc loop
    v := jsonb_populate_record(null::person_org, r.x);
    continue when not exists (select 1 from profiles where id = v.user_id) or not exists (select 1 from org_subsystems where id = v.subsystem_id)
      or exists (select 1 from person_org where user_id = v.user_id and subsystem_id = v.subsystem_id);
    if v.main then update person_org set main = false where user_id = v.user_id and main; end if;
    insert into person_org select v.*;
  end loop;
  return v_out;
end;
$$;

/** Give a role you have to someone on the team, right away. p_sub: a subsystem lead's subsystem. */
create or replace function public.hand_over_role_now(p_role text, p_sub uuid, p_to uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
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
  if not found or p_role in ('member', 'guest', 'alumni') then raise exception 'You can only hand over a role you have.'; end if;
  if v_lead and (v_sub is null or not exists (select 1 from person_org where user_id = me and subsystem_id = v_sub)) then
    raise exception 'You can only hand over a subsystem you lead.';
  end if;
  if p_to is null or p_to = me or not is_member(p_to) then raise exception 'Pick someone else on the team.'; end if;
  select coalesce(nullif(full_name, ''), email) into v_name from profiles where id = p_to;
  if exists (select 1 from profile_roles where user_id = p_to and role = p_role)
     and (not v_lead or exists (select 1 from person_org where user_id = p_to and subsystem_id = v_sub)) then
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
$$;

revoke execute on function public.leave_led_subsystem(uuid, uuid), public.season_apply_people(bigint, text), public.undo_new_season_107() from public, anon, authenticated;
revoke execute on function public.undo_new_season(), public.hand_over_role_now(text, uuid, uuid) from public, anon;
grant execute on function public.undo_new_season(), public.hand_over_role_now(text, uuid, uuid) to authenticated;

select public.migration_done(109, '109_hand_over_any_time.sql');
