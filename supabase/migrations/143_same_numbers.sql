select public.migration_begin(143);

-- 143: the same number everywhere. !! 143 IS A STAND-IN NUMBER: "safer accounts" goes first and takes 142 (142_kept_free.sql
-- holds its place on this branch). Give this file the next free number before it is pushed.
--
-- One order was followed through every app, and these places said something else than its own page:
--   * a line's cost is rounded to the cent on the pages, but wasn't in the database (budgets, approvals, what an AI is told);
--   * an AI was told less money came in than Finances shows: the sponsors' money that counts toward a source was missing;
--   * an order that moved to a new season opened by its old number, but search and an AI didn't find it;
--   * the note on a new request counted parts as reserved that were already used;
--   * "Deliveries to receive" counted other lines than the list it opens;
--   * putting a cancelled order back emailed the people watching it.
-- Nothing saved is changed. Each function below is its newest version with only the lines named above it changed; who may
-- call it, and what it checks, stays as it was.

-- ---- a cent is a cent ----------------------------------------------------------------------------------------------

-- One line's cost, exactly as the pages work it out (itemTotal in orders/js/ui.js): double precision, half a cent up. numeric
-- would say $1.01 for 1.005, where a browser says $1.00.
create or replace function public.order_line_total(p_quantity numeric, p_price numeric)
returns numeric
language sql immutable parallel safe set search_path = public, pg_temp
as $$
  select (floor(coalesce(p_quantity, 0)::float8 * coalesce(p_price, 0)::float8 * 100 + 0.5) / 100)::numeric;
$$;
revoke execute on function public.order_line_total(numeric, numeric) from public, anon;
grant execute on function public.order_line_total(numeric, numeric) to authenticated;   -- what an AI reads runs as the person

-- Was: the lines added up, then never rounded.
create or replace function public.request_total(p_request_id uuid)
returns numeric
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(sum(order_line_total(quantity, unit_price) + coalesce(shipping_cost, 0)), 0)
  from request_items where request_id = p_request_id;
$$;

-- The total before a change is worked out the same way, or a change that never happened would show up.
create or replace function public.request_changes_since(p_id uuid, p_seen_at timestamp with time zone)
returns text[]
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_seen  timestamptz := date_trunc('milliseconds', p_seen_at);   -- browsers keep milliseconds
  v_old   jsonb;
  v_was   numeric;
  v_now   numeric := request_total(p_id);
  v_out   text[] := '{}';
  v_event request_events;
  v_found boolean := false;
begin
  for v_event in
    select * from request_events
    where request_id = p_id and date_trunc('milliseconds', created_at) > v_seen
      and kind in ('submitted', 'resubmitted', 'edited', 'items_edited', 'budget_line')
      and actor_id is distinct from auth.uid()   -- your own change never counts (as in assert_unchanged)
    order by id
  loop
    v_found := true;
    if v_event.kind in ('edited', 'items_edited') then   -- 126: the Treasurer's edit (its last line is the old and new total)
      v_out := v_out || v_event.changes;
    elsif v_event.kind = 'budget_line' then
      v_out := array_append(v_out, format('Budget line: %s → %s', coalesce(nullif(v_event.changes[1], ''), '(blank)'),
                                                                 coalesce(nullif(v_event.changes[2], ''), '(blank)')));
    else
      -- Submitted again: compare with the version they had open, however many times it changed in between.
      v_out := '{}';
      select snapshot into v_old from request_events
      where request_id = p_id and snapshot is not null and date_trunc('milliseconds', created_at) <= v_seen
      order by id desc limit 1;
      if v_old is not null then
        v_out := describe_request_changes(v_old, v_event.snapshot, (select value from app_settings where key = 'form'));
        select coalesce(sum(order_line_total((i ->> 'quantity')::numeric, (i ->> 'unit_price')::numeric)
                            + coalesce((i ->> 'shipping_cost')::numeric, 0)), 0)
          into v_was from jsonb_array_elements(coalesce(v_old -> 'items', '[]')) i;
      end if;
    end if;
  end loop;
  if not v_found then return null; end if;
  if round(v_was, 2) <> round(v_now, 2) then
    v_out := format('Total: %s → %s', fmt_money(v_was), fmt_money(v_now)) || v_out;
  end if;
  if cardinality(v_out) = 0 then v_out := array['It was withdrawn and submitted again.']; end if;
  return v_out;
