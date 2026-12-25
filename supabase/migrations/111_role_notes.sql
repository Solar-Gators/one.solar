select public.migration_begin(111);

-- =============================================================================
-- 111: Notes for a role: what the next person needs to know, written by whoever has the role
-- =============================================================================
--
--   1. role_notes: one note for each person, role (for a lead: the subsystem) and season, in four optional boxes.
--      It belongs to the role, so each year adds one and the older ones stay.
--   2. Who reads: whoever has the role now, whoever wrote it, and whoever has "Manage people" (Admins, and by default the
--      Chief Engineers and the Treasurer too: role_notes_reader() is the one place that says so). Nobody reads the table itself; my_role_notes() and role_notes_of() check.
--      Who writes: whoever has the role, their own note. Whoever handed it over, or lost it when a season started, may
--      finish theirs for 30 days, also as an alum. Someone an Admin took the role from may only read their own.
--   3. The Inbox message about a new role (110) links to the notes. Someone given the role on Admin → Users, or a
--      subsystem on Divisions & people, gets that message too when there are notes to read.
--   4. Undoing a season change leaves every note as it is: undo_new_season() doesn't touch this table.
--   Nothing stored before this is changed.
-- =============================================================================

create table if not exists public.role_notes (
  id           bigint generated always as identity primary key,
  season       text not null,
  role         text not null,      -- no foreign key on role and sub: deleting a role must not delete what people wrote
  sub          uuid,               -- a subsystem's lead: which one
  label        text not null,      -- "Treasurer", "Battery NS lead", as it was called then
  author_id    uuid references public.profiles(id) on delete set null,
  author_name  text not null default '',
  unfinished   text not null default '' check (length(unfinished) <= 10000),
  yearly       text not null default '' check (length(yearly) <= 10000),
  contacts     text not null default '' check (length(contacts) <= 10000),
  differently  text not null default '' check (length(differently) <= 10000),
  written_at   timestamptz,        -- null: nothing in it
  handed_at    timestamptz         -- set when they gave the role away: they may finish it for 30 days
);
create unique index if not exists role_notes_one on public.role_notes
  (role, coalesce(sub, '00000000-0000-0000-0000-000000000000'::uuid), season, author_id);
create index if not exists role_notes_author_idx on public.role_notes (author_id);
alter table public.role_notes enable row level security;
revoke all on public.role_notes from anon, authenticated;

alter table public.os_notices add column if not exists role text, add column if not exists sub uuid;

-- ---- Helpers --------------------------------------------------------------------------------------------------

/** Who has which role now; a subsystem lead once for each subsystem (the same rule as my_positions, 108). */
create or replace function public.role_holders()
returns table (user_id uuid, role text, sub uuid)
language sql stable security definer set search_path = public, pg_temp
as $$
  select p.user_id, p.role, null::uuid from profile_roles p
  where p.role not in ('member', 'guest', 'alumni') and p.role is distinct from eval_seed_key('subsystem_lead')
  union all
  select p.user_id, p.role, o.subsystem_id from profile_roles p join person_org o on o.user_id = p.user_id
    join org_subsystems s on s.id = o.subsystem_id and s.archived_at is null
  where p.role = eval_seed_key('subsystem_lead');
$$;

/** May the signed-in person read every role's notes? */
create or replace function public.role_notes_reader()
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$ select is_member() and has_permission('users.manage') $$;

create or replace function public.role_note_label(p_role text, p_sub uuid)
returns text
language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((select name || ' lead' from org_subsystems where id = p_sub), (select label from roles where key = p_role),
                  (select label from role_notes where role = p_role and sub is not distinct from p_sub order by id desc limit 1), p_role);
$$;

/** p_user no longer has this role: they may finish that season's note for 30 days. */
create or replace function public.role_note_handed(p_user uuid, p_role text, p_sub uuid, p_season text)
returns void
language sql security definer set search_path = public, pg_temp
as $$
  insert into role_notes (season, role, sub, label, author_id, author_name, handed_at)
  values (p_season, p_role, p_sub, role_note_label(p_role, p_sub), p_user, coalesce((select nullif(full_name, '') from profiles where id = p_user), ''), now())
  on conflict (role, coalesce(sub, '00000000-0000-0000-0000-000000000000'::uuid), season, author_id) do update set handed_at = now();
