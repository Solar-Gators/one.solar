select public.migration_begin(75);

-- =============================================================================
-- 075: Events scheduling: "Find a time" polls and shift schedules
-- =============================================================================
--
--   Three questions, three records, never mixed up:
--     * When are people free?           ev_availability (one row per person per poll). Never a commitment.
--     * Who's committed, and when?      ev_commitments (sign-ups and assignments, each with a state).
--     * Who actually came?              ev_attendance (064, unchanged): only check-in writes it.
--
--   Polls ("Find a time", like When2meet): an organizer picks dates and hours (15, 30 or 60-minute steps, in the
--   team's time zone), who's asked and who must attend. People paint when they're free (or "maybe, if needed");
--   the page shows everyone's times as a heatmap and the best windows for the meeting's length. "Make it an
--   event" creates a normal event and closes the poll. A schedule can also ask "which of these shifts can you
--   do?" (a poll whose grid is the schedule's shifts).
--
--   Shift schedules (like SignUpGenius): a named set of shifts with one invite list and one set of rules.
--   EACH SHIFT IS AN ev_events ROW (kind = 'shift'), so the QR check-in, hand check-in, late / excused, the
--   attendance list, the log and the stats all work per shift unchanged. A shift's invitees are the people
--   committed to it (pending or confirmed). Shifts have roles with a minimum and maximum; people sign up
--   (or join the waitlist when it's full), or organizers assign them (optionally proposed first, then
--   published for the person to confirm). Members can give a shift to someone else (a swap). Repeating
--   shifts come from a series rule (daily / weekly on some weekdays, every N weeks) and are real rows that
--   can be edited one at a time.
--
--   Capacity is safe under concurrency: every sign-up, assignment, cancel and promotion locks the role's row
--   first, and a unique index stops one person holding two places on one shift.
--
--   Who does what: "Create events" makes polls and schedules; their host and co-hosts (and Admins) run them;
--   "See attendance" reads everything (as for events). Nothing here is connected to Solar Evals.
--
--   Notifications: one new kind, event_schedule ("Shifts and polls"), sent by send-notifications.
--   Timed work (poll deadlines, reminders the day before a shift or a poll deadline) runs in
--   ev_run_scheduled(): when someone opens Events (at most every 15 minutes), or from
--   supabase/ops/cron_events.sql if that's set up.
-- =============================================================================

-- ---- tables ---------------------------------------------------------------------------------------
-- Named lists of people for role eligibility ("Mill-trained", "Trailer drivers").
create table public.ev_lists (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) between 1 and 60),
  archived_at timestamptz,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create unique index ev_lists_name_key on public.ev_lists (lower(trim(name))) where archived_at is null;
