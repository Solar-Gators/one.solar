select public.migration_begin(111);

-- 111: one number for "how much of this budget is used", for everyone.
--
-- The pages added it up themselves from the requests and the Treasurer's own purchases. Members may not read those
-- purchases, so theirs left them out and showed more money than there was. The pages also ignored a category the
-- Treasurer chose for a request (020), which the approval check counts. Now the database adds it up in one place
-- (budget_counted), used both by the approval check and by budget_use(), which the pages show.
--
-- Members see totals per budgeted category only: no purchase, description, vendor or date, and nothing for a category
-- without a budget. Who may read finance_purchases doesn't change. Old pages keep working (nothing is removed).

/** What counts toward the budgets of a season, by category (lower-cased): used = approved or bought, pending = waiting for approval. */
create or replace function public.budget_counted(p_field text, p_season text, p_except uuid default null)
returns table (line text, used numeric, pending numeric)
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
  ) x
  where x.line <> ''
  group by x.line;
$$;

/**
 * This season's budgets and what's used of each, categories under it included (058): [{ value, amount, used, pending }].
 * p_except: a request to leave out (the one being edited). Members.
 */
create or replace function public.budget_use(p_except uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_b jsonb := (select value -> 'budgets' from app_settings where key = 'workflow');
begin
  if not is_member() then raise exception using errcode = '42501', message = 'Only team members can see the budgets.'; end if;
  if coalesce(v_b ->> 'field', '') = '' then return '[]'; end if;
  return (
    with counted as materialized (select * from budget_counted(v_b ->> 'field', current_season(), p_except))
    select coalesce(jsonb_agg(jsonb_build_object('value', a.key, 'amount', a.value::numeric, 'used', u.used, 'pending', u.pending) order by a.key), '[]')
    from jsonb_each_text(coalesce(v_b -> 'amounts', '{}')) a
    cross join lateral (
      select coalesce(sum(c.used), 0) used, coalesce(sum(c.pending), 0) pending from counted c
      where c.line = lower(trim(a.key)) or c.line in (select budget_below(v_b -> 'parents', a.key))) u
    where a.value ~ '^\d*\.?\d+$');
end;
$$;

-- 097's over-budget check, adding up with budget_counted
create or replace function public.budget_problem(p_request_id uuid)
returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_b       jsonb := (select value -> 'budgets' from app_settings where key = 'workflow');
  v_req     jsonb := (select to_jsonb(r) from requests r where r.id = p_request_id);
  v_field   text := v_b ->> 'field';
  v_parents jsonb := coalesce(v_b -> 'parents', '{}');
  v_value   text;
  v_this    numeric := request_total(p_request_id);
  v_cat     record;
  v_names   text[];
  v_label   text;
  v_amount  numeric;
  v_used    numeric;
begin
  -- 097: a request from an earlier season is checked against that season's budgets (none kept: not checked)
  if coalesce(v_req ->> 'season', '') not in ('', current_season()) then
    v_b := v_b || jsonb_build_object('amounts', '{}'::jsonb) || coalesce(
      (select jsonb_build_object('amounts', s.budgets -> 'amounts', 'parents', coalesce(s.budgets -> 'parents', '{}'))
       from season_budgets s where s.season = v_req ->> 'season'), '{}');
    v_parents := coalesce(v_b -> 'parents', '{}');
  end if;
  if v_b is null or coalesce(v_field, '') = '' or (v_b -> 'block') is distinct from 'true'::jsonb then return null; end if;
  v_value := request_category(p_request_id, v_field);
  if v_value = '' then return null; end if;
  for v_cat in select name from budget_above(v_parents, v_value) order by depth loop
    select a.key, a.value::numeric into v_label, v_amount
    from jsonb_each_text(coalesce(v_b -> 'amounts', '{}')) a
    where lower(trim(a.key)) = v_cat.name and a.value ~ '^\d*\.?\d+$' limit 1;
    continue when v_amount is null;
    v_names := array(select v_cat.name union select budget_below(v_parents, v_cat.name));
    select coalesce(sum(c.used), 0) into v_used
    from budget_counted(v_field, v_req ->> 'season', p_request_id) c where c.line = any(v_names);
    if v_used + v_this > v_amount then
      return format('Approving this would put %s over its budget: $%s used + $%s = $%s of $%s.',
        v_label || case when v_cat.name <> lower(trim(v_value)) then format(' (which %s is under)', v_value) else '' end,
        to_char(v_used, 'FM999,999,990.00'), to_char(v_this, 'FM999,999,990.00'),
        to_char(v_used + v_this, 'FM999,999,990.00'), to_char(v_amount, 'FM999,999,990.00'));
    end if;
    v_amount := null;
  end loop;
  return null;
end;
$$;

revoke execute on function public.budget_counted(text, text, uuid) from public, anon, authenticated;
revoke execute on function public.budget_use(uuid) from public, anon;
grant execute on function public.budget_use(uuid) to authenticated;

select public.migration_done(111, '111_true_budget.sql');
