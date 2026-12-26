-- PLM Vault: each subsystem's projects, folders and file links, set up by its leads. Files stay where they are
-- (SolidWorks PDM, Altium 365, Teams): only a name, a link or a PDM path, a number, a revision and a state are kept here.
-- It starts empty. Built so everyone on the team reads, and a subsystem's leads, its division's Chief Engineers and Admins
-- change it. FOR NOW ONLY ADMINS GET IN (vaultx_in, the one place that decides): they try it out first.
select public.migration_begin(129);

/** Who gets into the Vault at all. Opening it to the team is one new migration that makes this just is_member(). */
create or replace function public.vaultx_in()
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce(is_member() and has_permission('site.admin'), false) $$;

create table if not exists public.vault_nodes (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null check (kind in ('project', 'folder', 'file')),
  subsystem_id    uuid not null references public.org_subsystems(id),
  program_id      uuid references public.pm_programs(id) on delete set null,   -- a project's car
  parent_id       uuid references public.vault_nodes(id) on delete cascade,    -- null: a project
  name            text not null check (length(btrim(name)) between 1 and 160),
  sort            int not null default 0,
  phases          jsonb not null default '[]',   -- a project's: [{id, name}], in order
  phase           text not null default '',      -- the id of the one it's in now
  link            text not null default '',
  path            text not null default '',      -- where it is in PDM: C:\SolarGators\...
  number          text not null default '',
  rev             text not null default '',
  state           text not null default '' check (state in ('', 'Working', 'In review', 'Released')),
  version         int not null default 1,
  archived_at     timestamptz,                   -- removed; can be put back
  created_by      uuid references public.profiles(id) on delete set null,
  updated_by_name text not null default '',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  check ((kind = 'project') = (parent_id is null))
);
create index if not exists vault_nodes_parent on public.vault_nodes (parent_id);
create index if not exists vault_nodes_subsystem on public.vault_nodes (subsystem_id);
create unique index if not exists vault_nodes_one_name on public.vault_nodes
  (coalesce(parent_id, subsystem_id), coalesce(case when parent_id is null then program_id end, '00000000-0000-0000-0000-000000000000'::uuid), lower(name)) where archived_at is null;

