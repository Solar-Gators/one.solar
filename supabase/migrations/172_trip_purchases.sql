select public.migration_begin(172);

-- What people buy at a competition: "I bought something".
--
-- While the Treasurer has a trip open, anyone on the team can say what they bought. It is a request that was paid for already (149), so
-- every total, the ledger, "Owed to people" and the season's download count it like any other, once. What's different:
--   * no approval until the amount the Treasurer set for the trip is used up. After that it waits, in the approval queue that's there.
--   * only whoever bought it, people who see Finances and people who can approve it see it: it says what somebody else spent.
--   * a photo is enough to start with. Until the amount is filled in it's a draft, and in no total.
--   * it can be fixed or taken away by whoever bought it until they're paid back.
--   * paid with the team's card (team_card), it counts, but nobody is owed for it.

create table if not exists public.finance_trips (
  id         uuid primary key default gen_random_uuid(),
  season     text not null default public.current_season(),
  name       text not null check (btrim(name) <> '' and length(name) <= 80),
  starts_on  date not null,
  ends_on    date not null,
  category   text not null check (btrim(category) <> ''),
  kinds      jsonb not null default '[]' check (jsonb_typeof(kinds) = 'array'),
  free_limit numeric not null default 0 check (free_limit >= 0),
  closed_at  timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);
comment on table public.finance_trips is 'A competition or another trip on which people buy things themselves. Its purchases are requests with this trip_id';
comment on column public.finance_trips.category is 'The budget category its purchases count toward, unless their kind says another';
comment on column public.finance_trips.kinds is '[{name, line}]: what people pick from, and the budget category each counts toward';
comment on column public.finance_trips.free_limit is 'Purchases need no approval until together they come to this';
alter table public.finance_trips enable row level security;
revoke all on public.finance_trips from public, anon, authenticated;
grant select on public.finance_trips to authenticated;
drop policy if exists "finances readers" on public.finance_trips;
create policy "finances readers" on public.finance_trips for select to authenticated using ((select sees_finances()));

alter table public.requests
  add column if not exists trip_id   uuid references public.finance_trips(id) on delete set null,
  add column if not exists trip_kind text not null default '',
  add column if not exists team_card boolean not null default false;
comment on column public.requests.trip_id is 'Bought on this trip (finance_trips): only the buyer, people who see Finances and approvers see it';
comment on column public.requests.team_card is 'Paid with the team''s card: it counts, and nobody is owed for it';
create index if not exists requests_trip_idx on public.requests (trip_id) where trip_id is not null;

-- ---- Who sees one -------------------------------------------------------------------------------------------------------
drop policy if exists "signed-in read" on public.requests;
create policy "signed-in read" on public.requests for select to authenticated using (
  (select is_member()) and case when trip_id is null
    then status <> 'Draft' or created_by = (select auth.uid()) or (select has_permission('request.review')) or (select has_permission('request.order'))
    else created_by = (select auth.uid()) or paid_by = (select auth.uid()) or (select sees_finances()) or (select has_permission('request.review')) end);

/* The same rule for functions that read past the policy. */
create or replace function public.request_visible(p_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select is_member() and exists (
    select 1 from requests r where r.id = p_id
      and case when r.trip_id is null
        then r.status <> 'Draft' or r.created_by = auth.uid() or has_permission('request.review') or has_permission('request.order')
        else r.created_by = auth.uid() or r.paid_by = auth.uid() or sees_finances() or has_permission('request.review') end);
$$;

-- ---- Who approves one: everyone who approves requests, and the Treasurer ------------------------------------------------
create or replace function public.trip_approvers()
returns uuid[] language sql stable security definer set search_path = public, pg_temp
as $$
  select case when cardinality(x.ids) > 0 then x.ids else approval_fallback() end
  from (select array(select unnest(users_with_permission('request.review')) union select unnest(users_with_permission('finances.edit'))) as ids) x;
$$;
revoke execute on function public.trip_approvers() from public, anon, authenticated;

create or replace function public.plan_approvers(p_plan jsonb)
returns uuid[]
language sql stable security definer set search_path = public, pg_temp
as $$
  select case when p_plan ->> 'type' = 'trip' then trip_approvers() when (s.now ->> 'anyone')::boolean then approval_fallback()
    else array(select jsonb_array_elements_text(s.now -> 'people')::uuid) end
  from (select approval_standing(null, p_plan) as now) s;
$$;

create or replace function public.requests_waiting()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  me       text := auth.uid()::text;
  fallback uuid[] := approval_fallback();
  trips    uuid[] := trip_approvers();
begin
  if me is null or not is_member() then return '{}'; end if;
  return (select coalesce(jsonb_object_agg(r.id, s.now || jsonb_build_object(
    'can', case when (s.now ->> 'anyone')::boolean then to_jsonb(w.ids) else '[]' end,
    'mine', case when (s.now ->> 'anyone')::boolean then auth.uid() = any(w.ids)
           when jsonb_array_length(s.now -> 'missing') > 0 then s.now -> 'missing' ? me
           else s.now -> 'people' ? me end)), '{}')
    from requests r cross join lateral (select approval_standing(r.id, r.approval_plan) as now) s
      cross join lateral (select case when r.trip_id is null then fallback else trips end as ids) w
    where r.status = 'Submitted' and (r.trip_id is null or request_visible(r.id)));
end;
$$;

-- ---- Paid with the team's card --------------------------------------------------------------------------------------------
create or replace function public.request_state(r requests)
returns text language sql immutable set search_path = public, pg_temp as $$
  select case when r.already_paid and r.status = 'Received' then
    case when r.team_card then 'Paid with the team card' when r.paid_back_on is null then 'To be paid back' else 'Paid back' end else r.status end;
$$;

create or replace function public.request_owed(p_id uuid)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select case when (select team_card from requests where id = p_id) then 0 else
    greatest(round(request_total(p_id) + coalesce((select sum(p.amount) from refund_orders() f join finance_purchases p on p.id = f.id
    where f.request_id = p_id and p.dept_status <> 'cancelled'), 0), 2), 0) end;
$$;

-- ---- Copies of the versions in use, with the lines about trips added -------------------------------------------------------
/* 117's, and for a trip also the Treasurer may decide. */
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

  perform 1 from finance_trips where id = (select trip_id from requests where id = p_id) for update;   -- the trip first, then the request: everywhere the same order
  select * into v_req from requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if v_req.status <> 'Submitted' then
    raise exception '% is "%", not Submitted.', v_req.request_number, v_req.status;
  end if;

  v_plan := coalesce(v_req.approval_plan, jsonb_build_object('type', 'any', 'submitted_at', v_req.updated_at));
  v_now := approval_standing(p_id, v_plan);   -- 117: only people still on the team count
  if not (v_now ->> 'anyone')::boolean then
    if not (v_now -> 'people' ? auth.uid()::text or has_permission('workflow.edit')) then
      raise exception 'Only % can review %.',
        (select string_agg(coalesce(nullif(full_name, ''), email), ', ') from profiles where v_now -> 'people' ? id::text), v_req.request_number;
    end if;
  elsif not (auth.uid() = any(case when v_req.trip_id is null then approval_fallback() else trip_approvers() end) or (v_plan ->> 'type' = 'people' and has_permission('workflow.edit'))) then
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

/* 149's. Not for the team's card, and what was bought on a trip needs its receipt first. */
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
  if r.team_card then raise exception '% was paid with the team card, so there''s nobody to pay back.', r.request_number; end if;
  if r.trip_id is not null and r.status = 'Received' and not has_receipt(r.id) then raise exception '% has no receipt yet. Add it first, then mark it paid back.', r.request_number; end if;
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

/* 143's. What somebody bought on a trip isn't told to others who type the same part. */
create or replace function public.request_hints(p_items jsonb, p_vendor text, p_request uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_lines  jsonb;
  v_vendor jsonb;
  v_key    text := inv_norm(left(p_vendor, 300));
  v_shelf  boolean := inv_can_view();
begin
  if auth.uid() is null or not is_member() then
    raise exception 'Only people on the team can use this.' using errcode = '42501';
  end if;

  with typed as materialized (
    select x.n, x.vendor, x.pk, x.nk, case when count(*) over (partition by x.lk) = 1 then x.lk else '' end lk   -- one link on several items is a cart, not a product
    from (
      select (o - 1)::int n, inv_norm(left(i ->> 'vendor', 300)) vendor, request_part_key(i ->> 'part', i ->> 'vendor') pk,
             request_name_key(i ->> 'name') nk, request_link_key(i ->> 'link') lk
      from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]' end) with ordinality t(i, o)
      where o <= 500) x
  ), wanted as materialized (   -- 1 is the surest
    select n, 1 how, pk k, vendor, pk from typed where pk <> ''
    union all select n, 2, lk, vendor, pk from typed where lk <> ''
    union all select n, 3, nk, vendor, pk from typed where nk <> ''
  ),

  -- ---- other requests: still open, or ordered lately and not here yet ----
  open_lines as materialized (
    select r.id request_id, r.request_number, r.title, r.status, oi.order_date, r.created_at, ri.id, ri.product_link, inv_norm(ri.vendor) vendor,
           request_part_key(ri.part_number, ri.vendor) pk, request_name_key(ri.item_name) nk, request_link_key(ri.product_link) lk
    from requests r
    join request_items ri on ri.request_id = r.id
    left join order_information oi on oi.request_id = r.id
    where r.trip_id is null and r.status in ('Submitted', 'Changes Requested', 'Approved', 'Ordered')
      and r.id is distinct from p_request
      and ri.arrived_on is null
      and case when r.status = 'Ordered' then oi.order_date > os_today() - 90 else r.created_at > now() - interval '180 days' end
  ), in_requests as (
    select distinct on (w.n, l.request_id) w.n, l.request_id, l.request_number, l.title, l.status, l.order_date, l.created_at
    from wanted w
    join (select 1 how, pk k, o.* from open_lines o where pk <> ''
          union all select 2, lk, o.* from open_lines o where lk <> ''
          union all select 3, nk, o.* from open_lines o where nk <> '') l on l.how = w.how and l.k = w.k
    -- the same vendor's two different part numbers are two different parts, whatever their name or page
    where not (l.pk <> '' and w.pk <> '' and l.pk <> w.pk and l.vendor = w.vendor)
      and (w.how <> 2 or not exists (select 1 from open_lines s where s.request_id = l.request_id and s.id <> l.id and s.lk = w.k))
  ), requests_said as (
    select n, jsonb_agg(jsonb_build_object('number', request_number, 'title', title, 'status', status, 'ordered', order_date)
                        order by at) filter (where at <= 2) list, greatest(count(*) - 2, 0) more
    from (select *, row_number() over (partition by n order by (status = 'Ordered') desc, (status = 'Approved') desc, order_date desc nulls last, created_at desc) at from in_requests) q
    group by n
  ),

  -- ---- the shelf ----
  catalog as materialized (
    select i.id item_id, 1 how, request_part_key(i.mpn, '') k, '' vendor from inventory_items i where v_shelf and i.status <> 'archived' and i.mpn <> ''
    union all select i.id, 3, request_name_key(i.name), '' from inventory_items i where v_shelf and i.status <> 'archived'
    union all select sp.item_id, x.how, x.k, inv_norm(sp.supplier)
      from inventory_supplier_parts sp join inventory_items i on i.id = sp.item_id and i.status <> 'archived'
      cross join lateral (values (1, request_part_key(sp.supplier_pn, sp.supplier)), (2, request_link_key(sp.url))) x(how, k)
      where v_shelf and (sp.supplier_pn <> '' or sp.url <> '')
    -- an earlier order's line that someone received into this item
    union all select ol.item_id, 1, request_part_key(ri.part_number, ri.vendor), inv_norm(ri.vendor)
      from inventory_order_links ol join inventory_items i on i.id = ol.item_id and i.status <> 'archived'
      join request_items ri on ri.id = ol.request_item_id
      where v_shelf and ri.part_number <> ''
  ), on_shelf as (
    select w.n, c.item_id, min(w.how) how
    from wanted w join catalog c on c.how = w.how and c.k = w.k
    where w.how = 1 or w.pk = ''
       or not exists (select 1 from catalog o where o.item_id = c.item_id and o.how = 1 and o.k <> '' and o.vendor = w.vendor)
       or exists (select 1 from catalog o where o.item_id = c.item_id and o.how = 1 and o.k = w.pk)
    group by w.n, c.item_id
  ), counted as (
    select m.item_id, i.name, i.unit, t.qty, t.place, t.places, t.changed, inv_last_counted(i.id) counted,
           coalesce((select sum(greatest(0, f.qty - pmx_part_used(f.item_id, f.ref_id))) from pm_refs f join pm_items pi on pi.id = f.item_id and pi.archived_at is null and pi.category <> 'done'
                     join pm_projects p on p.id = pi.project_id and p.archived_at is null
                     where f.kind = 'inventory' and f.qty is not null and f.ref_id = i.id), 0) reserved
    from (select distinct item_id from on_shelf) m
    join inventory_items i on i.id = m.item_id
    cross join lateral (
      select sum(b.qty) qty, count(*) places, max(b.changed) changed, (array_agg(b.name order by b.qty desc, b.name))[1] place
      from (select lo.name, sum(s.qty) qty, max(s.updated_at) changed
            from inventory_stock s join inventory_locations lo on lo.id = s.location_id left join inventory_lots l on l.id = s.lot_id
            where s.item_id = i.id and s.status = 'available' and s.qty > 0 and (s.lot_id is null or inv_lot_problem(l) is null)
            group by lo.id, lo.name) b) t
    where t.qty > 0
  ), shelf_said as (
    select distinct on (m.n) m.n, jsonb_build_object('id', c.item_id, 'name', c.name, 'unit', c.unit, 'qty', c.qty, 'reserved', c.reserved,
             'place', c.place, 'places', c.places, 'counted', c.counted, 'changed', c.changed) shelf
    from on_shelf m join counted c using (item_id)
    order by m.n, m.how, c.qty desc, c.item_id
  )
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('n', t.n, 'shelf', s.shelf, 'requests', q.list, 'more', q.more)) order by t.n), '[]')
  into v_lines
  from typed t left join shelf_said s using (n) left join requests_said q using (n)
  where s.n is not null or q.n is not null;

  -- ---- the vendor's usual time: the middle one of its last 20 received orders, from 3 on ----
  if v_key <> '' then
    select case when count(*) >= 3 then jsonb_build_object('days', round(percentile_cont(0.5) within group (order by days))::int, 'orders', count(*)) end
    into v_vendor
    from (select oi.received_date - oi.order_date days
          from requests r join order_information oi on oi.request_id = r.id
          where r.status = 'Received' and oi.received_date >= oi.order_date
            and exists (select 1 from request_items ri where ri.request_id = r.id and inv_norm(ri.vendor) = v_key)
          order by oi.order_date desc, r.id limit 20) d;
  end if;
  return jsonb_build_object('lines', v_lines, 'vendor', v_vendor);
