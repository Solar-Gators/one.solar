-- 1. A connected AI adds up last season's sponsors by the same rule as the page: a type somebody ticked as parts (or as money) in the
--    settings of the Sponsors board counts like that, whatever its name says. Nothing that was saved changes.
select public.migration_begin(199);

-- ---- 1. Sponsor cards ------------------------------------------------------------------------------------------------------------

/** Sponsor cards that count as money, as countedCards in orders/js/seasonMath.js: paid, or promised. gift: parts, as the board's settings say (sponsor_gift). */
create or replace function public.aix_counted_cards(p_cards jsonb, p_stages jsonb)
returns table(id text, fund text, amount numeric, gift boolean, paid boolean) language sql stable set search_path = public, pg_temp
as $$
  select c ->> 'id', c ->> 'fund_id', coalesce((c ->> 'amount')::numeric, 0), sponsor_gift(c ->> 'kind'), s.kind in ('received', 'done')
  from jsonb_array_elements(coalesce(p_cards, '[]')) c join lateral (select coalesce(nullif(s ->> 'kind', ''), 'open') as kind, sponsor_means(s) = 'promised' as says from jsonb_array_elements(case when jsonb_typeof(p_stages) = 'array' then p_stages else '[]' end) s where s ->> 'key' = c ->> 'stage' limit 1) s on true
  where s.kind in ('received', 'done') or s.says;
$$;

select public.migration_done(199, '199_rules_and_stopped.sql');
