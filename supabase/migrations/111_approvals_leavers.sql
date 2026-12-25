select public.migration_begin(111);

-- =============================================================================
-- 111: someone who left the team never blocks an approval
-- =============================================================================
--
--   1. approval_standing(): who can decide a request now. People named by its rule who are no longer on the team (Former
--      member, or not accepted) don't count, whether the request is new or was already waiting. Nobody named left: the
--      people who normally approve (request.review) decide. Worked out each time, so someone who comes back counts again.
--      Then the person who asked for the request can't be the one who approves it: a Chief Engineer can deactivate an
--      ordinary member, so without this they could clear the way for their own request.
--   2. If a later rule that fits also names people, and somebody of theirs is still here, that rule decides instead
--      (compute_approval_plan keeps those rules with the request). People who left get no "needs your approval" message.
--   3. review_request() uses it. Nothing is approved by itself: a request that was only waiting for someone who left
--      still needs a person to press Approve (anyone named can, also if they approved before).
--      Unchanged: with "all of them", an Admin's approval alone doesn't stand in for the people named.
--   4. requests_waiting(): the same answer for the pages. The Inbox and Today (my_inbox_075) count with it: only
--      requests this person can decide, also for someone a rule names who isn't a Chief Engineer.
--   No stored request, rule or approval is changed. To undo: put back the functions from 010, 013 and 101.
-- =============================================================================

/**
 * Who can decide this request now, under its plan (its first rule, else the first of the later rules in plan.next that
 * still has somebody):
 *   rule, needAll  the rule that decides
 *   people   named by it and still on the team        left     named, but no longer on the team
 *   anyone   nobody is named (any more): whoever may approve requests
 *   missing  "all of them": who still has to approve; empty when nobody has to, then any one of people finishes it
 *   not_by   only when everybody named has left: the people who asked for it can't be the ones who approve it. That's
 *            whose request it is and whoever submitted it (its owner can be changed by hand).
 */
create or replace function public.approval_standing(p_request uuid, p_plan jsonb)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  with rules as (
    select 0::bigint as nr, p_plan as r
    union all
    select n.nr, n.r from jsonb_array_elements(case when jsonb_typeof(p_plan -> 'next') = 'array' then p_plan -> 'next' else '[]' end) with ordinality n(r, nr)),
  named as (
    select rules.nr, x.id, x.ord, is_member(x.id::uuid) as here
    from rules, jsonb_array_elements_text(case when p_plan ->> 'type' = 'people' and jsonb_typeof(r -> 'people') = 'array' then r -> 'people' else '[]' end)
      with ordinality x(id, ord)
    where x.id is not null),
  pick as (select nr, r from rules where nr = coalesce((select min(nr) from named where here), 0)),
  mine as (select named.* from named join pick using (nr))
  select jsonb_build_object(
    'rule', (select r -> 'rule' from pick),
    'needAll', coalesce((select r -> 'needAll' from pick), 'false'),
    'anyone', not exists (select 1 from mine where here),
    'people', (select coalesce(jsonb_agg(id order by ord), '[]') from mine where here),
    'left', (select coalesce(jsonb_agg(id order by ord), '[]') from mine where not here),
    'not_by', case when exists (select 1 from mine) and not exists (select 1 from mine where here) then
      (select coalesce(jsonb_agg(distinct x.id), '[]') from (
        select created_by as id from requests where id = p_request
        union all
        select actor_id from request_events where request_id = p_request and kind in ('submitted', 'resubmitted')) x where x.id is not null)
      else '[]' end,
    'missing', (select coalesce(jsonb_agg(id order by ord), '[]') from mine
      where here and (select r -> 'needAll' from pick) = 'true'::jsonb and not exists (
        select 1 from approvals a
        where a.request_id = p_request and a.approver_id = mine.id::uuid and a.decision = 'approve'
          and a.created_at >= coalesce((p_plan ->> 'submitted_at')::timestamptz, '-infinity'))));
$$;

/** Every request waiting for approval: { request id: approval_standing + mine }. mine: it waits on the signed-in person. */
create or replace function public.requests_waiting()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  me       text := auth.uid()::text;
  reviewer boolean := has_permission('request.review');
begin
  if me is null or not is_member() then return '{}'; end if;
  return (select coalesce(jsonb_object_agg(r.id, s.now || jsonb_build_object('mine',
      case when (s.now ->> 'anyone')::boolean then reviewer and not s.now -> 'not_by' ? me
           when jsonb_array_length(s.now -> 'missing') > 0 then s.now -> 'missing' ? me
           else s.now -> 'people' ? me end)), '{}')
    from requests r cross join lateral (select approval_standing(r.id, r.approval_plan) as now) s
    where r.status = 'Submitted');
