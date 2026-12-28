-- GatorWire's wiring projects live here instead of in a public GitHub repository, one per car.
--   Look:   everyone on the team. Guests, former members and signed-out visitors get nothing.
--   Change: nobody, except the Chief Engineers and leads of the divisions in the setting "gatorwire" (Electrical and
--           Powertrain to start with) for as long as they hold that role, Admins, and people one of them gave access to.
--   Giving access, starting, renaming and locking a car: those Chief Engineers and leads, and Admins.
-- Nobody reads or writes these tables directly: everything goes through the functions below, which check.
-- It starts empty. The project itself is brought in from a file, in GatorWire.
select public.migration_begin(134);

create table if not exists public.gw_cars (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (length(btrim(name)) between 1 and 80),
  program_id      uuid references public.pm_programs(id) on delete set null,   -- its car cycle (063), if there is one
  version         int not null default 0,          -- goes up by one with every save; a save has to name the one it replaces
  counts          jsonb not null default '{}',
  saved_at        timestamptz not null default now(),
  saved_by_name   text not null default '',
  locked_at       timestamptz,
  locked_by_name  text not null default '',
  created_by      uuid references public.profiles(id) on delete set null,
  created_by_name text not null default '',
  created_at      timestamptz not null default now()
);
create unique index if not exists gw_cars_one_name on public.gw_cars (lower(name));
create unique index if not exists gw_cars_one_program on public.gw_cars (program_id) where program_id is not null;

/** Every version that is kept; the one whose number is the car's is what everyone sees. Postgres compresses `body` itself. */
create table if not exists public.gw_versions (
  id         bigint generated always as identity primary key,
  car_id     uuid not null references public.gw_cars(id) on delete cascade,
  version    int not null,
  kind       text not null check (kind in ('edit', 'blank', 'copy', 'file', 'restore')),
  name       text not null default '',             -- a version somebody named is always kept
  summary    text not null default '',
  body       text not null,                        -- the project, as GatorWire writes it to a file
  counts     jsonb not null default '{}',
  by_id      uuid references public.profiles(id) on delete set null,
  by_name    text not null default '',
  started_at timestamptz not null default now(),   -- one person's saves within ten minutes are one row
  saved_at   timestamptz not null default now(),
  unique (car_id, version)
);
create index if not exists gw_versions_by on public.gw_versions (by_id);

create table if not exists public.gw_editors (
  user_id       uuid primary key references public.profiles(id) on delete cascade,
  given_by_name text not null default '',
  created_at    timestamptz not null default now()
);

create table if not exists public.gw_requests (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles(id) on delete cascade,
  car_id          uuid references public.gw_cars(id) on delete set null,
  note            text not null default '',
  state           text not null default 'waiting' check (state in ('waiting', 'allowed', 'declined', 'closed')),
  asked_at        timestamptz not null default now(),
  decided_at      timestamptz,
  decided_by_name text not null default ''
);
create unique index if not exists gw_requests_one_waiting on public.gw_requests (user_id) where state = 'waiting';
create index if not exists gw_requests_user on public.gw_requests (user_id, asked_at desc);

alter table public.gw_cars enable row level security;
alter table public.gw_versions enable row level security;
alter table public.gw_editors enable row level security;
alter table public.gw_requests enable row level security;
revoke all on public.gw_cars, public.gw_versions, public.gw_editors, public.gw_requests from public, anon, authenticated;
revoke all on sequence public.gw_versions_id_seq from public, anon, authenticated;

-- ---- Who may ---------------------------------------------------------------------------------------------------

-- Which divisions count. Looked up once; if one isn't there the list is just shorter, and an Admin picks them in GatorWire.
insert into public.app_settings (key, value)
select 'gatorwire', jsonb_build_object('divisions', coalesce(jsonb_agg(d.id order by d.name), '[]'))
from public.org_divisions d where d.archived_at is null and lower(btrim(d.name)) in ('electrical', 'powertrain')
on conflict (key) do nothing;

create or replace function public.gwx_divisions()
returns text[] language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(array_agg(x), '{}') from app_settings s,
    jsonb_array_elements_text(case when jsonb_typeof(s.value -> 'divisions') = 'array' then s.value -> 'divisions' else '[]' end) x
  where s.key = 'gatorwire';
