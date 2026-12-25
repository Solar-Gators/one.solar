select public.migration_begin(115);

-- =============================================================================
-- 115: Orders and Inventory agree again after an undone delivery or a lowered quantity
-- =============================================================================
--
--   1. inv_sync_order_line(): undoing a receipt in Inventory puts the order back to Ordered when Inventory was what marked
--      it Received (the last item came in there). One a person marked Received stays Received. Like "Undo received" in
--      Orders: no email or Teams message; whoever was told in the Inbox that it arrived sees that it was undone.
--   2. edit_request_items(): when the Treasurer lowers a quantity to what already arrived in Inventory, or takes off the
--      items that never came, the item counts as arrived, and the order as Received if that was the last one.
--   Orders already in one of these states are left as they are. Who may do what stays the same.
-- =============================================================================

-- Same as 050 (with 114's dates), plus: back to Ordered.
create or replace function public.inv_sync_order_line(p_line uuid, p_date date, p_where text)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c_note constant text := 'Every item was received in Inventory';   -- how a Received set here is told from a person's
  v_ri  request_items;
  v_req requests;
  v_got numeric;
begin
  -- the request before its line, the same order as everywhere else
  select r.* into v_req from requests r join request_items i on i.request_id = r.id where i.id = p_line for update of r;
  select * into v_ri from request_items where id = p_line for update;
  if not found then return; end if;
  v_got := inv_order_received(p_line);

  if v_req.status = 'Received' and v_ri.arrived_via_inventory and v_got < coalesce(v_ri.quantity, 0)
     and (select note from request_events where request_id = v_req.id and kind = 'received' order by id desc limit 1) = c_note then
    update order_information set received_date = null, received_notes = '', received_by = null where request_id = v_req.id;
    perform set_config('sg.quiet_status', 'on', true);
    update requests set status = 'Ordered', updated_at = now() where id = v_req.id returning * into v_req;
    perform set_config('sg.quiet_status', '', true);
    insert into request_events (request_id, kind, actor_id, actor_name, note)
    values (v_req.id, 'unreceived', auth.uid(), coalesce(my_display_name(), ''), 'The delivery was undone in Inventory');
  end if;

  if v_got > 0 and v_got >= coalesce(v_ri.quantity, 0) and v_ri.arrived_on is null then
    update request_items set arrived_on = least(coalesce(p_date, os_today()), os_today()), arrived_by = auth.uid(),
      arrived_note = left('Received in Inventory' || case when coalesce(p_where, '') <> '' then ' (' || p_where || ')' else '' end, 500),
      arrived_with_request = false, arrived_via_inventory = true
    where id = p_line;
  elsif v_got < coalesce(v_ri.quantity, 0) and v_ri.arrived_on is not null and v_ri.arrived_via_inventory and v_req.status = 'Ordered' then
    update request_items set arrived_on = null, arrived_by = null, arrived_note = '', arrived_via_inventory = false where id = p_line;
  end if;
  if v_req.status = 'Ordered' and not exists (select 1 from request_items where request_id = v_req.id and arrived_on is null) then
    update order_information set received_date = least(coalesce(p_date, os_today()), os_today()),
      received_notes = left('Received in Inventory' || case when coalesce(p_where, '') <> '' then ': ' || p_where else '' end, 500),
      received_by = auth.uid()
    where request_id = v_req.id;
    update requests set status = 'Received', updated_at = now() where id = v_req.id;
    insert into request_events (request_id, kind, actor_id, actor_name, note)
    values (v_req.id, 'received', auth.uid(), coalesce(my_display_name(), ''), c_note);
  end if;
end;
$$;

-- Same as 034, plus the two parts marked v_open.
create or replace function public.edit_request_items(p_id uuid, p_items jsonb, p_reason text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_req      requests;
  v_why      text := trim(coalesce(p_reason, ''));
  v_old      numeric;
  v_new      numeric;
  v_vendor   text;
  v_item     jsonb;
  v_row      request_items;
  v_keep     uuid[] := '{}';
  v_changes  text[] := '{}';
  v_pos      int := 0;
  v_name     text;
  v_qty      numeric;
  v_price    numeric;
  v_ship     numeric;
  v_txt      text;
  v_plan     jsonb;
  v_reapprove boolean := false;
  v_diff     text[];
  v_open     boolean;
  v_line     record;
begin
  perform require_permission('request.order');
  select * into v_req from requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if v_req.status not in ('Approved', 'Ordered') then
    raise exception '% is "%", not Approved or Ordered.', v_req.request_number, v_req.status;
  end if;
  if v_why = '' then raise exception 'Say why the items changed (e.g. "Out of stock; McMaster suggested 91251A540").'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Keep at least one item. To drop everything, cancel the request instead.';
  end if;

  v_open := v_req.status = 'Ordered' and exists (select 1 from request_items where request_id = p_id and arrived_on is null);

  v_old := request_total(p_id);
  select coalesce(max(nullif(vendor, '')), '') into v_vendor from request_items where request_id = p_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_pos := v_pos + 1;
    v_name := left(trim(coalesce(v_item ->> 'item_name', '')), 300);
    if v_name = '' then raise exception 'Item % needs a name.', v_pos; end if;

    v_txt := regexp_replace(trim(coalesce(v_item ->> 'quantity', '')), '[,]', '', 'g');
    if v_txt !~ '^\d*\.?\d+$' or v_txt::numeric <= 0 then raise exception '%: quantity must be more than 0.', v_name; end if;
    v_qty := v_txt::numeric;
    v_txt := regexp_replace(trim(coalesce(v_item ->> 'unit_price', '')), '[$,]', '', 'g');
    if v_txt !~ '^\d*\.?\d+$' then raise exception '%: unit price must be a number of 0 or more.', v_name; end if;
    v_price := v_txt::numeric;
    v_txt := regexp_replace(trim(coalesce(v_item ->> 'shipping_cost', '')), '[$,]', '', 'g');
    if v_txt <> '' and v_txt !~ '^\d*\.?\d+$' then raise exception '%: shipping must be a number of 0 or more.', v_name; end if;
    v_ship := nullif(v_txt, '')::numeric;

    if coalesce(v_item ->> 'id', '') <> '' then
      select * into v_row from request_items where id = (v_item ->> 'id')::uuid and request_id = p_id for update;
      if not found then raise exception 'That item is not on %.', v_req.request_number; end if;
      v_keep := v_keep || v_row.id;
      v_diff := array_remove(array[
        case when v_row.item_name is distinct from v_name then format('name "%s" → "%s"', v_row.item_name, v_name) end,
        case when v_row.part_number is distinct from left(trim(coalesce(v_item ->> 'part_number', '')), 200)
             then format('part # "%s" → "%s"', v_row.part_number, left(trim(coalesce(v_item ->> 'part_number', '')), 200)) end,
        case when v_row.product_link is distinct from left(trim(coalesce(v_item ->> 'product_link', '')), 2000) then 'link changed' end,
        case when v_row.quantity is distinct from v_qty then format('quantity %s → %s', coalesce(v_row.quantity::text, '—'), v_qty) end,
        case when v_row.unit_price is distinct from v_price then format('unit price %s → %s', fmt_money(v_row.unit_price), fmt_money(v_price)) end,
        case when v_row.shipping_cost is distinct from v_ship then format('shipping %s → %s', fmt_money(v_row.shipping_cost), fmt_money(v_ship)) end,
        case when v_row.notes is distinct from left(trim(coalesce(v_item ->> 'notes', '')), 2000) then 'notes changed' end
      ], null);
      if cardinality(v_diff) > 0 then
        v_changes := v_changes || format('%s: %s', v_row.item_name, array_to_string(v_diff, ', '));
      end if;
      update request_items set
        position = v_pos, item_name = v_name,
        part_number = left(trim(coalesce(v_item ->> 'part_number', '')), 200),
        product_link = left(trim(coalesce(v_item ->> 'product_link', '')), 2000),
        quantity = v_qty, unit_price = v_price, shipping_cost = v_ship,
        notes = left(trim(coalesce(v_item ->> 'notes', '')), 2000)
      where id = v_row.id;
    else
      insert into request_items (request_id, position, item_name, vendor, part_number, product_link, quantity, unit_price, shipping_cost, notes)
      values (p_id, v_pos, v_name, v_vendor, left(trim(coalesce(v_item ->> 'part_number', '')), 200),
              left(trim(coalesce(v_item ->> 'product_link', '')), 2000), v_qty, v_price, v_ship, left(trim(coalesce(v_item ->> 'notes', '')), 2000))
      returning * into v_row;
      v_keep := v_keep || v_row.id;
      v_changes := v_changes || format('Added %s × %s at %s', v_qty, v_name, fmt_money(v_price));
    end if;
  end loop;

  -- Removed items
  if exists (select 1 from request_items where request_id = p_id and not (id = any(v_keep)) and arrived_on is not null) then
    raise exception '% has already arrived. Mark it not arrived before removing it.',
      (select item_name from request_items where request_id = p_id and not (id = any(v_keep)) and arrived_on is not null limit 1);
  end if;
  select v_changes || coalesce(array_agg(format('Removed %s × %s', coalesce(quantity::text, '—'), item_name) order by position), '{}')
    into v_changes from request_items where request_id = p_id and not (id = any(v_keep));
  delete from request_items where request_id = p_id and not (id = any(v_keep));

  if cardinality(v_changes) = 0 then
    return jsonb_build_object('changes', 0, 'reapproval', false, 'total', v_old);
  end if;
  v_new := request_total(p_id);

  -- More money: does it now need someone else's approval, or break the budget?
  if v_new > v_old then
    v_plan := compute_approval_plan(p_id);
    v_reapprove := (v_plan ->> 'type' <> 'auto' and (v_plan ->> 'rule') is distinct from (v_req.approval_plan ->> 'rule'))
                   or budget_problem(p_id) is not null;
    if v_reapprove and v_req.status = 'Ordered' then
      raise exception 'That raises % from % to %, which needs approval again (%). It''s already ordered, so put the extra on a new request instead.',
        v_req.request_number, fmt_money(v_old), fmt_money(v_new),
        coalesce(budget_problem(p_id), format('the "%s" rule', coalesce(v_plan ->> 'rule', 'Any Chief Engineer')));
    end if;
  end if;

  insert into request_events (request_id, kind, actor_id, actor_name, changes, note)
  values (p_id, 'items_edited', auth.uid(), my_display_name(),
          v_changes || format('Total %s → %s', fmt_money(v_old), fmt_money(v_new)), v_why);

  if v_reapprove then
    update requests set status = 'Submitted', approval_plan = v_plan, updated_at = now() where id = p_id;
    perform enqueue_notification('submitted', p_id, plan_approvers(v_plan));
  else
    update requests set updated_at = now() where id = p_id;
  end if;
  perform enqueue_notification('items_changed', p_id, array[v_req.created_by]);
  -- 115: nothing more to come of what Inventory received? Then it has arrived, and with the last one so has the order.
  if v_open then
    for v_line in select request_item_id as id, max(received_on) as received_on from inventory_receipts
                  where request_id = p_id and request_item_id is not null and reversed_at is null group by 1 order by 2 loop
      perform inv_sync_order_line(v_line.id, v_line.received_on, '');
    end loop;
  end if;
  return jsonb_build_object('changes', cardinality(v_changes), 'reapproval', v_reapprove, 'total', v_new)
    || case when v_open and (select status from requests where id = p_id) = 'Received' then '{"received": true}'::jsonb else '{}'::jsonb end;
end;
$$;

select public.migration_done(115, '115_undo_delivery.sql');
