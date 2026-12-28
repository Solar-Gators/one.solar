select public.migration_begin(134);

-- =============================================================================
-- 134: safer accounts
-- =============================================================================
--
--   1. One person can cause at most 300 emails (and 300 Teams messages) in 24 hours; inviting the whole team is about 60.
--      What's over it isn't sent: it shows as failed in the notification log, which tells the Admins (113), and "Retry all
--      failed" leaves it out. What the person did is saved, and still shows in people's Inbox. Admins have no limit, nor
--      have messages the site sends by itself.
--   2. remove_person() works for people with Workbench history: the history keeps its text and name, and only the link to
--      the deleted account goes.
--   3. A name has at most 80 letters and can't be one somebody else on the team (or formerly on it) has. A change is kept
--      in the role history, at most 5 a day.
--   4. Sharing Workbench work with alumni needs to be able to see it. From a private Space only somebody who can edit there
--      may share, and it starts as a draft. The public page doesn't name a private Space.
--   5. Signed-out errors: one that's already in the list is still counted during a flood, what's left out is counted, at most
--      2,000 are kept, and old ones go by themselves.
--   6. Limits on what an order holds (far above any real one), 50 open drafts per person, and no links that run code.
--      Orders over a limit already keep what they have.
--
--   No function's arguments change, so pages opened before this keep working.
-- =============================================================================

-- ---- 1. a day's messages per person ---------------------------------------------------------------------------------
alter table public.notification_outbox
  add column if not exists caused_by uuid,                       -- who was signed in; no foreign key: kept if the account goes
  add column if not exists held boolean not null default false;  -- over the day's limit: not sent
create index if not exists notification_outbox_caused_idx on public.notification_outbox (caused_by, channel, created_at) where caused_by is not null;

create or replace function public.notification_sender_limit()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c_limit constant int := 300;   -- Gmail stops at about 500 a day, for the whole team
  v_sent  int;
  v_held  int;
begin
  new.caused_by := auth.uid();
  if new.caused_by is null or new.status <> 'pending' or is_admin() then return new; end if;
  perform pg_advisory_xact_lock(hashtext('team_message_limit'), hashtext(new.caused_by::text));   -- two pages at once count each other's
  select count(*) filter (where not held), count(*) filter (where held) into v_sent, v_held from notification_outbox
  where caused_by = new.caused_by and channel = new.channel and created_at > now() - interval '24 hours';
  if v_sent < c_limit then return new; end if;
  if v_held >= c_limit then return null; end if;   -- the log shows the first ones; the rest would only fill it
  new.status := 'failed';
  new.held := true;
  new.failed_at := now();
  new.error := format('Not sent: %s had already caused %s of these in 24 hours, the most one person can.', coalesce(nullif(my_display_name(), ''), 'this person'), c_limit);
  return new;
