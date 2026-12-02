select public.migration_begin(89);

-- =============================================================================
-- 089: SharePoint channels map to subsystems; the team can read the index; batches and a one-time backfill
-- =============================================================================
--
--   * Each Teams standard channel is a top-level folder in the Documents library ("1E - Battery Pack").
--     sharepoint_files.channel is that folder, and sharepoint_channels maps it to a CE division and/or
--     subsystem (so to its Workbench Space), or hides it. A channel seen for the first time is added with a
--     guess from its name ("1E - Battery Pack" → the Battery Pack subsystem); a site.admin fixes the rest with
--     sharepoint_channel_set(). Private channels have their own SharePoint sites and are not synced.
--   * sharepoint_files.uid is the file's SharePoint unique id, taken from its link (…?d=w<32 hex>), so the app
--     can show the file's embedded preview. Nothing new is sent by the flows.
--   * Members (not Guests) can now read the index, except files in hidden channels; site.admin reads it all.
--   * sharepoint_sync_record_many(key, events) records up to 500 changes in one call (the GitHub workflow sends
--     each batch at once). A "seen" change is the backfill (and any later re-run): it records where a file is
--     now and what it's called (catching moves and folder renames) without counting it as a change.
-- =============================================================================

alter table public.sharepoint_files
  add column if not exists uid uuid,
  add column if not exists channel text;
create index if not exists sharepoint_files_channel_idx on public.sharepoint_files (library, channel);
create index if not exists sharepoint_files_modified_idx on public.sharepoint_files (modified_at desc);

create table if not exists public.sharepoint_channels (
  library      text not null,
  folder       text not null check (length(folder) between 1 and 255),
  division_id  uuid references public.org_divisions(id) on delete set null,
  subsystem_id uuid references public.org_subsystems(id) on delete set null,
  hidden       boolean not null default false,
  guessed      boolean not null default true,   -- false once a site.admin has set it
  updated_at   timestamptz not null default now(),
  updated_by_name text not null default '',
  primary key (library, folder)
);
alter table public.sharepoint_channels enable row level security;
revoke all on public.sharepoint_channels from public, anon, authenticated;
grant select on public.sharepoint_channels to authenticated;
drop policy if exists sharepoint_channels_read on public.sharepoint_channels;
create policy sharepoint_channels_read on public.sharepoint_channels
  for select to authenticated using (public.is_member());

drop policy if exists sharepoint_files_read on public.sharepoint_files;
create policy sharepoint_files_read on public.sharepoint_files
  for select to authenticated using (
    public.has_permission('site.admin')
    or (public.is_member() and not exists (
          select 1 from public.sharepoint_channels c
           where c.library = sharepoint_files.library and c.folder = sharepoint_files.channel and c.hidden)));

/** The channel (top-level folder) a file is in: "Shared Documents/1E - Battery Pack/CAD/" → "1E - Battery Pack".
    A top-level folder is its own channel; a file at the top of the library has none. */
create or replace function public.sharepoint_channel_of(p_path text, p_name text, p_is_folder boolean)
returns text
language sql immutable set search_path = public, pg_temp
as $$
  select case
    when nullif(split_part(coalesce(p_path, ''), '/', 2), '') is not null then split_part(p_path, '/', 2)
    when p_is_folder and coalesce(p_path, '') <> '' then nullif(btrim(p_name), '')
  end;
$$;

/** The file's SharePoint unique id, from its link (…?d=w<32 hex> or …sourcedoc={guid}). */
create or replace function public.sharepoint_uid_of(p_link text)
returns uuid
language sql immutable set search_path = public, pg_temp
as $$
  select coalesce(
    (select (m[1])::uuid from regexp_match(coalesce(p_link, ''), '[?&]d=w([0-9a-fA-F]{32})(&|$)') m),
    (select (m[1])::uuid from regexp_match(coalesce(p_link, ''), 'sourcedoc=(?:%7B|\{)([0-9a-fA-F-]{36})(?:%7D|\})', 'i') m));
$$;

/** Letters and digits only, lower case: for matching channel names to divisions and subsystems. */
create or replace function public.sharepoint_name_key(p text)
returns text
language sql immutable set search_path = public, pg_temp
as $$
  select lower(regexp_replace(regexp_replace(coalesce(p, ''), '^\s*[0-9]+[A-Za-z]?\s*-\s*', ''), '[^A-Za-z0-9]', '', 'g'));
$$;

/** Notes a channel the first time it is seen, with a guess from its name: a subsystem with the same name,
    else a division ("2 - Electrical General" → Electrical). */
