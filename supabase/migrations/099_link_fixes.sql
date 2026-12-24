select public.migration_begin(99);

-- =============================================================================
-- 099: links between apps, the fixes from the December 2026 links review
-- =============================================================================
--
--   * A record linked to a Workbench item keeps its saved name and note from people who can't open that record. They
--     only learn that something is linked (pm_hidden_refs). History names records by their number, never their title.
--   * A draft request is seen by its requester and by whoever approves or places orders, nobody else.
--   * A cancelled or rejected order no longer counts as late.
--   * Archived work, and work in an archived Space, stays out of the Inbox.
--   * A request remembers which subsystem it's for, so renaming the subsystem doesn't cut its Space off from its orders.
-- =============================================================================

-- ---- drafts ---------------------------------------------------------------------------------------------
/** May the caller see this request? A draft is its requester's, and open to people who approve or order. */
create or replace function public.request_visible(p_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select is_member() and exists (
    select 1 from requests r where r.id = p_id
      and (r.status <> 'Draft' or r.created_by = auth.uid() or has_permission('request.review') or has_permission('request.order')));
$$;
revoke execute on function public.request_visible(uuid) from public, anon, authenticated;

alter policy "signed-in read" on public.requests using (
  (select is_member()) and (status <> 'Draft' or created_by = (select auth.uid())
    or (select has_permission('request.review')) or (select has_permission('request.order'))));
-- what belongs to a request is seen with it (the inner read goes through the rule above)
alter policy "signed-in read" on public.request_items using ((select is_member()) and exists (select 1 from public.requests r where r.id = request_id));
alter policy "signed-in read" on public.request_events using ((select is_member()) and exists (select 1 from public.requests r where r.id = request_id));
alter policy "signed-in read" on public.request_watchers using ((select is_member()) and exists (select 1 from public.requests r where r.id = request_id));
alter policy "signed-in read" on public.approvals using ((select is_member()) and exists (select 1 from public.requests r where r.id = request_id));
alter policy "signed-in read" on public.cost_changes using ((select is_member()) and exists (select 1 from public.requests r where r.id = request_id));
alter policy "signed-in read" on public.order_information using ((select is_member()) and exists (select 1 from public.requests r where r.id = request_id));

-- the functions that read requests for the caller: 080's files (and comments), 081's watching, 033's lines

create or replace function public.attachment_access(p_kind text, p_owner uuid, p_edit boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
as $$
declare v_item pm_items;
begin
  if auth.uid() is null or not is_member() then return false; end if;
  if p_kind = 'sponsor' then
    return has_permission('sponsors.edit') or (not p_edit and has_permission('sponsors.view'));
  elsif p_kind = 'request' then
    if not p_edit then return request_visible(p_owner); end if;
    return has_permission('request.review') or has_permission('request.order')
      or exists (select 1 from requests where id = p_owner and created_by = auth.uid());
  elsif p_kind in ('finance', 'purchase') then
    return has_permission('finances.edit') or (not p_edit and has_permission('finances.view'));
  elsif p_kind = 'item' then
    select * into v_item from pm_items where id = p_owner;
    if v_item.id is null or not (v_item.project_id = any(pm_visible())) then return false; end if;
    return not p_edit or (v_item.archived_at is null and pmx_may_edit(v_item));
  elsif p_kind = 'part' then
    if not exists (select 1 from inventory_items where id = p_owner) then return false; end if;
    return case when p_edit then has_permission('inventory.manage') else inv_can_view() end;
  elsif p_kind = 'event' then
    if not exists (select 1 from ev_events where id = p_owner) then return false; end if;
    return case when p_edit then ev_runs(p_owner) else ev_sees(p_owner) end;
  end if;
  return false;
end;
$$;

create or replace function public.os_watch_info(p_kind text, p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
as $$
declare
  v_users uuid[];
  v_manage boolean;
  v_owner uuid;
  v_item pm_items;
begin
  if auth.uid() is null or not is_member() then raise exception 'Sign in first.'; end if;
  if p_kind = 'request' then
    select created_by into v_owner from requests where id = p_id;
    if not found or not request_visible(p_id) then raise exception 'That request no longer exists.'; end if;
    select array_agg(user_id order by created_at) into v_users from request_watchers where request_id = p_id;
    v_manage := v_owner = auth.uid() or has_permission('request.review') or has_permission('request.order');
  elsif p_kind = 'sponsor' then
    if not (has_permission('sponsors.edit') or has_permission('sponsors.view')) then
      raise exception 'Your role does not allow this action (sponsors.view).';
    end if;
    if not exists (select 1 from sponsor_cards where id = p_id) then raise exception 'That card was deleted by someone else.'; end if;
    select array_agg(user_id) into v_users from sponsor_watchers where card_id = p_id;
    v_manage := has_permission('sponsors.edit');
  elsif p_kind = 'item' then
    select * into v_item from pm_items where id = p_id;
    if v_item.id is null or not (v_item.project_id = any(pm_visible())) then raise exception 'That item doesn''t exist.'; end if;
    select array_agg(user_id) into v_users from pm_people where item_id = p_id and kind = 'watch';
    v_manage := v_item.archived_at is null and pmx_may_edit(v_item);
  else
    raise exception 'Unknown kind of record.';
  end if;
  return jsonb_build_object(
    'watchers', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(trim(p.full_name), ''), p.email, 'Someone'))
                                           order by array_position(v_users, p.id))
                          from profiles p where p.id = any(coalesce(v_users, '{}'))), '[]'::jsonb),
    'me', auth.uid() = any(coalesce(v_users, '{}')),
    'can_manage', coalesce(v_manage, false));
