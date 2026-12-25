select public.migration_begin(128);

-- =============================================================================
-- 128: gaps in the season change
-- =============================================================================
--
--   1. save_season_step_seen(): the New season page also sends what it had read, so only the lines this person changed are
--      saved. Two people changing the same line: refused (OS409), nothing saved. save_season_step (115) stays for pages
--      opened before this.
--   2. "Stays with whoever has it" on step 3 stops a hand-over its holder made. Only who could give that role may do it.
--   3. The start never gives a leaver's work to someone who left or is leaving too: it's left without an owner and listed.
--   4. The start does what takes away the starter's own right to manage people last, so an Admin can hand over Admin and
--      still take the leavers off the team in one go. Every check of 115 and 117 is the same.
--   5. Undo: a subsystem somebody else leads since the start stays theirs, and nobody is made lead of a subsystem they
--      picked themselves since. Its Space follows. Where Undo takes the role from
--      whoever leads it now, the earlier lead gets it back; a subsystem nobody leads afterwards is named. season_undo_leads() says all of it before it's pressed.
--   Nothing stored is changed. To undo: put back the functions from 115 (season_plan is there as season_plan_115).
-- =============================================================================

/** 115, and 128: during an Undo nobody guesses which subsystem a returning lead leads. */
create or replace function public.person_lead_settle()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user uuid := coalesce(new.user_id, old.user_id);
  v_lead text := eval_seed_key('subsystem_lead');
begin
  if coalesce(new.role, old.role) is distinct from v_lead
     and (tg_op = 'INSERT' or exists (select 1 from roles where key = old.role)) then return null; end if;   -- (the role itself was deleted: it leaves nothing behind)
  if not exists (select 1 from profile_roles where user_id = v_user and role = v_lead) then
    update person_org set leads = false, leads_by_name = '' where user_id = v_user and leads;
  elsif tg_op = 'DELETE' then   -- taken away and put back by the same save: not newly given
    perform set_config('onesolar.still_lead', v_user::text, true);
  elsif coalesce(current_setting('onesolar.season_undo', true), '') = 'on' then null;   -- 128: Undo says itself who leads what
  elsif coalesce(current_setting('onesolar.still_lead', true), '') <> v_user::text
        and not exists (select 1 from person_org where user_id = v_user and leads) then
    update person_org set leads = true, leads_by_name = coalesce(my_display_name(), '')
    where id in (select (array_agg(o.id))[1] from person_org o join org_subsystems s on s.id = o.subsystem_id and s.archived_at is null
                 where o.user_id = v_user having count(*) = 1);
  end if;
  return null;
end;
$$;

-- ---- Saving a step --------------------------------------------------------------------------------------------

/** 115, and 128: keeping a role where it is, against its holder's hand-over, takes someone who could give it. */
create or replace function public.save_season_step(p_season text, p_step int, p_choices jsonb, p_done boolean)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  me     uuid := auth.uid();
  v_old  jsonb;
  v_new  jsonb := '[]';
  v_was  jsonb;
  v_pick jsonb;
  v_from uuid;
  v_to   uuid;
  v_sub  uuid;
  v_why  text;
  v_next uuid;
  r      record;