/** How each person likes the Vault to look (sorting, columns, sizes, pins). */
create table if not exists public.vault_prefs (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  prefs      jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

/** The 3D model of a car, kept in private storage (bucket "vault-models"). The newest one for a car is shown. */
create table if not exists public.vault_models (
  id              uuid primary key default gen_random_uuid(),
  program_id      uuid references public.pm_programs(id) on delete cascade,   -- null: no car
  path            text not null unique,
  name            text not null default '',
  size            int not null default 0,
  created_by      uuid references public.profiles(id) on delete set null,
  created_by_name text not null default '',
  created_at      timestamptz not null default now()
);
/** Which project, folder or subsystem a part of the model opens. By the part's name, so a newer model keeps its links. */
create table if not exists public.vault_parts (
  id              uuid primary key default gen_random_uuid(),
  program_id      uuid references public.pm_programs(id) on delete cascade,
  part            text not null check (length(part) between 1 and 300),
  subsystem_id    uuid not null references public.org_subsystems(id),
  node_id         uuid references public.vault_nodes(id) on delete cascade,   -- null: the subsystem itself
  split           boolean not null default false,   -- a subsystem whose projects are picked one by one
  updated_by_name text not null default '',
  updated_at      timestamptz not null default now()
);
create unique index if not exists vault_parts_one on public.vault_parts (coalesce(program_id, '00000000-0000-0000-0000-000000000000'::uuid), part);

alter table public.vault_models enable row level security;
alter table public.vault_parts enable row level security;
alter table public.vault_nodes enable row level security;
alter table public.vault_prefs enable row level security;
drop policy if exists "team reads" on public.vault_nodes;
create policy "team reads" on public.vault_nodes for select to authenticated using ((select vaultx_in()));
drop policy if exists "own view" on public.vault_prefs;
create policy "own view" on public.vault_prefs for select to authenticated using (user_id = (select auth.uid()) and (select vaultx_in()));
drop policy if exists "team reads" on public.vault_models;
create policy "team reads" on public.vault_models for select to authenticated using ((select vaultx_in()));
drop policy if exists "team reads" on public.vault_parts;
create policy "team reads" on public.vault_parts for select to authenticated using ((select vaultx_in()));
revoke all on public.vault_nodes, public.vault_prefs, public.vault_models, public.vault_parts from public, anon, authenticated;
grant select on public.vault_nodes, public.vault_prefs, public.vault_models, public.vault_parts to authenticated;

/** Who may change a subsystem's part of the Vault: Admins, its leads, and Chief Engineers of its division. */
create or replace function public.vaultx_can_edit(p_sub uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select vaultx_in() and (has_permission('site.admin') or exists (
    select 1 from org_subsystems s join person_org po on po.user_id = auth.uid()
    join profile_roles r on r.user_id = po.user_id
    where s.id = p_sub and (
      (r.role = eval_seed_key('subsystem_lead') and po.leads and po.subsystem_id = s.id)
      or (r.role = eval_seed_key('ce') and po.division_id = s.division_id))));
$$;

create or replace function public.vaultx_need(p_sub uuid)
returns void language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not coalesce(vaultx_can_edit(p_sub), false) then
    raise exception 'Only this subsystem''s leads, its Chief Engineers and Admins can change this.';
  end if;
end;
$$;

/** Is it there to be seen: neither it nor a folder it's in was removed. */
create or replace function public.vaultx_live(p_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  with recursive up as (
    select id, parent_id, archived_at from vault_nodes where id = p_id
    union select n.id, n.parent_id, n.archived_at from vault_nodes n join up on n.id = up.parent_id)
  select coalesce(bool_and(archived_at is null), false) from up;
$$;

/** The row, locked, once the person may change it. */
create or replace function public.vaultx_get(p_id uuid)
returns public.vault_nodes language plpgsql security definer set search_path = public, pg_temp
as $$
declare n vault_nodes;
begin
  select * into n from vault_nodes where id = p_id for update;
  if n.id is null then raise exception 'That isn''t in the Vault any more.'; end if;
  perform vaultx_need(n.subsystem_id);
  return n;
end;
$$;

create or replace function public.vaultx_name(p_name text)
returns text language plpgsql immutable set search_path = public, pg_temp
as $$
declare v text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
begin
  if v = '' then raise exception 'Give it a name.'; end if;
  if length(v) > 160 then raise exception 'That name is too long (160 letters at most).'; end if;
  return v;
end;
$$;

create or replace function public.vaultx_free(p_parent uuid, p_sub uuid, p_program uuid, p_name text, p_not uuid default null)
returns void language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from vault_nodes where archived_at is null and lower(name) = lower(p_name) and id is distinct from p_not
             and (case when p_parent is null then parent_id is null and subsystem_id = p_sub and program_id is not distinct from p_program else parent_id = p_parent end)) then
    raise exception 'There is already something called "%" there.', p_name using errcode = 'OS412';
  end if;
end;
$$;

create or replace function public.vaultx_who()
returns text language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select nullif(full_name, '') from profiles where id = auth.uid()), ''); $$;

