select public.migration_begin(196);

-- =============================================================================
-- What we agreed (a meeting's work and decisions), and Jobs for this day
-- =============================================================================
-- * A decision is a line on an event (ev_decisions). Its hosts write it; whoever can see the event reads it, and finds it in Search.
-- * Work from a meeting is an ordinary Workbench item, made by pm_create_item, so by the rules of its Space. It is linked to the event like
--   any other item; pm_refs.what says why: 'agreed' (made in the meeting) or 'job' (picked for the day). '' is a link as before.
-- * A category says which of the two its events have ("What we agreed", "Jobs for this day"). Workday gets jobs, the others what we agreed.
-- No event, item or link that is there changes, and nobody sees or may do more in a Space than before.

-- ---- Tables ------------------------------------------------------------------------------------------------
alter table public.ev_categories add column if not exists agreed boolean not null default true;
alter table public.ev_categories add column if not exists jobs boolean not null default false;
comment on column public.ev_categories.agreed is 'Its events have the card "What we agreed".';
comment on column public.ev_categories.jobs is 'Its events have the card "Jobs for this day", and jobs are offered after check-in.';
update public.ev_categories set jobs = true, agreed = false where lower(btrim(name)) = 'workday';

create table if not exists public.ev_decisions (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.ev_events(id) on delete cascade,
  text text not null check (length(btrim(text)) between 1 and 300),
  by_id uuid references public.profiles(id) on delete set null,
  by_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists ev_decisions_event on public.ev_decisions (event_id, created_at);
alter table public.ev_decisions enable row level security;
revoke all on public.ev_decisions from anon, authenticated;
grant select on public.ev_decisions to authenticated;
drop policy if exists "who sees the event" on public.ev_decisions;
create policy "who sees the event" on public.ev_decisions for select to authenticated using (ev_sees(event_id));

alter table public.pm_refs add column if not exists what text not null default '';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'pm_refs_what_check') then
    alter table public.pm_refs add constraint pm_refs_what_check check (what = '' or (what in ('agreed', 'job') and kind = 'event'));
  end if;
end $$;
comment on column public.pm_refs.what is 'Why an item is linked to an event: "agreed" (what we agreed), "job" (a job for the day), "" (just linked).';
-- Copies in Recently deleted from before this have no "what", and putting back writes what the copy has: nothing.
create or replace function public.pmx_ref_what()
returns trigger language plpgsql set search_path = public, pg_temp
as $$ begin new.what := coalesce(new.what, ''); return new; end $$;
revoke execute on function public.pmx_ref_what() from public, anon, authenticated;
drop trigger if exists pm_refs_what on public.pm_refs;
create trigger pm_refs_what before insert on public.pm_refs for each row execute function public.pmx_ref_what();
create index if not exists pm_refs_event_work on public.pm_refs (ref_id, what) where what <> '';

-- ---- Writing -----------------------------------------------------------------------------------------------
/** Whoever runs the event; not a shift, not one that was cancelled. */
create or replace function public.evx_require_day(p_event uuid)
returns ev_events language plpgsql security definer set search_path = public, pg_temp
as $$
declare e ev_events := evx_require_runs(p_event);
begin
  perform evx_not_a_shift(p_event);
  if e.cancelled_at is not null then raise exception 'This event was cancelled.'; end if;
  return e;
end;
$$;

/** A new decision (p_id null), or other words for one. */
create or replace function public.ev_save_decision(p_id uuid, p_event uuid, p_text text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare d ev_decisions; v_event uuid := p_event; v_text text := btrim(regexp_replace(coalesce(p_text, ''), '\s+', ' ', 'g'));
begin
  if p_id is not null then
    select * into d from ev_decisions where id = p_id;
    if d.id is null or not ev_sees(d.event_id) then raise exception 'That decision is no longer there.' using errcode = 'P0002'; end if;
    v_event := d.event_id;
  end if;
  perform evx_require_day(v_event);
  if v_text = '' then raise exception 'Write what you decided.'; end if;
  if length(v_text) > 300 then raise exception 'That''s too long: at most 300 characters.'; end if;
  if p_id is null then
    insert into ev_decisions (event_id, text, by_id, by_name) values (v_event, v_text, auth.uid(), coalesce(my_display_name(), '')) returning * into d;
    perform evx_log(v_event, 'decided', null, jsonb_build_object('note', v_text));
  elsif d.text <> v_text then
    update ev_decisions set text = v_text where id = p_id returning * into d;
    perform evx_log(v_event, 'decision_changed', null, jsonb_build_object('note', v_text));
  end if;
  return jsonb_build_object('id', d.id, 'text', d.text, 'by', d.by_name, 'at', d.created_at);
end;
$$;

create or replace function public.ev_delete_decision(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare d ev_decisions;
begin
  select * into d from ev_decisions where id = p_id;
  if d.id is null or not ev_sees(d.event_id) then return; end if;
  perform evx_require_day(d.event_id);
  delete from ev_decisions where id = p_id;
  perform evx_log(d.event_id, 'decision_removed', null, jsonb_build_object('note', d.text));
end;
$$;

/** Puts an item on the event's list ('agreed' or 'job'), or takes it off (''). pm_add_ref and pm_remove_ref decide whether this person may, as in Workbench. */
create or replace function public.ev_event_work(p_event uuid, p_item uuid, p_what text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare r pm_refs; i pm_items;
begin
  perform evx_require_day(p_event);
  if coalesce(p_what, '') not in ('agreed', 'job', '') then raise exception 'That isn''t one of an event''s lists.'; end if;
  select * into i from pm_items where id = p_item and project_id = any (pm_visible());
  if i.id is null then raise exception 'That item doesn''t exist.' using errcode = 'P0002'; end if;
  select * into r from pm_refs where item_id = p_item and kind = 'event' and ref_id = p_event;
  if coalesce(p_what, '') = '' then
    if r.what <> '' then perform pm_remove_ref(r.id); end if;
    return;
  end if;
  if r.what = p_what then return; end if;
  if r.what <> '' then raise exception '% is on this event already.', i.key; end if;
  if i.archived_at is not null then raise exception '% is archived.', i.key; end if;
  if p_what = 'job' and i.category = 'done' then raise exception '% is done already.', i.key; end if;
  perform pm_add_ref(p_item, 'event', p_event, coalesce(r.note, ''));
  update pm_refs set what = p_what where item_id = p_item and kind = 'event' and ref_id = p_event;
end;
$$;

/** Work agreed in a meeting: an item (by pm_create_item, so by its Space's rules) that is on the event's list. Both or neither. */
create or replace function public.ev_agree_work(p_op uuid, p_event uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  perform evx_require_day(p_event);
  v := pm_create_item(p_op, p);
  perform ev_event_work(p_event, (v ->> 'id')::uuid, 'agreed');
  return v;
end;
$$;

-- ---- Reading -----------------------------------------------------------------------------------------------
/** "Weekly 12" and "Weekly (Nov 9)" are the same meeting held again: the rule of orders/js/events/lessons.js (seriesKey). */
create or replace function public.evx_series_key(p_title text)
returns text language sql immutable set search_path = public, pg_temp
as $$
  select btrim(regexp_replace(regexp_replace(lower(coalesce(p_title, '')),
    '\y(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)\y\.?(?=\s*\d)', ' ', 'g'),
    '[[:digit:][:punct:][:space:]]+', ' ', 'g'));
$$;

/** The items on an event's list, as the page shows them; only those in Spaces this person sees. */
create or replace function public.evx_day_items(p_event uuid, p_what text, p_open boolean)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'key', i.key, 'title', i.title, 'version', i.version, 'status', s.name, 'category', i.category,
      'owner_id', i.owner_id, 'due_date', i.due_date, 'type', t.name, 'level', t.level, 'where', coalesce(b.name, p.name), 'may_edit', pmx_may_edit(i)) order by r.created_at, r.id), '[]')
  from pm_refs r join pm_items i on i.id = r.item_id join pm_statuses s on s.id = i.status_id join pm_types t on t.id = i.type_id
    join pm_projects p on p.id = i.project_id left join org_subsystems b on b.id = coalesce(i.subsystem_id, p.subsystem_id)
  where r.kind = 'event' and r.ref_id = p_event and r.what = p_what and i.archived_at is null and i.project_id = any (pm_visible()) and (not p_open or i.category <> 'done');
$$;

/** The one Space of the group that is invited, if this person may add items there. Null: it has to be picked. */
create or replace function public.evx_group_space(p_invite jsonb)
returns uuid language sql stable security definer set search_path = public, pg_temp
as $$
  select case when count(*) = 1 then (array_agg(p.id))[1] end from pm_projects p
  where p.archived_at is null and pmx_can(p.id, 'create') and case
    when jsonb_array_length(coalesce(p_invite -> 'subsystems', '[]')) = 1 and jsonb_array_length(coalesce(p_invite -> 'divisions', '[]')) = 0 then p.subsystem_id::text = p_invite #>> '{subsystems,0}'
    when jsonb_array_length(coalesce(p_invite -> 'divisions', '[]')) = 1 and jsonb_array_length(coalesce(p_invite -> 'subsystems', '[]')) = 0 then p.subsystem_id is null and p.division_id::text = p_invite #>> '{divisions,0}'
    else false end;
$$;

/**
 * What the two cards of an event show: decisions, work that was agreed, jobs for the day; "last" is the newest earlier meeting of the same
 * series (the same title for the same groups) that has agreed work still open; "space" is where new work goes.
 */
create or replace function public.ev_work(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare e ev_events; l ev_events; v_key text;
begin
  if not ev_sees(p_event) then raise exception 'That event doesn''t exist, or you aren''t invited to it.' using errcode = '42501'; end if;
  select * into e from ev_events where id = p_event;
  v_key := evx_series_key(e.title);
  if v_key <> '' and e.kind = 'event' then
    select x.* into l from ev_events x
    where x.kind = 'event' and x.cancelled_at is null and x.starts_at < e.starts_at and evx_series_key(x.title) = v_key
      and coalesce(x.invite -> 'subsystems', '[]') @> coalesce(e.invite -> 'subsystems', '[]') and coalesce(e.invite -> 'subsystems', '[]') @> coalesce(x.invite -> 'subsystems', '[]')
      and coalesce(x.invite -> 'divisions', '[]') @> coalesce(e.invite -> 'divisions', '[]') and coalesce(e.invite -> 'divisions', '[]') @> coalesce(x.invite -> 'divisions', '[]')
      and exists (select 1 from pm_refs r join pm_items i on i.id = r.item_id where r.kind = 'event' and r.ref_id = x.id and r.what = 'agreed'
        and i.category <> 'done' and i.archived_at is null and i.project_id = any (pm_visible()))
      and ev_sees(x.id)
    order by x.starts_at desc, x.id limit 1;
  end if;
  return jsonb_build_object(
    'decisions', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'text', d.text, 'by', d.by_name, 'at', d.created_at) order by d.created_at, d.id), '[]') from ev_decisions d where d.event_id = p_event),
    'work', evx_day_items(p_event, 'agreed', false),
    'jobs', evx_day_items(p_event, 'job', false),
    'last', case when l.id is not null then jsonb_build_object('event', l.id, 'starts_at', l.starts_at, 'work', evx_day_items(l.id, 'agreed', true)) end,
    'space', case when ev_runs(p_event) then evx_group_space(e.invite) end);
