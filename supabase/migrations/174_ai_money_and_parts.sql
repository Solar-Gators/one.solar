-- What a person can do in Orders, Finances, Sponsors and Inventory, their AI can do too (173: one row in ai_abilities and one function each; docs/ai-access.md).
-- Rules that live only in the website's pages are kept here as well, and tests/aiMoney… and aiParts… compare each of those with the page's own code:
-- a refund is never more than what's left of the purchase, a sponsor's money has an amount, a blind count hides what was expected.
select public.migration_begin(174);

-- ---- Shared -----------------------------------------------------------------------------------------------------------

/** Did the team leave this app out for AIs? For what one app says about another. */
create or replace function public.ai_off(p_app text)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce(ai_team() -> 'apps_off' ? p_app, false) $$;

/** May this answer say something about money in Finances? */
create or replace function public.ai_fin()
returns boolean language sql stable set search_path = public, pg_temp
as $$ select sees_finances() and not ai_off('finances') $$;

create or replace function public.ai_season()
returns text language sql stable set search_path = public, pg_temp
as $$ select value ->> 'season' from app_settings where key = 'general' $$;

/** Holds a record until this change is done, so what was read is what is changed. Only for people who may change it; for anybody else it does nothing. */
create or replace function public.ai_hold(p_kind text, p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not is_member() then return; end if;
  if p_kind = 'request' then perform 1 from requests where id = p_id and (created_by = auth.uid() or has_permission('request.review') or has_permission('request.order')) for update;
  elsif p_kind = 'fund' and has_permission('finances.edit') then perform 1 from finance_funds where id = p_id for update;
  elsif p_kind = 'season' and has_permission('finances.edit') then perform 1 from finance_seasons where season = ai_season() for update;
  elsif p_kind = 'budgets' and sees_finances() and (has_permission('request.order') or has_permission('workflow.edit')) then perform 1 from app_settings where key = 'workflow' for update;
  elsif p_kind = 'part' and has_permission('inventory.manage') then perform 1 from inventory_items where id = p_id for update;
  end if;
end;
$$;

/** One record by what somebody calls it: the exact name first, else the only one with those words. p_rows: [{id, name, also}]. */
create or replace function public.ai_one(p_rows jsonb, p_said text, p_what text)
returns uuid language plpgsql immutable set search_path = public, pg_temp
as $$
declare v text := lower(btrim(coalesce(p_said, ''))); v_ids uuid[]; v_names text;
begin
  if v = '' then raise exception 'Say which %.', p_what; end if;
  select array_agg((r ->> 'id')::uuid), string_agg(r ->> 'name', '; ') into v_ids, v_names from (select r from jsonb_array_elements(p_rows) r where v in (lower(r ->> 'id'), lower(btrim(r ->> 'name')), lower(btrim(r ->> 'also'))) limit 9) x;
  if v_ids is null then
    select array_agg((r ->> 'id')::uuid), string_agg(r ->> 'name', '; ') into v_ids, v_names from (select r from jsonb_array_elements(p_rows) r where ai_has(concat_ws(' ', r ->> 'name', r ->> 'also'), ai_words(v)) limit 9) x;
  end if;
  if v_ids is null then raise exception 'There is no % "%" that this person can see.', p_what, left(p_said, 80); end if;
  if cardinality(v_ids) > 1 then raise exception 'More than one % fits "%": %. Use its id.', p_what, left(p_said, 80), left(v_names, 400); end if;
  return v_ids[1];
end;
$$;

/** Files and links on a record: names, and the address of links only. The address of an uploaded file opens it for whoever has it, so it is never given. */
create or replace function public.ai_files(p_kind text, p_id uuid)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select jsonb_agg(ai_lean(jsonb_build_object('id', x.id, 'name', coalesce(nullif(x.label, ''), nullif(x.file_name, ''), x.url), 'link', case when x.path is null then x.url end, 'uploaded', x.path is not null, 'by', x.uploaded_by_name, 'on', os_day(x.created_at))) order by x.created_at)
  from attachments x where p_id = case p_kind when 'request' then x.request_id when 'purchase' then x.finance_purchase_id when 'sponsor' then x.sponsor_card_id when 'part' then x.inventory_item_id end;
$$;

create or replace function public.ai_add_link(p_kind text, p_id uuid, a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
begin
  if a ->> 'link' !~* '^https://\S+$' then raise exception 'Links must start with https://'; end if;
  perform add_attachment(p_kind, p_id, null, btrim(a ->> 'link'), '', null, '', coalesce(a ->> 'name', ''));
  return jsonb_build_object('done', 'The link was added.');
end;
$$;

/** The purchasing steps as the Treasurer named them (settings "ledger", else the standard ones), like STEPS in orders/js/ledger.js. */
create or replace function public.ai_ledger_steps()
returns table (key text, label text, counts text, hidden boolean, n int) language sql stable set search_path = public, pg_temp
as $$
  with std(k, label, counts, n) as (values ('to_submit', 'To submit', 'pipeline', 1), ('sent', 'Request sent', 'pipeline', 2), ('dept_approved', 'Dept approved', 'pipeline', 3), ('ordered', 'Ordered', 'spent', 4),
    ('received', 'Received', 'spent', 5), ('paid', 'Paid', 'spent', 6), ('cancelled', 'Cancelled', 'none', 7)),
  saved as (select x, o::int from app_settings, jsonb_array_elements(case when jsonb_typeof(value -> 'steps') = 'array' then value -> 'steps' else '[]' end) with ordinality y(x, o) where app_settings.key = 'ledger')
  select s.x ->> 'key', coalesce(nullif(s.x ->> 'label', ''), d.label, s.x ->> 'key'), coalesce(d.counts, case when s.x ->> 'counts' = 'spent' then 'spent' else 'pipeline' end), coalesce(s.x -> 'hidden' = 'true', false), s.o
    from saved s left join std d on d.k = s.x ->> 'key'
  union all select d.k, d.label, d.counts, false, 1000 + d.n from std d where not exists (select 1 from saved s where s.x ->> 'key' = d.k);
$$;

/** A step by its name or key. */
create or replace function public.ai_ledger_step(p text)
returns text language plpgsql stable set search_path = public, pg_temp
as $$
declare v text;
begin
  select s.key into v from ai_ledger_steps() s where lower(btrim(p)) in (lower(s.label), s.key) order by s.hidden, s.n limit 1;
  if v is null then raise exception 'There is no step "%". There are: %.', left(p, 60), (select string_agg(s.label, ', ' order by s.n) from ai_ledger_steps() s where not s.hidden); end if;
  return v;
end;
$$;

/** The budget categories there are, for people who see Finances. */
create or replace function public.ai_budget_names()
returns text[] language sql stable set search_path = public, pg_temp
as $$
  select coalesce(array_agg(distinct btrim(x)), '{}') from app_settings s, lateral (select value -> 'budgets' as b) v,
    lateral (select jsonb_object_keys(coalesce(b -> 'amounts', '{}')) as x union select jsonb_object_keys(coalesce(b -> 'parents', '{}')) union select jsonb_each_text.value from jsonb_each_text(coalesce(b -> 'parents', '{}'))
      union select jsonb_array_elements_text(case when jsonb_typeof(b -> 'order') = 'array' then b -> 'order' else '[]' end)) n
  where s.key = 'workflow' and btrim(x) <> '' and sees_finances();
$$;

/** A category that exists, written as the budget writes it. '' stays ''. The page's list only offers these; the database takes anything. */
create or replace function public.ai_budget_name(p text)
returns text language plpgsql stable set search_path = public, pg_temp
as $$
declare v text; v_all text[] := ai_budget_names();
begin
  if btrim(coalesce(p, '')) = '' then return ''; end if;
  select x into v from unnest(v_all) x where lower(regexp_replace(btrim(x), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(p), '\s+', ' ', 'g')) limit 1;
  if v is null then raise exception 'There is no budget category "%". There are: %.', left(p, 80), left(array_to_string(v_all, ', '), 900); end if;
  return v;
end;
$$;

-- ---- Orders: what is shown ------------------------------------------------------------------------------------------------

/** An order and its items as they are saved: what a version stands for. */
create or replace function public.ai_order_now(p_id uuid)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select jsonb_build_object('request', to_jsonb(r), 'items', (select coalesce(jsonb_agg(to_jsonb(i) order by i.position, i.id::text), '[]') from request_items i where i.request_id = r.id)) from requests r where r.id = p_id $$;

/** Stops when the order isn't as the AI read it. Holds it from here on. */
create or replace function public.ai_order_same(p_id uuid, p_version text)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  perform ai_hold('request', p_id);
  v := ai_order_now(p_id);
  if coalesce(p_version, '') = '' then raise exception 'Look the order up first with "orders_fields" and send the "version" it gives you, so nobody''s change is lost.'; end if;
  if p_version <> ai_version(v) then raise exception 'The order was changed since you read it, so nothing was saved. Look it up again, and make your change to what is there now.' using errcode = 'OS409'; end if;
  return v;
end;
$$;

create or replace function public.ai_order_called(p_id uuid)
returns text language sql stable set search_path = public, pg_temp
as $$ select r.request_number || coalesce(': ' || nullif(r.title, ''), '') from requests r where r.id = p_id $$;

create or replace function public.ai_order_total(p_id uuid)
returns numeric language sql stable set search_path = public, pg_temp
as $$ select round(coalesce(sum(order_line_total(quantity, unit_price) + coalesce(shipping_cost, 0)), 0), 2) from request_items where request_id = p_id $$;

/** Whose turn it is, from one entry of requests_waiting(). */
create or replace function public.ai_order_who(p jsonb)
returns text language sql stable set search_path = public, pg_temp
as $$
  select case when (p ->> 'anyone')::boolean then 'any one of: ' else '' end || string_agg(f.full_name, ', ' order by f.full_name)
  from jsonb_array_elements_text(case when (p ->> 'anyone')::boolean then p -> 'can' when jsonb_array_length(coalesce(p -> 'missing', '[]')) > 0 then p -> 'missing' else p -> 'people' end) x join profiles f on f.id::text = x;
$$;

/** What get_order says besides the order itself (174). */
create or replace function public.ai_order_more(o requests, v_fin boolean, v_not jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select ai_lean(jsonb_build_object(
    'waiting_for', case when o.status = 'Submitted' then ai_order_who(requests_waiting() -> o.id::text) end,
    'step', case when o.status = 'Approved' then (select s.label from ai_ledger_steps() s where s.key = request_steps(o.season) -> 'steps' ->> o.id::text) end,
    'treasurer_note', case when v_fin then (select nullif(p.notes, '') from finance_purchases p where p.request_id = o.id) end,
    'where_it_is', (select nullif(i.received_notes, '') from order_information i where i.request_id = o.id),
    'files', ai_files('request', o.id),
    'receipt', case when o.already_paid then case when exists (select 1 from attachments f where f.request_id = o.id and f.path is not null) then 'there is one' else 'missing: only a person can add the picture, on its page' end end,
    'competition', case when o.trip_id is not null then coalesce((select x ->> 'trip' from jsonb_array_elements(case when o.created_by = auth.uid() then trip_mine() else '[]' end) x where x ->> 'id' = o.id::text),
      (select t.name from finance_trips t where t.id = o.trip_id and v_fin), (select x ->> 'name' from jsonb_array_elements(trips_open()) x where x ->> 'id' = o.trip_id::text), 'yes') end,
    'owed_to_them', case when o.already_paid and o.status = 'Received' and o.paid_back_on is null and not o.team_card and (v_fin or o.paid_by = auth.uid()) then owed_back(o.id) end,
    'answers', (select jsonb_object_agg(f ->> 'label', o.data ->> (f ->> 'key')) from app_settings s, jsonb_array_elements(s.value -> 'requestFields') f where s.key = 'form' and f -> 'builtin' is distinct from 'true' and f -> 'hidden' is distinct from 'true'
      and f ->> 'type' <> 'budget' and coalesce(o.data ->> (f ->> 'key'), '') <> '' and ai_shows(v_not, o.created_by, 'request:' || (f ->> 'key'))),
    'watching', exists (select 1 from request_watchers w where w.request_id = o.id and w.user_id = auth.uid())));
$$;

/** How much of a part can be used: without what has expired, is overdue for a check, damaged or set aside. The same number as the Inventory page's (inventory_overview). */
create or replace function public.ai_part_usable(p_id uuid)
returns numeric language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce(sum(s.qty), 0) from inventory_stock s left join inventory_lots l on l.id = s.lot_id where s.item_id = p_id and s.status = 'available' and (s.lot_id is null or inv_lot_problem(l) is null) and (select inv_can_view()) $$;

-- get_order: a team card purchase isn't "paid by a member themself", and what ai_order_more says. inventory_find: what can be used, without what has expired.
do $patch$
declare v text := pg_get_functiondef('public.ai_read(text, jsonb)'::regprocedure); x text[];
begin
  if v !~ 'ai_order_more' then
    foreach x slice 1 in array array[
      ['''A member paid for this themself. There is nothing to order or receive.''',
       'case when o.team_card then ''Bought with the team card, so nobody is owed for it. There is nothing to order or receive.'' else ''A member paid for this themself. There is nothing to order or receive.'' end'],
      ['|| case when o.created_by = me then ''{}'' else ai_not_shown_says(v_not, array(select jsonb_array_elements_text(v_not))) end',
       '|| ai_order_more(o, v_fin, v_not) || case when o.created_by = me then ''{}'' else ai_not_shown_says(v_not, array(select jsonb_array_elements_text(v_not))) end'],
      ['(select coalesce(sum(s.qty), 0) from inventory_stock s where s.item_id = i.id and s.status = ''available'') as available,',
       'ai_part_usable(i.id) as available, nullif((select coalesce(sum(s.qty), 0) from inventory_stock s where s.item_id = i.id and s.status = ''available'') - ai_part_usable(i.id), 0) as expired_or_bad,']] loop
      if (length(v) - length(replace(v, x[1], ''))) / length(x[1]) <> 1 then raise exception 'ai_read isn''t as expected: %', left(x[1], 80); end if;
      v := replace(v, x[1], x[2]);
    end loop;
    execute v;
  end if;
end $patch$;

-- 168's ai_order_draft: "again" on one's own draft made a second one
do $patch$
declare v text := pg_get_functiondef('public.ai_order_draft(jsonb)'::regprocedure); x text := 'select * into o from requests where id = ai_order(a ->> ''again'');';
begin
  if v !~ 'orders_change_draft' then
    if strpos(v, x) = 0 then raise exception 'ai_order_draft isn''t as expected'; end if;
    execute replace(v, x, x || $x$
    if o.created_by = auth.uid() and o.status in ('Draft', 'Changes Requested') then raise exception '% is still open for changes, so a copy would be a second one. Change it with the ability orders_change_draft.', o.request_number; end if;$x$);
  end if;
end $patch$;

create or replace function public.aix_orders_fields(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); o requests; v_not jsonb := ai_not_shown(); v_form jsonb := (select value from app_settings where key = 'form'); p finance_purchases;
begin
  select * into o from requests where id = v_id;
  if ai_fin() or has_permission('request.order') then select * into p from finance_purchases where request_id = v_id; end if;
  return ai_lean(jsonb_build_object('order', o.request_number, 'state', request_state(o), 'version', ai_version(ai_order_now(v_id)), 'title', o.title, 'priority', o.priority,
      'subsystem', case when ai_shows(v_not, o.created_by, 'request:subsystem') then o.subsystem end, 'needed_by', case when ai_shows(v_not, o.created_by, 'request:needed_by') then o.needed_by end,
      'reason', case when ai_shows(v_not, o.created_by, 'request:justification') then ai_cut(o.justification, 20000) end, 'already_paid', o.already_paid, 'paid_on', o.paid_on, 'total', ai_order_total(v_id),
      'answers', (select jsonb_object_agg(f ->> 'label', o.data ->> (f ->> 'key')) from jsonb_array_elements(v_form -> 'requestFields') f where f -> 'builtin' is distinct from 'true' and coalesce(o.data ->> (f ->> 'key'), '') <> '' and ai_shows(v_not, o.created_by, 'request:' || (f ->> 'key'))),
      'items', (select jsonb_agg(ai_lean(jsonb_build_object('line', i.n, 'name', i.item_name, 'vendor', case when ai_shows(v_not, o.created_by, 'item:vendor') then i.vendor end, 'part_number', case when ai_shows(v_not, o.created_by, 'item:part_number') then i.part_number end,
          'link', case when ai_shows(v_not, o.created_by, 'item:product_link') then i.product_link end, 'quantity', case when ai_shows(v_not, o.created_by, 'item:quantity') then i.quantity end, 'unit_price', case when ai_shows(v_not, o.created_by, 'item:unit_price') then i.unit_price end,
          'shipping', case when ai_shows(v_not, o.created_by, 'item:shipping_cost') then i.shipping_cost end, 'notes', case when ai_shows(v_not, o.created_by, 'item:notes') then i.notes end, 'arrived_on', i.arrived_on,
          'answers', (select jsonb_object_agg(f ->> 'label', i.data ->> (f ->> 'key')) from jsonb_array_elements(v_form -> 'itemFields') f where f -> 'builtin' is distinct from 'true' and coalesce(i.data ->> (f ->> 'key'), '') <> '' and ai_shows(v_not, o.created_by, 'item:' || (f ->> 'key'))))) order by i.n)
        from (select *, row_number() over (order by position, id::text) as n from request_items where request_id = v_id) i)))
    || case when p.id is null and not (o.status in ('Approved', 'Ordered', 'Received') and (ai_fin() or has_permission('request.order'))) then '{}' else jsonb_build_object('treasurer', ai_lean(jsonb_build_object('step', (select s.label from ai_ledger_steps() s where s.key = coalesce(p.dept_status, 'to_submit')),
        'note', p.notes, 'version', ai_version(coalesce(to_jsonb(p), '{}')), 'steps', (select jsonb_agg(s.label order by s.n) from ai_ledger_steps() s where s.counts = 'pipeline' and not s.hidden)))) end
    || case when o.created_by = auth.uid() then '{}' else ai_not_shown_says(v_not, array(select jsonb_array_elements_text(v_not))) end;
end;
$$;

create or replace function public.aix_orders_queue(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare today date := os_day(now()); v_not jsonb := ai_not_shown(); v_wait jsonb := requests_waiting(); v_steps jsonb := request_steps(case when a ->> 'season' = 'all' then null else a ->> 'season' end) -> 'steps'; v_step text := case when a ? 'step' then ai_ledger_step(a ->> 'step') end; v_fin boolean := ai_fin();
begin
  return ai_list('orders', (select jsonb_agg(ai_lean(to_jsonb(r))) from (
    select o.request_number as "order", ai_cut(o.title, 120) as title, request_state(o) as state, case when ai_shows(v_not, o.created_by, 'request:requester') then o.requester end as requester, o.priority,
      case when ai_shows(v_not, o.created_by, 'request:needed_by') then o.needed_by end as needed_by, x.late as days_late, os_day(o.created_at) as asked, i.order_date as ordered_on, nullif(i.department_order_number, '') as order_number,
      ai_order_who(v_wait -> o.id::text) as waiting_for, (select s.label from ai_ledger_steps() s where s.key = v_steps ->> o.id::text) as step, ai_order_total(o.id) as total,
      case when o.already_paid and not o.team_card and o.status = 'Received' and o.paid_back_on is null and (v_fin or o.paid_by = auth.uid()) then owed_back(o.id) end as owed_to_them, count(*) over () as "of"
    from requests o left join order_information i on i.request_id = o.id and not o.already_paid
      cross join lateral (select case when o.status in ('Submitted', 'Changes Requested', 'Approved', 'Ordered') and o.needed_by < today and ai_shows(v_not, o.created_by, 'request:needed_by') then today - o.needed_by end as late) x
    where (a ->> 'state' is null or o.status = a ->> 'state') and (coalesce(a ->> 'season', 'all') = 'all' or o.season = a ->> 'season')
      and (a ->> 'state' is not null or o.status not in ('Received', 'Rejected', 'Cancelled') or a ->> 'season' is not null or a -> 'watching' = 'true' or a -> 'to_be_paid_back' = 'true')
      and (a -> 'mine' is distinct from 'true' or o.created_by = auth.uid()) and (a -> 'late' is distinct from 'true' or x.late is not null)
      and (a -> 'waiting_for_me' is distinct from 'true' or v_wait -> o.id::text -> 'mine' = 'true')
      and (a -> 'watching' is distinct from 'true' or exists (select 1 from request_watchers w where w.request_id = o.id and w.user_id = auth.uid()))
      and (a -> 'to_be_paid_back' is distinct from 'true' or (o.already_paid and not o.team_card and o.status = 'Received' and o.paid_back_on is null))
      and (a ->> 'priority' is null or lower(o.priority) = lower(btrim(a ->> 'priority'))) and (v_step is null or v_steps ->> o.id::text = v_step)
      and (nullif(a ->> 'needed_before', '') is null or (ai_shows(v_not, o.created_by, 'request:needed_by') and o.needed_by <= (a ->> 'needed_before')::date))
    order by x.late desc nulls last, o.needed_by nulls last, o.created_at desc limit 50) r), a);
end;
$$;

create or replace function public.aix_orders_history(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); v_by uuid := (select created_by from requests where id = v_id); v_not jsonb := ai_not_shown(); v_part boolean := v_not <> '[]' and v_by is distinct from auth.uid();
begin
  return ai_list('history', (select jsonb_agg(ai_lean(to_jsonb(r) - 'moment') order by r.moment desc) from (
      select *, count(*) over () as "of" from (
        select e.created_at as moment, ai_when(e.created_at) as at, case when e.actor_id is distinct from v_by or v_by = auth.uid() or not v_not ? 'request:requester' then e.actor_name end as by, replace(e.kind, '_', ' ') as what, case when not v_part then nullif(e.note, '') end as note, case when not v_part then to_jsonb(e.changes) end as changes
        from request_events e where e.request_id = v_id
        union all select c.created_at, ai_when(c.created_at), c.changed_by_name, 'price of ' || c.item_name, nullif(c.reason, ''), jsonb_build_array(replace(c.field, '_', ' ') || ': ' || ai_money(c.old_value) || ' to ' || ai_money(c.new_value))
        from cost_changes c where c.request_id = v_id and not v_part) z order by moment desc limit 50) r), a)
    || case when v_part then '{"not_shown": "What changed in other people''s orders is shown to leads only."}'::jsonb else '{}' end;
end;
$$;

create or replace function public.aix_orders_comments(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select ai_list('comments', (select jsonb_agg(to_jsonb(r)) from (select c.id, c.author_name as by, ai_when(c.created_at) as at, ai_cut(c.body, 5000) as text, count(*) over () as "of" from os_comments c
    where c.kind = 'request' and c.ref_id = ai_order(a ->> 'order') and c.deleted_at is null order by c.created_at desc offset coalesce((a ->> 'skip')::int, 0) limit 50) r), a);
$$;

create or replace function public.aix_orders_already_have(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb; v_not jsonb := ai_not_shown();
begin
  if jsonb_array_length(a -> 'items') = 0 then raise exception 'Say which items.'; end if;
  v := request_hints((select jsonb_agg(jsonb_build_object('name', x -> 'name', 'part', coalesce(x -> 'part_number', '""'), 'link', coalesce(x -> 'link', '""'), 'vendor', coalesce(x -> 'vendor', '""'))) from jsonb_array_elements(a -> 'items') x), coalesce(a ->> 'vendor', a -> 'items' -> 0 ->> 'vendor', ''), case when a ? 'except' then ai_order(a ->> 'except') end);
  return ai_lean(jsonb_build_object('found', (select jsonb_agg(ai_lean(jsonb_build_object('item', a -> 'items' -> (x ->> 'n')::int -> 'name', 'on_the_shelf', case when ai_off('inventory') then null else (x -> 'shelf') - 'changed' end, 'other_orders', x -> 'requests', 'and_more_orders', x -> 'more'))) from jsonb_array_elements(v -> 'lines') x),
      'usual_days_to_arrive', v #> '{vendor,days}'))
    || case when jsonb_array_length(v -> 'lines') = 0 then '{"answer": "Nothing like these on the shelf or in another open order."}'::jsonb else '{}' end;
end;
$$;

create or replace function public.aix_orders_form(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select jsonb_build_object('subsystems', value -> 'subsystems', 'priorities', value -> 'priorities', 'one_vendor_per_order', coalesce(value -> 'oneVendorPerRequest', 'false'),
    'budget_lines', case when exists (select 1 from jsonb_array_elements(value -> 'requestFields') f where f ->> 'type' = 'budget' and f -> 'hidden' is distinct from 'true') then (select coalesce(jsonb_agg(distinct x), '[]') from app_settings w, jsonb_object_keys(coalesce(w.value #> '{budgets,amounts}', '{}')) x where w.key = 'workflow_open') end,
    'questions', (select jsonb_agg(ai_lean(jsonb_build_object('question', f -> 'label', 'about', t.about, 'needed', f -> 'required', 'choices', f -> 'options', 'help', f -> 'help', 'usually', f -> 'default')) order by t.o, n)
      from (values (1, 'the order', value -> 'requestFields'), (2, 'each item', value -> 'itemFields')) t(o, about, fields), jsonb_array_elements(t.fields) with ordinality y(f, n) where f -> 'hidden' is distinct from 'true' and f ->> 'type' is distinct from 'section'))
  from app_settings where key = 'form';
$$;

create or replace function public.aix_orders_approval(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); o requests; v_line text; v jsonb := '{}'; v_total numeric := ai_order_total(v_id);
begin
  select * into o from requests where id = v_id;
  v := ai_lean(jsonb_build_object('order', o.request_number, 'state', o.status, 'total', v_total, 'who_decides', case when o.status = 'Submitted' then ai_order_who(requests_waiting() -> o.id::text) end, 'why_them', o.approval_plan -> 'rule'));
  if o.status in ('Draft', 'Changes Requested') then v := v || '{"note": "Who decides is worked out when it is submitted."}'; end if;
  if ai_fin() then
    v_line := ai_order_category(o, true, '[]');
    v := v || jsonb_build_object('budget', (select jsonb_agg(ai_lean(jsonb_build_object('category', b -> 'value', 'budget', b -> 'amount', 'used', b -> 'used', 'waiting', b -> 'pending', 'left_after_this', round((b ->> 'amount')::numeric - (b ->> 'used')::numeric - v_total, 2),
        'goes_over', (b ->> 'used')::numeric + v_total > (b ->> 'amount')::numeric))) from jsonb_array_elements(budget_use(v_id)) b
      where lower(btrim(b ->> 'value')) = lower(btrim(v_line)) or lower(btrim(b ->> 'value')) in (select lower(btrim(x)) from ai_budget_over(v_line) x)));
  end if;
  return v;
end;
$$;

/** The categories a category sits in, the nearest first. For people who see Finances: the budget settings can't be read by others. */
create or replace function public.ai_budget_over(p text)
returns setof text language sql stable set search_path = public, pg_temp
as $$
  with recursive p(child, parent) as (select lower(btrim(e.key)), e.value from app_settings s, jsonb_each_text(coalesce(s.value #> '{budgets,parents}', '{}')) e where s.key = 'workflow' and sees_finances()),
  up(name, n) as (select parent, 1 from p where child = lower(btrim($1)) union all select p.parent, n + 1 from up join p on p.child = lower(btrim(up.name)) where n < 20)
  select name from up order by n;
$$;

create or replace function public.aix_orders_archive(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select ai_list('orders', (select jsonb_agg(ai_lean(to_jsonb(r))) from (select o.season, o.order_date, o.item, o.requester, o.subteam, o.status, o.cost, nullif(o.ticket, '') as ticket, (select jsonb_object_agg(k, ai_cut(v #>> '{}', 200)) from jsonb_each(case when jsonb_typeof(o.fields) = 'object' then o.fields else '{}' end) f(k, v) where coalesce(v #>> '{}', '') <> '') as row, count(*) over () as "of"
    from archive_orders o where (a ->> 'season' is null or o.season = a ->> 'season') and (a ->> 'q' is null or ai_has(concat_ws(' ', o.item, o.requester, o.subteam, o.ticket, o.fields::text), ai_words(a ->> 'q')))
    order by o.order_date desc nulls last, o.season desc, o.row_number limit 50) r), a)
  || jsonb_build_object('imports', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'season', i.season, 'file', i.source_file, 'rows', i.row_count) order by i.season desc), '[]') from archive_imports i));
$$;

create or replace function public.aix_orders_deleted(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select ai_list('deleted', (select jsonb_agg(ai_lean(to_jsonb(r))) from (select d.request_number as "order", d.title, d.season, d.status as state, d.total, d.reason, d.deleted_by_name as by, ai_when(d.deleted_at) as at, count(*) over () as "of"
    from deleted_requests d where (a ->> 'season' is null or d.season = a ->> 'season') order by d.deleted_at desc limit 50) r), a);
$$;

create or replace function public.ai_deleted_list(p_kinds text[], a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select ai_list('deleted', (select jsonb_agg(ai_lean(to_jsonb(r))) from (select d.id, replace(d.kind, '_', ' ') as kind, d.label as name, d.season, d.deleted_by_name as by, ai_when(d.deleted_at) as at, count(*) over () as "of"
    from deleted_records d where d.kind = any(p_kinds) and d.restored_at is null order by d.deleted_at desc limit 50) r), a);
$$;
/** Puts a deleted record back, if it is of one of these kinds. */
create or replace function public.ai_put_back(p_kinds text[], a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare d deleted_records;
begin
  select * into d from deleted_records where id = (a ->> 'id')::bigint and kind = any(p_kinds);
  if d.id is null then raise exception 'There is nothing deleted with that id that this person can put back.'; end if;
  if d.restored_at is not null then raise exception '% was put back already.', d.label; end if;
  perform restore_deleted_record(d.id);
  return jsonb_build_object('done', 'Put back: ' || d.label || '.');
end;
$$;
create or replace function public.aix_orders_removed(a jsonb) returns jsonb language sql stable set search_path = public, pg_temp as $$ select ai_deleted_list(array['request'], a) $$;
create or replace function public.aix_orders_put_back(a jsonb) returns jsonb language plpgsql set search_path = public, pg_temp as $$ begin return ai_put_back(array['request'], a); end; $$;

create or replace function public.aix_orders_competition(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := trip_mine();
begin
  return jsonb_build_object('open_competitions', (select coalesce(jsonb_agg(jsonb_build_object('name', t -> 'name', 'from', t -> 'starts_on', 'to', t -> 'ends_on', 'kinds', t -> 'kinds')), '[]') from jsonb_array_elements(trips_open()) t))
    || ai_list('i_bought', (select jsonb_agg(ai_lean(jsonb_build_object('order', x -> 'number', 'competition', x -> 'trip', 'what', x -> 'what', 'amount', x -> 'amount', 'shop', x -> 'shop', 'kind', x -> 'kind', 'paid_on', x -> 'paid_on', 'team_card', x -> 'team_card',
        'state', case x ->> 'status' when 'Received' then 'Counted' when 'Submitted' then 'Waits for a decision' else x ->> 'status' end, 'they_said', x -> 'said', 'receipt', case when x -> 'receipt' = 'true' then 'there is one' else 'missing' end, 'owed_to_me', x -> 'owed',
        'paid_back_on', x -> 'paid_back_on', 'paid_back', x -> 'paid_back_amount', 'version', ai_version(x -> 'updated_at'))) order by o) from jsonb_array_elements(v) with ordinality y(x, o)), a)
    || jsonb_build_object('owed_to_me_in_all', (select coalesce(sum((x ->> 'owed')::numeric), 0) from jsonb_array_elements(v) x where x -> 'team_card' is distinct from 'true'),
      'receipts', 'The picture of a receipt is added by the person, at ' || ai_url('orders/#/bought'));
end;
$$;

-- ---- Orders: changes --------------------------------------------------------------------------------------------------------

/** An order's items with the changes in p_items: [{line, …}] changes that line, remove takes it off, without a line it is added. Each keeps its id. */
create or replace function public.ai_items_merged(p_items jsonb, p_changes jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_out jsonb := p_items; c jsonb; i int; v jsonb; v_if jsonb := (select value -> 'itemFields' from app_settings where key = 'form'); v_seen int[] := '{}';
begin
  for c in select * from jsonb_array_elements(coalesce(p_changes, '[]')) loop
    i := (c ->> 'line')::int - 1;
    if i is not null and (i < 0 or i >= jsonb_array_length(p_items)) then raise exception 'There is no line %: the order has %.', i + 1, jsonb_array_length(p_items); end if;
    if i = any(v_seen) then raise exception 'Line % is in there twice.', i + 1; end if;
    v_seen := v_seen || i;
    if i is null and (c -> 'remove' = 'true' or btrim(coalesce(c ->> 'name', '')) = '') then raise exception 'Give a new item a "name", or say which "line" to change.'; end if;
    v := case when i is null then '{"data": {}}' else v_out -> i end || jsonb_strip_nulls(jsonb_build_object('item_name', c -> 'name', 'vendor', c -> 'vendor', 'product_link', c -> 'link', 'part_number', c -> 'part_number', 'quantity', c -> 'quantity',
      'unit_price', c -> 'unit_price', 'shipping_cost', c -> 'shipping', 'notes', c -> 'notes', 'gone', case when c -> 'remove' = 'true' then true end));
    if c ? 'answers' then v := v || jsonb_build_object('data', coalesce(v -> 'data', '{}') || ai_order_answers(v_if, c -> 'answers')); end if;
    v_out := case when i is null then v_out || v else jsonb_set(v_out, array[i::text], v) end;
  end loop;
  return (select coalesce(jsonb_agg(x order by o), '[]') from jsonb_array_elements(v_out) with ordinality y(x, o) where x -> 'gone' is distinct from 'true');
end;
$$;

/** A saved order in the form that save_request takes. */
create or replace function public.ai_order_form(p_now jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select (select jsonb_object_agg(k, case when v = 'null' then '""'::jsonb else v end) from jsonb_each(p_now -> 'request') x(k, v) where k in ('title', 'requester', 'subsystem', 'priority', 'needed_by', 'justification', 'data', 'already_paid', 'paid_on')) $$;
create or replace function public.ai_order_lines(p_items jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select coalesce(jsonb_agg((select jsonb_object_agg(k, case when v = 'null' then '""'::jsonb else v end) from jsonb_each(i) x(k, v) where k in ('item_name', 'vendor', 'product_link', 'part_number', 'quantity', 'unit_price', 'shipping_cost', 'notes', 'data')) order by o), '[]') from jsonb_array_elements(p_items) with ordinality y(i, o) $$;

create or replace function public.aix_orders_change_draft(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); v_now jsonb; r jsonb; v_items jsonb; v_form jsonb := (select value from app_settings where key = 'form'); v_budget text; v_num text; v_need text[]; v_was text;
begin
  select status into v_was from requests where id = v_id;
  if v_was not in ('Draft', 'Changes Requested') then raise exception '% is "%", so its maker can''t change all of it any more. Its wording: orders_fix_wording. To take it back first: orders_withdraw.', a ->> 'order', v_was; end if;
  v_now := ai_order_same(v_id, a ->> 'version');
  r := ai_order_form(v_now);
  r := r || jsonb_strip_nulls(jsonb_build_object('title', a -> 'title', 'subsystem', a -> 'subsystem', 'priority', a -> 'priority', 'needed_by', a -> 'needed_by', 'justification', a -> 'reason', 'already_paid', a -> 'already_paid', 'paid_on', a -> 'paid_on'));
  if a ? 'budget_line' then
    select y ->> 'key' into v_budget from jsonb_array_elements(v_form -> 'requestFields') y where y ->> 'type' = 'budget' and y -> 'hidden' is distinct from 'true' limit 1;
    if v_budget is null then raise exception 'The form doesn''t ask for a budget line.'; end if;
    r := jsonb_set(r, array['data', v_budget], a -> 'budget_line');
  end if;
  if a ? 'answers' then r := jsonb_set(r, '{data}', coalesce(r -> 'data', '{}') || ai_order_answers(v_form -> 'requestFields', a -> 'answers')); end if;
  v_items := ai_order_lines(ai_items_merged(v_now -> 'items', a -> 'items'));
  if a ? 'shipping' then
    if jsonb_array_length(v_items) = 0 then raise exception 'Shipping goes with items.'; end if;
    v_items := (select jsonb_agg(e || jsonb_build_object('shipping_cost', case when n = 1 then a ->> 'shipping' else '' end) order by n) from jsonb_array_elements(v_items) with ordinality y(e, n));
  end if;
  if r = ai_order_form(v_now) and v_items = ai_order_lines(v_now -> 'items') then raise exception 'It is already like that, so nothing was changed.'; end if;
  v_num := save_request(v_id, r, v_items, 'draft');
  v_need := ai_draft_needs(r, v_items, coalesce((r ->> 'already_paid')::boolean, false));
  return ai_lean(jsonb_build_object('done', v_num || ' was saved as a draft. It is not submitted.' || case when v_was = 'Changes Requested' then ' It has to be submitted again.' else '' end, 'still_needed', to_jsonb(v_need), 'total', ai_order_total(v_id), 'version', ai_version(ai_order_now(v_id)), 'link', ai_url('orders/#/requests/' || v_num || '/edit')));
end;
$$;

create or replace function public.aix_orders_submit(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); v_now jsonb; v_num text; o requests;
begin
  v_now := ai_order_same(v_id, a ->> 'version');
  if v_now #>> '{request,status}' not in ('Draft', 'Changes Requested') then raise exception '% is "%", so it was submitted already.', v_now #>> '{request,request_number}', v_now #>> '{request,status}'; end if;
  v_num := save_request(v_id, ai_order_form(v_now), ai_order_lines(v_now -> 'items'), 'submit');
  select * into o from requests where id = v_id;
  if o.status <> 'Submitted' then raise exception 'This one would be decided at once, so the person submits it on its page: %', ai_url('orders/#/requests/' || (v_now #>> '{request,request_number}')); end if;
  return ai_lean(jsonb_build_object('done', v_num || ' was submitted. Whoever decides is told.', 'waiting_for', ai_order_who(requests_waiting() -> v_id::text), 'undo', 'orders_withdraw takes it back while nobody has decided.', 'link', ai_url('orders/#/requests/' || v_num)));
end;
$$;

create or replace function public.aix_orders_withdraw(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order');
begin
  perform withdraw_request(v_id);
  return jsonb_build_object('done', ai_order_called(v_id) || ' was taken back. It is a draft again.', 'link', ai_url('orders/#/requests/' || (select request_number from requests where id = v_id)));
end;
$$;

create or replace function public.aix_orders_arrived(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); v_on date := nullif(a ->> 'on', '')::date; v_ids uuid[]; n int; v_undo boolean := coalesce(a -> 'undo' = 'true', false); v_all int;
begin
  -- the page sends whoever may put stock away to the window that adds it to inventory
  if not v_undo and (has_permission('inventory.receive') or has_permission('inventory.manage')) and a -> 'not_in_inventory' is distinct from 'true' and not ai_off('inventory') then
    raise exception 'This person can put what came into the inventory, and that marks the order too: use inventory_receive_order. If it doesn''t belong in the inventory, send "not_in_inventory": true.';
  end if;
  select count(*) into v_all from request_items where request_id = v_id;
  if exists (select 1 from jsonb_array_elements_text(coalesce(a -> 'lines', '[]')) x where x !~ '^\d{1,4}$' or x::int not between 1 and v_all) then raise exception 'There is no such line: the order has %.', v_all; end if;
  select array_agg(id) into v_ids from (select id, row_number() over (order by position, id::text) as k from request_items where request_id = v_id) i where a -> 'lines' ? k::text;
  if v_ids is not null then
    n := set_items_arrived(v_id, v_ids, not v_undo, v_on, a ->> 'note');
    return jsonb_build_object('done', cardinality(v_ids) || ' of ' || v_all || case when v_undo then ' marked not arrived after all.' else ' marked arrived.' end, 'still_to_come', n)
      || case when n = 0 then '{"next": "Everything is here: send it again without lines, with a note that says where it is, to mark the order received."}'::jsonb else '{}' end;
  elsif v_undo then
    perform undo_received(v_id);
    return jsonb_build_object('done', ai_order_called(v_id) || ' is back to Ordered.');
  end if;
  perform mark_received(v_id, v_on, a ->> 'note');
  return jsonb_build_object('done', ai_order_called(v_id) || ' is marked received. Whoever asked for it is told.', 'link', ai_url('orders/#/requests/' || (select request_number from requests where id = v_id)));
end;
$$;

create or replace function public.aix_orders_fix_wording(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); v_now jsonb := ai_order_same(v_id, a ->> 'version'); n int; x jsonb; v_items jsonb := '[]';
begin
  for x in select * from jsonb_array_elements(coalesce(a -> 'items', '[]')) loop
    if v_now -> 'items' -> ((x ->> 'line')::int - 1) is null or (x ->> 'line')::int < 1 then raise exception 'There is no line %.', x ->> 'line'; end if;
    v_items := v_items || jsonb_strip_nulls(jsonb_build_object('id', v_now -> 'items' -> ((x ->> 'line')::int - 1) -> 'id', 'item_name', x -> 'name', 'notes', x -> 'notes'));
  end loop;
  n := fix_request_wording(v_id, jsonb_strip_nulls(jsonb_build_object('title', a -> 'title', 'justification', a -> 'reason')), v_items);
  if n = 0 then raise exception 'It already says that, so nothing was changed.'; end if;
  return jsonb_build_object('done', 'The wording was changed. The old one is in its History.', 'version', ai_version(ai_order_now(v_id)));
end;
$$;

create or replace function public.aix_orders_step(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); o requests; p finance_purchases; v jsonb;
begin
  select * into o from requests where id = v_id;
  if o.status not in ('Approved', 'Ordered', 'Received') then raise exception '% is "%". Steps and notes are for orders that were approved.', o.request_number, o.status; end if;
  if a ? 'step' and o.status <> 'Approved' then raise exception '% is "%", so its step comes from the order itself.', o.request_number, o.status; end if;
  select * into p from finance_purchases where request_id = v_id;
  v := ai_changed(coalesce(to_jsonb(p), '{}'), a ->> 'version', jsonb_strip_nulls(jsonb_build_object('dept_status', ai_ledger_step(a ->> 'step'), 'notes', a -> 'note')), 'The Treasurer''s line of ' || o.request_number);
  perform save_purchase_checked(p.id, jsonb_build_object('request_id', v_id) || jsonb_strip_nulls(jsonb_build_object('dept_status', ai_ledger_step(a ->> 'step'), 'notes', a -> 'note')), p.updated_at);
  return jsonb_build_object('done', ai_order_called(v_id) || ' was changed' || coalesce(': the step is ' || (select s.label from ai_ledger_steps() s where s.key = ai_ledger_step(a ->> 'step')), '') || '.');
end;
$$;

create or replace function public.aix_orders_budget_line(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); v_was text := (select ai_order_category(r, ai_fin(), '[]') from requests r where r.id = v_id);
begin
  perform set_request_budget_line(v_id, case when sees_finances() then ai_budget_name(a ->> 'line') else a ->> 'line' end, coalesce(a ->> 'note', ''));
  return jsonb_build_object('done', ai_order_called(v_id) || ' counts toward ' || coalesce(nullif(a ->> 'line', ''), 'no budget line') || ' now.', 'was', v_was);
end;
$$;

create or replace function public.aix_orders_watch(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); v_who uuid := ai_person(coalesce(a ->> 'person', 'me')); v_name text := case when v_who = auth.uid() then 'This person' else (select full_name from profiles where id = v_who) end;
begin
  perform set_request_watch(v_id, v_who, (a ->> 'on')::boolean);
  return jsonb_build_object('done', v_name || case when (a ->> 'on')::boolean then ' gets messages about ' else ' gets no more messages about ' end || ai_order_called(v_id) || '.');
end;
$$;

create or replace function public.aix_orders_add_link(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin return ai_add_link('request', ai_order(a ->> 'order'), a); end; $$;

-- ---- Bought at a competition ---------------------------------------------------------------------------------------------------

/** One of this person's own purchases, as trip_mine gives it. */
create or replace function public.ai_bought(p text)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  select x into v from jsonb_array_elements(trip_mine()) x where upper(x ->> 'number') = upper(btrim(p)) or x ->> 'id' = lower(btrim(p));
  if v is null then raise exception 'This person bought nothing with the number "%" at a competition.', left(p, 40); end if;
  return v;
end;
$$;
create or replace function public.ai_trip_open(p text)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := trips_open();
begin
  if jsonb_array_length(v) = 0 then raise exception 'No competition is open for purchases now. The Treasurer opens one.'; end if;
  if p is null and jsonb_array_length(v) = 1 then return (v -> 0 ->> 'id')::uuid; end if;
  if p is null then raise exception 'Say which competition: %.', (select string_agg(x ->> 'name', ', ') from jsonb_array_elements(v) x); end if;
  return ai_one((select jsonb_agg(jsonb_build_object('id', x -> 'id', 'name', x -> 'name')) from jsonb_array_elements(v) x), p, 'open competition');
end;
$$;

create or replace function public.aix_orders_bought_add(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_trip uuid := ai_trip_open(a ->> 'competition'); v jsonb; p jsonb; v_same text; v_token uuid;
begin
  p := jsonb_build_object('what', a ->> 'what', 'amount', a ->> 'amount', 'shop', coalesce(a ->> 'shop', ''), 'kind', coalesce(a ->> 'kind', ''), 'paid_on', coalesce(nullif(a ->> 'paid_on', ''), os_day(now())::text), 'team_card', coalesce(a -> 'team_card', 'false'));
  if p ->> 'kind' <> '' and not exists (select 1 from jsonb_array_elements(trips_open()) t where t ->> 'id' = v_trip::text and t -> 'kinds' ? (p ->> 'kind')) then
    raise exception '"%" isn''t one of its kinds. There are: %.', left(p ->> 'kind', 60), (select array_to_string(array(select jsonb_array_elements_text(t -> 'kinds')), ', ') from jsonb_array_elements(trips_open()) t where t ->> 'id' = v_trip::text);
  end if;
  -- the same purchase twice (a lost answer, or really two coffees): only when they say it is another one
  select x ->> 'number' into v_same from jsonb_array_elements(trip_mine()) x where x ->> 'trip_id' = v_trip::text and lower(x ->> 'what') = lower(btrim(p ->> 'what')) and (x ->> 'amount')::numeric = (p ->> 'amount')::numeric and x ->> 'paid_on' = p ->> 'paid_on' and x ->> 'status' <> 'Cancelled' limit 1;
  if v_same is not null and a -> 'another' is distinct from 'true' then raise exception 'That is there already, as %. If they bought it twice, send "another": true.', v_same; end if;
  v := trip_add(gen_random_uuid(), v_trip, p);
  return jsonb_build_object('done', 'Added as ' || (v ->> 'number') || case v ->> 'status' when 'Received' then '. It counts.' when 'Submitted' then '. It waits for a yes, and whoever decides is told.' else '.' end, 'order', v -> 'number',
    'still_needed', 'The picture of the receipt. Only they can add it: ' || ai_url('orders/#/bought'), 'undo', 'orders_bought_remove');
end;
$$;

create or replace function public.aix_orders_bought_change(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare x jsonb := ai_bought(a ->> 'order'); v jsonb; p jsonb;
begin
  if coalesce(a ->> 'version', '') = '' then raise exception 'Look it up first with orders_competition and send its "version".'; end if;
  if a ->> 'version' <> ai_version(x -> 'updated_at') then raise exception 'It was changed since you read it, so nothing was saved. Look at it again.' using errcode = 'OS409'; end if;
  p := jsonb_build_object('what', coalesce(a -> 'what', x -> 'what'), 'amount', coalesce(a ->> 'amount', x ->> 'amount', ''), 'shop', coalesce(a -> 'shop', x -> 'shop'), 'kind', coalesce(a -> 'kind', x -> 'kind'), 'paid_on', coalesce(a -> 'paid_on', x -> 'paid_on'), 'team_card', coalesce(a -> 'team_card', x -> 'team_card'));
  v := trip_change((x ->> 'id')::uuid, p, (x ->> 'updated_at')::timestamptz);
  return jsonb_build_object('done', (v ->> 'number') || ' was changed.' || case v ->> 'status' when 'Received' then ' It counts.' when 'Submitted' then ' It waits for a yes.' else '' end, 'was', jsonb_build_object('what', x -> 'what', 'amount', x -> 'amount', 'shop', x -> 'shop', 'kind', x -> 'kind', 'paid_on', x -> 'paid_on', 'team_card', x -> 'team_card'));
end;
$$;

create or replace function public.aix_orders_bought_remove(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order');
begin
  if a -> 'put_back' = 'true' then
    perform trip_put_back(v_id);
    return jsonb_build_object('done', ai_order_called(v_id) || ' is back.');
  end if;
  perform trip_remove((ai_bought(a ->> 'order') ->> 'id')::uuid);
  return jsonb_build_object('done', ai_order_called(v_id) || ' was taken off. Send "put_back": true to undo this.');
end;
$$;

-- ---- Orders: the person confirms -----------------------------------------------------------------------------------------------

/** What every confirm page about one order shows. Null when it's gone. */
create or replace function public.ai_order_card(p_id uuid, a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select jsonb_build_object('name', ai_order_called(r.id), 'link', 'orders/#/requests/' || r.request_number, 'before', request_state(r), 'record', jsonb_build_object('table', 'requests', 'id', r.id), 'print', ai_version(ai_order_now(r.id)),
    'rows', jsonb_build_array(jsonb_build_array('Asked for by', r.requester), jsonb_build_array('Total', ai_money(ai_order_total(r.id)))), 'fields', a || jsonb_build_object('order', r.id),
    'items', (select jsonb_agg(concat_ws(', ', trim_scale(i.quantity) || ' × ' || i.item_name, nullif(i.vendor, ''), ai_money(i.unit_price) || ' each') order by i.position) from request_items i where i.request_id = r.id))
  from requests r where r.id = p_id;
$$;

create or replace function public.ai_orders_many(p jsonb)
returns uuid[] language sql stable set search_path = public, pg_temp
as $$ select array_agg(distinct ai_order(x)) from jsonb_array_elements_text(p) x $$;

create or replace function public.aix_orders_mark_ordered_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_ids uuid[] := ai_orders_many(a -> 'orders');
begin
  if v_ids is null then raise exception 'Say which orders.'; end if;
  return (select jsonb_build_object('title', case when count(*) = 1 then 'Mark this order as ordered?' else 'Mark these ' || count(*) || ' orders as ordered?' end, 'yes', 'Mark as ordered', 'name', string_agg(r.request_number, ', ' order by r.request_number), 'link', 'orders/#/queue', 'after', 'Ordered',
      'rows', jsonb_build_array(jsonb_build_array('Ordered on', coalesce(nullif(a ->> 'on', ''), 'the day you confirm')), jsonb_build_array('Ticket or order number', a ->> 'number'), jsonb_build_array('Together', ai_money(sum(ai_order_total(r.id))))),
      'items', jsonb_agg(ai_order_called(r.id) || ', ' || ai_money(ai_order_total(r.id)) || ', for ' || r.requester || ', ' || r.status order by r.request_number), 'warning', 'Whoever asked for them is told. It is all of them or none.',
      'print', string_agg(ai_version(ai_order_now(r.id)), ',' order by r.id), 'fields', a || jsonb_build_object('orders', to_jsonb(v_ids)))
      || case when count(*) = 1 then jsonb_build_object('record', jsonb_build_object('table', 'requests', 'id', min(r.id::text))) else '{}' end
    from requests r where r.id = any(v_ids) having count(*) = cardinality(v_ids));
end;
$$;
create or replace function public.aix_orders_mark_ordered(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v uuid;
begin
  for v in select unnest(ai_orders_many(a -> 'orders')) order by 1 loop perform mark_ordered(v, nullif(a ->> 'on', '')::date, a ->> 'number', concat_ws(' ', a ->> 'note', ai_confirmed_note())); end loop;
  return '{}';
end;
$$;

create or replace function public.aix_orders_change_items_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); v_now jsonb := ai_order_now(v_id); v_new jsonb; v_old_total numeric := ai_order_total(v_id); v_total numeric;
begin
  if a ->> 'version' is distinct from ai_version(v_now) then raise exception 'The order was changed since you read it, or no "version" came with it. Look it up with orders_fields and send the version it gives you.' using errcode = 'OS409'; end if;
  v_new := ai_items_merged(v_now -> 'items', a -> 'items');
  if v_new = v_now -> 'items' then raise exception 'It is already like that, so there is nothing to change.'; end if;
  select coalesce(sum(round(coalesce(nullif(x ->> 'quantity', '')::numeric, 0) * coalesce(nullif(x ->> 'unit_price', '')::numeric, 0), 2) + coalesce(nullif(x ->> 'shipping_cost', '')::numeric, 0)), 0) into v_total from jsonb_array_elements(v_new) x;
  return ai_order_card(v_id, a) || jsonb_build_object('title', 'Change the items of this order?', 'yes', 'Change the items', 'before', ai_money(v_old_total), 'after', ai_money(v_total),
    'items', (select jsonb_agg(s order by n) from (
      select o as n, case when old.v is null then 'New: ' || ai_item_line(x) when ai_item_line(x) = ai_item_line(old.v) and x = old.v then 'Same: ' || ai_item_line(x) else 'Was: ' || ai_item_line(old.v) || ' → Now: ' || ai_item_line(x) end as s
        from jsonb_array_elements(v_new) with ordinality y(x, o) left join lateral (select z as v from jsonb_array_elements(v_now -> 'items') z where z ->> 'id' = x ->> 'id') old on true
      union all select 1000, 'Taken off: ' || ai_item_line(z) from jsonb_array_elements(v_now -> 'items') z where not exists (select 1 from jsonb_array_elements(v_new) x where x ->> 'id' = z ->> 'id')) k),
    'warning', 'Whoever asked for it is told what changed. If it costs more, it may need approval again.');
end;
$$;
create or replace function public.ai_item_line(p jsonb)
returns text language sql immutable set search_path = public, pg_temp
as $$ select concat_ws(', ', concat_ws(' × ', nullif(p ->> 'quantity', ''), p ->> 'item_name'), nullif(p ->> 'vendor', ''), nullif(p ->> 'part_number', ''), nullif(p ->> 'product_link', ''), '$' || coalesce(nullif(p ->> 'unit_price', ''), '0') || ' each', 'shipping $' || nullif(p ->> 'shipping_cost', ''), nullif(p ->> 'notes', '')) $$;
create or replace function public.aix_orders_change_items(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); v_now jsonb := ai_order_same(v_id, a ->> 'version'); v_new jsonb := ai_items_merged(v_now -> 'items', a -> 'items'); v_why text := concat_ws(' ', a ->> 'note', ai_confirmed_note());
begin
  -- only prices and shipping: the page's own way for that, also open once it was received
  if not exists (select 1 from jsonb_array_elements(coalesce(a -> 'items', '[]')) x, jsonb_object_keys(x) k where k not in ('line', 'unit_price', 'shipping')) and not exists (select 1 from jsonb_array_elements(a -> 'items') x where x -> 'line' is null) then
    perform update_item_costs(v_id, (select jsonb_agg(jsonb_build_object('id', x -> 'id', 'unit_price', coalesce(x ->> 'unit_price', '0'), 'shipping_cost', coalesce(x ->> 'shipping_cost', ''))) from jsonb_array_elements(v_new) x), v_why);
  else
    perform edit_request_items_checked(v_id, v_new, v_why, (v_now #>> '{request,updated_at}')::timestamptz);
  end if;
  return '{}';
end;
$$;

create or replace function public.aix_orders_cancel_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); v jsonb := ai_order_card(v_id, a); f jsonb := cancel_facts(v_id);
begin
  return v || jsonb_build_object('title', 'Cancel this order?', 'yes', 'Cancel the order', 'after', 'Cancelled', 'rows', (v -> 'rows') || jsonb_build_array(jsonb_build_array('Came back already', case when (f ->> 'refunded')::numeric > 0 and ai_fin() then ai_money((f ->> 'refunded')::numeric) end),
    jsonb_build_array('Already here', nullif((select string_agg(x, ', ') from jsonb_array_elements_text(f -> 'here') x), ''))), 'warning', 'Whoever asked for it is told, with the reason. Its cost doesn''t count any more.');
end;
$$;
create or replace function public.aix_orders_cancel(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform cancel_request(ai_order(a ->> 'order'), concat_ws(' ', a ->> 'note', ai_confirmed_note())); return '{}'; end; $$;

create or replace function public.aix_orders_uncancel_shows(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select ai_order_card(ai_order(a ->> 'order'), a) || jsonb_build_object('title', 'Put this cancelled order back?', 'yes', 'Put it back', 'after', 'Where it was before', 'warning', 'Its cost counts again.') $$;
create or replace function public.aix_orders_uncancel(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform restore_request(ai_order(a ->> 'order')); return '{}'; end; $$;

create or replace function public.aix_orders_paid_back_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); o requests; v_undo boolean := coalesce(a -> 'undo' = 'true', false); v_owed numeric := owed_back(v_id);
begin
  select * into o from requests where id = v_id;
  return ai_order_card(v_id, a) || jsonb_build_object('title', case when v_undo then 'Undo that this was paid back?' else 'Was this paid back?' end, 'yes', case when v_undo then 'Undo it' else 'Mark paid back' end, 'after', case when v_undo then 'To be paid back' else 'Paid back' end,
    'rows', jsonb_build_array(jsonb_build_array('Who', o.paid_by_name), jsonb_build_array('Amount', ai_money(v_owed)), jsonb_build_array('On', case when v_undo then o.paid_back_on::text else coalesce(nullif(a ->> 'on', ''), 'the day you confirm') end)),
    'warning', case when v_undo then 'It counts as owed again.' else o.paid_by_name || ' is told. This only writes it down: it doesn''t move any money.' end, 'fields', a || jsonb_build_object('order', v_id, 'amount', v_owed));
end;
$$;
create or replace function public.aix_orders_paid_back(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
begin
  if a -> 'undo' = 'true' then
    if (select paid_back_on is null from requests where id = ai_order(a ->> 'order')) then raise exception 'It isn''t marked paid back.'; end if;
    perform undo_paid_back(ai_order(a ->> 'order'));
  else perform mark_paid_back(ai_order(a ->> 'order'), nullif(a ->> 'on', '')::date, (a ->> 'amount')::numeric); end if;
  return '{}';
end;
$$;

create or replace function public.aix_orders_owner_shows(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select ai_order_card(r.id, a) || jsonb_build_object('title', 'Change whose order this is?', 'yes', 'Change it', 'before', coalesce((select full_name from profiles where id = r.created_by), 'Nobody'), 'after', (select full_name from profiles where id = ai_person(a ->> 'person')),
    'warning', 'They can then change it, take it back and mark it received, and it is theirs in every list.', 'fields', a || jsonb_build_object('order', r.id, 'person', ai_person(a ->> 'person')))
  from requests r where r.id = ai_order(a ->> 'order');
$$;
create or replace function public.aix_orders_owner(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform set_request_owner(ai_order(a ->> 'order'), ai_person(a ->> 'person')); return '{}'; end; $$;

/** Uploaded files are taken out of storage by the page after it deletes a record. A yes to an AI's request can't do that, so those stay with the page. */
create or replace function public.ai_no_uploads(p_kind text, p_id uuid, p_page text)
returns void language plpgsql stable set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from attachments x where x.path is not null and p_id = case p_kind when 'request' then x.request_id when 'purchase' then x.finance_purchase_id when 'sponsor' then x.sponsor_card_id when 'file' then x.id end) then
    raise exception 'There is an uploaded file on it, and only its page removes that too. The person does this there: %', ai_url(p_page);
  end if;
end;
$$;

create or replace function public.aix_orders_delete_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); v jsonb := ai_order_card(v_id, a); o requests;
begin
  select * into o from requests where id = v_id;
  return v || jsonb_build_object('title', 'Delete this order for good?', 'yes', 'Delete it', 'after', 'Gone', 'twice', true, 'warning',
    case when o.status in ('Draft', 'Changes Requested') and o.created_by = auth.uid() then 'No copy is kept.' else 'Its number, title, total and your reason stay in the list of deleted orders. Everything else is gone, also from Finances. To only stop it, cancel it instead.' end);
end;
$$;
create or replace function public.aix_orders_delete(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); o requests;
begin
  select * into o from requests where id = v_id;
  perform ai_no_uploads('request', v_id, 'orders/#/requests/' || o.request_number);
  if o.status in ('Draft', 'Changes Requested') and o.created_by = auth.uid() then perform delete_request(v_id); else perform purge_request(v_id, a ->> 'note'); end if;
  return '{}';
end;
$$;

create or replace function public.aix_orders_delete_comment_shows(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select jsonb_build_object('title', 'Delete this comment?', 'yes', 'Delete it', 'name', 'A comment by ' || c.author_name, 'before', ai_cut(c.body, 400), 'after', 'Gone', 'warning', 'The text isn''t kept.', 'record', jsonb_build_object('table', 'os_comments', 'id', c.id))
  from os_comments c where c.id = (a ->> 'id')::uuid and c.kind in ('request', 'part') and c.deleted_at is null and not (c.kind = 'part' and ai_off('inventory')) $$;
create or replace function public.aix_orders_delete_comment(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform os_delete_comment((a ->> 'id')::uuid); return '{}'; end; $$;

/** Taking a link off a record of one kind. */
create or replace function public.ai_link_off_shows(p_kind text, a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select jsonb_build_object('title', 'Remove this link?', 'yes', 'Remove it', 'name', coalesce(nullif(x.label, ''), nullif(x.file_name, ''), x.url), 'before', x.url, 'after', 'Gone', 'warning', 'No copy is kept.', 'record', jsonb_build_object('table', 'attachments', 'id', x.id))
  from attachments x where x.id = (a ->> 'id')::uuid and case p_kind when 'request' then x.request_id when 'purchase' then x.finance_purchase_id when 'sponsor' then x.sponsor_card_id when 'part' then x.inventory_item_id end is not null $$;
create or replace function public.ai_link_off(a jsonb, p_page text)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_no_uploads('file', (a ->> 'id')::uuid, p_page); perform delete_attachment((a ->> 'id')::uuid); return '{}'; end; $$;
create or replace function public.aix_orders_remove_link_shows(a jsonb) returns jsonb language sql stable set search_path = public, pg_temp as $$ select ai_link_off_shows('request', a) $$;
create or replace function public.aix_orders_remove_link(a jsonb) returns jsonb language plpgsql set search_path = public, pg_temp as $$ begin return ai_link_off(a, 'orders/#/requests'); end; $$;

create or replace function public.aix_orders_delete_import_shows(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select jsonb_build_object('title', 'Delete these archived orders?', 'yes', 'Delete them', 'name', i.source_file || ' (' || i.season || ')', 'before', i.row_count || ' orders', 'after', 'Gone', 'twice', true, 'warning', 'Gone for good. The spreadsheet can be imported again.', 'record', jsonb_build_object('table', 'archive_imports', 'id', i.id))
  from archive_imports i where i.id = (a ->> 'id')::uuid $$;
create or replace function public.aix_orders_delete_import(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform delete_archive_import((a ->> 'id')::uuid); return '{}'; end; $$;

--@@FINANCES

-- ---- The register ----------------------------------------------------------------------------------------------------------

do $$
declare f text;
begin
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any(array['ai_off', 'ai_fin', 'ai_season', 'ai_hold', 'ai_one', 'ai_files', 'ai_add_link', 'ai_ledger_steps', 'ai_step', 'ai_budget_names', 'ai_budget_name', 'ai_order_now', 'ai_order_same', 'ai_order_called', 'ai_order_total', 'ai_order_who', 'ai_order_more', 'ai_part_usable', 'ai_budget_over', 'ai_deleted_list', 'ai_put_back', 'ai_items_merged', 'ai_order_form', 'ai_order_lines', 'ai_bought', 'ai_trip_open', 'ai_order_card', 'ai_orders_many', 'ai_item_line', 'ai_no_uploads', 'ai_link_off_shows', 'ai_link_off']) loop
    execute 'revoke execute on function ' || f || ' from public, anon';
    execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;

select public.ai_abilities_add($json$[
 {"name":"orders_fields","app":"orders","kind":"read","title":"An order, to change it","description":"Every field and item line of an order as saved, with the \"version\" needed to change it. For the Treasurer also the purchasing step and note.","words":"draft edit items lines","props":{"order":{"type":"string","maxLength":60,"description":"Its number"}},"required":["order"]},
 {"name":"orders_queue","app":"orders","kind":"read","title":"Orders by what they wait for","description":"Orders not finished yet, latest first: late, waiting for this person, theirs, watched, at a purchasing step, or to be paid back. Says who has each one now and how many days late it is.","words":"to buy on the way overdue follow watch reimburse who has it approvals","props":{"mine":{"type":"boolean"},"waiting_for_me":{"type":"boolean"},"late":{"type":"boolean","description":"Past the day it is needed"},"watching":{"type":"boolean"},"to_be_paid_back":{"type":"boolean"},"needed_before":{"type":"string","format":"date"},"priority":{"type":"string","maxLength":60},"step":{"type":"string","maxLength":60,"description":"Like Request sent"},"state":{"type":"string","enum":["Draft","Submitted","Changes Requested","Approved","Ordered","Received","Rejected","Cancelled"]},"season":{"type":"string","maxLength":20,"description":"Like 2026-2027"},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"orders_history","app":"orders","kind":"read","title":"History of an order","description":"Who did what to an order and when, with what changed and the changes to its costs, newest first.","words":"log changes costs","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"limit":{"type":"integer","min":1,"max":50}},"required":["order"]},
 {"name":"orders_comments","app":"orders","kind":"read","title":"All comments on an order","description":"The comments on an order, newest first, also those that get_order leaves out. \"skip\" goes further back.","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"skip":{"type":"integer"},"limit":{"type":"integer","min":1,"max":50}},"required":["order"]},
 {"name":"orders_already_have","app":"orders","kind":"read","title":"Do we have it already?","description":"For things somebody wants to order: what is on the shelf already, other open orders for the same, and how many days this vendor usually takes. Look before drafting an order.","words":"duplicate stock shelf lead time","props":{"items":{"type":"array","maxItems":20,"items":{"props":{"name":{"type":"string","maxLength":300},"part_number":{"type":"string"},"link":{"type":"string","maxLength":2000},"vendor":{"type":"string"}},"required":["name"]}},"vendor":{"type":"string"},"except":{"type":"string","maxLength":60,"description":"Number of an order to leave out"}},"required":["items"]},
 {"name":"orders_form","app":"orders","kind":"read","title":"What the order form asks","description":"The questions of the order form with their choices: subsystems, priorities, budget lines and the team's own questions.","words":"fields options dropdown","props":{}},
 {"name":"orders_approval","app":"orders","kind":"read","title":"Who approves an order","description":"Who decides about an order and why them. For people who see Finances also what it does to the budget.","words":"over budget approver rule","props":{"order":{"type":"string","maxLength":60,"description":"Its number"}},"required":["order"]},
 {"name":"orders_archive","app":"orders","kind":"read","title":"Orders from old spreadsheets","description":"Orders of earlier years, from before one.solar.","words":"archive past imported history","props":{"q":{"type":"string","maxLength":100,"description":"Words in it"},"season":{"type":"string","maxLength":20},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"orders_deleted","app":"orders","kind":"read","title":"Deleted orders","description":"Orders that were deleted, with who did it and why.","props":{"season":{"type":"string","maxLength":20},"limit":{"type":"integer","min":1,"max":50}},"permissions":["request.order","settings.edit"]},
 {"name":"orders_removed","app":"orders","kind":"read","title":"Requests a new season removed","description":"Unfinished requests that were taken out when a season started, which can be put back.","props":{"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"orders_competition","app":"orders","kind":"read","title":"What I bought at a competition","description":"What this person bought at a competition, what they are owed and which receipts are missing, and the competitions that are open. Only their own.","words":"trip reimburse receipt race travel food","props":{"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"orders_change_draft","app":"orders","kind":"do","title":"Change a draft order","description":"Change this person's own draft, or an order sent back to them: fields, items, shipping. Only what is given changes. It stays a draft.","words":"edit request items","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"version":{"type":"string","description":"From the look-up"},"title":{"type":"string"},"subsystem":{"type":"string","maxLength":120},"budget_line":{"type":"string"},"priority":{"type":"string","maxLength":60},"needed_by":{"type":"string","format":"date"},"reason":{"type":"string","maxLength":20000,"description":"Why it is needed"},"already_paid":{"type":"boolean"},"paid_on":{"type":"string","format":"date"},"shipping":{"type":"number","description":"For the whole order"},"answers":{"type":"object","free":true,"description":"The team's own questions, by question"},"items":{"type":"array","maxItems":50,"items":{"props":{"line":{"type":"integer","description":"Its line number"},"remove":{"type":"boolean"},"name":{"type":"string","maxLength":300},"vendor":{"type":"string"},"part_number":{"type":"string"},"link":{"type":"string","maxLength":2000},"quantity":{"type":"number"},"unit_price":{"type":"number"},"shipping":{"type":"number"},"notes":{"type":"string","maxLength":2000},"answers":{"type":"object","free":true}}},"description":"With a line: change or remove it. Without: add it"}},"required":["order","version"]},
 {"name":"orders_submit","app":"orders","kind":"do","title":"Submit an order","description":"Send this person's own draft in for approval. Whoever decides is told. Only when they asked for it; orders_withdraw takes it back.","words":"send in request approval","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"version":{"type":"string","description":"From the look-up"}},"required":["order","version"]},
 {"name":"orders_withdraw","app":"orders","kind":"do","title":"Take a submitted order back","description":"Take back this person's own order while nobody has decided. It is a draft again.","words":"withdraw unsubmit undo","props":{"order":{"type":"string","maxLength":60,"description":"Its number"}},"required":["order"]},
 {"name":"orders_arrived","app":"orders","kind":"do","title":"An order arrived","description":"Mark an order received (say in \"note\" where it is now), or only some lines of it. \"undo\" takes it back. For whoever asked for it, or the Treasurer.","words":"received delivered here package pick up","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"lines":{"type":"array","maxItems":50,"description":"Line numbers, like \"2\". The whole order if left out"},"on":{"type":"string","format":"date","description":"Today if left out"},"note":{"type":"string","maxLength":500,"description":"Where it is now. Needed for the whole order"},"undo":{"type":"boolean"},"not_in_inventory":{"type":"boolean","description":"For somebody who may add stock: it doesn't belong there"}},"required":["order"]},
 {"name":"orders_fix_wording","app":"orders","kind":"do","title":"Fix the wording of an order","description":"Correct the title, the reason, or names and notes of items after an order was submitted. Not prices or numbers. The old words stay in its History.","words":"typo rename","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"version":{"type":"string","description":"From the look-up"},"title":{"type":"string"},"reason":{"type":"string","maxLength":20000},"items":{"type":"array","maxItems":50,"items":{"props":{"line":{"type":"integer","min":1},"name":{"type":"string","maxLength":300},"notes":{"type":"string","maxLength":2000}},"required":["line"]}}},"required":["order","version"]},
 {"name":"orders_step","app":"orders","kind":"do","title":"Purchasing step or Treasurer note","description":"Set where an approved order is with the department, like Request sent, or the Treasurer's note on it (the whole new text).","words":"department status submitted sent","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"version":{"type":"string","description":"The one under \"treasurer\" in orders_fields"},"step":{"type":"string","maxLength":60},"note":{"type":"string","maxLength":2000}},"required":["order","version"],"permissions":["request.order","finances.edit"]},
 {"name":"orders_budget_line","app":"orders","kind":"do","title":"Budget line of an order","description":"Change which budget category an order counts toward. The old one stays in its History.","words":"category cost center","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"line":{"type":"string"},"note":{"type":"string","maxLength":500,"description":"Why"}},"required":["order","line"],"permissions":["request.order","finances.edit"]},
 {"name":"orders_watch","app":"orders","kind":"do","title":"Watch an order","description":"Start or stop messages about an order, for this person. For somebody else: whoever asked for it, or a lead.","words":"follow notify","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"on":{"type":"boolean"},"person":{"type":"string","description":"Full name or email. This person if left out"}},"required":["order","on"]},
 {"name":"orders_add_link","app":"orders","kind":"do","title":"Add a link to an order","description":"Add a web address to an order, like a quote. Files are added on its page.","words":"quote attach","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"link":{"type":"string","maxLength":2000,"description":"Starts with https://"},"name":{"type":"string","maxLength":120}},"required":["order","link"]},
 {"name":"orders_bought_add","app":"orders","kind":"do","title":"Add something bought at a competition","description":"Write down what this person bought at a competition. Only on their own words. It counts at once up to the competition's limit, else somebody decides. The receipt's picture they add on the site.","words":"trip expense reimburse spent food gas","props":{"competition":{"type":"string","description":"Its name. Not needed when one is open"},"what":{"type":"string","description":"What it was"},"amount":{"type":"number","min":0.01,"description":"What it cost"},"shop":{"type":"string","maxLength":120},"kind":{"type":"string","description":"One of its kinds, like Food"},"paid_on":{"type":"string","format":"date","description":"Today if left out"},"team_card":{"type":"boolean","description":"Paid with the team card, not their own money"},"another":{"type":"boolean","description":"They really bought the same thing twice"}},"required":["what","amount"]},
 {"name":"orders_bought_change","app":"orders","kind":"do","title":"Change something bought at a competition","description":"Correct what this person bought themself, while it isn't paid back.","words":"trip expense","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"version":{"type":"string","description":"From the look-up"},"what":{"type":"string","description":"What it was"},"amount":{"type":"number","min":0.01,"description":"What it cost"},"shop":{"type":"string","maxLength":120},"kind":{"type":"string","description":"One of its kinds, like Food"},"paid_on":{"type":"string","format":"date","description":"Today if left out"},"team_card":{"type":"boolean","description":"Paid with the team card, not their own money"}},"required":["order","version"]},
 {"name":"orders_bought_remove","app":"orders","kind":"do","title":"Take off something bought at a competition","description":"Take off this person's own purchase, or put it back.","words":"trip delete undo","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"put_back":{"type":"boolean"}},"required":["order"]},
 {"name":"orders_put_back","app":"orders","kind":"do","title":"Put back a request a new season removed","description":"Put back a request from orders_removed.","words":"restore","props":{"id":{"type":"integer","description":"From orders_removed"}},"required":["id"]},
 {"name":"orders_mark_ordered","app":"orders","kind":"prepare","title":"Mark orders as ordered","description":"Prepare marking one or several approved orders as ordered from one checkout: all of them or none.","words":"bought purchased checkout ticket","props":{"orders":{"type":"array","maxItems":30,"description":"Their numbers"},"on":{"type":"string","format":"date","description":"The day it is confirmed if left out"},"number":{"type":"string","maxLength":120,"description":"Ticket or department number"},"note":{"type":"string","maxLength":1000}},"required":["orders"],"permissions":["request.order"],"instead":"The Treasurer does this."},
 {"name":"orders_change_items","app":"orders","kind":"prepare","title":"Change an approved order","description":"Prepare changing prices, shipping or items after approval, with the reason. Whoever asked for it is told; a higher total may need approval again.","words":"cost price substitute out of stock","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"version":{"type":"string","description":"From the look-up"},"items":{"type":"array","maxItems":50,"items":{"props":{"line":{"type":"integer","description":"Its line number"},"remove":{"type":"boolean"},"name":{"type":"string","maxLength":300},"vendor":{"type":"string"},"part_number":{"type":"string"},"link":{"type":"string","maxLength":2000},"quantity":{"type":"number"},"unit_price":{"type":"number"},"shipping":{"type":"number"},"notes":{"type":"string","maxLength":2000}}},"description":"With a line: change or remove it. Without: add it"},"note":{"type":"string","maxLength":1000,"description":"Why"}},"required":["order","version","items","note"],"permissions":["request.order"],"instead":"The Treasurer does this."},
 {"name":"orders_cancel","app":"orders","kind":"prepare","title":"Cancel an order","description":"Prepare cancelling an approved or ordered order. Whoever asked for it is told why.","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["order","note"],"permissions":["request.order"],"instead":"The Treasurer does this."},
 {"name":"orders_uncancel","app":"orders","kind":"prepare","title":"Put a cancelled order back","description":"Prepare putting a cancelled order back where it was. Its cost counts again.","words":"restore undo cancel","props":{"order":{"type":"string","maxLength":60,"description":"Its number"}},"required":["order"],"permissions":["request.order"],"instead":"The Treasurer does this."},
 {"name":"orders_paid_back","app":"orders","kind":"prepare","title":"Somebody was paid back","description":"Prepare marking what a member paid for an order as paid back, or undoing that. It only writes it down and moves no money. For a whole competition: finances_competition_paid_back.","words":"reimburse reimbursed","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"on":{"type":"string","format":"date","description":"The day it is confirmed if left out"},"undo":{"type":"boolean"}},"required":["order"],"permissions":["finances.edit"]},
 {"name":"orders_owner","app":"orders","kind":"prepare","title":"Change whose order it is","description":"Prepare giving an order to somebody else.","words":"owner transfer requester","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"person":{"type":"string","description":"Full name or email"}},"required":["order","person"],"permissions":["request.review","request.order","settings.edit"]},
 {"name":"orders_delete","app":"orders","kind":"prepare","title":"Delete an order","description":"Prepare deleting this person's own draft, or for the Treasurer any order (with the reason). It is gone for good.","words":"remove draft duplicate purge","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"note":{"type":"string","maxLength":500,"description":"Why"}},"required":["order"]},
 {"name":"orders_delete_comment","app":"orders","kind":"prepare","title":"Delete a comment","description":"Prepare deleting this person's own comment on an order or a part. The text isn't kept.","props":{"id":{"type":"string","format":"uuid","description":"From orders_comments or inventory_part"}},"required":["id"]},
 {"name":"orders_remove_link","app":"orders","kind":"prepare","title":"Remove a link from an order","description":"Prepare removing a link. An uploaded file is removed on its page.","props":{"id":{"type":"string","format":"uuid","description":"From get_order"}},"required":["id"]},
 {"name":"orders_delete_import","app":"orders","kind":"prepare","title":"Delete archived orders","description":"Prepare deleting one import of old orders.","props":{"id":{"type":"string","format":"uuid","description":"From orders_archive"}},"required":["id"],"permissions":["seasons.manage"]}
]$json$);

select public.migration_done(174, '174_ai_money_and_parts.sql');
