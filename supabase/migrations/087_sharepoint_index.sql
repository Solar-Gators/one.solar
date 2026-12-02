select public.migration_begin(87);

-- =============================================================================
-- 087: a small index of the team's SharePoint files, filled by the SharePoint sync
-- =============================================================================
--
--   Power Automate watches the Solar Gators SharePoint and sends each file change to a private GitHub repo
--   (Solar-Gators/sharepoint-sync). Its workflow calls sharepoint_sync_record() below to note the change here.
--
--   Kept deliberately small:
--   * Only metadata that names nothing: the SharePoint item id, the library, the file extension, folder or
--     not, and when it changed. No file names, paths, people or contents.
--   * The only way in is sharepoint_sync_record(), and only with the sync key. The key itself is never stored:
--     sharepoint_sync_keys keeps its SHA-256, which an admin sets once in the SQL editor. Nobody can read that
--     table through the API (row level security with no policies).
--   * Reading the index needs site.admin for now.
-- =============================================================================

create table if not exists public.sharepoint_sync_keys (
  id       smallint primary key default 1 check (id = 1),
  key_hash text not null check (key_hash ~ '^[0-9a-f]{64}$'),
  set_at   timestamptz not null default now()
);
alter table public.sharepoint_sync_keys enable row level security;
revoke all on public.sharepoint_sync_keys from public, anon, authenticated;

create table if not exists public.sharepoint_files (
  library     text not null,
  item_id     text not null,
  ext         text,
  is_folder   boolean not null default false,
  modified_at timestamptz,
  last_change text not null default 'changed',
  changes     integer not null default 1,
  seen_at     timestamptz not null default now(),
  primary key (library, item_id)
);
alter table public.sharepoint_files enable row level security;
revoke all on public.sharepoint_files from public, anon, authenticated;
grant select on public.sharepoint_files to authenticated;
drop policy if exists sharepoint_files_read on public.sharepoint_files;
create policy sharepoint_files_read on public.sharepoint_files
  for select to authenticated using (public.has_permission('site.admin'));

-- p_event: {"library": "Documents", "id": "123", "ext": "pdf", "folder": false, "modified": "2026-12-02T15:04:00Z",
--           "change": "changed"}.  {"test": true} only checks the key and writes nothing.
-- Returns 'ok' or 'test ok'. A wrong key, or anything out of shape, is the same short error, so the caller's
-- logs never need to show the event.
create or replace function public.sharepoint_sync_record(p_key text, p_event jsonb)
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_lib text; v_id text; v_ext text; v_change text; v_mod timestamptz;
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
  if v_lib !~ '^[A-Za-z0-9 _-]{1,64}$' or v_id is null or v_id !~ '^[A-Za-z0-9-]{1,64}$'
     or (v_ext is not null and v_ext !~ '^[a-z0-9]{1,12}$') or v_change not in ('created', 'changed', 'deleted') then
    raise exception 'Bad event.' using errcode = '22023';
  end if;
  begin
    v_mod := nullif(p_event ->> 'modified', '')::timestamptz;
  exception when others then
    raise exception 'Bad event.' using errcode = '22023';
  end;

  insert into sharepoint_files as f (library, item_id, ext, is_folder, modified_at, last_change)
  values (v_lib, v_id, v_ext, coalesce((p_event ->> 'folder')::boolean, false), v_mod, v_change)
  on conflict (library, item_id) do update
    set ext = excluded.ext, is_folder = excluded.is_folder,
        modified_at = coalesce(excluded.modified_at, f.modified_at), last_change = excluded.last_change,
        changes = f.changes + 1, seen_at = now();
  return 'ok';
end;
$$;

revoke execute on function public.sharepoint_sync_record(text, jsonb) from public;
grant execute on function public.sharepoint_sync_record(text, jsonb) to anon, authenticated;

select public.migration_done(87, '087_sharepoint_index.sql');
