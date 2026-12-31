select public.migration_begin(179);

-- What first-time users tripped on, in Orders and Inventory.

-- ---- 1. Whoever asked for something can stop it until it is ordered ----------------------------------------------
/* Theirs to cancel, as far as who it is goes: not what they paid for already, nor what was bought at a competition (those have their own ways). */
create or replace function public.request_is_theirs(r requests)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(r.created_by = auth.uid() and is_member() and not r.already_paid and r.trip_id is null, false);
$$;
/* Who hears that whoever asked for it cancelled it: the people who approved it, and those who would have ordered it (an Admin only when nobody else can). */
create or replace function public.request_cancel_told(p_id uuid)
returns uuid[] language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(array_agg(distinct u), '{}') from (
    select b.u from unnest(users_with_permission('request.order')) b(u)
    where not is_admin(b.u) or not exists (select 1 from unnest(users_with_permission('request.order')) x(u) where not is_admin(x.u))
    union select approver_id from approvals where request_id = p_id and decision = 'approve') x
  where u is not null and is_member(u);
$$;
/**
 * Why whoever asked for an approved request can't stop it themself any more, in words for the page too; null when they still can.
 * It has to be a request of this season that the Treasurer hasn't sent to the department: its line in Finances is still at the step
 * every request starts at (key 'to_submit': the Treasurer can rename it, but not remove it). Which step it is at isn't said.
 */
create or replace function public.request_cancel_too_late(r requests)
returns text language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_buyers text[] := array(select distinct p.full_name from profile_roles x join role_permissions rp on rp.role = x.role join profiles p on p.id = x.user_id
    where rp.permission = 'request.order' and x.role <> 'admin' and is_member(p.id));   -- as team().buyer in orders/js/journey.js
  v_ask constant text := 'ask ' || case when cardinality(v_buyers) = 1 and v_buyers[1] <> '' then v_buyers[1] || ', the Treasurer' else 'the Treasurer' end || '.';
begin
  if r.season is distinct from current_season() then return format('It''s from %s. To stop it, %s', coalesce(nullif(r.season, ''), 'an earlier season'), v_ask); end if;
  if coalesce((select dept_status from finance_purchases where request_id = r.id), 'to_submit') <> 'to_submit' then
    return 'It''s already with the department. To stop it, ' || v_ask;
  end if;
  if exists (select 1 from refund_orders() x join finance_purchases p on p.id = x.id where x.request_id = r.id and p.dept_status <> 'cancelled') then
    return 'It can''t be cancelled here any more. To stop it, ' || v_ask;
  end if;
  return null;
end;
$$;
revoke execute on function public.request_is_theirs(requests), public.request_cancel_told(uuid), public.request_cancel_too_late(requests) from public, anon, authenticated;

