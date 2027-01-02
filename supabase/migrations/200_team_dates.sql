select public.migration_begin(200);

-- 200: Team dates. What the team does every year, and who does it: a role, not a person.
--
--   1. A list in Events of dates somebody has to remember. Each belongs to a role, so it goes with the role when that is handed over.
--      Only who may change all of them (dates.manage: E-board and Admins) and whoever has its role see a date, until somebody
--      switches on "Show to everyone on the team". People with a role keep its dates themselves (dates.own).
--   2. So many days before (14, per date) it is in the Inbox of whoever has the role; if nobody has it, of everyone with dates.manage.
--      It stays there until it is marked done. The day after, one message goes out (event_date_late), which people can turn off.
--   3. A new season moves the yearly ones on by a year, and the E-board is asked to check the days. Taking the season back puts them back.
--
-- Nothing that exists is changed: the list starts empty, so nothing is sent. The Workbench's own team dates stay where they are, for everyone
-- who sees them there.

-- ---- what people may do ----------------------------------------------------------------------------------------------------

insert into public.permissions (key, label, description, sort) values
  ('dates.manage', 'Change every team date', 'See, add, change and delete every date in Events → Team dates. They also get the dates of roles nobody has.', 52),
  ('dates.own', 'Keep the dates of this role', 'Add, change and delete the team dates that belong to this role (Events → Team dates).', 53)
on conflict (key) do nothing;
insert into public.role_permissions (role, permission)
select key, 'dates.manage' from public.roles where key in ('admin', 'eboard') on conflict do nothing;
insert into public.role_permissions (role, permission)
select key, 'dates.own' from public.roles where key not in ('member', 'guest', 'alumni') and key is distinct from public.eval_seed_key('subsystem_lead') on conflict do nothing;
select public.record_permissions_snapshot();

-- ---- the dates ---------------------------------------------------------------------------------------------------------------

create table if not exists public.ev_team_dates (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(btrim(name)) between 1 and 120),
  kind        text not null default 'deadline' check (kind in ('deadline', 'review', 'competition', 'milestone')),
  role        text references public.roles(key) on update cascade on delete set null,   -- null: the role was deleted, so nobody has it
  day         date,
  remind_days int not null default 14 check (remind_days between 0 and 180),
  how         text not null default '' check (length(how) <= 2000),
  yearly      boolean not null default true,
  shown       boolean not null default false,   -- to everyone on the team
  done_at     timestamptz,
  done_by     uuid references public.profiles(id) on delete set null,
  to_check    boolean not null default false,   -- a new season moved it, and nobody looked at the day yet
  rolled      jsonb,                            -- how it was before that, to take the season back
  late_told   date,                             -- the day whose message went out
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists ev_team_dates_day_idx on public.ev_team_dates (day);
create index if not exists ev_team_dates_role_idx on public.ev_team_dates (role);
alter table public.ev_team_dates enable row level security;
drop policy if exists "its role, or shown" on public.ev_team_dates;
create policy "its role, or shown" on public.ev_team_dates for select to authenticated
  using ((select is_member()) and (shown or (select has_permission('dates.manage')) or role in (select r.role from profile_roles r where r.user_id = (select auth.uid()))));
revoke all on public.ev_team_dates from public, anon, authenticated;
grant select on public.ev_team_dates to authenticated;

/** How each year went: written when a new season moves the date on. done_at null: it was never marked done. */
create table if not exists public.ev_team_date_years (
  id        bigint generated always as identity primary key,
  date_id   uuid not null references public.ev_team_dates(id) on delete cascade,
  day       date,
  done_at   timestamptz,
  done_by   uuid references public.profiles(id) on delete set null,
  change_id bigint references public.season_changes(id) on delete set null
);
create index if not exists ev_team_date_years_date_idx on public.ev_team_date_years (date_id);
alter table public.ev_team_date_years enable row level security;
drop policy if exists "with its date" on public.ev_team_date_years;
create policy "with its date" on public.ev_team_date_years for select to authenticated using (date_id in (select d.id from ev_team_dates d));
revoke all on public.ev_team_date_years from public, anon, authenticated;
grant select on public.ev_team_date_years to authenticated;

/** May the signed-in person add, change and delete the dates of this role? */
create or replace function public.evx_may_date(p_role text)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select is_member() and (has_permission('dates.manage') or (
    exists (select 1 from profile_roles where user_id = auth.uid() and role = p_role and role not in ('member', 'guest', 'alumni'))
    and exists (select 1 from role_permissions where permission = 'dates.own' and role in (p_role, 'member'))));
$$;

/** Who a date belongs to now: whoever has its role; nobody has it: everyone who may change all dates. */
create or replace function public.evx_date_people(p_role text)
returns uuid[] language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((select array_agg(user_id) from profile_roles where role = p_role),
                  (select array_agg(p.id) from profiles p where is_member(p.id) and user_has_permission(p.id, 'dates.manage')), '{}');
$$;

/**
 * Add a date (p_id null) or change one. Only what p has is changed: name, kind, role, day, remind_days, how, yearly, shown. Sending the day also
 * says it is right for this season. seen: the updated_at it was opened with, so nobody's change is written over.
 */