$$;

/** Is this person, right now, a Chief Engineer of one of those divisions, or the lead of a subsystem in one? (The same test as the Vault's, 129.) */
create or replace function public.gwx_leads(p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select p_user is not null and is_member(p_user) and exists (
    select 1 from person_org po
    join profile_roles r on r.user_id = po.user_id
    left join org_subsystems s on s.id = po.subsystem_id
    join org_divisions d on d.id = coalesce(s.division_id, po.division_id)
    where po.user_id = p_user and d.archived_at is null and d.id::text = any (gwx_divisions())
      and (r.role = eval_seed_key('ce')
        or (r.role = eval_seed_key('subsystem_lead') and po.leads and s.id is not null and s.archived_at is null)));
$$;

/** Who may give access, and start, rename and lock a car. Admins too, so there is always somebody. */
create or replace function public.gwx_can_give(p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select p_user is not null and is_member(p_user) and (user_has_permission(p_user, 'site.admin') or gwx_leads(p_user)) $$;

create or replace function public.gwx_can_edit(p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select p_user is not null and is_member(p_user) and (exists (select 1 from gw_editors where user_id = p_user) or gwx_can_give(p_user)) $$;

create or replace function public.gwx_need_member()
returns void language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not is_member(auth.uid()) then raise exception 'The team''s wiring is only for people on the team.' using errcode = 'OS403'; end if;
end;
$$;
create or replace function public.gwx_need_give()
returns void language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not gwx_can_give(auth.uid()) then
    raise exception 'Only the Chief Engineers and leads who look after the wiring, and Admins, can do this.' using errcode = 'OS403';
  end if;
end;
$$;

create or replace function public.gwx_name(p_user uuid)
returns text language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select coalesce(nullif(btrim(full_name), ''), email) from profiles where id = p_user), '') $$;

/** The car, held until this save is done, once the person may change it. */
create or replace function public.gwx_car_to_change(p_car uuid)
returns public.gw_cars language plpgsql security definer set search_path = public, pg_temp
as $$
declare c gw_cars;
begin
  if not gwx_can_edit(auth.uid()) then raise exception 'You need access to change the wiring.' using errcode = 'OS403'; end if;
  select * into c from gw_cars where id = p_car for update;
  if c.id is null then raise exception 'That car isn''t there any more.'; end if;
  if c.locked_at is not null then raise exception '% is locked, so it can''t be changed.', c.name using errcode = 'OS423'; end if;
  return c;
end;
$$;

-- ---- What a project has to look like -----------------------------------------------------------------------------

/** The project as JSON, or a plain reason why it isn't one. GatorWire cleans the drawing each time it's shown; this only checks the shape. */
create or replace function public.gwx_check(p_text text)
returns jsonb language plpgsql immutable set search_path = public, pg_temp
as $$
declare v jsonb; k text;
begin
  if octet_length(coalesce(p_text, '')) = 0 then raise exception 'There is nothing in that project.'; end if;
  if octet_length(p_text) > 3 * 1024 * 1024 then raise exception 'That project is too big (3 MB at most).'; end if;
  begin v := p_text::jsonb; exception when others then raise exception 'That isn''t a GatorWire project.'; end;
  if jsonb_typeof(v) <> 'object' or v ->> 'format' is distinct from 'gatorwire-workspace' then raise exception 'That isn''t a GatorWire project.'; end if;
  if v -> 'version' is distinct from '1'::jsonb then raise exception 'That project was made by a newer GatorWire.'; end if;
  if coalesce(jsonb_typeof(v #> '{dataset,project}'), '') <> 'object' then raise exception 'That project has no wiring in it.'; end if;
  foreach k in array array['enclosures', 'components', 'connectors', 'junctions', 'matings', 'segments', 'netdefs', 'harnesses', 'links', 'parts'] loop
    if coalesce(jsonb_typeof(v #> array['dataset', k]), '') <> 'array' then raise exception 'That project is missing its %.', k; end if;
    if exists (select 1 from jsonb_array_elements(v #> array['dataset', k]) x where jsonb_typeof(x) <> 'object' or coalesce(x ->> 'id', '') = '') then
      raise exception 'Something in that project''s % has no id.', k;
    end if;
  end loop;
  if coalesce(jsonb_typeof(v #> '{diagram,drawio}'), '') <> 'string' or position('<mxfile' in v #>> '{diagram,drawio}') = 0
     or coalesce(jsonb_typeof(v #> '{diagram,svg}'), '') <> 'string' or position('<svg' in v #>> '{diagram,svg}') = 0 then
    raise exception 'That project has no drawing in it.';
  end if;
  return v;
end;
$$;

create or replace function public.gwx_counts(p jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$
  select jsonb_build_object('wires', jsonb_array_length(p #> '{dataset,segments}'), 'connectors', jsonb_array_length(p #> '{dataset,connectors}'),
    'items', jsonb_array_length(p #> '{dataset,components}'), 'splices', jsonb_array_length(p #> '{dataset,junctions}'));
$$;

/** What changed between two versions, in a few words: "3 wires changed, 1 connector added, drawing changed". '' when nothing did. */
create or replace function public.gwx_summary(p_old jsonb, p_new jsonb)
returns text language sql immutable set search_path = public, pg_temp
as $$
  with lists(k, one, many, o) as (values ('segments', 'wire', 'wires', 1), ('connectors', 'connector', 'connectors', 2), ('components', 'item', 'items', 3), ('junctions', 'splice', 'splices', 4),
      ('harnesses', 'harness', 'harnesses', 5), ('enclosures', 'zone', 'zones', 6)),
  a as (select distinct on (k, x ->> 'id') k, x ->> 'id' as id, x from lists, jsonb_array_elements(p_old #> array['dataset', k]) x),
  b as (select distinct on (k, x ->> 'id') k, x ->> 'id' as id, x from lists, jsonb_array_elements(p_new #> array['dataset', k]) x),
  d as (select k, case when a.x is null then 'added' when b.x is null then 'removed' else 'changed' end as did, count(*) as n
        from a full join b using (k, id) where a.x is distinct from b.x group by 1, 2),
  said as (select l.o, case d.did when 'changed' then 1 when 'added' then 2 else 3 end as p, d.n || ' ' || case when d.n = 1 then l.one else l.many end || ' ' || d.did as t from d join lists l using (k)
    union all select 8, 0, 'drawing changed' where p_old #>> '{diagram,drawio}' is distinct from p_new #>> '{diagram,drawio}'
    union all select 9, 0, 'other details changed' where (p_old -> 'dataset') - (select array_agg(k) from lists) is distinct from (p_new -> 'dataset') - (select array_agg(k) from lists))
  select coalesce(string_agg(t, ', ' order by o, p), '') from said;
$$;

-- ---- Keeping versions ----------------------------------------------------------------------------------------------

/**
 * So the history can't grow without end: every version of the last 7 days (200 at most), then the last one of each day for
 * 90 days, then the last one of each week. Always kept: the one in use, named ones, and the one a car started with.
 */
create or replace function public.gwx_thin(p_car uuid)
returns void language sql security definer set search_path = public, pg_temp
as $$
  with r as (
    select id, kind, name, version, saved_at,
      row_number() over (order by version desc) as n,
      row_number() over (partition by os_day(saved_at) order by version desc) as in_day,
      row_number() over (partition by date_trunc('week', os_day(saved_at)::timestamp) order by version desc) as in_week
    from gw_versions where car_id = p_car)
  delete from gw_versions v using r, gw_cars c
  where v.id = r.id and c.id = p_car and r.version <> c.version and r.name = '' and r.kind not in ('blank', 'copy', 'file')
    and not (r.saved_at > now() - interval '7 days' and r.n <= 200)
    and not (r.saved_at > now() - interval '90 days' and r.in_day = 1)
    and r.in_week <> 1;
$$;

/** Make this the car's version. The caller holds the car and has checked who's asking. Returns the version number. */
create or replace function public.gwx_put(p_car uuid, p_kind text, p_text text, p_note text)
returns int language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v       jsonb := gwx_check(p_text);
  n       jsonb := gwx_counts(v);
  c       gw_cars;
  last    gw_versions;
  before  gw_versions;
  v_same  boolean;
  v_note  text := coalesce(p_note, '');
begin
  select * into c from gw_cars where id = p_car;
  select * into last from gw_versions where car_id = p_car and version = c.version;
  -- one person's saves within ten minutes are one row, unless a lot just went missing (then the row before it is worth having)
  v_same := last.id is not null and p_kind = 'edit' and last.kind = 'edit' and last.name = '' and last.by_id = auth.uid() and last.started_at > now() - interval '10 minutes'
    and (select coalesce(sum(greatest((last.counts ->> k)::int - (n ->> k)::int, 0)), 0) from jsonb_object_keys(n) k) <= 5;
  if p_kind = 'edit' then
    if gwx_summary(last.body::jsonb, v) = '' and last.body::jsonb #>> '{diagram,svg}' = v #>> '{diagram,svg}' then return c.version; end if;   -- nothing new in it
    before := last;
    if v_same then select * into before from gw_versions where car_id = p_car and version < last.version order by version desc limit 1; end if;
    v_note := case when before.id is null then 'First changes' else coalesce(nullif(gwx_summary(before.body::jsonb, v), ''), 'Changed and changed back') end;
  end if;
  if v_same then
    update gw_versions set version = c.version + 1, body = p_text, counts = n, summary = left(v_note, 300), saved_at = now() where id = last.id;
  else
    insert into gw_versions (car_id, version, kind, summary, body, counts, by_id, by_name)
    values (p_car, c.version + 1, p_kind, left(v_note, 300), p_text, n, auth.uid(), gwx_name(auth.uid()));
  end if;
  update gw_cars set version = c.version + 1, counts = n, saved_at = now(), saved_by_name = gwx_name(auth.uid()) where id = p_car;
  perform gwx_thin(p_car);
  return c.version + 1;
end;
$$;

-- ---- What GatorWire calls: the cars ----------------------------------------------------------------------------------

/** Who gets a request to edit in their Inbox: the Chief Engineers and leads; Admins only when there are none. */
create or replace function public.gwx_askable()
returns uuid[] language sql stable security definer set search_path = public, pg_temp
as $$
  with leads as (select id, full_name from profiles where gwx_leads(id))
  select coalesce((select array_agg(id order by full_name) from leads),
                  (select array_agg(p.id order by p.full_name) from profiles p where is_member(p.id) and user_has_permission(p.id, 'site.admin')), '{}');
$$;

/** My latest request, for the page: { state, at, by, again } (again: from when I can ask again after a "not now"). */
create or replace function public.gwx_my_request()
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('state', state, 'at', asked_at, 'by', decided_by_name, 'decided', decided_at,
      'again', case when state = 'declined' then decided_at + interval '3 days' end)
  from gw_requests where user_id = auth.uid() and state in ('waiting', 'declined') order by asked_at desc limit 1;
$$;

/** Everything the page needs to start: me, the cars, and the car cycles a new one can belong to. No project text. */
create or replace function public.gw_home()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare me uuid := auth.uid(); v_give boolean;
begin
  if me is null or not is_member(me) then return jsonb_build_object('member', false); end if;
  v_give := gwx_can_give(me);
  return jsonb_build_object('member', true, 'me', jsonb_build_object('id', me, 'name', gwx_name(me)), 'edit', gwx_can_edit(me), 'give', v_give, 'admin', has_permission('site.admin'),
    'cars', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'program', c.program_id, 'current', coalesce(p.is_current, false), 'version', c.version, 'counts', c.counts,
          'saved', c.saved_at, 'by', c.saved_by_name, 'locked', c.locked_at, 'locked_by', c.locked_by_name) order by coalesce(p.is_current, false) desc, c.created_at desc)
        from gw_cars c left join pm_programs p on p.id = c.program_id), '[]'),
    'programs', case when v_give then coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'current', p.is_current) order by p.is_current desc, p.sort, p.name)
        from pm_programs p where p.archived_at is null), '[]') else '[]' end,
    'request', case when gwx_can_edit(me) then null else gwx_my_request() end,
    'askable', case when gwx_can_edit(me) then '[]' else (select coalesce(jsonb_agg(gwx_name(a)), '[]') from unnest(gwx_askable()) a) end,
    'waiting', case when v_give then (select count(*) from gw_requests r where r.state = 'waiting' and is_member(r.user_id) and not gwx_can_edit(r.user_id)) else 0 end);
end;
$$;

/** Has anything changed? Asked every half minute, so it's only a few words: never the project itself. */
create or replace function public.gw_look(p_car uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform gwx_need_member();
  return (select jsonb_build_object('version', c.version, 'name', c.name, 'saved', c.saved_at, 'by', c.saved_by_name, 'locked', c.locked_at, 'locked_by', c.locked_by_name,
      'edit', gwx_can_edit(auth.uid()), 'give', gwx_can_give(auth.uid())) from gw_cars c where c.id = p_car);
end;
$$;

/** The project: the version in use, or (p_id) an older one. */
create or replace function public.gw_open(p_car uuid, p_id bigint)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  perform gwx_need_member();
  select jsonb_build_object('version', c.version, 'name', c.name, 'saved', c.saved_at, 'by', c.saved_by_name, 'locked', c.locked_at, 'locked_by', c.locked_by_name, 'text', v2.body) into v
  from gw_cars c join gw_versions v2 on v2.car_id = c.id and (case when p_id is null then v2.version = c.version else v2.id = p_id end) where c.id = p_car;
  if v is null then raise exception 'That version isn''t there any more.'; end if;
  return v;
end;
$$;

/** Save over the version the page last saw. Someone saved in between: refused (OS409), and the page merges and tries again. */
create or replace function public.gw_save(p_car uuid, p_version int, p_text text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare c gw_cars := gwx_car_to_change(p_car);
begin
  if c.version is distinct from p_version then raise exception 'Someone else saved first.' using errcode = 'OS409'; end if;
  return jsonb_build_object('version', gwx_put(p_car, 'edit', p_text, ''));
end;
$$;

create or replace function public.gwx_car_name(p_name text, p_not uuid)
returns text language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
  if v = '' then raise exception 'Give the car a name.'; end if;
  if length(v) > 80 then raise exception 'That name is too long (80 letters at most).'; end if;
  if exists (select 1 from gw_cars where lower(name) = lower(v) and id is distinct from p_not) then raise exception 'There is already a car called "%".', v using errcode = 'OS412'; end if;
  return v;
end;
$$;
create or replace function public.gwx_car_program(p_program uuid, p_not uuid)
returns void language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v text;
begin
  if p_program is null then return; end if;
  if not exists (select 1 from pm_programs where id = p_program) then raise exception 'That car cycle isn''t there any more.'; end if;
  select name into v from gw_cars where program_id = p_program and id is distinct from p_not;
  if v is not null then raise exception 'That car cycle already has its wiring: "%".', v using errcode = 'OS412'; end if;
end;
$$;

/** A new car. p_how: 'blank', 'copy' (of p_from) or 'file'. Either way the page sends the whole project, and it's checked like any save. */
create or replace function public.gw_start(p_name text, p_program uuid, p_how text, p_from uuid, p_text text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_id uuid; v_name text; v_note text;
begin
  perform gwx_need_give();
  perform pg_advisory_xact_lock(hashtext('gw_start'));
  if p_how is null or p_how not in ('blank', 'copy', 'file') then raise exception 'Start blank, from another car, or from a file.'; end if;
  if (select count(*) from gw_cars) >= 40 then raise exception 'That is a lot of cars already. Ask an Admin.'; end if;
  v_name := gwx_car_name(p_name, null);
  perform gwx_car_program(p_program, null);
  v_note := case p_how when 'blank' then 'Started empty' when 'file' then 'Brought in from a file'
    else 'Copied from ' || coalesce((select name from gw_cars where id = p_from), 'another car') end;
  insert into gw_cars (name, program_id, created_by, created_by_name) values (v_name, p_program, auth.uid(), gwx_name(auth.uid())) returning id into v_id;
  perform gwx_put(v_id, p_how, p_text, v_note);
  return (select jsonb_build_object('id', id, 'version', version, 'counts', counts) from gw_cars where id = v_id);
end;
$$;

create or replace function public.gw_rename(p_car uuid, p_name text, p_program uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform gwx_need_give();
  perform pg_advisory_xact_lock(hashtext('gw_start'));
  perform gwx_car_program(p_program, p_car);
  update gw_cars set name = gwx_car_name(p_name, p_car), program_id = p_program where id = p_car;
  if not found then raise exception 'That car isn''t there any more.'; end if;
end;
$$;

create or replace function public.gw_lock(p_car uuid, p_on boolean)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform gwx_need_give();
  update gw_cars set locked_at = case when p_on then coalesce(locked_at, now()) end, locked_by_name = case when p_on then case when locked_at is null then gwx_name(auth.uid()) else locked_by_name end else '' end where id = p_car;
  if not found then raise exception 'That car isn''t there any more.'; end if;
end;
$$;

/** The versions that are kept, newest first. */
create or replace function public.gw_history(p_car uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform gwx_need_member();
  return coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'version', v.version, 'kind', v.kind, 'name', v.name, 'summary', v.summary, 'by', v.by_name, 'at', v.saved_at, 'counts', v.counts) order by v.version desc)
    from gw_versions v where v.car_id = p_car), '[]');
end;
$$;

/** An older version comes back as a new save, so the one it replaces stays in the history too. */
create or replace function public.gw_restore(p_car uuid, p_id bigint, p_version int)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare c gw_cars := gwx_car_to_change(p_car); v gw_versions;
begin
  if c.version is distinct from p_version then raise exception 'Someone saved a moment ago. Look again, then bring it back.' using errcode = 'OS409'; end if;
  select * into v from gw_versions where id = p_id and car_id = p_car;
  if v.id is null then raise exception 'That version isn''t there any more.'; end if;
  if v.version = c.version then raise exception 'That is the version in use.'; end if;
  return jsonb_build_object('version', gwx_put(p_car, 'restore', v.body,
    'Went back to ' || case when v.name <> '' then '"' || v.name || '"' else 'the version from ' || to_char(v.saved_at at time zone 'America/New_York', 'Mon FMDD, FMHH12:MI AM') end));
end;
$$;

/** Give a version a name ("As built for FSGP"): it's kept for good. '' takes the name off. */
create or replace function public.gw_name_version(p_id bigint, p_name text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare v gw_versions; v_name text := left(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')), 80);
begin
  if not gwx_can_edit(auth.uid()) then raise exception 'You need access to change the wiring.' using errcode = 'OS403'; end if;
  select * into v from gw_versions where id = p_id;
  if v.id is null then raise exception 'That version isn''t there any more.'; end if;
  perform 1 from gw_cars where id = v.car_id for update;
  if v_name <> '' and v.name = '' and (select count(*) from gw_versions where car_id = v.car_id and name <> '') >= 40 then
    raise exception 'A car can have 40 named versions. Take the name off one first.';
  end if;
  update gw_versions set name = v_name where id = p_id;
end;
$$;

-- ---- Access -----------------------------------------------------------------------------------------------------------

alter table public.os_notices drop constraint if exists os_notices_kind_check;
alter table public.os_notices add constraint os_notices_kind_check
  check (kind in ('eval_shared', 'event_cancelled', 'role', 'order', 'sponsor_lead', 'joined', 'wiring'));

/** One line in someone's Inbox → Updates. The newest answer replaces the one before, so nobody collects a pile of them. */
create or replace function public.gwx_tell(p_user uuid, p_title text, p_body text)
returns void language sql security definer set search_path = public, pg_temp
as $$
  insert into os_notices (user_id, kind, ref_id, actor_name, title, body)
  select p_user, 'wiring', p_user, gwx_name(auth.uid()), p_title, p_body where p_user is distinct from auth.uid() and is_member(p_user)
  on conflict (user_id, kind, ref_id) do update set created_at = now(), read_at = null, actor_name = excluded.actor_name, title = excluded.title, body = excluded.body;
$$;

/** Who can edit and why, who is asking, and who could be given access. For the people who give it. */
create or replace function public.gw_access()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform gwx_need_give();
  return jsonb_build_object(
    'leads', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', gwx_name(id)) order by full_name), '[]') from profiles where gwx_leads(id)),
    'editors', (select coalesce(jsonb_agg(jsonb_build_object('id', e.user_id, 'name', gwx_name(e.user_id), 'by', e.given_by_name, 'at', e.created_at) order by gwx_name(e.user_id)), '[]')
      from gw_editors e where is_member(e.user_id)),
    'waiting', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', gwx_name(r.user_id), 'note', r.note, 'at', r.asked_at) order by r.asked_at), '[]')
      from gw_requests r where r.state = 'waiting' and is_member(r.user_id) and not gwx_can_edit(r.user_id)),
    'people', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', gwx_name(id), 'email', email) order by full_name), '[]') from profiles where is_member(id) and not gwx_can_edit(id)),
    'divisions', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'on', id::text = any (gwx_divisions())) order by sort, name), '[]') from org_divisions where archived_at is null),
    'admin', has_permission('site.admin'));
end;
$$;

create or replace function public.gw_give(p_user uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform gwx_need_give();
  if p_user is null or not is_member(p_user) then raise exception 'Only someone on the team can edit the wiring.'; end if;
  if gwx_can_edit(p_user) then return; end if;
  insert into gw_editors (user_id, given_by_name) values (p_user, gwx_name(auth.uid())) on conflict (user_id) do nothing;
  update gw_requests set state = 'allowed', decided_at = now(), decided_by_name = gwx_name(auth.uid()) where user_id = p_user and state = 'waiting';
  perform gwx_tell(p_user, 'You can edit the wiring now', gwx_name(auth.uid()) || ' gave you access in GatorWire.');
end;
$$;

create or replace function public.gw_take(p_user uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform gwx_need_give();
  delete from gw_editors where user_id = p_user;
  if found and not gwx_can_edit(p_user) then perform gwx_tell(p_user, 'You can''t edit the wiring any more', gwx_name(auth.uid()) || ' ended your access. You can still look at everything.'); end if;
end;
$$;

/** "Can I edit?" One at a time: asking again while one is waiting changes nothing. After a "not now", from three days later. */
create or replace function public.gw_ask(p_car uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare r gw_requests;
begin
  perform gwx_need_member();
  perform 1 from profiles where id = auth.uid() for update;   -- two clicks at once are one request
  if gwx_can_edit(auth.uid()) then return jsonb_build_object('state', 'allowed'); end if;
  select * into r from gw_requests where user_id = auth.uid() order by asked_at desc limit 1;
  if r.state = 'declined' and r.decided_at > now() - interval '3 days' then
    raise exception '% said not now. You can ask again on %.', coalesce(nullif(r.decided_by_name, ''), 'Someone'), to_char((r.decided_at + interval '3 days') at time zone 'America/New_York', 'Mon FMDD');
  end if;
  if r.state is distinct from 'waiting' then
    insert into gw_requests (user_id, car_id, note) values (auth.uid(), (select id from gw_cars where id = p_car), left(btrim(coalesce(p_note, '')), 300));
  end if;
  return gwx_my_request();
end;
$$;

create or replace function public.gw_answer(p_request uuid, p_yes boolean)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare r gw_requests;
begin
  perform gwx_need_give();
  if p_yes is null then raise exception 'Allow it, or say not now.'; end if;
  select * into r from gw_requests where id = p_request for update;
  if r.id is null then raise exception 'That request isn''t there any more.'; end if;
  if r.state <> 'waiting' then raise exception '% already answered this.', coalesce(nullif(r.decided_by_name, ''), 'Someone') using errcode = 'OS409'; end if;
  if p_yes then perform gw_give(r.user_id); return; end if;
  update gw_requests set state = 'declined', decided_at = now(), decided_by_name = gwx_name(auth.uid()) where id = r.id;
  perform gwx_tell(r.user_id, 'Editing the wiring: not now', gwx_name(auth.uid()) || ' can''t give you access right now. You can still look at everything, and ask again in a few days.');
end;
$$;

/** Whose Chief Engineers and leads look after the wiring. Admins only. */
create or replace function public.gw_set_divisions(p_ids uuid[])
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not is_member() or not has_permission('site.admin') then raise exception 'Only an Admin can change this.' using errcode = 'OS403'; end if;
  insert into app_settings (key, value, updated_at, updated_by)
  values ('gatorwire', jsonb_build_object('divisions', (select coalesce(jsonb_agg(id order by name), '[]') from org_divisions where id = any (p_ids))), now(), auth.uid())
  on conflict (key) do update set value = app_settings.value || excluded.value, updated_at = now(), updated_by = auth.uid();
end;
$$;

/** Someone left the team (or is back to being a guest): their access ends, and doesn't come back by itself if they do. */
create or replace function public.gw_person_left()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  delete from gw_editors where user_id = new.user_id;
  update gw_requests set state = 'closed', decided_at = now() where user_id = new.user_id and state = 'waiting';
  return new;
end;
$$;
drop trigger if exists gw_person_left on public.profile_roles;
create trigger gw_person_left after insert on public.profile_roles for each row when (new.role in ('alumni', 'guest')) execute function public.gw_person_left();

-- ---- Inbox --------------------------------------------------------------------------------------------------------------

/** "Waiting on you": one line for each person asking. `ask` is the request, so the Inbox can answer it on the spot. */
create or replace function public.gw_inbox()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not exists (select 1 from gw_requests where state = 'waiting') or not is_member() or not auth.uid() = any (gwx_askable()) then return '[]'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('app', 'gatorwire', 'kind', 'wiring_access', 'title', gwx_name(r.user_id) || ' asks to edit the wiring',
      'note', case when r.note = '' then 'No reason given.' else r.note end, 'href', 'gatorwire/#access', 'count', null, 'due', os_day(r.asked_at), 'urgent', true, 'ask', r.id) order by r.asked_at)
    from gw_requests r where r.state = 'waiting' and is_member(r.user_id) and not gwx_can_edit(r.user_id)), '[]');
end;
$$;

/** 130's, and 134: people asking to edit the wiring. */
alter function public.my_inbox() rename to my_inbox_130;
create or replace function public.my_inbox()
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select gw_inbox() || my_inbox_130() $$;

/** 118's, and 134: the answer to a request, and access given or ended. Run as the person. */
alter function public.my_notice_updates() rename to my_notice_updates_118;
create or replace function public.my_notice_updates()
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select my_notice_updates_118() || coalesce((select jsonb_agg(jsonb_build_object('id', 's' || s.id, 'app', 'gatorwire', 'kind', 'wiring', 'title', s.title, 'note', s.body,
      'href', 'gatorwire/', 'at', s.created_at, 'unread', s.read_at is null)) from os_notices s where s.user_id = auth.uid() and s.kind = 'wiring'), '[]');
$$;

revoke execute on function public.gwx_divisions(), public.gwx_leads(uuid), public.gwx_can_give(uuid), public.gwx_can_edit(uuid), public.gwx_need_member(), public.gwx_need_give(), public.gwx_name(uuid),
  public.gwx_car_to_change(uuid), public.gwx_check(text), public.gwx_counts(jsonb), public.gwx_summary(jsonb, jsonb), public.gwx_thin(uuid), public.gwx_put(uuid, text, text, text), public.gwx_askable(),
  public.gwx_my_request(), public.gwx_car_name(text, uuid), public.gwx_car_program(uuid, uuid), public.gwx_tell(uuid, text, text), public.gw_person_left() from public, anon, authenticated;
revoke execute on function public.gw_home(), public.gw_look(uuid), public.gw_open(uuid, bigint), public.gw_save(uuid, int, text), public.gw_start(text, uuid, text, uuid, text), public.gw_rename(uuid, text, uuid),
  public.gw_lock(uuid, boolean), public.gw_history(uuid), public.gw_restore(uuid, bigint, int), public.gw_name_version(bigint, text), public.gw_access(), public.gw_give(uuid), public.gw_take(uuid),
  public.gw_ask(uuid, text), public.gw_answer(uuid, boolean), public.gw_set_divisions(uuid[]), public.gw_inbox(), public.my_inbox(), public.my_inbox_130(), public.my_notice_updates(), public.my_notice_updates_118() from public, anon;
-- (my_inbox and my_notice_updates run as the person, so the ones they call have to be open to people too. Each checks for itself.)
grant execute on function public.gw_home(), public.gw_look(uuid), public.gw_open(uuid, bigint), public.gw_save(uuid, int, text), public.gw_start(text, uuid, text, uuid, text), public.gw_rename(uuid, text, uuid),
  public.gw_lock(uuid, boolean), public.gw_history(uuid), public.gw_restore(uuid, bigint, int), public.gw_name_version(bigint, text), public.gw_access(), public.gw_give(uuid), public.gw_take(uuid),
  public.gw_ask(uuid, text), public.gw_answer(uuid, boolean), public.gw_set_divisions(uuid[]), public.gw_inbox(), public.my_inbox(), public.my_inbox_130(), public.my_notice_updates(), public.my_notice_updates_118() to authenticated;

select public.migration_done(134, '134_team_wiring.sql');
