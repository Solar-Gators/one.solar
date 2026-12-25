select public.migration_begin(116);

-- =============================================================================
-- 116: someone who left the team never blocks an approval
-- =============================================================================
--
--   1. approval_standing(): who can decide a request now. People named by its rule who are no longer on the team (Former
--      member, or not accepted) don't count, whether the request is new or was already waiting. Nobody named left: the
--      people who normally approve (request.review) decide. Worked out each time, so someone who comes back counts again.
--      They get no "needs your approval" message either (plan_approvers).
--   2. Only an Admin can take someone a rule names off the team (approver_stays). Otherwise a Chief Engineer could
--      deactivate the member a rule names, approve their own request alone, and bring them back.
--      approver_leaving_problems(): the same answer for Admin -> Users.
--      New season: "graduating" or "leaving" for them counts only from themselves or an Admin (answer_season, and
--      season_leaver_problem for answers saved before a rule named them). Until then the start leaves them on the team.
--   3. review_request() uses approval_standing. Nothing is approved by itself: a request that was only waiting for someone
--      who left still needs a person to press Approve (anyone named can, also if they approved before).
--      Unchanged: with "all of them", an Admin's approval alone doesn't stand in for the people named.
--   4. approval_fallback(): there is always someone. If no role on the team can approve requests, the Admins can.
--   5. requests_waiting(): the same answer for the pages. The Inbox and Today (my_inbox_075) count with it: only
--      requests this person can decide, also for someone a rule names who isn't a Chief Engineer.
--   No stored request, rule or approval is changed. To undo: put back the functions from 010, 013, 115 and
--   101 (that one with os_day() for its dates, as 114 left it), and drop the trigger approver_stays.
-- =============================================================================

/** Who approves when no rule names anybody (any more): whoever may approve requests, or the Admins if nobody may. */
create or replace function public.approval_fallback()
returns uuid[]
language sql stable security definer set search_path = public, pg_temp
as $$
  select case when cardinality(r.ids) > 0 then r.ids else array(select user_id from profile_roles where role = 'admin') end
  from (select users_with_permission('request.review') as ids) r;
$$;

/**
 * Who can decide this request now, under its plan:
 *   people   named by the rule and still on the team        left     named, but no longer on the team
 *   anyone   nobody is named (any more): approval_fallback() decides
 *   missing  "all of them": who still has to approve; empty when nobody has to, then any one of people finishes it
 */
create or replace function public.approval_standing(p_request uuid, p_plan jsonb)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  with named as (
    select x.id, x.ord, is_member(x.id::uuid) as here
    from jsonb_array_elements_text(case when p_plan ->> 'type' = 'people' and jsonb_typeof(p_plan -> 'people') = 'array' then p_plan -> 'people' else '[]' end)
      with ordinality x(id, ord)
    where x.id is not null)
  select jsonb_build_object(
    'anyone', not exists (select 1 from named where here),
    'people', (select coalesce(jsonb_agg(id order by ord), '[]') from named where here),
    'left', (select coalesce(jsonb_agg(id order by ord), '[]') from named where not here),
    'missing', (select coalesce(jsonb_agg(id order by ord), '[]') from named
      where here and (p_plan -> 'needAll') = 'true'::jsonb and not exists (
        select 1 from approvals a
        where a.request_id = p_request and a.approver_id = named.id::uuid and a.decision = 'approve'
          and a.created_at >= coalesce((p_plan ->> 'submitted_at')::timestamptz, '-infinity'))));
$$;

/**
 * Every request waiting for approval: { request id: approval_standing + mine + can }. mine: it waits on the signed-in
 * person. can: who can approve when nobody is named (any more).
 */
create or replace function public.requests_waiting()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  me       text := auth.uid()::text;
  fallback uuid[] := approval_fallback();