/** What the page needs besides the folders: the cars, the subsystems (and which the person can change), and their own view. */
create or replace function public.vault_home()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if not vaultx_in() then raise exception 'PLM Vault is only open to Admins for now.'; end if;
  return jsonb_build_object(
    'cars', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'current', is_current) order by is_current desc, sort, name)
                      from pm_programs p where archived_at is null or exists (select 1 from vault_nodes v where v.program_id = p.id and v.archived_at is null)), '[]'),
    'subsystems', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'division', d.name, 'edit', vaultx_can_edit(s.id)) order by d.sort, d.name, s.sort, s.name)
                      from org_subsystems s join org_divisions d on d.id = s.division_id
                      where (s.archived_at is null and d.archived_at is null) or exists (select 1 from vault_nodes v where v.subsystem_id = s.id and v.archived_at is null)), '[]'),
    'admin', has_permission('site.admin'),
    'models', coalesce((select jsonb_agg(jsonb_build_object('car', coalesce(m.program_id::text, ''), 'path', m.path, 'name', m.name, 'at', m.created_at, 'by', m.created_by_name))
                      from (select distinct on (program_id) * from vault_models order by program_id, created_at desc, id) m), '[]'),
    'parts', coalesce((select jsonb_agg(jsonb_build_object('car', coalesce(program_id::text, ''), 'part', part, 'sub', subsystem_id, 'node', node_id, 'split', split)) from vault_parts), '[]'),
    'prefs', coalesce((select prefs from vault_prefs where user_id = auth.uid()), '{}'));
end;
$$;

create or replace function public.vaultx_phases(p_phases jsonb)
returns jsonb language plpgsql immutable set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  if jsonb_typeof(coalesce(p_phases, '[]')) <> 'array' then raise exception 'The phases aren''t a list.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id', left(coalesce(nullif(btrim(x ->> 'id'), ''), 'p' || i), 40), 'name', left(btrim(x ->> 'name'), 60)) order by i), '[]')
    into v from jsonb_array_elements(coalesce(p_phases, '[]')) with ordinality t(x, i) where btrim(coalesce(x ->> 'name', '')) <> '';
  if jsonb_array_length(v) > 20 then raise exception 'A project can have 20 phases at most.'; end if;
  if (select count(distinct x ->> 'id') <> count(*) from jsonb_array_elements(v) x) then raise exception 'Two phases have the same id.'; end if;
  return v;
end;
$$;

/** Several folders at once, in the order given. */
create or replace function public.vault_add_folders(p_parent uuid, p_names text[])
returns uuid[] language plpgsql security definer set search_path = public, pg_temp
as $$
declare p vault_nodes := vaultx_get(p_parent); v_name text; v_id uuid; v_ids uuid[] := '{}'; v_sort int;
begin
  if p.kind = 'file' then raise exception 'A folder can''t go inside a file.'; end if;
  if not vaultx_live(p_parent) then raise exception 'That folder was removed.'; end if;
  if coalesce(cardinality(p_names), 0) = 0 then raise exception 'Give it a name.'; end if;
  if cardinality(p_names) > 40 then raise exception 'That is a lot of folders. Add 40 at most at a time.'; end if;
  select coalesce(max(sort), 0) into v_sort from vault_nodes where parent_id = p_parent;
  foreach v_name in array p_names loop
    v_name := vaultx_name(v_name); v_sort := v_sort + 1;
    perform vaultx_free(p_parent, p.subsystem_id, null, v_name);
    insert into vault_nodes (kind, subsystem_id, parent_id, name, sort, created_by, updated_by_name)
      values ('folder', p.subsystem_id, p_parent, v_name, v_sort, auth.uid(), vaultx_who()) returning id into v_id;
    v_ids := v_ids || v_id;
  end loop;
  return v_ids;
end;
$$;

