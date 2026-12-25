select public.migration_begin(115);

-- =============================================================================
-- 115: parts taken out of Inventory for a Workbench item stop counting as reserved
-- =============================================================================
--
--   1. inventory_work_uses: which Workbench item stock was taken out for. Its own table, so that the stock history everyone
--      with Inventory reads doesn't carry the id of an item in a private Space.
--   2. inventory_consume() (050) takes an optional work_item_id. The permission is the same as before ("Use parts");
--      the person must also be able to see the item, and be able to edit it if the part isn't linked to it yet. The page also
--      sends what it showed as still needed; if that has changed since, nothing is taken and the person is told the new number.
--   3. inventory_reserved() (061) counts what an item still needs: its "needs", less what was used for it.
--   4. pm_parts_used(): what was used for one item, for its page.
--   What was used is always worked out from the stock history, so Undo and "put back" need nothing of their own.
--   Nothing stored before this is changed.
-- =============================================================================

-- No foreign key on purpose: stock history outlives a deleted item, and an item put back from Recently deleted
-- (083) comes back with the same id, so what was used for it does too.
create table if not exists public.inventory_work_uses (
  op_id        uuid primary key references public.inventory_ops(id) on delete cascade,
  work_item_id uuid not null
);
create index if not exists inventory_work_uses_item on public.inventory_work_uses (work_item_id);
alter table public.inventory_work_uses enable row level security;
drop policy if exists "inventory and item read" on public.inventory_work_uses;
create policy "inventory and item read" on public.inventory_work_uses for select to authenticated using (
  (select public.inv_can_view()) and exists (select 1 from public.pm_items i where i.id = work_item_id and i.project_id = any((select public.pm_visible())::uuid[])));
revoke all on public.inventory_work_uses from anon, authenticated;
grant select on public.inventory_work_uses to authenticated;

/** How many of a part were used for an item: taken out, less what came back, leaving out what was undone. */
create or replace function public.pmx_part_used(p_item uuid, p_part uuid)
returns numeric
language sql stable security definer set search_path = public, pg_temp
as $$
  select greatest(0, coalesce(-sum(m.qty), 0))
  from inventory_work_uses w join inventory_ops o on o.id = w.op_id join inventory_movements m on m.op_id = o.id or m.returns_op = o.id
  where w.work_item_id = p_item and o.reversed_by is null and m.item_id = p_part;
$$;

/** What was used for an item, by Inventory part: { part id: how many }. For people who can see both. */
create or replace function public.pm_parts_used(p_item uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_object_agg(x.item_id, x.used), '{}'::jsonb)
  from (select o.item_id, pmx_part_used(p_item, o.item_id) used
        from inventory_work_uses w join inventory_ops o on o.id = w.op_id where w.work_item_id = p_item and o.item_id is not null group by o.item_id) x
  where x.used > 0 and inv_can_view()
    and exists (select 1 from pm_items i where i.id = p_item and i.project_id = any(pm_visible()));
$$;

/**
 * 061's; what's reserved is what's still needed. Each entry also says "need" (all of it), "used", and
 * which item it is ("item") when the caller can see it.
 */
create or replace function public.inventory_reserved(p_items uuid[])
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_seen uuid[] := pm_visible();
begin
  if not (inv_can_view() or pm_can_open()) then return '{}'::jsonb; end if;
  return coalesce((
    select jsonb_object_agg(item, jsonb_build_object('total', total, 'items', list))
    from (
      select f.ref_id item, sum(f.qty - u.used) total,
             jsonb_agg(jsonb_build_object('qty', f.qty - u.used, 'need', f.qty, 'used', u.used, 'ref', f.id,
               'item', case when p.id = any(v_seen) then i.id end, 'key', case when p.id = any(v_seen) then i.key end, 'title', case when p.id = any(v_seen) then i.title end,
               'project', case when p.id = any(v_seen) then p.name else 'A private project' end,
               'start', i.start_date, 'due', i.due_date) order by coalesce(i.start_date, i.due_date) nulls last) list
      from pm_refs f
      join pm_items i on i.id = f.item_id and i.archived_at is null and i.category <> 'done'
      join pm_projects p on p.id = i.project_id and p.archived_at is null
      cross join lateral (select pmx_part_used(f.item_id, f.ref_id) used) u
      where f.kind = 'inventory' and f.qty > u.used and f.ref_id = any(p_items)
      group by f.ref_id
    ) q), '{}'::jsonb);
