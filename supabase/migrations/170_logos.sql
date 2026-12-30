-- Logos and icons: one picture for each company, whether it stands on the site as a vendor, a sponsor or a funding source.
--
--   os_logos        a company: its name, and a picture, one of our own icons, or letters (on a color of its own, if somebody chose one)
--   os_logo_names   every spelling that means that company, folded (os_logo_key), so "Volt Hut", "volthut.com" and "VOLT HUT, LLC" are one
--
-- The feature reads what is written on orders, purchases, sponsors and funding, and never changes it: spellings are joined here only.
-- The picture itself is kept here, not in the file storage: that way the server looks at the file's own first bytes (PNG, JPG or WebP,
-- 60 KB at most; never SVG, which can carry code), and it is in the backups.
--
-- Who sees what (os_logo_seen, os_logo_uses): people on the team get the names and pictures of vendors: on this list, or on at least two
-- requests that were sent. Names that only stand on the Sponsors board or in Finances go to people who can open those pages.
-- Who changes them, for each kind the people who already look after it (os_logo_may): vendors: who may order parts ("Mark as ordered");
-- sponsors: who may edit sponsors; funding: who may edit Finances. A name that stands in two places: either group. Admins: all of them,
-- the list of all names, and adding many at once. No new permission. Every change keeps who made it.
--
-- Rolling back: drop the functions and the two tables. Nothing else depends on them.
select public.migration_begin(170);

-- ---- Tables ---------------------------------------------------------------------------------------------------------
create table if not exists public.os_logos (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (length(btrim(name)) between 1 and 120),
  look            text not null check (look in ('picture', 'icon', 'letters')),
  icon            text not null default '',
  letters         text not null default '' check (length(letters) <= 4),   -- '': two from its name
  color           text not null default '' check (color ~ '^(#[0-9a-f]{6})?$'),
  on_dark         boolean not null default false,       -- a white logo: its tile is dark
  picture         bytea check (octet_length(picture) <= 60000),
  mime            text not null default '',
  version         uuid not null default gen_random_uuid(),   -- a new one for every new picture, so a browser keeps the one it has
  kinds           text[] not null default '{vendor}' check (kinds <@ array['vendor', 'sponsor', 'fund'] and kinds <> '{}'),
  first_set       boolean not null default false,
  changed_at      timestamptz not null default now(),
  changed_by      uuid references public.profiles (id) on delete set null,
  changed_by_name text not null default '',
  check ((look = 'picture') = (picture is not null)),
  check ((look = 'icon') = (icon <> ''))
);
create table if not exists public.os_logo_names (
  key     text primary key,
  logo_id uuid not null references public.os_logos (id) on delete cascade,
  written text not null
);
create index if not exists os_logo_names_logo on public.os_logo_names (logo_id);
-- Read and written only through the functions below.
alter table public.os_logos enable row level security;
alter table public.os_logo_names enable row level security;
revoke all on public.os_logos, public.os_logo_names from public, anon, authenticated;

-- ---- Names ----------------------------------------------------------------------------------------------------------

/** One company, however it's written. The same as logoKey in shared/logos.js (tests/logos.test.mjs compares them). */
create or replace function public.os_logo_key(p text)
returns text language sql immutable set search_path = public, pg_temp
as $$ select coalesce(nullif(ai_vendor_key(p), ''), lower(btrim(coalesce(p, '')))) $$;

/** On the team, on the website (an AI has its own tools). */
create or replace function public.os_logo_here()
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select auth.uid() is not null and ai_client() is null and is_member(auth.uid()) $$;

/**
 * Every company written somewhere the signed-in person may look, once for each kind of place. n: on how many sent requests (vendor),
 * purchases (bought), sponsor cards or funding sources. here: a sponsor that is on this season's board.
 */
create or replace function public.os_logo_uses()
returns table (kind text, key text, name text, n int, here boolean)
language sql stable security definer set search_path = public, pg_temp
as $$
  with money as materialized (select has_permission('finances.view') or has_permission('finances.edit') as yes),
  board as materialized (select has_permission('sponsors.view') or has_permission('sponsors.edit') as yes),
  written as (
    select 'vendor' as kind, btrim(i.vendor) as name, i.request_id::text as at, false as here
      from request_items i join requests r on r.id = i.request_id where r.status <> 'Draft'
    union all select 'bought', btrim(p.vendor), p.id::text, false from finance_purchases p where (select yes from money)
    union all select 'sponsor', btrim(c.name), c.id::text, c.season = current_season() from sponsor_cards c where (select yes from board)
    union all select 'fund', btrim(f.name), f.id::text, false from finance_funds f where (select yes from money)),
  -- each spelling is folded once
  folded as materialized (select x.name, os_logo_key(x.name) as key from (select distinct w.name from written w where w.name <> '') x)
  -- the spelling used most; as often: the shortest
  select w.kind, f.key, substr(mode() within group (order by lpad(length(w.name)::text, 4, '0') || w.name), 5), count(distinct w.at)::int, bool_or(w.here)
  from written w join folded f on f.name = w.name group by 1, 2;
