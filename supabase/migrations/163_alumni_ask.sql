select public.migration_begin(163);

-- =============================================================================
-- Alumni page: show alumni an idea, and let them offer to help
-- =============================================================================
--
--   1. What a need says: the idea in one sentence, why it matters, what's in the way, the one missing part, by when, and how it ended.
--   2. The public page is read only through sgaa_hub(). Its updates never carry an email address.
--   3. "Share with alumni" is for a Space's leads, Chief Engineers, Admins and people who edit the Alumni page. It always makes a draft.
--   4. An item that is archived or deleted takes its need down (a draft again), and whoever shared it is told.
--   5. Photos nothing uses are listed, so the page can delete the files.
--   6. "I can help" on the public page, without an account. The address is confirmed by a link before the team hears of it; limits against junk.
--   7. The team answers yes, not now or a question. A yes can become a sponsor card. Only what has arrived is counted.
--   8. How it ended, and one email to those who helped.
--   9. Offers lose their name, address and words after a year (142, 155).
--
--   sgaa_share_from_projects, sgaa_shared_from_projects, sgaa_save_need and sgaa_hub keep their arguments, so pages opened before this keep working.
-- =============================================================================

-- ---- 1. what a need says --------------------------------------------------------------------------------------------
alter table public.sgaa_needs
  add column if not exists why          text not null default '' check (length(why) <= 2000),
  add column if not exists blocker      text not null default '' check (length(blocker) <= 1000),
  add column if not exists missing      text not null default '' check (length(missing) <= 160),
  add column if not exists needed_by    date,
  add column if not exists fallback     text not null default '' check (length(fallback) <= 300),
  add column if not exists outcome      text not null default '' check (outcome in ('', 'helped', 'bought', 'dropped')),
  add column if not exists ask_outcome  boolean not null default false,   -- its item was finished: someone says how it ended
  add column if not exists item_gone    boolean not null default false,   -- shared from an item that was deleted
  add column if not exists published_by uuid references public.profiles(id) on delete set null;
-- Needs met before this: a note was a thank-you. The others only say "Sorted".
update public.sgaa_needs set outcome = 'helped' where status = 'met' and outcome = '' and met_note <> '';

-- One need for a whole Space, not counting what's left of deleted items.
drop index if exists public.sgaa_needs_one_per_project;
create unique index sgaa_needs_one_per_project on public.sgaa_needs (pm_project_id)
  where pm_project_id is not null and pm_item_id is null and status <> 'archived' and not item_gone;

-- ---- 2. reading -----------------------------------------------------------------------------------------------------
-- Signed out, only sgaa_hub() answers. Signed in, the tables are for the team.
revoke select on public.sgaa_needs, public.sgaa_updates, public.sgaa_update_images, public.sgaa_events from anon;
drop policy if exists "public" on public.sgaa_needs;
drop policy if exists "public" on public.sgaa_updates;
drop policy if exists "public" on public.sgaa_update_images;
drop policy if exists "public" on public.sgaa_events;
alter policy "readers" on public.sgaa_needs using ((select sgaa_can('sgaa.edit')) or (status in ('open', 'met') and (select is_member())));
alter policy "readers" on public.sgaa_updates using ((select sgaa_can('sgaa.edit')) or (published and (select is_member())));
alter policy "readers" on public.sgaa_update_images
  using ((select sgaa_can('sgaa.edit')) or ((select is_member()) and exists (select 1 from sgaa_updates u where u.id = update_id and u.published)));
alter policy "readers" on public.sgaa_events using ((select sgaa_can('sgaa.edit')) or (published and (select is_member())));

update public.sgaa_updates set author_name = '' where author_name like '%@%';

-- Same as 052, except: an update is signed with the writer's name or with nothing.
create or replace function public.sgaa_save_update(p_id uuid, p jsonb)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id  uuid := p_id;
  v_img jsonb;
  v_n   int := 0;
begin
  perform sgaa_require('sgaa.edit');
  if v_id is null then
    insert into sgaa_updates (title, author_id, author_name)
    values (coalesce(nullif(sgaa_text(p ->> 'title', 140), ''), 'Update'), auth.uid(),
            coalesce((select case when full_name like '%@%' then '' else full_name end from profiles where id = auth.uid()), ''))
    returning id into v_id;
  end if;
  update sgaa_updates set
    title      = coalesce(nullif(sgaa_text(p ->> 'title', 140), ''), title),
    body       = sgaa_text(coalesce(p ->> 'body', body), 10000),
    need_id    = case when p ? 'needId' then nullif(p ->> 'needId', '')::uuid else need_id end,
    pinned     = coalesce((p ->> 'pinned')::boolean, pinned),
    published  = coalesce((p ->> 'published')::boolean, published),
    updated_at = now()
  where id = v_id;
  if not found then raise exception 'That update no longer exists.'; end if;
  if p ? 'images' then
    if jsonb_array_length(coalesce(p -> 'images', '[]')) > 12 then raise exception 'Up to 12 photos per update.'; end if;
    delete from sgaa_update_images where update_id = v_id;
    for v_img in select * from jsonb_array_elements(coalesce(p -> 'images', '[]')) loop
      if coalesce(v_img ->> 'path', '') !~ '^updates/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$' then
        raise exception 'That photo wasn''t uploaded to SGAA.';
      end if;
      insert into sgaa_update_images (update_id, path, caption, sort) values (v_id, v_img ->> 'path', sgaa_text(v_img ->> 'caption', 200), v_n);
      v_n := v_n + 1;
    end loop;
  end if;
  return v_id;
end;
$$;