end;
$$;

/**
 * 050's: take stock out for a subsystem / division / General shop: p { item_id, location_id, lot_id, qty, unit, use_for,
 * division_id, subsystem_id, project, note }, and 115's work_item_id: the Workbench item it's for. With one, use_for can be
 * left out (the item's own subsystem is used), and the part is linked to the item if it wasn't. "still" is what the page
 * showed as still needed (null: it didn't say): when that's no longer right, OS409, with the number now as the detail.
 */
create or replace function public.inventory_consume(p_op uuid, p jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_replay jsonb;
  v_item   inventory_items;
  v_loc    inventory_locations;
  v_qty    numeric;
  v_lot    inventory_lots;
  v_why    text;
  v_attr   jsonb;
  v_proj   text := left(trim(coalesce(p ->> 'project', '')), 120);
  v_work   uuid := nullif(p ->> 'work_item_id', '')::uuid;
  w        pm_items;
  s        pm_projects;
  v_ref    pm_refs;
  v_sub    uuid;
  v_div    uuid;
  v_still  numeric;
  v_used   numeric;
begin
  perform inv_require(array['inventory.use', 'inventory.manage']);
  v_replay := inv_op_begin(p_op, 'consume', nullif(p ->> 'item_id', '')::uuid, p ->> 'note');
  if v_replay is not null then return v_replay; end if;
  v_item := inv_lock_item(nullif(p ->> 'item_id', '')::uuid);
  v_loc := inv_location(nullif(p ->> 'location_id', '')::uuid, false);
  v_qty := inv_qty(v_item, inv_num(p, 'qty'), p ->> 'unit');
  if nullif(p ->> 'lot_id', '') is not null then
    select * into v_lot from inventory_lots where id = (p ->> 'lot_id')::uuid and item_id = v_item.id;
    if not found then raise exception 'That lot isn''t for "%".', v_item.name; end if;
  elsif v_item.track_lots then
    raise exception 'Pick which lot of "%" you''re using.', v_item.name;
  end if;
  v_why := inv_lot_problem(v_lot);
  if v_why is not null then
    raise exception 'Lot % of "%" % and can''t be used. Set it aside, or ask an inventory manager to check it.', inv_lot_label(v_lot), v_item.name, v_why;
  end if;
  if v_work is not null then
    select * into w from pm_items where id = v_work;
    if w.id is null or not coalesce(w.project_id = any(pm_visible()), false) then
      raise exception 'That work item doesn''t exist, or you can''t see it.' using errcode = '42501';
    end if;
    if w.archived_at is not null then raise exception '% is archived. Restore it first, or leave the work item empty.', w.key; end if;
    select * into s from pm_projects where id = w.project_id;
    if s.archived_at is not null then raise exception '% is in an archived Space. Restore the Space first, or leave the work item empty.', w.key; end if;
    select * into v_ref from pm_refs where item_id = w.id and kind = 'inventory' and ref_id = v_item.id for update;
    -- the part is locked by now, so of two people with the same item open the second one gets here after the first is done
    v_used := pmx_part_used(w.id, v_item.id);
    v_still := case when v_ref.qty is not null then greatest(0, v_ref.qty - v_used) end;   -- greatest() alone would make "didn't say" a 0
    if p ? 'still' and nullif(p ->> 'still', '')::numeric is distinct from v_still then
      raise exception '%', case
        when v_still is null then format('%s doesn''t say how many it needs any more. Check the amount, then take it out.', w.key)
        when v_still = 0 then format('%s doesn''t need more of these now: %s of %s are used. Nothing was taken out. Still need some? Type how many.', w.key, inv_fmt(v_used), inv_fmt(v_ref.qty))
        else format('%s needs %s %s now, not what this page showed. Nothing was taken out. Check the amount, then take it out.', w.key, inv_fmt(v_still), v_item.unit) end
        using errcode = 'OS409', detail = coalesce(inv_fmt(v_still), '');
    end if;
    if v_ref.id is null then
      if not pmx_may_edit(w) then
        raise exception '% doesn''t list this part, and your role in its Space can''t add it. Ask its owner to link the part, or leave the work item empty.', w.key using errcode = '42501';
      end if;
      insert into pm_refs (item_id, project_id, kind, ref_id, label, created_by)
      values (w.id, w.project_id, 'inventory', v_item.id, left(v_item.sku || ' · ' || v_item.name, 200), auth.uid())
      on conflict (item_id, kind, ref_id) do update set label = pm_refs.label returning * into v_ref;
    end if;
  end if;
  if v_work is not null and coalesce(p ->> 'use_for', '') = '' then
    -- nobody is asked twice who it's for: the item's subsystem or division, else its Space's
    select id into v_sub from org_subsystems where archived_at is null and id in (w.subsystem_id, s.subsystem_id) order by (id = w.subsystem_id) desc nulls last limit 1;
    if v_sub is null then
      select id into v_div from org_divisions where archived_at is null and id in (w.division_id, s.division_id) order by (id = w.division_id) desc nulls last limit 1;
    end if;
    v_attr := inv_attribution(case when v_sub is not null then 'subsystem' when v_div is not null then 'division' else 'general' end, v_div, v_sub);
  else
    v_attr := inv_attribution(p ->> 'use_for', nullif(p ->> 'division_id', '')::uuid, nullif(p ->> 'subsystem_id', '')::uuid);
    perform inv_remember(v_attr, v_proj);
  end if;
  -- the history and the usage report name the item (never its title; nothing at all for a private Space)
  if v_work is not null and s.visibility = 'team' then v_proj := left(concat_ws(' · ', w.key, nullif(v_proj, '')), 120); end if;
  perform inv_line(p_op, 'consume', v_item.id, v_loc.id, v_lot.id, 'available', -v_qty,
                   v_attr || jsonb_build_object('project', v_proj, 'qty_entered', inv_num(p, 'qty'),
                                                'unit_entered', coalesce(nullif(p ->> 'unit', ''), v_item.unit), 'unit_cost', v_item.unit_cost));
  if v_work is not null then
    insert into inventory_work_uses (op_id, work_item_id) values (p_op, v_work);
    perform pmx_log(w.project_id, w.id, 'link', 'Used ' || inv_fmt(v_qty) || ' of ' || pmx_ref_name('inventory', v_ref.label),
                    jsonb_build_object('kind', 'inventory', 'ref', v_item.id));
  end if;
  return inv_op_end(p_op, jsonb_build_object('qty', v_qty, 'item_id', v_item.id, 'location_id', v_loc.id) || v_attr || inv_totals(v_item.id));
end;
$$;

/** The item's history says when a use was undone, so it doesn't claim parts that went back on the shelf. */
create or replace function public.pmx_part_use_undone()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform pmx_log(i.project_id, i.id, 'link', 'Undid using ' || pmx_ref_name('inventory', t.sku || ' · ' || t.name),
                  jsonb_build_object('kind', 'inventory', 'ref', t.id))
  from inventory_work_uses u, pm_items i, inventory_items t where u.op_id = new.id and i.id = u.work_item_id and t.id = new.item_id;
  return null;
end;
$$;
drop trigger if exists pmx_part_use_undone on public.inventory_ops;
create trigger pmx_part_use_undone after update of reversed_by on public.inventory_ops
  for each row when (old.reversed_by is null and new.reversed_by is not null)
  execute function public.pmx_part_use_undone();

revoke execute on function public.pmx_part_used(uuid, uuid), public.pmx_part_use_undone() from public, anon, authenticated;
revoke execute on function public.pm_parts_used(uuid), public.inventory_reserved(uuid[]), public.inventory_consume(uuid, jsonb) from public, anon;
grant execute on function public.pm_parts_used(uuid), public.inventory_reserved(uuid[]), public.inventory_consume(uuid, jsonb) to authenticated;

select public.migration_done(115, '115_use_parts.sql');
