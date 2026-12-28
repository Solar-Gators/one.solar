select public.migration_begin(144);

-- 144: a refund knows its order. !! 144 IS A STAND-IN NUMBER, after 143_same_numbers.sql: give both their real ones before pushing.
--
-- "Record a refund" on Finances adds a line of its own with a minus amount. When its order was cancelled afterwards, the whole order
-- left the budget and the minus line stayed: the budget got the money back twice. Now the line says which order it's for, and it
-- counts only while that order does. So cancelling takes off what wasn't refunded yet, and putting the order back counts both again.
--
-- No saved row changes. A refund from before has only the order's number in its text, and is recognised by it: that also puts
-- right a season that ended, where an order was refunded and then cancelled.

alter table public.finance_purchases add column if not exists refund_of uuid;   -- no foreign key: an order can be deleted, its refund stays
comment on column public.finance_purchases.refund_of is 'The request this line is a refund of (144). Empty on older refunds: refund_orders() finds those by the number in their text.';
create index if not exists finance_purchases_refund_of_idx on public.finance_purchases (refund_of) where refund_of is not null;

-- Every refund of an order: its line, the order, and the order's status now ('gone' when it was deleted). Lines from before, and late
-- refunds of a season that ended, have only the order's number in their text, the one it has or had (106), also of an order that
-- was deleted (025). Which lines are refunds: those whose text starts with "Refund", and the late refunds. Any other minus line
-- that names an order (money moved, a credit) is left alone. Which order: the page always wrote "Refund: <number> <title>", and a
-- title can name another order, so after "Refund: " only the number right behind it counts; other texts have to name exactly one.
create or replace function public.refund_orders()
returns table (id uuid, request_id uuid, request_number text, status text)
language sql stable security definer set search_path = public, pg_temp
as $$
  with orders as (
    select r.id, r.request_number as number, r.former_numbers as had, r.status, true as here from requests r
    union all
    select (d.snapshot -> 'request' ->> 'id')::uuid, d.request_number,
      array(select jsonb_array_elements_text(case when jsonb_typeof(d.snapshot -> 'request' -> 'former_numbers') = 'array' then d.snapshot -> 'request' -> 'former_numbers' else '[]' end)), 'gone', false
    from deleted_requests d where not exists (select 1 from requests r where r.id::text = d.snapshot -> 'request' ->> 'id')
  ), named as (
    select p.id, upper(m[1]) as number
    from finance_purchases p cross join lateral regexp_matches(p.description,
      case when p.description ~* '^\s*refund: ' then '^\s*refund:\s+' else '' end || '([[:alnum:]]+(?:-[[:alnum:]]+)*-[0-9]+)(?![[:alnum:]])', 'gi') m
    where p.request_id is null and p.refund_of is null and p.amount < 0
      and (p.description ~* '^\s*refund' or exists (select 1 from season_late l where l.row_id = p.id and l.kind = 'refund'))
  ), found as (   -- the number an order has now goes before one it had, and an order that is there before a deleted one
    select n.id as line, o.*, rank() over (partition by n.id, n.number order by o.here desc, upper(o.number) = n.number desc) as best
    from named n join orders o on upper(o.number) = n.number or n.number = any(o.had)
  )
  select p.id, p.refund_of, coalesce(r.request_number, ''), coalesce(r.status, 'gone')
  from finance_purchases p left join requests r on r.id = p.refund_of
  where p.request_id is null and p.refund_of is not null and p.amount < 0
  union all
  select f.line, (array_agg(f.id))[1], min(f.number), min(f.status)
  from found f where f.best = 1 group by f.line having count(distinct f.id) = 1;
$$;
revoke execute on function public.refund_orders() from public, anon, authenticated;

-- The same for Finances (and what an AI reads for someone who sees Finances): [{ id, request_id, number, status }]. Nothing for anyone else.
create or replace function public.finance_refunds()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select case when sees_finances() then coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'request_id', x.request_id, 'number', x.request_number, 'status', x.status)) from refund_orders() x), '[]') else '[]' end;
$$;

