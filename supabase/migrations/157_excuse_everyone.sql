select public.migration_begin(157);

-- 157: excuse everyone on an event's list at once.
--
-- The same as ev_set_excused (064), for several people: who may, and what it writes in the log for each person. People who checked in are left
-- out, and so is anyone who's that way already (their note stays). Returns who changed, so Undo puts back exactly those.
create or replace function public.ev_set_excused_many(p_event uuid, p_users uuid[], p_excused boolean, p_note text default '')
returns uuid[] language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_note text := left(trim(coalesce(p_note, '')), 500);
  v_done uuid[];
  v_user uuid;
begin
  perform evx_require_member();
  if not ev_runs(p_event) and not ev_sees_all() then raise exception 'Only the event''s hosts or people who can see attendance can excuse someone.' using errcode = '42501'; end if;
  with done as (
    update ev_invitees i set excused = p_excused, excused_note = case when p_excused then v_note else '' end,
           excused_by = case when p_excused then coalesce(my_display_name(), '') else '' end
    where i.event_id = p_event and i.user_id = any(p_users) and i.excused is distinct from p_excused
      and (not p_excused or not exists (select 1 from ev_attendance a where a.event_id = i.event_id and a.user_id = i.user_id))
    returning i.user_id)
  select coalesce(array_agg(user_id), '{}') into v_done from done;
  foreach v_user in array v_done loop
    perform evx_log(p_event, case when p_excused then 'excused' else 'unexcused' end, v_user, jsonb_build_object('note', v_note));
  end loop;
  return v_done;
end;
$$;
revoke execute on function public.ev_set_excused_many(uuid, uuid[], boolean, text) from public, anon;
grant execute on function public.ev_set_excused_many(uuid, uuid[], boolean, text) to authenticated;

select public.migration_done(157, '157_excuse_everyone.sql');