end;
$$;

-- What an AI is told about spending: each line rounded (the "amount" line).
create or replace function public.ai_spending(a jsonb, p_org jsonb, p_season text, p_finances boolean)
returns jsonb
language plpgsql stable set search_path = public, pg_temp
as $$
declare v_by text := coalesce(a ->> 'by', 'category'); v_from date := nullif(a ->> 'from', '')::date; v_to date := nullif(a ->> 'to', '')::date; v jsonb;
begin
  with q as materialized (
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
    from finance_purchases p where p_finances and p.request_id is null and p.dept_status <> 'cancelled' and (p_season = 'all' or p.season = p_season)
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

-- ---- what an AI is told about money coming in -----------------------------------------------------------------------

-- The sources as Finances shows them (fundAmounts and seasonFunding in orders/js): the sponsor cards that count toward one add to
-- it, and paid or promised cards that count toward none are a line of their own. Parts and discounts aren't money, so not in either.
-- It runs as the person: someone who can't open the Sponsors board gets the sources alone, as on their Finances page.
create or replace function public.ai_funding(p_season text, p_sponsors boolean)
returns jsonb
language sql stable set search_path = public, pg_temp
as $$
  with stages as (
    select s ->> 'key' as key, s ->> 'kind' in ('received', 'done') as paid
    from app_settings, jsonb_array_elements(case when jsonb_typeof(value -> 'stages') = 'array' then value -> 'stages' else '[]' end) s
    where app_settings.key = 'sponsors' and (s ->> 'kind' in ('received', 'done')
      or (coalesce(nullif(s ->> 'kind', ''), 'open') = 'open' and concat_ws(' ', s ->> 'key', s ->> 'label') ~* 'commit|pledge|promis'))
  ), cards as (
    select c.fund_id, coalesce(c.amount, 0) as amount, t.paid, coalesce(c.kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)' as gift
    from sponsor_cards c join stages t on t.key = c.stage where p_sponsors and c.season = p_season
  ), funds as (
    select f.*, coalesce(f.received, 0) + coalesce(x.paid, 0) as came, coalesce(x.due, 0) as due, x.n
    from finance_funds f cross join lateral (
      select count(*) as n, sum(c.amount) filter (where c.paid) as paid, sum(c.amount) filter (where not c.paid) as due
      from cards c where c.fund_id = f.id and (not c.gift or coalesce(f.kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)')) x
    where f.season = p_season
  ), loose as (
    select coalesce(sum(amount), 0) as expected, coalesce(sum(amount) filter (where paid), 0) as received
    from cards c where not c.gift and not exists (select 1 from funds f where f.id = c.fund_id)
  )
  select coalesce((select jsonb_agg(jsonb_build_object('name', name, 'kind', kind, 'expected', case when n = 0 then expected else greatest(coalesce(expected, 0), came + due) end,
      'received', case when n = 0 then received else came end) order by position) from funds), '[]')
    || (select case when expected > 0 then jsonb_build_array(jsonb_build_object('name', 'Sponsors board', 'kind', 'Sponsorship', 'expected', expected, 'received', received)) else '[]' end from loose);
$$;
revoke execute on function public.ai_funding(text, boolean) from public, anon;
grant execute on function public.ai_funding(text, boolean) to authenticated;

-- Two things: list_orders and get_order round each line (order_line_total), and budget_summary's "funding" is ai_funding().
create or replace function public.ai_read(p_tool text, a jsonb)
returns jsonb
language plpgsql stable set search_path = public, pg_temp
as $$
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
        || (select coalesce(jsonb_agg(r), '[]') from (select 'request' as kind, request_number as id, request_number || ' · ' || title as title, status as sub from requests where ai_has(title, w) order by created_at desc limit 20) r);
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
      select o.request_number as number, left(o.title, 120) as title, o.status, o.requester, o.subsystem, nullif(ai_order_line(o), '') as category, o.priority, o.needed_by, o.season, os_day(o.created_at) as asked,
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
    return (select jsonb_build_object('id', o.id, 'number', o.request_number, 'title', o.title, 'status', o.status, 'requester', o.requester, 'subsystem', o.subsystem, 'priority', o.priority,
        'needed_by', o.needed_by, 'justification', left(o.justification, 4000), 'season', o.season, 'created', o.created_at,
        'total', (select coalesce(sum(order_line_total(quantity, unit_price) + coalesce(shipping_cost, 0)), 0) from request_items x where x.request_id = o.id),
        'items', (select coalesce(jsonb_agg(jsonb_build_object('name', x.item_name, 'vendor', x.vendor, 'part_number', x.part_number, 'link', ai_link(x.product_link), 'quantity', x.quantity, 'unit_price', x.unit_price, 'shipping', x.shipping_cost, 'arrived_on', x.arrived_on) order by x.position), '[]')
          from (select * from request_items x where x.request_id = o.id order by x.position limit 50) x),
        'decisions', (select coalesce(jsonb_agg(jsonb_build_object('by', x.approver, 'decision', x.decision, 'comment', left(x.comment, 1000), 'at', x.created_at) order by x.created_at), '[]') from approvals x where x.request_id = o.id),
        'ordered', (select jsonb_build_object('on', x.order_date, 'order_number', x.department_order_number, 'received', x.received_date) from order_information x where x.request_id = o.id),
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
$$;

-- ---- an order by the number it had before (106: former_numbers) -------------------------------------------------------

-- The number it has now comes first.
create or replace function public.ai_order(p_id text)
returns uuid
language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid;
begin
  select id into v from requests where upper(request_number) = upper(btrim(p_id)) or id::text = lower(btrim(p_id)) limit 1;
  if v is null then select id into v from requests where upper(btrim(p_id)) = any(former_numbers) limit 1; end if;   -- it moved to a new season
  if v is null then raise exception 'There is no order "%" that this person can see.', left(p_id, 60); end if;
  return v;
end;
$$;

-- Orders (the first block) are also found by a number they had.
create or replace function public.search_everything(p_q text, p_limit integer default 5)
returns jsonb
language plpgsql stable set search_path = public, pg_temp
as $$
declare
  q   text := lower(trim(coalesce(p_q, '')));
  n   int  := least(greatest(coalesce(p_limit, 5), 1), 20);
  out jsonb := '[]'::jsonb;
  part jsonb;
begin
  if length(q) < 2 or length(q) > 100 then return out; end if;

  -- rank: 0 = the number / key / name starts with it, 1 = contains it
  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'request' as kind, request_number as id, request_number || ' · ' || coalesce(nullif(title, ''), 'Untitled request') as title, status as sub
      from requests
      where strpos(lower(request_number), q) > 0 or strpos(lower(title), q) > 0
         or exists (select 1 from unnest(former_numbers) old where strpos(lower(old), q) > 0)   -- 143: it moved to a new season
      order by (lower(request_number) like q || '%' or lower(title) like q || '%') desc, created_at desc
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- 096: people on the team (row-level security: a guest only reads their own row)
  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'person' as kind, p.id::text as id, coalesce(nullif(p.full_name, ''), p.email) as title,
             (select s.name from person_org o join org_subsystems s on s.id = o.subsystem_id where o.user_id = p.id order by o.main desc limit 1) as sub
      from profiles p
      where is_member() and is_member(p.id) and (strpos(lower(p.full_name), q) > 0 or strpos(lower(split_part(p.email, '@', 1)), q) > 0)
      order by (lower(p.full_name) like q || '%' or lower(p.full_name) like '% ' || q || '%') desc, p.full_name
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'part' as kind, id::text as id, name as title, sku as sub
      from inventory_items
      where status <> 'archived' and (strpos(lower(sku), q) > 0 or strpos(lower(name), q) > 0 or strpos(lower(mpn), q) > 0)
      order by (lower(sku) like q || '%' or lower(name) like q || '%') desc, name
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'sponsor' as kind, id::text as id, name as title, nullif(concat_ws(' · ', nullif(season, ''), nullif(stage, '')), '') as sub
      from sponsor_cards
      where strpos(lower(name), q) > 0 or strpos(lower(contact_name), q) > 0
      order by (lower(name) like q || '%') desc, season desc, name
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'project' as kind, key as id, name as title, key as sub
      from pm_projects
      where strpos(lower(key), q) > 0 or strpos(lower(name), q) > 0
      order by (lower(key) like q || '%' or lower(name) like q || '%') desc, name
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'item' as kind, i.key as id, i.key || ' · ' || i.title as title, case when h.top then i.category else 'In ' || h.place || ': ' || h.words end as sub
      from (
        select x.id, true as top, null::text as place, null::text as words from pm_items x where strpos(lower(x.key), q) > 0 or strpos(lower(x.title), q) > 0
        union all   -- 139: what's written in it (pm_find_text looks only where this person may), when its name doesn't say it already
        select f.item_id, false, f.place, f.words from pm_find_text(q, null) f
        where not exists (select 1 from pm_items y where y.id = f.item_id and (strpos(lower(y.key), q) > 0 or strpos(lower(y.title), q) > 0))) h
      join pm_items i on i.id = h.id
      order by h.top desc, (lower(i.key) like q || '%' or lower(i.title) like q || '%') desc, (i.category = 'done'), i.updated_at desc
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'event' as kind, id::text as id, title, to_char(starts_at at time zone 'America/New_York', 'Mon DD, YYYY') as sub
      from ev_events
      where kind = 'event' and (strpos(lower(title), q) > 0 or strpos(lower(location), q) > 0)
      order by (lower(title) like q || '%') desc, starts_at desc
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;


  begin
    out := out || public.search_events_extra(p_q, n);
  exception when insufficient_privilege or undefined_table or undefined_column or undefined_function then null;
  end;
  return out;
end;
$$;

-- ---- parts ----------------------------------------------------------------------------------------------------------

-- "reserved" is what's still needed, as inventory_reserved() has it since 122: not what was used already.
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
    where r.status in ('Submitted', 'Changes Requested', 'Approved', 'Ordered')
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

-- waitingLines counts exactly the lines on the Receive page (inventory_order_lines): ordered ones not put away yet, ticked as
-- arrived or not, and what's missing of a delivery that was only partly put away before the order was marked received.
create or replace function public.inventory_overview()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_s     jsonb := inv_settings();
  v_warn  int := coalesce((v_s ->> 'expiryWarnDays')::int, 30);
  v_items jsonb;
  v_lots  jsonb;
  v_lines int;
begin
  perform inv_require(array['inventory.view', 'inventory.use', 'inventory.receive', 'inventory.count', 'inventory.manage']);
  select coalesce(jsonb_agg(to_jsonb(x) order by x.name), '[]') into v_items from (
    select i.id, i.sku, i.name, i.category_id, i.manufacturer, i.mpn, i.unit, i.decimals, i.status, i.reorder_point, i.reorder_qty,
           i.unit_cost, i.count_class, i.track_lots, i.hazardous, i.default_location_id, i.image_url, i.description,
           coalesce(s.on_hand, 0) on_hand, coalesce(s.available, 0) available, coalesce(s.quarantined, 0) quarantined,
           coalesce(s.unusable, 0) unusable, coalesce(s.locations, 0) locations,
           coalesce(o.on_order, 0) on_order, coalesce(o.requested, 0) requested,
           lc.last_counted,
           lc.last_counted is null or lc.last_counted < now() - make_interval(days => coalesce((v_s -> 'countDays' ->> i.count_class)::int, 180)) count_due,
           (select min(l.expires_on) from inventory_lots l where l.item_id = i.id
              and exists (select 1 from inventory_stock st where st.lot_id = l.id and st.qty > 0)) next_expiry
    from inventory_items i
    left join lateral (
      select sum(st.qty) on_hand,
             sum(st.qty) filter (where st.status = 'available' and (st.lot_id is null or inv_lot_problem(l) is null)) available,
             sum(st.qty) filter (where st.status = 'quarantine') quarantined,
             sum(st.qty) filter (where st.status = 'available' and st.lot_id is not null and inv_lot_problem(l) is not null) unusable,
             count(distinct st.location_id) filter (where st.qty > 0) locations
      from inventory_stock st left join inventory_lots l on l.id = st.lot_id where st.item_id = i.id
    ) s on true
    left join lateral (
      select sum(greatest(coalesce(ri.quantity, 0) - coalesce(g.got, 0), 0) * lk.units_per) filter (where r.status = 'Ordered') on_order,
             sum(coalesce(ri.quantity, 0) * lk.units_per) filter (where r.status in ('Submitted', 'Approved')) requested
      from inventory_order_links lk
      join request_items ri on ri.id = lk.request_item_id
      join requests r on r.id = ri.request_id
      left join lateral (select sum(rc.qty_order) got from inventory_receipts rc where rc.request_item_id = ri.id and rc.reversed_at is null) g on true
      where lk.item_id = i.id
    ) o on true
    left join lateral (select inv_last_counted(i.id) last_counted) lc on true
    where i.status <> 'archived' or coalesce(s.on_hand, 0) > 0
  ) x;

  select coalesce(jsonb_agg(jsonb_build_object('lot_id', l.id, 'item_id', l.item_id, 'lot', inv_lot_label(l), 'expires_on', l.expires_on,
                                               'retest_on', l.retest_on, 'condition', l.condition, 'qty', q.qty, 'problem', inv_lot_problem(l))
                            order by least(l.expires_on, l.retest_on) nulls last), '[]')
  into v_lots
  from inventory_lots l
  join lateral (select sum(st.qty) qty from inventory_stock st where st.lot_id = l.id) q on q.qty > 0
  where l.condition <> 'good' or l.expires_on <= os_today() + v_warn or l.retest_on <= os_today() + v_warn;

  select count(*) into v_lines from request_items ri join requests r on r.id = ri.request_id
  cross join lateral (select inv_order_received(ri.id) got) g
  where coalesce(ri.quantity, 0) > g.got and (r.status = 'Ordered' or (r.status = 'Received' and g.got > 0));

  return jsonb_build_object('items', v_items, 'lots', v_lots, 'waitingLines', v_lines, 'today', os_today(), 'settings', v_s);
end;
$$;

-- ---- putting a cancelled order back ----------------------------------------------------------------------------------

-- Without a message to anyone, as docs/orders.md says: the switch undo_received() uses.
create or replace function public.restore_request(p_id uuid)
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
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
  v_to := case when exists (select 1 from order_information where request_id = p_id) then 'Ordered' else 'Approved' end;
  insert into request_events (request_id, kind, actor_id, actor_name, note)
  values (p_id, 'restored', auth.uid(), my_display_name(), v_to);
  perform set_config('sg.quiet_status', 'on', true);
  update requests set status = v_to, updated_at = now() where id = p_id;
  perform set_config('sg.quiet_status', '', true);
  -- A "Cancelled" message that hasn't gone out yet no longer applies.
  update notification_outbox set status = 'cancelled', error = 'The request was restored before this was sent.'
  where request_id = p_id and event = 'cancelled' and status = 'pending';
  return v_to;
end;
$$;

select public.migration_done(143, '143_same_numbers.sql');
