select public.migration_begin(157);

-- 157: easier events.
--
--   1. An event that moved: when its day, time or place changes and the host leaves "Tell the people invited" ticked, everyone still
--      expected gets one line in Inbox -> Updates and, if they take invitation emails, one email. Pages from before this don't ask
--      for it, so nothing is sent for them.
--   2. Remind who hasn't answered: once a day for each event, checked here (ev_events.rsvp_asked_at).
--   3. Someone checked in by hand after the event, with "on time" or "late" said, is saved at the start time. Nothing already
--      saved changes.
--   4. The same event on several dates (every week): each one is an ordinary event, all saved or none, with one invitation email.
--   Nobody may do anything they couldn't before. Every message follows Admin -> Notifications and the person's own choices.
-- =============================================================================

alter table public.ev_events add column if not exists rsvp_asked_at timestamptz;

alter table public.os_notices drop constraint if exists os_notices_kind_check;
alter table public.os_notices add constraint os_notices_kind_check
  check (kind in ('eval_shared', 'event_cancelled', 'role', 'order', 'sponsor_lead', 'joined', 'wiring', 'paid_back', 'handover', 'event_moved', 'event_ask'));

/** "Sat Jan 16, 1:00 PM to 3:00 PM at NEB 100". It only writes out the event it's handed; the Inbox calls it as the person. */
create or replace function public.evx_when_where(e public.ev_events)
returns text language sql stable security definer set search_path = public, pg_temp
as $$
  select evx_when(e.starts_at)
    || case when e.ends_at is null then '' when os_day(e.ends_at) = os_day(e.starts_at) then ' to ' || to_char(e.ends_at at time zone 'America/New_York', 'FMHH12:MI AM')
            else ' to ' || evx_when(e.ends_at) end
    || case when e.location <> '' then ' at ' || e.location else '' end;
$$;

/** Queue one invitation email for each of these people, but whoever did it, if the team and the person take them. */
create or replace function public.evx_invite_mail(p_users uuid[], p_what text, p_details text, p_path text, p_more jsonb default '{}')
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_settings jsonb := (select value from app_settings where key = 'notifications');
begin
  if v_settings is null or (v_settings -> 'enabled') is distinct from 'true'::jsonb or (v_settings -> 'events' -> 'event_invite' -> 'email') = 'false'::jsonb then return; end if;
  insert into notification_outbox (event, recipient_id, email, channel, payload)
  select 'event_invite', p.id, p.email, 'email', p_more || jsonb_build_object('recipient_name', p.full_name, 'recipient_id', p.id, 'what', p_what, 'details', p_details,
    'actor', coalesce(my_display_name(), ''), 'app_path', p_path)
  from profiles p where p.id = any(p_users) and p.id is distinct from auth.uid() and is_member(p.id)
    and p.notify_email and (p.notify_events -> 'event_invite' -> 'email') is distinct from 'false'::jsonb
  order by p.id;
end;
$$;

-- ---- 1. it moved ------------------------------------------------------------------------------------------------

/** Tell the people who were invited before this change, and are still expected, that it moved. Returns how many. */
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
    'events/#/events/e/' || e.id, jsonb_build_object('starts_at', e.starts_at));
  perform evx_log(e.id, 'told_moved', null, jsonb_build_object('n', cardinality(v_people)));
  return cardinality(v_people);
end;
$$;

-- 076's; new: "tell_moved" (true: tell the people invited if the day, time or place changed), and "told": how many were.
create or replace function public.ev_save_event(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_old ev_events;
  v_before uuid[];
  v jsonb;
begin
  if p_id is not null then perform evx_not_a_shift(p_id); end if;
  p := coalesce(p, '{}');
  if p_id is not null and (p ->> 'tell_moved')::boolean then
    select * into v_old from ev_events where id = p_id for update;
    select coalesce(array_agg(user_id), '{}') into v_before from ev_invitees where event_id = p_id;
  end if;
  v := evx_save_event_064(p_id, evx_keep_joined(p, (select invite from ev_events where id = p_id)));
  if v_old.id is not null then v := v || jsonb_build_object('told', evx_tell_moved(v_old, v_before)); end if;
  return v;
end;
$$;

-- ---- 2. who hasn't answered -------------------------------------------------------------------------------------

/** Ask everyone who hasn't answered again (host, co-host or Admin), once a day for each event. Returns how many. */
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
    || evx_when_where(e) || '. Open it and answer Going, Maybe or Can''t make it.', 'events/#/events/e/' || e.id);
  perform evx_log(e.id, 'asked_again', null, jsonb_build_object('n', cardinality(v_people)));
  return cardinality(v_people);
end;
$$;

-- 153's; new: a "Moved" email is dropped when the event moved again, and "Are you coming?" once they've answered.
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
  end if;
  return '';
end;
$$;

-- ---- 3. checked in afterwards -----------------------------------------------------------------------------------