$$;

/** The note the signed-in person may still finish although the role isn't theirs any more, or null. Also as an alum: most who hand over graduate. */
create or replace function public.role_note_open(p_role text, p_sub uuid)
returns bigint
language sql stable security definer set search_path = public, pg_temp
as $$
  select id from role_notes where author_id = auth.uid() and role = p_role and sub is not distinct from p_sub
    and handed_at > now() - interval '30 days' and (is_member() or sgaa_is_alum()) order by handed_at desc limit 1;
$$;

/** Tell someone an Admin just gave a role to that there are notes for it. p_had: what they had before, from role_holders(). */
create or replace function public.role_notes_tell(p_user uuid, p_had text[])
returns void
language sql security definer set search_path = public, pg_temp
as $$
  insert into os_notices (user_id, kind, ref_id, actor_name, title, body, role, sub)
  select p_user, 'role', gen_random_uuid(), coalesce(my_display_name(), ''), os_role_title(h.role, h.sub),
         coalesce(nullif(my_display_name(), ''), 'Your team') || ' gave you this. Open "Your first week" to see what to do.', h.role, h.sub
  from role_holders() h
  where h.user_id = p_user and p_user is distinct from auth.uid() and not h.role || '|' || coalesce(h.sub::text, '') = any(coalesce(p_had, '{}'))
    and exists (select 1 from role_notes n where n.role = h.role and n.sub is not distinct from h.sub and n.written_at is not null and n.author_id is distinct from p_user);
$$;

-- ---- Reading and writing ---------------------------------------------------------------------------------------

/** How many notes others left for a role the signed-in person has now; 0 when it isn't theirs. For the Inbox. */
create or replace function public.role_notes_left(p_role text, p_sub uuid)
returns int
language sql stable security definer set search_path = public, pg_temp
as $$
  select count(*)::int from role_notes n where n.role = p_role and n.sub is not distinct from p_sub and n.written_at is not null and n.author_id is distinct from auth.uid()
    and exists (select 1 from role_holders() h where h.user_id = auth.uid() and h.role = p_role and h.sub is not distinct from p_sub);
$$;

/**
 * { mine: the roles I have, had with notes of mine, or may still finish; all: every role with notes, for people who manage people }.
 * until: the last day to finish. others: how many notes someone else left (only for a role I have).
 */
create or replace function public.my_role_notes()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare me uuid := auth.uid();
begin
  if me is null or not (is_member() or sgaa_is_alum()) then return jsonb_build_object('mine', '[]'::jsonb, 'all', '[]'::jsonb); end if;
  return jsonb_build_object(
    'mine', (select coalesce(jsonb_agg(jsonb_build_object('role', x.role, 'sub', coalesce(x.sub::text, ''), 'label', role_note_label(x.role, x.sub), 'holds', x.holds,
        'written', exists (select 1 from role_notes n where n.author_id = me and n.role = x.role and n.sub is not distinct from x.sub and n.written_at is not null),
        'until', case when not x.holds then (select n.handed_at + interval '30 days' from role_notes n where n.id = role_note_open(x.role, x.sub)) end,
        'others', role_notes_left(x.role, x.sub)) order by x.holds desc, role_note_label(x.role, x.sub)), '[]')
      from (select y.role, y.sub, bool_or(y.holds) as holds from (
          select h.role, h.sub, true as holds from role_holders() h where h.user_id = me
          union all
          select n.role, n.sub, false from role_notes n where n.author_id = me and (n.written_at is not null or n.id = role_note_open(n.role, n.sub))) y
        group by y.role, y.sub) x),
    'all', case when role_notes_reader() then (
      select coalesce(jsonb_agg(jsonb_build_object('role', x.role, 'sub', coalesce(x.sub::text, ''), 'label', role_note_label(x.role, x.sub), 'notes', x.n) order by role_note_label(x.role, x.sub)), '[]')
      from (select n.role, n.sub, count(*)::int as n from role_notes n where n.written_at is not null group by n.role, n.sub) x) else '[]'::jsonb end);
end;
$$;

