select public.migration_begin(76);
-- 076: Events: "Anyone on the team with the link" as a choice of who's invited
--
--   An event, a "Find a time" poll or a shift schedule can be open to anyone on the team who has its link, instead
--   of (or as well as) naming divisions, subsystems, positions or people. The organizer copies the link from the
--   event, poll or schedule page and shares it anywhere; a team member who opens it is added (invite.joined) and
--   from then on it's exactly as if they'd been invited: RSVP, check-in, availability, sign-up. Guests (accounts the
--   team hasn't accepted) can't join by link. "New link" makes the old link stop working; people who already
--   joined stay. Turning the link off keeps them too (they show as "joined by link").
--
--   invite gains two keys: "link": true (the link works) and "joined": [ids] (set only by the database, never
--   taken from the browser: saving keeps whoever had joined). The link's secret is in ev_links, which nobody can
--   read directly: organizers get it from ev_invite_link().

-- ---- the links ------------------------------------------------------------------------------------------
create table public.ev_links (
  token        text primary key default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  event_id     uuid unique references public.ev_events (id) on delete cascade,
  poll_id      uuid unique references public.ev_polls (id) on delete cascade,
  schedule_id  uuid unique references public.ev_schedules (id) on delete cascade,
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  check (num_nonnulls(event_id, poll_id, schedule_id) = 1)
);
alter table public.ev_links enable row level security;
revoke all on public.ev_links from public, anon, authenticated;

-- ---- invites: link and joined ---------------------------------------------------------------------------
/** The members an invite covers (now also the people who joined by its link). */
create or replace function public.ev_invite_people(p_invite jsonb)
returns setof uuid language sql stable security definer set search_path = public, pg_temp
as $$
  with ids(kind, v) as (
    select k, jsonb_array_elements_text(case when jsonb_typeof(p_invite -> k) = 'array' then p_invite -> k else '[]' end)
    from unnest(array['divisions', 'subsystems', 'roles', 'people', 'joined']) k)
  select distinct p.id
  from profiles p
  where is_member(p.id) and (
    (p_invite -> 'all') = 'true'::jsonb
    or exists (select 1 from person_org o join ids on ids.kind = 'divisions' and ids.v = o.division_id::text where o.user_id = p.id)
    or exists (select 1 from person_org o join ids on ids.kind = 'subsystems' and ids.v = o.subsystem_id::text where o.user_id = p.id)
    or exists (select 1 from profile_roles r join ids on ids.kind = 'roles' and ids.v = r.role where r.user_id = p.id)
    or exists (select 1 from ids where ids.kind in ('people', 'joined') and ids.v = p.id::text));
$$;

/**
 * Clean an invite: { all } or { divisions, subsystems, roles, people }, plus { link } and { joined } (who joined by
 * link: callers put the stored list there, see evx_keep_joined). Role eligibility (p_lists) takes lists, never link
 * or joined. null when empty.
 */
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
    'lists', case when p_lists and jsonb_typeof(p -> 'lists') = 'array' and jsonb_array_length(p -> 'lists') > 0 then p -> 'lists' end,
    'link', case when not p_lists and (p -> 'link') = 'true'::jsonb then true end,
    'joined', case when not p_lists and jsonb_typeof(p -> 'joined') = 'array' and jsonb_array_length(p -> 'joined') > 0 then p -> 'joined' end));
  return nullif(v, '{}'::jsonb);
end;
$$;