$$;

/** The logos the signed-in person may see: a vendor's by being on the list, or on two sent requests; a sponsor's or a source's with its page. */
create or replace function public.os_logo_seen()
returns setof uuid language sql stable security definer set search_path = public, pg_temp
as $$
  select l.id from os_logos l
  where os_logo_here() and ('vendor' = any (l.kinds)
    or 'sponsor' = any (l.kinds) and (has_permission('sponsors.view') or has_permission('sponsors.edit'))
    or 'fund' = any (l.kinds) and (has_permission('finances.view') or has_permission('finances.edit'))
    or l.id in (select n.logo_id from os_logo_names n join os_logo_uses() u on u.key = n.key where u.kind = 'vendor' and u.n >= 2));
$$;

-- ---- What the pages read --------------------------------------------------------------------------------------------

/**
 * The short list, read once a visit: { logos: [{ id, name, keys, look, icon, dark, letters, color, v, edit }], names: { vendor, bought, sponsor, fund }, may: [kinds] }.
 * names: what is offered while someone types, most used first (without the numbers). vendor: on this list or on two sent requests. sponsor: [name, on this season's board]. A kind the person has no page for isn't in it.
 */
create or replace function public.os_logo_list()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_out jsonb; v_may text[] := os_logo_may();
begin
  if not os_logo_here() then return jsonb_build_object('logos', '[]'::jsonb, 'names', '{}'::jsonb, 'may', '[]'::jsonb); end if;
  with uses as materialized (select * from os_logo_uses()),
  mine as materialized (select l.id, l.name, l.look, l.icon, l.on_dark, l.letters, l.color, l.version, l.kinds, (select jsonb_agg(n.key order by n.key) from os_logo_names n where n.logo_id = l.id) as keys
    from os_logos l where l.id in (select os_logo_seen())),
  -- one line for a company, whatever its spellings: its name on the list first
  found as (
    select u.kind, coalesce(m.name, u.name) as name, u.n, u.here, coalesce(m.id::text, u.key) as one, m.id is not null and 'vendor' = any (m.kinds) as listed
      from uses u left join os_logo_names k on k.key = u.key left join mine m on m.id = k.logo_id
    union all select 'vendor', m.name, 0, false, m.id::text, true from mine m where 'vendor' = any (m.kinds)
    union all select 'sponsor', m.name, 0, false, m.id::text, true from mine m where 'sponsor' = any (m.kinds) and (has_permission('sponsors.view') or has_permission('sponsors.edit'))
    union all select 'fund', m.name, 0, false, m.id::text, true from mine m where 'fund' = any (m.kinds) and (has_permission('finances.view') or has_permission('finances.edit'))),
  joined as (select f.kind, f.one, (array_agg(f.name order by f.n desc, length(f.name), f.name))[1] as name, sum(f.n) as n, bool_or(f.here) as here, bool_or(f.listed) as listed from found f group by 1, 2),
  offered as (select * from joined j where j.kind <> 'vendor' or j.listed or j.n >= 2)
  select jsonb_build_object(
    'logos', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'keys', m.keys, 'look', m.look, 'icon', m.icon, 'dark', m.on_dark, 'letters', m.letters, 'color', m.color, 'v', m.version,
      'edit', m.kinds && v_may or exists (select 1 from uses u join os_logo_names n on n.key = u.key where n.logo_id = m.id and (case u.kind when 'bought' then 'vendor' else u.kind end) = any (v_may))) order by lower(m.name)) from mine m), '[]'),
    'names', coalesce((select jsonb_object_agg(x.kind, x.list) from (
      select o.kind, jsonb_agg(case when o.kind = 'sponsor' then jsonb_build_array(o.name, o.here) else to_jsonb(o.name) end order by o.n desc, lower(o.name)) as list from offered o group by 1) x), '{}'),
    'may', to_jsonb(v_may)) into v_out;
  return v_out;
end;
$$;