-- ---- 3. who may share, and how --------------------------------------------------------------------------------------
/** A lead of this Space (115), a Chief Engineer, an Admin, or someone who edits the Alumni page. */
create or replace function public.sgaa_shares_from(p_project uuid, p_user uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select p_user is not null and is_member(p_user) and (
    user_has_permission(p_user, 'sgaa.edit')
    or exists (select 1 from profile_roles where user_id = p_user and role in ('admin', eval_seed_key('ce')))
    or pmx_leads_space(p_project, p_user));
$$;

/** Refuses, in words, unless this person may put something from this Space on the Alumni page. */
create or replace function public.sgaa_require_share(p_project uuid)
returns void
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then raise exception 'You must be signed in.' using errcode = '42501'; end if;
  if not sgaa_shares_from(p_project, auth.uid()) then
    raise exception 'You can''t share this with alumni. A lead of this Space, a Chief Engineer or an Admin can.' using errcode = '42501';
  end if;
  if not p_project = any(pm_visible()) then
    raise exception 'You can''t share this: you can''t see it in the Workbench.' using errcode = '42501';
  end if;
  if (select visibility from pm_projects where id = p_project) <> 'team' and not 'edit' = any(pmx_caps_for(p_project, auth.uid())) then
    raise exception 'This is in a private Space. Ask someone who can edit it there to share it.' using errcode = '42501';
  end if;
end;
$$;

/** Does this person share anything at all? For uploading and clearing photos. */
create or replace function public.sgaa_shares()
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select auth.uid() is not null and is_member() and (sgaa_can('sgaa.edit')
    or exists (select 1 from profile_roles where user_id = auth.uid() and role in ('admin', eval_seed_key('ce')))
    or exists (select 1 from pm_projects p where p.archived_at is null and pmx_leads_space(p.id, auth.uid())));
$$;

-- 161's (pictures as words), except: who may share (above), and it is always a draft. Someone looks at the preview and publishes it.
create or replace function public.sgaa_share_from_projects(p_project uuid, p_item uuid, p_on boolean)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_item    pm_items;
  v_project pm_projects;
  v_need    sgaa_needs;
begin
  if auth.uid() is null then raise exception 'You must be signed in.' using errcode = '42501'; end if;
  if p_item is not null then
    select * into v_item from pm_items where id = p_item;
    if v_item.id is null then raise exception 'That work item no longer exists.'; end if;
    p_project := v_item.project_id;
  end if;
  select * into v_project from pm_projects where id = p_project;
  if v_project.id is null then raise exception 'That project no longer exists.'; end if;

  if p_item is not null then select * into v_need from sgaa_needs where status <> 'archived' and pm_item_id = p_item;
  else select * into v_need from sgaa_needs where status <> 'archived' and pm_project_id = p_project and pm_item_id is null and not item_gone; end if;

  if not p_on then   -- taking it off needs no more than being one of them
    if not sgaa_shares_from(p_project, auth.uid()) then perform sgaa_require_share(p_project); end if;
    if v_need.id is null then return null; end if;
    if v_need.published_at is null then delete from sgaa_needs where id = v_need.id;
    else update sgaa_needs set status = 'archived', updated_by = auth.uid(), updated_at = now() where id = v_need.id;
    end if;
    return null;
  end if;
  perform sgaa_require_share(p_project);
  if v_need.id is not null then return v_need.id; end if;

  insert into sgaa_needs (title, summary, subsystem, pm_project_id, pm_item_id, status, created_by, updated_by)
  values (left(coalesce(v_item.title, v_project.name), 120),
          left(regexp_replace(os_plain_text(coalesce(v_item.description, v_project.description, '')), '\s+', ' ', 'g'), 300),
          coalesce((select left(name, 80) from org_subsystems where id = v_project.subsystem_id and v_project.visibility = 'team'), ''),
          p_project, p_item, 'draft', auth.uid(), auth.uid())
  returning * into v_need;
  return v_need.id;
end;
$$;

/** Whether a Space or item is shared. Same as 052, except: only for people who may share it. */
create or replace function public.sgaa_shared_from_projects(p_project uuid, p_item uuid)
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  select case when auth.uid() is null or not sgaa_shares_from(coalesce((select project_id from pm_items where id = p_item), p_project), auth.uid()) then null else (
    select jsonb_build_object('id', id, 'status', status) from sgaa_needs
    where status <> 'archived' and case when p_item is not null then pm_item_id = p_item
      else pm_project_id = p_project and pm_item_id is null and not item_gone end) end;
$$;

/** For the "Show alumni" page and the item's menu: may I, and what's there now. Null: not theirs to share. */
create or replace function public.sgaa_ask_of(p_item uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_item pm_items;
  v_need sgaa_needs;
  v_ok   boolean;
begin
  select * into v_item from pm_items where id = p_item;
  if v_item.id is null or auth.uid() is null or not v_item.project_id = any(pm_visible()) or not sgaa_shares_from(v_item.project_id, auth.uid()) then return null; end if;
  select visibility = 'team' or 'edit' = any(pmx_caps_for(id, auth.uid())) into v_ok from pm_projects where id = v_item.project_id;
  if not v_ok then return null; end if;
  select * into v_need from sgaa_needs where pm_item_id = p_item and status <> 'archived';
  return jsonb_build_object('may', true,
    'subsystem', (select s.name from pm_projects p join org_subsystems s on s.id = p.subsystem_id where p.id = v_item.project_id and p.visibility = 'team'),
    'need', case when v_need.id is not null then jsonb_build_object('id', v_need.id, 'status', v_need.status, 'title', v_need.title, 'summary', v_need.summary,
      'why', v_need.why, 'blocker', v_need.blocker, 'missing', v_need.missing, 'cost', v_need.cost_estimate, 'neededBy', v_need.needed_by,
      'fallback', v_need.fallback, 'body', v_need.body, 'photo', v_need.photo_path, 'subsystem', v_need.subsystem, 'kind', v_need.kind,
      'outcome', v_need.outcome, 'metNote', v_need.met_note, 'seen', v_need.updated_at) end);
end;
$$;

/** The "Show alumni" page: save the draft, or publish it (status "open"). */
create or replace function public.sgaa_save_ask(p_item uuid, p jsonb)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_item pm_items;
  v_need sgaa_needs;
  v_id   uuid;
  v_status text := coalesce(p ->> 'status', 'draft');
begin
  select * into v_item from pm_items where id = p_item;
  if v_item.id is null then raise exception 'That work item no longer exists.'; end if;
  perform sgaa_require_share(v_item.project_id);
  if v_status not in ('draft', 'open') then raise exception 'Unknown status "%".', v_status; end if;
  v_id := sgaa_share_from_projects(null, p_item, true);
  select * into v_need from sgaa_needs where id = v_id for update;
  if nullif(p ->> 'seen', '') is not null and (p ->> 'seen')::timestamptz <> v_need.updated_at then
    raise exception 'Someone else changed this while you were writing. Reload to see it.' using errcode = 'OS409';
  end if;
  if v_status = 'open' then
    if v_item.archived_at is not null then raise exception 'This item is archived. Restore it first.'; end if;
    if sgaa_text(p ->> 'title', 120) = '' then raise exception 'Give it a title.' using errcode = 'OS428'; end if;
    if sgaa_text(p ->> 'summary', 300) = '' then raise exception 'Say in one sentence what''s cool about it.' using errcode = 'OS428'; end if;
    if sgaa_text(p ->> 'missing', 160) = '' then raise exception 'Say what would help.' using errcode = 'OS428'; end if;
  end if;
  perform sgaa_put_need(v_id, (p - 'contactId' - 'sort' - 'urgency' - 'outcome' - 'metNote' - 'quantity') || jsonb_build_object('status', v_status));
  return v_id;
end;
$$;

/** The words of a need, for the two functions that save one. Each checks who may first. */
create or replace function public.sgaa_put_need(p_id uuid, p jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_old    sgaa_needs;
  v_status text := coalesce(nullif(p ->> 'status', ''), 'draft');
  v_cost   numeric;
  v_by     date;
begin
  select * into v_old from sgaa_needs where id = p_id for update;
  begin
    v_cost := nullif(trim(replace(replace(coalesce(p ->> 'cost', ''), ',', ''), '$', '')), '')::numeric;
  exception when others then
    raise exception 'The rough cost has to be a number.';
  end;
  begin
    v_by := nullif(p ->> 'neededBy', '')::date;
  exception when others then
    raise exception 'Choose the day it''s needed by.';
  end;
  if coalesce(p ->> 'photo', '') <> '' and p ->> 'photo' <> v_old.photo_path and p ->> 'photo' !~ '^needs/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,120}$' then
    raise exception 'That photo wasn''t uploaded here.';
  end if;
  if coalesce(p ->> 'outcome', '') not in ('', 'helped', 'bought', 'dropped') then raise exception 'Unknown ending.'; end if;
  update sgaa_needs set
    title         = sgaa_text(coalesce(p ->> 'title', title), 120),
    summary       = sgaa_text(coalesce(p ->> 'summary', summary), 300),
    why           = sgaa_text(coalesce(p ->> 'why', why), 2000),
    blocker       = sgaa_text(coalesce(p ->> 'blocker', blocker), 1000),
    missing       = sgaa_text(coalesce(p ->> 'missing', missing), 160),
    needed_by     = case when p ? 'neededBy' then v_by else needed_by end,
    fallback      = sgaa_text(coalesce(p ->> 'fallback', fallback), 300),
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
    -- a page opened before this has no "how did it end": its thank-you note says it
    outcome       = case when v_status not in ('met', 'archived') then '' when p ? 'outcome' then p ->> 'outcome'
                         when outcome = '' and sgaa_text(coalesce(p ->> 'metNote', met_note), 300) <> '' then 'helped' else outcome end,
    ask_outcome   = ask_outcome and v_status = 'met' and coalesce(p ->> 'outcome', '') = '',
    published_at  = case when v_status in ('open', 'met') then coalesce(published_at, now()) else published_at end,
    published_by  = case when v_status in ('open', 'met') and v_old.status not in ('open', 'met') then auth.uid() else published_by end,
    met_at        = case when v_status = 'met' then coalesce(met_at, now()) when v_status = 'open' then null else met_at end,
    updated_by    = auth.uid(),
    updated_at    = clock_timestamp()
  where id = p_id;
  if (select length(trim(title)) from sgaa_needs where id = p_id) = 0 then raise exception 'Give the need a title.'; end if;
end;
$$;

-- Same as 142; the words are saved by sgaa_put_need.
create or replace function public.sgaa_save_need(p_id uuid, p jsonb)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id     uuid := p_id;
  v_status text := coalesce(nullif(p ->> 'status', ''), 'draft');
  v_old    sgaa_needs;
begin
  perform sgaa_require('sgaa.edit');
  if v_status not in ('draft', 'open', 'met', 'archived') then raise exception 'Unknown status "%".', v_status; end if;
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
  perform sgaa_put_need(v_id, p);
  return v_id;
end;
$$;

-- ---- 4. archived or deleted ------------------------------------------------------------------------------------------
-- One more kind of notice, next to whichever there are by now (the way 162 does it).
do $$
declare v_kinds text;
begin
  select string_agg(distinct quote_literal(m[1]), ', ') into v_kinds from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') m
  where c.conname = 'os_notices_kind_check' and c.conrelid = 'public.os_notices'::regclass and m[1] <> 'alumni';
  if v_kinds is null then raise exception 'os_notices has no list of kinds to add to'; end if;
  alter table public.os_notices drop constraint os_notices_kind_check;
  execute format('alter table public.os_notices add constraint os_notices_kind_check check (kind in (%s, %L))', v_kinds, 'alumni');
end $$;

/** Off the public page, a draft again; whoever shared or published it is told. */
create or replace function public.sgaa_take_down(p_need uuid, p_why text)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n sgaa_needs;
begin
  update sgaa_needs set status = 'draft', ask_outcome = false, updated_at = clock_timestamp() where id = p_need and status in ('open', 'met') returning * into n;
  if n.id is null then return; end if;
  insert into os_notices (user_id, kind, ref_id, actor_name, title, body)
  select distinct u, 'alumni', n.id, coalesce(my_display_name(), ''), format('"%s" is off the Alumni page', n.title), p_why
  from unnest(array[n.created_by, n.published_by]) u where u is not null and is_member(u)
  on conflict (user_id, kind, ref_id) do update
    set created_at = now(), read_at = null, actor_name = excluded.actor_name, title = excluded.title, body = excluded.body;
end;
$$;

create or replace function public.sgaa_item_away()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_need uuid;
begin
  for v_need in select id from sgaa_needs where pm_item_id = old.id and status <> 'archived' loop
    perform sgaa_take_down(v_need, case when tg_op = 'DELETE' then 'Its work item was deleted. The words are kept as a draft.'
      else 'Its work item was archived. It is a draft now, and can be published again once the item is restored.' end);
    if tg_op = 'DELETE' then update sgaa_needs set item_gone = true, pm_item_id = null where id = v_need; end if;
  end loop;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
drop trigger if exists sgaa_item_archived on public.pm_items;
create trigger sgaa_item_archived after update of archived_at on public.pm_items for each row
  when (old.archived_at is null and new.archived_at is not null) execute function public.sgaa_item_away();
drop trigger if exists sgaa_item_deleted on public.pm_items;
create trigger sgaa_item_deleted before delete on public.pm_items for each row execute function public.sgaa_item_away();

-- Same as 052, except: finishing the item asks how it ended, and thanks nobody by itself.
create or replace function public.sgaa_item_changed()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.category is distinct from old.category then
    if new.category = 'done' then
      update sgaa_needs set status = 'met', met_at = now(), outcome = '', ask_outcome = true, updated_at = clock_timestamp() where pm_item_id = new.id and status = 'open';
    elsif old.category = 'done' then
      update sgaa_needs set status = 'open', met_at = null, outcome = '', ask_outcome = false, updated_at = clock_timestamp() where pm_item_id = new.id and status = 'met';
    end if;
  end if;
  return null;
end;
$$;

-- ---- 5. photos --------------------------------------------------------------------------------------------------------
-- An archived need lets go of its photo.
create or replace function public.sgaa_archived_photo()
returns trigger
language plpgsql set search_path = public, pg_temp
as $$ begin new.photo_path := ''; return new; end; $$;
drop trigger if exists sgaa_archived_photo on public.sgaa_needs;
create trigger sgaa_archived_photo before update on public.sgaa_needs for each row when (new.status = 'archived' and new.photo_path <> '')
  execute function public.sgaa_archived_photo();
update public.sgaa_needs set photo_path = '' where status = 'archived' and photo_path <> '';

create or replace function public.sgaa_photo_used(p_path text)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select exists (select 1 from sgaa_needs where photo_path = p_path) or exists (select 1 from sgaa_update_images where path = p_path) $$;

/** Which of these files nothing uses. For editors also every file over a day old that nothing uses (a form that was closed without saving). */
create or replace function public.sgaa_photos_unused(p_paths text[])
returns text[]
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_old text[] := '{}';
begin
  if not sgaa_shares() then raise exception 'Only people who share with alumni can do this.' using errcode = '42501'; end if;
  if sgaa_can('sgaa.edit') and to_regclass('storage.objects') is not null then
    execute $q$ select coalesce(array_agg(name), '{}') from (select name from storage.objects where bucket_id = 'sgaa' and created_at < now() - interval '1 day'
      and not public.sgaa_photo_used(name) limit 100) x $q$ into v_old;
  end if;
  return array(select distinct x from unnest(coalesce(p_paths, '{}') || v_old) x where x ~ '^(needs|updates)/' and not sgaa_photo_used(x));
end;
$$;

do $storage$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  execute 'drop policy if exists "sgaa: upload" on storage.objects';
  execute 'drop policy if exists "sgaa: delete" on storage.objects';
  execute 'drop policy if exists "sgaa: find" on storage.objects';
  execute $p$ create policy "sgaa: upload" on storage.objects for insert to authenticated with check (bucket_id = 'sgaa' and (
    (split_part(name, '/', 1) in ('needs', 'updates') and (select public.sgaa_can('sgaa.edit')))
    or (split_part(name, '/', 1) = 'needs' and (select public.sgaa_shares())))) $p$;
  execute $p$ create policy "sgaa: delete" on storage.objects for delete to authenticated using (bucket_id = 'sgaa' and (
    (select public.sgaa_can('sgaa.edit')) or ((select public.sgaa_shares()) and not public.sgaa_photo_used(name)))) $p$;
  -- Supabase only deletes a file the person may also find. (Anyone can open a photo by its address: the bucket is public.)
  execute $p$ create policy "sgaa: find" on storage.objects for select to authenticated using (bucket_id = 'sgaa' and (select public.sgaa_shares())) $p$;
end
$storage$;

-- ---- 6. "I can help" -------------------------------------------------------------------------------------------------------
-- Nobody reads this table directly: it holds the addresses of people outside the team.
create table if not exists public.sgaa_offers (
  id           uuid primary key default gen_random_uuid(),
  need_id      uuid not null references public.sgaa_needs(id) on delete cascade,
  from_id      uuid references public.profiles(id) on delete set null,   -- signed in; null: from the public form
  from_alum    boolean not null default false,
  name         text not null check (length(name) <= 80),
  email        text not null check (length(email) <= 254),
  kind         text not null check (kind in ('money', 'part', 'discount', 'intro', 'machine', 'advice')),
  amount       numeric(12, 2) check (amount > 0),
  detail       text not null default '' check (length(detail) <= 200),    -- which part, which company, which machine
  terms        text not null default '' check (terms in ('', 'gift', 'loan')),
  note         text not null default '' check (length(note) <= 1000),
  thank_ok     boolean not null default false,                            -- "you may thank me by name"
  -- unconfirmed: the address isn't confirmed; refused: its owner said it wasn't them; then new → question / yes / no
  state        text not null default 'unconfirmed' check (state in ('unconfirmed', 'refused', 'new', 'question', 'yes', 'no')),
  token_hash   text not null default '',
  link_sent_at timestamptz,
  confirmed_at timestamptz,
  answer       text not null default '' check (length(answer) <= 2000),
  answered_by  uuid references public.profiles(id) on delete set null,
  answered_at  timestamptz,
  arrived_at   timestamptz,
  sponsor_card_id uuid references public.sponsor_cards(id) on delete set null,
  told_at      timestamptz,                                               -- "What your help became" was sent
  created_at   timestamptz not null default now()
);
create index if not exists sgaa_offers_need on public.sgaa_offers (need_id);
create index if not exists sgaa_offers_email on public.sgaa_offers (email, created_at);
create index if not exists sgaa_offers_token on public.sgaa_offers (token_hash) where token_hash <> '';
create index if not exists sgaa_offers_card on public.sgaa_offers (sponsor_card_id) where sponsor_card_id is not null;
alter table public.sgaa_offers enable row level security;
revoke all on public.sgaa_offers from anon, authenticated;

/** Can the site send email now? */
create or replace function public.sgaa_mail_on()
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select (value -> 'enabled') = 'true'::jsonb from app_settings where key = 'notifications'), false) $$;

/** Offers whose address nobody confirmed are gone after three days. */
create or replace function public.sgaa_offers_tidy()
returns void
language sql security definer set search_path = public, pg_temp
as $$ delete from sgaa_offers where state in ('unconfirmed', 'refused') and created_at < now() - interval '3 days' $$;

/**
 * Offer to help with a need. Signed in: it goes to the team right away, with the name and address of the account. Signed out: the
 * address gets a link first, and the team hears of it once that is opened. At most one such email per address per day.
 * Limits: 5 offers a day per address, 20 unconfirmed a day per need, 60 a day from people who aren't signed in, 40 emails with a link a day.
 */
create or replace function public.sgaa_offer(p jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_need   sgaa_needs;
  v_me     profiles;
  v_name   text := regexp_replace(sgaa_text(p ->> 'name', 80), '\s+', ' ', 'g');
  v_email  text := lower(trim(coalesce(p ->> 'email', '')));
  v_kind   text := coalesce(p ->> 'kind', '');
  v_amount numeric;
  v_token  text;
  v_day    constant timestamptz := now() - interval '1 day';
  v_check  constant jsonb := '{"sent": false, "check": true}';
begin
  if coalesce(p ->> 'website', '') <> '' then return v_check; end if;   -- a box people don't see
  select * into v_need from sgaa_needs where id::text = p ->> 'need' and status = 'open';
  if v_need.id is null then raise exception 'This isn''t looking for help anymore.'; end if;
  if v_kind not in ('money', 'part', 'discount', 'intro', 'machine', 'advice') then raise exception 'Choose how you could help.'; end if;
  begin
    v_amount := case when v_kind = 'money' then nullif(trim(replace(replace(coalesce(p ->> 'amount', ''), ',', ''), '$', '')), '')::numeric end;
  exception when others then
    raise exception 'The amount has to be a number.';
  end;
  if v_amount is not null and (v_amount <= 0 or v_amount > 1000000) then raise exception 'The amount has to be a number.'; end if;
  if v_kind <> 'money' and sgaa_text(p ->> 'detail', 200) = '' and sgaa_text(p ->> 'note', 1000) = '' then raise exception 'Say in a few words what you could do.'; end if;

  if auth.uid() is not null then
    select * into v_me from profiles where id = auth.uid();
    if v_me.id is null or not exists (select 1 from auth.users where id = auth.uid() and email_confirmed_at is not null) then
      raise exception 'Confirm your email address first.' using errcode = '42501';
    end if;
    v_email := lower(v_me.email);
    v_name := left(case when coalesce(v_me.full_name, '') = '' then split_part(v_me.email, '@', 1) else v_me.full_name end, 80);
  else
    if v_name = '' then raise exception 'Tell us your name.'; end if;
    if v_email !~ '^[^\s@<>",;:]+@[^\s@<>",;:]+\.[^\s@<>",;:]+$' or length(v_email) > 254 then raise exception 'That email address doesn''t look right.'; end if;
    if not sgaa_mail_on() then raise exception 'This form can''t send email right now. Please try again later.'; end if;
  end if;

  perform pg_advisory_xact_lock(hashtext('sgaa_offer'));   -- one at a time, so the limits hold
  perform sgaa_offers_tidy();
  if (select count(*) from sgaa_offers where email = v_email and created_at > v_day) >= 5 then
    raise exception 'That''s a lot of offers in one day. Please try again tomorrow.';
  end if;
  if v_me.id is null then
    if exists (select 1 from sgaa_offers where email = v_email and state = 'refused') then return v_check; end if;
    if (select count(*) from sgaa_offers where need_id = v_need.id and state = 'unconfirmed' and created_at > v_day) >= 20
       or (select count(*) from sgaa_offers where from_id is null and created_at > v_day) >= 60 then
      raise exception 'The form is getting more offers than it can take today. Please try again tomorrow.';
    end if;
    if not exists (select 1 from sgaa_offers where email = v_email and link_sent_at > v_day) then
      if (select count(*) from sgaa_offers where link_sent_at > v_day) >= 40 then
        raise exception 'The form is getting more offers than it can take today. Please try again tomorrow.';
      end if;
      v_token := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
    end if;
  end if;

  insert into sgaa_offers (need_id, from_id, from_alum, name, email, kind, amount, detail, terms, note, thank_ok, state, confirmed_at, token_hash, link_sent_at)
  values (v_need.id, v_me.id, v_me.id is not null and sgaa_is_alum(), v_name, v_email, v_kind, v_amount, sgaa_text(p ->> 'detail', 200),
          case when v_kind in ('part', 'machine') and p ->> 'terms' in ('gift', 'loan') then p ->> 'terms' else '' end,
          sgaa_text(p ->> 'note', 1000), coalesce(p ->> 'thank', '') = 'true',
          case when v_me.id is null then 'unconfirmed' else 'new' end, case when v_me.id is not null then now() end,
          coalesce(encode(sha256(convert_to(v_token, 'UTF8')), 'hex'), ''), case when v_token is not null then now() end);
  if v_me.id is not null then return '{"sent": true, "check": false}'; end if;
  if v_token is not null then
    -- nothing the sender typed goes in this email: it could be going to somebody else
    insert into notification_outbox (event, email, channel, payload) values ('sgaa_confirm', v_email, 'email',
      jsonb_build_object('what', v_need.title, 'app_path', 'sgaa/#/confirm/' || v_token));
  end if;
  return v_check;
end;
$$;

/** The link in that email. 'look': what is waiting for this address; 'yes': send it to the team; 'no': it wasn't me. Null: the link is used up or too old. */
create or replace function public.sgaa_offer_link(p_token text, p_do text)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o      sgaa_offers;
  v_list jsonb;
begin
  if length(coalesce(p_token, '')) <> 64 then return null; end if;
  select * into o from sgaa_offers where token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex') and link_sent_at > now() - interval '3 days';
  if o.id is null or o.state = 'refused' then return null; end if;
  select coalesce(jsonb_agg(jsonb_build_object('need', n.title, 'needId', n.id, 'kind', x.kind, 'amount', x.amount, 'detail', x.detail, 'note', x.note, 'name', x.name) order by x.created_at), '[]')
    into v_list from sgaa_offers x join sgaa_needs n on n.id = x.need_id where x.email = o.email and x.state = 'unconfirmed';
  if p_do = 'yes' then
    update sgaa_offers set state = 'new', confirmed_at = now() where email = o.email and state = 'unconfirmed';
  elsif p_do = 'no' then
    delete from sgaa_offers where email = o.email and state = 'unconfirmed' and id <> o.id;
    -- kept three days without its words, so the same address gets no more of these
    update sgaa_offers set state = 'refused', name = '', note = '', detail = '', amount = null where id = o.id and state = 'unconfirmed';
  end if;
  return jsonb_build_object('offers', v_list);
end;
$$;

-- ---- 7. the team's answer --------------------------------------------------------------------------------------------------
/**
 * Who is asked to answer (Inbox): the Space's lead, the leads of its subsystem, whoever shared or published it, and the need's contact.
 * With none of them on the team: the division's Chief Engineers, and then the people who edit the Alumni page.
 */
create or replace function public.sgaa_answerers(p_need uuid)
returns uuid[]
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  n     sgaa_needs;
  v_who uuid[];
begin
  select * into n from sgaa_needs where id = p_need;
  if n.id is null then return '{}'; end if;
  v_who := array(select distinct u from (
      select lead_id as u from pm_projects where id = n.pm_project_id
      union all select r.user_id from profile_roles r where r.role = eval_seed_key('subsystem_lead') and pmx_leads_space(n.pm_project_id, r.user_id)
      union all select unnest(array[n.created_by, n.published_by])
      union all select user_id from sgaa_contacts where id = n.contact_id and active) x where u is not null and is_member(u));
  if v_who = '{}' then
    v_who := array(select r.user_id from profile_roles r where r.role = eval_seed_key('ce') and pmx_leads_space(n.pm_project_id, r.user_id));
  end if;
  if v_who = '{}' then v_who := array(select u from unnest(users_with_permission('sgaa.edit')) u where is_member(u)); end if;
  return v_who;
end;
$$;

/** May they read and answer the offers on this need? Those asked, the Space's leads, and people who see alumni messages. */
create or replace function public.sgaa_may_answer(p_need uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select auth.uid() is not null and is_member() and exists (select 1 from sgaa_needs n where n.id = p_need
    and (sgaa_can('sgaa.messages') or pmx_leads_space(n.pm_project_id, auth.uid()) or auth.uid() = any(sgaa_answerers(n.id))));
$$;

create or replace function public.sgaa_require_answer(p_need uuid)
returns void
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then raise exception 'You must be signed in.' using errcode = '42501'; end if;
  if not coalesce(sgaa_may_answer(p_need), false) then
    raise exception 'Offers are for the leads of that Space and the people who see alumni messages.' using errcode = '42501';
  end if;
end;
$$;

/** Has it arrived? Someone said so, or its sponsor card is Received (or past it). */
create or replace function public.sgaa_arrived(o public.sgaa_offers)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select o.state = 'yes' and (o.arrived_at is not null
  or exists (select 1 from sponsor_cards c where c.id = o.sponsor_card_id and sponsor_stage_kind(c.stage) in ('received', 'done'))) $$;

/** One need with its offers, for the team. Unconfirmed ones aren't there. */
create or replace function public.sgaa_offers_of(p_need uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not coalesce(sgaa_may_answer(p_need), false) then return null; end if;
  return (select jsonb_build_object('id', n.id, 'title', n.title, 'status', n.status, 'outcome', n.outcome, 'metNote', n.met_note, 'missing', n.missing,
      'itemId', n.pm_item_id, 'item', (select i.key from pm_items i where i.id = n.pm_item_id and i.project_id = any(pm_visible())),
      'canShare', n.pm_item_id is not null and sgaa_shares_from(n.pm_project_id, auth.uid()), 'canEdit', sgaa_can('sgaa.edit'),
      'canCard', has_permission('sponsors.edit'), 'mail', sgaa_mail_on(),
      'offers', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name, 'email', o.email, 'alum', o.from_alum, 'kind', o.kind, 'amount', o.amount,
          'detail', o.detail, 'terms', o.terms, 'note', o.note, 'thank', o.thank_ok, 'state', o.state, 'answer', o.answer, 'answeredAt', o.answered_at,
          'answeredBy', (select full_name from profiles where id = o.answered_by), 'at', o.confirmed_at, 'arrived', sgaa_arrived(o), 'said', o.arrived_at is not null,
          'card', o.sponsor_card_id, 'told', o.told_at is not null) order by (o.state <> 'new'), o.confirmed_at desc)
        from sgaa_offers o where o.need_id = n.id and o.state not in ('unconfirmed', 'refused')), '[]'))
    from sgaa_needs n where n.id = p_need);