/** p with p.invite.joined replaced by the stored list (old invite), so the browser can never set who joined. */
create or replace function public.evx_keep_joined(p jsonb, p_old jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$
  select case when p ? 'invite' and jsonb_typeof(p -> 'invite') = 'object' then
    jsonb_set(p, '{invite}', ((p -> 'invite') - 'joined')
      || case when jsonb_typeof(p_old -> 'joined') = 'array' and jsonb_array_length(p_old -> 'joined') > 0
              then jsonb_build_object('joined', p_old -> 'joined') else '{}'::jsonb end)
  else p end;
$$;

-- ---- saving events, polls and schedules keeps link and joined --------------------------------------------
-- 064's event save, unchanged except that the invite is cleaned by evx_clean_invite (so it may be just the link).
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
                           late_after_min, host_id, cohosts, created_by)
    values (trim(coalesce(p ->> 'title', '')), nullif(p ->> 'category_id', '')::uuid,
            coalesce(nullif(p ->> 'starts_at', '')::timestamptz, now()), nullif(p ->> 'ends_at', '')::timestamptz,
            trim(coalesce(p ->> 'location', '')), coalesce(p ->> 'notes', ''), coalesce(v_invite, '{"all": true}'),
            coalesce((p ->> 'ask_rsvp')::boolean, true), coalesce((p ->> 'allow_walkins')::boolean, true),
            evx_questions(p -> 'questions'), nullif(p ->> 'late_after_min', '')::int,
            coalesce(nullif(p ->> 'host_id', '')::uuid, auth.uid()), coalesce(v_cohosts, '{}'), auth.uid())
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
  return to_jsonb(v);
end;
$$;

