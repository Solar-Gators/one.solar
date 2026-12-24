select public.migration_begin(102);

-- =============================================================================
-- 102: people waiting to join the team show in "Waiting on you"
-- =============================================================================
--
--   my_inbox() starts with "2 people want to join the team" for anyone who may accept people (people.accept), so it's on
--   Today, in the Inbox and in the bell's number. Only people who confirmed their email count: until then nobody can
--   accept them. The list itself, on Today, still shows everyone.
-- =============================================================================

create or replace function public.my_inbox()
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  n   int := 0;
  out jsonb := my_inbox_075();
begin
  if auth.uid() is null or not has_permission('people.accept') then return out; end if;
  select count(*) into n from waiting_people() w where w.email_confirmed;
  if n = 0 then return out; end if;
  return jsonb_build_array(jsonb_build_object('app', 'people', 'kind', 'join',
    'title', case when n = 1 then '1 person wants' else n || ' people want' end || ' to join the team',
    'note', 'Today › Waiting to join the team', 'href', 'index.html#waiting', 'count', n, 'due', null, 'urgent', false)) || out;
end;
$$;

select public.migration_done(102, '102_people_waiting.sql');
