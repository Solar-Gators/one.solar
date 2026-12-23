-- 097: budgets belong to a season.
--   * Starting a new season used to leave last year's budgets in place, as if they were this year's, and gave earlier
--     seasons whatever the budgets are today. Now the old season's budgets are filed away when the season changes, the
--     new one starts with the same categories and no amounts, and "Copy last season's amounts" fills them in.
--   * The budgets in use stay where they are (app_settings, workflow.budgets), always for the current season.
--   * A Space shows what its whole subsystem has ordered this season (pm_subsystem_spend), not only linked orders.
--   Nothing changes on the day this runs: this season keeps its budgets.
select public.migration_begin(97);

create table public.season_budgets (
  season    text primary key check (length(season) between 1 and 40),
  budgets   jsonb not null check (jsonb_typeof(budgets) = 'object'),   -- { field, amounts, parents, order, block }
  saved_at  timestamptz not null default now()
);
alter table public.season_budgets enable row level security;
create policy "finances readers" on public.season_budgets for select to authenticated
  using (has_permission('finances.view') or has_permission('finances.edit') or has_permission('request.order') or has_permission('workflow.edit'));
revoke all on public.season_budgets from anon, authenticated;
grant select on public.season_budgets to authenticated;

/** The season changed: file the old one's budgets, and bring out the new one's (or start it with no amounts). */
create or replace function public.season_budgets_switch()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_old text := trim(coalesce(old.value ->> 'season', ''));
  v_new text := trim(coalesce(new.value ->> 'season', ''));
  v_b   jsonb;
  v_kept jsonb;
begin
  if v_old = v_new or v_old = '' or v_new = '' then return null; end if;
  select value -> 'budgets' into v_b from app_settings where key = 'workflow' for update;
  if v_b is null then return null; end if;
  if coalesce(v_b -> 'amounts', '{}') <> '{}' then
    insert into season_budgets (season, budgets) values (v_old, v_b - 'rev')
    on conflict (season) do update set budgets = excluded.budgets, saved_at = now();
  end if;
  select budgets into v_kept from season_budgets where season = v_new;   -- gone back to a season that had some
  update app_settings set value = jsonb_set(value, '{budgets}', (v_b - 'rev') || jsonb_build_object('amounts', '{}'::jsonb)
      || case when v_kept is null then '{}'::jsonb
         else jsonb_build_object('amounts', coalesce(v_kept -> 'amounts', '{}'), 'parents', coalesce(v_kept -> 'parents', '{}'),
                                 'order', coalesce(v_kept -> 'order', '[]')) end),
    updated_at = now(), updated_by = auth.uid()
  where key = 'workflow';
  delete from season_budgets where season = v_new;   -- they're the live ones again
  return null;
end;
$$;
revoke execute on function public.season_budgets_switch() from public, anon, authenticated;
create trigger season_budgets_switch after update on public.app_settings
  for each row when (new.key = 'general' and old.value ->> 'season' is distinct from new.value ->> 'season')
  execute function public.season_budgets_switch();

/**
 * Copy an earlier season's budget amounts into this one: only categories without an amount yet, so nothing the
 * Treasurer already set is changed. Returns how many were filled in.
 */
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
  if not (has_permission('request.order') or has_permission('workflow.edit')) then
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
revoke execute on function public.copy_season_budgets(text) from public, anon;
grant execute on function public.copy_season_budgets(text) to authenticated;

/** A category was renamed (or combined, or deleted into the one above it): the same in the filed seasons. */
create or replace function public.season_budgets_rename(p_from text, p_to text)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  s season_budgets;
  v_f text := lower(trim(p_from));
  v_t text := lower(trim(p_to));
  v_amts jsonb;
  v_sum numeric;
