select public.migration_begin(86);

-- =============================================================================
-- 086: a sponsor card can count toward a Finances funding source
-- =============================================================================
--
--   Some sponsor money is part of a bigger source, e.g. a company's gift to the Name-a-Cell donation drive.
--   sponsor_cards.fund_id points at that source (finance_funds). Finances then adds the card's money into
--   that source instead of the "Sponsors board" row, so it isn't counted twice.
--   save_sponsor_card takes it as fund_id ('' clears it). Everything else about save_sponsor_card is unchanged.
-- =============================================================================

alter table public.sponsor_cards
  add column if not exists fund_id uuid references public.finance_funds(id) on delete set null;

alter function public.save_sponsor_card(uuid, jsonb) rename to save_sponsor_card_027;

create or replace function public.save_sponsor_card(p_id uuid, p_fields jsonb)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id   uuid;
  v_fund text := nullif(trim(coalesce(p_fields ->> 'fund_id', '')), '');
  v_old  uuid;
begin
  if v_fund is not null and (v_fund !~ '^[0-9a-fA-F-]{36}$' or not exists (select 1 from finance_funds where id = v_fund::uuid)) then
    raise exception 'That funding source doesn''t exist anymore. Reload the page.';
  end if;
  v_id := save_sponsor_card_027(p_id, p_fields - 'fund_id');
  if p_fields ? 'fund_id' then
    select fund_id into v_old from sponsor_cards where id = v_id;
    if v_old is distinct from v_fund::uuid then
      update sponsor_cards set fund_id = v_fund::uuid, updated_at = now() where id = v_id;
      if p_id is not null then
        perform log_sponsor_activity(v_id, 'edited', case when v_fund is null then 'Stopped counting toward a funding source.'
          else 'Counts toward ' || (select name from finance_funds where id = v_fund::uuid) || ' on Finances.' end);
      end if;
    end if;
  end if;
  return v_id;
end;
$$;

revoke execute on function public.save_sponsor_card_027(uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.save_sponsor_card(uuid, jsonb) from public, anon;
grant execute on function public.save_sponsor_card(uuid, jsonb) to authenticated;

select public.migration_done(86, '086_sponsor_counts_toward.sql');
