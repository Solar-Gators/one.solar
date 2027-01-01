-- How long the department has had something. An order knows the day it was sent there; what somebody paid for themself knows the day its receipt was
-- handed in. Both turn amber after the same number of days, which the Treasurer sets (settings "limits", dept_late). No total changes, nobody is told
-- anything new, and what was sent before this has no day: the pages say nothing for it instead of guessing.
select public.migration_begin(197);

-- ---- 1. The day an order went to the department -----------------------------------------------------------------------------

alter table public.finance_purchases add column if not exists sent_on date;
comment on column public.finance_purchases.sent_on is 'The day it went to the department (196). Empty: not sent yet, or sent before the site kept it.';

/** Whether a step means "to submit", "with the department", "ready to order" (order_waits_for), or "bought" for everything after those. */
create or replace function public.purchase_waits_for(p_step text)
returns text language sql stable security definer set search_path = public, pg_temp
as $$ select case when ledger_step_kind(p_step) = 'pipeline' then order_waits_for(p_step, (select value from app_settings where key = 'ledger')) else 'bought' end $$;

create or replace function public.keep_sent_day()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.dept_status is distinct from old.dept_status and new.sent_on is not distinct from old.sent_on
     and purchase_waits_for(old.dept_status) = 'to_submit' and purchase_waits_for(new.dept_status) = 'dept'
     -- put back by mistake and sent again at once: it has been there all along
     and not (old.sent_on is not null and old.updated_at > now() - interval '10 minutes') then
    new.sent_on := os_today();
  end if;
  return new;
end;
$$;
drop trigger if exists keep_sent_day on public.finance_purchases;
create trigger keep_sent_day before update of dept_status on public.finance_purchases for each row execute function public.keep_sent_day();
revoke execute on function public.purchase_waits_for(text), public.keep_sent_day() from public, anon, authenticated;

-- ---- 2. The day a receipt was handed in -----------------------------------------------------------------------------------------

alter table public.requests add column if not exists handed_in_on date;
comment on column public.requests.handed_in_on is 'What somebody paid for themself: the day the Treasurer handed it in to the department (196).';

alter table public.request_events drop constraint if exists request_events_kind_check;
alter table public.request_events add constraint request_events_kind_check
  check (kind in ('submitted', 'resubmitted', 'withdrawn', 'ordered', 'received', 'edited', 'cancelled', 'restored', 'arrived', 'unreceived', 'items_edited', 'linked', 'inventory', 'budget_line',
                  'moved', 'imported', 'paid_back', 'paid_back_undone', 'by_ai', 'handed_in', 'handed_in_undone'));

