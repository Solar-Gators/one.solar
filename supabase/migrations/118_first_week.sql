select public.migration_begin(118);

-- =============================================================================
-- 118: a new member's first week
-- =============================================================================
--
--   1. subsystem_leads(): who leads a subsystem (its Space's lead, and Subsystem Leads who were given it to lead: person_org.leads, 115).
--   2. my_first_week(): what the "You're in" card on Today asks and shows: the subsystems to pick from while they have
--      none, then their subsystem's lead and Space, and the next event they're invited to.
--   3. accept_member() and set_person_org() also bring the invitation lists up to date, so events for the whole team or
--      the subsystem show on Today at once (it used to wait until someone opened Events).
--   4. set_person_org(): the leads of a subsystem someone newly joins get one line in Inbox → Updates ("Pedro joined
--      Battery"). Never whoever did it, and not when places are filled in from Solar Evals or by a season change.
--   Who can read or change what stays the same, and nobody is told about people who were already there.
-- =============================================================================

alter table public.os_notices drop constraint if exists os_notices_kind_check;
alter table public.os_notices add constraint os_notices_kind_check
  check (kind in ('eval_shared', 'event_cancelled', 'role', 'order', 'sponsor_lead', 'joined'));

/** Who leads this subsystem, exactly as the season's welcome says (107, 115): being in it isn't leading it. For people on the team. */
create or replace function public.subsystem_leads(p_sub uuid)
returns uuid[]
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(array_agg(p.id order by p.full_name), '{}') from profiles p
  where is_member() and p_sub is not null and is_member(p.id)
    and (p.id in (select lead_id from pm_projects where subsystem_id = p_sub and archived_at is null)
      or (exists (select 1 from profile_roles r where r.user_id = p.id and r.role = eval_seed_key('subsystem_lead'))
          and exists (select 1 from person_org o where o.user_id = p.id and o.leads and o.subsystem_id = p_sub)));
$$;

/** For the signed-in person only: { ask, subsystems: [{ id, name, division }], places: [{ name, leads, space }], chiefs, next }. */
create or replace function public.my_first_week()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  me    uuid := auth.uid();
  v_ask boolean;
begin
  if me is null or not is_member() then return null; end if;
  v_ask := not exists (select 1 from person_org where user_id = me) and not person_org_needs_other(me);
  return jsonb_build_object(
    'ask', v_ask,
    'subsystems', case when v_ask then (
      select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'division', d.name) order by d.sort, d.name, s.sort, s.name), '[]')
      from org_subsystems s join org_divisions d on d.id = s.division_id where s.archived_at is null and d.archived_at is null) else '[]' end,
    'places', (
      select coalesce(jsonb_agg(jsonb_build_object('name', coalesce(s.name, d.name),
          'leads', (select coalesce(jsonb_agg(p.full_name), '[]') from unnest(subsystem_leads(s.id)) l join profiles p on p.id = l where l <> me),
          'space', (select jsonb_build_object('key', j.key, 'name', j.name, 'unowned', (
                select count(*) from pm_items i where i.project_id = j.id and i.owner_id is null and i.archived_at is null and i.category <> 'done'))
              from pm_projects j where j.subsystem_id = s.id and j.archived_at is null and 'view' = any(pmx_caps_for(j.id, me)) order by j.created_at limit 1)
        ) order by o.main desc, s.name), '[]')
      from person_org o join org_divisions d on d.id = o.division_id left join org_subsystems s on s.id = o.subsystem_id where o.user_id = me),
    'chiefs', (
      select coalesce(jsonb_agg(p.full_name order by p.full_name), '[]') from profiles p
      where is_member(p.id) and exists (select 1 from profile_roles r where r.user_id = p.id and r.role = eval_seed_key('ce'))),
    'next', (
      select jsonb_build_object('title', e.title, 'starts_at', e.starts_at, 'location', e.location, 'href', 'events/#/events/e/' || e.id,
        'going', (select r.answer from ev_rsvps r where r.event_id = e.id and r.user_id = me))
      from ev_events e join ev_invitees v on v.event_id = e.id and v.user_id = me and not v.excused
      where e.cancelled_at is null and e.kind <> 'shift' and e.starts_at > now() order by e.starts_at limit 1));
end;
$$;