end;
$$;

/* 149's, with the team's card and the trip. */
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
        'already_paid', r.already_paid, 'team_card', r.team_card, 'trip_id', r.trip_id, 'paid_on', r.paid_on, 'paid_by_name', r.paid_by_name, 'paid_back_on', r.paid_back_on, 'paid_back_amount', r.paid_back_amount,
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

/* 146's. What was bought on a trip has its own form. */
create or replace function public.save_request(p_id uuid, p_request jsonb, p_items jsonb, p_action text)
returns text language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_form jsonb := (select value from app_settings where key = 'form');
  v_was  text := trim(coalesce(p_request ->> 'subsystem', ''));
  v_now  text := v_form -> 'renamedSubsystems' ->> v_was;
begin
  if v_now is not null and not (v_form -> 'subsystems') ? v_was and (v_form -> 'subsystems') ? v_now then
    p_request := p_request || jsonb_build_object('subsystem', v_now);
    -- the budget line starts as the subsystem's name: the same, when the line was renamed with it
    if os_name_key(p_request #>> '{data,budget_line}') = os_name_key(v_was)
       and not exists (select 1 from budget_category_names() where os_name_key(name) = os_name_key(v_was)) then
      p_request := jsonb_set(p_request, '{data,budget_line}', to_jsonb(v_now));
    end if;
  end if;
  if exists (select 1 from requests where id = p_id and trip_id is not null) then raise exception 'This was bought on a trip. Change it under "I bought something".'; end if;
  return save_request_106(p_id, p_request, p_items, p_action);
end;
$$;

/* 117's. A photo without an amount says so. */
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
                  when trip_id is not null then request_number || ' · it isn''t counted until you say how much it was'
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
    -- 117: only the ones this person can decide now, by the same rule as the approval page.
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
             case when i.due_date < today then 'Workbench · overdue since ' || to_char(i.due_date, 'Mon FMDD')
                  when i.due_date = today then 'Workbench · due today'
                  else 'Workbench · due ' || to_char(i.due_date, 'Dy Mon FMDD') end as note,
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

-- ---- The Treasurer's side: opening, changing and closing a trip -------------------------------------------------------------
/* What a trip's purchases come to so far, without p_except: only what counts (approved, or within the amount). */
create or replace function public.trip_used(p_trip uuid, p_except uuid default null)
returns numeric language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(sum(request_total(r.id)), 0) from requests r where r.trip_id = p_trip and r.status = 'Received' and r.id is distinct from p_except;
$$;
revoke execute on function public.trip_used(uuid, uuid) from public, anon, authenticated;

/* It counts from now on without anybody's yes. The trip's row is locked by whoever calls this. Nothing happens to one that was deleted or decided a moment ago. */
create or replace function public.trip_let_through(p_request uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform 1 from requests where id = p_request and status in ('Draft', 'Submitted') for update;
  if not found then return; end if;
  insert into approvals (request_id, approver_id, approver, decision, comment)
  values (p_request, null, 'Automatic', 'approve', 'No approval was needed for this one.');
  update requests set status = 'Received', updated_at = now() where id = p_request;
end;
$$;
revoke execute on function public.trip_let_through(uuid) from public, anon, authenticated;

/* Did a person approve it or send it back before, or does it have to be one (own money after all, trip_write)? From then on it's for a person to decide, not for the amount. */
create or replace function public.trip_seen_by_person(p_request uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from approvals where request_id = p_request and (approver_id is not null or approver <> 'Automatic'))
    or exists (select 1 from requests where id = p_request and approval_plan ? 'person');
$$;
revoke execute on function public.trip_seen_by_person(uuid) from public, anon, authenticated;

/* It waits for a yes. p_person: from now on only a person's will do. */
create or replace function public.trip_ask(p_request uuid, p_person boolean default false)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_quiet text := coalesce(current_setting('sg.quiet_status', true), '');
begin
  perform set_config('sg.quiet_status', 'on', true);
  update requests set status = 'Submitted', approval_plan = jsonb_build_object('type', 'trip', 'submitted_at', now())
    || case when p_person or approval_plan ? 'person' then '{"person": true}' else '{}'::jsonb end, updated_at = now() where id = p_request;
  perform set_config('sg.quiet_status', v_quiet, true);
end;
$$;
revoke execute on function public.trip_ask(uuid, boolean) from public, anon, authenticated;

/* p: name, starts_on, ends_on, category, kinds [{name, line}], free_limit; seen: updated_at as the page had it. A higher amount lets waiting ones through, oldest first. */
create or replace function public.save_trip(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  t         finance_trips;
  v_name    text := left(btrim(coalesce(p ->> 'name', '')), 80);
  v_cat     text := btrim(coalesce(p ->> 'category', ''));
  v_kinds   jsonb;
  v_limit   text := regexp_replace(btrim(coalesce(p ->> 'free_limit', '')), '[$,]', '', 'g');
  v_from    text := coalesce(p ->> 'starts_on', '');
  v_to      text := coalesce(p ->> 'ends_on', '');
  r         record;
begin
  perform require_permission('finances.edit');
  if v_name = '' then raise exception 'Give the trip a name.'; end if;
  if not is_valid_date(v_from) or not is_valid_date(v_to) then raise exception 'Say when the trip starts and ends.'; end if;
  if v_to::date < v_from::date then raise exception 'The trip can''t end before it starts.'; end if;
  if v_cat = '' then raise exception 'Pick the budget category it counts toward.'; end if;
  if v_limit !~ '^\d+(\.\d+)?$|^\.\d+$' then raise exception 'Say up to what amount nobody has to approve. 0 means every purchase waits.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'line', coalesce(nullif(x.line, ''), v_cat)) order by x.ord), '[]') into v_kinds
  from (select distinct on (lower(btrim(k ->> 'name'))) left(btrim(k ->> 'name'), 40) as name, btrim(coalesce(k ->> 'line', '')) as line, ord
        from jsonb_array_elements(case when jsonb_typeof(p -> 'kinds') = 'array' then p -> 'kinds' else '[]' end) with ordinality q(k, ord)
        where btrim(coalesce(k ->> 'name', '')) <> '' order by lower(btrim(k ->> 'name')), ord) x;
  if p_id is null then
    insert into finance_trips (name, starts_on, ends_on, category, kinds, free_limit, created_by)
    values (v_name, v_from::date, v_to::date, v_cat, v_kinds, round(v_limit::numeric, 2), auth.uid()) returning * into t;
    return t.id;
  end if;
  select * into t from finance_trips where id = p_id for update;
  if t.id is null then raise exception 'That trip no longer exists.'; end if;
  if p ->> 'seen' is not null and (p ->> 'seen')::timestamptz <> t.updated_at then
    raise exception using errcode = 'OS409', message = 'Somebody else changed this trip after you opened it. Nothing was saved. Check it and try again.';
  end if;
  update finance_trips set name = v_name, starts_on = v_from::date, ends_on = v_to::date, category = v_cat, kinds = v_kinds,
    free_limit = round(v_limit::numeric, 2), updated_at = now() where id = p_id;
  if round(v_limit::numeric, 2) > t.free_limit then
    for r in select id from requests where trip_id = p_id and status = 'Submitted' and not trip_seen_by_person(id) order by created_at, id for update loop
      if trip_used(p_id) + request_total(r.id) <= round(v_limit::numeric, 2) then perform trip_let_through(r.id); end if;
    end loop;
  end if;
  return p_id;
end;
$$;
revoke execute on function public.save_trip(uuid, jsonb) from public, anon;
grant execute on function public.save_trip(uuid, jsonb) to authenticated;

/* Closed: nobody can add to it. What's in it can still be finished, approved and paid back. */
create or replace function public.close_trip(p_id uuid, p_closed boolean)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform require_permission('finances.edit');
  update finance_trips set closed_at = case when p_closed then coalesce(closed_at, now()) end, updated_at = now() where id = p_id;
  if not found then raise exception 'That trip no longer exists.'; end if;
end;
$$;
revoke execute on function public.close_trip(uuid, boolean) from public, anon;
grant execute on function public.close_trip(uuid, boolean) to authenticated;

/* A trip opened by mistake. Not with anything in it. */
create or replace function public.delete_trip(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform require_permission('finances.edit');
  perform 1 from finance_trips where id = p_id for update;
  if exists (select 1 from requests where trip_id = p_id) then raise exception 'People already added purchases to this trip. Close it instead.'; end if;
  delete from finance_trips where id = p_id;
end;
$$;
revoke execute on function public.delete_trip(uuid) from public, anon;
grant execute on function public.delete_trip(uuid) to authenticated;

/* A budget category that's renamed or combined keeps its trips. */
create or replace function public.trips_follow_rename()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update finance_trips t set
    category = case when lower(btrim(t.category)) = lower(btrim(new.from_name)) then new.to_name else t.category end,
    kinds = (select coalesce(jsonb_agg(case when lower(btrim(k ->> 'line')) = lower(btrim(new.from_name)) then k || jsonb_build_object('line', new.to_name) else k end order by o), '[]')
             from jsonb_array_elements(t.kinds) with ordinality q(k, o))
  where t.season = new.season and btrim(coalesce(new.to_name, '')) <> '';
  return null;
end;
$$;
revoke execute on function public.trips_follow_rename() from public, anon, authenticated;
drop trigger if exists trips_follow_rename on public.category_renames;
create trigger trips_follow_rename after insert on public.category_renames for each row execute function public.trips_follow_rename();

-- ---- Everyone's side: "I bought something" ------------------------------------------------------------------------------------
/* The trips that are open now, for anyone on the team: their name, days and kinds. No amounts. */
create or replace function public.trips_open()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'starts_on', t.starts_on, 'ends_on', t.ends_on,
      'kinds', (select coalesce(jsonb_agg(k ->> 'name' order by o), '[]') from jsonb_array_elements(t.kinds) with ordinality q(k, o))) order by t.starts_on, t.created_at), '[]')
  from finance_trips t where is_member() and t.closed_at is null and t.season = current_season();
$$;
revoke execute on function public.trips_open() from public, anon;
grant execute on function public.trips_open() to authenticated;

/* What I bought on this season's trips, newest first; and from earlier ones what isn't finished: no amount, no answer, no receipt, or still owed. */
create or replace function public.trip_mine()
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'number', r.request_number, 'trip_id', r.trip_id, 'trip', t.name, 'closed', t.closed_at is not null,
      'kinds', (select coalesce(jsonb_agg(k ->> 'name' order by o), '[]') from jsonb_array_elements(t.kinds) with ordinality q(k, o)),
      'what', i.item_name, 'amount', i.unit_price, 'shop', i.vendor, 'kind', r.trip_kind, 'paid_on', r.paid_on, 'team_card', r.team_card, 'status', r.status,
      'receipt', has_receipt(r.id), 'owed', case when r.status = 'Received' and r.paid_back_on is null then request_owed(r.id) end,
      'paid_back_on', r.paid_back_on, 'paid_back_amount', r.paid_back_amount, 'created_at', r.created_at, 'updated_at', r.updated_at,
      'said', case when r.status in ('Changes Requested', 'Rejected') then (select a.comment from approvals a where a.request_id = r.id and a.decision <> 'approve' order by a.created_at desc limit 1)
                   when r.status = 'Cancelled' then (select e.note from request_events e where e.request_id = r.id and e.kind = 'cancelled' order by e.id desc limit 1) end)
    order by r.created_at desc, r.id), '[]')
  from requests r join finance_trips t on t.id = r.trip_id left join lateral (select * from request_items x where x.request_id = r.id order by x.position limit 1) i on true
  where is_member() and r.created_by = auth.uid()
    and (r.season = current_season() or r.status in ('Draft', 'Submitted', 'Changes Requested')
      or (r.status = 'Received' and r.paid_back_on is null and (request_owed(r.id) > 0 or not has_receipt(r.id))))
    and not (r.status = 'Cancelled' and exists (select 1 from request_events e where e.request_id = r.id and e.kind = 'cancelled' and e.actor_id = r.created_by));
