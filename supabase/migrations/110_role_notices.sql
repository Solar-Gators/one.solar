select public.migration_begin(110);

-- =============================================================================
-- 110: Inbox → Updates tells the successor about their new role, and who gave it to them
-- =============================================================================
--
--   1. os_notices (105) takes a third kind, 'role', with its own words (title, body) and the season change it came from.
--   2. hand_over_role_now() (109) and the people part of a season start (108) write one for each person who gets a role
--      or another subsystem to lead. Undoing the season change takes it away; so does handing the role on unread.
--   3. my_updates(): shows them.
--   Nothing stored before this is changed, and nobody is told about roles they already had.
-- =============================================================================

alter table public.os_notices add column if not exists title text not null default '', add column if not exists body text not null default '',
  add column if not exists change_id bigint references public.season_changes(id) on delete cascade;
alter table public.os_notices drop constraint if exists os_notices_kind_check;
alter table public.os_notices add constraint os_notices_kind_check check (kind in ('eval_shared', 'event_cancelled', 'role'));

/** "You're now Treasurer", or "You're now Battery NS lead". */
create or replace function public.os_role_title(p_role text, p_sub uuid)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select 'You''re now ' || coalesce((select name || ' lead' from org_subsystems where id = p_sub), (select label from roles where key = p_role), p_role);
$$;

