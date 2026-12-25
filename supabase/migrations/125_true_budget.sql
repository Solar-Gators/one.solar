select public.migration_begin(125);

-- =============================================================================
-- 125: budget amounts are only for people who can see Finances
-- =============================================================================
--
--   Who can see Finances: "See finances" or "Edit finances" (sees_finances below).
--   They see each budget, what's used and what's left, added up by the database in one place (budget_counted, budget_use):
--   the same sum the approval check uses, with the Treasurer's own purchases in it.
--   Everyone else is told one thing: by how much a request would go over (budget_over, budget_over_if). Never the budget,
--   what's used or what's left. The approval check says no more than that either, to anyone.
--
--   Where the amounts could be read before, and what happens to it:
--     app_settings, key 'workflow'   only for people who see Finances. Everyone else reads 'workflow_open': the same row with
--                                    the amounts blank (approval rules and category names stay), kept up to date by a trigger.
--     settings_history               versions of 'workflow' only for people who see Finances
--     season_budgets, budget_moves   the same (before: also "Place orders" and "Edit approval rules")
--     move_budget, copy_season_budgets   their messages say amounts, so they need "See finances" too
--     update_settings ('workflow'), set_budgets, rename_category   write the budgets: the same, so nobody blanks amounts they can't see
--
--   For an hour after this runs, members can still read the 'workflow' row: the pages that are live now read it, and the
--   new ones follow about 15 minutes later. (Without it, those pages lose the budget lines to pick from.)
-- =============================================================================

create or replace function public.sees_finances()
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select has_permission('finances.view') or has_permission('finances.edit') $$;

/** The hour in which pages from before this update still get what they read. */
create or replace function public.old_pages_still_open()
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select applied_at > now() - interval '1 hour' from schema_migrations where name ~ '^\d+_true_budget\.sql$'), false) $$;

-- ---- who can read the amounts ------------------------------------------------------------------------------------

alter policy "signed-in read" on public.app_settings using (
  key in ('general', 'appearance', 'onesolar')
  or ((select is_member()) and (key <> 'workflow' or (select sees_finances()) or (select old_pages_still_open()))));
alter policy "signed-in read" on public.settings_history using ((select is_member()) and (key <> 'workflow' or (select sees_finances())));
alter policy "finances readers" on public.season_budgets using ((select sees_finances()));
alter policy "finances readers" on public.budget_moves using ((select sees_finances()));

/** 'workflow' without the amounts: every category keeps its name, with '' for its budget. `hidden`: the page and budgets_keep know. */
create or replace function public.workflow_without_amounts(p_value jsonb)
returns jsonb
language sql immutable set search_path = public, pg_temp
as $$
  select case when jsonb_typeof(p_value -> 'budgets') = 'object' then
    p_value || jsonb_build_object('budgets', (p_value -> 'budgets') || jsonb_build_object('hidden', true, 'amounts',
      (select coalesce(jsonb_object_agg(k, ''), '{}') from jsonb_object_keys(coalesce(p_value -> 'budgets' -> 'amounts', '{}')) k)))
    else p_value end;
$$;

create or replace function public.keep_workflow_open()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  insert into app_settings (key, value, updated_at, updated_by)
  values ('workflow_open', workflow_without_amounts(new.value), new.updated_at, new.updated_by)
  on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
  return null;
end;
$$;

-- the settings history keeps the real row, not its copy
drop trigger app_settings_history on public.app_settings;
create trigger app_settings_history after insert or update on public.app_settings
  for each row when (new.key <> 'workflow_open') execute function public.record_settings_version();
-- the copy has the time of the real one (saving checks it), so it isn't stamped again
drop trigger touch_updated_at on public.app_settings;
create trigger touch_updated_at before update on public.app_settings
  for each row when (new.key <> 'workflow_open') execute function public.touch_updated_at();
create trigger keep_workflow_open after insert or update on public.app_settings
  for each row when (new.key = 'workflow') execute function public.keep_workflow_open();

insert into public.app_settings (key, value, updated_at, updated_by)
select 'workflow_open', public.workflow_without_amounts(value), updated_at, updated_by from public.app_settings where key = 'workflow';

-- 095, plus: someone who can't see the amounts saves the approval rules; the budgets stay as they are
create or replace function public.budgets_keep()
returns trigger
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_old jsonb := coalesce(old.value -> 'budgets', '{}');
  v_new jsonb := new.value -> 'budgets';