-- What to say before cancelling: what was refunded already, and what is here already. refunded is null for who doesn't see Finances.
create or replace function public.cancel_facts(p_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform require_permission('request.order');
  if not exists (select 1 from requests where id = p_id) then raise exception 'Request not found.'; end if;
  return jsonb_build_object('total', round(request_total(p_id), 2),
    'refunded', case when sees_finances() then (select coalesce(-sum(p.amount), 0) from refund_orders() x join finance_purchases p on p.id = x.id where x.request_id = p_id and p.dept_status <> 'cancelled') end,
    'here', (select coalesce(jsonb_agg(i.item_name order by i.position), '[]') from request_items i where i.request_id = p_id and (i.arrived_on is not null or inv_order_received(i.id) > 0)));
end;
$$;
revoke execute on function public.finance_refunds(), public.cancel_facts(uuid) from public, anon;
grant execute on function public.finance_refunds(), public.cancel_facts(uuid) to authenticated;

-- A line of its own can say which order it's a refund of (refund_of); the rest is as in 137.
create or replace function public.save_purchase(p_id uuid, p_fields jsonb)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id      uuid := p_id;
  v_row     finance_purchases;
  v_request uuid;
  v_amount  text := nullif(trim(coalesce(p_fields ->> 'amount', '')), '');
  v_step    text := p_fields ->> 'dept_status';
  v_sub     uuid := nullif(p_fields ->> 'subsystem_id', '')::uuid;
  v_div     uuid := nullif(p_fields ->> 'division_id', '')::uuid;
  v_refund  uuid := nullif(p_fields ->> 'refund_of', '')::uuid;
begin
  if not has_permission('finances.edit') and not has_permission('request.order') then
    raise exception 'Your role does not allow this action (finances.edit).';
  end if;
  if v_amount is not null and v_amount !~ '^-?\d+(\.\d{1,2})?$' then
    raise exception 'The cost must be a number, like 25 or 25.99.';
  end if;
  if p_fields ? 'dept_status' and ledger_step_kind(v_step) is null then
    raise exception 'Unknown status.';
  end if;

  if v_id is null then
    v_request := nullif(p_fields ->> 'request_id', '')::uuid;
    if v_request is not null then
      -- One row per request: reuse it if it exists.
      select id into v_id from finance_purchases where request_id = v_request;
      if v_id is null then
        if not exists (select 1 from requests where id = v_request) then raise exception 'Request not found.'; end if;
        insert into finance_purchases (request_id, season, updated_by)
        values (v_request, (select season from requests where id = v_request), auth.uid())
        returning id into v_id;
      end if;
    else
      perform require_permission('finances.edit');
      insert into finance_purchases (season, updated_by)
      values (coalesce(nullif(p_fields ->> 'season', ''), (select value ->> 'season' from app_settings where key = 'general'), ''), auth.uid())
      returning id into v_id;
    end if;
  end if;

  select * into v_row from finance_purchases where id = v_id;
  if not found then raise exception 'That purchase was deleted by someone else. Reload the page.'; end if;

  if v_row.request_id is not null then
    if v_step = 'cancelled' then
      raise exception 'Cancel the request itself instead (it asks why and tells the requester).';
    end if;
    if v_step = 'paid' then
      raise exception 'Paid is for purchases added on Finances. Mark a request Ordered or Received from its own page.';
    end if;
    if p_fields ? 'dept_status' and ledger_step_kind(v_step) <> 'pipeline' then
      raise exception 'Mark the request Ordered or Received from its own page (it records the date and ticket number).';
    end if;
    update finance_purchases set
      category    = case when p_fields ? 'category' then left(trim(p_fields ->> 'category'), 80) else category end,
      dept        = case when p_fields ? 'dept' then left(trim(p_fields ->> 'dept'), 20) else dept end,
      dept_status = case when p_fields ? 'dept_status' then v_step else dept_status end,
      notes       = case when p_fields ? 'notes' then left(p_fields ->> 'notes', 2000) else notes end,
      updated_at  = now(), updated_by = auth.uid()
    where id = v_id;
  else
    perform require_permission('finances.edit');
    if v_refund is not null and not exists (select 1 from requests where id = v_refund) then raise exception 'Request not found.'; end if;
    if v_sub is not null then
      select division_id into v_div from org_subsystems where id = v_sub;
      if not found then raise exception 'That subsystem isn''t there any more. Reload the page.'; end if;
    elsif v_div is not null and not exists (select 1 from org_divisions where id = v_div) then
      raise exception 'That division isn''t there any more. Reload the page.';
    end if;
    update finance_purchases set
      vendor       = case when p_fields ? 'vendor' then left(trim(coalesce(p_fields ->> 'vendor', '')), 120) else vendor end,
      division_id  = case when p_fields ? 'subsystem_id' or p_fields ? 'division_id' then v_div else division_id end,
      subsystem_id = case when p_fields ? 'subsystem_id' or p_fields ? 'division_id' then v_sub else subsystem_id end,
      description  = case when p_fields ? 'description' then left(trim(p_fields ->> 'description'), 300) else description end,
      amount       = case when p_fields ? 'amount' then v_amount::numeric else amount end,
      category     = case when p_fields ? 'category' then left(trim(p_fields ->> 'category'), 80) else category end,
      dept         = case when p_fields ? 'dept' then left(trim(p_fields ->> 'dept'), 20) else dept end,
      dept_status  = case when p_fields ? 'dept_status' then v_step else dept_status end,
      order_number = case when p_fields ? 'order_number' then left(trim(p_fields ->> 'order_number'), 60) else order_number end,
      purchased_on = case when p_fields ? 'purchased_on' then nullif(p_fields ->> 'purchased_on', '')::date else purchased_on end,
      notes        = case when p_fields ? 'notes' then left(p_fields ->> 'notes', 2000) else notes end,
      refund_of    = case when p_fields ? 'refund_of' then v_refund else refund_of end,
      season       = case when p_fields ? 'season' and p_fields ->> 'season' <> '' then p_fields ->> 'season' else season end,
      updated_at   = now(), updated_by = auth.uid()
    where id = v_id;
  end if;
  return v_id;
end;
$$;

-- A refund counts only while its order does.
create or replace function public.budget_counted(p_field text, p_season text, p_except uuid default null)
returns TABLE(line text, used numeric, pending numeric)
language sql stable security definer set search_path = public, pg_temp
as $$
  select x.line, coalesce(sum(x.amount) filter (where not x.waiting), 0), coalesce(sum(x.amount) filter (where x.waiting), 0)
  from (
    select lower(trim(request_category(r.id, p_field))) as line, request_total(r.id) as amount, r.status = 'Submitted' as waiting
    from requests r
    where r.season = p_season and r.status in ('Submitted', 'Approved', 'Ordered', 'Received') and r.id is distinct from p_except
    union all
    select lower(trim(p.category)), p.amount, false
    from finance_purchases p
    where p.season = p_season and p.request_id is null and p.dept_status <> 'cancelled'
      and p.id not in (select f.id from refund_orders() f where f.status not in ('Approved', 'Ordered', 'Received'))
  ) x
  where x.line <> ''
  group by x.line;
$$;

-- The same for what an AI is told.
create or replace function public.ai_spending(a jsonb, p_org jsonb, p_season text, p_finances boolean)
returns jsonb
language plpgsql stable set search_path = public, pg_temp
as $$
declare v_by text := coalesce(a ->> 'by', 'category'); v_from date := nullif(a ->> 'from', '')::date; v_to date := nullif(a ->> 'to', '')::date; v jsonb;
begin
  with aside as materialized (   -- 144: refunds of orders that don't count any more
    select (x ->> 'id')::uuid as id from jsonb_array_elements(case when p_finances then finance_refunds() else '[]' end) x where x ->> 'status' not in ('Approved', 'Ordered', 'Received')),
  q as materialized (
    select o.id, o.request_number, o.title, o.requester, o.status = 'Submitted' as waiting, coalesce(i.order_date, os_day(o.created_at)) as day,
      case when p_finances then ai_order_line(o) else btrim(coalesce(o.data ->> coalesce((select nullif(value -> 'budgets' ->> 'field', '') from app_settings where key = 'workflow_open'), 'budget_line'), '')) end as line,
      coalesce((select s.name from org_subsystems s where s.id = ai_order_sub(o)), btrim(o.subsystem)) as sub
    from requests o left join order_information i on i.request_id = o.id
    where (p_season = 'all' or o.season = p_season) and o.status in ('Submitted', 'Approved', 'Ordered', 'Received') and (p_org is null or ai_order_in(o, p_org))),
  m as (
    select 'o' || q.id as ref, q.waiting, q.day, q.line, q.sub, btrim(x.vendor) as vendor, q.requester as person, q.request_number || ' · ' || left(q.title, 80) as thing,
      order_line_total(x.quantity, x.unit_price) + coalesce(x.shipping_cost, 0) as amount
    from q join request_items x on x.request_id = q.id
    union all
    select 'p' || p.id, false, p.purchased_on, btrim(p.category), coalesce((select s.name from org_subsystems s where s.id = p.subsystem_id), (select d.name from org_divisions d where d.id = p.division_id), ''), btrim(coalesce(p.vendor, '')), '', left(p.description, 80), p.amount
    from finance_purchases p where p_finances and p.request_id is null and p.dept_status <> 'cancelled' and p.id not in (select id from aside) and (p_season = 'all' or p.season = p_season)
      and (p_org is null or case when p.division_id is not null then coalesce(p_org -> 'subs' ? p.subsystem_id::text, false) or coalesce((p_org ->> 'division')::uuid = p.division_id, false) else ai_plain_key(p.category) = p_org ->> 'key' end)),
  f as (
    select *, coalesce(nullif(case v_by when 'category' then line when 'subsystem' then sub when 'vendor' then vendor when 'month' then to_char(day, 'YYYY-MM') when 'person' then person else thing end, ''), 'Not said') as name from m
    where (v_from is null or day >= v_from) and (v_to is null or day <= v_to)
      and (a ->> 'category' is null or lower(line) = lower(btrim(a ->> 'category'))) and (a ->> 'vendor' is null or ai_same_vendor(vendor, a ->> 'vendor'))),
  g as (   -- a vendor goes by its usual spelling: a name before a web address, then the one used most
    select case when v_by = 'vendor' then (array_agg(name order by name ~ '\.[a-z]{2,4}$', used desc, name))[1] else min(name) end as name, round(coalesce(sum(amount) filter (where not waiting), 0), 2) as spent, round(coalesce(sum(amount) filter (where waiting), 0), 2) as waiting, count(distinct ref) as purchases,
      row_number() over (order by case when v_by = 'month' then min(name) end desc, sum(amount) desc, min(name)) as n
    from (select *, count(*) over (partition by name) as used from f) f group by case when v_by = 'vendor' then coalesce(nullif(ai_vendor_key(name), ''), lower(name)) else lower(name) end)
  select jsonb_build_object('season', p_season, 'by', v_by, 'spent', (select round(coalesce(sum(amount) filter (where not waiting), 0), 2) from f), 'waiting_for_approval', (select round(coalesce(sum(amount) filter (where waiting), 0), 2) from f),
      'purchases', (select count(distinct ref) from f), 'rows', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'spent', spent, 'waiting', waiting, 'purchases', purchases) order by n), '[]') from g where n <= 20))
    || case when (select count(*) from g) > 20 then (select jsonb_build_object('the_rest', jsonb_build_object('groups', count(*), 'spent', sum(spent), 'waiting', sum(waiting))) from g where n > 20) else '{}' end
    || jsonb_build_object('counts', case when p_finances then 'Orders, and purchases added in Finances (those have no person, and a vendor or subsystem only where the Treasurer filled it in).' else 'Orders only: this person doesn''t see Finances, or the team left it out for AIs.' end)
  into v;
  return v;
end;
$$;

select public.migration_done(144, '144_refunds_of_orders.sql');
