-- 134: Finances changes several purchases at once (mark them sent, one category, who they're for, one receipt for all).
-- Each function runs the ones that change a single purchase, so every check on who may do what stays there. All of them
-- change or none does. Nothing that is already saved changes.
select public.migration_begin(134);

-- ---- 1. Several purchases in one go ---------------------------------------------------------------------
-- p_changes: [{ id | request_id, fields, expected }] as save_purchase_checked takes them, or for a request whose budgets
-- follow its Budget line (079) [{ request_id, line, was }]. Returns [{ id, updated_at }] in the same order.
create or replace function public.save_purchases(p_changes jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_c    jsonb;
  v_id   uuid;
  v_req  uuid;
  v_name text;
  v_was  text;
  v_out  jsonb := '[]';
begin
  if not (has_permission('finances.edit') or has_permission('request.order')) then
    raise exception 'Your role does not allow this action (finances.edit).';
  end if;
  if jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes) = 0 then raise exception 'Pick at least one purchase.'; end if;
  if jsonb_array_length(p_changes) > 200 then raise exception 'Change at most 200 purchases at once.'; end if;
  -- always in the same order, so two people doing this at once wait for each other instead of getting stuck
  perform 1 from finance_purchases where id in (select nullif(c ->> 'id', '')::uuid from jsonb_array_elements(p_changes) c) order by id for update;

  for v_c in select value from jsonb_array_elements(p_changes) loop
    v_id := nullif(v_c ->> 'id', '')::uuid;
    v_req := nullif(v_c ->> 'request_id', '')::uuid;
    if v_id is null and v_req is null then raise exception 'Pick at least one purchase.'; end if;   -- never a new, empty one
    begin
      if v_c ? 'line' then
        select coalesce(data ->> 'budget_line', '') into v_was from requests where id = v_req for update;
        if v_c ? 'was' and lower(v_was) is distinct from lower(trim(coalesce(v_c ->> 'was', ''))) then
          raise exception using errcode = 'OS409', message = 'Someone else changed its category after you opened it. Reload to see their change, then make yours again.';
        end if;
        perform set_request_budget_line(v_req, v_c ->> 'line', '');
        v_out := v_out || jsonb_build_object('id', null, 'updated_at', null);
      else
        if v_id is null and exists (select 1 from finance_purchases where request_id = v_req) then
          raise exception using errcode = 'OS409', message = 'Someone else changed it after you opened it. Reload to see their change, then make yours again.';
        end if;
        v_out := v_out || save_purchase_checked(v_id, coalesce(v_c -> 'fields', '{}') || case when v_id is null then jsonb_build_object('request_id', v_req) else '{}' end,
          nullif(v_c ->> 'expected', '')::timestamptz);
      end if;
    exception when others then
      -- say which one it was; the ones before it are taken back too
      select coalesce(r.request_number, nullif(p.description, '')) into v_name
        from (select 1) one left join finance_purchases p on p.id = v_id left join requests r on r.id = coalesce(p.request_id, v_req);
      raise exception using errcode = sqlstate, message = case when v_name is null then sqlerrm else v_name || ': ' || sqlerrm end;
    end;
  end loop;
  return v_out;
end;
$$;

-- ---- 2. One receipt for several purchases ----------------------------------------------------------------
-- The file is uploaded once, to the first one's folder (add_attachment checks that); the others list the same file. It's
-- deleted when the last of them takes it off (delete_attachment). p_owners: [{ kind: 'purchase' | 'request', id }].
create or replace function public.add_receipt_to_several(p_owners jsonb, p_path text, p_file_name text, p_size bigint, p_mime text)
returns uuid[]
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_o   jsonb;
  v_id  uuid;
  v_ids uuid[] := '{}';
begin
  if jsonb_typeof(p_owners) is distinct from 'array' or jsonb_array_length(p_owners) not between 1 and 200 then raise exception 'Pick the purchases it is for.'; end if;
  if nullif(p_path, '') is null then raise exception 'Pick a file.'; end if;
  for v_o in select value from jsonb_array_elements(p_owners) loop
    if v_o ->> 'kind' is null or v_o ->> 'kind' not in ('purchase', 'request') then raise exception 'Unknown kind of attachment.'; end if;
    if v_ids = '{}' then
      v_id := add_attachment(v_o ->> 'kind', (v_o ->> 'id')::uuid, p_path, null, p_file_name, p_size, p_mime, '');
    else
      if not attachment_access(v_o ->> 'kind', (v_o ->> 'id')::uuid, true) then raise exception 'You can''t add files here.'; end if;
      insert into attachments (request_id, finance_purchase_id, path, file_name, size, mime, label, uploaded_by, uploaded_by_name)
      select case when v_o ->> 'kind' = 'request' then (v_o ->> 'id')::uuid end, case when v_o ->> 'kind' = 'purchase' then (v_o ->> 'id')::uuid end,
             path, file_name, size, mime, label, uploaded_by, uploaded_by_name from attachments where id = v_ids[1]
      returning id into v_id;
    end if;
    v_ids := v_ids || v_id;
  end loop;
  return v_ids;
end;
$$;

-- Takes them off again together. Returns the file's path when nothing lists it any more, so the page can delete the file.
create or replace function public.take_off_receipts(p_ids uuid[])
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id   uuid;
  v_path text;
begin
  foreach v_id in array coalesce(p_ids, '{}') loop
    if exists (select 1 from attachments where id = v_id and request_id is null and finance_purchase_id is null) then raise exception 'You can''t remove this file.'; end if;
    v_path := coalesce(delete_attachment(v_id), v_path);
  end loop;
  return v_path;
end;
$$;

revoke execute on function public.save_purchases(jsonb), public.add_receipt_to_several(jsonb, text, text, bigint, text), public.take_off_receipts(uuid[]) from public, anon;
grant execute on function public.save_purchases(jsonb), public.add_receipt_to_several(jsonb, text, text, bigint, text), public.take_off_receipts(uuid[]) to authenticated;

select public.migration_done(134, '134_several_purchases.sql');
