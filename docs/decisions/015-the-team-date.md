# 15. "Today" is the date in Florida

*December 2026*

**Why:** The database runs on world time, so from 7 pm in Florida (8 pm in summer) its own date is already tomorrow. Work due
today was called overdue, and evening orders got the next day's date. Students work in the evening.

**What it means**
- In the database: `os_today()` for today, `os_day(created_at)` for the day something happened. Never `current_date`,
  `now()::date` or `created_at::date`. In the pages: `todayISO()`, never `new Date().toISOString().slice(0, 10)`.
- `tests/teamDate.test.mjs` fails, and names the function, if a change goes back to the database's own date. Migration 111
  edited functions in older files in place, so text copied from those files still has the old way: change it as you copy.

**What else we looked at**
- *A time zone set on each function* (`alter function … set timezone`): `create or replace` drops the setting without a word.
  It misses SQL that one function writes and another runs (`pmx_where`). And those functions would write times out
  differently (`-05:00`, not `+00:00`), while some pages sort times as text.
- *A time zone for a role or the whole database:* changes how every stored time is written out, everywhere. Set on a role, it
  also misses scheduled jobs, which run as another role.

**What time zone is the live database on?** It wasn't checked when this was decided, and it no longer matters for dates. To
see it (changes nothing), run this in Supabase → SQL Editor: `select current_setting('TimeZone'), current_date, os_today();`
