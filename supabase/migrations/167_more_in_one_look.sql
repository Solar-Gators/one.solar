-- Home, Updates and Search say more in one look. Nothing here shows anyone a record they couldn't open before.
select public.migration_begin(167);

-- ---- 1. Your week: who else is going --------------------------------------------------------------------------------

-- 103's my_today; new, for each event: asks (whether it wants an answer) and others: the names ev_going (166) gives this person for
-- that event. The rules are 166's own, so they can't drift apart: only people on its list, only those who said Going, and nobody for an AI.
create or replace function public.my_today()
returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp
as $$
declare
  me     uuid := auth.uid();
  today  date := (now() at time zone 'America/New_York')::date;
  coming jsonb := '[]'::jsonb;
  part   jsonb;
  reqs   jsonb := '[]'::jsonb;
  counts jsonb := '{}'::jsonb;
  n      int;
  late   int;
begin
  if me is null then return null; end if;

  -- ---- Events: invitations and shifts in the next two weeks ---------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.starts_at), '[]') into part from (
      select 'event' as kind, e.title, e.starts_at, e.ends_at, e.location, '' as role,
             (select x.answer from ev_rsvps x where x.event_id = e.id and x.user_id = me) as going,
             'events/#/events/e/' || e.id as href, e.ask_rsvp as asks, ev_going(e.id) as others
      from ev_events e
      join ev_invitees v on v.event_id = e.id and v.user_id = me and not v.excused
      where e.cancelled_at is null and e.starts_at > now() - interval '2 hours' and e.starts_at < now() + interval '14 days'
        and not exists (select 1 from ev_commitments c where c.event_id = e.id and c.user_id = me)
      order by e.starts_at
      limit 8) r;
    coming := coming || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  begin
    select coalesce(jsonb_agg(r order by r.starts_at), '[]') into part from (
      select 'shift' as kind, e.title, e.starts_at, e.ends_at, e.location, coalesce(sr.name, '') as role,
             case when c.status = 'confirmed' then 'yes' else c.status end as going,
             'events/#/events/s/' || c.schedule_id as href
      from ev_commitments c
      join ev_events e on e.id = c.event_id
      left join ev_shift_roles sr on sr.id = c.role_id
      where c.user_id = me and c.status in ('confirmed', 'pending', 'requested', 'proposed')
        and e.cancelled_at is null and e.starts_at > now() - interval '2 hours' and e.starts_at < now() + interval '14 days'
      order by e.starts_at
      limit 8) r;
    coming := coming || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  select coalesce(jsonb_agg(x order by x ->> 'starts_at'), '[]') into coming
  from (select x from jsonb_array_elements(coming) x order by x ->> 'starts_at' limit 8) s;

  -- ---- Orders: my open requests, and the team's ------------------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.updated_at desc), '[]') into reqs from (
      select request_number as number, coalesce(nullif(title, ''), 'Untitled request') as title, status, updated_at
      from requests
      where created_by = me and status not in ('Received', 'Rejected', 'Cancelled')
      order by updated_at desc
      limit 6) r;
    select jsonb_build_object(
      'open_requests', count(*) filter (where status in ('Submitted', 'Approved', 'Ordered')),
      'to_approve', count(*) filter (where status = 'Submitted'),
      'to_order', count(*) filter (where status = 'Approved'))
    into counts
    from requests;   -- 103: every season, like the Queue: last season's undelivered orders are still on their way
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Workbench: my open items ---------------------------------------------------------------------------
  begin
    select count(*), count(*) filter (where due_date < today) into n, late
    from pm_items where owner_id = me and category <> 'done' and archived_at is null;
  exception when insufficient_privilege or undefined_table or undefined_column then n := null;
  end;
  if n is not null then
    counts := counts || jsonb_build_object('my_work', n, 'my_overdue', late);
  end if;

  return jsonb_build_object(
    'season', (select value ->> 'season' from app_settings where key = 'general'),
    'coming', coming,
    'requests', reqs,
    'counts', counts);
end;
$$;
revoke execute on function public.my_today() from public, anon;
grant execute on function public.my_today() to authenticated;

-- ---- 2. Updates: who did it, and the thing it is about ---------------------------------------------------------------

-- 116's my_updates with one more field on a line, thing: { who, did, why, name, id, due, status, waits, vendor }. who did it (nobody for a
-- timed reminder), what an order became and why, and the record's own name, number, due date, status, how many others wait for it and
-- its one vendor. Every record is read as the person, so what they can't open adds nothing; who did it was in their own notices already.
do $$ begin
  if to_regprocedure('public.my_updates_116()') is null then alter function public.my_updates() rename to my_updates_116; end if;
end $$;
create or replace function public.my_updates()
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  me      uuid  := auth.uid();
  v_all   jsonb := my_updates_116();
  v_items jsonb;