begin
  if me is null or not is_member() then return '{}'; end if;
  return (select coalesce(jsonb_object_agg(r.id, s.now || jsonb_build_object(
    'can', case when (s.now ->> 'anyone')::boolean then to_jsonb(fallback) else '[]' end,
    'mine', case when (s.now ->> 'anyone')::boolean then auth.uid() = any(fallback)
           when jsonb_array_length(s.now -> 'missing') > 0 then s.now -> 'missing' ? me
           else s.now -> 'people' ? me end)), '{}')
    from requests r cross join lateral (select approval_standing(r.id, r.approval_plan) as now) s
    where r.status = 'Submitted');
end;
$$;

-- ---- Only an Admin can take a named approver off the team ----------------------------------------------------

/** Everyone on the team an approval depends on by name: in a rule that's on, or in a request that's waiting. */
create or replace function public.approver_needed()
returns table (user_id uuid, why text)
language sql stable security definer set search_path = public, pg_temp
as $$
  with named as (
    select x.id, 1 as nr, v.ord, format('approves orders under the rule "%s"', coalesce(nullif(v.rule ->> 'name', ''), 'Rule ' || v.ord)) as why
    from jsonb_array_elements(coalesce((select value -> 'rules' from app_settings where key = 'workflow'), '[]')) with ordinality v(rule, ord),
      jsonb_array_elements_text(case when jsonb_typeof(v.rule #> '{then,people}') = 'array' then v.rule #> '{then,people}' else '[]' end) x(id)
    where v.rule #>> '{then,type}' = 'people' and (v.rule -> 'disabled') is distinct from 'true'::jsonb
    union all
    select x.id, 2, row_number() over (order by r.request_number), format('is named to approve %s, which is still waiting', r.request_number)
    from requests r,
      jsonb_array_elements_text(case when jsonb_typeof(r.approval_plan -> 'people') = 'array' then r.approval_plan -> 'people' else '[]' end) x(id)
    where r.status = 'Submitted' and r.approval_plan ->> 'type' = 'people')
  select distinct on (p.id) p.id, coalesce(nullif(p.full_name, ''), p.email) || ' ' || n.why
  from named n join profiles p on p.id::text = lower(n.id)
  where is_member(p.id)
  order by p.id, n.nr, n.ord;
$$;

/**
 * Everybody who leaves the team becomes a Former member, whichever way it happens (Deactivate, Graduated, a new season), so
 * this is the one place to check. Other role changes leave them a member, who still counts, and only an Admin deletes accounts.
 * Runs before guest_role_alone (by name), while they still have their roles. Nobody signed in: the SQL editor, or a deploy.
 */
create or replace function public.approver_stays()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_why text;
begin
  if auth.uid() is null or auth.uid() = new.user_id or is_admin() then return new; end if;
  select n.why into v_why from approver_needed() n where n.user_id = new.user_id;
  if found then raise exception 'Only an Admin can do this: %.', v_why; end if;
  return new;
end;
$$;
drop trigger if exists approver_stays on public.profile_roles;
create trigger approver_stays before insert on public.profile_roles
  for each row when (new.role = 'alumni') execute function public.approver_stays();

/** Who the signed-in person can't take off the team, and why: { user id: message }. {} for an Admin. */
create or replace function public.approver_leaving_problems()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if is_admin() or not has_permission('users.manage') then return '{}'; end if;
  return (select coalesce(jsonb_object_agg(user_id, 'Only an Admin can do this: ' || why || '.'), '{}') from approver_needed());
end;
$$;

/** Who should approve under a plan (010; 116: only people still on the team). */
create or replace function public.plan_approvers(p_plan jsonb)
returns uuid[]
language sql stable security definer set search_path = public, pg_temp
as $$
  select case when (s.now ->> 'anyone')::boolean then approval_fallback()
    else array(select jsonb_array_elements_text(s.now -> 'people')::uuid) end
  from (select approval_standing(null, p_plan) as now) s;
$$;

-- review_request: same as 013, except who may decide and who is still missing come from approval_standing.
create or replace function public.review_request(p_id uuid, p_decision text, p_comment text)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_req      requests;
  v_plan     jsonb;
  v_comment  text := trim(coalesce(p_comment, ''));
  v_now      jsonb;
  v_problem  text;
begin
  if auth.uid() is null then raise exception 'You must be signed in.'; end if;
  if p_decision not in ('approve', 'request_changes', 'reject') then
    raise exception 'Decision must be approve, request_changes or reject.';
  end if;
  if p_decision <> 'approve' and v_comment = '' then
    raise exception 'A comment is required when requesting changes or rejecting.';
  end if;

  select * into v_req from requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if v_req.status <> 'Submitted' then
    raise exception '% is "%", not Submitted.', v_req.request_number, v_req.status;
  end if;

  v_plan := coalesce(v_req.approval_plan, jsonb_build_object('type', 'any', 'submitted_at', v_req.updated_at));
  v_now := approval_standing(p_id, v_plan);   -- 116: only people still on the team count
  if not (v_now ->> 'anyone')::boolean then
    if not (v_now -> 'people' ? auth.uid()::text or has_permission('workflow.edit')) then
      raise exception 'Only % can review %.',
        (select string_agg(coalesce(nullif(full_name, ''), email), ', ') from profiles where v_now -> 'people' ? id::text), v_req.request_number;
    end if;
  elsif not (auth.uid() = any(approval_fallback()) or (v_plan ->> 'type' = 'people' and has_permission('workflow.edit'))) then
    perform require_permission('request.review');
  end if;

  insert into approvals (request_id, approver_id, approver, decision, comment)
  values (p_id, auth.uid(), my_display_name(), p_decision, v_comment);

  if p_decision = 'approve' then
    v_now := approval_standing(p_id, v_plan);
    if jsonb_array_length(v_now -> 'missing') > 0 then
      update requests set updated_at = now() where id = p_id; -- still waiting on others
      return;
    end if;
    v_problem := budget_problem(p_id);
    if v_problem is not null then
      -- Over budget: allowed with a written reason, kept with the approval.
      if v_comment = '' then
        raise exception '% To approve it anyway, add a note saying why.', v_problem;
      end if;
      update approvals set comment = 'Approved over budget: ' || v_comment
      where id = (select id from approvals where request_id = p_id and approver_id = auth.uid() order by created_at desc limit 1);
    end if;
  end if;

  update requests set
    status = case p_decision when 'approve' then 'Approved' when 'reject' then 'Rejected' else 'Changes Requested' end,
    updated_at = now()
  where id = p_id;
end;
$$;

-- my_inbox_075: same as 101 with 114's Florida dates, except the "to approve" lines.
create or replace function public.my_inbox_075()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
as $$
declare
  me   uuid := auth.uid();
  out  jsonb := '[]'::jsonb;
  part jsonb;
  n    int;
  mine uuid[];
  today date := (now() at time zone 'America/New_York')::date;
begin
  if me is null then return out; end if;

  -- ---- Orders: my own requests ---------------------------------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.urgent desc, r.due), '[]') into part from (
      select 'orders' as app, 'request' as kind,
             coalesce(nullif(title, ''), 'Untitled request') as title,
             case when status = 'Changes Requested' then request_number || ' · sent back: make the changes and resubmit'
                  else request_number || ' · draft: not submitted yet' end as note,
             'orders/#/requests/' || request_number as href, null::int as count,
             os_day(updated_at) as due, status = 'Changes Requested' as urgent
      from requests
      where created_by = me and status in ('Changes Requested', 'Draft')
      order by updated_at desc
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Orders: the queues -------------------------------------------------------------------------------
  begin
    -- 116: only the ones this person can decide now, by the same rule as the approval page.
    mine := array(select w.key::uuid from jsonb_each(requests_waiting()) w where (w.value ->> 'mine')::boolean);
    n := cardinality(mine);
    if n > 0 and not (has_permission('request.review') or has_permission('request.order')) then
      -- A rule names someone who can't open the Queue: each request on its own line.
      select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
        select 'orders' as app, 'request' as kind, coalesce(nullif(title, ''), 'Untitled request') as title,
               request_number || ' · needs your approval' as note,
               'orders/#/requests/' || request_number as href, null::int as count, needed_by as due, false as urgent
        from requests where id = any(mine)
        order by needed_by
        limit 10) r;
      out := out || part;
    elsif n > 0 then
      out := out || jsonb_build_object('app', 'orders', 'kind', 'queue', 'title', n || case when n = 1 then ' request' else ' requests' end || ' to approve',
        'note', 'Orders › Queue › To approve', 'href', 'orders/#/approvals', 'count', n, 'due', null, 'urgent', false);
    end if;
    if has_permission('request.order') then
      select count(*) into n from requests where status = 'Approved';
      if n > 0 then
        out := out || jsonb_build_object('app', 'orders', 'kind', 'queue', 'title', n || case when n = 1 then ' approved request' else ' approved requests' end || ' to order',
          'note', 'Orders › Queue › To order', 'href', 'orders/#/treasurer', 'count', n, 'due', null, 'urgent', false);
      end if;
      select count(*) into n from requests where status = 'Ordered';
      if n > 0 then
        out := out || jsonb_build_object('app', 'orders', 'kind', 'queue', 'title', n || case when n = 1 then ' order' else ' orders' end || ' awaiting delivery',
          'note', 'Orders › Queue › Awaiting delivery', 'href', 'orders/#/treasurer', 'count', n, 'due', null, 'urgent', false);
      end if;
    end if;
  exception when insufficient_privilege or undefined_table or undefined_column or undefined_function then null;
  end;

  -- ---- Sponsors: follow-ups due on cards I lead or watch ----------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'sponsors' as app, 'follow_up' as kind, 'Follow up with ' || c.name as title,
             case when c.follow_up < today then 'Sponsors · follow-up was due ' || to_char(c.follow_up, 'Mon FMDD')
                  else 'Sponsors · follow-up due today' end as note,
             'sponsors/#/sponsors/' || c.id as href, null::int as count, c.follow_up as due, c.follow_up < today as urgent
      from sponsor_cards c
      where c.follow_up is not null and c.follow_up <= today
        and (c.owner_id = me or exists (select 1 from sponsor_watchers w where w.card_id = c.id and w.user_id = me))
        and coalesce(
              (select s ->> 'kind' from app_settings a, jsonb_array_elements(case when jsonb_typeof(a.value -> 'stages') = 'array' then a.value -> 'stages' else '[]' end) s
               where a.key = 'sponsors' and s ->> 'key' = c.stage limit 1),
              case when c.stage in ('received', 'thanked', 'declined') then 'closed' else 'open' end) = 'open'
      order by c.follow_up
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Solar Evals: evaluations I'm writing --------------------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'evals' as app, 'eval' as kind,
             case when e.kind = 'self' then 'Finish your self-evaluation' else 'Finish ' || coalesce(nullif(e.member_name, ''), 'an') || '''s evaluation' end as title,
             concat_ws(' · ', 'Solar Evals', nullif(e.semester, ''), 'draft') as note,
             'evals/#/evals/' || e.id as href, null::int as count, os_day(e.updated_at) as due, false as urgent
      from evals e
      where e.evaluator_id = me and e.status = 'draft'
      order by e.updated_at
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Projects: my work due soon, unread notifications ----------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'projects' as app, 'item' as kind, i.key || ' · ' || i.title as title,
             case when i.due_date < today then 'Projects · overdue since ' || to_char(i.due_date, 'Mon FMDD')
                  when i.due_date = today then 'Projects · due today'
                  else 'Projects · due ' || to_char(i.due_date, 'Dy Mon FMDD') end as note,
             'projects/#/projects/item/' || i.key as href, null::int as count, i.due_date as due, i.due_date < today as urgent
      from pm_items i
      where i.owner_id = me and i.category <> 'done' and i.archived_at is null
        and exists (select 1 from pm_projects p where p.id = i.project_id and p.archived_at is null) and i.due_date is not null and i.due_date <= today + 7
      order by i.due_date
      limit 10) r;
    out := out || part;
    -- 101: approvals I can decide (the same ones as in My work). Notices and mentions are in my_updates() instead.
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'projects' as app, 'approval' as kind, i.key || ' · ' || i.title as title,
             coalesce(nullif((select pr.full_name from profiles pr where pr.id = a.requested_by), ''), 'Someone') || ' asked for approval' as note,
             'projects/#/projects/item/' || i.key as href, null::int as count, os_day(a.requested_at) as due, true as urgent
      from pm_approvals a join pm_items i on i.id = a.item_id
      where a.status = 'pending' and a.requested_by is distinct from me and i.archived_at is null
        and exists (select 1 from pm_projects p where p.id = a.project_id and p.archived_at is null)
        and coalesce(pm_my_caps() -> a.project_id::text, '[]') ? 'approve'
      order by a.requested_at
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Events: invitations I haven't answered --------------------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'events' as app, 'rsvp' as kind, 'Are you coming? ' || e.title as title,
             'Events · ' || to_char(e.starts_at at time zone 'America/New_York', 'Dy Mon FMDD, FMHH12:MI AM') as note,
             'events/#/events/e/' || e.id as href, null::int as count, (e.starts_at at time zone 'America/New_York')::date as due, false as urgent
      from ev_events e
      join ev_invitees v on v.event_id = e.id and v.user_id = me and not v.excused
      where e.ask_rsvp and e.cancelled_at is null and e.starts_at > now() and e.starts_at < now() + interval '14 days'
        and not exists (select 1 from ev_rsvps x where x.event_id = e.id and x.user_id = me)
      order by e.starts_at
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Events (075): polls to answer, shifts to confirm, shifts offered to me, sign-ups to approve -----------
  begin
    select coalesce(jsonb_agg(r order by r.due nulls last), '[]') into part from (
      select 'events' as app, 'poll' as kind,
             case when p.grid = 'shifts' then 'Which shifts can you do? ' else 'When are you free? ' end || p.title as title,
             'Events · ' || case when p.deadline is not null then 'answer by ' || to_char(p.deadline at time zone p.tz, 'Dy Mon FMDD, FMHH12:MI AM') else 'poll' end as note,
             'events/#/events/poll/' || p.id as href, null::int as count, (p.deadline at time zone p.tz)::date as due,
             coalesce(p.deadline < now() + interval '1 day', false) as urgent
      from ev_polls p join ev_poll_invitees i on i.poll_id = p.id and i.user_id = me
      where p.closed_at is null and p.event_id is null and (p.deadline is null or p.deadline > now())
        and not exists (select 1 from ev_availability a where a.poll_id = p.id and a.user_id = me)
      limit 10) r;
    out := out || part;
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'events' as app, 'shift' as kind, 'Confirm your shift: ' || e.title as title,
             'Events · ' || to_char(e.starts_at at time zone 'America/New_York', 'Dy Mon FMDD, FMHH12:MI AM') as note,
             'events/#/events' as href, null::int as count, (e.starts_at at time zone 'America/New_York')::date as due,
             e.starts_at < now() + interval '2 days' as urgent
      from ev_commitments c join ev_events e on e.id = c.event_id
      where c.user_id = me and c.status = 'pending' and e.cancelled_at is null and e.starts_at > now()
      order by e.starts_at limit 10) r;
    out := out || part;
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'events' as app, 'swap' as kind, 'Can you take a shift? ' || e.title as title,
             'Events · ' || to_char(e.starts_at at time zone 'America/New_York', 'Dy Mon FMDD, FMHH12:MI AM') as note,
             'events/#/events' as href, null::int as count, (e.starts_at at time zone 'America/New_York')::date as due, false as urgent
      from ev_swaps w join ev_events e on e.id = w.event_id
      where w.to_user = me and w.status = 'offered' and e.starts_at > now()
      order by e.starts_at limit 10) r;
    out := out || part;
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'events' as app, 'approve' as kind, count(*) || case when count(*) = 1 then ' sign-up' else ' sign-ups' end || ' to approve: ' || s.title as title,
             'Events · shift schedule' as note, 'events/#/events/s/' || s.id as href, count(*)::int as count, null::date as due, false as urgent
      from ev_commitments c join ev_schedules s on s.id = c.schedule_id
      where c.status = 'requested' and (s.host_id = me or me = any(s.cohosts))
      group by s.id, s.title limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- most urgent first, then soonest
  select coalesce(jsonb_agg(x order by (x ->> 'urgent')::boolean desc, x ->> 'due' nulls last), '[]') into out from jsonb_array_elements(out) x;
  return out;
end;
$$;

-- ---- New season: an Admin must know they take a named approver off the team -------------------------------------

/** 115, and 116: someone an approval depends on leaves only on their own answer or an Admin's, and only an Admin carries it out. */
create or replace function public.season_leaver_problem(p_answer season_answers)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select case when p_answer.answer in ('graduating', 'leaving') and is_admin(p_answer.user_id) and p_answer.by_user is distinct from p_answer.user_id
      and not coalesce(is_admin(p_answer.by_user), false)
    then 'only an Admin can answer for an Admin. They, or an Admin, have to answer again on step 1.'
    when p_answer.answer in ('graduating', 'leaving') and p_answer.by_user is distinct from p_answer.user_id and not coalesce(is_admin(p_answer.by_user), false)
      then coalesce((select n.why || '. They, or an Admin, have to answer again on step 1.' from approver_needed() n where n.user_id = p_answer.user_id), '')
    when p_answer.answer in ('graduating', 'leaving') and auth.uid() is not null and not is_admin()
      then coalesce((select 'Only an Admin can do this: ' || n.why || '.' from approver_needed() n where n.user_id = p_answer.user_id), '')
    else '' end;
$$;

/** 115, and 116: "graduating" or "leaving" for someone an approval depends on comes from them or an Admin. */
create or replace function public.answer_season(p_answer text, p_user uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user   uuid := coalesce(p_user, auth.uid());
  v_season text := season_planned();
  v_why    text;
begin
  if auth.uid() is null or not is_member() then raise exception 'Only people on the team can answer.'; end if;
  if v_user <> auth.uid() then perform require_permission('seasons.manage'); end if;
  if not is_member(v_user) then raise exception 'They''re not on the team any more.'; end if;
  if v_season = '' then raise exception 'There''s no season to answer for.'; end if;
  if v_season = current_season() and v_user = auth.uid() and not has_permission('seasons.manage') then
    raise exception '% has already started. Tell a Chief Engineer if your plans changed.', v_season;
  end if;
  perform 1 from season_answers where season = v_season and user_id = v_user for update;
  v_why := season_answer_problem(auth.uid(), v_user, v_season);
  if v_why <> '' then raise exception '%', v_why using errcode = '42501'; end if;
  if p_answer is null or p_answer = '' then
    delete from season_answers where season = v_season and user_id = v_user;
    return;
  end if;
  if p_answer not in ('back', 'graduating', 'leaving') then raise exception 'Answer coming back, graduating or leaving.'; end if;
  if p_answer <> 'back' and v_user <> auth.uid() and not is_admin() then   -- 116
    select 'Only an Admin can do this: ' || n.why || '. They can also answer themselves.' into v_why from approver_needed() n where n.user_id = v_user;
    if found then raise exception '%', v_why using errcode = '42501'; end if;
  end if;
  insert into season_answers (season, user_id, answer, by_name, by_user) values (v_season, v_user, p_answer, coalesce(my_display_name(), ''), auth.uid())
  on conflict (season, user_id) do update set answer = excluded.answer, answered_at = now(), by_name = excluded.by_name, by_user = excluded.by_user;
end;
$$;

revoke execute on function public.approval_standing(uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.approval_fallback() from public, anon, authenticated;
revoke execute on function public.approver_needed() from public, anon, authenticated;
revoke execute on function public.approver_stays() from public, anon, authenticated;
revoke execute on function public.requests_waiting() from public, anon;
grant execute on function public.requests_waiting() to authenticated;
revoke execute on function public.approver_leaving_problems() from public, anon;
grant execute on function public.approver_leaving_problems() to authenticated;

select public.migration_done(116, '116_approvals_leavers.sql');