create or replace function public.ev_save_event(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if p_id is not null then perform evx_not_a_shift(p_id); end if;
  return evx_save_event_064(p_id, evx_keep_joined(coalesce(p, '{}'), (select invite from ev_events where id = p_id)));
end;
$$;

alter function public.ev_save_poll(uuid, jsonb) rename to evx_save_poll_075;
create or replace function public.ev_save_poll(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  return evx_save_poll_075(p_id, evx_keep_joined(coalesce(p, '{}'), (select invite from ev_polls where id = p_id)));
end;
$$;

alter function public.ev_save_schedule(uuid, jsonb) rename to evx_save_schedule_075;
create or replace function public.ev_save_schedule(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  return evx_save_schedule_075(p_id, evx_keep_joined(coalesce(p, '{}'), (select invite from ev_schedules where id = p_id)));
end;
$$;

-- ---- the link itself ------------------------------------------------------------------------------------
/**
 * The invite link's secret for an event ('event'), poll ('poll') or schedule ('schedule'), made the first time it's
 * asked for. p_new: a new secret (the old link stops working). Its organizers only. Whether the link lets people in
 * is the invite's "link" (so it can be copied before it's switched on).
 */
create or replace function public.ev_invite_link(p_kind text, p_id uuid, p_new boolean default false)
returns text language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_token text;
  v_poll ev_polls;
begin
  if p_kind = 'event' then
    perform evx_require_runs(p_id);
    perform evx_not_a_shift(p_id);
    if p_new then delete from ev_links where event_id = p_id; end if;
    select token into v_token from ev_links where event_id = p_id;
    if v_token is null then insert into ev_links (event_id, created_by) values (p_id, auth.uid()) returning token into v_token; end if;
  elsif p_kind = 'poll' then
    v_poll := evx_require_runs_poll(p_id);
    if v_poll.schedule_id is not null then raise exception 'A shift poll asks its schedule''s people: share the schedule''s link.'; end if;
    if p_new then delete from ev_links where poll_id = p_id; end if;
    select token into v_token from ev_links where poll_id = p_id;
    if v_token is null then insert into ev_links (poll_id, created_by) values (p_id, auth.uid()) returning token into v_token; end if;
  elsif p_kind = 'schedule' then
    perform evx_require_runs_schedule(p_id);
    if p_new then delete from ev_links where schedule_id = p_id; end if;
    select token into v_token from ev_links where schedule_id = p_id;
    if v_token is null then insert into ev_links (schedule_id, created_by) values (p_id, auth.uid()) returning token into v_token; end if;
  else
    raise exception 'Unknown kind of invite link: %', p_kind;
  end if;
  if p_new then
    perform evx_log_about(case when p_kind = 'event' then p_id end, case when p_kind = 'poll' then p_id end,
                          case when p_kind = 'schedule' then p_id end, 'link_reset', null, '{}');
  end if;
  return v_token;
end;
$$;

/**
 * Open an invite link: a team member is added to the event, poll or schedule (invite.joined) if they weren't already
 * invited. Returns { kind, id, title, joined (true: just added) }. Not for guests, cancelled or finished events,
 * closed polls, or schedules that are drafts or closed; not once the organizer turned the link off or made a new one.
 */
create or replace function public.ev_join_link(p_token text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  l ev_links;
  e ev_events;
  pl ev_polls;
  s ev_schedules;
  v_kind text;
  v_id uuid;
  v_title text;
  v_invite jsonb;
  v_joined boolean := false;
begin
  perform evx_require_member();
  select * into l from ev_links where token = trim(coalesce(p_token, ''));
  if l.token is null then
    raise exception 'This invite link doesn''t work anymore. Ask the organizer for the new one.' using errcode = 'P0002';
  end if;
  if l.event_id is not null then
    select * into e from ev_events where id = l.event_id;
    v_kind := 'event'; v_id := e.id; v_title := e.title; v_invite := e.invite;
    if e.cancelled_at is not null then raise exception '"%" was cancelled.', e.title; end if;
    if coalesce(e.ends_at, e.starts_at + interval '6 hours') < now() then raise exception '"%" is over.', e.title; end if;
  elsif l.poll_id is not null then
    select * into pl from ev_polls where id = l.poll_id;
    v_kind := 'poll'; v_id := pl.id; v_title := pl.title; v_invite := pl.invite;
    if pl.closed_at is not null then raise exception 'The poll "%" is closed.', pl.title; end if;
  else
    select * into s from ev_schedules where id = l.schedule_id;
    v_kind := 'schedule'; v_id := s.id; v_title := s.title; v_invite := s.invite;
    if s.status = 'draft' then raise exception '"%" isn''t published yet. Try the link again once the organizer publishes it.', s.title; end if;
    if s.status = 'closed' then raise exception 'Sign-up for "%" is closed.', s.title; end if;
  end if;
  if (v_invite -> 'link') is distinct from 'true'::jsonb then
    raise exception 'The organizer turned this invite link off. Ask them to invite you.' using errcode = '42501';
  end if;

  if auth.uid() not in (select ev_invite_people(v_invite)) then
    v_invite := jsonb_set(v_invite, '{joined}',
      (case when jsonb_typeof(v_invite -> 'joined') = 'array' then v_invite -> 'joined' else '[]'::jsonb end) || to_jsonb(auth.uid()::text));
    if v_kind = 'event' then
      update ev_events set invite = v_invite where id = v_id;
      perform evx_sync_invitees(v_id);
    elsif v_kind = 'poll' then
      update ev_polls set invite = v_invite where id = v_id;
      perform evx_sync_poll_invitees(v_id);
    else
      update ev_schedules set invite = v_invite where id = v_id;
      perform evx_sync_schedule_invitees(v_id);
      -- Its shift poll (if any) asks the schedule's people.
      perform evx_sync_poll_invitees(x.id) from ev_polls x where x.schedule_id = v_id and x.closed_at is null;
    end if;
    perform evx_log_about(case when v_kind = 'event' then v_id end, case when v_kind = 'poll' then v_id end,
                          case when v_kind = 'schedule' then v_id end, 'joined_link', auth.uid(), '{}');
    v_joined := true;
  end if;
  return jsonb_build_object('kind', v_kind, 'id', v_id, 'title', v_title, 'joined', v_joined);
end;
$$;

-- ---- grants -------------------------------------------------------------------------------------------
revoke execute on function public.evx_keep_joined(jsonb, jsonb), public.evx_save_poll_075(uuid, jsonb), public.evx_save_schedule_075(uuid, jsonb),
  public.ev_save_poll(uuid, jsonb), public.ev_save_schedule(uuid, jsonb), public.ev_invite_link(text, uuid, boolean), public.ev_join_link(text)
  from public, anon;
revoke execute on function public.evx_keep_joined(jsonb, jsonb), public.evx_save_poll_075(uuid, jsonb), public.evx_save_schedule_075(uuid, jsonb)
  from authenticated;
grant execute on function public.ev_save_poll(uuid, jsonb), public.ev_save_schedule(uuid, jsonb), public.ev_invite_link(text, uuid, boolean),
  public.ev_join_link(text)
  to authenticated;

select public.migration_done(76, '076_invite_links.sql');
