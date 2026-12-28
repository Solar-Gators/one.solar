-- Shifts keep their clock times when the clocks change. A repeat's end, and a copied schedule's one-off shifts, were worked
-- out in hours gone by, so they were an hour off across a change: 10 PM to 6 AM on that night in March ended at 7 AM.
-- Nothing already saved is changed.
select public.migration_begin(135);

/**
 * The moment a wall clock shows p_local in p_tz, as the pages work it out (zonedToUtc in orders/js/events/slots.js): a time
 * that comes twice in November is the first one, and one that's skipped in March is an hour later.
 */
create or replace function public.evx_clock(p_local timestamp, p_tz text)
returns timestamptz language sql stable set search_path = public, pg_temp
as $$
  select case when (x.t - interval '1 hour') at time zone p_tz = p_local then x.t - interval '1 hour' else x.t end
  from (select p_local at time zone p_tz as t) x
$$;

-- Three arguments now, so the two-argument one goes: only the functions below call it.
drop function if exists public.evx_generate_series(uuid, date);

/**
 * Make (or bring up to date) a series' shifts from p_from on (null: all of them). Shifts edited on their own
 * (detached), cancelled ones and ones that already started are left alone. A shift the rule no longer makes is
 * deleted, or cancelled (people told) if someone is on it. Returns how many shifts were added.
 * p_was: the rule before this change. If its start, length and split are the same, shifts already made keep the times
 * they have, so changing a label or the roles never moves one.
 */
create or replace function public.evx_generate_series(p_series uuid, p_from date default null, p_was jsonb default null)
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r ev_series;
  s ev_schedules;
  v_start time;
  v_len int;
  v_split int;
  v_slots int;
  d date;
  k int;
  v_at timestamptz;
  v_end timestamptz;
  e ev_events;
  v_added int := 0;
  v_keep uuid[] := '{}';
  v_title text;
  v_count int := 0;
  v_retime boolean;