create or replace function public.vaultx_copy_folders(p_from uuid, p_to uuid, p_sub uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare f vault_nodes; v_id uuid;
begin
  for f in select * from vault_nodes where parent_id = p_from and kind = 'folder' and archived_at is null order by sort, name loop
    insert into vault_nodes (kind, subsystem_id, parent_id, name, sort, created_by, updated_by_name)
      values ('folder', p_sub, p_to, f.name, f.sort, auth.uid(), vaultx_who()) returning id into v_id;
    perform vaultx_copy_folders(f.id, v_id, p_sub);
  end loop;
end;
$$;

/** A new project: with the folders named, or with another project's folders and phases (never its files). */
create or replace function public.vault_add_project(p_sub uuid, p_program uuid, p_name text, p_folders text[], p_phases jsonb, p_copy uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_id uuid; v_name text := vaultx_name(p_name); c vault_nodes; v_phases jsonb := vaultx_phases(p_phases);
begin
  perform vaultx_need(p_sub);
  if exists (select 1 from org_subsystems s join org_divisions d on d.id = s.division_id where s.id = p_sub and (s.archived_at is not null or d.archived_at is not null)) then
    raise exception 'That subsystem was archived. Put it back in Admin first.';
  end if;
  if p_program is not null and not exists (select 1 from pm_programs where id = p_program) then raise exception 'That car isn''t there any more.'; end if;
  if p_copy is not null then
    select * into c from vault_nodes where id = p_copy and kind = 'project' and archived_at is null;
    if c.id is null then raise exception 'The project to copy isn''t there any more.'; end if;
    v_phases := c.phases;
  end if;
  perform vaultx_free(null, p_sub, p_program, v_name);
  insert into vault_nodes (kind, subsystem_id, program_id, name, sort, phases, phase, created_by, updated_by_name)
    values ('project', p_sub, p_program, v_name, (select coalesce(max(sort), 0) + 1 from vault_nodes where parent_id is null and subsystem_id = p_sub),
            v_phases, coalesce(v_phases -> 0 ->> 'id', ''), auth.uid(), vaultx_who()) returning id into v_id;
  if p_copy is not null then perform vaultx_copy_folders(p_copy, v_id, p_sub);
  elsif cardinality(p_folders) > 0 then perform vault_add_folders(v_id, p_folders); end if;
  return v_id;
end;
$$;

/** A file's details, checked. Only web links: a page never opens anything else. */
create or replace function public.vaultx_file(p_file jsonb)
returns jsonb language plpgsql immutable set search_path = public, pg_temp
as $$
declare v_link text := btrim(coalesce(p_file ->> 'link', '')); v_path text := btrim(coalesce(p_file ->> 'path', '')); v_state text := coalesce(p_file ->> 'state', '');
begin
  if v_link <> '' and v_link !~* '^https://[^\s/]+' then raise exception 'The link should start with https://'; end if;
  if length(v_link) > 2000 or length(v_path) > 500 then raise exception 'That link or path is too long.'; end if;
  if v_link = '' and v_path = '' then raise exception 'Add a link or a PDM path, so people can find the file.'; end if;
  if v_state not in ('', 'Working', 'In review', 'Released') then raise exception 'That isn''t one of the states.'; end if;
  return jsonb_build_object('link', v_link, 'path', v_path, 'state', v_state, 'number', left(btrim(coalesce(p_file ->> 'number', '')), 80), 'rev', left(btrim(coalesce(p_file ->> 'rev', '')), 20));
end;
$$;

create or replace function public.vault_add_file(p_parent uuid, p_name text, p_file jsonb)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare p vault_nodes := vaultx_get(p_parent); v_name text := vaultx_name(p_name); f jsonb := vaultx_file(p_file); v_id uuid;
begin
  if p.kind = 'file' then raise exception 'Put the file in a folder.'; end if;
  if not vaultx_live(p_parent) then raise exception 'That folder was removed.'; end if;
  perform vaultx_free(p_parent, p.subsystem_id, null, v_name);
  insert into vault_nodes (kind, subsystem_id, parent_id, name, sort, link, path, number, rev, state, created_by, updated_by_name)
    values ('file', p.subsystem_id, p_parent, v_name, (select coalesce(max(sort), 0) + 1 from vault_nodes where parent_id = p_parent),
            f ->> 'link', f ->> 'path', f ->> 'number', f ->> 'rev', f ->> 'state', auth.uid(), vaultx_who()) returning id into v_id;
  return v_id;
end;
$$;

/** Rename anything; for a file (p_file) its details too. p_version: what the page last saw. */
create or replace function public.vault_change(p_id uuid, p_version int, p_name text, p_file jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare n vault_nodes := vaultx_get(p_id); v_name text := vaultx_name(p_name); f jsonb;
begin
  if n.version is distinct from p_version then raise exception 'Someone else changed this a moment ago. Look again, then make your change.' using errcode = 'OS409'; end if;
  if v_name <> n.name then perform vaultx_free(n.parent_id, n.subsystem_id, n.program_id, v_name, n.id); end if;
  if n.kind = 'file' and p_file is not null then f := vaultx_file(p_file); end if;
  update vault_nodes set name = v_name, link = coalesce(f ->> 'link', link), path = coalesce(f ->> 'path', path), number = coalesce(f ->> 'number', number),
    rev = coalesce(f ->> 'rev', rev), state = coalesce(f ->> 'state', state), version = version + 1, updated_at = now(), updated_by_name = vaultx_who() where id = p_id;
end;
$$;

create or replace function public.vault_set_phases(p_project uuid, p_version int, p_phases jsonb, p_now text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare n vault_nodes := vaultx_get(p_project); v jsonb := vaultx_phases(p_phases);
begin
  if n.kind <> 'project' then raise exception 'Only a project has phases.'; end if;
  if n.version is distinct from p_version then raise exception 'Someone else changed this a moment ago. Look again, then make your change.' using errcode = 'OS409'; end if;
  update vault_nodes set phases = v, phase = case when exists (select 1 from jsonb_array_elements(v) x where x ->> 'id' = p_now) then p_now else coalesce(v -> 0 ->> 'id', '') end,
    version = version + 1, updated_at = now(), updated_by_name = vaultx_who() where id = p_project;
end;
$$;

/** Into another folder or project, with everything in it. The person has to be able to change both places. */
create or replace function public.vault_move(p_id uuid, p_to uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare n vault_nodes; t vault_nodes;
begin
  perform pg_advisory_xact_lock(hashtext('vault_move'));   -- one move at a time, so two can't put folders inside each other
  n := vaultx_get(p_id); t := vaultx_get(p_to);
  if n.kind = 'project' then raise exception 'A project stays in its subsystem.'; end if;
  if t.kind = 'file' then raise exception 'Pick a folder.'; end if;
  if not vaultx_live(p_to) then raise exception 'That folder was removed.'; end if;
  if exists (with recursive up as (select id, parent_id from vault_nodes where id = p_to
                                   union select v.id, v.parent_id from vault_nodes v join up on v.id = up.parent_id)
             select 1 from up where id = p_id) then raise exception 'A folder can''t go inside itself.'; end if;
  if n.parent_id = p_to then return; end if;
  perform vaultx_free(p_to, t.subsystem_id, null, n.name, n.id);
  update vault_nodes set parent_id = p_to, sort = (select coalesce(max(sort), 0) + 1 from vault_nodes where parent_id = p_to), version = version + 1, updated_at = now(), updated_by_name = vaultx_who() where id = p_id;
  if n.subsystem_id <> t.subsystem_id then
    with recursive down as (select id from vault_nodes where id = p_id union select v.id from vault_nodes v join down on v.parent_id = down.id)
    update vault_nodes set subsystem_id = t.subsystem_id where id in (select id from down);
    update vault_parts p set subsystem_id = n2.subsystem_id from vault_nodes n2 where n2.id = p.node_id and p.subsystem_id <> n2.subsystem_id;
  end if;
end;
$$;

/** One place up or down among what's beside it (folders among folders, files among files). */
create or replace function public.vault_shift(p_id uuid, p_up boolean)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare n vault_nodes := vaultx_get(p_id); v_ids uuid[]; i int; j int;
begin
  select array_agg(id order by sort, lower(name), id) into v_ids from vault_nodes
    where archived_at is null and kind = n.kind and parent_id is not distinct from n.parent_id
      and (n.parent_id is not null or (subsystem_id = n.subsystem_id and program_id is not distinct from n.program_id));
  i := array_position(v_ids, p_id); j := i + case when p_up then -1 else 1 end;
  if i is null or j < 1 or j > cardinality(v_ids) then return; end if;
  v_ids[i] := v_ids[j]; v_ids[j] := p_id;
  update vault_nodes v set sort = t.o from unnest(v_ids) with ordinality t(id, o) where v.id = t.id and v.sort is distinct from t.o;
end;
$$;

/** Removing hides it and everything in it; nothing is deleted, so it can be put back. The files themselves aren't touched. */
create or replace function public.vault_remove(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform vaultx_get(p_id);
  update vault_nodes set archived_at = now(), updated_at = now(), updated_by_name = vaultx_who(), version = version + 1 where id = p_id and archived_at is null;
end;
$$;

create or replace function public.vault_put_back(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare n vault_nodes := vaultx_get(p_id);
begin
  if n.archived_at is null then return; end if;
  if n.parent_id is not null and not vaultx_live(n.parent_id) then raise exception 'The folder it was in was removed too. Put that back first.'; end if;
  perform vaultx_free(n.parent_id, n.subsystem_id, n.program_id, n.name, n.id);
  update vault_nodes set archived_at = null, updated_at = now(), updated_by_name = vaultx_who(), version = version + 1 where id = p_id;
end;
$$;

/** Record a model already uploaded to storage. Admins: it's the whole car, for everyone. Earlier ones are kept. */
create or replace function public.vault_set_model(p_program uuid, p_path text, p_name text, p_size int)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not coalesce(vaultx_in() and has_permission('site.admin'), false) then raise exception 'Only an Admin can change the 3D model.'; end if;
  if p_path !~ '^[0-9a-f-]{36}\.glb$' then raise exception 'That isn''t a model file.'; end if;
  insert into vault_models (program_id, path, name, size, created_by, created_by_name) values (p_program, p_path, left(coalesce(p_name, ''), 160), greatest(coalesce(p_size, 0), 0), auth.uid(), vaultx_who());
end;
$$;

/** What a part of the model opens: a project or folder (p_node), a subsystem (p_sub), or nothing (both empty). The person must be able to change the new place and the one it opened before. */
create or replace function public.vault_link_part(p_program uuid, p_part text, p_node uuid, p_sub uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare was vault_parts; n vault_nodes; v_sub uuid := p_sub; v_part text := btrim(coalesce(p_part, ''));
begin
  if not vaultx_in() then raise exception 'PLM Vault is only open to Admins for now.'; end if;
  if v_part = '' or length(v_part) > 300 then raise exception 'Pick a part of the model.'; end if;
  select * into was from vault_parts where program_id is not distinct from p_program and part = v_part for update;
  if was.id is not null then perform vaultx_need(was.subsystem_id); end if;
  if p_node is not null then
    n := vaultx_get(p_node);
    if n.kind = 'file' or not vaultx_live(p_node) then raise exception 'Pick a project or a folder.'; end if;
  end if;
  if p_node is null and p_sub is null then delete from vault_parts where id = was.id; return; end if;
  v_sub := coalesce(n.subsystem_id, p_sub);
  perform vaultx_need(v_sub);
  if was.id is not null then
    update vault_parts set node_id = p_node, subsystem_id = v_sub, updated_by_name = vaultx_who(), updated_at = now() where id = was.id;
  else
    insert into vault_parts (program_id, part, subsystem_id, node_id, updated_by_name) values (p_program, v_part, v_sub, p_node, vaultx_who())
      on conflict do nothing;
    if not found then raise exception 'Someone else linked this a moment ago. Look again.' using errcode = 'OS409'; end if;
  end if;
end;
$$;

/** Pick a subsystem's projects one by one on the model, or the whole subsystem again. Its folder is chosen first: that says who leads it. */
create or replace function public.vault_split_part(p_program uuid, p_part text, p_split boolean)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare was vault_parts;
begin
  if not vaultx_in() then raise exception 'PLM Vault is only open to Admins for now.'; end if;
  select * into was from vault_parts where program_id is not distinct from p_program and part = btrim(coalesce(p_part, '')) for update;
  if was.id is null then raise exception 'Choose what it opens first.'; end if;
  perform vaultx_need(was.subsystem_id);
  update vault_parts set split = coalesce(p_split, false), updated_by_name = vaultx_who(), updated_at = now() where id = was.id;
end;
$$;

-- The model files: private, read by the team, added by Admins, never changed or deleted from the site.
do $storage$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('vault-models', 'vault-models', false, 20971520, array['model/gltf-binary']) on conflict (id) do nothing;
  execute 'drop policy if exists "vault models: read" on storage.objects';
  execute 'drop policy if exists "vault models: add" on storage.objects';
  execute $p$ create policy "vault models: read" on storage.objects for select to authenticated using (bucket_id = 'vault-models' and (select public.vaultx_in())) $p$;
  execute $p$ create policy "vault models: add" on storage.objects for insert to authenticated with check (bucket_id = 'vault-models' and (select public.vaultx_in()) and (select public.has_permission('site.admin')) and name ~ '^[0-9a-f-]{36}\.glb$') $p$;
end
$storage$;

create or replace function public.vault_save_view(p_prefs jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if not vaultx_in() then raise exception 'PLM Vault is only open to Admins for now.'; end if;
  if jsonb_typeof(p_prefs) is distinct from 'object' or length(p_prefs::text) > 20000 then raise exception 'That view couldn''t be saved.'; end if;
  insert into vault_prefs (user_id, prefs) values (auth.uid(), p_prefs) on conflict (user_id) do update set prefs = excluded.prefs, updated_at = now();
end;
$$;

revoke execute on function public.vaultx_in() from public, anon;
grant execute on function public.vaultx_in() to authenticated;   -- the read rules ask it
revoke execute on function public.vaultx_can_edit(uuid), public.vaultx_need(uuid), public.vaultx_live(uuid), public.vaultx_get(uuid), public.vaultx_name(text),
  public.vaultx_free(uuid, uuid, uuid, text, uuid), public.vaultx_who(), public.vaultx_phases(jsonb), public.vaultx_copy_folders(uuid, uuid, uuid), public.vaultx_file(jsonb) from public, anon, authenticated;
revoke execute on function public.vault_home(), public.vault_add_folders(uuid, text[]), public.vault_add_project(uuid, uuid, text, text[], jsonb, uuid), public.vault_add_file(uuid, text, jsonb),
  public.vault_change(uuid, int, text, jsonb), public.vault_set_phases(uuid, int, jsonb, text), public.vault_move(uuid, uuid), public.vault_shift(uuid, boolean), public.vault_remove(uuid),
  public.vault_put_back(uuid), public.vault_save_view(jsonb), public.vault_set_model(uuid, text, text, int), public.vault_link_part(uuid, text, uuid, uuid), public.vault_split_part(uuid, text, boolean) from public, anon;
grant execute on function public.vault_home(), public.vault_add_folders(uuid, text[]), public.vault_add_project(uuid, uuid, text, text[], jsonb, uuid), public.vault_add_file(uuid, text, jsonb),
  public.vault_change(uuid, int, text, jsonb), public.vault_set_phases(uuid, int, jsonb, text), public.vault_move(uuid, uuid), public.vault_shift(uuid, boolean), public.vault_remove(uuid),
  public.vault_put_back(uuid), public.vault_save_view(jsonb), public.vault_set_model(uuid, text, text, int), public.vault_link_part(uuid, text, uuid, uuid), public.vault_split_part(uuid, text, boolean) to authenticated;

select public.migration_done(129, '129_plm_vault.sql');
