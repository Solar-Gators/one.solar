select public.migration_begin(135);

-- =============================================================================
-- 134: safer accounts
-- =============================================================================
--
--   1. One person can cause at most 300 emails (and 300 Teams messages) in 24 hours; inviting the whole team is about 60.
--      Cancelled, moved and back-on messages have 150 of their own, so invitations never hold them up.
--      What's over it is held: it shows as failed in the notification log, which tells the Admins (113), who can send what
--      is still in date with one button. The planner is told. What the person did is saved, and still shows in people's
--      Inbox. Admins have no limit, nor have messages the site sends by itself.
--   2. Deleting an account deletes the login and what was only theirs. The profile stays with just the name on it, so
--      everything that points at it (comments, evaluations, orders, attendance…) keeps the name, for exactly the people who
--      could see it before. Boards and views they shared go to somebody who may manage them.
--   3. A name has at most 80 letters and can't be one somebody else on the team (or formerly on it) has. A change is kept
--      in the role history, at most 5 a day.
--   4. Sharing Workbench work with alumni needs to be able to see it. From a private Space only somebody who can edit there
--      may share, and it starts as a draft. The public page doesn't name a private Space.
--   5. Signed-out errors: one that's already in the list is still counted during a flood, what's left out is counted, at most
--      2,000 are kept, and old ones go by themselves.
--   6. Limits on what an order holds (far above any real one), 50 open drafts per person, and no links that run code.
--      Orders over a limit already can still be saved, as long as they don't grow.
--
--   No function's arguments change, so pages opened before this keep working.
-- =============================================================================

-- ---- 1. a day's messages per person ---------------------------------------------------------------------------------
alter table public.notification_outbox
  add column if not exists caused_by uuid,                       -- who was signed in; no foreign key: kept if the account goes
  add column if not exists held boolean not null default false;  -- over the day's limit: not sent
create index if not exists notification_outbox_caused_idx on public.notification_outbox (caused_by, channel, created_at) where caused_by is not null;

/** News about something people already count on: cancelled, moved, back on. (These words are the site's own: 075, 103.) */
create or replace function public.notification_is_change(p_event text, p_payload jsonb)
returns boolean
language sql immutable set search_path = pg_catalog
as $$
  select p_event in ('event_invite', 'event_schedule')
    and coalesce(p_payload ->> 'what', '') ~ '^(Cancelled|Back on|Shift cancelled|Shift moved|Shift changed|Taken off a shift): ';
$$;

create or replace function public.notification_sender_limit()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  -- Gmail stops at about 500 a day, for the whole team
  v_change boolean := notification_is_change(new.event, new.payload);
  v_limit  int := case when v_change then 150 else 300 end;
  v_sent   int;
  v_held   int;
begin
  new.caused_by := auth.uid();
  if new.caused_by is null or new.status <> 'pending' or is_admin() then return new; end if;
  perform pg_advisory_xact_lock(hashtext('team_message_limit'), hashtext(new.caused_by::text));   -- two pages at once count each other's
  select count(*) filter (where not held), count(*) filter (where held) into v_sent, v_held from notification_outbox
  where caused_by = new.caused_by and channel = new.channel and created_at > now() - interval '24 hours'
    and notification_is_change(event, payload) = v_change;
  if v_sent < v_limit then return new; end if;
  if v_held >= 1000 then   -- far past any real day: the log would only fill up
    perform set_config('onesolar.mail_dropped', (coalesce(nullif(current_setting('onesolar.mail_dropped', true), ''), '0')::int + 1)::text, true);
    return null;
  end if;
  perform set_config('onesolar.mail_held', (coalesce(nullif(current_setting('onesolar.mail_held', true), ''), '0')::int + 1)::text, true);
  new.status := 'failed';
  new.held := true;
  new.failed_at := now();
  new.error := format('Held: %s had already caused %s of these in 24 hours, the most one person can.', coalesce(nullif(my_display_name(), ''), 'this person'), v_limit);
  return new;
