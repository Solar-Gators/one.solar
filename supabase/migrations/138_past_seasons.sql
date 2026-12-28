select public.migration_begin(138);

-- =============================================================================
-- 138: a finished season is kept as it was
-- =============================================================================
--
--   Starting a new season filed away the old one's budgets, and nothing else: a category renamed in October was renamed in
--   last season too, and what was still to come, the sponsors' money and who led what were lost.
--   1. season_kept      one copy of the season's money, made when the next one starts: budgets (names, order, colours come from
--                       the order, what's under what), purchases and who they were for, sources, payments, sponsors' money, notes,
--                       the purchasing steps. Read with finished_season(), only by people who see Finances.
--      season_people    who was on the team, in which subsystem, with which role, and who led. For the People page later.
--      Both are written by the start of a season (triggers on season_changes) and by nothing else. Undo takes them away again.
--   2. An earlier season's money can't be changed: triggers refuse it. One way is left, kept in season_late with who did it:
--        record_late_money()  money, a refund or a bill that came after the end. It counts in the season it belongs to, and can be
--                             added to what this season got from it in the same step.
--        take_back_late_money()  a mistake in one of those.
--   3. Renaming, combining or deleting a category changes this season only. category_renames says what it was called.
--   4. The New season page also asks about purchases added in Finances that were never finished, and money that hasn't come in.
--   Nothing stored is changed on the day this runs. Seasons that ended before this have no copy; they can't be changed either.
-- =============================================================================

create table if not exists public.season_kept (
  season      text primary key,
  change_id   bigint not null references public.season_changes(id) on delete cascade,
  kept_at     timestamptz not null default now(),
  finances    jsonb not null default '{}'
);
create table if not exists public.season_people (
  season    text not null,
  user_id   uuid not null references public.profiles(id) on delete cascade,   -- someone who is removed goes from past seasons too
  roles     jsonb not null default '[]',    -- [{ key, label }]
  places    jsonb not null default '[]',    -- [{ division, subsystem, leads, main }]
  primary key (season, user_id)
);
create table if not exists public.season_late (
  id         bigint generated always as identity primary key,
  season     text not null,
  change_id  bigint references public.season_changes(id) on delete set null,   -- which end of the season it came after
  kind       text not null check (kind in ('in', 'refund', 'bill')),
  what       text not null default '',       -- the source, or what it was for
  amount     numeric(12,2) not null check (amount > 0),
  happened_on date not null,
  row_id     uuid not null,                  -- in: finance_payments, otherwise finance_purchases
  new_fund   uuid,                           -- the source that was made for it, if there was none
  carried_to text,                           -- the season it was also added to, if any
  at         timestamptz not null default now(),
  by_user    uuid references public.profiles(id) on delete set null,
  by_name    text not null default ''
);
create index if not exists season_late_season_idx on public.season_late (season, id);
create table if not exists public.category_renames (
  id         bigint generated always as identity primary key,
  season     text not null,                  -- the season it was renamed in
  from_name  text not null,
  to_name    text not null,
  at         timestamptz not null default now()
);

-- No read rules on the first three: they're read with the functions below, which check who asks.
alter table public.season_kept enable row level security;
alter table public.season_people enable row level security;
alter table public.season_late enable row level security;
alter table public.category_renames enable row level security;
revoke all on public.season_kept, public.season_people, public.season_late, public.category_renames from public, anon, authenticated;
drop policy if exists "finances readers" on public.category_renames;
create policy "finances readers" on public.category_renames for select to authenticated using ((select sees_finances()));
grant select on public.category_renames to authenticated;

-- ---- 1. The copy ------------------------------------------------------------------------------------------------

/** Has this season ended? */
create or replace function public.season_closed(p_season text)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce(p_season ~ '^\d{4}-\d{4}$' and p_season < current_season(), false) $$;

/** A season's sponsor cards, as far as Finances needs them. */
create or replace function public.season_cards(p_season text)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'kind', c.kind, 'amount', c.amount, 'stage', c.stage,
    'fund_id', c.fund_id, 'received_on', c.received_on, 'season', c.season) order by c.position, c.id), '[]')
  from sponsor_cards c where c.season = p_season;
