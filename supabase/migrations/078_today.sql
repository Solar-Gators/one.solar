select public.migration_begin(78);
-- =============================================================================
-- 078: "Today" on the one.solar home screen: what's coming up, your open requests, and the team at a glance
-- =============================================================================
--
--   my_today() returns one object (what "Waiting on you" doesn't already cover; that's my_inbox, 067):
--     season     the current season (general.season)
--     coming     [{ kind: 'event' | 'shift', title, starts_at, ends_at, location, role, going, href }]
--                events in the next 14 days you're invited to (not excused, not cancelled), and shifts you're on
--                (confirmed or waiting for approval), soonest first, at most 8
--     requests   [{ number, title, status, updated_at }] your own requests that aren't finished (not Received,
--                Rejected or Cancelled), newest change first, at most 6
--     counts     { open_requests, to_approve, to_order, my_work, my_overdue }: the team's requests on their way
--                (Submitted, Approved, Ordered), those waiting for approval / ordering, and your open Workbench
--                items (and how many are overdue)
--   Like my_inbox it runs as the person asking (security invoker), so row-level security decides what's there;
--   an app this person can't read is left out. Nothing is written.
-- =============================================================================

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
    from requests
    where season = (select value ->> 'season' from app_settings where key = 'general');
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

select public.migration_done(78, '078_today.sql');