/** 109, and 110: the successor is told in their Inbox. */
alter function public.hand_over_role_now(text, uuid, uuid) rename to hand_over_role_now_109;
create or replace function public.hand_over_role_now(p_role text, p_sub uuid, p_to uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_sub  uuid := case when p_role = eval_seed_key('subsystem_lead') then p_sub end;
  v_name text := coalesce(nullif(my_display_name(), ''), 'The person who had it');
begin
  perform hand_over_role_now_109(p_role, p_sub, p_to);
  delete from os_notices where user_id = auth.uid() and kind = 'role' and read_at is null and title = os_role_title(p_role, v_sub);
  insert into os_notices (user_id, kind, ref_id, actor_name, title, body)
  values (p_to, 'role', gen_random_uuid(), v_name, os_role_title(p_role, v_sub),
          v_name || ' handed this over to you. Open "Your first week" to see what to do.');
end;
$$;

/** 109, and 110: everyone who got a role or a subsystem to lead is told; whoever pressed the button isn't told about their own. */
alter function public.season_apply_people(bigint, text) rename to season_apply_people_109;
create or replace function public.season_apply_people(p_change bigint, p_season text)
returns text[]
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_failed text[];
  v_leads  jsonb := season_leads(p_season);
  v_roles  text[] := coalesce((select array_agg(user_id || '|' || role) from profile_roles), '{}');
  v_places text[] := coalesce((select array_agg(user_id || '|' || subsystem_id) from person_org where subsystem_id is not null), '{}');
begin
  v_failed := season_apply_people_109(p_change, p_season);
  insert into os_notices (user_id, kind, ref_id, change_id, actor_name, title, body)
  select x.to_user, 'role', gen_random_uuid(), p_change, x.who, os_role_title(x.role, x.sub),
         x.who || case when x.handed then ' handed this over to you for ' else ' gave you this for ' end || p_season || '. Open "Your first week" to see what to do.'
  from (
    select distinct on (l.to_user, l.role, l.sub) l.to_user, l.role, l.sub, h.id is not null as handed,
           coalesce(case when h.id is not null then (select nullif(full_name, '') from profiles where id = l.from_user) else nullif(my_display_name(), '') end, 'Your team') as who
    from (select nullif(e ->> 'to', '')::uuid as to_user, nullif(e ->> 'from', '')::uuid as from_user, e ->> 'role' as role, nullif(e ->> 'sub', '')::uuid as sub
          from jsonb_array_elements(v_leads) e) l
    left join season_handovers h on h.season = p_season and h.role = l.role and h.sub is not distinct from l.sub and h.from_user = l.from_user and h.to_user = l.to_user
    where l.to_user is distinct from auth.uid()
      and exists (select 1 from profile_roles p where p.user_id = l.to_user and p.role = l.role)
      and (not l.to_user || '|' || l.role = any(v_roles)
        or (l.sub is not null and not l.to_user || '|' || l.sub = any(v_places) and exists (select 1 from person_org o where o.user_id = l.to_user and o.subsystem_id = l.sub)))
    order by l.to_user, l.role, l.sub, h.id nulls last) x;
  return v_failed;
end;
$$;

/** 105, and 110: with the roles handed over to you. */
create or replace function public.my_updates()
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  me     uuid := auth.uid();
  v_rows jsonb := '[]';
  part   jsonb;
begin
  if me is null then return jsonb_build_object('unread', 0, 'items', '[]'::jsonb); end if;
  begin
    with mine as (
      select n.*, i.key as item_key, i.title as item_title,
             case when n.kind in ('assigned', 'updated') and i.id is not null then n.kind || '|' || n.actor_name || '|' || n.created_at else n.id::text end as grp
      from (select * from pm_notifications where user_id = me order by read_at is null desc, id desc limit 1000) n
      left join pm_items i on i.id = n.item_id),
    lines as (
      select min(id) as id, count(*)::int as n, max(kind) as kind, max(actor_name) as actor_name, max(created_at) as at, bool_or(read_at is null) as unread,
             max(title) as title, max(body) as body, max(item_key) as item_key,
             jsonb_agg(jsonb_build_object('title', item_key || ' · ' || item_title, 'href', 'projects/#/projects/item/' || item_key) order by id) as list
      from mine group by grp)
    select coalesce(jsonb_agg(x), '[]') into part from (
      select 'n' || id as id, 'projects' as app, kind,
             case when n = 1 then title when kind = 'assigned' then coalesce(nullif(actor_name, ''), 'Someone') || ' gave you ' || n || ' items'
                  else coalesce(nullif(actor_name, ''), 'Someone') || ' changed ' || n || ' items' end as title,
             case when n = 1 then body else (select string_agg(e.v ->> 'title', ', ' order by e.o) from jsonb_array_elements(list) with ordinality e(v, o) where e.o <= 3)
                  || case when n > 3 then ' and ' || (n - 3) || ' more' else '' end end as note,
             case when n = 1 then 'projects/#/projects' || coalesce('/item/' || item_key, '') else 'projects/#/projects' end as href,
             at, unread, case when n > 1 then list end as list
      from lines order by unread desc, id desc limit 100) x;
    v_rows := v_rows || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  begin
    -- each join reads the record with the person's own access, so a record they can't see leaves no trace
    select coalesce(jsonb_agg(x), '[]') into part from (
      select 'm' || m.id as id, r.app, 'mentioned' as kind,
             coalesce(nullif(c.author_name, ''), 'Someone') || ' mentioned you on ' || r.what as title,
             left(os_plain_text(c.body), 300) as note, r.href, m.created_at as at, m.read_at is null as unread
      from os_mentions m join os_comments c on c.id = m.comment_id
      cross join lateral (
        select 'orders' as app, q.request_number as what, 'orders/#/requests/' || q.request_number as href
          from requests q where m.kind = 'request' and q.id = m.ref_id
        union all
        select 'inventory', p.sku, 'inventory/#/inventory/items/' || p.id from inventory_items p where m.kind = 'part' and p.id = m.ref_id
        union all
        select 'events', '"' || e.title || '"', 'events/#/events/e/' || e.id from ev_events e where m.kind = 'event' and e.id = m.ref_id) r
      where m.user_id = me order by m.read_at is null desc, m.id desc limit 100) x;
    v_rows := v_rows || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  begin
    select coalesce(jsonb_agg(x), '[]') into part from (
      select 's' || s.id as id, 'evals' as app, 'eval' as kind,
             'You can read your ' || case when e.semester <> '' then e.semester || ' ' else '' end || 'evaluation' as title,
             concat_ws(' · ', (select t.name from eval_types t where t.id = e.type_id), case when s.actor_name <> '' then 'from ' || s.actor_name end) as note,
             'evals/#/evals/' || e.id as href, s.created_at as at, s.read_at is null as unread
      from os_notices s join evals e on e.id = s.ref_id
      where s.user_id = me and s.kind = 'eval_shared' order by s.read_at is null desc, s.id desc limit 50) x;
    v_rows := v_rows || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  begin
    select coalesce(jsonb_agg(x), '[]') into part from (
      select 's' || s.id as id, 'events' as app, 'cancelled' as kind, 'Cancelled: ' || e.title as title,
             concat_ws(' · ', to_char(e.starts_at at time zone 'America/New_York', 'Dy Mon FMDD, FMHH12:MI AM'), nullif(e.cancel_note, '')) as note,
             'events/#/events' || case when e.kind = 'shift' then '' else '/e/' || e.id end as href, s.created_at as at, s.read_at is null as unread
      from os_notices s join ev_events e on e.id = s.ref_id
      where s.user_id = me and s.kind = 'event_cancelled' and e.cancelled_at is not null order by s.read_at is null desc, s.id desc limit 50) x;
    v_rows := v_rows || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  begin
    -- 110: a role someone handed over to them; gone again if the season change that gave it was undone
    select coalesce(jsonb_agg(x), '[]') into part from (
      select 's' || s.id as id, 'people' as app, 'role' as kind, s.title, s.body as note, 'help/#/help' as href, s.created_at as at, s.read_at is null as unread
      from os_notices s where s.user_id = me and s.kind = 'role'
        and not exists (select 1 from season_changes c where c.id = s.change_id and c.undone_at is not null)
      order by s.read_at is null desc, s.id desc limit 50) x;
    v_rows := v_rows || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  return jsonb_build_object(
    'unread', (select count(*) from jsonb_array_elements(v_rows) x where (x ->> 'unread')::boolean),
    'items', (select coalesce(jsonb_agg(x order by (x ->> 'at')::timestamptz desc), '[]') from (
      select x from jsonb_array_elements(v_rows) x order by (x ->> 'unread')::boolean desc, (x ->> 'at')::timestamptz desc limit 100) y));
end;
$$;

revoke execute on function public.os_role_title(text, uuid), public.hand_over_role_now_109(text, uuid, uuid), public.season_apply_people_109(bigint, text),
  public.season_apply_people(bigint, text) from public, anon, authenticated;
revoke execute on function public.hand_over_role_now(text, uuid, uuid), public.my_updates() from public, anon;
grant execute on function public.hand_over_role_now(text, uuid, uuid), public.my_updates() to authenticated;

select public.migration_done(110, '110_role_notices.sql');
