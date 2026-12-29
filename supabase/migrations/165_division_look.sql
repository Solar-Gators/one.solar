-- One color for each division, and an icon for each subsystem, on every page (shared/look.js).
--   The color stays where Chief Engineers choose it: on the CE Scope Map (162). It is one of the six tones Finances uses, and
--   everyone on the team can now read it by itself. The four divisions get theirs, unless somebody chose another one since.
--   The icon is new and optional: whoever may rename a subsystem may choose it (050: Manage inventory or Edit settings).
-- Without a chosen icon, the page takes one that fits the name.
select public.migration_begin(165);

alter table public.org_subsystems add column if not exists icon text check (icon ~ '^[a-z]{2,20}$');
comment on column public.org_subsystems.icon is 'one of SUBSYSTEM_ICONS in shared/look.js; null: the one that fits its name';

/** The six tones, the same as TONES in shared/look.js. A color from before them may stay; a new one, also by Undo, is one of these. */
create or replace function public.scopex_tone()
returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  if not coalesce(lower(new.body ->> 'color'), '') = any (array['#f5c400', '#2a9db5', '#7b3b5e', '#0021a5', '#fa4616', '#9a4fd6']) then
    raise exception 'Choose one of the six colors. The map doesn''t use others any more.';
  end if;
  return new;
end;
$$;
drop trigger if exists scope_records_tone on public.scope_records;
create trigger scope_records_tone before update on public.scope_records for each row
  when (new.kind = 'division' and new.body -> 'color' is distinct from old.body -> 'color') execute function public.scopex_tone();

do $$
begin
  update scope_records r set body = r.body || jsonb_build_object('color', c.new)
  from (values ('aero', '#1f7a6b', '#0021a5'), ('vd', '#c2622a', '#fa4616'), ('powertrain', '#8a3f7a', '#9a4fd6'), ('electrical', '#2f5fa8', '#f5c400')) c (id, old, new)
  where r.kind = 'division' and r.id = c.id and lower(r.body ->> 'color') = c.old;
  if found then insert into scope_history (kind, text) values ('start', 'The divisions got the colors the rest of the site uses, the same as in Finances'); end if;
end $$;

/** [{ id, name, color }] of the divisions, for people on the team; anyone else gets nothing, and the page shows slate. */
create or replace function public.division_colors()
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select case when auth.uid() is not null and ai_client() is null and is_member(auth.uid()) then
    (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'color', (
        select lower(r.body ->> 'color') from scope_records r where r.kind = 'division' and r.body ->> 'division' = d.id::text order by r.created_at, r.id limit 1)) order by d.sort, d.name), '[]')
      from org_divisions d where d.archived_at is null)
    else '[]' end;
$$;

/** Choose a subsystem's icon; '' goes back to the one that fits its name. */
create or replace function public.org_subsystem_icon(p_id uuid, p_icon text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare v text := nullif(btrim(coalesce(p_icon, '')), '');
begin
  perform inv_require(array['inventory.manage', 'settings.edit']);
  if v !~ '^[a-z]{2,20}$' then raise exception 'Pick one of the icons in the list.'; end if;
  update org_subsystems set icon = v, updated_at = now() where id = p_id and icon is distinct from v;
  if not found and not exists (select 1 from org_subsystems where id = p_id) then raise exception 'That subsystem doesn''t exist any more.'; end if;
end;
$$;

revoke execute on function public.scopex_tone() from public, anon, authenticated;
revoke execute on function public.division_colors(), public.org_subsystem_icon(uuid, text) from public, anon;
grant execute on function public.division_colors(), public.org_subsystem_icon(uuid, text) to authenticated;

select public.migration_done(165, '165_division_look.sql');
