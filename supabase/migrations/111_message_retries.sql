select public.migration_begin(111);

-- =============================================================================
-- 111: a short email or Teams outage no longer loses messages
-- =============================================================================
--
--   1. finish_notification(): a failed message waits 5 minutes, 30 minutes, 2 hours, then 12 hours before each new try
--      (before: all 5 tries within a second). A test message is tried once, so its problem shows right away.
--   2. claim_notifications(): a message more than a day past its time is marked failed instead of going out late.
--      One the sender never reported back on is marked "may have arrived" and is never sent again by itself
--      (before: it went out again after 10 minutes, so somebody could get it twice).
--   3. retry_failed_notifications(): "Retry all failed", for messages up to a week old.
--   Messages already in the log keep their status. Ones still waiting from more than a day ago will be marked failed.
-- =============================================================================

alter table public.notification_outbox
  add column if not exists due_at timestamptz,                       -- when it was first meant to go out (send_after moves with each try)
  add column if not exists retried_at timestamptz,                   -- when an Admin pressed Retry
  add column if not exists maybe_arrived boolean not null default false;
update public.notification_outbox set due_at = send_after where due_at is null;
alter table public.notification_outbox alter column due_at set default now(), alter column due_at set not null;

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

  update notification_outbox set status = 'failed',
    error = left('Not sent: more than a day had passed.' || case when error <> '' then ' The last problem was: ' || error else '' end, 1000)
  where status = 'pending' and greatest(due_at, retried_at) < now() - interval '1 day';

  update notification_outbox set status = 'failed', maybe_arrived = true, error = 'The sender stopped before it could confirm this one.'
  where status = 'sending' and claimed_at < now() - interval '10 minutes';

  return query
  update notification_outbox set status = 'sending', attempts = attempts + 1, claimed_at = now()
  where id in (
    select id from notification_outbox
    where status = 'pending' and send_after <= now()
    order by id limit p_limit
    for update skip locked)
  returning *;
end;
$$;

-- Same as 010, plus the wait before the next try. A failure only counts while the message is out for sending, so it can't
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
    error = case when p_ok then '' else left(coalesce(p_error, ''), 1000) end
  where id = p_id and (p_ok or status = 'sending');
$$;

-- The sender lost the connection part-way: the message may have arrived, so only a person can send it again.
create or replace function public.finish_notification_unsure(p_id bigint, p_error text)
returns void
language sql security definer set search_path = public, pg_temp
as $$
  update notification_outbox set status = 'failed', maybe_arrived = true, error = left(coalesce(p_error, ''), 1000)
  where id = p_id and status = 'sending';
$$;

-- Same as 077, plus: it goes out now, however old it is.
create or replace function public.retry_notification(p_id bigint)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform require_permission('site.admin');
  update notification_outbox set status = 'pending', attempts = 0, error = '', maybe_arrived = false, send_after = now(), retried_at = now()
  where id = p_id and status = 'failed';
end;
$$;

-- Admin → Notifications → "Retry all failed": every message that failed or is waiting for its next try, now.
-- Left out: older than a week, may have arrived already, test messages, and people who left the team.
-- Answers { retried, left_out }.
create or replace function public.retry_failed_notifications()
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_retried int;
  v_left int;
begin
  perform require_permission('site.admin');
  update notification_outbox set status = 'pending', attempts = 0, error = '', send_after = now(), retried_at = now()
  where (status = 'failed' or (status = 'pending' and attempts > 0))
    and not maybe_arrived and event <> 'test' and due_at >= now() - interval '7 days'
    and (recipient_id is null or not is_former_member(recipient_id));
  get diagnostics v_retried = row_count;
  select count(*) into v_left from notification_outbox where status = 'failed' and event <> 'test' and due_at >= now() - interval '30 days';
  return jsonb_build_object('retried', v_retried, 'left_out', v_left);
end;
$$;

revoke execute on function public.finish_notification_unsure(bigint, text) from public, anon, authenticated;
grant execute on function public.finish_notification_unsure(bigint, text) to service_role;
revoke execute on function public.retry_failed_notifications() from public, anon;
grant execute on function public.retry_failed_notifications() to authenticated;

select public.migration_done(111, '111_message_retries.sql');
