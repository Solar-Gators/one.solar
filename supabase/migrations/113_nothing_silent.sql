select public.migration_begin(113);

-- =============================================================================
-- 113: nothing that concerns you happens silently
-- =============================================================================
--
--   Inbox → Updates (os_notices, 105) also tells:
--   1. the requester and the people watching, when a request is rejected, cancelled (why, and who) or has arrived (where
--      it is); and the owner of unfinished Workbench items waiting on it (their Space's lead when nobody owns them) when
--      it's rejected or cancelled. One row per person and request, however often it's undone and redone. Undone before
--      they read it: the row goes away. After: it says the request was put back. Several orders changed in one go (a
--      new season) are one line.
--   2. someone made the lead for a sponsor. They also start watching the card, and its watchers get the usual message.
--   Never whoever did it, and never anything from before this ran. Each can be turned off in My account (the Inbox column);
--   3. update_my_notification_events() keeps that choice, and the ones 011's list forgot (cancelled, watched requests,
--      sponsors, evals…), which it used to throw away.
--   4. my_site_inbox(): "Waiting on you" has one line for people who run the site: problem reports nobody resolved, and
--      messages that failed to send in the last two weeks (counted from now on: failed_at is new).
--   5. orders_link_describe() says why a linked order was rejected or cancelled, for the item's own page.
--   Everything is read with the person's own access; who can read what doesn't change.
-- =============================================================================

alter table public.os_notices drop constraint if exists os_notices_kind_check;
alter table public.os_notices add constraint os_notices_kind_check
  check (kind in ('eval_shared', 'event_cancelled', 'role', 'order', 'sponsor_lead'));
create index if not exists pm_refs_ref_idx on public.pm_refs (ref_id);

-- ---- 1. orders --------------------------------------------------------------------------------------------------

/** 'order' notices: title is the status they tell about ('Back' once it was undone), body the reason, or where it is. */
create or replace function public.os_notice_request()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_event text := case new.status when 'Rejected' then 'rejected' when 'Cancelled' then 'cancelled' when 'Received' then 'received' end;
  v_body  text;
begin
  if v_event is null then   -- put back
    delete from os_notices where kind = 'order' and ref_id = new.id and (read_at is null or user_id = auth.uid());
    update os_notices set title = 'Back', body = '', actor_name = coalesce(my_display_name(), ''), created_at = now(), read_at = null
    where kind = 'order' and ref_id = new.id;
    return null;
  end if;
  v_body := case new.status
    when 'Rejected' then (select comment from approvals where request_id = new.id and decision = 'reject' order by created_at desc limit 1)
    when 'Cancelled' then (select note from request_events where request_id = new.id and kind = 'cancelled' order by id desc limit 1)
    else (select received_notes from order_information where request_id = new.id) end;
  insert into os_notices (user_id, kind, ref_id, actor_name, title, body)
  select u, 'order', new.id, coalesce(my_display_name(), ''), new.status, left(os_plain_text(coalesce(v_body, '')), 300) from (
    select p.id as u from (
      select new.created_by as id, v_event as ev
      union all
      select user_id, 'request_update' from request_watchers where request_id = new.id and user_id is distinct from new.created_by) t
    join profiles p on p.id = t.id
    where (p.notify_events -> t.ev -> 'inbox') is distinct from 'false'::jsonb
    union
    select o.id from (
      select distinct coalesce(i.owner_id, j.lead_id) as id, i.project_id
      from pm_refs f join pm_items i on i.id = f.item_id join pm_projects j on j.id = i.project_id
      where new.status <> 'Received' and f.kind = 'order' and f.ref_id = new.id
        and i.archived_at is null and i.category <> 'done' and j.archived_at is null) o
    where 'view' = any(pmx_caps_for(o.project_id, o.id))
      and (select notify -> 'dependency' -> 'inapp' from pm_prefs where user_id = o.id) is distinct from 'false'::jsonb) x
  where u is distinct from auth.uid() and is_member(u)
  on conflict (user_id, kind, ref_id) do update
    set created_at = now(), read_at = null, actor_name = excluded.actor_name, title = excluded.title, body = excluded.body;
  return null;
end;
$$;
drop trigger if exists os_notice_request on public.requests;
create trigger os_notice_request after update of status on public.requests for each row
  when (old.status is distinct from new.status
    and (old.status in ('Rejected', 'Cancelled', 'Received') or new.status in ('Rejected', 'Cancelled', 'Received')))
  execute function public.os_notice_request();

-- ---- 2. sponsors ------------------------------------------------------------------------------------------------

