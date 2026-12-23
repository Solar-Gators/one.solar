-- 096: bugs the December testing found.
--   1. Everyone on the team can do what the Member role can, whatever other roles they have. Giving someone a role
--      replaced "Member", so a Vice President or Subsystem Lead could lose Inventory or Workbench. Nobody's roles change
--      here, and guests and former members still can't do anything.
--   2. An order whose items are all in Inventory already can be marked received again after "Undo received".
--   3. Search (Ctrl + K) finds people.
--   4. Raising an order's costs past a budget that blocks needs a reason.
--   5. Putting back a deleted funding source puts back which sponsors counted toward it.
select public.migration_begin(96);

-- ---- 1. Member access for everyone on the team ------------------------------------------------------------
create or replace function public.has_permission(p_permission text)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from profile_roles pr
    join role_permissions rp on rp.role = pr.role or (rp.role = 'member' and pr.role not in ('guest', 'alumni'))
    where pr.user_id = auth.uid() and rp.permission = p_permission
  );
$$;

create or replace function public.user_has_permission(p_user uuid, p_permission text)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (
    select 1 from profile_roles pr
    join role_permissions rp on rp.role = pr.role or (rp.role = 'member' and pr.role not in ('guest', 'alumni'))
    where pr.user_id = p_user and rp.permission = p_permission
  );
$$;

create or replace function public.pmx_has(p_user uuid, p_permission text)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select user_has_permission(p_user, p_permission); $$;

create or replace function public.users_with_permission(p_permission text)
returns uuid[]
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(array_agg(distinct pr.user_id), '{}')
  from profile_roles pr join role_permissions rp on rp.role = pr.role or (rp.role = 'member' and pr.role not in ('guest', 'alumni'))
  where rp.permission = p_permission;
$$;

-- ---- 2. Everything is in Inventory already: just mark the order Received ----------------------------------
create or replace function public.inventory_finish_order(p_request uuid)
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_req requests;
  r record;
begin
  perform inv_require(array['inventory.receive', 'inventory.manage']);
  select * into v_req from requests where id = p_request for update;
  if not found then raise exception 'Request not found.'; end if;
  if v_req.status = 'Received' then return v_req.status; end if;
  if v_req.status <> 'Ordered' then raise exception '% is "%", not Ordered.', v_req.request_number, v_req.status; end if;
  if exists (select 1 from request_items where request_id = p_request and inv_order_received(id) < coalesce(quantity, 0)) then
    raise exception 'Some of % hasn''t been added to Inventory yet.', v_req.request_number;
  end if;
  for r in select id from request_items where request_id = p_request loop
    perform inv_sync_order_line(r.id, current_date, '');
  end loop;
  return (select status from requests where id = p_request);
end;
$$;
revoke execute on function public.inventory_finish_order(uuid) from public, anon;
grant execute on function public.inventory_finish_order(uuid) to authenticated;