end;
$$;
-- (after the other two by name: a former member's message is never counted)
drop trigger if exists team_message_limit on public.notification_outbox;
create trigger team_message_limit before insert on public.notification_outbox
  for each row execute function public.notification_sender_limit();

-- Same as 124, plus: held back.
create or replace function public.notification_doubt(m public.notification_outbox)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select concat_ws(' ',
    case when m.held then 'It was held back: whoever caused it had sent too many in a day.' end,
    case when m.recipient_id is not null and is_former_member(m.recipient_id) then 'This person left the team.' end,
    case when m.maybe_arrived then 'It may have arrived already, so the person could get it twice.' end,
    nullif(notification_outdated(m.event, m.request_id, m.payload), ''));
$$;

/** Why a held message shouldn't go out any more ('' if it's still true). A shift message says which shift in its link (?shift=). */
create or replace function public.notification_held_outdated(m public.notification_outbox)
returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  c_uuid  constant text := '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  v_path  text := coalesce(m.payload ->> 'app_path', '');
  v_what  text := coalesce(m.payload ->> 'what', '');
  v_text  text := coalesce(m.payload ->> 'details', '');
  v_shift uuid := substring(v_path from '[?]shift=(' || c_uuid || ')')::uuid;
  v_id    uuid := substring(v_path from c_uuid)::uuid;
  v_why   text := notification_outdated(m.event, m.request_id, m.payload);
  e       ev_events;
  v_tz    text;
  v_place text;   -- the person's place on the shift
begin
  if v_why <> '' then return v_why; end if;
  if m.recipient_id is not null and is_former_member(m.recipient_id) then return 'This person left the team.'; end if;
  if m.maybe_arrived then return 'It may have arrived already.'; end if;
  if m.event = 'event_invite' and v_id is not null
     and not exists (select 1 from ev_invitees where event_id = v_id and user_id = m.recipient_id and not excused) then
    return 'They aren''t invited any more.';
  end if;
  if m.event <> 'event_schedule' then return ''; end if;

  if v_shift is not null then
    select * into e from ev_events where id = v_shift;
    if not found then return 'The shift was deleted.'; end if;
    if e.starts_at <= now() then return 'The shift is over.'; end if;
    if (e.cancelled_at is not null) <> (v_what like 'Shift cancelled: %') then return 'The shift was cancelled, or is back on.'; end if;
    select tz into v_tz from ev_schedules where id = e.schedule_id;
    if v_what <> 'Swap turned down' and position(evx_when(e.starts_at, v_tz) in v_text) = 0 then return 'The shift has another time now.'; end if;
    select status into v_place from ev_commitments
    where event_id = v_shift and user_id = m.recipient_id and status in ('requested', 'pending', 'confirmed', 'waitlisted') limit 1;
    return case
      when v_what like 'Shift cancelled: %' then ''
      when v_what like 'Can you take a shift? %' then case when exists (
        select 1 from ev_swaps where event_id = v_shift and to_user = m.recipient_id and status = 'offered') then '' else 'The shift isn''t on offer any more.' end
      when v_what like 'Sign-up to approve: %' then case when exists (
        select 1 from ev_commitments where event_id = v_shift and status = 'requested') then '' else 'Nobody is waiting for approval.' end
      when v_what like 'Can''t make it: %' then ''
      when v_what ~ '^(Taken off a shift|Not this time|Your shift was taken): ' then case when v_place is null then '' else 'They''re on the shift again.' end
      when v_what like 'Confirm your shift: %' then case when v_place = 'pending' then '' else 'There is nothing to confirm any more.' end
      when v_place is null then 'They aren''t on the shift any more.'
      else '' end;
  elsif v_path like '%?schedule=%' then
    if not exists (select 1 from ev_commitments c join ev_events x on x.id = c.event_id
                   where c.schedule_id = v_id and c.user_id = m.recipient_id and x.cancelled_at is null and x.starts_at > now()
                     and c.status = any (case when v_what like 'Confirm %' then '{pending}' else '{pending,confirmed}' end::text[])) then
      return 'They have no shifts left there.';
    end if;
  elsif v_path like '%/poll/%' then
    if not exists (select 1 from ev_polls where id = v_id and closed_at is null and (deadline is null or deadline > now())) then return 'The poll is over.'; end if;
  elsif v_path like '%/s/%' then
    if not exists (select 1 from ev_schedules where id = v_id and status = 'published')
       or (exists (select 1 from ev_events where schedule_id = v_id)
           and not exists (select 1 from ev_events where schedule_id = v_id and cancelled_at is null and starts_at > now())) then
      return 'The schedule is closed or over.';
    end if;
  elsif v_path like '%/e/%' then
    select * into e from ev_events where id = v_id;
    if not found or e.cancelled_at is not null or e.starts_at <= now() then return 'The event is over or cancelled.'; end if;
    select tz into v_tz from ev_polls where event_id = v_id order by closed_at desc nulls last limit 1;
    if position(evx_when(e.starts_at, v_tz) in v_text) = 0 then return 'The event has another time now.'; end if;
  else
    return 'It doesn''t say which shift it is about.';
  end if;
  return '';
end;
$$;

/**
 * What a held message is about: of those about the same thing for one person, only the latest goes out. About events that
 * is the event, shift or poll; messages about somebody else's place, and every other kind, are each a thing of their own.
 */
create or replace function public.notification_held_about(m public.notification_outbox)
returns text
language sql immutable set search_path = pg_catalog
as $$
  select concat_ws('|', m.recipient_id, m.channel, m.event, case
    when m.event in ('event_invite', 'event_schedule') and coalesce(m.payload ->> 'what', '') !~ '^(Can you take a shift[?]|Sign-up to approve:|Can''t make it:) '
      then m.payload ->> 'app_path'
    when m.request_id is not null then m.request_id::text || coalesce(m.payload ->> 'status', '')
    else m.payload::text end);
$$;

/**
 * Admin → Notifications → "Send held messages": everything held in the last 7 days that's still true, each once.
 * An invitation goes out with the event's time and place as they are now.
 */
create or replace function public.send_held_notifications(p_only_count boolean default false)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_all  bigint[];
  v_ids  bigint[];
begin
  perform require_permission('site.admin');
  perform pg_advisory_xact_lock(hashtext('send_held_notifications'));   -- two Admins at once: the second finds nothing left
  select coalesce(array_agg(id), '{}') into v_all from notification_outbox
  where held and status = 'failed' and due_at >= now() - interval '7 days';
  select coalesce(array_agg(o.id), '{}') into v_ids from notification_outbox o
  where o.id = any (v_all) and notification_held_outdated(o) = '' and not exists (   -- a later one says how it is now
    select 1 from notification_outbox x where x.recipient_id = o.recipient_id and x.id > o.id and x.event = o.event
      and (x.held or x.status in ('pending', 'sending', 'sent')) and notification_held_about(x) = notification_held_about(o));
  if not p_only_count then
    update notification_outbox o set status = 'pending', held = false, attempts = 0, error = '', failed_at = null, send_after = now(), retried_at = now(),
      payload = coalesce((
        select o.payload || jsonb_build_object('what', 'You''re invited: ' || e.title,
          'details', coalesce(nullif(o.payload ->> 'actor', ''), 'Someone') || ' invited you to ' || e.title || ' on ' || evx_when(e.starts_at)
                     || case when e.location <> '' then ' at ' || e.location else '' end || '.'
                     || case when e.ask_rsvp then ' Let them know if you can make it.' else '' end)
        from ev_events e where o.event = 'event_invite' and o.payload ->> 'what' like 'You''re invited: %'
          and o.payload ->> 'app_path' = 'events/#/events/e/' || e.id), o.payload)
    where o.id = any (v_ids) and o.held and o.status = 'failed';
  end if;
  return jsonb_build_object('sent', cardinality(v_ids), 'left_out', cardinality(v_all) - cardinality(v_ids));
end;
$$;

/** How much of the email I caused in the last minute is held (after sending shifts out, which returns only a count). */
create or replace function public.my_held_notifications()
returns int
language sql stable security definer set search_path = public, pg_temp
as $$
  select count(*)::int from notification_outbox where caused_by = auth.uid() and held and status = 'failed' and created_at > now() - interval '1 minute';
$$;

/** Tells the planner's page how much of the email this save caused waits for an Admin (email_held), or won't go (email_dropped). */
create or replace function public.evx_with_held(p_saved jsonb)
returns jsonb
language sql stable set search_path = pg_catalog
as $$
  select p_saved || jsonb_build_object('email_held', coalesce(nullif(current_setting('onesolar.mail_held', true), ''), '0')::int,
                                       'email_dropped', coalesce(nullif(current_setting('onesolar.mail_dropped', true), ''), '0')::int);
$$;

-- Same as 076, plus what's held.
create or replace function public.ev_save_event(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform set_config('onesolar.mail_held', '', true), set_config('onesolar.mail_dropped', '', true);
  if p_id is not null then perform evx_not_a_shift(p_id); end if;
  return evx_with_held(evx_save_event_064(p_id, evx_keep_joined(coalesce(p, '{}'), (select invite from ev_events where id = p_id))));
end;
$$;

create or replace function public.ev_save_poll(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform set_config('onesolar.mail_held', '', true), set_config('onesolar.mail_dropped', '', true);
  return evx_with_held(evx_save_poll_075(p_id, evx_keep_joined(coalesce(p, '{}'), (select invite from ev_polls where id = p_id))));
end;
$$;

create or replace function public.ev_save_schedule(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform set_config('onesolar.mail_held', '', true), set_config('onesolar.mail_dropped', '', true);
  return evx_with_held(evx_save_schedule_075(p_id, evx_keep_joined(coalesce(p, '{}'), (select invite from ev_schedules where id = p_id))));
end;
$$;

-- Same as 075, plus what's held.
create or replace function public.ev_publish_schedule(p_schedule uuid, p_status text, p_notify boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  s ev_schedules;
  v_was text;
  v_people uuid[];
begin
  perform set_config('onesolar.mail_held', '', true), set_config('onesolar.mail_dropped', '', true);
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
  return evx_with_held(to_jsonb(s));
end;
$$;

-- Same as 075, except: a message about one shift says which one in its link.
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
      || ' was cancelled' || case when coalesce(p_why, '') <> '' then ': ' || p_why else '.' end, 'events/#/events?shift=' || e.id);
  elsif p_moved then
    update ev_commitments set status = 'pending', confirmed_at = null, updated_at = now()
    where event_id = p_event and status = 'confirmed';
    perform evx_notify(v_people, 'Shift moved: ' || e.title, 'Your shift ' || e.title || ' is now ' || evx_when(e.starts_at, s.tz)
      || '. Confirm you can still make it.', 'events/#/events?shift=' || e.id);
  end if;
  perform evx_sync_invitees(p_event);
end;
$$;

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
      'events/#/events?shift=' || e.id);
    n := n + 1;
    c := null;
  end loop;
  if n > 0 then perform evx_sync_invitees(e.id); end if;
  return n;
end;
$$;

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
      'events/#/events/s/' || s.id || '?shift=' || e.id);
  end if;
  return jsonb_build_object('commitment', to_jsonb(c), 'conflicts', evx_conflicts(auth.uid(), e.starts_at, e.ends_at, e.id));
end;
$$;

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
      || case when trim(coalesce(p_reason, '')) <> '' then ': ' || trim(p_reason) else '.' end, 'events/#/events?shift=' || e.id);
  end if;
  perform evx_promote(c.role_id);
  perform evx_sync_invitees(e.id);
  return to_jsonb(c);
end;
$$;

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
        || case when v_status = 'pending' then '. Confirm you can make it.' else '.' end, 'events/#/events?shift=' || e.id);
    end if;
  end if;
  return jsonb_build_object('commitment', to_jsonb(c), 'conflicts', evx_conflicts(p_user, e.starts_at, e.ends_at, e.id));