/* 149's, and their own while it is Approved and the Treasurer hasn't sent it on */
create or replace function public.cancel_request(p_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_req    requests;
  v_reason text := trim(coalesce(p_reason, ''));
  v_late   text;
begin
  select * into v_req from requests where id = p_id for update;
  if not has_permission('request.order') and not (found and request_is_theirs(v_req)) then perform require_permission('request.order'); end if;   -- 179: also whoever asked for it
  if v_req.id is null then raise exception 'Request not found.'; end if;
  if v_req.status in ('Ordered', 'Received') and not has_permission('request.order') then
    raise exception '% is "%", not Approved, so it''s too late to cancel it.', v_req.request_number, v_req.status;
  end if;
  if v_req.already_paid and v_req.paid_back_on is not null then
    raise exception '% was paid back already. Undo that first, on Finances.', v_req.request_number;
  end if;
  if v_req.status not in ('Approved', 'Ordered') and not (v_req.already_paid and v_req.status = 'Received') then
    raise exception '% is "%", not Approved or Ordered.', v_req.request_number, v_req.status;
  end if;
  if not has_permission('request.order') then   -- 179
    perform 1 from finance_purchases where request_id = p_id for update;   -- a step that is being changed right now counts
    v_late := request_cancel_too_late(v_req);
    if v_late is not null then raise exception using errcode = 'OS409', message = v_late; end if;
  end if;
  if v_reason = '' then
    raise exception 'Say why it''s cancelled, so % knows.', case when has_permission('request.order') then coalesce(nullif(v_req.requester, ''), 'the requester') else 'the Treasurer' end;
  end if;
  -- The History entry first: the "Cancelled" message (queued by the status trigger) quotes it.
  insert into request_events (request_id, kind, actor_id, actor_name, note)
  values (p_id, 'cancelled', auth.uid(), my_display_name(), v_reason);
  update requests set status = 'Cancelled', updated_at = now() where id = p_id;
end;
$function$;

/* 144's, for the same people. too_late: why whoever asked for it can't cancel it any more (179) */
create or replace function public.cancel_facts(p_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not coalesce((select request_is_theirs(r) and r.status = 'Approved' from requests r where r.id = p_id), false) then perform require_permission('request.order'); end if;   -- 179
  if not exists (select 1 from requests where id = p_id) then raise exception 'Request not found.'; end if;
  return jsonb_build_object('total', round(request_total(p_id), 2),
    'too_late', case when not has_permission('request.order') then (select request_cancel_too_late(r) from requests r where r.id = p_id) end,
    'refunded', case when sees_finances() then (select coalesce(-sum(p.amount), 0) from refund_orders() x join finance_purchases p on p.id = x.id where x.request_id = p_id and p.dept_status <> 'cancelled') end,
    'here', (select coalesce(jsonb_agg(i.item_name order by i.position), '[]') from request_items i where i.request_id = p_id and (i.arrived_on is not null or inv_order_received(i.id) > 0)));
end;
$$;

/* 149's. The message knows whether it goes to whoever asked for it ("yours"): the names on it are typed. */
CREATE OR REPLACE FUNCTION public.enqueue_notification(p_event text, p_request_id uuid, p_recipients uuid[])
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_settings jsonb := (select value from app_settings where key = 'notifications');
  v_ev       jsonb := v_settings -> 'events' -> p_event;
  v_payload  jsonb;
  v_person   profiles;
  v_cancel   request_events;
  v_edit     request_events;
begin
  if v_settings is null or (v_settings -> 'enabled') is distinct from 'true'::jsonb or v_ev is null then return; end if;
  if (v_ev -> 'email') is distinct from 'true'::jsonb and (v_ev -> 'teams') is distinct from 'true'::jsonb then return; end if;

  select * into v_cancel from request_events
  where request_id = p_request_id and kind = 'cancelled' order by id desc limit 1;
  if p_event = 'items_changed' then
    select * into v_edit from request_events
    where request_id = p_request_id and kind = 'items_edited' order by id desc limit 1;
  end if;

  select jsonb_build_object(
      'request_number', r.request_number, 'title', r.title, 'requester', r.requester,
      'status', request_state(r), 'season', r.season, 'total', request_total(r.id),
      'vendor', (select string_agg(distinct nullif(vendor, ''), ', ') from request_items i where i.request_id = r.id),
      'comment', case when v_edit.id is not null then v_edit.note
                      when r.status = 'Cancelled' then coalesce(v_cancel.note, '')
                      else coalesce((select comment from approvals a where a.request_id = r.id order by created_at desc limit 1), '') end,
      'approver', case when v_edit.id is not null then v_edit.actor_name
                       when r.status = 'Cancelled' then coalesce(v_cancel.actor_name, '')
                       else coalesce((select approver from approvals a where a.request_id = r.id order by created_at desc limit 1), '') end,
      'changes', case when v_edit.id is not null then array_to_string(v_edit.changes, chr(10)) else '' end,
      'ticket', coalesce((select department_order_number from order_information o where o.request_id = r.id), ''),
      'where', coalesce((select received_notes from order_information o where o.request_id = r.id), ''),
      'received_by', coalesce((select p.full_name from order_information o join profiles p on p.id = o.received_by where o.request_id = r.id), ''),
      'rule', coalesce(r.approval_plan ->> 'rule', ''))
    into v_payload
  from requests r where r.id = p_request_id;

  for v_person in
    select * from profiles where id = any(p_recipients) and id is distinct from auth.uid()
  loop
    if (v_ev -> 'email') = 'true'::jsonb and v_person.notify_email
       and (v_person.notify_events -> p_event -> 'email') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, request_id, recipient_id, email, channel, payload)
      values (p_event, p_request_id, v_person.id, v_person.email, 'email', v_payload || jsonb_build_object('recipient_name', v_person.full_name, 'yours', v_person.id is not distinct from (select created_by from requests where id = p_request_id)));
    end if;
    if (v_ev -> 'teams') = 'true'::jsonb and v_person.notify_teams
       and (v_person.notify_events -> p_event -> 'teams') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, request_id, recipient_id, email, channel, payload)
      values (p_event, p_request_id, v_person.id, v_person.email, 'teams', v_payload || jsonb_build_object('recipient_name', v_person.full_name, 'yours', v_person.id is not distinct from (select created_by from requests where id = p_request_id)));
    end if;
  end loop;
