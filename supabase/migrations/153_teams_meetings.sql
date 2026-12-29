select public.migration_begin(153);

-- =============================================================================
-- A Teams link on events and shifts, and a reminder an hour before
-- =============================================================================
--
--   1. ev_events.teams_link: one Teams meeting address, checked here too (evx_is_teams_link: Microsoft's own meeting
--      addresses and nothing else). It's on the event, so exactly the people who can see the event can see it. Events
--      without one stay as they are. The log of messages (notification_outbox) never holds it: claim_notifications adds it
--      while a reminder is being sent.
--   2. ev_events.remind_hour: off unless the host ticks it. evx_remind_hour() queues "Event reminders" (event_reminder)
--      for the people invited who aren't excused and haven't said they can't come, by email and Teams as they chose.
--      ev_reminders remembers who was reminded of which start time: nobody gets it twice. If the event is cancelled or
--      moved before the message goes out, it isn't sent; after a move, the new time gets a reminder of its own.
--      Times are compared as moments, so the clock changes make no difference.
--   3. The reminder the day before a shift carries the shift's Teams link. It also reaches the person whose visit to
--      Events set the reminders off; they were skipped until now.
-- =============================================================================

-- ---- 1. the link ------------------------------------------------------------------------------------------------

/** Is this the address of a Teams meeting, on Microsoft's own sites? orders/js/events/teams.js has the same rule. */
create or replace function public.evx_is_teams_link(p text)
returns boolean language sql immutable set search_path = public, pg_temp
as $$
  select coalesce(length(p) <= 1000
    and (p ~* '^https://(teams\.microsoft\.com|teams\.cloud\.microsoft|teams\.live\.com)/meet/[a-z0-9]+(\?[a-z0-9%=&._~-]*)?$'
      or p ~* '^https://(teams\.microsoft\.com|teams\.cloud\.microsoft)/l/meetup-join/19(:|%3a)[a-z0-9%@._~-]+/[0-9]+(\?[a-z0-9%=&:@._~-]*)?$'), false);
$$;

/** What the form sent, tidied: '' for none. Refuses anything else. */
create or replace function public.evx_teams_link(p text)
returns text language plpgsql immutable set search_path = public, pg_temp
as $$
declare v text := trim(both from regexp_replace(coalesce(p, ''), '^\s+|\s+$', '', 'g'));
begin
  if v <> '' and not evx_is_teams_link(v) then
    raise exception 'That isn''t a Teams meeting. In Teams, open the meeting and choose Copy link, then paste it here.';
  end if;
  return v;
end;
$$;

alter table public.ev_events
  add column if not exists teams_link text not null default '',
  add column if not exists remind_hour boolean not null default false;
alter table public.ev_events drop constraint if exists ev_events_teams_link_check;
alter table public.ev_events add constraint ev_events_teams_link_check check (teams_link = '' or evx_is_teams_link(teams_link));