begin
  perform require_permission('seasons.manage');
  if p_step = 3 and p_choices is not null then
    if jsonb_typeof(p_choices) <> 'array' then raise exception 'Unknown step.'; end if;
    v_old := coalesce((select choices -> 'leads' from season_plans where season = p_season), '[]');
    for r in select x from jsonb_array_elements(p_choices) x loop
      v_from := nullif(r.x ->> 'from', '')::uuid;
      v_to := nullif(r.x ->> 'to', '')::uuid;
      v_sub := nullif(r.x ->> 'sub', '')::uuid;
      v_pick := jsonb_build_object('role', r.x ->> 'role', 'sub', coalesce(v_sub::text, ''), 'from', coalesce(v_from::text, ''), 'to', coalesce(v_to::text, ''));
      if v_to is null or v_to is not distinct from v_from then   -- stays as it is: nothing to carry out
        continue when v_from = me;   -- their own: a hand-over is taken back below
        -- 128: this line also stops a hand-over its holder made (season_leads), so it takes someone who could give that role
        select h.to_user into v_next from season_handovers h where h.season = p_season and h.role = r.x ->> 'role' and h.sub is not distinct from v_sub and h.from_user = v_from;
        if found and not exists (select 1 from jsonb_array_elements(v_old) l where l ->> 'role' = r.x ->> 'role' and coalesce(l ->> 'sub', '') = v_pick ->> 'sub' and l ->> 'from' = v_pick ->> 'from')
           and role_move_problem(me, r.x ->> 'role', v_from, v_next) <> '' then
          raise exception '% chose who takes over as %. Only they, or an Admin, can change that.', coalesce((select nullif(full_name, '') from profiles where id = v_from), 'Whoever has it'), role_note_label(r.x ->> 'role', v_sub) using errcode = '42501';
        end if;
        v_new := v_new || jsonb_build_array(v_pick);
        continue;
      end if;
      -- the holder's own hand-over, kept in season_handovers (below, or by them)
      continue when v_from = me or exists (select 1 from season_handovers h where h.season = p_season and h.role = r.x ->> 'role'
        and h.sub is not distinct from v_sub and h.from_user = v_from and h.to_user = v_to);
      select l into v_was from jsonb_array_elements(v_old) l
      where l ->> 'role' = r.x ->> 'role' and coalesce(l ->> 'sub', '') = v_pick ->> 'sub' and coalesce(l ->> 'from', '') = v_pick ->> 'from' and l ->> 'to' = v_pick ->> 'to' limit 1;
      if not found then v_was := null; end if;
      v_why := case when exists (select 1 from roles where key = r.x ->> 'role') then role_move_problem(me, r.x ->> 'role', v_from, v_to) else 'That role doesn''t exist any more.' end;
      if v_was is null and v_why <> '' then
        raise exception 'You can''t pick % as %: %', coalesce((select nullif(full_name, '') from profiles where id = v_to), 'them'),
          coalesce((select label from roles where key = r.x ->> 'role'), r.x ->> 'role'), v_why using errcode = '42501';
      end if;
      -- Already there: whoever picked it still counts, if they may. Otherwise saving it again makes it yours, if you may.
      if v_was is not null and (v_why <> '' or role_move_problem((v_was ->> 'by')::uuid, r.x ->> 'role', v_from, v_to) = '') then
        v_pick := v_pick || jsonb_build_object('by', v_was -> 'by');
      else
        v_pick := v_pick || jsonb_build_object('by', me);
      end if;
      v_new := v_new || jsonb_build_array(v_pick);
    end loop;
    -- 128: taking such a line out brings the hand-over back, so it takes the same right. Not sent at all: it stays.
    for r in select l as x, h.to_user, h.sub from jsonb_array_elements(v_old) l
      join season_handovers h on h.season = p_season and h.role = l ->> 'role' and coalesce(h.sub::text, '') = coalesce(l ->> 'sub', '') and h.from_user::text = l ->> 'from'
      where coalesce(l ->> 'to', '') in ('', l ->> 'from') and h.from_user <> me loop
      continue when v_new @> jsonb_build_array(r.x) or role_move_problem(me, r.x ->> 'role', (r.x ->> 'from')::uuid, r.to_user) = '';
      if exists (select 1 from jsonb_array_elements(p_choices) x where x ->> 'role' = r.x ->> 'role' and coalesce(x ->> 'sub', '') = coalesce(r.x ->> 'sub', '') and x ->> 'from' = r.x ->> 'from') then
        raise exception '% stays as %. Only they, or an Admin, can change that.', coalesce((select nullif(full_name, '') from profiles where id::text = r.x ->> 'from'), 'Whoever has it'), role_note_label(r.x ->> 'role', r.sub) using errcode = '42501';
      end if;
      v_new := v_new || jsonb_build_array(r.x);
    end loop;
  end if;
  perform save_season_step_107(p_season, p_step, case when p_step = 3 and p_choices is not null then v_new else p_choices end, p_done);
  if p_step = 3 and p_choices is not null then
    delete from season_handovers where season = p_season and from_user = me;
    for r in select x from jsonb_array_elements(p_choices) x where x ->> 'from' = me::text loop
      perform season_hand_over(p_season, r.x ->> 'role', nullif(r.x ->> 'sub', '')::uuid, nullif(r.x ->> 'to', '')::uuid);
    end loop;
  end if;
end;
$$;

/**
 * Save a step of the New season page. p_seen: what the page had read for that step. What someone else changed since stays;
 * the same line changed by both is refused. Every check on who may pick is in save_season_step.
 */
