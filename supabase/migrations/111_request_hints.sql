select public.migration_begin(111);

-- =============================================================================
-- 111: "We already have this", and how long a vendor takes, while filling in a request
-- =============================================================================
--
--   1. request_part_key / request_name_key / request_link_key: how a part number, a name and a link are compared.
--      Equal or not, nothing in between: a wrong "we have this" is worse than none.
--   2. request_hints(items, vendor, request): for each typed item, what's on the shelf and which other open or lately
--      ordered requests have it; and the usual days from ordered to received for the vendor.
--      It only reads. It says nothing the caller can't already open: no drafts (not even to approvers), and the
--      shelf only for people who can open Inventory.
--   Nothing stored is changed.
-- =============================================================================

/**
 * A part number to compare: no case, no spaces. '' when it can't tell parts apart ("N/A", "TBD", "12"). A short one
 * ("1206-3") only counts within its vendor, because different vendors reuse short numbers.
 */
create or replace function public.request_part_key(p_part text, p_vendor text)
returns text
language sql immutable set search_path = public, pg_temp
as $$
  select case
    when k !~ '[0-9]' or length(k) < 3 then ''
    when length(k) >= 7 then k
    when v = '' then ''
    else v || '|' || k
  end
  from (select lower(regexp_replace(left(coalesce(p_part, ''), 300), '\s+', '', 'g')) k, inv_norm(left(p_vendor, 300)) v) x;
$$;

/** A name to compare: "M3 x 8 screw" = "m3x8 Screw". The space between two numbers stays ("1 1/4" isn't "11/4"). '' for "Shipping" and the like. */
create or replace function public.request_name_key(p_name text)
returns text
language sql immutable set search_path = public, pg_temp
as $$
  select case when length(k) < 3 or k in ('shipping', 'tax', 'fee', 'fees', 'misc', 'miscellaneous', 'other', 'part', 'parts', 'item', 'items', 'various', 'test', 'tbd', 'n/a', 'none') then '' else k end
  from (select regexp_replace(regexp_replace(lower(trim(left(coalesce(p_name, ''), 300))), '\s+', ' ', 'g'), '(?<![0-9]) | (?![0-9])', '', 'g') k) x;
$$;

/**
 * A product link to compare: without https://, www., the "came from" parts (utm_…, gclid…) and Amazon's extra text.
 * '' for anything that isn't one product's page: a home page, a cart, a search, a list.
 */
create or replace function public.request_link_key(p_link text)
returns text
language plpgsql immutable set search_path = public, pg_temp
as $$
declare
  v text := regexp_replace(lower(trim(left(coalesce(p_link, ''), 2000))), '^(https?://)?(www\.)?', '');
  v_path text; v_query text; v_hash text; m text[];
begin
  if v !~ '^[a-z0-9.-]+\.[a-z]{2,}([/?#:]|$)' then return ''; end if;
  m := regexp_match(v, '^(?:smile\.|m\.)?(amazon\.[a-z.]+)/(?:[^?#]*/)?(?:dp|gp/product|gp/aw/d)/([a-z0-9]{10})(?:[/?#]|$)');
  if m is not null then return m[1] || '/dp/' || m[2]; end if;

  v_hash  := coalesce(substring(v from '#(.*)$'), '');
  v       := split_part(v, '#', 1);
  v_query := coalesce(substring(v from '\?(.*)$'), '');
  v_path  := rtrim(split_part(v, '?', 1), '/');
  -- what's left of the address says which product it is; what only says where the click came from goes
  select coalesce(string_agg(p, '&' order by p), '') into v_query from regexp_split_to_table(v_query, '&') p
  where p <> '' and p !~ '^(utm_[a-z_]+|gclid|gclsrc|gbraid|wbraid|gad_[a-z]+|dclid|fbclid|msclkid|ttclid|yclid|igshid|srsltid|mc_[a-z]+|_ga|_gl|_pos|_sid|_ss|_psq|ref|ref_|referrer|cm_[a-z_]+)(=|$)'
    and not (v_path ~ '(^|\.)digikey\.[a-z.]+/' and p ~ '^(s|curr|cur|lang)=');
  if v_path !~ '/' then
    -- mcmaster.com/#91292A113 is mcmaster.com/91292A113
    if v_hash ~ '^/?[a-z0-9-]*[0-9][a-z0-9-]*/?$' then v_path := v_path || '/' || trim(v_hash, '/');
    elsif v_query = '' then return ''; end if;
  end if;
  if v_path ~ '/(shopping-?cart|cart|basket|checkout|search|s|orders?|ordering|wishlist|hz|login|account)(/|\.|$)'
     or v_path ~ '^mcmaster\.com/products(/|$)' or v_path ~ '^digikey\.[a-z.]+/.*products/(filter|category)(/|$)' then return ''; end if;
  return v_path || case when v_query <> '' then '?' || v_query else '' end;
