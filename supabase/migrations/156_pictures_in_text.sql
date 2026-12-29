select public.migration_begin(156);
-- =============================================================================
-- 156: Pictures in Workbench's texts
--
--   A description, "done means", a comment, a formatted field and a Space's own texts can hold pictures, right where the
--   cursor was. In the text a picture is a mark with no address in it:   ![what it shows](picture:<its id> 320x213)
--   The page draws it only from the team's own private files, so an address someone types is never loaded.
--
--   The file is an attachment like any other (017): same private storage, same 10 MB limit. New on it:
--     * picture        the id the mark uses. Files with one belong to a text and aren't in "Files & links".
--     * pm_project_id  the Space it belongs to: its About text, an update, the starting text of a kind of work, or an item
--                      that isn't made yet.
--   Who can open one: whoever can open the item (or Space) it belongs to, asked at that moment (attachment_access), so a
--   moved item, a former member, a guest and a private Space all follow the item. Writing the mark of someone else's picture
--   gives nobody anything: when a text is saved, a picture that is new in it is also kept with this item only if the person
--   saving can open it already (pmx_keep_pictures). That is how a copied item, a template and a moved text keep theirs.
--
--   Nothing is deleted by itself. A picture taken out of a text stays (Undo, Recently deleted) until someone removes it
--   on the item's page (pm_remove_picture).
--
--   Where a picture can't show it reads "[picture]" or "[picture: what it shows]": notices, emails, Teams, search, an AI.
-- =============================================================================

alter table public.attachments add column if not exists picture uuid;
alter table public.attachments add column if not exists pm_project_id uuid references public.pm_projects(id) on delete cascade;
alter table public.attachments drop constraint if exists attachments_one_owner;
alter table public.attachments add constraint attachments_one_owner
  check (num_nonnulls(sponsor_card_id, request_id, finance_row_id, finance_purchase_id, pm_item_id, inventory_item_id, ev_event_id, pm_project_id) = 1);
alter table public.attachments drop constraint if exists attachments_picture_place;
alter table public.attachments add constraint attachments_picture_place
  check (case when picture is null then pm_project_id is null else path is not null and num_nonnulls(pm_item_id, pm_project_id) = 1 end);
create unique index if not exists attachments_item_picture_idx on public.attachments (pm_item_id, picture) where picture is not null and pm_item_id is not null;
create unique index if not exists attachments_space_picture_idx on public.attachments (pm_project_id, picture) where picture is not null and pm_project_id is not null;
create index if not exists attachments_picture_idx on public.attachments (picture) where picture is not null;

create or replace function public.attachment_owner(a attachments)
returns uuid language sql immutable as $$
  select coalesce(a.sponsor_card_id, a.request_id, a.finance_row_id, a.finance_purchase_id, a.pm_item_id, a.inventory_item_id, a.ev_event_id, a.pm_project_id);
$$;
create or replace function public.attachment_kind(a attachments)
returns text language sql immutable as $$
  select case when a.sponsor_card_id is not null then 'sponsor' when a.request_id is not null then 'request'
              when a.finance_purchase_id is not null then 'purchase' when a.pm_item_id is not null then 'item'
              when a.inventory_item_id is not null then 'part' when a.ev_event_id is not null then 'event'
              when a.pm_project_id is not null then 'space' else 'finance' end;
$$;

-- 099's, with pictures in texts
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
  elsif p_kind = 'picture' then   -- 156: a picture in an item's text: whoever may comment may add one
    select * into v_item from pm_items where id = p_owner;
    if v_item.id is null or not (v_item.project_id = any(pm_visible())) then return false; end if;
    return not p_edit or (v_item.archived_at is null and (pmx_may_edit(v_item) or 'comment' = any(pmx_caps_for(v_item.project_id, auth.uid()))));
  elsif p_kind = 'space' then   -- 156: a picture in a Space's own text, or in an item that isn't made yet
    if not coalesce(p_owner = any(pm_visible()), false) then return false; end if;
    return not p_edit or (exists (select 1 from pm_projects where id = p_owner and archived_at is null)
      and pmx_caps_for(p_owner, auth.uid()) && array['create', 'configure']);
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

-- ---- the storage rules ---------------------------------------------------------------------------------------------
/** Is this file listed anywhere? Asked for the whole list: the rules below run as the person, who doesn't see every row of it. */
create or replace function public.attachment_listed(p_path text)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select exists (select 1 from attachments where path = p_path) $$;
revoke execute on function public.attachment_listed(text) from public, anon;
grant execute on function public.attachment_listed(text) to authenticated;