begin
  select * into r from ev_series where id = p_series;
  select * into s from ev_schedules where id = r.schedule_id;
  v_start := coalesce(nullif(r.rule ->> 'start', ''), '18:00')::time;
  v_len := coalesce(nullif(r.rule ->> 'length_min', '')::int, 180);
  v_split := nullif(r.rule ->> 'split_min', '')::int;
  if v_len < 15 or v_len > 1440 then raise exception 'A shift lasts between 15 minutes and 24 hours.'; end if;
  if v_split is not null and (v_split < 15 or v_split > v_len) then raise exception 'Split into pieces of at least 15 minutes and at most the whole time.'; end if;
  v_retime := p_was is null
    or coalesce(nullif(p_was ->> 'start', ''), '18:00')::time <> v_start
    or coalesce(nullif(p_was ->> 'length_min', '')::int, 180) <> v_len
    or nullif(p_was ->> 'split_min', '')::int is distinct from v_split;
  v_slots := case when v_split is null then 1 else v_len / v_split end;
  v_title := left(s.title || case when r.label <> '' then ' · ' || r.label else '' end, 120);
  select count(*) into v_count from evx_rule_dates(r.rule) x where x <> all(r.skip_dates);
  if v_count * v_slots > 200 then
    raise exception 'That makes % shifts; one repeat can make at most 200. Shorten the dates or make two.', v_count * v_slots;
  end if;

  for d in select x from evx_rule_dates(r.rule) x where x <> all(r.skip_dates) loop
    for k in 0 .. v_slots - 1 loop
      v_at := evx_clock(d + v_start + make_interval(mins => k * coalesce(v_split, 0)), s.tz);
      v_end := evx_clock(d + v_start + make_interval(mins => k * coalesce(v_split, 0) + coalesce(v_split, v_len)), s.tz);
      select * into e from ev_events where series_id = p_series and series_date = d and series_slot = k;
      if e.id is not null and not v_retime then   -- its times stay exactly as they were saved
        v_at := e.starts_at;
        v_end := e.ends_at;
      end if;
      continue when v_end <= v_at;   -- all of it falls in the hour the clocks skip in March
      if e.id is not null then
        v_keep := v_keep || e.id;
        if (p_from is null or d >= p_from) and not e.detached and e.cancelled_at is null and e.starts_at > now()
           and (e.starts_at <> v_at or e.ends_at <> v_end or e.shift_label <> r.label or e.location <> coalesce(nullif(r.location, ''), s.location)) then
          update ev_events set starts_at = v_at, ends_at = v_end, shift_label = r.label, title = v_title,
            location = coalesce(nullif(r.location, ''), s.location), updated_at = now() where id = e.id;
          if e.starts_at <> v_at or e.ends_at <> v_end then perform evx_shift_changed(e.id, true, false); end if;
        end if;
        if (p_from is null or d >= p_from) and not e.detached and e.starts_at > now() then
          perform evx_apply_roles(e.id, r.roles, not exists (select 1 from ev_commitments c where c.event_id = e.id
            and c.status in ('proposed', 'requested', 'pending', 'confirmed', 'waitlisted')));
        end if;
      elsif v_end > now() and (p_from is null or d >= p_from) then
        insert into ev_events (kind, schedule_id, series_id, series_date, series_slot, title, shift_label, category_id, starts_at, ends_at,
                               location, invite, ask_rsvp, allow_walkins, questions, late_after_min, host_id, cohosts, created_by)
        values ('shift', s.id, p_series, d, k, v_title, r.label, s.category_id, v_at, v_end, coalesce(nullif(r.location, ''), s.location),
                '{}', false, true, s.questions, s.late_after_min, s.host_id, s.cohosts, auth.uid())
        returning * into e;
        insert into ev_secrets (event_id) values (e.id);
        perform evx_apply_roles(e.id, r.roles, true);
        v_keep := v_keep || e.id;
        v_added := v_added + 1;
      end if;
    end loop;
  end loop;

  -- What the rule no longer makes (from p_from on, still to come, not edited on its own).
  for e in select * from ev_events where series_id = p_series and id <> all(v_keep) and not detached and starts_at > now()
             and (p_from is null or series_date >= p_from) loop
    if exists (select 1 from ev_commitments where event_id = e.id and status in ('requested', 'pending', 'confirmed', 'waitlisted')) then
      if e.cancelled_at is null then
        update ev_events set cancelled_at = now(), cancel_note = 'Taken off the schedule', checkin_open = false, updated_at = now() where id = e.id;
        perform evx_shift_changed(e.id, false, true, 'it was taken off the schedule');
      end if;
    else
      delete from ev_events where id = e.id;
    end if;
  end loop;
  return v_added;
end;
$$;

/**
 * Add (p_id null) or change a repeating set of shifts. p: schedule_id, rule, roles, label, location, skip_dates.
 * p_from (a date): change only shifts from that date on: the series is split there, earlier shifts keep the old rule.
 * Returns { series, added }.
 */