-- 064's; new: with p_late said once the event is over, the time is the start: nobody knows the real one, and it isn't tonight.
create or replace function public.ev_host_check_in(p_event uuid, p_user uuid, p_late boolean default null, p_answers jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v ev_events;
  a ev_attendance;
  v_invited boolean;
begin
  v := evx_require_runs(p_event);
  if not is_member(p_user) then raise exception 'Only team members can be checked in.'; end if;
  if exists (select 1 from ev_attendance where event_id = p_event and user_id = p_user) then
    raise exception 'They''re already checked in.' using errcode = 'OS409';
  end if;
  v_invited := exists (select 1 from ev_invitees where event_id = p_event and user_id = p_user);
  insert into ev_attendance (event_id, user_id, how, by_id, by_name, late, walk_in, answers, checked_in_at)
  values (p_event, p_user, 'host', auth.uid(), coalesce(my_display_name(), ''),
          coalesce(p_late, v.late_after_min is not null and now() > v.starts_at + make_interval(mins => v.late_after_min)),
          not v_invited, case when jsonb_typeof(p_answers) = 'object' then p_answers else '{}' end,
          case when now() < v.starts_at or (p_late is not null and coalesce(v.ends_at, v.starts_at + interval '6 hours') < now()) then v.starts_at else now() end)
  returning * into a;
  perform evx_log(p_event, 'checked_in', p_user, jsonb_build_object('how', 'host', 'late', a.late, 'walk_in', a.walk_in));
  return to_jsonb(a);
end;
$$;

-- ---- 4. the same event on several dates -------------------------------------------------------------------------

/** One event for each of p_times ([{ starts_at, ends_at }], at most 26), otherwise the same: all saved, or none. One invitation
 *  email lists the dates (p.notify). Returns [{ id, starts_at }], first one first. */
create or replace function public.ev_save_repeat(p jsonb, p_times jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  t jsonb;
  v jsonb;
  v_out jsonb := '[]';
  v_n int := case when jsonb_typeof(p_times) = 'array' then jsonb_array_length(p_times) else 0 end;
  v_ids uuid[] := '{}';
  v_dates text;
  v_coming int;
  v_people uuid[];
begin
  perform evx_require_member();
  if v_n = 0 then raise exception 'Pick at least one date.'; end if;
  if v_n > 26 then raise exception 'At most 26 dates at once.'; end if;
  if (select count(distinct (x ->> 'starts_at')::timestamptz) from jsonb_array_elements(p_times) x) < v_n then raise exception 'Each date needs its own start.'; end if;
  p := coalesce(p, '{}') - 'cancelled' - 'tell_moved';
  for t in select x from jsonb_array_elements(p_times) x order by (x ->> 'starts_at')::timestamptz loop
    v := ev_save_event(null, p || jsonb_build_object('starts_at', t ->> 'starts_at', 'ends_at', coalesce(t ->> 'ends_at', ''), 'notify', false));   -- who may: checked there
    v_ids := v_ids || (v ->> 'id')::uuid;
    v_out := v_out || jsonb_build_object('id', v ->> 'id', 'starts_at', v ->> 'starts_at');
  end loop;
  if coalesce((p ->> 'notify')::boolean, false) then
    select string_agg(evx_when(starts_at), '; ' order by starts_at), count(*) into v_dates, v_coming from ev_events where id = any(v_ids) and starts_at > now();
    select coalesce(array_agg(distinct user_id), '{}') into v_people from ev_invitees where event_id = any(v_ids);
    if v_coming > 0 then
      perform evx_invite_mail(v_people, 'You''re invited: ' || (v ->> 'title') || case when v_coming > 1 then ' (' || v_coming || ' dates)' else '' end,
        coalesce(my_display_name(), 'Someone') || ' invited you to ' || (v ->> 'title') || case when v_coming > 1 then ' on ' || v_coming || ' dates: ' else ' on ' end || v_dates
        || case when v ->> 'location' <> '' then ', at ' || (v ->> 'location') else '' end || '.' || case when (v ->> 'ask_rsvp')::boolean then ' Let them know which ones you can make.' else '' end,
        'events/#/events');
    end if;
  end if;
  return v_out;
end;
$$;

-- ---- the lines in the Inbox -------------------------------------------------------------------------------------

/* 150's, with events that moved and hosts asking for an answer. Only while it's still true, read with the person's own access. */
do $$ begin
  if to_regprocedure('public.my_notice_updates_150()') is null then alter function public.my_notice_updates() rename to my_notice_updates_150; end if;
end $$;
create or replace function public.my_notice_updates()
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select my_notice_updates_150()
    || coalesce((select jsonb_agg(jsonb_build_object('id', 's' || s.id, 'app', 'events', 'kind', case s.kind when 'event_moved' then 'moved' else 'asked' end,
      'title', case s.kind when 'event_moved' then 'Moved: ' else 'Are you coming? ' end || e.title,
      'note', case s.kind when 'event_moved' then 'Now ' || evx_when_where(e) || '. It was ' || s.body || '.'
                          else evx_when_where(e) || case when s.actor_name <> '' then ' · ' || s.actor_name || ' would like to know' else '' end end,
      'href', 'events/#/events/e/' || e.id, 'at', s.created_at, 'unread', s.read_at is null))
      from (select * from os_notices where user_id = auth.uid() and kind in ('event_moved', 'event_ask') order by read_at is null desc, created_at desc limit 50) s
      join ev_events e on e.id = s.ref_id and e.cancelled_at is null
      where case s.kind when 'event_moved' then s.body <> evx_when_where(e)
        else e.starts_at > now() and not exists (select 1 from ev_rsvps r where r.event_id = e.id and r.user_id = auth.uid()) end), '[]');
$$;

revoke execute on function public.evx_invite_mail(uuid[], text, text, text, jsonb), public.evx_tell_moved(public.ev_events, uuid[]) from public, anon, authenticated;
revoke execute on function public.evx_when_where(public.ev_events), public.ev_ask_again(uuid), public.ev_save_repeat(jsonb, jsonb), public.my_notice_updates() from public, anon;
grant execute on function public.evx_when_where(public.ev_events), public.ev_ask_again(uuid), public.ev_save_repeat(jsonb, jsonb), public.my_notice_updates() to authenticated;

select public.migration_done(157, '157_easier_events.sql');