end;
$$;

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
      || case when s.confirm_assignments then '. Confirm the ones you can make.' else '.' end, 'events/#/events?schedule=' || s.id);
  end loop;
  delete from ev_commitments where schedule_id = p_schedule and status = 'proposed';   -- past or cancelled shifts
  perform evx_sync_invitees(id) from ev_events where schedule_id = p_schedule and starts_at > now();
  perform evx_log_about(null, null, p_schedule, 'proposals_published', null, jsonb_build_object('count', n));
  return n;
end;
$$;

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
      || case when trim(coalesce(p_note, '')) <> '' then ': ' || trim(p_note) else '.' end, 'events/#/events/s/' || s.id || '?shift=' || e.id);
    perform evx_promote(c.role_id);
  end if;
  perform evx_log_about(e.id, null, s.id, case when p_yes then 'confirmed' else 'declined' end, auth.uid(), jsonb_build_object('note', trim(coalesce(p_note, ''))));
  perform evx_sync_invitees(e.id);
  return to_jsonb(c);
end;
$$;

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
         else 'Your sign-up for ' || e.title || ' on ' || evx_when(e.starts_at, s.tz) || ' wasn''t approved. Try another shift.' end, 'events/#/events?shift=' || e.id);
  if not p_yes then perform evx_promote(c.role_id); end if;
  perform evx_sync_invitees(e.id);
  return to_jsonb(c);
end;
$$;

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
      || case when n.status = 'pending' then '. Confirm you can make it.' else '.' end, 'events/#/events?shift=' || e.id);
  end if;
  perform evx_promote(c.role_id);
  perform evx_sync_invitees(o.id);
  perform evx_sync_invitees(e.id);
  return to_jsonb(n);
end;
$$;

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
      || e.title || ' on ' || evx_when(e.starts_at, s.tz) || case when w.note <> '' then ': ' || w.note else '.' end, 'events/#/events?shift=' || e.id);
  end if;
  return to_jsonb(w);
end;
$$;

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
    perform evx_notify(array[w.from_user], 'Swap turned down', coalesce(my_display_name(), 'They') || ' can''t take your shift. Offer it to someone else, or to anyone.', 'events/#/events?shift=' || w.event_id);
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
    || e.title || ' on ' || evx_when(e.starts_at, s.tz) || '. You''re off it.', 'events/#/events?shift=' || e.id);
  perform evx_sync_invitees(e.id);
  return to_jsonb(n);
end;
$$;

-- ---- 2. deleting an account keeps the name on the work --------------------------------------------------------------
-- The profile outlives the login, as a nameplate: nothing that points at it changes, and nobody sees more than before.
alter table public.profiles add column if not exists deleted_at timestamptz;   -- the login is gone; only the name is left
alter table public.profiles drop constraint if exists profiles_id_fkey;        -- (was: on delete cascade; person_account_deleted() below)
alter table public.ev_links drop constraint if exists ev_links_created_by_fkey;
alter table public.ev_links add constraint ev_links_created_by_fkey foreign key (created_by) references public.profiles (id) on delete set null;

/** A login was deleted (remove_person, decline_guest, or in Supabase itself). Someone who never joined goes completely. */
create or replace function public.person_account_deleted()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_p     profiles;
  v_old   text[];
  v_was   text := coalesce(current_setting('onesolar.roles_logged', true), '');
  v       pm_views;
  v_to    uuid;