create or replace function public.ev_save_series(p_id uuid, p jsonb, p_from date default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r ev_series;
  o ev_series;
  s ev_schedules;
  v_rule jsonb;
  v_added int;
begin
  p := coalesce(p, '{}');
  if p_id is null then
    s := evx_require_runs_schedule(nullif(p ->> 'schedule_id', '')::uuid);
  else
    select * into o from ev_series where id = p_id;
    if o.id is null then raise exception 'That repeat doesn''t exist.' using errcode = 'P0002'; end if;
    s := evx_require_runs_schedule(o.schedule_id);
  end if;
  v_rule := coalesce(p -> 'rule', o.rule);
  if v_rule is null or jsonb_typeof(v_rule) <> 'object' or nullif(v_rule ->> 'from', '') is null then raise exception 'Choose the first day.'; end if;
  if coalesce(v_rule ->> 'freq', 'once') not in ('once', 'daily', 'weekly') then raise exception 'Repeat once, daily or weekly.'; end if;
  if v_rule ->> 'freq' = 'weekly' and coalesce(jsonb_array_length(case when jsonb_typeof(v_rule -> 'days') = 'array' then v_rule -> 'days' end), 0) = 0 then
    raise exception 'Pick the weekdays it repeats on.';
  end if;
  if coalesce(v_rule ->> 'freq', 'once') <> 'once' and (nullif(v_rule ->> 'until', '') is null or (v_rule ->> 'until')::date < (v_rule ->> 'from')::date) then
    raise exception 'Choose the last day (on or after the first).';
  end if;
  if (v_rule ->> 'until')::date > (v_rule ->> 'from')::date + 275 then raise exception 'A repeat can run for at most 9 months.'; end if;

  if p_id is not null and p_from is not null and p_from > (o.rule ->> 'from')::date then
    -- This and later: end the old series the day before, and move the later shifts to a new one.
    update ev_series set rule = jsonb_set(rule, '{until}', to_jsonb((p_from - 1)::text)), updated_at = now() where id = p_id;
    insert into ev_series (schedule_id, rule, skip_dates, roles, label, location)
    values (o.schedule_id, jsonb_set(v_rule, '{from}', to_jsonb(greatest(p_from, (v_rule ->> 'from')::date)::text)),
            array(select x from unnest(o.skip_dates) x where x >= p_from),
            coalesce(p -> 'roles', o.roles), coalesce(p ->> 'label', o.label), coalesce(p ->> 'location', o.location))
    returning * into r;
    update ev_events set series_id = r.id where series_id = p_id and series_date >= p_from;
    perform evx_generate_series(p_id, null, o.rule);
  elsif p_id is null then
    insert into ev_series (schedule_id, rule, roles, label, location, skip_dates)
    values (s.id, v_rule, coalesce(p -> 'roles', '[{"name": "Anyone", "min": 1, "max": null}]'),
            trim(coalesce(p ->> 'label', '')), trim(coalesce(p ->> 'location', '')),
            array(select distinct x::date from jsonb_array_elements_text(case when jsonb_typeof(p -> 'skip_dates') = 'array' then p -> 'skip_dates' else '[]' end) x order by 1))
    returning * into r;
  else
    update ev_series set rule = v_rule, roles = coalesce(p -> 'roles', roles), label = coalesce(trim(p ->> 'label'), label),
      location = coalesce(trim(p ->> 'location'), location),
      skip_dates = case when p ? 'skip_dates' then array(select distinct x::date from jsonb_array_elements_text(p -> 'skip_dates') x order by 1) else skip_dates end,
      updated_at = now()
    where id = p_id returning * into r;
  end if;
  if jsonb_typeof(r.roles) <> 'array' or jsonb_array_length(r.roles) = 0 then raise exception 'A shift needs at least one role (e.g. "Anyone").'; end if;
  v_added := evx_generate_series(r.id, null, o.rule);
  perform evx_log_about(null, null, s.id, case when p_id is null then 'series_added' else 'series_edited' end, null,
    jsonb_build_object('rule', r.rule, 'added', v_added, 'from', p_from));
  return jsonb_build_object('series', to_jsonb(r), 'added', v_added);
end;
$$;

/**
 * Copy a schedule (or a template) to start on p_start: settings, repeats (moved by the same number of days) and
 * one-off shifts with their roles, at the same clock times. Nobody is copied onto shifts. p_template: make the copy a
 * template. Returns it (a draft).
 */
create or replace function public.ev_copy_schedule(p_schedule uuid, p_start date, p_title text default null, p_template boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  s ev_schedules;
  n ev_schedules;
  v_first date;
  v_shift int;
  r ev_series;
  e ev_events;
  x ev_events;
  v_rule jsonb;
  v_at timestamptz;
  v_end timestamptz;
begin
  perform evx_require_creator();
  select * into s from ev_schedules where id = p_schedule;
  if s.id is null or not ev_sees_schedule(p_schedule) then raise exception 'That schedule doesn''t exist.' using errcode = 'P0002'; end if;
  select least((select min((rule ->> 'from')::date) from ev_series where schedule_id = p_schedule),
               (select min((starts_at at time zone s.tz)::date) from ev_events where schedule_id = p_schedule and series_id is null))
  into v_first;
  v_shift := coalesce(p_start - v_first, 0);
  insert into ev_schedules (title, notes, category_id, location, host_id, cohosts, invite, mode, approve_signups, confirm_assignments, waitlist,
                            allow_swaps, no_double_booking, cancel_cutoff_h, per_member_min, per_member_max, questions, late_after_min, tz,
                            is_template, created_by)
  values (left(coalesce(nullif(trim(p_title), ''), s.title), 120), s.notes, s.category_id, s.location, auth.uid(), '{}', s.invite, s.mode,
          s.approve_signups, s.confirm_assignments, s.waitlist, s.allow_swaps, s.no_double_booking, s.cancel_cutoff_h, s.per_member_min,
          s.per_member_max, s.questions, s.late_after_min, s.tz, coalesce(p_template, false), auth.uid())
  returning * into n;
  for r in select * from ev_series where schedule_id = p_schedule loop
    v_rule := r.rule || jsonb_build_object('from', ((r.rule ->> 'from')::date + v_shift)::text)
      || case when nullif(r.rule ->> 'until', '') is not null then jsonb_build_object('until', ((r.rule ->> 'until')::date + v_shift)::text) else '{}' end;
    insert into ev_series (schedule_id, rule, skip_dates, roles, label, location)
    values (n.id, v_rule, array(select d + v_shift from unnest(r.skip_dates) d), r.roles, r.label, r.location);
  end loop;
  for e in select * from ev_events where schedule_id = p_schedule and series_id is null and kind = 'shift' and cancelled_at is null loop
    v_at := evx_clock((e.starts_at at time zone s.tz) + make_interval(days => v_shift), s.tz);
    v_end := evx_clock((e.ends_at at time zone s.tz) + make_interval(days => v_shift), s.tz);
    if v_end <= v_at then v_end := v_at + (e.ends_at - e.starts_at); end if;   -- it fell in the hour the clocks skip
    insert into ev_events (kind, schedule_id, title, shift_label, category_id, starts_at, ends_at, location, notes, invite, ask_rsvp, allow_walkins,
                           questions, late_after_min, host_id, cohosts, created_by)
    values ('shift', n.id, left(n.title || case when e.shift_label <> '' then ' · ' || e.shift_label else '' end, 120), e.shift_label, n.category_id,
            v_at, v_end, e.location, e.notes, '{}', false, true,
            n.questions, n.late_after_min, n.host_id, n.cohosts, auth.uid())
    returning * into x;
    insert into ev_secrets (event_id) values (x.id);
    insert into ev_shift_roles (event_id, name, min_people, max_people, eligible, sort)
    select x.id, name, min_people, max_people, eligible, sort from ev_shift_roles where event_id = e.id;
  end loop;
  if not n.is_template then
    perform evx_generate_series(id, null) from ev_series where schedule_id = n.id;
  end if;
  perform evx_sync_schedule_invitees(n.id);
  perform evx_log_about(null, null, n.id, 'schedule_copied', null, jsonb_build_object('from', s.title, 'start', p_start));
  return to_jsonb(n);
end;
$$;

revoke execute on function public.evx_clock(timestamp, text), public.evx_generate_series(uuid, date, jsonb) from public, anon, authenticated;
revoke execute on function public.ev_save_series(uuid, jsonb, date), public.ev_copy_schedule(uuid, date, text, boolean) from public, anon;
grant execute on function public.ev_save_series(uuid, jsonb, date), public.ev_copy_schedule(uuid, date, text, boolean) to authenticated;

select public.migration_done(135, '135_event_times.sql');