end;
$function$
;

/* 149's. When whoever asked for it cancelled it, the others are told. */
create or replace function public.notify_status_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if new.status is not distinct from old.status then return new; end if;
  if old.status = 'Cancelled' then return new; end if; -- put back: the requester was told it's cancelled
  if coalesce(current_setting('sg.quiet_status', true), '') = 'on' then return new; end if;
  if new.already_paid and new.status = 'Received' then   -- 149: approved; nothing to order, and it's here already
    perform enqueue_notification('approved', new.id, array[new.created_by]);
    return new;
  end if;
  case new.status
    when 'Approved' then
      perform enqueue_notification('approved', new.id, array[new.created_by]);
      perform enqueue_notification('ready_to_order', new.id, users_with_permission('request.order'));
    when 'Changes Requested' then perform enqueue_notification('changes_requested', new.id, array[new.created_by]);
    when 'Rejected' then perform enqueue_notification('rejected', new.id, array[new.created_by]);
    when 'Ordered' then perform enqueue_notification('ordered', new.id, array[new.created_by]);
    when 'Received' then perform enqueue_notification('received', new.id, array[new.created_by]);
    when 'Cancelled' then
      perform enqueue_notification('cancelled', new.id, array[new.created_by]);
      if new.created_by = auth.uid() and not has_permission('request.order') then   -- 179: whoever asked for it cancelled it
        perform enqueue_notification('cancelled', new.id, request_cancel_told(new.id));
      end if;
    else null;
  end case;
  return new;
end;
$function$;

/* 152's, the same in the Inbox */
create or replace function public.os_notice_request()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_was_paid constant boolean := new.already_paid and new.status = 'Received';
  v_event text := case
    when v_was_paid then case when old.status in ('Draft', 'Submitted', 'Changes Requested') then 'approved' end   -- null: put back
    when new.status = 'Rejected' then 'rejected' when new.status = 'Cancelled' then 'cancelled' when new.status = 'Received' then 'received'
    -- only on the way forward: undoing "ordered", or putting a cancelled one back, isn't a new approval
    when new.status = 'Approved' and old.status in ('Draft', 'Submitted', 'Changes Requested') then 'approved'
    when new.status = 'Ordered' and old.status in ('Draft', 'Submitted', 'Changes Requested', 'Approved') then 'ordered' end;
  v_said  constant text := case when v_was_paid then 'Approved' else new.status end;
  v_body  text;
begin
  if v_event is null then   -- put back
    -- sent back for changes: "Waiting on you" says so already
    delete from os_notices where kind = 'order' and ref_id = new.id and (read_at is null or user_id = auth.uid() or new.status = 'Changes Requested');
    update os_notices set title = 'Back', body = '', actor_name = coalesce(my_display_name(), ''), created_at = now(), read_at = null
    where kind = 'order' and ref_id = new.id;
    return null;
  end if;
  v_body := case v_said
    when 'Approved' then (select comment from approvals where request_id = new.id and decision = 'approve' order by created_at desc limit 1)
    when 'Rejected' then (select comment from approvals where request_id = new.id and decision = 'reject' order by created_at desc limit 1)
    when 'Cancelled' then (select note from request_events where request_id = new.id and kind = 'cancelled' order by id desc limit 1)
    when 'Received' then (select received_notes from order_information where request_id = new.id) end;
  insert into os_notices (user_id, kind, ref_id, actor_name, title, body)
  select u, 'order', new.id, coalesce(my_display_name(), ''), v_said, left(os_plain_text(coalesce(v_body, '')), 300) from (
    select p.id as u from (
      select new.created_by as id, v_event as ev
      union all   -- 179: whoever asked for it cancelled it
      select unnest(request_cancel_told(new.id)), 'cancelled' where v_event = 'cancelled' and new.created_by = auth.uid() and not has_permission('request.order')
      union all
      select user_id, 'request_update' from request_watchers
      where v_event in ('rejected', 'cancelled', 'received') and request_id = new.id and user_id is distinct from new.created_by) t
    join profiles p on p.id = t.id
    where (p.notify_events -> t.ev -> 'inbox') is distinct from 'false'::jsonb
    union
    select o.id from (
      select distinct coalesce(i.owner_id, j.lead_id) as id, i.project_id
      from pm_refs f join pm_items i on i.id = f.item_id join pm_projects j on j.id = i.project_id
      where v_event in ('rejected', 'cancelled') and f.kind = 'order' and f.ref_id = new.id
        and i.archived_at is null and i.category <> 'done' and j.archived_at is null) o
    where 'view' = any(pmx_caps_for(o.project_id, o.id))
      and (select notify -> 'dependency' -> 'inapp' from pm_prefs where user_id = o.id) is distinct from 'false'::jsonb) x
  where u is distinct from auth.uid() and is_member(u)
  on conflict (user_id, kind, ref_id) do update
    set created_at = now(), read_at = null, actor_name = excluded.actor_name, title = excluded.title, body = excluded.body;
  return null;