-- 069's and 017's. "Not listed yet" was looked for in what the person can see, so a file listed only where they can't look (a picture
-- that was added in one Space and went with its item to a private one) counted as not listed: they could still open or delete it.
do $storage$
begin
  if to_regclass('storage.objects') is null then return; end if;
  execute 'drop policy if exists "attachments: read" on storage.objects';
  execute $p$
    create policy "attachments: read" on storage.objects for select to authenticated using (
      bucket_id = 'attachments' and (
        exists (
          select 1 from public.attachments a where a.path = name
            and public.attachment_access(public.attachment_kind(a), public.attachment_owner(a), false))
        or (split_part(name, '/', 2) ~ '^[0-9a-f-]{36}$'
            and not public.attachment_listed(name)
            and public.attachment_access(split_part(name, '/', 1), split_part(name, '/', 2)::uuid, true))))
  $p$;
  execute 'drop policy if exists "attachments: delete" on storage.objects';
  execute $p$
    create policy "attachments: delete" on storage.objects for delete to authenticated using (
      bucket_id = 'attachments'
      and split_part(name, '/', 2) ~ '^[0-9a-f-]{36}$'
      and public.attachment_access(split_part(name, '/', 1), split_part(name, '/', 2)::uuid, true)
      and not public.attachment_listed(name))
  $p$;
end
$storage$;

-- ---- a picture in words -------------------------------------------------------------------------------------------
/** The text with "[picture]" or "[picture: what it shows]" for each picture, also for a mark cut off at the end. JSON stays JSON. */
create or replace function public.os_picture_words(p_text text)
returns text language sql immutable set search_path = public, pg_temp
as $$
  select case when strpos(coalesce(p_text, ''), '![') = 0 then coalesce(p_text, '') else
    regexp_replace(regexp_replace(regexp_replace(p_text,
      '!\[[ ]*\]\(picture:[^)"\n]*\)', '[picture]', 'g'),
      '!\[([^]["\n]*)\]\(picture:[^)"\n]*\)', '[picture: \1]', 'g'),
      '!\[[^]["\n]*\]\((?:picture:[^)"\n]*|p?i?c?t?u?r?e?)(?="|$)', '[picture]', 'g') end;
$$;

/** p_new was written by something that read p_old as words: each "[picture…]" still in it is that picture again. */
create or replace function public.os_pictures_back(p_new text, p_old text)
returns text language plpgsql immutable set search_path = public, pg_temp
as $$
declare v_out text := p_new; v_mark text; v_words text; v_at int;
begin
  for v_mark in select x[1] from regexp_matches(coalesce(p_old, ''), '(!\[[^]["\n]*\]\(picture:[^)"\n]*\))', 'g') x loop
    v_words := os_picture_words(v_mark);
    v_at := strpos(v_out, v_words);
    if v_at > 0 then v_out := overlay(v_out placing v_mark from v_at for length(v_words)); end if;
  end loop;
  return v_out;
end;
$$;

-- 100's, pictures as words first
create or replace function public.os_plain_text(p_text text)
returns text language sql immutable set search_path = public, pg_temp
as $$
  select regexp_replace(regexp_replace(regexp_replace(regexp_replace(os_picture_words(p_text),
    '\[([^]]+)\]\((?:https?://|mailto:)[^[:space:])]+\)', '\1', 'g'),
    '^[ \t]*#{1,3}[ \t]+', '', 'gn'),
    '\*\*([^[:space:]*](?:[^*]*[^[:space:]*])?)\*\*', '\1', 'g'),
    '(^|[^*[:alnum:]_])\*([^[:space:]*](?:[^*\n]*[^[:space:]*])?)\*(?![*[:alnum:]_])', '\1\2', 'g');
$$;

-- 139's: the words around a match, and looking in texts, without a picture's id
create or replace function public.pmx_around(p_text text, p_q text)
returns text language sql immutable set search_path = public, pg_temp
as $$
  -- (the cut-off word in front goes too: "…hottest", not "…test")
  select case when a > 1 then '…' || regexp_replace(substr(t, a, 30), '^[^ ]* ', '') || substr(t, a + 30, 80) else substr(t, 1, 110) end
    || case when length(t) >= a + 110 then '…' else '' end
  from (select t, greatest(strpos(lower(t), lower(trim(p_q))) - 30, 1) as a
        from (select trim(regexp_replace(replace(os_picture_words(p_text), '**', ''), '\s+', ' ', 'g')) as t) x) y;
