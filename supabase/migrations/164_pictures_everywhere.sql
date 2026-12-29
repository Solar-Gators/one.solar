select public.migration_begin(164);
-- =============================================================================
-- 164: Pictures in the other apps' texts, and a Build request asks for its picture in the description
--
--   1. Every formatted text in Orders, Sponsors, Finances, Events and Inventory, the notes for a role and the Help page
--      takes pictures, with the same mark in the text as Workbench's (161): ![what it shows](picture:<its id> 320x213)
--
--      Each place a picture is used is a line in os_text_pictures: the picture, what kind of text, and whose. The file is
--      in the same private storage as every attachment; receipts, "Files & links" and their counts never look here.
--      Workbench's pictures stay where 161 keeps them (attachments). Nothing moves.
--
--      Who can open one is asked at that moment (os_picture_open): the picture has to be in that text now, and the person
--      has to be someone who can read that text.
--        request        whoever can see the request
--        request_leads  a field Admin shows to leads only: leads, and whoever made the request
--        sponsor        Sponsors' readers (the card's texts and its notes)      season    Finances' readers
--        event, poll, schedule   whoever can see it                             part      whoever can see Inventory
--        role           its writer, whoever has that role, Admins               help      everyone signed in
--        mine           a picture in a text that isn't saved yet: only whoever added it
--
--      A new picture always starts as "mine". Saving a text gives its new pictures a line for that text, if the person
--      saving can open them (os_keep_pictures); so the mark of someone else's picture gives nobody anything. A picture whose
--      text was never saved is cleared after 30 days, when the person who added it adds another (os_unused_pictures).
--
--   2. The "Pictures" question of a request form becomes one choice on its description: a picture is required, optional or
--      not asked. pm_create_item refuses a request without a required one. Requests already sent keep their pictures,
--      captions and order: those are attachments under the old question, which stays (only it isn't asked any more).
-- =============================================================================

create table public.os_text_pictures (
  picture          uuid not null,
  kind             text not null check (kind in ('mine', 'request', 'request_leads', 'sponsor', 'season', 'event', 'poll', 'schedule', 'part', 'role', 'help')),
  ref              text not null,          -- the record's id; a season's name; '' for the Help page; for "mine" the person
  path             text not null check (path <> ''),
  file_name        text not null default '',
  size             bigint,
  mime             text not null default '',
  uploaded_by      uuid references public.profiles(id) on delete set null,
  uploaded_by_name text not null default '',
  created_at       timestamptz not null default now(),
  primary key (picture, kind, ref)
);
create index os_text_pictures_path_idx on public.os_text_pictures (path);
create index os_text_pictures_by_idx on public.os_text_pictures (uploaded_by, created_at);
alter table public.os_text_pictures enable row level security;
revoke all on public.os_text_pictures from anon, authenticated;   -- only through the functions below

-- ---- which texts, and who reads them --------------------------------------------------------------------------------
/** A request's own texts, without the fields in p_leave_out (keys as in Admin, Request page: "request:justification"). */
create or replace function public.os_request_text(r requests, p_leave_out jsonb)
returns text language sql immutable set search_path = public, pg_temp
as $$
  select concat_ws(' ', case when not coalesce(p_leave_out ? 'request:justification', false) then r.justification end,
    (select string_agg(value, ' ') from jsonb_each_text(case when jsonb_typeof(r.data) = 'object' then r.data else '{}' end) where not coalesce(p_leave_out ? ('request:' || key), false)));
$$;
create or replace function public.os_leads_only()
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select value -> 'leadOnly' from app_settings where key = 'layout' and jsonb_typeof(value -> 'leadOnly') = 'array'), '[]') $$;

/** Is this picture in that text now? A request's fields for leads only count for 'request_leads', not for 'request'. */
create or replace function public.os_picture_in(p_kind text, p_ref text, p_picture uuid)
returns boolean language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_id   uuid := case when p_kind not in ('season', 'role', 'help', 'mine') then p_ref::uuid end;
  v_mark text := '(picture:' || p_picture;
