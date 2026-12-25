select public.migration_begin(111);

-- =============================================================================
-- 111: Roles only come from someone who may give them
-- =============================================================================
--
--   1. person_org.leads: which subsystems a Subsystem Lead leads. Until now it was every subsystem they were listed in,
--      and people list themselves. It's set by whoever gives the role, hands it over, or places the person; never by the
--      person themselves. It manages that Space (098) and reads that subsystem's self-evals (084).
--      Everyone who is a Subsystem Lead today keeps leading every subsystem they're in now, so nobody loses a Space.
--      Admin → Divisions & people lists whoever leads several, to check once (leads_by_name is empty until someone did).
--   2. The new season's picks keep who made them. A pick is refused when that person couldn't give the role in
--      Admin → Users, and it's checked again when the season starts. Picks saved before this don't say who made them:
--      they're shown, and wait until an Admin saves step 3 again.
--   3. A lead hands over only a subsystem they lead, and stops leading it.
--   4. Undoing a season is refused when it would change roles the person couldn't change themselves (an Admin can), and
--      when it would leave the team with no Admin.
--   5. Step 1's answers keep who filled them in (season_answers.by_user). What someone answered themselves is changed only
--      by them or an Admin, and only an Admin answers for another Admin. Step 5 names everyone who leaves.
--   Nothing stored before this is deleted.
-- =============================================================================

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'person_org' and column_name = 'leads') then
    alter table public.person_org add column leads boolean not null default false, add column leads_by_name text not null default '';
    update public.person_org o set leads = true
    where o.subsystem_id is not null
      and exists (select 1 from public.profile_roles p where p.user_id = o.user_id and p.role = public.eval_seed_key('subsystem_lead'));
  end if;
end $$;

do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'season_answers' and column_name = 'by_user') then
    alter table public.season_answers add column by_user uuid references public.profiles(id) on delete set null;   -- null: from before 111, somebody else's
    update public.season_answers a set by_user = a.user_id from public.profiles p
    where p.id = a.user_id and a.by_name <> '' and a.by_name in (p.full_name, p.email);
  end if;
end $$;

/**
 * After someone got or lost the Subsystem Lead role. Lost: they lead nothing. Got it, leading nothing yet: they lead the
 * one subsystem they're in. With several (people list themselves) nobody guesses: it's chosen in Admin → Divisions & people.
 */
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
  elsif coalesce(current_setting('onesolar.still_lead', true), '') <> v_user::text
        and not exists (select 1 from person_org where user_id = v_user and leads) then
    update person_org set leads = true, leads_by_name = coalesce(my_display_name(), '')
    where id in (select (array_agg(o.id))[1] from person_org o join org_subsystems s on s.id = o.subsystem_id and s.archived_at is null
                 where o.user_id = v_user having count(*) = 1);
  end if;
  return null;
end;
$$;
-- At the end of the transaction: saving someone's roles takes them all away and puts them back.
drop trigger if exists person_lead_settle on public.profile_roles;
create constraint trigger person_lead_settle after insert or delete on public.profile_roles
  deferrable initially deferred for each row execute function public.person_lead_settle();

/** 098: whoever the Space names as its lead, a lead of its subsystem (111: one they were given to lead), or a Chief Engineer of its division. */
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
          and exists (select 1 from person_org po where po.user_id = p_user and po.leads and po.subsystem_id = p.subsystem_id))
      or (coalesce(s.division_id, p.division_id) is not null
          and exists (select 1 from profile_roles r where r.user_id = p_user and r.role = eval_seed_key('ce'))
          and exists (select 1 from person_org po where po.user_id = p_user and po.division_id = coalesce(s.division_id, p.division_id)))));
$$;

/** 084, and 111: a lead reads for the subsystems they lead, not every one they're in. */
create or replace function public.eval_is_subsystem_lead_of(p_lead uuid, p_member uuid, p_division text default '', p_subsystem text default '')
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select p_lead is not null and p_member is not null and p_lead <> p_member
    and exists (select 1 from profile_roles where user_id = p_lead and role = eval_seed_key('subsystem_lead'))
    and exists (
      select 1 from person_org l
      where l.user_id = p_lead and l.leads and l.subsystem_id is not null
        and (l.subsystem_id in (select m.subsystem_id from person_org m where m.user_id = p_member and m.subsystem_id is not null)
             or l.subsystem_id = (select x.subsystem_id from person_org_match(p_division, p_subsystem) x)));