begin
  select * into v_p from profiles where id = old.id for update;
  if not found then return null; end if;
  if v_p.accepted_at is null and not is_member(old.id) and not is_former_member(old.id) then
    delete from profiles where id = old.id;
    return null;
  end if;

  if not is_former_member(old.id) then   -- deleted in Supabase while still on the team
    v_old := roles_of(old.id);
    perform set_config('onesolar.roles_logged', 'on', true);
    insert into profile_roles (user_id, role) values (old.id, 'alumni');   -- replaces every other role
    if v_was <> 'on' then perform log_role_change(old.id, v_old, roles_of(old.id), 'deactivate_person', 'The account was deleted.'); end if;
    perform set_config('onesolar.roles_logged', v_was, true);
  end if;

  -- Boards and views others use go on: to the Space's lead, somebody else who may manage its boards, or an Admin.
  -- One shared with some people goes to one of them who can open it. Private ones go with the account.
  for v in select * from pm_views where owner_id = old.id and sharing <> 'private' loop
    if v.sharing = 'people' then
      select s.u into v_to from unnest(v.shared_with) with ordinality s(u, n)
      where s.u <> old.id and is_member(s.u) and (v.project_id is null or 'view' = any (pmx_caps_for(v.project_id, s.u))) order by s.n limit 1;
    else
      select c.u into v_to from (
        select lead_id as u, 1 as n, null::timestamptz as since from pm_projects where id = v.project_id
        union all select user_id, 2, added_at from pm_members where project_id = v.project_id
        union all select user_id, case when user_id = auth.uid() then 3 else 4 end, null from profile_roles where role = 'admin') c
      where c.u <> old.id and is_member(c.u) and (v.project_id is null or 'boards' = any (pmx_caps_for(v.project_id, c.u)))
      order by c.n, c.since, c.u limit 1;
    end if;
    if v_to is not null then update pm_views set owner_id = v_to, shared_with = array_remove(shared_with, v_to) where id = v.id; end if;
  end loop;

  -- What was only theirs.
  delete from pm_views where owner_id = old.id;
  delete from pm_members where user_id = old.id;
  delete from pm_people where user_id = old.id and kind = 'watch';
  delete from eval_assignments where (subject_kind = 'person' and subject_value = old.id::text)   -- as 053 does: the general rule takes over
    or (evaluator_kind = 'person' and evaluator_value = old.id::text);
  delete from gw_editors where user_id = old.id;
  delete from gw_requests where user_id = old.id;
  delete from pm_prefs where user_id = old.id;
  delete from pm_notifications where user_id = old.id;
  delete from os_notices where user_id = old.id;
  delete from os_mentions where user_id = old.id;
  delete from notification_outbox where recipient_id = old.id;
  delete from request_watchers where user_id = old.id;
  delete from sponsor_watchers where user_id = old.id;
  delete from inventory_prefs where user_id = old.id;
  delete from vault_prefs where user_id = old.id;
  delete from ai_requests where user_id = old.id;
  delete from ai_log where user_id = old.id;
  delete from ai_connections where user_id = old.id;
  delete from sgaa_contacts where user_id = old.id;
  delete from sgaa_alumni where user_id = old.id;

  update profiles set full_name = coalesce(nullif(btrim(full_name), ''), 'A former member'), email = 'deleted:' || id,
    notify_email = false, notify_teams = false, notify_events = '{}', deleted_at = now() where id = old.id;
  return null;
end;
$$;
drop trigger if exists on_auth_user_deleted on auth.users;
create trigger on_auth_user_deleted after delete on auth.users for each row execute function public.person_account_deleted();

/** A deleted account's name and "Former member" stay as they are: no new role, no alumni page, no other name. */
create or replace function public.deleted_person_stays()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from profiles where deleted_at is not null
             and id = case when tg_table_name = 'profiles' then (to_jsonb(old) ->> 'id')::uuid
                           else (coalesce(to_jsonb(new), to_jsonb(old)) ->> 'user_id')::uuid end) then
    if tg_table_name in ('request_watchers', 'sponsor_watchers', 'pm_members') then return null; end if;   -- put back with something that was deleted: without them
    raise exception 'This account was deleted, so it can''t be changed. If they come back, they sign up again.';
  end if;
  return coalesce(new, old);
end;
$$;
drop trigger if exists deleted_person_stays on public.profiles;
create trigger deleted_person_stays before update on public.profiles for each row when (old.deleted_at is not null) execute function public.deleted_person_stays();
drop trigger if exists deleted_person_stays on public.profile_roles;
create trigger deleted_person_stays before insert or update or delete on public.profile_roles for each row execute function public.deleted_person_stays();
drop trigger if exists deleted_person_stays on public.request_watchers;
create trigger deleted_person_stays before insert on public.request_watchers for each row execute function public.deleted_person_stays();
drop trigger if exists deleted_person_stays on public.sponsor_watchers;
create trigger deleted_person_stays before insert on public.sponsor_watchers for each row execute function public.deleted_person_stays();
drop trigger if exists deleted_person_stays on public.pm_members;
create trigger deleted_person_stays before insert on public.pm_members for each row execute function public.deleted_person_stays();
drop trigger if exists deleted_person_stays on public.sgaa_alumni;
create trigger deleted_person_stays before insert on public.sgaa_alumni for each row execute function public.deleted_person_stays();

-- Same as 044, except: only once.
create or replace function public.remove_person(p_user_id uuid, p_note text default '')
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_p profiles;
begin
  perform require_permission('users.manage');
  if not is_admin() then raise exception 'Only an Admin can delete an account. Deactivate them instead: that keeps their history.'; end if;
  select * into v_p from profiles where id = p_user_id;
  if not found then raise exception 'User not found.'; end if;
  if v_p.deleted_at is not null then raise exception 'This account was already deleted.'; end if;
  if p_user_id = auth.uid() then raise exception 'You can''t delete your own account here.'; end if;
  if is_member(p_user_id) then raise exception 'Deactivate them first. Deleting is only for former members and guests.'; end if;

  -- What they had on the team: for a former member, the roles they had before they were deactivated.
  insert into removed_people (email, full_name, roles, note, removed_by, removed_by_name)
  values (v_p.email, coalesce(v_p.full_name, ''),
          case when is_former_member(p_user_id)
               then coalesce((select old_roles from role_changes where target_id = p_user_id and via = 'deactivate_person'
                              order by id desc limit 1), '{}')
               else roles_of(p_user_id) end,
          trim(coalesce(p_note, '')), auth.uid(), coalesce(my_display_name(), ''));
  perform log_role_change(p_user_id, roles_of(p_user_id), '{}', 'remove_person', trim(coalesce(p_note, '')));

  perform set_config('onesolar.roles_logged', 'on', true);
  perform set_config('onesolar.removed_name', coalesce(v_p.full_name, ''), true);
  delete from auth.users where id = p_user_id;   -- person_account_deleted() above keeps the name and removes the rest
  perform set_config('onesolar.removed_name', '', true);
  perform set_config('onesolar.roles_logged', 'off', true);
  perform assert_someone_can_manage_users();
end;
$$;