$$;

/** Everything Finances adds up for a season, as rows, so the page works the numbers out the way it always does. */
create or replace function public.season_finances(p_season text, p_budgets jsonb)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'budgets', p_budgets - 'rev',
    'ledger', coalesce((select value from app_settings where key = 'ledger'), '{}'),
    'stages', coalesce((select value -> 'stages' from app_settings where key = 'sponsors'), '[]'),
    'notes', coalesce((select notes from finance_seasons where season = p_season), ''),
    'requests', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'request_number', r.request_number, 'title', r.title, 'requester', r.requester, 'subsystem', r.subsystem, 'status', r.status,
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
$$;

/**
 * A season starts: the team and the budgets of the one that ends are copied right away, before anything moves. The money is
 * copied at the very end (the trigger after this one), when the choices of the New season page are carried out.
 */
create or replace function public.season_keep()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.undone_at is not null then return null; end if;
  if trim(coalesce(new.from_season, '')) = '' then return null; end if;
  delete from season_people where season = new.from_season;
  insert into season_people (season, user_id, roles, places)
  select new.from_season, p.id,
    (select coalesce(jsonb_agg(jsonb_build_object('key', r.key, 'label', r.label) order by r.sort, r.label), '[]') from profile_roles q join roles r on r.key = q.role where q.user_id = p.id),
    (select coalesce(jsonb_agg(jsonb_build_object('division', coalesce(d.name, ''), 'subsystem', coalesce(s.name, ''), 'leads', o.leads, 'main', o.main) order by o.main desc, d.sort, s.sort), '[]')
     from person_org o left join org_subsystems s on s.id = o.subsystem_id left join org_divisions d on d.id = o.division_id where o.user_id = p.id)
  from profiles p where is_member(p.id);
  insert into season_kept (season, change_id, kept_at, finances)
  values (new.from_season, new.id, new.started_at, jsonb_build_object('budgets', coalesce((select value -> 'budgets' from app_settings where key = 'workflow'), '{}')))
  on conflict (season) do update set change_id = excluded.change_id, kept_at = excluded.kept_at, finances = excluded.finances;
  perform set_config('onesolar.season_fix', 'on', true);   -- the start itself still moves what was chosen
  return null;
end;
$$;
drop trigger if exists season_keep on public.season_changes;
create trigger season_keep after insert on public.season_changes for each row execute function public.season_keep();

create or replace function public.season_keep_money()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  update season_kept set finances = season_finances(season, finances -> 'budgets') where change_id = new.id;
  perform set_config('onesolar.season_fix', '', true);
  return null;
end;
$$;
drop trigger if exists season_keep_money on public.season_changes;
create constraint trigger season_keep_money after insert on public.season_changes
  deferrable initially deferred for each row execute function public.season_keep_money();

/** Undone: the season goes on, so its copy goes. The next start makes a new one. */
create or replace function public.season_unkeep()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  delete from season_kept where change_id = new.id;
  delete from season_people where season = new.from_season;
  return null;
end;
$$;
drop trigger if exists season_unkeep on public.season_changes;
create trigger season_unkeep after update of undone_at on public.season_changes
  for each row when (old.undone_at is null and new.undone_at is not null) execute function public.season_unkeep();

/**
 * A finished season for Finances: { kept, ended, cards, late }. kept: null for a season that ended before copies were made.
 * cards: its sponsor cards as they are now, so money that came later can be told apart. None for people who can't
 * open the Sponsors board.
 */
create or replace function public.finished_season(p_season text)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  k       season_kept;
  v_names boolean := has_permission('sponsors.view') or has_permission('sponsors.edit');
  v_cards jsonb;