begin
  if me is null then return v_all; end if;
  begin
    select jsonb_agg(l.x || jsonb_build_object('thing', jsonb_strip_nulls(jsonb_build_object(
             'who', nullif(nullif(nullif(coalesce(case when s.kind = 'joined' then w.full_name end, p.actor_name, s.actor_name, c.author_name), ''), 'one.solar'), 'Your team'),
             'did', case when s.kind = 'order' then s.title end, 'why', case when s.kind = 'order' then nullif(s.body, '') end,
             'name', coalesce(i.title, nullif(r.title, ''), e.title, k.name, t.name), 'id', coalesce(i.key, r.request_number),
             'due', case when i.category <> 'done' then i.due_date end,
             'status', coalesce(o.name, r.status),
             'waits', (select nullif(count(*), 0) from pm_deps d join pm_items y on y.id = d.to_item
                       where d.from_item = i.id and i.category <> 'done' and y.category <> 'done' and y.archived_at is null and y.owner_id <> me),
             'vendor', (select min(trim(q.vendor)) from request_items q where q.request_id = r.id and trim(coalesce(q.vendor, '')) <> '' having count(distinct lower(trim(q.vendor))) = 1)
           ))) order by l.o) into v_items
    from jsonb_array_elements(v_all -> 'items') with ordinality l(x, o)
    cross join lateral (select left(l.x ->> 'id', 1) as src, substr(l.x ->> 'id', 2)::bigint as n, jsonb_typeof(l.x -> 'list') is distinct from 'array' as one) a
    left join pm_notifications p on a.src = 'n' and p.id = a.n and p.user_id = me
    left join os_notices s on a.src = 's' and s.id = a.n and s.user_id = me
    left join os_mentions m on a.src = 'm' and m.id = a.n and m.user_id = me
    left join os_comments c on c.id = m.comment_id
    left join profiles w on s.kind = 'joined' and w.id = s.ref_id
    left join pm_items i on a.one and i.id = p.item_id
    left join pm_statuses o on o.id = i.status_id
    left join requests r on a.one and l.x ->> 'href' like 'orders/#/requests/%' and r.id = case when s.kind in ('order', 'paid_back') then s.ref_id when m.kind = 'request' then m.ref_id end
    left join ev_events e on e.id = case when s.kind in ('event_cancelled', 'event_moved', 'event_ask') then s.ref_id when m.kind = 'event' then m.ref_id end
    left join sponsor_cards k on s.kind = 'sponsor_lead' and k.id = s.ref_id
    left join inventory_items t on m.kind = 'part' and t.id = m.ref_id;
  exception when insufficient_privilege or undefined_table or undefined_column then return v_all;
  end;
  return jsonb_set(v_all, '{items}', coalesce(v_items, '[]'));
end;
$$;
revoke execute on function public.my_updates(), public.my_updates_116() from public, anon;
grant execute on function public.my_updates(), public.my_updates_116() to authenticated;

-- ---- 3. Search: how each thing is doing --------------------------------------------------------------------------------

-- 143's search_everything with one more field on a line, now: work { status, category, owner }, a request { status, paid }, a part
-- { left, unit, keep }, an event { at }, a Space { subsystem, icon, division, division_name }. It finds the same things, and every
-- record is read as the person. For someone's AI nothing is added: what it may know hasn't changed.
do $$ begin
  if to_regprocedure('public.search_everything_143(text, integer)') is null then alter function public.search_everything(text, integer) rename to search_everything_143; end if;
end $$;
create or replace function public.search_everything(p_q text, p_limit integer default 5)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  v_found jsonb := search_everything_143(p_q, p_limit);
  v_out   jsonb;
begin
  if ai_client() is not null or v_found = '[]' then return v_found; end if;
  begin
    select jsonb_agg(l.x || case when m.now is null then '{}' else jsonb_build_object('now', jsonb_strip_nulls(m.now)) end order by l.o) into v_out
    from jsonb_array_elements(v_found) with ordinality l(x, o)
    left join lateral (
      select jsonb_build_object('status', s.name, 'category', i.category, 'owner', nullif(p.full_name, '')) as now
        from pm_items i left join pm_statuses s on s.id = i.status_id left join profiles p on p.id = i.owner_id where l.x ->> 'kind' = 'item' and i.key = l.x ->> 'id'
      union all
      select jsonb_build_object('status', r.status, 'paid', r.already_paid) from requests r where l.x ->> 'kind' = 'request' and r.request_number = l.x ->> 'id'
      union all
      select jsonb_build_object('left', coalesce((select sum(t.qty) from inventory_stock t where t.item_id = n.id and t.status = 'available'), 0), 'unit', n.unit, 'keep', n.reorder_point)
        from inventory_items n where n.id = case when l.x ->> 'kind' = 'part' then (l.x ->> 'id')::uuid end
      union all
      select jsonb_build_object('at', e.starts_at) from ev_events e where e.id = case when l.x ->> 'kind' = 'event' then (l.x ->> 'id')::uuid end
      union all
      select jsonb_build_object('subsystem', b.name, 'icon', b.icon, 'division', v.id, 'division_name', v.name)
        from pm_projects j join org_subsystems b on b.id = j.subsystem_id join org_divisions v on v.id = b.division_id where l.x ->> 'kind' = 'project' and j.key = l.x ->> 'id'
    ) m on true;
  exception when insufficient_privilege or undefined_table or undefined_column then return v_found;
  end;
  return v_out;