end;
$$;

/**
 * The rule that decides a request (010). 111: it keeps everybody the rule names, whether or not they are still on the team
 * (approval_standing sorts that out each time, so someone who comes back counts again), and in `next` the later matching
 * rules that name people, for when nobody of the first is left.
 */
create or replace function public.compute_approval_plan(p_request_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_req   jsonb := (select to_jsonb(r) from requests r where r.id = p_request_id);
  v_total numeric := request_total(p_request_id);
  v_rule  jsonb;
  v_type  text;
  v_people jsonb;
  v_plan  jsonb;
begin
  for v_rule in
    select * from jsonb_array_elements(coalesce((select value -> 'rules' from app_settings where key = 'workflow'), '[]'))
  loop
    continue when (v_rule -> 'disabled') = 'true'::jsonb;
    if rule_matches(v_rule -> 'when', v_req, v_total) then
      v_type := coalesce(v_rule #>> '{then,type}', 'any');
      v_people := case when v_type = 'people' and jsonb_typeof(v_rule #> '{then,people}') = 'array' then v_rule #> '{then,people}' else '[]' end;
      -- "Specific people" with nobody listed means any CE.
      if v_type = 'people' and jsonb_array_length(v_people) = 0 then v_type := 'any'; end if;
      if v_plan is null then
        v_plan := jsonb_build_object(
          'rule', coalesce(v_rule ->> 'name', 'Rule'),
          'type', case when v_type in ('auto', 'any', 'people') then v_type else 'any' end,
          'people', v_people,
          'needAll', v_type = 'people' and (v_rule #> '{then,needAll}') = 'true'::jsonb,
          'submitted_at', now());
        if v_type <> 'people' then return v_plan; end if;
        v_plan := v_plan || '{"next": []}';
      elsif v_type = 'people' then
        v_plan := jsonb_set(v_plan, '{next}', (v_plan -> 'next') || jsonb_build_object(
          'rule', coalesce(v_rule ->> 'name', 'Rule'), 'people', v_people, 'needAll', coalesce((v_rule #> '{then,needAll}') = 'true'::jsonb, false)));
      end if;
    end if;
  end loop;
  return coalesce(v_plan, jsonb_build_object('rule', null, 'type', 'any', 'people', '[]'::jsonb, 'needAll', false, 'submitted_at', now()));
end;
$$;

/** Who should approve under a plan (010; 111: only people still on the team). */
create or replace function public.plan_approvers(p_plan jsonb)
returns uuid[]
language sql stable security definer set search_path = public, pg_temp
as $$
  select case when (s.now ->> 'anyone')::boolean then users_with_permission('request.review')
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
  v_now := approval_standing(p_id, v_plan);   -- 111: only people still on the team count
  if not (v_now ->> 'anyone')::boolean then
    if not (v_now -> 'people' ? auth.uid()::text or has_permission('workflow.edit')) then
      raise exception 'Only % can review %.',
        (select string_agg(coalesce(nullif(full_name, ''), email), ', ') from profiles where v_now -> 'people' ? id::text), v_req.request_number;
    end if;
  elsif not (v_plan ->> 'type' = 'people' and has_permission('workflow.edit')) then
    perform require_permission('request.review');
  end if;
  if p_decision = 'approve' and v_now -> 'not_by' ? auth.uid()::text then
    raise exception 'Nobody the rule for % names is still on the team, and you asked for it yourself. Another Chief Engineer or an Admin has to approve it.', v_req.request_number;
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

-- my_inbox_075: same as 101, except the "to approve" lines.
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
             updated_at::date as due, status = 'Changes Requested' as urgent
      from requests
      where created_by = me and status in ('Changes Requested', 'Draft')
      order by updated_at desc
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Orders: the queues -------------------------------------------------------------------------------
  begin
    -- 111: only the ones this person can decide now, by the same rule as the approval page.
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
             'evals/#/evals/' || e.id as href, null::int as count, e.updated_at::date as due, false as urgent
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
             'projects/#/projects/item/' || i.key as href, null::int as count, a.requested_at::date as due, true as urgent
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

revoke execute on function public.approval_standing(uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.requests_waiting() from public, anon;
grant execute on function public.requests_waiting() to authenticated;

select public.migration_done(111, '111_approvals_leavers.sql');