begin
  if not sees_finances() then raise exception using errcode = '42501', message = 'Only people who can see Finances can open this.'; end if;
  select * into k from season_kept where season = p_season and season <> current_season();
  -- what sponsors gave is only for people who can open the Sponsors board, as it is for this season
  v_cards := case when v_names then season_cards(p_season) else '[]' end;
  if not v_names then k.finances := k.finances || '{"cards": []}'; end if;
  return jsonb_build_object(
    'kept', case when k.season is not null then k.finances end,
    'ended', coalesce(k.kept_at, (select max(started_at) from season_changes where from_season = p_season and undone_at is null)),
    'cards', v_cards,
    'late', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'what', x.what, 'amount', x.amount, 'on', x.happened_on,
        'row', x.row_id, 'carried_to', x.carried_to, 'at', x.at, 'by', x.by_name) order by x.id), '[]')
      from season_late x where x.season = p_season and x.change_id is not distinct from k.change_id));
end;
$$;

-- ---- 2. Nothing changes by accident -----------------------------------------------------------------------------

create or replace function public.season_closed_refuse(p_season text)
returns void
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  raise exception '% has ended, so this can''t be changed. If money or a refund came late, open % in Finances and press "Late money or refund".', p_season, p_season using errcode = '42501';
end;
$$;

/**
 * Refuses a change to a finished season's money, unless it comes from the functions below. Still allowed: a request kept
 * in that season going through its steps, and what follows from deleting something else (a subsystem, a person, a request).
 */
create or replace function public.season_closed_guard()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) else '{}' end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) else '{}' end;
  v_season text;
begin
  if coalesce(current_setting('onesolar.season_fix', true), '') = 'on' then return null; end if;
  if tg_table_name = 'finance_payments' then
    select season into v_season from finance_funds where id = coalesce(n ->> 'fund_id', o ->> 'fund_id')::uuid;   -- (none: its source was just deleted)
    if v_season is null or not season_closed(v_season) then return null; end if;
    if tg_op = 'UPDATE' and o - 'created_by' = n - 'created_by' then return null; end if;
  else
    v_season := case when season_closed(o ->> 'season') then o ->> 'season' when season_closed(n ->> 'season') then n ->> 'season' end;
    if v_season is null then return null; end if;
    if tg_op = 'UPDATE' then
      o := o - 'updated_at' - 'updated_by';
      n := n - 'updated_at' - 'updated_by';
      if tg_table_name = 'finance_purchases' then
        -- the subsystem or division it was for was deleted
        if n ->> 'subsystem_id' is null and not exists (select 1 from org_subsystems where id = (o ->> 'subsystem_id')::uuid) then o := o || jsonb_build_object('subsystem_id', null); end if;
        if n ->> 'division_id' is null and not exists (select 1 from org_divisions where id = (o ->> 'division_id')::uuid) then o := o || jsonb_build_object('division_id', null); end if;
      end if;
      if o = n then return null; end if;
    end if;
    if tg_table_name = 'finance_purchases' and coalesce(o ->> 'request_id', n ->> 'request_id') is not null then
      if tg_op = 'DELETE' and not exists (select 1 from requests where id = (o ->> 'request_id')::uuid) then return null; end if;
      if tg_op <> 'DELETE' and coalesce(n ->> 'category', '') = coalesce(o ->> 'category', '') and (tg_op = 'INSERT' or n ->> 'season' = o ->> 'season')
         and exists (select 1 from requests where id = (n ->> 'request_id')::uuid and status = 'Approved') then return null; end if;
    end if;
  end if;
  perform season_closed_refuse(v_season);
  return null;
end;
$$;
do $do$
declare t text;
begin
  foreach t in array array['finance_purchases', 'finance_funds', 'finance_payments', 'finance_seasons'] loop
    execute format('drop trigger if exists season_closed_guard on public.%I', t);
    execute format('create trigger season_closed_guard after insert or update or delete on public.%I for each row execute function public.season_closed_guard()', t);
  end loop;
end;
$do$;

/** Only a season before this one, and only for whoever changes Finances. */
create or replace function public.season_fixable(p_season text)
returns void
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform require_permission('finances.edit');
  if coalesce(p_season, '') !~ '^\d{4}-\d{4}$' or p_season >= current_season() then raise exception 'That season hasn''t ended.'; end if;
end;
$$;

/** What this season got from the one before, changed by p_by. Made when it isn't there yet. */
create or replace function public.season_carry(p_season text, p_by numeric)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_name text := 'Left over from ' || p_season;
  v_id   uuid;