/** Bring the invitation lists up to date, without ever undoing what was just saved: opening Events does it again. */
create or replace function public.ev_sync_or_later()
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform ev_sync();
exception when others then
  raise warning 'ev_sync failed: % (%)', sqlerrm, sqlstate;
end;
$$;

/** 044, and 118: they're on the invitation lists from now on. */
alter function public.accept_member(uuid) rename to accept_member_044;
create or replace function public.accept_member(p_user uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform accept_member_044(p_user);
  perform ev_sync_or_later();
end;
$$;

/** 116's (115's, and notes for a role), and 118: the invitation lists follow, and the leads of a subsystem they weren't in before are told. */
alter function public.set_person_org(uuid, jsonb) rename to set_person_org_116;
create or replace function public.set_person_org(p_user uuid, p_items jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_before uuid[] := array(select subsystem_id from person_org where user_id = p_user and subsystem_id is not null);
begin
  perform set_person_org_116(p_user, p_items);
  -- one row per lead and person: my_notice_updates works out which subsystems it's about
  insert into os_notices (user_id, kind, ref_id, actor_name)
  select distinct l, 'joined', p_user, coalesce(my_display_name(), '')
  from person_org o cross join lateral unnest(subsystem_leads(o.subsystem_id)) l
  where o.user_id = p_user and o.subsystem_id is not null and o.subsystem_id <> all(v_before)
    and l is distinct from p_user and l is distinct from auth.uid() and is_member(p_user)
  on conflict (user_id, kind, ref_id) do update set created_at = now(), read_at = null, actor_name = excluded.actor_name
    where os_notices.created_at < now() - interval '1 day';   -- picking, undoing and picking again is one message
  perform ev_sync_or_later();
end;
$$;

/** 113, and 118: people who joined a subsystem I lead, while both are still true. Run as the person. */
alter function public.my_notice_updates() rename to my_notice_updates_113;
create or replace function public.my_notice_updates()
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  me     uuid := auth.uid();
  v_rows jsonb := my_notice_updates_113();
  part   jsonb;
begin
  if me is null then return v_rows; end if;
  begin
    select coalesce(jsonb_agg(x), '[]') into part from (
      select 's' || s.id as id, 'people' as app, case when j.key is null then 'person' else 'joined' end as kind,
             coalesce(nullif(p.full_name, ''), 'Someone') || ' joined ' || w.names as title,
             case when j.key is null then 'Say hello, and tell them where to start.'
                  when j.n > 0 then 'Give them a first item: ' || j.n || case when j.n = 1 then ' item in ' else ' items in ' end || j.name || case when j.n = 1 then ' has' else ' have' end || ' no owner.'
                  else 'Give them a first item in ' || j.name || '.' end as note,
             case when j.key is null then 'people/#/people/' || p.id
                  else 'projects/#/projects/p/' || j.key || '/list' || case when j.n > 0 then '?show=noowner' else '' end end as href,
             s.created_at as at, s.read_at is null as unread
      from (select * from os_notices where user_id = me and kind = 'joined' order by read_at is null desc, created_at desc limit 50) s
      join profiles p on p.id = s.ref_id
      cross join lateral (
        select string_agg(b.name, ' and ' order by b.name) as names, (array_agg(b.id order by o.main desc, b.name))[1] as sub
        from person_org o join org_subsystems b on b.id = o.subsystem_id
        where o.user_id = p.id and me = any(subsystem_leads(b.id))) w
      left join lateral (
        select q.key, q.name, (select count(*) from pm_items i where i.project_id = q.id and i.owner_id is null and i.archived_at is null and i.category <> 'done') as n
        from pm_projects q where q.subsystem_id = w.sub and q.archived_at is null order by q.created_at limit 1) j on true
      where w.names is not null) x;
    v_rows := v_rows || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  return v_rows;
end;
$$;

revoke execute on function public.ev_sync_or_later(), public.accept_member_044(uuid), public.set_person_org_116(uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.subsystem_leads(uuid), public.my_first_week(), public.accept_member(uuid), public.set_person_org(uuid, jsonb),
  public.my_notice_updates(), public.my_notice_updates_113() from public, anon;
grant execute on function public.subsystem_leads(uuid), public.my_first_week(), public.accept_member(uuid), public.set_person_org(uuid, jsonb),
  public.my_notice_updates(), public.my_notice_updates_113() to authenticated;   -- the last two are called by my_updates, as the person

select public.migration_done(118, '118_first_week.sql');
