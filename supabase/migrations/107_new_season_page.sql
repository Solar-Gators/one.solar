select public.migration_begin(107);

-- =============================================================================
-- 107: New season: seven steps on one page, carried out when the season starts, with one Undo
-- =============================================================================
--
--   1. season_plans: what was decided for a season (who takes whose work, what happens to last season's orders, who
--      leads, each Space's unfinished work, the accounts outside one.solar). Nothing happens until the season starts.
--   2. season_answers: "are you coming back?", asked of everyone in May (Inbox). Only they and the people who start
--      seasons can read an answer.
--   3. start_planned_season(): starts the season (106) and carries the plan out. What it changed is kept in
--      season_applied, so undo_new_season() puts each piece back.
--      Changing people follows the same rules as Admin → Users: what the person starting may not do is listed for
--      someone who may, never done.
--   4. my_inbox(): the question, the planning reminder (May and August), the new Treasurer's money step, a lead's
--      unfinished work, and "did it arrive?".
--   5. Recently deleted can hold requests, so drafts cleared out with the old season can be put back for 90 days.
--   Nothing stored before this is changed.
-- =============================================================================

create table if not exists public.season_plans (
  season      text primary key,
  choices     jsonb not null default '{}',
  done        jsonb not null default '{}',     -- { "1": { by, at } }
  updated_at  timestamptz not null default now()
);
create table if not exists public.season_answers (
  season      text not null,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  answer      text not null check (answer in ('back', 'graduating', 'leaving')),
  answered_at timestamptz not null default now(),
  by_name     text not null default '',
  primary key (season, user_id)
);
create table if not exists public.season_applied (
  change_id  bigint primary key references public.season_changes(id) on delete cascade,
  data       jsonb not null default '{}'
);
alter table public.season_plans enable row level security;
alter table public.season_answers enable row level security;
alter table public.season_applied enable row level security;
drop policy if exists "season managers" on public.season_plans;
create policy "season managers" on public.season_plans for select to authenticated using (is_member() and has_permission('seasons.manage'));
drop policy if exists "own or season managers" on public.season_answers;
create policy "own or season managers" on public.season_answers for select to authenticated
  using (user_id = auth.uid() or (is_member() and has_permission('seasons.manage')));
revoke all on public.season_plans, public.season_answers, public.season_applied from anon, authenticated;
grant select on public.season_plans, public.season_answers to authenticated;

-- ---- Helpers --------------------------------------------------------------------------------------------------

/** The season being planned: this one for six months after it starts, otherwise the next. '' when the season isn't a year. */
create or replace function public.season_planned()
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select case
    when exists (select 1 from season_changes where undone_at is null and to_season = current_season() and started_at > now() - interval '180 days') then current_season()
    when current_season() ~ '^\d{4}-\d{4}$' then format('%s-%s', split_part(current_season(), '-', 1)::int + 1, split_part(current_season(), '-', 1)::int + 2)
    else '' end;
$$;

/** Is the season being planned still to come, in the summer it starts? (When the question and reminder are due.) */
create or replace function public.season_due()
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select season_planned() <> '' and season_planned() <> current_season()
    and extract(month from now() at time zone 'America/New_York') between 5 and 8
    and split_part(season_planned(), '-', 1)::int = extract(year from now() at time zone 'America/New_York')::int;
$$;

/** Add to a list in what the season change did, for Undo. */
create or replace function public.season_note(p_change bigint, p_key text, p_rows jsonb)
returns void
language sql security definer set search_path = public, pg_temp
as $$
  insert into season_applied (change_id, data) values (p_change, jsonb_build_object(p_key, coalesce(p_rows, '[]')))
  on conflict (change_id) do update
    set data = season_applied.data || jsonb_build_object(p_key, coalesce(season_applied.data -> p_key, '[]') || coalesce(p_rows, '[]'));
$$;

/** A Space's unfinished work: clear the dates that have passed ('carry'), archive it ('archive'), or neither ('leave'). */
create or replace function public.season_apply_work(p_change bigint, p_project uuid, p_choice text)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_rows  jsonb;
  v_today date := (now() at time zone 'America/New_York')::date;
  v_n     int;
begin
  if p_choice = 'carry' then
    select jsonb_agg(jsonb_build_object('id', id, 'start', start_date, 'due', due_date)) into v_rows
    from pm_items where project_id = p_project and archived_at is null and category <> 'done' and due_date < v_today;
    if v_rows is null then return; end if;
    update pm_items set due_date = null, start_date = case when start_date < v_today then null else start_date end,
                        version = version + 1, updated_at = now()
    where id in (select (x ->> 'id')::uuid from jsonb_array_elements(v_rows) x);
    perform season_note(p_change, 'dates', v_rows);
  elsif p_choice = 'archive' then
    select jsonb_agg(id) into v_rows from pm_items where project_id = p_project and archived_at is null and category <> 'done';
    if v_rows is null then return; end if;
    update pm_items set archived_at = now(), version = version + 1, updated_at = now()
    where id in (select x::uuid from jsonb_array_elements_text(v_rows) x);
    perform season_note(p_change, 'archived', v_rows);
  else
    return;
  end if;
  v_n := jsonb_array_length(v_rows);
  perform pmx_log(p_project, null, case when p_choice = 'carry' then 'updated' else 'archived' end,
    format(case when p_choice = 'carry' then 'New season: cleared the old dates on %s unfinished item%s' else 'New season: archived %s unfinished item%s' end,
           v_n, case when v_n = 1 then '' else 's' end), '{}');
end;
$$;

/**
 * The people part of the plan: new leads first, then graduates and leavers (so the last Treasurer is replaced before
 * they go). Each one on its own, by the same rules as Admin → Users; returns what couldn't be done, in words.
 * Safe to run again: what's done is skipped.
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
begin
  for r in select x from jsonb_array_elements(coalesce(v_plan -> 'leads', '[]')) x loop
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
        -- the rules of set_user_roles (044)
        if not has_permission('users.manage') then raise exception 'needs someone who can manage people'; end if;
        if auth.uid() in (v_to, v_from) and not is_admin() then raise exception 'You can''t change your own roles. Ask an Admin.'; end if;
        v_problem := role_change_problem(v_role);
        if v_problem <> '' then raise exception '%', v_problem; end if;
        if (is_admin(v_to) or is_admin(v_from)) and not is_admin() then raise exception 'Only an Admin can change an Admin''s roles.'; end if;
        perform set_config('onesolar.roles_logged', 'on', true);
        if not exists (select 1 from profile_roles where user_id = v_to and role = v_role) then
          v_was := roles_of(v_to);
          insert into profile_roles (user_id, role) values (v_to, v_role);
          perform log_role_change(v_to, v_was, roles_of(v_to), 'new season', p_season);
          perform season_note(p_change, 'roles', jsonb_build_array(jsonb_build_object('user', v_to, 'was', to_jsonb(v_was), 'now', to_jsonb(roles_of(v_to)))));
        end if;
        if v_from is not null and exists (select 1 from profile_roles where user_id = v_from and role = v_role) then
          v_was := roles_of(v_from);
          insert into profile_roles (user_id, role) values (v_from, 'member') on conflict do nothing;
          delete from profile_roles where user_id = v_from and role = v_role;
          perform log_role_change(v_from, v_was, roles_of(v_from), 'new season', p_season);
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
revoke execute on function public.season_planned(), public.season_due(), public.season_note(bigint, text, jsonb),
  public.season_apply_work(bigint, uuid, text), public.season_apply_people(bigint, text) from public, anon, authenticated;

-- ---- The page -------------------------------------------------------------------------------------------------

/** Everything the New season page shows. */
create or replace function public.season_plan()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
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
      from roles r where r.key not in ('member', 'guest', 'alumni')),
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
$$;