end;
$$;
revoke execute on function public.search_everything(text, integer), public.search_everything_143(text, integer) from public, anon;
grant execute on function public.search_everything(text, integer), public.search_everything_143(text, integer) to authenticated;

-- ---- 4. Emails and Teams messages about a request -----------------------------------------------------------------------

-- The message shows the request, its amount and its steps by itself now (supabase/functions/send-notifications), so the texts say only
-- what is new. A text an Admin changed stays as it is: only one that is still word for word the first one is replaced.
do $$
declare
  v_all jsonb := (select value from app_settings where key = 'notifications');
  t     record;
begin
  if v_all -> 'templates' is null then return; end if;
  for t in select * from (values
    ('submitted', '{request_number} needs your approval', E'{requester} submitted "{title}": {total} from {vendor}.\nRule: {rule}',
      'Needs your approval: {title}', E'**{requester} asks for this.** You decide.\nRule: {rule}'),
    ('approved', '{request_number} was approved', E'Hi {first_name}, "{title}" was approved by {approver}. The treasurer will order it next.\nComment: {comment}',
      'Approved: {title}', E'**{approver} approved it.** The Treasurer buys it next.\nComment: {comment}'),
    ('ready_to_order', '{request_number} is ready to order', '"{title}" ({total} from {vendor}) was approved by {approver} and is ready to order.',
      'Ready to order: {title}', '**{approver} approved it.** It''s ready to buy.'),
    ('changes_requested', '{request_number}: changes requested', E'Hi {first_name}, {approver} asked for changes to "{title}":\n{comment}\nEdit it and submit again.',
      'Changes requested: {title}', E'**{approver} asked for changes:**\n{comment}\nEdit it and submit again.'),
    ('rejected', '{request_number} was rejected', E'Hi {first_name}, {approver} rejected "{title}":\n{comment}',
      'Rejected: {title}', E'**{approver} rejected it:**\n{comment}'),
    ('ordered', '{request_number} has been ordered', E'Hi {first_name}, "{title}" has been ordered from {vendor}.\nOrder / ticket number: {ticket}',
      'Ordered: {title}', E'**It''s on the way.** We tell you when it arrives.\nTicket number {ticket}'),
    ('received', '{request_number} has arrived', E'Hi {first_name}, "{title}" was marked received by {received_by}.\nWhere: {where}',
      'Arrived: {title}', E'**It''s here.** Marked received by {received_by}.\nWhere: {where}'),
    ('cancelled', '{request_number} was cancelled', E'Hi {first_name}, "{title}" was cancelled by {approver}.\nWhy: {comment}',
      'Cancelled: {title}', E'**{approver} cancelled it.**\nWhy: {comment}'),
    ('items_changed', '{request_number}: the items changed', E'Hi {first_name}, {approver} changed the items on "{title}" (now {total}):\n{changes}\nWhy: {comment}',
      'Items changed: {title}', E'**{approver} changed the items:**\n{changes}\nWhy: {comment}'),
    ('request_update', '{request_number} is now {status}', 'Hi {first_name}, "{title}" ({requester}) is now {status}. You''re getting this because you watch it.',
      '{status}: {title}', E'**It''s now {status}.**\nYou''re getting this because you watch it.')
  ) v(event, was_subject, was_body, subject, body) loop
    if v_all -> 'templates' -> t.event = jsonb_build_object('subject', t.was_subject, 'body', t.was_body) then
      v_all := jsonb_set(v_all, array['templates', t.event], jsonb_build_object('subject', t.subject, 'body', t.body));
    end if;
  end loop;
  update app_settings set value = v_all where key = 'notifications' and value is distinct from v_all;
end $$;

-- One that somebody paid for themself has other steps (sent, approved, paid back); the message has to know.
create or replace function public.notification_paid_already()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from requests where id = new.request_id and already_paid) then new.payload := new.payload || '{"already_paid": true}'; end if;
  return new;
end;
$$;
revoke execute on function public.notification_paid_already() from public, anon, authenticated;
drop trigger if exists notification_paid_already on public.notification_outbox;
create trigger notification_paid_already before insert on public.notification_outbox for each row
  when (new.request_id is not null) execute function public.notification_paid_already();

select public.migration_done(167, '167_more_in_one_look.sql');