begin
  select id into v_id from finance_funds where season = current_season() and name = v_name order by position limit 1 for update;
  if v_id is null then
    insert into finance_funds (season, name, kind, expected, received, notes, position, updated_by)
    values (current_season(), v_name, 'Other', p_by, p_by, 'Came after ' || p_season || ' ended',
      coalesce((select max(position) + 1 from finance_funds where season = current_season()), 0), auth.uid());
  else
    update finance_funds set expected = coalesce(expected, 0) + p_by, received = coalesce(received, 0) + p_by, updated_at = now(), updated_by = auth.uid() where id = v_id;
    -- made for late money only, and all of that was taken back
    delete from finance_funds f where f.id = v_id and f.notes = 'Came after ' || p_season || ' ended' and f.received = 0 and f.expected = 0
      and not exists (select 1 from finance_payments where fund_id = f.id) and not exists (select 1 from sponsor_cards where fund_id = f.id);
  end if;
end;
$$;

/**
 * Money that came in, a refund, or a bill after a season ended. p_kind: 'in' { fund | source, amount, on, note }, 'refund' or
 * 'bill' { description, amount, on, category, vendor, subsystem_id | division_id, note }. p_carry: also change what this season
 * got from that one. Returns { table, id }.
 */
create or replace function public.record_late_money(p_season text, p_kind text, p_fields jsonb, p_carry boolean default false)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_amount text := regexp_replace(coalesce(p_fields ->> 'amount', ''), '[$,\s]', '', 'g');
  v_on     text := coalesce(p_fields ->> 'on', '');
  v_what   text := left(trim(coalesce(p_fields ->> 'description', '')), 300);
  v_fund   finance_funds;
  v_id     uuid;
  v_new    uuid;
  v_n      numeric;
begin
  perform season_fixable(p_season);
  if p_kind is null or p_kind not in ('in', 'refund', 'bill') then raise exception 'Pick what it is: money that came in, a refund, or a bill.'; end if;
  if v_amount !~ '^\d{1,9}(\.\d{1,2})?$' or v_amount::numeric <= 0 then raise exception 'Enter an amount more than $0, like 2500 or 2500.50.'; end if;
  if v_on !~ '^\d{4}-\d{2}-\d{2}$' or not is_valid_date(v_on) then raise exception 'Pick the day.'; end if;
  v_n := v_amount::numeric * case when p_kind = 'bill' then -1 else 1 end;   -- what's left over changes by this
  perform set_config('onesolar.season_fix', 'on', true);
  if p_kind = 'in' then
    if nullif(p_fields ->> 'fund', '') is not null then
      select * into v_fund from finance_funds where id = (p_fields ->> 'fund')::uuid and season = p_season;
      if v_fund.id is null then raise exception 'That funding source isn''t in %.', p_season; end if;
    else
      v_what := left(trim(coalesce(p_fields ->> 'source', '')), 120);
      if v_what = '' then raise exception 'Say where it came from.'; end if;
      insert into finance_funds (season, name, kind, expected, position, updated_by)
      values (p_season, v_what, '', v_amount::numeric, coalesce((select max(position) + 1 from finance_funds where season = p_season), 0), auth.uid())
      returning * into v_fund;
      v_new := v_fund.id;
    end if;
    v_what := v_fund.name;
    v_id := add_fund_payment(v_fund.id, v_amount, v_on, p_fields ->> 'note');
  else
    if v_what = '' then raise exception 'Say what it was for.'; end if;
    v_id := save_purchase(null, jsonb_build_object('season', p_season, 'description', v_what, 'amount', case when p_kind = 'refund' then '-' else '' end || v_amount,
      'purchased_on', v_on, 'category', coalesce(p_fields ->> 'category', ''), 'vendor', coalesce(p_fields ->> 'vendor', ''), 'notes', coalesce(p_fields ->> 'note', ''),
      'subsystem_id', coalesce(p_fields ->> 'subsystem_id', ''), 'division_id', coalesce(p_fields ->> 'division_id', ''),
      'dept_status', case when p_kind = 'refund' then 'received' else 'paid' end));
  end if;
  if p_carry then perform season_carry(p_season, v_n); end if;
  insert into season_late (season, change_id, kind, what, amount, happened_on, row_id, new_fund, carried_to, by_user, by_name)
  values (p_season, (select change_id from season_kept where season = p_season), p_kind, v_what, v_amount::numeric, v_on::date, v_id, v_new,
    case when p_carry then current_season() end, auth.uid(), coalesce(my_display_name(), ''));
  perform set_config('onesolar.season_fix', '', true);
  return jsonb_build_object('table', case when p_kind = 'in' then 'payment' else 'purchase' end, 'id', v_id);