end;
$$;

/** Yes, not now, or a question. Emailed to them; their reply goes to the person who answered. p_was: the state the page showed. Returns whether it was emailed. */
create or replace function public.sgaa_answer_offer(p_id uuid, p_answer text, p_note text, p_was text)
returns boolean
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o      sgaa_offers;
  n      sgaa_needs;
  v_me   profiles;
  v_give text := nullif((select value ->> 'giveUrl' from app_settings where key = 'sgaa'), '');
begin
  select * into o from sgaa_offers where id = p_id and state not in ('unconfirmed', 'refused') for update;
  if o.id is null then raise exception 'That offer isn''t there anymore.'; end if;
  perform sgaa_require_answer(o.need_id);
  if p_answer not in ('yes', 'no', 'question') then raise exception 'Choose an answer.'; end if;
  if o.state <> p_was then
    raise exception '% answered this already. Reload to see it.', coalesce((select nullif(full_name, '') from profiles where id = o.answered_by), 'Someone') using errcode = 'OS409';
  end if;
  if o.state = p_answer and p_answer <> 'question' then return false; end if;
  if p_answer = 'question' and sgaa_text(p_note, 2000) = '' then raise exception 'Write your question first.' using errcode = 'OS428'; end if;
  if p_answer = 'no' and (o.arrived_at is not null or o.sponsor_card_id is not null) then raise exception 'This one is already arranged.'; end if;
  update sgaa_offers set state = p_answer, answer = sgaa_text(p_note, 2000), answered_by = auth.uid(), answered_at = now() where id = p_id;
  if o.email = '' or not sgaa_mail_on() then return false; end if;
  select * into n from sgaa_needs where id = o.need_id;
  select * into v_me from profiles where id = auth.uid();
  insert into notification_outbox (event, email, channel, payload) values ('sgaa_answer', o.email, 'email', jsonb_build_object(
    'recipient_name', o.name, 'from_name', coalesce(nullif(v_me.full_name, ''), 'Solar Gators'), 'reply_to', v_me.email, 'what', n.title, 'answer', p_answer,
    'details', concat_ws(E'\n', case p_answer when 'yes' then 'Yes please, we''d love your help with "' || n.title || '".'
        when 'no' then 'Thank you for offering to help with "' || n.title || '". Not now: ' || case when n.status = 'open' then 'we''re going another way with it.' else 'it''s sorted.' end
        else 'Thank you for offering to help with "' || n.title || '". We have a question:' end,
      nullif(sgaa_text(p_note, 2000), ''),
      case when p_answer = 'yes' and o.kind = 'money' and v_give is not null then 'You can give here, through the University of Florida Foundation: ' || v_give
           when p_answer = 'yes' and o.kind = 'part' and sgaa_text(p_note, 2000) = '' then 'Please don''t ship anything yet. Reply, and we''ll agree on where it should go.' end),
    'app_path', case when n.status = 'open' then 'sgaa/#/need/' || n.id else 'sgaa/#/' end));
  return true;