create or replace function public.ev_save_team_date(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare d ev_team_dates; v_day date; v_role text; v_id uuid;
begin
  if auth.uid() is null or not is_member() then raise exception 'This is only for people on the team.' using errcode = '42501'; end if;
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'Nothing to save.'; end if;
  if p_id is not null then
    select * into d from ev_team_dates where id = p_id for update;
    if d.id is null or not (d.shown or has_permission('dates.manage') or exists (select 1 from profile_roles where user_id = auth.uid() and role = d.role)) then
      raise exception 'That date isn''t there any more.';
    end if;
    if not evx_may_date(d.role) then raise exception 'Only whoever has this role, the E-board and Admins can change this date.' using errcode = '42501'; end if;
    if p ? 'seen' and (p ->> 'seen')::timestamptz is distinct from d.updated_at then raise exception 'Someone else changed this date. Open it again.' using errcode = 'OS409'; end if;
  end if;
  v_role := case when p ? 'role' then nullif(p ->> 'role', '') else d.role end;
  if v_role is null and (p_id is null or p ? 'role') then raise exception 'Say who does it: a role.'; end if;
  if v_role is distinct from d.role or p_id is null then
    if v_role in ('member', 'guest', 'alumni') or not exists (select 1 from roles where key = v_role) then raise exception 'A date needs a role like Treasurer, so it is clear who does it.'; end if;
    if not evx_may_date(v_role) then raise exception 'You can only give dates to a role you have.' using errcode = '42501'; end if;
  end if;
  if p_id is null or p ? 'name' then
    if length(btrim(coalesce(p ->> 'name', ''))) not between 1 and 120 then raise exception 'Say what it is, in up to 120 letters.'; end if;
  end if;
  if p ? 'remind_days' and coalesce(p ->> 'remind_days', '') !~ '^(\d{1,2}|1[0-7]\d|180)$' then raise exception 'Use a whole number of days from 0 to 180.'; end if;
  if p ? 'kind' and p ->> 'kind' not in ('deadline', 'review', 'competition', 'milestone') then raise exception 'There is no kind like that.'; end if;
  if length(p ->> 'how') > 2000 then raise exception 'That is too long: 2,000 letters at most.'; end if;
  if nullif(p ->> 'day', '') is not null and (p ->> 'day') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Dates must look like 2027-01-15.'; end if;
  v_day := case when p ? 'day' then nullif(p ->> 'day', '')::date else d.day end;
  if p_id is null then
    insert into ev_team_dates (name, kind, role, day, remind_days, how, yearly, shown, late_told, created_by)
    values (btrim(p ->> 'name'), coalesce(p ->> 'kind', 'deadline'), v_role, v_day, coalesce((p ->> 'remind_days')::int, 14), btrim(coalesce(p ->> 'how', '')),
      coalesce((p ->> 'yearly')::boolean, true), coalesce((p ->> 'shown')::boolean, false), case when v_day < os_today() then v_day end, auth.uid())
    returning id into v_id;
    return v_id;
  end if;
  update ev_team_dates set name = case when p ? 'name' then btrim(p ->> 'name') else name end, kind = coalesce(p ->> 'kind', kind), role = v_role, day = v_day,
    remind_days = coalesce((p ->> 'remind_days')::int, remind_days), how = case when p ? 'how' then btrim(coalesce(p ->> 'how', '')) else how end,
    yearly = coalesce((p ->> 'yearly')::boolean, yearly), shown = coalesce((p ->> 'shown')::boolean, shown),
    -- a new day still to come is a new time to do it
    done_at = case when v_day is distinct from d.day and v_day >= os_today() then null else done_at end, done_by = case when v_day is distinct from d.day and v_day >= os_today() then null else done_by end,
    late_told = case when v_day is distinct from d.day and v_day < os_today() then v_day else late_told end,   -- who types a day that is over knows it
    to_check = to_check and not p ? 'day', updated_at = now()
  where id = p_id;
  return p_id;
end;
$$;

/** The first list, in one go: all of them, or none when one is wrong. */
create or replace function public.ev_start_team_dates(p jsonb)
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare x jsonb; n int := 0;
begin
  if jsonb_typeof(p) is distinct from 'array' or jsonb_array_length(p) not between 1 and 50 then raise exception 'Pick at least one date.'; end if;
  for x in select * from jsonb_array_elements(p) loop
    perform ev_save_team_date(null, x);
    n := n + 1;
  end loop;
  return n;
end;
$$;

/** It is done (or, p_on false: not after all): for whoever has the role, and who may change every date. It goes for everyone with the role. */
create or replace function public.ev_team_date_done(p_id uuid, p_on boolean default true)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare d ev_team_dates; v_mine boolean;
begin
  if auth.uid() is null or not is_member() then raise exception 'This is only for people on the team.' using errcode = '42501'; end if;
  select * into d from ev_team_dates where id = p_id for update;
  v_mine := has_permission('dates.manage') or exists (select 1 from profile_roles where user_id = auth.uid() and role = d.role);
  if d.id is null or not (d.shown or v_mine) then raise exception 'That date isn''t there any more.'; end if;
  if not v_mine then raise exception 'Only whoever has this role, the E-board and Admins can do this.' using errcode = '42501'; end if;
  if coalesce(p_on, true) = (d.done_at is not null) then return; end if;   -- somebody was faster
  update ev_team_dates set done_at = case when coalesce(p_on, true) then now() end, done_by = case when coalesce(p_on, true) then auth.uid() end, updated_at = now() where id = p_id;
end;
$$;

create or replace function public.ev_delete_team_date(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare d ev_team_dates;
begin
  if auth.uid() is null or not is_member() then raise exception 'This is only for people on the team.' using errcode = '42501'; end if;
  select * into d from ev_team_dates where id = p_id for update;
  if d.id is null or not (d.shown or has_permission('dates.manage') or exists (select 1 from profile_roles where user_id = auth.uid() and role = d.role)) then raise exception 'That date isn''t there any more.'; end if;
  if not evx_may_date(d.role) then raise exception 'Only whoever has this role, the E-board and Admins can delete this date.' using errcode = '42501'; end if;
  delete from ev_team_dates where id = p_id;
end;
$$;

/**
 * Everything the page needs: the dates I may see (the read rule decides; this runs as the person), the roles I may give one to, and the dates of
 * the Workbench that aren't over, for who sees them there. p_only: one date, with how earlier years went.
 */
create or replace function public.ev_team_dates(p_only uuid default null)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select case when auth.uid() is null or not is_member() then '{"manage": false, "roles": [], "dates": [], "workbench": []}'::jsonb else jsonb_build_object(
    'manage', has_permission('dates.manage'), 'season', (select value ->> 'season' from app_settings where key = 'general'),
    'roles', (select coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'label', r.label) order by r.sort, r.label), '[]') from roles r where r.key not in ('member', 'guest', 'alumni') and evx_may_date(r.key)),
    'dates', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'kind', d.kind, 'role', d.role, 'label', r.label, 'day', d.day, 'remind_days', d.remind_days, 'how', d.how,
        'yearly', d.yearly, 'shown', d.shown, 'done_on', os_day(d.done_at), 'done_by', case when d.done_at is not null then coalesce(nullif(w.full_name, ''), 'Someone') end,
        'check', d.to_check, 'last', case when d.to_check then d.rolled ->> 'day' end, 'seen', d.updated_at, 'edit', evx_may_date(d.role),
        'mine', exists (select 1 from profile_roles m where m.user_id = auth.uid() and m.role = d.role),
        'people', (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.full_name, ''), p.email)) order by p.full_name), '[]') from profile_roles h join profiles p on p.id = h.user_id where h.role = d.role))
        || case when p_only is null then '{}' else jsonb_build_object('before', (select coalesce(jsonb_agg(jsonb_build_object('day', y.day, 'done_on', os_day(y.done_at), 'by', coalesce(nullif(q.full_name, ''), 'Someone')) order by y.day desc nulls last, y.id desc), '[]')
             from ev_team_date_years y left join profiles q on q.id = y.done_by where y.date_id = d.id)) end order by d.day nulls last, d.name), '[]')
      from ev_team_dates d left join roles r on r.key = d.role left join profiles w on w.id = d.done_by
      where (p_only is null or d.id = p_only) and (d.yearly or d.done_at is null or d.done_at > now() - interval '1 year')),
    'workbench', case when p_only is null then (select coalesce(jsonb_agg(jsonb_build_object('id', k.id, 'name', k.name, 'kind', k.kind, 'day', k.day, 'end_day', k.end_day) order by k.day, k.name), '[]')
      from pm_key_dates k where coalesce(k.end_day, k.day) >= os_day(now())) else '[]' end) end;
$$;

-- ---- a new season ------------------------------------------------------------------------------------------------------------