-- ---- 3. Search (075's function, people added) -------------------------------------------------------------
create or replace function public.search_everything(p_q text, p_limit int default 5)
returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp
as $$
declare
  q   text := lower(trim(coalesce(p_q, '')));
  n   int  := least(greatest(coalesce(p_limit, 5), 1), 20);
  out jsonb := '[]'::jsonb;
  part jsonb;
begin
  if length(q) < 2 or length(q) > 100 then return out; end if;

  -- rank: 0 = the number / key / name starts with it, 1 = contains it
  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'request' as kind, request_number as id, request_number || ' · ' || coalesce(nullif(title, ''), 'Untitled request') as title, status as sub
      from requests
      where strpos(lower(request_number), q) > 0 or strpos(lower(title), q) > 0
      order by (lower(request_number) like q || '%' or lower(title) like q || '%') desc, created_at desc
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  -- 096: people on the team (row-level security: a guest only reads their own row)
  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'person' as kind, p.id::text as id, coalesce(nullif(p.full_name, ''), p.email) as title,
             (select s.name from person_org o join org_subsystems s on s.id = o.subsystem_id where o.user_id = p.id order by o.main desc limit 1) as sub
      from profiles p
      where is_member() and is_member(p.id) and (strpos(lower(p.full_name), q) > 0 or strpos(lower(split_part(p.email, '@', 1)), q) > 0)
      order by (lower(p.full_name) like q || '%' or lower(p.full_name) like '% ' || q || '%') desc, p.full_name
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'part' as kind, id::text as id, name as title, sku as sub
      from inventory_items
      where status <> 'archived' and (strpos(lower(sku), q) > 0 or strpos(lower(name), q) > 0 or strpos(lower(mpn), q) > 0)
      order by (lower(sku) like q || '%' or lower(name) like q || '%') desc, name
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'sponsor' as kind, id::text as id, name as title, nullif(concat_ws(' · ', nullif(season, ''), nullif(stage, '')), '') as sub
      from sponsor_cards
      where strpos(lower(name), q) > 0 or strpos(lower(contact_name), q) > 0
      order by (lower(name) like q || '%') desc, season desc, name
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'project' as kind, key as id, name as title, key as sub
      from pm_projects
      where strpos(lower(key), q) > 0 or strpos(lower(name), q) > 0
      order by (lower(key) like q || '%' or lower(name) like q || '%') desc, name
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'item' as kind, key as id, key || ' · ' || title as title, category as sub
      from pm_items
      where strpos(lower(key), q) > 0 or strpos(lower(title), q) > 0
      order by (lower(key) like q || '%' or lower(title) like q || '%') desc, (category = 'done'), updated_at desc
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;

  begin
    select coalesce(jsonb_agg(r), '[]') into part from (
      select 'event' as kind, id::text as id, title, to_char(starts_at at time zone 'America/New_York', 'Mon DD, YYYY') as sub
      from ev_events
      where kind = 'event' and (strpos(lower(title), q) > 0 or strpos(lower(location), q) > 0)
      order by (lower(title) like q || '%') desc, starts_at desc
      limit n) r;
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;


  begin
    out := out || public.search_events_extra(p_q, n);
  exception when insufficient_privilege or undefined_table or undefined_column or undefined_function then null;
  end;
  return out;
end;
$$;

-- ---- 4. Costs (004's function, the budget check added) ----------------------------------------------------
create or replace function public.update_item_costs(p_request_id uuid, p_items jsonb, p_reason text)
returns int
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_req   requests;
  v_item  jsonb;
  v_row   request_items;
  v_txt   text;
  v_new   numeric;
  v_n     int := 0;
  v_who   text := my_display_name();
  v_why   text := trim(coalesce(p_reason, ''));
  v_before numeric := request_total(p_request_id);
  v_problem text;
begin
  perform require_permission('request.order');
  select * into v_req from requests where id = p_request_id for update;
  if not found then raise exception 'Request not found.'; end if;
  if v_req.status not in ('Approved', 'Ordered', 'Received') then
    raise exception '% is "%". Costs can be adjusted once a request is approved.', v_req.request_number, v_req.status;
  end if;

  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    select * into v_row from request_items where id = (v_item ->> 'id')::uuid and request_id = p_request_id for update;
    if not found then raise exception 'That item is not on %.', v_req.request_number; end if;

    if v_item ? 'unit_price' then
      v_txt := regexp_replace(trim(coalesce(v_item ->> 'unit_price', '')), '[$,]', '', 'g');
      if v_txt !~ '^\d*\.?\d+$' then
        raise exception '%: unit price must be a number of 0 or more.', v_row.item_name;
      end if;
      v_new := v_txt::numeric;
      if v_new is distinct from v_row.unit_price then
        insert into cost_changes (request_id, item_id, item_name, field, old_value, new_value, reason, changed_by, changed_by_name)
        values (p_request_id, v_row.id, v_row.item_name, 'unit_price', v_row.unit_price, v_new, v_why, auth.uid(), v_who);
        update request_items set unit_price = v_new where id = v_row.id;
        v_n := v_n + 1;
      end if;
    end if;

    if v_item ? 'shipping_cost' then
      v_txt := regexp_replace(trim(coalesce(v_item ->> 'shipping_cost', '')), '[$,]', '', 'g');
      if v_txt <> '' and v_txt !~ '^\d*\.?\d+$' then
        raise exception '%: shipping must be a number of 0 or more.', v_row.item_name;
      end if;
      v_new := nullif(v_txt, '')::numeric;
      if v_new is distinct from v_row.shipping_cost then
        insert into cost_changes (request_id, item_id, item_name, field, old_value, new_value, reason, changed_by, changed_by_name)
        values (p_request_id, v_row.id, v_row.item_name, 'shipping_cost', v_row.shipping_cost, v_new, v_why, auth.uid(), v_who);
        update request_items set shipping_cost = v_new where id = v_row.id;
        v_n := v_n + 1;
      end if;
    end if;
  end loop;

  -- 096: raising the cost past a budget that blocks needs a reason, like approving over budget does.
  if v_why = '' and request_total(p_request_id) > v_before then
    v_problem := budget_problem(p_request_id);
    if v_problem is not null then
      raise exception '% Say why under Reason to save it anyway.', replace(v_problem, 'Approving this would put', 'This would put');
    end if;
  end if;

  if v_n > 0 then update requests set updated_at = now() where id = p_request_id; end if;
  return v_n;
end;
$$;

-- ---- 5. Funding sources (047 and 083's functions, the sponsor links kept) ---------------------------------
create or replace function public.delete_fund(p_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare f finance_funds;
begin
  perform require_permission('finances.edit');
  select * into f from finance_funds where id = p_id;
  if found then
    perform keep_deleted('fund', f.id, coalesce(nullif(trim(f.name), ''), 'Funding source'), f.season, to_jsonb(f),
      jsonb_build_object('linked_sponsor_cards', coalesce((select jsonb_agg(id) from sponsor_cards where fund_id = f.id), '[]')));
  end if;
  delete from finance_funds where id = p_id;
end;
$$;

create or replace function public.restore_deleted_record(p_id bigint)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  d deleted_records;
  v_parent uuid;
  v_done jsonb;
begin
  select * into d from deleted_records where id = p_id for update;
  if not found then raise exception 'That deleted item is no longer kept.'; end if;
  if d.kind not in ('event', 'work_item') then
    v_done := restore_deleted_record_047(p_id);
    -- 096: the sponsor cards that counted toward this source do again (unless they were given another one since)
    if d.kind = 'fund' then
      update sponsor_cards set fund_id = d.record_id
      where fund_id is null and id in (select (x #>> '{}')::uuid from jsonb_array_elements(coalesce(d.children -> 'linked_sponsor_cards', '[]')) x);
    end if;
    return v_done;
  end if;
  if d.restored_at is not null then
    raise exception '% was already restored by % on %.', d.label, coalesce(nullif(d.restored_by_name, ''), 'someone'), to_char(d.restored_at, 'Mon DD');
  end if;
  if not is_member() then raise exception 'Sign in first.'; end if;

  if d.kind = 'event' then
    if not (d.deleted_by = auth.uid() or ev_sees_all()) then
      raise exception 'Only whoever deleted it, or someone who sees every event, can put it back.';
    end if;
    if exists (select 1 from ev_events where id = d.record_id) then raise exception '% is already there.', d.label; end if;
    perform os_put_back(d.children -> 'parts');
    insert into os_comments select * from jsonb_populate_recordset(null::os_comments, d.children -> 'comments') on conflict do nothing;
    insert into ev_log (event_id, actor_id, actor_name, action, details)
    values (d.record_id, auth.uid(), coalesce(my_display_name(), ''), 'restored',
            jsonb_build_object('deleted_by', d.deleted_by_name, 'deleted_at', d.deleted_at));
  else
    if not exists (select 1 from pm_projects where id = d.scope_id) then raise exception 'Its Space was deleted too, so % can''t go back.', d.label; end if;
    perform pmx_need(d.scope_id, 'delete');
    if exists (select 1 from pm_items where id = d.record_id) then raise exception '% is already there.', d.label; end if;
    -- under something that has gone since: it comes back at the top level
    v_parent := (d.snapshot ->> 'parent_id')::uuid;
    if v_parent is not null and not exists (select 1 from pm_items where id = v_parent) then
      d.children := jsonb_set(d.children, '{parts,0,rows,0,parent_id}', 'null');
    end if;
    perform os_put_back(d.children -> 'parts');
    perform pmx_log(d.scope_id, d.record_id, 'restored', format('Put back (deleted by %s on %s)', coalesce(nullif(d.deleted_by_name, ''), 'someone'), to_char(d.deleted_at, 'Mon DD')), '{}');
  end if;

  update deleted_records set restored_at = now(), restored_by_name = coalesce(my_display_name(), '') where id = d.id;
  return jsonb_build_object('kind', d.kind, 'record_id', d.record_id, 'label', d.label,
    'path', case when d.kind = 'event' then 'events/#/events/e/' || d.record_id else 'projects/#/projects/item/' || (d.snapshot ->> 'key') end);
end;
$$;

select public.migration_done(96, '096_bug_fixes.sql');
