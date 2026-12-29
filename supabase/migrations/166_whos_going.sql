-- Who else is going: people invited to an event see the names of the others who answered Going. Nothing else: not who said
--   maybe or can't, no reasons, not who hasn't answered, and not who came. Reading the answers themselves (ev_rsvps) stays as it
--   was: your own, or all of them if you run the event or have "See attendance".
-- Only while you are on its list. Someone with its link is on it once they join (076), as before; having checked in isn't enough.
select public.migration_begin(166);

/** The names, A to Z, without your own. [] for anyone who isn't invited, once the event is over or cancelled, and for shifts. */
create or replace function public.ev_going(p_event uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(p.full_name order by lower(p.full_name), p.id), '[]')
  from ev_events e
  join ev_rsvps r on r.event_id = e.id and r.answer = 'yes' and r.user_id <> auth.uid()
  join ev_invitees i on i.event_id = e.id and i.user_id = r.user_id and not i.excused
  join profiles p on p.id = r.user_id and coalesce(trim(p.full_name), '') <> ''
  where e.id = p_event and e.kind = 'event' and e.ask_rsvp and e.cancelled_at is null
    and coalesce(e.ends_at, e.starts_at + interval '6 hours') > now()
    and is_member(r.user_id)
    and auth.uid() is not null and ai_client() is null and is_member(auth.uid())
    and exists (select 1 from ev_invitees me where me.event_id = e.id and me.user_id = auth.uid());
$$;
comment on function public.ev_going(uuid) is 'names of the others who answered Going, for someone invited to the event; nothing else about the answers';

revoke execute on function public.ev_going(uuid) from public, anon;
grant execute on function public.ev_going(uuid) to authenticated;

select public.migration_done(166, '166_whos_going.sql');