end;
$$;

/** It arrived (or: not yet after all). Only what arrived is counted on the public page. */
create or replace function public.sgaa_offer_arrived(p_id uuid, p_on boolean)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare o sgaa_offers;
begin
  select * into o from sgaa_offers where id = p_id for update;
  if o.id is null then raise exception 'That offer isn''t there anymore.'; end if;
  perform sgaa_require_answer(o.need_id);
  if o.state <> 'yes' then raise exception 'Answer yes first.'; end if;
  if o.told_at is not null and not p_on then raise exception 'They were already thanked for it.'; end if;
  update sgaa_offers set arrived_at = case when p_on then coalesce(arrived_at, now()) end where id = p_id;
end;
$$;

/** A sponsor card from a yes, without typing it again. Pressed twice: the same card. */
create or replace function public.sgaa_offer_card(p_id uuid)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o        sgaa_offers;
  n        sgaa_needs;
  v_stage  text;
  v_id     uuid;
begin
  select * into o from sgaa_offers where id = p_id for update;
  if o.id is null then raise exception 'That offer isn''t there anymore.'; end if;
  perform sgaa_require_answer(o.need_id);
  perform require_permission('sponsors.edit');
  if o.state <> 'yes' then raise exception 'Answer yes first.'; end if;
  if o.kind = 'advice' then raise exception 'Advice doesn''t need a sponsor card.'; end if;
  if o.sponsor_card_id is not null then return o.sponsor_card_id; end if;
  select * into n from sgaa_needs where id = o.need_id;
  -- promised, unless it's an introduction: then nobody has asked that company yet
  select s ->> 'key' into v_stage from app_settings, jsonb_array_elements(value -> 'stages') with ordinality x(s, i)
  where key = 'sponsors' and s ->> 'kind' = 'open' and o.kind <> 'intro' and (s ->> 'key') || ' ' || (s ->> 'label') ~* 'commit|pledge|promis' order by i limit 1;
  v_id := save_sponsor_card(null, jsonb_strip_nulls(jsonb_build_object(
    'name', case when o.kind in ('intro', 'discount') and o.detail <> '' then left(o.detail, 120) else o.name end, 'stage', v_stage,
    'kind', case o.kind when 'money' then 'Donation' when 'discount' then 'Discount' when 'intro' then 'Sponsorship' else 'In-kind (parts or services)' end,
    'amount', o.amount::text, 'contact_name', o.name, 'contact_email', nullif(o.email, ''), 'tags', '["alumni"]'::jsonb,
    'description', concat_ws(E'\n', 'Offered on the Alumni page for: ' || n.title, nullif(o.detail, ''), case o.terms when 'loan' then 'A loan, not a gift.' end, nullif(o.note, '')))));
  update sgaa_offers set sponsor_card_id = v_id where id = p_id;
  return v_id;
