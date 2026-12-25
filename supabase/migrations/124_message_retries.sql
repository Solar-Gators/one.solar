select public.migration_begin(124);

-- =============================================================================
-- 124: a short email or Teams outage no longer loses messages
-- =============================================================================
--
--   1. finish_notification(): a failed message waits 5 minutes, 30 minutes, 2 hours, then 12 hours before each new try
--      (before: all 5 tries within a second). A test message is tried once, so its problem shows right away.
--   2. claim_notifications(): a message more than a day past its time is marked failed instead of going out late.
--      One the sender never reported back on is marked "may have arrived" and is never sent again by itself
--      (before: it went out again after 10 minutes, so somebody could get it twice).
--   3. retry_failed_notifications(): "Retry all failed", for messages up to a week old. It leaves out the ones there is a
--      doubt about (notification_doubt): may have arrived, the person left the team, or no longer true ("was cancelled" for
--      a request that was put back). Retry on one of those asks first: retry_notification_anyway().
--      It also leaves out everything from before this update (old_backlog): only Retry on the message itself sends those.
--   4. Every message given up on gets failed_at, so "Waiting on you" tells Admins about it (113). The error says why.
--
--   This runs before the new sender (functions/send-notifications) is live, so the old one has to work with it. The old one
--   takes 25 messages at a time and can't tell a dropped connection from a refusal. claimed_with keeps them apart: when
--   the old sender is cut off, its messages go out again after 10 minutes, as before this update.
--   Messages already in the log keep their status. Ones waiting from more than a day ago are marked failed here, without
--   failed_at, so the Inbox doesn't announce an old backlog.
-- =============================================================================

alter table public.notification_outbox
  add column if not exists due_at timestamptz,                       -- when it was first meant to go out (send_after moves with each try)
  add column if not exists retried_at timestamptz,                   -- when an Admin pressed Retry
  add column if not exists maybe_arrived boolean not null default false,
  add column if not exists claimed_with int,                         -- how many the sender took at once (1: the new sender)
  add column if not exists old_backlog boolean not null default true; -- in the log before this update: every row there is now
alter table public.notification_outbox alter column old_backlog set default false;
update public.notification_outbox set due_at = send_after where due_at is null;
alter table public.notification_outbox alter column due_at set default now(), alter column due_at set not null;
update public.notification_outbox set status = 'failed', maybe_arrived = status = 'sending',
  error = left(case when status = 'sending' then 'The sender stopped before it could confirm this one.' else 'Not sent: more than a day had passed.' end || case when error <> '' then ' The last problem was: ' || error else '' end, 1000)
where status in ('pending', 'sending') and due_at < now() - interval '1 day';

-- ---- what makes a message wrong to send now ---------------------------------------------------------------------
-- '' while what the message says still holds, or why it doesn't. Only for messages about an order or an event.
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
      when 'request_update' then r.status is distinct from p_payload ->> 'status'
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
  end if;
  return '';
end;
$$;

-- '' if a failed message can simply be sent again, or what an Admin should know first.
create or replace function public.notification_doubt(m public.notification_outbox)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select concat_ws(' ',
    case when m.recipient_id is not null and is_former_member(m.recipient_id) then 'This person left the team.' end,
    case when m.maybe_arrived then 'It may have arrived already, so the person could get it twice.' end,
    nullif(notification_outdated(m.event, m.request_id, m.payload), ''));
$$;

-- Same as 013, plus due_at.
create or replace function public.delay_approval_messages()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_minutes text := (select value ->> 'approvalDelayMinutes' from app_settings where key = 'notifications');
begin
  if new.event = 'submitted' then
    new.send_after := now() + make_interval(mins => case when v_minutes ~ '^\d+$' then least(v_minutes::int, 1440) else 30 end);
    new.due_at := new.send_after;
  end if;
  return new;
end;
$$;

-- Same as 013, plus: nothing goes out more than a day late, and nothing that may have gone out is sent again.
create or replace function public.claim_notifications(p_limit int)
returns setof public.notification_outbox
language plpgsql security definer set search_path = public, pg_temp
as $$
#variable_conflict use_column
begin
  update notification_outbox o set status = 'cancelled', error = 'No longer waiting for approval when it was due.'
  from requests r
  where o.status = 'pending' and o.event = 'submitted' and o.request_id = r.id
    and (r.status <> 'Submitted' or coalesce((r.approval_plan ->> 'submitted_at')::timestamptz, o.created_at) > o.created_at);

  -- a new try, but it stopped being true while it waited (a first try goes out as it always did)
  update notification_outbox set status = 'cancelled', error = left('Not sent again: ' || notification_outdated(event, request_id, payload), 1000)
  where status = 'pending' and attempts > 0 and send_after <= now() and notification_outdated(event, request_id, payload) <> '';

  update notification_outbox set status = 'failed', failed_at = case when event <> 'test' then now() end,
    error = left('Not sent: more than a day had passed.' || case when error <> '' then ' The last problem was: ' || error else '' end, 1000)
  where status = 'pending' and greatest(due_at, retried_at) < now() - interval '1 day';

  -- cut off: the new sender had one message out, so that one is in doubt; the old one had up to 25, and they go out again
  update notification_outbox set status = 'pending', send_after = now()
  where status = 'sending' and claimed_at < now() - interval '10 minutes' and coalesce(claimed_with, 25) > 1 and attempts < 5;
  update notification_outbox set status = 'failed', failed_at = case when event <> 'test' then now() end, maybe_arrived = true,
    error = 'The sender stopped before it could confirm this one.'
  where status = 'sending' and claimed_at < now() - interval '10 minutes';

  return query
  update notification_outbox set status = 'sending', attempts = attempts + 1, claimed_at = now(), claimed_with = p_limit
  where id in (
    select id from notification_outbox
    where status = 'pending' and send_after <= now()
    order by id limit p_limit
    for update skip locked)
  returning *;