$$;

/** 107, and 111: only who really leads it. */
create or replace function public.season_welcome()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  me uuid := auth.uid();
  c  season_changes;
begin
  if me is null or not is_member() then return null; end if;
  select * into c from season_changes where undone_at is null order by id desc limit 1;
  if c.id is null or c.to_season <> current_season() or c.started_at < now() - interval '45 days' then return null; end if;
  if (select accepted_at from profiles where id = me) > c.started_at then return null; end if;   -- new people get "You're in" instead
  return jsonb_build_object('season', c.to_season,
    'places', (select coalesce(jsonb_agg(jsonb_build_object('name', s.name, 'leads', (
        select coalesce(jsonb_agg(distinct p.full_name), '[]') from profiles p
        where p.id <> me and is_member(p.id) and (p.id in (select lead_id from pm_projects where subsystem_id = s.id and archived_at is null)
          or (exists (select 1 from profile_roles x where x.user_id = p.id and x.role = eval_seed_key('subsystem_lead'))
              and exists (select 1 from person_org y where y.user_id = p.id and y.leads and y.subsystem_id = s.id))))) order by o.main desc, s.name), '[]')
      from person_org o join org_subsystems s on s.id = o.subsystem_id where o.user_id = me),
    'open', (select count(*) from pm_items where owner_id = me and archived_at is null and category <> 'done'));
end;
$$;

/** 098's, and 111: which of them they lead. */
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
  v_lead boolean := exists (select 1 from profile_roles where user_id = p_user and role = eval_seed_key('subsystem_lead'));
  v_gives boolean := p_user is distinct from auth.uid() or is_admin();   -- nobody makes themselves a subsystem's lead
  v_led uuid[] := coalesce((select array_agg(subsystem_id) from person_org where user_id = p_user and leads), '{}');
  v_leads boolean;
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
    -- 111: do they lead it? As asked ("leads"); else as it was; else a lead who leads nothing yet leads the place someone else puts them in.
    v_leads := v_lead and v_sub.id is not null and coalesce((it ->> 'leads')::boolean, v_sub.id = any(v_led)
      or (v_gives and v_led = '{}' and not exists (select 1 from person_org where user_id = p_user and subsystem_id = v_sub.id)
          and not exists (select 1 from jsonb_array_elements(v_new) x where (x ->> 'leads')::boolean)));
    if (it ->> 'leads')::boolean and not v_lead then
      raise exception 'Give them the % role first (Admin → Users).', coalesce((select label from roles where key = eval_seed_key('subsystem_lead')), 'Subsystem Lead');
    end if;
    if v_leads is distinct from (v_sub.id is not null and v_sub.id = any(v_led)) then
      if v_leads and not v_gives then
        raise exception 'You can''t make yourself the lead of %. Ask an Admin or a Chief Engineer.', v_sub.name using errcode = '42501';
      elsif not person_org_may_edit(p_user, v_div.id) then
        raise exception 'You can only change subsystems in your own divisions (not %). Ask an Admin.', v_div.name;
      end if;
    end if;
    if not exists (select 1 from jsonb_array_elements(v_new) x where x ->> 'd' = v_div.id::text and (x ->> 's') is not distinct from v_sub.id::text) then
      v_new := v_new || jsonb_build_array(jsonb_build_object('d', v_div.id, 's', v_sub.id, 'main', coalesce((it ->> 'main')::boolean, false),
        'leads', v_leads, 'by', case when not v_leads then '' when it ? 'leads' and v_gives and person_org_may_edit(p_user, v_div.id) or not v_sub.id = any(v_led) then coalesce(my_name(), '')
          else (select leads_by_name from person_org where user_id = p_user and subsystem_id = v_sub.id limit 1) end));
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
  insert into person_org (user_id, division_id, subsystem_id, main, updated_by_name, leads, leads_by_name)
  select p_user, (x ->> 'd')::uuid, nullif(x ->> 's', '')::uuid,
         (x ->> 'd') || '/' || coalesce(x ->> 's', '') = v_main_key, coalesce(my_name(), ''), (x ->> 'leads')::boolean, x ->> 'by'
  from jsonb_array_elements(v_new) x;