/** Save one step of the plan. p_done: tick the step (or untick it). */
create or replace function public.save_season_step(p_season text, p_step int, p_choices jsonb, p_done boolean)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_key text := (array['leavers', 'orders', 'leads', 'work_asked', null, 'money', 'outside'])[p_step];
begin
  perform require_permission('seasons.manage');
  if p_season is distinct from season_planned() then raise exception 'The season has changed since you opened this page. Reload it.'; end if;
  if p_step is null or p_step not between 1 and 7 or p_step = 5 then raise exception 'Unknown step.'; end if;
  if p_step = 2 then
    if p_season = current_season() then raise exception 'The season has started, so these were already carried out.'; end if;
    if not has_permission('request.order') and jsonb_path_exists(coalesce(p_choices, '{}'), '$.** ? (@ == "cancel")') then
      raise exception 'Only the Treasurer can cancel approved orders.';
    end if;
  end if;
  if length(coalesce(p_choices, '{}')::text) > 200000 then raise exception 'That''s too much to save at once.'; end if;
  insert into season_plans (season) values (p_season) on conflict do nothing;
  update season_plans set
    choices = case when p_choices is null then choices when p_step = 4 then choices || jsonb_build_object('work_asked', now())
                   else choices || jsonb_build_object(v_key, p_choices) end,
    done = case when p_done is null then done when p_done
             then done || jsonb_build_object(p_step::text, jsonb_build_object('by', coalesce(my_display_name(), ''), 'at', now())) else done - p_step::text end,
    updated_at = now()
  where season = p_season;