/** Someone else makes you the lead for a sponsor: you watch the card and you're told. Only people who can open Sponsors. */
create or replace function public.os_notice_sponsor_lead()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  -- a lead who read it keeps the row, hidden (my_notice_updates), so putting them straight back doesn't tell them twice
  delete from os_notices where kind = 'sponsor_lead' and ref_id = new.id and user_id is distinct from new.owner_id and read_at is null;
  if new.owner_id is null or new.owner_id is not distinct from auth.uid() or not is_member(new.owner_id)
     or not (new.owner_id = any(users_with_permission('sponsors.view') || users_with_permission('sponsors.edit'))) then return null; end if;
  insert into sponsor_watchers (card_id, user_id) values (new.id, new.owner_id) on conflict do nothing;
  if (select notify_events -> 'sponsor_update' -> 'inbox' from profiles where id = new.owner_id) is distinct from 'false'::jsonb then
    insert into os_notices (user_id, kind, ref_id, actor_name) values (new.owner_id, 'sponsor_lead', new.id, coalesce(my_display_name(), ''))
    on conflict (user_id, kind, ref_id) do update set created_at = now(), read_at = null, actor_name = excluded.actor_name
      where os_notices.created_at < now() - interval '1 day';
  end if;
  perform notify_sponsor_watchers(new.id, format('%s asked %s to reach out to them', coalesce(my_display_name(), 'Someone'),
    coalesce((select nullif(full_name, '') from profiles where id = new.owner_id), 'someone')));
  return null;
end;
$$;
drop trigger if exists os_notice_sponsor_lead on public.sponsor_cards;
create trigger os_notice_sponsor_lead after update of owner_id on public.sponsor_cards for each row
  when (old.owner_id is distinct from new.owner_id) execute function public.os_notice_sponsor_lead();

-- ---- what they say ----------------------------------------------------------------------------------------------

/** The orders and sponsors part of my_updates(), in its shape. Each join reads the record with the person's own access. */
create or replace function public.my_notice_updates()
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  me     uuid := auth.uid();
  v_rows jsonb := '[]';
  part   jsonb;
begin
  if me is null then return v_rows; end if;
  begin
    with mine as (
      select s.id, s.title as what, s.actor_name, s.created_at, s.read_at, r.request_number as num, r.title as name, coalesce(r.created_by = me, false) as own, w.n, w.key,
             case s.title when 'Received' then 'has arrived' when 'Back' then 'was put back: it''s ' || r.status else 'was ' || lower(s.title) end as did,
             nullif(concat_ws(': ', nullif(s.actor_name, ''), nullif(s.body, '')), '') as why,
             case when w.n between 1 and 3 then w.keys || case when w.n = 1 then ' is' else ' are' end || ' waiting on it'
                  when w.n > 3 then w.n || ' of your items are waiting on it' end as waits
      from (select * from os_notices where user_id = me and kind = 'order' order by read_at is null desc, created_at desc limit 300) s
      -- only while it's still true
      join requests r on r.id = s.ref_id and (r.status = s.title or (s.title = 'Back' and r.status not in ('Draft', 'Rejected', 'Cancelled', 'Received')))
      left join lateral (
        select count(*)::int as n, min(i.key) as key, string_agg(i.key, ', ' order by i.key) as keys
        from pm_refs f join pm_items i on i.id = f.item_id join pm_projects p on p.id = i.project_id
        where s.title in ('Rejected', 'Cancelled') and f.kind = 'order' and f.ref_id = r.id and coalesce(i.owner_id, p.lead_id) = me
          and i.archived_at is null and i.category <> 'done' and p.archived_at is null) w on true),
    lines as (
      select min(id) as id, count(*)::int as n, max(what) as what, max(actor_name) as actor_name, created_at as at, bool_or(read_at is null) as unread,
             bool_or(own) as own, max(num) as num, max(did) as did, max(name) as name, max(why) as why, max(waits) as waits, max(key) as key, max(mine.n) as waiting,
             jsonb_agg(jsonb_build_object('title', concat_ws(' · ', num, nullif(name, ''), waits), 'href', 'orders/#/requests/' || num) order by num) as list
      from mine group by mine.what, mine.actor_name, created_at)
    select coalesce(jsonb_agg(x), '[]') into part from (
      select 's' || id as id, case when n = 1 and not own and waiting > 0 then 'projects' else 'orders' end as app,
             case when n > 1 then 'orders' when not own and waiting > 0 then 'item' else 'request' end as kind,
             case when n > 1 then n || case what when 'Received' then ' orders have arrived' when 'Back' then ' orders were put back' else ' orders were ' || lower(what) end
                  when own then case what when 'Received' then 'Your order ' else 'Your request ' end || num || ' ' || did
                  when waiting > 0 then 'This part isn''t coming: ' || num || ' ' || did
                  else num || ' ' || did end as title,
             case when n > 1 then coalesce(why, '') else concat_ws(' · ', nullif(name, ''), why, waits) end as note,
             case when n > 1 then 'orders/#/requests' when not own and waiting = 1 then 'projects/#/projects/item/' || key else 'orders/#/requests/' || num end as href,
             at, unread, case when n > 1 then list end as list
      from lines order by unread desc, at desc limit 100) x;
    v_rows := v_rows || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  begin
    select coalesce(jsonb_agg(x), '[]') into part from (
      select 's' || s.id as id, 'sponsors' as app, 'follow_up' as kind, 'You''re now the lead for ' || c.name as title,
             concat_ws(' · ', case when s.actor_name <> '' then s.actor_name || ' asked you to reach out to them' end,
                       'follow up by ' || to_char(c.follow_up, 'Mon FMDD')) as note,
             'sponsors/#/sponsors/' || c.id as href, s.created_at as at, s.read_at is null as unread
      from os_notices s join sponsor_cards c on c.id = s.ref_id and c.owner_id = me
      where s.user_id = me and s.kind = 'sponsor_lead' order by s.read_at is null desc, s.created_at desc limit 50) x;
    v_rows := v_rows || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  return v_rows;
