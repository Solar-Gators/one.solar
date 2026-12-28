select public.migration_begin(142);

-- =============================================================================
-- 142: safer accounts
-- =============================================================================
--
--   1. Deleting an account deletes the login and what was only theirs. The profile stays with just the name on it, so
--      everything that points at it (comments, evaluations, orders, attendance…) keeps the name, for exactly the people who
--      could see it before. Boards and views they shared go to somebody who may manage them. A deleted person is nobody
--      to pick, and approval and eval rules that name them fall back to the general rule.
--   2. A name has at most 80 letters and can't be one somebody else on the team (or formerly on it) has. A change is kept
--      in the role history, at most 5 a day.
--   3. Sharing Workbench work with alumni needs to be able to see it. From a private Space only somebody who can edit there
--      may share, and it starts as a draft. The public page doesn't name a private Space.
--   4. Orders imported into this season wait for approval, unless an Admin imports them; what the sheet said stays on the
--      order. Every imported order says who imported it.
--   5. After one year: the message log's addresses and texts, and the email addresses of deleted people, are cleared.
--   6. Security fixes: a link that runs code can't be saved on an order; signed-out errors are counted during a flood, and
--      at most 2,000 are kept.
--
--   No function's arguments change, so pages opened before this keep working.
-- =============================================================================

-- ---- 1. deleting an account keeps the name on the work --------------------------------------------------------------
-- The profile outlives the login, as a nameplate: nothing that points at it changes, and nobody sees more than before.
alter table public.profiles add column if not exists deleted_at timestamptz;   -- the login is gone; only the name is left
alter table public.profiles drop constraint if exists profiles_id_fkey;        -- (was: on delete cascade; person_account_deleted() below)
alter table public.ev_links drop constraint if exists ev_links_created_by_fkey;
alter table public.ev_links add constraint ev_links_created_by_fkey foreign key (created_by) references public.profiles (id) on delete set null;

/** A login was deleted (remove_person, decline_guest, or in Supabase itself). Someone who never joined goes completely. */
create or replace function public.person_account_deleted()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_p     profiles;
  v_old   text[];
  v_was   text := coalesce(current_setting('onesolar.roles_logged', true), '');
  v       pm_views;
  v_to    uuid;
begin
  select * into v_p from profiles where id = old.id for update;
  if not found then return null; end if;
  if v_p.accepted_at is null and not is_member(old.id) and not is_former_member(old.id) then
    delete from profiles where id = old.id;
    return null;
  end if;

  if not is_former_member(old.id) then   -- deleted in Supabase while still on the team
    v_old := roles_of(old.id);
    perform set_config('onesolar.roles_logged', 'on', true);
    insert into profile_roles (user_id, role) values (old.id, 'alumni');   -- replaces every other role
    if v_was <> 'on' then perform log_role_change(old.id, v_old, roles_of(old.id), 'deactivate_person', 'The account was deleted.'); end if;
    perform set_config('onesolar.roles_logged', v_was, true);
  end if;

  -- Boards and views others use go on: to the Space's lead, somebody else who may manage its boards, or an Admin.
  -- One shared with some people goes to one of them who can open it. Private ones go with the account.
  for v in select * from pm_views where owner_id = old.id and sharing <> 'private' loop
    if v.sharing = 'people' then
      select s.u into v_to from unnest(v.shared_with) with ordinality s(u, n)
      where s.u <> old.id and is_member(s.u) and (v.project_id is null or 'view' = any (pmx_caps_for(v.project_id, s.u))) order by s.n limit 1;
    else
      select c.u into v_to from (
        select lead_id as u, 1 as n, null::timestamptz as since from pm_projects where id = v.project_id
        union all select user_id, 2, added_at from pm_members where project_id = v.project_id
        union all select user_id, case when user_id = auth.uid() then 3 else 4 end, null from profile_roles where role = 'admin') c
      where c.u <> old.id and is_member(c.u) and (v.project_id is null or 'boards' = any (pmx_caps_for(v.project_id, c.u)))
      order by c.n, c.since, c.u limit 1;
    end if;
    if v_to is not null then update pm_views set owner_id = v_to, shared_with = array_remove(shared_with, v_to) where id = v.id; end if;
  end loop;

  -- What was only theirs.
  delete from pm_views where owner_id = old.id;
  delete from pm_members where user_id = old.id;
  delete from pm_people where user_id = old.id and kind = 'watch';
  delete from eval_assignments where (subject_kind = 'person' and subject_value = old.id::text)   -- as 053 does: the general rule takes over
    or (evaluator_kind = 'person' and evaluator_value = old.id::text);
  delete from gw_editors where user_id = old.id;
  delete from gw_requests where user_id = old.id;
  delete from pm_prefs where user_id = old.id;
  delete from pm_notifications where user_id = old.id;
  delete from os_notices where user_id = old.id;
  delete from os_mentions where user_id = old.id;
  delete from notification_outbox where recipient_id = old.id;
  delete from request_watchers where user_id = old.id;
  delete from sponsor_watchers where user_id = old.id;
  delete from inventory_prefs where user_id = old.id;
  delete from vault_prefs where user_id = old.id;
  delete from ai_requests where user_id = old.id;
  delete from ai_log where user_id = old.id;
  delete from ai_connections where user_id = old.id;
  delete from sgaa_contacts where user_id = old.id;
  delete from sgaa_alumni where user_id = old.id;
  delete from season_people where user_id = old.id;   -- 138: someone who is removed goes from past seasons' lists too

  update profiles set full_name = coalesce(nullif(btrim(full_name), ''), 'A former member'), email = 'deleted:' || id,
    notify_email = false, notify_teams = false, notify_events = '{}', deleted_at = now() where id = old.id;
  return null;
