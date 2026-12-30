-- Adding many logos at once took longer than the database allows (8 seconds): for every name and every other spelling it looked through
-- all orders, purchases, sponsors and funding to see who may change that one. An Admin may change them all, so for an Admin it doesn't look.
-- Everybody else is checked as before (170).
--
-- Rolling back: run os_logo_write from 170 again.
select public.migration_begin(171);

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
  v_all     boolean := is_admin();   -- may change every name, so where one stands needn't be looked up (that reads every order)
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
  if not v_all then
    if o.id is not null and not (o.kinds || os_logo_where(v_had)) && v_may
      or o.id is null and not coalesce(nullif(os_logo_where(array[os_logo_key(v_name)]), '{}'), v_kinds) && v_may then
      raise exception 'Your role does not allow changing the picture for %.', v_name using errcode = '42501';
    end if;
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
    if not v_all then
      if not r.key = any (v_had) and not coalesce(nullif(os_logo_where(array[r.key]), '{}'), v_may) && v_may then
        raise exception '"%" stands where you can''t change pictures. Ask an Admin to join them.', r.w using errcode = '42501';
      end if;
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
revoke execute on function public.os_logo_write(jsonb, boolean) from public, anon, authenticated;

select public.migration_done(171, '171_many_logos_at_once.sql');
