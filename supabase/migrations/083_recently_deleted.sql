select public.migration_begin(83);
-- =============================================================================
-- 083: Recently deleted, everywhere (plumbing consolidation, part 4)
--
--   Sponsors and Finances keep a copy of what's deleted for 90 days (047), Solar Evals keeps its own
--   (eval_deletions, 059). Events and Workbench items were deleted for good. Now:
--
--     * Deleting an event, or a Workbench item (with everything under it), keeps a copy in deleted_records first:
--       the row and every row that went with it (any table whose rows are deleted along with it, found from the
--       database's own foreign keys, so tables added later come along), plus its comments (082).
--     * restore_deleted_record puts them back. Events: whoever deleted it, or people who see every event.
--       Workbench items: people whose role in that Space has "Delete". People who have left are left out.
--       (The 047 version is kept as restore_deleted_record_047 and still does sponsors and Finances.)
--     * os_recently_deleted(): one list of everything this person could put back, from every app, newest first,
--       for the one.solar "Recently deleted" page. Each app's own list stays where it was.
-- =============================================================================

alter table public.deleted_records drop constraint if exists deleted_records_kind_check;
alter table public.deleted_records add constraint deleted_records_kind_check
  check (kind in ('sponsor_card', 'finance_sheet', 'finance_row', 'purchase', 'fund', 'event', 'work_item'));
alter table public.deleted_records add column if not exists scope_id uuid;   -- work_item: its Space

/** May I delete (and so put back) items in this Workbench Space? For the row security below. */
create or replace function public.pm_may_delete_in(p_project uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select p_project is not null and exists (select 1 from pm_projects where id = p_project)   -- its Space is gone: it can't come back
    and 'delete' = any(pmx_caps_for(p_project, auth.uid()));
$$;
revoke execute on function public.pm_may_delete_in(uuid) from public, anon;
grant execute on function public.pm_may_delete_in(uuid) to authenticated;

drop policy if exists "editors read" on public.deleted_records;
create policy "editors read" on public.deleted_records for select to authenticated using (
  public.is_member() and (
    (kind = 'sponsor_card' and public.has_permission('sponsors.edit'))
    or (kind in ('finance_sheet', 'finance_row', 'purchase', 'fund') and public.has_permission('finances.edit'))
    or (kind = 'event' and (deleted_by = auth.uid() or public.ev_sees_all()))
    or (kind = 'work_item' and public.pm_may_delete_in(scope_id))
  ));

-- ---- Keeping a copy of a row and everything that goes with it ------------------------------------------------
/**
 * Rows of p_table with these ids, then (in an order they can be put back in) the rows of every table that are
 * deleted along with them, and theirs, through ON DELETE CASCADE foreign keys: [{ "t": table, "rows": [...] }].
 */
create or replace function public.os_capture(p_table regclass, p_ids uuid[], p_depth int default 0)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  out  jsonb := '[]'::jsonb;
  r    record;
  v_rows jsonb;
  v_ids uuid[];
begin
  if p_depth = 0 then
    execute format('select coalesce(jsonb_agg(to_jsonb(x) order by array_position($1, x.id)), ''[]'') from %s x where x.id = any($1)', p_table)
      into v_rows using p_ids;
    out := jsonb_build_array(jsonb_build_object('t', p_table::text, 'rows', v_rows));
  end if;
  if p_depth > 3 or coalesce(cardinality(p_ids), 0) = 0 then return out; end if;
  for r in
    select c.conrelid::regclass as t, a.attname as col
    from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = p_table and c.confdeltype = 'c' and cardinality(c.conkey) = 1
      and c.conrelid <> p_table and c.conrelid::regclass::text not in ('deleted_records', 'os_mentions')
    order by 1, 2
  loop
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]'') from %s x where x.%I = any($1)', r.t, r.col) into v_rows using p_ids;
    continue when jsonb_array_length(v_rows) = 0;
    out := out || jsonb_build_object('t', r.t::text, 'rows', v_rows);
    -- and what goes with those rows, when they have a uuid id
    if exists (select 1 from pg_attribute where attrelid = r.t and attname = 'id' and atttypid = 'uuid'::regtype and not attisdropped) then
      select array_agg((x ->> 'id')::uuid) into v_ids from jsonb_array_elements(v_rows) x;
      out := out || os_capture(r.t, v_ids, p_depth + 1);
    end if;
  end loop;
  return out;
end;
$$;

