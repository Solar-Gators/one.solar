select public.migration_begin(188);

-- =============================================================================
-- Fewer leftovers: deleted requests, what a sponsor stage and type mean, when a warning shows, the standard questions
-- =============================================================================
-- 1. A request deleted for good goes to Recently deleted like everything else, with its items, approvals, history, comments and files. Who may
--    delete one (request.order) sees it there and can put it back. deleted_requests stays: what was deleted until now is copied over.
-- 2. Sponsors board: a stage says itself whether its money is promised ("means"), and a type whether it is parts or money ("gifts"). Until
--    somebody saves the board's settings, both are worked out from the words, as before: no total changes by itself.
-- 3. Settings "limits": after how many days or at what share a warning shows. Empty is the standard. Each has the permission of its app.
-- 4. Settings "evals": the standard self-eval questions. Empty is the built-in ones.
-- 5. What an AI says and may prepare, to match.

-- ---- 1. Deleted requests ----------------------------------------------------------------------------------------------------

alter table public.deleted_records drop constraint if exists deleted_records_kind_check;
alter table public.deleted_records add constraint deleted_records_kind_check
  check (kind in ('sponsor_card', 'finance_sheet', 'finance_row', 'purchase', 'fund', 'event', 'work_item', 'request', 'purged_request'));
-- request: a draft a new season cleared out (107). purged_request: one the Treasurer deleted for good.
alter policy "editors read" on public.deleted_records
  using ((select is_member()) and (
       (kind = 'sponsor_card' and (select has_permission('sponsors.edit')))
    or (kind in ('finance_sheet', 'finance_row', 'purchase', 'fund') and (select has_permission('finances.edit')))
    or (kind = 'event' and (deleted_by = auth.uid() or (select ev_sees_all())))
    or (kind = 'work_item' and pm_may_delete_in(scope_id))
    or (kind = 'purged_request' and (select has_permission('request.order')))
    or (kind = 'request' and (scope_id = auth.uid() or (select has_permission('seasons.manage'))))));

/** What points at these rows and only forgets them when they go: [{t, col, id, to}], to point at them again once they are back. */
create or replace function public.os_loose_links(p_table regclass, p_ids uuid[])
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare r record; v jsonb; out jsonb := '[]';
begin
  for r in
    select c.conrelid::regclass as t, a.attname as col
    from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = p_table and c.confdeltype = 'n' and cardinality(c.conkey) = 1
      and exists (select 1 from pg_attribute i where i.attrelid = c.conrelid and i.attname = 'id' and i.atttypid = 'uuid'::regtype)
    order by 1, 2
  loop
    execute format('select coalesce(jsonb_agg(jsonb_build_object(''t'', %L, ''col'', %L, ''id'', x.id, ''to'', x.%I)), ''[]'') from %s x where x.%I = any($1)', r.t::text, r.col, r.col, r.t, r.col) into v using p_ids;
    out := out || v;
  end loop;
  return out;
end;
$$;

/** 025, and into Recently deleted. Its files stay with the copy, so there is nothing for the page to remove. */
create or replace function public.purge_request(p_id uuid, p_reason text)
returns text[]
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_req    requests;
  v_reason text := trim(coalesce(p_reason, ''));
  v_items  uuid[];
begin
  perform require_permission('request.order');
  select * into v_req from requests where id = p_id for update;
  if not found then raise exception 'Request not found. It may already be deleted.'; end if;
  if v_reason = '' then raise exception 'Say why it''s being deleted (e.g. "Duplicate of SG-014").'; end if;
  select coalesce(array_agg(id), '{}') into v_items from request_items where request_id = p_id;

  insert into deleted_requests (request_number, title, season, status, total, reason, deleted_by, deleted_by_name, snapshot)
  values (v_req.request_number, coalesce(v_req.title, ''), coalesce(v_req.season, ''), v_req.status, request_total(p_id),
          left(v_reason, 500), auth.uid(), my_display_name(), jsonb_build_object(
    'request', to_jsonb(v_req),
    'items', (select coalesce(jsonb_agg(to_jsonb(i) order by i.position), '[]') from request_items i where i.request_id = p_id),
    'approvals', (select coalesce(jsonb_agg(to_jsonb(a) order by a.created_at), '[]') from approvals a where a.request_id = p_id),
    'order', (select to_jsonb(o) from order_information o where o.request_id = p_id),
    'events', (select coalesce(jsonb_agg(to_jsonb(e) - 'snapshot' order by e.id), '[]') from request_events e where e.request_id = p_id),
    'cost_changes', (select coalesce(jsonb_agg(to_jsonb(c)), '[]') from cost_changes c where c.request_id = p_id),
    'ledger', (select to_jsonb(p) from finance_purchases p where p.request_id = p_id),
    'files', (select coalesce(jsonb_agg(jsonb_build_object('file_name', a.file_name, 'url', a.url, 'label', a.label)), '[]') from attachments a where a.request_id = p_id)));

  insert into deleted_records (kind, record_id, label, season, snapshot, children, deleted_by, deleted_by_name)
  values ('purged_request', p_id, v_req.request_number || ' · ' || coalesce(nullif(v_req.title, ''), 'Untitled request'), coalesce(v_req.season, ''), to_jsonb(v_req),
    jsonb_build_object('why', left(v_reason, 500),
      -- not the messages that were sent about it: they hold other people's addresses
      'parts', (select coalesce(jsonb_agg(x order by o), '[]') from jsonb_array_elements(os_capture('public.requests'::regclass, array[p_id])) with ordinality y(x, o) where x ->> 't' <> 'notification_outbox'),
      'comments', (select coalesce(jsonb_agg(to_jsonb(c)), '[]') from os_comments c where c.kind = 'request' and c.ref_id = p_id),
      'links', os_loose_links('public.requests'::regclass, array[p_id]) || os_loose_links('public.request_items'::regclass, v_items)),
    auth.uid(), coalesce(my_display_name(), ''));

  delete from requests where id = p_id; -- items, approvals, history, files, ledger line, watchers go with it
  return '{}';