create table public.ev_list_members (
  list_id  uuid not null references public.ev_lists(id) on delete cascade,
  user_id  uuid not null references public.profiles(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (list_id, user_id)
);
create index ev_list_members_user_idx on public.ev_list_members (user_id);

create table public.ev_schedules (
  id                  uuid primary key default gen_random_uuid(),
  title               text not null check (length(trim(title)) between 1 and 120),
  notes               text not null default '' check (length(notes) <= 5000),
  category_id         uuid references public.ev_categories(id) on delete set null,
  location            text not null default '' check (length(location) <= 200),
  host_id             uuid references public.profiles(id) on delete set null,
  cohosts             uuid[] not null default '{}',
  invite              jsonb not null default '{"all": true}' check (jsonb_typeof(invite) = 'object'),
  event_id            uuid references public.ev_events(id) on delete set null,   -- part of this event (optional)
  -- self: people sign up · assign: organizers assign · poll_assign / poll_suggest: availability first
  mode                text not null default 'self' check (mode in ('self', 'assign', 'poll_assign', 'poll_suggest')),
  approve_signups     boolean not null default false,   -- sign-ups wait for an organizer
  confirm_assignments boolean not null default true,    -- assigned people confirm
  waitlist            boolean not null default true,
  allow_swaps         boolean not null default true,
  no_double_booking   boolean not null default false,   -- one person can't hold two overlapping shifts here
  signup_opens_at     timestamptz,
  signup_closes_at    timestamptz,
  cancel_cutoff_h     int not null default 0 check (cancel_cutoff_h between 0 and 336),
  per_member_min      int check (per_member_min between 0 and 200),
  per_member_max      int check (per_member_max between 1 and 200),
  questions           jsonb not null default '[]' check (jsonb_typeof(questions) = 'array'),
  late_after_min      int check (late_after_min between 0 and 600),
  tz                  text not null default 'America/New_York',
  status              text not null default 'draft' check (status in ('draft', 'published', 'closed')),
  is_template         boolean not null default false,
  created_by          uuid references public.profiles(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  check (per_member_min is null or per_member_max is null or per_member_min <= per_member_max),
  check (signup_opens_at is null or signup_closes_at is null or signup_opens_at < signup_closes_at)
);
create table public.ev_schedule_invitees (
  schedule_id uuid not null references public.ev_schedules(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  added_at    timestamptz not null default now(),
  primary key (schedule_id, user_id)
);
create index ev_schedule_invitees_user_idx on public.ev_schedule_invitees (user_id);

-- A repeat rule. rule: { "freq": "once" | "daily" | "weekly", "every": 1-4, "days": [0-6, Sunday = 0],
-- "from": date, "until": date, "start": "HH:MI", "length_min": n, "split_min": n | null } (team time).
create table public.ev_series (
  id          uuid primary key default gen_random_uuid(),
  schedule_id uuid not null references public.ev_schedules(id) on delete cascade,
  rule        jsonb not null check (jsonb_typeof(rule) = 'object'),
  skip_dates  date[] not null default '{}',
  roles       jsonb not null default '[{"name": "Anyone", "min": 1, "max": null}]' check (jsonb_typeof(roles) = 'array'),
  label       text not null default '' check (length(label) <= 80),
  location    text not null default '' check (length(location) <= 200),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index ev_series_schedule_idx on public.ev_series (schedule_id);

-- A shift is an event.
alter table public.ev_events
  add column kind         text not null default 'event' check (kind in ('event', 'shift')),
  add column schedule_id  uuid references public.ev_schedules(id) on delete cascade,
  add column series_id    uuid references public.ev_series(id) on delete set null,
  add column series_date  date,
  add column series_slot  int,
  add column detached     boolean not null default false,
  add column shift_label  text not null default '' check (length(shift_label) <= 80),
  add column reminded_at  timestamptz,
  add constraint ev_events_shift_has_schedule check (kind = 'event' or schedule_id is not null);
create index ev_events_schedule_idx on public.ev_events (schedule_id, starts_at) where schedule_id is not null;
create unique index ev_events_series_slot_key on public.ev_events (series_id, series_date, series_slot) where series_id is not null;

create table public.ev_shift_roles (
  id          uuid primary key default gen_random_uuid(),
  event_id    uuid not null references public.ev_events(id) on delete cascade,
  name        text not null default 'Anyone' check (length(trim(name)) between 1 and 40),
  min_people  int not null default 0 check (min_people between 0 and 500),
  max_people  int check (max_people between 1 and 500),
  -- Who may take it: null (anyone asked), or { divisions, subsystems, roles, people, lists }.
  eligible    jsonb check (eligible is null or jsonb_typeof(eligible) = 'object'),
  sort        int not null default 0,
  check (max_people is null or min_people <= max_people)
);
create unique index ev_shift_roles_name_key on public.ev_shift_roles (event_id, lower(trim(name)));

-- Sign-ups and assignments.
--   proposed   a suggestion or draft assignment (organizers only see it)
--   requested  signed up, waiting for an organizer (approve_signups)
--   pending    assigned (or moved), waiting for the person to confirm
--   confirmed  on the shift
--   waitlisted the role was full
--   declined / cancelled   history
-- requested, pending and confirmed hold a place.
create table public.ev_commitments (
  id            uuid primary key default gen_random_uuid(),
  schedule_id   uuid not null references public.ev_schedules(id) on delete cascade,
  event_id      uuid not null references public.ev_events(id) on delete cascade,
  role_id       uuid not null references public.ev_shift_roles(id) on delete cascade,
  user_id       uuid not null references public.profiles(id) on delete cascade,
  status        text not null check (status in ('proposed', 'requested', 'pending', 'confirmed', 'waitlisted', 'declined', 'cancelled')),
  source        text not null check (source in ('signup', 'assigned', 'suggested', 'swap', 'waitlist')),
  waitlist_pos  int,
  note          text not null default '' check (length(note) <= 500),
  by_id         uuid references public.profiles(id) on delete set null,
  by_name       text not null default '',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  confirmed_at  timestamptz,
  cancelled_at  timestamptz,
  cancel_reason text not null default '' check (length(cancel_reason) <= 500)
);
create unique index ev_commitments_active_key on public.ev_commitments (event_id, user_id)
  where status in ('proposed', 'requested', 'pending', 'confirmed', 'waitlisted');
create index ev_commitments_role_idx on public.ev_commitments (role_id, status);
create index ev_commitments_user_idx on public.ev_commitments (user_id, status);
create index ev_commitments_schedule_idx on public.ev_commitments (schedule_id, status);

-- "Give my shift to…": to_user null means anyone who may take it.
create table public.ev_swaps (
  id            uuid primary key default gen_random_uuid(),
  commitment_id uuid not null references public.ev_commitments(id) on delete cascade,
  schedule_id   uuid not null references public.ev_schedules(id) on delete cascade,
  event_id      uuid not null references public.ev_events(id) on delete cascade,
  from_user     uuid not null references public.profiles(id) on delete cascade,
  to_user       uuid references public.profiles(id) on delete cascade,
  note          text not null default '' check (length(note) <= 500),
  status        text not null default 'offered' check (status in ('offered', 'accepted', 'declined', 'withdrawn')),
  taken_by      uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  decided_at    timestamptz
);
create unique index ev_swaps_open_key on public.ev_swaps (commitment_id) where status = 'offered';

create table public.ev_polls (
  id             uuid primary key default gen_random_uuid(),
  title          text not null check (length(trim(title)) between 1 and 120),
  notes          text not null default '' check (length(notes) <= 5000),
  host_id        uuid references public.profiles(id) on delete set null,
  cohosts        uuid[] not null default '{}',
  invite         jsonb not null default '{"all": true}' check (jsonb_typeof(invite) = 'object'),
  grid           text not null default 'times' check (grid in ('times', 'shifts')),
  dates          date[] not null default '{}',
  day_start      int not null default 960 check (day_start between 0 and 1439),     -- minutes after midnight, team time
  day_end        int not null default 1260 check (day_end between 1 and 1440),
  slot_min       int not null default 30 check (slot_min in (15, 30, 60)),
  tz             text not null default 'America/New_York',
  length_min     int not null default 60 check (length_min between 15 and 1440),
  required       uuid[] not null default '{}',
  allow_maybe    boolean not null default true,
  names_visible  boolean not null default false,   -- invited people see who's free (else only how many)
  deadline       timestamptz,
  closed_at      timestamptz,
  reminded_at    timestamptz,
  event_id       uuid references public.ev_events(id) on delete set null,   -- decided: this event
  schedule_id    uuid references public.ev_schedules(id) on delete cascade, -- a shift poll for this schedule
  created_by     uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (grid = 'shifts' or (day_end > day_start and (day_end - day_start) % slot_min = 0 and cardinality(dates) between 1 and 31)),
  check (grid = 'times' or schedule_id is not null)
);
create unique index ev_polls_schedule_key on public.ev_polls (schedule_id) where schedule_id is not null;
create table public.ev_poll_invitees (
  poll_id  uuid not null references public.ev_polls(id) on delete cascade,
  user_id  uuid not null references public.profiles(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (poll_id, user_id)
);
create index ev_poll_invitees_user_idx on public.ev_poll_invitees (user_id);
-- marks: times grid { "2026-12-07": "0011122110" } (one character per slot: 0 not free, 1 free, 2 maybe),
--        shift poll { "<shift id>": "1" }.
create table public.ev_availability (
  poll_id    uuid not null references public.ev_polls(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  marks      jsonb not null default '{}' check (jsonb_typeof(marks) = 'object'),
  note       text not null default '' check (length(note) <= 300),
  updated_at timestamptz not null default now(),
  primary key (poll_id, user_id)
);

-- The log covers polls and schedules too.
alter table public.ev_log alter column event_id drop not null;
alter table public.ev_log add column poll_id uuid references public.ev_polls(id) on delete cascade,
  add column schedule_id uuid references public.ev_schedules(id) on delete cascade;
alter table public.ev_log add constraint ev_log_about_something check (event_id is not null or poll_id is not null or schedule_id is not null);
create index ev_log_poll_idx on public.ev_log (poll_id, id) where poll_id is not null;
create index ev_log_schedule_idx on public.ev_log (schedule_id, id) where schedule_id is not null;

create table public.ev_schedule_state (one boolean primary key default true check (one), last_run timestamptz);
insert into public.ev_schedule_state (one, last_run) values (true, null);

-- ---- who may do what --------------------------------------------------------------------------------
create or replace function public.ev_runs_schedule(p_schedule uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select auth.uid() is not null and is_member() and (is_admin() or exists (
    select 1 from ev_schedules s where s.id = p_schedule and (s.host_id = auth.uid() or auth.uid() = any(s.cohosts))));
$$;
create or replace function public.ev_sees_schedule(p_schedule uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select auth.uid() is not null and is_member() and (ev_sees_all() or ev_runs_schedule(p_schedule) or exists (
    select 1 from ev_schedules s where s.id = p_schedule and s.status <> 'draft' and (
      exists (select 1 from ev_schedule_invitees i where i.schedule_id = s.id and i.user_id = auth.uid())
      or exists (select 1 from ev_commitments c where c.schedule_id = s.id and c.user_id = auth.uid()))));
$$;
create or replace function public.ev_runs_poll(p_poll uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select auth.uid() is not null and is_member() and (is_admin() or exists (
    select 1 from ev_polls p where p.id = p_poll and (p.host_id = auth.uid() or auth.uid() = any(p.cohosts)
      or (p.schedule_id is not null and ev_runs_schedule(p.schedule_id)))));
$$;
create or replace function public.ev_sees_poll(p_poll uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select auth.uid() is not null and is_member() and (ev_sees_all() or ev_runs_poll(p_poll)
    or exists (select 1 from ev_poll_invitees i where i.poll_id = p_poll and i.user_id = auth.uid()));
$$;

/** Runs this event: its host, a co-host, an Admin, or (a shift) its schedule's organizers. */
create or replace function public.ev_runs(p_event uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select auth.uid() is not null and is_member() and (is_admin() or exists (
    select 1 from ev_events e left join ev_schedules s on s.id = e.schedule_id
    where e.id = p_event and (e.host_id = auth.uid() or auth.uid() = any(e.cohosts)
      or s.host_id = auth.uid() or auth.uid() = any(coalesce(s.cohosts, '{}')))));
$$;
/** Sees this event: invited, checked in, running it, sees everything, or (a shift) asked to its published schedule. */
create or replace function public.ev_sees(p_event uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select auth.uid() is not null and is_member() and (
    ev_sees_all() or ev_runs(p_event)
    or exists (select 1 from ev_invitees where event_id = p_event and user_id = auth.uid())
    or exists (select 1 from ev_attendance where event_id = p_event and user_id = auth.uid())
    or exists (select 1 from ev_events e join ev_schedules s on s.id = e.schedule_id
               where e.id = p_event and s.status <> 'draft'
                 and exists (select 1 from ev_schedule_invitees i where i.schedule_id = s.id and i.user_id = auth.uid())));
$$;

alter table public.ev_lists enable row level security;
create policy "members read" on public.ev_lists for select to authenticated using ((select public.is_member()));
alter table public.ev_list_members enable row level security;
create policy "members read" on public.ev_list_members for select to authenticated using ((select public.is_member()));
alter table public.ev_schedules enable row level security;
create policy "who can see it" on public.ev_schedules for select to authenticated using (public.ev_sees_schedule(id));
alter table public.ev_schedule_invitees enable row level security;
create policy "mine, or the schedule's" on public.ev_schedule_invitees for select to authenticated
  using (user_id = auth.uid() or (select public.ev_sees_all()) or public.ev_runs_schedule(schedule_id));
alter table public.ev_series enable row level security;
create policy "the schedule's" on public.ev_series for select to authenticated using (public.ev_sees_schedule(schedule_id));
alter table public.ev_shift_roles enable row level security;
create policy "the shift's" on public.ev_shift_roles for select to authenticated using (public.ev_sees(event_id));
alter table public.ev_commitments enable row level security;
create policy "mine, the shift's, or the organizers'" on public.ev_commitments for select to authenticated
  using (public.ev_runs_schedule(schedule_id)
         or (status <> 'proposed' and (user_id = auth.uid() or (select public.ev_sees_all()) or public.ev_sees(event_id))));
alter table public.ev_swaps enable row level security;
create policy "mine, open ones, or the organizers'" on public.ev_swaps for select to authenticated
  using (from_user = auth.uid() or to_user = auth.uid() or public.ev_runs_schedule(schedule_id)
         or (to_user is null and status = 'offered' and public.ev_sees(event_id)));
alter table public.ev_polls enable row level security;
create policy "who can see it" on public.ev_polls for select to authenticated using (public.ev_sees_poll(id));
alter table public.ev_poll_invitees enable row level security;
create policy "mine, or the poll's" on public.ev_poll_invitees for select to authenticated
  using (user_id = auth.uid() or (select public.ev_sees_all()) or public.ev_runs_poll(poll_id));
alter table public.ev_availability enable row level security;
create policy "mine, or the organizers'" on public.ev_availability for select to authenticated
  using (user_id = auth.uid() or (select public.ev_sees_all()) or public.ev_runs_poll(poll_id));
alter table public.ev_schedule_state enable row level security;

drop policy "the event's" on public.ev_log;
create policy "the event's, poll's or schedule's" on public.ev_log for select to authenticated
  using ((select public.ev_sees_all()) or (event_id is not null and public.ev_runs(event_id))
         or (poll_id is not null and public.ev_runs_poll(poll_id)) or (schedule_id is not null and public.ev_runs_schedule(schedule_id)));

revoke all on public.ev_lists, public.ev_list_members, public.ev_schedules, public.ev_schedule_invitees, public.ev_series,
  public.ev_shift_roles, public.ev_commitments, public.ev_swaps, public.ev_polls, public.ev_poll_invitees, public.ev_availability,
  public.ev_schedule_state from anon, authenticated;
grant select on public.ev_lists, public.ev_list_members, public.ev_schedules, public.ev_schedule_invitees, public.ev_series,
  public.ev_shift_roles, public.ev_commitments, public.ev_swaps, public.ev_polls, public.ev_poll_invitees, public.ev_availability
  to authenticated;

-- ---- helpers ----------------------------------------------------------------------------------------
create or replace function public.evx_require_creator()
returns void language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform evx_require_member();
  if not has_permission('events.create') and not is_admin() then
    raise exception 'Your role can''t do that (it needs "Create events").' using errcode = '42501';
  end if;
end;
$$;
create or replace function public.evx_require_runs_schedule(p_schedule uuid)
returns ev_schedules language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare s ev_schedules;
begin
  perform evx_require_member();
  select * into s from ev_schedules where id = p_schedule;
  if s.id is null then raise exception 'That schedule doesn''t exist (it may have been deleted).' using errcode = 'P0002'; end if;
  if not ev_runs_schedule(p_schedule) then raise exception 'Only the schedule''s organizers or an Admin can do that.' using errcode = '42501'; end if;
  return s;
end;
$$;
create or replace function public.evx_require_runs_poll(p_poll uuid)
returns ev_polls language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare p ev_polls;
begin
  perform evx_require_member();
  select * into p from ev_polls where id = p_poll;
  if p.id is null then raise exception 'That poll doesn''t exist (it may have been deleted).' using errcode = 'P0002'; end if;
  if not ev_runs_poll(p_poll) then raise exception 'Only the poll''s organizers or an Admin can do that.' using errcode = '42501'; end if;
  return p;
end;
$$;

create or replace function public.evx_log_about(p_event uuid, p_poll uuid, p_schedule uuid, p_action text, p_user uuid default null, p_details jsonb default '{}')
returns void language sql security definer set search_path = public, pg_temp
as $$
  insert into ev_log (event_id, poll_id, schedule_id, actor_id, actor_name, action, user_id, details)
  values (p_event, p_poll, p_schedule, auth.uid(), coalesce(my_display_name(), ''), p_action, p_user, coalesce(p_details, '{}'));
$$;

/** Clean an invite: { all } or { divisions, subsystems, roles, people } (lists too, for role eligibility). null when empty. */
create or replace function public.evx_clean_invite(p jsonb, p_lists boolean default false)
returns jsonb language plpgsql immutable set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'object' then return null; end if;
  v := jsonb_strip_nulls(jsonb_build_object(
    'all', case when (p -> 'all') = 'true'::jsonb then true end,
    'divisions', case when jsonb_typeof(p -> 'divisions') = 'array' and jsonb_array_length(p -> 'divisions') > 0 then p -> 'divisions' end,
    'subsystems', case when jsonb_typeof(p -> 'subsystems') = 'array' and jsonb_array_length(p -> 'subsystems') > 0 then p -> 'subsystems' end,
    'roles', case when jsonb_typeof(p -> 'roles') = 'array' and jsonb_array_length(p -> 'roles') > 0 then p -> 'roles' end,
    'people', case when jsonb_typeof(p -> 'people') = 'array' and jsonb_array_length(p -> 'people') > 0 then p -> 'people' end,
    'lists', case when p_lists and jsonb_typeof(p -> 'lists') = 'array' and jsonb_array_length(p -> 'lists') > 0 then p -> 'lists' end));
  return nullif(v, '{}'::jsonb);
end;
$$;

/** May this person take a role with this eligibility (null: anyone asked)? */
create or replace function public.evx_eligible(p_eligible jsonb, p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select p_eligible is null
    or p_user in (select ev_invite_people(p_eligible - 'lists'))
    or exists (select 1 from ev_list_members m join ev_lists l on l.id = m.list_id and l.archived_at is null
               where m.user_id = p_user
                 and m.list_id::text in (select jsonb_array_elements_text(case when jsonb_typeof(p_eligible -> 'lists') = 'array' then p_eligible -> 'lists' else '[]' end)));
$$;

/** Email people about shifts and polls (event_schedule), if notifications are on and they haven't turned it off. */
create or replace function public.evx_notify(p_users uuid[], p_what text, p_details text, p_path text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_settings jsonb := (select value from app_settings where key = 'notifications');
  v_person profiles;
begin
  if v_settings is null or (v_settings -> 'enabled') is distinct from 'true'::jsonb
     or (v_settings -> 'events' -> 'event_schedule' -> 'email') = 'false'::jsonb or coalesce(cardinality(p_users), 0) = 0 then
    return;
  end if;
  for v_person in select * from profiles where id = any(p_users) and id is distinct from auth.uid() and is_member(id) loop
    if v_person.notify_email and (v_person.notify_events -> 'event_schedule' -> 'email') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, recipient_id, email, channel, payload)
      values ('event_schedule', v_person.id, v_person.email, 'email', jsonb_build_object(
        'recipient_name', v_person.full_name, 'what', p_what, 'details', p_details,
        'actor', coalesce(my_display_name(), ''), 'app_path', p_path));
    end if;
  end loop;
end;
$$;

/** "Tue Dec 8, 6:00 PM" in team time. */
create or replace function public.evx_when(p_at timestamptz, p_tz text default 'America/New_York')
returns text language sql stable set search_path = public, pg_temp
as $$ select to_char(p_at at time zone coalesce(p_tz, 'America/New_York'), 'Dy Mon FMDD, FMHH12:MI AM'); $$;

-- ---- invite lists ---------------------------------------------------------------------------------------
/** A shift's invitees are the people committed to it; an ordinary event's come from its invite (064). */
create or replace function public.evx_sync_invitees(p_event uuid)
returns uuid[] language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v ev_events;
  v_new uuid[];
begin
  select * into v from ev_events where id = p_event;
  if v.id is null or coalesce(v.ends_at, v.starts_at + interval '6 hours') < now() then return '{}'; end if;
  if v.kind = 'shift' then
    with wanted as (select distinct user_id from ev_commitments where event_id = p_event and status in ('pending', 'confirmed')),
    added as (insert into ev_invitees (event_id, user_id) select p_event, user_id from wanted on conflict do nothing returning user_id)
    select coalesce(array_agg(user_id), '{}') into v_new from added;
    delete from ev_invitees i
    where i.event_id = p_event and not i.excused
      and not exists (select 1 from ev_commitments c where c.event_id = p_event and c.user_id = i.user_id and c.status in ('pending', 'confirmed'))
      and not exists (select 1 from ev_attendance a where a.event_id = p_event and a.user_id = i.user_id);
    return v_new;
  end if;
  with wanted as (select ev_invite_people(v.invite) as user_id),
  added as (insert into ev_invitees (event_id, user_id) select p_event, user_id from wanted on conflict do nothing returning user_id)
  select coalesce(array_agg(user_id), '{}') into v_new from added;
  delete from ev_invitees i
  where i.event_id = p_event and not i.excused
    and i.user_id not in (select ev_invite_people(v.invite))
    and not exists (select 1 from ev_rsvps r where r.event_id = p_event and r.user_id = i.user_id)
    and not exists (select 1 from ev_attendance a where a.event_id = p_event and a.user_id = i.user_id);
  return v_new;
end;
$$;

create or replace function public.evx_sync_schedule_invitees(p_schedule uuid)
returns uuid[] language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  s ev_schedules;
  v_new uuid[];
begin
  select * into s from ev_schedules where id = p_schedule;
  if s.id is null or s.status = 'closed' then return '{}'; end if;
  with added as (insert into ev_schedule_invitees (schedule_id, user_id) select p_schedule, x from ev_invite_people(s.invite) x
                 on conflict do nothing returning user_id)
  select coalesce(array_agg(user_id), '{}') into v_new from added;
  delete from ev_schedule_invitees i where i.schedule_id = p_schedule and i.user_id not in (select ev_invite_people(s.invite));
  return v_new;
end;
$$;

create or replace function public.evx_sync_poll_invitees(p_poll uuid)
returns uuid[] language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  p ev_polls;
  v_invite jsonb;
  v_new uuid[];
begin
  select * into p from ev_polls where id = p_poll;
  if p.id is null or p.closed_at is not null then return '{}'; end if;
  -- A shift poll asks the schedule's people.
  v_invite := case when p.schedule_id is not null then (select invite from ev_schedules where id = p.schedule_id) else p.invite end;
  with wanted as (select x as user_id from ev_invite_people(v_invite) x union select x from unnest(p.required) x where is_member(x)),
  added as (insert into ev_poll_invitees (poll_id, user_id) select p_poll, user_id from wanted on conflict do nothing returning user_id)
  select coalesce(array_agg(user_id), '{}') into v_new from added;
  delete from ev_poll_invitees i where i.poll_id = p_poll
    and i.user_id not in (select ev_invite_people(v_invite)) and i.user_id <> all(p.required)
    and not exists (select 1 from ev_availability a where a.poll_id = p_poll and a.user_id = i.user_id);
  return v_new;
end;
$$;

-- ---- polls ----------------------------------------------------------------------------------------------
/**
 * Create (p_id null) or change a poll. p: title, notes, invite, dates [iso], day_start, day_end (minutes),
 * slot_min, length_min, required [ids], allow_maybe, names_visible, deadline, host_id, cohosts, notify;
 * a shift poll: grid 'shifts' and schedule_id (its people are the schedule's). Steps and hours can't change
 * once someone has answered (dates can). Returns the poll.
 */
create or replace function public.ev_save_poll(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v ev_polls;
  o ev_polls;
  v_invite jsonb;
  v_dates date[];
  v_req uuid[];
  v_cohosts uuid[];
  v_answers boolean := false;
  v_new uuid[];
begin
  p := coalesce(p, '{}');
  if p_id is null then
    if p ->> 'grid' = 'shifts' then
      perform evx_require_runs_schedule(nullif(p ->> 'schedule_id', '')::uuid);
    else
      perform evx_require_creator();
    end if;
  else
    o := evx_require_runs_poll(p_id);
    v_answers := exists (select 1 from ev_availability where poll_id = p_id);
  end if;
  if p ? 'invite' then
    v_invite := evx_clean_invite(p -> 'invite');
    if v_invite is null then raise exception 'Choose who''s asked (everyone, or some divisions, subsystems, positions or people).'; end if;
  end if;
  if p ? 'dates' then
    select coalesce(array_agg(distinct d::date order by d::date), '{}') into v_dates
    from jsonb_array_elements_text(case when jsonb_typeof(p -> 'dates') = 'array' then p -> 'dates' else '[]' end) d;
  end if;
  if p ? 'required' then
    select coalesce(array_agg(distinct x::uuid), '{}') into v_req
    from jsonb_array_elements_text(case when jsonb_typeof(p -> 'required') = 'array' then p -> 'required' else '[]' end) x where is_member(x::uuid);
  end if;
  if p ? 'cohosts' then
    select coalesce(array_agg(distinct x::uuid), '{}') into v_cohosts
    from jsonb_array_elements_text(case when jsonb_typeof(p -> 'cohosts') = 'array' then p -> 'cohosts' else '[]' end) x where is_member(x::uuid);
  end if;

  if p_id is null then
    insert into ev_polls (title, notes, host_id, cohosts, invite, grid, dates, day_start, day_end, slot_min, length_min, required,
                          allow_maybe, names_visible, deadline, schedule_id, created_by)
    values (trim(coalesce(p ->> 'title', '')), coalesce(p ->> 'notes', ''), coalesce(nullif(p ->> 'host_id', '')::uuid, auth.uid()),
            coalesce(v_cohosts, '{}'), coalesce(v_invite, '{"all": true}'), coalesce(nullif(p ->> 'grid', ''), 'times'),
            coalesce(v_dates, '{}'), coalesce(nullif(p ->> 'day_start', '')::int, 960), coalesce(nullif(p ->> 'day_end', '')::int, 1260),
            coalesce(nullif(p ->> 'slot_min', '')::int, 30), coalesce(nullif(p ->> 'length_min', '')::int, 60), coalesce(v_req, '{}'),
            coalesce((p ->> 'allow_maybe')::boolean, true), coalesce((p ->> 'names_visible')::boolean, false),
            nullif(p ->> 'deadline', '')::timestamptz, nullif(p ->> 'schedule_id', '')::uuid, auth.uid())
    returning * into v;
    perform evx_log_about(null, v.id, v.schedule_id, 'poll_created', null, jsonb_build_object('title', v.title));
  else
    if v_answers and ((p ? 'slot_min' and (p ->> 'slot_min')::int <> o.slot_min) or (p ? 'day_start' and (p ->> 'day_start')::int <> o.day_start)
                      or (p ? 'day_end' and (p ->> 'day_end')::int <> o.day_end)) then
      raise exception 'People have already answered, so the hours and steps can''t change. Add or remove days instead, or make a new poll.';
    end if;
    update ev_polls set
      title = case when p ? 'title' then trim(coalesce(p ->> 'title', '')) else title end,
      notes = case when p ? 'notes' then coalesce(p ->> 'notes', '') else notes end,
      host_id = case when p ? 'host_id' then coalesce(nullif(p ->> 'host_id', '')::uuid, host_id) else host_id end,
      cohosts = coalesce(v_cohosts, cohosts),
      invite = coalesce(v_invite, invite),
      dates = coalesce(v_dates, dates),
      day_start = coalesce(nullif(p ->> 'day_start', '')::int, day_start),
      day_end = coalesce(nullif(p ->> 'day_end', '')::int, day_end),
      slot_min = coalesce(nullif(p ->> 'slot_min', '')::int, slot_min),
      length_min = coalesce(nullif(p ->> 'length_min', '')::int, length_min),
      required = coalesce(v_req, required),
      allow_maybe = coalesce((p ->> 'allow_maybe')::boolean, allow_maybe),
      names_visible = coalesce((p ->> 'names_visible')::boolean, names_visible),
      deadline = case when p ? 'deadline' then nullif(p ->> 'deadline', '')::timestamptz else deadline end,
      reminded_at = case when p ? 'deadline' then null else reminded_at end,
      updated_at = now()
    where id = p_id returning * into v;
    -- Days taken off: their answers go too.
    if v_dates is not null then
      update ev_availability a set marks = coalesce((select jsonb_object_agg(k, val) from jsonb_each(a.marks) e(k, val) where k::date = any(v.dates)), '{}')
      where a.poll_id = p_id and v.grid = 'times';
    end if;
    perform evx_log_about(null, v.id, v.schedule_id, 'poll_edited', null, jsonb_build_object('title', v.title));
  end if;
  if v.host_id is not null and not is_member(v.host_id) then raise exception 'The organizer must be a team member.'; end if;
  if v.length_min < v.slot_min and v.grid = 'times' then raise exception 'The meeting can''t be shorter than one step.'; end if;

  v_new := evx_sync_poll_invitees(v.id);
  if coalesce((p ->> 'notify')::boolean, false) then
    perform evx_notify(v_new, 'When are you free? ' || v.title,
      coalesce(my_display_name(), 'Someone') || ' wants to know when you''re free for ' || v.title
      || case when v.deadline is not null then ' (answer by ' || evx_when(v.deadline, v.tz) || ').' else '.' end
      || ' It takes a minute: paint the times that work.', 'events/#/events/poll/' || v.id);
  end if;
  return to_jsonb(v);
end;
$$;

/** Close (answers lock) or reopen a poll. */
create or replace function public.ev_set_poll_open(p_poll uuid, p_open boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare v ev_polls;
begin
  v := evx_require_runs_poll(p_poll);
  update ev_polls set closed_at = case when p_open then null else coalesce(closed_at, now()) end,
    deadline = case when p_open and deadline is not null and deadline < now() then null else deadline end, updated_at = now()
  where id = p_poll returning * into v;
  perform evx_log_about(null, p_poll, v.schedule_id, case when p_open then 'poll_reopened' else 'poll_closed' end);
  if p_open then perform evx_sync_poll_invitees(p_poll); end if;
  return to_jsonb(v);
end;
$$;

create or replace function public.ev_delete_poll(p_poll uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform evx_require_runs_poll(p_poll);
  delete from ev_polls where id = p_poll;
end;
$$;

/** Save my answer (all of it at once). Times: { date: "0112…" }; shifts: { shift id: "1" }. 0 not free, 1 free, 2 maybe. */
create or replace function public.ev_save_availability(p_poll uuid, p_marks jsonb, p_note text default '')
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  p ev_polls;
  v_n int;
  v_ok text;
  k text;
  val jsonb;
  a ev_availability;
begin
  perform evx_require_member();
  select * into p from ev_polls where id = p_poll;
  if p.id is null or not ev_sees_poll(p_poll) then raise exception 'That poll doesn''t exist, or you aren''t asked.' using errcode = 'P0002'; end if;
  if not exists (select 1 from ev_poll_invitees where poll_id = p_poll and user_id = auth.uid()) then
    raise exception 'You aren''t asked in this poll.' using errcode = '42501';
  end if;
  if p.closed_at is not null or p.event_id is not null or (p.deadline is not null and p.deadline < now()) then
    raise exception 'This poll is closed. Ask its organizer to reopen it.';
  end if;
  if p_marks is null or jsonb_typeof(p_marks) <> 'object' then raise exception 'Those answers aren''t readable.'; end if;
  v_ok := case when p.allow_maybe then '^[012]+$' else '^[01]+$' end;
  v_n := (p.day_end - p.day_start) / p.slot_min;
  for k, val in select * from jsonb_each(p_marks) loop
    if jsonb_typeof(val) <> 'string' or (val #>> '{}') !~ v_ok then raise exception 'Those answers aren''t readable.'; end if;
    if p.grid = 'times' then
      if k !~ '^\d{4}-\d{2}-\d{2}$' or not (k::date = any(p.dates)) then raise exception 'That day isn''t in this poll.'; end if;
      if length(val #>> '{}') <> v_n then raise exception 'Those answers don''t match the poll''s hours. Reload the page.'; end if;
    else
      if k !~ '^[0-9a-f-]{36}$' or not exists (select 1 from ev_events where id = k::uuid and schedule_id = p.schedule_id and kind = 'shift') then
        raise exception 'That shift isn''t in this schedule. Reload the page.';
      end if;
      if length(val #>> '{}') <> 1 then raise exception 'Those answers aren''t readable.'; end if;
    end if;
  end loop;
  insert into ev_availability (poll_id, user_id, marks, note) values (p_poll, auth.uid(), p_marks, left(trim(coalesce(p_note, '')), 300))
  on conflict (poll_id, user_id) do update set marks = excluded.marks, note = excluded.note, updated_at = now()
  returning * into a;
  return to_jsonb(a);
end;
$$;

/**
 * Everyone's answers. Organizers (and "See attendance") get names; invited people get names only if the poll
 * shows them, otherwise just the answers (no names, in no particular order). Plus who hasn't answered (organizers).
 */
create or replace function public.ev_poll_results(p_poll uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  p ev_polls;
  v_full boolean;
begin
  perform evx_require_member();
  select * into p from ev_polls where id = p_poll;
  if p.id is null or not ev_sees_poll(p_poll) then raise exception 'That poll doesn''t exist, or you aren''t asked.' using errcode = 'P0002'; end if;
  v_full := ev_runs_poll(p_poll) or ev_sees_all();
  return jsonb_build_object(
    'names', v_full or p.names_visible,
    'invited', (select count(*) from ev_poll_invitees where poll_id = p_poll),
    'answered', (select count(*) from ev_availability where poll_id = p_poll),
    'rows', coalesce((select jsonb_agg(case when v_full or p.names_visible
                        then jsonb_build_object('user_id', a.user_id, 'marks', a.marks, 'note', a.note, 'mine', a.user_id = auth.uid())
                        else jsonb_build_object('marks', a.marks, 'mine', a.user_id = auth.uid()) end order by md5(a.user_id::text || p_poll::text))
                      from ev_availability a where a.poll_id = p_poll), '[]'),
    'waiting', case when v_full then coalesce((select jsonb_agg(i.user_id) from ev_poll_invitees i where i.poll_id = p_poll
                      and not exists (select 1 from ev_availability a where a.poll_id = p_poll and a.user_id = i.user_id)), '[]') end);
end;
$$;

/** The poll became this event: link them, close the poll, tell the people asked. */
create or replace function public.ev_decide_poll(p_poll uuid, p_event uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  p ev_polls;
  e ev_events;
  v_people uuid[];
begin
  p := evx_require_runs_poll(p_poll);
  e := evx_require_runs(p_event);
  if p.grid <> 'times' then raise exception 'A shift poll can''t become an event.'; end if;
  update ev_polls set event_id = p_event, closed_at = coalesce(closed_at, now()), updated_at = now() where id = p_poll returning * into p;
  perform evx_log_about(null, p_poll, null, 'poll_decided', null, jsonb_build_object('event_id', p_event, 'title', e.title, 'starts_at', e.starts_at));
  perform evx_log_about(p_event, null, null, 'made_from_poll', null, jsonb_build_object('poll_id', p_poll));
  select coalesce(array_agg(user_id), '{}') into v_people from ev_poll_invitees where poll_id = p_poll;
  perform evx_notify(v_people, 'It''s decided: ' || e.title || ', ' || evx_when(e.starts_at, p.tz),
    e.title || ' will be ' || evx_when(e.starts_at, p.tz) || case when e.location <> '' then ' at ' || e.location else '' end || '.', 'events/#/events/e/' || e.id);
  return to_jsonb(p);
end;
$$;

-- ---- schedules --------------------------------------------------------------------------------------------
/**
 * Create (p_id null) or change a schedule. p: title, notes, category_id, location, host_id, cohosts, invite, event_id,
 * mode, approve_signups, confirm_assignments, waitlist, allow_swaps, no_double_booking, signup_opens_at,
 * signup_closes_at, cancel_cutoff_h, per_member_min, per_member_max, questions, late_after_min, is_template.
 * Status changes go through ev_publish_schedule.
 */
create or replace function public.ev_save_schedule(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  s ev_schedules;
  v_invite jsonb;
  v_cohosts uuid[];
  v_new uuid[];
begin
  p := coalesce(p, '{}');
  if p_id is null then perform evx_require_creator(); else perform evx_require_runs_schedule(p_id); end if;
  if p ? 'invite' then
    v_invite := evx_clean_invite(p -> 'invite');
    if v_invite is null then raise exception 'Choose who''s asked (everyone, or some divisions, subsystems, positions or people).'; end if;
  end if;
  if p ? 'cohosts' then
    select coalesce(array_agg(distinct x::uuid), '{}') into v_cohosts
    from jsonb_array_elements_text(case when jsonb_typeof(p -> 'cohosts') = 'array' then p -> 'cohosts' else '[]' end) x where is_member(x::uuid);
  end if;
  if nullif(p ->> 'event_id', '') is not null and not ev_runs((p ->> 'event_id')::uuid) then
    raise exception 'You can only put shifts under an event you host.';
  end if;
  if p_id is null then
    insert into ev_schedules (title, notes, category_id, location, host_id, cohosts, invite, event_id, mode, approve_signups, confirm_assignments,
                              waitlist, allow_swaps, no_double_booking, signup_opens_at, signup_closes_at, cancel_cutoff_h, per_member_min,
                              per_member_max, questions, late_after_min, is_template, created_by)
    values (trim(coalesce(p ->> 'title', '')), coalesce(p ->> 'notes', ''), nullif(p ->> 'category_id', '')::uuid, trim(coalesce(p ->> 'location', '')),
            coalesce(nullif(p ->> 'host_id', '')::uuid, auth.uid()), coalesce(v_cohosts, '{}'), coalesce(v_invite, '{"all": true}'),
            nullif(p ->> 'event_id', '')::uuid, coalesce(nullif(p ->> 'mode', ''), 'self'), coalesce((p ->> 'approve_signups')::boolean, false),
            coalesce((p ->> 'confirm_assignments')::boolean, true), coalesce((p ->> 'waitlist')::boolean, true), coalesce((p ->> 'allow_swaps')::boolean, true),
            coalesce((p ->> 'no_double_booking')::boolean, false), nullif(p ->> 'signup_opens_at', '')::timestamptz, nullif(p ->> 'signup_closes_at', '')::timestamptz,
            coalesce(nullif(p ->> 'cancel_cutoff_h', '')::int, 0), nullif(p ->> 'per_member_min', '')::int, nullif(p ->> 'per_member_max', '')::int,
            evx_questions(p -> 'questions'), nullif(p ->> 'late_after_min', '')::int, coalesce((p ->> 'is_template')::boolean, false), auth.uid())
    returning * into s;
    perform evx_log_about(null, null, s.id, 'schedule_created', null, jsonb_build_object('title', s.title));
  else
    update ev_schedules set
      title = case when p ? 'title' then trim(coalesce(p ->> 'title', '')) else title end,
      notes = case when p ? 'notes' then coalesce(p ->> 'notes', '') else notes end,
      category_id = case when p ? 'category_id' then nullif(p ->> 'category_id', '')::uuid else category_id end,
      location = case when p ? 'location' then trim(coalesce(p ->> 'location', '')) else location end,
      host_id = case when p ? 'host_id' then coalesce(nullif(p ->> 'host_id', '')::uuid, host_id) else host_id end,
      cohosts = coalesce(v_cohosts, cohosts),
      invite = coalesce(v_invite, invite),
      event_id = case when p ? 'event_id' then nullif(p ->> 'event_id', '')::uuid else event_id end,
      mode = coalesce(nullif(p ->> 'mode', ''), mode),
      approve_signups = coalesce((p ->> 'approve_signups')::boolean, approve_signups),
      confirm_assignments = coalesce((p ->> 'confirm_assignments')::boolean, confirm_assignments),
      waitlist = coalesce((p ->> 'waitlist')::boolean, waitlist),
      allow_swaps = coalesce((p ->> 'allow_swaps')::boolean, allow_swaps),
      no_double_booking = coalesce((p ->> 'no_double_booking')::boolean, no_double_booking),
      signup_opens_at = case when p ? 'signup_opens_at' then nullif(p ->> 'signup_opens_at', '')::timestamptz else signup_opens_at end,
      signup_closes_at = case when p ? 'signup_closes_at' then nullif(p ->> 'signup_closes_at', '')::timestamptz else signup_closes_at end,
      cancel_cutoff_h = coalesce(nullif(p ->> 'cancel_cutoff_h', '')::int, cancel_cutoff_h),
      per_member_min = case when p ? 'per_member_min' then nullif(p ->> 'per_member_min', '')::int else per_member_min end,
      per_member_max = case when p ? 'per_member_max' then nullif(p ->> 'per_member_max', '')::int else per_member_max end,
      questions = case when p ? 'questions' then evx_questions(p -> 'questions') else questions end,
      late_after_min = case when p ? 'late_after_min' then nullif(p ->> 'late_after_min', '')::int else late_after_min end,
      is_template = coalesce((p ->> 'is_template')::boolean, is_template),
      updated_at = now()
    where id = p_id returning * into s;
    -- The shifts follow the schedule's name, organizers, sign-in questions and late rule.
    update ev_events set title = left(s.title || case when shift_label <> '' then ' · ' || shift_label else '' end, 120),
      host_id = s.host_id, cohosts = s.cohosts, category_id = s.category_id, questions = s.questions, late_after_min = s.late_after_min, updated_at = now()
    where schedule_id = s.id and kind = 'shift';
    perform evx_log_about(null, null, s.id, 'schedule_edited', null, jsonb_build_object('title', s.title));
  end if;
  if s.host_id is not null and not is_member(s.host_id) then raise exception 'The organizer must be a team member.'; end if;
  v_new := evx_sync_schedule_invitees(s.id);
  if s.status = 'published' and coalesce((p ->> 'notify')::boolean, false) then
    perform evx_notify(v_new, 'Shifts: ' || s.title, coalesce(my_display_name(), 'Someone') || ' added you to ' || s.title || '.', 'events/#/events/s/' || s.id);
  end if;
  return to_jsonb(s);
end;
$$;

/** Publish (people asked can see it and sign up), close (no more sign-ups) or back to draft. */
create or replace function public.ev_publish_schedule(p_schedule uuid, p_status text, p_notify boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  s ev_schedules;
  v_was text;
  v_people uuid[];
begin
  s := evx_require_runs_schedule(p_schedule);
  v_was := s.status;
  if p_status not in ('draft', 'published', 'closed') then raise exception 'Choose draft, published or closed.'; end if;
  if s.is_template and p_status = 'published' then raise exception 'A template can''t be published. Use it to make a schedule.'; end if;
  if p_status = 'draft' and exists (select 1 from ev_commitments where schedule_id = p_schedule and status in ('requested', 'pending', 'confirmed', 'waitlisted')) then
    raise exception 'People are already on shifts, so it can''t go back to a draft. Close sign-up instead.';
  end if;
  update ev_schedules set status = p_status, updated_at = now() where id = p_schedule returning * into s;
  perform evx_sync_schedule_invitees(p_schedule);
  perform evx_log_about(null, null, p_schedule, 'schedule_' || p_status);
  if p_status = 'published' and v_was = 'draft' and p_notify then
    select coalesce(array_agg(user_id), '{}') into v_people from ev_schedule_invitees where schedule_id = p_schedule;
    perform evx_notify(v_people, 'Shifts: ' || s.title,
      case when s.mode = 'self' then coalesce(my_display_name(), 'Someone') || ' posted shifts for ' || s.title || '. Pick the ones you can do'
             || case when s.signup_closes_at is not null then ' by ' || evx_when(s.signup_closes_at, s.tz) else '' end || '.'
           else coalesce(my_display_name(), 'Someone') || ' posted the schedule for ' || s.title || '.' end,
      'events/#/events/s/' || s.id);
  end if;
  return to_jsonb(s);
end;
$$;

/** Delete a schedule (only while nobody has checked in to any of its shifts). */
create or replace function public.ev_delete_schedule(p_schedule uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform evx_require_runs_schedule(p_schedule);
  if exists (select 1 from ev_attendance a join ev_events e on e.id = a.event_id where e.schedule_id = p_schedule) then
    raise exception 'People have checked in to its shifts. Close it instead, so their attendance is kept.';
  end if;
  delete from ev_events where schedule_id = p_schedule;
  delete from ev_schedules where id = p_schedule;
end;
$$;

-- ---- shifts and roles -------------------------------------------------------------------------------------
/** Set a shift's roles. p_roles: [{ id?, name, min, max, eligible }]. p_replace: drop roles not listed (only if nobody has them). */
create or replace function public.evx_apply_roles(p_event uuid, p_roles jsonb, p_replace boolean)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r jsonb;
  v_ids uuid[] := '{}';
  v_id uuid;
  v_n int := 0;
  v_held int;
begin
  if jsonb_typeof(p_roles) <> 'array' or jsonb_array_length(p_roles) = 0 then raise exception 'A shift needs at least one role (e.g. "Anyone").'; end if;
  for r in select * from jsonb_array_elements(p_roles) loop
    v_n := v_n + 1;
    if length(trim(coalesce(r ->> 'name', ''))) = 0 then raise exception 'Give every role a name.'; end if;
    select id into v_id from ev_shift_roles where event_id = p_event
      and (id::text = coalesce(r ->> 'id', '') or lower(trim(name)) = lower(trim(r ->> 'name'))) order by (id::text = coalesce(r ->> 'id', '')) desc limit 1;
    if v_id is null then
      insert into ev_shift_roles (event_id, name, min_people, max_people, eligible, sort)
      values (p_event, trim(r ->> 'name'), coalesce(nullif(r ->> 'min', '')::int, 0), nullif(r ->> 'max', '')::int, evx_clean_invite(r -> 'eligible', true), v_n)
      returning id into v_id;
    else
      select count(*) into v_held from ev_commitments where role_id = v_id and status in ('requested', 'pending', 'confirmed');
      if nullif(r ->> 'max', '')::int < v_held then
        raise exception '% people already have the % role on a shift, so its most can''t be %.', v_held, trim(r ->> 'name'), r ->> 'max';
      end if;
      update ev_shift_roles set name = trim(r ->> 'name'), min_people = coalesce(nullif(r ->> 'min', '')::int, 0), max_people = nullif(r ->> 'max', '')::int,
        eligible = evx_clean_invite(r -> 'eligible', true), sort = v_n where id = v_id;
    end if;
    v_ids := v_ids || v_id;
  end loop;
  if p_replace then
    if exists (select 1 from ev_commitments c join ev_shift_roles x on x.id = c.role_id
               where x.event_id = p_event and x.id <> all(v_ids) and c.status in ('proposed', 'requested', 'pending', 'confirmed', 'waitlisted')) then
      raise exception 'Someone is on a role you took off. Move or remove them first.';
    end if;
    delete from ev_shift_roles where event_id = p_event and id <> all(v_ids);
  end if;
end;
$$;

/** Tell the people on a shift it changed, and (if it moved) ask them to confirm again. */
create or replace function public.evx_shift_changed(p_event uuid, p_moved boolean, p_cancelled boolean, p_why text default '')
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  e ev_events;
  s ev_schedules;
  v_people uuid[];
begin
  select * into e from ev_events where id = p_event;
  select * into s from ev_schedules where id = e.schedule_id;
  select coalesce(array_agg(distinct user_id), '{}') into v_people from ev_commitments
  where event_id = p_event and status in ('requested', 'pending', 'confirmed', 'waitlisted');
  if p_cancelled then
    update ev_commitments set status = 'cancelled', cancelled_at = now(), updated_at = now(), cancel_reason = 'The shift was cancelled'
    where event_id = p_event and status in ('proposed', 'requested', 'pending', 'confirmed', 'waitlisted');
    perform evx_notify(v_people, 'Shift cancelled: ' || e.title, 'Your shift ' || e.title || ' on ' || evx_when(e.starts_at, s.tz)
      || ' was cancelled' || case when coalesce(p_why, '') <> '' then ': ' || p_why else '.' end, 'events/#/events');
  elsif p_moved then
    update ev_commitments set status = 'pending', confirmed_at = null, updated_at = now()
    where event_id = p_event and status = 'confirmed';
    perform evx_notify(v_people, 'Shift moved: ' || e.title, 'Your shift ' || e.title || ' is now ' || evx_when(e.starts_at, s.tz)
      || '. Confirm you can still make it.', 'events/#/events');
  end if;
  perform evx_sync_invitees(p_event);
end;
$$;

/**
 * Add (p_id null) or change one shift. p: schedule_id, starts_at, ends_at, label, location, notes, roles (new shifts), cancelled.
 * Changing a repeating shift's time or label makes it its own (the series won't change it again).
 */
create or replace function public.ev_save_shift(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o ev_events;
  v ev_events;
  s ev_schedules;
  v_moved boolean := false;
begin
  p := coalesce(p, '{}');
  if p_id is null then
    s := evx_require_runs_schedule(nullif(p ->> 'schedule_id', '')::uuid);
    insert into ev_events (kind, schedule_id, title, shift_label, category_id, starts_at, ends_at, location, notes, invite, ask_rsvp,
                           allow_walkins, questions, late_after_min, host_id, cohosts, created_by)
    values ('shift', s.id, left(s.title || case when trim(coalesce(p ->> 'label', '')) <> '' then ' · ' || trim(p ->> 'label') else '' end, 120),
            trim(coalesce(p ->> 'label', '')), s.category_id, (p ->> 'starts_at')::timestamptz, (p ->> 'ends_at')::timestamptz,
            coalesce(nullif(trim(p ->> 'location'), ''), s.location), coalesce(p ->> 'notes', ''), '{}', false, true, s.questions, s.late_after_min,
            s.host_id, s.cohosts, auth.uid())
    returning * into v;
    insert into ev_secrets (event_id) values (v.id);
    perform evx_apply_roles(v.id, coalesce(p -> 'roles', '[{"name": "Anyone", "min": 1, "max": null}]'), true);
    perform evx_log_about(v.id, null, s.id, 'shift_added', null, jsonb_build_object('title', v.title, 'starts_at', v.starts_at));
  else
    select * into o from ev_events where id = p_id and kind = 'shift';
    if o.id is null then raise exception 'That shift doesn''t exist.' using errcode = 'P0002'; end if;
    s := evx_require_runs_schedule(o.schedule_id);
    update ev_events set
      starts_at = case when p ? 'starts_at' then (p ->> 'starts_at')::timestamptz else starts_at end,
      ends_at = case when p ? 'ends_at' then (p ->> 'ends_at')::timestamptz else ends_at end,
      shift_label = case when p ? 'label' then trim(coalesce(p ->> 'label', '')) else shift_label end,
      location = case when p ? 'location' then trim(coalesce(p ->> 'location', '')) else location end,
      notes = case when p ? 'notes' then coalesce(p ->> 'notes', '') else notes end,
      cancelled_at = case when p ? 'cancelled' then case when (p ->> 'cancelled')::boolean then coalesce(cancelled_at, now()) end else cancelled_at end,
      cancel_note = case when p ? 'cancel_note' then left(coalesce(p ->> 'cancel_note', ''), 500) else cancel_note end,
      checkin_open = case when (p ->> 'cancelled')::boolean then false else checkin_open end,
      updated_at = now()
    where id = p_id returning * into v;
    v_moved := v.starts_at is distinct from o.starts_at or v.ends_at is distinct from o.ends_at;
    update ev_events set title = left(s.title || case when shift_label <> '' then ' · ' || shift_label else '' end, 120),
      detached = detached or (series_id is not null and (v_moved or shift_label is distinct from o.shift_label))
    where id = p_id returning * into v;
    perform evx_log_about(p_id, null, s.id, case when v.cancelled_at is not null and o.cancelled_at is null then 'shift_cancelled'
      when v.cancelled_at is null and o.cancelled_at is not null then 'shift_uncancelled' else 'shift_edited' end, null,
      jsonb_build_object('title', v.title, 'starts_at', v.starts_at, 'was', o.starts_at));
    if v.cancelled_at is not null and o.cancelled_at is null then perform evx_shift_changed(p_id, false, true, v.cancel_note);
    elsif v_moved then perform evx_shift_changed(p_id, true, false);
    end if;
  end if;
  if v.ends_at is null or v.ends_at <= v.starts_at then raise exception 'A shift needs an end after its start.'; end if;
  return to_jsonb(v);
end;
$$;

create or replace function public.ev_save_roles(p_event uuid, p_roles jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare e ev_events;
begin
  select * into e from ev_events where id = p_event and kind = 'shift';
  if e.id is null then raise exception 'That shift doesn''t exist.' using errcode = 'P0002'; end if;
  perform evx_require_runs_schedule(e.schedule_id);
  perform evx_apply_roles(p_event, p_roles, true);
  perform evx_log_about(p_event, null, e.schedule_id, 'roles_changed');
  -- More room: the waitlist moves up.
  perform evx_promote(id) from ev_shift_roles where event_id = p_event;
  return coalesce((select jsonb_agg(to_jsonb(r) order by r.sort) from ev_shift_roles r where r.event_id = p_event), '[]');
end;
$$;

/** Delete a shift nobody is on (a repeating one is skipped from then on); otherwise cancel it. */
create or replace function public.ev_delete_shift(p_event uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare e ev_events;
begin
  select * into e from ev_events where id = p_event and kind = 'shift';
  if e.id is null then raise exception 'That shift doesn''t exist.' using errcode = 'P0002'; end if;
  perform evx_require_runs_schedule(e.schedule_id);
  if exists (select 1 from ev_commitments where event_id = p_event and status in ('requested', 'pending', 'confirmed', 'waitlisted'))
     or exists (select 1 from ev_attendance where event_id = p_event) then
    raise exception 'People are on this shift. Cancel it instead, so they''re told.';
  end if;
  if e.series_id is not null then
    update ev_series set skip_dates = array(select distinct unnest(skip_dates || e.series_date) order by 1), updated_at = now() where id = e.series_id;
  end if;
  perform evx_log_about(null, null, e.schedule_id, 'shift_deleted', null, jsonb_build_object('title', e.title, 'starts_at', e.starts_at));
  delete from ev_events where id = p_event;
end;
$$;

-- ---- repeating shifts -----------------------------------------------------------------------------------
/** The dates a rule makes (without skips), at most 400. */
create or replace function public.evx_rule_dates(p_rule jsonb)
returns setof date language plpgsql immutable set search_path = public, pg_temp
as $$
declare
  v_from date := (p_rule ->> 'from')::date;
  v_until date := coalesce(nullif(p_rule ->> 'until', '')::date, (p_rule ->> 'from')::date);
  v_freq text := coalesce(p_rule ->> 'freq', 'once');
  v_every int := greatest(1, least(4, coalesce(nullif(p_rule ->> 'every', '')::int, 1)));
  v_days int[];
  v_week0 date;
  d date;
  n int := 0;
begin
  if v_from is null then return; end if;
  if v_freq = 'once' then return next v_from; return; end if;
  select coalesce(array_agg(x::int), '{}') into v_days from jsonb_array_elements_text(case when jsonb_typeof(p_rule -> 'days') = 'array' then p_rule -> 'days' else '[]' end) x;
  v_week0 := v_from - extract(dow from v_from)::int;
  d := v_from;
  while d <= v_until and n < 400 loop
    if (v_freq = 'daily' and (d - v_from) % v_every = 0)
       or (v_freq = 'weekly' and extract(dow from d)::int = any(v_days) and ((d - v_week0) / 7) % v_every = 0) then
      n := n + 1;
      return next d;
    end if;
    d := d + 1;
  end loop;
end;
$$;

/**
 * Make (or bring up to date) a series' shifts from p_from on (null: all of them). Shifts edited on their own
 * (detached), cancelled ones and ones that already started are left alone. A shift the rule no longer makes is
 * deleted, or cancelled (people told) if someone is on it. Returns how many shifts were added.
 */
create or replace function public.evx_generate_series(p_series uuid, p_from date default null)
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r ev_series;
  s ev_schedules;
  v_start time;
  v_len int;
  v_split int;
  v_slots int;
  d date;
  k int;
  v_at timestamptz;
  v_end timestamptz;
  e ev_events;
  v_added int := 0;
  v_keep uuid[] := '{}';
  v_title text;
  v_count int := 0;
begin
  select * into r from ev_series where id = p_series;
  select * into s from ev_schedules where id = r.schedule_id;
  v_start := coalesce(nullif(r.rule ->> 'start', ''), '18:00')::time;
  v_len := coalesce(nullif(r.rule ->> 'length_min', '')::int, 180);
  v_split := nullif(r.rule ->> 'split_min', '')::int;
  if v_len < 15 or v_len > 1440 then raise exception 'A shift lasts between 15 minutes and 24 hours.'; end if;
  if v_split is not null and (v_split < 15 or v_split > v_len) then raise exception 'Split into pieces of at least 15 minutes and at most the whole time.'; end if;
  v_slots := case when v_split is null then 1 else v_len / v_split end;
  v_title := left(s.title || case when r.label <> '' then ' · ' || r.label else '' end, 120);
  select count(*) into v_count from evx_rule_dates(r.rule) x where x <> all(r.skip_dates);
  if v_count * v_slots > 200 then
    raise exception 'That makes % shifts; one repeat can make at most 200. Shorten the dates or make two.', v_count * v_slots;
  end if;

  for d in select x from evx_rule_dates(r.rule) x where x <> all(r.skip_dates) loop
    for k in 0 .. v_slots - 1 loop
      v_at := ((d + v_start)::timestamp + make_interval(mins => k * coalesce(v_split, 0))) at time zone s.tz;
      v_end := v_at + make_interval(mins => coalesce(v_split, v_len));
      select * into e from ev_events where series_id = p_series and series_date = d and series_slot = k;
      if e.id is not null then
        v_keep := v_keep || e.id;
        if (p_from is null or d >= p_from) and not e.detached and e.cancelled_at is null and e.starts_at > now()
           and (e.starts_at <> v_at or e.ends_at <> v_end or e.shift_label <> r.label or e.location <> coalesce(nullif(r.location, ''), s.location)) then
          update ev_events set starts_at = v_at, ends_at = v_end, shift_label = r.label, title = v_title,
            location = coalesce(nullif(r.location, ''), s.location), updated_at = now() where id = e.id;
          if e.starts_at <> v_at or e.ends_at <> v_end then perform evx_shift_changed(e.id, true, false); end if;
        end if;
        if (p_from is null or d >= p_from) and not e.detached and e.starts_at > now() then
          perform evx_apply_roles(e.id, r.roles, not exists (select 1 from ev_commitments c where c.event_id = e.id
            and c.status in ('proposed', 'requested', 'pending', 'confirmed', 'waitlisted')));
        end if;
      elsif v_end > now() and (p_from is null or d >= p_from) then
        insert into ev_events (kind, schedule_id, series_id, series_date, series_slot, title, shift_label, category_id, starts_at, ends_at,
                               location, invite, ask_rsvp, allow_walkins, questions, late_after_min, host_id, cohosts, created_by)
        values ('shift', s.id, p_series, d, k, v_title, r.label, s.category_id, v_at, v_end, coalesce(nullif(r.location, ''), s.location),
                '{}', false, true, s.questions, s.late_after_min, s.host_id, s.cohosts, auth.uid())
        returning * into e;
        insert into ev_secrets (event_id) values (e.id);
        perform evx_apply_roles(e.id, r.roles, true);
        v_keep := v_keep || e.id;
        v_added := v_added + 1;
      end if;
    end loop;
  end loop;

  -- What the rule no longer makes (from p_from on, still to come, not edited on its own).
  for e in select * from ev_events where series_id = p_series and id <> all(v_keep) and not detached and starts_at > now()
             and (p_from is null or series_date >= p_from) loop
    if exists (select 1 from ev_commitments where event_id = e.id and status in ('requested', 'pending', 'confirmed', 'waitlisted')) then
      if e.cancelled_at is null then
        update ev_events set cancelled_at = now(), cancel_note = 'Taken off the schedule', checkin_open = false, updated_at = now() where id = e.id;
        perform evx_shift_changed(e.id, false, true, 'it was taken off the schedule');
      end if;
    else
      delete from ev_events where id = e.id;
    end if;
  end loop;
  return v_added;
end;
$$;

/**
 * Add (p_id null) or change a repeating set of shifts. p: schedule_id, rule, roles, label, location, skip_dates.
 * p_from (a date): change only shifts from that date on: the series is split there, earlier shifts keep the old rule.
 * Returns { series, added }.
 */
create or replace function public.ev_save_series(p_id uuid, p jsonb, p_from date default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r ev_series;
  o ev_series;
  s ev_schedules;
  v_rule jsonb;
  v_added int;
begin
  p := coalesce(p, '{}');
  if p_id is null then
    s := evx_require_runs_schedule(nullif(p ->> 'schedule_id', '')::uuid);
  else
    select * into o from ev_series where id = p_id;
    if o.id is null then raise exception 'That repeat doesn''t exist.' using errcode = 'P0002'; end if;
    s := evx_require_runs_schedule(o.schedule_id);
  end if;
  v_rule := coalesce(p -> 'rule', o.rule);
  if v_rule is null or jsonb_typeof(v_rule) <> 'object' or nullif(v_rule ->> 'from', '') is null then raise exception 'Choose the first day.'; end if;
  if coalesce(v_rule ->> 'freq', 'once') not in ('once', 'daily', 'weekly') then raise exception 'Repeat once, daily or weekly.'; end if;
  if v_rule ->> 'freq' = 'weekly' and coalesce(jsonb_array_length(case when jsonb_typeof(v_rule -> 'days') = 'array' then v_rule -> 'days' end), 0) = 0 then
    raise exception 'Pick the weekdays it repeats on.';
  end if;
  if coalesce(v_rule ->> 'freq', 'once') <> 'once' and (nullif(v_rule ->> 'until', '') is null or (v_rule ->> 'until')::date < (v_rule ->> 'from')::date) then
    raise exception 'Choose the last day (on or after the first).';
  end if;
  if (v_rule ->> 'until')::date > (v_rule ->> 'from')::date + 275 then raise exception 'A repeat can run for at most 9 months.'; end if;

  if p_id is not null and p_from is not null and p_from > (o.rule ->> 'from')::date then
    -- This and later: end the old series the day before, and move the later shifts to a new one.
    update ev_series set rule = jsonb_set(rule, '{until}', to_jsonb((p_from - 1)::text)), updated_at = now() where id = p_id;
    insert into ev_series (schedule_id, rule, skip_dates, roles, label, location)
    values (o.schedule_id, jsonb_set(v_rule, '{from}', to_jsonb(greatest(p_from, (v_rule ->> 'from')::date)::text)),
            array(select x from unnest(o.skip_dates) x where x >= p_from),
            coalesce(p -> 'roles', o.roles), coalesce(p ->> 'label', o.label), coalesce(p ->> 'location', o.location))
    returning * into r;
    update ev_events set series_id = r.id where series_id = p_id and series_date >= p_from;
    perform evx_generate_series(p_id, null);
  elsif p_id is null then
    insert into ev_series (schedule_id, rule, roles, label, location, skip_dates)
    values (s.id, v_rule, coalesce(p -> 'roles', '[{"name": "Anyone", "min": 1, "max": null}]'),
            trim(coalesce(p ->> 'label', '')), trim(coalesce(p ->> 'location', '')),
            array(select distinct x::date from jsonb_array_elements_text(case when jsonb_typeof(p -> 'skip_dates') = 'array' then p -> 'skip_dates' else '[]' end) x order by 1))
    returning * into r;
  else
    update ev_series set rule = v_rule, roles = coalesce(p -> 'roles', roles), label = coalesce(trim(p ->> 'label'), label),
      location = coalesce(trim(p ->> 'location'), location),
      skip_dates = case when p ? 'skip_dates' then array(select distinct x::date from jsonb_array_elements_text(p -> 'skip_dates') x order by 1) else skip_dates end,
      updated_at = now()
    where id = p_id returning * into r;
  end if;
  if jsonb_typeof(r.roles) <> 'array' or jsonb_array_length(r.roles) = 0 then raise exception 'A shift needs at least one role (e.g. "Anyone").'; end if;
  v_added := evx_generate_series(r.id, null);
  perform evx_log_about(null, null, s.id, case when p_id is null then 'series_added' else 'series_edited' end, null,
    jsonb_build_object('rule', r.rule, 'added', v_added, 'from', p_from));
  return jsonb_build_object('series', to_jsonb(r), 'added', v_added);
end;
$$;

/** Remove a repeat: its shifts still to come that nobody is on are deleted; the rest are cancelled (people told). */
create or replace function public.ev_delete_series(p_series uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r ev_series;
  e ev_events;
begin
  select * into r from ev_series where id = p_series;
  if r.id is null then raise exception 'That repeat doesn''t exist.' using errcode = 'P0002'; end if;
  perform evx_require_runs_schedule(r.schedule_id);
  for e in select * from ev_events where series_id = p_series and starts_at > now() loop
    if exists (select 1 from ev_commitments where event_id = e.id and status in ('requested', 'pending', 'confirmed', 'waitlisted')) then
      if e.cancelled_at is null then
        update ev_events set cancelled_at = now(), cancel_note = 'Taken off the schedule', checkin_open = false, updated_at = now() where id = e.id;
        perform evx_shift_changed(e.id, false, true, 'it was taken off the schedule');
      end if;
    else
      delete from ev_events where id = e.id;
    end if;
  end loop;
  perform evx_log_about(null, null, r.schedule_id, 'series_deleted', null, jsonb_build_object('rule', r.rule));
  delete from ev_series where id = p_series;
end;
$$;

-- ---- commitments --------------------------------------------------------------------------------------
/** Other things this person is on at that time: shifts (any schedule) and events they said they're going to. */
create or replace function public.evx_conflicts(p_user uuid, p_start timestamptz, p_end timestamptz, p_except uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('event_id', x.id, 'title', x.title, 'starts_at', x.starts_at, 'ends_at', x.ends_at, 'kind', x.kind) order by x.starts_at), '[]')
  from (
    select e.id, e.title, e.starts_at, coalesce(e.ends_at, e.starts_at + interval '1 hour') as ends_at, e.kind
    from ev_events e
    where e.id <> coalesce(p_except, '00000000-0000-0000-0000-000000000000'::uuid) and e.cancelled_at is null
      and e.starts_at < p_end and coalesce(e.ends_at, e.starts_at + interval '1 hour') > p_start
      and (exists (select 1 from ev_commitments c where c.event_id = e.id and c.user_id = p_user and c.status in ('requested', 'pending', 'confirmed'))
           or exists (select 1 from ev_rsvps r where r.event_id = e.id and r.user_id = p_user and r.answer = 'yes'))) x;
$$;

/** Fill a role's free places from its waitlist (oldest first). The role's row must be locked by the caller or here. */
create or replace function public.evx_promote(p_role uuid)
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r ev_shift_roles;
  e ev_events;
  s ev_schedules;
  c ev_commitments;
  v_held int;
  n int := 0;
begin
  select * into r from ev_shift_roles where id = p_role for update;
  if r.id is null then return 0; end if;
  select * into e from ev_events where id = r.event_id;
  if e.cancelled_at is not null or e.starts_at < now() then return 0; end if;
  select * into s from ev_schedules where id = e.schedule_id;
  loop
    select count(*) into v_held from ev_commitments where role_id = p_role and status in ('requested', 'pending', 'confirmed');
    exit when r.max_people is not null and v_held >= r.max_people;
    select * into c from ev_commitments where role_id = p_role and status = 'waitlisted' order by waitlist_pos, created_at limit 1;
    exit when c.id is null;
    update ev_commitments set status = 'confirmed', source = 'waitlist', confirmed_at = now(), waitlist_pos = null, updated_at = now() where id = c.id;
    perform evx_log_about(e.id, null, s.id, 'waitlist_promoted', c.user_id, jsonb_build_object('role', r.name));
    perform evx_notify(array[c.user_id], 'You''re in: ' || e.title, 'A place opened on ' || e.title || ' (' || r.name || ') on '
      || evx_when(e.starts_at, s.tz) || ', and you were next on the waitlist, so it''s yours. Can''t make it any more? Cancel it in Events.',
      'events/#/events');
    n := n + 1;
    c := null;
  end loop;
  if n > 0 then perform evx_sync_invitees(e.id); end if;
  return n;
end;
$$;

/** The checks for putting someone on a role: the shift, the schedule, eligibility, already on it, limits, double-booking. */
create or replace function public.evx_check_place(p_role ev_shift_roles, p_user uuid, p_for_self boolean)
returns void language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  e ev_events;
  s ev_schedules;
  v_mine int;
begin
  select * into e from ev_events where id = p_role.event_id;
  select * into s from ev_schedules where id = e.schedule_id;
  if e.cancelled_at is not null then raise exception 'This shift was cancelled.'; end if;
  if e.starts_at < now() then raise exception 'This shift has already started.'; end if;
  if not is_member(p_user) then raise exception 'Only team members can be on shifts.'; end if;
  if p_for_self and not exists (select 1 from ev_schedule_invitees where schedule_id = s.id and user_id = p_user) then
    raise exception 'You aren''t asked on this schedule.' using errcode = '42501';
  end if;
  if exists (select 1 from ev_commitments where event_id = e.id and user_id = p_user and status in ('requested', 'pending', 'confirmed', 'waitlisted')) then
    raise exception '% already on this shift.', case when p_for_self then 'You''re' else coalesce((select full_name from profiles where id = p_user), 'They') || ' is' end
      using errcode = 'OS412';
  end if;
  if not evx_eligible(p_role.eligible, p_user) then
    raise exception '% can''t take the % role (it''s limited to certain people).', case when p_for_self then 'You' else coalesce((select full_name from profiles where id = p_user), 'They') end, p_role.name;
  end if;
  if s.per_member_max is not null then
    select count(*) into v_mine from ev_commitments where schedule_id = s.id and user_id = p_user and status in ('requested', 'pending', 'confirmed');
    if v_mine >= s.per_member_max then
      raise exception '% already % % shift%, the most on this schedule.', case when p_for_self then 'You' else coalesce((select full_name from profiles where id = p_user), 'They') end,
        case when p_for_self then 'have' else 'has' end, v_mine, case when v_mine = 1 then '' else 's' end;
    end if;
  end if;
  if s.no_double_booking and exists (select 1 from ev_commitments c join ev_events x on x.id = c.event_id
      where c.schedule_id = s.id and c.user_id = p_user and c.status in ('requested', 'pending', 'confirmed') and x.cancelled_at is null
        and x.starts_at < e.ends_at and x.ends_at > e.starts_at) then
    raise exception '% already on a shift at that time on this schedule.', case when p_for_self then 'You''re' else coalesce((select full_name from profiles where id = p_user), 'They') || ' is' end;
  end if;
end;
$$;

/** Sign myself up for a role. Full: the waitlist (if the schedule has one). Returns { commitment, conflicts }. */
create or replace function public.ev_sign_up(p_role uuid, p_note text default '')
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r ev_shift_roles;
  e ev_events;
  s ev_schedules;
  c ev_commitments;
  v_held int;
begin
  perform evx_require_member();
  -- The lock: one sign-up per role at a time, so two people can't both take the last place.
  select * into r from ev_shift_roles where id = p_role for update;
  if r.id is null or not ev_sees(r.event_id) then raise exception 'That shift doesn''t exist, or you aren''t asked.' using errcode = 'P0002'; end if;
  select * into e from ev_events where id = r.event_id;
  select * into s from ev_schedules where id = e.schedule_id;
  if s.status <> 'published' then raise exception 'Sign-up for % is closed.', s.title; end if;
  if s.mode <> 'self' then raise exception 'The organizers give out these shifts. Ask them if you''d like one.'; end if;
  if s.signup_opens_at is not null and now() < s.signup_opens_at then raise exception 'Sign-up opens %.', evx_when(s.signup_opens_at, s.tz); end if;
  if s.signup_closes_at is not null and now() > s.signup_closes_at then raise exception 'Sign-up closed %. Ask the organizers.', evx_when(s.signup_closes_at, s.tz); end if;
  perform evx_check_place(r, auth.uid(), true);
  select count(*) into v_held from ev_commitments where role_id = p_role and status in ('requested', 'pending', 'confirmed');
  if r.max_people is null or v_held < r.max_people then
    insert into ev_commitments (schedule_id, event_id, role_id, user_id, status, source, note, by_id, by_name, confirmed_at)
    values (s.id, e.id, r.id, auth.uid(), case when s.approve_signups then 'requested' else 'confirmed' end, 'signup',
            left(trim(coalesce(p_note, '')), 500), auth.uid(), coalesce(my_display_name(), ''), case when not s.approve_signups then now() end)
    returning * into c;
  elsif s.waitlist then
    insert into ev_commitments (schedule_id, event_id, role_id, user_id, status, source, waitlist_pos, note, by_id, by_name)
    values (s.id, e.id, r.id, auth.uid(), 'waitlisted', 'signup',
            coalesce((select max(waitlist_pos) from ev_commitments where role_id = p_role and status = 'waitlisted'), 0) + 1,
            left(trim(coalesce(p_note, '')), 500), auth.uid(), coalesce(my_display_name(), ''))
    returning * into c;
  else
    raise exception 'The % role on this shift is full.', r.name;
  end if;
  perform evx_sync_invitees(e.id);
  perform evx_log_about(e.id, null, s.id, 'signed_up', auth.uid(), jsonb_build_object('role', r.name, 'status', c.status));
  if c.status = 'requested' then
    perform evx_notify(array_remove(s.cohosts || s.host_id, null), 'Sign-up to approve: ' || e.title,
      coalesce(my_display_name(), 'Someone') || ' signed up for ' || e.title || ' (' || r.name || ') on ' || evx_when(e.starts_at, s.tz) || '.',
      'events/#/events/s/' || s.id);
  end if;
  return jsonb_build_object('commitment', to_jsonb(c), 'conflicts', evx_conflicts(auth.uid(), e.starts_at, e.ends_at, e.id));
end;
$$;

/** Cancel: my own (before the schedule's cut-off), or anyone's (organizers). A proposed one is just removed. The waitlist moves up. */
create or replace function public.ev_cancel_commitment(p_id uuid, p_reason text default '')
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c ev_commitments;
  e ev_events;
  s ev_schedules;
  v_runs boolean;
begin
  perform evx_require_member();
  select * into c from ev_commitments where id = p_id;
  if c.id is null then raise exception 'That sign-up doesn''t exist.' using errcode = 'P0002'; end if;
  v_runs := ev_runs_schedule(c.schedule_id);
  if c.user_id <> auth.uid() and not v_runs then raise exception 'Only the person or the organizers can cancel that.' using errcode = '42501'; end if;
  if c.status not in ('proposed', 'requested', 'pending', 'confirmed', 'waitlisted') then raise exception 'That''s already cancelled.'; end if;
  perform 1 from ev_shift_roles where id = c.role_id for update;
  select * into e from ev_events where id = c.event_id;
  select * into s from ev_schedules where id = c.schedule_id;
  if not v_runs and c.status in ('confirmed', 'pending') and s.cancel_cutoff_h > 0 and now() > e.starts_at - make_interval(hours => s.cancel_cutoff_h) then
    raise exception 'It''s less than % hours before the shift, so ask the organizers to take you off (or give it to someone).', s.cancel_cutoff_h;
  end if;
  if c.status = 'proposed' then
    delete from ev_commitments where id = p_id;
    return null;
  end if;
  update ev_commitments set status = case when c.user_id = auth.uid() and c.status = 'pending' then 'declined' else 'cancelled' end,
    cancelled_at = now(), updated_at = now(), waitlist_pos = null,
    cancel_reason = left(coalesce(nullif(trim(p_reason), ''), case when c.user_id = auth.uid() then '' else 'Taken off by ' || coalesce(my_display_name(), 'an organizer') end), 500)
  where id = p_id returning * into c;
  update ev_swaps set status = 'withdrawn', decided_at = now() where commitment_id = p_id and status = 'offered';
  perform evx_log_about(e.id, null, s.id, case when c.user_id = auth.uid() then 'cancelled_own' else 'removed' end, c.user_id,
    jsonb_build_object('note', c.cancel_reason));
  if c.user_id <> auth.uid() then
    perform evx_notify(array[c.user_id], 'Taken off a shift: ' || e.title, 'You were taken off ' || e.title || ' on ' || evx_when(e.starts_at, s.tz)
      || case when trim(coalesce(p_reason, '')) <> '' then ': ' || trim(p_reason) else '.' end, 'events/#/events');
  end if;
  perform evx_promote(c.role_id);
  perform evx_sync_invitees(e.id);
  return to_jsonb(c);
end;
$$;

/**
 * Organizers put someone on a role. p_proposed: a suggestion only organizers see (publish it later). Otherwise
 * the person confirms (if the schedule asks for that) or is on it straight away. Returns { commitment, conflicts }.
 */
create or replace function public.ev_assign(p_role uuid, p_user uuid, p_proposed boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r ev_shift_roles;
  e ev_events;
  s ev_schedules;
  c ev_commitments;
  o ev_commitments;
  v_held int;
  v_status text;
begin
  perform evx_require_member();
  select * into r from ev_shift_roles where id = p_role for update;
  if r.id is null then raise exception 'That role doesn''t exist.' using errcode = 'P0002'; end if;
  select * into e from ev_events where id = r.event_id;
  s := evx_require_runs_schedule(e.schedule_id);
  -- A proposal for this person on this shift becomes the real thing.
  select * into o from ev_commitments where event_id = e.id and user_id = p_user and status = 'proposed';
  if o.id is not null then delete from ev_commitments where id = o.id; end if;
  -- On this shift's waitlist: assigning takes them off it.
  if not p_proposed then
    update ev_commitments set status = 'cancelled', cancelled_at = now(), updated_at = now(), waitlist_pos = null, cancel_reason = 'Assigned instead'
    where event_id = e.id and user_id = p_user and status = 'waitlisted';
  end if;
  perform evx_check_place(r, p_user, false);
  select count(*) into v_held from ev_commitments where role_id = p_role
    and (status in ('requested', 'pending', 'confirmed') or (p_proposed and status = 'proposed'));
  if r.max_people is not null and v_held >= r.max_people then
    raise exception 'The % role on this shift is full (% of %).', r.name, v_held, r.max_people;
  end if;
  v_status := case when p_proposed then 'proposed' when s.confirm_assignments and p_user <> auth.uid() then 'pending' else 'confirmed' end;
  insert into ev_commitments (schedule_id, event_id, role_id, user_id, status, source, by_id, by_name, confirmed_at)
  values (s.id, e.id, r.id, p_user, v_status, case when p_proposed then 'suggested' else 'assigned' end, auth.uid(), coalesce(my_display_name(), ''),
          case when v_status = 'confirmed' then now() end)
  returning * into c;
  if not p_proposed then
    -- Off the waitlist for this shift, if they were on it.
    perform evx_sync_invitees(e.id);
    perform evx_log_about(e.id, null, s.id, 'assigned', p_user, jsonb_build_object('role', r.name, 'status', v_status));
    if s.status = 'published' then
      perform evx_notify(array[p_user], case when v_status = 'pending' then 'Confirm your shift: ' else 'You''re on a shift: ' end || e.title,
        coalesce(my_display_name(), 'An organizer') || ' put you on ' || e.title || ' (' || r.name || ') on ' || evx_when(e.starts_at, s.tz)
        || case when v_status = 'pending' then '. Confirm you can make it.' else '.' end, 'events/#/events');
    end if;
  end if;
  return jsonb_build_object('commitment', to_jsonb(c), 'conflicts', evx_conflicts(p_user, e.starts_at, e.ends_at, e.id));
end;
$$;

/** Several proposals at once (Suggest). p_rows: [{ role_id, user_id }]; ones that don't fit are skipped. Returns how many were added. */
create or replace function public.ev_propose(p_schedule uuid, p_rows jsonb)
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  x jsonb;
  n int := 0;
begin
  perform evx_require_runs_schedule(p_schedule);
  for x in select * from jsonb_array_elements(coalesce(p_rows, '[]')) loop
    begin
      if exists (select 1 from ev_shift_roles r join ev_events e on e.id = r.event_id where r.id = (x ->> 'role_id')::uuid and e.schedule_id = p_schedule) then
        perform ev_assign((x ->> 'role_id')::uuid, (x ->> 'user_id')::uuid, true);
        n := n + 1;
      end if;
    exception when others then null;   -- full, not eligible, already on it: leave it out
    end;
  end loop;
  perform evx_log_about(null, null, p_schedule, 'suggested', null, jsonb_build_object('count', n));
  return n;
end;
$$;

/** Send out every proposal: each becomes pending (or confirmed, if the schedule doesn't ask). One message per person. */
create or replace function public.ev_publish_proposals(p_schedule uuid)
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  s ev_schedules;
  v_user uuid;
  v_n int;
  n int := 0;
begin
  s := evx_require_runs_schedule(p_schedule);
  if s.status <> 'published' then raise exception 'Publish the schedule first, so people can see their shifts.'; end if;
  for v_user, v_n in
    with up as (
      update ev_commitments set status = case when s.confirm_assignments then 'pending' else 'confirmed' end,
        source = 'assigned', confirmed_at = case when s.confirm_assignments then null else now() end, updated_at = now()
      where schedule_id = p_schedule and status = 'proposed'
        and event_id in (select id from ev_events where cancelled_at is null and starts_at > now())
      returning user_id)
    select user_id, count(*) from up group by user_id
  loop
    n := n + v_n;
    perform evx_notify(array[v_user], case when s.confirm_assignments then 'Confirm your shifts: ' else 'Your shifts: ' end || s.title,
      coalesce(my_display_name(), 'An organizer') || ' gave you ' || v_n || ' shift' || case when v_n = 1 then '' else 's' end || ' on ' || s.title
      || case when s.confirm_assignments then '. Confirm the ones you can make.' else '.' end, 'events/#/events');
  end loop;
  delete from ev_commitments where schedule_id = p_schedule and status = 'proposed';   -- past or cancelled shifts
  perform evx_sync_invitees(id) from ev_events where schedule_id = p_schedule and starts_at > now();
  perform evx_log_about(null, null, p_schedule, 'proposals_published', null, jsonb_build_object('count', n));
  return n;
end;
$$;

create or replace function public.ev_clear_proposals(p_schedule uuid)
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare n int;
begin
  perform evx_require_runs_schedule(p_schedule);
  delete from ev_commitments where schedule_id = p_schedule and status = 'proposed';
  get diagnostics n = row_count;
  return n;
end;
$$;

/** Confirm (or say I can't do) a shift I was given. Saying no frees the place. */
create or replace function public.ev_answer_assignment(p_id uuid, p_yes boolean, p_note text default '')
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c ev_commitments;
  e ev_events;
  s ev_schedules;
begin
  perform evx_require_member();
  select * into c from ev_commitments where id = p_id;
  if c.id is null or c.user_id <> auth.uid() then raise exception 'That isn''t your shift.' using errcode = 'P0002'; end if;
  if c.status <> 'pending' then raise exception 'That shift isn''t waiting for you.'; end if;
  perform 1 from ev_shift_roles where id = c.role_id for update;
  select * into e from ev_events where id = c.event_id;
  select * into s from ev_schedules where id = c.schedule_id;
  if p_yes then
    update ev_commitments set status = 'confirmed', confirmed_at = now(), updated_at = now() where id = p_id returning * into c;
  else
    update ev_commitments set status = 'declined', cancelled_at = now(), updated_at = now(), cancel_reason = left(trim(coalesce(p_note, '')), 500)
    where id = p_id returning * into c;
    perform evx_notify(array_remove(s.cohosts || s.host_id, null), 'Can''t make it: ' || e.title,
      coalesce(my_display_name(), 'Someone') || ' can''t make ' || e.title || ' on ' || evx_when(e.starts_at, s.tz)
      || case when trim(coalesce(p_note, '')) <> '' then ': ' || trim(p_note) else '.' end, 'events/#/events/s/' || s.id);
    perform evx_promote(c.role_id);
  end if;
  perform evx_log_about(e.id, null, s.id, case when p_yes then 'confirmed' else 'declined' end, auth.uid(), jsonb_build_object('note', trim(coalesce(p_note, ''))));
  perform evx_sync_invitees(e.id);
  return to_jsonb(c);
end;
$$;

/** Approve (or turn down) a sign-up that waits for the organizers. */
create or replace function public.ev_decide_signup(p_id uuid, p_yes boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c ev_commitments;
  e ev_events;
  s ev_schedules;
begin
  select * into c from ev_commitments where id = p_id;
  if c.id is null then raise exception 'That sign-up doesn''t exist.' using errcode = 'P0002'; end if;
  s := evx_require_runs_schedule(c.schedule_id);
  if c.status <> 'requested' then raise exception 'That sign-up isn''t waiting for approval.'; end if;
  perform 1 from ev_shift_roles where id = c.role_id for update;
  select * into e from ev_events where id = c.event_id;
  update ev_commitments set status = case when p_yes then 'confirmed' else 'declined' end, confirmed_at = case when p_yes then now() end,
    cancelled_at = case when p_yes then null else now() end, updated_at = now() where id = p_id returning * into c;
  perform evx_log_about(e.id, null, s.id, case when p_yes then 'signup_approved' else 'signup_declined' end, c.user_id);
  perform evx_notify(array[c.user_id], case when p_yes then 'You''re on: ' else 'Not this time: ' end || e.title,
    case when p_yes then 'Your sign-up for ' || e.title || ' on ' || evx_when(e.starts_at, s.tz) || ' was approved.'
         else 'Your sign-up for ' || e.title || ' on ' || evx_when(e.starts_at, s.tz) || ' wasn''t approved. Try another shift.' end, 'events/#/events');
  if not p_yes then perform evx_promote(c.role_id); end if;
  perform evx_sync_invitees(e.id);
  return to_jsonb(c);
end;
$$;

/** Move someone to another role (on this or another shift of the same schedule). They confirm again if the time changed. */
create or replace function public.ev_move_commitment(p_id uuid, p_role uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c ev_commitments;
  r ev_shift_roles;
  e ev_events;
  o ev_events;
  s ev_schedules;
  v_held int;
  n ev_commitments;
begin
  select * into c from ev_commitments where id = p_id;
  if c.id is null then raise exception 'That sign-up doesn''t exist.' using errcode = 'P0002'; end if;
  s := evx_require_runs_schedule(c.schedule_id);
  if c.status not in ('proposed', 'requested', 'pending', 'confirmed', 'waitlisted') then raise exception 'That sign-up was cancelled.'; end if;
  select * into r from ev_shift_roles where id = p_role for update;
  select * into e from ev_events where id = r.event_id;
  if e.schedule_id is distinct from c.schedule_id then raise exception 'You can only move people within one schedule.'; end if;
  select * into o from ev_events where id = c.event_id;
  -- Free the old place first (same shift, other role: the unique index would object).
  update ev_commitments set status = 'cancelled', cancelled_at = now(), updated_at = now(), cancel_reason = 'Moved to ' || e.title || ' (' || r.name || ')'
  where id = p_id;
  perform evx_check_place(r, c.user_id, false);
  select count(*) into v_held from ev_commitments where role_id = p_role and status in ('requested', 'pending', 'confirmed');
  if r.max_people is not null and v_held >= r.max_people and c.status <> 'proposed' then
    raise exception 'The % role on that shift is full.', r.name;
  end if;
  insert into ev_commitments (schedule_id, event_id, role_id, user_id, status, source, by_id, by_name, confirmed_at)
  values (s.id, e.id, r.id, c.user_id,
          case when c.status = 'proposed' then 'proposed'
               when e.id <> o.id and s.confirm_assignments and (e.starts_at <> o.starts_at or e.ends_at <> o.ends_at) then 'pending'
               when c.status = 'waitlisted' then 'confirmed' else c.status end,
          case when c.status = 'proposed' then 'suggested' else 'assigned' end, auth.uid(), coalesce(my_display_name(), ''), null)
  returning * into n;
  if n.status = 'confirmed' then update ev_commitments set confirmed_at = now() where id = n.id returning * into n; end if;
  perform evx_log_about(e.id, null, s.id, 'moved', c.user_id, jsonb_build_object('from', o.title, 'from_starts_at', o.starts_at, 'role', r.name));
  if n.status <> 'proposed' then
    perform evx_notify(array[c.user_id], 'Shift changed: ' || e.title, coalesce(my_display_name(), 'An organizer') || ' moved you from '
      || o.title || ' (' || evx_when(o.starts_at, s.tz) || ') to ' || e.title || ' (' || r.name || ', ' || evx_when(e.starts_at, s.tz) || ')'
      || case when n.status = 'pending' then '. Confirm you can make it.' else '.' end, 'events/#/events');
  end if;
  perform evx_promote(c.role_id);
  perform evx_sync_invitees(o.id);
  perform evx_sync_invitees(e.id);
  return to_jsonb(n);
end;
$$;

-- ---- swaps ----------------------------------------------------------------------------------------------
/** Offer my shift to someone (p_to), or to anyone who may take it (p_to null). */
create or replace function public.ev_offer_swap(p_commitment uuid, p_to uuid, p_note text default '')
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c ev_commitments;
  s ev_schedules;
  e ev_events;
  w ev_swaps;
begin
  perform evx_require_member();
  select * into c from ev_commitments where id = p_commitment;
  if c.id is null or c.user_id <> auth.uid() then raise exception 'That isn''t your shift.' using errcode = 'P0002'; end if;
  if c.status not in ('pending', 'confirmed') then raise exception 'You can only give away a shift you''re on.'; end if;
  select * into s from ev_schedules where id = c.schedule_id;
  select * into e from ev_events where id = c.event_id;
  if not s.allow_swaps then raise exception 'This schedule doesn''t allow swaps. Ask the organizers.'; end if;
  if e.starts_at < now() then raise exception 'This shift has already started.'; end if;
  if p_to = auth.uid() then raise exception 'Pick someone else.'; end if;
  if p_to is not null and not exists (select 1 from ev_schedule_invitees where schedule_id = s.id and user_id = p_to) then
    raise exception 'They aren''t asked on this schedule.';
  end if;
  insert into ev_swaps (commitment_id, schedule_id, event_id, from_user, to_user, note)
  values (p_commitment, s.id, e.id, auth.uid(), p_to, left(trim(coalesce(p_note, '')), 500))
  on conflict (commitment_id) where status = 'offered' do update set to_user = excluded.to_user, note = excluded.note, created_at = now()
  returning * into w;
  perform evx_log_about(e.id, null, s.id, 'swap_offered', p_to, jsonb_build_object('note', w.note));
  if p_to is not null then
    perform evx_notify(array[p_to], 'Can you take a shift? ' || e.title, coalesce(my_display_name(), 'Someone') || ' asks if you can take their shift '
      || e.title || ' on ' || evx_when(e.starts_at, s.tz) || case when w.note <> '' then ': ' || w.note else '.' end, 'events/#/events');
  end if;
  return to_jsonb(w);
end;
$$;

/** Take (or turn down) a shift offered to me (or to anyone). Taking it moves the place to me in one go. */
create or replace function public.ev_answer_swap(p_swap uuid, p_yes boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  w ev_swaps;
  c ev_commitments;
  r ev_shift_roles;
  e ev_events;
  s ev_schedules;
  n ev_commitments;
begin
  perform evx_require_member();
  select * into w from ev_swaps where id = p_swap for update;
  if w.id is null or (w.to_user is not null and w.to_user <> auth.uid()) or (w.to_user is null and not ev_sees(w.event_id)) then
    raise exception 'That offer isn''t for you.' using errcode = 'P0002';
  end if;
  if w.status <> 'offered' then raise exception 'That offer was already taken or withdrawn.'; end if;
  if not p_yes then
    if w.to_user is null then raise exception 'Just leave it: someone else may take it.'; end if;
    update ev_swaps set status = 'declined', decided_at = now() where id = p_swap returning * into w;
    perform evx_log_about(w.event_id, null, w.schedule_id, 'swap_declined', auth.uid());
    perform evx_notify(array[w.from_user], 'Swap turned down', coalesce(my_display_name(), 'They') || ' can''t take your shift. Offer it to someone else, or to anyone.', 'events/#/events');
    return to_jsonb(w);
  end if;
  select * into c from ev_commitments where id = w.commitment_id;
  select * into r from ev_shift_roles where id = c.role_id for update;
  select * into e from ev_events where id = c.event_id;
  select * into s from ev_schedules where id = c.schedule_id;
  if c.status not in ('pending', 'confirmed') then raise exception 'That shift isn''t theirs any more.'; end if;
  update ev_commitments set status = 'cancelled', cancelled_at = now(), updated_at = now(), cancel_reason = 'Gave it to ' || coalesce(my_display_name(), 'someone')
  where id = c.id;
  if not exists (select 1 from ev_schedule_invitees where schedule_id = s.id and user_id = auth.uid()) then
    raise exception 'You aren''t asked on this schedule.' using errcode = '42501';
  end if;
  perform evx_check_place(r, auth.uid(), true);
  insert into ev_commitments (schedule_id, event_id, role_id, user_id, status, source, by_id, by_name, confirmed_at)
  values (s.id, e.id, r.id, auth.uid(), 'confirmed', 'swap', auth.uid(), coalesce(my_display_name(), ''), now()) returning * into n;
  update ev_swaps set status = 'accepted', taken_by = auth.uid(), decided_at = now() where id = p_swap returning * into w;
  perform evx_log_about(e.id, null, s.id, 'swap_taken', auth.uid(), jsonb_build_object('from', w.from_user));
  perform evx_notify(array[w.from_user], 'Your shift was taken: ' || e.title, coalesce(my_display_name(), 'Someone') || ' took your shift '
    || e.title || ' on ' || evx_when(e.starts_at, s.tz) || '. You''re off it.', 'events/#/events');
  perform evx_sync_invitees(e.id);
  return to_jsonb(n);
end;
$$;

create or replace function public.ev_withdraw_swap(p_swap uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare w ev_swaps;
begin
  perform evx_require_member();
  select * into w from ev_swaps where id = p_swap;
  if w.id is null or w.from_user <> auth.uid() then raise exception 'That isn''t your offer.' using errcode = 'P0002'; end if;
  update ev_swaps set status = 'withdrawn', decided_at = now() where id = p_swap and status = 'offered';
end;
$$;

-- ---- conflicts for organizers ------------------------------------------------------------------------------
/** For each person on this schedule's upcoming shifts: other things they're on at the same time (any schedule, events they said yes to). */
create or replace function public.ev_schedule_conflicts(p_schedule uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform evx_require_runs_schedule(p_schedule);
  return coalesce((select jsonb_agg(jsonb_build_object('commitment_id', c.id, 'user_id', c.user_id, 'event_id', c.event_id, 'with', x.w))
    from ev_commitments c join ev_events e on e.id = c.event_id
    cross join lateral (select evx_conflicts(c.user_id, e.starts_at, e.ends_at, e.id) as w) x
    where c.schedule_id = p_schedule and c.status in ('proposed', 'requested', 'pending', 'confirmed') and e.starts_at > now()
      and e.cancelled_at is null and jsonb_array_length(x.w) > 0), '[]');
end;
$$;

/** What I'm on (shifts and events I said yes to) that overlaps, for My schedule. */
create or replace function public.ev_my_conflicts()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform evx_require_member();
  return coalesce((select jsonb_agg(jsonb_build_object('event_id', e.id, 'with', x.w))
    from ev_events e
    cross join lateral (select evx_conflicts(auth.uid(), e.starts_at, coalesce(e.ends_at, e.starts_at + interval '1 hour'), e.id) as w) x
    where e.starts_at > now() and e.cancelled_at is null
      and (exists (select 1 from ev_commitments c where c.event_id = e.id and c.user_id = auth.uid() and c.status in ('requested', 'pending', 'confirmed'))
           or exists (select 1 from ev_rsvps r where r.event_id = e.id and r.user_id = auth.uid() and r.answer = 'yes'))
      and jsonb_array_length(x.w) > 0), '[]');
end;
$$;

-- ---- copies and templates -----------------------------------------------------------------------------------
/**
 * Copy a schedule (or a template) to start on p_start: settings, repeats (moved by the same number of days) and
 * one-off shifts with their roles. Nobody is copied onto shifts. p_template: make the copy a template. Returns it (a draft).
 */
create or replace function public.ev_copy_schedule(p_schedule uuid, p_start date, p_title text default null, p_template boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  s ev_schedules;
  n ev_schedules;
  v_first date;
  v_shift int;
  r ev_series;
  e ev_events;
  x ev_events;
  v_rule jsonb;
begin
  perform evx_require_creator();
  select * into s from ev_schedules where id = p_schedule;
  if s.id is null or not ev_sees_schedule(p_schedule) then raise exception 'That schedule doesn''t exist.' using errcode = 'P0002'; end if;
  select least((select min((rule ->> 'from')::date) from ev_series where schedule_id = p_schedule),
               (select min((starts_at at time zone s.tz)::date) from ev_events where schedule_id = p_schedule and series_id is null))
  into v_first;
  v_shift := coalesce(p_start - v_first, 0);
  insert into ev_schedules (title, notes, category_id, location, host_id, cohosts, invite, mode, approve_signups, confirm_assignments, waitlist,
                            allow_swaps, no_double_booking, cancel_cutoff_h, per_member_min, per_member_max, questions, late_after_min, tz,
                            is_template, created_by)
  values (left(coalesce(nullif(trim(p_title), ''), s.title), 120), s.notes, s.category_id, s.location, auth.uid(), '{}', s.invite, s.mode,
          s.approve_signups, s.confirm_assignments, s.waitlist, s.allow_swaps, s.no_double_booking, s.cancel_cutoff_h, s.per_member_min,
          s.per_member_max, s.questions, s.late_after_min, s.tz, coalesce(p_template, false), auth.uid())
  returning * into n;
  for r in select * from ev_series where schedule_id = p_schedule loop
    v_rule := r.rule || jsonb_build_object('from', ((r.rule ->> 'from')::date + v_shift)::text)
      || case when nullif(r.rule ->> 'until', '') is not null then jsonb_build_object('until', ((r.rule ->> 'until')::date + v_shift)::text) else '{}' end;
    insert into ev_series (schedule_id, rule, skip_dates, roles, label, location)
    values (n.id, v_rule, array(select d + v_shift from unnest(r.skip_dates) d), r.roles, r.label, r.location);
  end loop;
  for e in select * from ev_events where schedule_id = p_schedule and series_id is null and kind = 'shift' and cancelled_at is null loop
    insert into ev_events (kind, schedule_id, title, shift_label, category_id, starts_at, ends_at, location, notes, invite, ask_rsvp, allow_walkins,
                           questions, late_after_min, host_id, cohosts, created_by)
    values ('shift', n.id, left(n.title || case when e.shift_label <> '' then ' · ' || e.shift_label else '' end, 120), e.shift_label, n.category_id,
            e.starts_at + make_interval(days => v_shift), e.ends_at + make_interval(days => v_shift), e.location, e.notes, '{}', false, true,
            n.questions, n.late_after_min, n.host_id, n.cohosts, auth.uid())
    returning * into x;
    insert into ev_secrets (event_id) values (x.id);
    insert into ev_shift_roles (event_id, name, min_people, max_people, eligible, sort)
    select x.id, name, min_people, max_people, eligible, sort from ev_shift_roles where event_id = e.id;
  end loop;
  if not n.is_template then
    perform evx_generate_series(id, null) from ev_series where schedule_id = n.id;
  end if;
  perform evx_sync_schedule_invitees(n.id);
  perform evx_log_about(null, null, n.id, 'schedule_copied', null, jsonb_build_object('from', s.title, 'start', p_start));
  return to_jsonb(n);
end;
$$;

-- ---- lists (who may take a role) -------------------------------------------------------------------------
create or replace function public.ev_save_list(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare l ev_lists;
begin
  perform evx_require_creator();
  p := coalesce(p, '{}');
  if p_id is null then
    insert into ev_lists (name, created_by) values (trim(coalesce(p ->> 'name', '')), auth.uid()) returning * into l;
  else
    update ev_lists set name = case when p ? 'name' then trim(coalesce(p ->> 'name', '')) else name end,
      archived_at = case when p ? 'archived' then case when (p ->> 'archived')::boolean then coalesce(archived_at, now()) end else archived_at end,
      updated_at = now()
    where id = p_id returning * into l;
    if l.id is null then raise exception 'That list doesn''t exist.' using errcode = 'P0002'; end if;
  end if;
  if p ? 'members' then
    delete from ev_list_members where list_id = l.id
      and user_id::text not in (select jsonb_array_elements_text(case when jsonb_typeof(p -> 'members') = 'array' then p -> 'members' else '[]' end));
    insert into ev_list_members (list_id, user_id)
    select l.id, x::uuid from jsonb_array_elements_text(case when jsonb_typeof(p -> 'members') = 'array' then p -> 'members' else '[]' end) x
    where is_member(x::uuid) on conflict do nothing;
  end if;
  return to_jsonb(l);
end;
$$;

-- ---- timed work -----------------------------------------------------------------------------------------
/**
 * Close polls past their deadline, remind people the day before a poll's deadline (those who haven't answered)
 * and the day before a shift (those on it), and take people who left the team off shifts still to come.
 * At most every 15 minutes (p_force: now). Anyone signed in on the team may start it; the cron job does too.
 */
create or replace function public.ev_run_scheduled(p_force boolean default false)
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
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
  select last_run into v_last from ev_schedule_state where one for update;
  if not coalesce(p_force, false) and v_last is not null and v_last > now() - interval '15 minutes' then return 0; end if;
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
      perform evx_notify(v_people, 'Tomorrow: ' || e.title, 'Reminder: you''re on ' || e.title || ' ' || evx_when(e.starts_at, s.tz)
        || case when e.location <> '' then ' at ' || e.location else '' end || '. Can''t make it? Give it to someone in Events.', 'events/#/events');
    end if;
    update ev_events set reminded_at = now() where id = e.id;
    n := n + 1;
  end loop;
  -- People no longer on the team: off shifts still to come (the waitlist moves up).
  for c in select c2.* from ev_commitments c2 join ev_events x on x.id = c2.event_id
             where c2.status in ('proposed', 'requested', 'pending', 'confirmed', 'waitlisted') and x.starts_at > now() and not is_member(c2.user_id) loop
    update ev_commitments set status = 'cancelled', cancelled_at = now(), updated_at = now(), cancel_reason = 'Not on the team any more' where id = c.id;
    perform evx_promote(c.role_id);
    perform evx_sync_invitees(c.event_id);
  end loop;
  return n;
end;
$$;

/** Upcoming events', schedules' and polls' lists follow the team (064's ev_sync, now for shifts, schedules and polls too). */
create or replace function public.ev_sync()
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  n int := 0;
begin
  perform evx_require_member();
  for v_id in select id from ev_events where cancelled_at is null and coalesce(ends_at, starts_at + interval '6 hours') >= now() loop
    perform evx_sync_invitees(v_id);
    n := n + 1;
  end loop;
  perform evx_sync_schedule_invitees(id) from ev_schedules where status <> 'closed';
  perform evx_sync_poll_invitees(id) from ev_polls where closed_at is null;
  perform ev_run_scheduled(false);
  return n;
end;
$$;

-- ---- existing event functions: shifts go through their schedule ----------------------------------------------
-- ev_save_event and ev_delete_event refuse shifts (064's versions, with that one check added first).
create or replace function public.evx_not_a_shift(p_event uuid)
returns void language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from ev_events where id = p_event and kind = 'shift') then
    raise exception 'That''s a shift: change it from its schedule.';
  end if;
end;
$$;
alter function public.ev_save_event(uuid, jsonb) rename to evx_save_event_064;
create or replace function public.ev_save_event(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if p_id is not null then perform evx_not_a_shift(p_id); end if;
  return evx_save_event_064(p_id, p);
end;
$$;
alter function public.ev_delete_event(uuid) rename to evx_delete_event_064;
create or replace function public.ev_delete_event(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform evx_not_a_shift(p_id);
  perform evx_delete_event_064(p_id);
end;
$$;

-- ---- the rest of one.solar -------------------------------------------------------------------------------
-- Workbench links: a shift is an event (its link says which schedule); a schedule can be linked too.
create or replace function public.events_link_describe(p_ids uuid[])
returns setof public.os_link_row language sql stable security definer set search_path = public, pg_temp
as $$
  select e.id, case when e.kind = 'shift' then 'Shift' else '' end, e.title,
         case when e.cancelled_at is not null then 'Cancelled' when coalesce(e.ends_at, e.starts_at) < now() then 'Past' else 'Upcoming' end,
         case when e.cancelled_at is not null then 'red' when coalesce(e.ends_at, e.starts_at) < now() then 'gray' else 'blue' end,
         to_char(e.starts_at at time zone 'America/New_York', case when e.kind = 'shift' then 'Mon FMDD, YYYY FMHH12:MI AM' else 'Mon FMDD, YYYY' end),
         'events/#/events/e/' || e.id
  from ev_events e where e.id = any(p_ids) and ev_sees(e.id);
$$;
create or replace function public.schedules_link_describe(p_ids uuid[])
returns setof public.os_link_row language sql stable security definer set search_path = public, pg_temp
as $$
  select s.id, '', s.title, initcap(s.status), case s.status when 'published' then 'green' when 'draft' then 'gray' else 'gray' end,
         (select count(*) || ' shifts' from ev_events e where e.schedule_id = s.id and e.cancelled_at is null),
         'events/#/events/s/' || s.id
  from ev_schedules s where s.id = any(p_ids) and ev_sees_schedule(s.id) and not s.is_template;
$$;
create or replace function public.schedules_link_search(p_q text, p_limit int)
returns setof public.os_link_row language sql stable security definer set search_path = public, pg_temp
as $$
  select d.* from (
    select s.id, s.updated_at from ev_schedules s
    where length(trim(coalesce(p_q, ''))) > 0 and ev_sees_schedule(s.id) and not s.is_template
      and s.title ilike '%' || replace(replace(replace(trim(p_q), '\', '\\'), '%', '\%'), '_', '\_') || '%'
    order by s.updated_at desc limit least(greatest(coalesce(p_limit, 12), 1), 50)) m
  cross join lateral public.schedules_link_describe(array[m.id]) d;
$$;
insert into public.os_link_types (key, app, label, noun, add_label, search_hint, note_hint, search_fn, describe_fn, can_fn, deny_message, sort) values
  ('schedule', 'events', 'Shifts', 'shift schedule', 'Link a shift schedule', 'Schedule name', 'e.g. The shop shifts for this build',
   'public.schedules_link_search(text, int)', 'public.schedules_link_describe(uuid[])', null, '', 31)
on conflict (key) do nothing;
update public.os_link_types set add_label = 'Link an event or shift', search_hint = 'Event or shift name, or place' where key = 'event';

-- Search: events (not each shift), schedules and polls.
create or replace function public.search_events_extra(p_q text, p_limit int)
returns jsonb language plpgsql stable security invoker set search_path = public, pg_temp
as $$
declare
  q text := lower(trim(coalesce(p_q, '')));
  out jsonb := '[]';
  part jsonb;
begin
  if length(q) < 2 then return out; end if;
  select coalesce(jsonb_agg(r), '[]') into part from (
    select 'schedule' as kind, id::text as id, title, 'Shift schedule' as sub from ev_schedules
    where strpos(lower(title), q) > 0 and not is_template order by (lower(title) like q || '%') desc, updated_at desc limit p_limit) r;
  out := out || part;
  select coalesce(jsonb_agg(r), '[]') into part from (
    select 'poll' as kind, id::text as id, title, 'Find a time' as sub from ev_polls
    where strpos(lower(title), q) > 0 and grid = 'times' order by (lower(title) like q || '%') desc, updated_at desc limit p_limit) r;
  return out || part;
end;
$$;

-- The home screen's "Waiting on you" (067) gains polls, shifts to confirm, swaps and sign-ups to approve.
create or replace function public.my_inbox()
returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp
as $$
declare
  me   uuid := auth.uid();
  out  jsonb := '[]'::jsonb;
  part jsonb;
  n    int;
  today date := (now() at time zone 'America/New_York')::date;
begin
  if me is null then return out; end if;

  -- ---- Orders: my own requests ---------------------------------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.urgent desc, r.due), '[]') into part from (
      select 'orders' as app, 'request' as kind,
             coalesce(nullif(title, ''), 'Untitled request') as title,
             case when status = 'Changes Requested' then request_number || ' · sent back: make the changes and resubmit'
                  else request_number || ' · draft: not submitted yet' end as note,
             'orders/#/requests/' || request_number as href, null::int as count,
             updated_at::date as due, status = 'Changes Requested' as urgent
      from requests
      where created_by = me and status in ('Changes Requested', 'Draft')
      order by updated_at desc
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Orders: the queues -------------------------------------------------------------------------------
  begin
    if has_permission('request.review') then
      select count(*) into n from requests where status = 'Submitted';
      if n > 0 then
        out := out || jsonb_build_object('app', 'orders', 'kind', 'queue', 'title', n || case when n = 1 then ' request' else ' requests' end || ' to approve',
          'note', 'Orders › Queue › To approve', 'href', 'orders/#/approvals', 'count', n, 'due', null, 'urgent', false);
      end if;
    end if;
    if has_permission('request.order') then
      select count(*) into n from requests where status = 'Approved';
      if n > 0 then
        out := out || jsonb_build_object('app', 'orders', 'kind', 'queue', 'title', n || case when n = 1 then ' approved request' else ' approved requests' end || ' to order',
          'note', 'Orders › Queue › To order', 'href', 'orders/#/treasurer', 'count', n, 'due', null, 'urgent', false);
      end if;
      select count(*) into n from requests where status = 'Ordered';
      if n > 0 then
        out := out || jsonb_build_object('app', 'orders', 'kind', 'queue', 'title', n || case when n = 1 then ' order' else ' orders' end || ' awaiting delivery',
          'note', 'Orders › Queue › Awaiting delivery', 'href', 'orders/#/treasurer', 'count', n, 'due', null, 'urgent', false);
      end if;
    end if;
  exception when insufficient_privilege or undefined_table or undefined_column or undefined_function then null;
  end;

  -- ---- Sponsors: follow-ups due on cards I lead or watch ----------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'sponsors' as app, 'follow_up' as kind, 'Follow up with ' || c.name as title,
             case when c.follow_up < today then 'Sponsors · follow-up was due ' || to_char(c.follow_up, 'Mon FMDD')
                  else 'Sponsors · follow-up due today' end as note,
             'sponsors/#/sponsors/' || c.id as href, null::int as count, c.follow_up as due, c.follow_up < today as urgent
      from sponsor_cards c
      where c.follow_up is not null and c.follow_up <= today
        and (c.owner_id = me or exists (select 1 from sponsor_watchers w where w.card_id = c.id and w.user_id = me))
        and coalesce(
              (select s ->> 'kind' from app_settings a, jsonb_array_elements(case when jsonb_typeof(a.value -> 'stages') = 'array' then a.value -> 'stages' else '[]' end) s
               where a.key = 'sponsors' and s ->> 'key' = c.stage limit 1),
              case when c.stage in ('received', 'thanked', 'declined') then 'closed' else 'open' end) = 'open'
      order by c.follow_up
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Solar Evals: evaluations I'm writing --------------------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'evals' as app, 'eval' as kind,
             case when e.kind = 'self' then 'Finish your self-evaluation' else 'Finish ' || coalesce(nullif(e.member_name, ''), 'an') || '''s evaluation' end as title,
             concat_ws(' · ', 'Solar Evals', nullif(e.semester, ''), 'draft') as note,
             'evals/#/evals/' || e.id as href, null::int as count, e.updated_at::date as due, false as urgent
      from evals e
      where e.evaluator_id = me and e.status = 'draft'
      order by e.updated_at
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Projects: my work due soon, unread notifications ----------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'projects' as app, 'item' as kind, i.key || ' · ' || i.title as title,
             case when i.due_date < today then 'Projects · overdue since ' || to_char(i.due_date, 'Mon FMDD')
                  when i.due_date = today then 'Projects · due today'
                  else 'Projects · due ' || to_char(i.due_date, 'Dy Mon FMDD') end as note,
             'projects/#/projects/item/' || i.key as href, null::int as count, i.due_date as due, i.due_date < today as urgent
      from pm_items i
      where i.owner_id = me and i.category <> 'done' and i.due_date is not null and i.due_date <= today + 7
      order by i.due_date
      limit 10) r;
    out := out || part;
    select count(*) into n from pm_notifications where user_id = me and read_at is null;
    if n > 0 then
      out := out || jsonb_build_object('app', 'projects', 'kind', 'notifications', 'title', n || case when n = 1 then ' unread update' else ' unread updates' end || ' in Projects',
        'note', 'Projects › Inbox', 'href', 'projects/#/projects/inbox', 'count', n, 'due', null, 'urgent', false);
    end if;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Events: invitations I haven't answered --------------------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'events' as app, 'rsvp' as kind, 'Are you coming? ' || e.title as title,
             'Events · ' || to_char(e.starts_at at time zone 'America/New_York', 'Dy Mon FMDD, FMHH12:MI AM') as note,
             'events/#/events/e/' || e.id as href, null::int as count, (e.starts_at at time zone 'America/New_York')::date as due, false as urgent
      from ev_events e
      join ev_invitees v on v.event_id = e.id and v.user_id = me and not v.excused
      where e.ask_rsvp and e.cancelled_at is null and e.starts_at > now() and e.starts_at < now() + interval '14 days'
        and not exists (select 1 from ev_rsvps x where x.event_id = e.id and x.user_id = me)
      order by e.starts_at
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Events (075): polls to answer, shifts to confirm, shifts offered to me, sign-ups to approve -----------
  begin
    select coalesce(jsonb_agg(r order by r.due nulls last), '[]') into part from (
      select 'events' as app, 'poll' as kind,
             case when p.grid = 'shifts' then 'Which shifts can you do? ' else 'When are you free? ' end || p.title as title,
             'Events · ' || case when p.deadline is not null then 'answer by ' || to_char(p.deadline at time zone p.tz, 'Dy Mon FMDD, FMHH12:MI AM') else 'poll' end as note,
             'events/#/events/poll/' || p.id as href, null::int as count, (p.deadline at time zone p.tz)::date as due,
             coalesce(p.deadline < now() + interval '1 day', false) as urgent
      from ev_polls p join ev_poll_invitees i on i.poll_id = p.id and i.user_id = me
      where p.closed_at is null and p.event_id is null and (p.deadline is null or p.deadline > now())
        and not exists (select 1 from ev_availability a where a.poll_id = p.id and a.user_id = me)
      limit 10) r;
    out := out || part;
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'events' as app, 'shift' as kind, 'Confirm your shift: ' || e.title as title,
             'Events · ' || to_char(e.starts_at at time zone 'America/New_York', 'Dy Mon FMDD, FMHH12:MI AM') as note,
             'events/#/events' as href, null::int as count, (e.starts_at at time zone 'America/New_York')::date as due,
             e.starts_at < now() + interval '2 days' as urgent
      from ev_commitments c join ev_events e on e.id = c.event_id
      where c.user_id = me and c.status = 'pending' and e.cancelled_at is null and e.starts_at > now()
      order by e.starts_at limit 10) r;
    out := out || part;
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'events' as app, 'swap' as kind, 'Can you take a shift? ' || e.title as title,
             'Events · ' || to_char(e.starts_at at time zone 'America/New_York', 'Dy Mon FMDD, FMHH12:MI AM') as note,
             'events/#/events' as href, null::int as count, (e.starts_at at time zone 'America/New_York')::date as due, false as urgent
      from ev_swaps w join ev_events e on e.id = w.event_id
      where w.to_user = me and w.status = 'offered' and e.starts_at > now()
      order by e.starts_at limit 10) r;
    out := out || part;
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'events' as app, 'approve' as kind, count(*) || case when count(*) = 1 then ' sign-up' else ' sign-ups' end || ' to approve: ' || s.title as title,
             'Events · shift schedule' as note, 'events/#/events/s/' || s.id as href, count(*)::int as count, null::date as due, false as urgent
      from ev_commitments c join ev_schedules s on s.id = c.schedule_id
      where c.status = 'requested' and (s.host_id = me or me = any(s.cohosts))
      group by s.id, s.title limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- most urgent first, then soonest
  select coalesce(jsonb_agg(x order by (x ->> 'urgent')::boolean desc, x ->> 'due' nulls last), '[]') into out from jsonb_array_elements(out) x;
  return out;
end;
$$;


-- Search (066): events (not each shift), plus schedules and polls.
create or replace function public.search_everything(p_q text, p_limit int default 5)
returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp
as $$
declare
  q   text := lower(trim(coalesce(p_q, '')));
  n   int  := least(greatest(coalesce(p_limit, 5), 1), 20);
  out jsonb := '[]'::jsonb;
  part jsonb;
begin
  if length(q) < 2 or length(q) > 100 then return out; end if;

  -- rank: 0 = the number / key / name starts with it, 1 = contains it
  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'request' as kind, request_number as id, request_number || ' · ' || coalesce(nullif(title, ''), 'Untitled request') as title, status as sub
      from requests
      where strpos(lower(request_number), q) > 0 or strpos(lower(title), q) > 0
      order by (lower(request_number) like q || '%' or lower(title) like q || '%') desc, created_at desc
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'part' as kind, id::text as id, name as title, sku as sub
      from inventory_items
      where status <> 'archived' and (strpos(lower(sku), q) > 0 or strpos(lower(name), q) > 0 or strpos(lower(mpn), q) > 0)
      order by (lower(sku) like q || '%' or lower(name) like q || '%') desc, name
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'sponsor' as kind, id::text as id, name as title, nullif(concat_ws(' · ', nullif(season, ''), nullif(stage, '')), '') as sub
      from sponsor_cards
      where strpos(lower(name), q) > 0 or strpos(lower(contact_name), q) > 0
      order by (lower(name) like q || '%') desc, season desc, name
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'project' as kind, key as id, name as title, key as sub
      from pm_projects
      where strpos(lower(key), q) > 0 or strpos(lower(name), q) > 0
      order by (lower(key) like q || '%' or lower(name) like q || '%') desc, name
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'item' as kind, key as id, key || ' · ' || title as title, category as sub
      from pm_items
      where strpos(lower(key), q) > 0 or strpos(lower(title), q) > 0
      order by (lower(key) like q || '%' or lower(title) like q || '%') desc, (category = 'done'), updated_at desc
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'event' as kind, id::text as id, title, to_char(starts_at at time zone 'America/New_York', 'Mon DD, YYYY') as sub
      from ev_events
      where kind = 'event' and (strpos(lower(title), q) > 0 or strpos(lower(location), q) > 0)
      order by (lower(title) like q || '%') desc, starts_at desc
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;


  begin
    out := out || public.search_events_extra(p_q, n);
  exception when insufficient_privilege or undefined_table or undefined_column or undefined_function then null;
  end;
  return out;
end;
$$;


-- ---- grants -------------------------------------------------------------------------------------------
revoke execute on function public.ev_runs_schedule(uuid), public.ev_sees_schedule(uuid), public.ev_runs_poll(uuid), public.ev_sees_poll(uuid),
  public.evx_require_creator(), public.evx_require_runs_schedule(uuid), public.evx_require_runs_poll(uuid),
  public.evx_log_about(uuid, uuid, uuid, text, uuid, jsonb), public.evx_clean_invite(jsonb, boolean), public.evx_eligible(jsonb, uuid),
  public.evx_notify(uuid[], text, text, text), public.evx_when(timestamptz, text), public.evx_sync_schedule_invitees(uuid),
  public.evx_sync_poll_invitees(uuid), public.ev_save_poll(uuid, jsonb), public.ev_set_poll_open(uuid, boolean), public.ev_delete_poll(uuid),
  public.ev_save_availability(uuid, jsonb, text), public.ev_poll_results(uuid), public.ev_decide_poll(uuid, uuid),
  public.ev_save_schedule(uuid, jsonb), public.ev_publish_schedule(uuid, text, boolean), public.ev_delete_schedule(uuid),
  public.evx_apply_roles(uuid, jsonb, boolean), public.evx_shift_changed(uuid, boolean, boolean, text), public.ev_save_shift(uuid, jsonb),
  public.ev_save_roles(uuid, jsonb), public.ev_delete_shift(uuid), public.evx_rule_dates(jsonb), public.evx_generate_series(uuid, date),
  public.ev_save_series(uuid, jsonb, date), public.ev_delete_series(uuid), public.evx_conflicts(uuid, timestamptz, timestamptz, uuid),
  public.evx_promote(uuid), public.evx_check_place(ev_shift_roles, uuid, boolean), public.ev_sign_up(uuid, text),
  public.ev_cancel_commitment(uuid, text), public.ev_assign(uuid, uuid, boolean), public.ev_propose(uuid, jsonb),
  public.ev_publish_proposals(uuid), public.ev_clear_proposals(uuid), public.ev_answer_assignment(uuid, boolean, text),
  public.ev_decide_signup(uuid, boolean), public.ev_move_commitment(uuid, uuid), public.ev_offer_swap(uuid, uuid, text),
  public.ev_answer_swap(uuid, boolean), public.ev_withdraw_swap(uuid), public.ev_schedule_conflicts(uuid), public.ev_my_conflicts(),
  public.ev_copy_schedule(uuid, date, text, boolean), public.ev_save_list(uuid, jsonb), public.ev_run_scheduled(boolean),
  public.evx_not_a_shift(uuid), public.evx_save_event_064(uuid, jsonb), public.evx_delete_event_064(uuid), public.ev_save_event(uuid, jsonb),
  public.ev_delete_event(uuid), public.schedules_link_describe(uuid[]), public.schedules_link_search(text, int),
  public.search_events_extra(text, int)
  from public, anon;
revoke execute on function public.evx_save_event_064(uuid, jsonb), public.evx_delete_event_064(uuid), public.schedules_link_describe(uuid[]),
  public.schedules_link_search(text, int) from authenticated;
-- Row-level security calls these as the person.
grant execute on function public.ev_runs_schedule(uuid), public.ev_sees_schedule(uuid), public.ev_runs_poll(uuid), public.ev_sees_poll(uuid)
  to authenticated;
grant execute on function public.ev_save_poll(uuid, jsonb), public.ev_set_poll_open(uuid, boolean), public.ev_delete_poll(uuid),
  public.ev_save_availability(uuid, jsonb, text), public.ev_poll_results(uuid), public.ev_decide_poll(uuid, uuid),
  public.ev_save_schedule(uuid, jsonb), public.ev_publish_schedule(uuid, text, boolean), public.ev_delete_schedule(uuid),
  public.ev_save_shift(uuid, jsonb), public.ev_save_roles(uuid, jsonb), public.ev_delete_shift(uuid), public.ev_save_series(uuid, jsonb, date),
  public.ev_delete_series(uuid), public.ev_sign_up(uuid, text), public.ev_cancel_commitment(uuid, text), public.ev_assign(uuid, uuid, boolean),
  public.ev_propose(uuid, jsonb), public.ev_publish_proposals(uuid), public.ev_clear_proposals(uuid), public.ev_answer_assignment(uuid, boolean, text),
  public.ev_decide_signup(uuid, boolean), public.ev_move_commitment(uuid, uuid), public.ev_offer_swap(uuid, uuid, text),
  public.ev_answer_swap(uuid, boolean), public.ev_withdraw_swap(uuid), public.ev_schedule_conflicts(uuid), public.ev_my_conflicts(),
  public.ev_copy_schedule(uuid, date, text, boolean), public.ev_save_list(uuid, jsonb), public.ev_run_scheduled(boolean),
  public.ev_save_event(uuid, jsonb), public.ev_delete_event(uuid), public.search_events_extra(text, int)
  to authenticated;

select public.migration_done(75, '075_scheduling.sql');
