select public.migration_begin(80);
-- =============================================================================
-- 080: Files & links everywhere (plumbing consolidation, part 1)
--
--   one.solar keeps files and links in one place: the attachments table and its storage bucket (017), with one
--   rule for who may see and change them (attachment_access) and one piece of screen (orders/js/attachments.js).
--   Requests, sponsor cards, Finances rows and purchases, and Workbench items (069) use it.
--
--   Now Inventory parts and Events use it too:
--     * part  (an Inventory part): seen by anyone who can open Inventory; changed by people who manage Inventory.
--     * event (an Events event):   seen by people who can see the event; changed by people who run it.
--   Storage needs nothing new: its rules already ask attachment_owner / attachment_kind / attachment_access (069).
-- =============================================================================

alter table public.attachments add column if not exists inventory_item_id uuid references public.inventory_items(id) on delete cascade;
alter table public.attachments add column if not exists ev_event_id uuid references public.ev_events(id) on delete cascade;
create index if not exists attachments_inventory_item_idx on public.attachments (inventory_item_id) where inventory_item_id is not null;
create index if not exists attachments_ev_event_idx on public.attachments (ev_event_id) where ev_event_id is not null;

alter table public.attachments drop constraint if exists attachments_one_owner;
alter table public.attachments add constraint attachments_one_owner
  check (num_nonnulls(sponsor_card_id, request_id, finance_row_id, finance_purchase_id, pm_item_id, inventory_item_id, ev_event_id) = 1);

create or replace function public.attachment_owner(a attachments)
returns uuid language sql immutable as $$
  select coalesce(a.sponsor_card_id, a.request_id, a.finance_row_id, a.finance_purchase_id, a.pm_item_id, a.inventory_item_id, a.ev_event_id);
$$;

create or replace function public.attachment_kind(a attachments)
returns text language sql immutable as $$
  select case when a.sponsor_card_id is not null then 'sponsor' when a.request_id is not null then 'request'
              when a.finance_purchase_id is not null then 'purchase' when a.pm_item_id is not null then 'item'
              when a.inventory_item_id is not null then 'part' when a.ev_event_id is not null then 'event' else 'finance' end;
$$;

/** Same as 069, plus Inventory parts and Events. */
create or replace function public.attachment_access(p_kind text, p_owner uuid, p_edit boolean)
returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_item pm_items;
begin
  if auth.uid() is null or not is_member() then return false; end if;
  if p_kind = 'sponsor' then
    return has_permission('sponsors.edit') or (not p_edit and has_permission('sponsors.view'));
  elsif p_kind = 'request' then
    return not p_edit
      or has_permission('request.review') or has_permission('request.order')
      or exists (select 1 from requests where id = p_owner and created_by = auth.uid());
  elsif p_kind in ('finance', 'purchase') then
    return has_permission('finances.edit') or (not p_edit and has_permission('finances.view'));
  elsif p_kind = 'item' then
    select * into v_item from pm_items where id = p_owner;
    if v_item.id is null or not (v_item.project_id = any(pm_visible())) then return false; end if;
    return not p_edit or (v_item.archived_at is null and pmx_may_edit(v_item));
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

/** Same as 069, plus 'part' and 'event'. */
create or replace function public.add_attachment(p_kind text, p_owner uuid, p_path text, p_url text, p_file_name text, p_size bigint, p_mime text, p_label text)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_project uuid;
begin
  if p_kind not in ('sponsor', 'request', 'finance', 'purchase', 'item', 'part', 'event') then raise exception 'Unknown kind of attachment.'; end if;
  if not attachment_access(p_kind, p_owner, true) then
    raise exception 'You can''t add files here.';
  end if;
  if p_path is not null and p_path not like p_kind || '/' || p_owner || '/%' then
    raise exception 'That file was uploaded to the wrong place.';
  end if;
  if p_url is not null and p_url !~ '^https?://\S+$' then
    raise exception 'Links must start with https://';
  end if;
  insert into attachments (sponsor_card_id, request_id, finance_row_id, finance_purchase_id, pm_item_id, inventory_item_id, ev_event_id,
                           path, url, file_name, size, mime, label, uploaded_by, uploaded_by_name)
  values (
    case when p_kind = 'sponsor' then p_owner end,
    case when p_kind = 'request' then p_owner end,
    case when p_kind = 'finance' then p_owner end,
    case when p_kind = 'purchase' then p_owner end,
    case when p_kind = 'item' then p_owner end,
    case when p_kind = 'part' then p_owner end,
    case when p_kind = 'event' then p_owner end,
    p_path, nullif(trim(coalesce(p_url, '')), ''), left(coalesce(p_file_name, ''), 200), p_size, left(coalesce(p_mime, ''), 100),
    left(trim(coalesce(p_label, '')), 120), auth.uid(), coalesce(my_display_name(), ''))
  returning id into v_id;
  if p_kind = 'sponsor' then
    perform log_sponsor_activity(p_owner, 'file', format('Added %s "%s".', case when p_url is null then 'the file' else 'the link' end,
      coalesce(nullif(trim(p_label), ''), nullif(p_file_name, ''), p_url)));
  elsif p_kind = 'item' then
    select project_id into v_project from pm_items where id = p_owner;
    perform pmx_log(v_project, p_owner, 'file', format('Added %s "%s"', case when p_url is null then 'the file' else 'the link' end,
      left(coalesce(nullif(trim(p_label), ''), nullif(p_file_name, ''), p_url), 120)), '{}');
  end if;
  return v_id;
end;
$$;

revoke execute on function public.add_attachment(text, uuid, text, text, text, bigint, text, text) from public, anon;
grant execute on function public.add_attachment(text, uuid, text, text, text, bigint, text, text) to authenticated;

select public.migration_done(80, '080_files_everywhere.sql');