/** Pictures by their logo's id, only those the person may see: { id: [version, "data:image/png;base64,…"] }. */
create or replace function public.os_logo_pictures(p_ids uuid[])
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_object_agg(l.id, jsonb_build_array(l.version, 'data:' || l.mime || ';base64,' || translate(encode(l.picture, 'base64'), E'\n', ''))), '{}')
  from os_logos l where l.id = any (p_ids[1:200]) and l.look = 'picture' and l.id in (select os_logo_seen());
$$;

-- ---- Changing them --------------------------------------------------------------------------------------------------

/** The kinds of names this person may change: vendors with "order parts", sponsors and funding with their "edit"; Admins all. */
create or replace function public.os_logo_may()
returns text[] language sql stable security definer set search_path = public, pg_temp
as $$
  select case when not os_logo_here() then '{}'::text[] when is_admin() then array['vendor', 'sponsor', 'fund']
    else array_remove(array[case when has_permission('request.order') then 'vendor' end, case when has_permission('sponsors.edit') then 'sponsor' end,
      case when has_permission('finances.edit') then 'fund' end], null) end;
$$;

/** Where these names stand, whoever asks: on sent requests or purchases (vendor), the Sponsors board, Funding. For the checks below only. */
create or replace function public.os_logo_where(p_keys text[])
returns text[] language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(array_agg(distinct w.kind order by w.kind), '{}') from (
    select distinct 'vendor' as kind, i.vendor as name from request_items i join requests r on r.id = i.request_id where r.status <> 'Draft'
    union select 'vendor', p.vendor from finance_purchases p
    union select 'sponsor', c.name from sponsor_cards c
    union select 'fund', f.name from finance_funds f) w
  where btrim(w.name) <> '' and os_logo_key(w.name) = any (p_keys);
$$;