-- ---- 3. names -------------------------------------------------------------------------------------------------------
/** Without invisible letters, and with single spaces: two names that look the same are the same. */
create or replace function public.clean_person_name(p_name text)
returns text
language sql immutable set search_path = pg_catalog
as $$
  select btrim(regexp_replace(regexp_replace(coalesce(p_name, ''), U&'[\00AD\061C\180E\200B-\200F\202A-\202E\2060-\2064\2066-\2069\FEFF]', '', 'g'),
                              U&'[[:space:][:cntrl:]\00A0\2000-\200A\202F\205F\3000]+', ' ', 'g'));
$$;

-- 001, and 134: the limits, and the history.
create or replace function public.update_my_profile(p_full_name text)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_uid  uuid := auth.uid();
  v_name text;
  v_old  text;
begin
  if v_uid is null then raise exception 'You must be signed in.'; end if;
  if length(p_full_name) > 1000 then raise exception 'That name is too long: 80 letters at most.'; end if;
  v_name := clean_person_name(p_full_name);
  if v_name = '' then raise exception 'Name is required.'; end if;
  if length(v_name) > 80 then raise exception 'That name is too long: 80 letters at most.'; end if;
  perform pg_advisory_xact_lock(hashtext('update_my_profile'));   -- two people can't take one name at the same moment
  select full_name into v_old from profiles where id = v_uid;
  if v_old is not distinct from v_name then return; end if;
  -- (their own name in other capitals is fine, also for two people who already share one)
  if lower(clean_person_name(v_old)) <> lower(v_name) and exists (
    select 1 from profiles p where p.id <> v_uid and p.deleted_at is null and lower(clean_person_name(p.full_name)) = lower(v_name)
      and (is_member(p.id) or is_former_member(p.id))
  ) then
    raise exception 'Someone else on the team already has that name. Add a middle initial or your subsystem, so people can tell you apart.';
  end if;
  if coalesce(v_old, '') <> '' then
    if (select count(*) from role_changes where target_id = v_uid and via = 'rename' and changed_at > now() - interval '24 hours') >= 5 then
      raise exception 'You''ve changed your name several times today. Try again tomorrow.';
    end if;
    perform log_role_change(v_uid, roles_of(v_uid), roles_of(v_uid), 'rename', format('"%s" is now "%s"', left(v_old, 80), v_name));
  end if;
  update profiles set full_name = v_name where id = v_uid;
end;
$$;

-- 052, and 134: a name is cut to 80 letters.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_domains jsonb;
  v_general jsonb;
  v_domain  text := lower(split_part(new.email, '@', 2));
begin
  select value into v_general from app_settings where key = 'general';
  v_domains := v_general -> 'allowedEmailDomains';

  if v_domains is not null and jsonb_array_length(v_domains) > 0 and not exists (
    select 1 from jsonb_array_elements_text(v_domains) d
    where v_domain = lower(d) or v_domain like '%.' || lower(d)
  ) and not (coalesce(new.raw_user_meta_data ->> 'sgaa', '') = 'alum'
             and coalesce((v_general ->> 'alumniCanSignUp')::boolean, true)) then
    raise exception 'Sign-ups are limited to % email addresses.',
      (select string_agg('@' || d, ', ') from jsonb_array_elements_text(v_domains) d);
  end if;

  insert into profiles (id, email, full_name)
  values (new.id, new.email, left(coalesce(trim(new.raw_user_meta_data ->> 'full_name'), ''), 80));
  insert into profile_roles (user_id, role) values (new.id, 'guest');
  if coalesce(new.raw_user_meta_data ->> 'sgaa', '') = 'alum' then
    insert into sgaa_alumni (user_id, status, requested_at) values (new.id, 'pending', now())
    on conflict (user_id) do nothing;
  end if;
  return new;
end;
$$;

-- ---- 4. private work on the alumni page -----------------------------------------------------------------------------
-- 052, and 134: they have to see it; a private Space's own people share it, as a draft. Stopping is as before.
create or replace function public.sgaa_share_from_projects(p_project uuid, p_item uuid, p_on boolean)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_item    pm_items;
  v_project pm_projects;
  v_need    sgaa_needs;
  v_editor  boolean := sgaa_can('sgaa.edit');
  v_edits   boolean;   -- may edit it in the Workbench
  v_public  boolean;   -- 134: goes straight onto the public page
begin
  if auth.uid() is null then raise exception 'You must be signed in.' using errcode = '42501'; end if;
  if p_item is not null then
    select * into v_item from pm_items where id = p_item;
    if v_item.id is null then raise exception 'That work item no longer exists.'; end if;
    p_project := v_item.project_id;
  end if;
  select * into v_project from pm_projects where id = p_project;
  if v_project.id is null then raise exception 'That project no longer exists.'; end if;
  v_edits := 'edit' = any(pmx_caps_for(p_project, auth.uid()));
  if not v_editor and not v_edits then
    raise exception 'You can''t share this: you need to be able to edit it in Projects, or have "Edit the alumni hub".' using errcode = '42501';
  end if;

  select * into v_need from sgaa_needs
  where status <> 'archived' and pm_project_id = p_project and pm_item_id is not distinct from p_item;

  if not p_on then
    if v_need.id is null then return null; end if;
    if v_need.published_at is null then delete from sgaa_needs where id = v_need.id;
    else update sgaa_needs set status = 'archived', updated_by = auth.uid(), updated_at = now() where id = v_need.id;
    end if;
    return null;
  end if;
  if v_need.id is not null then return v_need.id; end if;
  if not p_project = any(pm_visible()) then
    raise exception 'You can''t share this: you can''t see it in the Workbench.' using errcode = '42501';
  end if;
  if v_project.visibility <> 'team' and not v_edits then
    raise exception 'This is in a private Space. Ask someone who can edit it there to share it.' using errcode = '42501';
  end if;
  v_public := v_editor and v_project.visibility = 'team';

  insert into sgaa_needs (title, summary, pm_project_id, pm_item_id, status, published_at, created_by, updated_by)
  values (left(coalesce(v_item.title, v_project.name), 120),
          left(regexp_replace(coalesce(v_item.description, v_project.description, ''), '\s+', ' ', 'g'), 300),
          p_project, p_item,
          case when v_public then 'open' else 'draft' end,
          case when v_public then now() end, auth.uid(), auth.uid())
  returning * into v_need;
  if v_item.category = 'done' and v_public then
    update sgaa_needs set status = 'met', met_at = now() where id = v_need.id;
  end if;
  return v_need.id;
end;
$$;

-- Same as 052, except: a private Space isn't named.
create or replace function public.sgaa_hub()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_insider boolean := sgaa_insider();
  v_viewer  text;