end;
$$;

-- ---- 2. "Answer and send again" ------------------------------------------------------------------------------------
/**
 * For a request that was sent back with a question: the answer becomes a comment that whoever asked finds in their Inbox, and the
 * request is sent in again as it is, all in one or not at all. The History keeps the answer with "Resubmitted" (note). Returns its number.
 * p_question: the approvals row that is answered; refused when a newer one is there.
 * Nothing is saved anew, so the lines keep their links to Inventory, and answers to questions the form no longer has stay.
 */
create or replace function public.answer_request(p_id uuid, p_answer text, p_question uuid)
returns text language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r         requests;
  v_answer  text := left(trim(coalesce(p_answer, '')), 5000);
  v_asked   approvals;
  v_comment uuid;
  v_now     jsonb;
  v_num     text;
  v_sent    requests;
  v_was     jsonb;
  v_changes text[] := '{}';
begin
  if not is_member() then raise exception 'You must be signed in.'; end if;
  select * into r from requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if r.created_by is distinct from auth.uid() then raise exception 'Only the person who made % can answer for it.', r.request_number; end if;
  if r.trip_id is not null then raise exception 'Change it under "I bought something".'; end if;
  if r.status <> 'Changes Requested' then raise exception '% is "%", so nobody waits for an answer.', r.request_number, r.status; end if;
  if v_answer = '' then raise exception 'Write your answer first.'; end if;
  select * into v_asked from approvals where request_id = p_id and decision = 'request_changes' order by created_at desc limit 1;
  if v_asked.id is distinct from p_question then raise exception using errcode = 'OS409', message = 'There''s a new question. Read it first.'; end if;

  v_comment := os_add_comment('request', p_id, v_answer);
  insert into os_mentions (user_id, comment_id, kind, ref_id)
  select v_asked.approver_id, v_comment, 'request', p_id where v_asked.approver_id is distinct from auth.uid() and is_member(v_asked.approver_id)
  on conflict do nothing;

  -- The form's own rules decide whether it can be sent. Saving it writes every line anew, so that is only tried, and taken back.
  begin
    v_now := ai_order_now(p_id);
    perform save_request(p_id, ai_order_form(v_now), ai_order_lines(v_now -> 'items'), 'submit');
    select * into v_sent from requests where id = p_id;
    raise exception using errcode = 'OS001', message = 'only tried';
  exception when sqlstate 'OS001' then null;
  end;
  v_num := r.request_number;
  if v_sent.season is distinct from r.season then   -- as save_request() (106): it moves to this season, with a number of this season
    v_num := next_request_number();
    v_changes := array[format('Was %s in %s', r.request_number, coalesce(nullif(r.season, ''), 'an earlier season'))];
  end if;
  update requests set status = 'Submitted', updated_at = now(), season = v_sent.season, request_number = v_num,
    former_numbers = case when v_num <> r.request_number then array_append(r.former_numbers, r.request_number) else r.former_numbers end,
    subsystem = v_sent.subsystem,   -- its new name, when it was renamed since
    data = case when v_sent.data ? 'budget_line' then jsonb_set(coalesce(r.data, '{}'), '{budget_line}', v_sent.data -> 'budget_line') else r.data end
  where id = p_id;
  select snapshot into v_was from request_events where request_id = p_id and kind in ('submitted', 'resubmitted') order by id desc limit 1;
  if v_was is not null then v_changes := describe_request_changes(v_was, request_snapshot(p_id), (select value from app_settings where key = 'form')) || v_changes; end if;
  insert into request_events (request_id, kind, actor_id, actor_name, note, changes, snapshot)
  values (p_id, case when v_was is null then 'submitted' else 'resubmitted' end, auth.uid(), my_display_name(), v_answer, v_changes, request_snapshot(p_id));
  perform on_request_submitted(p_id);
  return v_num;