$$;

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
    select i.id, 1 as n, 'the description' as place, i.description as body, i.updated_at as at from pm_items i where i.project_id = any(v_vis) and i.description ilike v_q and (strpos(i.description, '(picture:') = 0 or os_picture_words(i.description) ilike v_q)
    union all select i.id, 2, '"done means"', i.acceptance, i.updated_at from pm_items i where i.project_id = any(v_vis) and i.acceptance ilike v_q and (strpos(i.acceptance, '(picture:') = 0 or os_picture_words(i.acceptance) ilike v_q)
    union all select i.id, 2, 'what it''s waiting on', i.blocked_reason, i.updated_at from pm_items i where i.project_id = any(v_vis) and i.blocked and i.blocked_reason ilike v_q
    union all select i.id, 3, f.name, i.custom ->> f.key, i.updated_at
      from pm_fields f join pm_items i on i.project_id = f.project_id
      where f.project_id = any(v_vis) and f.archived_at is null and f.type in ('text', 'longtext', 'richtext', 'url', 'select', 'multiselect', 'tags') and i.custom ->> f.key ilike v_q and (strpos(i.custom ->> f.key, '(picture:') = 0 or os_picture_words(i.custom ->> f.key) ilike v_q)
    union all select c.item_id, case when c.pinned_at is null then 4 else 1 end, case when c.pinned_at is null then 'a comment' else 'a pinned comment' end, c.body, c.created_at
      from pm_comments c where c.project_id = any(v_vis) and c.deleted_at is null and c.body ilike v_q and (strpos(c.body, '(picture:') = 0 or os_picture_words(c.body) ilike v_q)
    union all select k.item_id, 5, 'the checklist', k.text, now() from pm_checklist k where k.project_id = any(v_vis) and k.text ilike v_q
    union all select a.pm_item_id, 6, case when a.folder is not null then 'a folder path' when a.url is not null then 'a link' else 'a file' end,
        concat_ws(' · ', nullif(a.label, ''), nullif(a.file_name, ''), a.url, a.folder), a.created_at
      from attachments a where a.pm_item_id is not null and a.picture is null and (a.label ilike v_q or a.file_name ilike v_q or a.url ilike v_q or a.folder ilike v_q)
    union all select l.item_id, 6, 'a link', concat_ws(' · ', r.title, r.url), l.added_at
      from pm_resources r join pm_resource_links l on l.resource_id = r.id
      where l.item_id is not null and l.project_id = any(v_vis) and r.project_id = any(v_vis) and (r.title ilike v_q or r.url ilike v_q)
  )
  select b.id, b.place, pmx_around(b.body, p_q) from (
    select distinct on (m.id) m.* from m join pm_items i on i.id = m.id and i.project_id = any(v_vis) order by m.id, m.n, m.at desc) b;
end;
$$;

-- 101's, the same
create or replace function public.pmx_where(c jsonb, p_depth integer DEFAULT 0)
 RETURNS text
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
as $$
declare
  v_parts text[] := '{}';
  v_el    jsonb;
  f       text;
  op      text;
  v       jsonb;
  col     text;
  kind    text;
  k       text;
  s       text;
  lits    text;
  n       numeric;