end;
$$;

do $$ begin
  if to_regprocedure('public.restore_deleted_record_111(bigint)') is null then
    alter function public.restore_deleted_record(bigint) rename to restore_deleted_record_111;
  end if;
end $$;
revoke execute on function public.restore_deleted_record_111(bigint), public.os_loose_links(regclass, uuid[]) from public, anon, authenticated;

/** 111, and a request that was deleted for good: as it was, with a line in its history. */
create or replace function public.restore_deleted_record(p_id bigint)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare d deleted_records; l jsonb; v_number text;
begin
  select * into d from deleted_records where id = p_id for update;
  if d.kind is distinct from 'purged_request' then return restore_deleted_record_111(p_id); end if;   -- checks who may
  perform require_permission('request.order');
  v_number := d.snapshot ->> 'request_number';
  if d.restored_at is not null or exists (select 1 from requests where id = d.record_id) then raise exception 'It was already put back.'; end if;
  if exists (select 1 from requests where request_number = v_number) then raise exception 'Another request is called % now, so this one can''t come back.', v_number; end if;
  perform os_put_back(d.children -> 'parts');
  insert into os_comments select * from jsonb_populate_recordset(null::os_comments, coalesce(d.children -> 'comments', '[]')) on conflict do nothing;
  for l in select * from jsonb_array_elements(coalesce(d.children -> 'links', '[]')) loop
    execute format('update %s set %I = $1 where id = $2 and %I is null', (l ->> 't')::regclass, l ->> 'col', l ->> 'col') using (l ->> 'to')::uuid, (l ->> 'id')::uuid;
  end loop;
  insert into request_events (request_id, kind, actor_id, actor_name, note)
  values (d.record_id, 'restored', auth.uid(), coalesce(my_display_name(), ''), d.snapshot ->> 'status');
  update deleted_records set restored_at = now(), restored_by_name = coalesce(my_display_name(), '') where id = p_id;
  return jsonb_build_object('kind', d.kind, 'id', d.record_id, 'label', d.label, 'path', 'orders/#/requests/' || v_number);
end;
$$;
revoke execute on function public.restore_deleted_record(bigint) from public, anon;
grant execute on function public.restore_deleted_record(bigint) to authenticated;

-- What was deleted until now. Those copies are from before some columns were added: a column that can't be empty gets its standard value.
do $move$
declare
  q record; p record; c record; v_rows jsonb; v_row jsonb; v_new jsonb; v_parts jsonb; v_fill jsonb;
