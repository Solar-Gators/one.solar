-- 095: three budget fixes.
--   1. Saving any budget dropped budgets.defaultFrom (079), so new requests stopped starting on their Subsystem's
--      budget line and, with no line, skipped the over-budget check. It's kept from now on, and put back if it was lost.
--   2. "Move money" could change the team's total when the two categories sit in different places in the tree (058).
--      The budgets above them now change too, so the total always stays the same.
--   3. A page left open could overwrite budgets someone changed since. Budgets now carry a number (budgets.rev) that
--      goes up with each change; saving from an older one is refused.
select public.migration_begin(95);

-- ---- 1 and 3: whichever function writes the budgets -------------------------------------------------------
create or replace function public.budgets_keep()
returns trigger
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_old jsonb := coalesce(old.value -> 'budgets', '{}');
  v_new jsonb := new.value -> 'budgets';
begin
  if v_new is null or jsonb_typeof(v_new) <> 'object' then return new; end if;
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
revoke execute on function public.budgets_keep() from public, anon, authenticated;
create trigger budgets_keep before update on public.app_settings
  for each row when (new.key = 'workflow') execute function public.budgets_keep();

-- Same as 058, plus: it passes the page's `rev` on to the check above.
create or replace function public.set_budgets(p_budgets jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_clean   jsonb;
  v_bad     text;
  v_parents jsonb := '{}';
  v_amounts jsonb := coalesce(p_budgets -> 'amounts', '{}');
  r record;
  v_sum numeric;
begin
  if not (has_permission('request.order') or has_permission('workflow.edit')) then
    raise exception 'Only the Treasurer can change budgets.';
  end if;
  if jsonb_typeof(coalesce(p_budgets, '{}')) <> 'object' then raise exception 'Budgets must be a JSON object.'; end if;
  select key into v_bad from jsonb_each_text(v_amounts) where value !~ '^\d*\.?\d+$' limit 1;
  if v_bad is not null then raise exception 'The budget for "%" must be a dollar amount of 0 or more.', v_bad; end if;

  if jsonb_typeof(p_budgets -> 'parents') = 'object' then
    if (select count(*) from jsonb_object_keys(p_budgets -> 'parents')) > 500 then raise exception 'Up to 500 sub-categories.'; end if;
    for r in select trim(key) c, trim(value) p from jsonb_each_text(p_budgets -> 'parents') loop
      continue when r.c = '' or r.p = '';
      if length(r.c) > 80 or length(r.p) > 80 then raise exception 'Category names can be at most 80 characters.'; end if;
      if lower(r.c) = lower(r.p) then raise exception '"%" can''t be under itself.', r.c; end if;
      v_parents := v_parents || jsonb_build_object(r.c, r.p);
    end loop;
    -- No loops: nothing is under something that is under it.
    select c into v_bad from (select key c from jsonb_each_text(v_parents)) x
    where lower(trim(c)) in (select budget_below(v_parents, c)) limit 1;
    if v_bad is not null then raise exception '"%" would end up under itself. Pick another category to put it under.', v_bad; end if;
  end if;

  -- With the switch on, sub-budgets have to fit in their parent's budget.
  if coalesce((p_budgets -> 'block') = 'true'::jsonb, false) then
    for r in select distinct lower(trim(value)) p from jsonb_each_text(v_parents) loop
      select sum(a.value::numeric) into v_sum
      from jsonb_each_text(v_amounts) a
      where lower(trim(a.key)) in (select lower(trim(key)) from jsonb_each_text(v_parents) where lower(trim(value)) = r.p);
      if v_sum is not null and exists (select 1 from jsonb_each_text(v_amounts) a where lower(trim(a.key)) = r.p and a.value::numeric < v_sum) then
        raise exception 'The budgets under "%" add up to $%, more than its own $%. Raise its budget first, or lower theirs.',
          (select key from jsonb_each_text(v_amounts) where lower(trim(key)) = r.p limit 1), to_char(v_sum, 'FM999,999,990.00'),
          (select to_char(value::numeric, 'FM999,999,990.00') from jsonb_each_text(v_amounts) where lower(trim(key)) = r.p limit 1);
      end if;
    end loop;
  end if;

  v_clean := jsonb_build_object(
    'field', coalesce(p_budgets ->> 'field', ''),
    'amounts', v_amounts,
    'block', coalesce((p_budgets -> 'block') = 'true'::jsonb, false),
    'parents', v_parents,
    'order', coalesce((select jsonb_agg(v) from jsonb_array_elements_text(
                         case when jsonb_typeof(p_budgets -> 'order') = 'array' then p_budgets -> 'order' else '[]' end) v
                       where trim(v) <> ''), '[]'))
    || case when jsonb_typeof(p_budgets -> 'rev') = 'number' then jsonb_build_object('rev', p_budgets -> 'rev') else '{}'::jsonb end;
  insert into app_settings (key, value, updated_at, updated_by)
  values ('workflow', jsonb_build_object('rules', '[]'::jsonb, 'budgets', v_clean), now(), auth.uid())
  on conflict (key) do update set value = app_settings.value || jsonb_build_object('budgets', v_clean), updated_at = now(), updated_by = auth.uid();
end;
$$;

-- ---- 2. Moving money keeps the team's total ---------------------------------------------------------------
/** What the categories under this one have been given: each budget once (one under a budgeted one is already part of it). */
create or replace function public.budget_given(p_amounts jsonb, p_parents jsonb, p_name text)
returns numeric
language sql immutable set search_path = public, pg_temp
as $$
  with has as (select lower(trim(key)) n, value::numeric v from jsonb_each_text(p_amounts) where value ~ '^\d*\.?\d+$'),
  under as (select b n from budget_below(p_parents, p_name) b)
  select coalesce(sum(h.v), 0) from has h
  where h.n in (select n from under) and h.n <> lower(trim(p_name))
    and not exists (select 1 from budget_above(p_parents, h.n) a
                    where a.name <> h.n and a.name <> lower(trim(p_name)) and a.name in (select n from under) and a.name in (select n from has));
$$;
revoke execute on function public.budget_given(jsonb, jsonb, text) from public, anon, authenticated;

/**
 * Move p_amount of budget from one category to another (made if it has none), and keep a record. The budgets above
 * each one, up to the category they share, change by the same amount. To a category under it: the money was already
 * part of the one above, so that one's own budget stays and only what isn't given out yet can move (and back up again).
 */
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
  if not (has_permission('request.order') or has_permission('workflow.edit')) then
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

-- ---- Put back what was lost -------------------------------------------------------------------------------
do $$
declare
  v_b    jsonb := (select value -> 'budgets' from app_settings where key = 'workflow');
  v_from text;
begin
  if v_b is null or v_b ->> 'field' is distinct from 'budget_line' or coalesce(v_b ->> 'defaultFrom', '') <> '' then return; end if;
  -- The dropdown it started from: the one whose answers most often are the budget line. Usually Subsystem.
  select f ->> 'key' into v_from
  from app_settings s, jsonb_array_elements(case when jsonb_typeof(s.value -> 'requestFields') = 'array' then s.value -> 'requestFields' else '[]' end) f
  cross join lateral (
    select count(*) n from requests r
    where trim(coalesce(r.data ->> 'budget_line', '')) <> ''
      and lower(trim(r.data ->> 'budget_line')) = lower(trim(form_value(to_jsonb(r), f ->> 'key')))) m
  where s.key = 'form' and (f ->> 'key' = 'subsystem' or f ->> 'type' = 'select') and m.n > 0
  order by m.n desc, (f ->> 'key' = 'subsystem') desc limit 1;
  update app_settings set value = jsonb_set(value, '{budgets,defaultFrom}', to_jsonb(coalesce(v_from, 'subsystem'))) where key = 'workflow';
  -- Requests saved without a line meanwhile get the one they would have started on (079's trigger fills it in).
  update requests set data = data where trim(coalesce(data ->> 'budget_line', '')) = '';
end;
$$;
update app_settings set value = value where key = 'workflow' and value ? 'budgets';   -- gives the budgets their first number

select public.migration_done(95, '095_budget_fixes.sql');
