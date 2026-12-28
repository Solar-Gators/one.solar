select public.migration_begin(151);

-- 151: "I already paid for it".
-- !! 151 IS A STAND-IN NUMBER: give it its real one before pushing.
--
-- Someone bought something with their own money. It's a request like any other: the same form, the same approval and budget check,
-- the same place in every total. What's different is what comes after: there's nothing to order and nothing on its way, so once it's
-- approved its status is Received straight away (that is what keeps it out of every list of things to order or receive), and the
-- Treasurer marks it when the department has paid the person back. That changes no total: it counted once, from its approval.

alter table public.requests
  add column if not exists already_paid     boolean not null default false,
  add column if not exists paid_on          date,
  add column if not exists paid_by          uuid references public.profiles(id) on delete set null,
  add column if not exists paid_by_name     text not null default '',
  add column if not exists paid_back_on     date,
  add column if not exists paid_back_amount numeric,
  add column if not exists paid_back_by     uuid references public.profiles(id) on delete set null;
comment on column public.requests.already_paid is 'Somebody bought it with their own money and is paid back (151)';
comment on column public.requests.paid_by is 'Who paid: stays the same when the request is given to someone else';
comment on column public.requests.paid_back_amount is 'What they got, less anything the shop had refunded by then';
create index if not exists requests_owed_idx on public.requests (season) where already_paid and paid_back_on is null;

/* Approved means it's done, except for paying them back. Also when a rule approves it by itself, and when it's put back. */
create or replace function public.already_paid_is_here()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.already_paid and new.status in ('Approved', 'Ordered') then new.status := 'Received'; end if;
  if new.already_paid and new.status = 'Received' and old.status is distinct from 'Received' then
    -- the day it was paid is its day in Finances, like the day an order is placed. No received date, and its items aren't ticked off as arrived:
    -- nothing was on its way, so it isn't something to receive or put away.
    insert into order_information (request_id, order_date) values (new.id, coalesce(new.paid_on, os_today())) on conflict (request_id) do nothing;
  end if;
  return new;
end;
$$;
revoke execute on function public.already_paid_is_here() from public, anon, authenticated;
drop trigger if exists already_paid_is_here on public.requests;
create trigger already_paid_is_here before update of status on public.requests for each row when (new.already_paid) execute function public.already_paid_is_here();

/* Its status in words: "To be paid back" and "Paid back" where another request says Received. */
create or replace function public.request_state(r requests)
returns text language sql immutable set search_path = public, pg_temp as $$
  select case when r.already_paid and r.status = 'Received' then case when r.paid_back_on is null then 'To be paid back' else 'Paid back' end else r.status end;
$$;
revoke execute on function public.request_state(requests) from public, anon;
grant execute on function public.request_state(requests) to authenticated;

/* What the person gets: the cost, less what the shop gave back. */
create or replace function public.request_owed(p_id uuid)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select greatest(round(request_total(p_id) + coalesce((select sum(p.amount) from refund_orders() f join finance_purchases p on p.id = f.id
    where f.request_id = p_id and p.dept_status <> 'cancelled'), 0), 2), 0);
$$;
revoke execute on function public.request_owed(uuid) from public, anon, authenticated;

/* The same, for whoever paid and for people who see Finances. null for anyone else. */
create or replace function public.owed_back(p_id uuid)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select case when r.paid_back_on is null then request_owed(r.id) else r.paid_back_amount end from requests r
  where r.id = p_id and r.already_paid and request_visible(r.id) and (r.paid_by = auth.uid() or sees_finances());
$$;
revoke execute on function public.owed_back(uuid) from public, anon;
grant execute on function public.owed_back(uuid) to authenticated;

/* The department has paid them. p_amount: what the Treasurer saw, so a cost that changed in between isn't confirmed by accident. */
create or replace function public.mark_paid_back(p_id uuid, p_on date, p_amount numeric)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r      requests;
  v_on   date := coalesce(p_on, os_today());
  v_owed numeric;
begin
  perform require_permission('finances.edit');
  select * into r from requests where id = p_id for update;
  if r.id is null then raise exception 'Request not found.'; end if;
  if not r.already_paid then raise exception 'Nobody paid for % themself, so there''s nobody to pay back.', r.request_number; end if;
  if r.status <> 'Received' then raise exception '% is "%". It can be marked paid back once it''s approved.', r.request_number, r.status; end if;
  if r.paid_back_on is not null then
    raise exception using errcode = 'OS409', message = format('%s was marked paid back already, on %s.', r.request_number, to_char(r.paid_back_on, 'FMMonth FMDD, YYYY'));
  end if;
  if v_on > os_today() then raise exception 'The day they were paid back can''t be in the future.'; end if;
  if v_on < r.paid_on then raise exception 'They paid on %. The day they were paid back can''t be before that.', to_char(r.paid_on, 'FMMonth FMDD, YYYY'); end if;
  v_owed := request_owed(p_id);
  if v_owed <= 0 then raise exception 'The shop refunded all of %, so nothing is owed for it.', r.request_number; end if;
  if p_amount is not null and round(p_amount, 2) <> v_owed then
    raise exception using errcode = 'OS409', message = format('What''s owed for %s changed to %s after you opened this. Nothing was marked. Check it and try again.', r.request_number, fmt_money(v_owed));
  end if;
  update requests set paid_back_on = v_on, paid_back_amount = v_owed, paid_back_by = auth.uid(), updated_at = now() where id = p_id;
  insert into request_events (request_id, kind, actor_id, actor_name, note) values (p_id, 'paid_back', auth.uid(), my_display_name(), fmt_money(v_owed) || ' on ' || to_char(v_on, 'FMMon FMDD, YYYY'));
  if r.paid_by is distinct from auth.uid() and is_member(r.paid_by) then
    insert into os_notices (user_id, kind, ref_id, actor_name, title, body) values (r.paid_by, 'paid_back', p_id, coalesce(my_display_name(), ''), '', '')
    on conflict (user_id, kind, ref_id) do update set created_at = now(), read_at = null, actor_name = excluded.actor_name;
  end if;
  return jsonb_build_object('amount', v_owed, 'name', r.paid_by_name, 'on', v_on);
end;
$$;
revoke execute on function public.mark_paid_back(uuid, date, numeric) from public, anon;
grant execute on function public.mark_paid_back(uuid, date, numeric) to authenticated;