begin
  if v_new is null or jsonb_typeof(v_new) <> 'object' then return new; end if;
  if v_new ? 'hidden' then   -- 125
    new.value := case when old.value ? 'budgets' then jsonb_set(new.value, '{budgets}', v_old) else new.value - 'budgets' end;
    return new;
  end if;
  -- (no number: a page from before this migration, or a script)
  if v_new ? 'rev' and v_new -> 'rev' is distinct from coalesce(v_old -> 'rev', '0') then
    raise exception 'The budgets were changed after this page was opened. Reload the page, then make your change again.' using errcode = 'OS409';
  end if;
  if coalesce(v_new ->> 'defaultFrom', '') = '' then
    v_new := (v_new - 'defaultFrom') || case
      when coalesce(v_old ->> 'defaultFrom', '') <> '' then jsonb_build_object('defaultFrom', v_old -> 'defaultFrom')
      when v_new ->> 'field' = 'budget_line' then '{"defaultFrom": "subsystem"}'::jsonb
      else '{}'::jsonb end;
  end if;
  v_new := (v_new - 'rev') || jsonb_build_object('rev',
    coalesce((v_old ->> 'rev')::int, 0) + case when (v_new - 'rev') is distinct from (v_old - 'rev') then 1 else 0 end);
  new.value := jsonb_set(new.value, '{budgets}', v_new);
  return new;
end;
$$;

-- ---- adding up ---------------------------------------------------------------------------------------------------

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
 * p_except: a request to leave out (the one being edited). Only for people who see Finances.
 */
create or replace function public.budget_use(p_except uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_b jsonb := (select value -> 'budgets' from app_settings where key = 'workflow');
begin
  if not sees_finances() then raise exception using errcode = '42501', message = 'Only people who can see Finances see the budgets.'; end if;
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

/**
 * The first budget (its own category's, then the ones above it) that p_total more on p_line would put over, and by how much:
 * { name, over }, or null when it fits. Leaves p_except out. p_waiting: requests still waiting for approval count too.
 */
create or replace function public.budget_over_by(p_line text, p_total numeric, p_season text, p_except uuid, p_waiting boolean)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_b       jsonb := (select value -> 'budgets' from app_settings where key = 'workflow');
  v_field   text := v_b ->> 'field';
  v_line    text := trim(coalesce(p_line, ''));
  v_amounts jsonb := coalesce(v_b -> 'amounts', '{}');
  v_parents jsonb := coalesce(v_b -> 'parents', '{}');
  v_cat     record;
  v_label   text;
  v_amount  numeric;
  v_over    numeric;
begin
  if coalesce(v_field, '') = '' or v_line = '' then return null; end if;
  -- 097: an earlier season is checked against its own budgets (none kept: not checked)
  if coalesce(p_season, '') not in ('', current_season()) then
    select coalesce(s.budgets -> 'amounts', '{}'), coalesce(s.budgets -> 'parents', '{}') into v_amounts, v_parents
    from season_budgets s where s.season = p_season;
    if not found then return null; end if;
  end if;
  for v_cat in select name from budget_above(v_parents, v_line) order by depth loop
    v_amount := null;
    select a.key, a.value::numeric into v_label, v_amount from jsonb_each_text(v_amounts) a
    where lower(trim(a.key)) = v_cat.name and a.value ~ '^\d*\.?\d+$' limit 1;
    continue when v_amount is null;
    select coalesce(sum(c.used + case when p_waiting then c.pending else 0 end), 0) + p_total - v_amount into v_over
    from budget_counted(v_field, p_season, p_except) c
    where c.line = v_cat.name or c.line in (select budget_below(v_parents, v_cat.name));
    if v_over > 0 then
      return jsonb_build_object('over', round(v_over, 2),
        'name', v_label || case when v_cat.name <> lower(v_line) then format(' (which %s is under)', v_line) else '' end);
    end if;
  end loop;
  return null;
end;
$$;

/** Which of these requests go over a budget, and by how much: [{ id, name, over }]. Only requests the person may open. */
create or replace function public.budget_over(p_requests uuid[])
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_field text := (select value -> 'budgets' ->> 'field' from app_settings where key = 'workflow');
begin
  if not is_member() then raise exception using errcode = '42501', message = 'Only team members can check a budget.'; end if;
  if cardinality(p_requests) > 500 then raise exception 'Up to 500 requests at a time.'; end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object('id', x.id) || x.o), '[]') from (
      select r.id, budget_over_by(request_category(r.id, v_field), request_total(r.id), r.season, r.id, false) o
      from requests r
      where r.id = any(p_requests) and r.season = current_season()
        and (r.status <> 'Draft' or r.created_by = auth.uid() or has_permission('request.review') or has_permission('request.order'))) x
    where x.o is not null);
end;
$$;