begin
  for q in select * from deleted_requests x where jsonb_typeof(x.snapshot -> 'request') = 'object' and x.snapshot -> 'request' ->> 'id' is not null
      and not exists (select 1 from deleted_records r where r.kind = 'purged_request' and r.record_id::text = x.snapshot -> 'request' ->> 'id')
      and not exists (select 1 from requests r where r.id::text = x.snapshot -> 'request' ->> 'id') loop
    v_parts := '[]';
    for p in select * from (values (1, 'requests', jsonb_build_array(q.snapshot -> 'request')), (2, 'request_items', q.snapshot -> 'items'), (3, 'approvals', q.snapshot -> 'approvals'),
        (4, 'order_information', jsonb_build_array(q.snapshot -> 'order')), (5, 'request_events', q.snapshot -> 'events'), (6, 'cost_changes', q.snapshot -> 'cost_changes'),
        (7, 'finance_purchases', jsonb_build_array(q.snapshot -> 'ledger')),
        (8, 'attachments', (select jsonb_agg(f || jsonb_build_object('id', gen_random_uuid(), 'request_id', q.snapshot -> 'request' -> 'id')) from jsonb_array_elements(case when jsonb_typeof(q.snapshot -> 'files') = 'array' then q.snapshot -> 'files' else '[]' end) f
          where f ->> 'url' ~ '^https?://\S+$'))) t(o, t, list) order by 1 loop   -- (the files themselves were removed then: only links are left)
      v_rows := '[]'; v_fill := '{}';
      for c in select a.attname, pg_get_expr(e.adbin, e.adrelid) as standard from pg_attribute a join pg_attrdef e on e.adrelid = a.attrelid and e.adnum = a.attnum
          where a.attrelid = ('public.' || p.t)::regclass and a.attnotnull and a.attidentity = '' and a.attgenerated = '' and a.attname <> 'id' loop
        execute 'select to_jsonb(' || c.standard || ')' into v_new;
        v_fill := v_fill || jsonb_build_object(c.attname, v_new);
      end loop;
      for v_row in select * from jsonb_array_elements(case when jsonb_typeof(p.list) = 'array' then p.list else '[]' end) loop
        if jsonb_typeof(v_row) = 'object' then v_rows := v_rows || jsonb_build_array(v_fill || coalesce((select jsonb_object_agg(k, v) from jsonb_each(v_row) e(k, v) where v <> 'null'), '{}')); end if;
      end loop;
      if v_rows <> '[]' then v_parts := v_parts || jsonb_build_object('t', p.t, 'rows', v_rows); end if;
    end loop;
    insert into deleted_records (kind, record_id, label, season, snapshot, children, deleted_by, deleted_by_name, deleted_at)
    values ('purged_request', (q.snapshot -> 'request' ->> 'id')::uuid, q.request_number || ' · ' || coalesce(nullif(q.title, ''), 'Untitled request'), q.season, q.snapshot -> 'request',
      jsonb_build_object('why', q.reason, 'parts', v_parts), q.deleted_by, q.deleted_by_name, q.deleted_at);
  end loop;
end $move$;

-- ---- 2. What a sponsor stage and type mean ----------------------------------------------------------------------------------------

/** received, done, lost, or for one still worked on: asking, talks or promised. Said in the board's settings; where nobody said it, its words do (stageMeans() in orders/js/sponsorMeans.js). */
create or replace function public.sponsor_means(p_stage jsonb)
returns text language sql immutable strict set search_path = public, pg_temp
as $$
  select case when p_stage = '{}' then null
    when coalesce(nullif(p_stage ->> 'kind', ''), 'open') <> 'open' then p_stage ->> 'kind'
    when p_stage ->> 'means' in ('asking', 'talks', 'promised') then p_stage ->> 'means'
    when concat_ws(' ', p_stage ->> 'key', p_stage ->> 'label') ~* 'commit|pledg|promis' then 'promised'
    when concat_ws(' ', p_stage ->> 'key', p_stage ->> 'label') ~* 'talk|negotiat|meeting' then 'talks' else 'asking' end
$$;
/** Is this type parts, services or a discount, and not money? The tick in the board's settings; where nobody set it, its words say (isInKind() in orders/js/ledger.js). */
create or replace function public.sponsor_gift(p_kind text)
returns boolean language sql stable set search_path = public, pg_temp
as $$
  select coalesce((select (value -> 'gifts' ->> coalesce(p_kind, ''))::boolean from app_settings where key = 'sponsors' and jsonb_typeof(value -> 'gifts' -> coalesce(p_kind, '')) = 'boolean'),
    coalesce(p_kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)')
$$;
revoke execute on function public.sponsor_means(jsonb), public.sponsor_gift(text) from public, anon;
grant execute on function public.sponsor_means(jsonb), public.sponsor_gift(text) to authenticated;

-- ---- 3. and 4. Settings ---------------------------------------------------------------------------------------------------------

/** When a warning shows: the standard, and the least and most somebody can set. The same list as shared/limits.js (tests/limits.test.mjs compares them). Nothing for people outside the team. */
create or replace function public.limit_rules()
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select case when auth.uid() is null or is_member() then '{"needed_soon": [3, 0, 30], "delivery_late": [14, 1, 180], "stock_low": [21, 1, 365], "budget_near": [80, 1, 100], "update_missing": [14, 1, 180], "no_subsystem": [14, 0, 180]}'::jsonb end $$;

create or replace function public.team_limit(p text)
returns int language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select (value ->> p)::int from app_settings where key = 'limits'), (limit_rules() -> p ->> 0)::int) $$;