create or replace function public.undo_paid_back(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r requests;
begin
  perform require_permission('finances.edit');
  select * into r from requests where id = p_id for update;
  if r.id is null then raise exception 'Request not found.'; end if;
  if r.paid_back_on is null then return; end if;   -- somebody undid it already
  update requests set paid_back_on = null, paid_back_amount = null, paid_back_by = null, updated_at = now() where id = p_id;
  delete from os_notices where kind = 'paid_back' and ref_id = p_id;
  -- taken back within minutes, it was a slip: History needs neither line. Later, it says both.
  if exists (select 1 from request_events where request_id = p_id and kind = 'paid_back' and actor_id = auth.uid() and created_at > now() - interval '10 minutes') then
    delete from request_events where id = (select max(id) from request_events where request_id = p_id and kind = 'paid_back');
  else
    insert into request_events (request_id, kind, actor_id, actor_name) values (p_id, 'paid_back_undone', auth.uid(), my_display_name());
  end if;
end;
$$;
revoke execute on function public.undo_paid_back(uuid) from public, anon;
grant execute on function public.undo_paid_back(uuid) to authenticated;

-- ---- The functions below are the current ones with a line or two for this ----------------------------
/* 106's (save_request calls it since 146), with "I already paid for it" */
create or replace function public.save_request_106(p_id uuid, p_request jsonb, p_items jsonb, p_action text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_uid       uuid := auth.uid();
  v_submit    boolean := p_action = 'submit';
  v_form      jsonb;
  v_rf        jsonb;
  v_if        jsonb;
  v_errors    text[] := '{}';
  v_existing  requests;
  v_prev_snap jsonb;
  v_changes   text[] := '{}';
  v_id        uuid;
  v_number    text;
  v_title     text := trim(coalesce(p_request ->> 'title', ''));
  v_requester text := trim(coalesce(p_request ->> 'requester', ''));
  v_subsystem text := trim(coalesce(p_request ->> 'subsystem', ''));
  v_priority  text := trim(coalesce(p_request ->> 'priority', ''));
  v_needed    text := trim(coalesce(p_request ->> 'needed_by', ''));
  v_just      text := trim(coalesce(p_request ->> 'justification', ''));
  v_needed_by date;
  v_values    jsonb;
  v_custom    record;
  v_rdata     jsonb;
  v_field     jsonb;
  v_key       text;
  v_val       text;
  v_items     jsonb := '[]';
  v_item      jsonb;
  v_n         int := 0;
  v_qty_txt   text;
  v_price_txt text;
  v_label     text;
  v_qty_bad   boolean;
  v_price_bad boolean;
  v_ship_txt  text;
  v_ship_bad  boolean;
  v_vendors   text[];
  v_season    text := current_season();
  v_paid      boolean := coalesce((p_request ->> 'already_paid')::boolean, false);   -- 151
  v_paid_on   date;
begin
  if v_uid is null then raise exception 'You must be signed in.'; end if;
  if p_action not in ('draft', 'submit') then raise exception 'action must be draft or submit'; end if;

  select value into v_form from app_settings where key = 'form';
  v_rf := coalesce(v_form -> 'requestFields', '[]');
  v_if := coalesce(v_form -> 'itemFields', '[]');
  if v_priority = '' then v_priority := coalesce(v_form ->> 'defaultPriority', ''); end if;

  -- Built-in request fields
  if v_title = '' then
    v_errors := array_append(v_errors, form_field_label(v_rf, 'title', 'Request title') || ' is required.');
  end if;
  if v_subsystem <> '' and not (v_form -> 'subsystems') ? v_subsystem then
    v_errors := array_append(v_errors, format('Unknown subsystem "%s".', v_subsystem));
  end if;
  if v_priority <> '' and not (v_form -> 'priorities') ? v_priority then
    v_errors := array_append(v_errors, format('Unknown priority "%s".', v_priority));
  end if;
  if v_paid then   -- 151: bought already, so there's no day it's needed by, but there is one it was paid on
    v_needed := '';
    v_val := trim(coalesce(p_request ->> 'paid_on', ''));
    if v_val = '' then
      if v_submit then v_errors := array_append(v_errors, 'Paid on is required.'); end if;
    elsif not is_valid_date(v_val) then v_errors := array_append(v_errors, 'Paid on must be a valid date.');
    elsif v_val::date > os_today() then v_errors := array_append(v_errors, 'Paid on can''t be in the future.');
    else v_paid_on := v_val::date;
    end if;
  end if;
  if v_needed <> '' then
    if is_valid_date(v_needed) then
      v_needed_by := v_needed::date;
    else
      v_errors := array_append(v_errors, form_field_label(v_rf, 'needed_by', 'Needed-by date') || ' must be a valid date.');
    end if;
  end if;

  if v_submit then
    v_values := jsonb_build_object('requester', v_requester, 'subsystem', v_subsystem, 'priority', v_priority,
                                   'needed_by', v_needed, 'justification', v_just);
    for v_field in select * from jsonb_array_elements(v_rf) loop
      continue when (v_field -> 'builtin') is distinct from 'true'::jsonb or v_field ->> 'key' = 'title'
                 or (v_field -> 'hidden') = 'true'::jsonb or (v_field -> 'required') is distinct from 'true'::jsonb
                 or (v_paid and v_field ->> 'key' in ('needed_by', 'priority'))
                 or not field_visible(v_field, p_request, null);
      if coalesce(v_values ->> (v_field ->> 'key'), '') = '' then
        v_errors := array_append(v_errors, (v_field ->> 'label') || ' is required.');
      end if;
    end loop;
  end if;

  -- Custom request fields
  select * into v_custom from clean_custom_fields(v_rf, p_request -> 'data', '', v_submit, p_request, null);
  v_rdata := v_custom.o_data;
  v_errors := v_errors || v_custom.o_errors;

  -- Items: drop fully blank rows, validate the rest.
  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    v_qty_txt   := regexp_replace(trim(coalesce(v_item ->> 'quantity', '')), '[$,]', '', 'g');
    v_price_txt := regexp_replace(trim(coalesce(v_item ->> 'unit_price', '')), '[$,]', '', 'g');
    v_ship_txt  := regexp_replace(trim(coalesce(v_item ->> 'shipping_cost', '')), '[$,]', '', 'g');
    continue when trim(coalesce(v_item ->> 'item_name', '')) = '' and trim(coalesce(v_item ->> 'vendor', '')) = ''
              and trim(coalesce(v_item ->> 'product_link', '')) = '' and trim(coalesce(v_item ->> 'part_number', '')) = ''
              and trim(coalesce(v_item ->> 'notes', '')) = '' and v_qty_txt = '' and v_price_txt = '' and v_ship_txt = ''
              and not exists (select 1 from jsonb_each_text(case when jsonb_typeof(v_item -> 'data') = 'object'
                                                                 then v_item -> 'data' else '{}' end) d
                              where trim(d.value) <> '');
    v_n := v_n + 1;
    v_label := 'Item ' || v_n || ': ';
    v_qty_bad := false;
    v_price_bad := false;
    v_ship_bad := false;

    if v_qty_txt <> '' and (v_qty_txt !~ '^\d*\.?\d+$' or v_qty_txt::numeric <= 0) then
      v_errors := array_append(v_errors, v_label || form_field_label(v_if, 'quantity', 'Quantity') || ' must be a positive number.');
      v_qty_txt := '';
      v_qty_bad := true;
    end if;
    if v_price_txt <> '' and v_price_txt !~ '^\d*\.?\d+$' then
      v_errors := array_append(v_errors, v_label || form_field_label(v_if, 'unit_price', 'Unit price') || ' must be a number of 0 or more.');
      v_price_txt := '';
      v_price_bad := true;
    end if;
    if v_ship_txt <> '' and v_ship_txt !~ '^\d*\.?\d+$' then
      v_errors := array_append(v_errors, v_label || form_field_label(v_if, 'shipping_cost', 'Shipping') || ' must be a number of 0 or more.');
      v_ship_txt := '';
      v_ship_bad := true;
    end if;

    if v_submit then
      -- Item name, quantity and unit price are always required; others per settings.
      foreach v_key in array array['item_name', 'vendor', 'product_link', 'part_number', 'quantity', 'unit_price', 'shipping_cost', 'notes'] loop
        select f into v_field from jsonb_array_elements(v_if) f where f ->> 'key' = v_key;
        continue when v_key not in ('item_name', 'quantity', 'unit_price')
                   and (v_field is null or (v_field -> 'required') is distinct from 'true'::jsonb or (v_field -> 'hidden') = 'true'::jsonb
                        or not field_visible(v_field, p_request, v_item));
        continue when v_paid and v_key in ('product_link', 'part_number');   -- 151: from a shop, there may be none
        -- Already reported as invalid; don't also say it's missing.
        continue when (v_key = 'quantity' and v_qty_bad) or (v_key = 'unit_price' and v_price_bad)
                   or (v_key = 'shipping_cost' and v_ship_bad);
        v_val := case v_key when 'quantity' then v_qty_txt when 'unit_price' then v_price_txt
                            when 'shipping_cost' then v_ship_txt
                            else trim(coalesce(v_item ->> v_key, '')) end;
        if v_val = '' then
          v_errors := array_append(v_errors, v_label || form_field_label(v_if, v_key, initcap(replace(v_key, '_', ' '))) || ' is required.');
        end if;
      end loop;
    end if;

    select * into v_custom from clean_custom_fields(v_if, v_item -> 'data', v_label, v_submit, p_request, v_item);
    v_errors := v_errors || v_custom.o_errors;

    v_items := v_items || jsonb_build_object(
      'item_name',    trim(coalesce(v_item ->> 'item_name', '')),
      'vendor',       trim(coalesce(v_item ->> 'vendor', '')),
      'product_link', trim(coalesce(v_item ->> 'product_link', '')),
      'part_number',  trim(coalesce(v_item ->> 'part_number', '')),
      'quantity',     nullif(v_qty_txt, ''),
      'unit_price',   nullif(v_price_txt, ''),
      'shipping_cost', nullif(v_ship_txt, ''),
      'notes',        trim(coalesce(v_item ->> 'notes', '')),
      'data',         v_custom.o_data
    );
  end loop;
  if v_submit and v_n = 0 then v_errors := array_append(v_errors, 'Add at least one item.'); end if;

  -- One vendor per request (setting form.oneVendorPerRequest, on unless set to false;
  -- skipped when the Vendor field is hidden). Compared ignoring case and spacing.
  if (v_form -> 'oneVendorPerRequest') is distinct from 'false'::jsonb
     and not exists (select 1 from jsonb_array_elements(v_if) f where f ->> 'key' = 'vendor' and (f -> 'hidden') = 'true'::jsonb) then
    select array_agg(v order by v) into v_vendors from (
      select min(i ->> 'vendor') as v
      from jsonb_array_elements(v_items) i
      where trim(i ->> 'vendor') <> ''
      group by lower(regexp_replace(trim(i ->> 'vendor'), '\s+', ' ', 'g'))
    ) d;
    if cardinality(v_vendors) > 1 then
      v_errors := array_append(v_errors, format(
        'All items in a request must come from the same %s. This one has: %s. Split them into separate requests.',
        lower(form_field_label(v_if, 'vendor', 'Vendor')), array_to_string(v_vendors, ', ')));
    end if;
  end if;

  if cardinality(v_errors) > 0 then
    raise exception using message = 'Please fix the following:', detail = array_to_string(v_errors, E'\n');
  end if;

  if p_id is null then
    insert into requests (created_by, title, requester, subsystem, priority, needed_by, justification, data, status, already_paid, paid_on, paid_by, paid_by_name)
    values (v_uid, v_title, v_requester, v_subsystem, v_priority, v_needed_by, v_just, v_rdata,
            case when v_submit then 'Submitted' else 'Draft' end, v_paid, v_paid_on, case when v_paid then v_uid end, case when v_paid then v_requester else '' end)
    returning id, request_number into v_id, v_number;
  else
    select * into v_existing from requests where id = p_id for update;
    if not found then raise exception 'Request not found.'; end if;
    if v_existing.created_by is distinct from v_uid then
      raise exception 'Only the person who created % can edit it.', v_existing.request_number;
    end if;
    if v_existing.status not in ('Draft', 'Changes Requested') then
      raise exception '% is "%" and can no longer be edited.', v_existing.request_number, v_existing.status;
    end if;
    update requests set
      title = v_title, requester = v_requester, subsystem = v_subsystem, priority = v_priority,
      needed_by = v_needed_by, justification = v_just, data = v_rdata,
      already_paid = v_paid, paid_on = v_paid_on, paid_by = case when v_paid then v_uid end, paid_by_name = case when v_paid then v_requester else '' end,
      status = case when v_submit then 'Submitted' else 'Draft' end,
      updated_at = now()
    where id = p_id;
    delete from request_items where request_id = p_id;
    v_id := p_id;
    v_number := v_existing.request_number;
    -- 106: started in an earlier season and submitted now: it's this season's request, with this season's number and budget
    if v_submit and v_season <> '' and coalesce(v_existing.season, '') <> v_season then
      v_number := next_request_number();
      update requests set season = v_season, request_number = v_number,
             former_numbers = array_append(former_numbers, v_existing.request_number) where id = p_id;
    end if;
  end if;

  insert into request_items (request_id, position, item_name, vendor, product_link, part_number, quantity, unit_price, shipping_cost, notes, data)
  select v_id, (e.ord - 1)::int, e.item ->> 'item_name', e.item ->> 'vendor', e.item ->> 'product_link',
         e.item ->> 'part_number', (e.item ->> 'quantity')::numeric, (e.item ->> 'unit_price')::numeric,
         (e.item ->> 'shipping_cost')::numeric, e.item ->> 'notes', e.item -> 'data'
  from jsonb_array_elements(v_items) with ordinality as e(item, ord);

  if v_submit then
    -- History: first submission, or a resubmission with what changed since the
    -- reviewer last saw it (compared with the snapshot taken at that submission).
    select snapshot into v_prev_snap from request_events
    where request_id = v_id and kind in ('submitted', 'resubmitted') order by id desc limit 1;
    if v_prev_snap is not null then
      v_changes := describe_request_changes(v_prev_snap, request_snapshot(v_id), v_form);
    end if;
    if p_id is not null and v_number <> v_existing.request_number then
      v_changes := array_append(v_changes, format('Was %s in %s', v_existing.request_number, coalesce(nullif(v_existing.season, ''), 'an earlier season')));
    end if;
    insert into request_events (request_id, kind, actor_id, actor_name, changes, snapshot)
    values (v_id, case when v_prev_snap is null then 'submitted' else 'resubmitted' end,
            v_uid, my_display_name(), v_changes, request_snapshot(v_id));
    perform on_request_submitted(v_id);
  end if;

  return v_number;
end;
$function$;

/* What the approver saw, with who is paying */
create or replace function public.request_snapshot(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'request', jsonb_build_object('title', r.title, 'requester', r.requester, 'subsystem', r.subsystem, 'priority', r.priority,
                                  'needed_by', r.needed_by, 'justification', r.justification, 'data', r.data, 'already_paid', r.already_paid, 'paid_on', r.paid_on),
    'items', coalesce((select jsonb_agg(jsonb_build_object(
                'item_name', i.item_name, 'vendor', i.vendor, 'product_link', i.product_link, 'part_number', i.part_number,
                'quantity', i.quantity, 'unit_price', i.unit_price, 'shipping_cost', i.shipping_cost, 'notes', i.notes, 'data', i.data)
              order by i.position) from request_items i where i.request_id = r.id), '[]'))
  from requests r where r.id = p_id;
$function$;

/* What changed since, with who is paying */
create or replace function public.describe_request_changes(p_old jsonb, p_new jsonb, p_form jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_out   text[] := '{}';
  v_field jsonb;
  v_key   text;
  v_a     text;
  v_b     text;
  v_i     int;
  v_na    int := jsonb_array_length(coalesce(p_old -> 'items', '[]'));
  v_nb    int := jsonb_array_length(coalesce(p_new -> 'items', '[]'));
  v_show  constant text := '(blank)';
begin
  if coalesce(p_old -> 'request' ->> 'already_paid', 'false') <> coalesce(p_new -> 'request' ->> 'already_paid', 'false') then
    v_out := array_append(v_out, case when p_new -> 'request' ->> 'already_paid' = 'true' then 'Now paid for already: to be paid back' else 'Now for the team to order: not paid for yet' end);
  elsif p_old -> 'request' ->> 'paid_on' is distinct from p_new -> 'request' ->> 'paid_on' then
    v_out := array_append(v_out, format('Paid on: %s → %s', coalesce(p_old -> 'request' ->> 'paid_on', v_show), coalesce(p_new -> 'request' ->> 'paid_on', v_show)));
  end if;
  for v_field in select * from jsonb_array_elements(coalesce(p_form -> 'requestFields', '[]')) loop
    continue when v_field ->> 'type' = 'section';
    v_key := v_field ->> 'key';
    v_a := form_value(p_old -> 'request', v_key);
    v_b := form_value(p_new -> 'request', v_key);
    if v_a is distinct from v_b then
      v_out := array_append(v_out, format('%s: %s → %s', coalesce(v_field ->> 'label', v_key),
        left(coalesce(nullif(v_a, ''), v_show), 60), left(coalesce(nullif(v_b, ''), v_show), 60)));
    end if;
  end loop;

  if v_na <> v_nb then
    v_out := array_append(v_out, format('Items: %s → %s', v_na, v_nb));
  end if;
  for v_i in 0 .. least(v_na, v_nb) - 1 loop
    for v_field in select * from jsonb_array_elements(coalesce(p_form -> 'itemFields', '[]')) loop
      v_key := v_field ->> 'key';
      v_a := form_value(p_old -> 'items' -> v_i, v_key);
      v_b := form_value(p_new -> 'items' -> v_i, v_key);
      -- Numbers compare by value (5 = 5.00) and show without trailing zeros.
      if v_a ~ '^-?\d*\.?\d+$' and v_b ~ '^-?\d*\.?\d+$' and v_a::numeric = v_b::numeric then continue; end if;
      if v_a ~ '^-?\d*\.?\d+$' then v_a := trim_scale(v_a::numeric)::text; end if;
      if v_b ~ '^-?\d*\.?\d+$' then v_b := trim_scale(v_b::numeric)::text; end if;
      if v_a is distinct from v_b then
        v_out := array_append(v_out, format('Item %s %s: %s → %s', v_i + 1, coalesce(v_field ->> 'label', v_key),
          left(coalesce(nullif(v_a, ''), v_show), 60), left(coalesce(nullif(v_b, ''), v_show), 60)));
      end if;
    end loop;
  end loop;

  if cardinality(v_out) > 15 then
    v_out := v_out[1:14] || format('…and %s more changes', cardinality(v_out) - 14);
  end if;
  return v_out;
end;
$function$;

/* One that was paid for already can be cancelled until it's paid back */
create or replace function public.cancel_request(p_id uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_req    requests;
  v_reason text := trim(coalesce(p_reason, ''));
begin
  perform require_permission('request.order');
  select * into v_req from requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if v_req.already_paid and v_req.paid_back_on is not null then
    raise exception '% was paid back already. Undo that first, on Finances.', v_req.request_number;
  end if;
  if v_req.status not in ('Approved', 'Ordered') and not (v_req.already_paid and v_req.status = 'Received') then
    raise exception '% is "%", not Approved or Ordered.', v_req.request_number, v_req.status;
  end if;
  if v_reason = '' then
    raise exception 'Say why it''s cancelled, so % knows.', coalesce(nullif(v_req.requester, ''), 'the requester');
  end if;
  -- The History entry first: the "Cancelled" message (queued by the status trigger) quotes it.
  insert into request_events (request_id, kind, actor_id, actor_name, note)
  values (p_id, 'cancelled', auth.uid(), my_display_name(), v_reason);
  update requests set status = 'Cancelled', updated_at = now() where id = p_id;
end;
$function$;

/* Back to what it was: to be paid back */
create or replace function public.restore_request(p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_req requests;
  v_to  text;
begin
  perform require_permission('request.order');
  select * into v_req from requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if v_req.status <> 'Cancelled' then
    raise exception '% is "%", not Cancelled.', v_req.request_number, v_req.status;
  end if;
  -- Back to Ordered if it had been ordered, else to Approved (To order).
  v_to := case when v_req.already_paid then 'Paid' when exists (select 1 from order_information where request_id = p_id) then 'Ordered' else 'Approved' end;
  insert into request_events (request_id, kind, actor_id, actor_name, note)
  values (p_id, 'restored', auth.uid(), my_display_name(), v_to);
  perform set_config('sg.quiet_status', 'on', true);
  update requests set status = case when v_to = 'Paid' then 'Received' else v_to end, updated_at = now() where id = p_id;
  perform set_config('sg.quiet_status', '', true);
  -- A "Cancelled" message that hasn't gone out yet no longer applies.
  update notification_outbox set status = 'cancelled', error = 'The request was restored before this was sent.'
  where request_id = p_id and event = 'cancelled' and status = 'pending';
  return v_to;
end;
$function$;

/* Nothing to undo when it was never ordered */
create or replace function public.undo_received(p_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_req requests;
  v_n   int;
begin
  select * into v_req from requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if not has_permission('request.order') and v_req.created_by is distinct from auth.uid() then
    raise exception 'Only the Treasurer or the person who requested it can undo this.';
  end if;
  if v_req.already_paid then
    raise exception '% was paid for before it was asked for, so it was never on its way.', v_req.request_number;
  end if;
  if v_req.status <> 'Received' then
    raise exception '% is "%", not Received.', v_req.request_number, v_req.status;
  end if;

  update request_items set arrived_on = null, arrived_by = null, arrived_note = '', arrived_with_request = false
  where request_id = p_id and arrived_with_request;
  get diagnostics v_n = row_count;
  update order_information set received_date = null, received_notes = '', received_by = null where request_id = p_id;

  perform set_config('sg.quiet_status', 'on', true);   -- no "ordered" / "now Ordered" messages for an undo
  update requests set status = 'Ordered', updated_at = now() where id = p_id;
  perform set_config('sg.quiet_status', '', true);
  insert into request_events (request_id, kind, actor_id, actor_name, note)
  values (p_id, 'unreceived', auth.uid(), my_display_name(),
          case when v_n = 0 then '' else format('%s item%s back to not arrived', v_n, case when v_n = 1 then '' else 's' end) end);
  return v_n;
end;
$function$;

/* The cost someone was paid back for stays */
create or replace function public.update_item_costs(p_request_id uuid, p_items jsonb, p_reason text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_req   requests;
  v_item  jsonb;
  v_row   request_items;
  v_txt   text;
  v_new   numeric;
  v_n     int := 0;
  v_who   text := my_display_name();
  v_why   text := trim(coalesce(p_reason, ''));
  v_before numeric := request_total(p_request_id);
  v_problem text;
begin
  perform require_permission('request.order');
  select * into v_req from requests where id = p_request_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if v_req.status not in ('Approved', 'Ordered', 'Received') then
    raise exception '% is "%". Costs can be adjusted once a request is approved.', v_req.request_number, v_req.status;
  end if;

  if v_req.paid_back_on is not null then
    raise exception '% was paid back already, so its cost stays. Undo the paid back first, on Finances.', v_req.request_number;
  end if;

  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    select * into v_row from request_items where id = (v_item ->> 'id')::uuid and request_id = p_request_id for update;
    if not found then raise exception 'That item is not on %.', v_req.request_number; end if;

    if v_item ? 'unit_price' then
      v_txt := regexp_replace(trim(coalesce(v_item ->> 'unit_price', '')), '[$,]', '', 'g');
      if v_txt !~ '^\d*\.?\d+$' then
        raise exception '%: unit price must be a number of 0 or more.', v_row.item_name;
      end if;
      v_new := v_txt::numeric;
      if v_new is distinct from v_row.unit_price then
        insert into cost_changes (request_id, item_id, item_name, field, old_value, new_value, reason, changed_by, changed_by_name)
        values (p_request_id, v_row.id, v_row.item_name, 'unit_price', v_row.unit_price, v_new, v_why, auth.uid(), v_who);
        update request_items set unit_price = v_new where id = v_row.id;
        v_n := v_n + 1;
      end if;
    end if;

    if v_item ? 'shipping_cost' then
      v_txt := regexp_replace(trim(coalesce(v_item ->> 'shipping_cost', '')), '[$,]', '', 'g');
      if v_txt <> '' and v_txt !~ '^\d*\.?\d+$' then
        raise exception '%: shipping must be a number of 0 or more.', v_row.item_name;
      end if;
      v_new := nullif(v_txt, '')::numeric;
      if v_new is distinct from v_row.shipping_cost then
        insert into cost_changes (request_id, item_id, item_name, field, old_value, new_value, reason, changed_by, changed_by_name)
        values (p_request_id, v_row.id, v_row.item_name, 'shipping_cost', v_row.shipping_cost, v_new, v_why, auth.uid(), v_who);
        update request_items set shipping_cost = v_new where id = v_row.id;
        v_n := v_n + 1;
      end if;
    end if;
  end loop;

  -- 096: raising the cost past a budget that blocks needs a reason, like approving over budget does.
  if v_why = '' and request_total(p_request_id) > v_before then
    v_problem := budget_problem(p_request_id);
    if v_problem is not null then
      raise exception '% Say why under Reason to save it anyway.', replace(v_problem, 'Approving this would put', 'This would put');
    end if;
  end if;

  if v_n > 0 then update requests set updated_at = now() where id = p_request_id; end if;
  return v_n;
end;
$function$;

/* No "ready to order" and no "has arrived" for what was paid for already */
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
  if new.already_paid and new.status = 'Received' then   -- 151: approved; nothing to order, and it's here already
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
    when 'Cancelled' then perform enqueue_notification('cancelled', new.id, array[new.created_by]);
    else null;
  end case;
  return new;
end;
$function$;

/* No "has arrived" for what was paid for already */
create or replace function public.os_notice_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_event text := case new.status when 'Rejected' then 'rejected' when 'Cancelled' then 'cancelled' when 'Received' then 'received' end;
  v_body  text;
begin
  if new.already_paid and new.status = 'Received' then v_event := null; end if;   -- 151: it didn't arrive, it was approved (or put back)
  if v_event is null then   -- put back
    delete from os_notices where kind = 'order' and ref_id = new.id and (read_at is null or user_id = auth.uid());
    update os_notices set title = 'Back', body = '', actor_name = coalesce(my_display_name(), ''), created_at = now(), read_at = null
    where kind = 'order' and ref_id = new.id;
    return null;
  end if;
  v_body := case new.status
    when 'Rejected' then (select comment from approvals where request_id = new.id and decision = 'reject' order by created_at desc limit 1)
    when 'Cancelled' then (select note from request_events where request_id = new.id and kind = 'cancelled' order by id desc limit 1)
    else (select received_notes from order_information where request_id = new.id) end;
  insert into os_notices (user_id, kind, ref_id, actor_name, title, body)
  select u, 'order', new.id, coalesce(my_display_name(), ''), new.status, left(os_plain_text(coalesce(v_body, '')), 300) from (
    select p.id as u from (
      select new.created_by as id, v_event as ev
      union all
      select user_id, 'request_update' from request_watchers where request_id = new.id and user_id is distinct from new.created_by) t
    join profiles p on p.id = t.id
    where (p.notify_events -> t.ev -> 'inbox') is distinct from 'false'::jsonb
    union
    select o.id from (
      select distinct coalesce(i.owner_id, j.lead_id) as id, i.project_id
      from pm_refs f join pm_items i on i.id = f.item_id join pm_projects j on j.id = i.project_id
      where new.status <> 'Received' and f.kind = 'order' and f.ref_id = new.id
        and i.archived_at is null and i.category <> 'done' and j.archived_at is null) o
    where 'view' = any(pmx_caps_for(o.project_id, o.id))
      and (select notify -> 'dependency' -> 'inapp' from pm_prefs where user_id = o.id) is distinct from 'false'::jsonb) x
  where u is distinct from auth.uid() and is_member(u)
  on conflict (user_id, kind, ref_id) do update
    set created_at = now(), read_at = null, actor_name = excluded.actor_name, title = excluded.title, body = excluded.body;
  return null;
end;
$function$;

/* To people who watch it: "is now To be paid back" */
create or replace function public.enqueue_notification(p_event text, p_request_id uuid, p_recipients uuid[])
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
      values (p_event, p_request_id, v_person.id, v_person.email, 'email', v_payload || jsonb_build_object('recipient_name', v_person.full_name));
    end if;
    if (v_ev -> 'teams') = 'true'::jsonb and v_person.notify_teams
       and (v_person.notify_events -> p_event -> 'teams') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, request_id, recipient_id, email, channel, payload)
      values (p_event, p_request_id, v_person.id, v_person.email, 'teams', v_payload || jsonb_build_object('recipient_name', v_person.full_name));
    end if;
  end loop;
end;
$function$;

/* The same words */
create or replace function public.notification_outdated(p_event text, p_request uuid, p_payload jsonb)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  r        requests;
  e        ev_events;
  v_id     text;
  v_said   text := p_payload ->> 'what';
begin
  if p_request is not null then
    select * into r from requests where id = p_request;
    if not found then return 'The request was deleted.'; end if;
    if (case p_event
      when 'submitted' then r.status <> 'Submitted'
      when 'approved' then r.status not in ('Approved', 'Ordered', 'Received')
      when 'ready_to_order' then r.status <> 'Approved'
      when 'changes_requested' then r.status <> 'Changes Requested'
      when 'rejected' then r.status <> 'Rejected'
      when 'cancelled' then r.status <> 'Cancelled'
      when 'ordered' then r.status not in ('Ordered', 'Received')
      when 'received' then r.status <> 'Received'
      when 'request_update' then request_state(r) is distinct from p_payload ->> 'status'
      else false end)
    then return format('%s is now "%s".', r.request_number, r.status); end if;
  elsif p_event = 'event_invite' then
    v_id := substring(p_payload ->> 'app_path' from '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}');
    if v_id is null then return ''; end if;
    select * into e from ev_events where id = v_id::uuid;
    if not found then return 'The event was deleted.'; end if;
    if e.starts_at < now() then return 'The event has already started.'; end if;
    if v_said like 'Cancelled: %' and e.cancelled_at is null then return 'The event is back on.'; end if;
    if v_said not like 'Cancelled: %' and e.cancelled_at is not null then return 'The event was cancelled.'; end if;
  end if;
  return '';
end;
$function$;

/* Beside other records */
create or replace function public.orders_link_describe(p_ids uuid[])
 RETURNS SETOF os_link_row
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select r.id, r.request_number, r.title, request_state(r),
         case r.status when 'Received' then 'green' when 'Ordered' then 'blue' when 'Cancelled' then 'gray' when 'Rejected' then 'red' else 'amber' end,
         case r.status when 'Received' then null
           when 'Cancelled' then (select nullif(concat_ws(': ', nullif(e.actor_name, ''), nullif(e.note, '')), '') from request_events e
                                  where e.request_id = r.id and e.kind = 'cancelled' order by e.id desc limit 1)
           when 'Rejected' then (select nullif(concat_ws(': ', nullif(a.approver, ''), nullif(a.comment, '')), '') from approvals a
                                 where a.request_id = r.id and a.decision = 'reject' order by a.created_at desc limit 1)
           else 'not here yet' end,
         'orders/#/requests/' || r.request_number
  from requests r where auth.uid() is not null and r.id = any(p_ids) and request_visible(r.id);
$function$;

/* What a season keeps when it ends */
create or replace function public.season_finances(p_season text, p_budgets jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select jsonb_build_object(
    'budgets', p_budgets - 'rev',
    'ledger', coalesce((select value from app_settings where key = 'ledger'), '{}'),
    'stages', coalesce((select value -> 'stages' from app_settings where key = 'sponsors'), '[]'),
    'notes', coalesce((select notes from finance_seasons where season = p_season), ''),
    'requests', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'request_number', r.request_number, 'title', r.title, 'requester', r.requester, 'subsystem', r.subsystem, 'status', r.status,
        'already_paid', r.already_paid, 'paid_on', r.paid_on, 'paid_by_name', r.paid_by_name, 'paid_back_on', r.paid_back_on, 'paid_back_amount', r.paid_back_amount,
        'season', r.season, 'created_at', r.created_at, 'total', i.total, 'vendors', i.vendors,
        'data', jsonb_build_object(coalesce(nullif(p_budgets ->> 'field', ''), 'budget_line'), coalesce(form_value(to_jsonb(r), p_budgets ->> 'field'), '')),
        'order', (select jsonb_build_object('department_order_number', o.department_order_number, 'order_date', o.order_date) from order_information o where o.request_id = r.id limit 1),
        'latest_approval', (select jsonb_build_object('created_at', a.created_at) from approvals a where a.request_id = r.id order by a.created_at desc limit 1)) order by r.created_at, r.id), '[]')
      from requests r cross join lateral (
        select coalesce(sum(round(coalesce(x.quantity, 0) * coalesce(x.unit_price, 0), 2) + coalesce(x.shipping_cost, 0)), 0) as total,
               coalesce(jsonb_agg(distinct x.vendor) filter (where coalesce(x.vendor, '') <> ''), '[]') as vendors
        from request_items x where x.request_id = r.id) i
      where r.season = p_season and r.status in ('Approved', 'Ordered', 'Received', 'Cancelled')),
    'purchases', (select coalesce(jsonb_agg(to_jsonb(p) || jsonb_build_object('org_name', coalesce(s.name, d.name, '')) order by p.created_at, p.id), '[]')
      from finance_purchases p left join org_subsystems s on s.id = p.subsystem_id left join org_divisions d on d.id = p.division_id
      where case when p.request_id is null then p.season = p_season else exists (select 1 from requests r where r.id = p.request_id and r.season = p_season) end),
    'funds', (select coalesce(jsonb_agg(to_jsonb(f) order by f.position, f.id), '[]') from finance_funds f where f.season = p_season),
    'payments', (select coalesce(jsonb_agg(to_jsonb(y) order by y.received_on, y.created_at), '[]') from finance_payments y join finance_funds f on f.id = y.fund_id where f.season = p_season),
    'cards', season_cards(p_season));
$function$;

/* People's AIs: what was paid for already is said to be, so it's never taken for something to order */
create or replace function public.ai_read(p_tool text, a jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_may jsonb := ai_need(p_tool);
  v_off jsonb := v_may -> 'apps_off';
  me    uuid := auth.uid();
  q     text := lower(btrim(coalesce(a ->> 'q', '')));
  v     jsonb;
  v_id  uuid;
  w     text[] := ai_words(a ->> 'q');
  s0    jsonb := case when a ->> 'subsystem' is not null then ai_org(a ->> 'subsystem') when p_tool = 'subsystem_overview' then ai_org(a ->> 'name') end;
  subs  uuid[] := case when s0 is not null then array(select jsonb_array_elements_text(s0 -> 'subs')::uuid) end;
  today date := os_day(now());
  v_season text := (select value ->> 'season' from app_settings where key = 'general');
begin
  if a ? 'q' and w = '{}' then raise exception 'Say what to look for.'; end if;
  if p_tool in ('get_item', 'get_order') then
    if jsonb_array_length(coalesce(nullif(a -> 'ids', 'null'), '[]')) > 0 then
      return jsonb_build_object(case p_tool when 'get_item' then 'items' else 'orders' end, (select jsonb_agg(ai_read(p_tool, jsonb_build_object('id', x)) order by o) from jsonb_array_elements_text(a -> 'ids') with ordinality j(x, o)));
    elsif btrim(coalesce(a ->> 'id', '')) = '' then raise exception '"id" is missing.'; end if;
  end if;

  if p_tool = 'whoami' then
    return (select jsonb_build_object('name', p.full_name, 'email', p.email, 'level', v_may ->> 'level', 'apps_left_out', v_off, 'today', os_day(now()),
        'roles', (select coalesce(jsonb_agg(r.label order by r.sort), '[]') from profile_roles x join roles r on r.key = x.role where x.user_id = me),
        'subsystems', (select coalesce(jsonb_agg(concat_ws(' / ', d.name, s.name) order by o.main desc), '[]') from person_org o join org_divisions d on d.id = o.division_id left join org_subsystems s on s.id = o.subsystem_id where o.user_id = me))
      from profiles p where p.id = me);

  elsif p_tool = 'subsystem_overview' then
    v := subsystem_around(subs, 8);
    v := v - array(select case x when 'projects' then 'work' when 'inventory' then 'parts' when 'events' then 'dates' when 'finances' then 'budget' else x end from jsonb_array_elements_text(v_off) x);
    return jsonb_build_object('name', s0 ->> 'name', 'today', today, 'left_out', v_off) || v
      || case when v_off ? 'vault' then '{}' else jsonb_build_object('vault_projects', (select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'name', n.name, 'subsystem', b.name) order by b.name, n.name), '[]')
           from vault_nodes n join org_subsystems b on b.id = n.subsystem_id where n.parent_id is null and n.archived_at is null and n.subsystem_id = any(subs))) end;

  elsif p_tool = 'spending' then
    return ai_spending(a, s0, coalesce(nullif(a ->> 'season', ''), v_season), sees_finances() and not (v_off ? 'finances'));

  elsif p_tool = 'search' then
    v := search_everything(q, 20);
    -- an order by what's in it, and names that have the words apart ("M5 bolts" finds "Bolt, M5x20")
    if cardinality(w) > 1 or w[1] <> q then
      v := v || (select coalesce(jsonb_agg(r), '[]') from (select 'person' as kind, p.id::text as id, p.full_name as title from profiles p where is_member(p.id) and ai_has(p.full_name, w) order by 3 limit 20) r)
        || (select coalesce(jsonb_agg(r), '[]') from (select 'project' as kind, key as id, name as title, key as sub from pm_projects where ai_has(name, w) order by 3 limit 20) r)
        || (select coalesce(jsonb_agg(r), '[]') from (select 'item' as kind, key as id, key || ' · ' || title as title, category as sub from pm_items where ai_has(title, w) order by category = 'done', updated_at desc limit 20) r)
        || (select coalesce(jsonb_agg(r), '[]') from (select 'event' as kind, id::text as id, title, os_day(starts_at)::text as sub from ev_events where kind = 'event' and ai_has(title || ' ' || coalesce(location, ''), w) order by starts_at desc limit 20) r)
        || (select coalesce(jsonb_agg(r), '[]') from (select 'sponsor' as kind, id::text as id, name as title from sponsor_cards where ai_has(name, w) order by name limit 20) r)
        || (select coalesce(jsonb_agg(r), '[]') from (select 'request' as kind, request_number as id, request_number || ' · ' || title as title, request_state(o) as sub from requests o where ai_has(title, w) order by created_at desc limit 20) r);
      if inv_can_view() then
        v := v || (select coalesce(jsonb_agg(r), '[]') from (select 'part' as kind, id::text as id, name as title, sku as sub from inventory_items where status <> 'archived' and ai_has(concat_ws(' ', name, sku, mpn), w) order by name limit 20) r);
      end if;
    end if;
    v := v || (select coalesce(jsonb_agg(r), '[]') from (select distinct on (o.created_at, o.id) 'request' as kind, o.request_number as id, o.request_number || ' · ' || coalesce(nullif(o.title, ''), 'Untitled request') as title, o.status || ' · has: ' || left(x.item_name, 80) as sub
      from requests o join request_items x on x.request_id = o.id where ai_has(concat_ws(' ', x.item_name, x.part_number, x.vendor), w) order by o.created_at desc, o.id, x.position limit 20) r);
    if not (v_off ? 'vault') then
      v := v || (select coalesce(jsonb_agg(r), '[]') from (select 'vault_' || n.kind as kind, n.id::text as id, n.name as title, s.name as sub
        from vault_nodes n join org_subsystems s on s.id = n.subsystem_id
        where n.archived_at is null and ai_has(n.name, w) order by n.name limit 20) r);
    end if;
    if not (v_off ? 'evals') then
      v := v || (select coalesce(jsonb_agg(r), '[]') from (select 'eval' as kind, e.id::text as id, concat_ws(' · ', nullif(e.member_name, ''), coalesce(t.name, e.kind)) as title, concat_ws(' · ', nullif(e.semester, ''), e.status) as sub
        from evals e left join eval_types t on t.id = e.type_id
        where ai_has(e.member_name, w) or ai_has(t.name, w) order by e.updated_at desc limit 20) r);
    end if;
    select jsonb_agg(x order by o) into v from (
      select x, o, case when x ->> 'kind' in ('project', 'item') then 'projects' when x ->> 'kind' in ('event', 'schedule', 'poll') then 'events' when x ->> 'kind' = 'request' then 'orders'
        when x ->> 'kind' = 'person' then 'people' when x ->> 'kind' = 'part' then 'inventory' when x ->> 'kind' = 'sponsor' then 'sponsors' when x ->> 'kind' = 'eval' then 'evals'
        when x ->> 'kind' like 'vault_%' then 'vault' end as app
      from (select distinct on (e ->> 'kind', e ->> 'id') e, n from jsonb_array_elements(v) with ordinality i(e, n) order by e ->> 'kind', e ->> 'id', n) j(x, o)) z
    where app is not null and not (v_off ? app) and (a ->> 'app' is null or app = a ->> 'app');
    return ai_rows('results', v);

  elsif p_tool = 'my_work' then
    v := my_today();
    return jsonb_build_object('season', v -> 'season', 'today', today)
      || case when v_off ? 'events' then '{}' else jsonb_build_object('coming', (select coalesce(jsonb_agg(x - 'href'), '[]') from jsonb_array_elements(v -> 'coming') x)) end
      || case when v_off ? 'orders' then '{}' else jsonb_build_object('orders', v -> 'requests') end
      || case when v_off ? 'projects' then '{}' else ai_rows('items', (select jsonb_agg(r) from (
           select i.key, i.title, s.name as state, i.priority, i.due_date as due, i.blocked, p.name as space
           from pm_items i join pm_statuses s on s.id = i.status_id join pm_projects p on p.id = i.project_id
           where i.owner_id = me and i.category <> 'done' and i.archived_at is null order by i.due_date nulls last, i.key limit 51) r)) end;

  elsif p_tool = 'list_items' then
    if a ->> 'space' is not null then v_id := ai_space(a ->> 'space'); end if;
    if btrim(coalesce(a ->> 'assignee', '')) <> '' and lower(btrim(a ->> 'assignee')) <> 'nobody' then me := ai_person(a ->> 'assignee'); end if;
    return ai_page('items', (select jsonb_agg(r) from (
      select i.key, i.title, s.name as state, i.priority, i.due_date as due, i.blocked, o.full_name as assignee, p.name as space, count(*) over () as "of"
      from pm_items i join pm_statuses s on s.id = i.status_id join pm_projects p on p.id = i.project_id left join profiles o on o.id = i.owner_id
      where i.archived_at is null and p.archived_at is null and (v_id is null or i.project_id = v_id)
        and ((a -> 'mine' is distinct from 'true'::jsonb and btrim(coalesce(a ->> 'assignee', '')) = '') or (i.owner_id = me and lower(btrim(coalesce(a ->> 'assignee', ''))) <> 'nobody') or (lower(btrim(a ->> 'assignee')) = 'nobody' and i.owner_id is null))
        and (subs is null or coalesce(i.subsystem_id, p.subsystem_id) = any(subs) or (coalesce(i.subsystem_id, p.subsystem_id) is null and p.division_id = (s0 ->> 'division')::uuid))
        and (a ->> 'late' is null or (a ->> 'late')::boolean = coalesce(i.due_date < today and i.category <> 'done', false))
        and (a ->> 'blocked' is null or (a ->> 'blocked')::boolean = i.blocked)
        and (nullif(a ->> 'due_before', '') is null or i.due_date < (a ->> 'due_before')::date)
        and (nullif(a ->> 'changed_since', '') is null or os_day(i.updated_at) >= (a ->> 'changed_since')::date)
        and case when a ->> 'state' is null then i.category <> 'done' else lower(btrim(a ->> 'state')) in (i.category, lower(s.name)) end
      order by i.due_date nulls last, i.key limit 51) r));

  elsif p_tool = 'get_item' then
    v_id := ai_item(a ->> 'id');
    return (select jsonb_build_object('id', i.id, 'key', i.key, 'title', i.title, 'description', left(i.description, 8000), 'state', s.name, 'space', p.name, 'type', t.name,
        'priority', i.priority, 'assignee', o.full_name, 'start', i.start_date, 'due', i.due_date, 'blocked', i.blocked, 'blocked_reason', i.blocked_reason,
        'labels', i.labels, 'archived', i.archived_at is not null, 'updated', i.updated_at,
        'can_move_to', (select coalesce(jsonb_agg(distinct z.name), '[]') from pm_transitions x join pm_statuses z on z.id = x.to_status where x.workflow_id = t.workflow_id and (x.from_status = i.status_id or x.from_status is null) and x.to_status <> i.status_id and not ai_gated_move(i.id, i.status_id, x.to_status)),
        'checklist', (select coalesce(jsonb_agg(jsonb_build_object('text', c.text, 'done', c.done) order by c.sort), '[]') from (select * from pm_checklist c where c.item_id = i.id order by c.sort limit 50) c),
        'comments', (select coalesce(jsonb_agg(jsonb_build_object('by', w.full_name, 'at', c.created_at, 'text', left(c.body, 2000)) order by c.created_at), '[]')
          from (select * from pm_comments c where c.item_id = i.id and c.deleted_at is null order by c.created_at desc limit 20) c left join profiles w on w.id = c.author_id))
      from pm_items i join pm_statuses s on s.id = i.status_id join pm_projects p on p.id = i.project_id join pm_types t on t.id = i.type_id left join profiles o on o.id = i.owner_id where i.id = v_id);

  elsif p_tool in ('vault_list', 'vault_find') then
    v_id := (a ->> 'parent')::uuid;
    if v_id is not null and not exists (select 1 from vault_nodes where id = v_id and kind <> 'file' and archived_at is null) then raise exception 'That isn''t a folder in the Vault.'; end if;
    return ai_rows('entries', (
      with recursive live as (   -- something in a removed folder is removed too
        select n.*, n.name as place from vault_nodes n where n.parent_id is null and n.archived_at is null
        union all select n.*, l.place || ' / ' || n.name from vault_nodes n join live l on n.parent_id = l.id where n.archived_at is null)
      select jsonb_agg(r) from (
        select n.id, n.kind, n.name, s.name as subsystem, n.place, nullif(n.link, '') as link, nullif(n.path, '') as path, nullif(n.number, '') as number, nullif(n.rev, '') as rev, nullif(n.state, '') as state
        from live n join org_subsystems s on s.id = n.subsystem_id
        where case when p_tool = 'vault_list' then n.parent_id is not distinct from v_id
          else ai_has(concat_ws(' ', n.name, n.number, n.path), w) end
        order by s.name, n.sort, n.name limit 51) r));

  elsif p_tool = 'list_events' then
    return ai_rows('events', (select jsonb_agg(r) from (
      select e.id, e.title, e.starts_at, e.ends_at, e.location, left(e.notes, 500) as notes, e.cancelled_at is not null as cancelled,
        (select x.answer from ev_rsvps x where x.event_id = e.id and x.user_id = me) as my_answer
      from ev_events e where e.kind = 'event' and coalesce(e.ends_at, e.starts_at + interval '2 hours') > now() order by e.starts_at limit 51) r));

  elsif p_tool = 'list_orders' then
    return ai_page('orders', (select jsonb_agg(r) from (
      select o.request_number as number, left(o.title, 120) as title, request_state(o) as status, nullif(o.already_paid, false) as already_paid_by_a_member, o.requester, o.subsystem, nullif(ai_order_line(o), '') as category, o.priority, o.needed_by, o.season, os_day(o.created_at) as asked,
        (select round(coalesce(sum(order_line_total(quantity, unit_price) + coalesce(shipping_cost, 0)), 0), 2) from request_items x where x.request_id = o.id) as total, count(*) over () as "of"
      from requests o where (a ->> 'state' is null or o.status = a ->> 'state')
        and (subs is null or ai_order_in(o, s0)) and (a ->> 'category' is null or lower(btrim(ai_order_line(o))) = lower(btrim(a ->> 'category')))
        and (a ->> 'season' is null or a ->> 'season' = 'all' or o.season = a ->> 'season') and (a ->> 'requester' is null or ai_has(o.requester, ai_words(a ->> 'requester')))
        and (nullif(a ->> 'from', '') is null or os_day(o.created_at) >= (a ->> 'from')::date) and (nullif(a ->> 'to', '') is null or os_day(o.created_at) <= (a ->> 'to')::date)
        and (a ->> 'vendor' is null or exists (select 1 from request_items x where x.request_id = o.id and ai_same_vendor(x.vendor, a ->> 'vendor')))
        and (a ->> 'q' is null or ai_has(o.title, w) or exists (select 1 from request_items x where x.request_id = o.id and ai_has(concat_ws(' ', x.item_name, x.part_number, x.vendor), w)))
        and (a -> 'not_arrived' is distinct from 'true'::jsonb or (o.status = 'Ordered' and (exists (select 1 from request_items x where x.request_id = o.id and x.arrived_on is null) or not exists (select 1 from request_items x where x.request_id = o.id))))
      order by o.created_at desc limit 51) r));

  elsif p_tool = 'get_order' then
    v_id := ai_order(a ->> 'id');
    return (select jsonb_build_object('id', o.id, 'number', o.request_number, 'title', o.title, 'status', request_state(o), 'requester', o.requester, 'subsystem', o.subsystem, 'priority', o.priority,
        'needed_by', o.needed_by, 'justification', left(o.justification, 4000), 'season', o.season, 'created', o.created_at,
        'total', (select coalesce(sum(order_line_total(quantity, unit_price) + coalesce(shipping_cost, 0)), 0) from request_items x where x.request_id = o.id),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('name', x.item_name, 'vendor', x.vendor, 'part_number', x.part_number, 'link', ai_link(x.product_link), 'quantity', x.quantity, 'unit_price', x.unit_price, 'shipping', x.shipping_cost, 'arrived_on', x.arrived_on) order by x.position), '[]')
          from (select * from request_items x where x.request_id = o.id order by x.position limit 50) x),
        'decisions', (select coalesce(jsonb_agg(jsonb_build_object('by', x.approver, 'decision', x.decision, 'comment', left(x.comment, 1000), 'at', x.created_at) order by x.created_at), '[]') from approvals x where x.request_id = o.id),
        'ordered', (select jsonb_build_object('on', x.order_date, 'order_number', x.department_order_number, 'received', x.received_date) from order_information x where x.request_id = o.id and not o.already_paid),
        'already_paid', case when o.already_paid then jsonb_build_object('note', 'A member paid for this themself. There is nothing to order or receive.', 'by', o.paid_by_name, 'on', o.paid_on, 'paid_back_on', o.paid_back_on) end,
        'comments', (select coalesce(jsonb_agg(jsonb_build_object('by', x.author_name, 'at', x.created_at, 'text', left(x.body, 2000)) order by x.created_at), '[]')
          from (select * from os_comments x where x.kind = 'request' and x.ref_id = o.id and x.deleted_at is null order by x.created_at desc limit 20) x))
      from requests o where o.id = v_id);

  elsif p_tool = 'budget_summary' then
    v := budget_use(null);   -- refuses anyone who can't see Finances
    return jsonb_build_object('season', (select value ->> 'season' from app_settings where key = 'general'), 'budgets', (select coalesce(jsonb_agg(b || jsonb_build_object('used', round((b ->> 'used')::numeric, 2), 'pending', round((b ->> 'pending')::numeric, 2), 'parent', (select value -> 'budgets' -> 'parents' ->> (b ->> 'value') from app_settings where key = 'workflow_open')) order by o), '[]') from jsonb_array_elements(v) with ordinality y(b, o)),
      'funding', ai_funding(v_season, not (v_off ? 'sponsors')))
      || case when v_off ? 'sponsors' then jsonb_build_object('left_out', 'What sponsors gave: the team left Sponsors out for AIs.') else '{}' end;

  elsif p_tool = 'inventory_find' then
    if not inv_can_view() then raise exception 'This person can''t see the inventory.'; end if;
    return ai_rows('parts', (select jsonb_agg(r) from (
      select i.id, i.sku, i.name, i.manufacturer, i.mpn, i.unit, i.status, i.unit_cost, left(i.description, 300) as description,
        (select coalesce(sum(s.qty), 0) from inventory_stock s where s.item_id = i.id and s.status = 'available') as available,
        (select coalesce(jsonb_agg(jsonb_build_object('where', x.name, 'qty', x.qty, 'status', x.status)), '[]') from (select l.name, s.status, sum(s.qty) as qty from inventory_stock s join inventory_locations l on l.id = s.location_id
          where s.item_id = i.id and s.qty <> 0 group by 1, 2 order by 3 desc limit 10) x) as places
      from inventory_items i where i.status <> 'archived' and ai_has(concat_ws(' ', i.name, i.sku, i.mpn, i.manufacturer), w)
      order by i.name limit 51) r));

  elsif p_tool = 'people_find' then
    if s0 is null and a ->> 'q' is null and a ->> 'role' is null then raise exception 'Say a name, a subsystem or a role.'; end if;
    return ai_rows('people', (select jsonb_agg(r) from (
      select p.full_name as name, p.email,
        (select jsonb_agg(x.label order by x.sort) from profile_roles y join roles x on x.key = y.role where y.user_id = p.id) as roles,
        (select jsonb_agg(concat_ws(' / ', d.name, s.name) order by o.main desc) from person_org o join org_divisions d on d.id = o.division_id left join org_subsystems s on s.id = o.subsystem_id where o.user_id = p.id) as subsystems,
        (select jsonb_agg(coalesce(b.name, d.name) order by coalesce(b.name, d.name)) from person_org o join org_divisions d on d.id = o.division_id left join org_subsystems b on b.id = o.subsystem_id where o.user_id = p.id and o.leads) as leads
      from profiles p where is_member(p.id) and (a ->> 'q' is null or ai_has(concat_ws(' ', p.full_name, p.email), w))
        and (s0 is null or exists (select 1 from person_org o where o.user_id = p.id and (o.subsystem_id = any(subs) or (o.subsystem_id is null and o.division_id = (s0 ->> 'division')::uuid))))
        and (a ->> 'role' is null or exists (select 1 from profile_roles y join roles x on x.key = y.role where y.user_id = p.id and ai_has(x.label, ai_words(a ->> 'role'))))
      order by p.full_name limit 51) r));

  elsif p_tool = 'team_files_find' then
    return ai_rows('files', (select jsonb_agg(r) from (
      select f.name, f.folder_path as folder, f.link, f.modified_at as changed from sharepoint_files f
      where not f.is_folder and f.last_change not in ('deleted', 'gone') and ai_has(f.name, w)
      order by f.modified_at desc nulls last limit 51) r));
  end if;
  raise exception 'There is no such tool.';
