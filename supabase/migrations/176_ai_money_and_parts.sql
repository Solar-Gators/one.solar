-- What a person can do in Orders, Finances, Sponsors and Inventory, their AI can do too (173: one row in ai_abilities and one function each; docs/ai-access.md).
-- Rules that live only in the website's pages are kept here as well, and tests/aiMoney… and aiParts… compare each of those with the page's own code:
-- a refund is never more than what's left of the purchase, a sponsor's money has an amount, a blind count hides what was expected.
select public.migration_begin(176);

-- ---- Shared -----------------------------------------------------------------------------------------------------------

/** Did the team leave this app out for AIs? For what one app says about another. */
create or replace function public.ai_off(p_app text)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce(ai_team() -> 'apps_off' ? p_app, false) $$;

/** May this answer say something about money in Finances? */
create or replace function public.ai_fin()
returns boolean language sql stable set search_path = public, pg_temp
as $$ select sees_finances() and not ai_off('finances') $$;

/** What was sent and wouldn't be used is refused, so nothing is left out without a word. */
create or replace function public.ai_only(a jsonb, p_allowed text[], p_with text)
returns void language plpgsql immutable set search_path = public, pg_temp
as $$
declare v text := (select string_agg('"' || k || '"', ', ') from jsonb_object_keys(a) k where not k = any(p_allowed));
begin
  if v is not null then raise exception '% doesn''t go with %. Leave it out, or do it by itself.', v, p_with; end if;
end;
$$;