end;
$$;
revoke execute on function public.answer_request(uuid, text, uuid) from public, anon;
grant execute on function public.answer_request(uuid, text, uuid) to authenticated;

/* 082's. An answer that is deleted is gone from the History too. */
create or replace function public.os_delete_comment(p_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c os_comments;
begin
  select * into c from os_comments where id = p_id;
  if c.id is null or c.deleted_at is not null then return; end if;
  if c.author_id is distinct from auth.uid() and not is_admin() then
    raise exception 'Only whoever wrote a comment (or an Admin) can delete it.';
  end if;
  update os_comments set body = '', deleted_at = now() where id = p_id;
  delete from os_mentions where comment_id = p_id;
  if c.kind = 'request' then update request_events set note = '' where request_id = c.ref_id and kind = 'resubmitted' and actor_id = c.author_id and note = c.body; end if;   -- 179: an answer (answer_request)
end;
$$;

-- ---- 3. Their AI can do the same -----------------------------------------------------------------------------------
create or replace function public.aix_orders_answer(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); v_num text;
begin
  perform ai_team_only();
  perform ai_order_same(v_id, a ->> 'version');
  -- the version they read is still the one that is there, so this is the question they read
  v_num := answer_request(v_id, a ->> 'answer', (select id from approvals where request_id = v_id and decision = 'request_changes' order by created_at desc limit 1));
  if (select status from requests where id = v_id) <> 'Submitted' then raise exception 'This one would be decided at once, so the person sends it again on its page: %', ai_url('orders/#/requests/' || v_num); end if;
  return ai_lean(jsonb_build_object('done', v_num || ' was sent in again with the answer. Whoever asked is told.', 'waiting_for', ai_order_who(requests_waiting() -> v_id::text), 'link', ai_url('orders/#/requests/' || v_num)));
end;
$$;

/* 176's, with who is told when it is their own */
create or replace function public.aix_orders_cancel_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); v jsonb := ai_order_card(v_id, a); f jsonb := cancel_facts(v_id);
begin
  perform ai_team_only();
  perform ai_season_open(ai_order(a ->> 'order'));
  if f ->> 'too_late' is not null then raise exception '%', f ->> 'too_late'; end if;
  return v || jsonb_build_object('title', 'Cancel this order?', 'yes', 'Cancel the order', 'after', 'Cancelled', 'rows', (v -> 'rows') || jsonb_build_array(jsonb_build_array('Came back already', case when (f ->> 'refunded')::numeric > 0 and ai_fin() then ai_money((f ->> 'refunded')::numeric) end),
    jsonb_build_array('Already here', nullif((select string_agg(x, ', ') from jsonb_array_elements_text(f -> 'here') x), ''))), 'warning', case when has_permission('request.order') then 'Whoever asked for it is told, with the reason.' else 'Whoever approved it and the Treasurer are told, with the reason. Only the Treasurer can put it back.' end || ' Its cost doesn''t count any more.');
end;
$$;

/* The subsystem this person is mainly in, as the order form calls it; '' when the form has none of that name. For drafts made for them. */
create or replace function public.my_form_subsystem()
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select f.name from (select s.name from person_org p join org_subsystems s on s.id = p.subsystem_id where p.user_id = auth.uid() and s.archived_at is null order by p.main desc, s.name limit 1) mine
    join app_settings a on a.key = 'form', jsonb_array_elements_text(a.value -> 'subsystems') f(name) where lower(btrim(f.name)) = lower(btrim(mine.name)) limit 1), '');
$$;
revoke execute on function public.my_form_subsystem() from public, anon;
grant execute on function public.my_form_subsystem() to authenticated;