/** The yearly dates that are done or over go on by a year, to be checked; a season that is taken back puts them back. Nothing is sent. */
create or replace function public.evx_dates_new_season()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    if new.undone_at is not null then return null; end if;
    insert into ev_team_date_years (date_id, day, done_at, done_by, change_id)
    select id, day, done_at, done_by, new.id from ev_team_dates where yearly and (done_at is not null or day < os_today());
    update ev_team_dates set rolled = jsonb_build_object('change', new.id, 'day', day, 'done_at', done_at, 'done_by', done_by, 'check', to_check, 'told', late_told),
      -- the same day and month, the next time it comes (today counts); 29 February is the 28th in a year without it
      day = (day + make_interval(years => (select greatest(1, y.n + case when (day + make_interval(years => y.n))::date < os_today() then 1 else 0 end)
        from (select extract(year from age(os_today(), day))::int as n) y)))::date,
      done_at = null, done_by = null, late_told = null, to_check = day is not null, updated_at = now()
    where yearly and (done_at is not null or day < os_today());
  else
    delete from ev_team_date_years where change_id = new.id;
    update ev_team_dates set day = (rolled ->> 'day')::date, done_at = (rolled ->> 'done_at')::timestamptz,
      done_by = (select id from profiles where id = (rolled ->> 'done_by')::uuid), to_check = coalesce((rolled ->> 'check')::boolean, false), late_told = (rolled ->> 'told')::date, rolled = null, updated_at = now()
    where (rolled ->> 'change')::bigint = new.id;
  end if;
  return null;
end;
$$;
drop trigger if exists ev_dates_season on public.season_changes;
create trigger ev_dates_season after insert on public.season_changes for each row execute function public.evx_dates_new_season();
drop trigger if exists ev_dates_season_back on public.season_changes;
create trigger ev_dates_season_back after update of undone_at on public.season_changes
  for each row when (old.undone_at is null and new.undone_at is not null) execute function public.evx_dates_new_season();

-- ---- the Inbox ---------------------------------------------------------------------------------------------------------------

/** "Waiting on you": the dates of my roles from so many days before; those of a role nobody has, for who may change all of them; and the days to check. */
create or replace function public.ev_dates_inbox()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_all boolean; out jsonb; n int;
begin
  if auth.uid() is null or not is_member() then return '[]'; end if;
  v_all := has_permission('dates.manage');
  select coalesce(jsonb_agg(jsonb_build_object('app', 'events', 'kind', case when x.has then 'team_date' else 'team_date_nobody' end, 'title', x.name,
      'note', 'Events · ' || case when x.has then x.label when x.label is null then 'Nobody has this' else 'Nobody is ' || x.label end, 'href', 'events/#/events/dates/' || x.id,
      'count', null, 'due', x.day, 'urgent', false, 'date', jsonb_build_object('id', x.id, 'role', x.role, 'label', x.label, 'how', x.how)) order by x.day, x.name), '[]') into out
  from (select d.*, r.label, h.has, h.mine from ev_team_dates d left join roles r on r.key = d.role
      cross join lateral (select count(*) > 0 as has, coalesce(bool_or(user_id = auth.uid()), false) as mine from profile_roles where role = d.role) h
    where d.done_at is null and d.day - d.remind_days <= os_today()) x
  where x.mine or (v_all and not x.has);
  -- the E-board checks the days of a new season; without an E-board, whoever may
  if v_all and (exists (select 1 from profile_roles where user_id = auth.uid() and role = 'eboard')
      or not exists (select 1 from profile_roles where role = 'eboard' and user_has_permission(user_id, 'dates.manage'))) then
    select count(*) into n from ev_team_dates where to_check;
    if n > 0 then
      out := out || jsonb_build_array(jsonb_build_object('app', 'events', 'kind', 'team_date_check', 'title', 'Check ' || n || case when n = 1 then ' team date' else ' team dates' end || ' for ' || current_season(),
        'note', 'Events', 'href', 'events/#/events/dates?show=check', 'count', n, 'due', null, 'urgent', false));
    end if;
  end if;
  return out;
end;
$$;

do $$ begin
  if to_regprocedure('public.my_inbox_198()') is null then alter function public.my_inbox() rename to my_inbox_198; end if;
end $$;
/* What was there, and the team dates. */
create or replace function public.my_inbox()
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select my_inbox_198() || ev_dates_inbox() $$;

-- ---- late: one message -------------------------------------------------------------------------------------------------------

/** Once for each day that went by without being done, from 9 in the morning. A day that is more than a week ago says nothing any more. */
create or replace function public.evx_late_dates(p_now timestamptz default now())
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare d ev_team_dates; p profiles; v_people uuid[]; v_channel text; v jsonb; v_when text; v_nobody text; n int := 0;
begin
  if extract(hour from p_now at time zone 'America/New_York') < 9 then return 0; end if;
  for d in select * from ev_team_dates where done_at is null and day < os_day(p_now) and late_told is distinct from day order by day for update skip locked loop
    update ev_team_dates set late_told = day where id = d.id;
    continue when d.day < os_day(p_now) - 7;
    v_people := evx_date_people(d.role);
    continue when v_people = '{}';
    v_when := to_char(d.day, 'Dy, Mon FMDD');
    v_nobody := case when not exists (select 1 from profile_roles where role = d.role) then coalesce(' Nobody is ' || (select label from roles where key = d.role) || ' right now.', ' Nobody has it right now.') else '' end;
    v := jsonb_build_object('what', 'Late: ' || d.name, 'when', 'It was due ' || v_when || '.', 'details', '"' || d.name || '" was due ' || v_when || '.' || v_nobody || ' Mark it done once it is.',
      'actor', '', 'app_path', 'events/#/events/dates/' || d.id, 'starts_at', d.day);
    perform push_to(v_people, 'event_date_late', v);
    foreach v_channel in array '{email,teams}'::text[] loop
      continue when not evx_sends('event_date_late', v_channel);
      for p in select * from profiles where id = any(v_people) and is_member(id) order by id loop
        if evx_takes(p, 'event_date_late', v_channel) then
          insert into notification_outbox (event, recipient_id, email, channel, payload)
          values ('event_date_late', p.id, p.email, v_channel, v || jsonb_build_object('recipient_name', p.full_name, 'recipient_id', p.id));
        end if;
      end loop;
    end loop;
    n := n + 1;
  end loop;
  return n;
end;
$$;

/* 187, and the late dates. */
CREATE OR REPLACE FUNCTION public.ev_run_scheduled(p_force boolean DEFAULT false)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_last timestamptz;
  p ev_polls;
  e ev_events;
  s ev_schedules;
  c ev_commitments;
  v_people uuid[];
  n int := 0;
