select public.migration_begin(105);

-- =============================================================================
-- 105: Inbox → Updates: evals shared with you, cancelled events, and one line for many items at once
-- =============================================================================
--
--   1. os_notices: one row per person when an eval about them becomes readable, or an event or shift they're invited to
--      is cancelled. Written by triggers, so it doesn't matter which page did it. Only what happens from now on; taking
--      the eval back, or putting the event back on, takes the notice away.
--   2. my_updates(): shows those, and puts Workbench items changed in one go ("hand over their work", or many picked in
--      a List) on one line that lists the items, instead of a line per item.
--   Nothing stored before this is changed.
-- =============================================================================

create table public.os_notices (
  id         bigint generated always as identity primary key,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  kind       text not null check (kind in ('eval_shared', 'event_cancelled')),
  ref_id     uuid not null,
  actor_name text not null default '',
  created_at timestamptz not null default now(),
  read_at    timestamptz,
  unique (user_id, kind, ref_id)
);
create index os_notices_ref_idx on public.os_notices (kind, ref_id);
alter table public.os_notices enable row level security;
create policy "own" on public.os_notices for select to authenticated using (user_id = auth.uid());
revoke all on public.os_notices from anon, authenticated;
grant select on public.os_notices to authenticated;

/** An eval about someone becomes readable to them (shared, or finished when its type says so); or stops being. */
create or replace function public.os_notice_eval()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_need text := coalesce(new.type_settings, eval_default_settings()) -> 'visibility' -> 'eval' ->> 'subject';
  v_who  uuid;
begin
  if new.kind = 'self' or eval_stage_ok(new.status, v_need) = eval_stage_ok(old.status, v_need) then return null; end if;
  if not eval_stage_ok(new.status, v_need) then
    delete from os_notices where kind = 'eval_shared' and ref_id = new.id;
    return null;
  end if;
  v_who := eval_subject_account(new);
  if v_who is null or v_who = auth.uid() then return null; end if;
  insert into os_notices (user_id, kind, ref_id, actor_name) values (v_who, 'eval_shared', new.id, coalesce(my_display_name(), ''))
  on conflict (user_id, kind, ref_id) do update set created_at = now(), read_at = null, actor_name = excluded.actor_name;
  return null;
end;
$$;
create trigger os_notice_eval after update of status on public.evals for each row execute function public.os_notice_eval();

/** An event or shift that hasn't happened yet is cancelled (or put back on): everyone still expected, but whoever did it. */
create or replace function public.os_notice_event()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if (new.cancelled_at is null) = (old.cancelled_at is null) then return null; end if;
  if new.cancelled_at is null then
    delete from os_notices where kind = 'event_cancelled' and ref_id = new.id;
    return null;
  end if;
  if new.starts_at <= now() then return null; end if;
  insert into os_notices (user_id, kind, ref_id, actor_name)
  select u, 'event_cancelled', new.id, coalesce(my_display_name(), '') from (
    select v.user_id as u from ev_invitees v where v.event_id = new.id and not v.excused
      and not exists (select 1 from ev_rsvps r where r.event_id = new.id and r.user_id = v.user_id and r.answer = 'no')
    union
    select c.user_id from ev_commitments c where c.event_id = new.id and c.status in ('requested', 'pending', 'confirmed', 'waitlisted')) x
  where u is distinct from auth.uid()
  on conflict (user_id, kind, ref_id) do update set created_at = now(), read_at = null, actor_name = excluded.actor_name;
  return null;
end;
$$;
create trigger os_notice_event after update of cancelled_at on public.ev_events for each row execute function public.os_notice_event();
revoke execute on function public.os_notice_eval(), public.os_notice_event() from public, anon, authenticated;

/**
 * What changed on things I follow, newest first: { unread, items: [{ id, app, kind, title, note, href, at, unread, list }] }.
 * list: the items behind one line, [{ title, href }], when there are several (Workbench items changed in one go share
 * their created_at, because they were changed in one transaction).
 */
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
  return jsonb_build_object(
    'unread', (select count(*) from jsonb_array_elements(v_rows) x where (x ->> 'unread')::boolean),
    'items', (select coalesce(jsonb_agg(x order by (x ->> 'at')::timestamptz desc), '[]') from (
      select x from jsonb_array_elements(v_rows) x order by (x ->> 'unread')::boolean desc, (x ->> 'at')::timestamptz desc limit 100) y));
end;
$$;
revoke execute on function public.my_updates() from public, anon;
grant execute on function public.my_updates() to authenticated;

/** Mark these as read (ids from my_updates), or all of them (null). Only ever my own. A line for several items marks them all. */
create or replace function public.my_updates_read(p_ids text[])
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then return; end if;
  update pm_notifications n set read_at = now() where n.user_id = auth.uid() and n.read_at is null and (p_ids is null or 'n' || n.id = any(p_ids)
    or (n.kind in ('assigned', 'updated') and exists (select 1 from pm_notifications f where f.user_id = auth.uid() and 'n' || f.id = any(p_ids)
          and f.kind = n.kind and f.actor_name = n.actor_name and f.created_at = n.created_at)));
  update os_mentions set read_at = now() where user_id = auth.uid() and read_at is null and (p_ids is null or 'm' || id = any(p_ids));
  update os_notices set read_at = now() where user_id = auth.uid() and read_at is null and (p_ids is null or 's' || id = any(p_ids));
end;
$$;
revoke execute on function public.my_updates_read(text[]) from public, anon;
grant execute on function public.my_updates_read(text[]) to authenticated;

select public.migration_done(105, '105_inbox_shared_and_cancelled.sql');