end;
$$;

-- ---- 8. endings ---------------------------------------------------------------------------------------------------------------
/** How it ended: an alum helped, the team bought it itself, or it isn't needed. */
create or replace function public.sgaa_end_need(p_need uuid, p_outcome text, p_note text)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n sgaa_needs;
begin
  select * into n from sgaa_needs where id = p_need for update;
  if n.id is null then raise exception 'That need no longer exists.'; end if;
  perform sgaa_require_answer(p_need);
  if n.status not in ('open', 'met') then raise exception 'It isn''t on the Alumni page.'; end if;
  if coalesce(p_outcome, '') not in ('helped', 'bought', 'dropped') then raise exception 'Say how it ended.'; end if;
  update sgaa_needs set status = 'met', met_at = coalesce(met_at, now()), outcome = p_outcome, ask_outcome = false,
    met_note = case when p_outcome = 'helped' then sgaa_text(p_note, 300) else '' end, updated_by = auth.uid(), updated_at = clock_timestamp() where id = p_need;
end;
$$;

/** "What your help became": one email to each person whose help arrived, once. Returns how many. */
create or replace function public.sgaa_tell_helpers(p_need uuid, p_text text)
returns int
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  n      sgaa_needs;
  v_me   profiles;
  v_text text := sgaa_text(p_text, 3000);
  v_sent int;