begin
  if auth.uid() is not null then perform evx_require_member(); end if;
  n := evx_remind_hour();   -- every time, not only once in 15 minutes: an hour is short
  select last_run into v_last from ev_schedule_state where one for update;
  if not coalesce(p_force, false) and v_last is not null and v_last > now() - interval '15 minutes' then return n; end if;
  update ev_schedule_state set last_run = now() where one;

  -- Polls past their deadline close.
  update ev_polls set closed_at = deadline, updated_at = now() where closed_at is null and deadline is not null and deadline < now();
  -- A day before a poll's deadline: the people who haven't answered.
  for p in select * from ev_polls where closed_at is null and event_id is null and reminded_at is null and deadline is not null
             and deadline between now() and now() + interval '24 hours' loop
    select coalesce(array_agg(i.user_id), '{}') into v_people from ev_poll_invitees i
    where i.poll_id = p.id and not exists (select 1 from ev_availability a where a.poll_id = p.id and a.user_id = i.user_id);
    perform evx_notify(v_people, 'Reminder: when are you free? ' || p.title, 'The poll for ' || p.title || ' closes ' || evx_when(p.deadline, p.tz)
      || '. Paint the times that work.', 'events/#/events/poll/' || p.id);
    update ev_polls set reminded_at = now() where id = p.id;
    n := n + 1;
  end loop;
  -- A day before a shift: the people on it.
  for e in select * from ev_events where kind = 'shift' and cancelled_at is null and reminded_at is null
             and starts_at between now() and now() + interval '24 hours' loop
    select * into s from ev_schedules where id = e.schedule_id;
    if s.status = 'published' then
      select coalesce(array_agg(user_id), '{}') into v_people from ev_commitments where event_id = e.id and status in ('pending', 'confirmed');
      perform evx_remind(e.id, v_people, 'event_schedule', array['email', 'teams'], 'Tomorrow: ' || e.title, 'Reminder: you''re on ' || e.title || ' ' || evx_when(e.starts_at, s.tz)
        || evx_where(e) || '. Can''t make it? Give it to someone in Events.', 'events/#/events');
    end if;
    update ev_events set reminded_at = now() where id = e.id;
    n := n + 1;
  end loop;
  n := n + evx_late_dates();   -- 200
  -- People no longer on the team: off shifts still to come (the waitlist moves up).
  for c in select c2.* from ev_commitments c2 join ev_events x on x.id = c2.event_id
             where c2.status in ('proposed', 'requested', 'pending', 'confirmed', 'waitlisted') and x.starts_at > now() and not is_member(c2.user_id) loop
    update ev_commitments set status = 'cancelled', cancelled_at = now(), updated_at = now(), cancel_reason = 'Not on the team any more' where id = c.id;
    perform evx_promote(c.role_id);
    perform evx_sync_invitees(c.event_id);
  end loop;
  return n;
end;
$function$;

/* 190, and a late date: still not done, still that day, and still theirs. */
CREATE OR REPLACE FUNCTION public.notification_untrue(o notification_outbox)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  u uuid := o.recipient_id; e ev_events; d ev_team_dates; it pm_items; va evals; v_pref jsonb; v_kind text := coalesce(o.payload ->> 'kind', ''); v_id uuid; v_old text := ''; v_one jsonb;
  v_said text := regexp_replace(coalesce(o.payload ->> 'what', ''), '^[A-Z][A-Z0-9]*-[0-9]+: ', '');   -- an email starts with the item's key
begin
  if o.payload ? 'each' then   -- several in one message (ai_many_tell): it goes while one of them is still true
    for v_one in select x from jsonb_array_elements(o.payload -> 'each') x loop
      o.payload := v_one;
      v_old := notification_untrue(o);
      exit when v_old = '';
    end loop;
    return v_old;
  end if;
  v_old := notification_outdated(o.event, o.request_id, o.payload);
  if v_old <> '' or u is null then return v_old; end if;

  if o.event = 'sponsor_update' then
    if not (user_has_permission(u, 'sponsors.view') or user_has_permission(u, 'sponsors.edit')) then return 'They can''t see sponsors any more.'; end if;
    v_id := substring(coalesce(o.payload ->> 'app_path', o.payload ->> 'path') from '/sponsors/([0-9a-f-]{36})$')::uuid;
    if v_id is not null and not exists (select 1 from sponsor_cards where id = v_id) then return 'The sponsor was deleted.'; end if;
    if v_id is not null and not exists (select 1 from sponsor_watchers where card_id = v_id and user_id = u) then return 'They don''t watch that sponsor any more.'; end if;
  elsif o.event = 'project_update' and o.payload ? 'item_id' then
    select * into it from pm_items where id = (o.payload ->> 'item_id')::uuid;
    if it.id is null or not ('view' = any(pmx_caps_for(it.project_id, u))) then return 'They can''t see that item any more.'; end if;
    if it.archived_at is not null or exists (select 1 from pm_projects where id = it.project_id and archived_at is not null) then return 'The item was archived.'; end if;
    v_pref := (select notify -> v_kind -> 'email' from pm_prefs where user_id = u);   -- the one choice for email, Teams and push (pmx_notify)
    if v_pref = 'false' or v_kind not in ('', 'assigned', 'mentioned', 'review', 'due', 'dependency', 'automation') and v_pref is distinct from 'true' then return 'They turned this kind of Workbench message off.'; end if;
    if v_kind = 'assigned' and it.owner_id is distinct from u then return 'It was given to someone else.'; end if;
    if v_kind = 'due' and (it.owner_id is distinct from u or it.category = 'done' or it.due_date is null or it.due_date > os_today() + 1) then return 'It isn''t due for them any more.'; end if;
    if v_kind = 'review' and v_said like 'Needs your approval: %' and not exists (select 1 from pm_approvals where item_id = it.id and status = 'pending') then return 'It was decided already.'; end if;
    if v_kind = 'status' and not exists (select 1 from pm_statuses s where s.id = it.status_id and starts_with(v_said, '"' || s.name || '": ')) then return 'It has another status by now.'; end if;
  elsif o.event = 'eval_update' then
    v_id := coalesce(o.about_eval, substring(o.payload ->> 'app_path' from '/evals/([0-9a-f-]{36})$')::uuid);
    if v_id is not null then
      select * into va from evals where id = v_id;
      if va.id is null then return 'The evaluation was deleted.'; end if;
      if v_kind = 'shared' and va.status <> 'shared' or v_kind = 'finished' and va.status not in ('final', 'shared') then return 'The evaluation isn''t out any more.'; end if;
      if v_kind = 'input' and not (u = any(va.input_ids)) then return 'They aren''t asked for input any more.'; end if;
      if v_kind in ('shared', 'finished', 'meeting') and not coalesce(u in (va.member_id, va.evaluator_id, eval_subject_account(va)), false) then return 'The evaluation isn''t theirs any more.'; end if;
      if v_kind = 'meeting' and va.meeting_at is distinct from (o.payload ->> 'starts_at')::timestamptz then return 'The meeting was moved or cancelled.'; end if;
    end if;
  elsif o.event = 'event_date_late' then
    select * into d from ev_team_dates where id = substring(o.payload ->> 'app_path' from '/dates/([0-9a-f-]{36})$')::uuid;
    if d.id is null then return 'The date was deleted.'; end if;
    if d.done_at is not null then return 'It was marked done.'; end if;
    if d.day is distinct from (o.payload ->> 'starts_at')::date or d.day >= os_today() then return 'The date was moved.'; end if;
    if not u = any(evx_date_people(d.role)) then return 'Somebody else has that role now.'; end if;
  elsif o.event = 'event_poll' then
    v_id := substring(o.payload ->> 'app_path' from '/poll/([0-9a-f-]{36})$')::uuid;
    if v_id is not null and not exists (select 1 from ev_polls p join ev_poll_invitees i on i.poll_id = p.id where p.id = v_id and i.user_id = u and p.closed_at is null) then return 'The poll is closed, or they aren''t asked any more.'; end if;
    v_id := substring(o.payload ->> 'app_path' from '/e/([0-9a-f-]{36})$')::uuid;
    if v_id is not null then   -- "It's decided"
      select * into e from ev_events where id = v_id;
      if e.id is null then return 'The event was deleted.'; end if;
      if e.cancelled_at is not null then return 'The event was cancelled.'; end if;
      if o.payload ? 'starts_at' and e.starts_at is distinct from (o.payload ->> 'starts_at')::timestamptz then return 'The event was moved.'; end if;
      if e.starts_at <= now() then return 'The event has already started.'; end if;
    end if;
  end if;
  return '';