create or replace function public.sharepoint_note_channel(p_library text, p_folder text)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_key text := sharepoint_name_key(p_folder);
  v_div uuid; v_sub uuid;
begin
  if p_folder is null or exists (select 1 from sharepoint_channels where library = p_library and folder = p_folder) then
    return;
  end if;
  if v_key <> '' then
    select s.id, s.division_id into v_sub, v_div from org_subsystems s
     where s.archived_at is null and sharepoint_name_key(s.name) = v_key order by s.sort, s.name limit 1;
    if v_sub is null then
      select d.id into v_div from org_divisions d
       where d.archived_at is null
         and sharepoint_name_key(d.name) in (v_key, regexp_replace(v_key, 'general$', ''))
       order by d.sort, d.name limit 1;
    end if;
  end if;
  insert into sharepoint_channels (library, folder, division_id, subsystem_id)
  values (p_library, p_folder, v_div, v_sub)
  on conflict do nothing;
end;
$$;
revoke execute on function public.sharepoint_note_channel(text, text) from public, anon, authenticated;

/** Records one change (no key check: only the key-checked functions below call it). */
create or replace function public.sharepoint_record_one(p_event jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_lib text; v_id text; v_ext text; v_change text; v_mod timestamptz;
  v_name text; v_folder text; v_link text; v_is_folder boolean; v_channel text; v_uid uuid;
begin
  if jsonb_typeof(p_event) is distinct from 'object' then
    raise exception 'Bad event.' using errcode = '22023';
  end if;
  v_lib := coalesce(nullif(p_event ->> 'library', ''), 'Documents');
  v_id := p_event ->> 'id';
  v_ext := nullif(lower(p_event ->> 'ext'), '');
  v_change := coalesce(nullif(p_event ->> 'change', ''), 'changed');
  v_name := nullif(btrim(p_event ->> 'name'), '');
  v_folder := nullif(btrim(p_event ->> 'folder_path'), '');
  v_link := nullif(btrim(p_event ->> 'link'), '');
  if v_lib !~ '^[A-Za-z0-9 _-]{1,64}$' or v_id is null or v_id !~ '^[A-Za-z0-9-]{1,64}$'
     or (v_ext is not null and v_ext !~ '^[a-z0-9]{1,12}$') or v_change not in ('created', 'changed', 'deleted', 'seen')
     or (v_name is not null and (length(v_name) > 255 or v_name ~ '[\x00-\x1f/\\]'))
     or (v_folder is not null and (length(v_folder) > 1024 or v_folder ~ '[\x00-\x1f]'))
     or (v_link is not null and (length(v_link) > 2048 or v_link !~ '^https://uflorida\.sharepoint\.com/' or v_link ~ '[\x00-\x20"<>]'))
     or (p_event ? 'folder' and lower(p_event ->> 'folder') not in ('true', 'false')) then
    raise exception 'Bad event.' using errcode = '22023';
  end if;
  begin
    v_mod := nullif(p_event ->> 'modified', '')::timestamptz;
  exception when others then
    raise exception 'Bad event.' using errcode = '22023';
  end;
  v_is_folder := coalesce((p_event ->> 'folder')::boolean, false);
  v_channel := sharepoint_channel_of(v_folder, v_name, v_is_folder);
  v_uid := sharepoint_uid_of(v_link);

  if v_change = 'seen' then
    -- the backfill (or a later re-run, which catches moves and folder renames): where the file is now and
    -- what it's called, without counting it as a change or changing its last change
    insert into sharepoint_files as f (library, item_id, ext, is_folder, modified_at, last_change, changes, name, folder_path, link, uid, channel)
    values (v_lib, v_id, v_ext, v_is_folder, v_mod, 'seen', 0, v_name, v_folder, v_link, v_uid, v_channel)
    on conflict (library, item_id) do update
      set ext = coalesce(excluded.ext, f.ext),
          modified_at = greatest(f.modified_at, excluded.modified_at),
          name = coalesce(excluded.name, f.name), folder_path = coalesce(excluded.folder_path, f.folder_path),
          link = coalesce(excluded.link, f.link), uid = coalesce(excluded.uid, f.uid),
          channel = coalesce(excluded.channel, f.channel);
  else
    insert into sharepoint_files as f (library, item_id, ext, is_folder, modified_at, last_change, name, folder_path, link, uid, channel)
    values (v_lib, v_id, v_ext, v_is_folder, v_mod, v_change, v_name, v_folder, v_link, v_uid, v_channel)
    on conflict (library, item_id) do update
      set ext = coalesce(excluded.ext, f.ext),
          is_folder = case when p_event ? 'folder' then excluded.is_folder else f.is_folder end,
          modified_at = coalesce(excluded.modified_at, f.modified_at), last_change = excluded.last_change,
          name = coalesce(excluded.name, f.name), folder_path = coalesce(excluded.folder_path, f.folder_path),
          link = coalesce(excluded.link, f.link), uid = coalesce(excluded.uid, f.uid),
          channel = coalesce(excluded.channel, f.channel),
          changes = f.changes + 1, seen_at = now();
  end if;
  perform sharepoint_note_channel(v_lib, v_channel);
end;
$$;
revoke execute on function public.sharepoint_record_one(jsonb) from public, anon, authenticated;

create or replace function public.sharepoint_sync_key_ok(p_key text)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select p_key is not null and length(p_key) between 32 and 200
     and exists (select 1 from sharepoint_sync_keys where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex'));
$$;
revoke execute on function public.sharepoint_sync_key_ok(text) from public, anon, authenticated;

-- One change (as in 087/088). Returns 'ok' or 'test ok'.
create or replace function public.sharepoint_sync_record(p_key text, p_event jsonb)
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not sharepoint_sync_key_ok(p_key) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_event) = 'object' and p_event ->> 'test' = 'true' then
    return 'test ok';
  end if;
  perform sharepoint_record_one(p_event);
  return 'ok';
end;
$$;
revoke execute on function public.sharepoint_sync_record(text, jsonb) from public;
grant execute on function public.sharepoint_sync_record(text, jsonb) to anon, authenticated;

-- Up to 500 changes at once. A change out of shape is skipped (the rest are kept); returns how many were recorded.
create or replace function public.sharepoint_sync_record_many(p_key text, p_events jsonb)
returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  e jsonb; v_ok integer := 0;
begin
  if not sharepoint_sync_key_ok(p_key) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_events) is distinct from 'array' or jsonb_array_length(p_events) > 500 then
    raise exception 'Bad event.' using errcode = '22023';
  end if;
  for e in select value from jsonb_array_elements(p_events) loop
    if jsonb_typeof(e) = 'object' and e ->> 'test' = 'true' then
      v_ok := v_ok + 1;
      continue;
    end if;
    begin
      perform sharepoint_record_one(e);
      v_ok := v_ok + 1;
    exception when sqlstate '22023' then
      null;
    end;
  end loop;
  return v_ok;
