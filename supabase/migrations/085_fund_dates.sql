select public.migration_begin(85);

-- =============================================================================
-- 085: Finances → Funding: when money is expected, and when it came in
-- =============================================================================
--
--   Each funding source gets two optional dates: "Expected by" and "Received on". save_fund takes them
--   as expected_on / received_on ('' clears one). Everything else about save_fund is unchanged.
-- =============================================================================

alter table public.finance_funds
  add column if not exists expected_on date,
  add column if not exists received_on date;

alter function public.save_fund(uuid, jsonb) rename to save_fund_018;

create or replace function public.save_fund(p_id uuid, p_fields jsonb)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_exp text := nullif(trim(coalesce(p_fields ->> 'expected_on', '')), '');
  v_rec text := nullif(trim(coalesce(p_fields ->> 'received_on', '')), '');
begin
  if (v_exp is not null and v_exp !~ '^\d{4}-\d{2}-\d{2}$') or (v_rec is not null and v_rec !~ '^\d{4}-\d{2}-\d{2}$') then
    raise exception 'Dates must look like 2027-01-15.';
  end if;
  v_id := save_fund_018(p_id, p_fields);
  if p_fields ? 'expected_on' or p_fields ? 'received_on' then
    update finance_funds set
      expected_on = case when p_fields ? 'expected_on' then v_exp::date else expected_on end,
      received_on = case when p_fields ? 'received_on' then v_rec::date else received_on end
    where id = v_id;
  end if;
  return v_id;
end;
$$;

revoke execute on function public.save_fund_018(uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.save_fund(uuid, jsonb) from public, anon;
grant execute on function public.save_fund(uuid, jsonb) to authenticated;

select public.migration_done(85, '085_fund_dates.sql');