/** One or several, all of them or none. Who may, and what can be handed in, is as for mark_paid_back(). */
create or replace function public.mark_handed_in(p_ids uuid[], p_on date default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r     requests;
  v_on  date := coalesce(p_on, os_today());
  v_ids uuid[] := array(select distinct x from unnest(p_ids) x where x is not null);
  n     int := 0;
begin
  perform require_permission('finances.edit');
  if cardinality(v_ids) = 0 then raise exception 'Pick at least one purchase.'; end if;
  if cardinality(v_ids) > 200 then raise exception 'That''s too many at once. Pick up to 200.'; end if;
  if v_on > os_today() then raise exception 'The day it was handed in can''t be in the future.'; end if;
  for r in select * from requests where id = any(v_ids) order by id for update loop
    n := n + 1;
    if not r.already_paid then raise exception 'Nobody paid for % themself, so there''s nothing to hand in.', r.request_number; end if;
    if r.team_card then raise exception '% was paid with the team card, so there''s nothing to hand in.', r.request_number; end if;
    if r.status <> 'Received' then raise exception '% is "%". It can be handed in once it''s approved.', r.request_number, r.status; end if;
    if r.trip_id is not null and not has_receipt(r.id) then raise exception '% has no receipt yet. Add it first, then mark it handed in.', r.request_number; end if;
    if r.paid_back_on is not null then raise exception using errcode = 'OS409', message = format('%s was marked paid back already, on %s.', r.request_number, to_char(r.paid_back_on, 'FMMonth FMDD, YYYY')); end if;
    if r.handed_in_on is not null then raise exception using errcode = 'OS409', message = format('%s was marked handed in already, on %s.', r.request_number, to_char(r.handed_in_on, 'FMMonth FMDD, YYYY')); end if;
    if v_on < r.paid_on then raise exception '% was paid on %. It can''t be handed in before that.', r.request_number, to_char(r.paid_on, 'FMMonth FMDD, YYYY'); end if;
    if request_owed(r.id) <= 0 then raise exception 'The shop refunded all of %, so nothing is owed for it.', r.request_number; end if;
    update requests set handed_in_on = v_on, updated_at = now() where id = r.id;
    insert into request_events (request_id, kind, actor_id, actor_name, note) values (r.id, 'handed_in', auth.uid(), my_display_name(), to_char(v_on, 'FMMon FMDD, YYYY'));
  end loop;
  if n < cardinality(v_ids) then raise exception 'Request not found.'; end if;
  return jsonb_build_object('ids', to_jsonb(v_ids), 'on', v_on);
end;
$$;

/** It wasn't handed in after all. One that was paid back keeps its day. */
create or replace function public.undo_handed_in(p_ids uuid[])
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare r requests; v_slip bigint;
begin
  perform require_permission('finances.edit');
  for r in select * from requests where id = any(p_ids) and handed_in_on is not null order by id for update loop
    if r.paid_back_on is not null then raise exception '% was paid back. Undo that first.', r.request_number; end if;
    update requests set handed_in_on = null, updated_at = now() where id = r.id;
    -- taken back within minutes, it was a slip: History needs neither line
    select max(id) into v_slip from request_events where request_id = r.id and kind = 'handed_in' and actor_id = auth.uid() and created_at > now() - interval '10 minutes';
    if v_slip is not null then delete from request_events where id = v_slip;
    else insert into request_events (request_id, kind, actor_id, actor_name) values (r.id, 'handed_in_undone', auth.uid(), my_display_name()); end if;
  end loop;
end;
$$;
revoke execute on function public.mark_handed_in(uuid[], date), public.undo_handed_in(uuid[]) from public, anon;
grant execute on function public.mark_handed_in(uuid[], date), public.undo_handed_in(uuid[]) to authenticated;

-- ---- 3. After how many days that is too long, and the words of the reminder -----------------------------------------------------

/** When a warning shows: the standard, and the least and most somebody can set. The same list as shared/limits.js (tests/limits.test.mjs compares them). Nothing for people outside the team. */
create or replace function public.limit_rules()
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select case when auth.uid() is null or is_member() then '{"needed_soon": [3, 0, 30], "delivery_late": [14, 1, 180], "dept_late": [7, 1, 180], "stock_low": [21, 1, 365], "budget_near": [80, 1, 100], "update_missing": [14, 1, 180], "no_subsystem": [14, 0, 180]}'::jsonb end $$;

-- ---- 4. What an AI is told and may do ------------------------------------------------------------------------------------------

create or replace function public.aix_orders_handed_in_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_ids uuid[] := ai_orders_many(a -> 'orders'); v_undo boolean := coalesce(a -> 'undo' = 'true', false);
begin
  perform ai_team_only();
  perform ai_days_ok(a, array['on']);
  if v_ids is null then raise exception 'Say which orders.'; end if;
  if v_undo then
    perform ai_only(a, array['orders', 'undo'], '"undo"');
    if exists (select 1 from requests where id = any(v_ids) and handed_in_on is null) then raise exception 'Not all of them are marked handed in.'; end if;
  end if;
  return (select jsonb_build_object('title', case when v_undo then 'Undo that this was handed in?' when count(*) = 1 then 'Was this handed in to the department?' else 'Were these ' || count(*) || ' handed in to the department?' end,
      'yes', case when v_undo then 'Undo it' else 'Mark handed in' end, 'name', string_agg(r.request_number, ', ' order by r.request_number), 'link', 'orders/#/treasurer', 'after', case when v_undo then 'Not handed in' else 'With the department' end,
      'rows', jsonb_build_array(jsonb_build_array('Handed in on', case when v_undo then string_agg(distinct r.handed_in_on::text, ', ') else coalesce(nullif(a ->> 'on', ''), 'the day you confirm') end), jsonb_build_array('Owed together', ai_money(sum(owed_back(r.id))))),
      'items', jsonb_agg(ai_order_called(r.id) || ', ' || coalesce(ai_money(owed_back(r.id)), 'no amount') || ' to ' || coalesce(nullif(r.paid_by_name, ''), r.requester) order by r.request_number),
      'warning', 'This only writes it down: whoever paid reads that the department has it. It is all of them or none.',
      'print', string_agg(ai_version(ai_order_now(r.id)), ',' order by r.id), 'fields', a || jsonb_build_object('orders', to_jsonb(v_ids)))
      || case when count(*) = 1 then jsonb_build_object('record', jsonb_build_object('table', 'requests', 'id', min(r.id::text))) else '{}' end
    from requests r where r.id = any(v_ids) having count(*) = cardinality(v_ids));
end;
$$;
create or replace function public.aix_orders_handed_in(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  if a -> 'undo' = 'true' then perform undo_handed_in(ai_orders_many(a -> 'orders'));
  else perform mark_handed_in(ai_orders_many(a -> 'orders'), nullif(a ->> 'on', '')::date); end if;
  return '{}';
end;
$$;

-- Lines added to functions as they are now; each has to be there once. Run again after a failure, it leaves alone what is done.
do $patch$
declare p record; v text; v_fn text;
begin
  for p in select * from (values
    -- who sets the limit: whoever changes Finances, as the purchasing steps
    ('public.limits_check(jsonb)', $x$when 'delivery_late' then has_permission('settings.edit')$x$, $x$when 'delivery_late' then has_permission('settings.edit')
      when 'dept_late' then has_permission('finances.edit')$x$),
    ('public.validate_ledger_settings(jsonb)', $x$  if jsonb_array_length(v_steps) = 0 then return; end if;$x$, $x$  if coalesce(jsonb_typeof(p_value -> 'reminder'), 'string') <> 'string' or length(p_value ->> 'reminder') > 2000 then raise exception 'Keep the reminder under 2,000 letters.'; end if;
  if jsonb_array_length(v_steps) = 0 then return; end if;$x$),
    -- "What you bought" says since when the department has it
    ('public.trip_mine()', $x$'paid_back_on', r.paid_back_on,$x$, $x$'handed_in_on', r.handed_in_on, 'paid_back_on', r.paid_back_on,$x$),
    ('public.aix_admin_warnings_shows(jsonb)', $x$when 'delivery_late' then 'A delivery is late'$x$, $x$when 'delivery_late' then 'A delivery is late' when 'dept_late' then 'Too long with the department'$x$),
    -- the department has the receipt of what it was: another amount, another card or a deleted one has to be handed in again
    ('public.trip_write(uuid, jsonb, boolean)', $x$team_card = v_card, paid_on = v_on,$x$,
      $x$team_card = v_card, handed_in_on = case when v_was is distinct from v_amount or r.team_card <> v_card then null else handed_in_on end, paid_on = v_on,$x$),
    ('public.trip_remove(uuid)', $x$set status = 'Cancelled', updated_at = now()$x$, $x$set status = 'Cancelled', handed_in_on = null, updated_at = now()$x$),
    -- one order
    ('public.ai_order_more(requests, boolean, jsonb)', $x$    'treasurer_note', case$x$, $x$    'sent_to_department', case when o.status = 'Approved' and v_fin then (select p.sent_on from finance_purchases p where p.request_id = o.id and order_waits_for(p.dept_status, (select value from app_settings where key = 'ledger')) = 'dept') end,
    'receipt_handed_in', case when o.already_paid and not o.team_card then o.handed_in_on end,
    'treasurer_note', case$x$),
    ('public.aix_orders_queue(jsonb)', $x$then owed_back(o.id) end as owed_to_them,$x$, $x$then owed_back(o.id) end as owed_to_them,
      case when o.already_paid and not o.team_card and o.status = 'Received' and o.paid_back_on is null then o.handed_in_on end as receipt_handed_in,$x$),
    -- the Treasurer's list: how long the department has had it, and the longest first when that is what was asked for
    ('public.aix_finances_purchases(jsonb)', $x$case when grp in ('to_submit', 'dept', 'way') and day < os_day(now()) then os_day(now()) - day end as days_waiting,$x$,
      $x$case when grp in ('to_submit', 'way') and day < os_day(now()) then os_day(now()) - day end as days_waiting, case when grp = 'dept' then x.sent end as sent_to_department, case when grp = 'owed' then x.sent end as receipt_handed_in,
        case when grp in ('dept', 'owed') then os_day(now()) - x.sent end as days_with_department,$x$),
    ('public.aix_finances_purchases(jsonb)', $x$as materialized (select l.* from ai_ledger($x$, $x$as materialized (select l.*, case l.grp when 'dept' then (select p.sent_on from finance_purchases p where p.id = l.purchase_id) when 'owed' then (select q.handed_in_on from requests q where q.id = l.request_id) end as sent from ai_ledger($x$),
    ('public.aix_finances_purchases(jsonb)', $x$order by day desc nulls first,$x$, $x$order by case when v_grp in ('dept', 'owed') then x.sent end nulls last, day desc nulls first,$x$),
    ('public.aix_finances_competitions(jsonb)', $x$'those_orders', o.orders)$x$, $x$'those_orders', o.orders, 'to_hand_in', (select jsonb_agg(q.request_number order by q.request_number) from requests q
        where q.trip_id = t.id and q.paid_by is not distinct from o.person and q.status = 'Received' and not q.team_card and q.paid_back_on is null and q.handed_in_on is null and not o.orders ? q.request_number and owed_back(q.id) > 0))$x$),
    -- a draft for a work item: the two that go together
    ('public.ai_order_draft(jsonb)', $x$'tell_them', 'Nobody sees this until$x$, $x$'for_a_work_item', 'Link it there: workbench_link_record, kind "order", this number.',
      'tell_them', 'Nobody sees this until$x$)) x(fn, was, becomes)
  loop
    v := replace(pg_get_functiondef(p.fn::regprocedure), E'\r', '');
    p.was := replace(p.was, E'\r', ''); p.becomes := replace(p.becomes, E'\r', '');
    continue when strpos(v, p.becomes) > 0;
    if (length(v) - length(replace(v, p.was, ''))) / length(p.was) <> 1 then raise exception '%: this isn''t there once: %', p.fn, p.was; end if;
    execute replace(v, p.was, p.becomes);
  end loop;
end $patch$;

select public.ai_abilities_add($j$[
 {"name":"orders_handed_in","app":"orders","kind":"prepare","title":"Receipts handed in to the department","description":"Prepare marking that the receipts of one or several orders members paid for themselves were handed in to the department, or undoing that: all of them or none. Their numbers: finances_purchases (owed_to_people) or finances_competitions (to_hand_in). Paid back is a later step: orders_paid_back.","words":"reimburse reimbursement submit receipt refund with the department","props":{"orders":{"type":"array","maxItems":30,"description":"Their numbers"},"on":{"type":"string","format":"date","description":"The day it is confirmed if left out"},"undo":{"type":"boolean"}},"required":["orders"],"permissions":["finances.edit"],"instead":"The Treasurer does this."}
]$j$);
update public.ai_abilities set description = 'The Treasurer''s list of all purchases of a season, orders and others, newest first, with steps, categories and totals. "group": what needs doing (to send, at the department, on the way, owed to people). At the department and owed: the longest there first, with the day it was sent or handed in.',
  words = 'ledger spending waiting refunds department longest reminder late' where name = 'finances_purchases';
update public.ai_abilities set description = 'Prepare changing one: needed soon (3 days), late delivery (14), too long with the department (7), low soon in Inventory (21), budget nearly used (80 %), Space update missing (14), no subsystem yet (14).',
  takes = jsonb_set(takes, '{props,warning,enum}', '["needed_soon","delivery_late","dept_late","stock_low","budget_near","update_missing","no_subsystem"]') where name = 'admin_warnings';

select public.migration_done(197, '197_with_the_department.sql');