begin
  if p_kind in ('request', 'part', 'event') and exists (select 1 from os_comments where kind = p_kind and ref_id = v_id and strpos(body, v_mark) > 0) then return true; end if;
  return case p_kind
    when 'request' then exists (select 1 from requests r where r.id = v_id and strpos(os_request_text(r, os_leads_only()), v_mark) > 0)
    when 'request_leads' then exists (select 1 from requests r where r.id = v_id and strpos(os_request_text(r, '[]'), v_mark) > 0)
    when 'event' then exists (select 1 from ev_events where id = v_id and strpos(concat_ws(' ', notes, lesson), v_mark) > 0)
    when 'poll' then exists (select 1 from ev_polls where id = v_id and strpos(notes, v_mark) > 0)
    when 'schedule' then exists (select 1 from ev_schedules where id = v_id and strpos(notes, v_mark) > 0)
    when 'sponsor' then exists (select 1 from sponsor_cards where id = v_id and strpos(concat_ws(' ', description, playbook), v_mark) > 0)
      or exists (select 1 from sponsor_activity where card_id = v_id and strpos(body, v_mark) > 0)
    when 'season' then exists (select 1 from finance_seasons where season = p_ref and strpos(notes, v_mark) > 0)
    when 'role' then exists (select 1 from role_notes where id = p_ref::bigint and strpos(concat_ws(' ', unfinished, yearly, contacts, differently), v_mark) > 0)
    when 'help' then exists (select 1 from app_settings where key = 'appearance' and strpos(value ->> 'helpText', v_mark) > 0)
    else false end;
end;
$$;

/** Can the person asking open this picture, there? */
create or replace function public.os_picture_open(p_kind text, p_ref text, p_picture uuid)
returns boolean language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  me   uuid := auth.uid();
  v_id uuid := case when p_kind not in ('season', 'role', 'help', 'mine') then p_ref::uuid end;
begin
  if me is null then return false; end if;
  if p_kind = 'mine' then return attachment_access('mine', p_ref::uuid, false); end if;
  if not (case p_kind
    when 'request' then request_visible(v_id)
    when 'request_leads' then request_visible(v_id) and (has_permission('request.review') or has_permission('request.order') or exists (select 1 from requests where id = v_id and created_by = me))
    when 'event' then ev_sees(v_id)
    when 'poll' then ev_sees_poll(v_id)
    when 'schedule' then ev_sees_schedule(v_id)
    when 'part' then inv_can_view()
    when 'sponsor' then attachment_access('sponsor', v_id, false)
    when 'season' then is_member() and (has_permission('finances.view') or has_permission('finances.edit'))
    when 'role' then (is_member() or sgaa_is_alum()) and exists (select 1 from role_notes n where n.id = p_ref::bigint and (n.author_id = me or role_notes_reader()
      or exists (select 1 from role_note_positions() h where h.role = n.role and h.sub is not distinct from n.sub)))   -- as in role_notes_of
    when 'help' then true
    else false end) then return false; end if;
  return os_picture_in(p_kind, p_ref, p_picture)
    -- a leads-only field that everyone was shown later, or the other way round: leads see both
    or (p_kind = 'request' and os_picture_open('request_leads', p_ref, p_picture));
end;
$$;

/** For the storage rules below: is this the file of a picture the person asking can open? */
create or replace function public.os_picture_file_open(p_path text)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select exists (select 1 from os_text_pictures where path = p_path and os_picture_open(kind, ref, picture)) $$;

/** Where these pictures' files are, for those the person asking can open; also one from Workbench, copied into a text that isn't saved yet. */
create or replace function public.os_picture_paths(p_pictures uuid[])
returns table (picture uuid, path text) language sql stable security definer set search_path = public, pg_temp
as $$
  select distinct on (x.picture) x.picture, x.path from (
    select t.picture, t.path, 1 as n from os_text_pictures t where t.picture = any(p_pictures[1:200]) and os_picture_open(t.kind, t.ref, t.picture)
    union all
    select a.picture, a.path, 2 from attachments a where a.picture = any(p_pictures[1:200]) and attachment_access(attachment_kind(a), attachment_owner(a), false)) x
  order by x.picture, x.n;
$$;

-- 161's, with a picture that waits for its text
create or replace function public.attachment_access(p_kind text, p_owner uuid, p_edit boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
as $$
declare v_item pm_items;
begin
  -- 164: a picture in a text that isn't saved yet. A former member can still finish the notes of their last role.
  if p_kind = 'mine' then return coalesce(p_owner = auth.uid(), false) and (is_member() or sgaa_is_alum()); end if;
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
  elsif p_kind = 'picture' then   -- 161: a picture in an item's text: whoever may comment may add one
    select * into v_item from pm_items where id = p_owner;
    if v_item.id is null or not (v_item.project_id = any(pm_visible())) then return false; end if;
    return not p_edit or (v_item.archived_at is null and (pmx_may_edit(v_item) or 'comment' = any(pmx_caps_for(v_item.project_id, auth.uid()))));
  elsif p_kind = 'space' then   -- 161: a picture in a Space's own text, or in an item that isn't made yet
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

create or replace function public.attachment_listed(p_path text)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select exists (select 1 from attachments where path = p_path) or exists (select 1 from os_text_pictures where path = p_path) $$;

-- 161's rule, and a picture in one of these texts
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
        or public.os_picture_file_open(name)
        or (split_part(name, '/', 2) ~ '^[0-9a-f-]{36}$'
            and not public.attachment_listed(name)
            and public.attachment_access(split_part(name, '/', 1), split_part(name, '/', 2)::uuid, true))))
  $p$;