end;
$$;
drop trigger if exists on_auth_user_deleted on auth.users;
create trigger on_auth_user_deleted after delete on auth.users for each row execute function public.person_account_deleted();

/** A deleted account's name and "Former member" stay as they are: no new role, no alumni page, no other name. */
create or replace function public.deleted_person_stays()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from profiles where deleted_at is not null
             and id = case when tg_table_name = 'profiles' then (to_jsonb(old) ->> 'id')::uuid
                           else (coalesce(to_jsonb(new), to_jsonb(old)) ->> 'user_id')::uuid end) then
    if tg_table_name in ('request_watchers', 'sponsor_watchers', 'pm_members') then return null; end if;   -- put back with something that was deleted: without them
    raise exception 'This account was deleted, so it can''t be changed. If they come back, they sign up again.';
  end if;
  return coalesce(new, old);
end;
$$;
drop trigger if exists deleted_person_stays on public.profiles;
create trigger deleted_person_stays before update on public.profiles for each row when (old.deleted_at is not null) execute function public.deleted_person_stays();
drop trigger if exists deleted_person_stays on public.profile_roles;
create trigger deleted_person_stays before insert or update or delete on public.profile_roles for each row execute function public.deleted_person_stays();
drop trigger if exists deleted_person_stays on public.request_watchers;
create trigger deleted_person_stays before insert on public.request_watchers for each row execute function public.deleted_person_stays();
drop trigger if exists deleted_person_stays on public.sponsor_watchers;
create trigger deleted_person_stays before insert on public.sponsor_watchers for each row execute function public.deleted_person_stays();
drop trigger if exists deleted_person_stays on public.pm_members;
create trigger deleted_person_stays before insert on public.pm_members for each row execute function public.deleted_person_stays();
drop trigger if exists deleted_person_stays on public.sgaa_alumni;
create trigger deleted_person_stays before insert on public.sgaa_alumni for each row execute function public.deleted_person_stays();