end;
$$;
-- (after the other two by name: a former member's message is never counted)
drop trigger if exists team_message_limit on public.notification_outbox;
create trigger team_message_limit before insert on public.notification_outbox
  for each row execute function public.notification_sender_limit();

-- Same as 124, plus: held back.
create or replace function public.notification_doubt(m public.notification_outbox)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select concat_ws(' ',
    case when m.held then 'It was held back: whoever caused it had sent too many in a day.' end,
    case when m.recipient_id is not null and is_former_member(m.recipient_id) then 'This person left the team.' end,
    case when m.maybe_arrived then 'It may have arrived already, so the person could get it twice.' end,
    nullif(notification_outdated(m.event, m.request_id, m.payload), ''));
$$;

-- ---- 2. deleting an account keeps the Workbench's history -----------------------------------------------------------
-- 051, and 134: the link to a deleted account may go (that's the database's own "on delete set null"), nothing else.
create or replace function public.pmx_permanent()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  -- pm_move_item takes an item's history with it to the other project (only the project changes)
  if tg_op = 'UPDATE' and coalesce(current_setting('pm.move', true), '') = '1' then return new; end if;
  if tg_op = 'UPDATE' and old.actor_id is not null and new.actor_id is null and to_jsonb(new) - 'actor_id' = to_jsonb(old) - 'actor_id'
     and not exists (select 1 from profiles where id = old.actor_id) then return new; end if;
  if tg_op = 'DELETE' and not exists (select 1 from pm_projects where id = old.project_id) then return old; end if;
  if tg_op = 'DELETE' and old.item_id is not null and not exists (select 1 from pm_items where id = old.item_id) then return old; end if;
  raise exception 'Project history is permanent: it can''t be changed or deleted.';
end;
$$;

-- ---- 3. names -------------------------------------------------------------------------------------------------------
/** Without invisible letters, and with single spaces: two names that look the same are the same. */
create or replace function public.clean_person_name(p_name text)
returns text
language sql immutable set search_path = pg_catalog
as $$
  select btrim(regexp_replace(regexp_replace(coalesce(p_name, ''), U&'[\00AD\061C\180E\200B-\200F\202A-\202E\2060-\2064\2066-\2069\FEFF]', '', 'g'),
                              U&'[[:space:][:cntrl:]\00A0\2000-\200A\202F\205F\3000]+', ' ', 'g'));
$$;

-- 001, and 134: the limits, and the history.
create or replace function public.update_my_profile(p_full_name text)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_uid  uuid := auth.uid();
  v_name text;
  v_old  text;
begin
  if v_uid is null then raise exception 'You must be signed in.'; end if;
  if length(p_full_name) > 1000 then raise exception 'That name is too long: 80 letters at most.'; end if;
  v_name := clean_person_name(p_full_name);
  if v_name = '' then raise exception 'Name is required.'; end if;
  if length(v_name) > 80 then raise exception 'That name is too long: 80 letters at most.'; end if;
  perform pg_advisory_xact_lock(hashtext('update_my_profile'));   -- two people can't take one name at the same moment
  select full_name into v_old from profiles where id = v_uid;
  if v_old is not distinct from v_name then return; end if;
  -- (their own name in other capitals is fine, also for two people who already share one)
  if lower(clean_person_name(v_old)) <> lower(v_name) and exists (
    select 1 from profiles p where p.id <> v_uid and lower(clean_person_name(p.full_name)) = lower(v_name)
      and (is_member(p.id) or is_former_member(p.id))
  ) then
    raise exception 'Someone else on the team already has that name. Add a middle initial or your subsystem, so people can tell you apart.';
  end if;
  if coalesce(v_old, '') <> '' then
    if (select count(*) from role_changes where target_id = v_uid and via = 'rename' and changed_at > now() - interval '24 hours') >= 5 then
      raise exception 'You''ve changed your name several times today. Try again tomorrow.';
    end if;
    perform log_role_change(v_uid, roles_of(v_uid), roles_of(v_uid), 'rename', format('"%s" is now "%s"', left(v_old, 80), v_name));
  end if;
  update profiles set full_name = v_name where id = v_uid;
end;
$$;

-- 052, and 134: a name is cut to 80 letters.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_domains jsonb;
  v_general jsonb;
  v_domain  text := lower(split_part(new.email, '@', 2));
begin
  select value into v_general from app_settings where key = 'general';
  v_domains := v_general -> 'allowedEmailDomains';

  if v_domains is not null and jsonb_array_length(v_domains) > 0 and not exists (
    select 1 from jsonb_array_elements_text(v_domains) d
    where v_domain = lower(d) or v_domain like '%.' || lower(d)
  ) and not (coalesce(new.raw_user_meta_data ->> 'sgaa', '') = 'alum'
             and coalesce((v_general ->> 'alumniCanSignUp')::boolean, true)) then
    raise exception 'Sign-ups are limited to % email addresses.',
      (select string_agg('@' || d, ', ') from jsonb_array_elements_text(v_domains) d);
  end if;

  insert into profiles (id, email, full_name)
  values (new.id, new.email, left(coalesce(trim(new.raw_user_meta_data ->> 'full_name'), ''), 80));
  insert into profile_roles (user_id, role) values (new.id, 'guest');
  if coalesce(new.raw_user_meta_data ->> 'sgaa', '') = 'alum' then
    insert into sgaa_alumni (user_id, status, requested_at) values (new.id, 'pending', now())
    on conflict (user_id) do nothing;
  end if;
  return new;
end;
$$;

-- ---- 4. private work on the alumni page -----------------------------------------------------------------------------
-- 052, and 134: they have to see it; a private Space's own people share it, as a draft. Stopping is as before.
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
  v_public  boolean;   -- 134: goes straight onto the public page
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
          left(regexp_replace(coalesce(v_item.description, v_project.description, ''), '\s+', ' ', 'g'), 300),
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

-- Same as 052, except: a private Space isn't named.
create or replace function public.sgaa_hub()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_insider boolean := sgaa_insider();
  v_viewer  text;
begin
  v_viewer := case
    when auth.uid() is null then 'anon'
    when is_member() then 'team'
    when sgaa_is_alum() then 'alum'
    when exists (select 1 from sgaa_alumni where user_id = auth.uid() and status = 'pending') then 'pending'
    when is_former_member() then 'former'
    else 'guest' end;
  return jsonb_build_object(
    'viewer', v_viewer,
    'canEdit', sgaa_can('sgaa.edit'),
    'canMessages', sgaa_can('sgaa.messages'),
    'canAlumni', sgaa_can('sgaa.alumni'),
    'settings', coalesce((select value from app_settings where key = 'sgaa'), '{}'),
    'needs', coalesce((
      select jsonb_agg(jsonb_build_object('id', n.id, 'title', n.title, 'summary', n.summary, 'body', n.body,
        'photo', n.photo_path, 'cost', n.cost_estimate, 'quantity', n.quantity, 'subsystem', n.subsystem, 'kind', n.kind,
        'urgency', n.urgency, 'status', n.status, 'contactId', n.contact_id, 'metNote', n.met_note, 'metAt', n.met_at,
        'publishedAt', n.published_at, 'project', (select p.name from pm_projects p where p.id = n.pm_project_id and p.visibility = 'team'))
        order by (n.status = 'met'), case n.urgency when 'high' then 0 when 'normal' then 1 else 2 end, n.sort, n.published_at desc)
      from sgaa_needs n
      where n.status = 'open' or (n.status = 'met' and n.met_at > now() - interval '1 year')), '[]'),
    'contacts', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'blurb', c.blurb, 'topics', c.topics,
        'name', case when v_insider then p.full_name else null end) order by c.sort, c.title)
      from sgaa_contacts c join profiles p on p.id = c.user_id
      where c.active and is_member(c.user_id)), '[]'),
    'updates', coalesce((
      select jsonb_agg(jsonb_build_object('id', u.id, 'title', u.title, 'body', u.body, 'needId', u.need_id, 'pinned', u.pinned,
        'author', u.author_name, 'at', u.created_at,
        'images', coalesce((select jsonb_agg(jsonb_build_object('path', i.path, 'caption', i.caption) order by i.sort)
                            from sgaa_update_images i where i.update_id = u.id), '[]'))
        order by u.pinned desc, u.created_at desc)
      from (select * from sgaa_updates where published order by pinned desc, created_at desc limit 40) u), '[]'),
    'events', coalesce((
      select jsonb_agg(jsonb_build_object('id', e.id, 'title', e.title, 'body', e.body, 'location', e.location,
        'startsAt', e.starts_at, 'endsAt', e.ends_at, 'capacity', e.capacity, 'rsvpOpen', e.rsvp_open, 'cancelled', e.cancelled,
        'going', (select coalesce(sum(1 + r.guests), 0) from sgaa_rsvps r where r.event_id = e.id),
        'mine', (select jsonb_build_object('guests', r.guests, 'note', r.note) from sgaa_rsvps r
                 where r.event_id = e.id and r.user_id = auth.uid()))
        order by e.starts_at)
      from sgaa_events e
      where e.published and coalesce(e.ends_at, e.starts_at) > now() - interval '180 days'), '[]'));