begin
  select * into n from sgaa_needs where id = p_need for update;
  if n.id is null then raise exception 'That need no longer exists.'; end if;
  perform sgaa_require_answer(p_need);
  if n.status <> 'met' or n.outcome <> 'helped' then raise exception 'First say that an alum helped.'; end if;
  if length(v_text) < 20 then raise exception 'Write a few sentences about what their help became.' using errcode = 'OS428'; end if;
  if not sgaa_mail_on() then raise exception 'The site''s email is turned off, so this can''t be sent.'; end if;
  select * into v_me from profiles where id = auth.uid();
  with them as (update sgaa_offers o set told_at = now() where o.need_id = p_need and o.told_at is null and o.email <> '' and sgaa_arrived(o) returning o.email, o.name)
  insert into notification_outbox (event, email, channel, payload)
  select distinct on (email) 'sgaa_became', email, 'email', jsonb_build_object('recipient_name', name, 'from_name', coalesce(nullif(v_me.full_name, ''), 'Solar Gators'),
    'reply_to', v_me.email, 'what', n.title, 'details', v_text, 'app_path', 'sgaa/#/need/' || n.id) from them order by email;
  get diagnostics v_sent = row_count;
  if v_sent = 0 then raise exception 'Nobody is left to tell. Mark what arrived first.'; end if;
  return v_sent;