end;
$$;

-- ---- Who may give a role ---------------------------------------------------------------------------------------

/** 042's rule for anyone, not only the signed-in person: why p_by may not give or take this role ('' = they may). */
create or replace function public.role_change_problem_for(p_by uuid, p_role text)
returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_missing text;
begin
  if is_admin(p_by) then return ''; end if;
  if p_role = 'member' then return ''; end if;   -- the base role every accepted person has
  if p_role = 'admin' then return 'Only an Admin can give or take the Admin role.'; end if;
  if role_is_privileged(p_role) then
    return format('Only an Admin can give or take "%s": it can manage people, edit roles, or change the workflow.',
                  coalesce((select label from roles where key = p_role), p_role));
  end if;
  select string_agg(coalesce(pm.label, x.permission), ', ' order by x.permission) into v_missing
  from unnest(role_permission_list(p_role)) as x(permission) left join permissions pm on pm.key = x.permission
  where not user_has_permission(p_by, x.permission);
  if v_missing is not null then
    return format('You can''t give or take "%s": it includes things you can''t do yourself (%s). Ask an Admin.',
                  coalesce((select label from roles where key = p_role), p_role), v_missing);
  end if;
  return '';
end;
$$;
create or replace function public.role_change_problem(p_role text)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select role_change_problem_for(auth.uid(), p_role);
$$;

/** Why p_by may not move a role from one person to another: the rules of set_user_roles (044). '' = they may. */
create or replace function public.role_move_problem(p_by uuid, p_role text, p_from uuid, p_to uuid)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select case
    when p_role in ('member', 'guest', 'alumni') then 'That isn''t a role to hand over.'
    when p_by is null or not user_has_permission(p_by, 'users.manage') then 'needs someone who can manage people'
    when p_by in (p_to, p_from) and not is_admin(p_by) then 'You can''t change your own roles. Ask an Admin.'
    when role_change_problem_for(p_by, p_role) <> '' then role_change_problem_for(p_by, p_role)
    when (is_admin(p_to) or is_admin(p_from)) and not is_admin(p_by) then 'Only an Admin can change an Admin''s roles.'
    else '' end;
$$;

/** Why a pick from step 3 can't count because of who made it ('' = it can). */
create or replace function public.season_picker_problem(p_pick jsonb)
returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_by uuid := nullif(p_pick ->> 'by', '')::uuid;
begin
  if v_by is null then return 'it isn''t known who picked this. An Admin has to check step 3 and save it again.'; end if;
  if role_move_problem(v_by, p_pick ->> 'role', nullif(p_pick ->> 'from', '')::uuid, nullif(p_pick ->> 'to', '')::uuid) <> '' then
    return format('%s picked this and can''t give that role. Someone who can has to check step 3 and save it again.',
                  coalesce((select nullif(full_name, '') from profiles where id = v_by), 'Someone who left'));
  end if;
  return '';
end;
$$;

-- ---- Step 3 keeps who picked what ------------------------------------------------------------------------------

/** 108, and 111: a pick needs someone who could give that role; the ones already there stay as they were. */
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

/** 108, and 111: who leads which subsystem, who made each pick, why one would be left out, and an Undo only an Admin can do. */
create or replace function public.season_plan()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v        jsonb;
  v_season text;