/* 176's, with the subsystem of whoever it is for, as the page fills it in */
create or replace function public.aix_inventory_restock(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_ids uuid[]; g record; v_num text; v_made jsonb := '[]'; r record; n int; v_items jsonb; v_link boolean := has_permission('inventory.receive') or has_permission('inventory.manage');
begin
  perform ai_team_only();
  perform ai_need_inv();
  if ai_off('orders') then raise exception 'The team left Orders out for AIs.'; end if;
  if a ? 'parts' then v_ids := array(select distinct ai_part(x) from jsonb_array_elements_text(a -> 'parts') x);
  else v_ids := array(select p.id from ai_parts() p where p.status = 'active' and p.low_at is not null and p.available <= p.low_at and not p.coming and p.requested = 0 order by p.name limit 30); end if;
  if v_ids = '{}' then raise exception 'Nothing is low that isn''t asked for or on order already.'; end if;
  -- as startRestockRequests() in orders/js/views/inventory/restock.js: one draft for each supplier, filled in from the part
  for g in
    select coalesce(s.supplier, '') as supplier, jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'sku', p.sku, 'unit', p.unit, 'have', p.available, 'low_at', p.low_at, 'pn', coalesce(nullif(s.supplier_pn, ''), i.mpn), 'url', coalesce(s.url, ''), 'price', s.last_price, 'pack', coalesce(s.pack_qty, 1),
      'packs', greatest(1, ceil(case when p.order_qty > 0 then p.order_qty else greatest(ceil(coalesce(p.low_at, 0) * 2 - p.available - p.on_order), 1) end / coalesce(nullif(s.pack_qty, 0), 1)))) order by p.name) as lines
    from ai_parts() p join inventory_items i on i.id = p.id left join lateral (select * from inventory_supplier_parts z where z.item_id = p.id order by z.preferred desc, z.created_at limit 1) s on true where p.id = any(v_ids) group by 1 order by 1
  loop
    n := jsonb_array_length(g.lines);
    v_items := (select jsonb_agg(jsonb_build_object('item_name', x -> 'name', 'vendor', g.supplier, 'part_number', x -> 'pn', 'product_link', x -> 'url', 'quantity', x ->> 'packs', 'unit_price', coalesce(x ->> 'price', ''), 'notes', (x ->> 'sku') || case when (x ->> 'pack')::numeric > 1 then ', pack of ' || ai_n((x ->> 'pack')::numeric) || ' ' || (x ->> 'unit') else '' end) order by o) from jsonb_array_elements(g.lines) with ordinality y(x, o));
    v_num := save_request_once(md5(auth.uid() || ' ai restock ' || os_day(now()) || v_items::text)::uuid, jsonb_build_object('requester', (select full_name from profiles where id = auth.uid()), 'subsystem', my_form_subsystem(), 'data', '{}'::jsonb,
      'title', left('Restock: ' || (select string_agg(x ->> 'name', ', ' order by o) from jsonb_array_elements(g.lines) with ordinality y(x, o) where o <= 3) || case when n > 3 then ' and ' || (n - 3) || ' more' else '' end, 200),
      'justification', 'Low in Inventory: ' || (select string_agg((x ->> 'name') || ' (' || (x ->> 'sku') || ') has ' || ai_n((x ->> 'have')::numeric) || ' ' || (x ->> 'unit') || ' available' || coalesce(', reorder point ' || ai_n((x ->> 'low_at')::numeric), ''), '; ' order by o) from jsonb_array_elements(g.lines) with ordinality y(x, o)) || '.'), v_items, 'draft');
    if v_link then
      for r in select ri.id, (g.lines -> (row_number() over (order by ri.position, ri.id) - 1)::int) as x from request_items ri join requests q on q.id = ri.request_id where q.request_number = v_num loop
        perform inventory_link_order_line(r.id, (r.x ->> 'id')::uuid, (r.x ->> 'pack')::numeric);
      end loop;
    end if;
    v_made := v_made || jsonb_build_object('order', v_num, 'supplier', coalesce(nullif(g.supplier, ''), 'No supplier yet'), 'parts', (select jsonb_agg((x ->> 'packs') || ' × ' || (x ->> 'name')) from jsonb_array_elements(g.lines) x), 'link', ai_url('orders/#/requests/' || v_num || '/edit'));
  end loop;
  return jsonb_build_object('done', 'Saved as drafts. They are NOT submitted: the person checks them first.', 'drafts', v_made);
end;
$$;

select public.ai_abilities_add($json$[
 {"name":"orders_answer","app":"orders","kind":"do","title":"Answer a question and send the order again","description":"For this person's own order that was sent back with a question: writes their answer on it and sends it in again, unchanged. Whoever asked is told. Only in their own words. To change the order first: orders_change_draft, then orders_submit.","words":"sent back changes requested reply resubmit","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"version":{"type":"string","description":"From the look-up"},"answer":{"type":"string","maxLength":5000,"description":"Their answer"}},"required":["order","version","answer"]},
 {"name":"orders_cancel","app":"orders","kind":"prepare","title":"Cancel an order","description":"Prepare cancelling an approved order: this person's own of this season that isn't with the department yet, or for the Treasurer any, also an ordered one. Whoever it concerns is told why.","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["order","note"],"words":"stop not needed any more"}
]$json$);

select public.migration_done(179, '179_first_time_orders.sql');