end;
$$;

/** Coming back, graduating or leaving. Your own answer, or someone's you were told (people who start seasons). */
create or replace function public.answer_season(p_answer text, p_user uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user   uuid := coalesce(p_user, auth.uid());
  v_season text := season_planned();
begin
  if auth.uid() is null or not is_member() then raise exception 'Only people on the team can answer.'; end if;
  if v_user <> auth.uid() then perform require_permission('seasons.manage'); end if;
  if not is_member(v_user) then raise exception 'They''re not on the team any more.'; end if;
  if v_season = '' then raise exception 'There''s no season to answer for.'; end if;
  if v_season = current_season() and v_user = auth.uid() and not has_permission('seasons.manage') then
    raise exception '% has already started. Tell a Chief Engineer if your plans changed.', v_season;
  end if;
  if p_answer is null or p_answer = '' then
    delete from season_answers where season = v_season and user_id = v_user;
    return;
  end if;
  if p_answer not in ('back', 'graduating', 'leaving') then raise exception 'Answer coming back, graduating or leaving.'; end if;
  insert into season_answers (season, user_id, answer, by_name) values (v_season, v_user, p_answer, coalesce(my_display_name(), ''))
  on conflict (season, user_id) do update set answer = excluded.answer, answered_at = now(), by_name = excluded.by_name;
end;
$$;

/** What happens to a Space's unfinished work: decided by whoever may archive in it. After the season starts it happens right away. */
create or replace function public.decide_season_work(p_project uuid, p_choice text)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_season text := season_planned();
  v_was    text;
begin
  perform pmx_need(p_project, 'archive');
  if p_choice not in ('carry', 'archive', 'leave') then raise exception 'Choose carry on, archive or leave.'; end if;
  if v_season = '' then raise exception 'There''s no season to plan.'; end if;
  insert into season_plans (season) values (v_season) on conflict do nothing;
  select choices -> 'work' -> p_project::text ->> 'choice' into v_was from season_plans where season = v_season for update;
  if v_season = current_season() then
    if v_was in ('carry', 'archive') then raise exception 'This was already done when the season started.'; end if;
    perform season_apply_work((select id from season_changes where undone_at is null order by id desc limit 1), p_project, p_choice);
  end if;
  update season_plans set updated_at = now(), choices = choices || jsonb_build_object('work', coalesce(choices -> 'work', '{}')
    || jsonb_build_object(p_project::text, jsonb_build_object('choice', p_choice, 'by', coalesce(my_display_name(), ''), 'at', now())))
  where season = v_season;
end;
$$;

/** Start the season and carry the plan out. Returns { prefix, failed: [what someone else has to finish] }. */
create or replace function public.start_planned_season(p_season text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_prefix text := start_new_season(p_season);   -- 106: checks who, and that it's the next one
  v_change bigint;
  v_plan   jsonb := coalesce((select choices from season_plans where season = p_season), '{}');
  v_orders jsonb := v_plan -> 'orders';
  v_was    text;
  v_do     text;
  v_number text;
  r        record;
  w        record;
begin
  select id, from_season into v_change, v_was from season_changes where undone_at is null order by id desc limit 1;
  insert into season_applied (change_id) values (v_change);

  for r in select * from requests where season is distinct from p_season and status in ('Draft', 'Changes Requested', 'Submitted', 'Approved') order by created_at, request_number for update loop
    v_do := coalesce(v_orders -> 'one' ->> r.id::text,
                     v_orders ->> case r.status when 'Approved' then 'approved' when 'Submitted' then 'submitted' else 'drafts' end, 'leave');
    if v_do = 'move' then
      v_number := next_request_number();
      perform season_note(v_change, 'moved', jsonb_build_array(jsonb_build_object('id', r.id, 'season', r.season, 'number', r.request_number,
        'former', to_jsonb(r.former_numbers), 'status', r.status)));
      update requests set season = p_season, request_number = v_number, former_numbers = array_append(former_numbers, r.request_number) where id = r.id;
      update finance_purchases set season = p_season where request_id = r.id;
      insert into request_events (request_id, kind, actor_id, actor_name, note)
      values (r.id, 'moved', auth.uid(), coalesce(my_display_name(), ''), format('Was %s in %s', r.request_number, coalesce(nullif(r.season, ''), 'an earlier season')));
    elsif v_do = 'cancel' and r.status = 'Approved' then
      perform season_note(v_change, 'cancelled', jsonb_build_array(jsonb_build_object('id', r.id)));
      insert into request_events (request_id, kind, actor_id, actor_name, note)
      values (r.id, 'cancelled', auth.uid(), coalesce(my_display_name(), ''), format('Not ordered before %s started. Submit a new request if you still need it.', p_season));
      update requests set status = 'Cancelled', updated_at = now() where id = r.id;
    elsif v_do = 'delete' and r.status in ('Draft', 'Changes Requested') then
      with kept as (
        insert into deleted_records (kind, record_id, label, season, snapshot, children, deleted_by, deleted_by_name, scope_id)
        values ('request', r.id, r.request_number || ' · ' || coalesce(nullif(r.title, ''), 'Untitled request'), coalesce(r.season, ''), to_jsonb(r),
                jsonb_build_object('parts', os_capture('public.requests'::regclass, array[r.id])), auth.uid(), coalesce(my_display_name(), ''), r.created_by)
        returning id)
      select season_note(v_change, 'deleted', jsonb_build_array(id)) into w from kept;
      delete from requests where id = r.id;
    end if;
  end loop;

  for w in select key::uuid as project, value ->> 'choice' as choice from jsonb_each(coalesce(v_plan -> 'work', '{}')) loop
    perform season_apply_work(v_change, w.project, w.choice);
  end loop;

  return jsonb_build_object('prefix', v_prefix, 'failed', to_jsonb(season_apply_people(v_change, p_season)));
end;
$$;

/** After the start: the people changes that are still to do (an Admin finishing what a Chief Engineer couldn't). */
create or replace function public.finish_season_people()
returns text[]
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c season_changes;
begin
  perform require_permission('seasons.manage');
  select * into c from season_changes where undone_at is null order by id desc limit 1;
  if c.id is null or c.to_season <> current_season() or season_planned() <> current_season() then raise exception 'The season hasn''t started yet.'; end if;
  return season_apply_people(c.id, c.to_season);
end;
$$;

-- ---- Undo -----------------------------------------------------------------------------------------------------

/** 106, leaving out what the season change itself moved. */
create or replace function public.season_undo_problem()
returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  c season_changes;
  n int;
  v jsonb;
begin
  if not has_permission('seasons.manage') then return 'Your role can''t start or undo a season.'; end if;
  select * into c from season_changes where undone_at is null order by id desc limit 1;
  if c.id is null or c.to_season <> current_season() or c.from_season = '' then return 'There''s no season change to undo.'; end if;
  v := coalesce((select data -> 'moved' from season_applied where change_id = c.id), '[]');
  select count(*) into n from requests r where r.season = c.to_season and r.status <> 'Draft'
    and not exists (select 1 from jsonb_array_elements(v) m where m ->> 'id' = r.id::text and m ->> 'status' = r.status);
  if n > 0 then return format('%s request%s already submitted in %s.', n, case when n = 1 then ' was' else 's were' end, c.to_season); end if;
  select count(*) into n from finance_purchases where season = c.to_season and created_at >= c.started_at;
  if n > 0 then return format('%s purchase%s already added to %s in Finances.', n, case when n = 1 then ' was' else 's were' end, c.to_season); end if;
  select count(*) into n from finance_funds where season = c.to_season and updated_at >= c.started_at;
  if n > 0 then return format('%s funding source%s already added to %s in Finances.', n, case when n = 1 then ' was' else 's were' end, c.to_season); end if;
  return '';
end;
$$;

/** Put a deleted request back from its copy in Recently deleted. */
create or replace function public.season_put_back_request(p_id bigint)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare d deleted_records;
begin
  select * into d from deleted_records where id = p_id and kind = 'request' for update;
  if d.id is null or d.restored_at is not null then return; end if;
  perform os_put_back(d.children -> 'parts');
  update deleted_records set restored_at = now(), restored_by_name = coalesce(my_display_name(), '') where id = p_id;
end;
$$;

/** 106: take the last season change back, and (107) everything the plan did with it. What someone changed since stays. */
create or replace function public.undo_new_season()
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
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
    continue when to_jsonb(v_now) <> r.x -> 'now' or not exists (select 1 from profiles where id = (r.x ->> 'user')::uuid);
    delete from profile_roles where user_id = (r.x ->> 'user')::uuid;
    insert into profile_roles (user_id, role) select (r.x ->> 'user')::uuid, k from jsonb_array_elements_text(r.x -> 'was') k where exists (select 1 from roles where key = k);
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
$$;

-- ---- Requests in Recently deleted, and "Moved" in a request's History ---------------------------------------------
alter table public.request_events drop constraint if exists request_events_kind_check;
alter table public.request_events add constraint request_events_kind_check
  check (kind in ('submitted', 'resubmitted', 'withdrawn', 'ordered', 'received', 'edited', 'cancelled', 'restored',
                  'arrived', 'unreceived', 'items_edited', 'linked', 'inventory', 'budget_line', 'moved'));
alter table public.deleted_records drop constraint if exists deleted_records_kind_check;
alter table public.deleted_records add constraint deleted_records_kind_check
  check (kind in ('sponsor_card', 'finance_sheet', 'finance_row', 'purchase', 'fund', 'event', 'work_item', 'request'));
drop policy if exists "editors read" on public.deleted_records;
create policy "editors read" on public.deleted_records for select to authenticated using (
  public.is_member() and (
    (kind = 'sponsor_card' and public.has_permission('sponsors.edit'))
    or (kind in ('finance_sheet', 'finance_row', 'purchase', 'fund') and public.has_permission('finances.edit'))
    or (kind = 'event' and (deleted_by = auth.uid() or public.ev_sees_all()))
    or (kind = 'work_item' and public.pm_may_delete_in(scope_id))
    or (kind = 'request' and (scope_id = auth.uid() or public.has_permission('seasons.manage')))   -- whose it was, or who clears them out
  ));

/** 104, and 107: requests. */
create or replace function public.restore_deleted_record(p_id bigint)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_done jsonb;
  d deleted_records;
begin
  select * into d from deleted_records where id = p_id;
  if d.kind = 'request' then
    if auth.uid() is null or not is_member() or not (d.scope_id is not distinct from auth.uid() or has_permission('seasons.manage')) then
      raise exception 'Only the person whose request it was, or someone who starts seasons, can put it back.';
    end if;
    if d.restored_at is not null then raise exception 'It was already put back.'; end if;
    perform season_put_back_request(p_id);
    return jsonb_build_object('kind', d.kind, 'id', d.record_id, 'label', d.label);
  end if;
  v_done := restore_deleted_record_096(p_id);
  if d.kind = 'fund' then
    insert into finance_payments (id, fund_id, amount, received_on, note, created_at, created_by)
    select p.id, p.fund_id, p.amount, p.received_on, p.note, p.created_at, (select id from profiles where id = p.created_by)
    from jsonb_populate_recordset(null::finance_payments, coalesce(d.children -> 'payments', '[]')) p
    on conflict (id) do nothing;
  end if;
  return v_done;
end;
$$;

/** 083's, naming requests. */
create or replace function public.os_recently_deleted()
returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp
as $$
declare
  out  jsonb := '[]'::jsonb;
  part jsonb;
begin
  if auth.uid() is null then return out; end if;
  -- deleted_records: its row security says what each person may see (and so put back)
  select coalesce(jsonb_agg(jsonb_build_object(
      'source', 'record', 'id', d.id::text,
      'app', case d.kind when 'sponsor_card' then 'sponsors' when 'event' then 'events' when 'work_item' then 'projects' when 'request' then 'orders' else 'finances' end,
      'what', case d.kind when 'sponsor_card' then 'Sponsor' when 'finance_sheet' then 'Sheet' when 'finance_row' then 'Sheet row'
                          when 'purchase' then 'Purchase' when 'fund' then 'Funding source' when 'event' then 'Event' when 'request' then 'Request' else 'Work item' end,
      'label', d.label, 'season', d.season, 'deleted_at', d.deleted_at, 'deleted_by_name', d.deleted_by_name)), '[]')
    into part
  from deleted_records d where d.restored_at is null and d.deleted_at > now() - interval '90 days';
  out := out || part;
  begin
    select coalesce(jsonb_agg(jsonb_build_object(
        'source', 'eval', 'id', x.id::text, 'app', 'evals', 'what', case when x.kind = 'self' then 'Self-evaluation' else 'Evaluation' end,
        'label', concat_ws(' · ', nullif(x.subject_name, ''), nullif(x.evaluator_name, '')), 'season', x.semester,
        'deleted_at', x.deleted_at, 'deleted_by_name', x.deleted_by_name)), '[]')
      into part
    from eval_deletions x where x.restored_at is null and x.deleted_at > now() - interval '90 days';
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  return coalesce((select jsonb_agg(x order by x ->> 'deleted_at' desc) from jsonb_array_elements(out) x), '[]');
end;
$$;

-- ---- For everyone: the question, the Spaces you lead, your orders, and the welcome ----------------------------------

/** What the season change asks of the signed-in person. */
create or replace function public.season_questions()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  me       uuid := auth.uid();
  v_season text := season_planned();
  v_plan   jsonb := coalesce((select choices from season_plans where season = v_season), '{}');
begin
  if me is null or not is_member() then return null; end if;
  return jsonb_build_object(
    'season', v_season,
    'asked', season_due(),
    'open', v_season <> '' and v_season <> current_season(),
    'answer', (select answer from season_answers where season = v_season and user_id = me),
    'spaces', case when v_plan ? 'work_asked' then (
      select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'open', n.open, 'late', n.late, 'choice', v_plan -> 'work' -> p.id::text ->> 'choice') order by p.name), '[]')
      from pm_projects p cross join lateral (select count(*)::int as open, count(*) filter (where due_date < (now() at time zone 'America/New_York')::date)::int as late
        from pm_items i where i.project_id = p.id and i.archived_at is null and i.category <> 'done') n
      where p.archived_at is null and pmx_leads_space(p.id, me) and 'archive' = any(pmx_caps_for(p.id, me)) and (n.open > 0 or v_plan -> 'work' ? p.id::text)) else '[]'::jsonb end,
    'orders', case when v_plan -> 'orders' ->> 'ordered' = 'ask' or v_plan -> 'orders' -> 'one' is not null then (
      select coalesce(jsonb_agg(jsonb_build_object('number', r.request_number, 'title', r.title, 'ordered_on', o.order_date) order by o.order_date), '[]')
      from requests r left join order_information o on o.request_id = r.id
      where r.created_by = me and r.status = 'Ordered' and r.season is distinct from v_season
        and coalesce(v_plan -> 'orders' -> 'one' ->> r.id::text, v_plan -> 'orders' ->> 'ordered') = 'ask') else '[]'::jsonb end);