$$;
revoke execute on function public.trip_mine() from public, anon;
grant execute on function public.trip_mine() to authenticated;

/* Saves what p says and decides what happens to it: a draft without an amount; counted while the trip's amount lasts; else it waits. */
create or replace function public.trip_write(p_id uuid, p jsonb, p_new boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r        requests;
  t        finance_trips;
  i        request_items;
  v_what   text := left(btrim(coalesce(p ->> 'what', '')), 200);
  v_shop   text := left(btrim(coalesce(p ->> 'shop', '')), 120);
  v_kind   text := btrim(coalesce(p ->> 'kind', ''));
  v_txt    text := regexp_replace(btrim(coalesce(p ->> 'amount', '')), '[$,]', '', 'g');
  v_amount numeric;
  v_on     date := os_today();
  v_card   boolean := coalesce((p ->> 'team_card')::boolean, false);
  v_field  text := coalesce(nullif((select value #>> '{budgets,field}' from app_settings where key = 'workflow'), ''), 'budget_line');
  v_line   text;
  v_next   text;
  v_was    numeric;
  v_diff   text[] := '{}';
  v_same   boolean;
  v_quiet  text := coalesce(current_setting('sg.quiet_status', true), '');
begin
  select trip_id into r.trip_id from requests where id = p_id;
  select * into t from finance_trips where id = r.trip_id for update;   -- one at a time per trip, so two at the same moment can't both use what's left
  select * into r from requests where id = p_id for update;
  if r.paid_back_on is not null then raise exception 'You were paid back for this one already, so it can''t be changed. Ask the Treasurer.'; end if;
  if v_txt <> '' then
    if v_txt !~ '^\d*\.?\d+$' or v_txt::numeric <= 0 then raise exception 'The amount must be a number above 0.'; end if;
    v_amount := round(v_txt::numeric, 2);
    if v_what = '' then raise exception 'Say what it was.'; end if;
  elsif r.status <> 'Draft' then raise exception 'Say how much it was.';
  end if;
  if coalesce(p ->> 'paid_on', '') <> '' then
    if not is_valid_date(p ->> 'paid_on') then raise exception 'The day it was bought must be a valid date.'; end if;
    v_on := (p ->> 'paid_on')::date;
    if v_on > os_today() then raise exception 'The day it was bought can''t be in the future.'; end if;
  end if;
  if v_kind <> '' and v_kind is distinct from r.trip_kind and not exists (select 1 from jsonb_array_elements(t.kinds) k where k ->> 'name' = v_kind) then
    raise exception '"%" isn''t one of this trip''s kinds any more. Pick another.', v_kind;
  end if;
  -- the same kind: the category stays, also one the Treasurer chose for it since
  v_line := coalesce(case when not p_new and v_kind = r.trip_kind then nullif(r.data ->> v_field, '') end,
    (select nullif(k ->> 'line', '') from jsonb_array_elements(t.kinds) k where k ->> 'name' = v_kind), t.category);

  select * into i from request_items where request_id = p_id order by position limit 1;
  v_was := i.unit_price;
  if not p_new then
    if v_was is distinct from v_amount then v_diff := v_diff || format('Amount: %s → %s', coalesce(fmt_money(v_was), 'not filled in'), coalesce(fmt_money(v_amount), 'not filled in')); end if;
    if i.item_name is distinct from v_what then v_diff := v_diff || format('What it was: %s → %s', coalesce(nullif(i.item_name, ''), 'not filled in'), coalesce(nullif(v_what, ''), 'not filled in')); end if;
    if r.trip_kind <> v_kind then v_diff := v_diff || format('Kind: %s → %s', coalesce(nullif(r.trip_kind, ''), 'none'), coalesce(nullif(v_kind, ''), 'none')); end if;
    if coalesce(i.vendor, '') <> v_shop then v_diff := v_diff || format('Shop: %s → %s', coalesce(nullif(i.vendor, ''), 'not filled in'), coalesce(nullif(v_shop, ''), 'not filled in')); end if;
    if r.paid_on is distinct from v_on then v_diff := v_diff || format('Bought on: %s → %s', to_char(r.paid_on, 'FMMon FMDD'), to_char(v_on, 'FMMon FMDD')); end if;
    if r.team_card <> v_card then v_diff := v_diff || format('Paid with: %s', case when v_card then 'the team card' else 'their own money' end); end if;
  end if;

  -- What counts already keeps counting for the same or less. Once a person decided about it, only the shop, the day and a smaller amount
  -- change it without asking again; and one they sent back always goes back to them.
  v_same := r.status = 'Received' and v_amount <= v_was;
  v_next := case when v_amount is null then 'Draft'
    when r.status <> 'Draft' and r.team_card and not v_card then 'Submitted'   -- from now on somebody is owed it
    when trip_seen_by_person(p_id) then
      case when v_same and i.item_name = v_what and r.trip_kind = v_kind and r.team_card = v_card then 'Received' else 'Submitted' end
    when v_same then 'Received'
    when trip_used(t.id, p_id) + v_amount <= t.free_limit then 'Received' else 'Submitted' end;
  if not p_new and cardinality(v_diff) = 0 and r.status = v_next then return jsonb_build_object('id', r.id, 'number', r.request_number, 'status', r.status); end if;

  if i.id is null then
    insert into request_items (request_id, position, item_name, vendor, product_link, part_number, quantity, unit_price, shipping_cost, notes, data)
    values (p_id, 1, v_what, v_shop, '', '', 1, v_amount, null, '', '{}');
  else
    update request_items set item_name = v_what, vendor = v_shop, quantity = 1, unit_price = v_amount, shipping_cost = null where id = i.id;
  end if;
  update requests set title = coalesce(nullif(v_what, ''), 'Something bought'), trip_kind = v_kind, team_card = v_card, paid_on = v_on,
    data = data || jsonb_build_object('budget_line', v_line) || jsonb_build_object(v_field, v_line), updated_at = now(), updated_by = auth.uid() where id = p_id;
  update order_information set order_date = v_on where request_id = p_id;
  if cardinality(v_diff) > 0 then
    insert into request_events (request_id, kind, actor_id, actor_name, changes) values (p_id, 'edited', auth.uid(), my_display_name(), v_diff);
  end if;

  if v_next = 'Submitted' then
    if r.status <> 'Submitted' then
      insert into request_events (request_id, kind, actor_id, actor_name) values (p_id, case when r.status = 'Changes Requested' then 'resubmitted' else 'submitted' end, auth.uid(), my_display_name());
    end if;
    perform trip_ask(p_id, r.status <> 'Draft' and r.team_card and not v_card);
    if r.status <> 'Submitted' or v_amount > coalesce(v_was, 0) then perform enqueue_notification('submitted', p_id, trip_approvers()); end if;
  elsif v_next = 'Received' and r.status <> 'Received' then
    insert into request_events (request_id, kind, actor_id, actor_name) values (p_id, case when r.status = 'Changes Requested' then 'resubmitted' else 'submitted' end, auth.uid(), my_display_name());
    perform set_config('sg.quiet_status', 'on', true);   -- they just did it themselves: nobody needs a message
    perform trip_let_through(p_id);
    perform set_config('sg.quiet_status', v_quiet, true);
  end if;
  return jsonb_build_object('id', r.id, 'number', r.request_number, 'status', v_next);
end;
$$;
revoke execute on function public.trip_write(uuid, jsonb, boolean) from public, anon, authenticated;

/* p_once: the page's own id for it. Sent again after no answer came, it's the same purchase. Sent again with something else, that's
   saved too, unless it was changed or decided about since: then what's here stays (as save_request_once does, 145). */
create or replace function public.trip_add(p_once uuid, p_trip uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  t       finance_trips;
  r       requests;
  v_id    uuid;
  v_sent  text := md5(p::text);
  v_first os_saved_once;
  v_out   jsonb;
begin
  if auth.uid() is null or not is_member() then raise exception 'Only people on the team can add what they bought.' using errcode = '42501'; end if;
  if p_once is null then raise exception 'This page is out of date. Reload it and try again.'; end if;
  select * into t from finance_trips where id = p_trip for update;
  select * into r from requests where client_token = p_once for update;
  if r.id is not null then
    if r.created_by is distinct from auth.uid() or r.trip_id is distinct from p_trip then raise exception 'That was already saved as something else.'; end if;
    if r.paid_back_on is not null or r.status not in ('Draft', 'Submitted', 'Changes Requested', 'Received') then
      return jsonb_build_object('id', r.id, 'number', r.request_number, 'status', r.status);
    end if;
    select * into v_first from os_saved_once where user_id = auth.uid() and once_id = p_once and what = 'trip';
    if v_first.once_id is null or v_first.sent = v_sent then   -- (no longer known what was sent: what's here counts)
      return jsonb_build_object('id', r.id, 'number', r.request_number, 'status', r.status);
    elsif (v_first.result ->> 'updated_at')::timestamptz is distinct from r.updated_at then
      raise exception 'This one was saved on an earlier try and changed since, so this version wasn''t. Look at it under what you bought.' using errcode = 'OS409', detail = r.request_number;
    end if;
    v_id := r.id;
    v_out := trip_write(v_id, p, false);
  else
  if t.id is null then raise exception 'That trip no longer exists.'; end if;
  if t.closed_at is not null or t.season <> current_season() then raise exception '% is closed, so nothing can be added to it. Ask the Treasurer.', t.name; end if;
  insert into requests (created_by, title, requester, data, status, already_paid, paid_on, paid_by, paid_by_name, trip_id, client_token)
  values (auth.uid(), 'Something bought', my_display_name(), '{}', 'Draft', true, os_today(), auth.uid(), my_display_name(), p_trip, p_once) returning id into v_id;
  v_out := trip_write(v_id, p, true);
  end if;
  insert into os_saved_once (user_id, once_id, what, sent, result)
  select auth.uid(), p_once, 'trip', v_sent, jsonb_build_object('updated_at', q.updated_at) from requests q where q.id = v_id
  on conflict (user_id, once_id) do update set sent = excluded.sent, result = excluded.result, saved_at = now();
  return v_out;
end;
$$;
revoke execute on function public.trip_add(uuid, uuid, jsonb) from public, anon;
grant execute on function public.trip_add(uuid, uuid, jsonb) to authenticated;

/* Whoever bought it changes it, until they're paid back. p_seen: updated_at as the page had it. */
create or replace function public.trip_change(p_id uuid, p jsonb, p_seen timestamptz)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare r requests;
begin
  select * into r from requests where id = p_id;
  if r.id is null or r.trip_id is null or not is_member() or r.created_by is distinct from auth.uid() then raise exception 'Only the person who bought it can change it.' using errcode = '42501'; end if;
  perform 1 from finance_trips where id = r.trip_id for update;
  select * into r from requests where id = p_id for update;
  if r.paid_back_on is not null then raise exception 'You were paid back for this one already, so it can''t be changed. Ask the Treasurer.'; end if;
  if r.status not in ('Draft', 'Submitted', 'Changes Requested', 'Received') then raise exception 'This one was %, so it can''t be changed.', lower(r.status); end if;
  if p_seen is not null and p_seen <> r.updated_at then
    raise exception using errcode = 'OS409', message = 'This one changed after you opened it. Nothing was saved. Look at it again and try once more.';
  end if;
  return trip_write(p_id, p, false);
end;
$$;
revoke execute on function public.trip_change(uuid, jsonb, timestamptz) from public, anon;
grant execute on function public.trip_change(uuid, jsonb, timestamptz) to authenticated;

/* Taken away by whoever bought it. Kept as Cancelled, so it can come back and Finances can see what happened to it. */
create or replace function public.trip_remove(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare r requests;
begin
  perform 1 from finance_trips where id = (select trip_id from requests where id = p_id) for update;
  select * into r from requests where id = p_id for update;
  if r.id is null or r.trip_id is null or not is_member() or r.created_by is distinct from auth.uid() then raise exception 'Only the person who bought it can delete it.' using errcode = '42501'; end if;
  if r.paid_back_on is not null then raise exception 'You were paid back for this one already, so it can''t be deleted. Ask the Treasurer.'; end if;
  if r.status = 'Cancelled' then return; end if;
  if r.status = 'Rejected' then raise exception 'This one was rejected. It counts nowhere.'; end if;
  insert into request_events (request_id, kind, actor_id, actor_name, note) values (p_id, 'cancelled', auth.uid(), my_display_name(), 'Deleted by the person who added it');
  update requests set status = 'Cancelled', updated_at = now() where id = p_id;
end;
$$;
revoke execute on function public.trip_remove(uuid) from public, anon;
grant execute on function public.trip_remove(uuid) to authenticated;

/* "Undo": it's checked against the amount again, since others may have used what was left. */
create or replace function public.trip_put_back(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r requests;
  i request_items;
begin
  select * into r from requests where id = p_id;
  if r.id is null or r.trip_id is null or not is_member() or r.created_by is distinct from auth.uid() then raise exception 'Only the person who bought it can put it back.' using errcode = '42501'; end if;
  perform 1 from finance_trips where id = r.trip_id for update;
  select * into r from requests where id = p_id for update;
  if r.status <> 'Cancelled' then return jsonb_build_object('id', r.id, 'number', r.request_number, 'status', r.status); end if;
  if (select actor_id from request_events where request_id = p_id and kind = 'cancelled' order by id desc limit 1) is distinct from auth.uid() then
    raise exception 'Somebody else cancelled this one. Ask the Treasurer to put it back.';
  end if;
  select * into i from request_items where request_id = p_id order by position limit 1;
  insert into request_events (request_id, kind, actor_id, actor_name) values (p_id, 'restored', auth.uid(), my_display_name());
  update requests set status = 'Draft', updated_at = now() where id = p_id;
  return trip_write(p_id, jsonb_build_object('what', i.item_name, 'shop', i.vendor, 'amount', i.unit_price, 'kind', r.trip_kind, 'paid_on', r.paid_on, 'team_card', r.team_card), false);
end;
$$;
revoke execute on function public.trip_put_back(uuid) from public, anon;
grant execute on function public.trip_put_back(uuid) to authenticated;

/* The photo of a receipt. Its path has the page's own id in it, so sending it again adds nothing. */
create or replace function public.trip_add_receipt(p_id uuid, p_path text, p_file_name text, p_size bigint, p_mime text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  perform 1 from requests where id = p_id for update;
  if not exists (select 1 from requests where id = p_id and trip_id is not null) then raise exception 'That purchase no longer exists.'; end if;
  select id into v_id from attachments where request_id = p_id and path = p_path;
  return coalesce(v_id, add_attachment('request', p_id, p_path, null, p_file_name, p_size, p_mime, 'Receipt'));
end;
$$;
revoke execute on function public.trip_add_receipt(uuid, text, text, bigint, text) from public, anon;
grant execute on function public.trip_add_receipt(uuid, text, text, bigint, text) to authenticated;

/* A receipt that comes or goes is in the purchase's history too. */
create or replace function public.trip_receipt_noted()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid := case when tg_op = 'DELETE' then old.request_id else new.request_id end;
begin
  if exists (select 1 from requests where id = v_id and trip_id is not null) then
    insert into request_events (request_id, kind, actor_id, actor_name, changes)
    values (v_id, 'edited', auth.uid(), my_display_name(), array[case when tg_op = 'DELETE' then 'A receipt was removed' else 'A receipt was added' end]);
  end if;
  return null;
end;
$$;
revoke execute on function public.trip_receipt_noted() from public, anon, authenticated;
drop trigger if exists trip_receipt_added on public.attachments;
create trigger trip_receipt_added after insert on public.attachments for each row when (new.request_id is not null) execute function public.trip_receipt_noted();
drop trigger if exists trip_receipt_removed on public.attachments;
create trigger trip_receipt_removed after delete on public.attachments for each row when (old.request_id is not null) execute function public.trip_receipt_noted();

-- ---- Paying one person back for everything they bought on a trip -------------------------------------------------------------
/* Every purchase of theirs that's complete (it counts, has its receipt, and was their own money). p_amount: what the page showed. */
create or replace function public.trip_pay_back(p_trip uuid, p_person uuid, p_on date, p_amount numeric)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  t       finance_trips;
  v_ids   uuid[];
  v_total numeric;
  v_id    uuid;
  v_name  text;
begin
  perform require_permission('finances.edit');
  select * into t from finance_trips where id = p_trip for update;
  if t.id is null then raise exception 'That trip no longer exists.'; end if;
  perform 1 from requests where trip_id = p_trip and paid_by = p_person order by id for update;
  select array_agg(id order by created_at, id), coalesce(sum(request_owed(id)), 0), max(paid_by_name) into v_ids, v_total, v_name from requests
  where trip_id = p_trip and paid_by = p_person and status = 'Received' and paid_back_on is null and not team_card and has_receipt(id) and request_owed(id) > 0;
  if v_ids is null then raise exception using errcode = 'OS409', message = 'There''s nothing to pay back any more. Look at the page again.'; end if;
  if p_amount is not null and round(p_amount, 2) <> v_total then
    raise exception using errcode = 'OS409', message = format('What''s owed to %s changed to %s after you opened this. Nothing was marked. Check it and try again.', v_name, fmt_money(v_total));
  end if;
  foreach v_id in array v_ids loop perform mark_paid_back(v_id, p_on, null); end loop;
  if cardinality(v_ids) > 1 and p_person is distinct from auth.uid() and is_member(p_person) then   -- one line in their Inbox instead of one for each
    delete from os_notices where user_id = p_person and kind = 'paid_back' and ref_id = any(v_ids);
    insert into os_notices (user_id, kind, ref_id, actor_name, title, body)
    values (p_person, 'paid_back', p_trip, coalesce(my_display_name(), ''), 'You were paid back ' || fmt_money(v_total),
            format('%s purchases at %s, on %s', cardinality(v_ids), t.name, to_char(coalesce(p_on, os_today()), 'FMMon FMDD, YYYY')))
    on conflict (user_id, kind, ref_id) do update set created_at = now(), read_at = null, actor_name = excluded.actor_name, title = excluded.title, body = excluded.body;
  end if;
  return jsonb_build_object('ids', to_jsonb(v_ids), 'amount', v_total, 'name', v_name, 'on', coalesce(p_on, os_today()));
end;
$$;
revoke execute on function public.trip_pay_back(uuid, uuid, date, numeric) from public, anon;
grant execute on function public.trip_pay_back(uuid, uuid, date, numeric) to authenticated;

create or replace function public.trip_pay_back_undo(p_ids uuid[])
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid;
begin
  perform require_permission('finances.edit');
  delete from os_notices s using requests r where r.id = any(p_ids) and s.kind = 'paid_back' and s.ref_id = r.trip_id and s.user_id = r.paid_by;
  foreach v_id in array coalesce(p_ids, '{}') loop perform undo_paid_back(v_id); end loop;
end;
$$;
revoke execute on function public.trip_pay_back_undo(uuid[]) from public, anon;
grant execute on function public.trip_pay_back_undo(uuid[]) to authenticated;

/* The line in the Inbox for several at once. One alone says it as it always did (149). */
do $$ begin
  if to_regprocedure('public.my_notice_updates_171()') is null then alter function public.my_notice_updates() rename to my_notice_updates_171; end if;
end $$;
create or replace function public.my_notice_updates()
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select my_notice_updates_171()
    || coalesce((select jsonb_agg(jsonb_build_object('id', 's' || s.id, 'app', 'orders', 'kind', 'paid_back', 'title', s.title, 'note', s.body,
      'href', 'orders/#/bought', 'at', s.created_at, 'unread', s.read_at is null))
      from (select * from os_notices where user_id = auth.uid() and kind = 'paid_back' and title <> '' order by read_at is null desc, created_at desc limit 20) s), '[]');
$$;
revoke execute on function public.my_notice_updates() from public, anon;
grant execute on function public.my_notice_updates() to authenticated;

-- ---- What the rest of Orders and Finances may do with one of these --------------------------------------------------------------
/* 149's. One that was bought on a trip is decided about again: nobody approved it if it was still waiting, or has no amount. */
CREATE OR REPLACE FUNCTION public.restore_request(p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_req requests;
  v_to  text;
  v_say approvals;
begin
  perform require_permission('request.order');
  perform 1 from finance_trips where id = (select trip_id from requests where id = p_id) for update;   -- 172: the trip first
  select * into v_req from requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if v_req.status <> 'Cancelled' then
    raise exception '% is "%", not Cancelled.', v_req.request_number, v_req.status;
  end if;
  if v_req.trip_id is not null then
    select * into v_say from approvals where request_id = p_id order by created_at desc, id desc limit 1;
    v_to := case when request_total(p_id) <= 0 then 'Draft'
      when v_say.decision = 'approve' and (v_say.approver_id is not null or v_say.approver <> 'Automatic') and v_say.created_at >= coalesce((v_req.approval_plan ->> 'submitted_at')::timestamptz, v_say.created_at) then 'Paid'
      when not trip_seen_by_person(p_id) and trip_used(v_req.trip_id, p_id) + request_total(p_id) <= (select free_limit from finance_trips where id = v_req.trip_id) then 'Paid'
      else 'Submitted' end;
  else
  -- Back to Ordered if it had been ordered, else to Approved (To order).
  v_to := case when v_req.already_paid then 'Paid' when exists (select 1 from order_information where request_id = p_id) then 'Ordered' else 'Approved' end;
  end if;
  insert into request_events (request_id, kind, actor_id, actor_name, note)
  values (p_id, 'restored', auth.uid(), my_display_name(), v_to);
  if v_to = 'Submitted' then
    perform trip_ask(p_id);
    perform enqueue_notification('submitted', p_id, trip_approvers());
  end if;
  perform set_config('sg.quiet_status', 'on', true);
  update requests set status = case when v_to = 'Paid' then 'Received' else v_to end, updated_at = now() where id = p_id;
  perform set_config('sg.quiet_status', '', true);
  -- A "Cancelled" message that hasn't gone out yet no longer applies.
  update notification_outbox set status = 'cancelled', error = 'The request was restored before this was sent.'
  where request_id = p_id and event = 'cancelled' and status = 'pending';
  return v_to;
end;
$function$;

/* 149's. The one line for several at once (trip_pay_back) isn't true any more either. */
CREATE OR REPLACE FUNCTION public.undo_paid_back(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r requests;
begin
  perform require_permission('finances.edit');
  select * into r from requests where id = p_id for update;
  if r.id is null then raise exception 'Request not found.'; end if;
  if r.paid_back_on is null then return; end if;   -- somebody undid it already
  update requests set paid_back_on = null, paid_back_amount = null, paid_back_by = null, updated_at = now() where id = p_id;
  delete from os_notices where kind = 'paid_back' and (ref_id = p_id or (ref_id = r.trip_id and user_id = r.paid_by));   -- 172: the trip's too
  -- taken back within minutes, it was a slip: History needs neither line. Later, it says both.
  if exists (select 1 from request_events where request_id = p_id and kind = 'paid_back' and actor_id = auth.uid() and created_at > now() - interval '10 minutes') then
    delete from request_events where id = (select max(id) from request_events where request_id = p_id and kind = 'paid_back');
  else
    insert into request_events (request_id, kind, actor_id, actor_name) values (p_id, 'paid_back_undone', auth.uid(), my_display_name());
  end if;
end;
$function$;

/* 012's. Something bought on a trip stays with whoever bought it: they are the one who's paid back. */
CREATE OR REPLACE FUNCTION public.set_request_owner(p_id uuid, p_user_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
begin
  if not (has_permission('request.review') or has_permission('request.order') or has_permission('settings.edit')) then
    raise exception 'Your role does not allow changing whose request this is.';
  end if;
  if exists (select 1 from requests where id = p_id and trip_id is not null) then raise exception 'This was bought at a competition, so it stays with the person who bought it.'; end if;
  if p_user_id is not null and not exists (select 1 from profiles where id = p_user_id) then
    raise exception 'That person no longer has an account.';
  end if;
  update requests set created_by = p_user_id, owner_set_by_hand = true, updated_at = now() where id = p_id;
  if not found then raise exception 'Request not found.'; end if;
end;
$function$;

/* 019's. Not a way around the approval of something bought on a trip, nor for one that was paid back. */
CREATE OR REPLACE FUNCTION public.fix_request_wording(p_id uuid, p_request jsonb, p_items jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_req     requests;
  v_rf      jsonb := coalesce((select value -> 'requestFields' from app_settings where key = 'form'), '[]');
  v_if      jsonb := coalesce((select value -> 'itemFields' from app_settings where key = 'form'), '[]');
  v_keys    text[] := wording_field_keys();
  v_changes text[] := '{}';
  v_data    jsonb;
  v_field   jsonb;
  v_key     text;
  v_label   text;
  v_old     text;
  v_new     text;
  v_item    jsonb;
  v_row     request_items;
  v_n       int;
  v_k       text;
begin
  select * into v_req from requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if v_req.created_by is distinct from auth.uid() and not has_permission('request.review') and not has_permission('request.order') then
    raise exception 'Only the person who made this request, a Chief Engineer or the Treasurer can fix its wording.';
  end if;
  if v_req.trip_id is not null and v_req.paid_back_on is not null then raise exception '% was paid back already, so it stays as it is.', v_req.request_number; end if;   -- 172
  if v_req.trip_id is not null and v_req.created_by = auth.uid() then raise exception 'Change it under "I bought something".'; end if;
  if v_req.status in ('Draft', 'Changes Requested') then
    raise exception '% can still be edited in full: use Edit request.', v_req.request_number;
  end if;
  v_data := coalesce(v_req.data, '{}');

  for v_field in select * from jsonb_array_elements(v_rf) loop
    v_key := v_field ->> 'key';
    continue when not (v_key = any(v_keys)) or p_request is null or not (p_request ? v_key);
    v_label := coalesce(nullif(v_field ->> 'label', ''), v_key);
    v_new := trim(coalesce(p_request ->> v_key, ''));
    v_old := case v_key when 'title' then coalesce(v_req.title, '')
                        when 'justification' then coalesce(v_req.justification, '')
                        else coalesce(v_data ->> v_key, '') end;
    continue when v_new = v_old;
    if v_new = '' and (v_key = 'title' or (v_field -> 'required') = 'true'::jsonb) then
      raise exception '% can''t be empty.', v_label;
    end if;
    if (v_field ->> 'maxLength') ~ '^\d+$' and length(v_new) > (v_field ->> 'maxLength')::int then
      raise exception '% can be at most % characters.', v_label, v_field ->> 'maxLength';
    end if;
    if v_key = 'title' then
      update requests set title = v_new where id = p_id;
    elsif v_key = 'justification' then
      update requests set justification = v_new where id = p_id;
    else
      v_data := jsonb_set(v_data, array[v_key], to_jsonb(v_new));
    end if;
    v_changes := array_append(v_changes, format('%s: "%s" → "%s"', v_label, left(v_old, 120), left(v_new, 120)));
  end loop;
  update requests set data = v_data where id = p_id and data is distinct from v_data;

  -- Items: their name and notes only.
  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    select * into v_row from request_items where id = (v_item ->> 'id')::uuid and request_id = p_id;
    continue when not found;
    select count(*) + 1 into v_n from request_items
      where request_id = p_id and (position, id::text) < (v_row.position, v_row.id::text);
    foreach v_k in array array['item_name', 'notes'] loop
      continue when not (v_item ? v_k);
      v_new := trim(coalesce(v_item ->> v_k, ''));
      v_old := case v_k when 'item_name' then v_row.item_name else v_row.notes end;
      continue when v_new = v_old;
      v_label := coalesce((select nullif(f ->> 'label', '') from jsonb_array_elements(v_if) f where f ->> 'key' = v_k),
                          case v_k when 'item_name' then 'Item name' else 'Notes' end);
      if v_k = 'item_name' and v_new = '' then raise exception 'Item %: % can''t be empty.', v_n, v_label; end if;
      if v_k = 'item_name' then
        update request_items set item_name = v_new where id = v_row.id;
      else
        update request_items set notes = v_new where id = v_row.id;
      end if;
      v_changes := array_append(v_changes, format('Item %s %s: "%s" → "%s"', v_n, case v_k when 'item_name' then 'name' else lower(v_label) end, left(v_old, 120), left(v_new, 120)));
    end loop;
  end loop;

  if cardinality(v_changes) = 0 then return 0; end if;
  update requests set updated_at = now() where id = p_id;
  insert into request_events (request_id, kind, actor_id, actor_name, changes)
  values (p_id, 'edited', auth.uid(), my_display_name(), v_changes);
  return cardinality(v_changes);
end;
$function$;

/* 156's. The receipt somebody was paid back on stays. */
CREATE OR REPLACE FUNCTION public.delete_attachment(p_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_a attachments;
begin
  select * into v_a from attachments where id = p_id;
  if not found then return null; end if;
  if v_a.uploaded_by is distinct from auth.uid() and not attachment_access(attachment_kind(v_a), attachment_owner(v_a), true) then
    raise exception 'You can''t remove this file.';
  end if;
  if exists (select 1 from requests where id = v_a.request_id and trip_id is not null and paid_back_on is not null) then   -- 172
    raise exception 'This was paid back already, so its files stay.';
  end if;
  -- 156: a request to be paid back keeps its receipt once it's sent in
  if v_a.request_id is not null and has_receipt(v_a.request_id) and not has_receipt(v_a.request_id, p_id)
     and exists (select 1 from requests where id = v_a.request_id and already_paid and status not in ('Draft', 'Changes Requested', 'Cancelled', 'Rejected')) then
    raise exception 'This is the only receipt on the request. Add the right one first, then remove this one.';
  end if;
  delete from attachments where id = p_id;
  if v_a.sponsor_card_id is not null then
    perform log_sponsor_activity(v_a.sponsor_card_id, 'file', format('Removed "%s".', coalesce(nullif(v_a.label, ''), nullif(v_a.file_name, ''), v_a.url)));
  elsif v_a.pm_item_id is not null then
    perform pmx_log((select project_id from pm_items where id = v_a.pm_item_id), v_a.pm_item_id, 'file',
      format('Removed "%s"', left(coalesce(nullif(v_a.label, ''), nullif(v_a.file_name, ''), v_a.url), 120)), '{}');
  end if;
  if v_a.path is not null and not exists (select 1 from attachments where path = v_a.path) then return v_a.path; end if;
  return null;
end;
$function$;

/* 013's. What was bought on a trip is deleted under "I bought something", where it's kept as Cancelled. */
CREATE OR REPLACE FUNCTION public.withdraw_request(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_req requests;
begin
  select * into v_req from requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if v_req.created_by is distinct from auth.uid() then
    raise exception 'Only the person who made % can withdraw it.', v_req.request_number;
  end if;
  if v_req.trip_id is not null then raise exception 'Change or delete it under "I bought something".'; end if;   -- 172
  if v_req.status <> 'Submitted' then
    raise exception '% is "%", not Submitted, so it can''t be withdrawn.', v_req.request_number, v_req.status;
  end if;
  update requests set status = 'Draft', updated_at = now() where id = p_id;
  insert into request_events (request_id, kind, actor_id, actor_name) values (p_id, 'withdrawn', auth.uid(), my_display_name());
end;
$function$;

CREATE OR REPLACE FUNCTION public.delete_request(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_req requests;
begin
  select * into v_req from requests where id = p_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if v_req.created_by is distinct from auth.uid() then
    raise exception 'Only the person who made % can delete it.', v_req.request_number;
  end if;
  if v_req.trip_id is not null then raise exception 'Change or delete it under "I bought something".'; end if;   -- 172
  if v_req.status not in ('Draft', 'Changes Requested') then
    raise exception '% is "%". Only drafts and requests sent back for changes can be deleted.', v_req.request_number, v_req.status;
  end if;
  delete from requests where id = p_id;
end;
$function$;

/* 170's. Where people shop on a trip is for whoever sees Finances. */
CREATE OR REPLACE FUNCTION public.os_logo_uses()
 RETURNS TABLE(kind text, key text, name text, n integer, here boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with money as materialized (select has_permission('finances.view') or has_permission('finances.edit') as yes),
  board as materialized (select has_permission('sponsors.view') or has_permission('sponsors.edit') as yes),
  written as (
    select 'vendor' as kind, btrim(i.vendor) as name, i.request_id::text as at, false as here
      from request_items i join requests r on r.id = i.request_id where r.status <> 'Draft' and (r.trip_id is null or (select yes from money))
    union all select 'bought', btrim(p.vendor), p.id::text, false from finance_purchases p where (select yes from money)
    union all select 'sponsor', btrim(c.name), c.id::text, c.season = current_season() from sponsor_cards c where (select yes from board)
    union all select 'fund', btrim(f.name), f.id::text, false from finance_funds f where (select yes from money)),
  -- each spelling is folded once
  folded as materialized (select x.name, os_logo_key(x.name) as key from (select distinct w.name from written w where w.name <> '') x)
  -- the spelling used most; as often: the shortest
  select w.kind, f.key, substr(mode() within group (order by lpad(length(w.name)::text, 4, '0') || w.name), 5), count(distinct w.at)::int, bool_or(w.here)
  from written w join folded f on f.name = w.name group by 1, 2;
$function$;

/* 119's, what the page calls to decide, and 168's, for what somebody's AI prepared. The trip first here too: they lock the request themselves
   before review_request does. */
CREATE OR REPLACE FUNCTION public.review_request_checked(p_id uuid, p_decision text, p_comment text, p_expected_updated_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  r         requests;
  v_changes text[];
begin
  perform 1 from finance_trips where id = (select trip_id from requests where id = p_id) for update;   -- 172
  select * into r from requests where id = p_id for update;
  -- Not waiting any more, or not a member: review_request says so in its own words.
  if found and r.status = 'Submitted' and p_expected_updated_at is not null and is_member() then
    v_changes := request_changes_since(p_id, p_expected_updated_at);
    if v_changes is not null then
      raise exception using errcode = 'OS409',
        message = format('%s changed after you opened it, so your decision was not saved. Check the new version, then decide again.', r.request_number),
        detail = array_to_string(v_changes, E'\n');
    end if;
  end if;
  perform review_request(p_id, p_decision, p_comment);
end;
$function$;

CREATE OR REPLACE FUNCTION public.ai_do(p_action text, a jsonb, p_basis jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare s app_settings; v_last bigint; v_said text := 'Prepared by their AI, confirmed by ' || coalesce(nullif(my_display_name(), ''), 'this person'); v_moved constant text := 'This changed after your AI asked, so nothing was done. Say no to this one and have your AI prepare it again.';
begin
  if p_action = 'role_change' then
    perform 1 from profiles where id = (a ->> 'user')::uuid for update;
    if to_jsonb(roles_of((a ->> 'user')::uuid)) is distinct from p_basis -> 'roles' then raise exception '%', v_moved using errcode = 'OS409'; end if;
    if ai_roles_allow(array(select jsonb_array_elements_text(a -> 'roles'))) is distinct from p_basis -> 'allow' then
      raise exception 'What these roles allow has changed since your AI asked, so nothing was done. Say no to this one and have your AI prepare it again.' using errcode = 'OS409';
    end if;
    select coalesce(max(id), 0) into v_last from role_changes;
    perform set_user_roles((a ->> 'user')::uuid, array(select jsonb_array_elements_text(a -> 'roles')));
    update role_changes set note = concat_ws('. ', nullif(note, ''), v_said) where id > v_last and target_id = (a ->> 'user')::uuid and actor_id = auth.uid();
  elsif p_action = 'setting_change' then
    select * into s from app_settings where key = a ->> 'group' for update;
    if s.value -> (a ->> 'field') is distinct from p_basis then raise exception '%', v_moved using errcode = 'OS409'; end if;
    select coalesce(max(id), 0) into v_last from settings_history;
    perform update_settings_checked(s.key, s.value || jsonb_build_object(a ->> 'field', a -> 'value'), s.updated_at);
    update settings_history set note = concat_ws('. ', nullif(note, ''), v_said) where id > v_last and key = s.key and changed_by = auth.uid();
  elsif p_action = 'order_decision' then
    perform 1 from finance_trips where id = (select trip_id from requests where id = (a ->> 'order')::uuid) for update;   -- 172
    perform 1 from requests where id = (a ->> 'order')::uuid for update;
    if ai_order_print((a ->> 'order')::uuid) is distinct from p_basis ->> 'print' then raise exception '%', v_moved using errcode = 'OS409'; end if;
    if a ->> 'decision' = 'ordered' then perform mark_ordered((a ->> 'order')::uuid, (a ->> 'on')::date, a ->> 'number', a ->> 'note');
    else perform review_request((a ->> 'order')::uuid, a ->> 'decision', a ->> 'note'); end if;
    insert into request_events (request_id, kind, actor_id, actor_name, note) values ((a ->> 'order')::uuid, 'by_ai', auth.uid(), my_display_name(), v_said || '.');
  end if;
end;
$function$;

/* 150's. What somebody bought on a trip isn't handed to a successor: they are the one who's paid back. */
CREATE OR REPLACE FUNCTION public.hand_over_lines(p_user uuid)
 RETURNS TABLE(kind text, id uuid, space uuid, code text, title text, day date, status text, may boolean, except_id uuid, stays text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  with me as (select auth.uid() as id, is_admin() as admin, is_former_member(p_user) or not is_member(p_user) as gone,
                has_permission('sponsors.edit') as sponsors, has_permission('evals.assign') as evals,
                has_permission('request.review') or has_permission('request.order') or has_permission('settings.edit') as orders, pm_visible() as spaces),
  caps as (select p.id, pmx_caps_for(p.id, auth.uid()) as c from pm_projects p
    where p.archived_at is null and (p.lead_id = p_user or exists (select 1 from pm_items i where i.project_id = p.id and i.owner_id = p_user)
      or exists (select 1 from pm_builders b where b.project_id = p.id and b.user_id = p_user)))
  -- a request in a making Space (148) is 'making': only a builder can carry on with it
  select case when pmx_is_process(i.type_id) then 'making' else 'item' end, i.id, i.project_id, i.key, i.title, i.due_date, i.category, x.may, null::uuid, ''
  from pm_items i join caps c on c.id = i.project_id cross join me
  cross join lateral (select coalesce(i.project_id = any(me.spaces) and 'assign' = any(c.c) and pmx_may_edit(i), false) as may) x
  where i.owner_id = p_user and i.archived_at is null and i.category <> 'done'
  union all
  select 'space', p.id, p.id, p.key, p.name, null, '', coalesce(p.id = any(me.spaces) and array['configure', 'members'] <@ c.c and pmx_lead_caps() <@ c.c, false), null, ''
  from pm_projects p join caps c on c.id = p.id cross join me where p.lead_id = p_user
  union all
  select 'builder', t.id, t.project_id, '', t.name, null, '', coalesce(t.project_id = any(me.spaces) and 'members' = any(c.c), false), null, ''
  from pm_builders b join pm_types t on t.id = b.type_id join caps c on c.id = t.project_id cross join me where b.user_id = p_user and t.archived_at is null
  union all
  select 'sponsor', s.id, null, '', s.name, s.follow_up, 'card', me.sponsors, null, ''
  from sponsor_cards s cross join me
  where s.owner_id = p_user and (sponsor_stage_kind(s.stage) = 'open' or s.follow_up >= os_today() or (sponsor_stage_kind(s.stage) = 'won' and s.season = current_season()))
  union all
  select 'promise', q.id, null, s.name, q.what, q.due_on, 'promise', me.sponsors, null, ''
  from sponsor_promises q join sponsor_cards s on s.id = q.card_id cross join me
  where q.owner_id = p_user and q.done_at is null and q.removed_at is null
  union all
  select 'request', r.id, null, r.request_number, r.title, r.needed_by, r.status, me.orders and request_visible(r.id), null, ''
  from requests r cross join me where r.created_by = p_user and r.trip_id is null and r.status in ('Draft', 'Changes Requested', 'Submitted', 'Approved', 'Ordered')
  union all
  -- an evaluation to write: a draft of theirs, or a self-evaluation sent to them that they haven't started from
  select 'eval', e.id, null, '',
    case when me.id = p_user or me.evals then e.member_name else '' end,
    e.review_date, e.semester, me.evals, case when e.kind = 'self' then e.evaluator_id else coalesce(e.subject_id, e.member_id) end,
    case when hand_over_eval_words(e) or exists (select 1 from evals o where o.id = e.self_eval_id and hand_over_eval_words(o)) then 'started' else '' end
  from evals e cross join me
  where (e.kind <> 'self' and e.evaluator_id = p_user and e.status = 'draft')
     or (e.kind = 'self' and e.ce_id = p_user and not exists (select 1 from evals o where o.self_eval_id = e.id and o.kind <> 'self'))
  union all
  -- finished, and nobody else can share it
  select 'finished', e.id, null, '', case when me.id = p_user or (me.admin and me.gone) then e.member_name else '' end, null, e.semester,
    me.admin and me.gone and x.subject is distinct from me.id, null, case when not me.gone then 'here' when me.admin and x.subject = me.id then 'yours' else '' end
  from evals e cross join me cross join lateral (select eval_subject_account(e) as subject) x
  where e.kind <> 'self' and e.evaluator_id = p_user and e.status = 'final'
    and coalesce(e.type_settings, eval_default_settings()) -> 'visibility' -> 'eval' ->> 'subject' = 'shared'
    and not coalesce(is_admin(e.keeper_id) and e.keeper_id is not null, false)
  union all
  select 'event', v.id, null, '', case when ev_sees(v.id) then v.title else '' end, os_day(v.starts_at), '', ev_runs(v.id), null, ''
  from ev_events v where v.host_id = p_user and v.kind <> 'shift' and v.cancelled_at is null and coalesce(v.ends_at, v.starts_at + interval '6 hours') > now()
  union all
  select 'schedule', s.id, null, '', case when ev_sees_schedule(s.id) then s.title else '' end, n.day, '', ev_runs_schedule(s.id), null, ''
  from ev_schedules s cross join lateral (select os_day(min(v.starts_at) filter (where v.starts_at > now())) as day, count(*) as n from ev_events v where v.schedule_id = s.id and v.cancelled_at is null) n
  where s.host_id = p_user and not s.is_template and s.status <> 'closed' and (n.day is not null or n.n = 0)
  union all
  select 'poll', l.id, null, '', case when ev_sees_poll(l.id) then l.title else '' end, os_day(l.deadline), '', ev_runs_poll(l.id), null, ''
  from ev_polls l where l.host_id = p_user and l.closed_at is null and (l.deadline is null or l.deadline > now())
    and (cardinality(l.dates) = 0 or os_today() <= (select max(d) from unnest(l.dates) d));
$function$;

/* 138's and 146's. They rename the category on requests and then on trips (trips_follow_rename); the trips are locked first here,
   as everywhere, so it can't get stuck with somebody adding a purchase. */
CREATE OR REPLACE FUNCTION public.rename_category(p_from text, p_to text, p_drop_budget boolean DEFAULT false)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_from    text := trim(coalesce(p_from, ''));
  v_to      text := trim(coalesce(p_to, ''));
  v_b       jsonb := coalesce((select value -> 'budgets' from app_settings where key = 'workflow'), '{}');
  v_field   text := coalesce(v_b ->> 'field', '');
  v_amounts jsonb := coalesce(v_b -> 'amounts', '{}');
  v_old     numeric;
  v_new     numeric;
  v_key     text;
  v_order   jsonb;
  v_moved   int := 0;
  v_n       int;
begin
  if not (sees_finances() and (has_permission('request.order') or has_permission('workflow.edit'))) then
    raise exception 'Only the Treasurer can change budgets.';
  end if;
  if v_from = '' or v_to = '' then raise exception 'Give the category a name.'; end if;
  if length(v_to) > 80 then raise exception 'Category names can be at most 80 characters.'; end if;

  perform 1 from finance_trips order by id for update;   -- 172
  if v_field = 'budget_line' then
    -- 079: the request holds its budget line, in every status.
    update requests set data = data || jsonb_build_object('budget_line', v_to), updated_at = now()
    where lower(trim(data ->> 'budget_line')) = lower(v_from) and not season_closed(season);
    get diagnostics v_moved = row_count;
  else
    -- Requests: point their ledger line at the new category ('' when that's their own answer).
    with moved as (
      insert into finance_purchases (request_id, season, category, updated_by)
      select r.id, r.season,
             case when lower(trim(form_value(to_jsonb(r), v_field))) = lower(v_to) then '' else v_to end, auth.uid()
      from requests r
      where r.status in ('Approved', 'Ordered', 'Received') and not season_closed(r.season)
        and lower(trim(request_category(r.id, v_field))) = lower(v_from)
      on conflict (request_id) do update set category = excluded.category, updated_at = now(), updated_by = auth.uid()
      returning 1)
    select count(*) into v_moved from moved;
  end if;
  -- Purchases added on Finances.
  update finance_purchases set category = v_to, updated_at = now(), updated_by = auth.uid()
  where request_id is null and lower(trim(category)) = lower(v_from) and not season_closed(season);
  get diagnostics v_n = row_count;
  v_moved := v_moved + v_n;

  -- Budgets: the old one moves over (added to the new one's if both exist).
  select sum(value::numeric) into v_old from jsonb_each_text(v_amounts) where lower(trim(key)) = lower(v_from);
  select sum(value::numeric) into v_new from jsonb_each_text(v_amounts) where lower(trim(key)) = lower(v_to) and lower(v_to) <> lower(v_from);
  if p_drop_budget then v_old := null; end if;
  for v_key in select key from jsonb_each(v_amounts) where lower(trim(key)) in (lower(v_from), lower(v_to)) loop
    v_amounts := v_amounts - v_key;
  end loop;
  if v_old is not null or v_new is not null then
    v_amounts := v_amounts || jsonb_build_object(v_to, to_char(coalesce(v_old, 0) + coalesce(v_new, 0), 'FM999999990.00'));
  end if;

  -- Order: the new name takes the old one's place (or keeps its own, when combining).
  select coalesce(jsonb_agg(x order by i), '[]') into v_order from (
    select distinct on (lower(x)) x, i from (
      select case when lower(trim(v)) in (lower(v_from), lower(v_to)) then v_to else v end as x, i
      from jsonb_array_elements_text(coalesce(v_b -> 'order', '[]')) with ordinality as t(v, i)) a
    order by lower(x), i) b;

  update app_settings set
    value = jsonb_set(jsonb_set(value, '{budgets,amounts}', v_amounts), '{budgets,order}', v_order),
    updated_at = now(), updated_by = auth.uid()
  where key = 'workflow' and value ? 'budgets';
  if lower(v_from) <> lower(v_to) then insert into category_renames (season, from_name, to_name) values (current_season(), v_from, v_to); end if;   -- 138
  perform season_budgets_rename(v_from, v_to);   -- 097: requests of every season were renamed, so earlier seasons' budgets are too
  return v_moved;
end;
$function$;

CREATE OR REPLACE FUNCTION public.org_budget_line_renamed(p_old text, p_new text, p_both boolean, p_kept jsonb DEFAULT '{}'::jsonb)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_b    jsonb;
  v_old  text := org_budget_line_of(p_old);
  v_word text;
begin
  perform 1 from finance_trips order by id for update;   -- 172
  select value -> 'budgets' into v_b from app_settings where key = 'workflow' for update;
  if v_old is null then return ''; end if;
  if os_name_key(p_new) <> os_name_key(p_old) and exists (select 1 from budget_category_names() where os_name_key(name) = os_name_key(p_new)) then return ''; end if;
  if p_both or exists (select 1 from org_divisions where archived_at is null and os_name_key(name) = os_name_key(p_old)) then
    v_b := jsonb_set(v_b, '{parents}', coalesce(v_b -> 'parents', '{}') || jsonb_build_object(p_new, v_old));
    v_word := 'under';
  else
    v_b := v_b || jsonb_build_object(
      'amounts', coalesce((select jsonb_object_agg(case when os_name_key(key) = os_name_key(p_old) then p_new else key end, value) from jsonb_each(v_b -> 'amounts')), '{}'),
      'parents', coalesce((select jsonb_object_agg(case when os_name_key(key) = os_name_key(p_old) then p_new else key end,
                                                   case when os_name_key(value) = os_name_key(p_old) then p_new else value end) from jsonb_each_text(v_b -> 'parents')), '{}'),
      'order', coalesce((select jsonb_agg(case when os_name_key(x) = os_name_key(p_old) then p_new else x end order by i)
                         from jsonb_array_elements_text(v_b -> 'order') with ordinality t(x, i)), '[]'));
    update requests set data = data || jsonb_build_object('budget_line', p_new) where os_name_key(data ->> 'budget_line') = os_name_key(p_old) and not season_closed(season)
      and not coalesce(p_kept -> 'lined', '[]') ? id::text;
    update finance_purchases set category = p_new where os_name_key(category) = os_name_key(p_old) and not season_closed(season)
      and not coalesce(p_kept -> 'bought', '[]') ? id::text;
    if lower(v_old) <> lower(p_new) then insert into category_renames (season, from_name, to_name) values (current_season(), v_old, p_new); end if;
    perform season_budgets_rename(v_old, p_new);
    v_word := 'renamed';
  end if;
  update app_settings set value = jsonb_set(value, '{budgets}', v_b), updated_at = now(), updated_by = auth.uid() where key = 'workflow';
  return v_word;
end;
$function$;

CREATE OR REPLACE FUNCTION public.org_orders_rename(p_kind text, p_sub uuid, p_old text, p_new text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_trips int := (select count(*) from (select 1 from finance_trips order by id for update) x);   -- 172: before the settings and the requests below
  v_form  jsonb := (select value from app_settings where key = 'form' for update);
  v_flow  jsonb := (select value from app_settings where key = 'workflow' for update);
  v_look  jsonb := (select value from app_settings where key = 'appearance' for update);
  v_reqs  jsonb;
  v_colors jsonb;
  v_budget text;
  v_id    bigint;
  v_both  boolean := os_name_key(p_old) <> os_name_key(p_new)
                     and exists (select 1 from org_subsystems where id <> p_sub and archived_at is null and os_name_key(name) = os_name_key(p_old));
  v_map   jsonb;
  v_last  org_name_changes;   -- the rename that gave it the name it has now
  v_kept  jsonb := '{}';
  v_back  boolean;
  v_exact boolean;
  v_line  text;
  k       text;
begin
  if p_old = p_new then return null; end if;
  if v_form is null or jsonb_typeof(v_form -> 'subsystems') <> 'array' then return null; end if;
  -- (back to the name Orders still has for it, after a rename Orders didn't follow: nothing there is joined)
  if os_name_key(p_old) <> os_name_key(p_new) and org_rules_tell_apart(v_flow, p_old, p_new)
     and not (exists (select 1 from org_subsystem_names n where n.subsystem_id = p_sub and os_name_key(n.name_key) = os_name_key(p_new))
              and not exists (select 1 from jsonb_array_elements_text(v_form -> 'subsystems') x where os_name_key(x) = os_name_key(p_old)))
     and (exists (select 1 from jsonb_array_elements_text(v_form -> 'subsystems') x where os_name_key(x) = os_name_key(p_new))
          or org_rules_tell_apart(v_flow, p_new, chr(1))) then
    raise exception 'Orders already has "%", and an approval rule treats it differently from "%". Make those rules the same first (Orders → Settings → Approval rules).', p_new, p_old;
  end if;

  if p_kind = 'renamed' then
    select * into v_last from org_name_changes where subsystem_id = p_sub and kind = 'renamed' and undone_at is null order by id desc limit 1;
    if v_last.new_name is distinct from p_old then v_last := null; end if;
  end if;
  v_kept  := coalesce(v_last.before -> 'kept', '{}');
  v_back  := v_last.id is not null and v_last.old_name = p_new;
  v_exact := v_back and v_last.after_hash = org_settings_hash();

  perform set_config('onesolar.org_rename', 'on', true);
  if os_name_key(p_old) <> os_name_key(p_new) then
    v_line := org_budget_line_of(p_new);   -- a budget line already: what is on it belongs there
    v_kept := jsonb_build_object('was', v_kept,
      'named', (select coalesce(jsonb_agg(id), '[]') from requests where os_name_key(subsystem) = os_name_key(p_new) and subsystem_id is null),
      'lined', (select coalesce(jsonb_agg(id), '[]') from requests where os_name_key(data ->> 'budget_line') = os_name_key(p_new) and v_line is null),
      'bought', (select coalesce(jsonb_agg(id), '[]') from finance_purchases where os_name_key(category) = os_name_key(p_new) and v_line is null));
  else
    v_kept := jsonb_build_object('was', v_kept) || v_kept;   -- only capitals or spaces: still the same ones
  end if;
  with hit as (select id, subsystem, subsystem_id from requests
               where os_name_key(subsystem) = os_name_key(p_old) and (subsystem_id = p_sub or (p_kind = 'linked' and subsystem_id is null))
                 and not coalesce(v_kept #> '{was,named}', '[]') ? id::text for update),
       done as (update requests r set subsystem = p_new, subsystem_id = p_sub from hit where r.id = hit.id)
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', subsystem, 'sub', subsystem_id)), '[]') into v_reqs from hit;
  if v_back then   -- as each one had it ("Solar  array")
    update requests r set subsystem = x.name from jsonb_to_recordset(v_last.before -> 'requests') x(id uuid, name text), jsonb_to_recordset(v_reqs) h(id uuid)
    where r.id = x.id and r.id = h.id and r.subsystem <> x.name and os_name_key(x.name) = os_name_key(p_new);
    update org_name_changes set undone_at = now() where id = v_last.id;
  end if;

  if not v_exact or v_last.before ->> 'budget' = 'renamed' then
    v_budget := org_budget_line_renamed(p_old, p_new, v_both and not v_exact, v_kept -> 'was');
  end if;
  if v_exact then
    foreach k in array array['workflow', 'appearance'] loop
      update app_settings set value = (v_last.before -> k) #- '{budgets,rev}', updated_at = now(), updated_by = auth.uid()
      where key = k and jsonb_typeof(v_last.before -> k) = 'object' and value #- '{budgets,rev}' <> (v_last.before -> k) #- '{budgets,rev}';
    end loop;
  else
    update app_settings set value = org_rules_renamed(value, p_old, p_new, v_both), updated_at = now(), updated_by = auth.uid()
      where key = 'workflow' and value <> org_rules_renamed(value, p_old, p_new, v_both);

    v_colors := v_look #> '{optionColors,subsystem}';
    if v_colors ? p_old and not v_colors ? p_new then
      update app_settings set value = jsonb_set(value, '{optionColors,subsystem}', (case when v_both then v_colors else v_colors - p_old end) || jsonb_build_object(p_new, v_colors -> p_old)),
        updated_at = now(), updated_by = auth.uid() where key = 'appearance';
    end if;
  end if;

  -- saved filters and links in browsers still have the old name: this says what it is now
  v_map := coalesce(v_form -> 'renamedSubsystems', '{}');
  v_map := coalesce((select jsonb_object_agg(key, case when value = p_old then p_new else value end) from jsonb_each_text(v_map)), '{}') - p_new;
  if not v_both then v_map := v_map || jsonb_build_object(p_old, p_new); end if;
  update app_settings set value = case when v_exact then v_last.before -> 'form' else org_form_renamed(value, p_old, p_new, v_both) end || jsonb_build_object('renamedSubsystems', v_map),
    updated_at = now(), updated_by = auth.uid() where key = 'form';
  perform set_config('onesolar.org_rename', '', true);

  insert into org_name_changes (kind, subsystem_id, old_name, new_name, changed_by, changed_by_name, before, after_hash)
  values (p_kind, p_sub, p_old, p_new, auth.uid(), coalesce(my_display_name(), ''),
          jsonb_build_object('requests', v_reqs, 'form', v_form, 'workflow', v_flow, 'appearance', v_look, 'budget', coalesce(v_budget, ''), 'kept', v_kept - 'was'), org_settings_hash())
  returning id into v_id;
  return v_id;
end;
$function$;

select public.migration_done(172, '172_trip_purchases.sql');