begin
  if c is null or jsonb_typeof(c) <> 'object' or c = '{}'::jsonb then return 'true'; end if;
  if p_depth > 6 then raise exception 'That filter is nested too deeply.'; end if;
  if c ? 'all' or c ? 'any' then
    v := coalesce(c -> 'all', c -> 'any');
    if jsonb_typeof(v) <> 'array' then return 'true'; end if;
    if jsonb_array_length(v) > 40 then raise exception 'That filter has too many conditions.'; end if;
    for v_el in select * from jsonb_array_elements(v) loop
      v_parts := v_parts || pmx_where(v_el, p_depth + 1);
    end loop;
    if cardinality(v_parts) = 0 then return 'true'; end if;
    return '(' || array_to_string(v_parts, case when c ? 'all' then ' and ' else ' or ' end) || ')';
  end if;
  if c ? 'not' then return '(not ' || pmx_where(c -> 'not', p_depth + 1) || ')'; end if;

  f := coalesce(c ->> 'f', '');
  op := coalesce(c ->> 'op', 'eq');
  v := c -> 'v';
  -- 069: has been in a status (now, or any move to or from it in the item's history), by status name
  if f = 'been_in' then
    if op not in ('eq', 'ne', 'in', 'nin') then raise exception 'Unknown filter operator "%".', left(op, 20); end if;
    if jsonb_typeof(v) <> 'array' then v := jsonb_build_array(v); end if;
    if jsonb_array_length(v) > 200 then raise exception 'That filter has too many values.'; end if;
    select string_agg(format('%L', x), ', ') into lits from jsonb_array_elements_text(v) x where x is not null;
    if lits is null then raise exception 'The filter on "%" needs a value.', f; end if;
    col := format('exists (select 1 from pm_statuses hs where hs.project_id = i.project_id and hs.name in (%s) and (hs.id = i.status_id'
      || ' or exists (select 1 from pm_events he where he.item_id = i.id and he.kind = ''status'''
      || ' and (he.data ->> ''to'' = hs.id::text or he.data ->> ''from'' = hs.id::text))))', lits);
    return case when op in ('ne', 'nin') then '(not ' || col || ')' else col end;
  end if;
  if f in ('project', 'type', 'status', 'owner', 'reporter', 'division', 'subsystem', 'sprint', 'parent') then
    kind := 'uuid'; col := 'i.' || f || '_id';
  elsif f = 'program' then kind := 'uuid'; col := 'i.program_id';   -- 074: the item's own car
  elsif f in ('priority', 'category', 'vehicle', 'key', 'title') then kind := 'text'; col := 'i.' || f;
  elsif f = 'type_name' then kind := 'text'; col := '(select tt.name from pm_types tt where tt.id = i.type_id)';
  elsif f = 'status_name' then kind := 'text'; col := '(select ss.name from pm_statuses ss where ss.id = i.status_id)';
  elsif f = 'parent_status' then kind := 'text';   -- 069
    col := '(select ps.name from pm_items pi join pm_statuses ps on ps.id = pi.status_id where pi.id = i.parent_id)';
  elsif f in ('due', 'start') then kind := 'date'; col := 'i.' || f || '_date';
  elsif f in ('created', 'updated', 'completed') then kind := 'date'; col := '(i.' || f || '_at)::date';
  elsif f = 'progress' then kind := 'num'; col := 'i.progress';
  elsif f = 'estimate' then kind := 'num'; col := 'i.estimate_hours';
  elsif f = 'blocked' then kind := 'bool'; col := 'i.blocked';
  elsif f = 'unassigned' then kind := 'bool'; col := '(i.owner_id is null or not is_member(i.owner_id))';
  elsif f = 'accepted' then kind := 'bool'; col := '(i.accepted_at is not null)';
  elsif f = 'overdue' then kind := 'bool'; col := '(i.due_date < current_date and i.category <> ''done'')';
  elsif f = 'milestone' then kind := 'bool'; col := '(select tt.is_milestone from pm_types tt where tt.id = i.type_id)';
  elsif f = 'open_deps' then kind := 'bool';
    col := 'exists (select 1 from pm_deps dd join pm_items xx on xx.id = dd.from_item where dd.to_item = i.id and xx.category <> ''done'' and xx.archived_at is null)';
  elsif f = 'awaiting' then kind := 'bool'; col := 'exists (select 1 from pm_approvals aa where aa.item_id = i.id and aa.status = ''pending'')';
  elsif f = 'mine' then kind := 'bool';
    col := '(i.owner_id = auth.uid() or exists (select 1 from pm_people pe where pe.item_id = i.id and pe.user_id = auth.uid() and pe.kind = ''collab''))';
  elsif f = 'children_done' then kind := 'bool';   -- 069: every item under it is done (true when there are none)
    col := '(not exists (select 1 from pm_items ci where ci.parent_id = i.id and ci.archived_at is null and ci.category <> ''done''))';
  elsif f = 'worked_on' then kind := 'bool';   -- 069: I changed it (anything in its history) in the last 30 days
    col := 'exists (select 1 from pm_events we where we.item_id = i.id and we.actor_id = auth.uid() and we.created_at > now() - interval ''30 days'')';
  elsif f = 'watching' then kind := 'bool';
    col := 'exists (select 1 from pm_people pe where pe.item_id = i.id and pe.user_id = auth.uid() and pe.kind = ''watch'')';
  elsif f = 'labels' then kind := 'array'; col := 'i.labels';
  elsif f = 'text' then kind := 'search';
  elsif f ~ '^cf\.[a-z][a-z0-9_]{0,39}$' then kind := 'cf'; k := substr(f, 4); col := format('(i.custom ->> %L)', k);
  else raise exception 'Unknown filter field "%".', left(f, 40);
  end if;

  if op not in ('eq', 'ne', 'in', 'nin', 'lt', 'lte', 'gt', 'gte', 'contains', 'empty', 'notempty', 'is', 'within', 'past', 'last') then
    raise exception 'Unknown filter operator "%".', left(op, 20);
  end if;
  s := case when jsonb_typeof(v) in ('string', 'number', 'boolean') then v #>> '{}' else null end;

  if kind = 'bool' then
    return case when s = 'false' or op = 'ne' then '(not coalesce(' || col || ', false))' else 'coalesce(' || col || ', false)' end;
  end if;
  if kind = 'search' then
    if coalesce(s, '') = '' then return 'true'; end if;
    s := '%' || replace(replace(replace(left(s, 100), '\', '\\'), '%', '\%'), '_', '\_') || '%';
    return format('(i.title ilike %1$L or i.key ilike %1$L or (i.description ilike %1$L and (strpos(i.description, ''(picture:'') = 0 or os_picture_words(i.description) ilike %1$L)))', s);
  end if;
  if op in ('empty', 'notempty') then
    col := case kind when 'text' then format('(coalesce(%s, '''') = '''')', col) when 'array' then format('(cardinality(%s) = 0)', col)
                     when 'cf' then format('(coalesce(%s, '''') in ('''', ''[]''))', col) else format('(%s is null)', col) end;
    return case when op = 'empty' then col else '(not ' || col || ')' end;
  end if;

  if kind = 'date' and op in ('within', 'past', 'last') then
    n := coalesce(pmx_num(s), 0)::int;
    return case op when 'within' then format('(%s between current_date and current_date + %s)', col, n)
                   when 'past' then format('(%s < current_date - %s)', col, n)
                   else format('(%s between current_date - %s and current_date)', col, n) end;
  end if;

  -- a list of values
  if op in ('in', 'nin') or (kind = 'array' and jsonb_typeof(v) = 'array') then
    if jsonb_typeof(v) <> 'array' then v := jsonb_build_array(v); end if;
    if jsonb_array_length(v) > 200 then raise exception 'That filter has too many values.'; end if;
    select string_agg(case when kind = 'uuid' then case when x = 'me' then 'auth.uid()' else format('%L::uuid', pmx_uuid(x)) end else format('%L', x) end, ', ')
      into lits from jsonb_array_elements_text(v) x;
    if lits is null then return case when op = 'nin' then 'true' else 'false' end; end if;
    if kind = 'array' then
      return case when op = 'nin' then format('(not %s && array[%s]::text[])', col, lits) else format('(%s && array[%s]::text[])', col, lits) end;
    elsif kind = 'cf' then
      return case when op = 'nin' then format('(%s is null or (%s not in (%s) and not (i.custom -> %L) ?| array[%s]))', col, col, lits, k, lits)
                  else format('(%s in (%s) or (i.custom -> %L) ?| array[%s])', col, lits, k, lits) end;
    elsif kind = 'uuid' then
      return case when op = 'nin' then format('(%s is null or %s not in (%s))', col, col, lits) else format('(%s in (%s))', col, lits) end;
    else
      return case when op = 'nin' then format('(%s is null or %s::text not in (%s))', col, col, lits) else format('(%s::text in (%s))', col, lits) end;
    end if;
  end if;

  if s is null then raise exception 'The filter on "%" needs a value.', f; end if;
  if kind = 'uuid' then
    lits := case when s = 'me' then 'auth.uid()' else format('%L::uuid', pmx_uuid(s)) end;
    return case when op = 'ne' then format('(%s is distinct from %s)', col, lits) else format('(%s = %s)', col, lits) end;
  elsif kind = 'array' then
    return case when op = 'ne' then format('(not %L = any(%s))', s, col) else format('(%L = any(%s))', s, col) end;
  elsif kind = 'date' then
    lits := case when s = 'today' then 'current_date' else format('%L::date', s::date) end;
    return format('(%s %s %s)', col, case op when 'lt' then '<' when 'lte' then '<=' when 'gt' then '>' when 'gte' then '>=' when 'ne' then '<>' else '=' end, lits);
  elsif kind = 'num' then
    if pmx_num(s) is null then raise exception '"%" isn''t a number.', left(s, 40); end if;
    return format('(%s %s %s)', col, case op when 'lt' then '<' when 'lte' then '<=' when 'gt' then '>' when 'gte' then '>=' when 'ne' then '<>' else '=' end, pmx_num(s));
  elsif op = 'contains' then
    lits := '%' || replace(replace(replace(left(s, 100), '\', '\\'), '%', '\%'), '_', '\_') || '%';
    return case when kind = 'cf' then format('(%s ilike %L or (i.custom -> %L) ? %L)', col, lits, k, s) else format('(%s ilike %L)', col, lits) end;
  elsif op in ('lt', 'lte', 'gt', 'gte') then
    if kind = 'cf' and pmx_num(s) is not null then
      return format('(pmx_num(%s) %s %s)', col, case op when 'lt' then '<' when 'lte' then '<=' when 'gt' then '>' else '>=' end, pmx_num(s));
    end if;
    return format('(%s %s %L)', col, case op when 'lt' then '<' when 'lte' then '<=' when 'gt' then '>' else '>=' end, s);
  elsif kind = 'cf' then
    return case when op = 'ne' then format('(%s is distinct from %L and not coalesce((i.custom -> %L) ? %L, false))', col, s, k, s)
                else format('(%s = %L or (i.custom -> %L) ? %L)', col, s, k, s) end;
  else
    return case when op = 'ne' then format('(%s is distinct from %L)', col, s) else format('(%s = %L)', col, s) end;
  end if;
end;
$$;

-- 142's: the words alumni get when an item is shared with them
create or replace function public.sgaa_share_from_projects(p_project uuid, p_item uuid, p_on boolean)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_item    pm_items;
  v_project pm_projects;
  v_need    sgaa_needs;
  v_editor  boolean := sgaa_can('sgaa.edit');
  v_edits   boolean;   -- may edit it in the Workbench
  v_public  boolean;   -- 142: goes straight onto the public page
begin
  if auth.uid() is null then raise exception 'You must be signed in.' using errcode = '42501'; end if;
  if p_item is not null then
    select * into v_item from pm_items where id = p_item;
    if v_item.id is null then raise exception 'That work item no longer exists.'; end if;
    p_project := v_item.project_id;
  end if;
  select * into v_project from pm_projects where id = p_project;
  if v_project.id is null then raise exception 'That project no longer exists.'; end if;
  v_edits := 'edit' = any(pmx_caps_for(p_project, auth.uid()));
  if not v_editor and not v_edits then
    raise exception 'You can''t share this: you need to be able to edit it in Projects, or have "Edit the alumni hub".' using errcode = '42501';
  end if;

  select * into v_need from sgaa_needs
  where status <> 'archived' and pm_project_id = p_project and pm_item_id is not distinct from p_item;

  if not p_on then
    if v_need.id is null then return null; end if;
    if v_need.published_at is null then delete from sgaa_needs where id = v_need.id;
    else update sgaa_needs set status = 'archived', updated_by = auth.uid(), updated_at = now() where id = v_need.id;
    end if;
    return null;
  end if;
  if v_need.id is not null then return v_need.id; end if;
  if not p_project = any(pm_visible()) then
    raise exception 'You can''t share this: you can''t see it in the Workbench.' using errcode = '42501';
  end if;
  if v_project.visibility <> 'team' and not v_edits then
    raise exception 'This is in a private Space. Ask someone who can edit it there to share it.' using errcode = '42501';
  end if;
  v_public := v_editor and v_project.visibility = 'team';

  insert into sgaa_needs (title, summary, pm_project_id, pm_item_id, status, published_at, created_by, updated_by)
  values (left(coalesce(v_item.title, v_project.name), 120),
          left(regexp_replace(os_picture_words(coalesce(v_item.description, v_project.description, '')), '\s+', ' ', 'g'), 300),
          p_project, p_item,
          case when v_public then 'open' else 'draft' end,
          case when v_public then now() end, auth.uid(), auth.uid())
  returning * into v_need;
  if v_item.category = 'done' and v_public then
    update sgaa_needs set status = 'met', met_at = now() where id = v_need.id;
  end if;
  return v_need.id;
end;
$$;

-- 130's: pictures as words for an AI
create or replace function public.ai_run(p_tool text, p_args jsonb default '{}')
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare b jsonb := ai_begin(p_tool, p_args); a jsonb := coalesce(p_args, '{}'); v jsonb; v_error text; v_state text;
begin
  if b ? 'error' then return b; end if;
  begin
    -- 156: an AI reads a picture as "[picture]", and writing that back keeps the picture
    if p_tool = 'update_item' and position('[picture' in coalesce(a #>> '{changes,description}', '')) > 0 then
      a := jsonb_set(a, '{changes,description}', to_jsonb(os_pictures_back(a #>> '{changes,description}', (select i.description from pm_items i where i.id = ai_item(a ->> 'id')))));
    end if;
    v := case when p_tool like 'request\_%' then ai_ask(p_tool, a)
              when p_tool in ('comment', 'create_item', 'update_item', 'vault_add_folder', 'vault_add_file') then ai_act(p_tool, a)
              else ai_read(p_tool, a) end;
    if strpos(v::text, '(picture:') > 0 then v := os_picture_words(v::text)::jsonb; end if;
  exception when others then
    get stacked diagnostics v_error = message_text, v_state = returned_sqlstate;
    -- our own sentences pass; the database's technical ones don't
    if not (v_state = 'P0001' or v_state like 'OS%' or (v_state = '42501' and v_error !~* 'permission denied|row-level security')) then v_error := 'That didn''t work. Nothing was changed.'; end if;
    perform ai_end((b ->> 'log')::bigint, false, null);
    return jsonb_build_object('error', v_error, 'code', 'failed');
  end;
  return ai_end((b ->> 'log')::bigint, true, v);
end;
$$;

-- ---- adding one ---------------------------------------------------------------------------------------------------
/** The ids of the pictures in a text. */
create or replace function public.pmx_pictures_in(p_text text)
returns uuid[] language sql immutable set search_path = public, pg_temp
as $$
  select case when strpos(coalesce(p_text, ''), '(picture:') = 0 then '{}'::uuid[] else
    array(select distinct x[1]::uuid from regexp_matches(p_text, '\]\(picture:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})[ )]', 'g') x) end;
$$;

/**
 * Lists an uploaded picture for an item ('item': whoever may comment on it) or a Space ('space': whoever may add items to it
 * or manage it). p_picture is the id its mark uses, made by the page; sent twice, it's still one.
 */
create or replace function public.pm_add_picture(p_kind text, p_owner uuid, p_picture uuid, p_path text, p_file_name text, p_size bigint, p_mime text)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_folder text := case p_kind when 'item' then 'picture' when 'space' then 'space' end;
  v_had    attachments;
  v_mime   text := p_mime;
  v_found  int;
  v_id     uuid;
begin
  if v_folder is null or p_picture is null then raise exception 'That picture can''t go there.'; end if;
  if not attachment_access(v_folder, p_owner, true) then raise exception 'You can''t add pictures here.' using errcode = '42501'; end if;
  if coalesce(p_path, '') not like v_folder || '/' || p_owner || '/' || p_picture || '.%' then raise exception 'That picture was uploaded to the wrong place.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('picture:' || p_owner, 0));
  select * into v_had from attachments where picture = p_picture and coalesce(pm_item_id, pm_project_id) = p_owner;
  if v_had.id is not null then
    if v_had.uploaded_by is distinct from auth.uid() then raise exception 'That picture is already there.'; end if;
    return v_had.id;
  end if;
  -- what storage says it is, not what the page says
  if to_regclass('storage.objects') is not null then
    execute $q$select count(*), max(to_jsonb(o) -> 'metadata' ->> 'mimetype') from storage.objects o where o.bucket_id = 'attachments' and o.name = $1$q$ into v_found, v_mime using p_path;
    if v_found = 0 then raise exception 'The picture didn''t arrive. Try again.'; end if;
  end if;
  if coalesce(v_mime, '') not in ('image/png', 'image/jpeg', 'image/gif', 'image/webp') then raise exception 'That isn''t a picture this can show (PNG, JPEG, GIF or WebP).'; end if;
  if (select count(*) from attachments where picture is not null and coalesce(pm_item_id, pm_project_id) = p_owner) >= 500 then
    raise exception 'There are 500 pictures here already. Remove some first.';
  end if;
  insert into attachments (pm_item_id, pm_project_id, picture, path, file_name, size, mime, uploaded_by, uploaded_by_name)
  values (case when p_kind = 'item' then p_owner end, case when p_kind = 'space' then p_owner end, p_picture, p_path,
    left(coalesce(p_file_name, ''), 200), p_size, v_mime, auth.uid(), coalesce(my_display_name(), ''))
  returning id into v_id;
  return v_id;
end;
$$;

/** Is this picture in the Space's own texts: About, its updates, or the starting text of a kind of work? */
create or replace function public.pmx_space_uses_picture(p_project uuid, p_picture uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from pm_projects where id = p_project and strpos(description, p_picture::text) > 0)
    or exists (select 1 from pm_space_updates where project_id = p_project and strpos(body, p_picture::text) > 0)
    or exists (select 1 from pm_types where project_id = p_project and strpos(defaults::text, p_picture::text) > 0);
$$;

/**
 * A text was saved. Each picture that is new in it is kept with this item (or Space) too, if the person saving can open it. The file
 * itself is shared, not copied. One that was uploaded for an item before it was made moves to it.
 */
create or replace function public.pmx_keep_pictures(p_new text, p_old text, p_item uuid, p_project uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_had uuid[] := pmx_pictures_in(p_old);
  v_pic uuid;
  a     attachments;
begin
  foreach v_pic in array pmx_pictures_in(p_new) loop
    if v_pic = any(v_had) or exists (select 1 from attachments where picture = v_pic and (pm_item_id = p_item or pm_project_id = p_project)) then continue; end if;
    select * into a from attachments x where x.picture = v_pic and attachment_access(attachment_kind(x), attachment_owner(x), false)
      order by (x.pm_project_id is not null and x.uploaded_by = auth.uid()) desc, x.created_at limit 1;
    if a.id is null then continue; end if;
    if p_item is not null and a.pm_project_id is not null and a.uploaded_by = auth.uid() and not pmx_space_uses_picture(a.pm_project_id, v_pic) then
      update attachments set pm_item_id = p_item, pm_project_id = null where id = a.id;
    else
      insert into attachments (pm_item_id, pm_project_id, picture, path, file_name, size, mime, label, uploaded_by, uploaded_by_name)
      values (p_item, p_project, v_pic, a.path, a.file_name, a.size, a.mime, a.label, a.uploaded_by, a.uploaded_by_name) on conflict do nothing;
    end if;
  end loop;
end;
$$;

create or replace function public.pmx_text_pictures()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  n jsonb := to_jsonb(new);
  o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}' end;
begin
  if tg_table_name = 'pm_items' then
    perform pmx_keep_pictures(concat_ws(' ', n ->> 'description', n ->> 'acceptance', n ->> 'custom'), concat_ws(' ', o ->> 'description', o ->> 'acceptance', o ->> 'custom'), new.id, null);
  elsif tg_table_name = 'pm_comments' then
    perform pmx_keep_pictures(n ->> 'body', o ->> 'body', (n ->> 'item_id')::uuid, null);
  elsif tg_table_name = 'pm_projects' then
    perform pmx_keep_pictures(n ->> 'description', o ->> 'description', null, new.id);
  else   -- pm_space_updates, pm_types
    perform pmx_keep_pictures(concat_ws(' ', n ->> 'body', n ->> 'defaults'), concat_ws(' ', o ->> 'body', o ->> 'defaults'), null, (n ->> 'project_id')::uuid);
  end if;
  return null;
end;
$$;

drop trigger if exists pm_items_pictures on public.pm_items;
create trigger pm_items_pictures after insert or update of description, acceptance, custom on public.pm_items for each row
  when (strpos(new.description, '(picture:') > 0 or strpos(new.acceptance, '(picture:') > 0 or strpos(new.custom::text, '(picture:') > 0) execute function public.pmx_text_pictures();
drop trigger if exists pm_comments_pictures on public.pm_comments;
create trigger pm_comments_pictures after insert or update of body on public.pm_comments for each row
  when (strpos(new.body, '(picture:') > 0) execute function public.pmx_text_pictures();
drop trigger if exists pm_projects_pictures on public.pm_projects;
create trigger pm_projects_pictures after insert or update of description on public.pm_projects for each row
  when (strpos(new.description, '(picture:') > 0) execute function public.pmx_text_pictures();
drop trigger if exists pm_space_updates_pictures on public.pm_space_updates;
create trigger pm_space_updates_pictures after insert on public.pm_space_updates for each row
  when (strpos(new.body, '(picture:') > 0) execute function public.pmx_text_pictures();
drop trigger if exists pm_types_pictures on public.pm_types;
create trigger pm_types_pictures after insert or update of defaults on public.pm_types for each row
  when (strpos(new.defaults::text, '(picture:') > 0) execute function public.pmx_text_pictures();

-- ---- removing one for good ----------------------------------------------------------------------------------------
/**
 * Removes a picture that is in none of its item's texts any more. By whoever added it, or people who may edit the item; one added
 * in the last day by someone else may be in a comment they're still writing, so it waits. Returns the file's path when nothing else uses the file.
 */
create or replace function public.pm_remove_picture(p_id uuid)
returns text language plpgsql security definer set search_path = public, pg_temp
as $$
declare a attachments; i pm_items;
begin
  select * into a from attachments where id = p_id for update;
  if a.id is null or a.picture is null or a.pm_item_id is null or not attachment_access('item', a.pm_item_id, false) then raise exception 'That picture doesn''t exist.'; end if;
  if not (coalesce(a.uploaded_by = auth.uid(), false) and attachment_access('picture', a.pm_item_id, true)) then
    if not attachment_access('item', a.pm_item_id, true) then raise exception 'You can''t remove pictures here.' using errcode = '42501'; end if;
    if a.created_at > now() - interval '1 day' then raise exception 'This was added in the last day, maybe for something that is still being written. Try again tomorrow.'; end if;
  end if;
  select * into i from pm_items where id = a.pm_item_id for update;
  if strpos(concat_ws(' ', i.description, i.acceptance, i.custom::text), a.picture::text) > 0
     or exists (select 1 from pm_comments c where c.item_id = i.id and strpos(c.body, a.picture::text) > 0) then
    raise exception 'That picture is in the text again. Reload the page.';
  end if;
  delete from attachments where id = p_id;
  perform pmx_log(i.project_id, i.id, 'file', 'Removed a picture that wasn''t in the text any more', '{}');
  return case when exists (select 1 from attachments where path = a.path) then null else a.path end;
end;
$$;

revoke execute on function public.pmx_pictures_in(text), public.pmx_space_uses_picture(uuid, uuid), public.pmx_keep_pictures(text, text, uuid, uuid), public.pmx_text_pictures(),
  public.pmx_around(text, text) from public, anon, authenticated;
revoke execute on function public.pm_add_picture(text, uuid, uuid, text, text, bigint, text), public.pm_remove_picture(uuid), public.os_picture_words(text), public.os_pictures_back(text, text) from public, anon;
grant execute on function public.pm_add_picture(text, uuid, uuid, text, text, bigint, text), public.pm_remove_picture(uuid), public.os_picture_words(text), public.os_pictures_back(text, text) to authenticated;

select public.migration_done(156, '156_pictures_in_text.sql');
