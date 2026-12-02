select public.migration_begin(88);

-- =============================================================================
-- 088: the SharePoint index also keeps each file's name, folder and link
-- =============================================================================
--
--   UF said yes to keeping SharePoint file names in one.solar (2026-12-02), so the index from 087 now also
--   stores the file name, the folder it is in, and its SharePoint link. Still no file contents and no people.
--   sharepoint_sync_record() takes "name", "folder_path" and "link" too (all optional); everything from 087
--   still applies (the sync key, strict checks, one short error). A "deleted" change keeps the row and marks it.
--   The link must point at the UF SharePoint, so nothing else can be planted there.
-- =============================================================================

alter table public.sharepoint_files
  add column if not exists name text,
  add column if not exists folder_path text,
  add column if not exists link text;

create or replace function public.sharepoint_sync_record(p_key text, p_event jsonb)
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_lib text; v_id text; v_ext text; v_change text; v_mod timestamptz;
  v_name text; v_folder text; v_link text;
begin
  if p_key is null or length(p_key) < 32 or length(p_key) > 200
     or not exists (select 1 from sharepoint_sync_keys
                     where key_hash = encode(sha256(convert_to(p_key, 'UTF8')), 'hex')) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_event) is distinct from 'object' then
    raise exception 'Bad event.' using errcode = '22023';
  end if;
  if p_event ->> 'test' = 'true' then
    return 'test ok';
  end if;

  v_lib := coalesce(nullif(p_event ->> 'library', ''), 'Documents');
  v_id := p_event ->> 'id';
  v_ext := nullif(lower(p_event ->> 'ext'), '');
  v_change := coalesce(nullif(p_event ->> 'change', ''), 'changed');
  v_name := nullif(btrim(p_event ->> 'name'), '');
  v_folder := nullif(btrim(p_event ->> 'folder_path'), '');
  v_link := nullif(btrim(p_event ->> 'link'), '');
  if v_lib !~ '^[A-Za-z0-9 _-]{1,64}$' or v_id is null or v_id !~ '^[A-Za-z0-9-]{1,64}$'
     or (v_ext is not null and v_ext !~ '^[a-z0-9]{1,12}$') or v_change not in ('created', 'changed', 'deleted')
     or (v_name is not null and (length(v_name) > 255 or v_name ~ '[\x00-\x1f/\\]'))
     or (v_folder is not null and (length(v_folder) > 1024 or v_folder ~ '[\x00-\x1f]'))
     or (v_link is not null and (length(v_link) > 2048 or v_link !~ '^https://uflorida\.sharepoint\.com/' or v_link ~ '[\x00-\x20"<>]')) then
    raise exception 'Bad event.' using errcode = '22023';
  end if;
  begin
    v_mod := nullif(p_event ->> 'modified', '')::timestamptz;
  exception when others then
    raise exception 'Bad event.' using errcode = '22023';
  end;

  insert into sharepoint_files as f (library, item_id, ext, is_folder, modified_at, last_change, name, folder_path, link)
  values (v_lib, v_id, v_ext, coalesce((p_event ->> 'folder')::boolean, false), v_mod, v_change, v_name, v_folder, v_link)
  on conflict (library, item_id) do update
    set ext = coalesce(excluded.ext, f.ext),
        is_folder = case when p_event ? 'folder' then excluded.is_folder else f.is_folder end,
        modified_at = coalesce(excluded.modified_at, f.modified_at), last_change = excluded.last_change,
        name = coalesce(excluded.name, f.name), folder_path = coalesce(excluded.folder_path, f.folder_path),
        link = coalesce(excluded.link, f.link),
        changes = f.changes + 1, seen_at = now();
  return 'ok';
end;
$$;

revoke execute on function public.sharepoint_sync_record(text, jsonb) from public;
grant execute on function public.sharepoint_sync_record(text, jsonb) to anon, authenticated;

select public.migration_done(88, '088_sharepoint_names.sql');