end;
$$;

/** Late money that was typed in wrong: it goes again, also from what the next season got of it. */
create or replace function public.take_back_late_money(p_id bigint)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare x season_late;
begin
  perform require_permission('finances.edit');
  select * into x from season_late where id = p_id for update;
  if x.id is null then raise exception 'It was already taken off. Reload the page.'; end if;
  perform season_fixable(x.season);
  if x.carried_to is not null and x.carried_to <> current_season() then raise exception 'It was added to %, which has ended too, so it stays.', x.carried_to; end if;
  perform set_config('onesolar.season_fix', 'on', true);
  if x.kind = 'in' then
    if exists (select 1 from finance_payments where id = x.row_id) then perform delete_fund_payment(x.row_id); end if;
    delete from finance_funds f where f.id = x.new_fund and not exists (select 1 from finance_payments where fund_id = f.id) and not exists (select 1 from sponsor_cards where fund_id = f.id);
  elsif exists (select 1 from finance_purchases where id = x.row_id) then
    perform delete_purchase(x.row_id);
  end if;
  if x.carried_to is not null then perform season_carry(x.season, case when x.kind = 'bill' then x.amount else -x.amount end); end if;
  delete from season_late where id = x.id;
  perform set_config('onesolar.season_fix', '', true);
end;
$$;

-- A finished season's request keeps its category: it isn't picked from this season's list any more.
alter function public.set_request_budget_line(uuid, text, text) rename to set_request_budget_line_079;
create or replace function public.set_request_budget_line(p_request_id uuid, p_line text, p_note text default '')
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_season text := (select season from requests where id = p_request_id);
begin
  if (has_permission('request.order') or has_permission('finances.edit')) and season_closed(v_season) then perform season_closed_refuse(v_season); end if;
  return set_request_budget_line_079(p_request_id, p_line, p_note);
end;
$$;

-- ---- 3. A rename changes this season only ------------------------------------------------------------------------

/** An earlier season's budgets with the names categories have now. Two that were combined since add up. */
create or replace function public.budgets_named_now(p_budgets jsonb, p_season text)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  b    jsonb := p_budgets;
  r    category_renames;
  v_a  jsonb;
  v_t  jsonb;
begin
  for r in select * from category_renames where season > p_season order by id loop
    select coalesce(jsonb_object_agg(k, v), '{}') into v_a from (
      select max(k) as k, to_jsonb(sum(nullif(v, '')::numeric)::text) as v from (
        select case when lower(trim(key)) = lower(trim(r.from_name)) then r.to_name else key end as k, value as v from jsonb_each_text(coalesce(b -> 'amounts', '{}'))) x
      where trim(k) <> '' group by lower(trim(k))) y where v is not null;
    select coalesce(jsonb_object_agg(k, v), '{}') into v_t from (
      select case when lower(trim(key)) = lower(trim(r.from_name)) then r.to_name else key end as k, case when lower(trim(value)) = lower(trim(r.from_name)) then r.to_name else value end as v
      from jsonb_each_text(coalesce(b -> 'parents', '{}'))) x where trim(k) <> '' and trim(v) <> '' and lower(trim(k)) <> lower(trim(v));
    b := b || jsonb_build_object('amounts', v_a, 'parents', v_t);
  end loop;
  return b;
end;
$$;

-- (Each function is long and only these lines change, so the versions in use are edited in place, as 125 did.)
do $do$
declare
  v_fix record;
  v_def text;