/** The request form: would p_total on p_line go over? { name, over } or null. p_except: the request being edited. */
create or replace function public.budget_over_if(p_line text, p_total numeric, p_except uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not is_member() then raise exception using errcode = '42501', message = 'Only team members can check a budget.'; end if;
  if coalesce(p_total, 0) <= 0 then return null; end if;
  return budget_over_by(p_line, p_total, current_season(), p_except, true);
end;
$$;

-- 097's check for approving, adding up with budget_counted. It says only by how much: the message reaches approvers who
-- can't see Finances.
create or replace function public.budget_problem(p_request_id uuid)
returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_b  jsonb := (select value -> 'budgets' from app_settings where key = 'workflow');
  v_o  jsonb;
begin
  if (v_b -> 'block') is distinct from 'true'::jsonb or coalesce(v_b ->> 'field', '') = '' then return null; end if;
  select budget_over_by(request_category(r.id, v_b ->> 'field'), request_total(r.id), r.season, r.id, false) into v_o
  from requests r where r.id = p_request_id;
  return format('This would put %s $%s over budget.', v_o ->> 'name', to_char((v_o ->> 'over')::numeric, 'FM999,999,990.00'))
    where v_o is not null;
end;
$$;

-- ---- 095 and 097, plus: only for people who see Finances (their messages say amounts) ----------------------------

create or replace function public.move_budget(p_from text, p_to text, p_amount numeric, p_note text default '')
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_b      jsonb;
  v_amts   jsonb;
  v_tree   jsonb;
  v_from   text := trim(coalesce(p_from, ''));
  v_to     text := trim(coalesce(p_to, ''));
  v_fkey   text;
  v_tkey   text;
  v_have   numeric;
  v_free   numeric;
  v_amt    numeric := round(coalesce(p_amount, 0), 2);
  v_upfrom text[];
  v_upto   text[];
  r record;
begin
  if not (sees_finances() and (has_permission('request.order') or has_permission('workflow.edit'))) then
    raise exception 'Only the Treasurer can change budgets.';
  end if;
  select value -> 'budgets' into v_b from app_settings where key = 'workflow' for update;
  v_b := coalesce(v_b, '{}');
  v_amts := coalesce(v_b -> 'amounts', '{}');
  v_tree := coalesce(v_b -> 'parents', '{}');
  if v_from = '' or v_to = '' or lower(v_from) = lower(v_to) then raise exception 'Pick two different categories.'; end if;
  if length(v_to) > 80 then raise exception 'Category names can be at most 80 characters.'; end if;
  if v_amt <= 0 then raise exception 'Move an amount more than $0.'; end if;
  if length(coalesce(p_note, '')) > 500 then raise exception 'Keep the reason under 500 characters.'; end if;
  select key, value::numeric into v_fkey, v_have from jsonb_each_text(v_amts) where lower(trim(key)) = lower(v_from) limit 1;
  if v_fkey is null then raise exception '"%" has no budget to move from.', v_from; end if;
  if v_have < v_amt then
    raise exception '"%" only has $% of budget.', v_fkey, to_char(v_have, 'FM999,999,990.00');
  end if;
  select key into v_tkey from jsonb_each_text(v_amts) where lower(trim(key)) = lower(v_to) limit 1;

  v_upfrom := array(select name from budget_above(v_tree, v_from));   -- each includes the category itself
  v_upto := array(select name from budget_above(v_tree, v_to));
  if lower(v_from) = any(v_upto) then
    v_free := v_have - budget_given(v_amts, v_tree, v_from);
    if v_free < v_amt then
      raise exception '"%" only has $% that isn''t already given to the categories under it.', v_fkey, to_char(greatest(v_free, 0), 'FM999,999,990.00');
    end if;
  end if;
  -- No budget of its own yet: it starts from what the ones under it add up to.
  if v_tkey is null then
    v_tkey := v_to;
    v_amts := v_amts || jsonb_build_object(v_to, to_char(budget_given(v_amts, v_tree, v_to), 'FM999999990.00'));
  end if;
  for r in select key k, value::numeric v, lower(trim(key)) n from jsonb_each_text(v_amts) loop
    if r.n = any(v_upfrom) and not r.n = any(v_upto) then
      if r.v < v_amt then
        raise exception '"%" is above "%" and only has $% of budget. Fix its budget first.', r.k, v_fkey, to_char(r.v, 'FM999,999,990.00');
      end if;
      v_amts := v_amts || jsonb_build_object(r.k, to_char(r.v - v_amt, 'FM999999990.00'));
    elsif r.n = any(v_upto) and not r.n = any(v_upfrom) then
      v_amts := v_amts || jsonb_build_object(r.k, to_char(r.v + v_amt, 'FM999999990.00'));
    end if;
  end loop;
  -- through set_budgets, so the same checks apply (sub-budgets fitting their parent, with the switch on)
  perform set_budgets(v_b || jsonb_build_object('amounts', v_amts));
  insert into budget_moves (season, from_name, to_name, amount, note, moved_by, moved_by_name)
  values (coalesce(current_season(), ''), v_fkey, coalesce(v_tkey, v_to), v_amt, trim(coalesce(p_note, '')), auth.uid(), coalesce(my_name(), ''));
end;
$$;

create or replace function public.copy_season_budgets(p_from text)
returns int
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_b    jsonb;
  v_from jsonb;
  v_amts jsonb;
  v_tree jsonb;
  r record;
  v_n int := 0;
begin
  if not (sees_finances() and (has_permission('request.order') or has_permission('workflow.edit'))) then
    raise exception 'Only the Treasurer can change budgets.';
  end if;
  select budgets into v_from from season_budgets where season = trim(coalesce(p_from, ''));
  if v_from is null then raise exception 'No budgets were kept for %.', coalesce(nullif(trim(p_from), ''), 'that season'); end if;
  select value -> 'budgets' into v_b from app_settings where key = 'workflow' for update;
  v_amts := coalesce(v_b -> 'amounts', '{}');
  v_tree := coalesce(v_b -> 'parents', '{}');
  for r in select key, value from jsonb_each_text(coalesce(v_from -> 'amounts', '{}')) loop
    continue when exists (select 1 from jsonb_object_keys(v_amts) k where lower(trim(k)) = lower(trim(r.key)));
    v_amts := v_amts || jsonb_build_object(r.key, r.value);
    v_n := v_n + 1;
  end loop;
  -- where a category sat, unless it has a place now or that would put it under itself
  for r in select key, value from jsonb_each_text(coalesce(v_from -> 'parents', '{}')) loop
    continue when exists (select 1 from jsonb_object_keys(v_tree) k where lower(trim(k)) = lower(trim(r.key)))
      or lower(trim(r.key)) in (select name from budget_above(v_tree, r.value));
    v_tree := v_tree || jsonb_build_object(r.key, r.value);
  end loop;
  perform set_budgets(v_b || jsonb_build_object('amounts', v_amts, 'parents', v_tree,
    'order', case when coalesce(v_b -> 'order', '[]') = '[]' then coalesce(v_from -> 'order', '[]') else v_b -> 'order' end));
  return v_n;
end;
$$;

-- The other ways to write the budgets: nobody blanks or replaces amounts they can't see. (The current versions are edited in
-- place: each is long, and only this line changes.)
do $do$
declare
  v_fix record;
  v_def text;
