-- Whether a request goes over budget, and by how much, is only for people who can see Finances (125 told everyone by how
-- much; with a big enough price, that gives the budget away).
--   The request form, Home and the approval page say nothing about budgets to anyone else, so the two questions they asked go.
--   When approving or changing a cost needs a written reason, someone without Finances still hears that it does, without amounts.
select public.migration_begin(136);

drop function if exists public.budget_over(uuid[]);
drop function if exists public.budget_over_if(text, numeric, uuid);

/** 125's check for approving. Without Finances: only that it goes over, because a reason has to be written. */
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
  if v_o is null then return null; end if;
  if auth.uid() is not null and not sees_finances() then return 'This goes over its budget.'; end if;
  return format('This would put %s $%s over budget.', v_o ->> 'name', to_char((v_o ->> 'over')::numeric, 'FM999,999,990.00'));
end;
$$;

select public.migration_done(136, '136_over_budget_finances_only.sql');
