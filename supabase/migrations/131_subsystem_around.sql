-- What the rest of one.solar has about a subsystem (or a whole division), in one read: work, orders, parts, dates, team files,
-- people and budget. The PLM Vault shows it under a subsystem's folders. Nothing is copied or stored.
-- It runs as the person asking (no security definer), so each app's own read rules decide: a part they can't open comes back
-- null, not empty. Budget amounts only for people who can see Finances (budget_use checks).
select public.migration_begin(131);

/** {work, orders, parts, dates, files, people, budget}: each {count, a few facts, rows: the first few}. */
create or replace function public.subsystem_around(p_subs uuid[], p_rows int default 5)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  k int := least(greatest(coalesce(p_rows, 5), 1), 50); today date := os_day(now()); v jsonb := '{}'; names text[]; divs uuid[]; x jsonb;
begin
  if not is_member() then raise exception 'Only for people on the team.' using errcode = '42501'; end if;
  select array_agg(lower(btrim(name))), array_agg(distinct division_id) into names, divs from org_subsystems where id = any(p_subs);
  if names is null then return v; end if;

  -- Work: what isn't done, late first, then by date
  if pm_can_open() then
    with i as (
      select i.key, i.title, s.name as state, i.category, o.full_name as who, i.due_date as due, i.blocked, coalesce(i.due_date < today, false) as late
      from pm_items i join pm_projects p on p.id = i.project_id join pm_statuses s on s.id = i.status_id left join profiles o on o.id = i.owner_id
      where i.archived_at is null and p.archived_at is null and i.category <> 'done' and coalesce(i.subsystem_id, p.subsystem_id) = any(p_subs))
    select jsonb_build_object('count', count(*), 'late', count(*) filter (where late), 'blocked', count(*) filter (where blocked), 'doing', count(*) filter (where category = 'doing'),
      'space', (select min(p.key) from pm_projects p where p.archived_at is null and p.subsystem_id = any(p_subs) having count(*) = 1),
      'rows', (select coalesce(jsonb_agg(r), '[]') from (select key, title, state, who, due, blocked, late from i order by late desc, due nulls last, category, key limit k) r)) into x from i;
    v := v || jsonb_build_object('work', x);
  end if;

  -- Orders: this season's, the ones still going first. Drafts aren't anyone's order yet.
  with o as (
    select r.id, r.request_number as number, r.title, r.status, r.requester as who, r.needed_by as due, r.created_at,
      (select count(*) from request_items t where t.request_id = r.id) as lines, (select count(*) from request_items t where t.request_id = r.id and t.arrived_on is not null) as arrived,
      case r.status when 'Ordered' then 1 when 'Approved' then 2 when 'Submitted' then 3 when 'Changes Requested' then 3 when 'Received' then 4 else 5 end as place
    from requests r where r.subsystem_id = any(p_subs) and r.season = (select value ->> 'season' from app_settings where key = 'general') and r.status <> 'Draft')
  select jsonb_build_object('count', count(*), 'waiting', count(*) filter (where place = 3), 'approved', count(*) filter (where place = 2), 'coming', count(*) filter (where place = 1),
    'rows', (select coalesce(jsonb_agg(r), '[]') from (select id, number, title, status, who, due, lines, arrived from o order by place, due nulls last, created_at desc limit k) r)) into x from o;
  v := v || jsonb_build_object('orders', x);

  -- Parts from Inventory it used (taken from stock, or straight from a delivery), and how many are left
  if inv_can_view() then
    with p as (
      select m.item_id, max(m.id) as last, max(m.occurred_on) as at, -sum(case when m.kind = 'direct_use' then -abs(m.qty) * sign(m.qty) else m.qty end) as used
      from inventory_movements m where m.subsystem_id = any(p_subs) and m.kind in ('consume', 'return', 'direct_use') group by m.item_id)
    select jsonb_build_object('count', count(*),
      'rows', (select coalesce(jsonb_agg(r), '[]') from (
        select t.id, t.name, t.unit, p.used, p.at, (select coalesce(sum(s.qty), 0) from inventory_stock s where s.item_id = t.id and s.status = 'available') as left,
          (select string_agg(distinct l.name, ', ') from inventory_stock s join inventory_locations l on l.id = s.location_id where s.item_id = t.id and s.qty > 0 and s.status = 'available') as place
        from p join inventory_items t on t.id = p.item_id where t.status <> 'archived' order by p.last desc limit k) r)) into x from p join inventory_items t on t.id = p.item_id where t.status <> 'archived';
    v := v || jsonb_build_object('parts', x);
  end if;

  -- Dates: events it's invited to by name, and the team's key dates
  with d as (
    select e.id::text, e.title, os_day(e.starts_at) as due, e.starts_at as at, e.location as place, 'event' as kind from ev_events e
    where e.kind = 'event' and e.cancelled_at is null and coalesce(e.ends_at, e.starts_at + interval '2 hours') > now()
      and (e.invite -> 'subsystems' ?| (p_subs::text[]) or e.invite -> 'divisions' ?| (divs::text[]))
    union all
    select null, k.name, k.day, null, '', 'date' from pm_key_dates k where coalesce(k.end_day, k.day) >= today)
  select jsonb_build_object('count', count(*), 'next', (select jsonb_build_object('title', title, 'due', due) from d order by due, at nulls first limit 1),
    'rows', (select coalesce(jsonb_agg(r), '[]') from (select * from d order by due, at nulls first limit k) r)) into x from d;
  v := v || jsonb_build_object('dates', x);

  -- Team files: what's in its Teams channels, newest first
  with c as (select library, folder from sharepoint_channels where subsystem_id = any(p_subs) and not hidden),
    f as (select s.name, s.link, s.folder_path as place, s.modified_at as at from sharepoint_files s join c on c.library = s.library and c.folder = s.channel
      where not s.is_folder and s.last_change not in ('deleted', 'gone'))
  select jsonb_build_object('count', count(*), 'channels', (select coalesce(jsonb_agg(folder order by folder), '[]') from c),
    'rows', (select coalesce(jsonb_agg(r), '[]') from (select * from f order by at desc nulls last, name limit k) r)) into x from f;
  v := v || jsonb_build_object('files', x);

  -- People: leads first
  with p as (
    select o.user_id as id, f.full_name as name, bool_or(o.leads) as leads, string_agg(distinct s.name, ', ') as subs
    from person_org o join profiles f on f.id = o.user_id join org_subsystems s on s.id = o.subsystem_id where o.subsystem_id = any(p_subs) and is_member(o.user_id) group by 1, 2)
  select jsonb_build_object('count', count(*), 'leads', (select coalesce(jsonb_agg(name order by name), '[]') from p where leads),
    'rows', (select coalesce(jsonb_agg(r), '[]') from (select * from p order by leads desc, name limit greatest(k, 12)) r)) into x from p;
  v := v || jsonb_build_object('people', x);

  if sees_finances() then
    select jsonb_build_object('count', count(*), 'amount', sum((b ->> 'amount')::numeric), 'used', sum((b ->> 'used')::numeric), 'pending', sum((b ->> 'pending')::numeric)) into x
    from jsonb_array_elements(budget_use(null)) b where lower(btrim(b ->> 'value')) = any(names);
    v := v || jsonb_build_object('budget', x);
  end if;
  return v;
end;
$$;
revoke execute on function public.subsystem_around(uuid[], int) from public, anon;
grant execute on function public.subsystem_around(uuid[], int) to authenticated;

select public.migration_done(131, '131_subsystem_around.sql');