/** Whether these limits can be saved: known ones, in range, and each that changes by somebody who may change it. */
create or replace function public.limits_check(p jsonb)
returns void language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare r record; v_old jsonb := coalesce((select value from app_settings where key = 'limits'), '{}'); v_ok boolean;
begin
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'Settings must be a JSON object.'; end if;
  for r in select k, p -> k as v from (select jsonb_object_keys(p) as k union select jsonb_object_keys(v_old)) x where p -> k is distinct from v_old -> k loop
    if r.v is not null then
      if not limit_rules() ? r.k then raise exception 'There is no warning called "%".', left(r.k, 40); end if;
      if r.v::text !~ '^\d{1,4}$' or r.v::text::int not between (limit_rules() -> r.k ->> 1)::int and (limit_rules() -> r.k ->> 2)::int then
        raise exception 'Use a whole number from % to %.', limit_rules() -> r.k ->> 1, limit_rules() -> r.k ->> 2;
      end if;
    end if;
    v_ok := is_member() and case r.k
      when 'needed_soon' then has_permission('settings.edit') when 'delivery_late' then has_permission('settings.edit')
      when 'stock_low' then has_permission('inventory.manage')
      when 'budget_near' then has_permission('finances.edit') and (has_permission('request.order') or has_permission('workflow.edit'))
      when 'update_missing' then has_permission('projects.manage')
      when 'no_subsystem' then has_permission('people.subsystems') or has_permission('users.manage')
      else has_permission('settings.edit') end;
    if v_ok is not true then raise exception 'Your role does not allow this action.'; end if;
  end loop;
end;
$$;
revoke execute on function public.limit_rules(), public.team_limit(text), public.limits_check(jsonb) from public, anon;
grant execute on function public.limit_rules(), public.team_limit(text), public.limits_check(jsonb) to authenticated;

insert into public.app_settings (key, value) values ('limits', '{}'), ('evals', '{}') on conflict (key) do nothing;

/** The questions used when an evaluator hasn't written their own, and where every new list starts: the team's (settings "evals"), or the built-in ones of 032. */
create or replace function public.eval_default_questions()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((select value -> 'standardQuestions' from app_settings where key = 'evals' and jsonb_array_length(case when jsonb_typeof(value -> 'standardQuestions') = 'array' then value -> 'standardQuestions' else '[]' end) > 0), '[
    {"id": "worked-on", "text": "What did you work on this semester, and what are you most proud of?", "hint": ""},
    {"id": "blockers", "text": "What got in your way, and what would have helped?", "hint": ""},
    {"id": "team", "text": "How did working with your subsystem, your lead and the rest of the team go?", "hint": ""},
    {"id": "next", "text": "What do you want to learn or take on next semester?", "hint": ""},
    {"id": "else", "text": "Is there anything else your CE should know?", "hint": "Optional"}
  ]'::jsonb);
$$;
revoke execute on function public.eval_default_questions() from public, anon;
grant execute on function public.eval_default_questions() to authenticated;

/** The first day of a season, and the first day after it: the day the team started it (106), or August 1. daysOf() in orders/js/financeMath.js. */
create or replace function public.season_days(p_season text)
returns table (first date, next date) language sql stable set search_path = public, pg_temp
as $$
  with g as (select value ->> 'season' as season, case when value ->> 'seasonStarted' ~ '^\d{4}-\d\d-\d\d' then left(value ->> 'seasonStarted', 10)::date end as day from app_settings where key = 'general'),
    k as (select left(season, 4)::int as y, day from g where season ~ '^\d{4}-\d{4}$' and day >= make_date(left(season, 4)::int, 1, 1) and day < make_date(right(season, 4)::int, 8, 1)),
    w as (select left(p_season, 4)::int as a where p_season ~ '^\d{4}-\d{4}$' and right(p_season, 4)::int = left(p_season, 4)::int + 1)
  select coalesce((select day from k where y = a), make_date(a, 8, 1)), coalesce((select day from k where y = a + 1), make_date(a + 1, 8, 1)) from w
$$;
revoke execute on function public.season_days(text) from public, anon;
grant execute on function public.season_days(text) to authenticated;

-- ---- 5. What an AI says and may prepare ---------------------------------------------------------------------------------------------