end;
$$;

create or replace function public.set_request_watch(p_request uuid, p_user uuid, p_on boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
as $$
declare
  v_owner uuid;
begin
  if auth.uid() is null then raise exception 'Sign in first.'; end if;
  select created_by into v_owner from requests where id = p_request;
  if not found or not request_visible(p_request) then raise exception 'That request no longer exists.'; end if;
  if p_user is distinct from auth.uid()
     and v_owner is distinct from auth.uid()
     and not (has_permission('request.review') or has_permission('request.order')) then
    raise exception 'Only the requester or a lead can add or remove other watchers.';
  end if;
  if p_on then
    if not exists (select 1 from profiles where id = p_user) then raise exception 'That person doesn''t have an account.'; end if;
    insert into request_watchers (request_id, user_id, added_by) values (p_request, p_user, auth.uid()) on conflict do nothing;
  else
    delete from request_watchers where request_id = p_request and user_id = p_user;
  end if;
end;
$$;

create or replace function public.inventory_order_lines(p_request uuid, p_open_only boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
as $$
declare v jsonb;
begin
  perform inv_require(array['inventory.view', 'inventory.use', 'inventory.receive', 'inventory.count', 'inventory.manage']);
  select coalesce(jsonb_agg(x.j order by x.ordered_on nulls last, x.request_number, x.position), '[]') into v
  from (
    select oi.order_date ordered_on, r.request_number, ri.position, jsonb_build_object(
      'request_id', r.id, 'request_number', r.request_number, 'title', r.title, 'status', r.status, 'subsystem', r.subsystem,
      'requester', r.requester, 'ordered_on', oi.order_date, 'line_id', ri.id, 'position', ri.position, 'item_name', ri.item_name,
      'vendor', ri.vendor, 'part_number', ri.part_number, 'product_link', ri.product_link, 'quantity', ri.quantity,
      'unit_price', ri.unit_price, 'arrived_on', ri.arrived_on, 'received', g.got,
      'outstanding', greatest(coalesce(ri.quantity, 0) - g.got, 0),
      'link', case when l.item_id is null then null else jsonb_build_object('item_id', l.item_id, 'units_per', l.units_per, 'sku', i.sku,
                'name', i.name, 'unit', i.unit, 'decimals', i.decimals, 'track_lots', i.track_lots, 'default_location_id', i.default_location_id) end,
      'suggest', case when l.item_id is null and length(inv_norm(ri.part_number)) >= 3 then (
          select jsonb_agg(jsonb_build_object('item_id', s.id, 'sku', s.sku, 'name', s.name, 'unit', s.unit, 'pack_qty', s.pack_qty))
          from (select distinct on (c.id) c.id, c.sku, c.name, c.unit, coalesce(sp.pack_qty, 1) pack_qty
                from inventory_items c left join inventory_supplier_parts sp on sp.item_id = c.id and inv_norm(sp.supplier_pn) = inv_norm(ri.part_number)
                where c.status <> 'archived' and (inv_norm(c.mpn) = inv_norm(ri.part_number) or sp.id is not null)
                order by c.id limit 3) s) end
    ) j
    from request_items ri
    join requests r on r.id = ri.request_id
    left join order_information oi on oi.request_id = r.id
    left join lateral (select coalesce(sum(rc.qty_order), 0) got from inventory_receipts rc where rc.request_item_id = ri.id and rc.reversed_at is null) g on true
    left join inventory_order_links l on l.request_item_id = ri.id
    left join inventory_items i on i.id = l.item_id
    where (p_request is not null and r.id = p_request and request_visible(r.id))
       or (p_request is null and (r.status = 'Ordered' or (r.status = 'Received' and g.got > 0 and g.got < coalesce(ri.quantity, 0))))
  ) x
  where not coalesce(p_open_only, false) or (x.j ->> 'outstanding')::numeric > 0;
  return v;
end;
$$;


-- ---- what a linked order says ---------------------------------------------------------------------------
create or replace function public.orders_link_describe(p_ids uuid[])
returns setof public.os_link_row language sql stable security definer set search_path = public, pg_temp
as $$
  select r.id, r.request_number, r.title, r.status,
         case r.status when 'Received' then 'green' when 'Ordered' then 'blue' when 'Cancelled' then 'gray' when 'Rejected' then 'red' else 'amber' end,
         case when r.status in ('Received', 'Cancelled', 'Rejected') then null else 'not here yet' end,
         'orders/#/requests/' || r.request_number
  from requests r where auth.uid() is not null and r.id = any(p_ids) and request_visible(r.id);
$$;
create or replace function public.orders_link_search(p_q text, p_limit int)
returns setof public.os_link_row language sql stable security definer set search_path = public, pg_temp
as $$
  select d.* from (
    select r.id from requests r
    where auth.uid() is not null and length(trim(coalesce(p_q, ''))) > 0
      and (r.request_number || ' ' || r.title) ilike '%' || replace(replace(replace(trim(p_q), '\', '\\'), '%', '\%'), '_', '\_') || '%'
      and (r.status <> 'Draft' or request_visible(r.id))
    order by r.created_at desc limit least(greatest(coalesce(p_limit, 12), 1), 50)) m
  cross join lateral public.orders_link_describe(array[m.id]) d;
$$;

-- ---- late orders (061), without the ones that will never come ----------------------------------------------

create or replace function public.pm_order_warnings(p_project uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
as $$
  select coalesce(jsonb_agg(jsonb_build_object('item', i.id, 'key', i.key, 'title', i.title, 'start', coalesce(i.start_date, i.due_date),
           'request', r.id, 'number', r.request_number, 'status', r.status, 'request_title', case when request_visible(r.id) then r.title else '' end)
         order by coalesce(i.start_date, i.due_date), i.key), '[]'::jsonb)
  from pm_projects p
  join pm_items i on i.project_id = p.id and i.archived_at is null and i.category <> 'done'
  join pm_refs f on f.item_id = i.id and f.kind = 'order'
  join requests r on r.id = f.ref_id
  where p.id = p_project and p.id = any(pm_visible())
    and r.status not in ('Ordered', 'Received', 'Cancelled', 'Rejected')
    and coalesce(i.start_date, i.due_date) <= current_date + coalesce((p.settings ->> 'order_lead_days')::int, 7);
$$;

create or replace function public.pmx_order_alerts()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
as $$
declare r record; v_n int := 0;
begin
  for r in
    select i.id item, i.owner_id, p.lead_id, f.ref_id, rq.request_number, rq.status, coalesce(i.start_date, i.due_date) as starts
    from pm_items i
    join pm_projects p on p.id = i.project_id and p.archived_at is null
    join pm_refs f on f.item_id = i.id and f.kind = 'order'
    join requests rq on rq.id = f.ref_id
    where i.archived_at is null and i.category <> 'done' and rq.status not in ('Ordered', 'Received', 'Cancelled', 'Rejected')
      and coalesce(i.start_date, i.due_date) <= current_date + coalesce((p.settings ->> 'order_lead_days')::int, 7)
      and not exists (select 1 from pm_order_alerts a where a.item_id = i.id and a.ref_id = f.ref_id and a.sent_at > now() - interval '3 days')
    limit 300
  loop
    perform pmx_notify(array_remove(array[r.owner_id, r.lead_id], null), 'dependency', r.item,
      'Order not placed: ' || r.request_number,
      r.request_number || ' is ' || r.status || ', and this ' || case when r.starts < current_date then 'started ' else 'starts ' end
        || to_char(r.starts, 'Mon DD') || '.');
    insert into pm_order_alerts (item_id, ref_id) values (r.item, r.ref_id)
    on conflict (item_id, ref_id) do update set sent_at = now();
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;


-- ---- linked records the person can't open --------------------------------------------------------------------
/** May the caller see the record a link points to? Its own app decides, through the link registry (068). */
create or replace function public.os_ref_visible(p_kind text, p_ref uuid)
returns boolean language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare t os_link_types; ok boolean;
begin
  if auth.uid() is null or not is_member() then return false; end if;
  select * into t from os_link_types where key = p_kind;
  if t.key is null then return false; end if;
  if t.can_fn is not null then
    execute format('select %s()', t.can_fn::oid::regproc) into ok;
    if not coalesce(ok, false) then return false; end if;
  end if;
  execute format('select exists (select 1 from %s($1))', t.describe_fn::oid::regproc) into ok using array[p_ref];
  return ok;
end;
$$;
revoke execute on function public.os_ref_visible(text, uuid) from public, anon;
grant execute on function public.os_ref_visible(text, uuid) to authenticated;

-- the saved name and note are only read by people who can open the record
alter policy "project read" on public.pm_refs using (
  project_id = any((select public.pm_visible())::uuid[]) and public.os_ref_visible(kind, ref_id));

/** An item's links to records the caller can't open (or that are gone): [{ id, kind }], no names. */
create or replace function public.pm_hidden_refs(p_item uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', f.id, 'kind', f.kind) order by f.created_at), '[]')
  from pm_refs f where f.item_id = p_item and f.project_id = any(pm_visible()) and not os_ref_visible(f.kind, f.ref_id);
$$;
revoke execute on function public.pm_hidden_refs(uuid) from public, anon;
grant execute on function public.pm_hidden_refs(uuid) to authenticated;

/** How history names a link: "the order SG27-104", "the sponsor". Everyone in the Space reads history, so never a title. */
create or replace function public.pmx_ref_name(p_kind text, p_label text)
returns text language sql stable set search_path = public, pg_temp
as $$
  select case p_kind when 'order' then 'the order ' || split_part(p_label, ' · ', 1)
                     when 'inventory' then 'the inventory item ' || split_part(p_label, ' · ', 1)
                     when 'item' then 'the related item ' || split_part(p_label, ' · ', 1)
                     else 'the ' || lower(coalesce((select noun from os_link_types where key = p_kind), 'record')) end;
$$;
revoke execute on function public.pmx_ref_name(text, text) from public, anon, authenticated;


create or replace function public.pm_add_ref(p_item uuid, p_kind text, p_ref uuid, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
as $$
declare
  o pm_items;
  t os_link_types;
  r os_link_row;
  v_label text;
  v pm_refs;
begin
  select * into o from pm_items where id = p_item;
  if o.id is null then raise exception 'That item doesn''t exist.'; end if;
  perform pmx_need(o.project_id, 'view');
  if not pmx_may_edit(o) then perform pmx_need(o.project_id, 'edit'); end if;
  t := os_link_type(p_kind);
  if p_kind = 'item' and p_ref = p_item then raise exception 'An item can''t be related to itself.'; end if;
  if p_kind = 'item' and exists (select 1 from pm_refs where kind = 'item' and item_id = p_ref and ref_id = p_item) then
    raise exception 'Those two items are already related.';
  end if;
  execute format('select * from %s($1) limit 1', t.describe_fn::oid::regproc) into r using array[p_ref];
  if r.id is null then raise exception 'That % doesn''t exist.', t.noun; end if;
  v_label := case when coalesce(r.code, '') = '' then r.title else r.code || ' · ' || r.title end;
  insert into pm_refs (item_id, project_id, kind, ref_id, label, note, created_by)
  values (p_item, o.project_id, p_kind, p_ref, left(v_label, 200), left(coalesce(p_note, ''), 300), auth.uid())
  on conflict (item_id, kind, ref_id) do update set note = excluded.note returning * into v;
  perform pmx_log(o.project_id, p_item, 'link', 'Linked ' || pmx_ref_name(v.kind, v.label), jsonb_build_object('kind', v.kind, 'ref', v.ref_id));
  return to_jsonb(v);
end;
$$;

create or replace function public.pm_remove_ref(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
as $$
declare v pm_refs; o pm_items;
begin
  select * into v from pm_refs where id = p_id;
  if v.id is null then return; end if;
  select * into o from pm_items where id = v.item_id;
  if not pmx_may_edit(o) then perform pmx_need(o.project_id, 'edit'); end if;
  delete from pm_refs where id = p_id;
  perform pmx_log(o.project_id, o.id, 'link', 'Removed the link to ' || pmx_ref_name(v.kind, v.label), jsonb_build_object('kind', v.kind, 'ref', v.ref_id));
end;
$$;

create or replace function public.pm_set_ref_qty(p_ref uuid, p_qty numeric)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
as $$
declare v pm_refs; o pm_items;
begin
  select * into v from pm_refs where id = p_ref;
  if v.id is null then raise exception 'That link isn''t there any more.'; end if;
  if v.kind <> 'inventory' then raise exception 'Only Inventory parts have a quantity.'; end if;
  if p_qty is not null and p_qty <= 0 then raise exception 'Enter a quantity above 0, or leave it empty.'; end if;
  select * into o from pm_items where id = v.item_id;
  perform pmx_need(o.project_id, 'view');
  if not pmx_may_edit(o) then perform pmx_need(o.project_id, 'edit'); end if;
  update pm_refs set qty = p_qty where id = p_ref;
  perform pmx_log(o.project_id, o.id, 'link', case when p_qty is null then 'Stopped reserving ' || pmx_ref_name(v.kind, v.label)
    else 'Needs ' || trim(to_char(p_qty, 'FM999999990.###')) || ' of ' || pmx_ref_name(v.kind, v.label) end, jsonb_build_object('kind', v.kind, 'ref', v.ref_id));
end;
$$;


-- History can't be rewritten, and before this it held titles. Those older entries (they have no 'ref') are now read only by
-- whoever made them, except the ones about orders, which the whole team can see, and parts, for people with Inventory.
alter policy "project read" on public.pm_events using (
  project_id = any((select public.pm_visible())::uuid[])
  and (kind <> 'link' or data ? 'ref' or actor_id = (select auth.uid()) or summary like 'Linked the order %'
       or ((select public.inv_can_view()) and (summary like 'Linked the inventory item %' or summary like 'Needs %' or summary like 'Stopped reserving %'))));

-- ---- the Inbox (075), without archived work ------------------------------------------------------------------

create or replace function public.my_inbox_075()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
as $$
declare
  me   uuid := auth.uid();
  out  jsonb := '[]'::jsonb;
  part jsonb;
  n    int;
  today date := (now() at time zone 'America/New_York')::date;
begin
  if me is null then return out; end if;

  -- ---- Orders: my own requests ---------------------------------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.urgent desc, r.due), '[]') into part from (
      select 'orders' as app, 'request' as kind,
             coalesce(nullif(title, ''), 'Untitled request') as title,
             case when status = 'Changes Requested' then request_number || ' · sent back: make the changes and resubmit'
                  else request_number || ' · draft: not submitted yet' end as note,
             'orders/#/requests/' || request_number as href, null::int as count,
             updated_at::date as due, status = 'Changes Requested' as urgent
      from requests
      where created_by = me and status in ('Changes Requested', 'Draft')
      order by updated_at desc
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Orders: the queues -------------------------------------------------------------------------------
  begin
    if has_permission('request.review') then
      select count(*) into n from requests where status = 'Submitted';
      if n > 0 then
        out := out || jsonb_build_object('app', 'orders', 'kind', 'queue', 'title', n || case when n = 1 then ' request' else ' requests' end || ' to approve',
          'note', 'Orders › Queue › To approve', 'href', 'orders/#/approvals', 'count', n, 'due', null, 'urgent', false);
      end if;
    end if;
    if has_permission('request.order') then
      select count(*) into n from requests where status = 'Approved';
      if n > 0 then
        out := out || jsonb_build_object('app', 'orders', 'kind', 'queue', 'title', n || case when n = 1 then ' approved request' else ' approved requests' end || ' to order',
          'note', 'Orders › Queue › To order', 'href', 'orders/#/treasurer', 'count', n, 'due', null, 'urgent', false);
      end if;
      select count(*) into n from requests where status = 'Ordered';
      if n > 0 then
        out := out || jsonb_build_object('app', 'orders', 'kind', 'queue', 'title', n || case when n = 1 then ' order' else ' orders' end || ' awaiting delivery',
          'note', 'Orders › Queue › Awaiting delivery', 'href', 'orders/#/treasurer', 'count', n, 'due', null, 'urgent', false);
      end if;
    end if;
  exception when insufficient_privilege or undefined_table or undefined_column or undefined_function then null;
  end;

  -- ---- Sponsors: follow-ups due on cards I lead or watch ----------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'sponsors' as app, 'follow_up' as kind, 'Follow up with ' || c.name as title,
             case when c.follow_up < today then 'Sponsors · follow-up was due ' || to_char(c.follow_up, 'Mon FMDD')
                  else 'Sponsors · follow-up due today' end as note,
             'sponsors/#/sponsors/' || c.id as href, null::int as count, c.follow_up as due, c.follow_up < today as urgent
      from sponsor_cards c
      where c.follow_up is not null and c.follow_up <= today
        and (c.owner_id = me or exists (select 1 from sponsor_watchers w where w.card_id = c.id and w.user_id = me))
        and coalesce(
              (select s ->> 'kind' from app_settings a, jsonb_array_elements(case when jsonb_typeof(a.value -> 'stages') = 'array' then a.value -> 'stages' else '[]' end) s
               where a.key = 'sponsors' and s ->> 'key' = c.stage limit 1),
              case when c.stage in ('received', 'thanked', 'declined') then 'closed' else 'open' end) = 'open'
      order by c.follow_up
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Solar Evals: evaluations I'm writing --------------------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'evals' as app, 'eval' as kind,
             case when e.kind = 'self' then 'Finish your self-evaluation' else 'Finish ' || coalesce(nullif(e.member_name, ''), 'an') || '''s evaluation' end as title,
             concat_ws(' · ', 'Solar Evals', nullif(e.semester, ''), 'draft') as note,
             'evals/#/evals/' || e.id as href, null::int as count, e.updated_at::date as due, false as urgent
      from evals e
      where e.evaluator_id = me and e.status = 'draft'
      order by e.updated_at
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Projects: my work due soon, unread notifications ----------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'projects' as app, 'item' as kind, i.key || ' · ' || i.title as title,
             case when i.due_date < today then 'Projects · overdue since ' || to_char(i.due_date, 'Mon FMDD')
                  when i.due_date = today then 'Projects · due today'
                  else 'Projects · due ' || to_char(i.due_date, 'Dy Mon FMDD') end as note,
             'projects/#/projects/item/' || i.key as href, null::int as count, i.due_date as due, i.due_date < today as urgent
      from pm_items i
      where i.owner_id = me and i.category <> 'done' and i.archived_at is null
        and exists (select 1 from pm_projects p where p.id = i.project_id and p.archived_at is null) and i.due_date is not null and i.due_date <= today + 7
      order by i.due_date
      limit 10) r;
    out := out || part;
    select count(*) into n from pm_notifications where user_id = me and read_at is null;
    if n > 0 then
      out := out || jsonb_build_object('app', 'projects', 'kind', 'notifications', 'title', n || case when n = 1 then ' unread update' else ' unread updates' end || ' in Projects',
        'note', 'Projects › Inbox', 'href', 'projects/#/projects/inbox', 'count', n, 'due', null, 'urgent', false);
    end if;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Events: invitations I haven't answered --------------------------------------------------------------
  begin
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'events' as app, 'rsvp' as kind, 'Are you coming? ' || e.title as title,
             'Events · ' || to_char(e.starts_at at time zone 'America/New_York', 'Dy Mon FMDD, FMHH12:MI AM') as note,
             'events/#/events/e/' || e.id as href, null::int as count, (e.starts_at at time zone 'America/New_York')::date as due, false as urgent
      from ev_events e
      join ev_invitees v on v.event_id = e.id and v.user_id = me and not v.excused
      where e.ask_rsvp and e.cancelled_at is null and e.starts_at > now() and e.starts_at < now() + interval '14 days'
        and not exists (select 1 from ev_rsvps x where x.event_id = e.id and x.user_id = me)
      order by e.starts_at
      limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- ---- Events (075): polls to answer, shifts to confirm, shifts offered to me, sign-ups to approve -----------
  begin
    select coalesce(jsonb_agg(r order by r.due nulls last), '[]') into part from (
      select 'events' as app, 'poll' as kind,
             case when p.grid = 'shifts' then 'Which shifts can you do? ' else 'When are you free? ' end || p.title as title,
             'Events · ' || case when p.deadline is not null then 'answer by ' || to_char(p.deadline at time zone p.tz, 'Dy Mon FMDD, FMHH12:MI AM') else 'poll' end as note,
             'events/#/events/poll/' || p.id as href, null::int as count, (p.deadline at time zone p.tz)::date as due,
             coalesce(p.deadline < now() + interval '1 day', false) as urgent
      from ev_polls p join ev_poll_invitees i on i.poll_id = p.id and i.user_id = me
      where p.closed_at is null and p.event_id is null and (p.deadline is null or p.deadline > now())
        and not exists (select 1 from ev_availability a where a.poll_id = p.id and a.user_id = me)
      limit 10) r;
    out := out || part;
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'events' as app, 'shift' as kind, 'Confirm your shift: ' || e.title as title,
             'Events · ' || to_char(e.starts_at at time zone 'America/New_York', 'Dy Mon FMDD, FMHH12:MI AM') as note,
             'events/#/events' as href, null::int as count, (e.starts_at at time zone 'America/New_York')::date as due,
             e.starts_at < now() + interval '2 days' as urgent
      from ev_commitments c join ev_events e on e.id = c.event_id
      where c.user_id = me and c.status = 'pending' and e.cancelled_at is null and e.starts_at > now()
      order by e.starts_at limit 10) r;
    out := out || part;
    select coalesce(jsonb_agg(r order by r.due), '[]') into part from (
      select 'events' as app, 'swap' as kind, 'Can you take a shift? ' || e.title as title,
             'Events · ' || to_char(e.starts_at at time zone 'America/New_York', 'Dy Mon FMDD, FMHH12:MI AM') as note,
             'events/#/events' as href, null::int as count, (e.starts_at at time zone 'America/New_York')::date as due, false as urgent
      from ev_swaps w join ev_events e on e.id = w.event_id
      where w.to_user = me and w.status = 'offered' and e.starts_at > now()
      order by e.starts_at limit 10) r;
    out := out || part;
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'events' as app, 'approve' as kind, count(*) || case when count(*) = 1 then ' sign-up' else ' sign-ups' end || ' to approve: ' || s.title as title,
             'Events · shift schedule' as note, 'events/#/events/s/' || s.id as href, count(*)::int as count, null::date as due, false as urgent
      from ev_commitments c join ev_schedules s on s.id = c.schedule_id
      where c.status = 'requested' and (s.host_id = me or me = any(s.cohosts))
      group by s.id, s.title limit 10) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- most urgent first, then soonest
  select coalesce(jsonb_agg(x order by (x ->> 'urgent')::boolean desc, x ->> 'due' nulls last), '[]') into out from jsonb_array_elements(out) x;
  return out;
end;
$$;


-- ---- which subsystem a request is for ---------------------------------------------------------------------------
-- The form keeps the name the requester picked. subsystem_id keeps the subsystem itself.
alter table public.requests add column subsystem_id uuid references public.org_subsystems(id) on delete set null;
create index requests_subsystem_idx on public.requests (subsystem_id, season);

-- names subsystems used to have: the order form's own list may still offer one after a rename
create table public.org_subsystem_names (
  subsystem_id uuid not null references public.org_subsystems(id) on delete cascade,
  name_key     text not null,
  renamed_at   timestamptz not null default now(),
  primary key (subsystem_id, name_key)
);
alter table public.org_subsystem_names enable row level security;
revoke all on public.org_subsystem_names from anon, authenticated;

create or replace function public.org_subsystem_renamed()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if lower(trim(new.name)) <> lower(trim(old.name)) then
    insert into org_subsystem_names (subsystem_id, name_key) values (new.id, lower(trim(old.name)))
    on conflict (subsystem_id, name_key) do update set renamed_at = now();
  end if;
  return null;
end;
$$;
revoke execute on function public.org_subsystem_renamed() from public, anon, authenticated;
create trigger org_subsystem_renamed after update of name on public.org_subsystems
  for each row execute function public.org_subsystem_renamed();

/** The subsystem a name on a request means: one called that now (the requester's own if two are), else one that used to be. */
create or replace function public.request_subsystem(p_name text, p_person uuid)
returns uuid language sql stable security definer set search_path = public, pg_temp
as $$
  select x.id from (
    select s.id, 0 as former, s.archived_at, s.created_at, null::timestamptz as renamed_at from org_subsystems s where lower(trim(s.name)) = lower(trim(p_name))
    union all
    select s.id, 1, s.archived_at, s.created_at, n.renamed_at from org_subsystem_names n join org_subsystems s on s.id = n.subsystem_id
    where n.name_key = lower(trim(p_name))) x
  where trim(coalesce(p_name, '')) <> ''
  order by x.former, x.archived_at is not null,
           exists (select 1 from person_org o where o.user_id = p_person and o.subsystem_id = x.id) desc, x.renamed_at desc, x.created_at, x.id
  limit 1;
$$;
revoke execute on function public.request_subsystem(text, uuid) from public, anon, authenticated;

create or replace function public.requests_fill_subsystem()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if tg_op = 'UPDATE' and new.subsystem is not distinct from old.subsystem and old.subsystem_id is not null then return new; end if;
  if tg_op = 'INSERT' and new.subsystem_id is not null and exists (select 1 from org_subsystems where id = new.subsystem_id) then return new; end if;
  new.subsystem_id := request_subsystem(new.subsystem, new.created_by);
  return new;
end;
$$;
revoke execute on function public.requests_fill_subsystem() from public, anon, authenticated;

-- requests so far, without marking them as edited or telling anyone
alter table public.requests disable trigger user;
update public.requests set subsystem_id = public.request_subsystem(subsystem, created_by) where trim(coalesce(subsystem, '')) <> '';
alter table public.requests enable trigger user;

create trigger requests_fill_subsystem before insert or update of subsystem on public.requests
  for each row execute function public.requests_fill_subsystem();

-- 097's totals, by subsystem. A request from before its subsystem was added is still matched by name.

create or replace function public.pm_subsystem_spend(p_project uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
as $$
  select jsonb_build_object('season', current_season(), 'name', s.name,
      'spent', coalesce(sum(t.total) filter (where t.status in ('Ordered', 'Received')), 0),
      'committed', coalesce(sum(t.total) filter (where t.status = 'Approved'), 0),
      'waiting', coalesce(sum(t.total) filter (where t.status = 'Submitted'), 0),
      'count', count(t.status))
  from pm_projects p
  join org_subsystems s on s.id = p.subsystem_id
  left join lateral (
    select r.status, request_total(r.id) total from requests r
    where r.season = current_season() and coalesce(r.subsystem_id, request_subsystem(r.subsystem, r.created_by)) = s.id
      and r.status in ('Submitted', 'Approved', 'Ordered', 'Received')) t on true
  where p.id = p_project and p.id = any(pm_visible())
  group by s.name;
$$;


select public.migration_done(99, '099_link_fixes.sql');