begin
  for v_fix in select * from (values
    -- the approval rules: budgets_keep puts the real budgets back, whatever was sent
    ('public.update_settings(text, jsonb)', 'perform require_permission(''workflow.edit'');',
     'perform require_permission(''workflow.edit'');
    if not sees_finances() then   -- 125
      p_value := (p_value - ''budgets'') || case when exists (select 1 from app_settings where key = ''workflow'' and value ? ''budgets'')
        then ''{"budgets": {"hidden": true}}''::jsonb else ''{}''::jsonb end;
    end if;'),
    ('public.set_budgets(jsonb)', 'if not (has_permission(''request.order'') or has_permission(''workflow.edit'')) then',
     'if not (sees_finances() and (has_permission(''request.order'') or has_permission(''workflow.edit''))) then'),
    ('public.rename_category(text, text, boolean)', 'if not (has_permission(''request.order'') or has_permission(''workflow.edit'')) then',
     'if not (sees_finances() and (has_permission(''request.order'') or has_permission(''workflow.edit''))) then')
  ) t(fn, old, new) loop
    v_def := pg_get_functiondef(v_fix.fn::regprocedure);
    if (length(v_def) - length(replace(v_def, v_fix.old, ''))) <> length(v_fix.old) then
      raise exception '125: % is not as expected, so nothing was changed.', v_fix.fn;
    end if;
    execute replace(v_def, v_fix.old, v_fix.new);
  end loop;
end;
$do$;

revoke execute on function public.sees_finances(), public.old_pages_still_open(), public.budget_use(uuid), public.budget_over(uuid[]),
  public.budget_over_if(text, numeric, uuid) from public, anon;
grant execute on function public.sees_finances(), public.old_pages_still_open(), public.budget_use(uuid), public.budget_over(uuid[]),
  public.budget_over_if(text, numeric, uuid) to authenticated;   -- the first two: the read rules ask them
revoke execute on function public.budget_counted(text, text, uuid), public.budget_over_by(text, numeric, text, uuid, boolean),
  public.keep_workflow_open(), public.workflow_without_amounts(jsonb) from public, anon, authenticated;

select public.migration_done(125, '125_true_budget.sql');
