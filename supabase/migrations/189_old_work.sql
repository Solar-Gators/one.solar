select public.migration_begin(189);

-- =============================================================================
-- Leftovers in Workbench, Events and Alumni: what had no use is gone, and three things are settings now
-- =============================================================================
-- * Events: a category can have a picture of its own (ev_categories.icon). Empty is the standard: the one that fits its name, as before.
-- * Workbench: whether a Space links to GatorWire is a setting of the Space ("wiring"). Not set is the standard, by its name, as before.
-- * Alumni: the big line on the start page ("heading"). Not set is the standard, as before.
-- * An AI no longer reads or changes the "Car" of a Space and of a car cycle: the pages don't have it any more. The columns keep what was
--   typed, and pm_save_project and pm_save_program still take it, for pages that were open during the update.
-- Nothing that is saved changes, and nobody may do more than before.

-- ---- Events: the picture of a category -------------------------------------------------------------------
alter table public.ev_categories add column if not exists icon text not null default '';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ev_categories_icon_check') then
    alter table public.ev_categories add constraint ev_categories_icon_check check (icon ~ '^[a-z]{0,20}$');
  end if;
end $$;
comment on column public.ev_categories.icon is 'One of EVENT_PICTURES (orders/js/events/pictures.js). Empty: the one that fits its name.';