-- 103's event save; new: teams_link and remind_hour.
create or replace function public.evx_save_event_064(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v ev_events;
  v_old ev_events;
  v_new uuid[];
  v_invite jsonb;
  v_cohosts uuid[];
  v_settings jsonb := (select value from app_settings where key = 'notifications');
  v_person profiles;
  v_when text;
  v_link text := evx_teams_link(p ->> 'teams_link');
begin
  perform evx_require_member();
  if p_id is null then
    if not has_permission('events.create') and not is_admin() then
      raise exception 'Your role can''t create events (it needs "Create events").' using errcode = '42501';
    end if;
  else
    v_old := evx_require_runs(p_id);
  end if;
  p := coalesce(p, '{}');

  if p ? 'invite' then
    v_invite := coalesce(evx_clean_invite(p -> 'invite'), '{}');
    if v_invite = '{}' then raise exception 'Choose who''s invited (everyone, anyone with the link, or some divisions, subsystems, positions or people).'; end if;
  end if;
  if p ? 'cohosts' then
    select coalesce(array_agg(distinct x::uuid), '{}') into v_cohosts
    from jsonb_array_elements_text(case when jsonb_typeof(p -> 'cohosts') = 'array' then p -> 'cohosts' else '[]' end) x
    where is_member(x::uuid);
  end if;

  if p_id is null then
    insert into ev_events (title, category_id, starts_at, ends_at, location, notes, invite, ask_rsvp, allow_walkins, questions,
                           late_after_min, host_id, cohosts, created_by, teams_link, remind_hour)
    values (trim(coalesce(p ->> 'title', '')), nullif(p ->> 'category_id', '')::uuid,
            coalesce(nullif(p ->> 'starts_at', '')::timestamptz, now()), nullif(p ->> 'ends_at', '')::timestamptz,
            trim(coalesce(p ->> 'location', '')), coalesce(p ->> 'notes', ''), coalesce(v_invite, '{"all": true}'),
            coalesce((p ->> 'ask_rsvp')::boolean, true), coalesce((p ->> 'allow_walkins')::boolean, true),
            evx_questions(p -> 'questions'), nullif(p ->> 'late_after_min', '')::int,
            coalesce(nullif(p ->> 'host_id', '')::uuid, auth.uid()), coalesce(v_cohosts, '{}'), auth.uid(),
            v_link, coalesce((p ->> 'remind_hour')::boolean, false))
    returning * into v;
    insert into ev_secrets (event_id) values (v.id);
    perform evx_log(v.id, 'created', null, jsonb_build_object('title', v.title));
  else
    update ev_events set
      title = case when p ? 'title' then trim(coalesce(p ->> 'title', '')) else title end,
      category_id = case when p ? 'category_id' then nullif(p ->> 'category_id', '')::uuid else category_id end,
      starts_at = case when p ? 'starts_at' then coalesce(nullif(p ->> 'starts_at', '')::timestamptz, starts_at) else starts_at end,
      ends_at = case when p ? 'ends_at' then nullif(p ->> 'ends_at', '')::timestamptz else ends_at end,
      location = case when p ? 'location' then trim(coalesce(p ->> 'location', '')) else location end,
      notes = case when p ? 'notes' then coalesce(p ->> 'notes', '') else notes end,
      invite = coalesce(v_invite, invite),
      ask_rsvp = coalesce((p ->> 'ask_rsvp')::boolean, ask_rsvp),
      allow_walkins = coalesce((p ->> 'allow_walkins')::boolean, allow_walkins),
      questions = case when p ? 'questions' then evx_questions(p -> 'questions') else questions end,
      late_after_min = case when p ? 'late_after_min' then nullif(p ->> 'late_after_min', '')::int else late_after_min end,
      host_id = case when p ? 'host_id' then coalesce(nullif(p ->> 'host_id', '')::uuid, host_id) else host_id end,
      cohosts = coalesce(v_cohosts, cohosts),
      teams_link = case when p ? 'teams_link' then v_link else teams_link end,
      remind_hour = coalesce((p ->> 'remind_hour')::boolean, remind_hour),
      cancelled_at = case when p ? 'cancelled' then case when (p ->> 'cancelled')::boolean then coalesce(cancelled_at, now()) end else cancelled_at end,
      cancel_note = case when p ? 'cancel_note' then left(coalesce(p ->> 'cancel_note', ''), 500) else cancel_note end,
      checkin_open = case when (p ->> 'cancelled')::boolean then false else checkin_open end,
      updated_at = now()
    where id = p_id
    returning * into v;
    perform evx_log(v.id, case when v.cancelled_at is not null and v_old.cancelled_at is null then 'cancelled'
                              when v.cancelled_at is null and v_old.cancelled_at is not null then 'uncancelled' else 'edited' end,
                    null, jsonb_build_object('title', v.title));
  end if;
  if v.host_id is not null and not is_member(v.host_id) then raise exception 'The host must be a team member.'; end if;

  v_new := case when v.cancelled_at is null then evx_sync_invitees(v.id) else '{}' end;

  -- Email the people newly invited (asked for, and notifications switched on for "Event invitations").
  if coalesce((p ->> 'notify')::boolean, false) and array_length(v_new, 1) > 0
     and v_settings is not null and (v_settings -> 'enabled') = 'true'::jsonb
     and (v_settings -> 'events' -> 'event_invite' -> 'email') is distinct from 'false'::jsonb then
    v_when := to_char(v.starts_at at time zone 'America/New_York', 'Dy Mon FMDD, FMHH12:MI AM');
    for v_person in select * from profiles where id = any(v_new) and id is distinct from auth.uid() loop
      if v_person.notify_email and (v_person.notify_events -> 'event_invite' -> 'email') is distinct from 'false'::jsonb then
        insert into notification_outbox (event, recipient_id, email, channel, payload)
        values ('event_invite', v_person.id, v_person.email, 'email', jsonb_build_object(
          'recipient_name', v_person.full_name,
          'what', 'You''re invited: ' || v.title,
          'details', coalesce(my_display_name(), 'Someone') || ' invited you to ' || v.title || ' on ' || v_when
                     || case when v.location <> '' then ' at ' || v.location else '' end || '.'
                     || case when v.ask_rsvp then ' Let them know if you can make it.' else '' end,
          'actor', coalesce(my_display_name(), ''),
          'app_path', 'events/#/events/e/' || v.id));
      end if;
    end loop;
  end if;

  -- 103: called off, or back on: tell everyone invited, unless it's already over.
  if p_id is not null and (v.cancelled_at is null) <> (v_old.cancelled_at is null)
     and coalesce(v.ends_at, v.starts_at + interval '6 hours') > now() then
    perform evx_tell_invited(v.id, v.cancelled_at is not null);
  end if;
  return to_jsonb(v);
end;
$$;

-- 075's shift save; new: teams_link.
create or replace function public.ev_save_shift(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o ev_events;
  v ev_events;
  s ev_schedules;
  v_moved boolean := false;
  v_link text := evx_teams_link(p ->> 'teams_link');
begin
  p := coalesce(p, '{}');
  if p_id is null then
    s := evx_require_runs_schedule(nullif(p ->> 'schedule_id', '')::uuid);
    insert into ev_events (kind, schedule_id, title, shift_label, category_id, starts_at, ends_at, location, notes, invite, ask_rsvp,
                           allow_walkins, questions, late_after_min, host_id, cohosts, created_by, teams_link)
    values ('shift', s.id, left(s.title || case when trim(coalesce(p ->> 'label', '')) <> '' then ' · ' || trim(p ->> 'label') else '' end, 120),
            trim(coalesce(p ->> 'label', '')), s.category_id, (p ->> 'starts_at')::timestamptz, (p ->> 'ends_at')::timestamptz,
            coalesce(nullif(trim(p ->> 'location'), ''), s.location), coalesce(p ->> 'notes', ''), '{}', false, true, s.questions, s.late_after_min,
            s.host_id, s.cohosts, auth.uid(), v_link)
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
      teams_link = case when p ? 'teams_link' then v_link else teams_link end,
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

-- ---- 2. reminders -----------------------------------------------------------------------------------------------

/** Who was reminded of which start time. */
create table if not exists public.ev_reminders (
  event_id   uuid not null references public.ev_events (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  starts_at  timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (event_id, user_id, starts_at)
);
create index if not exists ev_reminders_user_idx on public.ev_reminders (user_id);
alter table public.ev_reminders enable row level security;
revoke all on public.ev_reminders from public, anon, authenticated;
create index if not exists ev_events_remind_idx on public.ev_events (starts_at) where remind_hour and cancelled_at is null;

/** Invited, on the team, not excused, and hasn't said they can't come. */
create or replace function public.evx_wants_reminder(p_event uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select is_member(p_user)
    and exists (select 1 from ev_invitees where event_id = p_event and user_id = p_user and not excused)
    and not exists (select 1 from ev_rsvps where event_id = p_event and user_id = p_user and answer = 'no');
$$;

/** " at NEB 100, or on Teams" */
create or replace function public.evx_where(e public.ev_events)
returns text language sql immutable set search_path = public, pg_temp
as $$
  select case when e.location <> '' then ' at ' || e.location else '' end
    || case when e.teams_link = '' then '' when e.location <> '' then ', or on Teams' else ' on Teams' end;
$$;

/**
 * Queue one reminder about an event for each of these people, the ways that are on for the team and for them. Unlike evx_notify,
 * whoever set this off gets theirs too: nobody "did" a reminder.
 */
create or replace function public.evx_remind(p_event uuid, p_users uuid[], p_kind text, p_channels text[], p_what text, p_details text, p_path text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_settings jsonb := (select value from app_settings where key = 'notifications');
  v_at timestamptz := (select starts_at from ev_events where id = p_event);
  v_person profiles;
  v_channel text;
begin
  if v_settings is null or (v_settings -> 'enabled') is distinct from 'true'::jsonb then return; end if;
  foreach v_channel in array p_channels loop
    continue when (v_settings -> 'events' -> p_kind -> v_channel) = 'false'::jsonb;
    for v_person in select * from profiles where id = any(p_users) and is_member(id) order by id loop
      if (case v_channel when 'teams' then v_person.notify_teams else v_person.notify_email end)
         and (v_person.notify_events -> p_kind -> v_channel) is distinct from 'false'::jsonb then
        insert into notification_outbox (event, recipient_id, email, channel, payload)
        values (p_kind, v_person.id, v_person.email, v_channel, jsonb_build_object(
          'recipient_name', v_person.full_name, 'recipient_id', v_person.id, 'what', p_what, 'details', p_details,
          'actor', '', 'app_path', p_path, 'event_id', p_event, 'starts_at', v_at));
      end if;
    end loop;
  end loop;
end;
$$;

/** Remind people of the events that start within the hour, when the host asked for it. (Tests pass their own "now".) */
create or replace function public.evx_remind_hour(p_now timestamptz default now())
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  e ev_events;
  v_people uuid[];
  n int := 0;
begin
  for e in select * from ev_events where remind_hour and kind = 'event' and cancelled_at is null
             and starts_at > p_now and starts_at <= p_now + interval '1 hour' loop
    perform evx_sync_invitees(e.id);   -- someone who joined the division today is invited too
    with new as (insert into ev_reminders (event_id, user_id, starts_at)
                 select e.id, i.user_id, e.starts_at from ev_invitees i where i.event_id = e.id and evx_wants_reminder(e.id, i.user_id)
                 on conflict do nothing returning user_id)
    select coalesce(array_agg(user_id), '{}') into v_people from new;
    if v_people <> '{}' then
      perform evx_remind(e.id, v_people, 'event_reminder', array['email', 'teams'], 'Starting soon: ' || e.title,
        e.title || ' starts ' || evx_when(e.starts_at) || evx_where(e) || '.', 'events/#/events/e/' || e.id);
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

-- On for the team, both ways; Admin -> Notifications changes that, and each person on My account.
update public.app_settings set value = jsonb_set(value, '{events,event_reminder}', '{"email": true, "teams": true}')
where key = 'notifications' and jsonb_typeof(value -> 'events') = 'object' and not (value -> 'events') ? 'event_reminder';

-- 075's timed work; new: the hour reminders, and the shift reminder goes through evx_remind (with the Teams link).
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
      perform evx_remind(e.id, v_people, 'event_schedule', array['email'], 'Tomorrow: ' || e.title, 'Reminder: you''re on ' || e.title || ' ' || evx_when(e.starts_at, s.tz)
        || evx_where(e) || '. Can''t make it? Give it to someone in Events.', 'events/#/events');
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

-- ---- sending ----------------------------------------------------------------------------------------------------

-- 149's; new: event_reminder.
create or replace function public.notification_outdated(p_event text, p_request uuid, p_payload jsonb)
returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  r        requests;
  e        ev_events;
  v_id     text;
  v_said   text := p_payload ->> 'what';
begin
  if p_request is not null then
    select * into r from requests where id = p_request;
    if not found then return 'The request was deleted.'; end if;
    if (case p_event
      when 'submitted' then r.status <> 'Submitted'
      when 'approved' then r.status not in ('Approved', 'Ordered', 'Received')
      when 'ready_to_order' then r.status <> 'Approved'
      when 'changes_requested' then r.status <> 'Changes Requested'
      when 'rejected' then r.status <> 'Rejected'
      when 'cancelled' then r.status <> 'Cancelled'
      when 'ordered' then r.status not in ('Ordered', 'Received')
      when 'received' then r.status <> 'Received'
      when 'request_update' then request_state(r) is distinct from p_payload ->> 'status'
      else false end)
    then return format('%s is now "%s".', r.request_number, r.status); end if;
  elsif p_event = 'event_invite' then
    v_id := substring(p_payload ->> 'app_path' from '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}');
    if v_id is null then return ''; end if;
    select * into e from ev_events where id = v_id::uuid;
    if not found then return 'The event was deleted.'; end if;
    if e.starts_at < now() then return 'The event has already started.'; end if;
    if v_said like 'Cancelled: %' and e.cancelled_at is null then return 'The event is back on.'; end if;
    if v_said not like 'Cancelled: %' and e.cancelled_at is not null then return 'The event was cancelled.'; end if;
  elsif p_event = 'event_reminder' then
    select * into e from ev_events where id = (p_payload ->> 'event_id')::uuid;
    if not found then return 'The event was deleted.'; end if;
    if e.cancelled_at is not null then return 'The event was cancelled.'; end if;
    if e.starts_at is distinct from (p_payload ->> 'starts_at')::timestamptz then return 'The event was moved.'; end if;
    if e.starts_at <= now() then return 'The event has already started.'; end if;
    if not e.remind_hour then return 'The host turned the reminder off.'; end if;
    if not evx_wants_reminder(e.id, (p_payload ->> 'recipient_id')::uuid) then return 'They aren''t invited any more, or can''t come.'; end if;
  end if;
  return '';
end;
$$;

-- 124's; new: event reminders that stopped being true aren't sent, and the Teams link is added for the sender.
create or replace function public.claim_notifications(p_limit int)
returns setof public.notification_outbox
language plpgsql security definer set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  r notification_outbox;
begin
  update notification_outbox o set status = 'cancelled', error = 'No longer waiting for approval when it was due.'
  from requests r
  where o.status = 'pending' and o.event = 'submitted' and o.request_id = r.id
    and (r.status <> 'Submitted' or coalesce((r.approval_plan ->> 'submitted_at')::timestamptz, o.created_at) > o.created_at);

  -- a new try, but it stopped being true while it waited (a first try goes out as it always did)
  update notification_outbox set status = 'cancelled', error = left('Not sent again: ' || notification_outdated(event, request_id, payload), 1000)
  where status = 'pending' and attempts > 0 and send_after <= now() and notification_outdated(event, request_id, payload) <> '';

  -- an event's reminder is only worth sending while the event is still at that time, the first try too
  update notification_outbox set status = 'cancelled', error = left('Not sent: ' || notification_outdated(event, request_id, payload), 1000)
  where status = 'pending' and event = 'event_reminder' and send_after <= now() and notification_outdated(event, request_id, payload) <> '';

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
    where status = 'pending' and send_after <= now()
    order by id limit p_limit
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
$$;

revoke execute on function public.evx_is_teams_link(text), public.evx_teams_link(text), public.evx_wants_reminder(uuid, uuid),
  public.evx_where(public.ev_events), public.evx_remind(uuid, uuid[], text, text[], text, text, text), public.evx_remind_hour(timestamptz)
  from public, anon, authenticated;

-- Same as 113, plus event_reminder: each person's own choice in My account.
create or replace function public.update_my_notification_events(p_events jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_clean jsonb;
begin
  if auth.uid() is null then raise exception 'You must be signed in.'; end if;
  if jsonb_typeof(coalesce(p_events, '{}')) <> 'object' then raise exception 'Choices must be a JSON object.'; end if;
  -- Keep only known events and true/false per channel.
  select coalesce(jsonb_object_agg(e.key, jsonb_strip_nulls(jsonb_build_object(
           'email', case when jsonb_typeof(e.value -> 'email') = 'boolean' then e.value -> 'email' end,
           'teams', case when jsonb_typeof(e.value -> 'teams') = 'boolean' then e.value -> 'teams' end,
           'inbox', case when jsonb_typeof(e.value -> 'inbox') = 'boolean' then e.value -> 'inbox' end))), '{}')
    into v_clean
  from jsonb_each(coalesce(p_events, '{}')) e
  where e.key in ('submitted', 'approved', 'ready_to_order', 'changes_requested', 'rejected', 'cancelled', 'ordered', 'received', 'purchase_step',
                  'items_changed', 'request_update', 'sponsor_update', 'project_update', 'eval_update', 'event_invite', 'event_schedule', 'event_reminder', 'sgaa_message')
    and jsonb_typeof(e.value) = 'object';
  update profiles set notify_events = v_clean where id = auth.uid();
end;
$$;

select public.migration_done(153, '153_teams_meetings.sql');