create or replace function public.save_season_step_seen(p_season text, p_step int, p_choices jsonb, p_done boolean, p_seen jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  me      uuid := auth.uid();
  v_key   text := (array['leavers', 'orders', 'leads', null, null, null, 'outside'])[p_step];
  v_seen  jsonb := case when jsonb_typeof(p_seen) in ('object', 'array') then p_seen end;
  v_raw   jsonb;
  v_now   jsonb;
  v_send  jsonb := '[]';
  v_keep  jsonb := '[]';
  r       record;
  c_tail  constant text := ' Nothing was saved. Reload the page to see it, then make your changes again.';
begin
  perform require_permission('seasons.manage');
  if p_season is distinct from season_planned() then raise exception 'The season has changed since you opened this page. Reload it.'; end if;
  if v_key is null or p_choices is null then
    perform save_season_step(p_season, p_step, p_choices, p_done);
    return;
  end if;
  if jsonb_typeof(p_choices) <> (case p_step when 3 then 'array' else 'object' end) then raise exception 'Unknown step.'; end if;
  insert into season_plans (season) values (p_season) on conflict do nothing;
  select choices -> v_key into v_raw from season_plans where season = p_season for update;   -- one save at a time

  if p_step = 2 then
    if v_raw is distinct from v_seen and v_raw is distinct from p_choices then
      raise exception 'Someone else saved choices for these orders while this page was open.%', c_tail using errcode = 'OS409';
    end if;
    perform save_season_step(p_season, p_step, p_choices, p_done);
  elsif p_step in (1, 7) then
    v_now := coalesce(v_raw, '{}');
    v_seen := coalesce(v_seen, '{}');
    for r in select k from jsonb_object_keys(v_seen || p_choices) k loop
      continue when p_choices -> r.k is not distinct from v_seen -> r.k or p_choices -> r.k is not distinct from v_now -> r.k;
      if v_now -> r.k is distinct from v_seen -> r.k then
        continue when p_step = 7;   -- both ticked it, or it was taken away already
        raise exception 'Someone else chose who takes %''s work while this page was open.%',
          coalesce((select nullif(full_name, '') from profiles where id::text = r.k), 'someone'), c_tail using errcode = 'OS409';
      end if;
      v_now := case when p_choices ? r.k then v_now || jsonb_build_object(r.k, p_choices -> r.k) else v_now - r.k end;
    end loop;
    perform save_season_step(p_season, p_step, v_now, p_done);
  else
    v_raw := coalesce(v_raw, '[]');
    v_now := season_leads(p_season);
    for r in
      select k.role, k.sub, k.was_from, t.seen, t.new, t.now
      from (select distinct x ->> 'role' as role, coalesce(x ->> 'sub', '') as sub, coalesce(x ->> 'from', '') as was_from
            from jsonb_array_elements(coalesce(v_seen, '[]') || p_choices || v_now) x) k
      cross join lateral (
        select array_agg(distinct l.x ->> 'to' order by l.x ->> 'to') filter (where l.o = 1) as seen, array_agg(distinct l.x ->> 'to' order by l.x ->> 'to') filter (where l.o = 2) as new,
               array_agg(distinct l.x ->> 'to' order by l.x ->> 'to') filter (where l.o = 3) as now
        from (select 1 as o, x from jsonb_array_elements(coalesce(v_seen, '[]')) x union all select 2, x from jsonb_array_elements(p_choices) x
              union all select 3, x from jsonb_array_elements(v_now) x) l
        where l.x ->> 'role' = k.role and coalesce(l.x ->> 'sub', '') = k.sub and coalesce(l.x ->> 'from', '') = k.was_from and coalesce(l.x ->> 'to', '') <> '') t
    loop
      if r.now is distinct from r.seen and r.new is not distinct from r.seen then
        -- Only someone else changed it: as it is, with who picked it. (This person never saw it, so it doesn't become theirs.)
        v_keep := v_keep || coalesce((select jsonb_agg(x) from jsonb_array_elements(v_raw) x where x ->> 'role' = r.role and coalesce(x ->> 'sub', '') = r.sub and coalesce(x ->> 'from', '') = r.was_from), '[]');
        if r.was_from = me::text then   -- their own hand-over, from another tab: save_season_step writes those again
          v_send := v_send || coalesce((select jsonb_agg(jsonb_build_object('role', role, 'sub', coalesce(sub::text, ''), 'from', from_user, 'to', to_user)) from season_handovers
            where season = p_season and from_user = me and role = r.role and coalesce(sub::text, '') = r.sub), '[]');
        end if;
      elsif r.now is distinct from r.seen and r.now is distinct from r.new then
        raise exception 'Someone else changed who gets % while this page was open%.%', role_note_label(r.role, nullif(r.sub, '')::uuid),
          coalesce(': now it''s ' || (select string_agg(coalesce(nullif(full_name, ''), email), ', ' order by full_name) from profiles where id::text = any(r.now)), ''), c_tail using errcode = 'OS409';
      else
        v_send := v_send || coalesce((select jsonb_agg(x) from jsonb_array_elements(p_choices) x where x ->> 'role' = r.role and coalesce(x ->> 'sub', '') = r.sub and coalesce(x ->> 'from', '') = r.was_from), '[]');
      end if;
    end loop;
    perform save_season_step(p_season, p_step, v_send, p_done);
    if v_keep <> '[]' then
      update season_plans set choices = choices || jsonb_build_object('leads', (choices -> 'leads')
        || (select coalesce(jsonb_agg(x), '[]') from jsonb_array_elements(v_keep) x where not (choices -> 'leads') @> jsonb_build_array(x))) where season = p_season;
    end if;
  end if;
end;
$$;

-- ---- The start ------------------------------------------------------------------------------------------------

/** 115, and 128: the starter's own rights go last, and nobody who leaves gets a leaver's work. */
create or replace function public.season_apply_people_109(p_change bigint, p_season text)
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
  v_gone    boolean;
  -- who held what before this run: a hand-over counts only from someone who really has the role
  v_held    text[] := (select array_agg(user_id || '|' || role) from profile_roles);
  v_led     text[] := coalesce((select array_agg(user_id || '|' || subsystem_id) from person_org where leads), '{}');   -- for Undo
  -- before anyone's role moves: whoever picked the leads may hand over their own role in the same start
  v_leavers jsonb := coalesce((select jsonb_object_agg(a.user_id, season_leaver_problem(a)) from season_answers a where a.season = p_season), '{}');
  v_pickers text[] := (select array_agg(season_picker_problem(x) order by o) from jsonb_array_elements(season_leads(p_season)) with ordinality l(x, o));
begin
  -- 128: who led what before the season, for Undo (kept from the first run)
  if not exists (select 1 from season_applied where change_id = p_change and data ? 'leaders') then
    perform season_note(p_change, 'leaders', to_jsonb(v_led));
  end if;
  /*
   * 128: twice. First everything by whoever starts it as they are now, then what takes away their own right to do it: an
   * Admin who hands over Admin in this start still takes the leavers off the team first.
   */
  for v_last in 0..1 loop
    for r in select x, o from jsonb_array_elements(season_leads(p_season)) with ordinality l(x, o) loop
      v_role := r.x ->> 'role';
      v_from := nullif(r.x ->> 'from', '')::uuid;
      v_to := nullif(r.x ->> 'to', '')::uuid;
      v_sub := nullif(r.x ->> 'sub', '')::uuid;
      continue when v_to is null or v_to is not distinct from v_from or not exists (select 1 from roles where key = v_role);
      continue when (v_last = 1) <> (v_from is not distinct from auth.uid() and v_from is not null and (v_role = 'admin' or 'users.manage' = any(role_permission_list(v_role))));
      begin
        -- nothing left to do?
        if not exists (select 1 from profile_roles where user_id = v_to and role = v_role)
           or (v_role = v_lead and v_sub is not null and not exists (select 1 from person_org where user_id = v_to and leads and subsystem_id = v_sub))
           or (v_from is not null and exists (select 1 from profile_roles where user_id = v_from and role = v_role)
               and (v_role is distinct from v_lead or v_sub is null or exists (select 1 from person_org where user_id = v_from and leads and subsystem_id = v_sub))) then
          if not is_member(v_to) then raise exception 'they''re not on the team any more'; end if;
          v_ok := v_from || '|' || v_role = any(v_held) and exists (select 1 from season_handovers h
            where h.season = p_season and h.role = v_role and h.sub is not distinct from v_sub and h.from_user = v_from and h.to_user = v_to)
            and (v_sub is null or exists (select 1 from person_org where user_id = v_from and leads and subsystem_id = v_sub));
          if v_ok is not true then
            -- 115: both whoever starts it and whoever picked it have to be allowed
            v_problem := coalesce(nullif(role_move_problem(auth.uid(), v_role, v_from, v_to), ''), v_pickers[r.o]);
            if v_problem <> '' then raise exception '%', v_problem; end if;
          end if;
          perform set_config('onesolar.roles_logged', 'on', true);
          if not exists (select 1 from profile_roles where user_id = v_to and role = v_role) then
            v_was := roles_of(v_to);
            insert into profile_roles (user_id, role) values (v_to, v_role);
            perform log_role_change(v_to, v_was, roles_of(v_to), 'new season', p_season || case when v_ok then ' · handed over by ' || coalesce((select full_name from profiles where id = v_from), 'the person who had it') else '' end);
            perform season_note(p_change, 'roles', jsonb_build_array(jsonb_build_object('user', v_to, 'was', to_jsonb(v_was), 'now', to_jsonb(roles_of(v_to)))));
          end if;
          if v_from is not null and exists (select 1 from profile_roles where user_id = v_from and role = v_role)
             and (v_role is distinct from v_lead or v_sub is null or exists (select 1 from person_org where user_id = v_from and leads and subsystem_id = v_sub)) then   -- 115: a lead of something else stays one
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
          perform person_stop_leading(v_from, v_sub);   -- a later line may give them the role back, for another subsystem only
          with put as (
            insert into person_org (user_id, division_id, subsystem_id, main, updated_by_name)
            select v_to, s.division_id, s.id, not exists (select 1 from person_org where user_id = v_to and main), coalesce(my_display_name(), '')
            from org_subsystems s where s.id = v_sub and not exists (select 1 from person_org where user_id = v_to and subsystem_id = v_sub)
            returning id)
          select jsonb_agg(id) into v_rows from put;
          if v_rows is not null then perform season_note(p_change, 'places', v_rows); end if;
          update person_org set leads = true, leads_by_name = coalesce(my_display_name(), '') where user_id = v_to and subsystem_id = v_sub and not leads;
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
      continue when (v_last = 1) <> (r.user_id is not distinct from auth.uid());
      begin
        if v_leavers ->> r.user_id::text <> '' then raise exception '%', v_leavers ->> r.user_id::text; end if;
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
          -- 128: not to someone who left, or is leaving too: then nobody has it, and step 5 lists it
          v_gone := v_to is not null and (not is_member(v_to) or exists (select 1 from season_answers w where w.season = p_season and w.user_id = v_to and w.answer in ('graduating', 'leaving')));
          if v_gone then v_to := null; end if;
          with moved as (
            update pm_items set owner_id = v_to, version = version + 1, updated_at = now()
            where owner_id = r.user_id and archived_at is null and category <> 'done' returning id)
          select jsonb_agg(jsonb_build_object('id', id, 'from', r.user_id, 'to', v_to)) into v_rows from moved;
          if v_rows is not null then perform season_note(p_change, 'owners', v_rows); end if;
          if v_rows is not null and v_gone then
            perform season_note(p_change, 'unowned', jsonb_build_array(jsonb_build_object('user', r.user_id, 'picked', r.gets, 'items', (select jsonb_agg(x -> 'id') from jsonb_array_elements(v_rows) x))));
          end if;
        end if;
      exception when others then
        perform set_config('onesolar.roles_logged', 'off', true);
        v_failed := v_failed || format('%s (%s): %s', coalesce(nullif(r.full_name, ''), 'Someone'), r.answer, sqlerrm);
      end;
    end loop;
  end loop;

  update person_org o set leads = false, leads_by_name = '' where leads and not exists (select 1 from profile_roles p where p.user_id = o.user_id and p.role = v_lead);
  select jsonb_agg(jsonb_build_object('user', user_id, 'sub', subsystem_id, 'was', not leads)) into v_rows
  from person_org where subsystem_id is not null and leads <> (user_id || '|' || subsystem_id = any(v_led));
  if v_rows is not null then perform season_note(p_change, 'led', v_rows); end if;
  return v_failed;
end;
$$;

-- ---- Undo, and what the page shows ----------------------------------------------------------------------------

/**
 * What an Undo does to who leads what that isn't simply "as it was": [{ user, sub, text, by | again }], and one { text } naming
 * the subsystems nobody leads afterwards.
 *   by: this person leads it since the start and keeps it, so the earlier lead (user) doesn't get it back.
 *   again: whoever leads it now loses the lead role with this Undo, so whoever led it when the season started gets it back, with
 *     the role if they had given it up since. Only if they're on the team, and whoever presses Undo may give that role (115).
 *   neither: the earlier lead's roles or subsystems were changed since, so they don't lead it again.
 * A season started before 128 didn't keep who led what: then only the subsystems without a lead are named.
 */
create or replace function public.season_undo_leads()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_data  jsonb := (select data from season_applied where change_id = (select id from season_changes where undone_at is null order by id desc limit 1));
  v_lead  text := eval_seed_key('subsystem_lead');
  v_after jsonb;
  v_out   jsonb := '[]';
  v_by    uuid;
  v_name  text;
  v_then  text[];
  v_none  text[] := '{}';
  v_found boolean;
  e_led   record;
  r       record;
begin
  if v_data is null then return '[]'; end if;
  v_after := season_undo_after();
  for r in
    select w.user_id, w.sub, s.name, coalesce(nullif(p.full_name, ''), p.email) as who, w.gone
    from (select x ->> 'user' as user_id, x ->> 'sub' as sub, false as gone from jsonb_array_elements(coalesce(v_data -> 'led', '[]')) x where (x ->> 'was')::boolean
          union select x ->> 'user_id', x ->> 'subsystem_id', true from jsonb_array_elements(coalesce(v_data -> 'left', '[]')) x) w
    join profiles p on p.id::text = w.user_id join org_subsystems s on s.id::text = w.sub
    where v_data -> 'leaders' ? (w.user_id || '|' || w.sub)
      and not exists (select 1 from person_org o where o.leads and o.user_id::text = w.user_id and o.subsystem_id::text = w.sub)
    order by s.name, 4
  loop
    -- whoever leads it now, if neither the season nor the time before it made them lead, and the season's new lead doesn't any more
    select o.user_id, coalesce(nullif(p.full_name, ''), p.email) into v_by, v_name from person_org o join profiles p on p.id = o.user_id
    where o.leads and o.subsystem_id::text = r.sub and not v_data -> 'leaders' ? (o.user_id || '|' || r.sub)
      and coalesce(v_after -> o.user_id::text, to_jsonb(roles_of(o.user_id))) ? v_lead   -- and Undo doesn't take the lead role from them
      and not exists (select 1 from jsonb_array_elements(coalesce(v_data -> 'led', '[]')) x join person_org n on n.user_id::text = x ->> 'user' and n.subsystem_id::text = r.sub and n.leads
                      where x ->> 'sub' = r.sub and not (x ->> 'was')::boolean)
    order by 2 limit 1;
    if found then
      v_out := v_out || jsonb_build_array(jsonb_build_object('user', r.user_id, 'sub', r.sub, 'by', v_by,
        'text', format('%s leads %s since the start and keeps it. %s doesn''t get it back.', v_name, r.name, r.who)));
    elsif r.gone = exists (select 1 from person_org o where o.user_id::text = r.user_id and o.subsystem_id::text = r.sub)
       or not coalesce(v_after -> r.user_id, to_jsonb(roles_of(r.user_id::uuid))) ? v_lead then
      v_out := v_out || jsonb_build_array(jsonb_build_object('user', r.user_id, 'sub', r.sub,
        'text', format('%s doesn''t lead %s again: their roles or subsystems were changed since the start.', r.who, r.name)));
    end if;
  end loop;

  -- Who leads what afterwards, worked out the way undo_new_season does it
  v_then := coalesce((select array_agg(distinct x.u || '|' || x.s) from (
      select o.user_id::text as u, o.subsystem_id::text as s from person_org o
      left join lateral (select (x ->> 'was')::boolean as was from jsonb_array_elements(coalesce(v_data -> 'led', '[]')) with ordinality e(x, n)
        where x ->> 'user' = o.user_id::text and x ->> 'sub' = o.subsystem_id::text order by n limit 1) l on true
      where o.subsystem_id is not null and coalesce(l.was, o.leads) and not coalesce(v_data -> 'places', '[]') ? o.id::text
      union
      select x ->> 'user_id', x ->> 'subsystem_id' from jsonb_array_elements(coalesce(v_data -> 'left', '[]')) x
      where coalesce((x ->> 'leads')::boolean, true) and not exists (select 1 from person_org o where o.user_id::text = x ->> 'user_id' and o.subsystem_id::text = x ->> 'subsystem_id'
        and not coalesce(v_data -> 'places', '[]') ? o.id::text)) x
    join profiles p on p.id::text = x.u
    where coalesce(v_after -> x.u, to_jsonb(roles_of(p.id))) ? v_lead
      and not exists (select 1 from jsonb_array_elements(v_out) k where k ? 'by' and k ->> 'user' = x.u and k ->> 'sub' = x.s)), '{}');

  for r in
    select s.id, s.name, (select string_agg(coalesce(nullif(p.full_name, ''), p.email), ', ' order by p.full_name) from person_org o join profiles p on p.id = o.user_id
                          where o.leads and o.subsystem_id = s.id) as now
    from org_subsystems s
    where s.archived_at is null and not exists (select 1 from unnest(v_then) x where split_part(x, '|', 2) = s.id::text)
      and (exists (select 1 from person_org o where o.leads and o.subsystem_id = s.id)
        or exists (select 1 from jsonb_array_elements_text(coalesce(v_data -> 'leaders', '[]')) x where split_part(x, '|', 2) = s.id::text))
    order by s.name
  loop
    v_found := false;
    if r.now is not null then   -- (nobody leads it now either: that wasn't this Undo, so it's only named)
      for e_led in
        select p.id, coalesce(nullif(p.full_name, ''), p.email) as who, a.roles ? v_lead as has
        from jsonb_array_elements_text(coalesce(v_data -> 'leaders', '[]')) x join profiles p on p.id::text = split_part(x, '|', 1)
        cross join lateral (select coalesce(v_after -> p.id::text, to_jsonb(roles_of(p.id))) as roles) a
        where split_part(x, '|', 2) = r.id::text and jsonb_array_length(a.roles) > 0 and not a.roles ?| array['guest', 'alumni']
          -- they're still in it, or have the role and handed this one on; not somebody who picked another subsystem since
          and (exists (select 1 from person_org o where o.user_id = p.id and o.subsystem_id = r.id and not coalesce(v_data -> 'places', '[]') ? o.id::text)
            or exists (select 1 from profile_roles q where q.user_id = p.id and q.role = v_lead))
          and (a.roles ? v_lead or role_move_problem(auth.uid(), v_lead, null, p.id) = '')
        order by 2
      loop
        v_found := true;
        v_out := (select coalesce(jsonb_agg(k), '[]') from jsonb_array_elements(v_out) k where not (k ->> 'user' = e_led.id::text and k ->> 'sub' = r.id::text))
          || jsonb_build_array(jsonb_build_object('user', e_led.id, 'sub', r.id, 'again', true, 'text',
            format('%s %sleads %s again: %s stops being a lead with this Undo.', e_led.who, case when e_led.has then '' else 'gets the lead role back and ' end, r.name, r.now)));
      end loop;
    end if;
    if not v_found then v_none := v_none || r.name; end if;
  end loop;
  if cardinality(v_none) > 0 then
    v_out := v_out || jsonb_build_array(jsonb_build_object('text', format('After this, nobody leads %s. Choose someone in Admin → Divisions & people.',
      case when cardinality(v_none) = 1 then v_none[1] else array_to_string(v_none[1:cardinality(v_none) - 1], ', ') || ' and ' || v_none[cardinality(v_none)] end)));
  end if;
  return v_out;
end;
$$;

/** 115, and 128: what Undo leaves as it is, and the work nobody has because whoever was picked for it left too. */
alter function public.season_plan() rename to season_plan_115;
create or replace function public.season_plan()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v      jsonb := season_plan_115();   -- checks who
  v_seen uuid[];
  v_data jsonb;
begin
  if jsonb_typeof(v -> 'started') is distinct from 'object' then   -- after an Undo: what nobody leads since
    return v || jsonb_build_object('no_lead', (select coalesce(jsonb_agg(s.name order by s.name), '[]')
      from season_applied a join season_changes c on c.id = a.change_id, jsonb_array_elements_text(coalesce(a.data -> 'no_lead', '[]')) x join org_subsystems s on s.id::text = x
      where c.id = (select max(id) from season_changes) and c.undone_at is not null and s.archived_at is null
        and not exists (select 1 from person_org o where o.leads and o.subsystem_id = s.id)));
  end if;
  v_seen := pm_visible();
  v_data := (select data -> 'unowned' from season_applied where change_id = (select id from season_changes where undone_at is null order by id desc limit 1));
  return jsonb_set(v, '{started}', (v -> 'started') || jsonb_build_object(
    'undo_leads', (select coalesce(jsonb_agg(x -> 'text'), '[]') from jsonb_array_elements(season_undo_leads()) x),
    'unowned', (select coalesce(jsonb_agg(jsonb_build_object('key', i.key, 'title', i.title,
        'was', (select coalesce(nullif(full_name, ''), email) from profiles where id::text = x ->> 'user'),
        'picked', (select coalesce(nullif(full_name, ''), email) from profiles where id::text = x ->> 'picked')) order by i.key), '[]')
      from jsonb_array_elements(coalesce(v_data, '[]')) x, jsonb_array_elements_text(x -> 'items') t(id) join pm_items i on i.id = t.id::uuid
      where i.owner_id is null and i.archived_at is null and i.category <> 'done' and i.project_id = any(v_seen))));
end;
$$;

/** 115, and 128: what somebody changed since the start stays, also who leads a subsystem. */
create or replace function public.undo_new_season()
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_data jsonb;
  v_out  text;
  v      person_org;
  v_lead text := eval_seed_key('subsystem_lead');
  v_kept jsonb;
  v_led  text[];
  v_was  text[];
  v_id   bigint;
  r      record;
begin
  perform require_permission('seasons.manage');
  if season_undo_problem_107() = '' and season_undo_roles_problem() <> '' then raise exception '%', season_undo_roles_problem() using errcode = '42501'; end if;
  select id into v_id from season_changes where undone_at is null order by id desc limit 1;
  select a.data into v_data from season_applied a where a.change_id = v_id;   -- (none when it was started without this page)
  v_kept := season_undo_leads();   -- 128: before anything moves
  v_led := coalesce((select array_agg(user_id || '|' || subsystem_id) from person_org where leads), '{}');
  perform set_config('onesolar.season_undo', 'on', true);
  v_out := undo_new_season_107();
  for r in select x from jsonb_array_elements(coalesce(v_data -> 'left', '[]')) with ordinality e(x, o) order by o desc loop
    v := jsonb_populate_record(null::person_org, '{"leads": true, "leads_by_name": ""}'::jsonb || r.x);   -- (left before 115: they led it)
    continue when not exists (select 1 from profiles where id = v.user_id) or not exists (select 1 from org_subsystems where id = v.subsystem_id)
      or exists (select 1 from person_org where user_id = v.user_id and subsystem_id = v.subsystem_id);
    -- 128: somebody else leads it since: they're in it again, but don't lead it
    if exists (select 1 from jsonb_array_elements(v_kept) k where k ? 'by' and k ->> 'user' = v.user_id::text and k ->> 'sub' = v.subsystem_id::text) then v.leads := false; end if;
    if v.main then update person_org set main = false where user_id = v.user_id and main; end if;
    insert into person_org select v.*;
  end loop;
  for r in select x from jsonb_array_elements(coalesce(v_data -> 'led', '[]')) with ordinality e(x, o) order by o desc loop
    update person_org o set leads = (r.x ->> 'was')::boolean
    where o.user_id = (r.x ->> 'user')::uuid and o.subsystem_id = (r.x ->> 'sub')::uuid
      and not ((r.x ->> 'was')::boolean and exists (select 1 from jsonb_array_elements(v_kept) k where k ? 'by' and k ->> 'user' = r.x ->> 'user' and k ->> 'sub' = r.x ->> 'sub'))
      and (not (r.x ->> 'was')::boolean or exists (select 1 from profile_roles p where p.user_id = o.user_id and p.role = v_lead));
  end loop;
  -- 128: whoever led it when the season started, where this Undo takes the role from whoever leads it now
  for r in select (k ->> 'user')::uuid as who, (k ->> 'sub')::uuid as sub from jsonb_array_elements(v_kept) k where k ? 'again' loop
    if not exists (select 1 from profile_roles where user_id = r.who and role = v_lead) then
      v_was := roles_of(r.who);
      perform set_config('onesolar.roles_logged', 'on', true);
      insert into profile_roles (user_id, role) values (r.who, v_lead);
      perform log_role_change(r.who, v_was, roles_of(r.who), 'new season', 'Undone: leads ' || coalesce((select name from org_subsystems where id = r.sub), '') || ' again');
      perform set_config('onesolar.roles_logged', 'off', true);
    end if;
    insert into person_org (user_id, division_id, subsystem_id, main, updated_by_name)
    select r.who, s.division_id, s.id, not exists (select 1 from person_org where user_id = r.who and main), coalesce(my_display_name(), '')
    from org_subsystems s where s.id = r.sub and not exists (select 1 from person_org where user_id = r.who and subsystem_id = r.sub);
    update person_org set leads = true, leads_by_name = coalesce(my_display_name(), '') where user_id = r.who and subsystem_id = r.sub;
  end loop;
  set constraints person_lead_settle immediate;   -- now, while it knows this is an Undo
  set constraints person_lead_settle deferred;
  perform set_config('onesolar.season_undo', '', true);
  -- 128: a Space doesn't keep someone who led its subsystem before this Undo, or before the season, and doesn't now. It goes to
  -- whoever leads it now, or nobody. (Somebody named there for another reason stays.)
  update pm_projects p set version = p.version + 1, updated_at = now(), lead_id = (
    select o.user_id from person_org o join profiles f on f.id = o.user_id where o.leads and o.subsystem_id = p.subsystem_id
    order by exists (select 1 from jsonb_array_elements(coalesce(v_data -> 'spaces', '[]')) x where x ->> 'id' = p.id::text and x ->> 'from' = o.user_id::text) desc, f.full_name limit 1)
  where p.lead_id is not null and p.archived_at is null
    and not exists (select 1 from person_org o where o.leads and o.user_id = p.lead_id and o.subsystem_id = p.subsystem_id)
    and (p.lead_id || '|' || p.subsystem_id = any(v_led)
      or (v_data -> 'leaders' ? (p.lead_id || '|' || p.subsystem_id)
        and exists (select 1 from jsonb_array_elements(coalesce(v_data -> 'spaces', '[]')) x where x ->> 'id' = p.id::text and x ->> 'from' = p.lead_id::text)));
  -- 128: the subsystems nobody leads now, so step 5 can say it until somebody does
  perform season_note(v_id, 'no_lead', (select jsonb_agg(s.id) from org_subsystems s
    where s.archived_at is null and not exists (select 1 from person_org o where o.leads and o.subsystem_id = s.id)
      and (exists (select 1 from unnest(v_led) x where split_part(x, '|', 2) = s.id::text)
        or exists (select 1 from jsonb_array_elements_text(coalesce(v_data -> 'leaders', '[]')) x where split_part(x, '|', 2) = s.id::text))));
  return v_out;
end;
$$;

revoke execute on function public.season_undo_leads(), public.season_plan_115() from public, anon, authenticated;
revoke execute on function public.season_plan(), public.save_season_step_seen(text, int, jsonb, boolean, jsonb) from public, anon;
grant execute on function public.season_plan(), public.save_season_step_seen(text, int, jsonb, boolean, jsonb) to authenticated;

select public.migration_done(128, '128_season_gaps.sql');