end;
$function$;

/* 190, and a late date is looked at again before its first try too. */
CREATE OR REPLACE FUNCTION public.claim_notifications(p_limit integer)
 RETURNS SETOF notification_outbox
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
#variable_conflict use_column
declare
  r notification_outbox;
  -- messages about events to Teams: no more for now, once twenty of any kind went there in the last 5 minutes
  v_full boolean := (select count(*) >= 20 from notification_outbox where channel = 'teams' and claimed_at > now() - interval '5 minutes');
begin
  update notification_outbox o set status = 'cancelled', error = 'No longer waiting for approval when it was due.'
  from requests r
  where o.status = 'pending' and o.event = 'submitted' and o.request_id = r.id
    and (r.status <> 'Submitted' or coalesce((r.approval_plan ->> 'submitted_at')::timestamptz, o.created_at) > o.created_at);

  -- a new try, but it stopped being true while it waited (a first try goes out as it always did)
  update notification_outbox o set status = 'cancelled', error = left('Not sent again: ' || notification_untrue(o), 1000)
  where channel <> 'push' and status = 'pending' and attempts > 0 and send_after <= now() and notification_untrue(o) <> '';

  -- an event's reminder is only worth sending while the event is still at that time, the first try too; on Teams the others may have waited as well
  update notification_outbox o set status = 'cancelled', error = left('Not sent: ' || notification_untrue(o), 1000)
  where status = 'pending' and (event in ('event_reminder', 'event_date_late') or channel = 'teams' and event in ('event_invite', 'event_schedule', 'event_poll')) and send_after <= now() and notification_untrue(o) <> '';

  update notification_outbox set status = 'failed', failed_at = case when event <> 'test' then now() end,
    error = left('Not sent: more than a day had passed.' || case when error <> '' then ' The last problem was: ' || error else '' end, 1000)
  where status = 'pending' and greatest(due_at, retried_at) < now() - interval '1 day';

  -- cut off: the new sender had one message out, so that one is in doubt; the old one had up to 25, and they go out again
  update notification_outbox set status = 'pending', send_after = now()
  where status = 'sending' and claimed_at < now() - interval '10 minutes' and coalesce(claimed_with, 25) > 1 and attempts < 5;
  update notification_outbox set status = 'failed', failed_at = case when event <> 'test' then now() end, maybe_arrived = true,
    error = 'The sender stopped before it could confirm this one.'
  where status = 'sending' and claimed_at < now() - interval '10 minutes';

  for r in
  update notification_outbox set status = 'sending', attempts = attempts + 1, claimed_at = now(), claimed_with = p_limit
  where id in (
    select id from notification_outbox
    where channel <> 'push' and status = 'pending' and send_after <= now() and not (v_full and channel = 'teams' and event in ('event_invite', 'event_schedule', 'event_poll', 'event_reminder'))
    -- those after everything else, the reminders first
    order by case when channel <> 'teams' then 0 when event = 'event_reminder' then 1 when event in ('event_invite', 'event_schedule', 'event_poll') then 2 else 0 end, id limit p_limit
    for update skip locked)
  returning *
  loop
    -- The Teams link of the event a reminder is about, for the sender only: the log of messages never has it.
    if r.payload ? 'event_id' then
      r.payload := r.payload || jsonb_build_object('join_link', coalesce((select e.teams_link from ev_events e join ev_invitees i on i.event_id = e.id
        where e.id = (r.payload ->> 'event_id')::uuid and i.user_id = r.recipient_id and e.cancelled_at is null), ''));
    end if;
    return next r;
  end loop;
end;
$function$;

/* The same list as PUSH_TEXTS in orders/js/workflow.js (tests/push.test.mjs). */
CREATE OR REPLACE FUNCTION public.push_kinds()
 RETURNS TABLE(event text, title text, body text, words text[])
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$ values
  ('submitted', 'Needs your approval: {title}', 'Asked by {requester}', '{title,requester,request_number}'::text[]),
  ('approved', 'Approved: {title}', '', '{title,requester,request_number}'),
  ('ready_to_order', 'Ready to order: {title}', 'Asked by {requester}', '{title,requester,request_number}'),
  ('changes_requested', 'Changes requested: {title}', 'Open it to see what to change.', '{title,requester,request_number}'),
  ('rejected', 'Rejected: {title}', 'Open it to see why.', '{title,requester,request_number}'),
  ('cancelled', 'Cancelled: {title}', 'Open it to see why.', '{title,requester,request_number}'),
  ('ordered', 'Ordered: {title}', '', '{title,requester,request_number}'),
  ('received', 'Arrived: {title}', '', '{title,requester,request_number}'),
  ('purchase_step', '{step}: {title}', '', '{title,requester,request_number,step}'),
  ('items_changed', 'Items changed: {title}', 'Open it to see what changed.', '{title,requester,request_number}'),
  ('request_update', '{status}: {title}', 'You watch this request.', '{title,requester,request_number,status}'),
  ('sponsor_update', '{sponsor}', '{what}', '{sponsor,what}'),
  ('project_update', '{what}', '{key}', '{what,key}'),
  ('eval_update', 'You have an update', '', '{}'),
  ('event_invite', '{what}', '{when}', '{what,when,where}'),
  ('event_reminder', '{event} at {time}', '{where}', '{event,when,time,where}'),
  ('event_schedule', '{what}', '{when}', '{what,when,where}'),
  ('event_poll', '{what}', '{when}', '{what,when,where}'),
  ('event_date_late', '{what}', '{when}', '{what,when}'),
  ('sgaa_message', 'New message on the Alumni page', 'From {from_kind}', '{from_kind}'),
  ('test', 'It works', 'Push notifications from one.solar look like this.', '{}')
$function$;