-- Same as 083, except: putting something back doesn't bring back what was only a deleted person's own.
create or replace function public.os_put_back(p_parts jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  e    jsonb;
  t    regclass;
  v_rows jsonb;
  c    record;
begin
  for e in select x from jsonb_array_elements(coalesce(p_parts, '[]')) x loop
    t := (e ->> 't')::regclass;
    v_rows := e -> 'rows';
    for c in
      select a.attname, a.attnotnull from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
      where k.contype = 'f' and k.conrelid = t and k.confrelid = 'public.profiles'::regclass and cardinality(k.conkey) = 1
    loop
      select coalesce(jsonb_agg(case when x ->> c.attname is null or exists (select 1 from profiles p where p.id = (x ->> c.attname)::uuid) then x
                                     else jsonb_set(x, array[c.attname::text], 'null') end), '[]')
        into v_rows
      from jsonb_array_elements(v_rows) x
      where not (c.attnotnull and x ->> c.attname is not null and not exists (select 1 from profiles p where p.id = (x ->> c.attname)::uuid));
    end loop;
    if t::text in ('notification_outbox', 'pm_notifications', 'pm_people') then   -- 142: what was only a deleted person's own went with the account
      select coalesce(jsonb_agg(x), '[]') into v_rows from jsonb_array_elements(v_rows) x
      where (t::text = 'pm_people' and x ->> 'kind' <> 'watch')
        or not exists (select 1 from profiles p where p.deleted_at is not null and p.id::text = coalesce(x ->> 'user_id', x ->> 'recipient_id'));
    end if;
    continue when jsonb_array_length(v_rows) = 0;
    execute format('insert into %s overriding system value select * from jsonb_populate_recordset(null::%s, $1) on conflict do nothing', t, t) using v_rows;
  end loop;
end;
$$;

-- Same as 044, except: only once.
create or replace function public.remove_person(p_user_id uuid, p_note text default '')
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_p profiles;
begin
  perform require_permission('users.manage');
  if not is_admin() then raise exception 'Only an Admin can delete an account. Deactivate them instead: that keeps their history.'; end if;
  select * into v_p from profiles where id = p_user_id;
  if not found then raise exception 'User not found.'; end if;
  if v_p.deleted_at is not null then raise exception 'This account was already deleted.'; end if;
  if p_user_id = auth.uid() then raise exception 'You can''t delete your own account here.'; end if;
  if is_member(p_user_id) then raise exception 'Deactivate them first. Deleting is only for former members and guests.'; end if;

  -- What they had on the team: for a former member, the roles they had before they were deactivated.
  insert into removed_people (email, full_name, roles, note, removed_by, removed_by_name)
  values (v_p.email, coalesce(v_p.full_name, ''),
          case when is_former_member(p_user_id)
               then coalesce((select old_roles from role_changes where target_id = p_user_id and via = 'deactivate_person'
                              order by id desc limit 1), '{}')
               else roles_of(p_user_id) end,
          trim(coalesce(p_note, '')), auth.uid(), coalesce(my_display_name(), ''));
  perform log_role_change(p_user_id, roles_of(p_user_id), '{}', 'remove_person', trim(coalesce(p_note, '')));

  perform set_config('onesolar.roles_logged', 'on', true);
  perform set_config('onesolar.removed_name', coalesce(v_p.full_name, ''), true);
  delete from auth.users where id = p_user_id;   -- person_account_deleted() above keeps the name and removes the rest
  perform set_config('onesolar.removed_name', '', true);
  perform set_config('onesolar.roles_logged', 'off', true);
  perform assert_someone_can_manage_users();
end;
$$;

-- ---- 2. names -------------------------------------------------------------------------------------------------------
/** Without invisible letters, and with single spaces: two names that look the same are the same. */
create or replace function public.clean_person_name(p_name text)
returns text
language sql immutable set search_path = pg_catalog
as $$
  select btrim(regexp_replace(regexp_replace(coalesce(p_name, ''), U&'[\00AD\061C\180E\200B-\200F\202A-\202E\2060-\2064\2066-\2069\FEFF]', '', 'g'),
                              U&'[[:space:][:cntrl:]\00A0\2000-\200A\202F\205F\3000]+', ' ', 'g'));
$$;

-- 001, and 142: the limits, and the history.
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
    select 1 from profiles p where p.id <> v_uid and p.deleted_at is null and lower(clean_person_name(p.full_name)) = lower(v_name)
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

-- 052, and 142: a name is cut to 80 letters.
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

-- ---- 3. private work on the alumni page -----------------------------------------------------------------------------
-- 052, and 142: they have to see it; a private Space's own people share it, as a draft. Stopping is as before.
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
  v_public  boolean;   -- 142: goes straight onto the public page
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

-- Same as 052, except: what comes from a private Space is published only by someone who can open that Space.
create or replace function public.sgaa_save_need(p_id uuid, p jsonb)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id     uuid := p_id;
  v_status text := coalesce(nullif(p ->> 'status', ''), 'draft');
  v_cost   numeric;
  v_old    sgaa_needs;
begin
  perform sgaa_require('sgaa.edit');
  if v_status not in ('draft', 'open', 'met', 'archived') then raise exception 'Unknown status "%".', v_status; end if;
  begin
    v_cost := nullif(trim(coalesce(p ->> 'cost', '')), '')::numeric;
  exception when others then
    raise exception 'The rough cost has to be a number.';
  end;
  if p ? 'contactId' and nullif(p ->> 'contactId', '') is not null
     and not exists (select 1 from sgaa_contacts where id = (p ->> 'contactId')::uuid) then
    raise exception 'That contact no longer exists.';
  end if;
  if v_id is null then
    insert into sgaa_needs (title, created_by) values (sgaa_text(p ->> 'title', 120), auth.uid()) returning id into v_id;
  end if;
  select * into v_old from sgaa_needs where id = v_id for update;
  if v_old.id is null then raise exception 'That need no longer exists.'; end if;
  if v_status in ('open', 'met') and v_old.status not in ('open', 'met') and exists (
    select 1 from pm_projects p where p.id in (v_old.pm_project_id, (select i.project_id from pm_items i where i.id = v_old.pm_item_id))
      and p.visibility <> 'team' and not p.id = any(pm_visible())) then
    raise exception 'This is from a private Space you can''t open. Ask someone in that Space to publish it.' using errcode = '42501';
  end if;
  update sgaa_needs set
    title         = sgaa_text(coalesce(p ->> 'title', title), 120),
    summary       = sgaa_text(coalesce(p ->> 'summary', summary), 300),
    body          = sgaa_text(coalesce(p ->> 'body', body), 10000),
    photo_path    = sgaa_text(coalesce(p ->> 'photo', photo_path), 300),
    cost_estimate = case when p ? 'cost' then v_cost else cost_estimate end,
    quantity      = sgaa_text(coalesce(p ->> 'quantity', quantity), 80),
    subsystem     = sgaa_text(coalesce(p ->> 'subsystem', subsystem), 80),
    kind          = coalesce(nullif(p ->> 'kind', ''), kind),
    urgency       = coalesce(nullif(p ->> 'urgency', ''), urgency),
    contact_id    = case when p ? 'contactId' then nullif(p ->> 'contactId', '')::uuid else contact_id end,
    met_note      = sgaa_text(coalesce(p ->> 'metNote', met_note), 300),
    sort          = coalesce((p ->> 'sort')::int, sort),
    status        = v_status,
    published_at  = case when v_status in ('open', 'met') then coalesce(published_at, now()) else published_at end,
    met_at        = case when v_status = 'met' then coalesce(met_at, now()) when v_status = 'open' then null else met_at end,
    updated_by    = auth.uid(),
    updated_at    = now()
  where id = v_id;
  if (select length(trim(title)) from sgaa_needs where id = v_id) = 0 then raise exception 'Give the need a title.'; end if;
  return v_id;
end;
$$;

/** A Space becomes private: an entry for the whole Space carries its name, so it goes back to a draft. Someone in the Space can publish it again, in other words. */
create or replace function public.sgaa_space_hidden()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  update sgaa_needs set status = 'draft', updated_at = now()
  where pm_project_id = new.id and pm_item_id is null and status in ('open', 'met');
  return null;
end;
$$;
drop trigger if exists sgaa_space_hidden on public.pm_projects;
create trigger sgaa_space_hidden after update of visibility on public.pm_projects
  for each row when (old.visibility = 'team' and new.visibility <> 'team') execute function public.sgaa_space_hidden();
-- Those that are private already and still show their name there.
update public.sgaa_needs n set status = 'draft', updated_at = now()
from public.pm_projects p
where p.id = n.pm_project_id and n.pm_item_id is null and p.visibility <> 'team' and n.status in ('open', 'met') and strpos(lower(n.title), lower(p.name)) > 0;

-- ---- 4. orders brought in from a spreadsheet -------------------------------------------------------------------------
alter table public.request_events drop constraint if exists request_events_kind_check;
alter table public.request_events add constraint request_events_kind_check
  check (kind in ('submitted', 'resubmitted', 'withdrawn', 'ordered', 'received', 'edited', 'cancelled', 'restored',
                  'arrived', 'unreceived', 'items_edited', 'linked', 'inventory', 'budget_line', 'moved', 'imported'));

-- Same as 008, except: only an Admin brings orders in as already approved (or ordered, or received). Anyone else's wait for
-- approval, and the order's history keeps what the sheet said. The history always says who imported it.
create or replace function public.import_requests(p_requests jsonb)
returns int
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_req    jsonb;
  v_id     uuid;
  v_status text;
  v_date   date;
  v_at     timestamptz;
  v_n      int := 0;
  v_admin  boolean := is_admin();
  v_sheet  text[];   -- what the sheet said, where the order doesn't show it
  v_plan   jsonb;
begin
  perform require_permission('seasons.manage');
  if coalesce(jsonb_typeof(p_requests), '') <> 'array' then raise exception 'Nothing to import.'; end if;

  for v_req in select * from jsonb_array_elements(p_requests) loop
    v_status := coalesce(v_req ->> 'status', 'Submitted');
    if v_status not in ('Submitted', 'Approved', 'Rejected', 'Ordered', 'Received') then
      raise exception 'Unsupported status "%".', v_status;
    end if;
    v_sheet := '{}';
    if not v_admin and (v_status in ('Approved', 'Ordered', 'Received') or (v_status = 'Submitted' and trim(coalesce(v_req ->> 'approver', '')) <> '')) then
      v_sheet := array_remove(array['Status in the sheet: ' || v_status,
        'Approved by: ' || nullif(left(trim(coalesce(v_req ->> 'approver', '')), 200), ''),
        'Ticket number: ' || nullif(left(trim(coalesce(v_req ->> 'ticket', '')), 200), ''),
        'Where it is: ' || nullif(left(trim(coalesce(v_req ->> 'received_notes', '')), 1000), '')], null);
      v_status := 'Submitted';
    end if;
    v_date := case when is_valid_date(v_req ->> 'date') then (v_req ->> 'date')::date else os_today() end;
    v_at := v_date + time '12:00';  -- midday so the date doesn't shift across time zones

    insert into requests (created_by, title, requester, subsystem, priority, justification, status, data, created_at, updated_at)
    values (null,
            left(coalesce(nullif(trim(v_req ->> 'title'), ''), 'Imported request'), 200),
            left(trim(coalesce(v_req ->> 'requester', '')), 200),
            left(trim(coalesce(v_req ->> 'subsystem', '')), 200),
            left(trim(coalesce(v_req ->> 'priority', '')), 100),
            trim(coalesce(v_req ->> 'justification', '')),
            v_status,
            case when jsonb_typeof(v_req -> 'data') = 'object' then v_req -> 'data' else '{}' end,
            v_at, v_at)
    returning id into v_id;

    insert into request_items (request_id, position, item_name, vendor, product_link, part_number, quantity, unit_price, shipping_cost, notes, data)
    select v_id, (e.ord - 1)::int,
           left(coalesce(e.item ->> 'item_name', ''), 500), left(coalesce(e.item ->> 'vendor', ''), 200),
           coalesce(e.item ->> 'product_link', ''), left(coalesce(e.item ->> 'part_number', ''), 200),
           case when coalesce(e.item ->> 'quantity', '') ~ '^\d*\.?\d+$' then (e.item ->> 'quantity')::numeric end,
           case when coalesce(e.item ->> 'unit_price', '') ~ '^\d*\.?\d+$' then (e.item ->> 'unit_price')::numeric end,
           case when coalesce(e.item ->> 'shipping_cost', '') ~ '^\d*\.?\d+$' then (e.item ->> 'shipping_cost')::numeric end,
           coalesce(e.item ->> 'notes', ''),
           case when jsonb_typeof(e.item -> 'data') = 'object' then e.item -> 'data' else '{}' end
    from jsonb_array_elements(coalesce(v_req -> 'items', '[]')) with ordinality as e(item, ord);

    if trim(coalesce(v_req ->> 'approver', '')) <> '' and cardinality(v_sheet) = 0 then
      insert into approvals (request_id, approver_id, approver, decision, comment, created_at)
      values (v_id, null, trim(v_req ->> 'approver'),
              case when v_status = 'Rejected' then 'reject' else 'approve' end,
              'Imported from spreadsheet', v_at);
    end if;

    if v_status in ('Ordered', 'Received') then
      insert into order_information (request_id, order_date, department_order_number, treasurer_notes, received_notes)
      values (v_id, v_date, trim(coalesce(v_req ->> 'ticket', '')), 'Imported from spreadsheet',
              case when v_status = 'Received' then trim(coalesce(v_req ->> 'received_notes', '')) else '' end);
    end if;

    insert into request_events (request_id, kind, actor_id, actor_name, changes, note)
    values (v_id, 'imported', auth.uid(), my_display_name(), v_sheet, left(coalesce(current_setting('onesolar.import_file', true), ''), 200));
    if v_status = 'Submitted' then   -- the team's approval rules, as for any order; nothing is approved by itself
      v_plan := compute_approval_plan(v_id);
      if v_plan ->> 'type' = 'auto' then v_plan := v_plan || '{"type": "any"}'; end if;
      update requests set approval_plan = v_plan where id = v_id;
    end if;

    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- Same as 048, plus: the file's name for the history.
create or replace function public.import_requests_once(p_requests jsonb, p_source_file text default '', p_allow_repeat boolean default false)
returns int
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_fp text := md5(coalesce(p_requests, 'null'::jsonb)::text);
  v_n  int;
begin
  perform require_permission('seasons.manage');
  perform refuse_repeat_import('requests', v_fp, p_allow_repeat);
  perform set_config('onesolar.import_file', left(coalesce(p_source_file, ''), 200), true);
  v_n := import_requests(p_requests);
  perform set_config('onesolar.import_file', '', true);
  insert into import_batches (kind, fingerprint, source_file, row_count, imported_by, imported_by_name)
  values ('requests', v_fp, left(coalesce(p_source_file, ''), 200), v_n, auth.uid(), my_display_name());
  return v_n;
end;
$$;

-- ---- 5. personal details go after a year -----------------------------------------------------------------------------
-- Exactly these columns, and nothing else:
--   notification_outbox  email, payload, error       of messages made more than a year ago
--   deleted_records      those three, in a deleted order's kept copy of its messages
--   removed_people       email                       of people removed more than a year ago
--   role_changes         target_email                of people whose account was deleted more than a year ago
-- Never what people wrote or did: comments, notes, items, orders, names, evaluations and history stay.
alter table public.notification_outbox add column if not exists details_cleared_at timestamptz;
create index if not exists notification_outbox_details_idx on public.notification_outbox (created_at) where details_cleared_at is null;

/** Runs with the Workbench's timed work (below). It takes nothing, and nobody can call it. */
create or replace function public.person_details_expire()
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c_before constant timestamptz := now() - interval '1 year';
begin
  update notification_outbox set email = '', payload = '{}', error = '', details_cleared_at = now()
  where created_at < c_before and details_cleared_at is null;

  update role_changes c set target_email = ''
  where c.target_email <> '' and c.changed_at < c_before and case
    when exists (select 1 from profiles where id = c.target_id) then exists (select 1 from profiles where id = c.target_id and deleted_at < c_before)
    -- a guest who never joined, or someone deleted before 142: no profile, so the last thing known about them counts
    else not exists (select 1 from role_changes l where l.target_id = c.target_id and l.changed_at >= c_before)
      and not exists (select 1 from removed_people r where lower(r.email) = lower(c.target_email) and r.removed_at >= c_before) end;

  update removed_people set email = '' where removed_at < c_before and email <> '';

  -- The same lines of the message log, in the kept copy of an order that was deleted (083, 107). The rest of the copy stays.
  update deleted_records d set children = jsonb_set(d.children, '{parts}', (
    select jsonb_agg(case when part ->> 't' <> 'notification_outbox' then part else jsonb_set(part, '{rows}', (
        select jsonb_agg(case when (line ->> 'created_at')::timestamptz >= c_before or line ->> 'details_cleared_at' is not null then line
                              else line || jsonb_build_object('email', '', 'payload', '{}'::jsonb, 'error', '', 'details_cleared_at', now()) end order by m)
        from jsonb_array_elements(part -> 'rows') with ordinality l(line, m))) end order by n)
    from jsonb_array_elements(d.children -> 'parts') with ordinality p(part, n)))
  where jsonb_path_exists(d.children, '$.parts[*] ? (@.t == "notification_outbox").rows[*]') and exists (
    select 1 from jsonb_path_query(d.children, '$.parts[*] ? (@.t == "notification_outbox").rows[*]') line
    where (line ->> 'created_at')::timestamptz < c_before and line ->> 'details_cleared_at' is null);
end;
$$;

-- Same as 061, plus the line that clears. If that fails, the rest of the timed work goes on.
create or replace function public.pm_run_scheduled()
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v jsonb := pmx_run_scheduled_base(); v_n int;
begin
  if coalesce((v ->> 'ran')::boolean, false) is false then return v; end if;
  begin
    perform person_details_expire();
  exception when others then
    raise warning 'Personal details weren''t cleared: %', sqlerrm;
  end;
  perform set_config('pm.system', '1', true);
  v_n := pmx_order_alerts();
  perform set_config('pm.system', '', true);
  return v || jsonb_build_object('order_alerts', v_n);
end;
$$;

-- Same as 124, except: a message without its text can't be sent again.
create or replace function public.retry_notification_anyway(p_id bigint)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform require_permission('site.admin');
  if exists (select 1 from notification_outbox where id = p_id and details_cleared_at is not null) then
    raise exception 'This message is over a year old, so its address and text were cleared.';
  end if;
  update notification_outbox set status = 'pending', attempts = 0, error = '', failed_at = null, maybe_arrived = false, send_after = now(), retried_at = now()
  where id = p_id and status = 'failed';
end;
$$;

-- ---- 6. links on an order --------------------------------------------------------------------------------------------
/** "amazon.com/…" and "N/A" stay fine. A browser skips spaces and control characters before "javascript:", so this does too. */
create or replace function public.request_item_link()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if regexp_replace(new.product_link, '[[:space:][:cntrl:]]', '', 'g') ~* '^(javascript|data|vbscript|blob):'
     and (tg_op = 'INSERT' or new.product_link is distinct from old.product_link) then
    raise exception 'The link for "%" isn''t a web address. It should start with https://.', left(new.item_name, 40);
  end if;
  return new;
end;
$$;
drop trigger if exists request_item_link on public.request_items;
create trigger request_item_link before insert or update of product_link on public.request_items
  for each row execute function public.request_item_link();

-- ---- 7. signed-out errors -------------------------------------------------------------------------------------------
-- 046, and 142: for signed-out pages, what's known is counted before the limit, the rest is counted as left out, and old ones go.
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

-- ---- 8. a deleted account is nobody to pick -------------------------------------------------------------------------
-- Same as 010, 053, 048 and 027, except: a deleted account is nobody to pick or to match by name.
create or replace function public.compute_approval_plan(p_request_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_req   jsonb := (select to_jsonb(r) from requests r where r.id = p_request_id);
  v_total numeric := request_total(p_request_id);
  v_rule  jsonb;
  v_type  text;
  v_people jsonb;
begin
  for v_rule in
    select * from jsonb_array_elements(coalesce((select value -> 'rules' from app_settings where key = 'workflow'), '[]'))
  loop
    continue when (v_rule -> 'disabled') = 'true'::jsonb;
    if rule_matches(v_rule -> 'when', v_req, v_total) then
      v_type := coalesce(v_rule #>> '{then,type}', 'any');
      v_people := coalesce(v_rule #> '{then,people}', '[]');
      -- "Specific people" with nobody listed (or nobody who still exists) falls back to any CE.
      v_people := coalesce((select jsonb_agg(p) from jsonb_array_elements_text(v_people) p where p::uuid in (select id from profiles where deleted_at is null)), '[]');
      if v_type = 'people' and jsonb_array_length(v_people) = 0 then v_type := 'any'; end if;
      return jsonb_build_object(
        'rule', coalesce(v_rule ->> 'name', 'Rule'),
        'type', case when v_type in ('auto', 'any', 'people') then v_type else 'any' end,
        'people', case when v_type = 'people' then v_people else '[]'::jsonb end,
        'needAll', v_type = 'people' and (v_rule #> '{then,needAll}') = 'true'::jsonb,
        'submitted_at', now());
    end if;
  end loop;
  return jsonb_build_object('rule', null, 'type', 'any', 'people', '[]'::jsonb, 'needAll', false, 'submitted_at', now());
end;
$$;

create or replace function public.eval_assign(p jsonb)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_type text := p ->> 'type_id';
  v_sk text := p ->> 'subject_kind'; v_sv text := p ->> 'subject_value';
  v_ek text := p ->> 'evaluator_kind'; v_ev text := p ->> 'evaluator_value';
  v_id uuid;
begin
  perform require_permission('evals.assign');
  if not exists (select 1 from eval_types where id = v_type) then raise exception 'That kind of eval doesn''t exist any more.'; end if;
  if not (coalesce(v_sk, '') in ('role', 'person') and coalesce(v_ek, '') in ('role', 'person')) then
    raise exception 'Choose a position or a person on both sides.';
  end if;
  if (v_sk = 'role' and not exists (select 1 from roles where key = v_sv and key not in ('guest', 'alumni')))
     or (v_ek = 'role' and not exists (select 1 from roles where key = v_ev and key not in ('guest', 'alumni'))) then
    raise exception 'That position doesn''t exist any more.';
  end if;
  if (v_sk = 'person' and not exists (select 1 from profiles where id::text = v_sv and deleted_at is null))
     or (v_ek = 'person' and not exists (select 1 from profiles where id::text = v_ev and deleted_at is null)) then
    raise exception 'That person''s account no longer exists.';
  end if;
  if v_sk = v_ek and v_sv = v_ev then raise exception 'Nobody evaluates themselves. Pick someone else.'; end if;
  insert into eval_assignments (type_id, subject_kind, subject_value, evaluator_kind, evaluator_value, created_by_name)
  values (v_type, v_sk, v_sv, v_ek, v_ev, coalesce(my_name(), ''))
  on conflict (type_id, subject_kind, subject_value, evaluator_kind, evaluator_value) do nothing
  returning id into v_id;
  return coalesce(v_id, (select id from eval_assignments where type_id = v_type and subject_kind = v_sk and subject_value = v_sv
                                                          and evaluator_kind = v_ek and evaluator_value = v_ev));
end;
$$;

create or replace function public.profile_for_name(p_name text)
returns uuid
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_key   text := name_key(p_name);
  v_first text := split_part(name_key(p_name), ' ', 1);
  v_rest  text := case when position(' ' in name_key(p_name)) > 0 then regexp_replace(name_key(p_name), '^.* ', '') else '' end;
  v_ids   uuid[];
  v_step  int;
begin
  if v_key = '' then return null; end if;
  for v_step in 1..4 loop
    select array_agg(p.id) into v_ids
    from profiles p, lateral (select name_key(p.full_name) k) n
    where n.k <> '' and p.deleted_at is null
      and exists (select 1 from profile_roles pr where pr.user_id = p.id and pr.role <> 'guest')
      and case v_step
      when 1 then n.k = v_key
      when 2 then v_rest <> '' and position(' ' in n.k) > 0 and first_last_key(p.full_name) = first_last_key(p_name)
      when 3 then length(v_rest) = 1 and split_part(n.k, ' ', 1) = v_first and position(' ' in n.k) > 0
                  and left(regexp_replace(n.k, '^.* ', ''), 1) = v_rest
      else v_rest = '' and split_part(n.k, ' ', 1) = v_first
    end;
    if cardinality(v_ids) = 1 then return v_ids[1]; end if;
    if cardinality(v_ids) > 1 then return null; end if; -- ambiguous: don't guess
  end loop;
  return null;
end;
$$;

create or replace function public.import_sponsor_cards(p_cards jsonb, p_source text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c        jsonb;
  v_id     uuid;
  v_ids    uuid[] := '{}';
  v_skip   text[] := '{}';
  v_name   text;
  v_season text;
  v_car    text;
  v_stage  text;
  v_email  text;
  v_amount text;
  v_desc   text;
  v_lead   uuid;
  v_pos    double precision := (select coalesce(max(position), 0) from sponsor_cards);
  v_first  text := (select value -> 'stages' -> 0 ->> 'key' from app_settings where key = 'sponsors');
  v_source text := left(trim(coalesce(p_source, '')), 120);
begin
  perform require_permission('sponsors.edit');
  if jsonb_typeof(p_cards) <> 'array' then raise exception 'Nothing to import.'; end if;
  if jsonb_array_length(p_cards) > 2000 then raise exception 'That''s more than 2000 sponsors. Split the file and import it in parts.'; end if;

  for c in select * from jsonb_array_elements(p_cards) loop
    v_name := left(trim(coalesce(c ->> 'name', '')), 120);
    continue when v_name = '';
    v_season := left(trim(coalesce(c ->> 'season', '')), 9);
    v_car := left(trim(coalesce(c ->> 'car', '')), 40);
    if exists (select 1 from sponsor_cards where lower(name) = lower(v_name) and season = v_season and car = v_car and not id = any(v_ids)) then
      v_skip := array_append(v_skip, v_name);
      continue;
    end if;

    v_stage := c ->> 'stage';
    if v_stage is null or not exists (
      select 1 from app_settings, jsonb_array_elements(value -> 'stages') s where key = 'sponsors' and s ->> 'key' = v_stage) then
      v_stage := v_first;
    end if;
    v_desc := left(coalesce(c ->> 'description', ''), 20000);
    v_email := trim(coalesce(c ->> 'contact_email', ''));
    if v_email <> '' and v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      v_desc := concat_ws(E'\n', nullif(v_desc, ''), 'Contact email: ' || v_email);
      v_email := '';
    end if;
    v_amount := nullif(trim(coalesce(c ->> 'amount', '')), '');
    if v_amount is not null and v_amount !~ '^-?\d{1,10}(\.\d{1,2})?$' then
      v_desc := concat_ws(E'\n', nullif(v_desc, ''), 'Amount: ' || v_amount);
      v_amount := null;
    end if;
    v_lead := null;
    if trim(coalesce(c ->> 'lead', '')) <> '' then
      select min(id::text)::uuid into v_lead from profiles where deleted_at is null and lower(trim(full_name)) = lower(trim(c ->> 'lead'))
      having count(*) = 1;
    end if;

    v_pos := v_pos + 1;
    insert into sponsor_cards (name, stage, position, season, car, kind, amount, priority, category, contacted_on, owner_id,
                               contact_name, contact_email, contact_phone, website, tags, description, playbook, follow_up, created_by)
    values (
      v_name, v_stage, v_pos, v_season, v_car, left(trim(coalesce(c ->> 'kind', '')), 60), v_amount::numeric,
      case when coalesce(c ->> 'priority', '') ~ '^[1-5]$' then (c ->> 'priority')::smallint end,
      left(trim(coalesce(c ->> 'category', '')), 80),
      case when coalesce(c ->> 'contacted_on', '') ~ '^\d{4}-\d{2}-\d{2}$' and (c ->> 'contacted_on')::date <= os_today() then (c ->> 'contacted_on')::date end,
      v_lead,
      left(trim(coalesce(c ->> 'contact_name', '')), 200), v_email, left(trim(coalesce(c ->> 'contact_phone', '')), 200),
      left(trim(coalesce(c ->> 'website', '')), 500),
      coalesce((select array_agg(distinct left(trim(t), 40)) from jsonb_array_elements_text(coalesce(c -> 'tags', '[]')) t where trim(t) <> ''), '{}'),
      v_desc, left(coalesce(c ->> 'playbook', ''), 20000),
      case when coalesce(c ->> 'follow_up', '') ~ '^\d{4}-\d{2}-\d{2}$' then (c ->> 'follow_up')::date end,
      auth.uid())
    returning id into v_id;
    v_ids := array_append(v_ids, v_id);
    perform log_sponsor_activity(v_id, 'created', case when v_source <> '' then 'Imported from ' || v_source else 'Imported' end);
  end loop;

  return jsonb_build_object('added', cardinality(v_ids), 'skipped', to_jsonb(v_skip));
end;
$$;

revoke execute on function public.person_account_deleted(), public.deleted_person_stays(), public.clean_person_name(text), public.sgaa_space_hidden(),
  public.person_details_expire(), public.request_item_link() from public, anon, authenticated;

select public.migration_done(142, '142_safer_accounts.sql');