/** 064, and the picture. */
create or replace function public.ev_save_category(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare c ev_categories;
begin
  perform evx_require_member();
  if not has_permission('events.create') and not is_admin() then raise exception 'Your role can''t change the categories (it needs "Create events").' using errcode = '42501'; end if;
  if coalesce(p ->> 'icon', '') !~ '^[a-z]{0,20}$' then raise exception 'There is no such picture.'; end if;
  if p_id is null then
    insert into ev_categories (name, color, icon, sort) values (trim(coalesce(p ->> 'name', '')), coalesce(nullif(p ->> 'color', ''), 'blue'), coalesce(p ->> 'icon', ''),
      coalesce(nullif(p ->> 'sort', '')::int, (select coalesce(max(sort), 0) + 10 from ev_categories)))
    returning * into c;
  else
    update ev_categories set
      name = case when p ? 'name' then trim(coalesce(p ->> 'name', '')) else name end,
      color = coalesce(nullif(p ->> 'color', ''), color),
      icon = case when p ? 'icon' then coalesce(p ->> 'icon', '') else icon end,
      sort = coalesce(nullif(p ->> 'sort', '')::int, sort),
      archived_at = case when p ? 'archived' then case when (p ->> 'archived')::boolean then coalesce(archived_at, now()) end else archived_at end,
      updated_at = now()
    where id = p_id returning * into c;
    if c.id is null then raise exception 'That category doesn''t exist.' using errcode = 'P0002'; end if;
  end if;
  return to_jsonb(c);
exception when unique_violation then
  raise exception 'There''s already a category called "%".', trim(p ->> 'name') using errcode = 'OS412';
end;
$$;

-- ---- Alumni: the big line on the start page --------------------------------------------------------------
/** 052, and "heading". */
create or replace function public.sgaa_save_settings(p jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v jsonb := coalesce((select value from app_settings where key = 'sgaa'), '{}');
begin
  perform sgaa_require('sgaa.edit');
  if coalesce(p ->> 'giveUrl', '') <> '' and p ->> 'giveUrl' !~ '^https://' then
    raise exception 'The giving link has to start with https://';
  end if;
  -- Only the fields sent change.
  v := v || coalesce((select jsonb_object_agg(k, sgaa_text(p ->> k, m)) from (values ('title', 80), ('heading', 80), ('intro', 1000), ('howToHelp', 10000),
    ('giveUrl', 300), ('giveLabel', 60)) f(k, m) where p ? k), '{}');
  insert into app_settings (key, value) values ('sgaa', v) on conflict (key) do update set value = excluded.value;
end;
$$;

-- ---- The long functions: only the words that change, and it stops if they aren't there once ------------------
do $patch$
declare x record; v text;
begin
  for x in select * from (values
    -- Workbench: the link to GatorWire
    ('pmx_check_settings(jsonb)', $x$  if p ? 'hidden_tabs' then$x$,
      $x$  if coalesce(jsonb_typeof(p -> 'wiring'), 'null') not in ('boolean', 'null') then raise exception 'The link to GatorWire is on or off.'; end if;
  if p ? 'hidden_tabs' then$x$),
    ('ai_work_settings(jsonb)', $x$  if a ? 'car' then v := v || jsonb_build_object('vehicle', a ->> 'car'); end if;$x$,
      $x$  if a ? 'wiring' then s := s || jsonb_build_object('wiring', a -> 'wiring'); end if;$x$),
    ('aix_workbench_space_settings_shows(jsonb)', $x$ when 'holidays' then 'Days off'$x$, $x$ when 'holidays' then 'Days off' when 'wiring' then 'Link to GatorWire'$x$),
    -- Workbench: the "Car" nobody read
    ('aix_workbench_space_settings_shows(jsonb)', $x$ (3, 'vehicle', 'Car', nullif(p.vehicle, ''), nullif(v ->> 'vehicle', '')),$x$, ''),
    ('aix_workbench_space(jsonb)', $x$, 'car', nullif(p.vehicle, '')$x$, ''),
    ('aix_workbench_cars(jsonb)', $x$, 'car', nullif(g.vehicle, '')$x$, ''),
    ('ai_work_car_changes(jsonb)', $x$ when 'number' then 'vehicle'$x$, ''),
    ('ai_work_car_changes(jsonb)', $x$ 'number',$x$, ''),
    ('aix_workbench_car_cycle_shows(jsonb)', $x$ when 'vehicle' then 'Car'$x$, ''),
    -- Events: the picture of a category
    ('aix_events_setup(jsonb)', $x$jsonb_build_object('name', name, 'color', color)$x$, $x$jsonb_build_object('name', name, 'color', color, 'picture', coalesce(nullif(icon, ''), 'auto'))$x$),
    ('aix_events_save_setup(jsonb)', $x$jsonb_build_object('name', name, 'color', color)$x$, $x$jsonb_build_object('name', name, 'color', color, 'picture', coalesce(nullif(icon, ''), 'auto'))$x$),
    ('aix_events_save_setup(jsonb)', $x$    if a ? 'color' then$x$, $x$    if a ? 'picture' then v := v || jsonb_build_object('icon', case when a ->> 'picture' <> 'auto' then a ->> 'picture' else '' end); end if;
    if a ? 'color' then$x$),
    -- Alumni: the big line
    ('aix_alumni_page(jsonb)', $x$'intro', h -> 'settings' ->> 'intro',$x$, $x$'big_line', h -> 'settings' ->> 'heading', 'intro', h -> 'settings' ->> 'intro',$x$),
    ('aix_alumni_page_fields(jsonb)', $x$('intro', 'intro'),$x$, $x$('big_line', 'heading'), ('intro', 'intro'),$x$),
    ('aix_alumni_save_page_shows(jsonb)', $x$"intro": "Intro",$x$, $x$"heading": "Big line", "intro": "Intro",$x$)
  ) f(fn, was, becomes) loop
    v := pg_get_functiondef(('public.' || x.fn)::regprocedure);
    if (length(v) - length(replace(v, x.was, ''))) / length(x.was) <> 1 then raise exception '%: "%" isn''t there once', x.fn, x.was; end if;
    execute replace(v, x.was, x.becomes);
  end loop;
end $patch$;

-- ---- What an AI is told --------------------------------------------------------------------------------------
update public.ai_abilities set takes = jsonb_set(takes #- '{props,car}', '{props,wiring}', '{"type": "boolean", "description": "A link to GatorWire at the top"}'),
  description = replace(description, 'name, lead, car, subsystem,', 'name, lead, subsystem,'), words = words || ' gatorwire wiring' where name = 'workbench_space_settings';
update public.ai_abilities set takes = takes #- '{props,number}' where name = 'workbench_car_cycle';
update public.ai_abilities set takes = jsonb_set(takes, '{props,picture}', '{"type": "string", "enum": ["auto", "events", "people", "wrench", "flask", "wheel", "flag", "speaker", "sun", "bolt", "code", "truck", "camera", "gift", "cash", "sgaa", "shield", "chart", "heart"], "description": "Of a category. auto fits its name"}'),
  words = words || ' picture icon' where name = 'events_save_setup';
update public.ai_abilities set takes = jsonb_set(takes, '{props,big_line}', '{"type": "string", "maxLength": 80}'), description = replace(description, 'The title, the intro,', 'The title, the big line on top, the intro,') where name = 'alumni_save_page';

select public.migration_done(189, '189_old_work.sql');