/** The board's settings with one change: a stage renamed, added, moved or removed, what it means, or the types and which of them are parts. */
create or replace function public.ai_board_changed(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := (select value from app_settings where key = 'sponsors'); v_key text := case when a ? 'stage' then ai_stage(a ->> 'stage') end; x jsonb; v_rest jsonb; i int; v_kind text := case when a ? 'means' then case a ->> 'means' when 'money_received' then 'received' when 'done' then 'done' when 'lost' then 'lost' else 'open' end end; v_means text := case a ->> 'means' when 'in_talks' then 'talks' when 'open' then 'asking' else a ->> 'means' end;
begin
  if a ? 'add' then perform ai_only(a, array['add', 'after', 'means', 'kinds', 'parts'], '"add"');
  elsif a ? 'stage' then perform ai_only(a, case when a -> 'remove' = 'true' then array['stage', 'remove', 'kinds', 'parts'] else array['stage', 'name', 'after', 'means', 'remove', 'kinds', 'parts'] end, '"stage"');
  else perform ai_only(a, array['kinds', 'parts'], 'no "stage": say which one, or "add" one, so it'); end if;
  if a ? 'kinds' then v := v || jsonb_build_object('kinds', a -> 'kinds'); end if;
  if a ? 'parts' then
    if exists (select 1 from jsonb_array_elements_text(a -> 'parts') p where not coalesce(v -> 'kinds', '[]') ? p) then raise exception '"parts" are some of the kinds. There are: %.', (select string_agg(k, ', ') from jsonb_array_elements_text(coalesce(v -> 'kinds', '[]')) k); end if;
    v := v || jsonb_build_object('gifts', coalesce(v -> 'gifts', '{}') || (select coalesce(jsonb_object_agg(k, a -> 'parts' ? k), '{}') from jsonb_array_elements_text(coalesce(v -> 'kinds', '[]')) k));
  end if;
  if a ? 'add' then
    v_key := left(coalesce(nullif(btrim(regexp_replace(lower(a ->> 'add'), '[^a-z0-9]+', '-', 'g'), '-'), ''), 'stage'), 40);
    if exists (select 1 from ai_stages() where key = v_key or lower(label) = lower(btrim(a ->> 'add'))) then raise exception 'There is a stage "%" already.', a ->> 'add'; end if;
    x := jsonb_build_object('key', v_key, 'label', btrim(a ->> 'add'), 'kind', coalesce(v_kind, 'open'));
    if x ->> 'kind' = 'open' then x := x || jsonb_build_object('means', coalesce(v_means, sponsor_means(x))); end if;
  elsif v_key is not null then
    select y || jsonb_strip_nulls(jsonb_build_object('label', nullif(btrim(coalesce(a ->> 'name', '')), ''), 'kind', v_kind)) || jsonb_build_object('means', coalesce(v_means, sponsor_means(y))) into x from jsonb_array_elements(v -> 'stages') y where y ->> 'key' = v_key;
    if coalesce(nullif(x ->> 'kind', ''), 'open') <> 'open' then x := x - 'means'; end if;   -- a new name alone never changes what counts as money
  end if;
  if x is not null then
    select coalesce(jsonb_agg(y order by o), '[]'), coalesce((min(o) filter (where y ->> 'key' = v_key))::int, 1000) into v_rest, i from jsonb_array_elements(v -> 'stages') with ordinality z(y, o);
    v_rest := (select coalesce(jsonb_agg(y order by o), '[]') from jsonb_array_elements(v_rest) with ordinality z(y, o) where y ->> 'key' <> v_key);
    if a ? 'after' then select o::int + 1 into i from jsonb_array_elements(v_rest) with ordinality z(y, o) where y ->> 'key' = ai_stage(a ->> 'after'); end if;
    if a -> 'remove' is distinct from 'true' then
      if i > jsonb_array_length(v_rest) then v_rest := v_rest || jsonb_build_array(x); else v_rest := jsonb_insert(v_rest, array[(i - 1)::text], x); end if;
    end if;
    v := v || jsonb_build_object('stages', v_rest);
  end if;
  return v;
end;
$$;
/** How a stage's meaning is said. */
create or replace function public.ai_means(p text)
returns text language sql immutable set search_path = public, pg_temp
as $$ select case p when 'received' then 'money received' when 'money_received' then 'money received' when 'talks' then 'in talks' when 'in_talks' then 'in talks' when 'open' then 'asking' else p end $$;

/** When a warning shows, before and after one change: for the page where the person says yes. */
create or replace function public.aix_admin_warnings_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare w text := a ->> 'warning'; s app_settings; v jsonb; v_unit text := case when a ->> 'warning' = 'budget_near' then '%' else ' days' end;
begin
  perform ai_team_only();
  if (a ? 'value') = coalesce((a ->> 'standard')::boolean, false) then raise exception 'Send a "value", or "standard": true to go back to the standard.'; end if;
  select * into s from app_settings where key = 'limits';
  v := case when a ? 'value' then s.value || jsonb_build_object(w, a -> 'value') else s.value - w end;
  perform limits_check(v);
  if v = s.value then raise exception 'It is already like that, so there is nothing to change.'; end if;
  return jsonb_build_object('title', 'Change when this warning shows?', 'yes', 'Change it', 'name', case w when 'needed_soon' then 'Needed soon' when 'delivery_late' then 'A delivery is late' when 'stock_low' then 'Low soon' when 'budget_near' then 'A budget is nearly used up' when 'update_missing' then 'A Space''s update is missing' else 'No subsystem yet' end, 'link', 'admin/#/admin',
    'record', '{"table": "app_settings", "id": "limits", "column": "key"}'::jsonb, 'print', ai_version(s.value), 'before', team_limit(w) || v_unit, 'after', coalesce(a ->> 'value', limit_rules() -> w ->> 0) || v_unit || case when a ? 'value' then '' else ' (the standard)' end, 'fields', a);
end;
$$;
create or replace function public.aix_admin_warnings(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare s app_settings;
begin
  perform ai_team_only();
  select * into s from app_settings where key = 'limits';
  perform update_settings_checked('limits', case when a ? 'value' then s.value || jsonb_build_object(a ->> 'warning', a -> 'value') else s.value - (a ->> 'warning') end, s.updated_at);
  return '{}';
end;
$$;

create or replace function public.aix_evals_standard_questions_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_old jsonb := eval_default_questions(); v jsonb; v_back boolean := coalesce((a ->> 'built_in')::boolean, false);
begin
  perform ai_team_only();
  if (a ? 'questions') = v_back then raise exception 'Send all the "questions", or "built_in": true to go back to the built-in ones.'; end if;
  v := case when v_back then '[]'::jsonb else aix_questions_make(a -> 'questions', v_old) end;
  if v = v_old or v_back and not exists (select 1 from app_settings where key = 'evals' and value ? 'standardQuestions') then raise exception 'It is already like that, so there is nothing to change.'; end if;
  return jsonb_build_object('title', case when v_back then 'Go back to the built-in questions?' else 'Change the standard questions?' end, 'yes', case when v_back then 'Go back' else 'Change them' end, 'name', 'Standard self-eval questions', 'link', 'evals/#/questions',
    'record', '{"table": "app_settings", "id": "evals", "column": "key"}'::jsonb, 'before', jsonb_array_length(v_old) || ' questions', 'after', case when v_back then 'The built-in ones' else jsonb_array_length(v) || ' questions' end,
    'items', (select coalesce(jsonb_agg(concat_ws(' — ', x ->> 'text', nullif(x ->> 'hint', ''))), '[]') from jsonb_array_elements(v) x),
    'warning', 'Who has no questions of their own asks these from then on. Self-evals that were sent in keep theirs.', 'print', ai_version(v_old), 'fields', a || jsonb_build_object('made', v));
end;
$$;
create or replace function public.aix_evals_standard_questions(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare f jsonb := aix_evals_standard_questions_shows(a) -> 'fields';
begin
  perform ai_team_only();
  perform aix_put_settings('evals', case when f -> 'made' = '[]' then '{}'::jsonb else jsonb_build_object('standardQuestions', f -> 'made') end);
  return '{}';
end;
$$;

do $patch$
declare p record; v text; v_fn text := '';
begin
  for p in select x.*, lead(x.fn) over (order by x.fn, x.n) is distinct from x.fn as last from (select row_number() over () as n, y.* from (values
    -- a new group of settings each, kept in the history and put back like the others
    ('public.update_settings(text,jsonb)', $x$  else
    raise exception 'Unknown settings key "%".', p_key;$x$, $x$  elsif p_key = 'limits' then
    perform limits_check(p_value);
  elsif p_key = 'evals' then
    perform require_permission('evals.templates');
    p_value := case when p_value ? 'standardQuestions' then jsonb_build_object('standardQuestions', eval_clean_questions(p_value -> 'standardQuestions')) else '{}'::jsonb end;
  else
    raise exception 'Unknown settings key "%".', p_key;$x$),
    ('public.os_recently_deleted()', $x$when 'request' then 'orders' else 'finances' end$x$, $x$when 'request' then 'orders' when 'purged_request' then 'orders' else 'finances' end$x$),
    ('public.os_recently_deleted()', $x$when 'request' then 'Request' else 'Work item' end$x$, $x$when 'request' then 'Request' when 'purged_request' then 'Request' else 'Work item' end$x$),
    ('public.os_recently_deleted()', $x$'label', d.label, 'season', d.season, 'deleted_at', d.deleted_at,$x$, $x$'label', d.label, 'season', d.season, 'why', case when d.kind = 'purged_request' then d.children ->> 'why' end, 'deleted_at', d.deleted_at,$x$),
    ('public.aix_recently_deleted(jsonb)', $x$'by', x ->> 'deleted_by_name',$x$, $x$'by', x ->> 'deleted_by_name', 'why', x ->> 'why',$x$),
    ('public.aix_orders_deleted(jsonb)', $x$from deleted_requests d where ($x$, $x$from deleted_requests d where not exists (select 1 from requests r where r.id::text = d.snapshot -> 'request' ->> 'id') and ($x$),
    -- promised, and parts
    ('public.ai_funding(text,boolean)', $x$(coalesce(nullif(s ->> 'kind', ''), 'open') = 'open' and concat_ws(' ', s ->> 'key', s ->> 'label') ~* 'commit|pledge|promis')$x$, $x$sponsor_means(s) = 'promised'$x$),
    ('public.ai_funding(text,boolean)', $x$coalesce(c.kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)'$x$, $x$sponsor_gift(c.kind)$x$),
    ('public.ai_funding(text,boolean)', $x$coalesce(f.kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)'$x$, $x$sponsor_gift(f.kind)$x$),
    ('public.ai_sponsor_money(text)', $x$concat_ws(' ', s.x ->> 'key', s.x ->> 'label') as called$x$, $x$sponsor_means(s.x) = 'promised' as called$x$),
    ('public.ai_sponsor_money(text)', $x$concat_ws(' ', x ->> 'key', x ->> 'label') as called$x$, $x$sponsor_means(x) = 'promised' as called$x$),
    ('public.ai_sponsor_money(text)', $x$(coalesce(nullif(e.means, ''), 'open') = 'open' and e.called ~* 'commit|pledge|promis')$x$, $x$e.called$x$),
    ('public.ai_sponsor_money(text)', $x$coalesce(c.kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)'$x$, $x$sponsor_gift(c.kind)$x$),
    ('public.ai_sources(text)', $x$coalesce(x.kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)'$x$, $x$sponsor_gift(x.kind)$x$),
    ('public.ai_gift(text)', $x$coalesce(p_kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)'$x$, $x$sponsor_gift(p_kind)$x$),
    ('public.aix_gift(text)', $x$coalesce(p_kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)'$x$, $x$sponsor_gift(p_kind)$x$),
    ('public.aix_sponsors_money(jsonb)', $x$coalesce(x.kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)'$x$, $x$sponsor_gift(x.kind)$x$),
    ('public.aix_sponsors_money(jsonb)', $x$s.kind = 'open' and concat_ws(' ', s.key, s.label) ~* 'commit|pledge|promis' as said$x$, $x$s.key in (select y ->> 'key' from app_settings g, jsonb_array_elements(g.value -> 'stages') y where g.key = 'sponsors' and sponsor_means(y) = 'promised') as said$x$),
    ('public.aix_sponsors_money_received_shows(jsonb)', $x$coalesce(c.kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)'$x$, $x$sponsor_gift(c.kind)$x$),
    ('public.aix_sponsors_money_received_shows(jsonb)', $x$coalesce(v_fund.kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)'$x$, $x$sponsor_gift(v_fund.kind)$x$),
    ('public.aix_counted_cards(jsonb,jsonb)', $x$concat_ws(' ', s ->> 'key', s ->> 'label') as says$x$, $x$sponsor_means(s) = 'promised' as says$x$),
    ('public.aix_counted_cards(jsonb,jsonb)', $x$s.kind = 'open' and s.says ~* 'commit|pledge|promis'$x$, $x$s.says$x$),
    ('public.sgaa_offer_card(uuid)', $x$s ->> 'kind' = 'open' and o.kind <> 'intro' and (s ->> 'key') || ' ' || (s ->> 'label') ~* 'commit|pledge|promis'$x$, $x$sponsor_means(s) = 'promised' and o.kind <> 'intro'$x$),
    ('public.aix_sponsors_settings_shows(jsonb)', $x$replace((select kind from ai_stages() where key = (case when a ? 'stage' then ai_stage(a ->> 'stage') end)), 'received', 'money received')$x$,
      $x$(select ai_means(sponsor_means(y)) from jsonb_array_elements(w -> 'stages') y where a ? 'stage' and y ->> 'key' = ai_stage(a ->> 'stage'))$x$),
    ('public.aix_sponsors_settings_shows(jsonb)', $x$case when a ? 'means' then replace(a ->> 'means', '_', ' ') end))$x$, $x$case when a ? 'means' then ai_means(a ->> 'means') end),
      ai_row('Parts, not money', case when a ? 'parts' then (select string_agg(k, ', ' order by o) from jsonb_array_elements_text(coalesce(w -> 'kinds', '[]')) with ordinality z(k, o) where sponsor_gift(k)) end,
        case when a ? 'parts' then coalesce((select string_agg(k, ', ' order by o) from jsonb_array_elements_text(a -> 'parts') with ordinality z(k, o)), 'None') end))$x$),
    ('public.aix_sponsors_settings_shows(jsonb)', $x$case when a ? 'means' then 'What a stage means changes what counts as money in Finances.' end$x$, $x$case when a ? 'means' then 'What a stage means changes what counts as money in Finances.' when a ? 'parts' then 'Parts aren''t added up as money in Finances.' end$x$),
    ('public.ai_work_on_schedule(uuid[],date)', $x$(p_today - 14)::timestamp$x$, $x$(p_today - team_limit('update_missing'))::timestamp$x$),
    ('public.ai_months(text)', $x$make_date(left(p_season, 4)::int, 8, 1) + make_interval(months => i), 'YYYY-MM') as k from generate_series(0, 11) i where p_season ~ '^\d{4}-\d{4}$')$x$,
      $x$d, 'YYYY-MM') as k from season_days(p_season) s, generate_series(date_trunc('month', least(s.first, make_date(left(p_season, 4)::int, 8, 1))::timestamp), (least(s.next, make_date(right(p_season, 4)::int, 8, 1)) - 1)::timestamp, interval '1 month') d)$x$),
    ('public.ai_to_buy()', $x$' request to buy' else ' requests to buy'$x$, $x$' request to order' else ' requests to order'$x$),
    ('public.aix_evals_setup(jsonb)', $x$'questionnaires', (select coalesce(jsonb_agg(name order by name), '[]') from eval_questionnaires),$x$, $x$'questionnaires', (select coalesce(jsonb_agg(name order by name), '[]') from eval_questionnaires), 'standard_questions', aix_questions_say(eval_default_questions()),$x$)
  ) y(fn, was, becomes)) x order by x.fn, x.n loop   -- a function's changes together: half of them wouldn't fit
    if p.fn <> v_fn then v_fn := p.fn; v := replace(pg_get_functiondef(p.fn::regprocedure), E'\r', ''); end if;
    if strpos(v, p.becomes) = 0 or strpos(p.becomes, p.was) = 0 and strpos(v, p.was) > 0 then   -- (else it is there already: run again after a failure)
      if (length(v) - length(replace(v, p.was, ''))) / length(p.was) <> 1 then raise exception '% isn''t as expected: %', p.fn, left(p.was, 80); end if;
      v := replace(v, p.was, p.becomes);
    end if;
    if p.last then execute v; end if;
  end loop;
end $patch$;
alter function public.ai_gift(text) stable;
alter function public.aix_gift(text) stable;
alter function public.aix_counted_cards(jsonb, jsonb) stable;
revoke execute on function public.ai_means(text), public.aix_admin_warnings(jsonb), public.aix_admin_warnings_shows(jsonb), public.aix_evals_standard_questions(jsonb), public.aix_evals_standard_questions_shows(jsonb) from public, anon;
grant execute on function public.ai_means(text), public.aix_admin_warnings(jsonb), public.aix_admin_warnings_shows(jsonb), public.aix_evals_standard_questions(jsonb), public.aix_evals_standard_questions_shows(jsonb) to authenticated;

select public.ai_abilities_add($a$[
 {"name":"sponsors_settings","app":"sponsors","kind":"prepare","title":"Change the Sponsors board","description":"Prepare renaming, adding, moving or removing one stage, saying what it means, or changing the kinds of sponsoring and which of them are parts.","words":"stages columns in-kind","props":{"stage":{"type":"string","maxLength":60},"name":{"type":"string","maxLength":60,"description":"Its new name"},"add":{"type":"string","maxLength":60,"description":"Name of a new stage"},"after":{"type":"string","maxLength":60,"description":"The stage before it"},"means":{"type":"string","enum":["asking","in_talks","promised","money_received","done","lost"]},"remove":{"type":"boolean"},"kinds":{"type":"array","maxItems":20,"description":"All kinds"},"parts":{"type":"array","maxItems":20,"description":"All kinds that are parts or discounts, not money"}},"permissions":["sponsors.edit"],"instead":"The Business Coordinator does this."},
 {"name":"admin_warnings","app":"","kind":"prepare","title":"Change when a warning shows","description":"Prepare changing one: needed soon (3 days), late delivery (14), low soon in Inventory (21), budget nearly used (80 %), Space update missing (14), no subsystem yet (14).","words":"limit threshold late soon low days","props":{"warning":{"type":"string","enum":["needed_soon","delivery_late","stock_low","budget_near","update_missing","no_subsystem"]},"value":{"type":"integer","min":0,"max":365,"description":"Days, or percent of a budget"},"standard":{"type":"boolean","description":"Back to the standard"}},"required":["warning"],"permissions":["settings.edit","inventory.manage","workflow.edit","finances.edit","projects.manage","people.subsystems","users.manage"],"instead":"Who runs that app does this."},
 {"name":"evals_standard_questions","app":"evals","kind":"prepare","title":"Change the standard self-eval questions","description":"Prepare new questions for evaluators who have none of their own: the whole list. evals_setup shows them.","words":"default questionnaire","props":{"questions":{"type":"array","maxItems":20,"description":"All of them, in order","items":{"props":{"question":{"type":"string","maxLength":500},"hint":{"type":"string","maxLength":200}},"required":["question"]}},"built_in":{"type":"boolean","description":"Back to the built-in ones"}},"permissions":["evals.templates"],"instead":"Who edits the evaluation forms does this."}
]$a$);

select public.migration_done(188, '188_money_leftovers.sql');