end;
$$;

/**
 * Jobs this person could take now: those picked for the event that nobody has; without any, up to three that nobody has in their own subsystem,
 * then their division (the rule of My work, orders/js/views/projects/myWork.js freeJobs). Only where they may take work on. No event: their own.
 */
create or replace function public.ev_free_jobs(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v jsonb; v_sub uuid; v_div uuid; v_spaces uuid[];
begin
  if p_event is not null then
    if not ev_sees(p_event) then return '[]'; end if;
    select coalesce(jsonb_agg(x order by x ->> 'due_date' nulls last, n), '[]') into v from (
      select x, n from jsonb_array_elements(evx_day_items(p_event, 'job', true)) with ordinality j(x, n) join pm_items i on i.id = (x ->> 'id')::uuid
      where i.owner_id is null and pmx_can(i.project_id, 'assign') order by i.due_date nulls last, n limit 5) z;
    if v <> '[]' then return v; end if;
    if not exists (select 1 from ev_events e join ev_categories c on c.id = e.category_id where e.id = p_event and c.jobs) then return '[]'; end if;
  end if;
  select subsystem_id, division_id into v_sub, v_div from person_org where user_id = auth.uid() order by main desc limit 1;
  if v_sub is null and v_div is null then return '[]'; end if;
  select array_agg(id) into v_spaces from pm_projects p where id = any (pm_visible()) and archived_at is null and pmx_can(id, 'assign');
  return (select coalesce(jsonb_agg(z.x order by z.o), '[]') from (
    select jsonb_build_object('id', i.id, 'key', i.key, 'title', i.title, 'version', i.version, 'status', s.name, 'category', i.category, 'owner_id', null, 'due_date', i.due_date,
        'type', t.name, 'level', t.level, 'where', coalesce(b.name, p.name), 'may_edit', pmx_may_edit(i)) as x,
      row_number() over (order by (coalesce(i.subsystem_id, p.subsystem_id) is not distinct from v_sub) desc, i.due_date nulls last, i.rank, i.id) as o
    from pm_items i join pm_statuses s on s.id = i.status_id join pm_types t on t.id = i.type_id join pm_projects p on p.id = i.project_id
      left join org_subsystems b on b.id = coalesce(i.subsystem_id, p.subsystem_id)
    where i.project_id = any (v_spaces) and i.archived_at is null and i.category = 'todo' and i.owner_id is null and not i.blocked and (i.due_date is null or i.due_date >= os_today())
      and t.level <> 0 and not t.is_milestone
      and (i.subsystem_id = v_sub or i.division_id = v_div or p.subsystem_id = v_sub or p.division_id = v_div)
      and not exists (select 1 from pm_deps d join pm_items f on f.id = d.from_item where d.to_item = i.id and f.category <> 'done' and f.archived_at is null)
      -- a request for the builders of a making Space waits for one of them
      and not exists (select 1 from pm_transitions m join pm_roles o on o.project_id = p.id and o.key = 'builder' where m.workflow_id = t.workflow_id and o.id = any (m.role_ids))
    order by o limit 3) z);
end;
$$;

revoke execute on function public.evx_require_day(uuid), public.evx_series_key(text), public.evx_day_items(uuid, text, boolean), public.evx_group_space(jsonb) from public, anon, authenticated;
revoke execute on function public.ev_save_decision(uuid, uuid, text), public.ev_delete_decision(uuid), public.ev_event_work(uuid, uuid, text), public.ev_agree_work(uuid, uuid, jsonb), public.ev_work(uuid), public.ev_free_jobs(uuid) from public, anon;
grant execute on function public.ev_save_decision(uuid, uuid, text), public.ev_delete_decision(uuid), public.ev_event_work(uuid, uuid, text), public.ev_agree_work(uuid, uuid, jsonb), public.ev_work(uuid), public.ev_free_jobs(uuid) to authenticated;

-- ---- Settings ----------------------------------------------------------------------------------------------
/** 193, and the two cards. */
create or replace function public.ev_save_category(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare c ev_categories;
begin
  perform evx_require_member();
  if not has_permission('events.create') and not is_admin() then raise exception 'Your role can''t change the categories (it needs "Create events").' using errcode = '42501'; end if;
  if coalesce(p ->> 'icon', '') !~ '^[a-z]{0,20}$' then raise exception 'There is no such picture.'; end if;
  if p_id is null then
    insert into ev_categories (name, color, icon, agreed, jobs, sort) values (trim(coalesce(p ->> 'name', '')), coalesce(nullif(p ->> 'color', ''), 'blue'), coalesce(p ->> 'icon', ''),
      coalesce((p ->> 'agreed')::boolean, true), coalesce((p ->> 'jobs')::boolean, false),
      coalesce(nullif(p ->> 'sort', '')::int, (select coalesce(max(sort), 0) + 10 from ev_categories)))
    returning * into c;
  else
    update ev_categories set
      name = case when p ? 'name' then trim(coalesce(p ->> 'name', '')) else name end,
      color = coalesce(nullif(p ->> 'color', ''), color),
      icon = case when p ? 'icon' then coalesce(p ->> 'icon', '') else icon end,
      agreed = coalesce((p ->> 'agreed')::boolean, agreed),
      jobs = coalesce((p ->> 'jobs')::boolean, jobs),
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

-- ---- Search ------------------------------------------------------------------------------------------------
/** 075, and decisions. "event" is the event it is on. */
create or replace function public.search_events_extra(p_q text, p_limit int)
returns jsonb language plpgsql stable security invoker set search_path = public, pg_temp
as $$
declare
  q text := lower(trim(coalesce(p_q, '')));
  out jsonb := '[]';
  part jsonb;
begin
  if length(q) < 2 then return out; end if;
  select coalesce(jsonb_agg(r), '[]') into part from (
    select 'schedule' as kind, id::text as id, title, 'Shift schedule' as sub from ev_schedules
    where strpos(lower(title), q) > 0 and not is_template order by (lower(title) like q || '%') desc, updated_at desc limit p_limit) r;
  out := out || part;
  select coalesce(jsonb_agg(r), '[]') into part from (
    select 'poll' as kind, id::text as id, title, 'Find a time' as sub from ev_polls
    where strpos(lower(title), q) > 0 and grid = 'times' order by (lower(title) like q || '%') desc, updated_at desc limit p_limit) r;
  out := out || part;
  select coalesce(jsonb_agg(r), '[]') into part from (
    select 'decision' as kind, d.id::text as id, d.text as title, e.title || ', ' || to_char(e.starts_at at time zone 'America/New_York', 'Mon FMDD, YYYY') as sub, e.id as event
    from ev_decisions d join ev_events e on e.id = d.event_id
    where strpos(lower(d.text), q) > 0 order by (lower(d.text) like q || '%') desc, d.created_at desc limit p_limit) r;
  return out || part;
end;
$$;

-- ---- A person's AI -----------------------------------------------------------------------------------------
/** An event's lists for an AI. Work is left out where Workbench is left out for AIs. */
create or replace function public.aix_ev_work(p_event uuid)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := ev_work(p_event); v_on boolean := aix_on('projects');
begin
  return ai_lean(jsonb_build_object('decisions', (select jsonb_agg(jsonb_build_object('id', x -> 'id', 'text', x -> 'text', 'by', x -> 'by') order by n) from jsonb_array_elements(v -> 'decisions') with ordinality y(x, n)),
    'agreed_work', case when v_on then aix_ev_items(v -> 'work') end, 'jobs_for_the_day', case when v_on then aix_ev_items(v -> 'jobs') end,
    'still_open_from_last_time', case when v_on and v ->> 'last' is not null then jsonb_build_object('meeting', ai_when((v #>> '{last,starts_at}')::timestamptz), 'work', aix_ev_items(v #> '{last,work}')) end));
end;
$$;
create or replace function public.aix_ev_items(p jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select jsonb_agg(ai_lean(jsonb_build_object('id', x -> 'key', 'title', x -> 'title', 'state', x -> 'status', 'owner', case when x ->> 'owner_id' is not null then aix_name((x ->> 'owner_id')::uuid) end, 'due', x -> 'due_date', 'where', x -> 'where')) order by n) from jsonb_array_elements(p) with ordinality y(x, n); $$;

create or replace function public.aix_events_agree(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare e ev_events; x jsonb; v jsonb; v_space text := nullif(btrim(coalesce(a ->> 'space', '')), ''); v_work jsonb := '[]'; n int := 0;
begin
  perform ai_team_only();
  select * into e from ev_events where id = aix_ev_id('event', a ->> 'event');
  if jsonb_array_length(coalesce(a -> 'decisions', '[]')) + jsonb_array_length(coalesce(a -> 'work', '[]')) = 0 then raise exception 'Give "decisions", "work" or both.'; end if;
  for x in select * from jsonb_array_elements(coalesce(a -> 'decisions', '[]')) loop
    perform ev_save_decision(null, e.id, x #>> '{}');
    n := n + 1;
  end loop;
  if jsonb_array_length(coalesce(a -> 'work', '[]')) > 0 then
    if not aix_on('projects') then raise exception 'The team left Workbench out for AIs, so only decisions can be added.'; end if;
    if v_space is null then v_space := (select key from pm_projects where id = (ev_work(e.id) ->> 'space')::uuid); end if;
    for x in select * from jsonb_array_elements(a -> 'work') loop
      v := ai_work_create_one(jsonb_strip_nulls(jsonb_build_object('title', x -> 'title', 'assignee', x -> 'assignee', 'due', x -> 'due', 'description', x -> 'description', 'space', coalesce(nullif(btrim(x ->> 'space'), ''), v_space))));
      perform ev_event_work(e.id, (select id from pm_items where key = v ->> 'key'), 'agreed');
      v_work := v_work || jsonb_build_array(jsonb_build_object('id', v -> 'key', 'title', x -> 'title'));
    end loop;
  end if;
  return ai_lean(jsonb_build_object('done', concat_ws(' ', case when n > 0 then n || case n when 1 then ' decision.' else ' decisions.' end end,
    case when jsonb_array_length(v_work) > 0 then jsonb_array_length(v_work) || ' new in Workbench. Whoever got one was told.' end), 'work', v_work, 'link', ai_url('events/#/events/e/' || e.id)));
end;
$$;

create or replace function public.aix_events_decision(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare d ev_decisions;
begin
  perform ai_team_only();
  select * into d from ev_decisions where id = aix_id(a ->> 'decision');
  if d.id is null then raise exception 'There is no such decision that this person can see. events_open has the ids.'; end if;
  perform ev_save_decision(d.id, null, a ->> 'text');
  return jsonb_build_object('done', 'Saved.', 'was', d.text, 'link', ai_url('events/#/events/e/' || d.event_id));
end;
$$;

create or replace function public.aix_events_delete_decision(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  perform ev_delete_decision(aix_id(a ->> 'decision'));
  return '{}';
end;
$$;
create or replace function public.aix_events_delete_decision_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare d ev_decisions; e ev_events;
begin
  perform ai_team_only();
  select * into d from ev_decisions where id = aix_id(a ->> 'decision');
  if d.id is null then raise exception 'There is no such decision that this person can see. events_open has the ids.'; end if;
  select * into e from ev_events where id = d.event_id;
  if not ev_runs(e.id) then raise exception 'Only the people who run this event can do that.' using errcode = '42501'; end if;
  if e.cancelled_at is not null then raise exception 'This event was cancelled.'; end if;
  return jsonb_build_object('title', 'Remove this decision?', 'name', d.text, 'link', 'events/#/events/e/' || e.id, 'yes', 'Remove it',
    'rows', aix_rows('Event', e.title, 'When', ai_when(e.starts_at), 'Written by', d.by_name), 'record', jsonb_build_object('table', 'ev_decisions', 'id', d.id),
    'warning', 'This can''t be undone.', 'fields', jsonb_build_object('decision', d.id));
end;
$$;

create or replace function public.aix_events_jobs(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare e ev_events; x text;
begin
  perform ai_team_only();
  if not aix_on('projects') then raise exception 'The team left Workbench out for AIs.'; end if;
  select * into e from ev_events where id = aix_ev_id('event', a ->> 'event');
  if jsonb_array_length(coalesce(a -> 'add', '[]')) + jsonb_array_length(coalesce(a -> 'remove', '[]')) = 0 then raise exception 'Give items to "add" or "remove".'; end if;
  for x in select jsonb_array_elements_text(coalesce(a -> 'remove', '[]')) loop perform ev_event_work(e.id, ai_item(x), ''); end loop;
  for x in select jsonb_array_elements_text(coalesce(a -> 'add', '[]')) loop perform ev_event_work(e.id, ai_item(x), 'job'); end loop;
  return ai_lean(jsonb_build_object('done', 'Saved.', 'jobs_for_the_day', aix_ev_items(ev_work(e.id) -> 'jobs'), 'link', ai_url('events/#/events/e/' || e.id)));
end;
$$;

create or replace function public.aix_workbench_free_jobs(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_event uuid; v jsonb;
begin
  perform ai_team_only();
  if btrim(coalesce(a ->> 'event', '')) <> '' then v_event := aix_ev_id('event', a ->> 'event');
  elsif aix_on('events') then   -- today's own event that has jobs
    select e.id into v_event from ev_events e join ev_categories c on c.id = e.category_id join ev_invitees i on i.event_id = e.id and i.user_id = auth.uid()
    where c.jobs and e.cancelled_at is null and os_day(e.starts_at) = os_day(now()) order by e.starts_at, e.id limit 1;
  end if;
  v := ev_free_jobs(v_event);
  return jsonb_strip_nulls(jsonb_build_object('event', (select title from ev_events where id = v_event), 'jobs', coalesce(aix_ev_items(v), '[]')));
end;
$$;

do $patch$
declare x record; v text;
begin
  for x in select * from (values
    ('aix_events_open(jsonb)', $x$  if ev_runs(e.id) then v := v ||$x$, $x$  v := v || aix_ev_work(e.id);
  if ev_runs(e.id) then v := v ||$x$),
    ('aix_events_setup(jsonb)', $x$'picture', coalesce(nullif(icon, ''), 'auto'))$x$, $x$'picture', coalesce(nullif(icon, ''), 'auto'), 'what_we_agreed', agreed, 'jobs_for_the_day', jobs)$x$),
    ('aix_events_save_setup(jsonb)', $x$'picture', coalesce(nullif(icon, ''), 'auto'))$x$, $x$'picture', coalesce(nullif(icon, ''), 'auto'), 'what_we_agreed', agreed, 'jobs_for_the_day', jobs)$x$),
    ('aix_events_save_setup(jsonb)', $x$    if a ? 'color' then$x$, $x$    if a ? 'what_we_agreed' then v := v || jsonb_build_object('agreed', a -> 'what_we_agreed'); end if;
    if a ? 'jobs_for_the_day' then v := v || jsonb_build_object('jobs', a -> 'jobs_for_the_day'); end if;
    if a ? 'color' then$x$),
    ('ai_read(text, jsonb)', $x$x ->> 'kind' in ('event', 'schedule', 'poll') then 'events'$x$, $x$x ->> 'kind' in ('event', 'schedule', 'poll', 'decision') then 'events'$x$)
  ) f(fn, was, becomes) loop
    v := pg_get_functiondef(('public.' || x.fn)::regprocedure);
    if (length(v) - length(replace(v, x.was, ''))) / length(x.was) <> 1 then raise exception '%: "%" isn''t there once', x.fn, x.was; end if;
    execute replace(v, x.was, x.becomes);
  end loop;
end $patch$;

update public.ai_abilities set description = description || ' Also its decisions, the work that was agreed, what is still open from last time, and the jobs for the day.', words = words || ' decisions decided agreed minutes jobs' where name = 'events_open';
update public.ai_abilities set takes = jsonb_set(jsonb_set(takes, '{props,what_we_agreed}', '{"type": "boolean", "description": "Of a category: its events have the card What we agreed"}'),
  '{props,jobs_for_the_day}', '{"type": "boolean", "description": "Of a category: its events have Jobs for this day"}') where name = 'events_save_setup';

select public.ai_abilities_add($j$[
 {"name":"events_agree","app":"events","kind":"do","title":"Add what we agreed in a meeting","description":"Adds decisions to an event and makes its work in Workbench at once, linked to the event. For the event's hosts. All or nothing. Work goes to the Space of the invited group, else say which.","words":"meeting notes minutes agreed decided decision action items follow up","props":{"event":{"type":"string","maxLength":120,"description":"Its id or whole title"},"decisions":{"type":"array","maxItems":25,"description":"Each a text"},"work":{"type":"array","maxItems":25,"items":{"props":{"title":{"type":"string","maxLength":200},"assignee":{"type":"string","maxLength":120},"due":{"type":"string","format":"date"},"description":{"type":"string","maxLength":5000},"space":{"type":"string","maxLength":200}},"required":["title"]}},"space":{"type":"string","maxLength":200,"description":"Of all the work"}},"required":["event"],"makes":"","about":"event event"},
 {"name":"events_decision","app":"events","kind":"do","title":"Change a decision","description":"Other words for a decision on an event. For the event's hosts.","words":"decided agreed correct","props":{"decision":{"type":"string","maxLength":60,"description":"Its id, from events_open"},"text":{"type":"string","maxLength":300}},"required":["decision","text"],"about":"event - $.link"},
 {"name":"events_delete_decision","app":"events","kind":"prepare","title":"Remove a decision","description":"Prepare taking a decision off an event. For the event's hosts.","words":"delete decided agreed","props":{"decision":{"type":"string","maxLength":60,"description":"Its id, from events_open"}},"required":["decision"]},
 {"name":"events_jobs","app":"events","kind":"do","title":"Pick the jobs for a workday","description":"Puts Workbench items on an event as jobs for the day, or takes them off. For the event's hosts.","words":"workday tasks pick list saturday","props":{"event":{"type":"string","maxLength":120,"description":"Its id or whole title"},"add":{"type":"array","maxItems":25,"description":"Item ids"},"remove":{"type":"array","maxItems":25,"description":"Item ids"}},"required":["event"],"about":"event event"},
 {"name":"workbench_free_jobs","app":"projects","kind":"read","title":"Jobs this person could take","description":"Jobs nobody has: those picked for today's workday, or a few of their own subsystem. To take one, update_item with them as assignee.","words":"job for today nothing to do free take workday help","props":{"event":{"type":"string","maxLength":120,"description":"A workday: its id or whole title"}}}
]$j$);

select public.migration_done(196, '196_meeting_work.sql');