/** Everything the page for one role shows. mine: the note being written now; notes: the others I may read, newest first. */
create or replace function public.role_notes_of(p_role text, p_sub uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  me      uuid := auth.uid();
  v_holds boolean := exists (select 1 from role_holders() h where h.user_id = me and h.role = p_role and h.sub is not distinct from p_sub);
  v_open  bigint := role_note_open(p_role, p_sub);
  v_all   boolean := v_holds or role_notes_reader();
  v_mine  role_notes;
begin
  if me is null or not (is_member() or sgaa_is_alum()) or not (v_all or v_open is not null
     or exists (select 1 from role_notes where author_id = me and role = p_role and sub is not distinct from p_sub and written_at is not null)) then
    raise exception 'Only whoever has this role now, and people who manage accounts, can read its notes.' using errcode = '42501';
  end if;
  if v_holds then select * into v_mine from role_notes where author_id = me and role = p_role and sub is not distinct from p_sub and season = current_season();
  else select * into v_mine from role_notes where id = v_open; end if;
  return jsonb_build_object(
    'label', role_note_label(p_role, p_sub), 'holds', v_holds, 'may_write', v_holds or v_open is not null, 'all', v_all,
    'until', case when not v_holds then v_mine.handed_at + interval '30 days' end,
    'season', coalesce(v_mine.season, current_season()),
    'mine', case when v_mine.written_at is not null then to_jsonb(v_mine) - '{author_id,handed_at}'::text[] end,
    'holders', (select coalesce(jsonb_agg(coalesce(nullif(p.full_name, ''), p.email) order by p.full_name), '[]') from role_holders() h join profiles p on p.id = h.user_id
      where h.role = p_role and h.sub is not distinct from p_sub),
    'notes', (select coalesce(jsonb_agg(jsonb_build_object('season', n.season, 'by', coalesce(nullif(p.full_name, ''), nullif(n.author_name, ''), 'Someone'), 'at', n.written_at,
        'unfinished', n.unfinished, 'yearly', n.yearly, 'contacts', n.contacts, 'differently', n.differently) order by n.season desc, n.written_at desc), '[]')
      from role_notes n left join profiles p on p.id = n.author_id
      where n.role = p_role and n.sub is not distinct from p_sub and n.written_at is not null and n.id is distinct from v_mine.id and (v_all or n.author_id = me)));
end;
$$;

/** Save the signed-in person's note: this season's while they have the role, or the one they may still finish. p_seen: mine.written_at when the page opened. */
create or replace function public.save_role_note(p_role text, p_sub uuid, p_note jsonb, p_seen timestamptz)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  me      uuid := auth.uid();
  v_holds boolean := exists (select 1 from role_holders() h where h.user_id = me and h.role = p_role and h.sub is not distinct from p_sub);
  v_id    bigint;
  v_was   timestamptz;
  v_words boolean := concat(p_note ->> 'unfinished', p_note ->> 'yearly', p_note ->> 'contacts', p_note ->> 'differently') ~ '\S';
begin
  if me is null then raise exception 'You must be signed in.' using errcode = '42501'; end if;
  if v_holds then
    insert into role_notes (season, role, sub, label, author_id) values (current_season(), p_role, p_sub, role_note_label(p_role, p_sub), me) on conflict do nothing;
    select id into v_id from role_notes where author_id = me and role = p_role and sub is not distinct from p_sub and season = current_season();
  else
    v_id := role_note_open(p_role, p_sub);
    if v_id is null then raise exception 'You can only write notes for a role you have, or for 30 days after you hand it over.' using errcode = '42501'; end if;
  end if;
  select written_at into v_was from role_notes where id = v_id for update;
  if v_was is distinct from p_seen then
    raise exception 'You changed these notes somewhere else since you opened this page. Copy what you wrote here, reload, and add it.' using errcode = 'OS409';
  end if;
  if greatest(length(p_note ->> 'unfinished'), length(p_note ->> 'yearly'), length(p_note ->> 'contacts'), length(p_note ->> 'differently')) > 10000 then
    raise exception 'That''s too long: each box holds 10,000 characters.';
  end if;
  update role_notes set unfinished = trim(coalesce(p_note ->> 'unfinished', '')), yearly = trim(coalesce(p_note ->> 'yearly', '')),
    contacts = trim(coalesce(p_note ->> 'contacts', '')), differently = trim(coalesce(p_note ->> 'differently', '')),
    label = role_note_label(p_role, p_sub), author_name = coalesce(my_display_name(), ''),
    written_at = case when v_words then clock_timestamp() end, handed_at = case when v_holds then null else handed_at end
  where id = v_id;
  -- written after the hand-over: the message about the role shows as new again, now with the notes in it
  if not v_holds and v_was is null and v_words then
    update os_notices s set read_at = null where s.kind = 'role' and s.role = p_role and s.sub is not distinct from p_sub and s.created_at > now() - interval '30 days'
      and exists (select 1 from role_holders() h where h.user_id = s.user_id and h.role = p_role and h.sub is not distinct from p_sub);
  end if;
end;
$$;

-- ---- When a role changes hands ---------------------------------------------------------------------------------

/** 110's, and 111: the message knows which role it's about, and the person giving it away may finish their notes. */
create or replace function public.hand_over_role_now(p_role text, p_sub uuid, p_to uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_sub  uuid := case when p_role = eval_seed_key('subsystem_lead') then p_sub end;
  v_name text := coalesce(nullif(my_display_name(), ''), 'The person who had it');
begin
  perform hand_over_role_now_109(p_role, p_sub, p_to);
  delete from os_notices where user_id = auth.uid() and kind = 'role' and read_at is null and title = os_role_title(p_role, v_sub);
  insert into os_notices (user_id, kind, ref_id, actor_name, title, body, role, sub)
  values (p_to, 'role', gen_random_uuid(), v_name, os_role_title(p_role, v_sub),
          v_name || ' handed this over to you. Open "Your first week" to see what to do.', p_role, v_sub);
  perform role_note_handed(auth.uid(), p_role, v_sub, current_season());
end;
$$;

/** 110's, and 111: the same for everyone who gets or loses a role at the season start. */
create or replace function public.season_apply_people(p_change bigint, p_season text)
returns text[]
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_failed text[];
  v_leads  jsonb := season_leads(p_season);
  v_roles  text[] := coalesce((select array_agg(user_id || '|' || role) from profile_roles), '{}');
  v_had    text[] := (select array_agg(user_id || '|' || role || '|' || coalesce(sub::text, '')) from role_holders());
  v_from   text := (select from_season from season_changes where id = p_change);
  r        record;
  v_places text[] := coalesce((select array_agg(user_id || '|' || subsystem_id) from person_org where subsystem_id is not null), '{}');
begin
  v_failed := season_apply_people_109(p_change, p_season);
  insert into os_notices (user_id, kind, ref_id, change_id, actor_name, title, body, role, sub)
  select x.to_user, 'role', gen_random_uuid(), p_change, x.who, os_role_title(x.role, x.sub),
         x.who || case when x.handed then ' handed this over to you for ' else ' gave you this for ' end || p_season || '. Open "Your first week" to see what to do.', x.role, x.sub
  from (
    select distinct on (l.to_user, l.role, l.sub) l.to_user, l.role, l.sub, h.id is not null as handed,
           coalesce(case when h.id is not null then (select nullif(full_name, '') from profiles where id = l.from_user) else nullif(my_display_name(), '') end, 'Your team') as who
    from (select nullif(e ->> 'to', '')::uuid as to_user, nullif(e ->> 'from', '')::uuid as from_user, e ->> 'role' as role, nullif(e ->> 'sub', '')::uuid as sub
          from jsonb_array_elements(v_leads) e) l
    left join season_handovers h on h.season = p_season and h.role = l.role and h.sub is not distinct from l.sub and h.from_user = l.from_user and h.to_user = l.to_user
    where l.to_user is distinct from auth.uid()
      and exists (select 1 from profile_roles p where p.user_id = l.to_user and p.role = l.role)
      and (not l.to_user || '|' || l.role = any(v_roles)
        or (l.sub is not null and not l.to_user || '|' || l.sub = any(v_places) and exists (select 1 from person_org o where o.user_id = l.to_user and o.subsystem_id = l.sub)))
    order by l.to_user, l.role, l.sub, h.id nulls last) x;
  -- 111: whoever had a role and doesn't now (handed over, replaced, graduated) may finish their notes: this season's if they began them, or last season's
  for r in select split_part(x, '|', 1)::uuid as who, split_part(x, '|', 2) as role, nullif(split_part(x, '|', 3), '')::uuid as sub from unnest(v_had) x
           except select user_id, role, sub from role_holders() loop
    perform role_note_handed(r.who, r.role, r.sub, case when exists (select 1 from role_notes n where n.season = p_season and n.role = r.role
      and n.sub is not distinct from r.sub and n.author_id = r.who and n.written_at is not null) then p_season else coalesce(v_from, p_season) end);
  end loop;
  return v_failed;
end;
$$;

/** 044's, and 111: tells them when the role they were given has notes. */
alter function public.set_user_roles(uuid, text[]) rename to set_user_roles_044;
create or replace function public.set_user_roles(p_user_id uuid, p_roles text[])
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_had text[] := (select array_agg(role || '|' || coalesce(sub::text, '')) from role_holders() where user_id = p_user_id);
begin
  perform require_permission('users.manage');
  perform set_user_roles_044(p_user_id, p_roles);
  perform role_notes_tell(p_user_id, v_had);
end;
$$;

/** 098's, and 111: the same for a lead who is put in a subsystem. */
alter function public.set_person_org(uuid, jsonb) rename to set_person_org_098;
create or replace function public.set_person_org(p_user uuid, p_items jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_had text[] := (select array_agg(role || '|' || coalesce(sub::text, '')) from role_holders() where user_id = p_user);
begin
  perform set_person_org_098(p_user, p_items);   -- checks who may
  perform role_notes_tell(p_user, v_had);
end;
$$;

/** 110's, and 111: a role's message says when there are notes, and links to them. */
create or replace function public.my_updates()
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  me     uuid := auth.uid();
  v_rows jsonb := '[]';
  part   jsonb;
begin
  if me is null then return jsonb_build_object('unread', 0, 'items', '[]'::jsonb); end if;
  begin
    with mine as (
      select n.*, i.key as item_key, i.title as item_title,
             case when n.kind in ('assigned', 'updated') and i.id is not null then n.kind || '|' || n.actor_name || '|' || n.created_at else n.id::text end as grp
      from (select * from pm_notifications where user_id = me order by read_at is null desc, id desc limit 1000) n
      left join pm_items i on i.id = n.item_id),
    lines as (
      select min(id) as id, count(*)::int as n, max(kind) as kind, max(actor_name) as actor_name, max(created_at) as at, bool_or(read_at is null) as unread,
             max(title) as title, max(body) as body, max(item_key) as item_key,
             jsonb_agg(jsonb_build_object('title', item_key || ' · ' || item_title, 'href', 'projects/#/projects/item/' || item_key) order by id) as list
      from mine group by grp)
    select coalesce(jsonb_agg(x), '[]') into part from (
      select 'n' || id as id, 'projects' as app, kind,
             case when n = 1 then title when kind = 'assigned' then coalesce(nullif(actor_name, ''), 'Someone') || ' gave you ' || n || ' items'
                  else coalesce(nullif(actor_name, ''), 'Someone') || ' changed ' || n || ' items' end as title,
             case when n = 1 then body else (select string_agg(e.v ->> 'title', ', ' order by e.o) from jsonb_array_elements(list) with ordinality e(v, o) where e.o <= 3)
                  || case when n > 3 then ' and ' || (n - 3) || ' more' else '' end end as note,
             case when n = 1 then 'projects/#/projects' || coalesce('/item/' || item_key, '') else 'projects/#/projects' end as href,
             at, unread, case when n > 1 then list end as list
      from lines order by unread desc, id desc limit 100) x;
    v_rows := v_rows || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  begin
    -- each join reads the record with the person's own access, so a record they can't see leaves no trace
    select coalesce(jsonb_agg(x), '[]') into part from (
      select 'm' || m.id as id, r.app, 'mentioned' as kind,
             coalesce(nullif(c.author_name, ''), 'Someone') || ' mentioned you on ' || r.what as title,
             left(os_plain_text(c.body), 300) as note, r.href, m.created_at as at, m.read_at is null as unread
      from os_mentions m join os_comments c on c.id = m.comment_id
      cross join lateral (
        select 'orders' as app, q.request_number as what, 'orders/#/requests/' || q.request_number as href
          from requests q where m.kind = 'request' and q.id = m.ref_id
        union all
        select 'inventory', p.sku, 'inventory/#/inventory/items/' || p.id from inventory_items p where m.kind = 'part' and p.id = m.ref_id
        union all
        select 'events', '"' || e.title || '"', 'events/#/events/e/' || e.id from ev_events e where m.kind = 'event' and e.id = m.ref_id) r
      where m.user_id = me order by m.read_at is null desc, m.id desc limit 100) x;
    v_rows := v_rows || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  begin
    select coalesce(jsonb_agg(x), '[]') into part from (
      select 's' || s.id as id, 'evals' as app, 'eval' as kind,
             'You can read your ' || case when e.semester <> '' then e.semester || ' ' else '' end || 'evaluation' as title,
             concat_ws(' · ', (select t.name from eval_types t where t.id = e.type_id), case when s.actor_name <> '' then 'from ' || s.actor_name end) as note,
             'evals/#/evals/' || e.id as href, s.created_at as at, s.read_at is null as unread
      from os_notices s join evals e on e.id = s.ref_id
      where s.user_id = me and s.kind = 'eval_shared' order by s.read_at is null desc, s.id desc limit 50) x;
    v_rows := v_rows || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  begin
    select coalesce(jsonb_agg(x), '[]') into part from (
      select 's' || s.id as id, 'events' as app, 'cancelled' as kind, 'Cancelled: ' || e.title as title,
             concat_ws(' · ', to_char(e.starts_at at time zone 'America/New_York', 'Dy Mon FMDD, FMHH12:MI AM'), nullif(e.cancel_note, '')) as note,
             'events/#/events' || case when e.kind = 'shift' then '' else '/e/' || e.id end as href, s.created_at as at, s.read_at is null as unread
      from os_notices s join ev_events e on e.id = s.ref_id
      where s.user_id = me and s.kind = 'event_cancelled' and e.cancelled_at is not null order by s.read_at is null desc, s.id desc limit 50) x;
    v_rows := v_rows || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  begin
    -- 110: a role someone handed over to them; gone again if the season change that gave it was undone
    select coalesce(jsonb_agg(x), '[]') into part from (
      select 's' || s.id as id, 'people' as app, 'role' as kind, s.title, s.body || case when n.left_for_you > 0 then ' There are notes from whoever had it before you.' else '' end as note,
             'help/#/help' as href, case when n.left_for_you > 0 then 'account/#/account?notes=' || s.role || coalesce('.' || s.sub, '') end as notes, s.created_at as at, s.read_at is null as unread
      from os_notices s cross join lateral (select role_notes_left(s.role, s.sub) as left_for_you) n where s.user_id = me and s.kind = 'role'
        and not exists (select 1 from season_changes c where c.id = s.change_id and c.undone_at is not null)
      order by s.read_at is null desc, s.id desc limit 50) x;
    v_rows := v_rows || part;
  exception when insufficient_privilege or undefined_table or undefined_column then null;
  end;
  return jsonb_build_object(
    'unread', (select count(*) from jsonb_array_elements(v_rows) x where (x ->> 'unread')::boolean),
    'items', (select coalesce(jsonb_agg(x order by (x ->> 'at')::timestamptz desc), '[]') from (
      select x from jsonb_array_elements(v_rows) x order by (x ->> 'unread')::boolean desc, (x ->> 'at')::timestamptz desc limit 100) y));
end;
$$;

revoke execute on function public.role_holders(), public.role_notes_reader(), public.role_note_label(text, uuid), public.role_note_handed(uuid, text, uuid, text), public.role_note_open(text, uuid),
  public.role_notes_tell(uuid, text[]), public.season_apply_people(bigint, text), public.set_user_roles_044(uuid, text[]), public.set_person_org_098(uuid, jsonb) from public, anon, authenticated;
revoke execute on function public.role_notes_left(text, uuid), public.my_role_notes(), public.role_notes_of(text, uuid), public.save_role_note(text, uuid, jsonb, timestamptz),
  public.hand_over_role_now(text, uuid, uuid), public.set_user_roles(uuid, text[]), public.set_person_org(uuid, jsonb), public.my_updates() from public, anon;
grant execute on function public.role_notes_left(text, uuid), public.my_role_notes(), public.role_notes_of(text, uuid), public.save_role_note(text, uuid, jsonb, timestamptz),
  public.hand_over_role_now(text, uuid, uuid), public.set_user_roles(uuid, text[]), public.set_person_org(uuid, jsonb), public.my_updates() to authenticated;

select public.migration_done(111, '111_role_notes.sql');