end;
$$;

-- ---- 9. a year ------------------------------------------------------------------------------------------------------------------
/** Same as 155, plus offers to help (163). */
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

  -- Before the list of removed people is cleared: it's how an eval without an account is recognised.
  update evals e set member_email = '' where e.member_email <> '' and person_email_expired(
    coalesce(e.subject_id, e.member_id, case when e.kind = 'self' then e.evaluator_id end), e.member_email, c_before);
  -- The kept copy of a deleted eval: the same address in it. The rest of the copy stays, so it can still be put back.
  update eval_deletions d set snapshot = jsonb_set(d.snapshot, '{member_email}', '""')
  where coalesce(d.snapshot ->> 'member_email', '') <> '' and person_email_expired(
    coalesce(d.snapshot ->> 'subject_id', d.snapshot ->> 'member_id', case when d.snapshot ->> 'kind' = 'self' then d.snapshot ->> 'evaluator_id' end)::uuid,
    d.snapshot ->> 'member_email', c_before);

  update sgaa_messages set from_email = '' where created_at < c_before and from_email <> '';
  -- What someone offered on the public form, with who they are. The line itself stays, so what arrived is still counted.
  update sgaa_offers set name = '', email = '', detail = '', note = '', answer = '' where created_at < c_before and name || email || detail || note || answer <> '';
  perform sgaa_offers_tidy();
  update client_errors set ua = '' where at < c_before and ua <> '';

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

/** Same as 155, plus the address on their offers. */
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
  update sgaa_offers set email = '' where from_id = old.id;   -- 163
  delete from os_saved_once where user_id = old.id;   -- 145: what their pages saved, to answer the same save sent twice
  delete from pm_last_moves where user_id = old.id;   -- 151: their own Undo
  delete from season_people where user_id = old.id;   -- 138: someone who is removed goes from past seasons' lists too

  update profiles set full_name = coalesce(nullif(btrim(full_name), ''), 'A former member'), email = 'deleted:' || id,
    notify_email = false, notify_teams = false, notify_events = '{}', deleted_at = now() where id = old.id;
  return null;
end;
$$;