end;
$$;

/** The season's rows for "Waiting on you". */
create or replace function public.season_inbox()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  q       jsonb := season_questions();
  out     jsonb := '[]';
  v_done  jsonb;
  v_month int := extract(month from now() at time zone 'America/New_York');
  n       int;
begin
  if q is null then return out; end if;
  if (q ->> 'asked')::boolean and q ->> 'answer' is null then
    out := out || jsonb_build_object('app', 'people', 'kind', 'season_question', 'title', 'Are you coming back for ' || (q ->> 'season') || '?',
      'note', 'Coming back, graduating or leaving: one tap', 'href', 'inbox/#/season', 'count', null, 'due', null, 'urgent', true);
  end if;
  select count(*) into n from jsonb_array_elements(q -> 'spaces') x where x ->> 'choice' is null;
  if n > 0 then
    out := out || jsonb_build_object('app', 'projects', 'kind', 'season_work', 'title', 'What should happen to last season''s unfinished work?',
      'note', (select string_agg((x ->> 'name') || ': ' || (x ->> 'open') || ' open', ', ') from jsonb_array_elements(q -> 'spaces') x where x ->> 'choice' is null),
      'href', 'inbox/#/season', 'count', n, 'due', null, 'urgent', false);
  end if;
  n := jsonb_array_length(q -> 'orders');
  if n > 0 then
    out := out || jsonb_build_object('app', 'orders', 'kind', 'season_orders', 'title', case when n = 1 then 'Did your order arrive?' else 'Did your ' || n || ' orders arrive?' end,
      'note', 'Ordered last season and not marked as received', 'href', 'inbox/#/season', 'count', n, 'due', null, 'urgent', false);
  end if;
  if has_permission('seasons.manage') then
    v_done := coalesce((select done from season_plans where season = q ->> 'season'), '{}');
    if season_due() and v_month in (5, 8) then
      select count(*) into n from jsonb_object_keys(v_done);
      out := out || jsonb_build_object('app', 'admin', 'kind', 'season_plan', 'title', 'Time to plan the next season',
        'note', (q ->> 'season') || ' · ' || n || ' of 7 steps done', 'href', 'admin/#/admin/new-season', 'count', null, 'due', null, 'urgent', false);
    elsif q ->> 'season' = current_season() and has_permission('request.order') and not v_done ? '6' then
      out := out || jsonb_build_object('app', 'finances', 'kind', 'season_money', 'title', 'Set up the money for ' || (q ->> 'season'),
        'note', 'Budgets, what was left over, and sponsors to ask again', 'href', 'admin/#/admin/new-season/6', 'count', null, 'due', null, 'urgent', false);
    end if;
  end if;
  return out;