end;
$$;
revoke execute on function public.sharepoint_sync_record_many(text, jsonb) from public;
grant execute on function public.sharepoint_sync_record_many(text, jsonb) to anon, authenticated;

-- A site.admin maps a channel to a division and/or subsystem (the subsystem's division wins), or hides it.
create or replace function public.sharepoint_channel_set(p_library text, p_folder text, p_division uuid,
                                                          p_subsystem uuid, p_hidden boolean)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_div uuid := p_division;
begin
  if auth.uid() is null or not is_member() or not has_permission('site.admin') then
    raise exception 'Only a site admin can change where SharePoint channels go.' using errcode = '42501';
  end if;
  if not exists (select 1 from sharepoint_channels where library = p_library and folder = p_folder) then
    raise exception 'That channel hasn''t been seen yet.' using errcode = 'P0002';
  end if;
  if p_subsystem is not null then
    select division_id into v_div from org_subsystems where id = p_subsystem;
    if v_div is null then
      raise exception 'That subsystem doesn''t exist.' using errcode = 'P0002';
    end if;
  elsif v_div is not null and not exists (select 1 from org_divisions where id = v_div) then
    raise exception 'That division doesn''t exist.' using errcode = 'P0002';
  end if;
  update sharepoint_channels
     set division_id = v_div, subsystem_id = p_subsystem, hidden = coalesce(p_hidden, false), guessed = false,
         updated_at = now(),
         updated_by_name = coalesce((select full_name from profiles where id = auth.uid()), '')
   where library = p_library and folder = p_folder;
end;
$$;
revoke execute on function public.sharepoint_channel_set(text, text, uuid, uuid, boolean) from public, anon;
grant execute on function public.sharepoint_channel_set(text, text, uuid, uuid, boolean) to authenticated;

-- what's already in the index
update public.sharepoint_files
   set channel = public.sharepoint_channel_of(folder_path, name, is_folder),
       uid = public.sharepoint_uid_of(link)
 where channel is null or uid is null;
select public.sharepoint_note_channel(library, channel)
  from (select distinct library, channel from public.sharepoint_files where channel is not null) x;

select public.migration_done(89, '089_sharepoint_channels.sql');