/** Put captured rows back, in order. Rows already there are skipped; people who have left are left out. */
create or replace function public.os_put_back(p_parts jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  e    jsonb;
  t    regclass;
  v_rows jsonb;
  c    record;
begin
  for e in select x from jsonb_array_elements(coalesce(p_parts, '[]')) x loop
    t := (e ->> 't')::regclass;
    v_rows := e -> 'rows';
    for c in
      select a.attname, a.attnotnull from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
      where k.contype = 'f' and k.conrelid = t and k.confrelid = 'public.profiles'::regclass and cardinality(k.conkey) = 1
    loop
      select coalesce(jsonb_agg(case when x ->> c.attname is null or exists (select 1 from profiles p where p.id = (x ->> c.attname)::uuid) then x
                                     else jsonb_set(x, array[c.attname::text], 'null') end), '[]')
        into v_rows
      from jsonb_array_elements(v_rows) x
      where not (c.attnotnull and x ->> c.attname is not null and not exists (select 1 from profiles p where p.id = (x ->> c.attname)::uuid));
    end loop;
    continue when jsonb_array_length(v_rows) = 0;
    execute format('insert into %s overriding system value select * from jsonb_populate_recordset(null::%s, $1) on conflict do nothing', t, t) using v_rows;
  end loop;
end;
$$;

-- ---- Events --------------------------------------------------------------------------------------------------
alter function public.ev_delete_event(uuid) rename to evx_delete_event_075;

create or replace function public.ev_delete_event(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare v ev_events;
begin
  perform evx_not_a_shift(p_id);
  v := evx_require_runs(p_id);
  insert into deleted_records (kind, record_id, label, season, snapshot, children, deleted_by, deleted_by_name)
  values ('event', v.id, v.title, to_char(v.starts_at at time zone 'America/New_York', 'Mon FMDD, YYYY'), to_jsonb(v),
          jsonb_build_object('parts', os_capture('public.ev_events'::regclass, array[v.id]),
            'comments', coalesce((select jsonb_agg(to_jsonb(c)) from os_comments c where c.kind = 'event' and c.ref_id = v.id), '[]')),
          auth.uid(), coalesce(my_display_name(), ''));
  perform evx_delete_event_075(p_id);
end;
$$;

-- ---- Workbench items -----------------------------------------------------------------------------------------
alter function public.pm_delete_item(uuid, boolean) rename to pmx_delete_item_073;

create or replace function public.pm_delete_item(p_id uuid, p_dry_run boolean default false)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o     pm_items;
  v_ids uuid[];
begin
  if not p_dry_run then
    select * into o from pm_items where id = p_id;
    if o.id is not null then
      perform pmx_need(o.project_id, 'delete');
      -- the item first, then what's under it, top down (so each parent goes back before its children)
      with recursive tree as (select id, 0 as depth from pm_items where id = p_id
                              union all select i.id, t.depth + 1 from pm_items i join tree t on i.parent_id = t.id)
      select array_agg(id order by depth) into v_ids from tree;
      insert into deleted_records (kind, record_id, label, season, snapshot, children, deleted_by, deleted_by_name, scope_id)
      values ('work_item', o.id, o.key || ' ' || left(o.title, 120) || case when cardinality(v_ids) > 1 then format(' (and %s under it)', cardinality(v_ids) - 1) else '' end,
              '', to_jsonb(o), jsonb_build_object('parts', os_capture('public.pm_items'::regclass, v_ids)),
              auth.uid(), coalesce(my_display_name(), ''), o.project_id);
    end if;
  end if;
  return pmx_delete_item_073(p_id, p_dry_run);
end;
$$;

-- ---- Putting back --------------------------------------------------------------------------------------------
alter function public.restore_deleted_record(bigint) rename to restore_deleted_record_047;

create or replace function public.restore_deleted_record(p_id bigint)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  d deleted_records;
  v_parent uuid;
begin
  select * into d from deleted_records where id = p_id for update;
  if not found then raise exception 'That deleted item is no longer kept.'; end if;
  if d.kind not in ('event', 'work_item') then return restore_deleted_record_047(p_id); end if;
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

-- ---- One list ------------------------------------------------------------------------------------------------
/** Everything deleted in the last 90 days that this person could put back, from every app, newest first. */
create or replace function public.os_recently_deleted()
returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp
as $$
declare
  out  jsonb := '[]'::jsonb;
  part jsonb;
begin
  if auth.uid() is null then return out; end if;
  -- deleted_records: its row security says what each person may see (and so put back)
  select coalesce(jsonb_agg(jsonb_build_object(
      'source', 'record', 'id', d.id::text,
      'app', case d.kind when 'sponsor_card' then 'sponsors' when 'event' then 'events' when 'work_item' then 'projects' else 'finances' end,
      'what', case d.kind when 'sponsor_card' then 'Sponsor' when 'finance_sheet' then 'Sheet' when 'finance_row' then 'Sheet row'
                          when 'purchase' then 'Purchase' when 'fund' then 'Funding source' when 'event' then 'Event' else 'Work item' end,
      'label', d.label, 'season', d.season, 'deleted_at', d.deleted_at, 'deleted_by_name', d.deleted_by_name)), '[]')
    into part
  from deleted_records d where d.restored_at is null and d.deleted_at > now() - interval '90 days';
  out := out || part;
  begin
    select coalesce(jsonb_agg(jsonb_build_object(
        'source', 'eval', 'id', x.id::text, 'app', 'evals', 'what', case when x.kind = 'self' then 'Self-evaluation' else 'Evaluation' end,
        'label', concat_ws(' · ', nullif(x.subject_name, ''), nullif(x.evaluator_name, '')), 'season', x.semester,
        'deleted_at', x.deleted_at, 'deleted_by_name', x.deleted_by_name)), '[]')
      into part
    from eval_deletions x where x.restored_at is null and x.deleted_at > now() - interval '90 days';
    out := out || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  return coalesce((select jsonb_agg(x order by x ->> 'deleted_at' desc) from jsonb_array_elements(out) x), '[]');
end;
$$;

revoke execute on function public.os_capture(regclass, uuid[], int), public.os_put_back(jsonb),
  public.evx_delete_event_075(uuid), public.pmx_delete_item_073(uuid, boolean), public.restore_deleted_record_047(bigint) from public, anon, authenticated;
revoke execute on function public.ev_delete_event(uuid), public.pm_delete_item(uuid, boolean), public.restore_deleted_record(bigint),
  public.os_recently_deleted() from public, anon;
grant execute on function public.ev_delete_event(uuid), public.pm_delete_item(uuid, boolean), public.restore_deleted_record(bigint),
  public.os_recently_deleted() to authenticated;

select public.migration_done(83, '083_recently_deleted.sql');
