-- Undo for "Approve" and "Mark as Ordered", for the one who just did it and only for a few seconds (Admin -> Notifications, 10 by default, 0 = no
-- Undo). Until then the messages about it wait: email, Teams and push in notification_outbox (send_after, as "needs your approval" has since 013), and
-- the line in the Inbox (os_notices.created_at is the moment it counts from, and nobody sees one before that). Undone: they never go out. If nobody
-- undoes it, nothing has to happen for them to go: the time passes, also with every page closed.
--
-- Records that are there already don't change. Nothing that was approved or ordered before this can be undone with it.
select public.migration_begin(202);

-- ---- 1. What an Undo needs, for the few seconds it can be used ----------------------------------------------------------------

create table if not exists public.request_undos (
  request_id  uuid primary key,                    -- loose on purpose: a deleted request isn't put back with this
  what        text not null check (what in ('approve', 'ordered')),
  by_user     uuid not null,
  done_at     timestamptz not null default now(),
  until       timestamptz not null,
  before      jsonb not null,                      -- request_undo_before()
  print       text not null,                       -- the request right after it: any change since refuses the Undo
  approval    uuid,
  messages    bigint[] not null default '{}',      -- notification_outbox
  undone_at   timestamptz
);
alter table public.request_undos enable row level security;
revoke all on public.request_undos from public, anon, authenticated;
comment on table public.request_undos is 'The last Approve or Mark as Ordered of a request while it can be undone. Only for undo_request_step(); cleared after an hour.';

/** How long the page offers Undo, in seconds (settings "notifications", undoSeconds). */
create or replace function public.request_undo_seconds()
returns int language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select case when value ->> 'undoSeconds' ~ '^\d{1,4}$' then least((value ->> 'undoSeconds')::int, 60) end from app_settings where key = 'notifications'), 10) $$;

/** The request and all that counts as a change to it, also money that came back for it and its competition or season closing. Comments, files and who watches it don't. */
create or replace function public.request_undo_print(p_id uuid)
returns text language sql stable security definer set search_path = public, pg_temp
as $$
  select md5(jsonb_build_array(to_jsonb(r),
    (select jsonb_agg(to_jsonb(i) order by i.id) from request_items i where i.request_id = r.id),
    (select to_jsonb(o) from order_information o where o.request_id = r.id),
    (select jsonb_agg(to_jsonb(a) order by a.id) from approvals a where a.request_id = r.id),
    (select max(e.id) from request_events e where e.request_id = r.id and e.kind <> 'by_ai'),   -- "Prepared by their AI" is written right after it
    (select count(*) from cost_changes c where c.request_id = r.id),
    (select jsonb_agg(to_jsonb(p) order by p.id) from finance_purchases p where p.request_id = r.id or p.refund_of = r.id
      or p.refund_of_purchase in (select l.id from finance_purchases l where l.request_id = r.id) or p.id in (select f.id from refund_orders() f where f.request_id = r.id)),
    (select t.closed_at from finance_trips t where t.id = r.trip_id), season_closed(r.season))::text)
  from requests r where r.id = p_id
$$;