/** Money in whole cents, rounded once and before anything looks at it: what the page for the yes shows is what is saved. */
create or replace function public.ai_cents(a jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select a || coalesce((select jsonb_object_agg(key, trim_scale(round(value::numeric, 2))) from jsonb_each_text(a) where key in ('amount', 'expected', 'limit_without_approval') and value <> ''), '{}') $$;

/** The season somebody means: this one when none is said, one there is, or the next. "2090-2095" is a slip. */
create or replace function public.ai_season_of(p_said text)
returns text language plpgsql stable set search_path = public, pg_temp
as $$
declare v text := btrim(coalesce(p_said, '')); v_now text := (select value ->> 'season' from app_settings where key = 'general');
begin
  perform ai_team_only();
  if v in ('', v_now) then return v_now; end if;
  if v = 'all' or exists (select 1 from requests where season = v) or exists (select 1 from finance_funds where season = v) or exists (select 1 from finance_purchases where season = v) or exists (select 1 from sponsor_cards where season = v) then return v; end if;
  if v !~ '^\d{4}-\d{4}$' or right(v, 4)::int <> left(v, 4)::int + 1 then raise exception '"%" isn''t a season. They are like %.', v, v_now; end if;
  if v_now ~ '^\d{4}-' and left(v, 4)::int > left(v_now, 4)::int + 1 then raise exception 'The season % is too far ahead. This one is %.', v, v_now; end if;
  return v;
end;
$$;

/** Money isn't written down for a day more than a year ahead: that is a slip of the year. */
create or replace function public.ai_days_ok(a jsonb, p_keys text[])
returns void language plpgsql stable set search_path = public, pg_temp
as $$
declare k text;
begin
  foreach k in array p_keys loop
    if nullif(a ->> k, '')::date > os_day(now()) + 366 then raise exception '"%" is more than a year ahead: %. Check the year.', k, a ->> k; end if;
  end loop;
end;
$$;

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
create or replace function public.ai_ledger_steps_of(p jsonb)
returns table (key text, label text, counts text, hidden boolean, n int) language sql immutable set search_path = public, pg_temp
as $$
  with std(k, label, counts, n) as (values ('to_submit', 'To submit', 'pipeline', 1), ('sent', 'Request sent', 'pipeline', 2), ('dept_approved', 'Dept approved', 'pipeline', 3), ('ordered', 'Ordered', 'spent', 4),
    ('received', 'Received', 'spent', 5), ('paid', 'Paid', 'spent', 6), ('cancelled', 'Cancelled', 'none', 7)),
  saved as (select x, o::int from jsonb_array_elements(case when jsonb_typeof(p -> 'steps') = 'array' then p -> 'steps' else '[]' end) with ordinality y(x, o))
  select s.x ->> 'key', coalesce(nullif(s.x ->> 'label', ''), d.label, s.x ->> 'key'), coalesce(d.counts, case when s.x ->> 'counts' = 'spent' then 'spent' else 'pipeline' end), coalesce(s.x -> 'hidden' = 'true', false), s.o
    from saved s left join std d on d.k = s.x ->> 'key'
  union all select d.k, d.label, d.counts, false, 1000 + d.n from std d where not exists (select 1 from saved s where s.x ->> 'key' = d.k);
$$;
create or replace function public.ai_ledger_steps()
returns table (key text, label text, counts text, hidden boolean, n int) language sql stable set search_path = public, pg_temp
as $$ select * from ai_ledger_steps_of((select value from app_settings where app_settings.key = 'ledger')) where ai_team_only() $$;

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

-- Which purchase in Finances a refund was for (refund_of is only for orders): its words can be changed, and two purchases can have one name.
alter table public.finance_purchases add column if not exists refund_of_purchase uuid;   -- no foreign key: as refund_of
comment on column public.finance_purchases.refund_of_purchase is 'The purchase of Finances'' own this line is a refund of. Empty when it was recorded on the page: those go by their name, "Refund: ...".';
do $patch$
declare v text := pg_get_functiondef('public.save_purchase(uuid, jsonb)'::regprocedure); x text := 'refund_of    = case when p_fields ? ''refund_of'' then v_refund else refund_of end,';
begin
  if v !~ 'refund_of_purchase' then
    if strpos(v, x) = 0 then raise exception 'save_purchase isn''t as expected'; end if;
    execute replace(v, x, x || E'\n      refund_of_purchase = case when p_fields ? ''refund_of_purchase'' then nullif(p_fields ->> ''refund_of_purchase'', '''')::uuid else refund_of_purchase end,');
  end if;
end $patch$;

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
as $$ select case when ai_team_only() then (select round(coalesce(sum(order_line_total(quantity, unit_price) + coalesce(shipping_cost, 0)), 0), 2) from request_items where request_id = p_id) end $$;

/** Whose turn it is, from one entry of requests_waiting(). */
create or replace function public.ai_order_who(p jsonb)
returns text language sql stable set search_path = public, pg_temp
as $$
  select case when (p ->> 'anyone')::boolean then 'any one of: ' else '' end || string_agg(f.full_name, ', ' order by f.full_name)
  from jsonb_array_elements_text(case when (p ->> 'anyone')::boolean then p -> 'can' when jsonb_array_length(coalesce(p -> 'missing', '[]')) > 0 then p -> 'missing' else p -> 'people' end) x join profiles f on f.id::text = x;
$$;

/** What get_order says besides the order itself. */
create or replace function public.ai_order_more(o requests, v_fin boolean, v_not jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select ai_lean(jsonb_build_object(
    'waiting_for', case when o.status = 'Submitted' then ai_order_who(requests_waiting() -> o.id::text) end,
    'step', case when o.status = 'Approved' then (select s.label from ai_ledger_steps() s where s.key = request_steps(o.season) -> 'steps' ->> o.id::text) end,
    'treasurer_note', case when v_fin then (select nullif(p.notes, '') from finance_purchases p where p.request_id = o.id) end,
    'where_it_is', (select nullif(i.received_notes, '') from order_information i where i.request_id = o.id),
    'files', case when ai_shows(v_not, o.created_by, 'item:vendor') and ai_shows(v_not, o.created_by, 'item:product_link') then ai_files('request', o.id)
      else (select jsonb_agg(case when coalesce(x.url, '') = '' then f else jsonb_build_object('id', x.id, 'name', 'A web link that only leads see') end order by n) from jsonb_array_elements(ai_files('request', o.id)) with ordinality y(f, n) join attachments x on x.id = (f ->> 'id')::uuid) end,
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
declare v_id uuid := ai_order(a ->> 'order'); o requests; v_not jsonb := ai_not_shown(); v_form jsonb := (select value from app_settings where key = 'form'); v_line jsonb;
begin
  perform ai_team_only();
  select * into o from requests where id = v_id;
  if o.status in ('Approved', 'Ordered', 'Received') and (ai_fin() or has_permission('request.order')) then v_line := ai_treasurer_line(v_id); end if;
  return ai_lean(jsonb_build_object('order', o.request_number, 'state', request_state(o), 'version', ai_version(ai_order_now(v_id)), 'title', o.title, 'priority', o.priority,
      'subsystem', case when ai_shows(v_not, o.created_by, 'request:subsystem') then o.subsystem end, 'needed_by', case when ai_shows(v_not, o.created_by, 'request:needed_by') then o.needed_by end,
      'reason', case when ai_shows(v_not, o.created_by, 'request:justification') then ai_cut(o.justification, 20000) end, 'already_paid', o.already_paid, 'paid_on', o.paid_on, 'total', ai_order_total(v_id),
      'answers', (select jsonb_object_agg(f ->> 'label', o.data ->> (f ->> 'key')) from jsonb_array_elements(v_form -> 'requestFields') f where f -> 'builtin' is distinct from 'true' and coalesce(o.data ->> (f ->> 'key'), '') <> '' and ai_shows(v_not, o.created_by, 'request:' || (f ->> 'key'))),
      'items', (select jsonb_agg(ai_lean(jsonb_build_object('line', i.n, 'name', i.item_name, 'vendor', case when ai_shows(v_not, o.created_by, 'item:vendor') then i.vendor end, 'part_number', case when ai_shows(v_not, o.created_by, 'item:part_number') then i.part_number end,
          'link', case when ai_shows(v_not, o.created_by, 'item:product_link') then i.product_link end, 'quantity', case when ai_shows(v_not, o.created_by, 'item:quantity') then i.quantity end, 'unit_price', case when ai_shows(v_not, o.created_by, 'item:unit_price') then i.unit_price end,
          'shipping', case when ai_shows(v_not, o.created_by, 'item:shipping_cost') then i.shipping_cost end, 'notes', case when ai_shows(v_not, o.created_by, 'item:notes') then i.notes end, 'arrived_on', i.arrived_on,
          'answers', (select jsonb_object_agg(f ->> 'label', i.data ->> (f ->> 'key')) from jsonb_array_elements(v_form -> 'itemFields') f where f -> 'builtin' is distinct from 'true' and coalesce(i.data ->> (f ->> 'key'), '') <> '' and ai_shows(v_not, o.created_by, 'item:' || (f ->> 'key'))))) order by i.n)
        from (select *, row_number() over (order by position, id::text) as n from request_items where request_id = v_id) i)))
    || case when v_line is null then '{}' else jsonb_build_object('treasurer', ai_lean(jsonb_build_object('step', case when o.status = 'Approved' then (select s.label from ai_ledger_steps() s where s.key = v_line ->> 'step') else o.status end,
        'note', case when v_line -> 'has_note' = 'false' then null when ai_fin() then (select p.notes from finance_purchases p where p.request_id = v_id) else 'There is one, only for people who see Finances.' end, 'version', v_line -> 'version',
        'steps', case when o.status = 'Approved' then (select jsonb_agg(s.label order by s.n) from ai_ledger_steps() s where s.counts = 'pipeline' and not s.hidden) end))) end
    || case when o.created_by = auth.uid() then '{}' else ai_not_shown_says(v_not, array(select jsonb_array_elements_text(v_not))) end;
end;
$$;

create or replace function public.aix_orders_queue(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare today date := os_day(now()); v_not jsonb := ai_not_shown(); v_wait jsonb := requests_waiting(); v_steps jsonb := request_steps(case when a ->> 'season' = 'all' then null else a ->> 'season' end) -> 'steps'; v_step text := case when a ? 'step' then ai_ledger_step(a ->> 'step') end; v_fin boolean := ai_fin();
begin
  perform ai_team_only();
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
  perform ai_team_only();
  return ai_list('history', (select jsonb_agg(ai_lean(to_jsonb(r) - 'moment') order by r.moment desc) from (
      select *, count(*) over () as "of" from (
        select e.created_at as moment, ai_when(e.created_at) as at, case when e.actor_id is distinct from v_by or v_by = auth.uid() or not v_not ? 'request:requester' then e.actor_name end as by, replace(e.kind, '_', ' ') as what, case when not v_part then nullif(e.note, '') end as note, case when not v_part then to_jsonb(e.changes) end as changes
        from request_events e where e.request_id = v_id
        union all select c.created_at, ai_when(c.created_at), c.changed_by_name, 'price of ' || c.item_name, nullif(c.reason, ''), jsonb_build_array(replace(c.field, '_', ' ') || ': ' || ai_money(c.old_value) || ' to ' || ai_money(c.new_value))
        from cost_changes c where c.request_id = v_id and not v_part) z order by moment desc limit 50) r), a)
    || case when v_part then '{"not_shown": "What changed in other people''s orders is shown to leads only."}'::jsonb else '{}' end;
end;
$$;


create or replace function public.aix_orders_already_have(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb; v_not jsonb := ai_not_shown();
begin
  perform ai_team_only();
  if jsonb_array_length(a -> 'items') = 0 then raise exception 'Say which items.'; end if;
  v := request_hints((select jsonb_agg(jsonb_build_object('name', x -> 'name', 'part', coalesce(x -> 'part_number', '""'), 'link', coalesce(x -> 'link', '""'), 'vendor', coalesce(x -> 'vendor', '""'))) from jsonb_array_elements(a -> 'items') x), coalesce(a ->> 'vendor', a -> 'items' -> 0 ->> 'vendor', ''), case when a ? 'except' then ai_order(a ->> 'except') end);
  return ai_lean(jsonb_build_object('found', (select jsonb_agg(ai_lean(jsonb_build_object('item', a -> 'items' -> (x ->> 'n')::int -> 'name', 'on_the_shelf', case when ai_off('inventory') then null else (x -> 'shelf') - 'changed' end, 'other_orders', x -> 'requests', 'and_more_orders', x -> 'more'))) from jsonb_array_elements(v -> 'lines') x),
      'usual_days_to_arrive', v #> '{vendor,days}'))
    || case when jsonb_array_length(v -> 'lines') = 0 then '{"answer": "Nothing like these on the shelf or in another open order."}'::jsonb else '{}' end;
end;
$$;

create or replace function public.aix_orders_form(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select jsonb_build_object('subsystems', value -> 'subsystems', 'priorities', value -> 'priorities', 'one_vendor_per_order', coalesce(value -> 'oneVendorPerRequest', 'false'),
    'budget_lines', case when exists (select 1 from jsonb_array_elements(value -> 'requestFields') f where f ->> 'type' = 'budget' and f -> 'hidden' is distinct from 'true') then (select coalesce(jsonb_agg(distinct x), '[]') from app_settings w, jsonb_object_keys(coalesce(w.value #> '{budgets,amounts}', '{}')) x where w.key = 'workflow_open') end,
    'questions', (select jsonb_agg(ai_lean(jsonb_build_object('question', f -> 'label', 'about', t.about, 'needed', f -> 'required', 'choices', f -> 'options', 'help', f -> 'help', 'usually', f -> 'default')) order by t.o, n)
      from (values (1, 'the order', value -> 'requestFields'), (2, 'each item', value -> 'itemFields')) t(o, about, fields), jsonb_array_elements(t.fields) with ordinality y(f, n) where f -> 'hidden' is distinct from 'true' and f ->> 'type' is distinct from 'section'))
  from app_settings where key = 'form'
  );
end;
$$;

create or replace function public.aix_orders_approval(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); o requests; v_line text; v jsonb := '{}'; v_total numeric := ai_order_total(v_id);
begin
  perform ai_team_only();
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
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select ai_list('orders', (select jsonb_agg(ai_lean(to_jsonb(r))) from (select o.season, o.order_date, o.item, o.requester, o.subteam, o.status, o.cost, nullif(o.ticket, '') as ticket, (select jsonb_object_agg(k, ai_cut(v #>> '{}', 200)) from jsonb_each(case when jsonb_typeof(o.fields) = 'object' then o.fields else '{}' end) f(k, v) where coalesce(v #>> '{}', '') <> '') as row, count(*) over () as "of"
    from archive_orders o where (a ->> 'season' is null or o.season = a ->> 'season') and (a ->> 'q' is null or ai_has(concat_ws(' ', o.item, o.requester, o.subteam, o.ticket, o.fields::text), ai_words(a ->> 'q')))
    order by o.order_date desc nulls last, o.season desc, o.row_number limit 50) r), a)
  || jsonb_build_object('imports', (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'season', i.season, 'file', i.source_file, 'rows', i.row_count) order by i.season desc), '[]') from archive_imports i))
  );
end;
$$;

create or replace function public.aix_orders_deleted(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select ai_list('deleted', (select jsonb_agg(ai_lean(to_jsonb(r))) from (select d.request_number as "order", d.title, d.season, d.status as state, d.total, d.reason, d.deleted_by_name as by, ai_when(d.deleted_at) as at, count(*) over () as "of"
    from deleted_requests d where (a ->> 'season' is null or d.season = a ->> 'season') order by d.deleted_at desc limit 50) r), a)
  );
end;
$$;


create or replace function public.aix_orders_competition(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := trip_mine();
begin
  perform ai_team_only();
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
    if c -> 'remove' = 'true' then perform ai_only(c, array['line', 'remove'], '"remove"'); end if;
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
  perform ai_team_only();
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
  perform ai_team_only();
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
  perform ai_team_only();
  perform withdraw_request(v_id);
  return jsonb_build_object('done', ai_order_called(v_id) || ' was taken back. It is a draft again.', 'link', ai_url('orders/#/requests/' || (select request_number from requests where id = v_id)));
end;
$$;

create or replace function public.aix_orders_arrived(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); v_on date := nullif(a ->> 'on', '')::date; v_ids uuid[]; n int; v_undo boolean := coalesce(a -> 'undo' = 'true', false); v_all int;
begin
  perform ai_team_only();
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
  perform ai_team_only();
  for x in select * from jsonb_array_elements(coalesce(a -> 'items', '[]')) loop
    if v_now -> 'items' -> ((x ->> 'line')::int - 1) is null or (x ->> 'line')::int < 1 then raise exception 'There is no line %.', x ->> 'line'; end if;
    v_items := v_items || jsonb_strip_nulls(jsonb_build_object('id', v_now -> 'items' -> ((x ->> 'line')::int - 1) -> 'id', 'item_name', x -> 'name', 'notes', x -> 'notes'));
  end loop;
  n := fix_request_wording(v_id, jsonb_strip_nulls(jsonb_build_object('title', a -> 'title', 'justification', a -> 'reason')), v_items);
  if n = 0 then raise exception 'It already says that, so nothing was changed.'; end if;
  return jsonb_build_object('done', 'The wording was changed. The old one is in its History.', 'version', ai_version(ai_order_now(v_id)));
end;
$$;

/** The Treasurer's line of an order for who may set its step without seeing Finances: its step, that there is a note, and what its version is. Never the note itself. */
create or replace function public.ai_treasurer_line(p_request uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('step', coalesce(p.dept_status, 'to_submit'), 'has_note', coalesce(p.notes, '') <> '', 'version', ai_version(case when p.id is null then '{}' else to_jsonb(p) end), 'at', p.updated_at, 'id', p.id)
  from (select 1) o left join finance_purchases p on p.request_id = p_request where sees_finances() or has_permission('request.order');
$$;

/** An order of a season that ended: what it cost stays as it is. Late money and refunds have their own place. */
create or replace function public.ai_season_open(p_request uuid)
returns void language plpgsql stable set search_path = public, pg_temp
as $$
declare o requests;
begin
  select * into o from requests where id = p_request;
  if o.season < ai_season() and o.status in ('Approved', 'Ordered', 'Received', 'Cancelled') then raise exception '% is from %, which has ended, so an AI doesn''t change what it cost. A refund or a late bill is recorded with finances_refund or finances_late_money; anything else on the website.', o.request_number, o.season; end if;
end;
$$;

create or replace function public.aix_orders_step(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); o requests; v_line jsonb; v_step text := case when a ? 'step' then ai_ledger_step(a ->> 'step') end;
begin
  perform ai_team_only();
  select * into o from requests where id = v_id;
  if v_step is null and not a ? 'note' then raise exception 'Say which "step", or the "note".'; end if;
  if o.status not in ('Approved', 'Ordered', 'Received') then raise exception '% is "%". Steps and notes are for orders that were approved.', o.request_number, o.status; end if;
  if v_step is not null and o.status <> 'Approved' then raise exception '% is "%", so its step comes from the order itself.', o.request_number, o.status; end if;
  if a ? 'note' and not ai_fin() then raise exception 'The Treasurer''s note is only for people who see Finances. Leave "note" out, or write a comment.'; end if;
  perform ai_hold('request', v_id);
  v_line := ai_treasurer_line(v_id);
  if a ->> 'version' is distinct from v_line ->> 'version' then raise exception 'The Treasurer''s line of % was changed since you read it, or no "version" came with it, so nothing was saved. Look it up again with orders_fields.', o.request_number using errcode = 'OS409'; end if;
  perform save_purchase_checked((v_line ->> 'id')::uuid, jsonb_build_object('request_id', v_id) || jsonb_strip_nulls(jsonb_build_object('dept_status', v_step, 'notes', a -> 'note')), (v_line ->> 'at')::timestamptz);
  return jsonb_build_object('done', ai_order_called(v_id) || ' was changed' || coalesce(': the step is ' || (select s.label from ai_ledger_steps() s where s.key = v_step), '') || '.');
end;
$$;

create or replace function public.aix_orders_budget_line(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); v_was text := (select ai_order_category(r, ai_fin(), '[]') from requests r where r.id = v_id);
begin
  perform ai_team_only();
  perform set_request_budget_line(v_id, case when sees_finances() then ai_budget_name(a ->> 'line') else a ->> 'line' end, coalesce(a ->> 'note', ''));
  return jsonb_build_object('done', ai_order_called(v_id) || ' counts toward ' || coalesce(nullif(a ->> 'line', ''), 'no budget line') || ' now.', 'was', v_was);
end;
$$;

create or replace function public.aix_orders_watcher(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); v_who uuid := ai_person(a ->> 'person'); v_name text := case when v_who = auth.uid() then 'This person' else (select full_name from profiles where id = v_who) end;
begin
  perform ai_team_only();
  perform set_request_watch(v_id, v_who, (a ->> 'on')::boolean);
  return jsonb_build_object('done', v_name || case when (a ->> 'on')::boolean then ' gets messages about ' else ' gets no more messages about ' end || ai_order_called(v_id) || '.');
end;
$$;

create or replace function public.aix_orders_add_link(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); return ai_add_link('request', ai_order(a ->> 'order'), a); end; $$;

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
  perform ai_team_only();
  a := ai_cents(a);
  p := jsonb_build_object('what', a ->> 'what', 'amount', a ->> 'amount', 'shop', coalesce(a ->> 'shop', ''), 'kind', coalesce(a ->> 'kind', ''), 'paid_on', coalesce(nullif(a ->> 'paid_on', ''), os_day(now())::text), 'team_card', coalesce(a -> 'team_card', 'false'));
  if p ->> 'kind' <> '' and not exists (select 1 from jsonb_array_elements(trips_open()) t where t ->> 'id' = v_trip::text and t -> 'kinds' ? (p ->> 'kind')) then
    raise exception '"%" isn''t one of its kinds. There are: %.', left(p ->> 'kind', 60), (select array_to_string(array(select jsonb_array_elements_text(t -> 'kinds')), ', ') from jsonb_array_elements(trips_open()) t where t ->> 'id' = v_trip::text);
  end if;
  -- the same purchase twice (a lost answer, or really two coffees): only when they say it is another one
  select x ->> 'number' into v_same from jsonb_array_elements(trip_mine()) x where x ->> 'trip_id' = v_trip::text and lower(x ->> 'what') = lower(btrim(p ->> 'what')) and (x ->> 'amount')::numeric = (p ->> 'amount')::numeric and x ->> 'paid_on' = p ->> 'paid_on' and x ->> 'status' <> 'Cancelled' limit 1;
  perform ai_days_ok(a, array['paid_on']);
  if v_same is not null and a -> 'another' is distinct from 'true' then raise exception 'That is there already, as %. If they bought it twice, send "another": true.', v_same; end if;
  v := trip_add(gen_random_uuid(), v_trip, p);
  return jsonb_build_object('done', 'Added as ' || (v ->> 'number') || case v ->> 'status' when 'Received' then '. It counts.' when 'Submitted' then '. It waits for a yes, and whoever decides is told.' else '.' end, 'order', v -> 'number',
    'still_needed', 'The picture of the receipt. Only they can add it: ' || ai_url('orders/#/bought'), 'undo', 'orders_bought_remove');
end;
$$;

create or replace function public.aix_orders_bought_change_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare x jsonb := ai_bought(a ->> 'order'); v_rows jsonb;
begin
  perform ai_team_only();
  a := ai_cents(a);
  perform ai_season_open(ai_order(a ->> 'order'));
  if coalesce(a ->> 'version', '') = '' then raise exception 'Look it up first with orders_competition and send its "version".'; end if;
  if a ->> 'version' <> ai_version(x -> 'updated_at') then raise exception 'It was changed since you read it, so nothing was saved. Look at it again.' using errcode = 'OS409'; end if;
  perform ai_days_ok(a, array['paid_on']);
  if a ? 'kind' and a ->> 'kind' <> '' and not x -> 'kinds' ? (a ->> 'kind') then raise exception '"%" isn''t one of its kinds. There are: %.', left(a ->> 'kind', 60), (select string_agg(k, ', ') from jsonb_array_elements_text(x -> 'kinds') k); end if;
  v_rows := jsonb_build_array(ai_row('Cost', ai_money((x ->> 'amount')::numeric), ai_money(coalesce((a ->> 'amount')::numeric, (x ->> 'amount')::numeric))), ai_row('What', case when a ? 'what' then x ->> 'what' end, case when a ? 'what' then a ->> 'what' end), ai_row('Shop', case when a ? 'shop' then coalesce(nullif(x ->> 'shop', ''), 'none') end, case when a ? 'shop' then coalesce(nullif(a ->> 'shop', ''), 'none') end),
    ai_row('Kind', case when a ? 'kind' then coalesce(nullif(x ->> 'kind', ''), 'none') end, case when a ? 'kind' then coalesce(nullif(a ->> 'kind', ''), 'none') end), ai_row('Bought on', case when a ? 'paid_on' then x ->> 'paid_on' end, case when a ? 'paid_on' then a ->> 'paid_on' end),
    ai_row('Paid with', case when a ? 'team_card' then case when x -> 'team_card' = 'true' then 'the team card' else 'their own money' end end, case when a ? 'team_card' then case when a -> 'team_card' = 'true' then 'the team card' else 'their own money' end end));
  return jsonb_build_object('title', 'Change this purchase?', 'yes', 'Change it', 'name', (x ->> 'number') || ': ' || (x ->> 'what') || ', ' || (x ->> 'trip'), 'link', 'orders/#/bought', 'rows', v_rows, 'warning', 'Above the competition''s limit it waits for a yes again.', 'record', jsonb_build_object('table', 'requests', 'id', x -> 'id'), 'print', a ->> 'version', 'fields', a || jsonb_build_object('order', x -> 'id'));
end;
$$;

create or replace function public.aix_orders_bought_change(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare x jsonb := ai_bought(a ->> 'order'); v jsonb; p jsonb;
begin
  perform ai_team_only();
  if coalesce(a ->> 'version', '') = '' then raise exception 'Look it up first with orders_competition and send its "version".'; end if;
  if a ->> 'version' <> ai_version(x -> 'updated_at') then raise exception 'It was changed since you read it, so nothing was saved. Look at it again.' using errcode = 'OS409'; end if;
  p := jsonb_build_object('what', coalesce(a -> 'what', x -> 'what'), 'amount', coalesce(a ->> 'amount', x ->> 'amount', ''), 'shop', coalesce(a -> 'shop', x -> 'shop'), 'kind', coalesce(a -> 'kind', x -> 'kind'), 'paid_on', coalesce(a -> 'paid_on', x -> 'paid_on'), 'team_card', coalesce(a -> 'team_card', x -> 'team_card'));
  v := trip_change((x ->> 'id')::uuid, p, (x ->> 'updated_at')::timestamptz);
  return jsonb_build_object('done', (v ->> 'number') || ' was changed.' || case v ->> 'status' when 'Received' then ' It counts.' when 'Submitted' then ' It waits for a yes.' else '' end, 'was', jsonb_build_object('what', x -> 'what', 'amount', x -> 'amount', 'shop', x -> 'shop', 'kind', x -> 'kind', 'paid_on', x -> 'paid_on', 'team_card', x -> 'team_card'));
end;
$$;

create or replace function public.aix_orders_bought_remove_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); v_back boolean := coalesce(a -> 'put_back' = 'true', false); o requests;
begin
  perform ai_team_only();
  perform ai_season_open(ai_order(a ->> 'order'));
  select * into o from requests where id = v_id;
  if o.trip_id is null or o.created_by is distinct from auth.uid() then raise exception 'This person bought nothing with the number "%" at a competition.', left(a ->> 'order', 40); end if;
  return ai_order_card(v_id, a) || jsonb_build_object('title', case when v_back then 'Put this purchase back?' else 'Take this purchase off?' end, 'yes', case when v_back then 'Put it back' else 'Take it off' end, 'link', 'orders/#/bought', 'after', case when v_back then 'It counts again' else 'Taken off' end,
    'warning', case when v_back then null else 'Its cost doesn''t count any more. It can be put back.' end);
end;
$$;

create or replace function public.aix_orders_bought_remove(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order');
begin
  perform ai_team_only();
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
  perform ai_team_only();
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
  perform ai_team_only();
  for v in select unnest(ai_orders_many(a -> 'orders')) order by 1 loop perform mark_ordered(v, nullif(a ->> 'on', '')::date, a ->> 'number', concat_ws(' ', a ->> 'note', ai_confirmed_note())); end loop;
  return '{}';
end;
$$;

create or replace function public.aix_orders_change_items_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); v_now jsonb := ai_order_now(v_id); v_new jsonb; v_old_total numeric := ai_order_total(v_id); v_total numeric;
begin
  perform ai_team_only();
  perform ai_season_open(ai_order(a ->> 'order'));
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
  perform ai_team_only();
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
  perform ai_team_only();
  perform ai_season_open(ai_order(a ->> 'order'));
  return v || jsonb_build_object('title', 'Cancel this order?', 'yes', 'Cancel the order', 'after', 'Cancelled', 'rows', (v -> 'rows') || jsonb_build_array(jsonb_build_array('Came back already', case when (f ->> 'refunded')::numeric > 0 and ai_fin() then ai_money((f ->> 'refunded')::numeric) end),
    jsonb_build_array('Already here', nullif((select string_agg(x, ', ') from jsonb_array_elements_text(f -> 'here') x), ''))), 'warning', 'Whoever asked for it is told, with the reason. Its cost doesn''t count any more.');
end;
$$;
create or replace function public.aix_orders_cancel(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform cancel_request(ai_order(a ->> 'order'), concat_ws(' ', a ->> 'note', ai_confirmed_note())); return '{}'; end; $$;

create or replace function public.aix_orders_uncancel_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$ begin
  perform ai_team_only();
  perform ai_season_open(ai_order(a ->> 'order'));
  return ai_order_card(ai_order(a ->> 'order'), a) || jsonb_build_object('title', 'Put this cancelled order back?', 'yes', 'Put it back', 'after', 'Where it was before', 'warning', 'Its cost counts again.'); end; $$;
create or replace function public.aix_orders_uncancel(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform restore_request(ai_order(a ->> 'order')); return '{}'; end; $$;

create or replace function public.aix_orders_paid_back_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_id uuid := ai_order(a ->> 'order'); o requests; v_undo boolean := coalesce(a -> 'undo' = 'true', false); v_owed numeric := owed_back(v_id);
begin
  perform ai_team_only();
  perform ai_days_ok(a, array['on']);
  if v_undo then perform ai_only(a, array['order', 'undo', 'amount'], '"undo"'); end if;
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
  perform ai_team_only();
  if a -> 'undo' = 'true' then
    if (select paid_back_on is null from requests where id = ai_order(a ->> 'order')) then raise exception 'It isn''t marked paid back.'; end if;
    perform undo_paid_back(ai_order(a ->> 'order'));
  else perform mark_paid_back(ai_order(a ->> 'order'), nullif(a ->> 'on', '')::date, (a ->> 'amount')::numeric); end if;
  return '{}';
end;
$$;

create or replace function public.aix_orders_owner_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select ai_order_card(r.id, a) || jsonb_build_object('title', 'Change whose order this is?', 'yes', 'Change it', 'before', coalesce((select full_name from profiles where id = r.created_by), 'Nobody'), 'after', (select full_name from profiles where id = ai_person(a ->> 'person')),
    'warning', 'They can then change it, take it back and mark it received, and it is theirs in every list.', 'fields', a || jsonb_build_object('order', r.id, 'person', ai_person(a ->> 'person')))
  from requests r where r.id = ai_order(a ->> 'order')
  );
end;
$$;
create or replace function public.aix_orders_owner(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform set_request_owner(ai_order(a ->> 'order'), ai_person(a ->> 'person')); return '{}'; end; $$;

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
  perform ai_team_only();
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
  perform ai_team_only();
  select * into o from requests where id = v_id;
  perform ai_no_uploads('request', v_id, 'orders/#/requests/' || o.request_number);
  if o.status in ('Draft', 'Changes Requested') and o.created_by = auth.uid() then perform delete_request(v_id); else perform purge_request(v_id, a ->> 'note'); end if;
  return '{}';
end;
$$;


/** Taking a link off a record of one kind. */
create or replace function public.ai_link_off_shows(p_kind text, a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select jsonb_build_object('title', 'Remove this link?', 'yes', 'Remove it', 'name', coalesce(nullif(x.label, ''), nullif(x.file_name, ''), x.url), 'before', x.url, 'after', 'Gone', 'warning', 'No copy is kept.', 'record', jsonb_build_object('table', 'attachments', 'id', x.id))
  from attachments x where x.id = (a ->> 'id')::uuid and case p_kind when 'request' then x.request_id when 'purchase' then x.finance_purchase_id when 'sponsor' then x.sponsor_card_id when 'part' then x.inventory_item_id end is not null $$;
create or replace function public.ai_link_off(a jsonb, p_page text)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_no_uploads('file', (a ->> 'id')::uuid, p_page); perform delete_attachment((a ->> 'id')::uuid); return '{}'; end; $$;
create or replace function public.aix_orders_remove_link_shows(a jsonb) returns jsonb language plpgsql stable set search_path = public, pg_temp as $$ begin perform ai_team_only(); return (select ai_link_off_shows('request', a)); end; $$;
create or replace function public.aix_orders_remove_link(a jsonb) returns jsonb language plpgsql set search_path = public, pg_temp as $$ begin perform ai_team_only(); return ai_link_off(a, 'orders/#/requests'); end; $$;

create or replace function public.aix_orders_delete_import_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select jsonb_build_object('title', 'Delete these archived orders?', 'yes', 'Delete them', 'name', i.source_file || ' (' || i.season || ')', 'before', i.row_count || ' orders', 'after', 'Gone', 'twice', true, 'warning', 'Gone for good. The spreadsheet can be imported again.', 'record', jsonb_build_object('table', 'archive_imports', 'id', i.id))
  from archive_imports i where i.id = (a ->> 'id')::uuid
  );
end;
$$;
create or replace function public.aix_orders_delete_import(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform delete_archive_import((a ->> 'id')::uuid); return '{}'; end; $$;

-- ---- Finances: what is shown ------------------------------------------------------------------------------------------------

/** The budgets of a season: today's, or those kept when it ended. */
create or replace function public.ai_season_budgets(p_season text)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select coalesce(case when not sees_finances() then '{}' when p_season = ai_season() then (select value -> 'budgets' from app_settings where key = 'workflow')
    else coalesce(finished_season(p_season) #> '{kept,budgets}', (select budgets from season_budgets where season = p_season)) end, '{}');
$$;

/**
 * The Treasurer's ledger of a season (null: all), a line for each purchase: orders that were approved, and purchases added in Finances. The rules are ledgerLines()
 * and groupOf() in orders/js/ledger.js; a season that ended goes by what was kept then, as endedSeason() in orders/js/seasonMath.js: its steps, names and category
 * field, and orders deleted since. tests/aiMoney.test.mjs checks that both say the same. Reads as the person, so only for who sees Finances.
 */
create or replace function public.ai_ledger(p_season text)
returns table (request_id uuid, purchase_id uuid, num text, description text, amount numeric, refunded numeric, pay text, owed numeric, category text, dept text, status text, label text, grp text, counts text, order_number text, day date, notes text, vendor text, place text, who text, refund_of text, version text)
language sql stable set search_path = public, pg_temp
as $$
  with ended as materialized (select s.season, finished_season(s.season) -> 'kept' as k from (select r.season from requests r union select p.season from finance_purchases p) s where sees_finances() and s.season <> '' and s.season <> ai_season() and (p_season is null or s.season = p_season)),
  kept as materialized (select season, k from ended where jsonb_typeof(k) = 'object'),
  step as materialized (select '' as ks, z.* from ai_ledger_steps() z union all select k.season, z.* from kept k, lateral ai_ledger_steps_of(k.k -> 'ledger') z),
  was as materialized (select k.season, x, (x ->> 'id')::uuid as id from kept k, jsonb_array_elements(k.k -> 'requests') x),
  refund as materialized (select (x ->> 'id')::uuid as id, (x ->> 'request_id')::uuid as request_id, x ->> 'number' as number, x ->> 'status' not in ('Approved', 'Ordered', 'Received') as off from jsonb_array_elements(finance_refunds()) x),
  own as materialized (select p.*, f.request_id as back_for, f.number as back_number, coalesce(f.off, false) and not exists (select 1 from was w where w.id = f.request_id and w.season = p.season and w.x ->> 'status' in ('Approved', 'Ordered', 'Received') and not exists (select 1 from requests r where r.id = w.id)) as gone, p.amount < 0 and p.dept_status <> 'cancelled' as is_back from finance_purchases p left join refund f on f.id = p.id where p.request_id is null),
  back as (select back_for, -sum(amount) as amount from own where is_back and back_for is not null group by back_for),
  req as (
    select r.id, r.season, r.request_number as num, coalesce(w.x ->> 'title', r.title) as title, coalesce(w.x ->> 'subsystem', r.subsystem) as place, r.status, r.already_paid, r.team_card, r.paid_back_on, r.paid_back_amount, r.paid_by_name, r.requester, r.data, to_jsonb(r) as j, r.created_at,
      (select max(a.created_at) from approvals a where a.request_id = r.id) as approved_at, i.order_date, i.department_order_number as ticket, x.total, x.vendors, p.id as pid, p.category as chosen, p.dept, p.dept_status, p.notes, to_jsonb(p) as line
    from requests r left join was w on w.id = r.id left join finance_purchases p on p.request_id = r.id left join order_information i on i.request_id = r.id
      cross join lateral (select coalesce(sum(order_line_total(q.quantity, q.unit_price) + coalesce(q.shipping_cost, 0)), 0) as total, string_agg(distinct nullif(btrim(q.vendor), ''), ', ') as vendors from request_items q where q.request_id = r.id) x
    where p_season is null or r.season = p_season
    union all   -- deleted since: the money was spent, and nobody is owed for it
    select w.id, w.season, w.x ->> 'request_number', w.x ->> 'title', w.x ->> 'subsystem', w.x ->> 'status', false, false, null, null, null, w.x ->> 'requester', w.x -> 'data', w.x, (w.x ->> 'created_at')::timestamptz,
      (w.x #>> '{latest_approval,created_at}')::timestamptz, nullif(w.x #>> '{order,order_date}', '')::date, w.x #>> '{order,department_order_number}', (w.x ->> 'total')::numeric, (select string_agg(v, ', ') from jsonb_array_elements_text(w.x -> 'vendors') v),
      null, p ->> 'category', p ->> 'dept', p ->> 'dept_status', p ->> 'notes', null
    from was w join kept k on k.season = w.season left join lateral (select y as p from jsonb_array_elements(k.k -> 'purchases') y where y ->> 'request_id' = w.id::text limit 1) l on true where not exists (select 1 from requests r where r.id = w.id)
  ), orders as (
    select q.*, coalesce(k.season, '') as ks, round(coalesce(b.amount, 0), 2) as refunded, case when k.season is null then ai_line_field() else nullif(k.k #>> '{budgets,field}', '') end as field,
      case q.status when 'Ordered' then 'ordered' when 'Received' then 'received' when 'Cancelled' then 'cancelled'
        else case when q.dept_status = 'cancelled' or exists (select 1 from step s where s.ks = coalesce(k.season, '') and s.key = q.dept_status and s.counts = 'pipeline') then q.dept_status else 'to_submit' end end as at_step,
      -- a season that ended keeps the days it showed then: cut from world time
      coalesce(q.order_date, case when e.season is null then os_day(coalesce(q.approved_at, q.created_at)) else (coalesce(q.approved_at, q.created_at) at time zone 'UTC')::date end) as day
    from req q left join kept k on k.season = q.season left join ended e on e.season = q.season left join back b on b.back_for = q.id where q.status in ('Approved', 'Ordered', 'Received', 'Cancelled')
  ), lines as (
    select o.ks, o.id as request_id, o.pid as purchase_id, o.num, coalesce(nullif(o.title, ''), 'Untitled request') as description, o.total as amount, o.refunded,
      case when o.already_paid and o.at_step = 'received' then case when o.team_card then 'card' when o.paid_back_on is not null then 'back' when round(o.total - o.refunded, 2) > 0 then 'owed' else 'none' end else '' end as pay,
      o.paid_back_amount as was_paid, coalesce(nullif(btrim(o.chosen), ''), btrim(o.j ->> o.field), btrim(o.data ->> o.field), '') as category, coalesce(o.dept, '') as dept, o.at_step as status, coalesce(o.ticket, '') as order_number, o.day,
      coalesce(o.notes, '') as notes, coalesce(o.vendors, '') as vendor, o.place, case when o.already_paid then coalesce(nullif(o.paid_by_name, ''), o.requester) else o.requester end as who, null::text as refund_of, ai_version(coalesce(o.line, '{}')) as version
    from orders o
    union all
    -- what came back: every refund that says it was for this purchase, and older ones of its season by their name, if only one purchase has it
    select coalesce(k.season, ''), null, w.id, null, w.description, w.amount,
      round(case when w.amount > 0 then coalesce((select -sum(z.amount) from own z where z.is_back and z.refund_of_purchase = w.id), 0) else 0 end
        + case when w.description <> '' and w.amount > 0 and not exists (select 1 from own z where z.id <> w.id and z.season = w.season and z.amount > 0 and z.description = w.description)
        then coalesce((select -sum(z.amount) from own z where z.season = w.season and z.back_for is null and z.refund_of_purchase is null and z.is_back and z.description = left('Refund: ' || w.description, 200)), 0) else 0 end, 2),
      '', null, coalesce(w.category, ''), coalesce(w.dept, ''), case when w.gone then 'cancelled' else coalesce(nullif(w.dept_status, ''), 'to_submit') end, coalesce(w.order_number, ''), w.purchased_on, coalesce(w.notes, ''), coalesce(w.vendor, ''),
      coalesce((select nullif(y ->> 'org_name', '') from jsonb_array_elements(k.k -> 'purchases') y where y ->> 'id' = w.id::text), (select s.name from org_subsystems s where s.id = w.subsystem_id), (select d.name from org_divisions d where d.id = w.division_id), ''), null,
      coalesce(w.back_number, (select z.description from own z where z.id = w.refund_of_purchase)), ai_version(to_jsonb(p))
    from own w join finance_purchases p on p.id = w.id left join kept k on k.season = w.season where p_season is null or w.season = p_season
  )
  select l.request_id, l.purchase_id, l.num, l.description, l.amount, l.refunded, l.pay, case l.pay when 'owed' then round(l.amount - l.refunded, 2) when 'back' then coalesce(l.was_paid, 0) else 0 end, l.category, l.dept, l.status, coalesce(s.label, l.status),
    case when l.status = 'cancelled' then 'cancelled' when l.pay = 'owed' then 'owed' when l.status = 'to_submit' then 'to_submit' when s.counts = 'pipeline' or s.key is null then 'dept' when l.status = 'ordered' then 'way' else 'done' end,
    case when l.status = 'cancelled' or l.amount is null then '' when s.counts = 'spent' then 'spent' else 'pipeline' end, l.order_number, l.day, l.notes, l.vendor, l.place, l.who, l.refund_of, l.version
  from lines l left join step s on s.ks = l.ks and s.key = l.status;
$$;

/** What came back for a purchase of Finances' own, whichever season it was recorded in. Null when older refunds go by a name that more than one purchase has. */
create or replace function public.ai_came_back(p_id uuid)
returns numeric language sql stable set search_path = public, pg_temp
as $$
  with p as (select * from finance_purchases where id = p_id),
  own as (select z.* from finance_purchases z where z.request_id is null), orders as (select (x ->> 'id')::uuid as id from jsonb_array_elements(finance_refunds()) x),
  named as (select coalesce(-sum(z.amount), 0) as amount from own z, p where z.amount < 0 and z.dept_status <> 'cancelled' and z.refund_of_purchase is null and p.description <> '' and z.description = left('Refund: ' || p.description, 200) and z.id not in (select id from orders))
  select case when named.amount > 0 and (select count(*) from own z, p where z.amount > 0 and z.description = p.description) > 1 then null
    else round(named.amount + coalesce((select -sum(z.amount) from own z where z.amount < 0 and z.dept_status <> 'cancelled' and z.refund_of_purchase = p_id), 0), 2) end from named where ai_team_only();
$$;

create or replace function public.ai_need_fin()
returns void language plpgsql stable set search_path = public, pg_temp
as $$ begin if not sees_finances() then raise exception 'Only people who can see Finances can see this.' using errcode = '42501'; end if; end; $$;

/** A category and everything under it, in small letters. */
create or replace function public.ai_budget_under(p text, p_budgets jsonb)
returns text[] language sql immutable set search_path = public, pg_temp
as $$
  with recursive p(child, parent) as (select lower(btrim(e.key)), lower(btrim(e.value)) from jsonb_each_text(coalesce(p_budgets -> 'parents', '{}')) e),
  down(name) as (select lower(btrim($1)) union select p.child from down join p on p.parent = down.name)
  select array_agg(name) from down;
$$;

create or replace function public.aix_finances_purchases(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_season text := ai_season_of(a ->> 'season'); v_under text[]; v_step text; v_rows jsonb; v_sum jsonb; v_out jsonb; v_off boolean := ai_off('orders');
  v_grp text := case a ->> 'group' when 'owed_to_people' then 'owed' when 'with_department' then 'dept' when 'on_the_way' then 'way' else a ->> 'group' end;
begin
  perform ai_team_only();
  perform ai_need_fin();
  -- a season that ended has the steps it had then
  if a ? 'step' then v_step := case when v_season = ai_season() then ai_ledger_step(a ->> 'step') else lower(btrim(a ->> 'step')) end; end if;
  if a ? 'category' then v_under := case when a ->> 'category' in ('', 'none') then array[''] else ai_budget_under(a ->> 'category', ai_season_budgets(case when v_season = 'all' then ai_season() else v_season end)) end; end if;
  with x as materialized (select l.* from ai_ledger(case when v_season = 'all' then null else v_season end) l
    where (v_grp is null or l.grp = v_grp) and (v_step is null or v_step in (l.status, lower(l.label))) and (v_grp is not null or v_step is not null or a -> 'cancelled' = 'true' or l.status <> 'cancelled')
      and (v_under is null or lower(btrim(l.category)) = any(v_under)) and (a ->> 'vendor' is null or ai_has(l.vendor, ai_words(a ->> 'vendor'))) and (a ->> 'person' is null or ai_has(l.who, ai_words(a ->> 'person')))
      and (a ->> 'q' is null or ai_has(concat_ws(' ', l.description, l.num, l.vendor, l.order_number, l.notes), ai_words(a ->> 'q')))
      and (nullif(a ->> 'from', '') is null or l.day >= (a ->> 'from')::date) and (nullif(a ->> 'to', '') is null or l.day <= (a ->> 'to')::date))
  , y as (select * from x where not (v_off and num is not null))
  select (select jsonb_agg(ai_lean(to_jsonb(r))) from (select coalesce(num, purchase_id::text) as id, description, amount, nullif(category, '') as category, label as step, day, case when grp in ('to_submit', 'dept', 'way') and day < os_day(now()) then os_day(now()) - day end as days_waiting, vendor,
        x.order_number, place as for_whom, who, case pay when 'owed' then 'owed to them: ' || ai_money(owed) when 'back' then 'paid back' when 'card' then 'team card' end as paid_by_a_member, nullif(refunded, 0) as came_back, case when not v_off then refund_of end as refund_of, ai_cut(notes, 300) as notes, version, count(*) over () as "of"
      from x where not (v_off and num is not null) order by day desc nulls first, num desc nulls last, description limit 50) r),
    jsonb_build_object('spent', round(coalesce(sum(amount) filter (where counts = 'spent'), 0), 2), 'approved_not_ordered', round(coalesce(sum(amount) filter (where counts = 'pipeline'), 0), 2), 'owed_to_people', round(coalesce(sum(owed) filter (where pay = 'owed'), 0), 2),
      'groups', (select coalesce(jsonb_object_agg(g, jsonb_build_object('count', n, 'amount', m)), '{}') from (select case grp when 'owed' then 'owed_to_people' when 'dept' then 'with_department' when 'way' then 'on_the_way' else grp end as g, count(*) as n, round(coalesce(sum(case when grp = 'owed' then owed else amount end), 0), 2) as m from y group by 1) z)),
    (select jsonb_build_object('orders', count(*), 'spent', round(coalesce(sum(amount) filter (where counts = 'spent'), 0), 2), 'approved_not_ordered', round(coalesce(sum(amount) filter (where counts = 'pipeline'), 0), 2), 'why', 'The team left Orders out for AIs, so they aren''t in the list or its sums.') from x where v_off and num is not null)
    into v_rows, v_sum, v_out from y;
  return ai_list('purchases', v_rows, a) || jsonb_build_object('season', v_season, 'all_of_them', v_sum) || case when (v_out ->> 'orders')::int > 0 then jsonb_build_object('left_out', v_out) else '{}' end;
end;
$$;

/** A purchase of Finances' own, by its id or what it's called this season. */
create or replace function public.ai_purchase(p text)
returns finance_purchases language plpgsql stable set search_path = public, pg_temp
as $$
declare r finance_purchases;
begin
  if p ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then select * into r from finance_purchases where id = p::uuid; end if;
  if r.id is null then select * into r from finance_purchases where id = ai_one((select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.description, 'also', nullif(x.order_number, ''))), '[]') from finance_purchases x where x.request_id is null and x.season = ai_season()), p, 'purchase in Finances'); end if;
  if r.request_id is not null then raise exception 'That line is the order %. Change it as an order.', (select request_number from requests where id = r.request_id); end if;
  return r;
end;
$$;

create or replace function public.aix_finances_purchase(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare p finance_purchases; l record; v_back numeric;
begin
  perform ai_team_only();
  perform ai_need_fin();
  p := ai_purchase(a ->> 'purchase');
  select * into l from ai_ledger(p.season) x where x.purchase_id = p.id;
  v_back := ai_came_back(p.id);
  return ai_lean(jsonb_build_object('id', p.id, 'description', p.description, 'amount', p.amount, 'category', p.category, 'step', l.label, 'vendor', p.vendor, 'for_whom', l.place, 'order_number', p.order_number, 'bought_on', p.purchased_on, 'season', p.season,
    'notes', p.notes, 'came_back', nullif(v_back, 0), 'can_still_come_back', nullif(greatest(l.amount - v_back, 0), 0), 'refunds_unclear', case when v_back is null then 'Older refunds go by a name that more than one purchase has.' end, 'refund_of', case when l.refund_of ~ '^[A-Z]+-[0-9]' and ai_off('orders') then null else l.refund_of end, 'files', ai_files('purchase', p.id), 'version', ai_version(to_jsonb(p)), 'link', ai_url('finances/#/finances/purchases')));
end;
$$;

/** What the sponsor cards of a season add up from: paid ones, and ones promised (countedCards() in orders/js/seasonMath.js). Empty when the team left Sponsors out for AIs, or for who may not see the board. */
create or replace function public.ai_sponsor_money(p_season text)
returns table (id uuid, name text, amount numeric, paid boolean, gift boolean, fund_id uuid, received_on date) language sql stable set search_path = public, pg_temp
as $$
  with k as materialized (select case when p_season <> ai_season() and sees_finances() and not ai_off('sponsors') then finished_season(p_season) -> 'kept' end as k),
  now as (select c.id, c.name, coalesce(c.amount, 0) as amount, c.kind, c.fund_id, c.received_on, s.x ->> 'kind' as means, concat_ws(' ', s.x ->> 'key', s.x ->> 'label') as called, false as was
    from sponsor_cards c join (select y as x from app_settings, jsonb_array_elements(case when jsonb_typeof(value -> 'stages') = 'array' then value -> 'stages' else '[]' end) y where key = 'sponsors') s on s.x ->> 'key' = c.stage where c.season = p_season and not ai_off('sponsors')),
  was as (select (c ->> 'id')::uuid as id, c ->> 'name' as name, coalesce((c ->> 'amount')::numeric, 0) as amount, c ->> 'kind' as kind, (c ->> 'fund_id')::uuid as fund_id, nullif(c ->> 'received_on', '')::date as received_on, x ->> 'kind' as means, concat_ws(' ', x ->> 'key', x ->> 'label') as called, true as was
    from k, jsonb_array_elements(case when jsonb_typeof(k.k) = 'object' then k.k -> 'cards' else '[]' end) c, jsonb_array_elements(k.k -> 'stages') x where x ->> 'key' = c ->> 'stage'),
  every as (select * from now union all select * from was),
  counted as (select e.*, e.means in ('received', 'done') as paid from every e where e.means in ('received', 'done') or (coalesce(nullif(e.means, ''), 'open') = 'open' and e.called ~* 'commit|pledge|promis')),
  later as (select * from counted c where not c.was and c.paid and not exists (select 1 from counted w where w.was and w.paid and w.id = c.id))
  select c.id, c.name, c.amount, c.paid, coalesce(c.kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)', c.fund_id, c.received_on
  from counted c where case when not exists (select 1 from k where jsonb_typeof(k.k) = 'object') then not c.was when c.was then not exists (select 1 from later l where l.id = c.id) else exists (select 1 from later l where l.id = c.id) end;
$$;

/** The funding sources of a season with what sponsor cards add to them: seasonFunding() and fundAmounts() in the page's code, checked against them in tests/aiMoney.test.mjs. */
create or replace function public.ai_sources(p_season text)
returns table (id uuid, name text, kind text, expected numeric, received numeric, own_received numeric, from_sponsors numeric, due numeric, expected_on date, received_on date, notes text, gift boolean, pos int, version text)
language sql stable set search_path = public, pg_temp
as $$
  with f as (select x.*, coalesce(x.kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)' as gift from finance_funds x where x.season = p_season),
  c as (select * from ai_sponsor_money(p_season))
  select f.id, f.name, f.kind, round(greatest(coalesce(f.expected, 0), coalesce(f.received, 0) + g.paid + g.due), 2), round(coalesce(f.received, 0) + g.paid, 2), f.received, g.paid, g.due, f.expected_on, f.received_on, f.notes, f.gift, f.position, ai_version(to_jsonb(f) - 'gift')
  from f cross join lateral (select coalesce(sum(c.amount) filter (where c.paid), 0) as paid, coalesce(sum(c.amount) filter (where not c.paid), 0) as due from c where c.fund_id = f.id and (f.gift or not c.gift)) g;
$$;

create or replace function public.ai_source(p text, p_season text default null)
returns uuid language sql stable set search_path = public, pg_temp
as $$ select ai_one((select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name)), '[]') from finance_funds f where f.season = coalesce(p_season, ai_season()) or f.id::text = lower(btrim(p))), p, 'funding source') $$;

/** What is in, promised and still to come in a season, from sources and the Sponsors board together, donated parts apart. */
create or replace function public.ai_money_in(p_season text)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  with s as (select * from ai_sources(p_season)), c as (select c.*, exists (select 1 from s where s.id = c.fund_id) as in_source, exists (select 1 from s where s.id = c.fund_id and s.gift) as in_gift from ai_sponsor_money(p_season) c)
  select jsonb_build_object('received', round((select coalesce(sum(received), 0) from s where not gift) + b.paid, 2), 'expected', round((select coalesce(sum(expected), 0) from s where not gift) + b.paid + b.due, 2),
    'sponsors_not_in_a_source', jsonb_build_object('received', b.paid, 'promised', b.due), 'donated_parts', round((select coalesce(sum(received), 0) from s where gift) + (select coalesce(sum(amount), 0) from c where gift and paid and not in_gift), 2))
  from (select coalesce(sum(amount) filter (where paid), 0) as paid, coalesce(sum(amount) filter (where not paid), 0) as due from c where not gift and not in_source) b;
$$;

create or replace function public.aix_finances_funding(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_season text := ai_season_of(a ->> 'season'); today date := os_day(now()); v_one uuid := case when a ? 'source' then ai_source(a ->> 'source', v_season) end;
begin
  perform ai_team_only();
  perform ai_need_fin();
  return jsonb_build_object('season', v_season, 'totals', ai_money_in(v_season)) || ai_list('sources', (select jsonb_agg(ai_lean(to_jsonb(r))) from (
    select s.id, s.name, s.kind, s.expected, s.received, nullif(greatest(s.expected - s.received, 0), 0) as to_come, s.expected_on, case when s.expected_on < today and s.expected > s.received and not s.gift then today - s.expected_on end as days_late, nullif(s.from_sponsors, 0) as of_that_from_sponsors, s.gift as donated_parts, ai_cut(s.notes, 1000) as notes,
      case when v_one is not null or a -> 'payments' = 'true' then (select jsonb_agg(ai_lean(jsonb_build_object('id', y.id, 'on', y.received_on, 'amount', y.amount, 'note', y.note)) order by y.received_on desc, y.created_at desc) from (select * from finance_payments y where y.fund_id = s.id order by y.received_on desc limit 50) y) end as payments, s.version, count(*) over () as "of"
    from ai_sources(v_season) s where (v_one is null or s.id = v_one) and (a -> 'late' is distinct from 'true' or (s.expected_on < today and s.expected > s.received and not s.gift)) order by s.pos, s.name limit 50) r), a)
    || case when ai_off('sponsors') then '{"left_out": "What sponsors gave: the team left Sponsors out for AIs."}'::jsonb else '{}' end;
end;
$$;

/** The 12 months of a season, August to July, with what came in and went out: seasonMonths() in orders/js/financeMath.js, checked against it. */
create or replace function public.ai_months(p_season text)
returns table (month text, came_in numeric, went_out numeric, expected numeric) language sql stable set search_path = public, pg_temp
as $$
  with m as (select to_char(make_date(left(p_season, 4)::int, 8, 1) + make_interval(months => i), 'YYYY-MM') as k from generate_series(0, 11) i where p_season ~ '^\d{4}-\d{4}$'),
  edge as (select min(k) as first, max(k) as last from m), s as (select * from ai_sources(p_season) where not gift),
  moved as (
    select received_on as d, amount as i, 0::numeric as o, 0::numeric as e from finance_payments y where fund_id in (select id from s)
    union all select s.received_on, coalesce(s.own_received, 0) - coalesce((select sum(amount) from finance_payments y where y.fund_id = s.id), 0), 0, 0 from s
    union all select c.received_on, c.amount, 0, 0 from ai_sponsor_money(p_season) c where c.paid and not c.gift and not exists (select 1 from ai_sources(p_season) g where g.id = c.fund_id and g.gift)
    union all select l.day, 0, l.amount, 0 from ai_ledger(p_season) l where l.counts = 'spent'
    union all select s.expected_on, 0, 0, greatest(s.expected - s.received, 0) from s where s.expected_on >= os_day(now()))
  select x.k, coalesce(sum(i), 0), coalesce(sum(o), 0), coalesce(sum(e), 0) from (select k from m union all select '') x left join (select *, case when d is null then '' else least(greatest(to_char(d, 'YYYY-MM'), first), last) end as mk from moved, edge) t on t.mk = x.k group by x.k order by x.k = '', x.k;
$$;

create or replace function public.aix_finances_months(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_season text := ai_season_of(a ->> 'season');
begin
  perform ai_team_only();
  perform ai_need_fin();
  if v_season !~ '^\d{4}-\d{4}$' then raise exception 'The season''s name doesn''t say its years, like 2026-2027.'; end if;
  return (select jsonb_build_object('season', v_season, 'months', jsonb_agg(ai_lean(jsonb_build_object('month', month, 'came_in', round(came_in, 2), 'went_out', round(went_out, 2), 'in_minus_out_so_far', total, 'still_expected', nullif(expected, 0))) order by month) filter (where month <> ''),
      'without_a_date', (select jsonb_build_object('came_in', came_in, 'went_out', went_out) from ai_months(v_season) where month = ''))
    from (select *, round(sum(came_in - went_out) over (order by month = '', month), 2) as total from ai_months(v_season)) z);
end;
$$;

create or replace function public.aix_finances_season(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_season text := ai_season_of(a ->> 'season'); v_now boolean := v_season = ai_season(); v_past jsonb; v_b jsonb; v_in jsonb; v_spent numeric; v_wait numeric; n finance_seasons;
begin
  perform ai_team_only();
  perform ai_need_fin();
  if not v_now then
    v_past := finished_season(v_season);
  end if;
  v_b := ai_season_budgets(v_season);
  v_in := ai_money_in(v_season);
  select coalesce(sum(amount) filter (where counts = 'spent'), 0), coalesce(sum(amount) filter (where counts = 'pipeline'), 0) into v_spent, v_wait from ai_ledger(v_season);
  select * into n from finance_seasons where season = v_season;
  return jsonb_build_object('season', v_season, 'ended', not v_now, 'came_in', v_in -> 'received', 'expected', v_in -> 'expected', 'donated_parts', v_in -> 'donated_parts', 'spent', round(v_spent, 2), 'approved_not_ordered', round(v_wait, 2), 'left_over', round((v_in ->> 'received')::numeric - v_spent, 2),
      'budgets', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('category', e.key, 'budget', e.value, 'under', (v_b -> 'parents') ->> e.key)) order by e.key), '[]') from jsonb_each_text(coalesce(v_b -> 'amounts', '{}')) e where e.value <> ''),
      'notes', ai_cut(coalesce(n.notes, ''), 20000), 'notes_version', ai_version(to_jsonb(coalesce(n.notes, ''))),
      'seasons', (select jsonb_agg(distinct s order by s) from (select season as s from requests where season <> '' union select season from finance_purchases where season <> '' union select season from finance_funds where season <> '') y))
    || case when v_now then '{}' else jsonb_build_object('came_late', v_past -> 'late') end;
end;
$$;

create or replace function public.aix_finances_budget_moves(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  perform ai_need_fin();
  return ai_list('moves', (select jsonb_agg(ai_lean(to_jsonb(r))) from (select m.from_name as "from", m.to_name as "to", m.amount, m.note, m.moved_by_name as by, ai_when(m.moved_at) as at, count(*) over () as "of" from budget_moves m
    where m.season = ai_season_of(a ->> 'season') and (a ->> 'category' is null or lower(btrim(a ->> 'category')) in (lower(m.from_name), lower(m.to_name))) order by m.moved_at desc limit 50) r), a);
end;
$$;

create or replace function public.ai_trip(p text)
returns uuid language sql stable set search_path = public, pg_temp
as $$ select ai_one((select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name)), '[]') from finance_trips t where t.season = ai_season() or t.id::text = lower(btrim(p))), p, 'competition') $$;

/** What a competition owes each person: what trip_pay_back pays (ready), and what still misses its receipt. */
create or replace function public.ai_trip_owed(p_trip uuid)
returns table (person uuid, name text, ready numeric, n int, missing numeric, orders jsonb) language sql stable set search_path = public, pg_temp
as $$
  select r.paid_by, max(r.paid_by_name), coalesce(sum(o.owed) filter (where f.there), 0), (count(*) filter (where f.there))::int, coalesce(sum(o.owed) filter (where not f.there), 0),
    coalesce(jsonb_agg(r.request_number order by r.request_number) filter (where not f.there), '[]')
  from requests r cross join lateral (select owed_back(r.id) as owed) o cross join lateral (select exists (select 1 from attachments x where x.request_id = r.id and x.path is not null and (x.mime like 'image/%' or x.mime = 'application/pdf' or x.file_name ~* '\.(pdf|png|jpe?g|webp|gif)$')) as there) f
  where r.trip_id = p_trip and r.status = 'Received' and r.paid_back_on is null and not r.team_card and o.owed > 0 and sees_finances() group by r.paid_by;
$$;

create or replace function public.aix_finances_competitions(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_one uuid := case when a ? 'competition' then ai_trip(a ->> 'competition') end;
begin
  perform ai_team_only();
  perform ai_need_fin();
  return ai_list('competitions', (select jsonb_agg(ai_lean(to_jsonb(r))) from (
    select t.id, t.name, t.starts_on, t.ends_on, t.closed_at is not null as closed, t.category, t.kinds, t.free_limit as nobody_approves_up_to, x.spent, greatest(t.free_limit - x.spent, 0) as left_before_approval, x.waiting,
      (select jsonb_agg(to_jsonb(k)) from (select nullif(r.trip_kind, '') as kind, round(sum(ai_order_total(r.id)), 2) as spent, count(*) as purchases from requests r where r.trip_id = t.id and r.status = 'Received' group by 1 order by 2 desc) k) as by_kind,
      (select jsonb_agg(ai_lean(jsonb_build_object('person', o.name, 'person_id', case when (select count(*) from profiles f where lower(btrim(f.full_name)) = lower(btrim(o.name))) <> 1 then o.person end, 'owed', o.ready, 'receipt_missing_for', nullif(o.missing, 0), 'those_orders', o.orders)) order by o.name) from ai_trip_owed(t.id) o) as people, ai_version(to_jsonb(t)) as version, count(*) over () as "of"
    from finance_trips t cross join lateral (select coalesce(sum(ai_order_total(r.id)) filter (where r.status = 'Received'), 0) as spent, count(*) filter (where r.status = 'Submitted') as waiting from requests r where r.trip_id = t.id) x
    where (v_one is null and (a -> 'all' = 'true' or t.season = ai_season())) or t.id = v_one order by t.closed_at is not null, t.starts_on desc limit 50) r), a);
end;
$$;

create or replace function public.aix_finances_settings(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := coalesce((select value from app_settings where key = 'ledger'), '{}');
begin
  perform ai_team_only();
  perform ai_need_fin();
  return jsonb_build_object('category_notes', coalesce(v -> 'categoryNotes', '{}'), 'steps', (select jsonb_agg(jsonb_build_object('step', label, 'counts_as', case counts when 'pipeline' then 'approved' when 'none' then 'nothing' else counts end, 'hidden', hidden) order by n) from ai_ledger_steps()),
    'who_sees_steps_in_orders', coalesce(v ->> 'showStepsInOrders', 'finances'), 'version', ai_version(v));
end;
$$;


-- ---- Finances: changes ----------------------------------------------------------------------------------------------------------

/** The fields of a purchase as the page's function takes them, checked: a real category, division or subsystem and step, more than $0. p_done: may it be a step that counts as spent (Received, Paid)? */
create or replace function public.ai_purchase_fields(a jsonb, p_done boolean default false)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb; v_step text := case when a ? 'step' then ai_ledger_step(a ->> 'step') end; o jsonb;
begin
  a := ai_cents(a);
  perform ai_days_ok(a, array['on']);
  if a ? 'description' and btrim(a ->> 'description') = '' then raise exception 'Say what was bought.'; end if;
  if a ? 'amount' and (a ->> 'amount')::numeric <= 0 then raise exception 'Enter an amount more than $0. Money that came back is a refund: finances_refund.'; end if;
  if not p_done and v_step is not null and v_step <> 'ordered' and exists (select 1 from ai_ledger_steps() where key = v_step and counts <> 'pipeline') then
    raise exception 'The person confirms that on the website: prepare it with finances_purchase_done.';
  end if;
  v := jsonb_strip_nulls(jsonb_build_object('description', a -> 'description', 'amount', case when a ? 'amount' then to_jsonb(round((a ->> 'amount')::numeric, 2)::text) end, 'vendor', a -> 'vendor', 'order_number', a -> 'order_number', 'purchased_on', a -> 'on', 'notes', a -> 'notes',
    'category', case when a ? 'category' then ai_budget_name(a ->> 'category') end, 'dept_status', v_step));
  if a ? 'for_whom' then
    if btrim(a ->> 'for_whom') = '' then v := v || '{"subsystem_id": "", "division_id": ""}';
    else
      o := ai_org(a ->> 'for_whom');
      v := v || jsonb_build_object('subsystem_id', case when o ? 'division' then '' else o -> 'subs' ->> 0 end, 'division_id', coalesce(o ->> 'division', ''));
    end if;
  end if;
  return v;
end;
$$;

create or replace function public.aix_finances_add_purchase(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v jsonb := '{"purchased_on": ""}' || ai_purchase_fields(a); v_same uuid; r jsonb;
begin
  perform ai_team_only();
  if not v ? 'amount' then raise exception 'Say what it cost.'; end if;
  if v ->> 'purchased_on' = '' then v := v || jsonb_build_object('purchased_on', os_day(now())); end if;
  select id into v_same from finance_purchases p where p.request_id is null and p.season = ai_season() and lower(btrim(p.description)) = lower(btrim(v ->> 'description')) and p.amount = (v ->> 'amount')::numeric and p.purchased_on = (v ->> 'purchased_on')::date limit 1;
  if v_same is not null and a -> 'another' is distinct from 'true' then raise exception 'That is there already (id %). If it was bought twice, send "another": true.', v_same; end if;
  r := os_save_once(gen_random_uuid(), 'purchase', jsonb_build_object('fields', v)) -> 'result';
  return jsonb_build_object('done', 'Added: ' || (v ->> 'description') || ', ' || ai_money((v ->> 'amount')::numeric) || '.', 'id', r -> 'id', 'receipt', 'A receipt is added on its page.', 'undo', 'finances_delete_purchase');
end;
$$;

/** The refunds in open seasons that follow a purchase to a new name: those that say it is theirs, and older ones by the name. */
create or replace function public.ai_refunds_of(p finance_purchases)
returns setof finance_purchases language sql stable set search_path = public, pg_temp
as $$
  select y.* from finance_purchases y where y.request_id is null and y.amount < 0 and y.season in (p.season, ai_season()) and (y.refund_of_purchase = p.id
    or (y.refund_of_purchase is null and y.refund_of is null and p.amount > 0 and p.description <> '' and y.description = left('Refund: ' || p.description, 200))) order by y.created_at, y.id;
$$;

/** After a cancelled refund was put back: no more came back than it cost. */
create or replace function public.ai_refund_fits(p_id uuid)
returns void language plpgsql stable set search_path = public, pg_temp
as $$
declare z finance_purchases; l record; v_for uuid; v_back numeric;
begin
  select * into z from finance_purchases where id = p_id;
  if z.refund_of is not null then
    select x.amount, x.refunded into l from ai_ledger(null) x where x.request_id = z.refund_of;
    v_back := l.refunded;
  else
    v_for := coalesce(z.refund_of_purchase, (select p.id from finance_purchases p where p.request_id is null and p.amount > 0 and p.season = z.season and p.description <> '' and left('Refund: ' || p.description, 200) = z.description limit 1));
    if v_for is null then return; end if;   -- money that came back for nothing on the list
    select p.amount into l from finance_purchases p where p.id = v_for;
    v_back := ai_came_back(v_for);
    if v_back is null then raise exception 'More than one purchase has the name of this refund, so it isn''t clear how much can come back. Change it on the website.'; end if;
  end if;
  if v_back > l.amount then raise exception 'With "%" % would have come back for something that cost %.', z.description, ai_money(v_back), ai_money(l.amount); end if;
end;
$$;

create or replace function public.ai_change_purchases(a jsonb, p_sure boolean)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare x jsonb; v_list jsonb := '[]'; v_fields jsonb; p finance_purchases; v_req uuid; v jsonb; v_was jsonb := '[]'; v_num text; v_line text; l record; z finance_purchases; v_own boolean; v_seen text[] := '{}'; v_again uuid[] := '{}'; v_too int := 0;
begin
  for x in select * from jsonb_array_elements(a -> 'purchases') loop
    v_own := x ->> 'id' ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' and exists (select 1 from finance_purchases where id = (x ->> 'id')::uuid and request_id is null);
    v_fields := ai_purchase_fields(x, p_sure and v_own);
    if lower(x ->> 'id') = any(v_seen) then raise exception '% is in there twice.', x ->> 'id'; end if;
    v_seen := v_seen || lower(x ->> 'id');
    if v_fields = '{}' then raise exception 'Say what to change on %.', x ->> 'id'; end if;
    if v_own then
      p := ai_purchase(x ->> 'id');
      select * into l from ai_ledger(p.season) y where y.purchase_id = p.id;
      -- what counts as spent already, or would from now on, is changed only with the person's yes
      if not p_sure and ((l.counts = 'spent' and v_fields ? 'amount' and (v_fields ->> 'amount')::numeric is distinct from p.amount)
        or (v_fields ? 'dept_status' and v_fields ->> 'dept_status' <> l.status and (l.counts = 'spent' or exists (select 1 from ai_ledger_steps() y where y.key = v_fields ->> 'dept_status' and y.counts = 'spent')))) then
        raise exception 'That changes what counts as spent (% is "%"), so the person confirms it: prepare it with finances_change_many.', p.description, l.label;
      end if;
      if p.amount < 0 and v_fields ? 'description' then raise exception '% is a refund, and its name says what it was for. It stays as it is.', p.description; end if;
      if p.amount < 0 and v_fields ? 'amount' then raise exception '% is a refund. Delete it and record it again to change its amount.', p.description; end if;
      if p.amount < 0 and p.dept_status = 'cancelled' and coalesce(v_fields ->> 'dept_status', 'cancelled') <> 'cancelled' then v_again := v_again || p.id; end if;
      v := ai_changed(to_jsonb(p), x ->> 'version', case when v_fields ? 'amount' then v_fields || jsonb_build_object('amount', (v_fields ->> 'amount')::numeric) else v_fields end, coalesce(nullif(p.description, ''), 'That purchase'));
      if v_fields ? 'amount' and (v_fields ->> 'amount')::numeric < coalesce(ai_came_back(p.id), l.refunded, 0) then raise exception 'More than that came back for % already.', p.description; end if;
      v_list := v_list || jsonb_build_object('id', p.id, 'fields', v_fields, 'expected', p.updated_at);
      v_was := v_was || (jsonb_build_object('id', p.id) || (v -> 'was'));
      -- its refunds of this season follow the new name, which is how the page finds them, and say from now on which purchase it was
      if v_fields ? 'description' and btrim(v_fields ->> 'description') <> p.description then
        if ai_came_back(p.id) is null then raise exception 'More than one purchase is called "%", and older refunds go by that name. Rename it on the website.', p.description; end if;
        for z in select * from ai_refunds_of(p) loop
          v_too := v_too + 1;
          v_list := v_list || jsonb_build_object('id', z.id, 'fields', jsonb_build_object('refund_of_purchase', p.id, 'description', left('Refund: ' || btrim(v_fields ->> 'description'), 200)), 'expected', z.updated_at);
        end loop;
      end if;
    else
      if ai_off('orders') then raise exception 'The team left Orders out for AIs.'; end if;
      v_req := ai_order(x ->> 'id');
      if v_fields - array['category', 'dept_status', 'notes'] <> '{}' then raise exception 'For the order % only the category, the step and the Treasurer''s note are changed here. The rest is changed on the order.', x ->> 'id'; end if;
      select request_number into v_num from requests where id = v_req;
      p := null;
      select * into p from finance_purchases where request_id = v_req;
      if x ->> 'version' is distinct from ai_version(case when p.id is null then '{}' else to_jsonb(p) end) then raise exception '% was changed since you read it, or no "version" came with it, so nothing was saved. Look it up again.', v_num using errcode = 'OS409'; end if;
      if v_fields ? 'category' then
        v_line := coalesce((select data ->> 'budget_line' from requests where id = v_req), '');
        if ai_line_field() = 'budget_line' then v_list := v_list || jsonb_build_object('request_id', v_req, 'line', v_fields -> 'category', 'was', v_line); v_fields := v_fields - 'category'; end if;
        v_was := v_was || jsonb_build_object('id', v_num, 'category', v_line);
      end if;
      if v_fields <> '{}' then
        v_list := v_list || (jsonb_build_object('id', p.id, 'request_id', v_req, 'fields', v_fields, 'expected', p.updated_at));
        v_was := v_was || jsonb_build_object('id', v_num, 'step', p.dept_status, 'notes', p.notes);
      end if;
    end if;
  end loop;
  perform save_purchases(v_list);
  perform ai_refund_fits(g) from unnest(v_again) g;
  return jsonb_build_object('done', jsonb_array_length(a -> 'purchases') || case when jsonb_array_length(a -> 'purchases') = 1 then ' purchase was changed.' else ' purchases were changed.' end || case v_too when 0 then '' when 1 then ' A refund of it was renamed too.' else ' ' || v_too || ' refunds were renamed too.' end, 'was', v_was);
end;
$$;

create or replace function public.aix_finances_change_purchase(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); return (select ai_change_purchases(jsonb_build_object('purchases', jsonb_build_array(a)), false)); end; $$;
create or replace function public.aix_finances_change_many_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare x jsonb; l record; f jsonb; v_items jsonb := '[]'; v_ids jsonb := '[]'; v_seen text := '';
begin
  perform ai_team_only();
  if jsonb_array_length(a -> 'purchases') = 0 then raise exception 'Say which purchases.'; end if;
  for x in select * from jsonb_array_elements(a -> 'purchases') loop
    select * into l from ai_ledger(null) z where z.num = upper(btrim(x ->> 'id')) or (z.num is null and z.purchase_id::text = lower(btrim(x ->> 'id')));
    if l.description is null then raise exception 'There is no purchase "%".', x ->> 'id'; end if;
    f := ai_purchase_fields(x, l.num is null);
    if coalesce(l.num, l.purchase_id::text) = any(array(select y ->> 'id' from jsonb_array_elements(v_ids) y)) then raise exception '% is in there twice.', coalesce(l.num, l.description); end if;
    if x ->> 'version' is distinct from l.version then raise exception '% was changed since you read it, or no "version" came with it, so nothing was saved. Look it up again, and make your change to what is there now.', coalesce(l.num, l.description) using errcode = 'OS409'; end if;
    v_items := v_items || to_jsonb(concat_ws(' ', l.num, l.description) || ': ' || concat_ws('; ', case when x ? 'description' then 'name ' || ai_was(l.description, f ->> 'description') end, case when x ? 'amount' then 'cost ' || ai_was(ai_money(l.amount), ai_money((f ->> 'amount')::numeric)) end,
      case when x ? 'category' then 'category ' || ai_was(coalesce(nullif(l.category, ''), 'none'), coalesce(nullif(f ->> 'category', ''), 'none')) end, case when x ? 'step' then 'step ' || ai_was(l.label, (select label from ai_ledger_steps() where key = f ->> 'dept_status')) end,
      case when x ? 'vendor' then 'vendor ' || ai_was(coalesce(nullif(l.vendor, ''), 'none'), coalesce(nullif(f ->> 'vendor', ''), 'none')) end, case when x ? 'for_whom' then 'for ' || ai_was(coalesce(nullif(l.place, ''), 'nobody'), coalesce(nullif(x ->> 'for_whom', ''), 'nobody')) end,
      case when x ? 'order_number' then 'order number ' || ai_was(coalesce(nullif(l.order_number, ''), 'none'), coalesce(nullif(f ->> 'order_number', ''), 'none')) end, case when x ? 'on' then 'bought on ' || ai_was(coalesce(l.day::text, 'no day'), coalesce(nullif(f ->> 'purchased_on', ''), 'no day')) end,
      case when x ? 'notes' then 'notes ' || ai_was(coalesce(nullif(l.notes, ''), 'none'), coalesce(nullif(f ->> 'notes', ''), 'none')) end));
    if x ? 'description' and l.num is null then select v_items || coalesce(jsonb_agg('Renamed with it: ' || z.description || ' → ' || left('Refund: ' || btrim(f ->> 'description'), 200)), '[]') into v_items from finance_purchases p, ai_refunds_of(p) z where p.id = l.purchase_id and btrim(f ->> 'description') <> p.description; end if;
    v_ids := v_ids || (x || jsonb_build_object('id', coalesce(l.num, l.purchase_id::text)));
    v_seen := v_seen || l.version || coalesce(l.category, '') || f::text;   -- also what a name stands for
  end loop;
  return jsonb_build_object('title', case when jsonb_array_length(v_ids) = 1 then 'Change this purchase?' else 'Change these purchases?' end, 'yes', 'Change it', 'name', case when jsonb_array_length(v_ids) = 1 then concat_ws(' ', l.num, l.description) else jsonb_array_length(v_ids) || ' purchases' end, 'link', 'finances/#/finances/purchases', 'items', v_items, 'warning', case when jsonb_array_length(v_ids) > 1 then 'All of them or none.' end, 'print', md5(v_seen), 'fields', jsonb_build_object('purchases', v_ids));
end;
$$;
create or replace function public.aix_finances_change_many(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); return (select ai_change_purchases(a, true)); end; $$;

create or replace function public.ai_gift(p_kind text)
returns boolean language sql immutable set search_path = public, pg_temp as $$ select coalesce(p_kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)' $$;
/** The kinds the page offers for a source, and those the team uses. */
create or replace function public.ai_source_kinds()
returns text[] language sql stable set search_path = public, pg_temp
as $$ select array['University allocation', 'Donations', 'Department', 'Sponsorship', 'Grant', 'Fundraiser', 'In-kind (parts or services)', 'Other'] || array(select distinct on (lower(btrim(kind))) btrim(kind) from finance_funds where btrim(coalesce(kind, '')) <> '' and lower(btrim(kind)) not in ('university allocation', 'donations', 'department', 'sponsorship', 'grant', 'fundraiser', 'in-kind (parts or services)', 'other') order by lower(btrim(kind)), kind) where ai_team_only() $$;

create or replace function public.aix_finances_source_kind_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare f finance_funds;
begin
  perform ai_team_only();
  if not lower(btrim(a ->> 'kind')) = any(array(select lower(k) from unnest(ai_source_kinds()) k)) then raise exception 'The kind is one of: %.', array_to_string(ai_source_kinds(), ', '); end if;
  a := a || jsonb_build_object('kind', (select k from unnest(ai_source_kinds()) k where lower(k) = lower(btrim(a ->> 'kind')) limit 1));
  select * into f from finance_funds where id = ai_source(a ->> 'source');
  if f.kind = btrim(a ->> 'kind') then raise exception 'It is of that kind already.'; end if;
  return ai_fund_card(f, a) || jsonb_build_object('title', 'Change the kind of this source?', 'yes', 'Change it', 'before', coalesce(nullif(f.kind, ''), 'No kind'), 'after', btrim(a ->> 'kind'), 'rows', jsonb_build_array(jsonb_build_array('Received', (select ai_money(y.received) from ai_sources(f.season) y where y.id = f.id))),
    'warning', case when ai_gift(a ->> 'kind') and not ai_gift(f.kind) then 'It counts as donated parts then, not as money that came in.' when ai_gift(f.kind) and not ai_gift(a ->> 'kind') then 'It counts as money that came in then, not as donated parts.' end);
end;
$$;
create or replace function public.aix_finances_source_kind(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ declare f finance_funds; begin perform ai_team_only(); select * into f from finance_funds where id = ai_source(a ->> 'source'); perform save_fund_checked(f.id, jsonb_build_object('kind', btrim(a ->> 'kind')), f.updated_at); return '{}'; end; $$;

create or replace function public.aix_finances_save_source(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare f finance_funds; v jsonb := jsonb_strip_nulls(jsonb_build_object('name', a -> 'name', 'kind', a -> 'kind', 'expected', case when a ? 'expected' then to_jsonb(round((a ->> 'expected')::numeric, 2)::text) end, 'expected_on', a -> 'expected_on', 'notes', a -> 'notes')); x jsonb; v_id uuid;
begin
  perform ai_team_only();
  perform ai_days_ok(a, array['expected_on']);
  if not a ? 'source' then
    if btrim(coalesce(a ->> 'name', '')) = '' then raise exception 'Give the source a "name", or say which "source" to change.'; end if;
    if exists (select 1 from finance_funds where season = ai_season() and lower(btrim(name)) = lower(btrim(a ->> 'name'))) then raise exception 'There is a source called "%" this season already. Send it as "source" to change it.', a ->> 'name'; end if;
    v_id := (save_fund_checked(null, v, null) ->> 'id')::uuid;
    return jsonb_build_object('done', 'Added: ' || (a ->> 'name') || '. Money that came in is recorded with finances_money_in.', 'id', v_id);
  end if;
  v_id := ai_source(a ->> 'source');
  perform ai_hold('fund', v_id);
  select * into f from finance_funds where id = v_id;
  if a ? 'kind' and ai_gift(a ->> 'kind') <> ai_gift(f.kind) and exists (select 1 from ai_sources(f.season) y where y.id = v_id and y.received > 0) then
    raise exception 'That moves money that came in between cash and donated parts, so the person confirms it: prepare it with finances_source_kind.';
  end if;
  x := ai_changed(to_jsonb(f), a ->> 'version', case when v ? 'expected' then v || jsonb_build_object('expected', (v ->> 'expected')::numeric) else v end, 'The source ' || f.name);
  perform save_fund_checked(v_id, v, f.updated_at);
  return jsonb_build_object('done', f.name || ' was changed.', 'was', x -> 'was');
end;
$$;

create or replace function public.aix_finances_add_link(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ declare p finance_purchases := ai_purchase(a ->> 'purchase'); begin perform ai_team_only(); return ai_add_link('purchase', p.id, a); end; $$;

create or replace function public.aix_finances_category_note(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare s app_settings; v jsonb; v_name text := ai_budget_name(a ->> 'category'); v_key text;
begin
  perform ai_team_only();
  if v_name = '' then raise exception 'Say which category.'; end if;
  select * into s from app_settings where key = 'ledger';
  s.value := coalesce(s.value, '{}');
  select k into v_key from jsonb_object_keys(coalesce(s.value -> 'categoryNotes', '{}')) k where lower(btrim(k)) = lower(v_name) limit 1;
  v := ai_changed(s.value, a ->> 'version', jsonb_build_object(coalesce(v_key, v_name), btrim(a ->> 'note')), 'The settings of Finances', '{categoryNotes}');
  v := jsonb_set(v, '{save,categoryNotes}', (select coalesce(jsonb_object_agg(k, x), '{}') from jsonb_each(v #> '{save,categoryNotes}') y(k, x) where x <> '""'));
  perform update_settings_checked('ledger', v -> 'save', s.updated_at);
  return jsonb_build_object('done', case when btrim(a ->> 'note') = '' then 'The note on ' || v_name || ' was taken off.' else 'The note on ' || v_name || ' was saved.' end, 'was', v -> 'was');
end;
$$;

create or replace function public.aix_finances_season_note(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_was text;
begin
  perform ai_team_only();
  perform ai_hold('season', null);
  v_was := coalesce((select notes from finance_seasons where season = ai_season()), '');
  if a ? 'add' then
    if a ? 'text' then raise exception 'Send "add" or "text", not both.'; end if;
    perform save_finance_season(ai_season(), jsonb_build_object('notes', concat_ws(E'\n', nullif(v_was, ''), a ->> 'add')));
    return jsonb_build_object('done', 'Added to the notes of ' || ai_season() || '.');
  end if;
  if not a ? 'text' then raise exception 'Say what to "add", or send the whole new "text".'; end if;
  perform ai_changed(jsonb_build_object('notes', v_was), case when a ->> 'version' = ai_version(to_jsonb(v_was)) then ai_version(jsonb_build_object('notes', v_was)) else coalesce(a ->> 'version', '') end, jsonb_build_object('notes', a -> 'text'), 'The notes of the season');
  perform save_finance_season(ai_season(), jsonb_build_object('notes', a ->> 'text'));
  return jsonb_build_object('done', 'The notes of ' || ai_season() || ' were changed.', 'was', ai_cut(v_was, 5000));
end;
$$;

create or replace function public.aix_finances_competition_close(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_trip(a ->> 'competition');
begin
  perform ai_team_only();
  perform close_trip(v_id, (a ->> 'closed')::boolean);
  return jsonb_build_object('done', (select name from finance_trips where id = v_id) || case when (a ->> 'closed')::boolean then ' is closed: nobody can add purchases to it.' else ' is open again.' end);
end;
$$;

-- ---- Finances: the person confirms -------------------------------------------------------------------------------------------------

create or replace function public.ai_purchase_card(p finance_purchases, a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select jsonb_build_object('name', coalesce(nullif(p.description, ''), 'A purchase without a name'), 'link', 'finances/#/finances/purchases', 'record', jsonb_build_object('table', 'finance_purchases', 'id', p.id), 'print', ai_version(to_jsonb(p)), 'fields', a || jsonb_build_object('purchase', p.id),
    'rows', jsonb_build_array(jsonb_build_array('Cost', ai_money(p.amount)), jsonb_build_array('Category', p.category), jsonb_build_array('Vendor', p.vendor), jsonb_build_array('Bought on', p.purchased_on))) where ai_team_only();
$$;

create or replace function public.aix_finances_purchase_done_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare p finance_purchases := ai_purchase(a ->> 'purchase'); v_step text := ai_ledger_step(a ->> 'step');
begin
  perform ai_team_only();
  if a ->> 'version' is distinct from ai_version(to_jsonb(p)) then raise exception 'It was changed since you read it, or no "version" came with it. Look it up again.' using errcode = 'OS409'; end if;
  if v_step = p.dept_status then raise exception 'It is at that step already.'; end if;
  return ai_purchase_card(p, a || jsonb_build_object('step', v_step)) || jsonb_build_object('title', 'Change the step of this purchase?', 'yes', 'Change it', 'before', (select label from ai_ledger_steps() where key = p.dept_status), 'after', (select label from ai_ledger_steps() where key = v_step));
end;
$$;
create or replace function public.aix_finances_purchase_done(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ declare p finance_purchases := ai_purchase(a ->> 'purchase'); begin perform ai_team_only(); perform save_purchase_checked(p.id, jsonb_build_object('dept_status', ai_ledger_step(a ->> 'step')), p.updated_at); if p.amount < 0 and p.dept_status = 'cancelled' then perform ai_refund_fits(p.id); end if; return '{}'; end; $$;

/** What a refund is for: the ledger line of an order or a purchase, and how much can still come back. */
create or replace function public.ai_refund_for(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare l record; v_req uuid; p finance_purchases; v_back numeric;
begin
  a := ai_cents(a);
  if (a ? 'order') = (a ? 'purchase') then raise exception 'Say which "order" or which "purchase" the money came back for.'; end if;
  if a ? 'order' and ai_off('orders') then raise exception 'The team left Orders out for AIs.'; end if;
  if a ? 'order' then v_req := ai_order(a ->> 'order'); else p := ai_purchase(a ->> 'purchase'); end if;
  select * into l from ai_ledger(null) x where case when v_req is not null then x.request_id = v_req else x.purchase_id = p.id end;
  if l is null or l.counts <> 'spent' then raise exception 'Nothing was spent on that, so nothing can come back for it.'; end if;
  if p.amount < 0 then raise exception 'That is a refund itself.'; end if;
  perform ai_days_ok(a, array['on']);
  v_back := case when v_req is not null then l.refunded else ai_came_back(p.id) end;
  if v_back is null then raise exception 'More than one purchase is called "%", and an older refund goes by that name, so it isn''t clear how much can still come back. This one is recorded on the website: %', p.description, ai_url('finances/#/finances/purchases'); end if;
  if l.pay = 'back' then raise exception 'They were paid back for it already. Undo that first, then record the refund.'; end if;
  if (a ->> 'amount')::numeric <= 0 then raise exception 'Enter an amount more than $0.'; end if;
  if round((a ->> 'amount')::numeric, 2) > greatest(0, round(l.amount - v_back, 2)) then raise exception 'At most % can still come back for it: it cost %, and % came back.', ai_money(greatest(0, l.amount - v_back)), ai_money(l.amount), ai_money(v_back); end if;
  return to_jsonb(l) || jsonb_build_object('refunded', v_back);
end;
$$;
create or replace function public.aix_finances_refund_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare l jsonb := ai_refund_for(a);
begin
  perform ai_team_only();
  a := ai_cents(a);
  return jsonb_build_object('title', 'Record this refund?', 'yes', 'Record it', 'name', concat_ws(': ', l ->> 'num', l ->> 'description'), 'link', case when l ->> 'num' is null then 'finances/#/finances/purchases' else 'orders/#/requests/' || (l ->> 'num') end,
    'before', ai_money((l ->> 'amount')::numeric - (l ->> 'refunded')::numeric) || ' after what came back so far', 'after', ai_money((l ->> 'amount')::numeric - (l ->> 'refunded')::numeric - round((a ->> 'amount')::numeric, 2)),
    'rows', jsonb_build_array(jsonb_build_array('Came back', ai_money((a ->> 'amount')::numeric)), jsonb_build_array('On', coalesce(nullif(a ->> 'on', ''), 'the day you confirm')), jsonb_build_array('Category', l ->> 'category')),
    'warning', case when l ->> 'pay' = 'owed' then (l ->> 'who') || ' is owed that much less.' end, 'print', ai_version(l), 'fields', a || case when a ? 'order' then jsonb_build_object('order', l -> 'request_id') else jsonb_build_object('purchase', l -> 'purchase_id') end)
    || jsonb_build_object('record', case when a ? 'order' then jsonb_build_object('table', 'requests', 'id', l -> 'request_id') else jsonb_build_object('table', 'finance_purchases', 'id', l -> 'purchase_id') end);
end;
$$;
create or replace function public.aix_finances_refund(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare l jsonb := ai_refund_for(a); p finance_purchases;
begin
  perform ai_team_only();
  select * into p from finance_purchases where id = (l ->> 'purchase_id')::uuid;
  perform os_save_once(gen_random_uuid(), 'purchase', jsonb_build_object('fields', jsonb_build_object('season', ai_season(), 'description', left('Refund: ' || coalesce((l ->> 'num') || ' ', '') || (l ->> 'description'), 200), 'amount', (-round((a ->> 'amount')::numeric, 2))::text,
    'category', l -> 'category', 'dept', l -> 'dept', 'order_number', l -> 'order_number', 'vendor', l -> 'vendor', 'subsystem_id', coalesce(p.subsystem_id::text, ''), 'division_id', case when p.subsystem_id is null then coalesce(p.division_id::text, '') else '' end,
    'purchased_on', coalesce(nullif(a ->> 'on', ''), os_day(now())::text), 'dept_status', 'received', 'notes', concat_ws(' ', a ->> 'note', ai_confirmed_note()), 'refund_of', coalesce(l ->> 'request_id', '')) || case when l ->> 'request_id' is null then jsonb_build_object('refund_of_purchase', l -> 'purchase_id') else '{}' end));
  return '{}';
end;
$$;

create or replace function public.ai_fund_card(f finance_funds, a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select jsonb_build_object('name', f.name || ' (' || f.season || ')', 'link', 'finances/#/finances/funding', 'record', jsonb_build_object('table', 'finance_funds', 'id', f.id), 'print', ai_version(to_jsonb(f)), 'fields', a || jsonb_build_object('source', f.id)) where ai_team_only() $$;

create or replace function public.aix_finances_money_in_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare f finance_funds;
begin
  perform ai_team_only();
  a := ai_cents(a);
  perform ai_days_ok(a, array['on']);
  select * into f from finance_funds where id = ai_source(a ->> 'source');
  return ai_fund_card(f, a) || jsonb_build_object('title', 'Did this money come in?', 'yes', 'Record it', 'before', ai_money(f.received) || ' in so far', 'after', ai_money(coalesce(f.received, 0) + (a ->> 'amount')::numeric),
    'rows', jsonb_build_array(jsonb_build_array('Amount', ai_money((a ->> 'amount')::numeric)), jsonb_build_array('Came in on', a ->> 'on'), jsonb_build_array('Expected in all', ai_money(f.expected))));
end;
$$;
create or replace function public.aix_finances_money_in(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform add_fund_payment(ai_source(a ->> 'source'), round((a ->> 'amount')::numeric, 2)::text, a ->> 'on', coalesce(a ->> 'note', '')); return '{}'; end; $$;

create or replace function public.aix_finances_money_in_remove_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select ai_fund_card(f, a) || jsonb_build_object('title', 'Take this payment off?', 'yes', 'Take it off', 'before', ai_money(f.received) || ' in so far', 'after', ai_money(coalesce(f.received, 0) - y.amount), 'rows', jsonb_build_array(jsonb_build_array('Amount', ai_money(y.amount)), jsonb_build_array('Came in on', y.received_on), jsonb_build_array('Note', y.note)),
    'warning', 'No copy is kept.', 'record', jsonb_build_object('table', 'finance_payments', 'id', y.id), 'fields', a) from finance_payments y join finance_funds f on f.id = y.fund_id where y.id = (a ->> 'id')::uuid
  );
end;
$$;
create or replace function public.aix_finances_money_in_remove(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform delete_fund_payment((a ->> 'id')::uuid); return '{}'; end; $$;

create or replace function public.aix_finances_delete_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare p finance_purchases; f finance_funds;
begin
  perform ai_team_only();
  if (a ? 'purchase') = (a ? 'source') then raise exception 'Say which "purchase" or which "source".'; end if;
  if a ? 'purchase' then
    p := ai_purchase(a ->> 'purchase');
    return ai_purchase_card(p, a) || jsonb_build_object('title', 'Delete this purchase?', 'yes', 'Delete it', 'after', 'Gone from Finances', 'warning', 'It can be put back for 90 days.');
  end if;
  select * into f from finance_funds where id = ai_source(a ->> 'source');
  return ai_fund_card(f, a) || jsonb_build_object('title', 'Delete this funding source?', 'yes', 'Delete it', 'after', 'Gone from Finances', 'rows', jsonb_build_array(jsonb_build_array('Received', ai_money(f.received)), jsonb_build_array('Payments', (select count(*) from finance_payments y where y.fund_id = f.id))),
    'warning', 'Its payments go with it. It can be put back for 90 days.');
end;
$$;
create or replace function public.aix_finances_delete(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare p finance_purchases;
begin
  perform ai_team_only();
  if a ? 'purchase' then p := ai_purchase(a ->> 'purchase'); perform delete_purchase(p.id); else perform delete_fund(ai_source(a ->> 'source')); end if;
  return '{}';
end;
$$;
create or replace function public.aix_finances_remove_link_shows(a jsonb) returns jsonb language plpgsql stable set search_path = public, pg_temp as $$ begin perform ai_team_only(); return (select ai_link_off_shows('purchase', a)); end; $$;
create or replace function public.aix_finances_remove_link(a jsonb) returns jsonb language plpgsql set search_path = public, pg_temp as $$ begin perform ai_team_only(); return ai_link_off(a, 'finances/#/finances/purchases'); end; $$;

-- ---- Budgets: the person confirms ----------------------------------------------------------------------------------------------------

create or replace function public.ai_budgets()
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select coalesce((select value -> 'budgets' from app_settings where key = 'workflow' and sees_finances()), '{}') $$;
/** What every confirm page about the budgets shows and holds. */
create or replace function public.ai_budget_card(p_name text, a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select jsonb_build_object('name', p_name, 'link', 'finances/#/finances/budget', 'record', '{"table": "app_settings", "id": "workflow", "column": "key"}'::jsonb, 'print', ai_version(ai_budgets()), 'fields', a) where ai_team_only() $$;
create or replace function public.ai_budget_amount(p text)
returns numeric language sql stable set search_path = public, pg_temp
as $$ select nullif(e.value, '')::numeric from jsonb_each_text(coalesce(ai_budgets() -> 'amounts', '{}')) e where lower(btrim(e.key)) = lower(btrim(p)) limit 1 $$;

create or replace function public.aix_finances_budget_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_new boolean := not lower(btrim(a ->> 'category')) = any(array(select lower(x) from unnest(ai_budget_names()) x)); v_name text := case when v_new then btrim(a ->> 'category') else ai_budget_name(a ->> 'category') end;
begin
  perform ai_team_only();
  a := ai_cents(a);
  if v_name = '' then raise exception 'Say which category.'; end if;
  if v_new and a -> 'new' is distinct from 'true' then perform ai_budget_name(v_name); end if;
  if not v_new and a -> 'new' = 'true' then raise exception '"%" is there already. Leave "new" out to change it.', v_name; end if;
  if not a ? 'amount' and not a ? 'under' then raise exception 'Say the new "amount", or what it goes "under".'; end if;
  return ai_budget_card(v_name, a || jsonb_build_object('category', v_name)) || jsonb_build_object('title', case when v_new then 'Add this budget category?' else 'Change this budget?' end, 'yes', case when v_new then 'Add it' else 'Change it' end,
    'before', case when v_new then 'Not there yet' else coalesce(ai_money(ai_budget_amount(v_name)), 'No budget') || coalesce(', under ' || (select x from ai_budget_over(v_name) x limit 1), '') end,
    'after', case when a ? 'amount' then ai_money((a ->> 'amount')::numeric) else coalesce(ai_money(ai_budget_amount(v_name)), 'No budget') end || case when a ? 'under' then case when a ->> 'under' = '' then ', at the top' else ', under ' || ai_budget_name(a ->> 'under') end else coalesce(', under ' || (select x from ai_budget_over(v_name) x limit 1), '') end,
    'warning', 'This sets the amount. To move money from one category to another and keep a note of it, use a budget move instead.');
end;
$$;
create or replace function public.aix_finances_budget(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare b jsonb; v_name text := btrim(a ->> 'category'); v_key text;
begin
  perform ai_team_only();
  perform ai_hold('budgets', null);
  b := ai_budgets();
  if a ? 'amount' then
    select k into v_key from jsonb_object_keys(coalesce(b -> 'amounts', '{}')) k where lower(btrim(k)) = lower(v_name) limit 1;
    b := jsonb_set(b, '{amounts}', coalesce(b -> 'amounts', '{}') || jsonb_build_object(coalesce(v_key, v_name), to_char((a ->> 'amount')::numeric, 'FM999999990.00')));
  end if;
  if a ? 'under' then
    b := jsonb_set(b, '{parents}', (select coalesce(jsonb_object_agg(k, v), '{}') from jsonb_each(coalesce(b -> 'parents', '{}')) x(k, v) where lower(btrim(k)) <> lower(v_name)) || case when a ->> 'under' = '' then '{}' else jsonb_build_object(v_name, ai_budget_name(a ->> 'under')) end);
  end if;
  if not exists (select 1 from jsonb_array_elements_text(coalesce(b -> 'order', '[]')) x where lower(btrim(x)) = lower(v_name)) then b := jsonb_set(b, '{order}', coalesce(b -> 'order', '[]') || to_jsonb(v_name)); end if;
  perform set_budgets(b);
  return '{}';
end;
$$;

create or replace function public.aix_finances_budget_move_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_from text := ai_budget_name(a ->> 'from'); v_to text := ai_budget_name(a ->> 'to'); m numeric := round((a ->> 'amount')::numeric, 2);
begin
  perform ai_team_only();
  a := ai_cents(a);
  return ai_budget_card(v_from || ' → ' || v_to, a || jsonb_build_object('from', v_from, 'to', v_to)) || jsonb_build_object('title', 'Move this budget?', 'yes', 'Move it', 'rows', jsonb_build_array(jsonb_build_array('Amount', ai_money(m))),
    'before', v_from || ' ' || coalesce(ai_money(ai_budget_amount(v_from)), 'none') || ', ' || v_to || ' ' || coalesce(ai_money(ai_budget_amount(v_to)), 'none'), 'warning', 'It stays in the list of moves, with your name and the note.');
end;
$$;
create or replace function public.aix_finances_budget_move(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform move_budget(a ->> 'from', a ->> 'to', (a ->> 'amount')::numeric, left(concat_ws(' ', a ->> 'note', ai_confirmed_note()), 500)); return '{}'; end; $$;

create or replace function public.aix_finances_budget_rename_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_name text := ai_budget_name(a ->> 'category'); v_del boolean := coalesce(a -> 'delete' = 'true', false); v_to text := btrim(coalesce(a ->> 'to', '')); v_into boolean; v_n int; v_draft int; v_wait int; v_up text := (select x from ai_budget_over(ai_budget_name(a ->> 'category')) x limit 1); v_under text; v_trips text; v_goes text;
begin
  perform ai_team_only();
  if v_name = '' then raise exception 'Say which category.'; end if;
  select count(*) into v_n from ai_ledger(ai_season()) l where lower(btrim(l.category)) = lower(v_name);
  -- in every status: orders keep their category from the draft on
  select count(*) filter (where status in ('Draft', 'Changes Requested')), count(*) filter (where status = 'Submitted') into v_draft, v_wait from requests where season = ai_season() and lower(btrim(coalesce(data ->> ai_line_field(), ''))) = lower(v_name);
  select string_agg(e.key, ', ' order by e.key) into v_under from jsonb_each_text(coalesce(ai_budgets() -> 'parents', '{}')) e where lower(btrim(e.value)) = lower(v_name);
  select string_agg(t.name, ', ' order by t.name) into v_trips from finance_trips t where t.season = ai_season() and (lower(btrim(t.category)) = lower(v_name) or exists (select 1 from jsonb_array_elements(t.kinds) k where lower(btrim(k ->> 'line')) = lower(v_name)));
  v_into := v_to <> '' and lower(v_to) = any(array(select lower(x) from unnest(ai_budget_names()) x)) and lower(v_to) <> lower(v_name);
  if v_into then v_to := ai_budget_name(v_to); end if;
  if v_del and v_n + v_draft + v_wait > 0 and v_to = '' then raise exception '% purchases, % orders that wait and % drafts are in "%". Say in "to" which category they go to.', v_n, v_wait, v_draft, v_name; end if;
  if v_del and v_trips is not null and v_to = '' then raise exception 'A competition counts toward "%" (%). Say in "to" which category it goes to.', v_name, v_trips; end if;
  if v_del and v_to <> '' and not v_into then raise exception 'There is no other budget category "%" to move them to.', v_to; end if;
  if not v_del and (v_to = '' or v_to = v_name) then raise exception 'Say its new name in "to".'; end if;
  v_goes := case when v_to <> '' then ' → ' || v_to else '' end;
  return ai_budget_card(v_name, a || jsonb_build_object('category', v_name, 'to', v_to)) || jsonb_build_object('title', case when v_del then 'Delete this budget category?' when v_into then 'Combine these budget categories?' else 'Rename this budget category?' end,
    'yes', case when v_del then 'Delete it' when v_into then 'Combine them' else 'Rename it' end, 'before', v_name || ', ' || coalesce(ai_money(ai_budget_amount(v_name)), 'no budget'),
    'after', case when v_del then case when v_to = '' then 'Gone' else 'Gone. Its purchases go to ' || v_to end when v_into then v_to || ', ' || ai_money(coalesce(ai_budget_amount(v_name), 0) + coalesce(ai_budget_amount(v_to), 0)) else v_to end,
    'rows', jsonb_build_array(jsonb_build_array('Purchases in it this season', v_n || case when v_n > 0 then v_goes else '' end), jsonb_build_array('Orders waiting for approval', case when v_wait > 0 then v_wait || v_goes end), jsonb_build_array('Drafts', case when v_draft > 0 then v_draft || v_goes end), jsonb_build_array('Categories under it', v_under || case when v_del then coalesce(' → under ' || v_up, ' → at the top') else ' → under ' || v_to end), jsonb_build_array('Competitions that count toward it', v_trips || v_goes),
      jsonb_build_array('Its budget', case when v_del and ai_budget_amount(v_name) is not null then ai_money(ai_budget_amount(v_name)) || ' is taken off, not moved' end)), 'twice', v_del or v_into, 'warning', case when v_into and not v_del then 'Combining can''t be undone.' when v_del then 'Its budget goes with it.' end);
end;
$$;
create or replace function public.aix_finances_budget_rename(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_from text := a ->> 'category'; v_to text := coalesce(a ->> 'to', ''); v_del boolean := coalesce(a -> 'delete' = 'true', false); b jsonb; s app_settings; v_key text; v_other text; v_text text; v_notes jsonb;
begin
  perform ai_team_only();
  -- the same steps as moveCategory() in orders/js/views/financeEditBudgets.js, here all or none
  perform ai_hold('budgets', null);
  if v_del and v_to = '' then
    b := ai_budgets();
    perform set_budgets(b || jsonb_build_object('amounts', (select coalesce(jsonb_object_agg(k, v), '{}') from jsonb_each(coalesce(b -> 'amounts', '{}')) x(k, v) where lower(btrim(k)) <> lower(btrim(v_from))),
      'order', (select coalesce(jsonb_agg(x order by o), '[]') from jsonb_array_elements_text(coalesce(b -> 'order', '[]')) with ordinality y(x, o) where lower(btrim(x)) <> lower(btrim(v_from)))));
  else perform rename_category(v_from, v_to, v_del); end if;
  perform budget_rename_parents(v_from, case when v_del then '' else v_to end, v_del);
  -- its note comes along
  select * into s from app_settings where key = 'ledger';
  v_notes := coalesce(s.value -> 'categoryNotes', '{}');
  select k into v_key from jsonb_object_keys(v_notes) k where lower(btrim(k)) = lower(btrim(v_from)) limit 1;
  if v_key is not null and has_permission('finances.edit') then
    v_text := v_notes ->> v_key;
    v_notes := v_notes - v_key;
    if not v_del then
      select k into v_other from jsonb_object_keys(v_notes) k where lower(btrim(k)) = lower(btrim(v_to)) limit 1;
      v_notes := v_notes || jsonb_build_object(coalesce(v_other, v_to), case when v_other is null then v_text else (v_notes ->> v_other) || E'\n' || v_text end);
    end if;
    perform update_settings_checked('ledger', s.value || jsonb_build_object('categoryNotes', v_notes), s.updated_at);
  end if;
  return '{}';
end;
$$;

create or replace function public.aix_finances_budget_start_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb; v_season text;
begin
  perform ai_team_only();
  if a ->> 'from' = 'divisions' then
    v := ai_budget_org();
    if v is null then raise exception 'Every division (with subsystems) is there already.'; end if;
    return ai_budget_card('Categories from the divisions and subsystems', a) || jsonb_build_object('title', 'Add these budget categories?', 'yes', 'Add them', 'items', v -> 'added', 'warning', 'They have no budget yet. Nothing that is there changes.');
  end if;
  select max(season) into v_season from season_budgets where season < ai_season();
  if v_season is null then raise exception 'No earlier season''s budgets were kept.'; end if;
  return ai_budget_card('The budgets of ' || v_season, a) || jsonb_build_object('title', 'Copy last season''s budgets?', 'yes', 'Copy them', 'items', (select jsonb_agg(e.key || ': ' || ai_money(nullif(e.value, '')::numeric) order by e.key) from season_budgets s, jsonb_each_text(s.budgets -> 'amounts') e where s.season = v_season),
    'warning', 'Only categories without a budget get one. A category that was renamed since gets its new name.');
end;
$$;
/** "Start from divisions & subsystems": the categories it adds, as financeEditBudgets.js makes them. Null when there is nothing to add. */
create or replace function public.ai_budget_org()
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare b jsonb := ai_budgets(); d record; x record; v_has text[]; v_tree jsonb := coalesce(b -> 'parents', '{}'); v_order jsonb := coalesce(b -> 'order', '[]'); v_added jsonb := '[]'; v_first boolean;
begin
  v_has := array(select lower(x1) from unnest(ai_budget_names()) x1) || array(select distinct lower(btrim(category)) from ai_ledger(ai_season()));
  for d in select * from org_divisions where archived_at is null order by sort, name loop
    v_first := true;
    for x in select * from org_subsystems s where s.division_id = d.id and s.archived_at is null and not lower(btrim(s.name)) = any(v_has) order by s.sort, s.name loop
      if v_first and not lower(btrim(d.name)) = any(v_has) then v_order := v_order || to_jsonb(d.name); v_added := v_added || to_jsonb(d.name); end if;
      v_first := false;
      v_tree := v_tree || jsonb_build_object(x.name, d.name);
      v_order := v_order || to_jsonb(x.name);
      v_added := v_added || to_jsonb(d.name || ' / ' || x.name);
    end loop;
  end loop;
  return case when v_added <> '[]' then jsonb_build_object('added', v_added, 'budgets', b || jsonb_build_object('parents', v_tree, 'order', v_order)) end;
end;
$$;
create or replace function public.aix_finances_budget_start(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  perform ai_hold('budgets', null);
  if a ->> 'from' = 'divisions' then perform set_budgets(ai_budget_org() -> 'budgets');
  else perform copy_season_budgets((select max(season) from season_budgets where season < ai_season())); end if;
  return '{}';
end;
$$;

-- ---- An ended season, competitions, steps: the person confirms ---------------------------------------------------------------------------

create or replace function public.ai_late_fields(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select jsonb_strip_nulls(jsonb_build_object('amount', a ->> 'amount', 'on', a -> 'on', 'description', a -> 'description', 'fund', a -> 'source_id',
    'source', a -> 'source', 'category', a -> 'category', 'vendor', a -> 'vendor', 'note', a -> 'note')) $$;
create or replace function public.aix_finances_late_money_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_fund uuid; v_name text; v_cat text;
begin
  perform ai_team_only();
  a := ai_cents(a) || jsonb_build_object('season', ai_season_of(a ->> 'season'));
  if a ->> 'season' >= ai_season() then raise exception 'That is for a season that ended.'; end if;
  if a ->> 'kind' = 'came_in' then
    perform ai_only(a, array['season', 'kind', 'amount', 'on', 'source', 'note', 'carry'], '"came_in"');
    if not a ? 'source' then raise exception 'Say in "source" where it came from.'; end if;
    select id, name into v_fund, v_name from finance_funds f where f.season = a ->> 'season' and (lower(btrim(f.name)) = lower(btrim(a ->> 'source')) or f.id::text = a ->> 'source') limit 1;
  else
    perform ai_only(a, array['season', 'kind', 'amount', 'on', 'description', 'category', 'vendor', 'note', 'carry'], '"' || (a ->> 'kind') || '"');
    if not a ? 'description' then raise exception 'Say in "description" what it was for.'; end if;
  end if;
  perform ai_days_ok(a, array['on']);
  if coalesce(a ->> 'category', '') <> '' then
    select n into v_cat from (select btrim(k) as n, 1 as o from jsonb_object_keys(coalesce(ai_season_budgets(a ->> 'season') -> 'amounts', '{}')) k union select btrim(l.category), 2 from ai_ledger(a ->> 'season') l where l.category <> '' union select n, 3 from unnest(ai_budget_names()) n) z where lower(n) = lower(btrim(a ->> 'category')) order by o limit 1;
    if v_cat is null then raise exception 'There was no budget category "%" in %. There were: %.', left(a ->> 'category', 80), a ->> 'season', left((select string_agg(k, ', ' order by k) from jsonb_object_keys(coalesce(ai_season_budgets(a ->> 'season') -> 'amounts', '{}')) k), 700); end if;
  end if;
  a := a || jsonb_build_object('amount', round((a ->> 'amount')::numeric, 2)) || case when v_cat is not null then jsonb_build_object('category', v_cat) else '{}' end;
  return jsonb_build_object('title', case a ->> 'kind' when 'came_in' then 'Did this money come in late?' when 'refund' then 'Did this refund come late?' else 'Did this bill come late?' end, 'yes', 'Record it', 'name', (a ->> 'season') || ': ' || case when a ->> 'kind' = 'came_in' then coalesce(v_name, a ->> 'source') else a ->> 'description' end, 'link', 'finances/#/finances',
    'rows', jsonb_build_array(jsonb_build_array('Amount', ai_money((a ->> 'amount')::numeric)), jsonb_build_array('On', a ->> 'on'), jsonb_build_array('Came from', case when a ->> 'kind' = 'came_in' then coalesce(v_name, (a ->> 'source') || ' (a new source)') end), jsonb_build_array('Category', a ->> 'category'), jsonb_build_array('Vendor', a ->> 'vendor'), jsonb_build_array('Season', a ->> 'season'), jsonb_build_array('Also added to this season', case when a -> 'carry' = 'true' then 'Yes, to ' || ai_season() else 'No' end)),
    'warning', 'The season has ended. This changes what was left over from it.', 'print', (select count(*) from jsonb_array_elements(finished_season(a ->> 'season') -> 'late'))::text,
    'fields', a || case when v_fund is not null then jsonb_build_object('source_id', v_fund) else '{}' end);
end;
$$;
create or replace function public.aix_finances_late_money(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform record_late_money(a ->> 'season', case a ->> 'kind' when 'came_in' then 'in' else a ->> 'kind' end, ai_late_fields(a), coalesce(a -> 'carry' = 'true', false)); return '{}'; end; $$;
create or replace function public.aix_finances_late_money_remove_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select jsonb_build_object('title', 'Take this late money off?', 'yes', 'Take it off', 'name', (a ->> 'season') || ': ' || (x ->> 'what'), 'link', 'finances/#/finances', 'before', ai_money((x ->> 'amount')::numeric) || ' on ' || (x ->> 'on'), 'after', 'Gone', 'warning', 'What was left over from the season changes back.', 'print', ai_version(x))
  from jsonb_array_elements(finished_season(a ->> 'season') -> 'late') x where x ->> 'id' = a ->> 'id'
  );
end;
$$;
create or replace function public.aix_finances_late_money_remove(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform take_back_late_money((a ->> 'id')::bigint); return '{}'; end; $$;

create or replace function public.ai_trip_fields(t finance_trips, a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  a := ai_cents(a);
  perform ai_days_ok(a, array['from', 'to']);
  if a ? 'kinds' and (select count(*) <> count(distinct lower(btrim(k ->> 'name'))) from jsonb_array_elements(a -> 'kinds') k) then raise exception 'A kind is in there twice.'; end if;
  return jsonb_build_object('name', coalesce(a ->> 'name', t.name), 'starts_on', coalesce(a ->> 'from', t.starts_on::text), 'ends_on', coalesce(a ->> 'to', t.ends_on::text), 'category', case when a ? 'category' then ai_budget_name(a ->> 'category') else t.category end, 'free_limit', coalesce(a ->> 'limit_without_approval', t.free_limit::text),
    'kinds', case when a ? 'kinds' then (select coalesce(jsonb_agg(jsonb_build_object('name', k ->> 'name', 'line', ai_budget_name(k ->> 'category')) order by o), '[]') from jsonb_array_elements(a -> 'kinds') with ordinality y(k, o)) else coalesce(t.kinds, '[]') end);
end;
$$;
/** "old → new", or only what it is when it stays or is new. */
create or replace function public.ai_was(p_old text, p_new text)
returns text language sql immutable set search_path = public, pg_temp
as $$ select case when nullif(p_old, '') is null or p_old = p_new then nullif(p_new, '') else p_old || ' → ' || coalesce(nullif(p_new, ''), 'none') end $$;
/** A row of the page for the yes: a change shows both, anything else only what it is. Nothing given: no row. */
create or replace function public.ai_row(p_label text, p_old text, p_new text)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select case when nullif(p_old, '') is null or p_old = p_new then jsonb_build_array(p_label, p_new) else jsonb_build_array(p_label, p_old, coalesce(nullif(p_new, ''), 'none')) end $$;

create or replace function public.ai_trip_kinds(p_old jsonb, p_new jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$
  with k as (select 1 as o, x ->> 'name' as name, coalesce(nullif(x ->> 'line', ''), 'the competition''s own budget') as line, n from jsonb_array_elements(coalesce(nullif(p_new, 'null'), '[]')) with ordinality y(x, n)),
  g as (select x ->> 'name' as name, coalesce(nullif(x ->> 'line', ''), 'the competition''s own budget') as line, n from jsonb_array_elements(coalesce(nullif(p_old, 'null'), '[]')) with ordinality y(x, n))
  select jsonb_agg(t order by o, n) from (select k.o, k.n, 'Kind: ' || k.name || ', counts toward ' || case when p_old is null then k.line when g.name is null then k.line || ' (new)' else ai_was(g.line, k.line) end as t from k left join g on g.name = k.name
    union all select 2, g.n, 'Kind taken off: ' || g.name from g where not exists (select 1 from k where k.name = g.name)) z;
$$;
create or replace function public.aix_finances_competition_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare t finance_trips; n jsonb; w jsonb;
begin
  perform ai_team_only();
  if a ? 'competition' then
    select * into t from finance_trips where id = ai_trip(a ->> 'competition');
    if a ->> 'version' is distinct from ai_version(to_jsonb(t)) then raise exception 'It was changed since you read it, or no "version" came with it. Look it up with finances_competitions.' using errcode = 'OS409'; end if;
  end if;
  n := ai_trip_fields(t, a);
  if t.id is not null and n = ai_trip_fields(t, '{}') then raise exception 'It is already like that, so there is nothing to change.'; end if;
  w := case when t.id is not null then ai_trip_fields(t, '{}') end;
  return jsonb_build_object('title', case when t.id is null then 'Open this competition for purchases?' else 'Change this competition?' end, 'yes', case when t.id is null then 'Open it' else 'Change it' end, 'name', coalesce(t.name, n ->> 'name', 'A competition'), 'link', 'finances/#/finances/trips',
      'rows', jsonb_build_array(ai_row('Name', w ->> 'name', n ->> 'name'), ai_row('Days', (w ->> 'starts_on') || ' to ' || (w ->> 'ends_on'), (n ->> 'starts_on') || ' to ' || (n ->> 'ends_on')), ai_row('Counts toward', w ->> 'category', n ->> 'category'),
        ai_row('Nobody approves up to', ai_money((w ->> 'free_limit')::numeric), ai_money((n ->> 'free_limit')::numeric))),
      'items', ai_trip_kinds(w -> 'kinds', n -> 'kinds'),
      'warning', case when t.id is null then 'Everybody on the team can add what they bought.' when (n ->> 'free_limit')::numeric > t.free_limit then 'Purchases that wait and fit under the new limit count at once.' end, 'fields', a || case when t.id is null then '{}' else jsonb_build_object('competition', t.id) end)
    || case when t.id is null then '{}' else jsonb_build_object('record', jsonb_build_object('table', 'finance_trips', 'id', t.id), 'print', ai_version(to_jsonb(t))) end;
end;
$$;
create or replace function public.aix_finances_competition(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare t finance_trips;
begin
  perform ai_team_only();
  if a ? 'competition' then select * into t from finance_trips where id = ai_trip(a ->> 'competition'); end if;
  perform save_trip(t.id, ai_trip_fields(t, a) || case when t.id is null then '{}' else jsonb_build_object('seen', t.updated_at) end);
  return '{}';
end;
$$;
create or replace function public.aix_finances_competition_delete_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$ begin perform ai_team_only(); return (select jsonb_build_object('title', 'Delete this competition?', 'yes', 'Delete it', 'name', t.name, 'link', 'finances/#/finances/trips', 'before', t.starts_on || ' to ' || t.ends_on, 'after', 'Gone', 'warning', 'No copy is kept.', 'record', jsonb_build_object('table', 'finance_trips', 'id', t.id), 'print', ai_version(to_jsonb(t)), 'fields', a || jsonb_build_object('competition', t.id)) from finance_trips t where t.id = ai_trip(a ->> 'competition')); end; $$;
create or replace function public.aix_finances_competition_delete(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform delete_trip(ai_trip(a ->> 'competition')); return '{}'; end; $$;

/** What was paid back to one person on one day for one competition: what "undo" takes back. */
create or replace function public.ai_trip_paid(p_trip uuid, p_person uuid)
returns uuid[] language sql stable set search_path = public, pg_temp
as $$ select array_agg(r.id) from requests r where r.trip_id = p_trip and r.paid_by = p_person and r.paid_back_on = (select max(paid_back_on) from requests z where z.trip_id = p_trip and z.paid_by = p_person) $$;
create or replace function public.aix_finances_competition_paid_back_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_trip uuid := ai_trip(a ->> 'competition'); v_who uuid; v_name text; o record; v_ids uuid[]; v_undo boolean := coalesce(a -> 'undo' = 'true', false);
begin
  perform ai_team_only();
  if v_undo then perform ai_only(a, array['competition', 'person', 'undo', 'amount'], '"undo"'); end if;
  -- somebody who left the team can still be owed something. Two people can have one name: then it is their email or id
  select array_agg(distinct z.id) into v_ids from (select paid_by as id from requests where trip_id = v_trip and paid_by is not null and lower(btrim(a ->> 'person')) in (paid_by::text, lower(btrim(paid_by_name)))
    union select f.id from profiles f where lower(btrim(a ->> 'person')) in (f.id::text, lower(f.email), lower(btrim(f.full_name)))) z;
  if cardinality(v_ids) > 1 then raise exception 'More than one person is called "%". Send their email, or "person_id" from finances_competitions.', left(a ->> 'person', 80); end if;
  v_who := coalesce(v_ids[1], ai_person(a ->> 'person'));
  v_name := coalesce((select full_name from profiles where id = v_who), (select max(paid_by_name) from requests where trip_id = v_trip and paid_by = v_who));
  v_ids := null;
  perform ai_days_ok(a, array['on']);
  if v_undo then
    v_ids := ai_trip_paid(v_trip, v_who);
    if v_ids is null then raise exception '% wasn''t marked paid back for this competition.', v_name; end if;
  else
    select * into o from ai_trip_owed(v_trip) x where x.person = v_who;
    if o is null or o.ready <= 0 then raise exception 'Nothing can be paid back to % now.%', v_name, case when o.missing > 0 then ' Receipts are missing for ' || ai_money(o.missing) || '.' else '' end; end if;
  end if;
  return (select jsonb_build_object('title', case when v_undo then 'Undo that this person was paid back?' else 'Was this person paid back?' end, 'yes', case when v_undo then 'Undo it' else 'Mark paid back' end, 'name', v_name || coalesce(' (' || (select f.email from profiles f where f.id = v_who and exists (select 1 from profiles g where g.id <> f.id and lower(btrim(g.full_name)) = lower(btrim(f.full_name)))) || ')', '') || ', ' || t.name, 'link', 'finances/#/finances/trips',
      'rows', jsonb_build_array(jsonb_build_array('Amount', ai_money(case when v_undo then (select sum(paid_back_amount) from requests where id = any(v_ids)) else o.ready end)), jsonb_build_array('On', case when v_undo then null else coalesce(nullif(a ->> 'on', ''), 'the day you confirm') end), jsonb_build_array('Purchases', case when v_undo then cardinality(v_ids) else o.n end),
        jsonb_build_array('Receipt missing, so not in it', case when not v_undo and o.missing > 0 then ai_money(o.missing) end)), 'warning', case when v_undo then 'It counts as owed again.' else v_name || ' is told. This only writes it down: it doesn''t move any money.' end,
      'record', jsonb_build_object('table', 'finance_trips', 'id', t.id), 'fields', a || jsonb_build_object('competition', t.id, 'person', v_who, 'amount', case when v_undo then 0 else o.ready end)) from finance_trips t where t.id = v_trip);
end;
$$;
create or replace function public.aix_finances_competition_paid_back(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  if a -> 'undo' = 'true' then perform trip_pay_back_undo(ai_trip_paid((a ->> 'competition')::uuid, (a ->> 'person')::uuid));
  else perform trip_pay_back((a ->> 'competition')::uuid, (a ->> 'person')::uuid, nullif(a ->> 'on', '')::date, (a ->> 'amount')::numeric); end if;
  return '{}';
end;
$$;

/** The purchasing steps with one change: renamed, hidden, added after another, or taken off. */
create or replace function public.ai_steps_changed(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := coalesce((select value from app_settings where key = 'ledger'), '{}'); v_steps jsonb; v_key text; v_new text; v_after int;
begin
  if a ->> 'version' is distinct from ai_version(v) then raise exception 'The steps were changed since you read them, or no "version" came with it. Look them up with finances_settings.' using errcode = 'OS409'; end if;
  if a ? 'step' then perform ai_only(a, case when a -> 'remove' = 'true' then array['version', 'step', 'remove', 'who_sees_steps_in_orders'] else array['version', 'step', 'name', 'hidden', 'remove', 'who_sees_steps_in_orders'] end, '"step"');
  elsif a ? 'add' then perform ai_only(a, array['version', 'add', 'after', 'counts_as', 'who_sees_steps_in_orders'], '"add"');
  else perform ai_only(a, array['version', 'who_sees_steps_in_orders'], 'nothing to change it on: say which "step", or "add" one, so it'); end if;
  if a ? 'who_sees_steps_in_orders' then v := v || jsonb_build_object('showStepsInOrders', a -> 'who_sees_steps_in_orders'); end if;
  if a ? 'step' or a ? 'add' then
    v_steps := case when jsonb_typeof(v -> 'steps') = 'array' and v -> 'steps' <> '[]' then v -> 'steps' else (select jsonb_agg(jsonb_build_object('key', key, 'label', label) order by n) from ai_ledger_steps()) end;
    if a ? 'step' then
      v_key := ai_ledger_step(a ->> 'step');
      if a -> 'remove' = 'true' then v_steps := (select jsonb_agg(x order by o) from jsonb_array_elements(v_steps) with ordinality y(x, o) where x ->> 'key' <> v_key);
      else v_steps := (select jsonb_agg(case when x ->> 'key' = v_key then x || jsonb_strip_nulls(jsonb_build_object('label', a -> 'name', 'hidden', a -> 'hidden')) else x end order by o) from jsonb_array_elements(v_steps) with ordinality y(x, o)); end if;
    else
      v_new := left('s_' || regexp_replace(lower(btrim(a ->> 'add')), '[^a-z0-9]+', '_', 'g'), 40);
      select o::int into v_after from jsonb_array_elements(v_steps) with ordinality y(x, o) where x ->> 'key' = case when a ? 'after' then ai_ledger_step(a ->> 'after') else 'dept_approved' end;
      v_steps := jsonb_insert(v_steps, array[(v_after - 1)::text], jsonb_build_object('key', v_new, 'label', btrim(a ->> 'add'), 'tone', 'gray', 'counts', case when a ->> 'counts_as' = 'spent' then 'spent' else 'pipeline' end), true);
    end if;
    v := v || jsonb_build_object('steps', v_steps);
  end if;
  return v;
end;
$$;
create or replace function public.ai_steps_seen(p jsonb)
returns text language sql immutable set search_path = public, pg_temp
as $$ select case coalesce(p ->> 'showStepsInOrders', 'finances') when 'team' then 'Everybody' when 'requester' then 'Whoever asked for it' else 'People who see Finances' end $$;
create or replace function public.aix_finances_steps_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := ai_steps_changed(a); w jsonb := coalesce((select value from app_settings where key = 'ledger'), '{}');
begin
  perform ai_team_only();
  if v = w then raise exception 'It is already like that, so there is nothing to change.'; end if;
  return jsonb_build_object('title', 'Change the purchasing steps?', 'yes', 'Change them', 'name', 'Purchasing steps in Finances', 'link', 'finances/#/finances/purchases', 'before', (select string_agg(label || case when hidden then ' (hidden)' else '' end, ', ' order by n) from ai_ledger_steps()),
    'after', case when v ? 'steps' then (select string_agg((x ->> 'label') || case when x -> 'hidden' = 'true' then ' (hidden)' else '' end, ', ' order by o) from jsonb_array_elements(v -> 'steps') with ordinality y(x, o)) else 'The same steps' end,
    'rows', jsonb_build_array(jsonb_build_array('Changes', case when a ? 'add' then 'New: ' || (a ->> 'add') when a -> 'remove' = 'true' then 'Removed: ' || (a ->> 'step') when a ? 'step' then concat_ws(', ', case when a ? 'name' then (a ->> 'step') || ' → ' || (a ->> 'name') end, case when a -> 'hidden' = 'true' then 'hidden' when a ? 'hidden' then 'shown' end) end), jsonb_build_array('The new step counts as', case when a ? 'add' then case when a ->> 'counts_as' = 'spent' then 'Spent' else 'Approved, not spent yet' end end),
      ai_row('Who sees the steps in Orders', ai_steps_seen(w), ai_steps_seen(v))), 'record', '{"table": "app_settings", "id": "ledger", "column": "key"}'::jsonb, 'print', ai_version(w));
end;
$$;
create or replace function public.aix_finances_steps(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform update_settings_checked('ledger', ai_steps_changed(a), (select updated_at from app_settings where key = 'ledger')); return '{}'; end; $$;

-- ---- Sponsors ---------------------------------------------------------------------------------------------------------------------

create or replace function public.ai_stages()
returns table (key text, label text, kind text, n int) language sql stable set search_path = public, pg_temp
as $$ select x ->> 'key', x ->> 'label', coalesce(nullif(x ->> 'kind', ''), 'open'), o::int from app_settings, jsonb_array_elements(case when jsonb_typeof(value -> 'stages') = 'array' then value -> 'stages' else '[]' end) with ordinality y(x, o) where app_settings.key = 'sponsors' $$;
create or replace function public.ai_stage(p text)
returns text language plpgsql stable set search_path = public, pg_temp
as $$
declare v text;
begin
  select s.key into v from ai_stages() s where lower(btrim(p)) in (lower(s.label), s.key) order by s.n limit 1;
  if v is null then raise exception 'There is no stage "%" on the board. There are: %.', left(p, 60), (select string_agg(s.label, ', ' order by s.n) from ai_stages() s); end if;
  return v;
end;
$$;

/** What tells sponsors apart, whatever the spelling: normalizeName() in orders/js/sponsorGroups.js, and tests/aiMoney.test.mjs compares the two. */
create or replace function public.ai_sponsor_key(p_name text)
returns text language sql immutable set search_path = public, pg_temp
as $$
  with w as (select x, o, x = any(array['the', 'inc', 'incorporated', 'llc', 'ltd', 'limited', 'corp', 'corporation', 'co', 'company', 'companies', 'international', 'intl', 'usa', 'us', 'america', 'americas', 'group', 'holdings', 'technologies', 'technology', 'tech',
      'engineering', 'stores', 'store', 'industries', 'manufacturing', 'mfg', 'plc', 'gmbh', 'ag', 'sa', 'of']) as filler
    from regexp_split_to_table(regexp_replace(regexp_replace(replace(lower(regexp_replace(normalize(coalesce(p_name, ''), NFKD), '[\u0300-\u036f]', '', 'g')), '&', ' and '), '\([^)]*\)', ' ', 'g'), '[^a-z0-9]+', ' ', 'g'), ' ') with ordinality y(x, o) where x <> '')
  select coalesce(string_agg(case when length(x) > 3 and x like '%s' and x not like '%ss' then left(x, -1) else x end, ' ' order by o), '') from w where not filler or not exists (select 1 from w z where not z.filler);
$$;
create or replace function public.ai_sponsor_group(c sponsor_cards)
returns text language sql stable set search_path = public, pg_temp
as $$ select coalesce(nullif(c.sponsor_key, ''), nullif(ai_sponsor_key(c.name), ''), c.id::text) $$;

/** A sponsor card by id or name: this season's first. */
create or replace function public.ai_sponsor(p text)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare v_all jsonb; v_now jsonb;
begin
  select coalesce(jsonb_agg(x), '[]'), coalesce(jsonb_agg(x) filter (where c.season = ai_season()), '[]') into v_all, v_now from sponsor_cards c cross join lateral (select jsonb_build_object('id', c.id, 'name', c.name) as x) y;
  if exists (select 1 from jsonb_array_elements(v_now) r where lower(btrim(p)) = lower(btrim(r ->> 'name')) or ai_has(r ->> 'name', ai_words(p))) then return ai_one(v_now, p, 'sponsor'); end if;
  return ai_one(v_all, p, 'sponsor');
end;
$$;
create or replace function public.ai_sponsor_due(c sponsor_cards)
returns boolean language sql stable set search_path = public, pg_temp
as $$ select coalesce(c.follow_up <= os_day(now()), false) and exists (select 1 from ai_stages() s where s.key = c.stage and s.kind = 'open') $$;

create or replace function public.aix_sponsors_list(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_stage text := case when a ? 'stage' then ai_stage(a ->> 'stage') end; v_lead uuid := case when a ? 'lead' and a ->> 'lead' <> 'none' then ai_person(a ->> 'lead') end; v_season text := ai_season_of(a ->> 'season');
begin
  perform ai_team_only();
  return ai_list('sponsors', (select jsonb_agg(ai_lean(to_jsonb(r))) from (
    select c.id, c.name, s.label as stage, c.amount, c.kind, p.full_name as lead, c.follow_up, nullif(ai_sponsor_due(c), false) as follow_up_now, c.contacted_on as last_contact, c.priority, c.car, c.category, nullif(to_jsonb(c.tags), '[]') as tags, case when v_season = 'all' then c.season end as season, count(*) over () as "of"
    from sponsor_cards c left join ai_stages() s on s.key = c.stage left join profiles p on p.id = c.owner_id
    where (v_season = 'all' or c.season = v_season) and (v_stage is null or c.stage = v_stage) and (v_lead is null or c.owner_id = v_lead) and (a ->> 'lead' is distinct from 'none' or c.owner_id is null)
      and (a -> 'follow_up_now' is distinct from 'true' or ai_sponsor_due(c)) and (a -> 'mine' is distinct from 'true' or c.owner_id = auth.uid() or exists (select 1 from sponsor_watchers w where w.card_id = c.id and w.user_id = auth.uid()))
      and (a ->> 'car' is null or lower(c.car) = lower(btrim(a ->> 'car'))) and (a ->> 'tag' is null or exists (select 1 from unnest(c.tags) x where lower(x) = lower(btrim(a ->> 'tag')))) and (a ->> 'priority' is null or c.priority = (a ->> 'priority')::int)
      and (a ->> 'q' is null or ai_has(concat_ws(' ', c.name, c.category, c.contact_name, c.description, array_to_string(c.tags, ' ')), ai_words(a ->> 'q')))
    order by case when a -> 'follow_up_now' = 'true' then c.follow_up end, s.n, c.position limit 50) r), a) || jsonb_build_object('stages', (select jsonb_agg(label order by n) from ai_stages()));
end;
$$;

create or replace function public.aix_sponsors_open(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare c sponsor_cards; v_group text;
begin
  perform ai_team_only();
  select * into c from sponsor_cards where id = ai_sponsor(a ->> 'sponsor');
  v_group := ai_sponsor_group(c);
  return ai_lean(jsonb_build_object('id', c.id, 'name', c.name, 'season', c.season, 'car', c.car, 'stage', (select label from ai_stages() where key = c.stage), 'kind', c.kind, 'amount', c.amount, 'came_in_on', c.received_on, 'counts_toward', case when ai_fin() then (select name from finance_funds where id = c.fund_id) end,
      'priority', c.priority, 'category', c.category, 'lead', (select full_name from profiles where id = c.owner_id), 'last_contact', c.contacted_on, 'follow_up', c.follow_up, 'contact', nullif(jsonb_strip_nulls(jsonb_build_object('name', nullif(c.contact_name, ''), 'email', nullif(c.contact_email, ''), 'phone', nullif(c.contact_phone, ''))), '{}'),
      'website', c.website, 'tags', to_jsonb(c.tags), 'about', ai_cut(c.description, 8000), 'tips_for_next_time', ai_cut(c.playbook, 8000)))
    || ai_lean(jsonb_build_object('promises', (select jsonb_agg(ai_lean(jsonb_build_object('id', p.id, 'what', p.what, 'by', p.due_on, 'who', (select full_name from profiles where id = p.owner_id), 'done', nullif(p.done_at is not null, false))) order by p.due_on nulls last, p.created_at) from sponsor_promises p where p.card_id = c.id),
      'files', ai_files('sponsor', c.id), 'watching', (select jsonb_agg(x.full_name order by x.full_name) from sponsor_watchers w join profiles x on x.id = w.user_id where w.card_id = c.id),
      'history', (select jsonb_agg(ai_lean(jsonb_build_object('by', z.actor_name, 'what', case when z.kind = 'moved' then 'moved it from ' || coalesce((select label from ai_stages() where key = z.from_stage), z.from_stage, '?') || ' to ' || coalesce((select label from ai_stages() where key = z.to_stage), z.to_stage) when z.kind = 'comment' then 'note' else z.kind end, 'text', ai_cut(os_plain_text(z.body), 1000), 'at', ai_when(z.created_at))) order by z.id desc)
        from (select * from sponsor_activity y where y.card_id = c.id order by y.id desc limit least(coalesce((a ->> 'limit')::int, 15), 50) offset greatest(coalesce((a ->> 'skip')::int, 0), 0)) z), 'history_total', (select count(*) from sponsor_activity y where y.card_id = c.id),
      'other_years', (select jsonb_agg(ai_lean(jsonb_build_object('id', o.id, 'name', o.name, 'season', o.season, 'car', o.car, 'stage', (select label from ai_stages() where key = o.stage), 'amount', o.amount)) order by o.season desc) from sponsor_cards o where o.id <> c.id and ai_sponsor_group(o) = v_group)))
    || jsonb_build_object('version', ai_version(to_jsonb(c)), 'link', ai_url('sponsors/#/sponsors/' || c.id));
end;
$$;

create or replace function public.aix_sponsors_promises(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select ai_list('promises', (select jsonb_agg(ai_lean(to_jsonb(r))) from (
    select p.id, c.name as sponsor, p.what, p.due_on as by, nullif(p.done_at is null and p.due_on < os_day(now()), false) as late, o.full_name as who, case when p.done_at is not null then os_day(p.done_at) end as done_on, count(*) over () as "of"
    from sponsor_promises p join sponsor_cards c on c.id = p.card_id left join profiles o on o.id = p.owner_id
    where (a -> 'done' = 'true' or p.done_at is null) and (a -> 'mine' is distinct from 'true' or p.owner_id = auth.uid()) and (a -> 'late' is distinct from 'true' or (p.done_at is null and p.due_on < os_day(now())))
    order by p.done_at is not null, p.due_on nulls last, p.created_at limit 50) r), a)
  );
end;
$$;

create or replace function public.aix_sponsors_money(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  with v as (select ai_season_of(a ->> 'season') as season), c as (
    select coalesce(x.amount, 0) as amount, x.amount is null as blank, coalesce(x.kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)' as gift, s.label, s.n, s.kind, s.kind = 'open' and concat_ws(' ', s.key, s.label) ~* 'commit|pledge|promis' as said
    from sponsor_cards x join ai_stages() s on s.key = x.stage, v where x.season = v.season)
  select jsonb_build_object('season', (select season from v), 'money_in', coalesce(sum(amount) filter (where kind in ('received', 'done') and not gift), 0), 'promised', coalesce(sum(amount) filter (where said and not gift), 0), 'asked_or_in_talks', coalesce(sum(amount) filter (where kind = 'open' and not said and not gift), 0),
    'donated_parts_in', coalesce(sum(amount) filter (where kind in ('received', 'done') and gift), 0), 'donated_parts_promised', coalesce(sum(amount) filter (where said and gift), 0), 'received_without_an_amount', count(*) filter (where kind in ('received', 'done') and blank),
    'by_stage', (select jsonb_agg(jsonb_build_object('stage', label, 'sponsors', k, 'amount', m) order by n) from (select label, n, count(*) as k, sum(amount) as m from c group by label, n) z)) from c
  );
end;
$$;

create or replace function public.aix_sponsors_past(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  with c as materialized (select x.*, ai_sponsor_group(x) as grp, s.kind as sk, s.label from sponsor_cards x left join ai_stages() s on s.key = x.stage),
  g as (select distinct on (grp) grp, id, name, season from c where season < ai_season() order by grp, season desc, created_at desc)
  select ai_list('sponsors', (select jsonb_agg(ai_lean(to_jsonb(r))) from (
    select g.id, g.name, g.season as last_season, (select jsonb_agg(ai_lean(jsonb_build_object('season', c.season, 'car', c.car, 'stage', c.label, 'amount', c.amount)) order by c.season desc) from c where c.grp = g.grp and c.season < ai_season()) as years, t.gave, count(*) over () as "of"
    from g cross join lateral (select coalesce(sum(c.amount) filter (where c.sk in ('received', 'done')), 0) as gave from c where c.grp = g.grp) t
    where not exists (select 1 from c where c.grp = g.grp and c.season >= ai_season()) and (a -> 'gave' is distinct from 'true' or t.gave > 0) and (a ->> 'q' is null or ai_has(g.name, ai_words(a ->> 'q'))) order by t.gave desc, g.name limit 50) r), a)
  );
end;
$$;

create or replace function public.aix_sponsors_contact(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_sponsor(a ->> 'sponsor'); v_next boolean := a ? 'follow_up' and has_permission('sponsors.edit'); c sponsor_cards;
begin
  perform ai_team_only();
  if a ? 'follow_up' and not v_next then raise exception 'Only who may edit sponsors sets the follow-up date. Leave "follow_up" out.'; end if;
  perform log_sponsor_contact(v_id, coalesce(nullif(a ->> 'on', ''), os_day(now())::text)::date, a ->> 'note');
  if v_next then perform save_sponsor_card(v_id, jsonb_build_object('follow_up', a -> 'follow_up')); end if;
  select * into c from sponsor_cards where id = v_id;
  return jsonb_build_object('done', 'Written down: ' || c.name || ' was contacted.', 'stage', (select label from ai_stages() where key = c.stage));
end;
$$;
create or replace function public.aix_sponsors_note(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ declare v_id uuid := ai_sponsor(a ->> 'sponsor'); begin perform ai_team_only(); perform add_sponsor_comment(v_id, a ->> 'text'); return jsonb_build_object('done', 'The note was added to ' || (select name from sponsor_cards where id = v_id) || '. Who watches it is told.'); end; $$;
create or replace function public.aix_sponsors_claim(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ declare v_id uuid := ai_sponsor(a ->> 'sponsor'); begin perform ai_team_only(); perform claim_sponsor_card(v_id, (a ->> 'on')::boolean); return jsonb_build_object('done', case when (a ->> 'on')::boolean then 'They are reaching out to ' else 'They no longer reach out to ' end || (select name from sponsor_cards where id = v_id) || '.'); end; $$;

create or replace function public.ai_sponsor_save(a jsonb, p_sure boolean)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare c sponsor_cards; f jsonb; x jsonb; v_id uuid; v_same text; v_stage text := case when a ? 'stage' then ai_stage(a ->> 'stage') end; v_kinds jsonb := (select value -> 'kinds' from app_settings where key = 'sponsors');
begin
  a := ai_cents(a) || case when a ? 'season' then jsonb_build_object('season', ai_season_of(a ->> 'season')) else '{}' end;
  perform ai_days_ok(a, array['contacted_on', 'follow_up']);
  if exists (select 1 from ai_stages() where key = v_stage and kind in ('received', 'done')) and (not a ? 'sponsor' or not exists (select 1 from sponsor_cards s join ai_stages() z on z.key = s.stage where s.id = ai_sponsor(a ->> 'sponsor') and z.kind in ('received', 'done'))) then
    raise exception 'Money that came in is confirmed by the person on the website: prepare it with sponsors_money_received.';
  end if;
  if coalesce(a ->> 'kind', '') <> '' and jsonb_typeof(v_kinds) = 'array' and not v_kinds ? (a ->> 'kind') then raise exception 'The kind is one of: %.', (select string_agg(k, ', ') from jsonb_array_elements_text(v_kinds) k); end if;
  f := jsonb_strip_nulls(jsonb_build_object('name', a -> 'name', 'stage', v_stage, 'season', a -> 'season', 'car', a -> 'car', 'kind', a -> 'kind', 'amount', a -> 'amount', 'priority', a -> 'priority', 'category', a -> 'category', 'contacted_on', a -> 'contacted_on', 'contact_name', a -> 'contact_name', 'contact_email', a -> 'contact_email',
    'contact_phone', a -> 'contact_phone', 'website', a -> 'website', 'tags', a -> 'tags', 'description', a -> 'about', 'playbook', a -> 'tips', 'follow_up', a -> 'follow_up', 'owner_id', case when a ->> 'lead' = '' then '""'::jsonb when a ? 'lead' then to_jsonb(ai_person(a ->> 'lead')) end));
  if not a ? 'sponsor' then
    if btrim(coalesce(a ->> 'name', '')) = '' then raise exception 'Give the sponsor a "name", or say which "sponsor" to change.'; end if;
    if a -> 'another' is distinct from 'true' then
      select string_agg(s.name || ' (' || s.season || ', ' || s.id || ')', '; ') into v_same from (select * from sponsor_cards s where ai_sponsor_group(s) = ai_sponsor_key(a ->> 'name') order by season desc limit 5) s;
      if v_same is not null then raise exception 'They are on the board already: %. Change that one, ask a past one again with sponsors_again, or send "another": true.', v_same; end if;
    end if;
    v_id := save_sponsor_card(null, f);
    if exists (select 1 from sponsor_cards s join ai_stages() z on z.key = s.stage where s.id = v_id and z.kind in ('received', 'done')) then raise exception 'The first stage of the board means that money came in. Send another "stage".'; end if;
    return jsonb_build_object('done', (a ->> 'name') || ' was added to the board.', 'id', v_id, 'link', ai_url('sponsors/#/sponsors/' || v_id));
  end if;
  v_id := ai_sponsor(a ->> 'sponsor');
  perform ai_hold('sponsor', v_id);
  select * into c from sponsor_cards where id = v_id;
  -- money that came in already: only with the person's yes, and not in a season that ended
  if exists (select 1 from ai_stages() z where z.key = c.stage and z.kind in ('received', 'done')) and ((a ? 'amount' and round((a ->> 'amount')::numeric, 2) is distinct from c.amount) or (a ? 'season' and a ->> 'season' <> c.season) or (a ? 'kind' and a ->> 'kind' <> coalesce(c.kind, ''))
    or not exists (select 1 from ai_stages() z where z.key = coalesce(v_stage, c.stage) and z.kind in ('received', 'done'))) then
    if c.season < ai_season() or (a ? 'season' and a ->> 'season' < ai_season()) then raise exception '% has ended, and what came in then stays. The Business Coordinator changes it on the website.', least(c.season, coalesce(a ->> 'season', c.season)); end if;
    if not p_sure then raise exception 'That changes money that came in already, so the person confirms it: prepare it with sponsors_change_received.'; end if;
  end if;
  x := ai_changed(to_jsonb(c), a ->> 'version', case when f ? 'tags' then f || jsonb_build_object('tags', to_jsonb(array(select distinct btrim(y) from jsonb_array_elements_text(f -> 'tags') y where btrim(y) <> '' order by 1))) else f end, c.name);
  perform save_sponsor_card_checked(v_id, f, c.updated_at);
  return jsonb_build_object('done', c.name || ' was changed.', 'was', case when x -> 'was' ? 'owner_id' then (x -> 'was') - 'owner_id' || jsonb_build_object('lead', (select full_name from profiles where id = c.owner_id)) else x -> 'was' end);
end;
$$;
create or replace function public.aix_sponsors_save(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp as $$ begin perform ai_team_only(); return (select ai_sponsor_save(a, false)); end; $$;

create or replace function public.aix_sponsors_change_received_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare c sponsor_cards; v_stage text := case when a ? 'stage' then ai_stage(a ->> 'stage') end;
begin
  perform ai_team_only();
  a := ai_cents(a) || case when a ? 'season' then jsonb_build_object('season', ai_season_of(a ->> 'season')) else '{}' end;
  select * into c from sponsor_cards where id = ai_sponsor(a ->> 'sponsor');
  if not exists (select 1 from ai_stages() z where z.key = c.stage and z.kind in ('received', 'done')) then raise exception 'Its money isn''t marked as come in. Change it with sponsors_save.'; end if;
  if not a ?| array['amount', 'season', 'kind', 'stage'] then raise exception 'Say what to change: "amount", "season", "kind" or "stage".'; end if;
  if a ->> 'version' is distinct from ai_version(to_jsonb(c)) then raise exception 'It was changed since you read it, or no "version" came with it. Look it up again with sponsors_open.' using errcode = 'OS409'; end if;
  return ai_sponsor_card(c, a || case when v_stage is not null then jsonb_build_object('stage', v_stage) else '{}' end) || jsonb_build_object('title', 'Change money that came in?', 'yes', 'Change it',
    'rows', jsonb_build_array(ai_row('Amount', coalesce(ai_money(c.amount), 'none'), ai_money(coalesce(round((a ->> 'amount')::numeric, 2), c.amount))), ai_row('Season', case when a ? 'season' then c.season end, case when a ? 'season' then a ->> 'season' end), ai_row('Kind', case when a ? 'kind' then coalesce(nullif(c.kind, ''), 'none') end, case when a ? 'kind' then a ->> 'kind' end),
      ai_row('Stage', case when a ? 'stage' then (select label from ai_stages() where key = c.stage) end, case when a ? 'stage' then (select label from ai_stages() where key = v_stage) end)),
    'warning', case when v_stage is not null and not exists (select 1 from ai_stages() z where z.key = v_stage and z.kind in ('received', 'done')) then 'It doesn''t count as money that came in any more.' else 'What the team has received changes with it.' end);
end;
$$;
create or replace function public.aix_sponsors_change_received(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp as $$ begin perform ai_team_only(); perform ai_sponsor_save(a, true); return '{}'; end; $$;

create or replace function public.aix_sponsors_promise(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := (a ->> 'id')::uuid; f jsonb;
begin
  perform ai_team_only();
  if a ? 'off' then
    if v_id is null then raise exception 'Say which promise ("id").'; end if;
    perform remove_sponsor_promise(v_id, (a ->> 'off')::boolean);
    return jsonb_build_object('done', case when (a ->> 'off')::boolean then 'The promise was taken off. "off": false puts it back.' else 'The promise is back.' end);
  end if;
  if v_id is null and not a ? 'sponsor' then raise exception 'Say which "sponsor" was promised something, or the "id" of a promise.'; end if;
  f := jsonb_strip_nulls(jsonb_build_object('what', a -> 'what', 'due_on', a -> 'by', 'done', a -> 'done', 'owner_id', case when a ->> 'who' = '' then '""'::jsonb when a ? 'who' then to_jsonb(ai_person(a ->> 'who')) end));
  if v_id is not null and f = '{}' then raise exception 'Say what to change.'; end if;
  v_id := save_sponsor_promise(v_id, case when v_id is null then ai_sponsor(a ->> 'sponsor') end, f);
  return jsonb_build_object('done', case when a -> 'done' = 'true' then 'The promise is ticked off.' else 'The promise was saved.' end, 'id', v_id);
end;
$$;
create or replace function public.aix_sponsors_add_link(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp as $$ begin perform ai_team_only(); return ai_add_link('sponsor', ai_sponsor(a ->> 'sponsor'), a); end; $$;
create or replace function public.aix_sponsors_watcher(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ declare v_id uuid := ai_sponsor(a ->> 'sponsor'); begin perform ai_team_only(); perform set_sponsor_watch(v_id, ai_person(a ->> 'person'), (a ->> 'on')::boolean); return jsonb_build_object('done', (select full_name from profiles where id = ai_person(a ->> 'person')) || case when (a ->> 'on')::boolean then ' gets messages about ' else ' gets no more messages about ' end || (select name from sponsor_cards where id = v_id) || '.'); end; $$;
create or replace function public.aix_sponsors_again_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_ids uuid[] := array(select distinct ai_sponsor(x) from jsonb_array_elements_text(a -> 'ids') x); v_season text := ai_season_of(a ->> 'season'); v_keep boolean := coalesce(a -> 'keep_amount_and_lead' = 'true', false);
begin
  perform ai_team_only();
  if v_ids = '{}' then raise exception 'Say which sponsors.'; end if;
  if v_keep then perform ai_only(a, array['ids', 'season', 'keep_amount_and_lead'], '"keep_amount_and_lead"'); end if;
  return jsonb_build_object('title', case when cardinality(v_ids) = 1 then 'Ask this sponsor again?' else 'Ask these sponsors again?' end, 'yes', 'Add to the board', 'name', case when cardinality(v_ids) = 1 then (select name from sponsor_cards where id = v_ids[1]) else cardinality(v_ids) || ' sponsors' end, 'link', 'sponsors/#/sponsors',
    'items', (select jsonb_agg(c.name || ' (' || c.season || ')' || case when exists (select 1 from sponsor_cards z where z.renewed_from = c.id and z.season = v_season) then ': on that board already, stays as it is' else '' end order by c.name) from sponsor_cards c where c.id = any(v_ids)),
    'rows', jsonb_build_array(jsonb_build_array('Season', v_season), jsonb_build_array('Car', a ->> 'car'), jsonb_build_array('Amount and lead', case when v_keep then 'Stay the same' else 'Start empty' end)), 'warning', 'Their open promises move along.', 'print', (select ai_version(jsonb_agg(c.updated_at order by c.id)) from sponsor_cards c where c.id = any(v_ids)), 'fields', a || jsonb_build_object('ids', to_jsonb(v_ids), 'season', v_season));
end;
$$;
create or replace function public.aix_sponsors_again(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_ids uuid[] := array(select (x #>> '{}')::uuid from jsonb_array_elements(a -> 'ids') x); v_season text := ai_season_of(a ->> 'season'); v_bad text; n int;
begin
  perform ai_team_only();
  if v_season !~ '^\d{4}-\d{4}$' then raise exception 'The season is like 2026-2027.'; end if;
  if v_season < ai_season() then raise exception 'That season has ended.'; end if;
  select string_agg(c.name, ', ') into v_bad from sponsor_cards c where c.id = any(v_ids) and c.season >= v_season;
  if v_bad is not null then raise exception 'On the board of that season already: %.', v_bad; end if;
  if a -> 'keep_amount_and_lead' = 'true' then
    if cardinality(v_ids) <> 1 then raise exception 'With "keep_amount_and_lead" send one sponsor.'; end if;
    perform renew_sponsor_card(v_ids[1], v_season); n := 1;
  else n := ask_sponsors_again(v_ids, v_season, coalesce(a ->> 'car', '')); end if;
  return jsonb_build_object('done', n || ' of ' || cardinality(v_ids) || ' added to the board of ' || v_season || '. The others are on it already.');
end;
$$;
create or replace function public.aix_sponsors_same_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare c sponsor_cards; o sponsor_cards; v_same boolean := (a ->> 'same')::boolean;
begin
  perform ai_team_only();
  select * into c from sponsor_cards where id = ai_sponsor(a ->> 'sponsor');
  if not v_same then
    perform ai_only(a, array['sponsor', 'same'], '"same": false');
    return ai_sponsor_card(c, a) || jsonb_build_object('title', 'Is this a different sponsor?', 'yes', 'Yes, keep them apart', 'items', (select jsonb_agg('Apart from: ' || z.name || ' (' || z.season || ')' order by z.season desc, z.name) from sponsor_cards z where z.id <> c.id and ai_sponsor_group(z) = ai_sponsor_group(c)));
  end if;
  if not a ? 'as' then raise exception 'Say "as" which other sponsor.'; end if;
  select * into o from sponsor_cards where id = ai_sponsor(a ->> 'as');
  return ai_sponsor_card(c, a || jsonb_build_object('as', o.id)) || jsonb_build_object('title', 'Are these the same sponsor?', 'yes', 'Yes, the same', 'after', 'The same as ' || o.name || ' (' || o.season || ')', 'items', (select jsonb_agg(z.name || ' (' || z.season || ')' order by z.season desc, z.name) from sponsor_cards z where ai_sponsor_group(z) in (ai_sponsor_group(c), ai_sponsor_group(o))), 'warning', 'Their years are shown together from then on. To undo it, each one is set apart by itself.');
end;
$$;
create or replace function public.aix_sponsors_same(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_one sponsor_cards; v_two sponsor_cards; v_ids uuid[];
begin
  perform ai_team_only();
  select * into v_one from sponsor_cards where id = ai_sponsor(a ->> 'sponsor');
  if (a ->> 'same')::boolean then
    if not a ? 'as' then raise exception 'Say "as" which other sponsor.'; end if;
    select * into v_two from sponsor_cards where id = ai_sponsor(a ->> 'as');
    if ai_sponsor_group(v_one) = ai_sponsor_group(v_two) then raise exception 'They count as the same sponsor already.'; end if;
    v_ids := array(select c.id from sponsor_cards c where ai_sponsor_group(c) in (ai_sponsor_group(v_one), ai_sponsor_group(v_two)));
    perform set_sponsor_key(v_ids, ai_sponsor_group(v_two));
    return jsonb_build_object('done', v_one.name || ' and ' || v_two.name || ' count as the same sponsor now.');
  end if;
  perform set_sponsor_key(array[v_one.id], v_one.id::text);
  return jsonb_build_object('done', v_one.name || ' (' || v_one.season || ') counts as a sponsor of its own now.');
end;
$$;

create or replace function public.ai_sponsor_card(c sponsor_cards, a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select jsonb_build_object('name', c.name || ' (' || c.season || ')', 'link', 'sponsors/#/sponsors/' || c.id, 'record', jsonb_build_object('table', 'sponsor_cards', 'id', c.id), 'print', ai_version(to_jsonb(c)), 'fields', a || jsonb_build_object('sponsor', c.id)) where ai_team_only() $$;
create or replace function public.aix_sponsors_money_received_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare c sponsor_cards; v_stage text := case when a ? 'stage' then ai_stage(a ->> 'stage') else (select key from ai_stages() where kind = 'received' order by n limit 1) end; v_fund finance_funds; v_gift boolean;
begin
  perform ai_team_only();
  a := ai_cents(a);
  select * into c from sponsor_cards where id = ai_sponsor(a ->> 'sponsor');
  if not exists (select 1 from ai_stages() where key = v_stage and kind in ('received', 'done')) then raise exception 'That stage doesn''t mean that money came in. Use sponsors_save to move it.'; end if;
  perform ai_days_ok(a, array['on']);
  if c.season < ai_season() and exists (select 1 from ai_stages() z where z.key = c.stage and z.kind in ('received', 'done')) then raise exception '% has ended, and this came in then already. The Business Coordinator changes it on the website.', c.season; end if;
  v_gift := coalesce(c.kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)';
  if a ? 'source' and a ->> 'source' <> '' then
    if not ai_fin() then raise exception 'This person''s AI can''t see funding sources. Leave "source" out.'; end if;
    select * into v_fund from finance_funds where id = ai_source(a ->> 'source', c.season);
    if v_fund.season <> c.season then raise exception 'That source is of another season.'; end if;
    if v_gift <> (coalesce(v_fund.kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)') then raise exception 'Donated parts and money are kept apart, so this can''t count toward %.', v_fund.name; end if;
  end if;
  return ai_sponsor_card(c, a || jsonb_build_object('stage', v_stage) || case when v_fund.id is not null then jsonb_build_object('source', v_fund.id) else '{}' end) || jsonb_build_object('title', case when v_gift then 'Did they give this?' else 'Did this sponsor''s money come in?' end, 'yes', 'Mark received', 'before', (select label from ai_stages() where key = c.stage) || coalesce(', ' || ai_money(c.amount), ''),
    'after', (select label from ai_stages() where key = v_stage) || ', ' || ai_money((a ->> 'amount')::numeric), 'rows', jsonb_build_array(jsonb_build_array('Came in on', coalesce(nullif(a ->> 'on', ''), 'the day you confirm')), jsonb_build_array('Counts toward', case when a ? 'source' then coalesce(v_fund.name, 'On its own') when ai_fin() then coalesce((select name from finance_funds where id = c.fund_id), 'On its own') end)),
    'warning', case when v_gift then 'Donated parts are kept apart from money in Finances.' else 'Finances adds it to what the team has received.' end);
end;
$$;
create or replace function public.aix_sponsors_money_received(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  perform save_sponsor_card((a ->> 'sponsor')::uuid, jsonb_build_object('amount', round((a ->> 'amount')::numeric, 2)::text, 'received_on', coalesce(nullif(a ->> 'on', ''), os_day(now())::text)) || case when a ? 'source' then jsonb_build_object('fund_id', a -> 'source') else '{}' end);
  perform move_sponsor_card((a ->> 'sponsor')::uuid, a ->> 'stage', null);
  return '{}';
end;
$$;

create or replace function public.aix_sponsors_tag_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_from text; v_to text := btrim(coalesce(a ->> 'to', '')); n int; m int;
begin
  perform ai_team_only();
  select t into v_from from sponsor_cards c, unnest(c.tags) t where lower(t) = lower(btrim(a ->> 'tag')) order by (t = btrim(a ->> 'tag')) desc limit 1;
  if v_from is null then raise exception 'No sponsor has the tag "%".', left(a ->> 'tag', 40); end if;
  if v_to = v_from then raise exception 'That is its name already.'; end if;
  select count(*) filter (where v_from = any(tags)), count(*) filter (where v_to = any(tags)) into n, m from sponsor_cards;
  return jsonb_build_object('title', case when v_to = '' then 'Remove this tag everywhere?' when m > 0 then 'Combine these tags?' else 'Rename this tag?' end, 'yes', case when v_to = '' then 'Remove it' when m > 0 then 'Combine them' else 'Rename it' end, 'name', v_from, 'link', 'sponsors/#/sponsors', 'before', v_from || ' on ' || n || ' sponsors',
    'after', case when v_to = '' then 'Gone' else v_to end, 'warning', case when v_to = '' or m > 0 then 'This can''t be undone.' end, 'print', n || '/' || m, 'fields', a || jsonb_build_object('tag', v_from, 'to', v_to));
end;
$$;
create or replace function public.aix_sponsors_tag(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp as $$ begin perform ai_team_only(); perform rename_sponsor_tag(a ->> 'tag', coalesce(a ->> 'to', '')); return '{}'; end; $$;

create or replace function public.aix_sponsors_delete_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$ begin perform ai_team_only(); return (select ai_sponsor_card(c, a) || jsonb_build_object('title', 'Delete this sponsor?', 'yes', 'Delete it', 'before', (select label from ai_stages() where key = c.stage) || coalesce(', ' || ai_money(c.amount), ''), 'after', 'Gone from the board', 'warning', 'Its notes and promises go with it. It can be put back for 90 days.') from sponsor_cards c where c.id = ai_sponsor(a ->> 'sponsor')); end; $$;
create or replace function public.aix_sponsors_delete(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp as $$ begin perform ai_team_only(); perform delete_sponsor_card((a ->> 'sponsor')::uuid); return '{}'; end; $$;
create or replace function public.aix_sponsors_remove_link_shows(a jsonb) returns jsonb language plpgsql stable set search_path = public, pg_temp as $$ begin perform ai_team_only(); return (select ai_link_off_shows('sponsor', a)); end; $$;
create or replace function public.aix_sponsors_remove_link(a jsonb) returns jsonb language plpgsql set search_path = public, pg_temp as $$ begin perform ai_team_only(); return ai_link_off(a, 'sponsors/#/sponsors'); end; $$;

/** The board's settings with one change: a stage renamed, added, moved or removed, or the kinds of sponsoring. */
create or replace function public.ai_board_changed(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := (select value from app_settings where key = 'sponsors'); v_key text := case when a ? 'stage' then ai_stage(a ->> 'stage') end; v_kind text := case a ->> 'means' when 'money_received' then 'received' else a ->> 'means' end; x jsonb; v_rest jsonb; i int;
begin
  if a ? 'add' then perform ai_only(a, array['add', 'after', 'means', 'kinds'], '"add"');
  elsif a ? 'stage' then perform ai_only(a, case when a -> 'remove' = 'true' then array['stage', 'remove', 'kinds'] else array['stage', 'name', 'after', 'means', 'remove', 'kinds'] end, '"stage"');
  else perform ai_only(a, array['kinds'], 'no "stage": say which one, or "add" one, so it'); end if;
  if a ? 'kinds' then v := v || jsonb_build_object('kinds', a -> 'kinds'); end if;
  if a ? 'add' then
    v_key := left(coalesce(nullif(btrim(regexp_replace(lower(a ->> 'add'), '[^a-z0-9]+', '-', 'g'), '-'), ''), 'stage'), 40);
    if exists (select 1 from ai_stages() where key = v_key or lower(label) = lower(btrim(a ->> 'add'))) then raise exception 'There is a stage "%" already.', a ->> 'add'; end if;
    x := jsonb_build_object('key', v_key, 'label', btrim(a ->> 'add'), 'kind', coalesce(v_kind, 'open'));
  elsif v_key is not null then
    select y || jsonb_strip_nulls(jsonb_build_object('label', nullif(btrim(coalesce(a ->> 'name', '')), ''), 'kind', v_kind)) into x from jsonb_array_elements(v -> 'stages') y where y ->> 'key' = v_key;
  end if;
  if x is not null then
    select coalesce(jsonb_agg(y order by o), '[]'), coalesce((min(o) filter (where y ->> 'key' = v_key))::int, 1000) into v_rest, i from jsonb_array_elements(v -> 'stages') with ordinality z(y, o);
    v_rest := (select coalesce(jsonb_agg(y order by o), '[]') from jsonb_array_elements(v_rest) with ordinality z(y, o) where y ->> 'key' <> v_key);
    if a ? 'after' then select o::int + 1 into i from jsonb_array_elements(v_rest) with ordinality z(y, o) where y ->> 'key' = ai_stage(a ->> 'after'); end if;
    if a -> 'remove' is distinct from 'true' then
      if i > jsonb_array_length(v_rest) then v_rest := v_rest || jsonb_build_array(x); else v_rest := jsonb_insert(v_rest, array[(i - 1)::text], x); end if;
    end if;
    v := v || jsonb_build_object('stages', v_rest);
  end if;
  return v;
end;
$$;
create or replace function public.aix_sponsors_settings_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := ai_board_changed(a); w jsonb := (select value from app_settings where key = 'sponsors'); v_n int := 0; v_said text;
begin
  perform ai_team_only();
  if v = w then raise exception 'It is already like that, so there is nothing to change.'; end if;
  if a -> 'remove' = 'true' then
    select count(*) into v_n from sponsor_cards where stage = ai_stage(a ->> 'stage');
    v_said := case when v_n > 0 then v_n || ' sponsors move to the first stage, and that can''t be undone.' end;
  end if;
  return jsonb_build_object('title', 'Change the Sponsors board?', 'yes', 'Change it', 'name', 'Settings of the Sponsors board', 'link', 'sponsors/#/sponsors', 'record', '{"table": "app_settings", "id": "sponsors", "column": "key"}'::jsonb, 'print', ai_version(w) || v_n,
    'before', (select string_agg(x ->> 'label', ', ' order by o) from jsonb_array_elements(w -> 'stages') with ordinality y(x, o)), 'after', (select string_agg(x ->> 'label', ', ' order by o) from jsonb_array_elements(v -> 'stages') with ordinality y(x, o)),
    'rows', jsonb_build_array(ai_row('The stage means', case when a ? 'means' then replace((select kind from ai_stages() where key = (case when a ? 'stage' then ai_stage(a ->> 'stage') end)), 'received', 'money received') end, case when a ? 'means' then replace(a ->> 'means', '_', ' ') end)),
    'items', case when a ? 'kinds' then (select jsonb_agg(t order by g, o) from (select 1 as g, o, 'Kind of sponsoring: ' || k || case when coalesce(w -> 'kinds', '[]') ? k then '' else ' (new)' end as t from jsonb_array_elements_text(v -> 'kinds') with ordinality y(k, o) union all select 2, o, 'Taken off: ' || k from jsonb_array_elements_text(coalesce(w -> 'kinds', '[]')) with ordinality y(k, o) where not v -> 'kinds' ? k) z) end, 'warning', coalesce(v_said, case when a ? 'means' then 'What a stage means changes what counts as money in Finances.' end));
end;
$$;
create or replace function public.aix_sponsors_settings(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp as $$ begin perform ai_team_only(); perform save_sponsor_settings(ai_board_changed(a)); return '{}'; end; $$;

-- ---- Inventory: what is shown ------------------------------------------------------------------------------------------------------

/** Why a lot can't be used today, or null: the database's own rule, for who sees Inventory. */
create or replace function public.ai_lot_problem(p_lot uuid)
returns text language sql stable security definer set search_path = public, pg_temp
as $$ select nullif(inv_lot_problem(l), '') from inventory_lots l where l.id = p_lot and inv_can_view() $$;
create or replace function public.ai_lot_name(l inventory_lots)
returns text language sql stable set search_path = public, pg_temp
as $$ select coalesce(nullif(concat_ws(', ', nullif(l.lot_code, ''), nullif(l.container, '')), ''), 'from ' || l.received_on, left(l.id::text, 8)) $$;
create or replace function public.ai_need_inv()
returns void language plpgsql stable set search_path = public, pg_temp
as $$ begin if not coalesce(inv_can_view(), false) then raise exception 'This person can''t see the inventory.' using errcode = '42501'; end if; end; $$;

/** A part by id, SKU or name. One that was removed only by id or SKU. */
create or replace function public.ai_part(p text)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid;
begin
  select id into v from inventory_items where id::text = lower(btrim(p)) or upper(sku) = upper(btrim(p)) limit 1;
  return coalesce(v, ai_one((select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'also', nullif(mpn, ''))), '[]') from inventory_items where status <> 'archived'), p, 'part'));
end;
$$;
create or replace function public.ai_place(p text)
returns uuid language sql stable set search_path = public, pg_temp
as $$ select ai_one((select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'also', code)), '[]') from inventory_locations where archived_at is null or id::text = lower(btrim(p)) or code = upper(btrim(p))), p, 'place') $$;
create or replace function public.ai_lot(p_part uuid, p text)
returns uuid language sql stable set search_path = public, pg_temp
as $$ select case when btrim(coalesce(p, '')) <> '' then ai_one((select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', ai_lot_name(l), 'also', nullif(l.lot_code, ''))), '[]') from inventory_lots l where l.item_id = p_part), p, 'lot of this part') end $$;
create or replace function public.ai_category(p text)
returns uuid language sql stable set search_path = public, pg_temp
as $$ select ai_one((select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name)), '[]') from inventory_categories where archived_at is null or id::text = lower(btrim(p))), p, 'category') $$;
create or replace function public.ai_places_under(p uuid)
returns uuid[] language sql stable set search_path = public, pg_temp
as $$ with recursive t(id) as (select p union select l.id from inventory_locations l join t on l.parent_id = t.id) select array_agg(id) from t where ai_team_only() $$;
create or replace function public.ai_n(p numeric)
returns text language sql immutable set search_path = public, pg_temp as $$ select trim_scale(p)::text $$;

/** In how many days each part runs out at the pace of the last 90 days: forecast() in orders/js/inventory/simple.js. Nothing for a part without enough uses. */
create or replace function public.ai_part_runs()
returns table (item_id uuid, days int) language sql stable set search_path = public, pg_temp
as $$
  with m as (select x.item_id, x.kind, x.qty, x.occurred_on, x.reversal from inventory_movements x where x.kind in ('consume', 'return', 'direct_use') and x.occurred_on >= os_day(now()) - 90),
  g as (select m.item_id, -sum(qty) as used, sum(case when kind = 'return' then 0 when reversal then -1 else 1 end) as times, os_day(now()) - min(occurred_on) filter (where kind <> 'return' and not reversal) as span from m group by m.item_id)
  select g.item_id, floor(greatest(ai_part_usable(g.item_id), 0) / (used / span))::int from g where times >= 3 and used > 0 and span >= 14;
$$;
/** Out, Low, Low soon, Last one or Good: level() in the same file. */
create or replace function public.ai_part_level(p_have numeric, p_point numeric, p_days int)
returns text language sql immutable set search_path = public, pg_temp
as $$ select case when coalesce(p_have, 0) <= 0 then 'Out' when p_have <= p_point then 'Low' when p_days <= 21 then 'Low soon' when p_point is null and p_have <= 1 then 'Last one' else 'Good' end $$;
create or replace function public.ai_parts()
returns table (id uuid, sku text, name text, unit text, status text, category_id uuid, place uuid, available numeric, set_aside numeric, expired_or_bad numeric, on_order numeric, requested numeric, low_at numeric, order_qty numeric, state text, coming boolean, days int, count_due boolean, last_counted date, next_expiry date)
language sql stable set search_path = public, pg_temp
as $$
  select (x ->> 'id')::uuid, x ->> 'sku', x ->> 'name', x ->> 'unit', x ->> 'status', (x ->> 'category_id')::uuid, (x ->> 'default_location_id')::uuid, v.have, (x ->> 'quarantined')::numeric, (x ->> 'unusable')::numeric, v.ordered, (x ->> 'requested')::numeric, v.point, (x ->> 'reorder_qty')::numeric,
    ai_part_level(v.have, v.point, r.days), v.ordered > 0 and (v.point is null or v.have + v.ordered > v.point), r.days, (x ->> 'count_due')::boolean, os_day((x ->> 'last_counted')::timestamptz), (x ->> 'next_expiry')::date
  from jsonb_array_elements(inventory_overview() -> 'items') x left join ai_part_runs() r on r.item_id = (x ->> 'id')::uuid
    cross join lateral (select (x ->> 'available')::numeric as have, (x ->> 'on_order')::numeric as ordered, (x ->> 'reorder_point')::numeric as point) v;
$$;

create or replace function public.aix_inventory_list(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_places uuid[] := case when a ? 'place' then ai_places_under(ai_place(a ->> 'place')) end; v_cat uuid := case when a ? 'category' then ai_category(a ->> 'category') end;
begin
  perform ai_team_only();
  perform ai_need_inv();
  return ai_list('parts', (select jsonb_agg(ai_lean(to_jsonb(r))) from (
    select p.sku, p.name, p.available, nullif(p.unit, 'ea') as unit, p.state, p.days as runs_out_in_days, p.low_at, nullif(p.on_order, 0) as on_order, nullif(p.requested, 0) as asked_for_in_orders, nullif(p.coming, false) as enough_is_coming, nullif(p.set_aside, 0) as set_aside, nullif(p.expired_or_bad, 0) as expired_or_bad, p.next_expiry, nullif(p.count_due, false) as count_due, p.last_counted,
      case when v_places is not null then (select coalesce(sum(s.qty), 0) from inventory_stock s where s.item_id = p.id and s.location_id = any(v_places)) end as in_this_place,
      (select string_agg(distinct l.name, ', ') from inventory_stock s join inventory_locations l on l.id = s.location_id where s.item_id = p.id and s.qty > 0) as places, nullif(p.status, 'active') as status, count(*) over () as "of"
    from ai_parts() p where (a -> 'low' is distinct from 'true' or p.state in ('Out', 'Low', 'Low soon')) and (a -> 'low' is distinct from 'true' or p.status = 'active') and (a -> 'nobody_ordered' is distinct from 'true' or not p.coming) and (a -> 'on_order' is distinct from 'true' or p.on_order > 0) and (a -> 'count_due' is distinct from 'true' or p.count_due)
      and (a -> 'bad_lots' is distinct from 'true' or p.expired_or_bad > 0 or p.set_aside > 0 or p.next_expiry <= os_day(now()) + 30) and (v_cat is null or p.category_id = v_cat) and (a ->> 'q' is null or ai_has(p.name || ' ' || p.sku, ai_words(a ->> 'q')))
      and (v_places is null or p.place = any(v_places) or exists (select 1 from inventory_stock s where s.item_id = p.id and s.qty > 0 and s.location_id = any(v_places)))
    order by case when a -> 'low' = 'true' then array_position(array['Out', 'Low', 'Low soon'], p.state) end, p.name offset greatest(coalesce((a ->> 'skip')::int, 0), 0) limit 50) r), a);
end;
$$;

create or replace function public.aix_inventory_part(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_id uuid; i inventory_items; p record;
begin
  perform ai_team_only();
  perform ai_need_inv();
  v_id := ai_part(a ->> 'part');
  select * into i from inventory_items where id = v_id;
  select * into p from ai_parts() x where x.id = v_id;
  return ai_lean(jsonb_build_object('id', i.id, 'sku', i.sku, 'name', i.name, 'description', ai_cut(i.description, 2000), 'category', (select name from inventory_categories where id = i.category_id), 'manufacturer', i.manufacturer, 'mpn', i.mpn, 'specs', nullif(i.specs, '{}'), 'unit', i.unit, 'status', i.status, 'state', p.state,
      'available', coalesce(p.available, 0), 'set_aside', nullif(p.set_aside, 0), 'expired_or_bad', nullif(p.expired_or_bad, 0), 'on_order', nullif(p.on_order, 0), 'asked_for_in_orders', nullif(p.requested, 0), 'runs_out_in_days', p.days, 'low_at', i.reorder_point, 'order_quantity', i.reorder_qty, 'unit_cost', i.unit_cost,
      'usual_place', (select name from inventory_locations where id = i.default_location_id), 'last_counted', p.last_counted, 'count_class', i.count_class, 'uses_lots', i.track_lots, 'storage', i.storage_notes, 'notes', i.notes))
    || case when i.hazardous then jsonb_build_object('safety', ai_lean(jsonb_build_object('hazardous', true, 'hazards', to_jsonb(i.hazard_classes), 'safety_sheet', i.sds_url))) else '{}' end
    || ai_lean(jsonb_build_object('stock', (select jsonb_agg(ai_lean(jsonb_build_object('place', l.name, 'code', l.code, 'quantity', s.qty, 'set_aside', nullif(s.status = 'quarantine', false), 'lot', case when o.id is not null then ai_lot_name(o) end, 'lot_id', o.id, 'expires', o.expires_on, 'cannot_be_used', ai_lot_problem(o.id), 'warning', l.restrictions)) order by s.status, o.expires_on nulls last, s.qty desc)
        from inventory_stock s join inventory_locations l on l.id = s.location_id left join inventory_lots o on o.id = s.lot_id where s.item_id = v_id and s.qty <> 0),
      'suppliers', (select jsonb_agg(ai_lean(jsonb_build_object('id', z.id, 'supplier', z.supplier, 'part_number', z.supplier_pn, 'link', z.url, 'pack', nullif(z.pack_qty, 1), 'last_price', z.last_price, 'preferred', nullif(z.preferred, false), 'notes', z.notes, 'version', ai_version(to_jsonb(z)))) order by z.preferred desc, z.supplier) from inventory_supplier_parts z where z.item_id = v_id),
      'reserved', (select jsonb_agg(ai_lean(jsonb_build_object('quantity', x -> 'qty', 'for', case when not ai_off('projects') then nullif(concat_ws(' ', x ->> 'key', x ->> 'title'), '') end, 'space', case when not ai_off('projects') then x -> 'project' end, 'from', x -> 'start'))) from jsonb_array_elements(inventory_reserved(array[v_id]) -> v_id::text -> 'items') x),
      'comments', (select jsonb_agg(to_jsonb(c)) from (select k.id, k.author_name as by, ai_when(k.created_at) as at, ai_cut(k.body, 1000) as text from os_comments k where k.kind = 'part' and k.ref_id = v_id and k.deleted_at is null order by k.created_at desc limit 15) c),
      'files', ai_files('part', v_id), 'recent', aix_inventory_activity(jsonb_build_object('part', v_id, 'limit', 5)) -> 'activity'))
    || jsonb_build_object('version', ai_version(to_jsonb(i)), 'link', ai_url('inventory/#/inventory/items/' || v_id));
end;
$$;

create or replace function public.aix_inventory_activity(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_part uuid := case when a ? 'part' then ai_part(a ->> 'part') end; v_who uuid := case when a ? 'person' then ai_person(a ->> 'person') end; v_places uuid[] := case when a ? 'place' then ai_places_under(ai_place(a ->> 'place')) end;
  v_kinds text[] := case a ->> 'kind' when 'taken' then array['consume', 'direct_use'] when 'put_back' then array['return'] when 'added' then array['receive', 'order_receipt', 'import'] when 'moved' then array['transfer'] when 'corrected' then array['adjust', 'count'] when 'set_aside' then array['quarantine', 'release'] end;
begin
  perform ai_team_only();
  perform ai_need_inv();
  return ai_list('activity', (select jsonb_agg(ai_lean(to_jsonb(r))) from (
    select o.id, ai_when(o.created_at) as at, o.actor_name as by, case o.kind when 'consume' then 'taken' when 'return' then 'put back' when 'order_receipt' then 'came in with an order' when 'receive' then 'added' when 'transfer' then 'moved' when 'adjust' then 'corrected' when 'quarantine' then 'set aside' when 'release' then 'released' when 'reverse' then 'undone' else o.kind end as what,
      (select jsonb_agg(ai_lean(jsonb_build_object('part', i.name, 'sku', i.sku, 'quantity', x.q, 'place', l.name, 'for', coalesce(x.subsystem_name, x.division_name, case when x.use_for = 'general' then 'General shop' end), 'project', x.project)))
        from (select m.item_id, m.location_id, m.subsystem_name, m.division_name, m.use_for, m.project, sum(m.qty) as q from inventory_movements m where m.op_id = o.id and (v_part is null or m.item_id = v_part) group by 1, 2, 3, 4, 5, 6 having sum(m.qty) <> 0 or o.kind <> 'quarantine' limit 10) x join inventory_items i on i.id = x.item_id left join inventory_locations l on l.id = x.location_id) as parts,
      ai_cut(o.note, 300) as note, nullif(o.reversed_by is not null, false) as undone, count(*) over () as "of"
    from inventory_ops o where (v_who is null or o.actor_id = v_who) and (a -> 'mine' is distinct from 'true' or o.actor_id = auth.uid()) and (v_kinds is null or o.kind = any(v_kinds)) and (nullif(a ->> 'from', '') is null or os_day(o.created_at) >= (a ->> 'from')::date) and (nullif(a ->> 'to', '') is null or os_day(o.created_at) <= (a ->> 'to')::date)
      and (v_part is null or exists (select 1 from inventory_movements m where m.op_id = o.id and m.item_id = v_part)) and (v_places is null or exists (select 1 from inventory_movements m where m.op_id = o.id and m.location_id = any(v_places)))
    order by o.created_at desc offset greatest(coalesce((a ->> 'skip')::int, 0), 0) limit 50) r), a);
end;
$$;

create or replace function public.aix_inventory_use_report(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := inventory_usage(nullif(a ->> 'from', '')::date, nullif(a ->> 'to', '')::date); v_by text := coalesce(a ->> 'by', 'part');
begin
  perform ai_team_only();
  return ai_list('used', (select jsonb_agg(ai_lean(to_jsonb(r))) from (
    select case v_by when 'part' then x ->> 'item_name' when 'subsystem' then coalesce(x ->> 'subsystem_name', x ->> 'division_name', 'General shop') when 'division' then coalesce(x ->> 'division_name', 'General shop') when 'person' then coalesce(x ->> 'used_by', '?') when 'project' then coalesce(nullif(x ->> 'project', ''), 'No project') else x ->> 'month' end as name,
      case when v_by = 'part' then sum((x ->> 'qty')::numeric) end as quantity, case when v_by = 'part' then max(x ->> 'unit') end as unit, round(sum((x ->> 'cost')::numeric), 2) as worth, case when not bool_and((x ->> 'cost_known')::boolean) then true end as some_without_a_price, sum((x ->> 'lines')::int) as times, count(*) over () as "of"
    from jsonb_array_elements(v) x where (a ->> 'part' is null or x ->> 'item_id' = ai_part(a ->> 'part')::text) and (a ->> 'subsystem' is null or ai_has(concat_ws(' ', x ->> 'subsystem_name', x ->> 'division_name'), ai_words(a ->> 'subsystem')))
    group by 1 order by case when v_by = 'month' then 1 end, case when v_by = 'month' then min(x ->> 'month') end, sum((x ->> 'cost')::numeric) desc nulls last, 1 limit 50) r), a);
end;
$$;

create or replace function public.aix_inventory_places(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  perform ai_need_inv();
  return ai_list('places', (select jsonb_agg(ai_lean(to_jsonb(r))) from (select l.code, l.name, l.kind, u.name as inside, l.description, l.restrictions, (select count(distinct s.item_id) from inventory_stock s where s.location_id = l.id and s.qty > 0) as parts, nullif(l.archived_at is not null, false) as removed, ai_version(to_jsonb(l)) as version, count(*) over () as "of"
      from inventory_locations l left join inventory_locations u on u.id = l.parent_id where (l.archived_at is null or a -> 'removed' = 'true') order by l.sort, l.name limit 50) r), a)
    || jsonb_build_object('categories', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('name', c.name, 'under', u.name, 'parts', (select count(*) from inventory_items i where i.category_id = c.id and i.status <> 'archived'))) order by c.sort, c.name), '[]') from inventory_categories c left join inventory_categories u on u.id = c.parent_id where c.archived_at is null));
end;
$$;

create or replace function public.aix_inventory_changes(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid;
begin
  perform ai_team_only();
  perform ai_need_inv();
  v := ai_part(a ->> 'part');
  return ai_list('changes', (select jsonb_agg(ai_lean(to_jsonb(r))) from (select ai_when(x.created_at) as at, x.actor_name as by, x.action as what, replace(replace(x.table_name, 'inventory_', ''), '_', ' ') as "on", case when length(x.changes::text) <= 2000 then x.changes else to_jsonb(left(x.changes::text, 2000)) end as changes, count(*) over () as "of"
    from inventory_audit x where x.record_id = v or x.record_id in (select id from inventory_lots where item_id = v union all select id from inventory_supplier_parts where item_id = v) order by x.created_at desc limit 50) r), a);
end;
$$;

/** The lines of orders that are on their way or arrived and aren't on a shelf yet. Never the vendor, price or link: those can be "Leads only". */
create or replace function public.aix_inventory_waiting(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$ begin perform ai_team_only(); return (select ai_list('lines', (select jsonb_agg(ai_lean(to_jsonb(r))) from (select x ->> 'request_number' as "order", x ->> 'item_name' as item, x -> 'outstanding' as to_come, x ->> 'subsystem' as for_whom, x ->> 'ordered_on' as ordered_on, x ->> 'arrived_on' as arrived_on, x -> 'link' ->> 'name' as part, count(*) over () as "of" from jsonb_array_elements(inventory_order_lines(null, true)) with ordinality y(x, o) where not ai_off('orders') order by o limit 50) r), a)); end; $$;

-- ---- Inventory: stock ----------------------------------------------------------------------------------------------------------------

/** Who something is used by, as the stock functions take it. */
create or replace function public.ai_used_by(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare o jsonb;
begin
  if a ? 'item' and a ? 'for_whom' then raise exception 'Send "item" or "for_whom", not both.'; end if;
  if a ? 'item' and ai_off('projects') then raise exception 'The team left Workbench out for AIs.'; end if;
  if a ? 'item' then return jsonb_build_object('work_item_id', ai_item(a ->> 'item')); end if;
  if not a ? 'for_whom' then raise exception 'Say "for_whom": a subsystem, a division or "General shop". Or the Workbench "item" it is for.'; end if;
  if lower(btrim(a ->> 'for_whom')) in ('general', 'general shop', 'shop') then return '{"use_for": "general"}'; end if;
  o := ai_org(a ->> 'for_whom');
  return case when o ? 'division' then jsonb_build_object('use_for', 'division', 'division_id', o -> 'division') else jsonb_build_object('use_for', 'subsystem', 'subsystem_id', o -> 'subs' -> 0) end;
end;
$$;

/** What can be taken, in the order to take it: soonest expiry first, then the usual place. takeFrom() in orders/js/inventory/simple.js. */
create or replace function public.ai_take_from(p_part uuid)
returns table (location_id uuid, lot_id uuid, qty numeric, place text, lot text, n bigint) language sql stable set search_path = public, pg_temp
as $$
  select s.location_id, s.lot_id, s.qty, l.name, case when o.id is not null then ai_lot_name(o) end, row_number() over (order by least(o.expires_on, o.retest_on) nulls last, coalesce(o.received_on::text, ''), (s.location_id is not distinct from i.default_location_id) desc, s.id)
  from inventory_stock s join inventory_items i on i.id = s.item_id join inventory_locations l on l.id = s.location_id left join inventory_lots o on o.id = s.lot_id
  where s.item_id = p_part and s.status = 'available' and s.qty > 0 and (o.id is null or ai_lot_problem(o.id) is null) order by 6;
$$;

/** Which stock is meant: { place, lot, there }. Asks when the part is in more than one place and none was named. */
create or replace function public.ai_from_where(p_part uuid, a jsonb, p_qty numeric, p_status text default 'available')
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_place uuid := case when a ? 'place' then ai_place(a ->> 'place') end; v_lot uuid := ai_lot(p_part, a ->> 'lot'); v jsonb; n int; v_all text;
begin
  if v_place is null or (v_lot is null and exists (select 1 from inventory_items where id = p_part and track_lots)) then
    if p_status = 'available' and p_qty is not null then
      select count(distinct t.location_id), string_agg(ai_n(t.qty) || ' in ' || t.place || coalesce(' (lot ' || t.lot || ')', ''), '; ' order by t.n) into n, v_all from ai_take_from(p_part) t where (v_place is null or t.location_id = v_place) and (v_lot is null or t.lot_id = v_lot);
      select jsonb_build_object('place', t.location_id, 'lot', t.lot_id, 'there', t.qty) into v from ai_take_from(p_part) t where (v_place is null or t.location_id = v_place) and (v_lot is null or t.lot_id = v_lot) order by t.n limit 1;
    else
      select count(*), string_agg(ai_n(s.qty) || ' in ' || l.name || coalesce(' (lot ' || ai_lot_name(o) || ')', ''), '; ') into n, v_all from inventory_stock s join inventory_locations l on l.id = s.location_id left join inventory_lots o on o.id = s.lot_id where s.item_id = p_part and s.status = p_status and s.qty > 0 and (v_place is null or s.location_id = v_place) and (v_lot is null or s.lot_id = v_lot);
      select jsonb_build_object('place', s.location_id, 'lot', s.lot_id, 'there', s.qty) into v from inventory_stock s where s.item_id = p_part and s.status = p_status and s.qty > 0 and (v_place is null or s.location_id = v_place) and (v_lot is null or s.lot_id = v_lot) limit 1;
    end if;
    if n = 0 then raise exception 'There is none of it%.', case when p_status = 'quarantine' then ' set aside' else ' that can be used' end || case when v_place is null and v_lot is null then '' else ' there' end; end if;
    if n > 1 then raise exception 'It is in more than one place. Ask which, and send "place"%: %.', case when p_status = 'available' and p_qty is not null then '' else ' (and "lot")' end, left(v_all, 700); end if;
    if p_qty > (v ->> 'there')::numeric then raise exception 'There aren''t % in one place or lot: %. Take them one place or lot at a time.', ai_n(p_qty), left(v_all, 700); end if;
    return v;
  end if;
  return jsonb_build_object('place', v_place, 'lot', v_lot, 'there', coalesce((select sum(qty) from inventory_stock where item_id = p_part and location_id = v_place and lot_id is not distinct from v_lot and status = p_status), 0));
end;
$$;
create or replace function public.ai_stock_done(p_part uuid, p_done text, r jsonb, p_op uuid)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select ai_lean(jsonb_build_object('done', p_done, 'left', ai_part_usable(p_part), 'low', nullif(ai_part_level(ai_part_usable(p_part), i.reorder_point, null) in ('Out', 'Low'), false), 'undo', p_op)) from inventory_items i where i.id = p_part $$;

create or replace function public.aix_inventory_take(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_part uuid; w jsonb; r jsonb; v_op uuid := gen_random_uuid(); n numeric := (a ->> 'quantity')::numeric; v_still jsonb;
begin
  perform ai_team_only();
  perform ai_need_inv();
  v_part := ai_part(a ->> 'part');
  w := ai_from_where(v_part, a, n);
  -- for a work item: if somebody else used it meanwhile, the database says so instead of taking twice
  if a ? 'item' then select to_jsonb((x ->> 'qty')::numeric::text) into v_still from jsonb_array_elements(inventory_reserved(array[v_part]) -> v_part::text -> 'items') x where (x ->> 'item')::uuid = ai_item(a ->> 'item'); end if;
  r := inventory_consume(v_op, ai_used_by(a) || jsonb_strip_nulls(jsonb_build_object('item_id', v_part, 'qty', n, 'location_id', w -> 'place', 'lot_id', w -> 'lot', 'project', a -> 'project', 'note', a -> 'note', 'still', v_still)));
  return ai_stock_done(v_part, 'Taken: ' || ai_n(n) || ' of ' || (select name from inventory_items where id = v_part) || ' from ' || (select name from inventory_locations where id = (w ->> 'place')::uuid) || '.', r, v_op);
end;
$$;

create or replace function public.aix_inventory_put_back(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare m inventory_movements; v_part uuid; v_place uuid; r jsonb; v_op uuid := gen_random_uuid(); v_out numeric; v_used uuid := nullif(a ->> 'taken', '')::uuid;
begin
  perform ai_team_only();
  perform ai_need_inv();
  if v_used is not null then
    select * into m from inventory_movements where op_id = v_used and kind = 'consume' and not reversal limit 1;
    if m.id is null then raise exception 'That isn''t something that was taken. Use an id from inventory_activity.'; end if;
    v_part := m.item_id;
  else
    if not a ? 'part' then raise exception 'Say which "taken" (from inventory_activity), or the "part".'; end if;
    v_part := ai_part(a ->> 'part');
    -- the page trusts whoever holds the part; an AI only has a number
    select coalesce(-sum(y.qty), 0) into v_out from inventory_movements y where y.item_id = v_part and y.kind in ('consume', 'return');
    if (a ->> 'quantity')::numeric > v_out then raise exception 'At most % of it can come back: more than that isn''t taken out (you said %). If more are there than the site says, an inventory manager corrects it with inventory_correct.', ai_n(greatest(v_out, 0)), ai_n((a ->> 'quantity')::numeric); end if;
  end if;
  v_place := case when a ? 'place' then ai_place(a ->> 'place') else coalesce(m.location_id, (select default_location_id from inventory_items where id = v_part)) end;
  if v_place is null then raise exception 'Say in which "place" it goes.'; end if;
  r := inventory_return(v_op, jsonb_strip_nulls(jsonb_build_object('item_id', v_part, 'qty', (a ->> 'quantity')::numeric, 'location_id', v_place, 'lot_id', ai_lot(v_part, a ->> 'lot'), 'returns_op', v_used, 'note', a -> 'note')) || case when v_used is null then ai_used_by(a - 'item') else '{}' end);
  return ai_stock_done(v_part, 'Put back: ' || (a ->> 'quantity') || ' of ' || (select name from inventory_items where id = v_part) || ' in ' || (select name from inventory_locations where id = v_place) || '.', r, v_op);
end;
$$;

create or replace function public.aix_inventory_undo(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ declare o inventory_ops; begin
  perform ai_team_only();
  select * into o from inventory_ops where id = (a ->> 'id')::uuid;
  if o.kind = 'quarantine' then raise exception 'To use again what was set aside, somebody has to have looked at it: prepare it with inventory_release.'; end if;
  if o.kind in ('import', 'count') then raise exception 'That changed many parts at once. It is undone on the website: %', ai_url('inventory/#/inventory/activity'); end if;
  perform inventory_reverse(gen_random_uuid(), (a ->> 'id')::uuid, a ->> 'reason');
  return jsonb_build_object('done', 'Undone.');
end; $$;

create or replace function public.aix_inventory_add_stock(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_part uuid; i inventory_items; v_place uuid; v_lot uuid; r jsonb; v_op uuid := gen_random_uuid();
begin
  perform ai_team_only();
  perform ai_need_inv();
  v_part := ai_part(a ->> 'part');
  select * into i from inventory_items where id = v_part;
  v_place := case when a ? 'place' then ai_place(a ->> 'place') else coalesce(i.default_location_id, (select s.location_id from inventory_stock s where s.item_id = v_part and s.status = 'available' order by s.qty desc, s.id limit 1)) end;
  if v_place is null then raise exception 'Say in which "place" it goes.'; end if;
  v_lot := ai_lot(v_part, a ->> 'lot');
  if i.track_lots and v_lot is null and not a ? 'expires' and not a ? 'new_lot' then raise exception '% is kept by lot. Send "expires" (or "new_lot"), or the "lot" it adds to.', i.name; end if;
  r := inventory_receive(v_op, jsonb_strip_nulls(jsonb_build_object('item_id', v_part, 'location_id', v_place, 'qty', (a ->> 'quantity')::numeric, 'unit_cost', a -> 'unit_cost', 'source', a -> 'from', 'note', a -> 'note', 'date', a -> 'on', 'lot_id', v_lot,
    'lot', case when i.track_lots and v_lot is null then jsonb_build_object('lot_code', coalesce(a ->> 'new_lot', 'In ' || os_day(now()) || coalesce(', exp ' || nullif(a ->> 'expires', ''), '')), 'expires_on', coalesce(a ->> 'expires', '')) end)));
  return ai_stock_done(v_part, 'Added: ' || (a ->> 'quantity') || ' of ' || i.name || ' in ' || (select name from inventory_locations where id = v_place) || '.', r, v_op);
end;
$$;
create or replace function public.aix_inventory_move(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_part uuid; w jsonb; v_to uuid; r jsonb; v_op uuid := gen_random_uuid(); n numeric := (a ->> 'quantity')::numeric; v_status text := case when a -> 'set_aside' = 'true' then 'quarantine' else 'available' end;
begin
  perform ai_team_only();
  perform ai_need_inv();
  v_part := ai_part(a ->> 'part'); v_to := ai_place(a ->> 'to');
  w := ai_from_where(v_part, jsonb_strip_nulls(jsonb_build_object('place', a -> 'from', 'lot', a -> 'lot')), null, v_status);
  n := coalesce(n, (w ->> 'there')::numeric);
  r := inventory_transfer(v_op, jsonb_strip_nulls(jsonb_build_object('item_id', v_part, 'from_id', w -> 'place', 'to_id', v_to, 'lot_id', w -> 'lot', 'qty', n, 'status', v_status, 'note', a -> 'note')));
  return ai_stock_done(v_part, 'Moved: ' || ai_n(n) || ' of ' || (select name from inventory_items where id = v_part) || ' to ' || (select name from inventory_locations where id = v_to) || '.', r, v_op);
end;
$$;
create or replace function public.aix_inventory_set_aside(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_part uuid; w jsonb; r jsonb; v_op uuid := gen_random_uuid(); n numeric;
begin
  perform ai_team_only();
  perform ai_need_inv();
  v_part := ai_part(a ->> 'part');
  w := ai_from_where(v_part, a, null);
  n := coalesce((a ->> 'quantity')::numeric, (w ->> 'there')::numeric);
  r := inventory_quarantine(v_op, jsonb_strip_nulls(jsonb_build_object('item_id', v_part, 'location_id', w -> 'place', 'lot_id', w -> 'lot', 'qty', n, 'reason', a -> 'reason')));
  return (ai_stock_done(v_part, 'Set aside: ' || ai_n(n) || ' of ' || (select name from inventory_items where id = v_part) || '. Nobody can take them now.', r, v_op) - 'undo') || '{"undo": "inventory_release"}'::jsonb;
end;
$$;
create or replace function public.aix_inventory_correct(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_part uuid; w jsonb; r jsonb; v_op uuid := gen_random_uuid();
begin
  perform ai_team_only();
  perform ai_need_inv();
  v_part := ai_part(a ->> 'part');
  w := ai_from_where(v_part, a, null);
  if (w ->> 'there')::numeric = (a ->> 'now')::numeric and (a ->> 'was')::numeric = (a ->> 'now')::numeric then return jsonb_build_object('done', 'There are ' || (a ->> 'now') || ' already, so nothing was changed.'); end if;
  r := inventory_adjust(v_op, jsonb_strip_nulls(jsonb_build_object('item_id', v_part, 'location_id', w -> 'place', 'lot_id', w -> 'lot', 'set_to', (a ->> 'now')::numeric, 'expected', (a ->> 'was')::numeric, 'reason', a -> 'reason')));
  return ai_stock_done(v_part, (select name from inventory_items where id = v_part) || ': ' || (a ->> 'was') || ' is now ' || (a ->> 'now') || ' there.', r, v_op);
end;
$$;

-- ---- Inventory: an order arrives, and ordering what is low -----------------------------------------------------------------------------

/** What the page has ticked and matched already when an order arrives (matchLine, unitsPer and putInto in orders/js/inventory/simple.js). */
create or replace function public.ai_arrival(p_request uuid)
returns table (n int, line jsonb, part uuid, per numeric, place uuid) language sql stable set search_path = public, pg_temp
as $$
  select k.n, x, m.part, coalesce(nullif(case when x #>> '{link,item_id}' = m.part::text then (x #>> '{link,units_per}')::numeric else (select (s ->> 'pack_qty')::numeric from jsonb_array_elements(case when jsonb_typeof(x -> 'suggest') = 'array' then x -> 'suggest' else '[]' end) s where s ->> 'item_id' = m.part::text) end, 0), 1),
    coalesce((select i.default_location_id from inventory_items i where i.id = m.part), (select s.location_id from inventory_stock s where s.item_id = m.part and s.status = 'available' order by s.qty desc, s.id limit 1))
  from jsonb_array_elements(inventory_order_lines(p_request, true)) x join (select i.id, (row_number() over (order by i.position, i.id::text))::int as n from request_items i where i.request_id = p_request) k on k.id = (x ->> 'line_id')::uuid
    cross join lateral (select btrim(regexp_replace(lower(coalesce(x ->> 'item_name', '')), '[^a-z0-9]+', ' ', 'g')) as plain) q
    cross join lateral (select coalesce((x #>> '{link,item_id}')::uuid, case when jsonb_typeof(x -> 'suggest') = 'array' and jsonb_array_length(x -> 'suggest') = 1 then (x #>> '{suggest,0,item_id}')::uuid end,
      (select (array_agg(i.id))[1] from inventory_items i where q.plain <> '' and i.status <> 'archived' and btrim(regexp_replace(lower(i.name), '[^a-z0-9]+', ' ', 'g')) = q.plain having count(*) = 1)) as part) m;
$$;
create or replace function public.aix_inventory_arrival(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid;
begin
  perform ai_team_only();
  perform ai_need_inv();
  if ai_off('orders') then raise exception 'The team left Orders out for AIs.'; end if;
  v := ai_order(a ->> 'order');
  return jsonb_build_object('order', (select request_number from requests where id = v), 'status', (select status from requests where id = v), 'lines', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('line', x.n, 'item', x.line ->> 'item_name', 'to_come', x.line -> 'outstanding', 'part', i.name, 'sku', i.sku, 'pack_of', nullif(x.per, 1), 'goes_in', l.name, 'uses_lots', nullif(i.track_lots, false),
      'ask', case when i.id is null then 'Not in the inventory yet: is it a new part (and in which place), one we have, or not to keep track of?' when l.id is null then 'In which place does it go?' end)) order by x.n), '[]') from ai_arrival(v) x left join inventory_items i on i.id = x.part left join inventory_locations l on l.id = x.place));
end;
$$;
create or replace function public.aix_inventory_receive_order(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v uuid; x record; s jsonb; i inventory_items; v_part uuid; v_place uuid; v_new boolean; v_skip boolean; n numeric; v_said jsonb := '[]'; v_done int := 0; v_bad text;
begin
  perform ai_team_only();
  perform ai_need_inv();
  if ai_off('orders') then raise exception 'The team left Orders out for AIs.'; end if;
  v := ai_order(a ->> 'order');
  if a ? 'lines' then
    select string_agg(y ->> 'line', ', ') into v_bad from jsonb_array_elements(a -> 'lines') y where not exists (select 1 from ai_arrival(v) z where z.n = (y ->> 'line')::int);
    if v_bad is not null then raise exception 'Nothing is still to come on line %. Look at inventory_arrival.', v_bad; end if;
    if (select count(distinct y ->> 'line') from jsonb_array_elements(a -> 'lines') y) <> jsonb_array_length(a -> 'lines') then raise exception 'Send each line once.'; end if;
  end if;
  for x in select * from ai_arrival(v) z order by z.n loop
    s := case when a ? 'lines' then (select y from jsonb_array_elements(a -> 'lines') y where (y ->> 'line')::int = x.n) else '{}' end;
    continue when s is null;
    v_new := coalesce(s -> 'new_part' = 'true', false); v_skip := coalesce(s -> 'not_kept' = 'true', false);
    n := coalesce((s ->> 'quantity')::numeric, (x.line ->> 'outstanding')::numeric);
    v_part := case when v_new or v_skip then null when s ? 'part' then ai_part(s ->> 'part') else x.part end;
    if v_part is null and not v_new and not v_skip then raise exception 'Line % (%) isn''t in the inventory yet, so nothing was added. Ask whether it is a new part ("new_part", with "place"), one we have ("part"), or not kept ("not_kept").', x.n, x.line ->> 'item_name'; end if;
    if v_skip then
      perform inventory_receive_order(gen_random_uuid(), jsonb_build_object('line_id', x.line -> 'line_id', 'qty', n, 'destination', 'non_inventory'));
      v_said := v_said || to_jsonb((x.line ->> 'item_name') || ': arrived, not kept track of');
    else
      select * into i from inventory_items where id = v_part;
      v_place := case when s ? 'place' then ai_place(s ->> 'place') when v_new and a ? 'place' then ai_place(a ->> 'place') when v_new then null when v_part = x.part then x.place else (select coalesce(i.default_location_id, (select k.location_id from inventory_stock k where k.item_id = v_part and k.status = 'available' order by k.qty desc, k.id limit 1))) end;
      v_place := coalesce(v_place, case when a ? 'place' then ai_place(a ->> 'place') end);
      if v_place is null then raise exception 'Say in which "place" line % (%) goes. Nothing was added.', x.n, x.line ->> 'item_name'; end if;
      if v_new then
        v_part := inventory_save_item(null, jsonb_strip_nulls(jsonb_build_object('name', x.line -> 'item_name', 'unit', coalesce(s ->> 'unit', 'ea'), 'decimals', 2, 'hazardous', coalesce(s -> 'chemical' = 'true', false), 'track_lots', coalesce(s -> 'chemical' = 'true', false) and coalesce(s ->> 'expires', '') <> '', 'default_location_id', v_place, 'unit_cost', x.line -> 'unit_price',
          'supplier', case when coalesce(x.line ->> 'vendor', '') <> '' then jsonb_strip_nulls(jsonb_build_object('supplier', x.line -> 'vendor', 'supplier_pn', x.line -> 'part_number', 'url', case when x.line ->> 'product_link' ~ '^https?://\S+$' then x.line -> 'product_link' end, 'last_price', x.line -> 'unit_price')) end)));
        select * into i from inventory_items where id = v_part;
      end if;
      if i.track_lots and not s ? 'expires' and not s ? 'lot' then raise exception '% is kept by lot. Say on line % when it "expires" (empty if it doesn''t say). Nothing was added.', i.name, x.n; end if;
      if x.line #>> '{link,item_id}' is distinct from v_part::text or s ? 'pack_of' then
        perform inventory_link_order_line((x.line ->> 'line_id')::uuid, v_part, coalesce((s ->> 'pack_of')::numeric, case when v_part = x.part then x.per else (select z.pack_qty from inventory_supplier_parts z where z.item_id = v_part and z.supplier_pn <> '' and lower(btrim(z.supplier_pn)) = lower(btrim(x.line ->> 'part_number')) limit 1) end, 1));
      end if;
      perform inventory_receive_order(gen_random_uuid(), jsonb_build_object('line_id', x.line -> 'line_id', 'qty', n, 'destination', 'stock', 'location_id', v_place)
        || case when i.track_lots and s ? 'lot' then jsonb_build_object('lot_id', ai_lot(v_part, s ->> 'lot')) when i.track_lots then jsonb_build_object('lot', jsonb_build_object('lot_code', 'In ' || os_day(now()) || coalesce(', exp ' || nullif(s ->> 'expires', ''), ''), 'expires_on', coalesce(s ->> 'expires', ''))) else '{}' end);
      v_said := v_said || to_jsonb(ai_n(n) || ' × ' || i.name || ' in ' || (select name from inventory_locations where id = v_place));
    end if;
    v_done := v_done + 1;
  end loop;
  if v_done = 0 then
    if a ? 'lines' then raise exception 'Say which lines arrived.'; end if;
    perform inventory_finish_order(v);
  end if;
  return jsonb_build_object('done', (select request_number || ' is in the inventory' || case when status = 'Received' then '. The order is Received.' else '. Some of it is still to come.' end from requests where id = v), 'added', v_said, 'undo', 'Each line by itself, with inventory_undo and its id from inventory_activity.');
end;
$$;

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
    v_num := save_request_once(md5(auth.uid() || ' ai restock ' || os_day(now()) || v_items::text)::uuid, jsonb_build_object('requester', (select full_name from profiles where id = auth.uid()), 'data', '{}'::jsonb,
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

-- ---- Inventory: the catalog -------------------------------------------------------------------------------------------------------------

create or replace function public.aix_inventory_save_part(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare i inventory_items; f jsonb; x jsonb; v_id uuid;
begin
  perform ai_team_only();
  perform ai_need_inv();
  f := jsonb_strip_nulls(jsonb_build_object('name', a -> 'name', 'sku', a -> 'sku', 'description', a -> 'description', 'category_id', case when a ->> 'category' = '' then '""'::jsonb when a ? 'category' then to_jsonb(ai_category(a ->> 'category')) end, 'manufacturer', a -> 'manufacturer', 'mpn', a -> 'part_number', 'unit', a -> 'unit', 'status', case when a -> 'removed' = 'true' then '"archived"'::jsonb when a -> 'removed' = 'false' then '"active"'::jsonb when a ? 'discontinued' then case when a -> 'discontinued' = 'true' then '"discontinued"'::jsonb else '"active"'::jsonb end end,
    'default_location_id', case when a ->> 'place' = '' then '""'::jsonb when a ? 'place' then to_jsonb(ai_place(a ->> 'place')) end, 'reorder_point', case when a -> 'no_low_level' = 'true' then '""'::jsonb else a -> 'low_at' end, 'reorder_qty', a -> 'order_quantity', 'unit_cost', a -> 'unit_cost', 'track_lots', a -> 'uses_lots', 'hazardous', a -> 'hazardous', 'hazard_classes', a -> 'hazards', 'sds_url', a -> 'safety_sheet', 'storage_notes', a -> 'storage', 'notes', a -> 'notes', 'specs', a -> 'specs'));
  if not a ? 'part' then
    if btrim(coalesce(a ->> 'name', '')) = '' then raise exception 'Give the part a "name", or say which "part" to change.'; end if;
    -- a likely double is refused in the database's own words; only the person can say on the website that it's another one
    v_id := inventory_save_item(null, f || case when a ? 'supplier' then jsonb_build_object('supplier', jsonb_strip_nulls(jsonb_build_object('supplier', a -> 'supplier', 'supplier_pn', a -> 'supplier_part_number', 'url', a -> 'supplier_link', 'last_price', a -> 'unit_cost'))) else '{}' end);
    return jsonb_build_object('done', (a ->> 'name') || ' was added to the catalog. There is no stock of it yet.', 'sku', (select sku from inventory_items where id = v_id), 'id', v_id);
  end if;
  if a ? 'supplier' or a ? 'supplier_part_number' or a ? 'supplier_link' then raise exception 'Suppliers of a part that is there are changed with inventory_save_supplier.'; end if;
  v_id := ai_part(a ->> 'part');
  perform ai_hold('part', v_id);
  select * into i from inventory_items where id = v_id;
  x := ai_changed(to_jsonb(i), a ->> 'version', case when f ->> 'reorder_point' = '' then f || '{"reorder_point": null}' else f end || case when f ->> 'category_id' = '' then '{"category_id": null}' else '{}' end::jsonb || case when f ->> 'default_location_id' = '' then '{"default_location_id": null}' else '{}' end::jsonb, 'The part ' || i.name);
  perform inventory_save_item(v_id, x -> 'save');
  return jsonb_build_object('done', i.name || case when a -> 'removed' = 'true' then ' was taken out of the catalog. "removed": false brings it back.' else ' was changed.' end, 'was', x -> 'was');
end;
$$;
create or replace function public.aix_inventory_save_supplier(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_part uuid; z inventory_supplier_parts; x jsonb; f jsonb := jsonb_strip_nulls(jsonb_build_object('supplier', a -> 'supplier', 'supplier_pn', a -> 'part_number', 'url', a -> 'link', 'pack_qty', a -> 'pack', 'last_price', a -> 'price', 'preferred', a -> 'preferred', 'notes', a -> 'notes'));
begin
  perform ai_team_only();
  perform ai_need_inv();
  if not a ? 'id' then
    if not a ? 'part' or not a ? 'supplier' then raise exception 'Say which "part" and which "supplier".'; end if;
    v_part := ai_part(a ->> 'part');
    if a -> 'preferred' = 'true' and not has_permission('inventory.manage') and exists (select 1 from inventory_supplier_parts where item_id = v_part and preferred) then raise exception 'Only an inventory manager changes which supplier is preferred.'; end if;
    return jsonb_build_object('done', (a ->> 'supplier') || ' was added as a supplier.', 'id', inventory_save_supplier_part(null, v_part, f));
  end if;
  select * into z from inventory_supplier_parts where id = (a ->> 'id')::uuid;
  if z.id is null then raise exception 'That supplier isn''t there any more.'; end if;
  x := ai_changed(to_jsonb(z), a ->> 'version', f, 'The supplier ' || z.supplier);
  perform inventory_save_supplier_part(z.id, z.item_id, x -> 'save');
  return jsonb_build_object('done', z.supplier || ' was changed.', 'was', x -> 'was');
end;
$$;
create or replace function public.ai_lot_fields(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select jsonb_strip_nulls(jsonb_build_object('lot_code', a -> 'name', 'container', a -> 'container', 'expires_on', a -> 'expires', 'retest_on', a -> 'retest_on', 'opened_on', a -> 'opened_on', 'condition', a -> 'condition', 'notes', a -> 'notes')) $$;
create or replace function public.aix_inventory_save_lot(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare l inventory_lots; f jsonb := ai_lot_fields(a); v_was text;
begin
  perform ai_team_only();
  perform ai_need_inv();
  select * into l from inventory_lots where id = (a ->> 'id')::uuid;
  if l.id is null then raise exception 'There is no lot with that id. Look at the part with inventory_part.'; end if;
  if f = '{}' then raise exception 'Say what to change.'; end if;
  v_was := ai_lot_problem(l.id);
  perform inventory_save_lot(l.id, f);
  if v_was is not null and ai_lot_problem(l.id) is null then raise exception 'That would make a lot usable again that %. Somebody has to have checked it: prepare it with inventory_lot_ok.', v_was; end if;
  return jsonb_build_object('done', 'The lot was changed.', 'was', (select jsonb_object_agg(k, to_jsonb(l) -> k) from jsonb_object_keys(f) k), 'cannot_be_used', ai_lot_problem(l.id));
end;
$$;
create or replace function public.aix_inventory_save_place(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare l inventory_locations; f jsonb; x jsonb; v_id uuid;
begin
  perform ai_team_only();
  perform ai_need_inv();
  f := jsonb_strip_nulls(jsonb_build_object('code', a -> 'code', 'name', a -> 'name', 'parent_id', case when a ->> 'inside' = '' then '""'::jsonb when a ? 'inside' then to_jsonb(ai_place(a ->> 'inside')) end, 'kind', a -> 'kind', 'description', a -> 'description', 'restrictions', a -> 'restrictions'));
  if not a ? 'place' then
    if btrim(coalesce(a ->> 'name', '')) = '' then raise exception 'Give the place a "name", or say which "place" to change.'; end if;
    if exists (select 1 from inventory_locations where archived_at is null and lower(btrim(name)) = lower(btrim(a ->> 'name'))) then raise exception 'There is a place called "%" already.', a ->> 'name'; end if;
    v_id := inventory_save_location(null, case when a ? 'code' then '{}' else jsonb_build_object('code', btrim(left(replace(upper(btrim(regexp_replace(lower(a ->> 'name'), '[^a-z0-9]+', ' ', 'g'))), ' ', '-'), 24), '-')) end || f);
    return jsonb_build_object('done', (a ->> 'name') || ' was added.', 'code', (select code from inventory_locations where id = v_id));
  end if;
  v_id := ai_place(a ->> 'place');
  select * into l from inventory_locations where id = v_id;
  if a ? 'removed' then
    if f <> '{}' then raise exception 'Send "removed" by itself.'; end if;
    perform inventory_archive_location(v_id, (a ->> 'removed')::boolean);
    return jsonb_build_object('done', l.name || case when (a ->> 'removed')::boolean then ' was taken off the list. "removed": false brings it back.' else ' is back.' end);
  end if;
  x := ai_changed(to_jsonb(l), a ->> 'version', case when f ->> 'parent_id' = '' then f || '{"parent_id": null}' else f end, 'The place ' || l.name);
  perform inventory_save_location(v_id, x -> 'save');
  return jsonb_build_object('done', l.name || ' was changed.', 'was', x -> 'was');
end;
$$;
create or replace function public.aix_inventory_save_category(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare c inventory_categories; v_under uuid := case when coalesce(a ->> 'under', '') <> '' then ai_category(a ->> 'under') end;
begin
  perform ai_team_only();
  perform ai_need_inv();
  if not a ? 'category' then
    if not a ? 'name' then raise exception 'Give the category a "name", or say which "category" to change.'; end if;
    perform inventory_save_category(null, a ->> 'name', v_under);
    return jsonb_build_object('done', (a ->> 'name') || ' was added.');
  end if;
  select * into c from inventory_categories where id = ai_category(a ->> 'category');
  if a ? 'removed' then
    if a ? 'name' or a ? 'under' then raise exception 'Send "removed" by itself.'; end if;
    perform inventory_archive_category(c.id, (a ->> 'removed')::boolean);
    return jsonb_build_object('done', c.name || case when (a ->> 'removed')::boolean then ' was taken off the list.' else ' is back.' end, 'id', c.id);
  end if;
  perform inventory_save_category(c.id, coalesce(a ->> 'name', c.name), case when a ? 'under' then v_under else c.parent_id end);
  return jsonb_build_object('done', c.name || ' was changed.', 'was', jsonb_build_object('name', c.name, 'under', (select name from inventory_categories where id = c.parent_id)));
end;
$$;
create or replace function public.aix_inventory_add_link(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp as $$ begin perform ai_team_only(); return ai_add_link('part', ai_part(a ->> 'part'), a); end; $$;

-- ---- Inventory: counts --------------------------------------------------------------------------------------------------------------------

create or replace function public.ai_count(p text)
returns uuid language sql stable set search_path = public, pg_temp
as $$ select ai_one((select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name)), '[]') from inventory_counts c where c.status in ('open', 'review') or c.id::text = lower(btrim(p))), p, 'count') $$;
create or replace function public.aix_inventory_counts(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare c inventory_counts; v_hide boolean;
begin
  perform ai_team_only();
  perform ai_need_inv();
  if not a ? 'count' then
    return ai_list('counts', (select jsonb_agg(ai_lean(to_jsonb(r))) from (select x.id, x.name, case x.status when 'review' then 'counted, to be applied' when 'closed' then 'applied' else x.status end as status, x.started_by_name as by, os_day(x.started_at) as started, (select count(*) from inventory_count_lines l where l.count_id = x.id) as lines, (select count(*) from inventory_count_lines l where l.count_id = x.id and l.counted is not null) as counted,
        nullif(x.status = 'review' and x.needs_approval, false) as needs_a_manager, count(*) over () as "of" from inventory_counts x where a -> 'finished' = 'true' or x.status in ('open', 'review') order by x.started_at desc limit 50) r), a) || jsonb_build_object('parts_due_for_a_count', (select count(*) from ai_parts() p where p.count_due));
  end if;
  select * into c from inventory_counts where id = ai_count(a ->> 'count');
  v_hide := c.blind and c.status = 'open';
  return jsonb_build_object('id', c.id, 'name', c.name, 'status', c.status) || case when v_hide then '{"blind": "What the site expects is hidden until the count is submitted."}'::jsonb else '{}' end
    || ai_list('lines', (select jsonb_agg(ai_lean(to_jsonb(r))) from (select l.id, i.name as part, i.sku, p.name as place, case when o.id is not null then ai_lot_name(o) end as lot, case when not v_hide then coalesce(l.system_qty, l.expected) end as expected, l.counted, case when not v_hide and l.counted is not null then l.counted - l.system_qty end as difference, nullif(l.recount, false) as count_again, l.counted_by_name as by, l.note, count(*) over () as "of"
      from inventory_count_lines l join inventory_items i on i.id = l.item_id join inventory_locations p on p.id = l.location_id left join inventory_lots o on o.id = l.lot_id
      where l.count_id = c.id and (a -> 'to_count' is distinct from 'true' or l.counted is null) and (a -> 'different' is distinct from 'true' or (not v_hide and l.counted <> l.system_qty)) order by p.name, i.name offset greatest(coalesce((a ->> 'skip')::int, 0), 0) limit 50) r), a);
end;
$$;
create or replace function public.aix_inventory_count_start(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v uuid;
begin
  perform ai_team_only();
  perform ai_need_inv();
  v := inventory_count_start(jsonb_strip_nulls(jsonb_build_object('name', a -> 'name', 'location_ids', case when a ? 'place' then jsonb_build_array(ai_place(a ->> 'place')) end, 'category_id', case when a ? 'category' then ai_category(a ->> 'category') end, 'item_ids', case when a ? 'parts' then (select jsonb_agg(ai_part(x)) from jsonb_array_elements_text(a -> 'parts') x) end, 'due_only', a -> 'due')));
  return jsonb_build_object('done', 'The count is started, with ' || (select count(*) from inventory_count_lines where count_id = v) || ' lines.', 'id', v, 'next', 'Read its lines with inventory_counts. Send only numbers that the person counted.');
end;
$$;
create or replace function public.aix_inventory_count(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v uuid; x jsonb; v_line uuid; v_part uuid; v_lines uuid[] := '{}'; r jsonb; n int := 0;
begin
  perform ai_team_only();
  perform ai_need_inv();
  v := ai_count(a ->> 'count');
  for x in select * from jsonb_array_elements(coalesce(a -> 'lines', '[]')) loop
    if x ? 'line' then
      select id into v_line from inventory_count_lines where id = (x ->> 'line')::uuid and count_id = v;
      if v_line is null then raise exception 'That line isn''t in this count.'; end if;
    else
      if not x ? 'part' or not x ? 'place' then raise exception 'For something that isn''t on the list send its "part" and "place".'; end if;
      v_part := ai_part(x ->> 'part');
      v_line := inventory_count_add_line(v, jsonb_strip_nulls(jsonb_build_object('item_id', v_part, 'location_id', ai_place(x ->> 'place'), 'lot_id', ai_lot(v_part, x ->> 'lot'))));
    end if;
    if x -> 'again' = 'true' then perform inventory_count_recount(v_line); end if;
    if x ? 'counted' then perform inventory_count_record(v_line, (x ->> 'counted')::numeric, x ->> 'note');
    elsif x -> 'again' is distinct from 'true' then raise exception 'Say how many were "counted".'; end if;
    n := n + 1;
  end loop;
  if a -> 'submit' = 'true' then
    r := inventory_count_submit(v);
    return jsonb_build_object('done', 'The count is submitted. Nothing in the inventory changed yet.', 'differences', (select count(*) from inventory_count_lines where count_id = v and counted <> system_qty), 'next', case when r -> 'needs_approval' = 'true' then 'An inventory manager applies it: some differences are large.' else 'inventory_count_apply prepares changing the stock.' end);
  end if;
  if n = 0 then raise exception 'Send the "lines" that were counted, or "submit".'; end if;
  return jsonb_build_object('done', n || case when n = 1 then ' line' else ' lines' end || ' saved.', 'still_to_count', (select count(*) from inventory_count_lines where count_id = v and counted is null));
end;
$$;
create or replace function public.ai_count_card(p uuid, a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select jsonb_build_object('name', c.name, 'link', 'inventory/#/inventory/counts/' || c.id, 'record', jsonb_build_object('table', 'inventory_counts', 'id', c.id), 'print', ai_version(to_jsonb(c)) || coalesce((select ai_version(jsonb_agg(jsonb_build_array(l.id, l.counted, l.system_qty) order by l.id)) from inventory_count_lines l where l.count_id = c.id), ''), 'fields', a || jsonb_build_object('count', c.id)) from inventory_counts c where c.id = p $$;
create or replace function public.aix_inventory_count_apply_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid := ai_count(a ->> 'count'); v_items jsonb; v_now text;
begin
  perform ai_team_only();
  if (select status from inventory_counts where id = v) <> 'review' then raise exception 'Submit the count before applying it.'; end if;
  -- the difference that was found is added to what is there now: something may have been taken since
  select jsonb_agg(z.t order by z.worth desc, z.name), string_agg(z.id || ':' || z.there, ',' order by z.id) into v_items, v_now from (
    select l.id, i.name, abs(l.counted - l.system_qty) * coalesce(i.unit_cost, 0) as worth, n.there,
      i.name || ', ' || p.name || coalesce(' (lot ' || ai_lot_name(o) || ')', '') || ': ' || ai_n(n.there) || ' now → ' || ai_n(n.there + l.counted - l.system_qty) || case when n.there <> l.system_qty then ' (counted ' || ai_n(l.counted) || ' when the site said ' || ai_n(l.system_qty) || '; it changed since)' else '' end as t
    from inventory_count_lines l join inventory_items i on i.id = l.item_id join inventory_locations p on p.id = l.location_id left join inventory_lots o on o.id = l.lot_id
      cross join lateral (select coalesce(sum(y.qty), 0) as there from inventory_stock y where y.item_id = l.item_id and y.location_id = l.location_id and y.lot_id is not distinct from l.lot_id and y.status = 'available') n
    where l.count_id = v and l.counted <> l.system_qty) z;
  return (select c || jsonb_build_object('title', 'Change the stock to what was counted?', 'yes', 'Change it', 'rows', jsonb_build_array(jsonb_build_array('Parts that change', coalesce(jsonb_array_length(v_items), 0))), 'items', v_items, 'print', (c ->> 'print') || md5(coalesce(v_now, ''))) from ai_count_card(v, a) c);
end;
$$;
create or replace function public.aix_inventory_count_apply(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp as $$ begin perform ai_team_only(); perform inventory_count_reconcile(gen_random_uuid(), (a ->> 'count')::uuid); return '{}'; end; $$;
create or replace function public.aix_inventory_count_cancel_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$ begin perform ai_team_only(); return (select ai_count_card(v.id, a) || jsonb_build_object('title', 'Cancel this count?', 'yes', 'Cancel the count', 'before', (select count(*) from inventory_count_lines l where l.count_id = v.id and l.counted is not null) || ' lines counted', 'after', 'Cancelled', 'warning', 'What was counted isn''t used. The stock stays as it is.') from (select ai_count(a ->> 'count') as id) v); end; $$;
create or replace function public.aix_inventory_count_cancel(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp as $$ begin perform ai_team_only(); perform inventory_count_cancel((a ->> 'count')::uuid); return '{}'; end; $$;

-- ---- Inventory: the person confirms ---------------------------------------------------------------------------------------------------------

create or replace function public.aix_inventory_release_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_part uuid; w jsonb; n numeric; i inventory_items;
begin
  perform ai_team_only();
  perform ai_need_inv();
  v_part := ai_part(a ->> 'part');
  select * into i from inventory_items where id = v_part;
  w := ai_from_where(v_part, a, null, 'quarantine');
  n := coalesce((a ->> 'quantity')::numeric, (w ->> 'there')::numeric);
  return jsonb_build_object('title', 'Can these be used again?', 'yes', 'Yes, release them', 'name', ai_n(n) || ' × ' || i.name, 'link', 'inventory/#/inventory/items/' || v_part, 'before', 'Set aside', 'after', 'Anybody can take them', 'rows', jsonb_build_array(jsonb_build_array('Place', (select name from inventory_locations where id = (w ->> 'place')::uuid)), jsonb_build_array('Lot', (select ai_lot_name(l) from inventory_lots l where l.id = (w ->> 'lot')::uuid)),
      jsonb_build_array('Why set aside', (select m.reason from inventory_movements m where m.item_id = v_part and m.kind = 'quarantine' and m.status = 'quarantine' and m.qty > 0 order by m.id desc limit 1))),
    'warning', 'Say yes only if somebody looked at them.', 'record', jsonb_build_object('table', 'inventory_items', 'id', v_part), 'print', ai_n((w ->> 'there')::numeric), 'fields', a || jsonb_build_object('part', v_part, 'place', w -> 'place', 'quantity', n) || case when w ->> 'lot' is not null then jsonb_build_object('lot', w -> 'lot') else '{}' end);
end;
$$;
create or replace function public.aix_inventory_release(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform inventory_quarantine(gen_random_uuid(), jsonb_strip_nulls(jsonb_build_object('item_id', a -> 'part', 'location_id', a -> 'place', 'lot_id', a -> 'lot', 'qty', a -> 'quantity', 'release', true, 'reason', coalesce(a ->> 'note', 'Checked')))); return '{}'; end; $$;
create or replace function public.aix_inventory_lot_ok_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare l inventory_lots; f jsonb := ai_lot_fields(a);
begin
  perform ai_team_only();
  perform ai_need_inv();
  select * into l from inventory_lots where id = (a ->> 'id')::uuid;
  if l.id is null then raise exception 'There is no lot with that id.'; end if;
  if f = '{}' then raise exception 'Say what to change.'; end if;
  return jsonb_build_object('title', 'Can this lot be used again?', 'yes', 'Yes, change it', 'name', (select name from inventory_items where id = l.item_id) || ', lot ' || ai_lot_name(l), 'link', 'inventory/#/inventory/items/' || l.item_id, 'before', coalesce(ai_lot_problem(l.id), 'It can be used now'),
    'rows', (select jsonb_agg(jsonb_build_array(z.what, z.said) order by k, z.n) from jsonb_each_text(f) y(k, v) cross join lateral (select case k when 'lot_code' then 'Name' when 'expires_on' then 'Expires' when 'retest_on' then 'Test again on' when 'opened_on' then 'Opened on' else initcap(k) end as c) q
      cross join lateral (values (1, q.c || ' now', coalesce(nullif(to_jsonb(l) ->> k, ''), 'none')), (2, q.c || ' after', coalesce(nullif(v, ''), 'none'))) z(n, what, said)), 'warning', 'Say yes only if somebody checked it.', 'record', jsonb_build_object('table', 'inventory_lots', 'id', l.id), 'print', ai_version(to_jsonb(l)));
end;
$$;
create or replace function public.aix_inventory_lot_ok(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp as $$ begin perform ai_team_only(); perform inventory_save_lot((a ->> 'id')::uuid, ai_lot_fields(a)); return '{}'; end; $$;
create or replace function public.aix_inventory_remove_supplier_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select jsonb_build_object('title', 'Remove this supplier?', 'yes', 'Remove it', 'name', z.supplier || ', for ' || i.name, 'link', 'inventory/#/inventory/items/' || i.id, 'before', concat_ws(', ', nullif(z.supplier_pn, ''), ai_money(z.last_price)), 'after', 'Gone', 'warning', 'It can''t be put back.', 'record', jsonb_build_object('table', 'inventory_supplier_parts', 'id', z.id), 'print', ai_version(to_jsonb(z)))
  from inventory_supplier_parts z join inventory_items i on i.id = z.item_id where z.id = (a ->> 'id')::uuid
  );
end;
$$;
create or replace function public.aix_inventory_remove_supplier(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp as $$ begin perform ai_team_only(); perform inventory_delete_supplier_part((a ->> 'id')::uuid); return '{}'; end; $$;
create or replace function public.aix_inventory_remove_link_shows(a jsonb) returns jsonb language plpgsql stable set search_path = public, pg_temp as $$ begin perform ai_team_only(); return (select ai_link_off_shows('part', a)); end; $$;
create or replace function public.aix_inventory_remove_link(a jsonb) returns jsonb language plpgsql set search_path = public, pg_temp as $$ begin perform ai_team_only(); return ai_link_off(a, 'inventory/#/inventory/items'); end; $$;

create or replace function public.ai_inventory_changed(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := inventory_overview() -> 'settings';
begin
  v := jsonb_set(v, '{countDays}', coalesce(v -> 'countDays', '{}') || jsonb_strip_nulls(jsonb_build_object('A', a -> 'days_class_a', 'B', a -> 'days_class_b', 'C', a -> 'days_class_c')));
  return v || jsonb_strip_nulls(jsonb_build_object('approvalValue', a -> 'manager_from_dollars', 'approvalPct', a -> 'manager_from_percent', 'expiryWarnDays', a -> 'warn_days_before_expiry', 'blindCounts', a -> 'blind_counts'));
end;
$$;
create or replace function public.ai_inventory_said(v jsonb)
returns text language sql immutable set search_path = public, pg_temp
as $$ select 'Count every ' || concat_ws(' / ', v #>> '{countDays,A}', v #>> '{countDays,B}', v #>> '{countDays,C}') || ' days (class A / B / C). A manager applies differences from $' || coalesce(v ->> 'approvalValue', '?') || ' or ' || coalesce(v ->> 'approvalPct', '?') || '%. Warn ' || coalesce(v ->> 'expiryWarnDays', '?') || ' days before expiry. Blind counts ' || case when v -> 'blindCounts' = 'true' then 'on' else 'off' end || '.' $$;
create or replace function public.aix_inventory_settings_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := ai_inventory_changed(a - 'classes'); v_classes jsonb := (select jsonb_agg(jsonb_build_object('part', ai_part(x ->> 'part'), 'class', x -> 'class')) from jsonb_array_elements(a -> 'classes') x); w jsonb := inventory_overview() -> 'settings'; v_ids uuid[] := array(select ai_part(x ->> 'part') from jsonb_array_elements(coalesce(a -> 'classes', '[]')) x);
begin
  perform ai_team_only();
  if v = w and v_ids = '{}' then raise exception 'It is already like that, so there is nothing to change.'; end if;
  return jsonb_build_object('title', 'Change how the inventory is counted?', 'yes', 'Change it', 'name', 'Settings of Inventory', 'link', 'inventory/#/inventory', 'before', ai_inventory_said(w), 'after', case when v = w then 'The same settings' else ai_inventory_said(v) end,
    'items', (select jsonb_agg(i.name || ': class ' || ai_was(i.count_class, x ->> 'class')) from jsonb_array_elements(v_classes) x join inventory_items i on i.id = (x ->> 'part')::uuid), 'fields', a || case when v_classes is not null then jsonb_build_object('classes', v_classes) else '{}' end, 'print', ai_version(w) || coalesce((select ai_version(jsonb_agg(i.count_class order by i.id)) from inventory_items i where i.id = any(v_ids)), ''));
end;
$$;
create or replace function public.aix_inventory_settings(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  if a - 'classes' <> '{}' then perform inventory_save_settings(ai_inventory_changed(a - 'classes')); end if;
  if a ? 'classes' then perform inventory_set_count_classes((select jsonb_object_agg(ai_part(x ->> 'part'), x -> 'class') from jsonb_array_elements(a -> 'classes') x)); end if;
  return '{}';
end;
$$;

-- ---- The register ----------------------------------------------------------------------------------------------------------

do $$
declare f text;
begin
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any(array['ai_off', 'ai_fin', 'ai_only', 'ai_cents', 'ai_season_of', 'ai_days_ok', 'ai_season', 'ai_hold', 'ai_one', 'ai_files', 'ai_add_link', 'ai_ledger_steps_of', 'ai_ledger_steps', 'ai_ledger_step', 'ai_budget_names', 'ai_budget_name', 'ai_order_now', 'ai_order_same', 'ai_order_called', 'ai_order_total', 'ai_order_who', 'ai_order_more', 'ai_part_usable', 'ai_budget_over', 'ai_items_merged', 'ai_order_form', 'ai_order_lines', 'ai_treasurer_line', 'ai_season_open', 'ai_bought', 'ai_trip_open', 'ai_order_card', 'ai_orders_many', 'ai_item_line', 'ai_no_uploads', 'ai_link_off_shows', 'ai_link_off', 'ai_season_budgets', 'ai_ledger', 'ai_came_back', 'ai_need_fin', 'ai_budget_under', 'ai_purchase', 'ai_sponsor_money', 'ai_sources', 'ai_source', 'ai_money_in', 'ai_months', 'ai_trip', 'ai_trip_owed', 'ai_purchase_fields', 'ai_refunds_of', 'ai_refund_fits', 'ai_change_purchases', 'ai_gift', 'ai_source_kinds', 'ai_purchase_card', 'ai_refund_for', 'ai_fund_card', 'ai_budgets', 'ai_budget_card', 'ai_budget_amount', 'ai_budget_org', 'ai_late_fields', 'ai_trip_fields', 'ai_was', 'ai_row', 'ai_trip_kinds', 'ai_trip_paid', 'ai_steps_changed', 'ai_steps_seen', 'ai_stages', 'ai_stage', 'ai_sponsor_key', 'ai_sponsor_group', 'ai_sponsor', 'ai_sponsor_due', 'ai_sponsor_save', 'ai_sponsor_card', 'ai_board_changed', 'ai_lot_problem', 'ai_lot_name', 'ai_need_inv', 'ai_part', 'ai_place', 'ai_lot', 'ai_category', 'ai_places_under', 'ai_n', 'ai_part_runs', 'ai_part_level', 'ai_parts', 'ai_used_by', 'ai_take_from', 'ai_from_where', 'ai_stock_done', 'ai_arrival', 'ai_lot_fields', 'ai_count', 'ai_count_card', 'ai_inventory_changed', 'ai_inventory_said']) loop
    execute 'revoke execute on function ' || f || ' from public, anon';
    execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;

select public.ai_abilities_add($json$[
 {"name":"orders_fields","app":"orders","kind":"read","title":"An order, to change it","description":"Every field and item line of an order as saved, with the \"version\" needed to change it. For the Treasurer also the purchasing step and note.","words":"draft edit items lines","props":{"order":{"type":"string","maxLength":60,"description":"Its number"}},"required":["order"]},
 {"name":"orders_queue","app":"orders","kind":"read","title":"Orders by what they wait for","description":"Orders not finished yet, latest first: late, waiting for this person, theirs, watched, at a purchasing step, or to be paid back. Says who has each one now and how many days late it is.","words":"to buy on the way overdue follow watch reimburse who has it approvals","props":{"mine":{"type":"boolean"},"waiting_for_me":{"type":"boolean"},"late":{"type":"boolean","description":"Past the day it is needed"},"watching":{"type":"boolean"},"to_be_paid_back":{"type":"boolean"},"needed_before":{"type":"string","format":"date"},"priority":{"type":"string","maxLength":60},"step":{"type":"string","maxLength":60,"description":"Like Request sent"},"state":{"type":"string","enum":["Draft","Submitted","Changes Requested","Approved","Ordered","Received","Rejected","Cancelled"]},"season":{"type":"string","maxLength":20,"description":"Like 2026-2027"},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"orders_history","app":"orders","kind":"read","title":"History of an order","description":"Who did what to an order and when, with what changed and the changes to its costs, newest first.","words":"log changes costs","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"limit":{"type":"integer","min":1,"max":50}},"required":["order"]},
 {"name":"orders_already_have","app":"orders","kind":"read","title":"Do we have it already?","description":"For things somebody wants to order: what is on the shelf already, other open orders for the same, and how many days this vendor usually takes. Look before drafting an order.","words":"duplicate stock shelf lead time","props":{"items":{"type":"array","maxItems":20,"items":{"props":{"name":{"type":"string","maxLength":300},"part_number":{"type":"string"},"link":{"type":"string","maxLength":2000},"vendor":{"type":"string"}},"required":["name"]}},"vendor":{"type":"string"},"except":{"type":"string","maxLength":60,"description":"Number of an order to leave out"}},"required":["items"]},
 {"name":"orders_form","app":"orders","kind":"read","title":"What the order form asks","description":"The questions of the order form with their choices: subsystems, priorities, budget lines and the team's own questions.","words":"fields options dropdown","props":{}},
 {"name":"orders_approval","app":"orders","kind":"read","title":"Who approves an order","description":"Who decides about an order and why them. For people who see Finances also what it does to the budget.","words":"over budget approver rule","props":{"order":{"type":"string","maxLength":60,"description":"Its number"}},"required":["order"]},
 {"name":"orders_archive","app":"orders","kind":"read","title":"Orders from old spreadsheets","description":"Orders of earlier years, from before one.solar.","words":"archive past imported history","props":{"q":{"type":"string","maxLength":100,"description":"Words in it"},"season":{"type":"string","maxLength":20},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"orders_deleted","app":"orders","kind":"read","title":"Deleted orders","description":"Orders that were deleted, with who did it and why.","props":{"season":{"type":"string","maxLength":20},"limit":{"type":"integer","min":1,"max":50}},"permissions":["request.order","settings.edit"]},
 {"name":"orders_competition","app":"orders","kind":"read","title":"What I bought at a competition","description":"What this person bought at a competition, what they are owed and which receipts are missing, and the competitions that are open. Only their own.","words":"trip reimburse receipt race travel food","props":{"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"orders_change_draft","app":"orders","kind":"do","title":"Change a draft order","description":"Change this person's own draft, or an order sent back to them: fields, items, shipping. Only what is given changes. It stays a draft.","words":"edit request items","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"version":{"type":"string","description":"From the look-up"},"title":{"type":"string"},"subsystem":{"type":"string","maxLength":120},"budget_line":{"type":"string"},"priority":{"type":"string","maxLength":60},"needed_by":{"type":"string","format":"date"},"reason":{"type":"string","maxLength":20000,"description":"Why it is needed"},"already_paid":{"type":"boolean"},"paid_on":{"type":"string","format":"date"},"shipping":{"type":"number","description":"For the whole order"},"answers":{"type":"object","free":true,"description":"The team's own questions, by question"},"items":{"type":"array","maxItems":50,"items":{"props":{"line":{"type":"integer","description":"Its line number"},"remove":{"type":"boolean"},"name":{"type":"string","maxLength":300},"vendor":{"type":"string"},"part_number":{"type":"string"},"link":{"type":"string","maxLength":2000},"quantity":{"type":"number"},"unit_price":{"type":"number"},"shipping":{"type":"number"},"notes":{"type":"string","maxLength":2000},"answers":{"type":"object","free":true}}},"description":"With a line: change or remove it. Without: add it"}},"required":["order","version"]},
 {"name":"orders_submit","app":"orders","kind":"do","title":"Submit an order","description":"Send this person's own draft in for approval. Whoever decides is told. Only when they asked for it; orders_withdraw takes it back.","words":"send in request approval","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"version":{"type":"string","description":"From the look-up"}},"required":["order","version"]},
 {"name":"orders_withdraw","app":"orders","kind":"do","title":"Take a submitted order back","description":"Take back this person's own order while nobody has decided. It is a draft again.","words":"withdraw unsubmit undo","props":{"order":{"type":"string","maxLength":60,"description":"Its number"}},"required":["order"]},
 {"name":"orders_arrived","app":"orders","kind":"do","title":"An order arrived","description":"Mark an order received (say in \"note\" where it is now), or only some lines of it. \"undo\" takes it back. For whoever asked for it, or the Treasurer.","words":"received delivered here package pick up","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"lines":{"type":"array","maxItems":50,"description":"Line numbers, like \"2\". The whole order if left out"},"on":{"type":"string","format":"date","description":"Today if left out"},"note":{"type":"string","maxLength":500,"description":"Where it is now. Needed for the whole order"},"undo":{"type":"boolean"},"not_in_inventory":{"type":"boolean","description":"For somebody who may add stock: it doesn't belong there"}},"required":["order"]},
 {"name":"orders_fix_wording","app":"orders","kind":"do","title":"Fix the wording of an order","description":"Correct the title, the reason, or names and notes of items after an order was submitted. Not prices or numbers. The old words stay in its History.","words":"typo rename","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"version":{"type":"string","description":"From the look-up"},"title":{"type":"string"},"reason":{"type":"string","maxLength":20000},"items":{"type":"array","maxItems":50,"items":{"props":{"line":{"type":"integer","min":1},"name":{"type":"string","maxLength":300},"notes":{"type":"string","maxLength":2000}},"required":["line"]}}},"required":["order","version"]},
 {"name":"orders_step","app":"orders","kind":"do","title":"Purchasing step or Treasurer note","description":"Set where an approved order is with the department, like Request sent, or the Treasurer's note on it (the whole new text).","words":"department status submitted sent","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"version":{"type":"string","description":"The one under \"treasurer\" in orders_fields"},"step":{"type":"string","maxLength":60},"note":{"type":"string","maxLength":2000}},"required":["order","version"],"permissions":["request.order","finances.edit"]},
 {"name":"orders_budget_line","app":"orders","kind":"do","title":"Budget line of an order","description":"Change which budget category an order counts toward. The old one stays in its History.","words":"category cost center","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"line":{"type":"string"},"note":{"type":"string","maxLength":500,"description":"Why"}},"required":["order","line"],"permissions":["request.order","finances.edit"]},
 {"name":"orders_add_link","app":"orders","kind":"do","title":"Add a link to an order","description":"Add a web address to an order, like a quote. Files are added on its page.","words":"quote attach","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"link":{"type":"string","maxLength":2000,"description":"Starts with https://"},"name":{"type":"string","maxLength":120}},"required":["order","link"]},
 {"name":"orders_bought_add","app":"orders","kind":"do","title":"Add something bought at a competition","description":"Write down what this person bought at a competition. Only on their own words. It counts at once up to the competition's limit, else somebody decides. The receipt's picture they add on the site.","words":"trip expense reimburse spent food gas","props":{"competition":{"type":"string","description":"Its name. Not needed when one is open"},"what":{"type":"string","description":"What it was"},"amount":{"type":"number","min":0.01,"description":"What it cost"},"shop":{"type":"string","maxLength":120},"kind":{"type":"string","description":"One of its kinds, like Food"},"paid_on":{"type":"string","format":"date","description":"Today if left out"},"team_card":{"type":"boolean","description":"Paid with the team card, not their own money"},"another":{"type":"boolean","description":"They really bought the same thing twice"}},"required":["what","amount"]},
 {"name":"orders_bought_change","app":"orders","kind":"prepare","title":"Change something bought at a competition","description":"Prepare correcting what this person bought themself, while it isn't paid back.","words":"trip expense","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"version":{"type":"string","description":"From the look-up"},"what":{"type":"string","description":"What it was"},"amount":{"type":"number","min":0.01,"description":"What it cost"},"shop":{"type":"string","maxLength":120},"kind":{"type":"string","description":"One of its kinds, like Food"},"paid_on":{"type":"string","format":"date","description":"Today if left out"},"team_card":{"type":"boolean","description":"Paid with the team card, not their own money"}},"required":["order","version"]},
 {"name":"orders_bought_remove","app":"orders","kind":"prepare","title":"Take off something bought at a competition","description":"Prepare taking off this person's own purchase, or putting it back.","words":"trip delete undo","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"put_back":{"type":"boolean"}},"required":["order"]},
 {"name":"orders_mark_ordered","app":"orders","kind":"prepare","title":"Mark orders as ordered","description":"Prepare marking one or several approved orders as ordered from one checkout: all of them or none.","words":"bought purchased checkout ticket","props":{"orders":{"type":"array","maxItems":30,"description":"Their numbers"},"on":{"type":"string","format":"date","description":"The day it is confirmed if left out"},"number":{"type":"string","maxLength":120,"description":"Ticket or department number"},"note":{"type":"string","maxLength":1000}},"required":["orders"],"permissions":["request.order"],"instead":"The Treasurer does this."},
 {"name":"orders_change_items","app":"orders","kind":"prepare","title":"Change an approved order","description":"Prepare changing prices, shipping or items after approval, with the reason. Whoever asked for it is told; a higher total may need approval again.","words":"cost price substitute out of stock","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"version":{"type":"string","description":"From the look-up"},"items":{"type":"array","maxItems":50,"items":{"props":{"line":{"type":"integer","description":"Its line number"},"remove":{"type":"boolean"},"name":{"type":"string","maxLength":300},"vendor":{"type":"string"},"part_number":{"type":"string"},"link":{"type":"string","maxLength":2000},"quantity":{"type":"number"},"unit_price":{"type":"number"},"shipping":{"type":"number"},"notes":{"type":"string","maxLength":2000}}},"description":"With a line: change or remove it. Without: add it"},"note":{"type":"string","maxLength":1000,"description":"Why"}},"required":["order","version","items","note"],"permissions":["request.order"],"instead":"The Treasurer does this."},
 {"name":"orders_cancel","app":"orders","kind":"prepare","title":"Cancel an order","description":"Prepare cancelling an approved or ordered order. Whoever asked for it is told why.","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["order","note"],"permissions":["request.order"],"instead":"The Treasurer does this."},
 {"name":"orders_uncancel","app":"orders","kind":"prepare","title":"Put a cancelled order back","description":"Prepare putting a cancelled order back where it was. Its cost counts again.","words":"restore undo cancel","props":{"order":{"type":"string","maxLength":60,"description":"Its number"}},"required":["order"],"permissions":["request.order"],"instead":"The Treasurer does this."},
 {"name":"orders_paid_back","app":"orders","kind":"prepare","title":"Somebody was paid back","description":"Prepare marking what a member paid for an order as paid back, or undoing that. It only writes it down and moves no money. For a whole competition: finances_competition_paid_back.","words":"reimburse reimbursed","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"on":{"type":"string","format":"date","description":"The day it is confirmed if left out"},"undo":{"type":"boolean"}},"required":["order"],"permissions":["finances.edit"]},
 {"name":"orders_owner","app":"orders","kind":"prepare","title":"Change whose order it is","description":"Prepare giving an order to somebody else.","words":"owner transfer requester","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"person":{"type":"string","description":"Full name or email"}},"required":["order","person"],"permissions":["request.review","request.order","settings.edit"]},
 {"name":"orders_delete","app":"orders","kind":"prepare","title":"Delete an order","description":"Prepare deleting this person's own draft, or for the Treasurer any order (with the reason). It is gone for good.","words":"remove draft duplicate purge","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"note":{"type":"string","maxLength":500,"description":"Why"}},"required":["order"]},
 {"name":"orders_remove_link","app":"orders","kind":"prepare","title":"Remove a link from an order","description":"Prepare removing a link. An uploaded file is removed on its page.","props":{"id":{"type":"string","format":"uuid","description":"From get_order"}},"required":["id"]},
 {"name":"orders_delete_import","app":"orders","kind":"prepare","title":"Delete archived orders","description":"Prepare deleting one import of old orders.","props":{"id":{"type":"string","format":"uuid","description":"From orders_archive"}},"required":["id"],"permissions":["seasons.manage"]},
 {"name":"orders_watcher","app":"orders","kind":"do","title":"Let somebody else watch an order","description":"Start or stop messages about an order for somebody else: whoever asked for it, or a lead, may. For oneself: record_watch.","words":"follow notify subscribe","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"person":{"type":"string","description":"Full name or email"},"on":{"type":"boolean"}},"required":["order","person","on"]},
 {"name":"finances_purchases","app":"finances","kind":"read","title":"Purchases in Finances","description":"The Treasurer's list of all purchases of a season, orders and others, newest first, with steps, categories and totals. \"group\": what needs doing (to send, at the department, on the way, owed to people).","words":"ledger spending waiting refunds","props":{"season":{"type":"string","maxLength":20,"description":"Like 2026-2027, or \"all\""},"group":{"type":"string","enum":["to_submit","with_department","on_the_way","owed_to_people","done","cancelled"]},"step":{"type":"string","maxLength":60},"category":{"type":"string","description":"With those under it. \"none\": without one"},"vendor":{"type":"string"},"person":{"type":"string"},"q":{"type":"string","maxLength":100,"description":"Words in it"},"from":{"type":"string","format":"date"},"to":{"type":"string","format":"date"},"cancelled":{"type":"boolean","description":"Cancelled ones too"},"limit":{"type":"integer","min":1,"max":50}},"permissions":["finances.view","finances.edit"],"instead":"Only for people who see Finances."},
 {"name":"finances_purchase","app":"finances","kind":"read","title":"One purchase in Finances","description":"A purchase that isn't an order: everything about it, its files, and how much of it can still come back.","words":"receipt refund ledger","props":{"purchase":{"type":"string","maxLength":300,"description":"Its id or name"}},"required":["purchase"],"permissions":["finances.view","finances.edit"],"instead":"Only for people who see Finances."},
 {"name":"finances_funding","app":"finances","kind":"read","title":"Funding sources","description":"Where the money comes from: expected, received and still to come for each source, with its payments and what sponsors gave. \"late\": past the day it was expected.","words":"income grant payment","props":{"season":{"type":"string","maxLength":20,"description":"Like 2026-2027. This one if left out"},"source":{"type":"string","maxLength":200,"description":"Its name or id"},"late":{"type":"boolean"},"payments":{"type":"boolean","description":"List the payments of every source"},"limit":{"type":"integer","min":1,"max":50}},"permissions":["finances.view","finances.edit"],"instead":"Only for people who see Finances."},
 {"name":"finances_months","app":"finances","kind":"read","title":"Money by month","description":"What came in and went out in each month of a season, and what is still expected.","words":"cash flow balance chart","props":{"season":{"type":"string","maxLength":20,"description":"Like 2026-2027. This one if left out"}},"permissions":["finances.view","finances.edit"],"instead":"Only for people who see Finances."},
 {"name":"finances_season","app":"finances","kind":"read","title":"How a season went","description":"The result of a season: came in, spent, left over, its budgets and notes, and money that came late. Ask twice to compare two seasons.","words":"compare past last year result notes","props":{"season":{"type":"string","maxLength":20,"description":"Like 2026-2027. This one if left out"}},"permissions":["finances.view","finances.edit"],"instead":"Only for people who see Finances."},
 {"name":"finances_budget_moves","app":"finances","kind":"read","title":"Moves between budgets","description":"Which budget was moved where, by whom and why.","words":"transfer history","props":{"season":{"type":"string","maxLength":20,"description":"Like 2026-2027. This one if left out"},"category":{"type":"string"},"limit":{"type":"integer","min":1,"max":50}},"permissions":["finances.view","finances.edit"],"instead":"Only for people who see Finances."},
 {"name":"finances_competitions","app":"finances","kind":"read","title":"Competitions and who is owed","description":"What each competition cost, by kind, and what is owed to each person, with the receipts that are missing.","words":"trip travel reimburse receipts","props":{"competition":{"type":"string","maxLength":200,"description":"Its name or id"},"all":{"type":"boolean","description":"Other seasons too"},"limit":{"type":"integer","min":1,"max":50}},"permissions":["finances.view","finances.edit"],"instead":"Only for people who see Finances."},
 {"name":"finances_settings","app":"finances","kind":"read","title":"Steps and category notes","description":"The purchasing steps and the notes on budget categories, with the \"version\" to change them.","words":"purchasing status","props":{},"permissions":["finances.view","finances.edit"],"instead":"Only for people who see Finances."},
 {"name":"finances_add_purchase","app":"finances","kind":"do","title":"Add a purchase to Finances","description":"Write down something the team bought outside of Orders. For something still to be bought, draft an order instead.","words":"log expense spent","props":{"description":{"type":"string","maxLength":300,"description":"What it was"},"amount":{"type":"number","min":0.01},"vendor":{"type":"string","maxLength":120},"category":{"type":"string","maxLength":80,"description":"A budget category"},"for_whom":{"type":"string","maxLength":120,"description":"A subsystem or division"},"order_number":{"type":"string","maxLength":60},"on":{"type":"string","format":"date"},"notes":{"type":"string","maxLength":2000},"step":{"type":"string","maxLength":60,"description":"Like Request sent"},"another":{"type":"boolean","description":"It really was bought twice"}},"required":["description","amount"],"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_save_source","app":"finances","kind":"do","title":"Add or change a funding source","description":"Add a funding source, or change its name, kind, expected amount, day or notes. Money that came in: finances_money_in.","words":"grant income new","props":{"source":{"type":"string","maxLength":200,"description":"Its name or id"},"version":{"type":"string","description":"From finances_funding. Not for a new one"},"name":{"type":"string","maxLength":200},"kind":{"type":"string","maxLength":80},"expected":{"type":"number","min":0},"expected_on":{"type":"string","format":"date"},"notes":{"type":"string","maxLength":5000}},"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_add_link","app":"finances","kind":"do","title":"Add a link to a purchase","description":"Add a web address to a purchase. Files are added on its page.","words":"receipt attach","props":{"purchase":{"type":"string","maxLength":300,"description":"Its id or name"},"link":{"type":"string","maxLength":2000,"description":"Starts with https://"},"name":{"type":"string","maxLength":120}},"required":["purchase","link"],"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_category_note","app":"finances","kind":"do","title":"Note on a budget category","description":"Write the Treasurer's note on a budget category: the whole new text, or empty to take it off.","props":{"category":{"type":"string"},"note":{"type":"string","maxLength":2000},"version":{"type":"string","description":"From finances_settings"}},"required":["category","note","version"],"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_season_note","app":"finances","kind":"do","title":"Notes of this season","description":"Add a line to the notes of this season, or change the whole text.","props":{"add":{"type":"string","maxLength":5000},"text":{"type":"string","maxLength":20000,"description":"The whole new text"},"version":{"type":"string","description":"\"notes_version\" from finances_season, with \"text\""}},"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_competition_close","app":"finances","kind":"do","title":"Close or reopen a competition","description":"Stop people from adding purchases to a competition, or open it again.","words":"trip","props":{"competition":{"type":"string","maxLength":200,"description":"Its name or id"},"closed":{"type":"boolean"}},"required":["competition","closed"],"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_purchase_done","app":"finances","kind":"prepare","title":"A purchase arrived or was paid","description":"Prepare setting a purchase to a step that counts as spent, like Received or Paid. An order arrives with orders_arrived.","words":"received paid","props":{"purchase":{"type":"string","maxLength":300,"description":"Its id or name"},"step":{"type":"string","maxLength":60},"version":{"type":"string","description":"From the look-up"}},"required":["purchase","step","version"],"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_refund","app":"finances","kind":"prepare","title":"Record a refund","description":"Prepare recording money that came back from a shop for an order or a purchase, all of it or a part.","words":"return money back","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"purchase":{"type":"string","maxLength":300,"description":"Its id or name"},"amount":{"type":"number","min":0.01},"on":{"type":"string","format":"date","description":"The day it is confirmed if left out"},"note":{"type":"string","maxLength":1000}},"required":["amount"],"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_money_in","app":"finances","kind":"prepare","title":"Money came in","description":"Prepare recording a payment that a funding source sent. For a sponsor on the board: sponsors_money_received.","words":"received payment income grant deposit","props":{"source":{"type":"string","maxLength":200,"description":"Its name or id"},"amount":{"type":"number","min":0.01},"on":{"type":"string","format":"date"},"note":{"type":"string","maxLength":300}},"required":["source","amount","on"],"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_source_kind","app":"finances","kind":"prepare","title":"Kind of a source that has money in","description":"Prepare changing the kind of a funding source after money came in, between cash and donated parts.","words":"in-kind donated","props":{"source":{"type":"string","maxLength":200,"description":"Its name or id"},"kind":{"type":"string","maxLength":80,"description":"University allocation, Donations, Department, Sponsorship, Grant, Fundraiser, In-kind (parts or services) or Other"}},"required":["source","kind"],"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_money_in_remove","app":"finances","kind":"prepare","title":"Take a payment off","description":"Prepare taking a payment off a funding source.","words":"delete undo","props":{"id":{"type":"string","format":"uuid","description":"From finances_funding"}},"required":["id"],"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_delete","app":"finances","kind":"prepare","title":"Delete a purchase or source","description":"Prepare deleting a purchase that isn't an order, or a funding source.","words":"remove","props":{"purchase":{"type":"string","maxLength":300,"description":"Its id or name"},"source":{"type":"string","maxLength":200,"description":"Its name or id"}},"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_remove_link","app":"finances","kind":"prepare","title":"Remove a link from a purchase","description":"Prepare removing a link. An uploaded file is removed on its page.","props":{"id":{"type":"string","format":"uuid","description":"From finances_purchase"}},"required":["id"],"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_budget","app":"finances","kind":"prepare","title":"Set the budget of a category","description":"Prepare setting a category's budget, putting it under another, or adding a new category.","words":"amount cost center raise","props":{"category":{"type":"string","maxLength":80},"amount":{"type":"number","min":0},"under":{"type":"string","maxLength":80,"description":"Another category. Empty: at the top"},"new":{"type":"boolean","description":"It is a new category"}},"required":["category"],"permissions":["request.order","workflow.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_budget_move","app":"finances","kind":"prepare","title":"Move money between budgets","description":"Prepare moving budget from one category to another.","words":"transfer shift","props":{"from":{"type":"string"},"to":{"type":"string"},"amount":{"type":"number","min":0.01},"note":{"type":"string","maxLength":400,"description":"Why"}},"required":["from","to","amount"],"permissions":["request.order","workflow.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_budget_rename","app":"finances","kind":"prepare","title":"Rename, combine or delete a budget","description":"Prepare renaming a budget category, combining it with another (\"to\" is that one), or deleting it with its purchases going to \"to\".","words":"merge remove category","props":{"category":{"type":"string"},"to":{"type":"string","maxLength":80},"delete":{"type":"boolean"}},"required":["category"],"permissions":["request.order","workflow.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_budget_start","app":"finances","kind":"prepare","title":"Fill in the budgets","description":"Prepare copying last season's budgets, or adding a category for every division and subsystem.","words":"copy template","props":{"from":{"type":"string","enum":["last_season","divisions"]}},"required":["from"],"permissions":["request.order","workflow.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_late_money","app":"finances","kind":"prepare","title":"Late money of an ended season","description":"Prepare recording money that came in, a refund or a bill for a season that ended.","words":"past after","props":{"season":{"type":"string","maxLength":20,"description":"Like 2025-2026"},"kind":{"type":"string","enum":["came_in","refund","bill"]},"amount":{"type":"number","min":0.01},"on":{"type":"string","format":"date"},"source":{"type":"string","maxLength":120,"description":"Where it came from, for came_in"},"description":{"type":"string","maxLength":300,"description":"What it was for"},"category":{"type":"string","maxLength":80},"vendor":{"type":"string","maxLength":120},"note":{"type":"string","maxLength":1000},"carry":{"type":"boolean","description":"Also add it to what this season started with"}},"required":["season","kind","amount","on"],"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_late_money_remove","app":"finances","kind":"prepare","title":"Take late money off","description":"Prepare taking off something recorded late.","props":{"season":{"type":"string","maxLength":20},"id":{"type":"integer","description":"From \"came_late\" in finances_season"}},"required":["season","id"],"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_competition","app":"finances","kind":"prepare","title":"Open or change a competition","description":"Prepare a new competition that people can add purchases to, or changing one.","words":"trip race new","props":{"competition":{"type":"string","maxLength":200,"description":"To change one"},"version":{"type":"string","description":"From finances_competitions, to change one"},"name":{"type":"string","maxLength":80},"from":{"type":"string","format":"date"},"to":{"type":"string","format":"date"},"category":{"type":"string","maxLength":80,"description":"The budget it counts toward"},"limit_without_approval":{"type":"number","min":0,"description":"Nobody has to approve up to this. 0: all wait"},"kinds":{"type":"array","maxItems":20,"items":{"props":{"name":{"type":"string","maxLength":40},"category":{"type":"string","maxLength":80,"description":"Its own budget category"}},"required":["name"]}}},"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_competition_delete","app":"finances","kind":"prepare","title":"Delete a competition","description":"Prepare deleting a competition that has no purchases. With purchases it is closed instead.","words":"trip remove","props":{"competition":{"type":"string","maxLength":200,"description":"Its name or id"}},"required":["competition"],"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_competition_paid_back","app":"finances","kind":"prepare","title":"Somebody was paid back for a competition","description":"Prepare marking everything one person is owed for a competition as paid back, or undoing the last time. It only writes it down and moves no money.","words":"reimburse trip","props":{"competition":{"type":"string","maxLength":200,"description":"Its name or id"},"person":{"type":"string","description":"Full name or email"},"on":{"type":"string","format":"date","description":"The day it is confirmed if left out"},"undo":{"type":"boolean"}},"required":["competition","person"],"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_steps","app":"finances","kind":"prepare","title":"Change the purchasing steps","description":"Prepare renaming, hiding, adding or removing one purchasing step, or who sees the steps in Orders.","words":"status settings","props":{"version":{"type":"string","description":"From finances_settings"},"step":{"type":"string","maxLength":60},"name":{"type":"string","maxLength":40,"description":"Its new name"},"hidden":{"type":"boolean"},"remove":{"type":"boolean","description":"Only one the team added"},"add":{"type":"string","maxLength":40,"description":"Name of a new step"},"after":{"type":"string","maxLength":60,"description":"The step before it"},"counts_as":{"type":"string","enum":["approved","spent"]},"who_sees_steps_in_orders":{"type":"string","enum":["finances","requester","team"]}},"required":["version"],"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_change_purchase","app":"finances","kind":"do","title":"Change a purchase in Finances","description":"Change one purchase. For an order (its number as \"id\") only category, step and notes. Several at once, or what counts as spent already: finances_change_many.","words":"category step department edit","props":{"id":{"type":"string","maxLength":60,"description":"Its id, or an order's number"},"version":{"type":"string","description":"From the look-up"},"description":{"type":"string","maxLength":300},"amount":{"type":"number","min":0.01},"vendor":{"type":"string","maxLength":120},"category":{"type":"string","maxLength":80,"description":"A budget category"},"for_whom":{"type":"string","maxLength":120,"description":"A subsystem or division"},"order_number":{"type":"string","maxLength":60},"on":{"type":"string","format":"date"},"notes":{"type":"string","maxLength":2000},"step":{"type":"string","maxLength":60,"description":"Like Request sent"}},"required":["id","version"],"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"finances_change_many","app":"finances","kind":"prepare","title":"Change several purchases","description":"Prepare changing purchases, all or none: several at once, or the cost or step of one that counts as spent.","words":"category step department bulk","props":{"purchases":{"type":"array","maxItems":50,"items":{"props":{"id":{"type":"string","maxLength":60,"description":"Its id, or an order's number"},"version":{"type":"string","description":"From the look-up"},"description":{"type":"string","maxLength":300},"amount":{"type":"number","min":0.01},"vendor":{"type":"string","maxLength":120},"category":{"type":"string","maxLength":80,"description":"A budget category"},"for_whom":{"type":"string","maxLength":120,"description":"A subsystem or division"},"order_number":{"type":"string","maxLength":60},"on":{"type":"string","format":"date"},"notes":{"type":"string","maxLength":2000},"step":{"type":"string","maxLength":60,"description":"Like Request sent"}},"required":["id","version"]}}},"required":["purchases"],"permissions":["finances.edit"],"instead":"The Treasurer does this."},
 {"name":"sponsors_list","app":"sponsors","kind":"read","title":"Sponsors on the board","description":"Sponsors of a season with stage, amount, lead and follow-up date. \"follow_up_now\": who has to be contacted again today or earlier.","words":"company donor prospect outreach follow up","props":{"season":{"type":"string","maxLength":20,"description":"Like 2026-2027, or \"all\""},"stage":{"type":"string","maxLength":60},"follow_up_now":{"type":"boolean"},"mine":{"type":"boolean","description":"They reach out to them, or watch them"},"lead":{"type":"string","description":"Full name or email, \"me\" or \"none\""},"car":{"type":"string","maxLength":40},"tag":{"type":"string","maxLength":40},"priority":{"type":"integer","min":1,"max":5},"q":{"type":"string","maxLength":100,"description":"Words in it"},"limit":{"type":"integer","min":1,"max":50}},"permissions":["sponsors.view","sponsors.edit"],"instead":"Only for people who see Sponsors."},
 {"name":"sponsors_open","app":"sponsors","kind":"read","title":"One sponsor","description":"Everything about a sponsor: contact person, amount, lead, dates, write-ups, promises, files, notes and history, and their other years. \"skip\" goes further back in the history.","words":"company contact email phone notes","props":{"sponsor":{"type":"string","maxLength":200,"description":"Its name or id"},"skip":{"type":"integer"},"limit":{"type":"integer","min":1,"max":50}},"required":["sponsor"],"permissions":["sponsors.view","sponsors.edit"],"instead":"Only for people who see Sponsors."},
 {"name":"sponsors_promises","app":"sponsors","kind":"read","title":"What we promised sponsors","description":"Promises to sponsors that are still open, soonest first.","words":"logo owe thank","props":{"mine":{"type":"boolean"},"late":{"type":"boolean"},"done":{"type":"boolean","description":"Done ones too"},"limit":{"type":"integer","min":1,"max":50}},"permissions":["sponsors.view","sponsors.edit"],"instead":"Only for people who see Sponsors."},
 {"name":"sponsors_money","app":"sponsors","kind":"read","title":"Money from sponsors","description":"What sponsors gave this season, promised, and might give, with donated parts apart.","words":"total raised income","props":{"season":{"type":"string","maxLength":20,"description":"Like 2026-2027. This one if left out"}},"permissions":["sponsors.view","sponsors.edit"],"instead":"Only for people who see Sponsors."},
 {"name":"sponsors_past","app":"sponsors","kind":"read","title":"Past sponsors to ask again","description":"Sponsors of earlier seasons that aren't on this season's board, with what they gave.","words":"previous last year renew","props":{"gave":{"type":"boolean","description":"Only who gave something"},"q":{"type":"string","maxLength":100},"limit":{"type":"integer","min":1,"max":50}},"permissions":["sponsors.view","sponsors.edit"],"instead":"Only for people who see Sponsors."},
 {"name":"sponsors_contact","app":"sponsors","kind":"do","title":"Write down a contact","description":"Write down that a sponsor was contacted and what was said. A prospect moves to Contacted.","words":"call email log reached","props":{"sponsor":{"type":"string","maxLength":200,"description":"Its name or id"},"note":{"type":"string","maxLength":5000,"description":"What was said"},"on":{"type":"string","format":"date","description":"Today if left out"},"follow_up":{"type":"string","format":"date","description":"When to follow up again"}},"required":["sponsor"],"permissions":["sponsors.view","sponsors.edit"],"instead":"Only for people who see Sponsors."},
 {"name":"sponsors_note","app":"sponsors","kind":"do","title":"Add a note to a sponsor","description":"Add a note. Whoever watches the sponsor is told.","words":"comment","props":{"sponsor":{"type":"string","maxLength":200,"description":"Its name or id"},"text":{"type":"string","maxLength":5000}},"required":["sponsor","text"],"permissions":["sponsors.view","sponsors.edit"],"instead":"Only for people who see Sponsors."},
 {"name":"sponsors_claim","app":"sponsors","kind":"do","title":"I'll reach out to a sponsor","description":"Make this person the one who reaches out to a sponsor that nobody has, or stop.","words":"lead claim","props":{"sponsor":{"type":"string","maxLength":200,"description":"Its name or id"},"on":{"type":"boolean"}},"required":["sponsor","on"],"permissions":["sponsors.view","sponsors.edit"],"instead":"Only for people who see Sponsors."},
 {"name":"sponsors_save","app":"sponsors","kind":"do","title":"Add or change a sponsor","description":"Add a sponsor, or change one: only what is given changes. Without \"sponsor\" it is a new one. Money that came in: sponsors_money_received.","words":"company new move stage lead","props":{"sponsor":{"type":"string","maxLength":200,"description":"Its name or id"},"version":{"type":"string","description":"From sponsors_open. Not for a new one"},"name":{"type":"string","maxLength":200},"stage":{"type":"string","maxLength":60},"season":{"type":"string","maxLength":20,"description":"Like 2026-2027. This one if left out"},"car":{"type":"string","maxLength":40},"kind":{"type":"string","maxLength":80},"amount":{"type":"number","min":0,"description":"Hoped for or promised"},"priority":{"type":"integer","min":1,"max":5,"description":"1 is highest"},"category":{"type":"string","maxLength":80},"lead":{"type":"string","description":"Full name or email. Empty for nobody"},"follow_up":{"type":"string","format":"date"},"contacted_on":{"type":"string","format":"date"},"contact_name":{"type":"string"},"contact_email":{"type":"string"},"contact_phone":{"type":"string","maxLength":60},"website":{"type":"string","maxLength":500},"tags":{"type":"array","maxItems":20,"description":"All its tags"},"about":{"type":"string","maxLength":20000,"description":"The whole text"},"tips":{"type":"string","maxLength":20000,"description":"Tips for next time, the whole text"},"another":{"type":"boolean","description":"It really is a different one"}},"permissions":["sponsors.edit"],"instead":"The Business Coordinator does this."},
 {"name":"sponsors_promise","app":"sponsors","kind":"do","title":"Promise to a sponsor","description":"Add a promise, change it, tick it as done, or take it off and put it back (\"off\"). Whoever is named may tick their own.","words":"logo owe tick","props":{"sponsor":{"type":"string","maxLength":200,"description":"Its name or id"},"id":{"type":"string","format":"uuid","description":"To change one"},"what":{"type":"string","maxLength":200},"by":{"type":"string","format":"date"},"who":{"type":"string","description":"Full name or email"},"done":{"type":"boolean"},"off":{"type":"boolean"}},"permissions":["sponsors.view","sponsors.edit"],"instead":"Only for people who see Sponsors."},
 {"name":"sponsors_add_link","app":"sponsors","kind":"do","title":"Add a link to a sponsor","description":"Add a web address to a sponsor. Files are added on its page.","words":"attach agreement","props":{"sponsor":{"type":"string","maxLength":200,"description":"Its name or id"},"link":{"type":"string","maxLength":2000,"description":"Starts with https://"},"name":{"type":"string","maxLength":120}},"required":["sponsor","link"],"permissions":["sponsors.edit"],"instead":"The Business Coordinator does this."},
 {"name":"sponsors_again","app":"sponsors","kind":"prepare","title":"Ask past sponsors again","description":"Prepare adding past sponsors to a season's board as prospects, with their contacts and open promises.","words":"renew next season","props":{"ids":{"type":"array","maxItems":20,"description":"From sponsors_past"},"season":{"type":"string","maxLength":20,"description":"Like 2026-2027. This one if left out"},"car":{"type":"string","maxLength":40},"keep_amount_and_lead":{"type":"boolean","description":"One sponsor only: renew it"}},"required":["ids"],"permissions":["sponsors.edit"],"instead":"The Business Coordinator does this."},
 {"name":"sponsors_same","app":"sponsors","kind":"prepare","title":"Same sponsor, or not","description":"Prepare saying that two sponsors are the same company under two names, or that one isn't the same.","words":"duplicate link merge","props":{"sponsor":{"type":"string","maxLength":200,"description":"Its name or id"},"same":{"type":"boolean"},"as":{"type":"string","maxLength":200,"description":"The other one, if the same"}},"required":["sponsor","same"],"permissions":["sponsors.edit"],"instead":"The Business Coordinator does this."},
 {"name":"sponsors_money_received","app":"sponsors","kind":"prepare","title":"A sponsor's money came in","description":"Prepare marking a sponsor as received, with the amount, the day and which funding source it counts toward.","words":"donation paid grant income","props":{"sponsor":{"type":"string","maxLength":200,"description":"Its name or id"},"amount":{"type":"number","min":0.01,"description":"For parts: what they are worth"},"on":{"type":"string","format":"date","description":"The day it is confirmed if left out"},"source":{"type":"string","maxLength":200,"description":"A funding source. Empty: on its own"},"stage":{"type":"string","maxLength":60,"description":"A stage that means received"}},"required":["sponsor","amount"],"permissions":["sponsors.edit"],"instead":"The Business Coordinator does this."},
 {"name":"sponsors_change_received","app":"sponsors","kind":"prepare","title":"Change money a sponsor gave","description":"Prepare changing the amount, season, kind or stage of a sponsor whose money came in already.","words":"correct wrong amount undo received","props":{"sponsor":{"type":"string","maxLength":200,"description":"Its name or id"},"version":{"type":"string","description":"From sponsors_open"},"amount":{"type":"number","min":0.01},"season":{"type":"string","maxLength":20},"kind":{"type":"string","maxLength":80},"stage":{"type":"string","maxLength":60}},"required":["sponsor","version"],"permissions":["sponsors.edit"],"instead":"The Business Coordinator does this."},
 {"name":"sponsors_tag","app":"sponsors","kind":"prepare","title":"Rename or remove a tag","description":"Prepare renaming a tag on every sponsor, combining it with another, or removing it (without \"to\").","words":"merge label","props":{"tag":{"type":"string","maxLength":40},"to":{"type":"string","maxLength":40}},"required":["tag"],"permissions":["sponsors.edit"],"instead":"The Business Coordinator does this."},
 {"name":"sponsors_delete","app":"sponsors","kind":"prepare","title":"Delete a sponsor","description":"Prepare deleting a sponsor from the board.","words":"remove","props":{"sponsor":{"type":"string","maxLength":200,"description":"Its name or id"}},"required":["sponsor"],"permissions":["sponsors.edit"],"instead":"The Business Coordinator does this."},
 {"name":"sponsors_remove_link","app":"sponsors","kind":"prepare","title":"Remove a link from a sponsor","description":"Prepare removing a link. An uploaded file is removed on its page.","props":{"id":{"type":"string","format":"uuid","description":"From sponsors_open"}},"required":["id"],"permissions":["sponsors.edit"],"instead":"The Business Coordinator does this."},
 {"name":"sponsors_settings","app":"sponsors","kind":"prepare","title":"Change the Sponsors board","description":"Prepare renaming, adding, moving or removing one stage, or changing the kinds of sponsoring.","words":"stages columns","props":{"stage":{"type":"string","maxLength":60},"name":{"type":"string","maxLength":60,"description":"Its new name"},"add":{"type":"string","maxLength":60,"description":"Name of a new stage"},"after":{"type":"string","maxLength":60,"description":"The stage before it"},"means":{"type":"string","enum":["open","money_received","done","lost"]},"remove":{"type":"boolean"},"kinds":{"type":"array","maxItems":20,"description":"All kinds"}},"permissions":["sponsors.edit"],"instead":"The Business Coordinator does this."},
 {"name":"sponsors_watcher","app":"sponsors","kind":"do","title":"Let somebody else watch a sponsor","description":"Start or stop messages about a sponsor for somebody else. For oneself: record_watch.","words":"follow notify","props":{"sponsor":{"type":"string","maxLength":200,"description":"Its name or id"},"person":{"type":"string","description":"Full name or email"},"on":{"type":"boolean"}},"required":["sponsor","person","on"],"permissions":["sponsors.edit"],"instead":"The Business Coordinator does this."},
 {"name":"inventory_list","app":"inventory","kind":"read","title":"Parts by place, category or what is low","description":"Parts with how many can be used, filtered: low or running out, in a place, in a category, on order, due for a count, with expired or bad stock. To find one by its name: inventory_find.","words":"stock shelf cabinet restock running out reorder","props":{"low":{"type":"boolean","description":"Low, out, or out within 3 weeks"},"nobody_ordered":{"type":"boolean","description":"With \"low\": not enough on order"},"place":{"type":"string","maxLength":120,"description":"Its name or code"},"category":{"type":"string","maxLength":120},"on_order":{"type":"boolean"},"count_due":{"type":"boolean"},"bad_lots":{"type":"boolean","description":"Expired, set aside or soon expired"},"q":{"type":"string","maxLength":100},"skip":{"type":"integer"},"limit":{"type":"integer","min":1,"max":50}},"permissions":["inventory.view","inventory.use","inventory.receive","inventory.count","inventory.manage"]},
 {"name":"inventory_part","app":"inventory","kind":"read","title":"One part","description":"Everything about a part: where it is, lots and expiry, safety, suppliers, what is reserved, comments, files and last uses.","words":"chemical msds sds lot supplier","props":{"part":{"type":"string","maxLength":200,"description":"Its name, SKU or id"}},"required":["part"],"permissions":["inventory.view","inventory.use","inventory.receive","inventory.count","inventory.manage"]},
 {"name":"inventory_activity","app":"inventory","kind":"read","title":"Who took or added what","description":"What happened to the stock, newest first, with the id to put something back or undo it.","words":"history movements used log","props":{"part":{"type":"string","maxLength":200,"description":"Its name, SKU or id"},"person":{"type":"string","description":"Full name or email"},"mine":{"type":"boolean"},"place":{"type":"string","maxLength":120,"description":"Its name or code"},"kind":{"type":"string","enum":["taken","put_back","added","moved","corrected","set_aside"]},"from":{"type":"string","format":"date"},"to":{"type":"string","format":"date"},"skip":{"type":"integer"},"limit":{"type":"integer","min":1,"max":50}},"permissions":["inventory.view","inventory.use","inventory.receive","inventory.count","inventory.manage"]},
 {"name":"inventory_use_report","app":"inventory","kind":"read","title":"What was used","description":"How much was used and what it was worth, by part, subsystem, division, person, project or month.","words":"usage consumption report cost","props":{"by":{"type":"string","enum":["part","subsystem","division","person","project","month"]},"from":{"type":"string","format":"date"},"to":{"type":"string","format":"date"},"part":{"type":"string","maxLength":200,"description":"Its name, SKU or id"},"subsystem":{"type":"string","maxLength":120},"limit":{"type":"integer","min":1,"max":50}},"permissions":["inventory.view","inventory.use","inventory.receive","inventory.count","inventory.manage"]},
 {"name":"inventory_waiting","app":"inventory","kind":"read","title":"Ordered and not on a shelf","description":"Lines of orders that are on the way, or arrived and weren't put into the inventory.","words":"arriving incoming delivery","props":{"limit":{"type":"integer","min":1,"max":50}},"permissions":["inventory.view","inventory.use","inventory.receive","inventory.count","inventory.manage"]},
 {"name":"inventory_arrival","app":"inventory","kind":"read","title":"Before an order goes in","description":"What each line of an order would become in the inventory: which part, pack size and place, and what has to be asked. Look here before inventory_receive_order.","words":"arrived received delivery","props":{"order":{"type":"string","maxLength":60,"description":"Its number"}},"required":["order"],"permissions":["inventory.view","inventory.use","inventory.receive","inventory.count","inventory.manage"]},
 {"name":"inventory_counts","app":"inventory","kind":"read","title":"Stock counts","description":"Counts that are open, or one count with its lines and differences.","words":"stocktake audit","props":{"count":{"type":"string","maxLength":120,"description":"Its name or id"},"to_count":{"type":"boolean","description":"Only lines nobody counted"},"different":{"type":"boolean","description":"Only lines that differ"},"finished":{"type":"boolean"},"skip":{"type":"integer"},"limit":{"type":"integer","min":1,"max":50}},"permissions":["inventory.view","inventory.use","inventory.receive","inventory.count","inventory.manage"]},
 {"name":"inventory_places","app":"inventory","kind":"read","title":"Places and categories","description":"All places of the inventory, with what is inside what, and the categories.","words":"locations cabinets shelves","props":{"removed":{"type":"boolean"},"limit":{"type":"integer","min":1,"max":50}},"permissions":["inventory.view","inventory.use","inventory.receive","inventory.count","inventory.manage"]},
 {"name":"inventory_changes","app":"inventory","kind":"read","title":"Changes to a part's record","description":"Who changed a part, its lots or suppliers, and what.","words":"audit edited","props":{"part":{"type":"string","maxLength":200,"description":"Its name, SKU or id"},"limit":{"type":"integer","min":1,"max":50}},"required":["part"],"permissions":["inventory.view","inventory.use","inventory.receive","inventory.count","inventory.manage"]},
 {"name":"inventory_take","app":"inventory","kind":"do","title":"Take parts out","description":"Take parts out of the inventory for a subsystem, the shop or a Workbench item. If the answer lists several places, ask which.","words":"use consume grab remove","props":{"part":{"type":"string","maxLength":200,"description":"Its name, SKU or id"},"quantity":{"type":"number","min":0.0001},"for_whom":{"type":"string","maxLength":120,"description":"A subsystem, a division or \"General shop\""},"item":{"type":"string","maxLength":60,"description":"Or a Workbench item, like BAT-12"},"place":{"type":"string","maxLength":120,"description":"Its name or code"},"lot":{"type":"string","maxLength":120,"description":"Its name or id"},"project":{"type":"string","maxLength":120},"note":{"type":"string","maxLength":500}},"required":["part","quantity"],"permissions":["inventory.use","inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_put_back","app":"inventory","kind":"do","title":"Put parts back","description":"Put back parts that were taken. Best with \"taken\", so the report stays right.","words":"return","props":{"taken":{"type":"string","format":"uuid","description":"From inventory_activity"},"part":{"type":"string","maxLength":200,"description":"Its name, SKU or id"},"quantity":{"type":"number","min":0.0001},"for_whom":{"type":"string","maxLength":120,"description":"A subsystem, a division or \"General shop\""},"place":{"type":"string","maxLength":120,"description":"Its name or code"},"lot":{"type":"string","maxLength":120,"description":"Its name or id"},"note":{"type":"string","maxLength":500}},"required":["quantity"],"permissions":["inventory.use","inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_undo","app":"inventory","kind":"do","title":"Undo a stock change","description":"Undo one stock change: their own within a day, or any for an inventory manager.","words":"reverse mistake","props":{"id":{"type":"string","format":"uuid","description":"From inventory_activity, or \"undo\" in an answer"},"reason":{"type":"string","maxLength":300}},"required":["id","reason"],"permissions":["inventory.view","inventory.use","inventory.receive","inventory.count","inventory.manage"]},
 {"name":"inventory_receive_order","app":"inventory","kind":"do","title":"Put an order into the inventory","description":"Put an order that arrived into the inventory: all of it, or only the \"lines\" sent. Look at inventory_arrival first and ask what it says to ask. All or nothing.","words":"arrived delivery received","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"place":{"type":"string","maxLength":120,"description":"For lines without a place of their own"},"lines":{"type":"array","maxItems":50,"items":{"props":{"line":{"type":"integer","min":1},"quantity":{"type":"number","min":0.0001},"part":{"type":"string","maxLength":200,"description":"A part we have"},"new_part":{"type":"boolean"},"not_kept":{"type":"boolean","description":"Arrived, but not kept track of"},"place":{"type":"string","maxLength":120,"description":"Its name or code"},"pack_of":{"type":"number","min":0.0001,"description":"Pieces in one ordered unit"},"unit":{"type":"string","maxLength":20,"description":"For a new part: ea, bottle, can, m …"},"chemical":{"type":"boolean","description":"For a new part"},"expires":{"type":"string","maxLength":10,"description":"Like 2027-05-01. Empty if it doesn't say"},"lot":{"type":"string","maxLength":120,"description":"Its name or id"}},"required":["line"]}}},"required":["order"],"permissions":["inventory.receive","inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_add_stock","app":"inventory","kind":"do","title":"Add stock without an order","description":"Add parts that didn't come through Orders, like a gift or something found.","words":"receive donated found","props":{"part":{"type":"string","maxLength":200,"description":"Its name, SKU or id"},"quantity":{"type":"number","min":0.0001},"place":{"type":"string","maxLength":120,"description":"Its name or code"},"unit_cost":{"type":"number","min":0},"from":{"type":"string","maxLength":200,"description":"Where it came from"},"on":{"type":"string","format":"date"},"expires":{"type":"string","maxLength":10,"description":"For a new lot, like 2027-05-01"},"new_lot":{"type":"string","maxLength":60,"description":"Name of a new lot"},"lot":{"type":"string","maxLength":120,"description":"Its name or id"},"note":{"type":"string","maxLength":500}},"required":["part","quantity"],"permissions":["inventory.receive","inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_move","app":"inventory","kind":"do","title":"Move stock","description":"Move parts to another place: all of them there, or a quantity.","words":"transfer relocate","props":{"part":{"type":"string","maxLength":200,"description":"Its name, SKU or id"},"quantity":{"type":"number","min":0.0001},"from":{"type":"string","maxLength":120,"description":"Its name or code"},"to":{"type":"string","maxLength":120,"description":"Its name or code"},"lot":{"type":"string","maxLength":120,"description":"Its name or id"},"set_aside":{"type":"boolean","description":"Move what was set aside"},"note":{"type":"string","maxLength":500}},"required":["part","to"],"permissions":["inventory.receive","inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_set_aside","app":"inventory","kind":"do","title":"Set stock aside","description":"Set damaged or expired stock aside, so nobody takes it.","words":"quarantine damaged broken expired","props":{"part":{"type":"string","maxLength":200,"description":"Its name, SKU or id"},"quantity":{"type":"number","min":0.0001},"place":{"type":"string","maxLength":120,"description":"Its name or code"},"lot":{"type":"string","maxLength":120,"description":"Its name or id"},"reason":{"type":"string","maxLength":300}},"required":["part","reason"],"permissions":["inventory.receive","inventory.count","inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_correct","app":"inventory","kind":"do","title":"Correct a quantity","description":"Correct how many are in a place. \"was\": what the site says now, \"now\": what the person counted. Never guess these.","words":"adjust wrong fix count","props":{"part":{"type":"string","maxLength":200,"description":"Its name, SKU or id"},"place":{"type":"string","maxLength":120,"description":"Its name or code"},"lot":{"type":"string","maxLength":120,"description":"Its name or id"},"was":{"type":"number","min":0},"now":{"type":"number","min":0},"reason":{"type":"string","maxLength":300}},"required":["part","was","now","reason"],"permissions":["inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_restock","app":"inventory","kind":"do","title":"Order what is low, as drafts","description":"Make draft orders for parts that are low, one for each supplier. Without \"parts\": all that are low and not on order. The person checks and submits them.","words":"reorder buy refill","props":{"parts":{"type":"array","maxItems":30,"description":"Names or SKUs"}},"permissions":["inventory.view","inventory.use","inventory.receive","inventory.count","inventory.manage"]},
 {"name":"inventory_save_part","app":"inventory","kind":"do","title":"Add or change a part","description":"Add a part to the catalog, or change one: only what is given changes. Without \"part\" it is a new one. \"removed\" takes one without stock out of the catalog, or brings it back.","words":"catalog new edit reorder level archive","props":{"part":{"type":"string","maxLength":200,"description":"Its name, SKU or id"},"version":{"type":"string","description":"From inventory_part. Not for a new one"},"name":{"type":"string","maxLength":120},"sku":{"type":"string","maxLength":32},"description":{"type":"string","maxLength":2000},"category":{"type":"string","maxLength":120},"place":{"type":"string","maxLength":120,"description":"Its usual place"},"low_at":{"type":"number","min":0,"description":"Low at this many"},"no_low_level":{"type":"boolean"},"order_quantity":{"type":"number","min":0},"unit":{"type":"string","maxLength":20,"description":"ea, bottle, can, m …"},"unit_cost":{"type":"number","min":0},"manufacturer":{"type":"string","maxLength":120},"part_number":{"type":"string","maxLength":80,"description":"The maker's"},"uses_lots":{"type":"boolean"},"hazardous":{"type":"boolean"},"hazards":{"type":"array","maxItems":10,"description":"flammable, oxidizer, corrosive, toxic, health_hazard, irritant, compressed_gas, explosive, environmental, lithium_battery"},"safety_sheet":{"type":"string","maxLength":500,"description":"Link"},"storage":{"type":"string","maxLength":500},"notes":{"type":"string","maxLength":2000},"specs":{"type":"object","free":true,"description":"All its specifications"},"discontinued":{"type":"boolean"},"removed":{"type":"boolean"},"supplier":{"type":"string","maxLength":80,"description":"Only for a new part"},"supplier_part_number":{"type":"string","maxLength":80},"supplier_link":{"type":"string","maxLength":2000}},"permissions":["inventory.receive","inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_save_supplier","app":"inventory","kind":"do","title":"Supplier of a part","description":"Add where a part can be bought, or change that.","words":"vendor pack price","props":{"part":{"type":"string","maxLength":200,"description":"Its name, SKU or id"},"id":{"type":"string","format":"uuid","description":"To change one, from inventory_part"},"version":{"type":"string","description":"From the look-up"},"supplier":{"type":"string","maxLength":80},"part_number":{"type":"string","maxLength":80},"link":{"type":"string","maxLength":2000},"pack":{"type":"number","min":0.0001,"description":"Pieces in a pack"},"price":{"type":"number","min":0,"description":"For a pack"},"preferred":{"type":"boolean"},"notes":{"type":"string","maxLength":500}},"permissions":["inventory.receive","inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_save_lot","app":"inventory","kind":"do","title":"Change a lot","description":"Change a lot: expiry, day to test it again, condition, container or notes.","words":"batch expiry date","props":{"id":{"type":"string","format":"uuid","description":"\"lot_id\" from inventory_part"},"name":{"type":"string","maxLength":60},"container":{"type":"string","maxLength":60},"expires":{"type":"string","maxLength":10,"description":"Like 2027-05-01. Empty for none"},"retest_on":{"type":"string","maxLength":10},"opened_on":{"type":"string","maxLength":10},"condition":{"type":"string","enum":["good","damaged","suspect","expired"]},"notes":{"type":"string","maxLength":500}},"required":["id"],"permissions":["inventory.receive","inventory.count","inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_save_place","app":"inventory","kind":"do","title":"Add or change a place","description":"Add a place like a cabinet or shelf, change it, or take an empty one off the list (\"removed\").","words":"location cabinet shelf","props":{"place":{"type":"string","maxLength":120,"description":"To change one"},"version":{"type":"string","description":"From inventory_places, to change one"},"name":{"type":"string","maxLength":80},"code":{"type":"string","maxLength":24,"description":"For labels. Made from the name if left out"},"inside":{"type":"string","maxLength":120,"description":"The place it is in"},"kind":{"type":"string","enum":["shop","room","cabinet","shelf","bin","other"]},"description":{"type":"string","maxLength":500},"restrictions":{"type":"string","maxLength":300,"description":"Like \"Flammables only\""},"removed":{"type":"boolean"}},"permissions":["inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_save_category","app":"inventory","kind":"do","title":"Add or change a category","description":"Add a category of parts, rename or move it, or take it off the list (\"removed\").","props":{"category":{"type":"string","maxLength":120,"description":"To change one"},"name":{"type":"string","maxLength":80},"under":{"type":"string","maxLength":120},"removed":{"type":"boolean"}},"permissions":["inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_add_link","app":"inventory","kind":"do","title":"Add a link to a part","description":"Add a web address to a part, like a datasheet. Files are added on its page.","words":"datasheet attach","props":{"part":{"type":"string","maxLength":200,"description":"Its name, SKU or id"},"link":{"type":"string","maxLength":2000,"description":"Starts with https://"},"name":{"type":"string","maxLength":120}},"required":["part","link"],"permissions":["inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_count_start","app":"inventory","kind":"do","title":"Start a stock count","description":"Start counting a place, a category, some parts, or what is due.","words":"stocktake","props":{"name":{"type":"string","maxLength":120},"place":{"type":"string","maxLength":120,"description":"Its name or code"},"category":{"type":"string","maxLength":120},"parts":{"type":"array","maxItems":50},"due":{"type":"boolean","description":"Only what is due for a count"}},"permissions":["inventory.count","inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_count","app":"inventory","kind":"do","title":"Write down what was counted","description":"Save the numbers a person counted, add something found, ask to count a line again, or submit the count. Only numbers from the person: never the expected ones.","words":"stocktake record","props":{"count":{"type":"string","maxLength":120,"description":"Its name or id"},"lines":{"type":"array","maxItems":50,"items":{"props":{"line":{"type":"string","format":"uuid","description":"From inventory_counts"},"part":{"type":"string","maxLength":200,"description":"Its name, SKU or id"},"place":{"type":"string","maxLength":120,"description":"Its name or code"},"lot":{"type":"string","maxLength":120,"description":"Its name or id"},"counted":{"type":"number","min":0},"again":{"type":"boolean"},"note":{"type":"string","maxLength":500}}}},"submit":{"type":"boolean"}},"required":["count"],"permissions":["inventory.count","inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_count_apply","app":"inventory","kind":"prepare","title":"Apply a count","description":"Prepare changing the stock to what a submitted count found.","words":"reconcile stocktake","props":{"count":{"type":"string","maxLength":120,"description":"Its name or id"}},"required":["count"],"permissions":["inventory.count","inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_count_cancel","app":"inventory","kind":"prepare","title":"Cancel a count","description":"Prepare cancelling a count. The stock stays as it is.","words":"stop","props":{"count":{"type":"string","maxLength":120,"description":"Its name or id"}},"required":["count"],"permissions":["inventory.count","inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_release","app":"inventory","kind":"prepare","title":"Release what was set aside","description":"Prepare releasing stock that was set aside, after somebody looked at it.","words":"quarantine good","props":{"part":{"type":"string","maxLength":200,"description":"Its name, SKU or id"},"quantity":{"type":"number","min":0.0001},"place":{"type":"string","maxLength":120,"description":"Its name or code"},"lot":{"type":"string","maxLength":120,"description":"Its name or id"},"note":{"type":"string","maxLength":300}},"required":["part"],"permissions":["inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_lot_ok","app":"inventory","kind":"prepare","title":"Let a bad lot be used again","description":"Prepare a change that makes an expired or damaged lot usable again, after somebody checked it.","words":"expired retest","props":{"id":{"type":"string","format":"uuid","description":"\"lot_id\" from inventory_part"},"name":{"type":"string","maxLength":60},"container":{"type":"string","maxLength":60},"expires":{"type":"string","maxLength":10,"description":"Like 2027-05-01. Empty for none"},"retest_on":{"type":"string","maxLength":10},"opened_on":{"type":"string","maxLength":10},"condition":{"type":"string","enum":["good","damaged","suspect","expired"]},"notes":{"type":"string","maxLength":500}},"required":["id"],"permissions":["inventory.receive","inventory.count","inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_remove_supplier","app":"inventory","kind":"prepare","title":"Remove a supplier of a part","description":"Prepare removing a supplier from a part.","words":"vendor delete","props":{"id":{"type":"string","format":"uuid","description":"From inventory_part"}},"required":["id"],"permissions":["inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_remove_link","app":"inventory","kind":"prepare","title":"Remove a link from a part","description":"Prepare removing a link. An uploaded file is removed on its page.","props":{"id":{"type":"string","format":"uuid","description":"From inventory_part"}},"required":["id"],"permissions":["inventory.manage"],"instead":"An inventory manager does this."},
 {"name":"inventory_settings","app":"inventory","kind":"prepare","title":"Change how the inventory is counted","description":"Prepare changing how often parts are counted, blind counts, which differences a manager applies, the expiry warning, or the count class of parts.","words":"settings","props":{"days_class_a":{"type":"integer","min":1,"max":730,"description":"Count class A every this many days"},"days_class_b":{"type":"integer","min":1,"max":730},"days_class_c":{"type":"integer","min":1,"max":730},"blind_counts":{"type":"boolean"},"manager_from_dollars":{"type":"number","min":0},"manager_from_percent":{"type":"number","min":0,"max":100},"warn_days_before_expiry":{"type":"integer","min":0,"max":999},"classes":{"type":"array","maxItems":50,"items":{"props":{"part":{"type":"string","maxLength":200,"description":"Its name, SKU or id"},"class":{"type":"string","enum":["A","B","C"]}},"required":["part","class"]}}},"permissions":["inventory.manage"],"instead":"An inventory manager does this."}
]$json$);

select public.migration_done(176, '176_ai_money_and_parts.sql');