CREATE OR REPLACE FUNCTION public.update_my_notification_events(p_events jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_clean jsonb;
begin
  if auth.uid() is null then raise exception 'You must be signed in.'; end if;
  if jsonb_typeof(coalesce(p_events, '{}')) <> 'object' then raise exception 'Choices must be a JSON object.'; end if;
  -- Keep only known events and true/false per channel.
  select coalesce(jsonb_object_agg(e.key, jsonb_strip_nulls(jsonb_build_object(
           'email', case when jsonb_typeof(e.value -> 'email') = 'boolean' then e.value -> 'email' end,
           'teams', case when jsonb_typeof(e.value -> 'teams') = 'boolean' then e.value -> 'teams' end,
           'push', case when jsonb_typeof(e.value -> 'push') = 'boolean' then e.value -> 'push' end,
           'inbox', case when jsonb_typeof(e.value -> 'inbox') = 'boolean' then e.value -> 'inbox' end))), '{}')
    into v_clean
  from jsonb_each(coalesce(p_events, '{}')) e
  where e.key in ('submitted', 'approved', 'ready_to_order', 'changes_requested', 'rejected', 'cancelled', 'ordered', 'received', 'purchase_step',
                  'items_changed', 'request_update', 'sponsor_update', 'project_update', 'eval_update', 'event_invite', 'event_schedule', 'event_poll', 'event_reminder', 'event_date_late', 'sgaa_message')
    and jsonb_typeof(e.value) = 'object';
  update profiles set notify_events = v_clean where id = auth.uid();
end;
$function$;

-- ---- what an AI can do --------------------------------------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.aix_messages()
 RETURNS TABLE(key text, app text, what text, channels text[], by_default boolean, email_default boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with s as (select (select value from app_settings where key = 'ledger') ->> 'showStepsInOrders' as steps, coalesce((select value -> 'rules' from app_settings where key = 'workflow'), '[]') as rules)
  select v.key, v.app, v.what, v.channels, v.by_default, v.email_default from s, lateral (values
    (1.0, 'submitted', 'Orders', 'A request needs your approval', '{email,teams,push}'::text[], false, null::boolean, has_permission('request.review') or has_permission('workflow.edit') or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(s.rules) = 'array' then s.rules else '[]' end) r where (r -> 'disabled') is distinct from 'true' and r -> 'then' -> 'people' ? auth.uid()::text)),
    (2, 'ready_to_order', 'Orders', 'A request is approved and ready to order', '{email,teams,push}', false, null, has_permission('request.order')),
    (3, 'approved', 'Orders', 'Your request was approved', '{inbox,email,teams,push}', false, null, true),
    (4, 'changes_requested', 'Orders', 'Changes were requested on your request', '{email,teams,push}', false, null, true),
    (5, 'rejected', 'Orders', 'Your request was rejected', '{inbox,email,teams,push}', false, null, true),
    (6, 'cancelled', 'Orders', 'Your approved request was cancelled before ordering', '{inbox,email,teams,push}', false, null, true),
    (7, 'ordered', 'Orders', 'Your request was ordered', '{inbox,email,teams,push}', false, null, true),
    (8, 'received', 'Orders', 'Your request arrived', '{inbox,email,teams,push}', false, null, true),
    (9, 'purchase_step', 'Orders', 'Your approved request (or one you watch) moves to another purchasing step', '{email,teams,push}', false, null, s.steps in ('requester', 'team')),
    (10, 'items_changed', 'Orders', 'The Treasurer changed the items on your request', '{email,teams,push}', false, null, true),
    (11, 'request_update', 'Orders', 'A request you watch changes status', '{inbox,email,teams,push}', false, null, true),
    (12, 'project_update', 'Workbench', 'All Workbench messages', '{email,teams,push}', false, null, pm_can_open()),
    (13, 'event_invite', 'Events', 'You''re invited to an event, or an event is cancelled', '{email,teams,push}', true, null, true),
    (14, 'event_reminder', 'Events', 'An event you''re invited to starts in an hour', '{email,teams,push}', true, null, true),
    (14.5, 'event_date_late', 'Events', 'A team date of your role is late', '{email,teams,push}', true, null, exists (select 1 from profile_roles where user_id = auth.uid() and role not in ('member', 'guest', 'alumni'))),
    (15, 'event_schedule', 'Events', 'You were put on a shift, or a shift you signed up for changed', '{email,teams,push}', true, null, true),
    (15.5, 'event_poll', 'Events', 'Someone asks when you''re free, or a time was picked', '{email,teams,push}', true, null, true),
    (16, 'sponsor_update', 'Sponsors', 'You''re made the lead for a sponsor, or a card you watch moves or gets a note', '{inbox,email,teams,push}', false, null, has_permission('sponsors.view') or has_permission('sponsors.edit')),
    (17, 'eval_update', 'Solar Evals', 'News about evaluations you take part in', '{email,teams,push}', false, null, true),
    (18, 'workbench_assigned', 'Workbench', 'Something is assigned to you', '{inbox,email_and_teams}', true, true, pm_can_open()),
    (19, 'workbench_mentioned', 'Workbench', 'Someone mentions you', '{inbox,email_and_teams}', true, true, pm_can_open()),
    (20, 'workbench_review', 'Workbench', 'Someone asks for your approval, or decides on a request you made', '{inbox,email_and_teams}', true, true, pm_can_open()),
    (21, 'workbench_due', 'Workbench', 'Something of yours is due tomorrow, today, or overdue', '{inbox,email_and_teams}', true, true, pm_can_open()),
    (22, 'workbench_dependency', 'Workbench', 'What you were waiting on is finished, or an order for it isn''t coming', '{inbox,email_and_teams}', true, true, pm_can_open()),
    (23, 'workbench_automation', 'Workbench', 'A Space rule sends you a message', '{inbox,email_and_teams}', true, true, pm_can_open()),
    (24, 'workbench_comment', 'Workbench', 'A comment on something you''re on', '{inbox,email_and_teams}', true, false, pm_can_open()),
    (25, 'workbench_status', 'Workbench', 'A status change on something you''re on', '{inbox,email_and_teams}', true, false, pm_can_open()),
    (26, 'workbench_updated', 'Workbench', 'Dates, priority or owner change on something you''re on', '{inbox,email_and_teams}', true, false, pm_can_open())) v(n, key, app, what, channels, by_default, email_default, mine)
  where ai_team_only() and v.mine order by v.n;
$function$;

CREATE OR REPLACE FUNCTION public.aix_message_team(p_key text, p_channel text, p_default boolean)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$ select case when not ai_team_only() then null when p_channel = 'push' then push_on() and coalesce((value -> 'events' -> p_key -> 'push') = 'true', false) when p_channel not in ('email', 'teams') then true when p_default and not (p_channel = 'teams' and p_key in ('event_invite', 'event_schedule', 'event_poll', 'event_date_late')) then coalesce((value -> 'events' -> p_key -> p_channel) <> 'false', true) else coalesce((value -> 'events' -> p_key -> p_channel) = 'true', false) end from (select (select value from app_settings where key = 'notifications') as value) x $function$;

CREATE OR REPLACE FUNCTION public.aix_outbox_ok(m notification_outbox)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$ select m.event = any('{test,submitted,approved,rejected,cancelled,changes_requested,ready_to_order,ordered,received,request_update,items_changed,sponsor_update,project_update,event_invite,event_schedule,event_poll,event_reminder,event_date_late,event_ask,sgaa_message,sgaa_answer,sgaa_confirm,sgaa_became,sgaa_joined}'::text[]) and m.payload::text !~* '\meval(s|\M|uat)' and aix_on(case when m.request_id is not null then 'orders' when m.event ~ '^sponsor' then 'sponsors' when m.event ~ '^event' then 'events' when m.event ~ '^project' then 'projects' when m.event ~ '^sgaa' then 'sgaa' else '' end) $function$;