begin
  perform require_permission('seasons.manage');
  v := season_plan_107();
  v_season := v ->> 'season';
  if jsonb_typeof(v -> 'started') = 'object' then
    v := jsonb_set(v, '{started,undo_wait}', to_jsonb(season_undo_problem_107() = '' and season_undo_roles_problem() <> ''));   -- it can be, by someone else or after something
  end if;
  return v || jsonb_build_object(
    'people', (select coalesce(jsonb_agg(l.x || jsonb_build_object(
        'answer_by', case when a.by_user is distinct from a.user_id then coalesce((select nullif(full_name, '') from profiles where id = a.by_user), nullif(a.by_name, ''), 'someone') end,
        'answer_locked', season_answer_problem(auth.uid(), p.id, v_season),
        'leave_problem', season_leaver_problem(a)) order by l.o), '[]')
      from jsonb_array_elements(v -> 'people') with ordinality l(x, o) join profiles p on p.id::text = l.x ->> 'id'
      left join season_answers a on a.user_id = p.id and a.season = v_season),
    'choices', (v -> 'choices') || jsonb_build_object('leads', (
      select coalesce(jsonb_agg(l.x || jsonb_build_object(
        'to_name', (select coalesce(nullif(full_name, ''), email) from profiles where id::text = l.x ->> 'to'),
        'by_name', (select coalesce(nullif(full_name, ''), email) from profiles where id::text = l.x ->> 'by'),
        'problem', case when coalesce(l.x ->> 'to', '') in ('', coalesce(l.x ->> 'from', '')) or exists (select 1 from season_handovers h where h.season = v_season and h.role = l.x ->> 'role'
            and coalesce(h.sub::text, '') = coalesce(l.x ->> 'sub', '') and h.from_user::text = l.x ->> 'from' and h.to_user::text = l.x ->> 'to') then ''
          else coalesce(nullif(role_move_problem(auth.uid(), l.x ->> 'role', nullif(l.x ->> 'from', '')::uuid, nullif(l.x ->> 'to', '')::uuid), ''), season_picker_problem(l.x)) end) order by l.o), '[]')
      from jsonb_array_elements(season_leads(v_season)) with ordinality l(x, o))),
    'places', (select coalesce(jsonb_agg(jsonb_build_object('user', o.user_id, 'sub', s.id, 'name', s.name, 'leads', o.leads) order by s.name), '[]')
      from person_org o join org_subsystems s on s.id = o.subsystem_id where s.archived_at is null),
    'handed', (select coalesce(jsonb_agg(jsonb_build_object('role', role, 'sub', coalesce(sub::text, ''), 'from', from_user, 'to', to_user)), '[]')
      from season_handovers where season = v_season));
end;
$$;

-- ---- Step 1 keeps who said what ---------------------------------------------------------------------------------

/** Why p_by may not fill in, change or take away someone's answer ('' = they may). */
create or replace function public.season_answer_problem(p_by uuid, p_user uuid, p_season text)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select case when p_by = p_user or is_admin(p_by) then ''
    when is_admin(p_user) then 'Only an Admin can answer for an Admin.'
    when exists (select 1 from season_answers where season = p_season and user_id = p_user and by_user = p_user)
      then format('%s answered this themselves. Ask them to change it, or ask an Admin.', coalesce((select nullif(full_name, '') from profiles where id = p_user), 'They'))
    else '' end;
$$;

/** Why someone's "graduating" or "leaving" can't be carried out: an Admin leaves only when they or another Admin said so. */
create or replace function public.season_leaver_problem(p_answer season_answers)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select case when p_answer.answer in ('graduating', 'leaving') and is_admin(p_answer.user_id) and p_answer.by_user is distinct from p_answer.user_id
      and not coalesce(is_admin(p_answer.by_user), false)
    then 'only an Admin can answer for an Admin. They, or an Admin, have to answer again on step 1.' else '' end;
$$;