end;
$$;

/** Today, the first weeks of a season: where you are, who leads it, and what you still have open. Null otherwise. */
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
              and exists (select 1 from person_org y where y.user_id = p.id and y.subsystem_id = s.id))))) order by o.main desc, s.name), '[]')
      from person_org o join org_subsystems s on s.id = o.subsystem_id where o.user_id = me),
    'open', (select count(*) from pm_items where owner_id = me and archived_at is null and category <> 'done'));
end;
$$;

/** 102, and 107: what the season change asks. */
create or replace function public.my_inbox()
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  n   int := 0;
  out jsonb := my_inbox_075();
begin
  if auth.uid() is null then return out; end if;
  out := season_inbox() || out;
  if not has_permission('people.accept') then return out; end if;
  select count(*) into n from waiting_people() w where w.email_confirmed;
  if n = 0 then return out; end if;
  return jsonb_build_array(jsonb_build_object('app', 'people', 'kind', 'join',
    'title', case when n = 1 then '1 person wants' else n || ' people want' end || ' to join the team',
    'note', 'Today › Waiting to join the team', 'href', 'index.html#waiting', 'count', n, 'due', null, 'urgent', false)) || out;
end;
$$;

revoke execute on function public.season_put_back_request(bigint) from public, anon, authenticated;
revoke execute on function public.season_plan(), public.save_season_step(text, int, jsonb, boolean), public.answer_season(text, uuid),
  public.decide_season_work(uuid, text), public.start_planned_season(text), public.finish_season_people(), public.season_questions(),
  public.season_inbox(), public.season_welcome() from public, anon;
grant execute on function public.season_plan(), public.save_season_step(text, int, jsonb, boolean), public.answer_season(text, uuid),
  public.decide_season_work(uuid, text), public.start_planned_season(text), public.finish_season_people(), public.season_questions(),
  public.season_inbox(), public.season_welcome() to authenticated;

select public.migration_done(107, '107_new_season_page.sql');
