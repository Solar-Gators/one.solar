select public.migration_begin(90);

-- =============================================================================
-- 090: files in a deleted folder leave the SharePoint index
-- =============================================================================
--
--   * Deleting a folder in SharePoint sends one "deleted" change, for the folder only; its files never send
--     their own. So:
--       - when that folder is in the index (we know its path), its files are marked "gone" right away;
--       - every weekly re-scan stamps each file it finds (scanned_at), and then sharepoint_sync_sweep() marks the
--         files in the scanned channels that it did NOT find as "gone".
--   * "gone" means "no longer in SharePoint as far as we know". A file that turns up again (a re-scan sees it,
--     or it changes) comes back. A sweep that would remove more than half of a channel's files skips that
--     channel (a broken scan must not empty a channel).
-- =============================================================================

alter table public.sharepoint_files add column if not exists scanned_at timestamptz;

/** Records one change (no key check: only the key-checked functions call it). As in 089, plus scanned_at,
 *  "gone" files coming back, and a deleted folder taking its files with it. */
create or replace function public.sharepoint_record_one(p_event jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_lib text; v_id text; v_ext text; v_change text; v_mod timestamptz;
  v_name text; v_folder text; v_link text; v_is_folder boolean; v_channel text; v_uid uuid;
  v_row sharepoint_files;
  v_prefix text;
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
    -- a re-scan found it: where it is now and what it's called, without counting it as a change; a "gone" file
    -- is back (a real "deleted" stays: the re-scan may have listed it just before it was deleted)
    insert into sharepoint_files as f (library, item_id, ext, is_folder, modified_at, last_change, changes, name, folder_path, link, uid, channel, scanned_at)
    values (v_lib, v_id, v_ext, v_is_folder, v_mod, 'seen', 0, v_name, v_folder, v_link, v_uid, v_channel, now())
    on conflict (library, item_id) do update
      set ext = coalesce(excluded.ext, f.ext),
          modified_at = greatest(f.modified_at, excluded.modified_at),
          name = coalesce(excluded.name, f.name), folder_path = coalesce(excluded.folder_path, f.folder_path),
          link = coalesce(excluded.link, f.link), uid = coalesce(excluded.uid, f.uid),
          channel = coalesce(excluded.channel, f.channel),
          last_change = case when f.last_change = 'gone' then 'seen' else f.last_change end,
          scanned_at = now();
  else
    insert into sharepoint_files as f (library, item_id, ext, is_folder, modified_at, last_change, name, folder_path, link, uid, channel, scanned_at)
    values (v_lib, v_id, v_ext, v_is_folder, v_mod, v_change, v_name, v_folder, v_link, v_uid, v_channel,
            case when v_change = 'deleted' then null else now() end)
    on conflict (library, item_id) do update
      set ext = coalesce(excluded.ext, f.ext),
          is_folder = case when p_event ? 'folder' then excluded.is_folder else f.is_folder end,
          modified_at = coalesce(excluded.modified_at, f.modified_at), last_change = excluded.last_change,
          name = coalesce(excluded.name, f.name), folder_path = coalesce(excluded.folder_path, f.folder_path),
          link = coalesce(excluded.link, f.link), uid = coalesce(excluded.uid, f.uid),
          channel = coalesce(excluded.channel, f.channel),
          changes = f.changes + 1, seen_at = now(),
          scanned_at = case when excluded.last_change = 'deleted' then f.scanned_at else now() end
    returning * into v_row;

    -- a deleted folder takes its files (and folders) with it, when we know where it was
    if v_change = 'deleted' and v_row.is_folder and v_row.name is not null and v_row.folder_path is not null then
      v_prefix := rtrim(v_row.folder_path, '/') || '/' || v_row.name || '/';
      update sharepoint_files
         set last_change = 'gone', seen_at = now()
       where library = v_lib
         and last_change not in ('deleted', 'gone')
         and left(folder_path, length(v_prefix)) = v_prefix;
    end if;
  end if;
  perform sharepoint_note_channel(v_lib, v_channel);
end;
$$;
revoke execute on function public.sharepoint_record_one(jsonb) from public, anon, authenticated;

-- After a weekly re-scan: files in these channels that the scan did not find since p_before are "gone".
-- p_before must be within the last 3 days (the workflow sends "2 hours ago"). Returns how many were marked.
create or replace function public.sharepoint_sync_sweep(p_key text, p_library text, p_channels jsonb, p_before timestamptz)
returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_channel text; v_live integer; v_stale integer; v_n integer; v_total integer := 0;
begin
  if not sharepoint_sync_key_ok(p_key) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if p_library is null or p_library !~ '^[A-Za-z0-9 _-]{1,64}$'
     or jsonb_typeof(p_channels) is distinct from 'array' or jsonb_array_length(p_channels) not between 1 and 300
     or p_before is null or p_before > now() or p_before < now() - interval '3 days' then
    raise exception 'Bad sweep.' using errcode = '22023';
  end if;
  for v_channel in select distinct value from jsonb_array_elements_text(p_channels) loop
    continue when v_channel is null or length(v_channel) not between 1 and 255;
    select count(*), count(*) filter (where coalesce(scanned_at, '-infinity') < p_before)
      into v_live, v_stale
      from sharepoint_files
     where library = p_library and channel = v_channel and not is_folder and last_change not in ('deleted', 'gone');
    continue when v_stale = 0 or v_stale * 2 > v_live;  -- nothing to do, or a scan that missed most of it
    update sharepoint_files
       set last_change = 'gone', seen_at = now()
     where library = p_library and channel = v_channel and not is_folder and last_change not in ('deleted', 'gone')
       and coalesce(scanned_at, '-infinity') < p_before;
    get diagnostics v_n = row_count;
    v_total := v_total + v_n;
  end loop;
  return v_total;
end;
$$;
revoke execute on function public.sharepoint_sync_sweep(text, text, jsonb, timestamptz) from public;
grant execute on function public.sharepoint_sync_sweep(text, text, jsonb, timestamptz) to anon, authenticated;

-- files the import (and any later change) already saw count as scanned now, so the first sweep starts fair
update public.sharepoint_files set scanned_at = now() where scanned_at is null and last_change <> 'deleted';

select public.migration_done(90, '090_sharepoint_sweep.sql');