end;
$function$;

-- ---- History knows two more things that can happen ------------------------------------------------------
alter table public.request_events drop constraint if exists request_events_kind_check;
alter table public.request_events add constraint request_events_kind_check
  check (kind in ('submitted', 'resubmitted', 'withdrawn', 'ordered', 'received', 'edited', 'cancelled', 'restored',
                  'arrived', 'unreceived', 'items_edited', 'linked', 'inventory', 'budget_line', 'moved', 'imported', 'paid_back', 'paid_back_undone'));

-- ---- The line in the Inbox: "You were paid back $42.50" ----------------------------------------------
alter table public.os_notices drop constraint if exists os_notices_kind_check;
alter table public.os_notices add constraint os_notices_kind_check
  check (kind in ('eval_shared', 'event_cancelled', 'role', 'order', 'sponsor_lead', 'joined', 'wiring', 'paid_back'));

do $$ begin
  if to_regprocedure('public.my_notice_updates_150()') is null then alter function public.my_notice_updates() rename to my_notice_updates_150; end if;
end $$;
create or replace function public.my_notice_updates()
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select my_notice_updates_150() || coalesce((select jsonb_agg(jsonb_build_object('id', 's' || s.id, 'app', 'orders', 'kind', 'paid_back',
      'title', 'You were paid back $' || to_char(r.paid_back_amount, 'FM999,999,990.00'), 'note', r.request_number || ' · ' || r.title || ', on ' || to_char(r.paid_back_on, 'FMMon FMDD, YYYY'),
      'href', 'orders/#/requests/' || r.request_number, 'at', s.created_at, 'unread', s.read_at is null))
    from (select * from os_notices where user_id = auth.uid() and kind = 'paid_back' order by read_at is null desc, created_at desc limit 50) s
    join requests r on r.id = s.ref_id and r.paid_back_on is not null), '[]');
$$;
revoke execute on function public.my_notice_updates() from public, anon;
grant execute on function public.my_notice_updates() to authenticated;

select public.migration_done(151, '151_already_paid.sql');