begin
  if v_f = '' or v_t = '' then return; end if;
  for s in select * from season_budgets for update loop
    v_amts := coalesce(s.budgets -> 'amounts', '{}');
    -- into the one it's under: that budget already includes it
    select sum(value::numeric) into v_sum from jsonb_each_text(v_amts)
    where value ~ '^\d*\.?\d+$' and (lower(trim(key)) = v_t or (lower(trim(key)) = v_f
      and not (v_t <> v_f and v_t in (select name from budget_above(coalesce(s.budgets -> 'parents', '{}'), p_from))
               and exists (select 1 from jsonb_object_keys(v_amts) k where lower(trim(k)) = v_t))));
    v_amts := coalesce((select jsonb_object_agg(key, value) from jsonb_each(v_amts) where lower(trim(key)) not in (v_f, v_t)), '{}');
    if v_sum is not null then v_amts := v_amts || jsonb_build_object(trim(p_to), to_char(v_sum, 'FM999999990.00')); end if;
    update season_budgets set budgets = s.budgets || jsonb_build_object('amounts', v_amts,
      'order', coalesce((select jsonb_agg(case when lower(trim(v)) = v_f then trim(p_to) else v end order by i)
                         from jsonb_array_elements_text(coalesce(s.budgets -> 'order', '[]')) with ordinality t(v, i)
                         where not (lower(trim(v)) = v_f and v_t <> v_f and exists (select 1 from jsonb_array_elements_text(s.budgets -> 'order') o where lower(trim(o)) = v_t))), '[]'),
      'parents', coalesce((select jsonb_object_agg(c, p) from (
          select case when lower(trim(key)) = v_f then trim(p_to) else key end c, case when lower(trim(value)) = v_f then trim(p_to) else value end p,
                 lower(trim(key)) = v_f moved
          from jsonb_each_text(coalesce(s.budgets -> 'parents', '{}'))) x
        where lower(trim(c)) <> lower(trim(p))
          and not (moved and v_t <> v_f)   -- combined: the one it went into keeps its own place
        ), '{}') || case when v_f <> v_t and not exists (select 1 from jsonb_object_keys(coalesce(s.budgets -> 'parents', '{}')) k where lower(trim(k)) = v_t)
                          and not exists (select 1 from jsonb_object_keys(coalesce(s.budgets -> 'amounts', '{}')) k where lower(trim(k)) = v_t)
          then coalesce((select jsonb_build_object(trim(p_to), value) from jsonb_each_text(coalesce(s.budgets -> 'parents', '{}'))
                         where lower(trim(key)) = v_f and lower(trim(value)) <> v_t limit 1), '{}') else '{}'::jsonb end)
    where season = s.season;
  end loop;
end;
$$;
revoke execute on function public.season_budgets_rename(text, text) from public, anon, authenticated;

-- 079's rename_category, earlier seasons included
create or replace function public.rename_category(p_from text, p_to text, p_drop_budget boolean default false)
returns int
language plpgsql security definer set search_path = public, pg_temp
as $$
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
  if not (has_permission('request.order') or has_permission('workflow.edit')) then
    raise exception 'Only the Treasurer can change budgets.';
  end if;
  if v_from = '' or v_to = '' then raise exception 'Give the category a name.'; end if;
  if length(v_to) > 80 then raise exception 'Category names can be at most 80 characters.'; end if;

  if v_field = 'budget_line' then
    -- 079: the request holds its budget line, in every status.
    update requests set data = data || jsonb_build_object('budget_line', v_to), updated_at = now()
    where lower(trim(data ->> 'budget_line')) = lower(v_from);
    get diagnostics v_moved = row_count;
  else
    -- Requests: point their ledger line at the new category ('' when that's their own answer).
    with moved as (
      insert into finance_purchases (request_id, season, category, updated_by)
      select r.id, r.season,
             case when lower(trim(form_value(to_jsonb(r), v_field))) = lower(v_to) then '' else v_to end, auth.uid()
      from requests r
      where r.status in ('Approved', 'Ordered', 'Received')
        and lower(trim(request_category(r.id, v_field))) = lower(v_from)
      on conflict (request_id) do update set category = excluded.category, updated_at = now(), updated_by = auth.uid()
      returning 1)
    select count(*) into v_moved from moved;
  end if;
  -- Purchases added on Finances.
  update finance_purchases set category = v_to, updated_at = now(), updated_by = auth.uid()
  where request_id is null and lower(trim(category)) = lower(v_from);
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
  perform season_budgets_rename(v_from, v_to);   -- 097: requests of every season were renamed, so earlier seasons' budgets are too
  return v_moved;
end;
$$;

-- 058's over-budget check, by the request's own season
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
    select coalesce(sum(request_total(r.id)), 0) into v_used
    from requests r
    where r.id <> p_request_id and r.season = (v_req ->> 'season') and r.status in ('Approved', 'Ordered', 'Received')
      and lower(trim(request_category(r.id, v_field))) = any(v_names);
    v_used := v_used + coalesce((
      select sum(amount) from finance_purchases
      where request_id is null and dept_status <> 'cancelled' and season = (v_req ->> 'season')
        and lower(trim(category)) = any(v_names)), 0);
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

/** What a Space's subsystem has ordered this season, linked to an item or not: { season, name, spent, committed, waiting, count }. */
create or replace function public.pm_subsystem_spend(p_project uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('season', current_season(), 'name', s.name,
      'spent', coalesce(sum(t.total) filter (where t.status in ('Ordered', 'Received')), 0),
      'committed', coalesce(sum(t.total) filter (where t.status = 'Approved'), 0),
      'waiting', coalesce(sum(t.total) filter (where t.status = 'Submitted'), 0),
      'count', count(t.status))
  from pm_projects p
  join org_subsystems s on s.id = p.subsystem_id
  left join lateral (
    select r.status, request_total(r.id) total from requests r
    where r.season = current_season() and lower(trim(r.subsystem)) = lower(trim(s.name))
      and r.status in ('Submitted', 'Approved', 'Ordered', 'Received')) t on true
  where p.id = p_project and p.id = any(pm_visible())
  group by s.name;
$$;
revoke execute on function public.pm_subsystem_spend(uuid) from public, anon;
grant execute on function public.pm_subsystem_spend(uuid) to authenticated;

select public.migration_done(97, '097_season_budgets.sql');