/** What the step is going to change, as it is now. */
create or replace function public.request_undo_before(p_id uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('status', r.status,
    'order', (select to_jsonb(o) from order_information o where o.request_id = r.id),
    'notices', (select coalesce(jsonb_agg(to_jsonb(n)), '[]') from os_notices n
      where n.kind = 'order' and n.ref_id = r.id or n.kind = 'part_here' and n.ref_id in (select id from pm_refs where kind = 'order' and ref_id = r.id)),
    'unsent', (select coalesce(jsonb_agg(m.id), '[]') from notification_outbox m where m.request_id = r.id and m.status in ('pending', 'sending')))
  from requests r where r.id = p_id
$$;

/** The last thing review_request() and mark_ordered() do: their messages wait, and the Undo is ready. */
create or replace function public.request_undo_keep(p_id uuid, p_what text, p_before jsonb, p_approval uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_seconds  int := request_undo_seconds();
  v_until    timestamptz := now() + make_interval(secs => v_seconds + 5);   -- the page needs a moment before it can show the Undo, and the click one to arrive
  v_messages bigint[];
begin
  delete from request_undos where request_id = p_id or until < now() - interval '1 hour';
  if v_seconds = 0 or auth.uid() is null then return; end if;
  with waits as (
    update notification_outbox set send_after = greatest(send_after, v_until), due_at = greatest(due_at, v_until)
    where request_id = p_id and created_at = now() and status = 'pending' and event in ('approved', 'ready_to_order', 'ordered', 'request_update') returning id)
  select coalesce(array_agg(id), '{}') into v_messages from waits;
  update os_notices set created_at = v_until where kind = 'order' and ref_id = p_id and created_at = now();
  insert into request_undos (request_id, what, by_user, until, before, print, approval, messages)
  values (p_id, p_what, auth.uid(), v_until, p_before, request_undo_print(p_id), p_approval, v_messages);
end;
$$;

/** May this person decide on this request? Says why not. One rule for the decision and for its Undo (it was inside review_request). */
create or replace function public.request_may_decide(r requests)
returns void language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_plan jsonb := coalesce(r.approval_plan, jsonb_build_object('type', 'any', 'submitted_at', r.updated_at));
  v_now  jsonb := approval_standing(r.id, v_plan);   -- 117: only people still on the team count
begin
  if not (v_now ->> 'anyone')::boolean then
    if not (v_now -> 'people' ? auth.uid()::text or has_permission('workflow.edit')) then
      raise exception 'Only % can review %.',
        (select string_agg(coalesce(nullif(full_name, ''), email), ', ') from profiles where v_now -> 'people' ? id::text), r.request_number;
    end if;
  elsif not (auth.uid() = any(case when r.trip_id is null then approval_fallback() else trip_approvers() end) or (v_plan ->> 'type' = 'people' and has_permission('workflow.edit'))) then
    perform require_permission('request.review');
  end if;
end;
$$;

/**
 * Takes back the Approve or the Mark as Ordered this person just did, as if it never happened: the status, the order's number, day and note, the
 * line in the history, and the messages nobody has seen yet. Returns the status it went back to. Refused once the time is over, for anybody else, and
 * when anything happened to the request since.
 */
create or replace function public.undo_request_step(p_id uuid)
returns text language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r requests;
  u request_undos;
begin
  if auth.uid() is null or not is_member() then raise exception 'Only the team can do this.'; end if;
  perform 1 from finance_trips where id = (select trip_id from requests where id = p_id) for update;   -- the trip first, then the request: everywhere the same order
  select * into r from requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  select * into u from request_undos where request_id = p_id for update;
  if u.request_id is null or u.undone_at is not null then raise exception 'There is nothing to undo on %.', r.request_number; end if;
  if u.by_user <> auth.uid() then raise exception 'Only the person who did this can undo it.'; end if;
  if u.what = 'ordered' then perform require_permission('request.order'); else perform request_may_decide(r); end if;
  if clock_timestamp() >= u.until then raise exception 'It''s too late to undo this: the messages about % are on their way.', r.request_number; end if;
  if request_undo_print(p_id) is distinct from u.print then
    raise exception using errcode = 'OS409', message = format('%s was changed since, so this can''t be undone any more.', r.request_number);
  end if;

  -- The messages first. The sender takes one only when its time has come, which is after the check above; if it has one all the same, nothing is undone.
  update notification_outbox set status = 'cancelled', error = 'Undone before this was sent.' where id = any(u.messages) and status = 'pending';
  if exists (select 1 from notification_outbox where id = any(u.messages) and status in ('sending', 'sent')) then
    raise exception 'It''s too late to undo this: the messages about % are on their way.', r.request_number;
  end if;
  -- What was still to go out before this step, and the sender dropped because of it ("needs your approval", a push that it can be ordered): true
  -- again. Never one that went out, or that somebody called off; the sender looks at each once more before it goes.
  update notification_outbox set status = 'pending', error = '' where u.before -> 'unsent' @> to_jsonb(id) and request_id = p_id and status = 'cancelled'
    and (error like 'Not sent: %' or error like 'Not sent again: %' or error = 'No longer waiting for approval when it was due.')
    and is_member(recipient_id);   -- not to somebody who left the team meanwhile

  delete from approvals where id = u.approval and request_id = p_id;
  delete from request_events where request_id = p_id and created_at = u.done_at and kind in ('ordered', 'by_ai');
  perform set_config('sg.quiet_status', 'on', true);   -- nobody is told about an undo
  update requests set status = u.before ->> 'status', updated_at = now() where id = p_id;
  perform set_config('sg.quiet_status', '', true);
  delete from order_information where request_id = p_id;
  if jsonb_typeof(u.before -> 'order') = 'object' then
    insert into order_information select * from jsonb_populate_record(null::order_information, u.before -> 'order');
  end if;
  delete from os_notices where kind = 'order' and ref_id = p_id or kind = 'part_here' and ref_id in (select id from pm_refs where kind = 'order' and ref_id = p_id);
  insert into os_notices overriding system value select n.* from jsonb_populate_recordset(null::os_notices, u.before -> 'notices') n where exists (select 1 from profiles where id = n.user_id);

  update request_undos set undone_at = now(), before = '{}', messages = '{}' where request_id = p_id;
  return u.before ->> 'status';
end;
$$;

/** What their yes to this request of their AI approved or ordered, while it can be undone: several at once, or nothing if it was about something else. */
create or replace function public.my_request_undos(p_ai uuid)
returns table (id uuid, number text) language sql stable security definer set search_path = public, pg_temp
as $$
  select r.id, r.request_number from request_undos u join requests r on r.id = u.request_id
  where u.by_user = auth.uid() and is_member() and u.undone_at is null and u.until > now()
    and u.done_at = (select a.decided_at from ai_requests a where a.id = p_ai and a.user_id = auth.uid() and a.state = 'done')   -- the same moment: one transaction
  order by 2
$$;

revoke execute on function public.request_undo_seconds(), public.request_undo_print(uuid), public.request_undo_before(uuid), public.request_undo_keep(uuid, text, jsonb, uuid), public.request_may_decide(requests) from public, anon, authenticated;
revoke execute on function public.undo_request_step(uuid), public.my_request_undos(uuid) from public, anon;
grant execute on function public.undo_request_step(uuid), public.my_request_undos(uuid) to authenticated;

-- ---- 2. Approve and Mark as Ordered keep it -------------------------------------------------------------------------------------

/** review_request: 172's, plus the three lines for its Undo. */
create or replace function public.review_request(p_id uuid, p_decision text, p_comment text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_req      requests;
  v_plan     jsonb;
  v_comment  text := trim(coalesce(p_comment, ''));
  v_now      jsonb;
  v_problem  text;
  v_before   jsonb;   -- for its Undo
  v_mine     uuid;
begin
  if auth.uid() is null then raise exception 'You must be signed in.'; end if;
  if p_decision not in ('approve', 'request_changes', 'reject') then
    raise exception 'Decision must be approve, request_changes or reject.';
  end if;
  if p_decision <> 'approve' and v_comment = '' then
    raise exception 'A comment is required when requesting changes or rejecting.';
  end if;

  perform 1 from finance_trips where id = (select trip_id from requests where id = p_id) for update;   -- the trip first, then the request: everywhere the same order
  select * into v_req from requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if v_req.status <> 'Submitted' then
    raise exception '% is "%", not Submitted.', v_req.request_number, v_req.status;
  end if;

  v_plan := coalesce(v_req.approval_plan, jsonb_build_object('type', 'any', 'submitted_at', v_req.updated_at));
  perform request_may_decide(v_req);

  v_before := case when p_decision = 'approve' then request_undo_before(p_id) end;
  insert into approvals (request_id, approver_id, approver, decision, comment)
  values (p_id, auth.uid(), my_display_name(), p_decision, v_comment) returning id into v_mine;

  if p_decision = 'approve' then
    v_now := approval_standing(p_id, v_plan);
    if jsonb_array_length(v_now -> 'missing') > 0 then
      update requests set updated_at = now() where id = p_id; -- still waiting on others
      perform request_undo_keep(p_id, 'approve', v_before, v_mine);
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
  if p_decision = 'approve' then perform request_undo_keep(p_id, 'approve', v_before, v_mine); end if;
end;
$function$;

/** mark_ordered: as it was, plus the two lines for its Undo. */
create or replace function public.mark_ordered(p_id uuid, p_order_date date, p_order_number text, p_notes text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_req    requests;
  v_before jsonb;   -- for its Undo
begin
  perform require_permission('request.order');
  select * into v_req from requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if v_req.status <> 'Approved' then
    raise exception '% is "%", not Approved.', v_req.request_number, v_req.status;
  end if;
  if trim(coalesce(p_order_number, '')) = ''
     and ((select value -> 'requireOrderNumber' from app_settings where key = 'form') is distinct from 'false'::jsonb) then
    raise exception 'Enter the ticket / Dept. order number for %.', v_req.request_number;
  end if;

  v_before := request_undo_before(p_id);
  insert into order_information (request_id, order_date, department_order_number, treasurer_notes, ordered_by)
  values (p_id, coalesce(p_order_date, os_today()), trim(coalesce(p_order_number, '')), trim(coalesce(p_notes, '')), auth.uid())
  on conflict (request_id) do update set
    order_date = excluded.order_date,
    department_order_number = excluded.department_order_number,
    treasurer_notes = excluded.treasurer_notes,
    ordered_by = excluded.ordered_by;

  update requests set status = 'Ordered', updated_at = now() where id = p_id;
  insert into request_events (request_id, kind, actor_id, actor_name, note)
  values (p_id, 'ordered', auth.uid(), my_display_name(), trim(coalesce(p_order_number, '')));
  perform request_undo_keep(p_id, 'ordered', v_before, null);
end;
$function$;

-- ---- 3. A line in the Inbox that waits isn't there yet: not in the list, not in the number, and "mark all read" leaves it new -----------

drop policy if exists "own" on public.os_notices;
create policy "own" on public.os_notices for select to authenticated using (user_id = auth.uid() and created_at <= now());

create or replace function public.my_updates_read(p_ids text[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if auth.uid() is null then return; end if;
  update pm_notifications n set read_at = now() where n.user_id = auth.uid() and n.read_at is null and (p_ids is null or 'n' || n.id = any(p_ids)
    or 'n' || n.batch = any(p_ids) or (n.batch is not null and exists (select 1 from pm_notifications f where f.user_id = auth.uid() and 'n' || f.id = any(p_ids) and f.batch = n.batch))
    or (n.kind in ('assigned', 'updated') and exists (select 1 from pm_notifications f where f.user_id = auth.uid() and 'n' || f.id = any(p_ids)
          and f.kind = n.kind and f.actor_name = n.actor_name and f.created_at = n.created_at)));
  update os_mentions set read_at = now() where user_id = auth.uid() and read_at is null and (p_ids is null or 'm' || id = any(p_ids));
  update os_notices n set read_at = now() where n.user_id = auth.uid() and n.read_at is null and n.created_at <= now() and (p_ids is null or 's' || n.id = any(p_ids)
    -- 113: orders changed in one go are one line
    or (n.kind = 'order' and exists (select 1 from os_notices f where f.user_id = auth.uid() and 's' || f.id = any(p_ids)
          and f.kind = n.kind and f.title = n.title and f.actor_name = n.actor_name and f.created_at = n.created_at)));
end;
$function$;

/** "Order not placed: ... is Approved" would say it too. */
create or replace function public.pmx_order_alerts()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r record; v_n int := 0;
begin
  for r in
    select i.id item, i.owner_id, p.lead_id, f.ref_id, rq.request_number, rq.status, coalesce(i.start_date, i.due_date) as starts
    from pm_items i
    join pm_projects p on p.id = i.project_id and p.archived_at is null
    join pm_refs f on f.item_id = i.id and f.kind = 'order'
    join requests rq on rq.id = f.ref_id
    where i.archived_at is null and i.category <> 'done' and rq.status not in ('Ordered', 'Received', 'Cancelled', 'Rejected')
      and coalesce(i.start_date, i.due_date) <= os_today() + coalesce((p.settings ->> 'order_lead_days')::int, 7)
      and not exists (select 1 from pm_order_alerts a where a.item_id = i.id and a.ref_id = f.ref_id and a.sent_at > now() - interval '3 days')
      and not exists (select 1 from request_undos u where u.request_id = rq.id and u.undone_at is null and u.until > now())   -- it may still be undone
    limit 300
  loop
    perform pmx_notify(array_remove(array[r.owner_id, r.lead_id], null), 'dependency', r.item,
      'Order not placed: ' || r.request_number,
      r.request_number || ' is ' || r.status || ', and this ' || case when r.starts < os_today() then 'started ' else 'starts ' end
        || to_char(r.starts, 'Mon DD') || '.');
    insert into pm_order_alerts (item_id, ref_id) values (r.item, r.ref_id)
    on conflict (item_id, ref_id) do update set sent_at = now();
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$function$;

select public.migration_done(202, '202_undo_approve_and_ordered.sql');
