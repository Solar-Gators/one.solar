-- 137: purchases in Finances: who sold it and who it was for, and several changed at once.
--
-- A purchase added in Finances can say who sold it and which subsystem (or whole division) it was for. Both are optional, and an
-- order still says its own. And different spellings of one store ("Amazon", "amazon.com") count as one when an AI adds up spending.
--
-- Finances changes several purchases at once (mark them sent, one category, who they're for, one receipt for all).
-- Each function runs the ones that change a single purchase, so every check on who may do what stays there. All of them
-- change or none does. Nothing that is already saved changes.
select public.migration_begin(137);


-- (vendor may be null: a purchase deleted before this and put back has none)
alter table public.finance_purchases
  add column vendor       text default '',
  add column division_id  uuid references public.org_divisions(id) on delete set null,
  add column subsystem_id uuid references public.org_subsystems(id) on delete set null;

-- 025, plus the vendor and the subsystem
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
      season       = case when p_fields ? 'season' and p_fields ->> 'season' <> '' then p_fields ->> 'season' else season end,
      updated_at   = now(), updated_by = auth.uid()
    where id = v_id;
  end if;
  return v_id;
end;
$$;

/**
 * One store, however it's written: "Lowe's", "Lowes" and "https://www.lowes.com/x" are all "lowes". Case, spaces, signs, a web
 * address and Inc / LLC don't matter. A store whose address is shorter than its name has to be listed here. Never guesses from
 * names that only look alike.
 */
create or replace function public.ai_vendor_key(p text)
returns text language sql immutable set search_path = public, pg_temp
as $$
  select case k when 'mcmaster' then 'mcmastercarr' when 'digikeyelectronics' then 'digikey' when 'mouserelectronics' then 'mouser' when 'summitracingequipment' then 'summitracing' when 'thehomedepot' then 'homedepot' else k end
  from (select regexp_replace(regexp_replace(regexp_replace(regexp_replace(lower(btrim(coalesce(p, ''))), '^(https?://)?(www\.)?', ''),
    '^([a-z0-9-]+)\.(com|net|org|co|us|io|shop|store)(/.*)?$', '\1'), '[ ,]+(inc|llc|ltd|corp|co)\.?$', ''), '[^a-z0-9]', '', 'g') as k) x;
$$;
/** Is it the vendor asked for: the same store, or a name with those words in it? */
create or replace function public.ai_same_vendor(p text, p_asked text)
returns boolean language sql immutable set search_path = public, pg_temp
as $$ select coalesce(btrim(p), '') <> '' and (ai_vendor_key(p) = ai_vendor_key(p_asked) or ai_has(p, ai_words(p_asked))) $$;

-- 132, plus both of the above
create or replace function public.ai_spending(a jsonb, p_org jsonb, p_season text, p_finances boolean)
returns jsonb language plpgsql stable set search_path = public, pg_temp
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
      coalesce(x.quantity, 0) * coalesce(x.unit_price, 0) + coalesce(x.shipping_cost, 0) as amount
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

-- 132, except how list_orders matches a vendor
create or replace function public.ai_read(p_tool text, a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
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
        (select round(coalesce(sum(coalesce(quantity, 0) * coalesce(unit_price, 0) + coalesce(shipping_cost, 0)), 0), 2) from request_items x where x.request_id = o.id) as total, count(*) over () as "of"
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
        'total', (select coalesce(sum(coalesce(quantity, 0) * coalesce(unit_price, 0) + coalesce(shipping_cost, 0)), 0) from request_items x where x.request_id = o.id),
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
      'funding', (select coalesce(jsonb_agg(jsonb_build_object('name', f.name, 'kind', f.kind, 'expected', f.expected, 'received', f.received) order by f.position), '[]')
        from finance_funds f where f.season = (select value ->> 'season' from app_settings where key = 'general')));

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

revoke execute on function public.ai_vendor_key(text), public.ai_same_vendor(text, text) from public, anon;
grant execute on function public.ai_vendor_key(text), public.ai_same_vendor(text, text) to authenticated;

-- ==== Several at once ====


-- ---- 1. Several purchases in one go ---------------------------------------------------------------------
-- p_changes: [{ id | request_id, fields, expected }] as save_purchase_checked takes them, or for a request whose budgets
-- follow its Budget line (079) [{ request_id, line, was }]. Returns [{ id, updated_at }] in the same order.
create or replace function public.save_purchases(p_changes jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_c    jsonb;
  v_id   uuid;
  v_req  uuid;
  v_name text;
  v_was  text;
  v_out  jsonb := '[]';
begin
  if not (has_permission('finances.edit') or has_permission('request.order')) then
    raise exception 'Your role does not allow this action (finances.edit).';
  end if;
  if jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes) = 0 then raise exception 'Pick at least one purchase.'; end if;
  if jsonb_array_length(p_changes) > 200 then raise exception 'Change at most 200 purchases at once.'; end if;
  -- always in the same order, so two people doing this at once wait for each other instead of getting stuck
  perform 1 from finance_purchases where id in (select nullif(c ->> 'id', '')::uuid from jsonb_array_elements(p_changes) c) order by id for update;

  for v_c in select value from jsonb_array_elements(p_changes) loop
    v_id := nullif(v_c ->> 'id', '')::uuid;
    v_req := nullif(v_c ->> 'request_id', '')::uuid;
    if v_id is null and v_req is null then raise exception 'Pick at least one purchase.'; end if;   -- never a new, empty one
    begin
      if v_c ? 'line' then
        select coalesce(data ->> 'budget_line', '') into v_was from requests where id = v_req for update;
        if v_c ? 'was' and lower(v_was) is distinct from lower(trim(coalesce(v_c ->> 'was', ''))) then
          raise exception using errcode = 'OS409', message = 'Someone else changed its category after you opened it. Reload to see their change, then make yours again.';
        end if;
        perform set_request_budget_line(v_req, v_c ->> 'line', '');
        v_out := v_out || jsonb_build_object('id', null, 'updated_at', null);
      else
        if v_id is null and exists (select 1 from finance_purchases where request_id = v_req) then
          raise exception using errcode = 'OS409', message = 'Someone else changed it after you opened it. Reload to see their change, then make yours again.';
        end if;
        v_out := v_out || save_purchase_checked(v_id, coalesce(v_c -> 'fields', '{}') || case when v_id is null then jsonb_build_object('request_id', v_req) else '{}' end,
          nullif(v_c ->> 'expected', '')::timestamptz);
      end if;
    exception when others then
      -- say which one it was; the ones before it are taken back too
      select coalesce(r.request_number, nullif(p.description, '')) into v_name
        from (select 1) one left join finance_purchases p on p.id = v_id left join requests r on r.id = coalesce(p.request_id, v_req);
      raise exception using errcode = sqlstate, message = case when v_name is null then sqlerrm else v_name || ': ' || sqlerrm end;
    end;
  end loop;
  return v_out;
end;
$$;

-- ---- 2. One receipt for several purchases ----------------------------------------------------------------
-- The file is uploaded once, to the first one's folder (add_attachment checks that); the others list the same file. It's
-- deleted when the last of them takes it off (delete_attachment). p_owners: [{ kind: 'purchase' | 'request', id }].
create or replace function public.add_receipt_to_several(p_owners jsonb, p_path text, p_file_name text, p_size bigint, p_mime text)
returns uuid[]
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_o   jsonb;
  v_id  uuid;
  v_ids uuid[] := '{}';
begin
  if jsonb_typeof(p_owners) is distinct from 'array' or jsonb_array_length(p_owners) not between 1 and 200 then raise exception 'Pick the purchases it is for.'; end if;
  if nullif(p_path, '') is null then raise exception 'Pick a file.'; end if;
  for v_o in select value from jsonb_array_elements(p_owners) loop
    if v_o ->> 'kind' is null or v_o ->> 'kind' not in ('purchase', 'request') then raise exception 'Unknown kind of attachment.'; end if;
    if v_ids = '{}' then
      v_id := add_attachment(v_o ->> 'kind', (v_o ->> 'id')::uuid, p_path, null, p_file_name, p_size, p_mime, '');
    else
      if not attachment_access(v_o ->> 'kind', (v_o ->> 'id')::uuid, true) then raise exception 'You can''t add files here.'; end if;
      insert into attachments (request_id, finance_purchase_id, path, file_name, size, mime, label, uploaded_by, uploaded_by_name)
      select case when v_o ->> 'kind' = 'request' then (v_o ->> 'id')::uuid end, case when v_o ->> 'kind' = 'purchase' then (v_o ->> 'id')::uuid end,
             path, file_name, size, mime, label, uploaded_by, uploaded_by_name from attachments where id = v_ids[1]
      returning id into v_id;
    end if;
    v_ids := v_ids || v_id;
  end loop;
  return v_ids;
end;
$$;

-- Takes them off again together. Returns the file's path when nothing lists it any more, so the page can delete the file.
create or replace function public.take_off_receipts(p_ids uuid[])
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id   uuid;
  v_path text;
begin
  foreach v_id in array coalesce(p_ids, '{}') loop
    if exists (select 1 from attachments where id = v_id and request_id is null and finance_purchase_id is null) then raise exception 'You can''t remove this file.'; end if;
    v_path := coalesce(delete_attachment(v_id), v_path);
  end loop;
  return v_path;
end;
$$;

revoke execute on function public.save_purchases(jsonb), public.add_receipt_to_several(jsonb, text, text, bigint, text), public.take_off_receipts(uuid[]) from public, anon;
grant execute on function public.save_purchases(jsonb), public.add_receipt_to_several(jsonb, text, text, bigint, text), public.take_off_receipts(uuid[]) to authenticated;

select public.migration_done(137, '137_finance_purchases.sql');
