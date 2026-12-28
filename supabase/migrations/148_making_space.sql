select public.migration_begin(148);

-- 150: a making Space. People ask for a 3D print (or whatever else the Space's lead adds) and its builders make it.
-- !! 150 IS A STAND-IN NUMBER: give it its real one before pushing.
--
-- Each process is a kind of work in one Space. They share one workflow, and each has its own request form. A move marked for
-- the role with the key "builder" can only be made by that process's builders (pm_builders) and by whoever manages the
-- Space's people. A Space without that role works exactly as before.

create table if not exists public.pm_builders (
  type_id    uuid not null references public.pm_types(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  project_id uuid not null references public.pm_projects(id) on delete cascade,
  added_by   uuid references public.profiles(id) on delete set null,
  added_at   timestamptz not null default now(),
  primary key (type_id, user_id)
);
create index if not exists pm_builders_project_idx on public.pm_builders (project_id);
create index if not exists pm_builders_user_idx on public.pm_builders (user_id);
alter table public.pm_builders enable row level security;
revoke all on public.pm_builders from anon, authenticated;
grant select on public.pm_builders to authenticated;
drop policy if exists "project read" on public.pm_builders;
create policy "project read" on public.pm_builders for select to authenticated using (project_id = any((select public.pm_visible())::uuid[]));

/** May the person signed in make a builder's moves for this process? */
create or replace function public.pmx_may_build(p_type uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from pm_builders where type_id = p_type and user_id = auth.uid())
    or coalesce('members' = any(pmx_caps_for((select project_id from pm_types where id = p_type), auth.uid())), false);
$$;

/** Is this kind of work a process: does its workflow have moves only builders make? */
create or replace function public.pmx_is_process(p_type uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select exists (select 1 from pm_types t join pm_transitions m on m.workflow_id = t.workflow_id
                 join pm_roles r on r.id = any(m.role_ids) and r.key = 'builder' where t.id = p_type);
$$;
revoke execute on function public.pmx_may_build(uuid), public.pmx_is_process(uuid) from public, anon, authenticated;

/** Put someone on a process's list of builders, or take them off. */
create or replace function public.pm_set_builder(p_type uuid, p_user uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  t      pm_types;
  v_name text := (select coalesce(nullif(full_name, ''), email) from profiles where id = p_user);
begin
  select * into t from pm_types where id = p_type;
  if t.id is null then raise exception 'That process doesn''t exist.'; end if;
  perform pmx_need(t.project_id, 'members');
  if not coalesce(p_on, false) then
    delete from pm_builders where type_id = p_type and user_id = p_user;
    if not found then return; end if;
  else
    if not pmx_is_process(p_type) then raise exception '"%" has no moves for builders.', t.name; end if;
    if t.archived_at is not null then raise exception '"%" is archived.', t.name; end if;
    if v_name is null or not is_member(p_user) then raise exception 'Only people on the team can be builders.'; end if;
    if not (pmx_caps_for(t.project_id, p_user) @> array['view', 'transition']) then
      raise exception '% can''t move requests in this Space yet. Add them under People and roles first.', v_name;
    end if;
    insert into pm_builders (type_id, user_id, project_id, added_by) values (p_type, p_user, t.project_id, auth.uid()) on conflict do nothing;
    if not found then return; end if;
  end if;
  perform pmx_log(t.project_id, null, 'members', coalesce(v_name, 'Someone') || case when p_on then ' is now a builder for "' else ' is no longer a builder for "' end || t.name || '"',
    jsonb_build_object('user', p_user, 'type', p_type, 'builder', coalesce(p_on, false)));
end;
$$;

/** A field key nobody in the Space has yet: material, material_2, … */
create or replace function public.pmx_free_key(p_project uuid, p_name text)
returns text language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_base text := left(regexp_replace(regexp_replace(lower(p_name), '[^a-z0-9]+', '_', 'g'), '^[^a-z]+|_+$', '', 'g'), 34);
  n      int := 1;
begin
  if v_base = '' then v_base := 'question'; end if;
  while exists (select 1 from pm_fields where project_id = p_project and key = case when n = 1 then v_base else v_base || '_' || n end) loop n := n + 1; end loop;
  return case when n = 1 then v_base else v_base || '_' || n end;
end;
$$;
revoke execute on function public.pmx_free_key(uuid, text) from public, anon, authenticated;

/**
 * Add a process: the same workflow as an existing one, and a copy of its request form to change afterwards. Nobody builds it
 * until someone is put on its list. p: { name, icon, color, copy_from }
 */
create or replace function public.pm_add_process(p_project uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o     pm_types;
  v     pm_types;
  f     pm_fields;
  v_key text;
  v_map jsonb := '{}';   -- the question it copies → its own
begin
  perform pmx_need(p_project, 'configure');
  select * into o from pm_types where id = pmx_uuid(p ->> 'copy_from') and project_id = p_project and archived_at is null;
  if o.id is null or not pmx_is_process(o.id) then raise exception 'Pick one of this Space''s processes to copy the form from.'; end if;
  if trim(coalesce(p ->> 'name', '')) = '' then raise exception 'Give the process a name.'; end if;
  if exists (select 1 from pm_types where project_id = p_project and archived_at is null and lower(trim(name)) = lower(trim(p ->> 'name'))) then
    raise exception 'This Space already has "%".', trim(p ->> 'name') using errcode = 'OS412';
  end if;
  insert into pm_types (project_id, name, icon, color, level, workflow_id, defaults, sort)
  values (p_project, trim(p ->> 'name'), trim(coalesce(p ->> 'icon', '')), coalesce(nullif(p ->> 'color', ''), o.color), o.level, o.workflow_id, o.defaults,
    (select max(sort) + 10 from pm_types where project_id = p_project))
  returning * into v;
  -- questions of its own, so changing one process never changes another; what several kinds share stays shared
  for f in select * from pm_fields where project_id = p_project and archived_at is null and o.id = any(type_ids) order by sort, key loop
    if cardinality(f.type_ids) > 1 then
      update pm_fields set type_ids = type_ids || v.id where id = f.id;
    else
      v_key := pmx_free_key(p_project, f.key);
      insert into pm_fields (project_id, key, name, type, description, options, option_tones, default_value, validation, formula, type_ids, sort)
      values (p_project, v_key, f.name, f.type, f.description, f.options, f.option_tones, f.default_value, f.validation, f.formula, array[v.id], f.sort);
      v_map := v_map || jsonb_build_object('cf.' || f.key, 'cf.' || v_key);
    end if;
  end loop;
  insert into pm_layouts (project_id, type_id, kind, transition_id, sections, updated_by)
  select l.project_id, v.id, l.kind, l.transition_id, (
      select jsonb_agg(jsonb_set(x.s, '{fields}', coalesce((select jsonb_agg(case when v_map ? (y.q ->> 'key') then jsonb_set(y.q, '{key}', v_map -> (y.q ->> 'key')) else y.q end order by y.n)
        from jsonb_array_elements(x.s -> 'fields') with ordinality y(q, n)), '[]')) order by x.n)
      from jsonb_array_elements(l.sections) with ordinality x(s, n)), auth.uid()
  from pm_layouts l where l.project_id = p_project and l.type_id = o.id;
  -- the cards of the shared boards show the same answers for it
  update pm_views w set config = jsonb_set(w.config, '{card_fields}', (w.config -> 'card_fields')
      || (select jsonb_agg(m.value) from jsonb_each(v_map) m where w.config -> 'card_fields' ? m.key))
  where w.project_id = p_project and w.sharing = 'project' and jsonb_typeof(w.config -> 'card_fields') = 'array'
    and exists (select 1 from jsonb_each(v_map) m where w.config -> 'card_fields' ? m.key);
  perform pmx_log(p_project, null, 'config', 'Added the process "' || v.name || '"', jsonb_build_object('type', v.id, 'copy_from', o.id));
  return to_jsonb(v);
end;
$$;

/**
 * What a process asks for, all at once. p: { seen (the form's updated_at, so two leads don't undo each other), questions: [{ key, name, kind, hint,
 * options, need: required | optional | off }] } in order. No key: a new question. A question left out is removed, unless a sent request
 * has an answer to it: then it stays, not asked. Returns { kept: [their names] }.
 */
create or replace function public.pm_save_questions(p_type uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  t      pm_types;
  f      pm_fields;
  q      jsonb;
  v_name text;
  v_hint text;
  v_key  text;
  v_opts jsonb;
  v_keys text[] := '{}';
  v_rows jsonb := '[]';
  v_kept text[] := '{}';
begin
  select * into t from pm_types where id = p_type for update;
  if t.id is null then raise exception 'That process doesn''t exist.'; end if;
  perform pmx_need(t.project_id, 'configure');
  if t.archived_at is not null or not pmx_is_process(t.id) then raise exception '"%" isn''t a process people can ask for.', t.name; end if;
  if (select updated_at from pm_layouts where project_id = t.project_id and type_id = t.id and kind = 'create') is distinct from (p ->> 'seen')::timestamptz then
    raise exception 'Someone else changed these questions while you had them open. Reload to see theirs, then make yours again.' using errcode = 'OS409';
  end if;
  if jsonb_typeof(p -> 'questions') is distinct from 'array' or jsonb_array_length(p -> 'questions') > 60 then raise exception 'A form can have up to 60 questions.'; end if;
  for q in select * from jsonb_array_elements(p -> 'questions') loop
    v_name := trim(coalesce(q ->> 'name', ''));
    v_hint := trim(coalesce(q ->> 'hint', ''));
    v_key := coalesce(q ->> 'key', '');
    if v_name = '' then raise exception 'Give every question a name.'; end if;
    if length(v_name) > 60 or length(v_hint) > 500 then raise exception '"%" is too long: up to 60 characters, and 500 for its hint.', left(v_name, 30); end if;
    v_opts := to_jsonb(pmx_texts(q -> 'options'));
    if v_key = '' or v_key like 'cf.%' then
      f := null;
      if v_key <> '' then
        select * into f from pm_fields where project_id = t.project_id and 'cf.' || key = v_key and archived_at is null and (type_ids = '{}' or t.id = any(type_ids));
        if f.id is null then raise exception 'The question "%" doesn''t exist any more. Reload the page.', v_name; end if;
      elsif coalesce(q ->> 'kind', '') not in ('files', 'pictures', 'select', 'text', 'longtext', 'decimal', 'date', 'url') then
        raise exception 'Pick what kind of question "%" is.', v_name;
      end if;
      if coalesce(f.type, q ->> 'kind') = 'files' then
        if jsonb_array_length(v_opts) = 0 then raise exception 'Tick at least one file type for "%".', v_name; end if;
        if not v_opts <@ '["STL", "3MF", "STEP", "DXF", "PDF", "Pictures", "Other"]'::jsonb then raise exception 'Unknown file type.'; end if;
      elsif coalesce(f.type, q ->> 'kind') not in ('select', 'multiselect') then
        v_opts := coalesce(f.options, '[]');
      end if;
      if f.id is null then
        v_key := pmx_free_key(t.project_id, v_name);
        perform pm_save_field(t.project_id, null, jsonb_build_object('key', v_key, 'name', v_name, 'type', q ->> 'kind', 'description', v_hint, 'options', v_opts, 'type_ids', jsonb_build_array(t.id)));
        v_key := 'cf.' || v_key;
      elsif (f.name, f.description, f.options) is distinct from (v_name, v_hint, v_opts) then
        if f.type_ids <> array[t.id] then raise exception '"%" is also on other kinds of work. Change it under Settings, Fields.', f.name; end if;
        perform pm_save_field(t.project_id, f.id, jsonb_build_object('name', v_name, 'description', v_hint, 'options', v_opts));
      end if;
    end if;
    if v_key = any(v_keys) then raise exception '"%" is on the list twice.', v_name; end if;
    v_keys := v_keys || v_key;
    if q ->> 'need' in ('required', 'optional') then
      v_rows := v_rows || jsonb_build_array(jsonb_build_object('key', v_key) || case when q ->> 'need' = 'required' then '{"required": true}'::jsonb else '{}' end
        || case when v_key like 'cf.%' then '{}'::jsonb else jsonb_build_object('label', v_name, 'hint', v_hint) end);
    end if;
  end loop;
  if jsonb_array_length(v_rows) = 0 then raise exception 'Ask at least one question.'; end if;
  for f in select * from pm_fields x where x.project_id = t.project_id and x.archived_at is null and x.type_ids = array[t.id] and not ('cf.' || x.key = any(v_keys))
      and not exists (select 1 from pm_transitions m where m.project_id = t.project_id and 'cf.' || x.key = any(m.require_fields)) loop
    if exists (select 1 from pm_items i where i.type_id = t.id and i.custom ? f.key)
       or exists (select 1 from attachments a join pm_items i on i.id = a.pm_item_id where i.type_id = t.id and a.field_key = f.key) then
      v_kept := v_kept || f.name;
    else
      update pm_fields set archived_at = now() where id = f.id;
    end if;
  end loop;
  perform pm_save_layout(t.project_id, jsonb_build_object('type_id', t.id, 'kind', 'create', 'sections', jsonb_build_array(jsonb_build_object('title', '', 'fields', v_rows))));
  return jsonb_build_object('kept', to_jsonb(v_kept));
end;
$$;

-- ---- files and pictures as answers -------------------------------------------------------------------
-- They're attachments of the item like any other (same storage, size limit and access), that also say which question they answer.
alter table public.pm_fields drop constraint if exists pm_fields_type_check;
alter table public.pm_fields add constraint pm_fields_type_check check (type in ('text', 'longtext', 'richtext', 'integer', 'decimal', 'date', 'datetime', 'checkbox',
  'select', 'multiselect', 'user', 'multiuser', 'url', 'tags', 'duration', 'currency', 'formula', 'files', 'pictures'));
alter table public.attachments add column if not exists field_key text;
alter table public.attachments add column if not exists width int;       -- a picture's size on the page, in pixels (null: the usual)
alter table public.attachments add column if not exists place numeric;   -- its order among the pictures
alter table public.attachments drop constraint if exists attachments_width_check;
alter table public.attachments add constraint attachments_width_check check (width between 80 and 2000);

create or replace function public.pm_add_file(p_item uuid, p_field text, p_path text, p_file_name text, p_size bigint, p_mime text, p_label text, p_width int)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  i     pm_items;
  f     pm_fields;
  v_ext text := lower(coalesce(substring(p_file_name from '\.([^.]+)$'), ''));
  v_id  uuid;
begin
  if not attachment_access('item', p_item, true) then raise exception 'You can''t add files here.' using errcode = '42501'; end if;
  select * into i from pm_items where id = p_item for update;
  select * into f from pm_fields where project_id = i.project_id and key = p_field and archived_at is null and type in ('files', 'pictures') and (type_ids = '{}' or i.type_id = any(type_ids));
  if f.id is null then raise exception 'That question isn''t asked any more. Reload the page.'; end if;
  if coalesce(p_path, '') = '' then raise exception 'No file was uploaded.'; end if;
  if f.type = 'pictures' then
    if p_mime not in ('image/png', 'image/jpeg', 'image/gif', 'image/webp') then raise exception '"%" isn''t a picture.', p_file_name; end if;
  elsif not (f.options ? 'Other' or f.options ? upper(v_ext) or (v_ext = 'stp' and f.options ? 'STEP') or (v_ext in ('png', 'jpg', 'jpeg', 'gif', 'webp') and f.options ? 'Pictures')) then
    raise exception '"%" can''t go under %: it takes %.', p_file_name, f.name, (select string_agg(x, ', ') from jsonb_array_elements_text(f.options) x);
  end if;
  if (select count(*) from attachments where pm_item_id = p_item and field_key = p_field) >= 50 then raise exception 'Up to 50 files under "%".', f.name; end if;
  v_id := add_attachment('item', p_item, p_path, null, p_file_name, p_size, p_mime, p_label);
  update attachments set field_key = p_field, width = case when f.type = 'pictures' and p_width is not null then least(greatest(p_width, 80), 2000) end,
    place = (select coalesce(max(place), 0) + 1000 from attachments where pm_item_id = p_item and field_key = p_field) where id = v_id;
  return v_id;
end;
$$;

/** A picture's size or place on its item. p: { width, place } */
create or replace function public.pm_set_picture(p_id uuid, p jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare a attachments;
begin
  select * into a from attachments where id = p_id for update;
  if a.id is null or a.pm_item_id is null or not attachment_access('item', a.pm_item_id, false) then raise exception 'That picture doesn''t exist.'; end if;
  if not attachment_access('item', a.pm_item_id, true) then raise exception 'You can''t change files here.' using errcode = '42501'; end if;
  update attachments set width = case when nullif(p -> 'width', 'null') is not null then least(greatest(round(pmx_num(p ->> 'width'))::int, 80), 2000) else width end,
    place = case when p ? 'place' then pmx_num(p ->> 'place') else place end where id = p_id;
end;
$$;
revoke execute on function public.pm_set_builder(uuid, uuid, boolean), public.pm_add_process(uuid, jsonb), public.pm_save_questions(uuid, jsonb),
  public.pm_add_file(uuid, text, text, text, bigint, text, text, int), public.pm_set_picture(uuid, jsonb) from public, anon;
grant execute on function public.pm_set_builder(uuid, uuid, boolean), public.pm_add_process(uuid, jsonb), public.pm_save_questions(uuid, jsonb),
  public.pm_add_file(uuid, text, text, text, bigint, text, text, int), public.pm_set_picture(uuid, jsonb) to authenticated;

-- 051's, leaving file questions to the attachments
create or replace function public.pmx_clean_custom(p_project uuid, p_type uuid, p_new jsonb, p_old jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_out jsonb := coalesce(p_old, '{}');
  k     text;
  v     jsonb;
  f     pm_fields;
  s     text;
  n     numeric;
  arr   text[];
begin
  if p_new is null or jsonb_typeof(p_new) <> 'object' then return v_out; end if;
  for k, v in select * from jsonb_each(p_new) loop
    select * into f from pm_fields where project_id = p_project and key = k and archived_at is null;
    if f.id is null then raise exception 'This project has no field "%".', left(k, 40); end if;
    if f.type in ('formula', 'files', 'pictures') then continue; end if;   -- 150: files are attachments, not values
    if p_type is not null and cardinality(f.type_ids) > 0 and not (p_type = any(f.type_ids)) then
      raise exception 'The field "%" isn''t used on this kind of item.', f.name;
    end if;
    s := case when jsonb_typeof(v) in ('string', 'number', 'boolean') then trim(v #>> '{}') else null end;
    if v is null or jsonb_typeof(v) = 'null' or s = '' or v = '[]'::jsonb then
      v_out := v_out - k;
      continue;
    end if;
    if f.type in ('text', 'longtext', 'richtext') then
      if s is null then raise exception '"%" has to be text.', f.name; end if;
      if length(s) > coalesce(pmx_num(f.validation ->> 'maxlen'), case when f.type = 'text' then 500 else 20000 end) then raise exception '"%" is too long.', f.name; end if;
      if f.validation ? 'pattern' and s !~ (f.validation ->> 'pattern') then raise exception '"%" doesn''t look right%.', f.name, coalesce(' (' || nullif(f.validation ->> 'hint', '') || ')', ''); end if;
      v_out := v_out || jsonb_build_object(k, s);
    elsif f.type in ('integer', 'decimal', 'currency', 'duration') then
      n := pmx_num(s);
      if n is null then raise exception '"%" has to be a number.', f.name; end if;
      if f.type = 'integer' and n <> trunc(n) then raise exception '"%" has to be a whole number.', f.name; end if;
      if f.type in ('duration', 'currency') and n < 0 and not f.validation ? 'min' then raise exception '"%" can''t be negative.', f.name; end if;
      if n < pmx_num(f.validation ->> 'min') then raise exception '"%" can''t be less than %.', f.name, f.validation ->> 'min'; end if;
      if n > pmx_num(f.validation ->> 'max') then raise exception '"%" can''t be more than %.', f.name, f.validation ->> 'max'; end if;
      v_out := v_out || jsonb_build_object(k, n);
    elsif f.type = 'date' then
      begin v_out := v_out || jsonb_build_object(k, to_char(s::date, 'YYYY-MM-DD'));
      exception when others then raise exception '"%" has to be a date.', f.name; end;
    elsif f.type = 'datetime' then
      begin v_out := v_out || jsonb_build_object(k, to_char(s::timestamptz at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'));
      exception when others then raise exception '"%" has to be a date and time.', f.name; end;
    elsif f.type = 'checkbox' then
      if s not in ('true', 'false') then raise exception '"%" has to be yes or no.', f.name; end if;
      if s = 'true' then v_out := v_out || jsonb_build_object(k, true); else v_out := v_out - k; end if;
    elsif f.type = 'select' then
      if s is null or not f.options ? s then raise exception '"%" isn''t one of the choices for "%".', left(coalesce(s, ''), 60), f.name; end if;
      v_out := v_out || jsonb_build_object(k, s);
    elsif f.type = 'url' then
      if s is null or s !~* '^https?://[^\s<>"]+$' or length(s) > 2000 then raise exception '"%" has to be a web address starting with https://.', f.name; end if;
      v_out := v_out || jsonb_build_object(k, s);
    elsif f.type = 'user' then
      if s is null or not is_member(pmx_uuid(s)) then raise exception '"%" has to be someone on the team.', f.name; end if;
      v_out := v_out || jsonb_build_object(k, s);
    else -- multiselect, multiuser, tags: lists
      if jsonb_typeof(v) <> 'array' then v := jsonb_build_array(v); end if;
      arr := pmx_texts(v);
      if cardinality(arr) > 50 then raise exception '"%" has too many values.', f.name; end if;
      if f.type = 'multiselect' and exists (select 1 from unnest(arr) x where not f.options ? x) then
        raise exception '"%" has a value that isn''t one of its choices.', f.name;
      elsif f.type = 'multiuser' and exists (select 1 from unnest(arr) x where not is_member(pmx_uuid(x))) then
        raise exception '"%" has to be people on the team.', f.name;
      elsif f.type = 'tags' and exists (select 1 from unnest(arr) x where length(x) > 40) then
        raise exception 'Each tag in "%" can be up to 40 characters.', f.name;
      end if;
      if cardinality(arr) = 0 then v_out := v_out - k; else v_out := v_out || jsonb_build_object(k, to_jsonb(arr)); end if;
    end if;
  end loop;
  return v_out;
end;
$$;

-- 051's, the same
create or replace function public.pmx_missing(p_item pm_items, p_keys text[])
returns text[] language sql stable set search_path = public, pg_temp
as $$
  select coalesce(array_agg(k order by o), '{}'::text[])
  from unnest(p_keys) with ordinality u(k, o),
       lateral (select case when k like 'cf.%' then p_item.custom -> substr(k, 4)
                            else to_jsonb(p_item) -> (case k when 'owner' then 'owner_id' when 'division' then 'division_id' when 'subsystem' then 'subsystem_id'
                                                               when 'parent' then 'parent_id' when 'sprint' then 'sprint_id' else k end) end as val) x
  where k not in ('collaborators', 'blocked', 'progress', 'priority')
    -- 150: a file can only be added once the item exists, so the page asks for it
    and not exists (select 1 from pm_fields f where f.project_id = p_item.project_id and 'cf.' || f.key = k and f.type in ('files', 'pictures'))
    and (x.val is null or x.val in ('null'::jsonb, '""'::jsonb, '[]'::jsonb));
$$;

/** A new request tells that process's builders; with nobody on the list yet, the Space's lead. */
create or replace function public.pmx_tell_builders()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_to uuid[];
begin
  if not pmx_is_process(new.type_id) then return null; end if;
  select array_agg(user_id) into v_to from pm_builders where type_id = new.type_id;
  if v_to is null then v_to := array(select lead_id from pm_projects where id = new.project_id and lead_id is not null); end if;
  perform pmx_notify(v_to, 'review', new.id, 'New request: ' || new.title,
    coalesce(my_display_name(), 'Someone') || ' asked for ' || new.key || ' (' || (select name from pm_types where id = new.type_id) || ')'
    || coalesce(', needed by ' || to_char(new.due_date, 'FMMon FMDD'), '') || '.');
  return null;
end;
$$;
revoke execute on function public.pmx_tell_builders() from public, anon, authenticated;
drop trigger if exists pm_items_tell_builders on public.pm_items;
create trigger pm_items_tell_builders after insert on public.pm_items for each row execute function public.pmx_tell_builders();
drop trigger if exists pm_items_tell_builders_kind on public.pm_items;
create trigger pm_items_tell_builders_kind after update of type_id on public.pm_items
  for each row when (old.type_id is distinct from new.type_id and new.category <> 'done') execute function public.pmx_tell_builders();

-- 051's; a builder's move asks for that process's list instead of a role
create or replace function public.pm_transition(p_id uuid, p_transition uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o        pm_items;
  t        pm_transitions;
  v_type   pm_types;
  v_miss   text[];
  v_ok     boolean;
  v_appr   uuid;
  v_who    uuid[];
  v_build  uuid;      -- 150: the "Builder" role, when this move is a builder's
begin
  select * into o from pm_items where id = p_id for update;
  if o.id is null then raise exception 'That item doesn''t exist.'; end if;
  perform pmx_need(o.project_id, 'transition');
  if o.archived_at is not null then raise exception '% is archived.', o.key; end if;
  select * into v_type from pm_types where id = o.type_id;
  select * into t from pm_transitions where id = p_transition and workflow_id = v_type.workflow_id;
  if t.id is null then raise exception 'That move isn''t part of this item''s workflow.'; end if;
  if p ? 'version' and (p ->> 'version')::int <> o.version then
    raise exception '% was changed by someone else while you had it open. Reload to see their changes.', o.key using errcode = 'OS409';
  end if;
  if t.to_status = o.status_id then return to_jsonb(o); end if;
  if t.from_status is not null and t.from_status <> o.status_id then
    raise exception '% is now "%", so "%" doesn''t apply any more. Reload to see where it is.', o.key, (select name from pm_statuses where id = o.status_id), t.name using errcode = 'OS409';
  end if;
  select id into v_build from pm_roles where id = any(t.role_ids) and key = 'builder';
  if cardinality(t.role_ids) > 0 and not has_permission('projects.manage') and not (v_build is not null and pmx_may_build(v_type.id)) and not exists (
      select 1 from pm_members m where m.project_id = o.project_id and m.user_id = auth.uid() and m.role_id = any(array_remove(t.role_ids, v_build))
      union all select 1 from pm_projects pp where pp.id = o.project_id and pp.visibility = 'team' and pp.team_role_id = any(array_remove(t.role_ids, v_build))) then
    if v_build is not null then
      raise exception 'Only a builder for "%" can make the move "%". The Space''s lead keeps that list.', v_type.name, t.name using errcode = '42501';
    end if;
    raise exception 'Only % can make the move "%".', (select string_agg(name, ' or ') from pm_roles where id = any(t.role_ids)), t.name using errcode = '42501';
  end if;
  if jsonb_typeof(p -> 'fields') = 'object' and p -> 'fields' <> '{}'::jsonb then
    perform pmx_update(p_id, null, p -> 'fields', true);
    select * into o from pm_items where id = p_id;
  end if;
  if not pmx_matches(p_id, t.conditions) then
    raise exception '% doesn''t meet the conditions for "%"%.', o.key, t.name, coalesce(': ' || nullif(t.description, ''), '');
  end if;
  v_miss := pmx_missing(o, t.require_fields || pmx_required(o.project_id, o.type_id, 'transition', t.id));
  if t.require_comment and trim(coalesce(p ->> 'comment', '')) = '' then v_miss := v_miss || 'comment'::text; end if;
  if cardinality(v_miss) > 0 then
    raise exception '"%" needs: %.', t.name, pmx_field_names(o.project_id, v_miss) using errcode = 'OS428', detail = to_jsonb(v_miss)::text;
  end if;
  if t.require_approval then
    v_ok := pmx_can(o.project_id, 'approve') and not (t.no_self_approval and o.owner_id = auth.uid());
    if not v_ok then
      if exists (select 1 from pm_approvals where item_id = p_id and status = 'pending') then
        raise exception '% is already waiting for an approval.', o.key;
      end if;
      insert into pm_approvals (item_id, project_id, transition_id, requested_by, payload)
      values (p_id, o.project_id, t.id, auth.uid(), jsonb_build_object('comment', coalesce(p ->> 'comment', ''))) returning id into v_appr;
      perform pmx_log(o.project_id, p_id, 'approval', 'Asked for approval: "' || t.name || '"', jsonb_build_object('transition', t.name, 'approval', v_appr));
      select coalesce(array_agg(distinct u), '{}') into v_who from (
        select m.user_id as u from pm_members m join pm_roles r on r.id = m.role_id where m.project_id = o.project_id and 'approve' = any(r.caps)
        union select lead_id from pm_projects where id = o.project_id) x
      where u is not null and not (t.no_self_approval and u = o.owner_id);
      perform pmx_notify(v_who, 'review', p_id, 'Needs your approval: ' || o.title,
        coalesce(my_display_name(), 'Someone') || ' asked to move ' || o.key || ' with "' || t.name || '". It needs an approval.');
      return jsonb_build_object('pending', true, 'approval_id', v_appr, 'item', to_jsonb(o));
    end if;
  end if;
  return to_jsonb(pmx_set_status(p_id, t, p ->> 'comment', case when t.require_approval then 'approved' else 'transition' end));
end;
$$;

-- 051's; the notice says what the comment said
create or replace function public.pmx_set_status(p_item uuid, p_tr pm_transitions, p_comment text, p_how text)
returns pm_items language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o       pm_items;
  n       pm_items;
  v_from  pm_statuses;
  v_to    pm_statuses;
  v_event bigint;
  r       record;
  v_quiet text := coalesce(current_setting('pm.quiet', true), '');
begin
  select * into o from pm_items where id = p_item for update;
  select * into v_from from pm_statuses where id = o.status_id;
  select * into v_to from pm_statuses where id = p_tr.to_status;
  update pm_items set status_id = v_to.id, category = v_to.category, version = version + 1, updated_at = now(),
    completed_at = case when v_to.category = 'done' then coalesce(completed_at, now()) else null end,
    actual_start = case when v_to.category <> 'todo' then coalesce(actual_start, os_today()) else actual_start end,
    progress = case when v_to.category = 'done' then 100 else progress end,
    accepted_at = case when v_to.category = 'done' then accepted_at else null end,
    accepted_by = case when v_to.category = 'done' then accepted_by else null end
  where id = p_item returning * into n;
  if p_how <> 'approval' then
    update pm_approvals set status = 'cancelled', note = 'The item moved to "' || v_to.name || '" another way.', decided_at = now() where item_id = p_item and status = 'pending';
  end if;
  if trim(coalesce(p_comment, '')) <> '' then
    insert into pm_comments (item_id, project_id, author_id, body) values (p_item, o.project_id, auth.uid(), left(trim(p_comment), 10000));
  end if;
  v_event := pmx_log(o.project_id, p_item, 'status', '"' || v_from.name || '" → "' || v_to.name || '"',
    jsonb_build_object('from', v_from.id, 'to', v_to.id, 'from_name', v_from.name, 'to_name', v_to.name, 'transition', p_tr.name, 'how', p_how, 'comment', coalesce(p_comment, '')));
  perform pmx_notify(pmx_audience(p_item), 'status', p_item, '"' || v_to.name || '": ' || n.title,
    coalesce(my_display_name(), 'A rule') || ' moved ' || n.key || ' from "' || v_from.name || '" to "' || v_to.name || '".'
      || case when trim(coalesce(p_comment, '')) <> '' then ' "' || left(trim(p_comment), 500) || '"' else '' end);   -- 150: the reason, or where it is
  if jsonb_array_length(p_tr.actions) > 0 then
    -- 150: "whoever makes this move owns it" isn't worth a second notice on top of the one above
    if p_tr.actions = '[{"type": "assign", "user": "actor"}]'::jsonb then perform set_config('pm.quiet', '1', true); end if;
    perform pmx_run_actions(p_item, p_tr.actions, 'transition');
    perform set_config('pm.quiet', v_quiet, true);
  end if;
  perform pmx_fire('status', p_item, jsonb_build_object('from', v_from.id, 'to', v_to.id, 'event', v_event));
  if v_to.category = 'done' and v_from.category <> 'done' then
    if (select is_milestone from pm_types where id = n.type_id) then perform pmx_fire('milestone', p_item, jsonb_build_object('event', v_event)); end if;
    -- what was waiting on this
    for r in select i.* from pm_deps d join pm_items i on i.id = d.to_item where d.from_item = p_item and i.archived_at is null and i.category <> 'done' loop
      if not exists (select 1 from pm_deps d2 join pm_items x on x.id = d2.from_item where d2.to_item = r.id and x.category <> 'done' and x.archived_at is null) then
        perform pmx_notify(array[r.owner_id], 'dependency', r.id, 'Ready to start: ' || r.title, n.key || ' "' || n.title || '" is done, so nothing is holding up ' || r.key || ' any more.');
        perform pmx_fire('dependency_done', r.id, jsonb_build_object('event', v_event));
      end if;
    end loop;
  end if;
  select * into n from pm_items where id = p_item;
  return n;
end;
$$;

-- 063's; a making Space doesn't get the team's kinds of work
create or replace function public.pmx_kind_into(p_project uuid, k pm_kinds)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_wf uuid;
begin
  if exists (select 1 from pm_types where project_id = p_project and kind_id = k.id) then return; end if;
  if exists (select 1 from pm_roles where project_id = p_project and key = 'builder') then return; end if;   -- 150: a making Space's kinds are its processes
  perform set_config('pm.kind_sync', 'on', true);
  update pm_types set kind_id = k.id, icon = k.icon, color = k.color
  where id = (select id from pm_types where project_id = p_project and archived_at is null and lower(trim(name)) = lower(trim(k.name)) limit 1);
  if not found then
    v_wf := pmx_main_workflow(p_project);
    if v_wf is not null then
      insert into pm_types (project_id, name, icon, color, description, level, workflow_id, is_milestone, sort, kind_id)
      values (p_project, k.name, k.icon, k.color, k.description, k.level, v_wf, k.is_milestone,
              (select coalesce(max(sort), 0) + 10 from pm_types where project_id = p_project), k.id);
    end if;
  end if;
  perform set_config('pm.kind_sync', 'off', true);
end;
$$;

-- 098's; the "Builder" role holds the builder moves, so it stays
create or replace function public.pm_delete_role(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare o pm_roles;
begin
  select * into o from pm_roles where id = p_id;
  if o.id is null then return; end if;
  perform pmx_need(o.project_id, 'members');
  if not (pmx_role_gives(o.caps) <@ pmx_caps_for(o.project_id, auth.uid())) then raise exception 'You can''t delete a role that can do more than yours.' using errcode = '42501'; end if;
  if o.key = 'builder' then raise exception 'The builder moves need this role. The list of builders is under Processes and builders.'; end if;   -- 150
  if exists (select 1 from pm_members where role_id = p_id) then raise exception 'People still have the role "%". Give them another role first.', o.name; end if;
  update pm_transitions set role_ids = array_remove(role_ids, p_id) where project_id = o.project_id and p_id = any(role_ids);
  delete from pm_roles where id = p_id;
  perform pmx_log(o.project_id, null, 'config', 'Deleted the role "' || o.name || '"', '{}');
end;
$$;

-- ---- "Build": the starting point in New space ------------------------------------------------------
insert into public.pm_templates (name, description, config)
select 'Build (3D prints)', 'People ask for a 3D print and the builders you pick make it: Requested → Reviewing → In progress → Ready to pickup → Done. You can add other processes, like waterjet or machining, afterwards.',
  jsonb_build_object('format', 1, 'suggest', '{"name": "Build", "key": "MAKE"}'::jsonb, 'visibility', 'team', 'team_role', r.requester,
    'settings', jsonb_build_object('working_days', jsonb_build_array(1, 2, 3, 4, 5), 'holidays', '[]'::jsonb, 'sprints', false, 'sprint_days', 14),
    'roles', jsonb_build_array(
      jsonb_build_object('id', r.admin, 'key', 'admin', 'name', 'Project Administrator', 'sort', 1, 'caps', to_jsonb(public.pmx_all_caps())),
      jsonb_build_object('id', r.requester, 'key', 'requester', 'name', 'Requester', 'sort', 2, 'caps', '["view", "comment", "create", "transition"]'::jsonb),
      jsonb_build_object('id', r.builder, 'key', 'builder', 'name', 'Builder', 'sort', 3, 'caps', '["view", "comment", "create", "transition"]'::jsonb)),
    'workflows', jsonb_build_array(jsonb_build_object('id', r.wf, 'name', 'Build', 'description', 'Shared by every process in this Space.',
      'statuses', (select jsonb_agg(jsonb_build_object('id', r.st[s.n], 'name', s.name, 'category', s.cat, 'color', s.color, 'sort', s.n * 10, 'x', 40 + (s.n - 1) * 190, 'y', 70) order by s.n)
        from (values (1, 'Requested', 'todo', 'gray'), (2, 'Reviewing', 'todo', 'amber'), (3, 'In progress', 'doing', 'blue'), (4, 'Ready to pickup', 'doing', 'purple'),
                     (5, 'Done', 'done', 'green'), (6, 'Not made', 'done', 'gray')) s(n, name, cat, color)),
      'transitions', (select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'name', m.name, 'from_status', r.st[m.a], 'to_status', r.st[m.b], 'description', m.about, 'sort', m.n * 10,
          'role_ids', case when m.builder then jsonb_build_array(r.builder) else '[]'::jsonb end, 'require_comment', m.why, 'require_fields', m.needs::jsonb,
          'actions', case when m.owns then '[{"type": "assign", "user": "actor"}]'::jsonb else '[]'::jsonb end, 'conditions', m.cond::jsonb) order by m.n)
        from (values
          (1, 'Review', 1, 2, 'You check that it can be made from this file by that date.', true, false, '[]', true, null),
          (2, 'Start', 2, 3, '', true, false, '[]', true, null),
          (3, 'Ready to pickup', 3, 4, 'Say in the comment where it is. The requester gets it in their Inbox.', true, true, '["cf.good_pieces"]', false, null),
          (4, 'Try again', 3, 2, 'Say what went wrong.', true, true, '[]', false, null),
          (5, 'Got it', 4, 5, 'For the requester, or the builder who made it.', false, false, '[]', false, r.either),
          (6, 'Doesn''t fit', 4, 2, 'For the requester, or the builder who made it. Say what is wrong.', false, true, '[]', false, r.either),
          (7, 'Can''t make it', 1, 6, 'Say why. The requester gets it in their Inbox.', true, true, '[]', false, null),
          (8, 'Can''t make it', 2, 6, 'Say why. The requester gets it in their Inbox.', true, true, '[]', false, null),
          (9, 'Can''t make it', 3, 6, 'Say why. The requester gets it in their Inbox.', true, true, '[]', false, null),
          (10, 'Withdraw', 1, 6, 'For the requester, before a builder looks at it.', false, false, '[]', false, r.mine)
        ) m(n, name, a, b, about, builder, why, needs, owns, cond)))),
    'types', jsonb_build_array(jsonb_build_object('id', r.print, 'name', '3D print', 'icon', '▦', 'color', 'blue', 'level', 1, 'workflow_id', r.wf, 'sort', 10)),
    'fields', (select jsonb_agg(jsonb_build_object('id', gen_random_uuid(), 'key', f.key, 'name', f.name, 'type', f.type, 'description', f.hint, 'options', f.options::jsonb,
        'default_value', f.def::jsonb, 'validation', f.val::jsonb, 'type_ids', case when f.key = 'good_pieces' then '[]'::jsonb else jsonb_build_array(r.print) end, 'sort', f.n * 10) order by f.n)
      from (values (1, 'model', 'Model', 'files', 'One part per request.', '["STL", "3MF", "STEP"]', null, '{}'),
        (2, 'how_many', 'How many', 'integer', '', '[]', '1', '{"min": 1}'), (3, 'material', 'Material', 'select', '', '["PLA", "PETG", "Not sure"]', null, '{}'),
        (4, 'color', 'Color', 'text', '', '[]', null, '{}'), (5, 'pictures', 'Pictures', 'pictures', '', '[]', null, '{}'),
        (6, 'drawing', 'Drawing', 'files', '', '["PDF"]', null, '{}'), (7, 'good_pieces', 'Good pieces', 'integer', '', '[]', null, '{"min": 0}')) f(n, key, name, type, hint, options, def, val)),
    'layouts', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'type_id', r.print, 'kind', 'create', 'sections',
      '[{"title": "", "fields": [{"key": "cf.model", "required": true}, {"key": "cf.how_many", "required": true}, {"key": "due_date", "required": true, "label": "Needed by", "hint": ""},
         {"key": "cf.material", "required": true}, {"key": "cf.color"}, {"key": "cf.pictures"}, {"key": "description", "label": "What is it for?", "hint": ""}]}]'::jsonb)),
    'views', jsonb_build_array(jsonb_build_object('id', gen_random_uuid(), 'kind', 'board', 'name', 'Requests', 'is_default', true, 'config', jsonb_build_object(
      'columns', jsonb_build_array(jsonb_build_object('name', 'Requested', 'status_ids', jsonb_build_array(r.st[1])), jsonb_build_object('name', 'Reviewing', 'status_ids', jsonb_build_array(r.st[2])),
        jsonb_build_object('name', 'In progress', 'status_ids', jsonb_build_array(r.st[3])), jsonb_build_object('name', 'Ready to pickup', 'status_ids', jsonb_build_array(r.st[4])),
        jsonb_build_object('name', 'Done', 'status_ids', jsonb_build_array(r.st[5], r.st[6]))),
      'card_fields', '["cf.how_many", "cf.material"]'::jsonb, 'hide_parent', true))),
    'automations', '[]'::jsonb, 'items', '[]'::jsonb, 'deps', '[]'::jsonb)
from (select gen_random_uuid() as admin, gen_random_uuid() as requester, gen_random_uuid() as builder, gen_random_uuid() as wf, gen_random_uuid() as print,
        array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()] as st,
        '{"f": "reporter", "op": "eq", "v": "me"}' as mine, '{"any": [{"f": "reporter", "op": "eq", "v": "me"}, {"f": "owner", "op": "eq", "v": "me"}]}' as either) r
where not exists (select 1 from public.pm_templates where lower(trim(name)) = 'build (3d prints)' and archived_at is null);

-- ---- 3D files can be attached ------------------------------------------------------------------------
do $storage$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  update storage.buckets set allowed_mime_types = array(select distinct x from unnest(allowed_mime_types || array['model/stl', 'model/step', 'model/3mf', 'application/dxf']) x)
  where id = 'attachments' and allowed_mime_types is not null;
end;
$storage$;

select public.migration_done(148, '148_making_space.sql');