-- ---- the public page --------------------------------------------------------------------------------------------------
-- Same as 142, with the new words of a need; and an update's author is a name or nothing.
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
    'mail', sgaa_mail_on(),   -- signed out, "I can help" needs it
    'needs', coalesce((
      select jsonb_agg(jsonb_build_object('id', n.id, 'title', n.title, 'summary', n.summary, 'body', n.body,
        'why', n.why, 'blocker', n.blocker, 'missing', n.missing, 'neededBy', n.needed_by, 'fallback', n.fallback, 'outcome', n.outcome,
        'photo', n.photo_path, 'cost', n.cost_estimate, 'quantity', n.quantity, 'subsystem', n.subsystem, 'kind', n.kind,
        'urgency', n.urgency, 'status', n.status, 'contactId', n.contact_id, 'metNote', n.met_note, 'metAt', n.met_at,
        'publishedAt', n.published_at) || case when n.status = 'open' or n.outcome = 'helped' then (
          select jsonb_build_object('arrivedMoney', coalesce(sum(coalesce(c.amount, o.amount)) filter (where o.kind = 'money'), 0), 'arrivedOther', count(*) filter (where o.kind <> 'money'))
          from sgaa_offers o left join sponsor_cards c on c.id = o.sponsor_card_id where o.need_id = n.id and sgaa_arrived(o)) else '{}' end
        order by (n.status = 'met'), case n.urgency when 'high' then 0 when 'normal' then 1 else 2 end, n.sort, n.published_at desc)
      from sgaa_needs n
      where n.status = 'open' or (n.status = 'met' and n.outcome <> 'dropped' and n.met_at > now() - interval '1 year')), '[]'),
    'contacts', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'title', c.title, 'blurb', c.blurb, 'topics', c.topics,
        'name', case when v_insider then p.full_name else null end) order by c.sort, c.title)
      from sgaa_contacts c join profiles p on p.id = c.user_id
      where c.active and is_member(c.user_id)), '[]'),
    'updates', coalesce((
      select jsonb_agg(jsonb_build_object('id', u.id, 'title', u.title, 'body', u.body, 'needId', u.need_id, 'pinned', u.pinned,
        'author', case when u.author_name like '%@%' then '' else u.author_name end, 'at', u.created_at,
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

-- ---- Inbox --------------------------------------------------------------------------------------------------------------
/* What was there, and needs that came off the Alumni page. */
do $$ begin
  if to_regprocedure('public.my_notice_updates_162()') is null then alter function public.my_notice_updates() rename to my_notice_updates_162; end if;
end $$;
create or replace function public.my_notice_updates()
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select my_notice_updates_162()
    || coalesce((select jsonb_agg(jsonb_build_object('id', 's' || s.id, 'app', 'sgaa', 'kind', 'alumni', 'title', s.title, 'note', s.body,
      'href', 'sgaa/#/offers/' || s.ref_id, 'at', s.created_at, 'unread', s.read_at is null))
      from (select * from os_notices where user_id = auth.uid() and kind = 'alumni' order by read_at is null desc, created_at desc limit 20) s), '[]');
$$;

/** "Waiting on you": offers to answer, how a finished one ended, and yeses that still need a sponsor card. */
create or replace function public.sgaa_inbox()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare me uuid := auth.uid();
begin
  if me is null or not is_member() or not exists (select 1 from sgaa_offers where state in ('new', 'yes') union all select 1 from sgaa_needs where ask_outcome) then return '[]'; end if;
  return coalesce((select jsonb_agg(x order by at) from (
    select o.at, jsonb_build_object('app', 'sgaa', 'kind', 'offer', 'title', case when o.n = 1 then o.who || ' offered to help with "' || n.title || '"' else o.n || ' people offered to help with "' || n.title || '"' end,
        'note', 'Answer yes, not now, or ask a question.', 'href', 'sgaa/#/offers/' || n.id, 'count', case when o.n > 1 then o.n end, 'due', os_day(o.at), 'urgent', true) as x
      from (select need_id, count(*)::int as n, min(name) as who, min(confirmed_at) as at from sgaa_offers where state = 'new' group by need_id) o
      join sgaa_needs n on n.id = o.need_id where me = any(sgaa_answerers(n.id))
    union all
    select n.met_at, jsonb_build_object('app', 'sgaa', 'kind', 'offer_end', 'title', 'Did an alum help with "' || n.title || '"?',
        'note', 'Its work item is finished. Until you say how it ended, the Alumni page only says "Sorted".', 'href', 'sgaa/#/offers/' || n.id, 'count', null, 'due', os_day(n.met_at), 'urgent', false)
      from sgaa_needs n where n.ask_outcome and n.status = 'met' and me = any(sgaa_answerers(n.id))
    union all
    select o.answered_at, jsonb_build_object('app', 'sgaa', 'kind', 'offer_card', 'title', 'Put ' || o.name || '''s offer on the Sponsors board', 'note', 'The team said yes to their help with "' || n.title || '". One press fills in the card.',
        'href', 'sgaa/#/offers/' || n.id, 'count', null, 'due', os_day(o.answered_at), 'urgent', false)
      from sgaa_offers o join sgaa_needs n on n.id = o.need_id
      where o.state = 'yes' and o.kind <> 'advice' and o.sponsor_card_id is null and o.arrived_at is null and o.answered_at > now() - interval '60 days' and runs_sponsors(me) and sgaa_may_answer(n.id)) t), '[]');
end;
$$;

/* What was there, and offers from alumni. */
do $$ begin
  if to_regprocedure('public.my_inbox_162()') is null then alter function public.my_inbox() rename to my_inbox_162; end if;
end $$;
create or replace function public.my_inbox()
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select sgaa_inbox() || my_inbox_162() $$;

-- ---- who may call what ----------------------------------------------------------------------------------------------------
revoke execute on function public.sgaa_shares_from(uuid, uuid), public.sgaa_require_share(uuid), public.sgaa_put_need(uuid, jsonb), public.sgaa_take_down(uuid, text),
  public.sgaa_item_away(), public.sgaa_item_changed(), public.sgaa_archived_photo(), public.sgaa_mail_on(), public.sgaa_offers_tidy(), public.sgaa_answerers(uuid), public.sgaa_may_answer(uuid), public.sgaa_require_answer(uuid),
  public.sgaa_arrived(public.sgaa_offers), public.person_details_expire(), public.person_account_deleted() from public, anon, authenticated;
revoke execute on function public.sgaa_shares(), public.sgaa_photo_used(text), public.sgaa_photos_unused(text[]), public.sgaa_ask_of(uuid), public.sgaa_save_ask(uuid, jsonb),
  public.my_notice_updates(), public.my_notice_updates_162(),
  public.sgaa_offers_of(uuid), public.sgaa_answer_offer(uuid, text, text, text), public.sgaa_offer_arrived(uuid, boolean), public.sgaa_offer_card(uuid),
  public.sgaa_end_need(uuid, text, text), public.sgaa_tell_helpers(uuid, text), public.sgaa_inbox(), public.my_inbox(), public.my_inbox_162() from public, anon;
grant execute on function public.sgaa_shares(), public.sgaa_photo_used(text), public.sgaa_photos_unused(text[]), public.sgaa_ask_of(uuid), public.sgaa_save_ask(uuid, jsonb),
  public.my_notice_updates(), public.my_notice_updates_162(),
  public.sgaa_offers_of(uuid), public.sgaa_answer_offer(uuid, text, text, text), public.sgaa_offer_arrived(uuid, boolean), public.sgaa_offer_card(uuid),
  public.sgaa_end_need(uuid, text, text), public.sgaa_tell_helpers(uuid, text), public.sgaa_inbox(), public.my_inbox(), public.my_inbox_162() to authenticated;
-- Works signed out.
revoke execute on function public.sgaa_offer(jsonb), public.sgaa_offer_link(text, text) from public;
grant execute on function public.sgaa_offer(jsonb), public.sgaa_offer_link(text, text) to anon, authenticated;

select public.migration_done(163, '163_alumni_ask.sql');