/** 107, and 111: not over someone's own answer, nor for an Admin, unless an Admin does it. */
create or replace function public.answer_season(p_answer text, p_user uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user   uuid := coalesce(p_user, auth.uid());
  v_season text := season_planned();
  v_why    text;
begin
  if auth.uid() is null or not is_member() then raise exception 'Only people on the team can answer.'; end if;
  if v_user <> auth.uid() then perform require_permission('seasons.manage'); end if;
  if not is_member(v_user) then raise exception 'They''re not on the team any more.'; end if;
  if v_season = '' then raise exception 'There''s no season to answer for.'; end if;
  if v_season = current_season() and v_user = auth.uid() and not has_permission('seasons.manage') then
    raise exception '% has already started. Tell a Chief Engineer if your plans changed.', v_season;
  end if;
  perform 1 from season_answers where season = v_season and user_id = v_user for update;
  v_why := season_answer_problem(auth.uid(), v_user, v_season);
  if v_why <> '' then raise exception '%', v_why using errcode = '42501'; end if;
  if p_answer is null or p_answer = '' then
    delete from season_answers where season = v_season and user_id = v_user;
    return;
  end if;
  if p_answer not in ('back', 'graduating', 'leaving') then raise exception 'Answer coming back, graduating or leaving.'; end if;
  insert into season_answers (season, user_id, answer, by_name, by_user) values (v_season, v_user, p_answer, coalesce(my_display_name(), ''), auth.uid())
  on conflict (season, user_id) do update set answer = excluded.answer, answered_at = now(), by_name = excluded.by_name, by_user = excluded.by_user;
end;
$$;

-- ---- Handing over ----------------------------------------------------------------------------------------------

/** Someone gave up a subsystem (now, or with the season): they don't lead it, also when they get another one to lead. */
create or replace function public.person_stop_leading(p_user uuid, p_sub uuid)
returns void
language sql security definer set search_path = public, pg_temp
as $$
  update person_org set leads = false, leads_by_name = '' where user_id = p_user and subsystem_id = p_sub and leads;
$$;

/** 109, and 111: only when they lead another one. */
create or replace function public.leave_led_subsystem(p_user uuid, p_sub uuid)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v person_org;
begin
  if not exists (select 1 from person_org o join org_subsystems s on s.id = o.subsystem_id and s.archived_at is null
                 where o.user_id = p_user and o.leads and o.subsystem_id <> p_sub) then return null; end if;
  delete from person_org where user_id = p_user and subsystem_id = p_sub returning * into v;
  if v.id is null then return null; end if;
  if v.main then
    update person_org set main = true where id = (select o.id from person_org o join org_subsystems s on s.id = o.subsystem_id and s.archived_at is null
      where o.user_id = p_user order by s.name limit 1);
  end if;
  return to_jsonb(v);
end;
$$;

/** 109, and 111: only a subsystem they lead, and they stop leading it. */
create or replace function public.hand_over_role_now_109(p_role text, p_sub uuid, p_to uuid)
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
$$;

/** 108, and 111: only a subsystem they lead. */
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
  if p_role = eval_seed_key('subsystem_lead') and (p_sub is null or not exists (select 1 from person_org where user_id = me and leads and subsystem_id = p_sub)) then
    raise exception 'You can only hand over a subsystem you lead.';
  end if;
  if not is_member(p_to) then raise exception 'Pick someone on the team.'; end if;
  insert into season_handovers (season, role, sub, from_user, to_user) values (p_season, p_role, p_sub, me, p_to);
end;
$$;

/** 108, and 111: only the subsystems they lead. */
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
      join person_org o on o.user_id = me and o.leads join org_subsystems s on s.id = o.subsystem_id and s.archived_at is null
      where p.user_id = me and r.key = v_lead) x;
  return jsonb_build_object('positions', v_rows, 'people', case when v_rows = '[]' then '[]'::jsonb else (
    select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.full_name, ''), p.email)) order by p.full_name), '[]')
    from profiles p where p.id <> me and is_member(p.id)
      and not exists (select 1 from season_answers a where a.season = v_season and a.user_id = p.id and a.answer <> 'back')) end);
end;
$$;

/** 109, and 111: a pick counts only if whoever made it could give that role; the lead of a subsystem is written down (and undone). */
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
  -- who held what before this run: a hand-over counts only from someone who really has the role
  v_held    text[] := (select array_agg(user_id || '|' || role) from profile_roles);
  v_led     text[] := coalesce((select array_agg(user_id || '|' || subsystem_id) from person_org where leads), '{}');   -- for Undo
  -- before anyone's role moves: whoever picked the leads may hand over their own role in the same start
  v_leavers jsonb := coalesce((select jsonb_object_agg(a.user_id, season_leaver_problem(a)) from season_answers a where a.season = p_season), '{}');
  v_pickers text[] := (select array_agg(season_picker_problem(x) order by o) from jsonb_array_elements(season_leads(p_season)) with ordinality l(x, o));