/** One logo with everything about it, for the window and the Admin list. */
create or replace function public.os_logo_line(p_id uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('id', l.id, 'name', l.name, 'also', (select coalesce(jsonb_agg(n.written order by lower(n.written)) filter (where n.key <> os_logo_key(l.name)), '[]') from os_logo_names n where n.logo_id = l.id),
    'look', l.look, 'icon', l.icon, 'dark', l.on_dark, 'letters', l.letters, 'color', l.color, 'v', l.version, 'kinds', to_jsonb(l.kinds), 'at', l.changed_at, 'by', l.changed_by_name, 'first', l.first_set)
  from os_logos l where l.id = p_id;
$$;

/** The window opens: the logo a name has, as os_logo_line gives it, or null. For who may change something, and may see it. */
create or replace function public.os_logo_open(p_name text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if os_logo_may() = '{}' then raise exception 'Your role does not allow changing logos.' using errcode = '42501'; end if;
  return (select os_logo_line(n.logo_id) from os_logo_names n where n.key = os_logo_key(p_name) and n.logo_id in (select os_logo_seen()));
end;
$$;

/**
 * Admin → Logos and icons, for Admins: { logos: [{ …os_logo_line, kinds: everywhere it stands }], none: [{ name, kinds }] }.
 * none: names that stand somewhere without a picture, most used first.
 */
create or replace function public.os_logo_all()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_out jsonb;
begin
  if not os_logo_here() or not is_admin() then raise exception 'Only an Admin can open the list of all logos, on the one.solar website.' using errcode = '42501'; end if;
  with uses as materialized (select case u.kind when 'bought' then 'vendor' else u.kind end as kind, u.key, u.name, u.n from os_logo_uses() u),
  mine as (select l.id, l.name, (select array_agg(distinct k order by k) from (select unnest(l.kinds) as k union select u.kind from uses u join os_logo_names n on n.key = u.key where n.logo_id = l.id) x) as shown from os_logos l),
  bare as (select u.key, (array_agg(u.name order by u.n desc, length(u.name), u.name))[1] as name, array_agg(distinct u.kind order by u.kind) as kinds, sum(u.n) as n
    from uses u where not exists (select 1 from os_logo_names n where n.key = u.key) group by 1)
  select jsonb_build_object(
    'logos', coalesce((select jsonb_agg(os_logo_line(m.id) || jsonb_build_object('kinds', to_jsonb(m.shown)) order by lower(m.name)) from mine m), '[]'),
    'none', coalesce((select jsonb_agg(jsonb_build_object('name', b.name, 'kinds', to_jsonb(b.kinds)) order by b.n desc, lower(b.name)) from bare b), '[]')) into v_out;
  return v_out;
end;
$$;

/** What a file is by its first bytes: 'image/png', 'image/jpeg', 'image/webp', or null for anything else. */
create or replace function public.os_logo_mime(p bytea)
returns text language sql immutable set search_path = public, pg_temp
as $$
  select case when substring(p from 1 for 8) = '\x89504e470d0a1a0a'::bytea then 'image/png'
    when substring(p from 1 for 3) = '\xffd8ff'::bytea then 'image/jpeg'
    when substring(p from 1 for 4) = '\x52494646'::bytea and substring(p from 9 for 4) = '\x57454250'::bytea then 'image/webp' end;
$$;

/** Writes one company, for the two functions below. Gives back its id, or null when nothing is left to keep about it. */
create or replace function public.os_logo_write(p jsonb, p_first boolean)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_name    text := btrim(coalesce(p ->> 'name', ''));
  v_look    text := coalesce(p ->> 'look', '');
  v_icon    text := '';
  v_letters text := '';
  v_color   text := '';
  v_dark    boolean := coalesce((p ->> 'dark')::boolean, false);
  v_kinds   text[];
  v_bytes   bytea;
  v_mime    text := '';
  v_version uuid := gen_random_uuid();
  v_may     text[] := os_logo_may();
  v_had     text[] := '{}';   -- its spellings before
  o         os_logos;
  r         record;
begin
  if v_name = '' or length(v_name) > 120 then raise exception 'Give the name, 120 characters at most.' using errcode = 'OS428'; end if;
  if v_look not in ('picture', 'icon', 'letters') then raise exception 'Pick a picture, an icon or letters for %.', v_name; end if;
  select coalesce(array_agg(distinct k), '{}') into v_kinds from jsonb_array_elements_text(coalesce(p -> 'kinds', '[]')) k where k in ('vendor', 'sponsor', 'fund');

  -- by its id; without one, by its name: somebody may have added it meanwhile
  if nullif(p ->> 'id', '') is not null then
    select * into o from os_logos where id = (p ->> 'id')::uuid for update;
  else
    select l.* into o from os_logos l join os_logo_names n on n.logo_id = l.id where n.key = os_logo_key(v_name) for update of l;
  end if;
  if coalesce(p ->> 'id', '') <> '' and o.id is null or o.id is not null and (p ->> 'seen')::timestamptz is distinct from o.changed_at then
    raise exception 'Someone else changed the picture for % while you had it open. Reload to see theirs.', v_name using errcode = 'OS409';
  end if;
  if o.id is not null then select array_agg(key) into v_had from os_logo_names where logo_id = o.id; end if;

  -- who may: somebody who looks after one of the places where it stands
  v_kinds := array(select k from unnest(v_kinds) k where k = any (v_may));
  if o.id is not null and not (o.kinds || os_logo_where(v_had)) && v_may
    or o.id is null and not coalesce(nullif(os_logo_where(array[os_logo_key(v_name)]), '{}'), v_kinds) && v_may and not is_admin() then
    raise exception 'Your role does not allow changing the picture for %.', v_name using errcode = '42501';
  end if;
  v_kinds := array(select distinct k from unnest(v_kinds || coalesce(o.kinds, '{}')) k order by k);
  if v_kinds = '{}' then v_kinds := os_logo_where(array[os_logo_key(v_name)]); end if;
  if v_kinds = '{}' then v_kinds := '{vendor}'; end if;

  if v_look = 'icon' then
    v_icon := coalesce(p ->> 'icon', '');
    if v_icon !~ '^[a-z][a-z0-9-]{0,30}$' then raise exception 'Pick an icon for %.', v_name using errcode = 'OS428'; end if;
  elsif v_look = 'picture' then
    if nullif(p ->> 'picture', '') is not null then
      begin
        v_bytes := decode(regexp_replace(p ->> 'picture', '^data:[a-z/+.-]*;base64,', ''), 'base64');
      exception when others then raise exception 'The picture for % didn''t arrive whole. Try again.', v_name;
      end;
      v_mime := os_logo_mime(v_bytes);
      if v_mime is null then raise exception 'The picture for % has to be a PNG, JPG or WebP file.', v_name; end if;
      if octet_length(v_bytes) > 60000 then raise exception 'The picture for % is too big: 60 KB at most.', v_name; end if;
    elsif o.picture is not null then
      v_bytes := o.picture; v_mime := o.mime; v_version := o.version;
    else
      raise exception 'Choose a picture for %.', v_name using errcode = 'OS428';
    end if;
  end if;
  v_dark := v_dark and v_look = 'picture';
  if v_look = 'letters' then
    v_letters := btrim(coalesce(p ->> 'letters', ''));
    v_color := lower(coalesce(p ->> 'color', ''));
    if length(v_letters) > 4 then raise exception 'Four letters at most for %.', v_name; end if;
    if v_color !~ '^(#[0-9a-f]{6})?$' then raise exception 'Pick a color for %.', v_name; end if;
  end if;

  if o.id is null then
    insert into os_logos (name, look, icon, letters, color, on_dark, picture, mime, version, kinds, first_set, changed_by, changed_by_name)
    values (v_name, v_look, v_icon, v_letters, v_color, v_dark, v_bytes, v_mime, v_version, v_kinds, p_first, auth.uid(), coalesce(my_name(), '')) returning * into o;
  else
    update os_logos set name = v_name, look = v_look, icon = v_icon, letters = v_letters, color = v_color, on_dark = v_dark, picture = v_bytes, mime = v_mime, version = v_version, kinds = v_kinds,
      first_set = p_first, changed_at = clock_timestamp(), changed_by = auth.uid(), changed_by_name = coalesce(my_name(), '') where id = o.id;
  end if;

  -- its spellings: the name itself and what it's also written as
  delete from os_logo_names where logo_id = o.id;
  for r in select distinct on (os_logo_key(w)) os_logo_key(w) as key, btrim(w) as w
    from (select v_name as w, 0 as at union all select x, 1 from jsonb_array_elements_text(coalesce(p -> 'also', '[]')) x) a where btrim(w) <> '' order by os_logo_key(w), at, w
  loop
    if length(r.w) > 120 then raise exception 'A spelling can be 120 characters at most.'; end if;
    if exists (select 1 from os_logo_names where key = r.key) then
      raise exception '"%" is already a name of another picture. Take it off there first.', r.w using errcode = 'OS412';
    end if;
    -- a spelling can't take the picture away from a name somebody else looks after
    if not r.key = any (v_had) and not coalesce(nullif(os_logo_where(array[r.key]), '{}'), v_may) && v_may then
      raise exception '"%" stands where you can''t change pictures. Ask an Admin to join them.', r.w using errcode = '42501';
    end if;
    insert into os_logo_names (key, logo_id, written) values (r.key, o.id, r.w);
  end loop;
  if (select count(*) from os_logo_names where logo_id = o.id) > 100 then raise exception 'That''s too many spellings for %.', v_name; end if;

  -- plain letters and no other spelling: the same as not being on the list
  if v_look = 'letters' and v_letters = '' and v_color = '' and (select count(*) from os_logo_names where logo_id = o.id) = 1 then
    delete from os_logos where id = o.id;
    return null;
  end if;
  return o.id;
end;
$$;

/**
 * Save one. p: { id?, seen?, name, also: […], kinds: […], look: picture | icon | letters, icon?, letters?, color?, dark?, picture? }
 * picture: the file as base64; left out, the one it has stays. seen: when it was last changed, as the page knew it. kinds are added to
 * the ones it has. → its line (os_logo_line), or null when it's letters again.
 */
create or replace function public.os_logo_save(p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_id uuid;
begin
  if os_logo_may() = '{}' then raise exception 'Your role does not allow changing logos.' using errcode = '42501'; end if;
  v_id := os_logo_write(p, false);
  return os_logo_line(v_id);   -- (a statement of its own, so it sees what was just written)
end;
$$;

/** The first set, for Admins: many at once, all or none. Each like os_logo_save. → how many. */
create or replace function public.os_logo_import(p_rows jsonb)
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare r jsonb; n int := 0;
begin
  if not os_logo_here() or not is_admin() then raise exception 'Only an Admin can add many logos at once, on the one.solar website.' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 200 then raise exception 'Between 1 and 200 at a time.'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    perform os_logo_write(r, true);
    n := n + 1;
  end loop;
  return n;
end;
$$;

revoke execute on function public.os_logo_key(text), public.os_logo_here(), public.os_logo_uses(), public.os_logo_seen(), public.os_logo_mime(bytea),
  public.os_logo_may(), public.os_logo_where(text[]), public.os_logo_line(uuid),
  public.os_logo_write(jsonb, boolean) from public, anon, authenticated;
revoke execute on function public.os_logo_list(), public.os_logo_pictures(uuid[]), public.os_logo_open(text), public.os_logo_all(), public.os_logo_save(jsonb), public.os_logo_import(jsonb) from public, anon;
grant execute on function public.os_logo_list(), public.os_logo_pictures(uuid[]), public.os_logo_open(text), public.os_logo_all(), public.os_logo_save(jsonb), public.os_logo_import(jsonb) to authenticated;

select public.migration_done(170, '170_logos.sql');
