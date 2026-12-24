select public.migration_begin(103);

-- =============================================================================
-- 103: tell people when an event is cancelled, and count last season's open orders on Today
-- =============================================================================
--
--   1. Cancelling an event emails everyone invited (not the people excused, nor whoever cancelled it), with the reason
--      if one was given. Putting it back on tells the same people. Nothing is sent for an event that's already over.
--      It's the "Event invitations" email, so turning that off (Admin, or your own account page) turns this off too.
--      Shifts already told their people (075).
--   2. my_today() counts the requests to approve, to order and on their way from every season, as the Queue does. It
--      only counted this season's, so orders placed before the season changed disappeared from Today.
-- =============================================================================

-- ---- 1. an event is called off, or back on --------------------------------------------------------------------

create or replace function public.evx_tell_invited(p_event uuid, p_cancelled boolean)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_settings jsonb := (select value from app_settings where key = 'notifications');
  v_who text := coalesce(my_display_name(), 'Someone');
  e ev_events;
  v_person profiles;
begin
  if v_settings is null or (v_settings -> 'enabled') is distinct from 'true'::jsonb
     or (v_settings -> 'events' -> 'event_invite' -> 'email') = 'false'::jsonb then
    return;
  end if;
  select * into e from ev_events where id = p_event;
  if e.id is null then return; end if;
  for v_person in
    select p.* from ev_invitees i join profiles p on p.id = i.user_id
    where i.event_id = e.id and not i.excused and p.id is distinct from auth.uid() and is_member(p.id)
  loop
    if v_person.notify_email and (v_person.notify_events -> 'event_invite' -> 'email') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, recipient_id, email, channel, payload)
      values ('event_invite', v_person.id, v_person.email, 'email', jsonb_build_object(
        'recipient_name', v_person.full_name,
        'what', case when p_cancelled then 'Cancelled: ' else 'Back on: ' end || e.title,
        'details', case when p_cancelled
          then v_who || ' cancelled ' || e.title || ' on ' || evx_when(e.starts_at)
               || case when trim(e.cancel_note) <> '' then '. Why: ' || trim(e.cancel_note) else '.' end
          else e.title || ' is back on: ' || evx_when(e.starts_at) || case when e.location <> '' then ' at ' || e.location else '' end || '.' end,
        'actor', v_who,
        'app_path', 'events/#/events/e/' || e.id));
    end if;
  end loop;
end;
$$;
revoke execute on function public.evx_tell_invited(uuid, boolean) from public, anon, authenticated;

-- 076's event save; new: the "103" part near the end.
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

  -- 103: called off, or back on: tell everyone invited, unless it's already over.
  if p_id is not null and (v.cancelled_at is null) <> (v_old.cancelled_at is null)
     and coalesce(v.ends_at, v.starts_at + interval '6 hours') > now() then
    perform evx_tell_invited(v.id, v.cancelled_at is not null);
  end if;
  return to_jsonb(v);
end;
$$;
revoke execute on function public.evx_save_event_064(uuid, jsonb) from public, anon, authenticated;

-- ---- 2. Today counts every season's open requests ----------------------------------------------------------------

-- 078's my_today; new: the request counts aren't limited to this season.
create or replace function public.my_today()
returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp
as $$
declare
  me     uuid := auth.uid();
  today  date := (now() at time zone 'America/New_York')::date;
  coming jsonb := '[]'::jsonb;
  part   jsonb;
  reqs   jsonb := '[]'::jsonb;
  counts jsonb := '{}'::jsonb;
  n      int;
  late   int;
begin
  if me is null then return null; end if;

  -- ---- Events: invitations and shifts in the next two weeks ---------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.starts_at), '[]') into part from (
      select 'event' as kind, e.title, e.starts_at, e.ends_at, e.location, '' as role,
             (select x.answer from ev_rsvps x where x.event_id = e.id and x.user_id = me) as going,
             'events/#/events/e/' || e.id as href
      from ev_events e
      join ev_invitees v on v.event_id = e.id and v.user_id = me and not v.excused
      where e.cancelled_at is null and e.starts_at > now() - interval '2 hours' and e.starts_at < now() + interval '14 days'
        and not exists (select 1 from ev_commitments c where c.event_id = e.id and c.user_id = me)
      order by e.starts_at
      limit 8) r;
    coming := coming || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  begin
    select coalesce(jsonb_agg(r order by r.starts_at), '[]') into part from (
      select 'shift' as kind, e.title, e.starts_at, e.ends_at, e.location, coalesce(sr.name, '') as role,
             case when c.status = 'confirmed' then 'yes' else c.status end as going,
             'events/#/events/s/' || c.schedule_id as href
      from ev_commitments c
      join ev_events e on e.id = c.event_id
      left join ev_shift_roles sr on sr.id = c.role_id
      where c.user_id = me and c.status in ('confirmed', 'pending', 'requested', 'proposed')
        and e.cancelled_at is null and e.starts_at > now() - interval '2 hours' and e.starts_at < now() + interval '14 days'
      order by e.starts_at
      limit 8) r;
    coming := coming || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  select coalesce(jsonb_agg(x order by x ->> 'starts_at'), '[]') into coming
  from (select x from jsonb_array_elements(coming) x order by x ->> 'starts_at' limit 8) s;

  -- ---- Orders: my open requests, and the team's ------------------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.updated_at desc), '[]') into reqs from (
      select request_number as number, coalesce(nullif(title, ''), 'Untitled request') as title, status, updated_at
      from requests
      where created_by = me and status not in ('Received', 'Rejected', 'Cancelled')
      order by updated_at desc
      limit 6) r;
    select jsonb_build_object(
      'open_requests', count(*) filter (where status in ('Submitted', 'Approved', 'Ordered')),
      'to_approve', count(*) filter (where status = 'Submitted'),
      'to_order', count(*) filter (where status = 'Approved'))
    into counts
    from requests;   -- 103: every season, like the Queue: last season's undelivered orders are still on their way
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Workbench: my open items ---------------------------------------------------------------------------
  begin
    select count(*), count(*) filter (where due_date < today) into n, late
    from pm_items where owner_id = me and category <> 'done' and archived_at is null;
  exception when insufficient_privilege or undefined_table or undefined_column then n := null;
  end;
  if n is not null then
    counts := counts || jsonb_build_object('my_work', n, 'my_overdue', late);
  end if;

  return jsonb_build_object(
    'season', (select value ->> 'season' from app_settings where key = 'general'),
    'coming', coming,
    'requests', reqs,
    'counts', counts);
end;
$$;
revoke execute on function public.my_today() from public, anon;
grant execute on function public.my_today() to authenticated;

select public.migration_done(103, '103_practice_year_fixes.sql');