end;
$$;

-- Same as 113, plus the wait before the next try. A failure only counts while the message is out for sending, so it can't
-- bring back one that was stopped meanwhile (the person was deactivated).
create or replace function public.finish_notification(p_id bigint, p_ok boolean, p_error text)
returns void
language sql security definer set search_path = public, pg_temp
as $$
  update notification_outbox set
    status = case when p_ok then 'sent' when attempts >= 5 or event = 'test' then 'failed' else 'pending' end,
    send_after = case when p_ok then send_after
      else now() + (array[interval '5 minutes', interval '30 minutes', interval '2 hours', interval '12 hours'])[least(attempts, 4)] end,
    sent_at = case when p_ok then now() end,
    maybe_arrived = false,
    failed_at = case when not p_ok and attempts >= 5 and event <> 'test' then now() end,
    error = case when p_ok then '' else left(coalesce(p_error, ''), 1000) end
  where id = p_id and (p_ok or status = 'sending');
$$;

-- The sender lost the connection part-way: the message may have arrived, so only a person can send it again.
create or replace function public.finish_notification_unsure(p_id bigint, p_error text)
returns void
language sql security definer set search_path = public, pg_temp
as $$
  update notification_outbox set status = 'failed', maybe_arrived = true, failed_at = case when event <> 'test' then now() end,
    error = left(coalesce(p_error, ''), 1000)
  where id = p_id and status = 'sending';
$$;

-- Same as 077, plus: it goes out now, however old it is. If there is a doubt about it, it stops and says what (OS428).
create or replace function public.retry_notification(p_id bigint)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_doubt text;
begin
  perform require_permission('site.admin');
  select notification_doubt(o) into v_doubt from notification_outbox o where o.id = p_id and o.status = 'failed';
  if v_doubt <> '' then raise exception '%', v_doubt using errcode = 'OS428'; end if;
  perform retry_notification_anyway(p_id);
end;
$$;

-- The Admin was told what the doubt is, and wants it sent.
create or replace function public.retry_notification_anyway(p_id bigint)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform require_permission('site.admin');
  update notification_outbox set status = 'pending', attempts = 0, error = '', failed_at = null, maybe_arrived = false, send_after = now(), retried_at = now()
  where id = p_id and status = 'failed';
end;
$$;

-- Admin → Notifications → "Retry all failed": every message that failed or is waiting for its next try, now.
-- Left out: older than a week, from before this update, test messages, and the ones notification_doubt() says something about.
-- Answers { retried, left_out }. With p_only_count it changes nothing: the page asks "Send 12 messages again?" first.
create or replace function public.retry_failed_notifications(p_only_count boolean default false)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_ids bigint[];
  v_left int;
begin
  perform require_permission('site.admin');
  select coalesce(array_agg(o.id), '{}') into v_ids from notification_outbox o
  where (o.status = 'failed' or (o.status = 'pending' and o.attempts > 0)) and o.event <> 'test' and not o.old_backlog
    and o.due_at >= now() - interval '7 days' and notification_doubt(o) = '';
  select count(*) into v_left from notification_outbox
  where status = 'failed' and event <> 'test' and due_at >= now() - interval '30 days' and id <> all (v_ids);
  if not p_only_count then
    -- the status again: the sender may have taken one meanwhile
    update notification_outbox set status = 'pending', attempts = 0, error = '', failed_at = null, send_after = now(), retried_at = now()
    where id = any (v_ids) and (status = 'failed' or (status = 'pending' and attempts > 0));
  end if;
  return jsonb_build_object('retried', cardinality(v_ids), 'left_out', v_left);
end;
$$;

revoke execute on function public.finish_notification_unsure(bigint, text), public.notification_outdated(text, uuid, jsonb),
  public.notification_doubt(public.notification_outbox) from public, anon, authenticated;
grant execute on function public.finish_notification_unsure(bigint, text) to service_role;
revoke execute on function public.retry_failed_notifications(boolean), public.retry_notification_anyway(bigint) from public, anon;
grant execute on function public.retry_failed_notifications(boolean), public.retry_notification_anyway(bigint) to authenticated;

select public.migration_done(124, '124_message_retries.sql');