end;
$$;

/**
 * p_items: [{ name, part, link, vendor }] as typed; p_vendor: the request's vendor ('' = don't look); p_request: the request
 * being edited or looked at (left out of the answer).
 * → { lines: [{ n, shelf?: { id, name, unit, qty, reserved, place, places, counted, changed }, more, requests?: [{ number, title, status, ordered }] }],
 *     vendor: { days, orders } | null }.   n counts from 0. Items with nothing to say aren't listed.
 */
create or replace function public.request_hints(p_items jsonb, p_vendor text, p_request uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_lines  jsonb;
  v_vendor jsonb;
  v_key    text := inv_norm(left(p_vendor, 300));
  v_shelf  boolean := inv_can_view();
begin
  if auth.uid() is null or not is_member() then
    raise exception 'Only people on the team can use this.' using errcode = '42501';
  end if;

  with typed as materialized (
    select x.n, x.vendor, x.pk, x.nk, case when count(*) over (partition by x.lk) = 1 then x.lk else '' end lk   -- one link on several items is a cart, not a product
    from (
      select (o - 1)::int n, inv_norm(left(i ->> 'vendor', 300)) vendor, request_part_key(i ->> 'part', i ->> 'vendor') pk,
             request_name_key(i ->> 'name') nk, request_link_key(i ->> 'link') lk
      from jsonb_array_elements(case when jsonb_typeof(p_items) = 'array' then p_items else '[]' end) with ordinality t(i, o)
      where o <= 500) x
  ), wanted as materialized (   -- 1 is the surest
    select n, 1 how, pk k, vendor, pk from typed where pk <> ''
    union all select n, 2, lk, vendor, pk from typed where lk <> ''
    union all select n, 3, nk, vendor, pk from typed where nk <> ''
  ),

  -- ---- other requests: still open, or ordered lately and not here yet ----
  open_lines as materialized (
    select r.id request_id, r.request_number, r.title, r.status, oi.order_date, r.created_at, ri.id, ri.product_link, inv_norm(ri.vendor) vendor,
           request_part_key(ri.part_number, ri.vendor) pk, request_name_key(ri.item_name) nk, request_link_key(ri.product_link) lk
    from requests r
    join request_items ri on ri.request_id = r.id
    left join order_information oi on oi.request_id = r.id
    where r.status in ('Submitted', 'Changes Requested', 'Approved', 'Ordered')
      and r.id is distinct from p_request
      and ri.arrived_on is null
      and case when r.status = 'Ordered' then oi.order_date > current_date - 90 else r.created_at > now() - interval '180 days' end
  ), in_requests as (
    select distinct on (w.n, l.request_id) w.n, l.request_id, l.request_number, l.title, l.status, l.order_date, l.created_at
    from wanted w
    join (select 1 how, pk k, o.* from open_lines o where pk <> ''
          union all select 2, lk, o.* from open_lines o where lk <> ''
          union all select 3, nk, o.* from open_lines o where nk <> '') l on l.how = w.how and l.k = w.k
    -- the same vendor's two different part numbers are two different parts, whatever their name or page
    where not (l.pk <> '' and w.pk <> '' and l.pk <> w.pk and l.vendor = w.vendor)
      and (w.how <> 2 or not exists (select 1 from open_lines s where s.request_id = l.request_id and s.id <> l.id and s.lk = w.k))
  ), requests_said as (
    select n, jsonb_agg(jsonb_build_object('number', request_number, 'title', title, 'status', status, 'ordered', order_date)
                        order by at) filter (where at <= 2) list, greatest(count(*) - 2, 0) more
    from (select *, row_number() over (partition by n order by (status = 'Ordered') desc, (status = 'Approved') desc, order_date desc nulls last, created_at desc) at from in_requests) q
    group by n
  ),

  -- ---- the shelf ----
  catalog as materialized (
    select i.id item_id, 1 how, request_part_key(i.mpn, '') k, '' vendor from inventory_items i where v_shelf and i.status <> 'archived' and i.mpn <> ''
    union all select i.id, 3, request_name_key(i.name), '' from inventory_items i where v_shelf and i.status <> 'archived'
    union all select sp.item_id, x.how, x.k, inv_norm(sp.supplier)
      from inventory_supplier_parts sp join inventory_items i on i.id = sp.item_id and i.status <> 'archived'
      cross join lateral (values (1, request_part_key(sp.supplier_pn, sp.supplier)), (2, request_link_key(sp.url))) x(how, k)
      where v_shelf and (sp.supplier_pn <> '' or sp.url <> '')
    -- an earlier order's line that someone received into this item
    union all select ol.item_id, 1, request_part_key(ri.part_number, ri.vendor), inv_norm(ri.vendor)
      from inventory_order_links ol join inventory_items i on i.id = ol.item_id and i.status <> 'archived'
      join request_items ri on ri.id = ol.request_item_id
      where v_shelf and ri.part_number <> ''
  ), on_shelf as (
    select w.n, c.item_id, min(w.how) how
    from wanted w join catalog c on c.how = w.how and c.k = w.k
    where w.how = 1 or w.pk = ''
       or not exists (select 1 from catalog o where o.item_id = c.item_id and o.how = 1 and o.k <> '' and o.vendor = w.vendor)
       or exists (select 1 from catalog o where o.item_id = c.item_id and o.how = 1 and o.k = w.pk)
    group by w.n, c.item_id
  ), counted as (
    select m.item_id, i.name, i.unit, t.qty, t.place, t.places, t.changed, inv_last_counted(i.id) counted,
           coalesce((select sum(f.qty) from pm_refs f join pm_items pi on pi.id = f.item_id and pi.archived_at is null and pi.category <> 'done'
                     join pm_projects p on p.id = pi.project_id and p.archived_at is null
                     where f.kind = 'inventory' and f.qty is not null and f.ref_id = i.id), 0) reserved
    from (select distinct item_id from on_shelf) m
    join inventory_items i on i.id = m.item_id
    cross join lateral (
      select sum(b.qty) qty, count(*) places, max(b.changed) changed, (array_agg(b.name order by b.qty desc, b.name))[1] place
      from (select lo.name, sum(s.qty) qty, max(s.updated_at) changed
            from inventory_stock s join inventory_locations lo on lo.id = s.location_id left join inventory_lots l on l.id = s.lot_id
            where s.item_id = i.id and s.status = 'available' and s.qty > 0 and (s.lot_id is null or inv_lot_problem(l) is null)
            group by lo.id, lo.name) b) t
    where t.qty > 0
  ), shelf_said as (
    select distinct on (m.n) m.n, jsonb_build_object('id', c.item_id, 'name', c.name, 'unit', c.unit, 'qty', c.qty, 'reserved', c.reserved,
             'place', c.place, 'places', c.places, 'counted', c.counted, 'changed', c.changed) shelf
    from on_shelf m join counted c using (item_id)
    order by m.n, m.how, c.qty desc, c.item_id
  )
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('n', t.n, 'shelf', s.shelf, 'requests', q.list, 'more', q.more)) order by t.n), '[]')
  into v_lines
  from typed t left join shelf_said s using (n) left join requests_said q using (n)
  where s.n is not null or q.n is not null;

  -- ---- the vendor's usual time: the middle one of its last 20 received orders, from 3 on ----
  if v_key <> '' then
    select case when count(*) >= 3 then jsonb_build_object('days', round(percentile_cont(0.5) within group (order by days))::int, 'orders', count(*)) end
    into v_vendor
    from (select oi.received_date - oi.order_date days
          from requests r join order_information oi on oi.request_id = r.id
          where r.status = 'Received' and oi.received_date >= oi.order_date
            and exists (select 1 from request_items ri where ri.request_id = r.id and inv_norm(ri.vendor) = v_key)
          order by oi.order_date desc, r.id limit 20) d;
  end if;
  return jsonb_build_object('lines', v_lines, 'vendor', v_vendor);
end;
$$;

revoke execute on function public.request_part_key(text, text) from public, anon, authenticated;
revoke execute on function public.request_name_key(text) from public, anon, authenticated;
revoke execute on function public.request_link_key(text) from public, anon, authenticated;
revoke execute on function public.request_hints(jsonb, text, uuid) from public, anon;
grant execute on function public.request_hints(jsonb, text, uuid) to authenticated;

select public.migration_done(111, '111_request_hints.sql');
