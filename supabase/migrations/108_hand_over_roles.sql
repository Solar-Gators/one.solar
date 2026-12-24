select public.migration_begin(108);

-- =============================================================================
-- 108: Whoever has a role now can hand it to their successor when the season changes
-- =============================================================================
--
--   1. season_handovers: "I have this role, and this person gets it in the new season", written only by the person who
--      has the role. It counts as the permission: when the season starts the role moves, whoever presses the button.
--      Until now only an Admin could move Treasurer or Chief Engineer, so a Chief Engineer's start left it unfinished.
--   2. hand_over_role() and my_positions(): the same on inbox/#/season, for people who can't open the New season page.
--   3. Everything else keeps the rules of Admin → Users: nobody can hand over a role they don't have, or keep a copy.
--   Nothing stored before this is changed.
-- =============================================================================

create table if not exists public.season_handovers (
  id         bigint generated always as identity primary key,
  season     text not null,
  role       text not null references public.roles(key) on update cascade on delete cascade,
  sub        uuid references public.org_subsystems(id) on delete cascade,   -- a subsystem's lead: which one
  from_user  uuid not null references public.profiles(id) on delete cascade,
  to_user    uuid not null references public.profiles(id) on delete cascade,
  at         timestamptz not null default now(),
  check (from_user <> to_user)
);
create unique index if not exists season_handovers_one on public.season_handovers
  (season, from_user, role, coalesce(sub, '00000000-0000-0000-0000-000000000000'::uuid));
alter table public.season_handovers enable row level security;
drop policy if exists "own or season managers" on public.season_handovers;
create policy "own or season managers" on public.season_handovers for select to authenticated
  using (from_user = auth.uid() or (is_member() and has_permission('seasons.manage')));
revoke all on public.season_handovers from anon, authenticated;
grant select on public.season_handovers to authenticated;

/** The plan's new leads, with the hand-overs nobody picked someone else for on the New season page. */
create or replace function public.season_leads(p_season text)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  with plan as (select coalesce((select choices -> 'leads' from season_plans where season = p_season), '[]') as leads)
  select plan.leads || coalesce((select jsonb_agg(jsonb_build_object('role', h.role, 'sub', coalesce(h.sub::text, ''), 'from', h.from_user, 'to', h.to_user) order by h.id)
    from season_handovers h where h.season = p_season and not exists (select 1 from jsonb_array_elements(plan.leads) l
      where l ->> 'role' = h.role and coalesce(l ->> 'sub', '') = coalesce(h.sub::text, '') and l ->> 'from' = h.from_user::text)), '[]')
  from plan;
$$;