end;
$$;

-- ---- 5. signed-out errors -------------------------------------------------------------------------------------------
-- 046, and 134: for signed-out pages, what's known is counted before the limit, the rest is counted as left out, and old ones go.
create or replace function public.log_client_error(p jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c_left_out constant text := 'More signed-out errors came in than are kept. The count says how many were left out.';
  v_uid     uuid := auth.uid();
  v_kind    text := case when p ->> 'kind' in ('error', 'rejection', 'report') then p ->> 'kind' else 'error' end;
  v_message text := scrub_diagnostic(p ->> 'message', 500);
  v_version text := left(coalesce(p ->> 'version', ''), 40);
  -- Path and #route only: drop any query string, and anything after the route in the hash.
  v_path    text := left(regexp_replace(regexp_replace(coalesce(p ->> 'path', ''), '\?[^#]*', ''), '#([^?&=]*).*$', '#\1'), 200);
  v_id      bigint;
begin
  if v_uid is not null and (select count(*) from client_errors where user_id = v_uid and at > now() - interval '1 minute') >= 10 then
    return;
  end if;
  if v_kind <> 'report' then
    select id into v_id from client_errors
    where user_id is not distinct from v_uid and message = v_message and version = v_version and kind = v_kind
      and last_at > now() - case when v_uid is null then interval '1 day' else interval '10 minutes' end
    order by id desc limit 1;
    if v_id is not null then
      update client_errors set count = count + 1, last_at = now() where id = v_id;
      return;
    end if;
  end if;
  -- Problem reports people write have a limit of their own, so junk errors can't use it up.
  if v_uid is null and (select count(*) from client_errors where user_id is null and at > now() - interval '1 minute'
                        and (kind = 'report') = (v_kind = 'report')) >= 30 then
    update client_errors set count = count + 1, last_at = now()
    where id = (select max(id) from client_errors where user_id is null and message = c_left_out and at > now() - interval '1 day');
    if not found then
      insert into client_errors (user_id, kind, message) values (null, 'error', c_left_out);
    end if;
    return;
  end if;
  insert into client_errors (user_id, app, version, kind, message, detail, path, ua)
  values (v_uid, left(coalesce(p ->> 'app', ''), 20), v_version, v_kind, v_message,
          scrub_diagnostic(p ->> 'detail', 2000), scrub_diagnostic(v_path, 200), left(coalesce(p ->> 'ua', ''), 200));
  if v_uid is null then
    -- Over 2,000: first the ones that came once, oldest first. Junk is that; a real fault comes back.
    delete from client_errors where id in (
      select id from client_errors where user_id is null order by (kind = 'report') desc, (count > 1) desc, last_at desc, id desc offset 2000);
    delete from client_errors where user_id is null and last_at < now() - interval '90 days';
  end if;
end;
$$;

-- ---- 6. what an order holds -----------------------------------------------------------------------------------------
-- Checked on what's new or changed only, so an older order over a limit can still be approved, ordered and received.
create or replace function public.request_limits()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if length(new.title) > 200 and (tg_op = 'INSERT' or new.title is distinct from old.title) then
    raise exception 'The title is too long: 200 letters at most.';
  end if;
  if length(new.justification) > 5000 and (tg_op = 'INSERT' or new.justification is distinct from old.justification) then
    raise exception 'The reason is too long: 5,000 letters at most. Attach a file for the rest.';
  end if;
  if length(new.requester) > 200 and (tg_op = 'INSERT' or new.requester is distinct from old.requester) then
    raise exception 'The requester''s name is too long: 200 letters at most.';
  end if;
  if length(new.data::text) > 50000 and (tg_op = 'INSERT' or new.data is distinct from old.data) then
    raise exception 'There''s too much text in this request''s extra fields. Attach a file instead.';
  end if;
  if tg_op = 'INSERT' and new.status = 'Draft' and new.created_by is not null then
    perform pg_advisory_xact_lock(hashtext('request_limits'), hashtext(new.created_by::text));
    if (select count(*) from requests where created_by = new.created_by and status = 'Draft') >= 50 then
      raise exception 'You have 50 drafts already. Submit or delete one before you start another.';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists request_limits on public.requests;
create trigger request_limits before insert or update of title, justification, requester, data on public.requests
  for each row execute function public.request_limits();

create or replace function public.request_item_limits()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if greatest(length(new.item_name), length(new.vendor), length(new.part_number)) > 1000 or length(new.product_link) > 5000
     or length(new.notes) > 5000 or length(new.data::text) > 50000 then
    if tg_op = 'INSERT' or (new.item_name, new.vendor, new.part_number, new.product_link, new.notes, new.data)
                           is distinct from (old.item_name, old.vendor, old.part_number, old.product_link, old.notes, old.data) then
      raise exception 'One item has too much text ("%…"). Notes hold 5,000 letters; attach a file for the rest.', left(new.item_name, 40);
    end if;
  end if;
  -- "amazon.com/…" and "N/A" stay fine; a browser skips spaces and control characters before "javascript:"
  if regexp_replace(new.product_link, '[[:space:][:cntrl:]]', '', 'g') ~* '^(javascript|data|vbscript|file|blob):'
     and (tg_op = 'INSERT' or new.product_link is distinct from old.product_link) then
    raise exception 'The link for "%" isn''t a web address. It should start with https://.', left(new.item_name, 40);
  end if;
  if tg_op = 'INSERT' and (select count(*) from request_items where request_id = new.request_id) >= 200 then
    raise exception 'A request holds 200 items at most. Split it into two.';
  end if;
  return new;
end;
$$;
drop trigger if exists request_item_limits on public.request_items;
create trigger request_item_limits before insert or update of item_name, vendor, part_number, product_link, notes, data on public.request_items
  for each row execute function public.request_item_limits();

revoke execute on function public.notification_sender_limit(), public.clean_person_name(text), public.request_limits(), public.request_item_limits()
  from public, anon, authenticated;

select public.migration_done(134, '134_safer_accounts.sql');
