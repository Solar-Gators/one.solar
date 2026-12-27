select public.migration_begin(134);
-- =============================================================================
-- 134: What people write in a work item can be found again
--
--   * Search (Workbench's lists and boards, and the one.solar search) also looks in descriptions, "done means", what an item is
--     waiting on, text fields, comments, checklist steps, and the names of its files, links and folders. It says where it found it.
--     It looks only in Spaces the person can see, and never in a removed comment.
--   * A comment can be kept at the top of its item ("Results & decisions"): pm_comments.kept_at.
--   * An item can hold a folder path (C:\...), kept as plain text next to its files: attachments.folder. Files can be renamed.
--   * pm_search also gives each item's number of steps and comments, for its card.
-- =============================================================================

alter table public.pm_comments add column if not exists kept_at timestamptz;
alter table public.pm_comments add column if not exists kept_by uuid references public.profiles(id) on delete set null;

-- a file, a link or (new) a folder path: exactly one of them
alter table public.attachments add column if not exists folder text;
do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.attachments'::regclass and contype = 'c'
    and pg_get_constraintdef(oid) ~ 'path IS NULL' and pg_get_constraintdef(oid) !~ 'folder' loop
    execute format('alter table public.attachments drop constraint %I', c);
  end loop;
end;
$$;
alter table public.attachments drop constraint if exists attachments_one_place;
alter table public.attachments add constraint attachments_one_place check (num_nonnulls(path, url, folder) = 1);
alter table public.attachments drop constraint if exists attachments_folder_shape;
alter table public.attachments add constraint attachments_folder_shape
  check (folder is null or (pm_item_id is not null and length(folder) <= 500 and folder !~ '[[:cntrl:]<>"|?*]'
    and folder ~ '^([A-Za-z]:[\\/]|\\\\[^\\/]|~/|/(Users|Volumes|home|mnt)/)'));

-- ---- 1. search --------------------------------------------------------------------------------------------------

/** What's typed, as a pattern for ilike: % and _ in it are ordinary characters. */
create or replace function public.pmx_like(p_q text)
returns text language sql immutable set search_path = public, pg_temp
as $$ select '%' || replace(replace(replace(left(trim(p_q), 100), '\', '\\'), '%', '\%'), '_', '\_') || '%' $$;

/** The words around the first match, on one line. */
create or replace function public.pmx_around(p_text text, p_q text)
returns text language sql immutable set search_path = public, pg_temp
as $$
  -- (the cut-off word in front goes too: "…hottest", not "…test")
  select case when a > 1 then '…' || regexp_replace(substr(t, a, 30), '^[^ ]* ', '') || substr(t, a + 30, 80) else substr(t, 1, 110) end
    || case when length(t) >= a + 110 then '…' else '' end
  from (select t, greatest(strpos(lower(t), lower(trim(p_q))) - 30, 1) as a
        from (select trim(regexp_replace(replace(p_text, '**', ''), '\s+', ' ', 'g')) as t) x) y;
$$;

/**
 * Items with these words written in them (not in the title or key: the caller looks there), the best place for each:
 * { item_id, place: "a comment", words }. It runs as the owner to be quick, so it keeps to pm_visible() itself: both the
 * item's Space and the Space on the row it's written in (the same rule as those tables' read policies).
 * Linked records from other apps aren't looked at: who may see those is decided per record.
 */
create or replace function public.pm_find_text(p_q text, p_project uuid)
returns table (item_id uuid, place text, words text)
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_vis uuid[] := pm_visible();
  v_q   text := pmx_like(p_q);
begin
  if length(trim(coalesce(p_q, ''))) < 2 or cardinality(v_vis) = 0 then return; end if;
  if p_project is not null then v_vis := case when p_project = any(v_vis) then array[p_project] else '{}'::uuid[] end; end if;
  return query
  with m as materialized (   -- each table is read once; without this the planner may read the comments again for every item
    select i.id, 1 as n, 'the description' as place, i.description as body, i.updated_at as at from pm_items i where i.project_id = any(v_vis) and i.description ilike v_q
    union all select i.id, 2, '"done means"', i.acceptance, i.updated_at from pm_items i where i.project_id = any(v_vis) and i.acceptance ilike v_q
    union all select i.id, 2, 'what it''s waiting on', i.blocked_reason, i.updated_at from pm_items i where i.project_id = any(v_vis) and i.blocked and i.blocked_reason ilike v_q
    union all select i.id, 3, f.name, i.custom ->> f.key, i.updated_at
      from pm_fields f join pm_items i on i.project_id = f.project_id
      where f.project_id = any(v_vis) and f.archived_at is null and f.type in ('text', 'longtext', 'richtext', 'url', 'select', 'multiselect', 'tags') and i.custom ->> f.key ilike v_q
    union all select c.item_id, case when c.kept_at is null then 4 else 1 end, case when c.kept_at is null then 'a comment' else 'Results & decisions' end, c.body, c.created_at
      from pm_comments c where c.project_id = any(v_vis) and c.deleted_at is null and c.body ilike v_q
    union all select k.item_id, 5, 'the checklist', k.text, now() from pm_checklist k where k.project_id = any(v_vis) and k.text ilike v_q
    union all select a.pm_item_id, 6, case when a.folder is not null then 'a folder path' when a.url is not null then 'a link' else 'a file' end,
        concat_ws(' · ', nullif(a.label, ''), nullif(a.file_name, ''), a.url, a.folder), a.created_at
      from attachments a where a.pm_item_id is not null and (a.label ilike v_q or a.file_name ilike v_q or a.url ilike v_q or a.folder ilike v_q)
    union all select l.item_id, 6, 'a link', concat_ws(' · ', r.title, r.url), l.added_at
      from pm_resources r join pm_resource_links l on l.resource_id = r.id
      where l.item_id is not null and l.project_id = any(v_vis) and r.project_id = any(v_vis) and (r.title ilike v_q or r.url ilike v_q)
  )
  select b.id, b.place, pmx_around(b.body, p_q) from (
    select distinct on (m.id) m.* from m join pm_items i on i.id = m.id and i.project_id = any(v_vis) order by m.id, m.n, m.at desc) b;
end;
$$;

/**
 * Items the signed-in person can see, filtered, sorted and paged (051's; 134: `q` also finds what's written in the item, each
 * item says where in `found` { in, text }, and has its steps, steps_done and comments).
 * p: { filter, q, project, archived, sort, dir, limit (≤ 1000), offset } → { total, items }
 */
create or replace function public.pm_search(p jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_vis    uuid[] := pm_visible();
  v_where  text;
  v_sort   text;
  v_limit  int := least(greatest(coalesce(pmx_num(p ->> 'limit'), 100)::int, 1), 1000);
  v_offset int := greatest(coalesce(pmx_num(p ->> 'offset'), 0)::int, 0);
  v_total  int;
  v_items  jsonb;
  v_q      text := trim(coalesce(p ->> 'q', ''));
  v_found  jsonb := '{}';
  v_ids    uuid[] := '{}';
  v_top    text := 'false';
begin
  perform pmx_open();
  v_where := pmx_where(p -> 'filter');
  if v_q <> '' then
    -- 134: also what's written in the item. The words are looked for once, not again for the count and for the rows
    select coalesce(jsonb_object_agg(f.item_id, jsonb_build_object('in', f.place, 'text', f.words)), '{}'), coalesce(array_agg(f.item_id), '{}')
      into v_found, v_ids from pm_find_text(v_q, pmx_uuid(nullif(p ->> 'project', ''))) f;
    v_top := format('(i.title ilike %1$L or i.key ilike %1$L)', pmx_like(v_q));
    v_where := v_where || format(' and (%s or i.id = any($2))', v_top);
  end if;
  if coalesce(p ->> 'project', '') <> '' then v_where := v_where || format(' and i.project_id = %L::uuid', pmx_uuid(p ->> 'project')); end if;
  if not pmx_bool(p, 'archived', false) then v_where := v_where || ' and i.archived_at is null'; end if;
  v_sort := case coalesce(p ->> 'sort', '')
    when 'due' then 'i.due_date' when 'start' then 'i.start_date' when 'updated' then 'i.updated_at' when 'created' then 'i.created_at'
    when 'title' then 'lower(i.title)' when 'progress' then 'i.progress' when 'estimate' then 'i.estimate_hours'
    when 'priority' then 'array_position(array[''urgent'', ''high'', ''medium'', ''low''], i.priority)'
    when 'status' then '(select ss.sort from pm_statuses ss where ss.id = i.status_id)'
    when 'owner' then '(select lower(pr.full_name) from profiles pr where pr.id = i.owner_id)'
    when 'type' then '(select tt.sort from pm_types tt where tt.id = i.type_id)'
    when 'key' then 'i.created_at' else
      case when p ->> 'sort' ~ '^cf\.[a-z][a-z0-9_]{0,39}$' then format('(i.custom ->> %L)', substr(p ->> 'sort', 4)) else 'i.rank' end end;
  execute format('select count(*) from pm_items i where i.project_id = any($1) and %s', v_where) into v_total using v_vis, v_ids;
  execute format($q$
    select coalesce(jsonb_agg(r), '[]'::jsonb) from (
      select (to_jsonb(i) - 'description' - 'acceptance' - 'op_id') || jsonb_build_object(
        'children', (select count(*) from pm_items c where c.parent_id = i.id and c.archived_at is null),
        'children_done', (select count(*) from pm_items c where c.parent_id = i.id and c.archived_at is null and c.category = 'done'),
        'open_deps', (select count(*) from pm_deps d join pm_items x on x.id = d.from_item
                      where d.to_item = i.id and x.category <> 'done' and x.archived_at is null),
        'steps', (select count(*) from pm_checklist k where k.item_id = i.id),
        'steps_done', (select count(*) from pm_checklist k where k.item_id = i.id and k.done),
        'comments', (select count(*) from pm_comments m where m.item_id = i.id and m.deleted_at is null),
        'found', case when %s then null else $3 -> i.id::text end) as r
      from pm_items i where i.project_id = any($1) and %s
      order by %s %s nulls last, i.seq limit %s offset %s) q $q$,
    v_top, v_where, v_sort, case when p ->> 'dir' = 'desc' then 'desc' else 'asc' end, v_limit, v_offset) into v_items using v_vis, v_ids, v_found;
  return jsonb_build_object('total', v_total, 'items', v_items);
end;
$$;

/** The one.solar search (096's; 134: items are also found by what's written in them, and say where). */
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
      select 'item' as kind, i.key as id, i.key || ' · ' || i.title as title, case when h.top then i.category else 'In ' || h.place || ': ' || h.words end as sub
      from (
        select x.id, true as top, null::text as place, null::text as words from pm_items x where strpos(lower(x.key), q) > 0 or strpos(lower(x.title), q) > 0
        union all   -- 134: what's written in it (pm_find_text looks only where this person may), when its name doesn't say it already
        select f.item_id, false, f.place, f.words from pm_find_text(q, null) f
        where not exists (select 1 from pm_items y where y.id = f.item_id and (strpos(lower(y.key), q) > 0 or strpos(lower(y.title), q) > 0))) h
      join pm_items i on i.id = h.id
      order by h.top desc, (lower(i.key) like q || '%' or lower(i.title) like q || '%') desc, (i.category = 'done'), i.updated_at desc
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

-- ---- 2. a comment kept at the top ---------------------------------------------------------------------------------

/** Keep a comment at the top of its item, or take it down again. Whoever may change the item. */
create or replace function public.pm_keep_comment(p_id uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c pm_comments;
  i pm_items;
begin
  select * into c from pm_comments where id = p_id and project_id = any(pm_visible()) for update;
  if c.id is null or c.deleted_at is not null then raise exception 'That comment doesn''t exist.'; end if;
  select * into i from pm_items where id = c.item_id;
  if not pmx_may_edit(i) then raise exception 'Only people who can change this item can keep a comment at the top.' using errcode = '42501'; end if;
  if i.archived_at is not null then raise exception 'This item is archived. Restore it first.'; end if;
  if (c.kept_at is not null) = coalesce(p_on, false) then return; end if;
  update pm_comments set kept_at = case when p_on then now() end, kept_by = case when p_on then auth.uid() end where id = p_id;
  perform pmx_log(c.project_id, c.item_id, 'comment', case when p_on then 'Kept a comment at the top' else 'Took a comment down from the top' end, jsonb_build_object('comment', c.id));
end;
$$;

-- ---- 3. folder paths, and names for files -------------------------------------------------------------------------

/** Write down where something is on a computer or shared drive. Text only: nothing opens or checks it. */
create or replace function public.pm_add_path(p_item uuid, p_path text, p_label text)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_path text := trim(coalesce(p_path, ''));
  v_id   uuid;
begin
  if not attachment_access('item', p_item, true) then raise exception 'You can''t add files here.' using errcode = '42501'; end if;
  if length(v_path) > 500 then raise exception 'That path is too long to save.'; end if;
  if v_path ~ '[[:cntrl:]<>"|?*]' or v_path !~ '^([A-Za-z]:[\\/]|\\\\[^\\/]|~/|/(Users|Volumes|home|mnt)/)' then
    raise exception 'That doesn''t look like a folder path. Paste the whole path, like C:\Team\Battery Pack.';
  end if;
  select id into v_id from attachments where pm_item_id = p_item and folder = v_path;
  if v_id is not null then return v_id; end if;
  insert into attachments (pm_item_id, folder, file_name, label, uploaded_by, uploaded_by_name)
  values (p_item, v_path, left(coalesce(nullif(regexp_replace(rtrim(v_path, '\/'), '^.*[\\/]', ''), ''), v_path), 200), left(trim(coalesce(p_label, '')), 120), auth.uid(), coalesce(my_display_name(), ''))
  returning id into v_id;
  perform pmx_log((select project_id from pm_items where id = p_item), p_item, 'file', format('Added the folder path "%s"', left(v_path, 200)), '{}');
  return v_id;
end;
$$;

/** Give a file, link or folder on a work item a name people will recognise ('' goes back to its own). */
create or replace function public.pm_name_file(p_id uuid, p_label text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare a attachments;
begin
  select * into a from attachments where id = p_id for update;
  if a.id is null or a.pm_item_id is null or not attachment_access('item', a.pm_item_id, false) then raise exception 'That file doesn''t exist.'; end if;
  if not attachment_access('item', a.pm_item_id, true) then raise exception 'You can''t change files here.' using errcode = '42501'; end if;
  if a.label = left(trim(coalesce(p_label, '')), 120) then return; end if;
  update attachments set label = left(trim(coalesce(p_label, '')), 120) where id = p_id;
  perform pmx_log((select project_id from pm_items where id = a.pm_item_id), a.pm_item_id, 'file',
    format('Renamed "%s" to "%s"', left(coalesce(nullif(a.label, ''), nullif(a.file_name, ''), a.url), 120), left(coalesce(nullif(trim(p_label), ''), nullif(a.file_name, ''), a.url), 120)), '{}');
end;
$$;

revoke execute on function public.pmx_like(text), public.pmx_around(text, text) from public, anon, authenticated;
revoke execute on function public.pm_find_text(text, uuid), public.pm_keep_comment(uuid, boolean), public.pm_add_path(uuid, text, text), public.pm_name_file(uuid, text) from public, anon;
grant execute on function public.pm_find_text(text, uuid), public.pm_keep_comment(uuid, boolean), public.pm_add_path(uuid, text, text), public.pm_name_file(uuid, text) to authenticated;

select public.migration_done(134, '134_item_information.sql');