/** Keep one hand-over by the signed-in person, or take it back (p_to null). They must have the role themselves. */
create or replace function public.season_hand_over(p_season text, p_role text, p_sub uuid, p_to uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := auth.uid();
begin
  if me is null or not is_member() then raise exception 'Only people on the team can hand over a role.'; end if;
  delete from season_handovers where season = p_season and from_user = me and role = p_role and sub is not distinct from p_sub;
  if p_to is null or p_to = me then return; end if;
  if p_role in ('member', 'guest', 'alumni') or not exists (select 1 from profile_roles where user_id = me and role = p_role) then
    raise exception 'You can only hand over a role you have.';
  end if;
  if p_role = eval_seed_key('subsystem_lead') and (p_sub is null or not exists (select 1 from person_org where user_id = me and subsystem_id = p_sub)) then
    raise exception 'You can only hand over a subsystem you lead.';
  end if;
  if not is_member(p_to) then raise exception 'Pick someone on the team.'; end if;
  insert into season_handovers (season, role, sub, from_user, to_user) values (p_season, p_role, p_sub, me, p_to);
end;
$$;

/**
 * The people part of the plan: new leads first, then graduates and leavers (so the last Treasurer is replaced before
 * they go). Each one on its own, by the same rules as Admin → Users; returns what couldn't be done, in words.
 * Safe to run again: what's done is skipped. 108: a role its holder handed over themselves needs nobody else's permission.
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
          v_was := roles_of(v_from);
          insert into profile_roles (user_id, role) values (v_from, 'member') on conflict do nothing;
          delete from profile_roles where user_id = v_from and role = v_role;
          perform log_role_change(v_from, v_was, roles_of(v_from), 'new season', p_season || case when v_ok then ' · handed over by ' || coalesce((select full_name from profiles where id = v_from), 'the person who had it') else '' end);
          perform season_note(p_change, 'roles', jsonb_build_array(jsonb_build_object('user', v_from, 'was', to_jsonb(v_was), 'now', to_jsonb(roles_of(v_from)))));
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

revoke execute on function public.season_leads(text), public.season_hand_over(text, text, uuid, uuid), public.season_apply_people(bigint, text) from public, anon, authenticated;

/** 107, and 108: with the hand-overs in it ("handed"), so the page can say whose pick it is. */
alter function public.season_plan() rename to season_plan_107;
revoke execute on function public.season_plan_107() from public, anon, authenticated;
create or replace function public.season_plan()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  perform require_permission('seasons.manage');
  v := season_plan_107();
  return v || jsonb_build_object(
    'choices', (v -> 'choices') || jsonb_build_object('leads', season_leads(v ->> 'season')),
    'handed', (select coalesce(jsonb_agg(jsonb_build_object('role', role, 'sub', coalesce(sub::text, ''), 'from', from_user, 'to', to_user)), '[]')
      from season_handovers where season = v ->> 'season'));
end;
$$;

/** 107, and 108: in step 3, the line of the person saving is their own hand-over. */
alter function public.save_season_step(text, int, jsonb, boolean) rename to save_season_step_107;
revoke execute on function public.save_season_step_107(text, int, jsonb, boolean) from public, anon, authenticated;
create or replace function public.save_season_step(p_season text, p_step int, p_choices jsonb, p_done boolean)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare r record;
begin
  perform require_permission('seasons.manage');
  perform save_season_step_107(p_season, p_step, p_choices, p_done);
  if p_step = 3 and p_choices is not null then
    delete from season_handovers where season = p_season and from_user = auth.uid();
    for r in select x from jsonb_array_elements(p_choices) x where x ->> 'from' = auth.uid()::text loop
      perform season_hand_over(p_season, r.x ->> 'role', nullif(r.x ->> 'sub', '')::uuid, nullif(r.x ->> 'to', '')::uuid);
    end loop;
  end if;
end;
$$;

/** Name who gets a role you have when the next season starts (p_to null: you're keeping it). */
create or replace function public.hand_over_role(p_role text, p_sub uuid, p_to uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_season text := season_planned();
begin
  if v_season = '' or v_season = current_season() then
    raise exception 'The season has already started. Ask an Admin to change roles in Admin → Users.';
  end if;
  perform season_hand_over(v_season, p_role, p_sub, p_to);
  -- what the page had for this line: the person who has the role decides
  update season_plans set updated_at = now(), choices = choices || jsonb_build_object('leads', (
    select coalesce(jsonb_agg(l), '[]') from jsonb_array_elements(coalesce(choices -> 'leads', '[]')) l
    where not (l ->> 'role' = p_role and coalesce(l ->> 'sub', '') = coalesce(p_sub::text, '') and l ->> 'from' = auth.uid()::text)))
  where season = v_season;
end;
$$;

/** The roles the signed-in person has, who gets each (to), and the people to pick from. */
create or replace function public.my_positions()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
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
      where p.user_id = me and r.key not in ('member', 'guest', 'alumni') and r.key is distinct from v_lead
    union all
    select r.key, s.id, s.name || ' lead', r.sort from profile_roles p join roles r on r.key = p.role
      join person_org o on o.user_id = me join org_subsystems s on s.id = o.subsystem_id and s.archived_at is null
      where p.user_id = me and r.key = v_lead) x;
  return jsonb_build_object('positions', v_rows, 'people', case when v_rows = '[]' then '[]'::jsonb else (
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.full_name, ''), p.email)) order by p.full_name), '[]')
    from profiles p where p.id <> me and is_member(p.id)
      and not exists (select 1 from season_answers a where a.season = v_season and a.user_id = p.id and a.answer <> 'back')) end);
end;
$$;

revoke execute on function public.season_plan(), public.save_season_step(text, int, jsonb, boolean), public.hand_over_role(text, uuid, uuid), public.my_positions() from public, anon;
grant execute on function public.season_plan(), public.save_season_step(text, int, jsonb, boolean), public.hand_over_role(text, uuid, uuid), public.my_positions() to authenticated;

select public.migration_done(108, '108_hand_over_roles.sql');