end;
$$;

/** 110, and 113: with my_notice_updates(). */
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
  v_rows := v_rows || my_notice_updates();   -- 113
  return jsonb_build_object(
    'unread', (select count(*) from jsonb_array_elements(v_rows) x where (x ->> 'unread')::boolean),
    'items', (select coalesce(jsonb_agg(x order by (x ->> 'at')::timestamptz desc), '[]') from (
      select x from jsonb_array_elements(v_rows) x order by (x ->> 'unread')::boolean desc, (x ->> 'at')::timestamptz desc limit 100) y));
end;
$$;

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
  update os_notices n set read_at = now() where n.user_id = auth.uid() and n.read_at is null and (p_ids is null or 's' || n.id = any(p_ids)
    -- 113: orders changed in one go are one line
    or (n.kind = 'order' and exists (select 1 from os_notices f where f.user_id = auth.uid() and 's' || f.id = any(p_ids)
          and f.kind = n.kind and f.title = n.title and f.actor_name = n.actor_name and f.created_at = n.created_at)));
end;
$$;

-- ---- 3. choices -------------------------------------------------------------------------------------------------

/** 011, and 113: every message My account lists, and "inbox" beside email and teams. */
create or replace function public.update_my_notification_events(p_events jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_clean jsonb;
begin
  if auth.uid() is null then raise exception 'You must be signed in.'; end if;
  if jsonb_typeof(coalesce(p_events, '{}')) <> 'object' then raise exception 'Choices must be a JSON object.'; end if;
  -- Keep only known events and true/false per channel.
  select coalesce(jsonb_object_agg(e.key, jsonb_strip_nulls(jsonb_build_object(
           'email', case when jsonb_typeof(e.value -> 'email') = 'boolean' then e.value -> 'email' end,
           'teams', case when jsonb_typeof(e.value -> 'teams') = 'boolean' then e.value -> 'teams' end,
           'inbox', case when jsonb_typeof(e.value -> 'inbox') = 'boolean' then e.value -> 'inbox' end))), '{}')
    into v_clean
  from jsonb_each(coalesce(p_events, '{}')) e
  where e.key in ('submitted', 'approved', 'ready_to_order', 'changes_requested', 'rejected', 'cancelled', 'ordered', 'received', 'purchase_step',
                  'items_changed', 'request_update', 'sponsor_update', 'project_update', 'eval_update', 'event_invite', 'event_schedule', 'sgaa_message')
    and jsonb_typeof(e.value) = 'object';
  update profiles set notify_events = v_clean where id = auth.uid();
end;
$$;

-- ---- 4. people who run the site ---------------------------------------------------------------------------------

alter table public.notification_outbox add column if not exists failed_at timestamptz;
create index if not exists notification_outbox_failed_idx on public.notification_outbox (failed_at) where status = 'failed';

/** 010, and 113: when it gave up. (A message to someone who was deactivated is 'failed' without failed_at: nothing to fix.) */
create or replace function public.finish_notification(p_id bigint, p_ok boolean, p_error text)
returns void
language sql security definer set search_path = public, pg_temp
as $$
  update notification_outbox set
    status = case when p_ok then 'sent' when attempts >= 5 then 'failed' else 'pending' end,
    sent_at = case when p_ok then now() end,
    failed_at = case when not p_ok and attempts >= 5 then now() end,
    error = case when p_ok then '' else left(coalesce(p_error, ''), 1000) end
  where id = p_id;
$$;

/** One "Waiting on you" line: problem reports nobody resolved, and messages that could not be sent. Empty for everyone else. */
create or replace function public.my_site_inbox()
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  n int;
  m int;
begin
  if auth.uid() is null or not has_permission('site.admin') then return '[]'; end if;
  select count(*) into n from client_errors where kind = 'report' and status = 'new' and last_at > now() - interval '90 days';
  select count(*) into m from notification_outbox where status = 'failed' and failed_at > now() - interval '14 days';
  if n + m = 0 then return '[]'; end if;
  return jsonb_build_array(jsonb_build_object('app', 'admin', 'kind', 'site',
    'title', concat_ws(' and ', case when n > 0 then n || case when n = 1 then ' problem report' else ' problem reports' end end,
                                case when m > 0 then m || case when m = 1 then ' message that could not be sent' else ' messages that could not be sent' end end),
    'note', case when n > 0 then 'Admin › Diagnostics' else 'Admin › Notifications' end,
    'href', case when n > 0 then 'admin/#/admin/diagnostics' else 'admin/#/admin/notifications' end,
    'count', n + m, 'due', null, 'urgent', false));
end;
$$;

/** 111, and 113: with my_site_inbox(). */
create or replace function public.my_inbox()
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  n   int := 0;
  out jsonb := my_inbox_075();
begin
  if auth.uid() is null then return out; end if;
  -- 111: promises to sponsors sort in with the rest, most urgent first
  select coalesce(jsonb_agg(x order by (x ->> 'urgent')::boolean desc, x ->> 'due' nulls last), '[]') into out
  from jsonb_array_elements(out || sponsor_promises_inbox()) x;
  out := season_inbox() || out || my_site_inbox();   -- 113
  if not has_permission('people.accept') then return out; end if;
  select count(*) into n from waiting_people() w where w.email_confirmed;
  if n = 0 then return out; end if;
  return jsonb_build_array(jsonb_build_object('app', 'people', 'kind', 'join',
    'title', case when n = 1 then '1 person wants' else n || ' people want' end || ' to join the team',
    'note', 'Today › Waiting to join the team', 'href', 'index.html#waiting', 'count', n, 'due', null, 'urgent', false)) || out;
end;
$$;

-- ---- 5. the item's own page -------------------------------------------------------------------------------------

/** 099, and 113: detail says who rejected or cancelled it, and why. */
create or replace function public.orders_link_describe(p_ids uuid[])
returns setof public.os_link_row language sql stable security definer set search_path = public, pg_temp
as $$
  select r.id, r.request_number, r.title, r.status,
         case r.status when 'Received' then 'green' when 'Ordered' then 'blue' when 'Cancelled' then 'gray' when 'Rejected' then 'red' else 'amber' end,
         case r.status when 'Received' then null
           when 'Cancelled' then (select nullif(concat_ws(': ', nullif(e.actor_name, ''), nullif(e.note, '')), '') from request_events e
                                  where e.request_id = r.id and e.kind = 'cancelled' order by e.id desc limit 1)
           when 'Rejected' then (select nullif(concat_ws(': ', nullif(a.approver, ''), nullif(a.comment, '')), '') from approvals a
                                 where a.request_id = r.id and a.decision = 'reject' order by a.created_at desc limit 1)
           else 'not here yet' end,
         'orders/#/requests/' || r.request_number
  from requests r where auth.uid() is not null and r.id = any(p_ids) and request_visible(r.id);
$$;

revoke execute on function public.os_notice_request(), public.os_notice_sponsor_lead() from public, anon, authenticated;
revoke execute on function public.my_notice_updates(), public.my_site_inbox(), public.my_updates(), public.my_updates_read(text[]), public.my_inbox(),
  public.update_my_notification_events(jsonb) from public, anon;
grant execute on function public.my_notice_updates(), public.my_site_inbox(), public.my_updates(), public.my_updates_read(text[]), public.my_inbox(),
  public.update_my_notification_events(jsonb) to authenticated;   -- the first two are called by the others, as the person

select public.migration_done(113, '113_nothing_silent.sql');
