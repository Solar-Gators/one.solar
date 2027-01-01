select public.migration_begin(190);

-- "Is it still true?", the same for email, Teams and push. 189 asked it about Workbench, sponsors, evaluations and what a poll decided
-- for a push only. An email or a Teams message that waits (a new try, Retry, or Teams' twenty in five minutes) is now asked the same,
-- in one function: notification_untrue. A first email still goes out at once. Messages queued before this update don't say which item
-- or which kind they are about, so they are only asked what they can answer. What only matters on a locked screen stays in push_why_not.

/** Why this message isn't true any more, or ''. For email, Teams and push: claim_notifications, notification_doubt (Retry), push_why_not. */
create or replace function public.notification_untrue(o public.notification_outbox)
returns text language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  u uuid := o.recipient_id; e ev_events; it pm_items; va evals; v_pref jsonb; v_kind text := coalesce(o.payload ->> 'kind', ''); v_id uuid; v_old text := ''; v_one jsonb;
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
$$;
revoke execute on function public.notification_untrue(public.notification_outbox) from public, anon, authenticated;

/** Why this push shouldn't go out after all, or '': the switches, the team, what they may see, and whether it's still true. */
create or replace function public.push_why_not(o public.notification_outbox)
returns text language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  u uuid := o.recipient_id; r requests; e ev_events; v_said text := coalesce(o.payload ->> 'what', ''); v_id uuid; v_old text := ''; v_one jsonb;
begin
  if not exists (select 1 from push_devices where id = o.device_id and user_id = u) then return 'Push notifications were turned off on that device.'; end if;
  if not is_member(u) then return 'They aren''t on the team any more.'; end if;
  if o.event = 'test' then return ''; end if;
  if not push_on() then return 'Push notifications were turned off for the team.'; end if;
  if not push_wanted(u, o.event) then return 'This message was turned off.'; end if;
  if o.payload ? 'each' then   -- several in one message (ai_many_tell): it goes while one of them may
    for v_one in select x from jsonb_array_elements(o.payload -> 'each') x loop
      o.payload := v_one;
      v_old := push_why_not(o);
      exit when v_old = '';
    end loop;
    return v_old;
  end if;
  v_old := notification_untrue(o);
  if v_old <> '' then return v_old; end if;

  if o.request_id is not null then
    select * into r from requests where id = o.request_id;
    if not (r.created_by is not distinct from u or user_has_permission(u, 'request.review')
      or case when r.trip_id is null then r.status <> 'Draft' or user_has_permission(u, 'request.order')
         else r.paid_by is not distinct from u or user_has_permission(u, 'finances.view') or user_has_permission(u, 'finances.edit') end) then return 'They can''t see that request any more.'; end if;
    if o.event = 'submitted' and exists (select 1 from approvals where request_id = r.id and approver_id = u and created_at > o.created_at) then return 'They answered already.'; end if;
  elsif o.event = 'event_invite' then
    v_id := (o.payload ->> 'event_id')::uuid;
    if v_id is not null and not exists (select 1 from ev_invitees where event_id = v_id and user_id = u) then return 'They aren''t invited any more.'; end if;
  elsif o.event = 'event_schedule' and not o.payload ? 'event_id' then
    v_id := substring(o.payload ->> 'app_path' from '/s/([0-9a-f-]{36})')::uuid;
    if v_id is not null and not exists (select 1 from ev_schedules where id = v_id) then return 'The schedule was deleted.'; end if;
  elsif o.event = 'event_schedule' then
    select * into e from ev_events where id = (o.payload ->> 'event_id')::uuid;
    if e.id is null then return 'The shift was deleted.'; end if;
    if e.starts_at is distinct from (o.payload ->> 'starts_at')::timestamptz then return 'The shift was moved again.'; end if;
    if e.starts_at <= now() then return 'The shift has already started.'; end if;
    if (e.cancelled_at is not null) <> (v_said like 'Shift cancelled: %') then return case when e.cancelled_at is null then 'The shift is back on.' else 'The shift was cancelled.' end; end if;
    if v_said ~ '^(You''re on a shift|Confirm your shift|You''re in|You''re on|Shift moved|Shift changed|Tomorrow): '
       and not exists (select 1 from ev_commitments where event_id = e.id and user_id = u and status in ('requested', 'pending', 'confirmed', 'waitlisted')) then return 'They aren''t on the shift any more.'; end if;
  end if;
  return '';
end;
$$;

/** What speaks against sending it again: shown before Retry. */
create or replace function public.notification_doubt(m notification_outbox)
returns text language sql stable security definer set search_path = public, pg_temp
as $$
  select concat_ws(' ',
    case when m.recipient_id is not null and is_former_member(m.recipient_id) then 'This person left the team.' end,
    case when m.maybe_arrived then 'It may have arrived already, so the person could get it twice.' end,
    nullif(notification_untrue(m), ''));
$$;

/** The emails and Teams messages for the sender: 189's, asking notification_untrue. A push has claim_push. */
create or replace function public.claim_notifications(p_limit integer)
returns SETOF notification_outbox language plpgsql security definer set search_path = public, pg_temp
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
  update notification_outbox o set status = 'cancelled', error = left('Not sent again: ' || notification_untrue(o), 1000)
  where channel <> 'push' and status = 'pending' and attempts > 0 and send_after <= now() and notification_untrue(o) <> '';

  -- an event's reminder is only worth sending while the event is still at that time, the first try too; on Teams the others may have waited as well
  update notification_outbox o set status = 'cancelled', error = left('Not sent: ' || notification_untrue(o), 1000)
  where status = 'pending' and (event = 'event_reminder' or channel = 'teams' and event in ('event_invite', 'event_schedule', 'event_poll')) and send_after <= now() and notification_untrue(o) <> '';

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
$$;

-- ---- queueing: with what it takes to ask later ------------------------------------------------------------------

/** Workbench: an email and a Teams message say which item and which kind, like a push. */
create or replace function public.pmx_notify(p_users uuid[], p_kind text, p_item uuid, p_title text, p_body text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_item     pm_items;
  v_settings jsonb := (select value from app_settings where key = 'notifications');
  v_ev       jsonb := v_settings -> 'events' -> 'project_update';
  v_actor    text := coalesce(my_display_name(), 'one.solar');
  v_person   profiles;
  v_pref     jsonb;
  v_payload  jsonb;
  v_quiet    boolean := coalesce(current_setting('pm.quiet', true), '') = '1';
  v_system   boolean := coalesce(current_setting('pm.system', true), '') = '1';   -- a timed reminder: nobody "did" it
begin
  if v_system then v_actor := 'one.solar'; end if;
  p_body := os_plain_text(p_body);
  select * into v_item from pm_items where id = p_item;
  if v_item.id is null then return; end if;
  v_payload := jsonb_build_object('what', v_item.key || ': ' || p_title, 'details', regexp_replace(p_body, '\s+', ' ', 'g'),
    'actor', v_actor, 'item_id', p_item, 'kind', p_kind, 'app_path', 'projects/#/projects/item/' || v_item.key);
  for v_person in
    select pr.* from profiles pr where pr.id = any(p_users) and (v_system or pr.id is distinct from auth.uid())
      and 'view' = any(pmx_caps_for(v_item.project_id, pr.id))
  loop
    v_pref := coalesce((select notify -> p_kind from pm_prefs where user_id = v_person.id), '{}');
    if (v_pref -> 'inapp') is distinct from 'false'::jsonb then
      update pm_notifications set title = p_title, body = p_body, actor_name = v_actor, created_at = now()
      where id = (select id from pm_notifications where user_id = v_person.id and item_id = p_item and kind = p_kind
                    and read_at is null and batch is null and created_at > now() - interval '10 minutes' order by id desc limit 1);
      if not found then
        insert into pm_notifications (user_id, project_id, item_id, kind, title, body, actor_name)
        values (v_person.id, v_item.project_id, p_item, p_kind, p_title, p_body, v_actor);
      end if;
    end if;
    -- Email / Teams: not for bulk edits, and only the kinds that ask something of the person unless they opted in.
    if v_quiet or v_settings is null or (v_settings -> 'enabled') is distinct from 'true'::jsonb or v_ev is null then continue; end if;
    if (v_pref -> 'email') = 'false'::jsonb then continue; end if;
    if p_kind not in ('assigned', 'mentioned', 'review', 'due', 'dependency', 'automation') and (v_pref -> 'email') is distinct from 'true'::jsonb then continue; end if;
    perform push_to(array[v_person.id], 'project_update', jsonb_build_object('what', case when p_kind = 'automation' then 'From a rule: ' || v_item.title else p_title end, 'key', v_item.key,
      'item_id', p_item, 'kind', p_kind, 'app_path', 'projects/#/projects/item/' || v_item.key));
    if (v_ev -> 'email') = 'true'::jsonb and v_person.notify_email
       and (v_person.notify_events -> 'project_update' -> 'email') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, recipient_id, email, channel, payload)
      values ('project_update', v_person.id, v_person.email, 'email', v_payload || jsonb_build_object('recipient_name', v_person.full_name));
    end if;
    if (v_ev -> 'teams') = 'true'::jsonb and v_person.notify_teams
       and (v_person.notify_events -> 'project_update' -> 'teams') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, recipient_id, email, channel, payload)
      values ('project_update', v_person.id, v_person.email, 'teams', v_payload || jsonb_build_object('recipient_name', v_person.full_name));
    end if;
  end loop;