begin
  for v_fix in select * from (values
    ('public.rename_category(text, text, boolean)', 'where lower(trim(data ->> ''budget_line'')) = lower(v_from);',
     'where lower(trim(data ->> ''budget_line'')) = lower(v_from) and not season_closed(season);'),
    ('public.rename_category(text, text, boolean)', 'where r.status in (''Approved'', ''Ordered'', ''Received'')',
     'where r.status in (''Approved'', ''Ordered'', ''Received'') and not season_closed(r.season)'),
    ('public.rename_category(text, text, boolean)', 'where request_id is null and lower(trim(category)) = lower(v_from);',
     'where request_id is null and lower(trim(category)) = lower(v_from) and not season_closed(season);'),
    ('public.rename_category(text, text, boolean)', 'perform season_budgets_rename(v_from, v_to);',
     'if lower(v_from) <> lower(v_to) then insert into category_renames (season, from_name, to_name) values (current_season(), v_from, v_to); end if;   -- 138
  perform season_budgets_rename(v_from, v_to);'),
    ('public.season_budgets_rename(text, text)', 'select * from season_budgets for update loop',
     'select * from season_budgets b where not season_closed(b.season) for update loop'),
    ('public.budget_rename_parents(text, text, boolean)', 'where lower(trim(data ->> ''budget_line'')) = v_from;',
     'where lower(trim(data ->> ''budget_line'')) = v_from and not season_closed(season);'),
    -- last season's amounts come over under the names categories have now
    ('public.copy_season_budgets(text)', 'if v_from is null then raise exception ''No budgets were kept for %.'', coalesce(nullif(trim(p_from), ''''), ''that season''); end if;',
     'if v_from is null then raise exception ''No budgets were kept for %.'', coalesce(nullif(trim(p_from), ''''), ''that season''); end if;
  v_from := budgets_named_now(v_from, trim(p_from));   -- 138')
  ) t(fn, old, new) loop
    v_def := pg_get_functiondef(v_fix.fn::regprocedure);
    if (length(v_def) - length(replace(v_def, v_fix.old, ''))) <> length(v_fix.old) then
      raise exception '138: % is not as expected, so nothing was changed.', v_fix.fn;
    end if;
    execute replace(v_def, v_fix.old, v_fix.new);
  end loop;
end;
$do$;

-- ---- 4. The New season page: purchases and money that aren't finished ----------------------------------------------

/** Step 2's choices about Finances (orders.purchases, orders.funds) are only made by someone who changes Finances. */
create or replace function public.season_plan_money()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_was jsonb := case when tg_op = 'UPDATE' then coalesce(old.choices -> 'orders', '{}') else '{}' end;
  v_now jsonb := coalesce(new.choices -> 'orders', '{}');
  k     text;
begin
  if new.choices -> 'orders' is null or has_permission('finances.edit') then return new; end if;
  foreach k in array array['purchases', 'funds'] loop
    if v_now -> k is not distinct from v_was -> k then continue; end if;
    if v_now ? k then raise exception 'Only the Treasurer can choose what happens to last season''s money.' using errcode = '42501'; end if;
    v_now := v_now || jsonb_build_object(k, v_was -> k);   -- left out by a page that doesn't show it
  end loop;
  new.choices := new.choices || jsonb_build_object('orders', v_now);
  return new;
end;
$$;
drop trigger if exists season_plan_money on public.season_plans;
create trigger season_plan_money before insert or update on public.season_plans for each row execute function public.season_plan_money();

alter function public.start_planned_season(text) rename to start_planned_season_107;
/** 107, and 138: purchases never finished (drop, move or leave) and money that isn't coming. Undo puts each back. */
create or replace function public.start_planned_season(p_season text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_plan   jsonb := coalesce((select choices -> 'orders' from season_plans where season = p_season), '{}');
  v_out    jsonb := start_planned_season_107(p_season);   -- checks who, and that it's the next one
  c        season_changes;
  r        record;
begin
  select * into c from season_changes where undone_at is null order by id desc limit 1;
  for r in select p.id, p.dept_status, x.value as choice from finance_purchases p join jsonb_each_text(coalesce(v_plan -> 'purchases', '{}')) x on x.key = p.id::text
    where p.season = c.from_season and p.request_id is null and ledger_step_kind(p.dept_status) = 'pipeline' order by p.id for update of p loop
    if r.choice = 'drop' then
      update finance_purchases set dept_status = 'cancelled', updated_at = now(), updated_by = auth.uid() where id = r.id;
      perform season_note(c.id, 'money_dropped', jsonb_build_array(jsonb_build_object('id', r.id, 'was', r.dept_status)));
    elsif r.choice = 'move' then
      update finance_purchases set season = p_season, updated_at = now(), updated_by = auth.uid() where id = r.id;
      perform season_note(c.id, 'money_moved', jsonb_build_array(jsonb_build_object('id', r.id)));
    end if;
  end loop;
  for r in select f.id, f.expected from finance_funds f join jsonb_each_text(coalesce(v_plan -> 'funds', '{}')) x on x.key = f.id::text and x.value = 'gone'
    where f.season = c.from_season and coalesce(f.expected, 0) > coalesce(f.received, 0) order by f.id for update of f loop
    update finance_funds set expected = coalesce(received, 0), updated_at = now(), updated_by = auth.uid() where id = r.id;
    perform season_note(c.id, 'money_gone', jsonb_build_array(jsonb_build_object('id', r.id, 'was', r.expected)));
  end loop;
  return v_out;
end;
$$;

alter function public.undo_new_season() rename to undo_new_season_128;
create or replace function public.undo_new_season()
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c   season_changes;
  d   jsonb;
  v   text;
  r   record;
begin
  perform require_permission('seasons.manage');
  select * into c from season_changes where undone_at is null order by id desc limit 1;
  d := coalesce((select data from season_applied where change_id = c.id), '{}');
  -- a draft on a category that was renamed since: the budgets of the season before have the name from then
  for r in select from_name, to_name from category_renames where season = c.to_season and at >= c.started_at order by id desc loop
    update requests set data = data || jsonb_build_object('budget_line', r.from_name) where season = c.to_season and lower(trim(data ->> 'budget_line')) = lower(r.to_name);
  end loop;
  v := undo_new_season_128();   -- says why when it can't be undone any more, and then nothing above happened either
  delete from category_renames where season = c.to_season and at >= c.started_at;   -- those names are gone again
  update finance_purchases p set dept_status = x ->> 'was', updated_at = now()
  from jsonb_array_elements(coalesce(d -> 'money_dropped', '[]')) x where p.id = (x ->> 'id')::uuid and p.dept_status = 'cancelled';
  update finance_purchases p set season = c.from_season, updated_at = now()
  from jsonb_array_elements(coalesce(d -> 'money_moved', '[]')) x where p.id = (x ->> 'id')::uuid and p.season = c.to_season;
  update finance_funds f set expected = (x ->> 'was')::numeric, updated_at = now()
  from jsonb_array_elements(coalesce(d -> 'money_gone', '[]')) x where f.id = (x ->> 'id')::uuid and f.expected = coalesce(f.received, 0);
  return v;
end;
$$;

revoke execute on function public.season_closed(text), public.season_finances(text, jsonb), public.season_cards(text), public.season_keep(), public.season_keep_money(),
  public.season_unkeep(), public.season_closed_refuse(text), public.season_closed_guard(), public.season_fixable(text), public.season_plan_money(),
  public.season_carry(text, numeric), public.budgets_named_now(jsonb, text),
  public.set_request_budget_line_079(uuid, text, text), public.start_planned_season_107(text), public.undo_new_season_128() from public, anon, authenticated;
revoke execute on function public.finished_season(text), public.record_late_money(text, text, jsonb, boolean), public.take_back_late_money(bigint),
  public.set_request_budget_line(uuid, text, text), public.start_planned_season(text), public.undo_new_season() from public, anon;
grant execute on function public.finished_season(text), public.record_late_money(text, text, jsonb, boolean), public.take_back_late_money(bigint),
  public.set_request_budget_line(uuid, text, text), public.start_planned_season(text), public.undo_new_season() to authenticated;

select public.migration_done(138, '138_past_seasons.sql');