begin
  v_viewer := case
    when auth.uid() is null then 'anon'
    when is_member() then 'team'
    when sgaa_is_alum() then 'alum'
    when exists (select 1 from sgaa_alumni where user_id = auth.uid() and status = 'pending') then 'pending'
    when is_former_member() then 'former'
    else 'guest' end;
  return jsonb_build_object(
    'viewer', v_viewer,
    'canEdit', sgaa_can('sgaa.edit'),
    'canMessages', sgaa_can('sgaa.messages'),
    'canAlumni', sgaa_can('sgaa.alumni'),
    'settings', coalesce((select value from app_settings where key = 'sgaa'), '{}'),
    'needs', coalesce((
      select jsonb_agg(jsonb_build_object('id', n.id, 'title', n.title, 'summary', n.summary, 'body', n.body,
        'photo', n.photo_path, 'cost', n.cost_estimate, 'quantity', n.quantity, 'subsystem', n.subsystem, 'kind', n.kind,
        'urgency', n.urgency, 'status', n.status, 'contactId', n.contact_id, 'metNote', n.met_note, 'metAt', n.met_at,
        'publishedAt', n.published_at, 'project', (select p.name from pm_projects p where p.id = n.pm_project_id and p.visibility = 'team'))
        order by (n.status = 'met'), case n.urgency when 'high' then 0 when 'normal' then 1 else 2 end, n.sort, n.published_at desc)
      from sgaa_needs n
      where n.status = 'open' or (n.status = 'met' and n.met_at > now() - interval '1 year')), '[]'),
    'contacts', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'blurb', c.blurb, 'topics', c.topics,
        'name', case when v_insider then p.full_name else null end) order by c.sort, c.title)
      from sgaa_contacts c join profiles p on p.id = c.user_id
      where c.active and is_member(c.user_id)), '[]'),
    'updates', coalesce((
      select jsonb_agg(jsonb_build_object('id', u.id, 'title', u.title, 'body', u.body, 'needId', u.need_id, 'pinned', u.pinned,
        'author', u.author_name, 'at', u.created_at,
        'images', coalesce((select jsonb_agg(jsonb_build_object('path', i.path, 'caption', i.caption) order by i.sort)
                            from sgaa_update_images i where i.update_id = u.id), '[]'))
        order by u.pinned desc, u.created_at desc)
      from (select * from sgaa_updates where published order by pinned desc, created_at desc limit 40) u), '[]'),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title, 'body', e.body, 'location', e.location,
        'startsAt', e.starts_at, 'endsAt', e.ends_at, 'capacity', e.capacity, 'rsvpOpen', e.rsvp_open, 'cancelled', e.cancelled,
        'going', (select coalesce(sum(1 + r.guests), 0) from sgaa_rsvps r where r.event_id = e.id),
        'mine', (select jsonb_build_object('guests', r.guests, 'note', r.note) from sgaa_rsvps r
                 where r.event_id = e.id and r.user_id = auth.uid()))
        order by e.starts_at)
      from sgaa_events e
      where e.published and coalesce(e.ends_at, e.starts_at) > now() - interval '180 days'), '[]'));
end;
$$;