end;
$$;

/** Evaluations: which kind, and when the meeting is. */
create or replace function public.notify_eval(p_eval uuid, p_kind text, p_recipients uuid[])
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_settings jsonb := (select value from app_settings where key = 'notifications');
  v_ev       jsonb := v_settings -> 'events' -> 'eval_update';
  e          evals;
  s          jsonb;
  v_type     text;
  v_sem      text;
  v_actor    text := coalesce(my_display_name(), 'Someone');
  v_when     text;
  v_what     text;
  v_details  text;
  v_path     text;
  v_payload  jsonb;
  v_person   profiles;
  v_seen     text;
  v_eval     uuid;   -- 174: which evaluation it is about, and whose. A self-eval's messages say nothing about one.
  v_about    uuid;
begin
  if v_settings is null or (v_settings -> 'enabled') is distinct from 'true'::jsonb or v_ev is null then return; end if;
  select * into e from evals where id = p_eval;
  if e.id is null then return; end if;
  s := coalesce(e.type_settings, eval_default_settings());
  if e.kind <> 'self' then v_eval := e.id; v_about := coalesce(eval_subject_account(e), e.member_id); end if;
  if (s -> 'notify' ->> case p_kind when 'self_submitted' then 'submitted' else p_kind end) is distinct from 'true' then return; end if;
  v_type := coalesce((select name from eval_types where id = e.type_id), 'Solar Evals');
  v_sem := coalesce(nullif(e.semester, ''), 'this semester');
  v_seen := s -> 'visibility' -> 'eval' ->> 'subject';
  v_when := to_char(e.meeting_at at time zone 'America/New_York', 'FMDay, FMMonth FMDD "at" FMHH12:MI AM');
  v_path := 'evals/#/evals/' || e.id;

  if p_kind = 'self_submitted' then
    v_what := e.member_name || '''s self-eval is in';
    v_details := e.member_name || ' submitted their self-evaluation for ' || v_sem || '. Fill out your eval for them'
      || case s -> 'visibility' -> 'answers' ->> 'evaluator'
           when 'submitted' then '; their answers are on it.'
           when 'final' then '; you''ll see their answers once yours is finished.'
           else '.' end;
    v_path := 'evals/#/evals';
  elsif p_kind = 'input' then
    v_what := 'Your input on ' || e.member_name || '''s eval';
    v_details := v_actor || ' is writing ' || e.member_name || '''s ' || v_type || ' for ' || v_sem || ' and would like your input as '
      || lower(eval_lbl(s, 'input')) || '.'
      || case when s -> 'visibility' -> 'eval' ->> 'input' = 'draft'
              then ' You can read it in Solar Evals as they write it' || case when (s -> 'input' ->> 'notes')::boolean then ', and leave them notes' else '' end || '.'
              else ' Talk to them before they finish it.' end;
  elsif p_kind = 'finished' then
    v_what := case when v_seen = 'final' then 'Your evaluation is ready' else 'Your evaluation is complete' end;
    v_details := v_actor || ' finished your ' || v_type || ' for ' || v_sem || '.'
      || case when v_seen = 'final' then ' You can read it now' || case when (s ->> 'comments')::boolean then ', and add your own comments' else '' end || '.'
              when (s ->> 'meeting')::boolean then ' You''ll have a meeting to go over it; you''ll get the time and place.'
              else '' end;
    if v_seen <> 'final' then v_path := 'evals/#/evals'; end if;
  elsif p_kind = 'meeting' then
    v_what := 'Eval meeting: ' || v_when;
    v_details := v_actor || ' scheduled your eval meeting for ' || v_when
      || case when e.meeting_place <> '' then ' (' || e.meeting_place || ')' else '' end || '.';
    if e.kind <> 'self' and v_seen <> 'final' then v_path := 'evals/#/evals'; end if;
  elsif p_kind = 'shared' then
    v_what := 'Your evaluation is ready';
    v_details := v_actor || ' shared your ' || coalesce(nullif(e.semester, ''), '') || ' evaluation. You can read it'
      || case when e.self_eval_id is not null then ' next to your self-evaluation' else '' end
      || case when (s ->> 'comments')::boolean then ', and add your own comments' else '' end || '.';
  else
    return;
  end if;

  v_payload := jsonb_build_object(
    'what', v_what, 'details', regexp_replace(v_details, '\s+', ' ', 'g'), 'actor', v_actor,
    'member', e.member_name, 'semester', e.semester, 'app_path', v_path, 'kind', p_kind)
    || case when p_kind = 'meeting' then jsonb_build_object('starts_at', e.meeting_at) else '{}' end;
  perform push_to(array_remove(p_recipients, auth.uid()), 'eval_update', jsonb_build_object('app_path', v_path, 'kind', p_kind) || case when p_kind = 'meeting' then jsonb_build_object('starts_at', e.meeting_at) else '{}' end, null, v_eval, v_about);

  for v_person in
    select * from profiles where id = any(p_recipients) and id is distinct from auth.uid()
  loop
    if (v_ev -> 'email') = 'true'::jsonb and v_person.notify_email
       and (v_person.notify_events -> 'eval_update' -> 'email') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, recipient_id, email, channel, about_eval, about_id, payload)
      values ('eval_update', v_person.id, v_person.email, 'email', v_eval, v_about, v_payload || jsonb_build_object('recipient_name', v_person.full_name));
    end if;
    if (v_ev -> 'teams') = 'true'::jsonb and v_person.notify_teams
       and (v_person.notify_events -> 'eval_update' -> 'teams') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, recipient_id, email, channel, about_eval, about_id, payload)
      values ('eval_update', v_person.id, v_person.email, 'teams', v_eval, v_about, v_payload || jsonb_build_object('recipient_name', v_person.full_name));
    end if;
  end loop;
end;
$$;

/** What a poll decided: when the event is. */
create or replace function public.evx_notify(p_users uuid[], p_what text, p_details text, p_path text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_channel text;
  v_kind text := case when p_path like '%/poll/%' or p_path like '%/e/%' then 'event_poll' else 'event_schedule' end;   -- /e/: what a poll decided
  v_push jsonb := '{}';
  e ev_events;
  v_tz text;
  v_at jsonb := coalesce((select jsonb_build_object('starts_at', x.starts_at) from ev_events x where x.id = substring(p_path from '/e/([0-9a-f-]{36})$')::uuid), '{}');
begin
  foreach v_channel in array '{email,teams}'::text[] loop
    continue when not evx_sends(v_kind, v_channel);
    insert into notification_outbox (event, recipient_id, email, channel, payload)
    select v_kind, p.id, p.email, v_channel, jsonb_build_object('recipient_name', p.full_name, 'what', p_what, 'details', p_details,
      'actor', coalesce(my_display_name(), ''), 'app_path', p_path) || v_at
    from profiles p where p.id = any(p_users) and p.id is distinct from auth.uid() and is_member(p.id) and evx_takes(p, v_kind, v_channel);
  end loop;

  if not push_on() then return; end if;
  if p_path like '%/e/%' then
    select * into e from ev_events where id = substring(p_path from '/e/([0-9a-f-]{36})$')::uuid;
    if e.id is not null then v_push := push_event(e) || jsonb_build_object('what', 'It''s decided: ' || e.title); end if;
  elsif v_kind = 'event_schedule' then
    select x.* into e from ev_events x left join ev_schedules s on s.id = x.schedule_id
    where x.kind = 'shift' and x.starts_at > now() - interval '1 day' and right(p_what, length(x.title) + 1) = ' ' || x.title and position(evx_when(x.starts_at, s.tz) in p_details) > 0
    order by position(evx_when(x.starts_at, s.tz) in p_details) desc, x.updated_at desc limit 1;
    if e.id is not null then
      select tz into v_tz from ev_schedules where id = e.schedule_id;
      v_push := push_event(e, v_tz);
      if p_what like 'Shift moved: %' then v_push := v_push || jsonb_build_object('when', 'Now ' || (v_push ->> 'when') || '. Can you still make it?');
      elsif p_what ~ '^(Shift cancelled|Taken off a shift): ' then v_push := v_push || jsonb_build_object('when', 'It was ' || (v_push ->> 'when') || '.'); end if;
    end if;
  end if;
  perform push_to(array_remove(p_users, auth.uid()), v_kind, jsonb_build_object('what', p_what, 'app_path', p_path) || v_push);
end;
$$;

/** Several changes an AI made in one go: an email and a Teams message keep what each was about, like a push. */
create or replace function public.ai_many_tell()
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare g record;
begin
  if ai_client() is null then return; end if;
  update pm_notifications n set batch = x.batch from (
    select id, min(id) over w as batch, count(*) over w as n from pm_notifications
    where created_at = now() and read_at is null and kind in ('status', 'dependency', 'automation', 'mentioned')
    window w as (partition by user_id, kind, case when kind <> 'mentioned' then project_id end)) x where x.id = n.id and x.n > 1;
  for g in select recipient_id, channel, device_id, event, min(id) as id, count(*) as n, array_agg(id) as ids, string_agg(distinct payload ->> 'sponsor', ', ') as names, string_agg(payload ->> 'details', ' ' order by id) as said,
      jsonb_agg(payload - array['details', 'recipient_name', 'device'] order by id) as each from notification_outbox
    where created_at = now() and status = 'pending' and event in ('sponsor_update', 'event_schedule', 'event_poll', 'project_update') group by recipient_id, channel, device_id, event having count(*) > 1 loop
    update notification_outbox set payload = jsonb_build_object('each', g.each) || case when g.channel = 'push' then (payload - array['when', 'where', 'time', 'event', 'key', 'item_id', 'event_id', 'starts_at', 'kind']) || case g.event
        when 'sponsor_update' then jsonb_build_object('sponsor', g.n || ' sponsors', 'what', left('Changes on ' || g.names, 200), 'app_path', 'sponsors/#/sponsors')
        when 'project_update' then jsonb_build_object('what', g.n || ' changes in Workbench', 'app_path', 'inbox/')
        else jsonb_build_object('what', g.n || case g.event when 'event_poll' then ' polls' else ' changes to shifts' end, 'app_path', 'events/#/events') end
      when g.event = 'sponsor_update' then (payload - array['stage', 'amount', 'kind']) || jsonb_build_object('sponsor', g.n || ' sponsors', 'what', left('changes on ' || g.names, 600), 'path', '/sponsors')
      else payload || jsonb_build_object('what', g.n || case g.event when 'event_schedule' then ' changes to shifts' when 'event_poll' then ' polls' else ' changes in Workbench' end, 'details', left(g.said, 3000)) end where id = g.id;
    delete from notification_outbox where id = any(g.ids) and id <> g.id;
  end loop;
end;
$$;

select public.migration_done(190, '190_mail_still_true.sql');
