select public.migration_begin(187);

-- =============================================================================
-- NNN: event invitations, shifts and availability polls on Teams
-- =============================================================================
--
--   1. "Event invitations" and "Shifts and availability polls" can go out on Teams too, as the reminders do (153). Off until an
--      Admin ticks Teams for them in Admin -> Notifications. Email stays as it is. Each person can turn either way off for
--      themselves in My account. The same people are told, once each way, and the host's tick still decides whether anybody is.
--   2. On Teams the day, time and place stand under each other: a Teams row carries them as "card". An email's row has nothing new.
--   3. The Teams bot takes 25 messages in 5 minutes (Microsoft's limit for what it posts). Messages about events go to Teams
--      twenty in 5 minutes, after every other message, reminders first; the rest wait for the sender's next run. One that stopped
--      being true while it waited isn't sent.
--   4. An AI's words say "message" where they said "email", and My account there has the new choice.
-- =============================================================================

-- Off for everybody until an Admin ticks it, whatever is there now.
update public.app_settings set value = value #- '{events,event_invite,teams}' #- '{events,event_schedule,teams}' where key = 'notifications';

-- ---- who gets what -----------------------------------------------------------------------------------------------

/** Does the team send this kind of event message this way? Email is on unless it was turned off; Teams only when it was ticked, but for the reminders (153). */
create or replace function public.evx_sends(p_kind text, p_channel text)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((select value -> 'enabled' = 'true'::jsonb and case when p_channel = 'teams' and p_kind <> 'event_reminder' then coalesce(value -> 'events' -> p_kind -> p_channel = 'true'::jsonb, false)
    else (value -> 'events' -> p_kind -> p_channel) is distinct from 'false'::jsonb end from app_settings where key = 'notifications'), false);
$$;

/** ... and does this person take it? */
create or replace function public.evx_takes(p public.profiles, p_kind text, p_channel text)
returns boolean language sql immutable set search_path = public, pg_temp
as $$
  select case p_channel when 'teams' then p.notify_teams else p.notify_email end and (p.notify_events -> p_kind -> p_channel) is distinct from 'false'::jsonb;
$$;

/** What a Teams card says about an event: the sentence, and the day, time and place under it. */
create or replace function public.evx_card(e public.ev_events, p_said text, p_tz text default 'America/New_York')
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select jsonb_strip_nulls(jsonb_build_object('said', p_said, 'day', to_char(e.starts_at at time zone z, 'FMDay, FMMonth FMDD'),
    'time', to_char(e.starts_at at time zone z, 'FMHH12:MI AM') || case when e.ends_at is null then ''
      when (e.ends_at at time zone z)::date = (e.starts_at at time zone z)::date then ' to ' || to_char(e.ends_at at time zone z, 'FMHH12:MI AM') else ' to ' || evx_when(e.ends_at, z) end,
    'place', nullif(substr(evx_where(e), 5), ''))) from (select coalesce(p_tz, 'America/New_York') as z) t;
$$;

-- 158's; new: Teams. p_more may hold "card", which only the Teams rows get.
/** Queue one invitation message each way for each of these people, but whoever did it, if the team and the person take them. */
create or replace function public.evx_invite_mail(p_users uuid[], p_what text, p_details text, p_path text, p_more jsonb default '{}')
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_channel text;
begin
  foreach v_channel in array '{email,teams}'::text[] loop
    continue when not evx_sends('event_invite', v_channel);
    insert into notification_outbox (event, recipient_id, email, channel, payload)
    select 'event_invite', p.id, p.email, v_channel, case v_channel when 'teams' then p_more else p_more - 'card' end || jsonb_build_object('recipient_name', p.full_name,
      'recipient_id', p.id, 'what', p_what, 'details', p_details, 'actor', coalesce(my_display_name(), ''), 'app_path', p_path)
    from profiles p where p.id = any(p_users) and p.id is distinct from auth.uid() and is_member(p.id) and evx_takes(p, 'event_invite', v_channel)
    order by p.id;
  end loop;
end;
$$;

-- 158's; new: the card.
create or replace function public.evx_tell_moved(p_old public.ev_events, p_before uuid[])
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  e ev_events;
  v_people uuid[];
  v_was text := evx_when_where(p_old);
begin
  select * into e from ev_events where id = p_old.id;
  if e.id is null or e.cancelled_at is not null or p_old.cancelled_at is not null
     or (e.starts_at = p_old.starts_at and e.ends_at is not distinct from p_old.ends_at and e.location = p_old.location)
     or coalesce(e.ends_at, e.starts_at + interval '6 hours') < now() or coalesce(p_old.ends_at, p_old.starts_at + interval '6 hours') < now() then
    return 0;
  end if;
  select coalesce(array_agg(i.user_id), '{}') into v_people from ev_invitees i
  where i.event_id = e.id and i.user_id = any(p_before) and i.user_id is distinct from auth.uid() and evx_wants_reminder(e.id, i.user_id);
  if v_people = '{}' then return 0; end if;
  insert into os_notices (user_id, kind, ref_id, actor_name, title, body)
  select u, 'event_moved', e.id, coalesce(my_display_name(), ''), '', v_was from unnest(v_people) u
  -- moved again before they read it: "it was" stays what they knew
  on conflict (user_id, kind, ref_id) do update set created_at = now(), read_at = null, actor_name = excluded.actor_name,
    body = case when os_notices.read_at is null then os_notices.body else excluded.body end;
  perform evx_invite_mail(v_people, 'Moved: ' || e.title, coalesce(my_display_name(), 'Someone') || ' moved ' || e.title || '. It''s now ' || evx_when_where(e)
    || '. It was ' || v_was || '.' || case when e.ask_rsvp then ' If you answered, your answer stays: change it if you can''t come any more.' else '' end,
    'events/#/events/e/' || e.id, jsonb_build_object('starts_at', e.starts_at, 'card', evx_card(e, coalesce(my_display_name(), 'Someone') || ' moved it. It was ' || v_was || '.'
      || case when e.ask_rsvp then ' If you answered, your answer stays: change it if you can''t come any more.' else '' end)));
  perform evx_log(e.id, 'told_moved', null, jsonb_build_object('n', cardinality(v_people)));
  return cardinality(v_people);
end;
$$;

-- 158's; new: the card.
create or replace function public.ev_ask_again(p_event uuid)
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  e ev_events;
  v_people uuid[];
begin
  perform evx_require_runs(p_event);
  select * into e from ev_events where id = p_event for update;   -- two hosts at once: the second is told it's done
  if e.kind <> 'event' or not e.ask_rsvp then raise exception 'This event doesn''t ask people if they''re coming.'; end if;
  if e.cancelled_at is not null then raise exception 'This event was cancelled.'; end if;
  if e.starts_at <= now() then raise exception 'This event has already started.'; end if;
  if os_day(e.rsvp_asked_at) = os_today() then raise exception 'They were already reminded today. You can remind them again tomorrow.' using errcode = 'OS409'; end if;
  select coalesce(array_agg(i.user_id), '{}') into v_people from ev_invitees i
  where i.event_id = e.id and i.user_id is distinct from auth.uid() and evx_wants_reminder(e.id, i.user_id)
    and not exists (select 1 from ev_rsvps r where r.event_id = e.id and r.user_id = i.user_id);
  if v_people = '{}' then raise exception 'Everyone has answered.'; end if;
  update ev_events set rsvp_asked_at = now() where id = e.id;
  insert into os_notices (user_id, kind, ref_id, actor_name) select u, 'event_ask', e.id, coalesce(my_display_name(), '') from unnest(v_people) u
  on conflict (user_id, kind, ref_id) do update set created_at = now(), read_at = null, actor_name = excluded.actor_name;
  perform evx_invite_mail(v_people, 'Are you coming? ' || e.title, coalesce(my_display_name(), 'Someone') || ' would like to know if you can come to ' || e.title || ' on '
    || evx_when_where(e) || '. Open it and answer Going, Maybe or Can''t make it.', 'events/#/events/e/' || e.id,
    jsonb_build_object('card', evx_card(e, coalesce(my_display_name(), 'Someone') || ' would like to know if you can come.')));
  perform evx_log(e.id, 'asked_again', null, jsonb_build_object('n', cardinality(v_people)));
  return cardinality(v_people);
end;
$$;

-- 103's; new: through evx_invite_mail, so Teams too.
create or replace function public.evx_tell_invited(p_event uuid, p_cancelled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_who text := coalesce(my_display_name(), 'Someone');
  v_why text;
  e ev_events;
begin
  select * into e from ev_events where id = p_event;
  if e.id is null then return; end if;
  v_why := case when trim(e.cancel_note) <> '' then '. Why: ' || trim(e.cancel_note) else '.' end;
  perform evx_invite_mail(array(select user_id from ev_invitees where event_id = e.id and not excused), case when p_cancelled then 'Cancelled: ' else 'Back on: ' end || e.title,
    case when p_cancelled then v_who || ' cancelled ' || e.title || ' on ' || evx_when(e.starts_at) || v_why
      else e.title || ' is back on: ' || evx_when(e.starts_at) || case when e.location <> '' then ' at ' || e.location else '' end || '.' end,
    'events/#/events/e/' || e.id, jsonb_build_object('card', evx_card(e, case when p_cancelled then v_who || ' cancelled it' || v_why else 'It''s back on.' end)));
end;
$$;

-- 153's; new: the invitations go through evx_invite_mail, so Teams too.
create or replace function public.evx_save_event_064(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v ev_events;
  v_old ev_events;
  v_new uuid[];
  v_invite jsonb;
  v_cohosts uuid[];
  v_ask text;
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

  -- Tell the people newly invited, if the host asked for it.
  if coalesce((p ->> 'notify')::boolean, false) and array_length(v_new, 1) > 0 then
    v_ask := case when v.ask_rsvp then ' Let them know if you can make it.' else '' end;
    perform evx_invite_mail(v_new, 'You''re invited: ' || v.title,
      coalesce(my_display_name(), 'Someone') || ' invited you to ' || v.title || ' on ' || evx_when(v.starts_at) || case when v.location <> '' then ' at ' || v.location else '' end || '.' || v_ask,
      'events/#/events/e/' || v.id, jsonb_build_object('card', evx_card(v, coalesce(my_display_name(), 'Someone') || ' invited you.' || v_ask)));
  end if;

  -- 103: called off, or back on: tell everyone invited, unless it's already over.
  if p_id is not null and (v.cancelled_at is null) <> (v_old.cancelled_at is null)
     and coalesce(v.ends_at, v.starts_at + interval '6 hours') > now() then
    perform evx_tell_invited(v.id, v.cancelled_at is not null);
  end if;
  return to_jsonb(v);
end;
$$;

-- 075's; new: Teams.
/** Tell people about shifts and polls (event_schedule), each way the team and the person take them. Not whoever did it. */
create or replace function public.evx_notify(p_users uuid[], p_what text, p_details text, p_path text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_channel text;
begin
  foreach v_channel in array '{email,teams}'::text[] loop
    continue when not evx_sends('event_schedule', v_channel);
    insert into notification_outbox (event, recipient_id, email, channel, payload)
    select 'event_schedule', p.id, p.email, v_channel, jsonb_build_object('recipient_name', p.full_name, 'what', p_what, 'details', p_details,
      'actor', coalesce(my_display_name(), ''), 'app_path', p_path)
    from profiles p where p.id = any(p_users) and p.id is distinct from auth.uid() and is_member(p.id) and evx_takes(p, 'event_schedule', v_channel);
  end loop;
end;
$$;

-- 153's; new: a shift's reminder on Teams has a card.
create or replace function public.evx_remind(p_event uuid, p_users uuid[], p_kind text, p_channels text[], p_what text, p_details text, p_path text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  e ev_events;
  v_tz text;
  v_person profiles;
  v_channel text;
begin
  select * into e from ev_events where id = p_event;
  select tz into v_tz from ev_schedules where id = e.schedule_id;
  foreach v_channel in array p_channels loop
    continue when not evx_sends(p_kind, v_channel);
    for v_person in select * from profiles where id = any(p_users) and is_member(id) order by id loop
      if evx_takes(v_person, p_kind, v_channel) then
        insert into notification_outbox (event, recipient_id, email, channel, payload)
        values (p_kind, v_person.id, v_person.email, v_channel, jsonb_build_object(
          'recipient_name', v_person.full_name, 'recipient_id', v_person.id, 'what', p_what, 'details', p_details,
          'actor', '', 'app_path', p_path, 'event_id', p_event, 'starts_at', e.starts_at)
          || case when v_channel = 'teams' and p_kind = 'event_schedule' then jsonb_build_object('card', evx_card(e, 'You''re on this shift. Can''t make it? Give it to someone in Events.', v_tz)) else '{}' end);
      end if;
    end loop;
  end loop;
end;
$$;

-- 153's; new: the reminder the day before a shift goes to Teams too.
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
      perform evx_remind(e.id, v_people, 'event_schedule', array['email', 'teams'], 'Tomorrow: ' || e.title, 'Reminder: you''re on ' || e.title || ' ' || evx_when(e.starts_at, s.tz)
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

-- ---- sending -----------------------------------------------------------------------------------------------------

-- 158's; new: tomorrow's shift, on Teams.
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
    if v_said like 'Moved: %' and e.starts_at is distinct from (p_payload ->> 'starts_at')::timestamptz then return 'The event was moved again.'; end if;
    if v_said like 'Are you coming? %' and (not evx_wants_reminder(e.id, (p_payload ->> 'recipient_id')::uuid)
       or exists (select 1 from ev_rsvps where event_id = e.id and user_id = (p_payload ->> 'recipient_id')::uuid)) then return 'They have answered.'; end if;
  elsif p_event = 'event_reminder' then
    select * into e from ev_events where id = (p_payload ->> 'event_id')::uuid;
    if not found then return 'The event was deleted.'; end if;
    if e.cancelled_at is not null then return 'The event was cancelled.'; end if;
    if e.starts_at is distinct from (p_payload ->> 'starts_at')::timestamptz then return 'The event was moved.'; end if;
    if e.starts_at <= now() then return 'The event has already started.'; end if;
    if not e.remind_hour then return 'The host turned the reminder off.'; end if;
    if not evx_wants_reminder(e.id, (p_payload ->> 'recipient_id')::uuid) then return 'They aren''t invited any more, or can''t come.'; end if;
  elsif p_event = 'event_schedule' and p_payload ? 'card' then   -- tomorrow's shift on Teams, where it may have to wait
    select * into e from ev_events where id = (p_payload ->> 'event_id')::uuid;
    if not found then return 'The shift was deleted.'; end if;
    if e.cancelled_at is not null then return 'The shift was cancelled.'; end if;
    if e.starts_at is distinct from (p_payload ->> 'starts_at')::timestamptz then return 'The shift was moved.'; end if;
    if e.starts_at <= now() then return 'The shift has already started.'; end if;
    if not exists (select 1 from ev_commitments where event_id = e.id and user_id = (p_payload ->> 'recipient_id')::uuid and status in ('pending', 'confirmed')) then return 'They aren''t on the shift any more.'; end if;
  end if;
  return '';
end;
$$;

-- 153's; new: messages about events go to Teams twenty in 5 minutes, and only while they're true. (The sender takes them one at a time.)
create or replace function public.claim_notifications(p_limit int)
returns setof public.notification_outbox
language plpgsql security definer set search_path = public, pg_temp
as $$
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
  update notification_outbox set status = 'cancelled', error = left('Not sent again: ' || notification_outdated(event, request_id, payload), 1000)
  where status = 'pending' and attempts > 0 and send_after <= now() and notification_outdated(event, request_id, payload) <> '';

  -- an event's reminder is only worth sending while the event is still at that time, the first try too; on Teams the others may have waited as well
  update notification_outbox set status = 'cancelled', error = left('Not sent: ' || notification_outdated(event, request_id, payload), 1000)
  where status = 'pending' and (event = 'event_reminder' or channel = 'teams' and event in ('event_invite', 'event_schedule')) and send_after <= now() and notification_outdated(event, request_id, payload) <> '';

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
    where status = 'pending' and send_after <= now() and not (v_full and channel = 'teams' and event in ('event_invite', 'event_schedule', 'event_reminder'))
    -- those after everything else, the reminders first
    order by case when channel <> 'teams' then 0 when event = 'event_reminder' then 1 when event in ('event_invite', 'event_schedule') then 2 else 0 end, id limit p_limit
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

-- ---- an AI -------------------------------------------------------------------------------------------------------

-- 177's; new: Teams for both.
create or replace function public.aix_messages()
returns table(key text, app text, what text, channels text[], by_default boolean, email_default boolean) language sql stable set search_path = public, pg_temp
as $$
  with s as (select (select value from app_settings where key = 'ledger') ->> 'showStepsInOrders' as steps, coalesce((select value -> 'rules' from app_settings where key = 'workflow'), '[]') as rules)
  select v.key, v.app, v.what, v.channels, v.by_default, v.email_default from s, lateral (values
    (1, 'submitted', 'Orders', 'A request needs your approval', '{email,teams}'::text[], false, null::boolean, has_permission('request.review') or has_permission('workflow.edit') or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(s.rules) = 'array' then s.rules else '[]' end) r where (r -> 'disabled') is distinct from 'true' and r -> 'then' -> 'people' ? auth.uid()::text)),
    (2, 'ready_to_order', 'Orders', 'A request is approved and ready to order', '{email,teams}', false, null, has_permission('request.order')),
    (3, 'approved', 'Orders', 'Your request was approved', '{inbox,email,teams}', false, null, true),
    (4, 'changes_requested', 'Orders', 'Changes were requested on your request', '{email,teams}', false, null, true),
    (5, 'rejected', 'Orders', 'Your request was rejected', '{inbox,email,teams}', false, null, true),
    (6, 'cancelled', 'Orders', 'Your approved request was cancelled before ordering', '{inbox,email,teams}', false, null, true),
    (7, 'ordered', 'Orders', 'Your request was ordered', '{inbox,email,teams}', false, null, true),
    (8, 'received', 'Orders', 'Your request arrived', '{inbox,email,teams}', false, null, true),
    (9, 'purchase_step', 'Orders', 'Your approved request (or one you watch) moves to another purchasing step', '{email,teams}', false, null, s.steps in ('requester', 'team')),
    (10, 'items_changed', 'Orders', 'The Treasurer changed the items on your request', '{email,teams}', false, null, true),
    (11, 'request_update', 'Orders', 'A request you watch changes status', '{inbox,email,teams}', false, null, true),
    (12, 'project_update', 'Workbench', 'All Workbench messages', '{email,teams}', false, null, pm_can_open()),
    (13, 'event_invite', 'Events', 'You''re invited to an event or a "Find a time" poll, or an event is cancelled', '{email,teams}', true, null, true),
    (14, 'event_reminder', 'Events', 'An event you''re invited to starts in an hour', '{email,teams}', true, null, true),
    (15, 'event_schedule', 'Events', 'You were put on a shift, or a shift you signed up for changed', '{email,teams}', true, null, true),
    (16, 'sponsor_update', 'Sponsors', 'You''re made the lead for a sponsor, or a card you watch moves or gets a note', '{inbox,email,teams}', false, null, has_permission('sponsors.view') or has_permission('sponsors.edit')),
    (17, 'eval_update', 'Solar Evals', 'News about evaluations you take part in', '{email,teams}', false, null, true),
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
$$;

-- 177's; new: on Teams, event invitations and shifts are off until they're ticked.
create or replace function public.aix_message_team(p_key text, p_channel text, p_default boolean)
returns boolean language sql stable set search_path = public, pg_temp
as $$ select case when not ai_team_only() then null when p_channel not in ('email', 'teams') then true when p_default and not (p_channel = 'teams' and p_key in ('event_invite', 'event_schedule')) then coalesce((value -> 'events' -> p_key -> p_channel) <> 'false', true) else coalesce((value -> 'events' -> p_key -> p_channel) = 'true', false) end from (select (select value from app_settings where key = 'notifications') as value) x $$;

-- 177's; new: "message", since it may be email, Teams or both.
create or replace function public.aix_events_email_poll_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare p ev_polls; v jsonb; n jsonb; v_who jsonb;
begin
  perform ai_team_only();
  if a ? 'poll' then select * into p from ev_polls where id = aix_ev_id('poll', a ->> 'poll'); end if;
  v := aix_ev_poll_fields(a - 'note', p);
  n := case when p.id is null then '{"day_start": 960, "day_end": 1260, "length_min": 60}' else aix_ev_poll_form(p) end || v;
  v_who := ai_invite_names(n -> 'invite', array(select user_id from ev_poll_invitees where poll_id = p.id));
  if v_who = '[]' then raise exception 'Nobody new is asked by this, so nobody would be told. Use events_save_poll.'; end if;
  return jsonb_build_object('title', case when p.id is null then 'Make this poll and tell the people asked?' else 'Save this poll and tell the people newly asked?' end, 'yes', 'Save and tell them', 'name', n ->> 'title', 'link', case when p.id is not null then 'events/#/events/poll/' || p.id end,
    'rows', case when p.id is null then aix_says_rows(aix_ev_poll_says(n)) else (select aix_says_rows(jsonb_object_agg(k, x), aix_ev_poll_says(aix_ev_poll_form(p))) from jsonb_each_text(aix_ev_poll_says(n)) y(k, x) where x is distinct from aix_ev_poll_says(aix_ev_poll_form(p)) ->> k) end,
    'items', v_who, 'warning', aix_told('A message goes to ' || jsonb_array_length(v_who) || ' ' || case jsonb_array_length(v_who) when 1 then 'person' else 'people' end || ': the names below.'), 'print', to_jsonb(p), 'fields', aix_ev_ids(a) || case when p.id is not null then jsonb_build_object('poll', p.id) else '{}' end) || case when p.id is not null then jsonb_build_object('record', jsonb_build_object('table', 'ev_polls', 'id', p.id)) else '{}' end;
end;
$$;

-- 177's; new: "message", since it may be email, Teams or both.
create or replace function public.aix_events_save_and_tell_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e ev_events; v jsonb; n jsonb; v_new jsonb; v_moved boolean; v_still jsonb := '[]'; v_items jsonb;
begin
  perform ai_team_only();
  if a ? 'event' then select * into e from ev_events where id = aix_ev_id('event', a ->> 'event'); end if;
  v := aix_ev_fields(a - 'note', e);
  n := case when e.id is null then v else aix_ev_form(e) || v end;
  v_new := ai_invite_names(n -> 'invite', array(select user_id from ev_invitees where event_id = e.id));
  v_moved := e.id is not null and (n ->> 'starts_at' is distinct from to_jsonb(e.starts_at) #>> '{}' or n ->> 'ends_at' is distinct from to_jsonb(e.ends_at) #>> '{}' or n ->> 'location' is distinct from e.location);
  if v_moved then select coalesce(jsonb_agg(aix_name(i.user_id) || ' (it moved)' order by aix_name(i.user_id)), '[]') into v_still from ev_invitees i where i.event_id = e.id and i.user_id <> auth.uid() and not i.excused
    and not exists (select 1 from ev_rsvps r where r.event_id = e.id and r.user_id = i.user_id and r.answer = 'no'); end if;
  v_items := v_new || v_still;
  if v_items = '[]' and not (aix_ev_soon(n) and (e.id is null or n is distinct from aix_ev_form(e))) then raise exception 'Nobody new is invited and nothing moved, so nobody would be told. Use events_save.'; end if;
  return jsonb_strip_nulls(jsonb_build_object('title', case when e.id is null then 'Make this event and tell the people invited?' else 'Change this event and tell people?' end, 'yes', 'Save and tell them', 'name', n ->> 'title', 'link', case when e.id is not null then 'events/#/events/e/' || e.id end,
    'rows', case when e.id is null then aix_says_rows(aix_ev_says(v)) else aix_says_rows(aix_ev_says(v) , aix_ev_says(aix_ev_form(e))) end, 'items', v_items,
    'warning', btrim(case when v_items <> '[]' then aix_told('A message goes to ' || jsonb_array_length(v_items) || ' ' || case jsonb_array_length(v_items) when 1 then 'person' else 'people' end || ': the names below.') else '' end || aix_ev_soon_says(n)), 'print', case when e.id is not null then ai_version(aix_ev_form(e)) end,
    'record', case when e.id is not null then jsonb_build_object('table', 'ev_events', 'id', e.id) end, 'fields', aix_ev_ids(a) || case when e.id is not null then jsonb_build_object('event', e.id) else '{}' end));
end;
$$;

-- 177's; new: "message", since it may be email, Teams or both.
create or replace function public.aix_events_remind_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e ev_events; v jsonb;
begin
  perform ai_team_only();
  select * into e from ev_events where id = aix_ev_id('event', a ->> 'event');
  if not ev_runs(e.id) then raise exception 'Only the event''s host, its co-hosts or an Admin can do that.'; end if;
  select coalesce(jsonb_agg(aix_name(i.user_id) order by aix_name(i.user_id)), '[]') into v from ev_invitees i where i.event_id = e.id and not i.excused and i.user_id <> auth.uid() and is_member(i.user_id) and not exists (select 1 from ev_rsvps r where r.event_id = e.id and r.user_id = i.user_id);
  return jsonb_build_object('title', 'Remind the people who haven''t answered?', 'yes', 'Remind them', 'name', e.title, 'link', 'events/#/events/e/' || e.id, 'rows', aix_rows('When', ai_when(e.starts_at), 'No answer yet', jsonb_array_length(v) || ' people'), 'items', v,
    'warning', aix_told('They are asked in their Inbox and by message. Once a day at most.'), 'record', jsonb_build_object('table', 'ev_events', 'id', e.id), 'fields', a || jsonb_build_object('event', e.id));
end;
$$;

-- 177's; new: "message", since it may be email, Teams or both.
create or replace function public.aix_events_repeat_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := aix_ev_fields(a - array['note', 'until', 'skip', 'email'], null); t jsonb; v_mail boolean := coalesce((a ->> 'email')::boolean, false);
begin
  perform ai_team_only();
  t := aix_ev_weekly((v ->> 'starts_at')::timestamptz, (v ->> 'ends_at')::timestamptz, (a ->> 'until')::date, coalesce(a -> 'skip', '[]'));
  if (v ->> 'starts_at')::timestamptz <= now() then raise exception 'The first date, %, is in the past. Give a start that is still to come.', ai_when((v ->> 'starts_at')::timestamptz); end if;
  if t = '[]' then raise exception 'There is no date left in that.'; end if;
  return jsonb_build_object('title', 'Make this event every week?', 'yes', 'Make ' || jsonb_array_length(t) || case jsonb_array_length(t) when 1 then ' event' else ' events' end, 'name', v ->> 'title', 'rows', aix_says_rows(aix_ev_says(v)) || aix_rows('Every week until', to_char((a ->> 'until')::date, 'FMMon FMDD, YYYY'), 'Not on', (select string_agg(to_char(aix_day(d), 'FMMon FMDD, YYYY'), ', ') from aix_texts(a -> 'skip') d)), 'fields', aix_ev_ids(a),
    'items', (select jsonb_agg(ai_when((x ->> 'starts_at')::timestamptz) order by x ->> 'starts_at') from jsonb_array_elements(t) x), 'warning', nullif(concat_ws(' ', case when v_mail then aix_told('One message goes to the ' || jsonb_array_length(ai_invite_names(v -> 'invite')) || ' people invited.') end, case when jsonb_array_length(t) = 26 then 'At most 26 at once: later weeks are made separately.' end, nullif(btrim(aix_ev_soon_says(v || (t -> 0))), '')), ''));
end;
$$;

-- 177's; new: "message", since it may be email, Teams or both.
create or replace function public.aix_events_publish_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare s ev_schedules; k text := a ->> 'what'; v jsonb := '[]'; v_mail boolean := coalesce((a ->> 'email')::boolean, false);
begin
  perform ai_team_only();
  select * into s from ev_schedules where id = aix_ev_id('schedule', a ->> 'schedule');
  if not ev_runs_schedule(s.id) then raise exception 'Only the schedule''s organizers or an Admin can do that.'; end if;
  if k <> 'publish' then perform aix_not_with(a, '{email}', k); end if;
  if (k = 'publish' and s.status <> 'draft') or (k = 'reopen' and s.status <> 'closed') or (k = 'close' and s.status <> 'published') or (k = 'back_to_draft' and s.status = 'draft') then raise exception 'That schedule is %.', s.status; end if;
  if k = 'suggestions' then
    select coalesce(jsonb_agg(aix_name(c.user_id) || ': ' || e.title || ', ' || ai_when(e.starts_at) order by e.starts_at, aix_name(c.user_id)), '[]') into v from ev_commitments c join ev_events e on e.id = c.event_id where c.schedule_id = s.id and c.status = 'proposed';
    if v = '[]' then raise exception 'There are no suggestions on this schedule.'; end if;
  elsif k = 'publish' then v := (select coalesce(jsonb_agg(e.title || ', ' || ai_when(e.starts_at) order by e.starts_at), '[]') from ev_events e where e.schedule_id = s.id and e.cancelled_at is null); end if;
  return jsonb_build_object('title', case k when 'publish' then 'Publish these shifts?' when 'suggestions' then 'Give out the suggested shifts?' when 'close' then 'Close sign-up?' when 'reopen' then 'Open sign-up again?' else 'Make it a draft again?' end, 'yes', case k when 'publish' then 'Publish' when 'suggestions' then 'Give them out' when 'close' then 'Close it' when 'reopen' then 'Open it' else 'Back to draft' end,
    'name', s.title, 'link', 'events/#/events/s/' || s.id, 'before', initcap(s.status), 'after', case k when 'suggestions' then null when 'close' then 'Closed' when 'back_to_draft' then 'Draft' else 'Published' end, 'rows', aix_rows('Asked', aix_ev_invited(s.invite)), 'items', v,
    'warning', case when k = 'suggestions' then aix_told('Everybody on the list is told.') when k = 'publish' and v_mail then aix_told('A message goes to the ' || (select count(*) from ev_schedule_invitees where schedule_id = s.id) || ' people asked.') when k = 'publish' then 'The people asked see it in Events. Nobody gets a message.' end,
    'record', jsonb_build_object('table', 'ev_schedules', 'id', s.id), 'fields', a || jsonb_build_object('schedule', s.id));
end;
$$;

update public.ai_abilities set description = replace(description, 'To email people use', 'To tell people use') where name = 'events_save';
update public.ai_abilities set description = replace(description, 'emailing the people', 'telling the people') where name in ('events_save_and_tell', 'events_email_poll');
update public.ai_abilities set description = replace(description, 'Nobody is emailed', 'Nobody gets a message') where name = 'events_save_poll';
update public.ai_abilities set title = 'Save a poll and tell people', words = words || ' email message' where name = 'events_email_poll' and words not like '% email message';
update public.ai_abilities set takes = jsonb_set(takes, '{props,email,description}', '"Send the people asked a message, when publishing"') where name = 'events_publish';
update public.ai_abilities set takes = jsonb_set(takes, '{props,email,description}', '"Send the people invited one message"') where name = 'events_repeat';

revoke execute on function public.evx_sends(text, text), public.evx_takes(public.profiles, text, text), public.evx_card(public.ev_events, text, text) from public, anon, authenticated;

select public.migration_done(187, '187_events_on_teams.sql');