CREATE OR REPLACE FUNCTION public.ai_waiting(p_off jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select case when p_off ? 'orders' then '[]' else coalesce((select jsonb_agg(jsonb_build_object('kind', 'order to approve', 'id', r.request_number, 'title', r.title) order by r.created_at)
      from (select o.* from requests o where o.id in (select w.key::uuid from jsonb_each(requests_waiting()) w where (w.value ->> 'mine')::boolean) order by o.created_at limit 15) r), '[]') end
    || coalesce((select jsonb_agg(ai_lean(jsonb_build_object('kind', case x ->> 'kind' when 'approval' then 'item to approve' when 'approve' then 'shift sign-ups' when 'swap' then 'shift swap' when 'join' then 'new people' when 'alum_join' then 'new alumni' when 'thank' then 'sponsor to thank' when 'team_date_nobody' then 'team date of a role nobody has' when 'team_date_check' then 'team dates to check' else replace(x ->> 'kind', '_', ' ') end,
        'id', case when x ->> 'kind' = 'approval' then substring(x ->> 'href' from '([^/]+)$') end, 'title', x -> 'title', 'note', x -> 'note', 'due', x -> 'due')) order by n)
      from jsonb_array_elements(my_inbox()) with ordinality y(x, n) where x ->> 'kind' in ('approval', 'poll', 'shift', 'swap', 'approve', 'join', 'offer', 'offer_end', 'space_access', 'wiring_access', 'alum_join', 'thank', 'team_date', 'team_date_nobody', 'team_date_check')
        and not (p_off ? (x ->> 'app'))), '[]');
$function$;

CREATE OR REPLACE FUNCTION public.aix_inbox_waiting(a jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  perform ai_team_only();
  return (
  with l as (select x, o, (x ->> 'due')::date as due, x ->> 'kind' as kind from jsonb_array_elements(my_inbox()) with ordinality y(x, o) where not ai_work_off() ? (x ->> 'app'))
  select ai_list('waiting', (select jsonb_agg(r order by late desc, urgent desc, due nulls last, o) from (
    select ai_lean(jsonb_build_object('app', x ->> 'app', 'kind', kind, 'what', case when bought is not null then bought ->> 'says' else regexp_replace(x ->> 'title', '^(\d+ orders?) awaiting delivery$', '\1 on the way') end, 'note', regexp_replace(os_plain_text(x ->> 'note'), 'Awaiting delivery$', 'On the way'), 'date', due, 'late', nullif(late, false), 'how_many', case when bought is not null then nullif(bought -> 'buy', '0') else x -> 'count' end, 'page', ai_url(x ->> 'href'))) as r, late, coalesce((x ->> 'urgent')::boolean, false) as urgent, due, o
    from (select l.*, coalesce(due < os_day(now()) and kind in ('item', 'follow_up', 'promise', 'poll', 'team_date', 'team_date_nobody'), false) as late,
      case when kind = 'queue' and x ->> 'href' = 'orders/#/treasurer' and x ->> 'note' !~ 'Awaiting delivery$' then ai_to_buy() end as bought from l) z) q), a)
  );
end;
$function$;

/** A team date by its id or whole name, among those the person sees. */
create or replace function public.aix_date_id(p text)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid[];
begin
  select array_agg(id) into v from ev_team_dates where id::text = lower(btrim(p)) or lower(name) = lower(btrim(p));
  if v is null then raise exception 'There is no team date called "%". events_team_dates gives their ids.', left(p, 80); end if;
  if cardinality(v) > 1 then raise exception 'More than one team date is called "%". Use its id, from events_team_dates.', left(p, 80); end if;
  return v[1];
end;
$$;

create or replace function public.aix_events_team_dates(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare k text := coalesce(a ->> 'show', 'open');
begin
  perform ai_team_only();
  return ai_list('dates', (select jsonb_agg(ai_lean(jsonb_build_object('id', x -> 'id', 'name', x -> 'name', 'kind', x -> 'kind', 'role', x -> 'label', 'who', case when x -> 'people' = '[]' then 'nobody' else (select string_agg(y ->> 'name', ', ') from jsonb_array_elements(x -> 'people') y) end,
      'day', x -> 'day', 'late', x -> 'done_on' = 'null' and (x ->> 'day')::date < os_day(now()), 'done_on', x -> 'done_on', 'done_by', x -> 'done_by', 'every_year', x -> 'yearly', 'remind_days', x -> 'remind_days', 'how', x -> 'how', 'everyone_sees', x -> 'shown',
      'check_the_day', x -> 'check', 'theirs', x -> 'mine')) order by x ->> 'day' nulls last, x ->> 'name')
    from jsonb_array_elements(ev_team_dates() -> 'dates') x
    where (coalesce(a ->> 'q', '') = '' or strpos(lower(concat_ws(' ', x ->> 'name', x ->> 'label', x ->> 'how')), lower(btrim(a ->> 'q'))) > 0)
      and case k when 'done' then x -> 'done_on' <> 'null' when 'mine' then (x ->> 'mine')::boolean and x -> 'done_on' = 'null' when 'nobody' then x -> 'people' = '[]' and x -> 'done_on' = 'null'
        when 'no_day' then x -> 'day' = 'null' and x -> 'done_on' = 'null' when 'check' then (x ->> 'check')::boolean else x -> 'done_on' = 'null' end), a);
end;
$$;

create or replace function public.aix_events_save_date(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid; v_role text; d ev_team_dates; was jsonb;
begin
  perform ai_team_only();
  if a ? 'id' then v_id := aix_date_id(a ->> 'id'); end if;
  if a ? 'role' then
    select key into v_role from roles where lower(key) = lower(btrim(a ->> 'role')) or lower(label) = lower(btrim(a ->> 'role')) order by sort limit 1;
    if v_role is null then raise exception 'There is no role called "%".', left(a ->> 'role', 60); end if;
  end if;
  if v_id is not null then select jsonb_build_object('name', name, 'day', day, 'role', role, 'kind', kind, 'remind_days', remind_days, 'how', how, 'every_year', yearly) into was from ev_team_dates where id = v_id; end if;
  v_id := ev_save_team_date(v_id, (select coalesce(jsonb_object_agg(case k when 'every_year' then 'yearly' else k end, v), '{}') from jsonb_each(a) x(k, v) where k in ('name', 'day', 'kind', 'remind_days', 'how', 'every_year')) || case when v_role is null then '{}' else jsonb_build_object('role', v_role) end);
  select * into d from ev_team_dates where id = v_id;
  return ai_lean(jsonb_build_object('done', case when was is null then 'Added "' else 'Saved "' end || d.name || '". ' || case when d.shown then 'Everyone on the team sees it.' else 'Only the E-board, Admins and whoever has the role see it.' end, 'id', v_id, 'was', was, 'page', ai_url('events/#/events/dates/' || v_id)));
end;
$$;

create or replace function public.aix_events_date_done(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := aix_date_id(a ->> 'id'); v_undo boolean := coalesce((a ->> 'undo')::boolean, false);
begin
  perform ai_team_only();
  perform ev_team_date_done(v_id, not v_undo);
  return jsonb_build_object('done', (select '"' || name || '" is ' || case when v_undo then 'not done any more.' else 'done, for everyone with the role.' end from ev_team_dates where id = v_id));
end;
$$;

/** The date, and whether this person may change it. */
create or replace function public.aix_date_mine(p text)
returns ev_team_dates language plpgsql stable set search_path = public, pg_temp
as $$
declare d ev_team_dates; v uuid := aix_date_id(p);
begin
  select * into d from ev_team_dates where id = v;
  if not evx_may_date(d.role) then raise exception 'Only whoever has this role, the E-board and Admins can change this date.'; end if;
  return d;
end;
$$;

create or replace function public.aix_events_show_date(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform ev_save_team_date(aix_date_id(a ->> 'id'), jsonb_build_object('shown', a -> 'everyone')); return '{}'; end; $$;
create or replace function public.aix_events_show_date_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare d ev_team_dates := aix_date_mine(a ->> 'id'); v_on boolean := (a ->> 'everyone')::boolean; v_few text;
begin
  perform ai_team_only();
  if d.shown = v_on then raise exception 'It is already like that, so there is nothing to change.'; end if;
  v_few := 'E-board, Admins' || coalesce(', ' || (select label from roles where key = d.role and key not in ('eboard', 'admin')), '');
  return jsonb_build_object('title', case when v_on then 'Show this date to everyone on the team?' else 'Hide this date from the rest of the team?' end, 'yes', case when v_on then 'Show it' else 'Hide it' end, 'name', d.name, 'link', 'events/#/events/dates/' || d.id,
    'rows', aix_rows('Day', to_char(d.day, 'FMMon FMDD, YYYY'), 'How it''s done', d.how), 'before', case when d.shown then 'Everyone on the team' else v_few end, 'after', case when v_on then 'Everyone on the team' else v_few end,
    'record', jsonb_build_object('table', 'ev_team_dates', 'id', d.id), 'print', d.updated_at, 'fields', a || jsonb_build_object('id', d.id));
end;
$$;

create or replace function public.aix_events_delete_date(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform ev_delete_team_date(aix_date_id(a ->> 'id')); return '{}'; end; $$;
create or replace function public.aix_events_delete_date_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare d ev_team_dates := aix_date_mine(a ->> 'id');
begin
  perform ai_team_only();
  return jsonb_build_object('title', 'Delete this team date?', 'yes', 'Delete it', 'name', d.name, 'link', 'events/#/events/dates/' || d.id,
    'rows', aix_rows('Who does it', (select label from roles where key = d.role), 'Day', to_char(d.day, 'FMMon FMDD, YYYY'), 'Comes back', case when d.yearly then 'Every year' end, 'How it''s done', d.how),
    'warning', 'This can''t be undone.', 'record', jsonb_build_object('table', 'ev_team_dates', 'id', d.id), 'print', d.updated_at, 'fields', a || jsonb_build_object('id', d.id));
end;
$$;

-- ---- who may call what --------------------------------------------------------------------------------------------------------

revoke execute on function public.evx_may_date(text), public.ev_save_team_date(uuid, jsonb), public.ev_start_team_dates(jsonb), public.ev_team_date_done(uuid, boolean), public.ev_delete_team_date(uuid),
  public.ev_team_dates(uuid), public.ev_dates_inbox(), public.my_inbox(), public.my_inbox_198(), public.update_my_notification_events(jsonb) from public, anon;
grant execute on function public.evx_may_date(text), public.ev_save_team_date(uuid, jsonb), public.ev_start_team_dates(jsonb), public.ev_team_date_done(uuid, boolean), public.ev_delete_team_date(uuid),
  public.ev_team_dates(uuid), public.ev_dates_inbox(), public.my_inbox(), public.my_inbox_198(), public.update_my_notification_events(jsonb) to authenticated;
revoke execute on function public.evx_date_people(text), public.evx_dates_new_season(), public.evx_late_dates(timestamptz), public.ev_run_scheduled(boolean), public.notification_untrue(notification_outbox),
  public.claim_notifications(integer), public.push_kinds() from public, anon, authenticated;

select public.ai_abilities_add($a$[
 {"name":"events_team_dates","app":"events","kind":"read","title":"Look through the team dates","description":"What the team does every year and which role does it (fees, forms, elections): the day, who has the role now, how it is done. Only those this person may see. Races and reviews on the Workbench timeline: workbench_calendar.","words":"yearly deadline every year remind role duty","props":{"show":{"type":"string","enum":["open","mine","nobody","no_day","check","done"],"description":"nobody: nobody has the role; check: a new season moved the day"},"q":{"type":"string","maxLength":100},"limit":{"type":"integer","min":1,"max":50},"skip":{"type":"integer"}}},
 {"name":"events_save_date","app":"events","kind":"do","title":"Add or change a team date","description":"Add a date a role has to remember, or change one (\"id\"). Only the E-board, Admins and whoever has the role see it. Sending the same day again says it is right for the new season.","words":"yearly deadline every year remind role duty","props":{"id":{"type":"string","maxLength":120,"description":"To change one: its id or whole name"},"name":{"type":"string","maxLength":120},"role":{"type":"string","maxLength":60,"description":"Who does it: a role like Treasurer, not a person"},"day":{"type":"string","format":"date"},"kind":{"type":"string","enum":["deadline","review","competition","milestone"]},"remind_days":{"type":"integer","min":0,"max":180,"description":"In their Inbox this many days before (14)"},"how":{"type":"string","maxLength":2000,"description":"How it is done"},"every_year":{"type":"boolean"}},"permissions":["dates.manage","dates.own"],"instead":"The E-board, an Admin, or whoever has the role does this.","makes":"id"},
 {"name":"events_date_done","app":"events","kind":"do","title":"Mark a team date done","description":"It is done: the reminder ends for everyone with the role. \"undo\": not done after all.","words":"finished yearly deadline","props":{"id":{"type":"string","maxLength":120,"description":"Its id or whole name"},"undo":{"type":"boolean"}},"required":["id"]},
 {"name":"events_show_date","app":"events","kind":"prepare","title":"Show a team date to everyone, or hide it","description":"Prepare showing one to everyone on the team, or only to the E-board, Admins and whoever has the role.","words":"public visible private","props":{"id":{"type":"string","maxLength":120,"description":"Its id or whole name"},"everyone":{"type":"boolean"}},"required":["id","everyone"],"permissions":["dates.manage","dates.own"],"instead":"The E-board, an Admin, or whoever has the role does this."},
 {"name":"events_delete_date","app":"events","kind":"prepare","title":"Delete a team date","description":"Prepare deleting one for good. Done for this year: events_date_done.","words":"remove","props":{"id":{"type":"string","maxLength":120,"description":"Its id or whole name"}},"required":["id"],"permissions":["dates.manage","dates.own"],"instead":"The E-board, an Admin, or whoever has the role does this."}
]$a$);

select public.migration_done(200, '200_team_dates.sql');