end
$storage$;

-- ---- adding one -----------------------------------------------------------------------------------------------------
/** Lists an uploaded picture as mine, until the text it's in is saved. p_picture is the id its mark uses; sent twice, it's still one. */
create or replace function public.os_add_picture(p_picture uuid, p_path text, p_file_name text, p_size bigint, p_mime text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  me      uuid := auth.uid();
  v_mime  text := p_mime;
  v_found int;
begin
  if not attachment_access('mine', me, true) then raise exception 'You can''t add pictures here.' using errcode = '42501'; end if;
  if p_picture is null or coalesce(p_path, '') not like 'mine/' || me || '/' || p_picture || '.%' then raise exception 'That picture was uploaded to the wrong place.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('picture:' || me, 0));
  if exists (select 1 from os_text_pictures where picture = p_picture and path = p_path) then return; end if;   -- there already, or its text is saved
  if exists (select 1 from os_text_pictures where picture = p_picture) or exists (select 1 from attachments where picture = p_picture) then raise exception 'That picture is already there.'; end if;
  -- what storage says it is, not what the page says
  if to_regclass('storage.objects') is not null then
    execute $q$select count(*), max(to_jsonb(o) -> 'metadata' ->> 'mimetype') from storage.objects o where o.bucket_id = 'attachments' and o.name = $1$q$ into v_found, v_mime using p_path;
    if v_found = 0 then raise exception 'The picture didn''t arrive. Try again.'; end if;
  end if;
  if coalesce(v_mime, '') not in ('image/png', 'image/jpeg', 'image/gif', 'image/webp') then raise exception 'That isn''t a picture this can show (PNG, JPEG, GIF or WebP).'; end if;
  if (select count(*) from os_text_pictures where kind = 'mine' and ref = me::text) >= 200 then
    raise exception 'You have 200 pictures in texts that aren''t saved yet. Save some of those first.';
  end if;
  insert into os_text_pictures (picture, kind, ref, path, file_name, size, mime, uploaded_by, uploaded_by_name)
  values (p_picture, 'mine', me, p_path, left(coalesce(p_file_name, ''), 200), p_size, v_mime, me, coalesce(my_display_name(), ''));
end;
$$;

/**
 * A text was saved. Each picture that is new in it gets a line for that text, if the person saving can open it. The file itself is
 * shared, not copied. One that was waiting with them belongs to the text from here on.
 */
create or replace function public.os_keep_pictures(p_new text, p_old text, p_kind text, p_ref text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_had uuid[] := pmx_pictures_in(p_old);
  v_pic uuid;
  t     os_text_pictures;
  a     attachments;
begin
  foreach v_pic in array pmx_pictures_in(p_new) loop
    if v_pic = any(v_had) or exists (select 1 from os_text_pictures where picture = v_pic and ref = p_ref and (kind = p_kind or (kind = 'request' and p_kind = 'request_leads'))) then continue; end if;
    select * into t from os_text_pictures x where x.picture = v_pic and os_picture_open(x.kind, x.ref, x.picture) order by x.kind = 'mine' desc, x.created_at limit 1;
    if t.picture is null then
      select * into a from attachments x where x.picture = v_pic and attachment_access(attachment_kind(x), attachment_owner(x), false) order by x.created_at limit 1;
      if a.id is null then continue; end if;
      insert into os_text_pictures (picture, kind, ref, path, file_name, size, mime, uploaded_by, uploaded_by_name)
      values (v_pic, p_kind, p_ref, a.path, a.file_name, a.size, a.mime, a.uploaded_by, a.uploaded_by_name) on conflict do nothing;
      continue;
    end if;
    insert into os_text_pictures (picture, kind, ref, path, file_name, size, mime, uploaded_by, uploaded_by_name)
    values (v_pic, p_kind, p_ref, t.path, t.file_name, t.size, t.mime, t.uploaded_by, t.uploaded_by_name) on conflict do nothing;
    if t.kind = 'mine' then delete from os_text_pictures where picture = v_pic and kind = 'mine' and ref = t.ref; end if;
  end loop;
end;
$$;

create or replace function public.os_texts_saved()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  n    jsonb := to_jsonb(new);
  o    jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}' end;
  v_of text[] := string_to_array(tg_argv[1], ',');   -- the columns with texts
begin
  perform os_keep_pictures((select string_agg(n ->> c, ' ') from unnest(v_of) c), (select string_agg(o ->> c, ' ') from unnest(v_of) c),
    case tg_argv[0] when 'comment' then n ->> 'kind' else tg_argv[0] end, n ->> tg_argv[2]);
  return null;
end;
$$;
create or replace function public.os_request_saved()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_leads jsonb := os_leads_only();
  v_open  text := os_request_text(new, v_leads);
  v_was   text := case when tg_op = 'UPDATE' then os_request_text(old, v_leads) end;
begin
  perform os_keep_pictures(v_open, v_was, 'request', new.id::text);
  if v_leads <> '[]' then perform os_keep_pictures(os_request_text(new, '[]'), case when tg_op = 'UPDATE' then os_request_text(old, '[]') end, 'request_leads', new.id::text); end if;
  return null;
end;
$$;
/** The Help page's text; and a leads-only field that everyone is shown from now on shows its pictures to everyone too. */
create or replace function public.os_settings_saved()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_was jsonb := case when tg_op = 'UPDATE' then old.value else '{}' end;
begin
  if new.key = 'appearance' then
    perform os_keep_pictures(new.value ->> 'helpText', v_was ->> 'helpText', 'help', '');
  elsif new.value -> 'leadOnly' is distinct from v_was -> 'leadOnly' then
    insert into os_text_pictures (picture, kind, ref, path, file_name, size, mime, uploaded_by, uploaded_by_name)
    select t.picture, 'request', t.ref, t.path, t.file_name, t.size, t.mime, t.uploaded_by, t.uploaded_by_name
    from os_text_pictures t join requests r on r.id = t.ref::uuid
    where t.kind = 'request_leads' and strpos(os_request_text(r, coalesce(new.value -> 'leadOnly', '[]')), '(picture:' || t.picture) > 0
      and strpos(os_request_text(r, coalesce(v_was -> 'leadOnly', '[]')), '(picture:' || t.picture) = 0
    on conflict do nothing;
  end if;
  return null;
end;
$$;

create trigger requests_pictures after insert or update of justification, data on public.requests for each row
  when (strpos(new.justification, '(picture:') > 0 or strpos(new.data::text, '(picture:') > 0) execute function public.os_request_saved();
create trigger os_comments_pictures after insert on public.os_comments for each row
  when (strpos(new.body, '(picture:') > 0) execute function public.os_texts_saved('comment', 'body', 'ref_id');
create trigger sponsor_cards_pictures after insert or update of description, playbook on public.sponsor_cards for each row
  when (strpos(new.description, '(picture:') > 0 or strpos(new.playbook, '(picture:') > 0) execute function public.os_texts_saved('sponsor', 'description,playbook', 'id');
create trigger sponsor_activity_pictures after insert or update of body on public.sponsor_activity for each row
  when (strpos(new.body, '(picture:') > 0) execute function public.os_texts_saved('sponsor', 'body', 'card_id');
create trigger finance_seasons_pictures after insert or update of notes on public.finance_seasons for each row
  when (strpos(new.notes, '(picture:') > 0) execute function public.os_texts_saved('season', 'notes', 'season');
create trigger ev_events_pictures after insert or update of notes, lesson on public.ev_events for each row
  when (strpos(new.notes, '(picture:') > 0 or strpos(new.lesson, '(picture:') > 0) execute function public.os_texts_saved('event', 'notes,lesson', 'id');
create trigger ev_polls_pictures after insert or update of notes on public.ev_polls for each row
  when (strpos(new.notes, '(picture:') > 0) execute function public.os_texts_saved('poll', 'notes', 'id');
create trigger ev_schedules_pictures after insert or update of notes on public.ev_schedules for each row
  when (strpos(new.notes, '(picture:') > 0) execute function public.os_texts_saved('schedule', 'notes', 'id');
create trigger role_notes_pictures after insert or update of unfinished, yearly, contacts, differently on public.role_notes for each row
  when (strpos(concat(new.unfinished, new.yearly, new.contacts, new.differently), '(picture:') > 0) execute function public.os_texts_saved('role', 'unfinished,yearly,contacts,differently', 'id');
create trigger app_settings_pictures after insert or update of value on public.app_settings for each row
  when (new.key in ('appearance', 'layout')) execute function public.os_settings_saved();

/**
 * Clears what the person asking added more than 30 days ago and nothing uses: a text that was never saved, or a picture taken out of
 * it since. One in a record that was deleted stays while that copy is kept. Returns the files nothing uses any more, for the page to delete.
 */
create or replace function public.os_unused_pictures()
returns text[] language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  t     os_text_pictures;
  v_out text[] := '{}';
begin
  if auth.uid() is null then return v_out; end if;
  for t in select * from os_text_pictures x where x.uploaded_by = auth.uid() and x.created_at < now() - interval '30 days' and not os_picture_in(x.kind, x.ref, x.picture)
      and (x.kind = 'mine' or not exists (select 1 from deleted_records d where d.restored_at is null and (strpos(d.snapshot::text, x.picture::text) > 0 or strpos(d.children::text, x.picture::text) > 0)))
      order by x.created_at limit 20 for update skip locked loop
    delete from os_text_pictures where picture = t.picture and kind = t.kind and ref = t.ref;
    if t.path like 'mine/%' and not attachment_listed(t.path) then v_out := v_out || t.path; end if;
  end loop;
  return v_out;
end;
$$;

-- ---- in words, wherever a text goes that can't show a picture ---------------------------------------------------------
/** Emails and Teams messages, the Inbox's lines, and a request's history: "[picture: what it shows]". */
create or replace function public.os_pictures_said()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if tg_table_name = 'notification_outbox' then new.payload := os_picture_words(new.payload::text)::jsonb;
  elsif tg_table_name = 'os_notices' then new.body := os_picture_words(new.body);
  else new.changes := (select array_agg(os_picture_words(c) order by i) from unnest(new.changes) with ordinality x(c, i));
  end if;
  return new;
end;
$$;
create trigger notification_outbox_pictures before insert on public.notification_outbox for each row when (strpos(new.payload::text, '![') > 0) execute function public.os_pictures_said();
create trigger os_notices_pictures before insert or update of body on public.os_notices for each row when (strpos(new.body, '![') > 0) execute function public.os_pictures_said();
create trigger request_events_pictures before insert on public.request_events for each row when (strpos(array_to_string(new.changes, ' '), '![') > 0) execute function public.os_pictures_said();

-- the same, in what changed on a request (before it's cut to 60 letters)
create or replace function public.describe_request_changes(p_old jsonb, p_new jsonb, p_form jsonb)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
as $$
declare
  v_out   text[] := '{}';
  v_field jsonb;
  v_key   text;
  v_a     text;
  v_b     text;
  v_i     int;
  v_na    int := jsonb_array_length(coalesce(p_old -> 'items', '[]'));
  v_nb    int := jsonb_array_length(coalesce(p_new -> 'items', '[]'));
  v_show  constant text := '(blank)';
begin
  if coalesce(p_old -> 'request' ->> 'already_paid', 'false') <> coalesce(p_new -> 'request' ->> 'already_paid', 'false') then
    v_out := array_append(v_out, case when p_new -> 'request' ->> 'already_paid' = 'true' then 'Now paid for already: to be paid back' else 'Now for the team to order: not paid for yet' end);
  elsif p_old -> 'request' ->> 'paid_on' is distinct from p_new -> 'request' ->> 'paid_on' then
    v_out := array_append(v_out, format('Paid on: %s → %s', coalesce(p_old -> 'request' ->> 'paid_on', v_show), coalesce(p_new -> 'request' ->> 'paid_on', v_show)));
  end if;
  for v_field in select * from jsonb_array_elements(coalesce(p_form -> 'requestFields', '[]')) loop
    continue when v_field ->> 'type' = 'section';
    v_key := v_field ->> 'key';
    v_a := form_value(p_old -> 'request', v_key);
    v_b := form_value(p_new -> 'request', v_key);
    if v_a is distinct from v_b then
      v_out := array_append(v_out, format('%s: %s → %s', coalesce(v_field ->> 'label', v_key),
        left(coalesce(nullif(os_picture_words(v_a), ''), v_show), 60), left(coalesce(nullif(os_picture_words(v_b), ''), v_show), 60)));
    end if;
  end loop;

  if v_na <> v_nb then
    v_out := array_append(v_out, format('Items: %s → %s', v_na, v_nb));
  end if;
  for v_i in 0 .. least(v_na, v_nb) - 1 loop
    for v_field in select * from jsonb_array_elements(coalesce(p_form -> 'itemFields', '[]')) loop
      v_key := v_field ->> 'key';
      v_a := form_value(p_old -> 'items' -> v_i, v_key);
      v_b := form_value(p_new -> 'items' -> v_i, v_key);
      -- Numbers compare by value (5 = 5.00) and show without trailing zeros.
      if v_a ~ '^-?\d*\.?\d+$' and v_b ~ '^-?\d*\.?\d+$' and v_a::numeric = v_b::numeric then continue; end if;
      if v_a ~ '^-?\d*\.?\d+$' then v_a := trim_scale(v_a::numeric)::text; end if;
      if v_b ~ '^-?\d*\.?\d+$' then v_b := trim_scale(v_b::numeric)::text; end if;
      if v_a is distinct from v_b then
        v_out := array_append(v_out, format('Item %s %s: %s → %s', v_i + 1, coalesce(v_field ->> 'label', v_key),
          left(coalesce(nullif(os_picture_words(v_a), ''), v_show), 60), left(coalesce(nullif(os_picture_words(v_b), ''), v_show), 60)));
      end if;
    end loop;
  end loop;

  if cardinality(v_out) > 15 then
    v_out := v_out[1:14] || format('…and %s more changes', cardinality(v_out) - 14);
  end if;
  return v_out;
end;
$$;

-- 161's: a Workbench text can take a picture from another app's text too
create or replace function public.pmx_keep_pictures(p_new text, p_old text, p_item uuid, p_project uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
as $$
declare
  v_had uuid[] := pmx_pictures_in(p_old);
  v_pic uuid;
  a     attachments;
  t     os_text_pictures;
begin
  foreach v_pic in array pmx_pictures_in(p_new) loop
    if v_pic = any(v_had) or exists (select 1 from attachments where picture = v_pic and (pm_item_id = p_item or pm_project_id = p_project)) then continue; end if;
    select * into a from attachments x where x.picture = v_pic and attachment_access(attachment_kind(x), attachment_owner(x), false)
      order by (x.pm_project_id is not null and x.uploaded_by = auth.uid()) desc, x.created_at limit 1;
    if a.id is null then   -- 164: one from another app's text
      select * into t from os_text_pictures x where x.picture = v_pic and os_picture_open(x.kind, x.ref, x.picture) order by x.created_at limit 1;
      if t.picture is not null then
        insert into attachments (pm_item_id, pm_project_id, picture, path, file_name, size, mime, uploaded_by, uploaded_by_name)
        values (p_item, p_project, v_pic, t.path, t.file_name, t.size, t.mime, t.uploaded_by, t.uploaded_by_name) on conflict do nothing;
      end if;
      continue;
    end if;
    if p_item is not null and a.pm_project_id is not null and a.uploaded_by = auth.uid() and not pmx_space_uses_picture(a.pm_project_id, v_pic) then
      update attachments set pm_item_id = p_item, pm_project_id = null where id = a.id;
    else
      insert into attachments (pm_item_id, pm_project_id, picture, path, file_name, size, mime, label, uploaded_by, uploaded_by_name)
      values (p_item, p_project, v_pic, a.path, a.file_name, a.size, a.mime, a.label, a.uploaded_by, a.uploaded_by_name) on conflict do nothing;
    end if;
  end loop;
end;
$$;

-- ---- a Build request's picture ------------------------------------------------------------------------------------------
/** A form without its "Pictures" questions (the fields named in p_keys): how it asked for them moves to its description. */
create or replace function public.pmx_picture_in_description(p_sections jsonb, p_keys text[])
returns jsonb language plpgsql immutable set search_path = public, pg_temp
as $$
declare
  v_need text;
  v_out  jsonb := '[]';
  v_rows jsonb;
  v_has  boolean := false;
  s      jsonb;
  f      jsonb;
begin
  select case when bool_or(coalesce((x ->> 'required')::boolean, false)) then 'required' else 'optional' end into v_need
  from jsonb_array_elements(p_sections) y, jsonb_array_elements(y -> 'fields') x where x ->> 'key' = any(p_keys) having count(*) > 0;
  if v_need is null then return p_sections; end if;
  select count(*) > 0 into v_has from jsonb_array_elements(p_sections) y, jsonb_array_elements(y -> 'fields') x where x ->> 'key' = 'description';
  for s in select * from jsonb_array_elements(p_sections) loop
    v_rows := '[]';
    for f in select * from jsonb_array_elements(s -> 'fields') loop
      if f ->> 'key' = 'description' then v_rows := v_rows || jsonb_build_array(f || jsonb_build_object('picture', v_need));
      elsif not coalesce(f ->> 'key' = any(p_keys), false) then v_rows := v_rows || jsonb_build_array(f);
      elsif not v_has then   -- a form without a description: it gets one where the pictures were
        v_rows := v_rows || jsonb_build_array(jsonb_build_object('key', 'description', 'label', 'Description', 'hint', '', 'picture', v_need));
        v_has := true;
      end if;
    end loop;
    v_out := v_out || jsonb_build_array(s || jsonb_build_object('fields', v_rows));
  end loop;
  return v_out;
end;
$$;
update public.pm_layouts l set sections = public.pmx_picture_in_description(l.sections, k.keys), updated_at = now()
from (select project_id, array_agg('cf.' || key) as keys from public.pm_fields where type = 'pictures' group by project_id) k
where l.kind = 'create' and l.project_id = k.project_id and l.sections is distinct from public.pmx_picture_in_description(l.sections, k.keys);
-- and the ready-made Space people start a new one from: its question goes too, nothing was ever sent there
update public.pm_templates t set config = t.config
  || jsonb_build_object('layouts', (select jsonb_agg(l || jsonb_build_object('sections', public.pmx_picture_in_description(l -> 'sections', k.keys)) order by n) from jsonb_array_elements(t.config -> 'layouts') with ordinality x(l, n)))
  || jsonb_build_object('fields', (select jsonb_agg(f order by n) from jsonb_array_elements(t.config -> 'fields') with ordinality x(f, n) where f ->> 'type' <> 'pictures'))
from (select id, (select array_agg('cf.' || (f ->> 'key')) from jsonb_array_elements(config -> 'fields') f where f ->> 'type' = 'pictures') as keys from public.pm_templates where jsonb_typeof(config -> 'fields') = 'array') k
where k.id = t.id and k.keys is not null and jsonb_typeof(t.config -> 'layouts') = 'array';

/** How a kind of work's form asks for a picture in the description: 'required', 'optional', or null. */
create or replace function public.pmx_picture_need(p_project uuid, p_type uuid)
returns text language sql stable security definer set search_path = public, pg_temp
as $$
  select f ->> 'picture' from pm_layouts l, jsonb_array_elements(l.sections) s, jsonb_array_elements(s -> 'fields') f
  where l.project_id = p_project and l.type_id = p_type and l.kind = 'create' and f ->> 'key' = 'description' limit 1;
$$;

-- 148's, and the choice about the picture; "Pictures" is no question of its own any more
create or replace function public.pm_save_questions(p_type uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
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
      elsif coalesce(q ->> 'kind', '') not in ('files', 'select', 'text', 'longtext', 'decimal', 'date', 'url') then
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
        || case when v_key like 'cf.%' then '{}'::jsonb else jsonb_build_object('label', v_name, 'hint', v_hint) end
        || case when v_key = 'description' and q ->> 'picture' in ('required', 'optional') then jsonb_build_object('picture', q ->> 'picture') else '{}' end);
    end if;
  end loop;
  if jsonb_array_length(v_rows) = 0 then raise exception 'Ask at least one question.'; end if;
  for f in select * from pm_fields x where x.project_id = t.project_id and x.archived_at is null and x.type_ids = array[t.id] and x.type <> 'pictures' and not ('cf.' || x.key = any(v_keys))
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

-- 148's: an old Pictures question isn't copied to a new process
create or replace function public.pm_add_process(p_project uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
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
  for f in select * from pm_fields where project_id = p_project and archived_at is null and type <> 'pictures' and o.id = any(type_ids) order by sort, key loop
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

-- 148's, the same otherwise
create or replace function public.pm_create_item(p_op uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
as $$
declare
  v_project uuid := pmx_uuid(p ->> 'project_id');
  v_type    pm_types;
  v_status  pm_statuses;
  v_want    uuid := pmx_uuid(p ->> 'status_id');
  v_tr      pm_transitions;
  n         pm_items;
  v_seq     int;
  v_key     text;
  v_miss    text[];
  v_defs    jsonb;
begin
  if p_op is not null then
    select * into n from pm_items where op_id = p_op;
    if n.id is not null then
      perform pmx_need(n.project_id, 'view');
      return to_jsonb(n);
    end if;
  end if;
  perform pmx_need(v_project, 'create');
  if (select archived_at from pm_projects where id = v_project) is not null then raise exception 'This project is archived. Restore it to add items.'; end if;
  select * into v_type from pm_types where id = pmx_uuid(p ->> 'type_id') and project_id = v_project and archived_at is null;
  if v_type.id is null then raise exception 'Pick one of this project''s work-item types.'; end if;
  select * into v_status from pm_statuses where workflow_id = v_type.workflow_id order by sort, name limit 1;

  update pm_projects set item_seq = item_seq + 1 where id = v_project returning item_seq, key into v_seq, v_key;
  n := jsonb_populate_record(null::pm_items, jsonb_build_object('priority', 'medium', 'description', '', 'vehicle', '', 'blocked', false, 'blocked_reason', '',
    'acceptance', '', 'labels', '[]'::jsonb, 'progress', 0, 'custom', '{}'::jsonb, 'version', 1)
    || (select coalesce(jsonb_object_agg(k, val), '{}') from jsonb_each(v_type.defaults) d(k, val)
        where k in ('priority', 'description', 'acceptance', 'estimate_hours', 'labels'))
    || pmx_patch(p));
  n.id := gen_random_uuid();
  n.project_id := v_project;
  n.type_id := v_type.id;
  n.seq := v_seq;
  n.key := v_key || '-' || v_seq;
  n.status_id := v_status.id;
  n.category := v_status.category;
  n.reporter_id := auth.uid();
  n.created_by := auth.uid();
  n.op_id := p_op;
  n.created_at := now();
  n.updated_at := now();
  if not p ? 'rank' or n.rank is null then n.rank := (select coalesce(max(rank), 0) + 1000 from pm_items where project_id = v_project); end if;
  -- an item belongs to its project's CE division and subsystem unless it says otherwise
  if n.division_id is null and n.subsystem_id is null then
    select division_id, subsystem_id into n.division_id, n.subsystem_id from pm_projects where id = v_project;
  end if;
  if n.owner_id is not null and n.owner_id <> auth.uid() then perform pmx_need(v_project, 'assign'); end if;
  if n.sprint_id is not null then perform pmx_need(v_project, 'plan'); end if;
  n := pmx_check_item(n, null::pm_items);
  -- fields start at their default; what the person typed wins
  select coalesce(jsonb_object_agg(f.key, f.default_value), '{}') into v_defs from pm_fields f
  where f.project_id = v_project and f.archived_at is null and f.default_value is not null and f.type <> 'formula'
    and (cardinality(f.type_ids) = 0 or v_type.id = any(f.type_ids));
  n.custom := pmx_clean_custom(v_project, v_type.id, v_defs || coalesce(nullif(p -> 'custom', 'null'), '{}'), '{}');
  v_miss := pmx_missing(n, pmx_required(v_project, v_type.id, 'create', null));
  if cardinality(v_miss) > 0 then
    raise exception 'Fill in: %.', pmx_field_names(v_project, v_miss) using errcode = 'OS428', detail = to_jsonb(v_miss)::text;
  end if;
  -- 164: a picture is needed, and it has to be one that arrived and the sender can open
  if pmx_picture_need(v_project, v_type.id) = 'required' and not exists (select 1 from attachments a where a.picture = any(pmx_pictures_in(n.description)) and attachment_access(attachment_kind(a), attachment_owner(a), false))
     and not exists (select 1 from os_text_pictures t where t.picture = any(pmx_pictures_in(n.description)) and os_picture_open(t.kind, t.ref, t.picture)) then
    raise exception 'This needs a picture: paste one into "%".', coalesce((select f ->> 'label' from pm_layouts l, jsonb_array_elements(l.sections) s, jsonb_array_elements(s -> 'fields') f
      where l.project_id = v_project and l.type_id = v_type.id and l.kind = 'create' and f ->> 'key' = 'description' limit 1), 'Description');
  end if;
  insert into pm_items select n.*;
  insert into pm_people (item_id, user_id, kind, project_id)
  select n.id, x, 'collab', v_project from unnest(pmx_uuids(p -> 'collaborators')) x where is_member(x)
  union select n.id, x, 'watch', v_project from unnest(pmx_uuids(p -> 'watchers') || auth.uid()) x where is_member(x)
  on conflict do nothing;
  insert into pm_checklist (item_id, project_id, text, sort)
  select n.id, v_project, left(x.t, 300), x.o from unnest(pmx_texts(p -> 'checklist')) with ordinality x(t, o);
  perform pmx_log(v_project, n.id, 'created', 'Created ' || n.key, jsonb_build_object('title', n.title, 'type', v_type.name));
  if n.owner_id is not null then perform pmx_notify(array[n.owner_id], 'assigned', n.id, 'Assigned to you: ' || n.title, coalesce(my_display_name(), 'Someone') || ' gave you ' || n.key || ' "' || n.title || '".'); end if;
  perform pmx_fire('created', n.id, '{}');
  -- made straight into another column: the same move (and the same rules) as dragging it there afterwards
  if v_want is not null and v_want <> n.status_id then
    select * into v_tr from pm_transitions where workflow_id = v_type.workflow_id and to_status = v_want and (from_status = n.status_id or from_status is null)
      order by from_status nulls last, sort limit 1;
    if v_tr.id is null then raise exception 'New % items start in "%": nothing moves them straight to that status.', v_type.name, v_status.name; end if;
    perform pm_transition(n.id, v_tr.id, '{}');
  end if;
  select * into n from pm_items where id = n.id;
  return to_jsonb(n);
end;
$$;

revoke execute on function public.os_request_text(requests, jsonb), public.os_leads_only(), public.os_picture_in(text, text, uuid), public.os_picture_open(text, text, uuid),
  public.os_keep_pictures(text, text, text, text), public.os_texts_saved(), public.os_request_saved(), public.os_settings_saved(), public.os_pictures_said(),
  public.pmx_picture_in_description(jsonb, text[]), public.pmx_picture_need(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.os_picture_file_open(text), public.os_picture_paths(uuid[]), public.os_add_picture(uuid, text, text, bigint, text), public.os_unused_pictures() from public, anon;
grant execute on function public.os_picture_file_open(text), public.os_picture_paths(uuid[]), public.os_add_picture(uuid, text, text, bigint, text), public.os_unused_pictures() to authenticated;

select public.migration_done(164, '164_pictures_everywhere.sql');
