select public.migration_begin(82);
-- =============================================================================
-- 082: Comments on any record, with @mentions (plumbing consolidation, part 3)
--
--   Every record page shows one Activity feed (orders/js/activity.js): what happened to it, from that app's own
--   history, and comments in between, with a comment box under it (the approved record layout). Workbench items
--   (pm_comments) and sponsor cards (sponsor_activity) already have comments and keep them. This adds comments to
--   the records that had none: requests, Inventory parts and Events.
--
--     * os_comments: one table, one owner per comment (kind + ref_id). Who can read and write them is the same rule
--       as their files (attachment_access, 017/080): anyone who can see the record can comment on it.
--     * os_add_comment(kind, id, body): "@First Last" in the body mentions someone; they get it in their Inbox.
--     * os_delete_comment(id): your own, or any if you're an Admin. The comment stays as "deleted".
--     * os_mentions_seen(kind, id): opening the record clears its mentions from your Inbox.
--     * my_inbox() also lists unread mentions on records you can (still) see. The 075 version is kept as
--       my_inbox_075() and called from the new one; a later change to the other sections changes my_inbox_075.
-- =============================================================================

create table public.os_comments (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('request', 'part', 'event')),
  ref_id      uuid not null,
  author_id   uuid references public.profiles(id) on delete set null,
  author_name text not null default '',
  body        text not null default '',
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz
);
create index os_comments_ref_idx on public.os_comments (kind, ref_id, created_at);
alter table public.os_comments enable row level security;
create policy "who sees the record" on public.os_comments for select to authenticated using (attachment_access(kind, ref_id, false));
revoke all on public.os_comments from anon, authenticated;
grant select on public.os_comments to authenticated;

create table public.os_mentions (
  id          bigserial primary key,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  comment_id  uuid not null references public.os_comments(id) on delete cascade,
  kind        text not null,
  ref_id      uuid not null,
  created_at  timestamptz not null default now(),
  read_at     timestamptz,
  unique (user_id, comment_id)
);
create index os_mentions_user_idx on public.os_mentions (user_id) where read_at is null;
alter table public.os_mentions enable row level security;
create policy "own" on public.os_mentions for select to authenticated using (user_id = auth.uid());
revoke all on public.os_mentions from anon, authenticated;
grant select on public.os_mentions to authenticated;

-- A record's comments go when it does (requests, parts and events are deleted for good, or kept in their own copies).
create or replace function public.os_comments_cleanup()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  delete from os_comments where kind = tg_argv[0] and ref_id = old.id;
  return old;
end;
$$;
create trigger os_comments_cleanup after delete on public.requests for each row execute function public.os_comments_cleanup('request');
create trigger os_comments_cleanup after delete on public.inventory_items for each row execute function public.os_comments_cleanup('part');
create trigger os_comments_cleanup after delete on public.ev_events for each row execute function public.os_comments_cleanup('event');

create or replace function public.os_add_comment(p_kind text, p_id uuid, p_body text)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id   uuid;
  v_body text := left(trim(coalesce(p_body, '')), 5000);
begin
  if p_kind not in ('request', 'part', 'event') then raise exception 'Unknown kind of record.'; end if;
  if auth.uid() is null or not attachment_access(p_kind, p_id, false) then raise exception 'You can''t comment here.'; end if;
  if v_body = '' then raise exception 'Write something first.'; end if;
  insert into os_comments (kind, ref_id, author_id, author_name, body)
  values (p_kind, p_id, auth.uid(), coalesce(my_display_name(), ''), v_body)
  returning id into v_id;
  -- "@First Last": members (not me) whose full name follows an @, not as part of a longer word
  insert into os_mentions (user_id, comment_id, kind, ref_id)
  select p.id, v_id, p_kind, p_id from profiles p
  where p.id <> auth.uid() and is_member(p.id) and length(trim(coalesce(p.full_name, ''))) > 1
    and v_body ~* ('(^|[^[:alnum:]])@' || regexp_replace(trim(p.full_name), '([.*+?^${}()|\[\]\\])', '\\\1', 'g') || '($|[^[:alnum:]])')
  on conflict do nothing;
  return v_id;
end;
$$;

create or replace function public.os_delete_comment(p_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c os_comments;
begin
  select * into c from os_comments where id = p_id;
  if c.id is null or c.deleted_at is not null then return; end if;
  if c.author_id is distinct from auth.uid() and not is_admin() then
    raise exception 'Only whoever wrote a comment (or an Admin) can delete it.';
  end if;
  update os_comments set body = '', deleted_at = now() where id = p_id;
  delete from os_mentions where comment_id = p_id;
end;
$$;

create or replace function public.os_mentions_seen(p_kind text, p_id uuid)
returns void
language sql security definer set search_path = public, pg_temp
as $$
  update os_mentions set read_at = now() where user_id = auth.uid() and kind = p_kind and ref_id = p_id and read_at is null;
$$;

-- ---- Inbox: unread mentions, on records the person can still see ------------------------------------------
alter function public.my_inbox() rename to my_inbox_075;

create or replace function public.my_inbox()
returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp
as $$
declare
  out  jsonb := my_inbox_075();
  part jsonb;
begin
  if auth.uid() is null then return out; end if;
  begin
    -- each join reads the record with the person's own access, so a record they can't see leaves no trace
    select coalesce(jsonb_agg(x order by x.at desc), '[]') into part from (
      select m.created_at as at, 'orders' as app, 'mention' as kind,
             coalesce(nullif(c.author_name, ''), 'Someone') || ' mentioned you on ' || r.request_number as title,
             coalesce(nullif(r.title, ''), 'Untitled request') as note, 'orders/#/requests/' || r.request_number as href,
             null::int as count, m.created_at::date as due, false as urgent
      from os_mentions m join os_comments c on c.id = m.comment_id join requests r on r.id = m.ref_id
      where m.user_id = auth.uid() and m.read_at is null and m.kind = 'request'
      union all
      select m.created_at, 'inventory', 'mention', coalesce(nullif(c.author_name, ''), 'Someone') || ' mentioned you on ' || i.sku,
             i.name, 'inventory/#/inventory/items/' || i.id, null::int, m.created_at::date, false
      from os_mentions m join os_comments c on c.id = m.comment_id join inventory_items i on i.id = m.ref_id
      where m.user_id = auth.uid() and m.read_at is null and m.kind = 'part'
      union all
      select m.created_at, 'events', 'mention', coalesce(nullif(c.author_name, ''), 'Someone') || ' mentioned you on an event',
             e.title, 'events/#/events/e/' || e.id, null::int, m.created_at::date, false
      from os_mentions m join os_comments c on c.id = m.comment_id join ev_events e on e.id = m.ref_id
      where m.user_id = auth.uid() and m.read_at is null and m.kind = 'event'
      order by 1 desc limit 20) x;
    out := (select coalesce(jsonb_agg(p - 'at'), '[]') from jsonb_array_elements(part) p) || out;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  return out;
end;
$$;

revoke execute on function public.os_comments_cleanup() from public, anon, authenticated;
revoke execute on function public.os_add_comment(text, uuid, text), public.os_delete_comment(uuid), public.os_mentions_seen(text, uuid),
  public.my_inbox(), public.my_inbox_075() from public, anon;
grant execute on function public.os_add_comment(text, uuid, text), public.os_delete_comment(uuid), public.os_mentions_seen(text, uuid),
  public.my_inbox(), public.my_inbox_075() to authenticated;

select public.migration_done(82, '082_comments.sql');
