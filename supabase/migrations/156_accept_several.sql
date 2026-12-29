select public.migration_begin(156);

-- NNN: accepting several new people at once.
--
-- The pages accept them one after another with accept_member, as before. Somebody who was removed before can't be ticked, and only people
-- managers may read who was removed; so whoever may accept people is told which of the people waiting that is, and nothing else about it.

/* Of the people waiting to join: who was removed before and hasn't been let back in (what People flags as "Signed up again") */
create or replace function public.waiting_removed_before()
returns setof uuid
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform require_permission('people.accept');
  return query
    select w.id from waiting_people() w
    where exists (select 1 from removed_people r where lower(r.email) = lower(w.email) and r.cleared_at is null and r.removed_at <= w.created_at);
end;
$$;
revoke execute on function public.waiting_removed_before() from public, anon;
grant execute on function public.waiting_removed_before() to authenticated;

select public.migration_done(156, '156_accept_several.sql');
