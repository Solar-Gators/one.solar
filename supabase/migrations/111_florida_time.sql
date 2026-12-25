select public.migration_begin(111);

-- =============================================================================
-- 111: "today" is the date in Florida, not the database's own date
-- =============================================================================
--
-- Supabase databases run on world time (UTC), so from 7 pm in Florida (8 pm in summer) the database's own date is already
-- tomorrow: work due today counted as overdue, and an order marked in the evening got the next day's date.
--
--   1. os_today() is the team's date now; os_day(moment) is the team's date at any moment.
--   2. Every function that used the database's own date uses them instead. Nothing else in those functions changes, and
--      who may call them stays the same. This edits whichever version is current when it runs, so it can't undo an
--      earlier fix the way pasting 40 functions here could.
--   3. The two Inventory dates that are filled in by themselves use it too.
--   Nothing stored before this is changed. Why it's done this way: docs/decisions/015-the-team-date.md.
--   tests/teamDate.test.mjs fails if a later function goes back to the database's own date.
-- =============================================================================

/** The team's date (Florida) at a moment. For what day something stored as a moment happened: os_day(created_at). */
create or replace function public.os_day(p_at timestamptz)
returns date
language sql immutable parallel safe
as $$ select (p_at at time zone 'America/New_York')::date $$;

/** Today, in Florida. Use this instead of the database's own date. */
create or replace function public.os_today()
returns date
language sql stable parallel safe
as $$ select public.os_day(now()) $$;

-- my_inbox_075() runs with the signed-in person's own access, so they need os_day; os_today() is only used by the others
revoke execute on function public.os_day(timestamptz), public.os_today() from public, anon, authenticated;
grant execute on function public.os_day(timestamptz) to authenticated;

do $$
declare
  f     record;
  v_new text;
begin
  for f in select p.oid, pg_get_functiondef(p.oid) as def from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and p.proname not in ('os_day', 'os_today') loop
    -- today
    v_new := regexp_replace(f.def, '\mcurrent_date\M', 'os_today()', 'gi');
    v_new := replace(v_new, 'to_char(now(), ''YYYY-MM-DD'')', 'to_char(os_today(), ''YYYY-MM-DD'')');
    -- the day something happened: updated_at::date, to_char(d.deleted_at, 'Mon DD'), date_trunc('week', completed_at)
    v_new := regexp_replace(v_new, '\m((?:\w+\.)?\w+_at)::date\M', 'os_day(\1)', 'g');
    v_new := regexp_replace(v_new, '\mto_char\(((?:\w+\.)?\w+_at), ''', 'to_char(os_day(\1), ''', 'g');
    v_new := regexp_replace(v_new, '\mdate_trunc\(''week'', ((?:\w+\.)?\w+_at)\)', 'date_trunc(''week'', os_day(\1))', 'g');
    -- pmx_where puts its "created / updated / completed" filters together from pieces of text
    v_new := replace(v_new, '''(i.'' || f || ''_at)::date''', '''os_day(i.'' || f || ''_at)''');
    if v_new <> f.def then execute v_new; end if;
  end loop;
end;
$$;

alter table public.inventory_movements alter column occurred_on set default public.os_today();
alter table public.inventory_receipts alter column received_on set default public.os_today();

select public.migration_done(111, '111_florida_time.sql');