begin
  for r in select x, o from jsonb_array_elements(season_leads(p_season)) with ordinality l(x, o) loop
    v_role := r.x ->> 'role';
    v_from := nullif(r.x ->> 'from', '')::uuid;
    v_to := nullif(r.x ->> 'to', '')::uuid;
    v_sub := nullif(r.x ->> 'sub', '')::uuid;
    continue when v_to is null or v_to is not distinct from v_from or not exists (select 1 from roles where key = v_role);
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
          -- 111: both whoever starts it and whoever picked it have to be allowed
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
           and (v_role is distinct from v_lead or v_sub is null or exists (select 1 from person_org where user_id = v_from and leads and subsystem_id = v_sub)) then   -- 111: a lead of something else stays one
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

  update person_org o set leads = false, leads_by_name = '' where leads and not exists (select 1 from profile_roles p where p.user_id = o.user_id and p.role = v_lead);
  select jsonb_agg(jsonb_build_object('user', user_id, 'sub', subsystem_id, 'was', not leads)) into v_rows
  from person_org where subsystem_id is not null and leads <> (user_id || '|' || subsystem_id = any(v_led));
  if v_rows is not null then perform season_note(p_change, 'led', v_rows); end if;
  return v_failed;
end;
$$;

/** 110, and 111: "another subsystem to lead", not just to be in. */
create or replace function public.season_apply_people(p_change bigint, p_season text)
returns text[]
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_failed text[];
  v_leads  jsonb := season_leads(p_season);
  v_roles  text[] := coalesce((select array_agg(user_id || '|' || role) from profile_roles), '{}');
  v_places text[] := coalesce((select array_agg(user_id || '|' || subsystem_id) from person_org where leads), '{}');
begin
  v_failed := season_apply_people_109(p_change, p_season);
  insert into os_notices (user_id, kind, ref_id, change_id, actor_name, title, body)
  select x.to_user, 'role', gen_random_uuid(), p_change, x.who, os_role_title(x.role, x.sub),
         x.who || case when x.handed then ' handed this over to you for ' else ' gave you this for ' end || p_season || '. Open "Your first week" to see what to do.'
  from (
    select distinct on (l.to_user, l.role, l.sub) l.to_user, l.role, l.sub, h.id is not null as handed,
           coalesce(case when h.id is not null then (select nullif(full_name, '') from profiles where id = l.from_user) else nullif(my_display_name(), '') end, 'Your team') as who
    from (select nullif(e ->> 'to', '')::uuid as to_user, nullif(e ->> 'from', '')::uuid as from_user, e ->> 'role' as role, nullif(e ->> 'sub', '')::uuid as sub
          from jsonb_array_elements(v_leads) e) l
    left join season_handovers h on h.season = p_season and h.role = l.role and h.sub is not distinct from l.sub and h.from_user = l.from_user and h.to_user = l.to_user
    where l.to_user is distinct from auth.uid()
      and exists (select 1 from profile_roles p where p.user_id = l.to_user and p.role = l.role)
      and (not l.to_user || '|' || l.role = any(v_roles)
        or (l.sub is not null and not l.to_user || '|' || l.sub = any(v_places) and exists (select 1 from person_org o where o.user_id = l.to_user and o.leads and o.subsystem_id = l.sub)))
    order by l.to_user, l.role, l.sub, h.id nulls last) x;
  return v_failed;
end;
$$;

-- ---- Undo ------------------------------------------------------------------------------------------------------

/** Each person's roles once the last season is undone. Goes through them as undo_new_season_107 does: not where they changed since. */
create or replace function public.season_undo_after()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_after jsonb := '{}';
  r       record;
begin
  for r in
    select e.x, e.x ->> 'user' as who from season_applied a, jsonb_array_elements(coalesce(a.data -> 'roles', '[]')) with ordinality e(x, o)
    where a.change_id = (select id from season_changes where undone_at is null order by id desc limit 1) order by e.o desc
  loop
    continue when coalesce(v_after -> r.who, to_jsonb(roles_of(r.who::uuid))) <> r.x -> 'now' or not exists (select 1 from profiles where id = r.who::uuid);
    v_after := v_after || jsonb_build_object(r.who, (select coalesce(jsonb_agg(k order by k), '[]') from jsonb_array_elements_text(r.x -> 'was') k where exists (select 1 from roles where key = k)));
  end loop;
  return v_after;
end;
$$;

/** Why the season can't be undone because of people's roles ('' = it can): they're not this person's to change, or no Admin would be left. */
create or replace function public.season_undo_roles_problem()
returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_after jsonb := season_undo_after();
  v_names text[] := '{}';
  v_diff  text[];
  r       record;
