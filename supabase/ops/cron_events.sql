-- Events scheduling (075): run the timed work every 15 minutes, even when nobody has Events open.
--
-- Optional, and not a migration: run it once by hand in Supabase → SQL Editor. Without it, Events still does the
-- same work whenever someone opens the app (at most every 15 minutes), which is enough for a team that uses it
-- most days. With it, these also happen on quiet days:
--   - poll reminders (a day before an availability poll's deadline, to the people who haven't answered) and
--     closing polls whose deadline passed;
--   - shift reminders (the day before, to the people on the shift);
--   - reminders an hour before an event, when its host asked for them (153). Without this job they can go out late, or not
--     at all when nobody has Events open in that hour. cron_send_notifications.sql has to be on as well: it sends them;
--   - taking people who left the team off shifts still to come (the waitlist moves up).
-- (Sign-up closing at a schedule's "Sign-up closes" time needs no job: the database checks the time on each sign-up.)
--
-- It needs no secret: the job runs inside the database and calls one function, public.ev_run_scheduled(), which
-- does nothing but the hour reminders if it already ran in the last 15 minutes, and never sends the same reminder twice.
--
-- Before running: Supabase → Integrations (or Database → Extensions): turn on pg_cron (it's already on if
-- supabase/ops/cron_send_notifications.sql was set up).
--
-- Check it: select * from cron.job_run_details where jobid = (select jobid from cron.job where jobname = 'events-timed')
--             order by start_time desc limit 5;
--           select * from public.ev_schedule_state;
-- Stop it:  select cron.unschedule('events-timed');

do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    raise exception 'Turn on pg_cron first (Supabase → Integrations). Nothing was scheduled.';
  end if;
  if to_regprocedure('public.ev_run_scheduled(boolean)') is null then
    raise exception 'Events scheduling isn''t in this database yet (migration 075). Nothing was scheduled.';
  end if;
  perform cron.unschedule(jobid) from cron.job where jobname = 'events-timed';
  perform cron.schedule('events-timed', '*/15 * * * *', 'select public.ev_run_scheduled(false)');
end;
$$;