-- ---- 5. signed-out errors -------------------------------------------------------------------------------------------
-- 046, and 134: for signed-out pages, what's known is counted before the limit, the rest is counted as left out, and old ones go.
create or replace function public.log_client_error(p jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c_left_out constant text := 'More signed-out errors came in than are kept. The count says how many were left out.';
  v_uid     uuid := auth.uid();
  v_kind    text := case when p ->> 'kind' in ('error', 'rejection', 'report') then p ->> 'kind' else 'error' end;
  v_message text := scrub_diagnostic(p ->> 'message', 500);
  v_version text := left(coalesce(p ->> 'version', ''), 40);
  -- Path and #route only: drop any query string, and anything after the route in the hash.
  v_path    text := left(regexp_replace(regexp_replace(coalesce(p ->> 'path', ''), '\?[^#]*', ''), '#([^?&=]*).*$', '#\1'), 200);
  v_id      bigint;
begin
  if v_uid is not null and (select count(*) from client_errors where user_id = v_uid and at > now() - interval '1 minute') >= 10 then
    return;
  end if;
  if v_kind <> 'report' then
    select id into v_id from client_errors
    where user_id is not distinct from v_uid and message = v_message and version = v_version and kind = v_kind
      and last_at > now() - case when v_uid is null then interval '1 day' else interval '10 minutes' end
    order by id desc limit 1;
    if v_id is not null then
      update client_errors set count = count + 1, last_at = now() where id = v_id;
      return;
    end if;
  end if;
  -- Problem reports people write have a limit of their own, so junk errors can't use it up.
  if v_uid is null and (select count(*) from client_errors where user_id is null and at > now() - interval '1 minute'
                        and (kind = 'report') = (v_kind = 'report')) >= 30 then
    update client_errors set count = count + 1, last_at = now()
    where id = (select max(id) from client_errors where user_id is null and message = c_left_out and at > now() - interval '1 day');
    if not found then
      insert into client_errors (user_id, kind, message) values (null, 'error', c_left_out);
    end if;
    return;
  end if;
  insert into client_errors (user_id, app, version, kind, message, detail, path, ua)
  values (v_uid, left(coalesce(p ->> 'app', ''), 20), v_version, v_kind, v_message,
          scrub_diagnostic(p ->> 'detail', 2000), scrub_diagnostic(v_path, 200), left(coalesce(p ->> 'ua', ''), 200));
  if v_uid is null then
    -- Over 2,000: first the ones that came once, oldest first. Junk is that; a real fault comes back.
    delete from client_errors where id in (
      select id from client_errors where user_id is null order by (kind = 'report') desc, (count > 1) desc, last_at desc, id desc offset 2000);
    delete from client_errors where user_id is null and last_at < now() - interval '90 days';
  end if;
end;
$$;

-- ---- 6. what an order holds -----------------------------------------------------------------------------------------
-- An older order over a limit can still be saved and moved on; it just can't grow.
create or replace function public.request_limits()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_was requests;
begin
  if tg_op = 'UPDATE' then v_was := old; end if;
  if length(new.title) > greatest(200, length(v_was.title)) then
    raise exception 'The title is too long: 200 letters at most.';
  end if;
  if length(new.justification) > greatest(5000, length(v_was.justification)) then
    raise exception 'The reason is too long: 5,000 letters at most. Attach a file for the rest.';
  end if;
  if length(new.requester) > greatest(200, length(v_was.requester)) then
    raise exception 'The requester''s name is too long: 200 letters at most.';
  end if;
  if length(new.data::text) > greatest(50000, length(v_was.data::text)) then
    raise exception 'There''s too much text in this request''s extra fields. Attach a file instead.';
  end if;
  if tg_op = 'INSERT' and new.status = 'Draft' and new.created_by is not null then
    perform pg_advisory_xact_lock(hashtext('request_limits'), hashtext(new.created_by::text));
    if (select count(*) from requests where created_by = new.created_by and status = 'Draft') >= 50 then
      raise exception 'You have 50 drafts already. Submit or delete one before you start another.';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists request_limits on public.requests;
create trigger request_limits before insert or update of title, justification, requester, data on public.requests
  for each row execute function public.request_limits();

-- Saving a draft takes its items out and puts them in again, so what was taken out is remembered until the save ends.
create or replace function public.request_items_were()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform set_config('onesolar.items_were', coalesce((select jsonb_object_agg(request_id, w) from (
    select request_id, jsonb_build_object('n', count(*), 'text', max(greatest(length(item_name), length(vendor), length(part_number))),
      'link', max(length(product_link)), 'notes', max(length(notes)), 'data', max(length(data::text))) as w
    from gone group by request_id) x), '{}')::text, true);
  return null;
end;
$$;
drop trigger if exists request_items_were on public.request_items;
create trigger request_items_were after delete on public.request_items referencing old table as gone
  for each statement execute function public.request_items_were();

create or replace function public.request_item_limits()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_old request_items;
  v_was jsonb := '{}';
begin
  if tg_op = 'UPDATE' then v_old := old;
  else v_was := coalesce(nullif(current_setting('onesolar.items_were', true), '')::jsonb -> new.request_id::text, '{}'); end if;
  if greatest(length(new.item_name), length(new.vendor), length(new.part_number))
       > greatest(1000, (v_was ->> 'text')::int, length(v_old.item_name), length(v_old.vendor), length(v_old.part_number))
     or length(new.product_link) > greatest(5000, (v_was ->> 'link')::int, length(v_old.product_link))
     or length(new.notes) > greatest(5000, (v_was ->> 'notes')::int, length(v_old.notes))
     or length(new.data::text) > greatest(50000, (v_was ->> 'data')::int, length(v_old.data::text)) then
    raise exception 'One item has too much text ("%…"). Notes hold 5,000 letters; attach a file for the rest.', left(new.item_name, 40);
  end if;
  -- "amazon.com/…" and "N/A" stay fine; a browser skips spaces and control characters before "javascript:"
  if regexp_replace(new.product_link, '[[:space:][:cntrl:]]', '', 'g') ~* '^(javascript|data|vbscript|file|blob):'
     and (tg_op = 'INSERT' or new.product_link is distinct from old.product_link) then
    raise exception 'The link for "%" isn''t a web address. It should start with https://.', left(new.item_name, 40);
  end if;
  if tg_op = 'INSERT' and (select count(*) from request_items where request_id = new.request_id) >= greatest(200, (v_was ->> 'n')::int) then
    raise exception 'A request holds 200 items at most. Split it into two.';
  end if;
  return new;
end;
$$;
drop trigger if exists request_item_limits on public.request_items;
create trigger request_item_limits before insert or update of item_name, vendor, part_number, product_link, notes, data on public.request_items
  for each row execute function public.request_item_limits();

-- Same as 010, 053, 048 and 027, except: a deleted account is nobody to pick or to match by name.
create or replace function public.compute_approval_plan(p_request_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_req   jsonb := (select to_jsonb(r) from requests r where r.id = p_request_id);
  v_total numeric := request_total(p_request_id);
  v_rule  jsonb;
  v_type  text;
  v_people jsonb;
begin
  for v_rule in
    select * from jsonb_array_elements(coalesce((select value -> 'rules' from app_settings where key = 'workflow'), '[]'))
  loop
    continue when (v_rule -> 'disabled') = 'true'::jsonb;
    if rule_matches(v_rule -> 'when', v_req, v_total) then
      v_type := coalesce(v_rule #>> '{then,type}', 'any');
      v_people := coalesce(v_rule #> '{then,people}', '[]');
      -- "Specific people" with nobody listed (or nobody who still exists) falls back to any CE.
      v_people := coalesce((select jsonb_agg(p) from jsonb_array_elements_text(v_people) p where p::uuid in (select id from profiles where deleted_at is null)), '[]');
      if v_type = 'people' and jsonb_array_length(v_people) = 0 then v_type := 'any'; end if;
      return jsonb_build_object(
        'rule', coalesce(v_rule ->> 'name', 'Rule'),
        'type', case when v_type in ('auto', 'any', 'people') then v_type else 'any' end,
        'people', case when v_type = 'people' then v_people else '[]'::jsonb end,
        'needAll', v_type = 'people' and (v_rule #> '{then,needAll}') = 'true'::jsonb,
        'submitted_at', now());
    end if;
  end loop;
  return jsonb_build_object('rule', null, 'type', 'any', 'people', '[]'::jsonb, 'needAll', false, 'submitted_at', now());
end;
$$;

create or replace function public.eval_assign(p jsonb)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_type text := p ->> 'type_id';
  v_sk text := p ->> 'subject_kind'; v_sv text := p ->> 'subject_value';
  v_ek text := p ->> 'evaluator_kind'; v_ev text := p ->> 'evaluator_value';
  v_id uuid;
begin
  perform require_permission('evals.assign');
  if not exists (select 1 from eval_types where id = v_type) then raise exception 'That kind of eval doesn''t exist any more.'; end if;
  if not (coalesce(v_sk, '') in ('role', 'person') and coalesce(v_ek, '') in ('role', 'person')) then
    raise exception 'Choose a position or a person on both sides.';
  end if;
  if (v_sk = 'role' and not exists (select 1 from roles where key = v_sv and key not in ('guest', 'alumni')))
     or (v_ek = 'role' and not exists (select 1 from roles where key = v_ev and key not in ('guest', 'alumni'))) then
    raise exception 'That position doesn''t exist any more.';
  end if;
  if (v_sk = 'person' and not exists (select 1 from profiles where id::text = v_sv and deleted_at is null))
     or (v_ek = 'person' and not exists (select 1 from profiles where id::text = v_ev and deleted_at is null)) then
    raise exception 'That person''s account no longer exists.';
  end if;
  if v_sk = v_ek and v_sv = v_ev then raise exception 'Nobody evaluates themselves. Pick someone else.'; end if;
  insert into eval_assignments (type_id, subject_kind, subject_value, evaluator_kind, evaluator_value, created_by_name)
  values (v_type, v_sk, v_sv, v_ek, v_ev, coalesce(my_name(), ''))
  on conflict (type_id, subject_kind, subject_value, evaluator_kind, evaluator_value) do nothing
  returning id into v_id;
  return coalesce(v_id, (select id from eval_assignments where type_id = v_type and subject_kind = v_sk and subject_value = v_sv
                                                          and evaluator_kind = v_ek and evaluator_value = v_ev));
end;
$$;

create or replace function public.profile_for_name(p_name text)
returns uuid
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_key   text := name_key(p_name);
  v_first text := split_part(name_key(p_name), ' ', 1);
  v_rest  text := case when position(' ' in name_key(p_name)) > 0 then regexp_replace(name_key(p_name), '^.* ', '') else '' end;
  v_ids   uuid[];
  v_step  int;
begin
  if v_key = '' then return null; end if;
  for v_step in 1..4 loop
    select array_agg(p.id) into v_ids
    from profiles p, lateral (select name_key(p.full_name) k) n
    where n.k <> '' and p.deleted_at is null
      and exists (select 1 from profile_roles pr where pr.user_id = p.id and pr.role <> 'guest')
      and case v_step
      when 1 then n.k = v_key
      when 2 then v_rest <> '' and position(' ' in n.k) > 0 and first_last_key(p.full_name) = first_last_key(p_name)
      when 3 then length(v_rest) = 1 and split_part(n.k, ' ', 1) = v_first and position(' ' in n.k) > 0
                  and left(regexp_replace(n.k, '^.* ', ''), 1) = v_rest
      else v_rest = '' and split_part(n.k, ' ', 1) = v_first
    end;
    if cardinality(v_ids) = 1 then return v_ids[1]; end if;
    if cardinality(v_ids) > 1 then return null; end if; -- ambiguous: don't guess
  end loop;
  return null;
end;
$$;

create or replace function public.import_sponsor_cards(p_cards jsonb, p_source text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c        jsonb;
  v_id     uuid;
  v_ids    uuid[] := '{}';
  v_skip   text[] := '{}';
  v_name   text;
  v_season text;
  v_car    text;
  v_stage  text;
  v_email  text;
  v_amount text;
  v_desc   text;
  v_lead   uuid;
  v_pos    double precision := (select coalesce(max(position), 0) from sponsor_cards);
  v_first  text := (select value -> 'stages' -> 0 ->> 'key' from app_settings where key = 'sponsors');
  v_source text := left(trim(coalesce(p_source, '')), 120);
begin
  perform require_permission('sponsors.edit');
  if jsonb_typeof(p_cards) <> 'array' then raise exception 'Nothing to import.'; end if;
  if jsonb_array_length(p_cards) > 2000 then raise exception 'That''s more than 2000 sponsors. Split the file and import it in parts.'; end if;

  for c in select * from jsonb_array_elements(p_cards) loop
    v_name := left(trim(coalesce(c ->> 'name', '')), 120);
    continue when v_name = '';
    v_season := left(trim(coalesce(c ->> 'season', '')), 9);
    v_car := left(trim(coalesce(c ->> 'car', '')), 40);
    if exists (select 1 from sponsor_cards where lower(name) = lower(v_name) and season = v_season and car = v_car and not id = any(v_ids)) then
      v_skip := array_append(v_skip, v_name);
      continue;
    end if;

    v_stage := c ->> 'stage';
    if v_stage is null or not exists (
      select 1 from app_settings, jsonb_array_elements(value -> 'stages') s where key = 'sponsors' and s ->> 'key' = v_stage) then
      v_stage := v_first;
    end if;
    v_desc := left(coalesce(c ->> 'description', ''), 20000);
    v_email := trim(coalesce(c ->> 'contact_email', ''));
    if v_email <> '' and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      v_desc := concat_ws(E'\n', nullif(v_desc, ''), 'Contact email: ' || v_email);
      v_email := '';
    end if;
    v_amount := nullif(trim(coalesce(c ->> 'amount', '')), '');
    if v_amount is not null and v_amount !~ '^-?\d{1,10}(\.\d{1,2})?$' then
      v_desc := concat_ws(E'\n', nullif(v_desc, ''), 'Amount: ' || v_amount);
      v_amount := null;
    end if;
    v_lead := null;
    if trim(coalesce(c ->> 'lead', '')) <> '' then
      select min(id::text)::uuid into v_lead from profiles where deleted_at is null and lower(trim(full_name)) = lower(trim(c ->> 'lead'))
      having count(*) = 1;
    end if;

    v_pos := v_pos + 1;
    insert into sponsor_cards (name, stage, position, season, car, kind, amount, priority, category, contacted_on, owner_id,
                               contact_name, contact_email, contact_phone, website, tags, description, playbook, follow_up, created_by)
    values (
      v_name, v_stage, v_pos, v_season, v_car, left(trim(coalesce(c ->> 'kind', '')), 60), v_amount::numeric,
      case when coalesce(c ->> 'priority', '') ~ '^[1-5]$' then (c ->> 'priority')::smallint end,
      left(trim(coalesce(c ->> 'category', '')), 80),
      case when coalesce(c ->> 'contacted_on', '') ~ '^\d{4}-\d{2}-\d{2}$' and (c ->> 'contacted_on')::date <= current_date then (c ->> 'contacted_on')::date end,
      v_lead,
      left(trim(coalesce(c ->> 'contact_name', '')), 200), v_email, left(trim(coalesce(c ->> 'contact_phone', '')), 200),
      left(trim(coalesce(c ->> 'website', '')), 500),
      coalesce((select array_agg(distinct left(trim(t), 40)) from jsonb_array_elements_text(coalesce(c -> 'tags', '[]')) t where trim(t) <> ''), '{}'),
      v_desc, left(coalesce(c ->> 'playbook', ''), 20000),
      case when coalesce(c ->> 'follow_up', '') ~ '^\d{4}-\d{2}-\d{2}$' then (c ->> 'follow_up')::date end,
      auth.uid())
    returning id into v_id;
    v_ids := array_append(v_ids, v_id);
    perform log_sponsor_activity(v_id, 'created', case when v_source <> '' then 'Imported from ' || v_source else 'Imported' end);
  end loop;

  return jsonb_build_object('added', cardinality(v_ids), 'skipped', to_jsonb(v_skip));
end;
$$;

revoke execute on function public.notification_sender_limit(), public.notification_is_change(text, jsonb), public.notification_held_outdated(public.notification_outbox),
  public.notification_held_about(public.notification_outbox), public.evx_with_held(jsonb), public.person_account_deleted(), public.deleted_person_stays(), public.clean_person_name(text), public.request_limits(),
  public.request_items_were(), public.request_item_limits()
  from public, anon, authenticated;
revoke execute on function public.send_held_notifications(boolean), public.my_held_notifications() from public, anon;
grant execute on function public.send_held_notifications(boolean), public.my_held_notifications() to authenticated;

select public.migration_done(135, '135_safer_accounts.sql');