begin
  for r in select p.id, coalesce(nullif(p.full_name, ''), p.email) as name, array(select jsonb_array_elements_text(e.value)) as after
           from jsonb_each(v_after) e join profiles p on p.id = e.key::uuid order by 2 loop
    v_diff := array(select k from ((select unnest(roles_of(r.id)) except select unnest(r.after)) union (select unnest(r.after) except select unnest(roles_of(r.id)))) d(k));
    continue when cardinality(v_diff) = 0;
    if not is_admin() and (not has_permission('users.manage') or r.id = auth.uid() or is_admin(r.id)
        or exists (select 1 from unnest(v_diff) k where k not in ('guest', 'alumni') and role_change_problem(k) <> '')) then
      v_names := v_names || r.name;
    end if;
  end loop;
  if cardinality(v_names) = 0 then
    if exists (select 1 from profile_roles where role = 'admin')
       and not exists (select 1 from profile_roles where role = 'admin' and not v_after ? user_id::text)
       and not exists (select 1 from jsonb_each(v_after) e where e.value ? 'admin') then
      return 'Undo would leave the team with no Admin: whoever was Admin before has had their roles changed since. Make one more person an Admin first (Admin → Users), then undo.';
    end if;
    return '';
  end if;
  return format('Undo would also change roles you can''t change yourself (%s%s). Ask an Admin to undo it.',
                array_to_string(v_names[1:4], ', '), case when cardinality(v_names) > 4 then format(' and %s more', cardinality(v_names) - 4) else '' end);
end;
$$;

/** 107, and 111: nor when it would change roles this person can't change. */
alter function public.season_undo_problem() rename to season_undo_problem_107;
create or replace function public.season_undo_problem()
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(nullif(season_undo_problem_107(), ''), season_undo_roles_problem());
$$;

/** 109, and 111: whoever led a subsystem before leads it again; refused when it would change roles this person can't change. */
create or replace function public.undo_new_season()
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_data jsonb;
  v_out  text;
  v      person_org;
  v_lead text := eval_seed_key('subsystem_lead');
  r      record;
begin
  perform require_permission('seasons.manage');
  if season_undo_problem_107() = '' and season_undo_roles_problem() <> '' then raise exception '%', season_undo_roles_problem() using errcode = '42501'; end if;
  select a.data into v_data from season_applied a
  where a.change_id = (select id from season_changes where undone_at is null order by id desc limit 1);
  v_out := undo_new_season_107();
  for r in select x from jsonb_array_elements(coalesce(v_data -> 'left', '[]')) with ordinality e(x, o) order by o desc loop
    v := jsonb_populate_record(null::person_org, '{"leads": true, "leads_by_name": ""}'::jsonb || r.x);   -- (left before 111: they led it)
    continue when not exists (select 1 from profiles where id = v.user_id) or not exists (select 1 from org_subsystems where id = v.subsystem_id)
      or exists (select 1 from person_org where user_id = v.user_id and subsystem_id = v.subsystem_id);
    if v.main then update person_org set main = false where user_id = v.user_id and main; end if;
    insert into person_org select v.*;
  end loop;
  for r in select x from jsonb_array_elements(coalesce(v_data -> 'led', '[]')) with ordinality e(x, o) order by o desc loop
    update person_org o set leads = (r.x ->> 'was')::boolean
    where o.user_id = (r.x ->> 'user')::uuid and o.subsystem_id = (r.x ->> 'sub')::uuid
      and (not (r.x ->> 'was')::boolean or exists (select 1 from profile_roles p where p.user_id = o.user_id and p.role = v_lead));
  end loop;
  return v_out;
end;
$$;

revoke execute on function public.person_lead_settle(), public.role_change_problem_for(uuid, text), public.role_move_problem(uuid, text, uuid, uuid),
  public.season_picker_problem(jsonb), public.season_undo_roles_problem(), public.season_undo_problem_107(), public.season_undo_after(),
  public.season_answer_problem(uuid, uuid, text), public.season_leaver_problem(public.season_answers), public.person_stop_leading(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.season_undo_problem() from public, anon;
grant execute on function public.season_undo_problem() to authenticated;

select public.migration_done(111, '111_role_safety.sql');
