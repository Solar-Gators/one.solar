-- The CE Scope Map moves into one.solar: who owns what on the car, and the rule for each place where Chief Engineers meet.
--   Look:   everyone on the team (the link shows where it always did: the home screen's settings decide that).
--   Change: Chief Engineers (any topic; the others on it are told) and Admins. Every change is kept and can be taken back.
--   Guests, former members, signed-out visitors and people's AIs get nothing.
-- Nobody reads or writes these tables directly: everything goes through the functions below, which check.
-- What the old page said (scope-map/index.html) is at the end of this file, word for word: tests/scopeMap.test.mjs compares it.
select public.migration_begin(162);

/**
 * One row for a topic, the rule of a place where circles meet, or a division's own text. `body` holds everything a person can
 * change, by name (scopex_clean lists them), so a save, its history and taking it back all work the same way.
 */
create table if not exists public.scope_records (
  kind        text not null check (kind in ('topic', 'rule', 'division')),
  id          text not null check (length(id) between 1 and 60),
  notice_id   uuid not null default gen_random_uuid(),   -- what a line in someone's Inbox points at
  body        jsonb not null,
  version     int not null default 1,                    -- goes up when its words change, not when its label moves
  created_at  timestamptz not null default now(),
  primary key (kind, id)
);
/** Every change: the parts that changed, before and after. */
create table if not exists public.scope_history (
  id              bigint generated always as identity primary key,
  kind            text not null check (kind in ('topic', 'rule', 'division', 'places', 'start')),
  on_id           text,
  text            text not null,
  before          jsonb not null default '{}',
  after           jsonb not null default '{}',
  by_id           uuid references public.profiles(id) on delete set null,
  by_name         text not null default '',
  at              timestamptz not null default now(),
  takes_back      bigint references public.scope_history(id),
  undone_at       timestamptz,
  undone_by_name  text not null default ''
);
create index if not exists scope_history_on on public.scope_history (kind, on_id, id);
create index if not exists scope_history_by on public.scope_history (by_id);
create index if not exists scope_history_back on public.scope_history (takes_back);
alter table public.scope_records enable row level security;
alter table public.scope_history enable row level security;
revoke all on public.scope_records, public.scope_history from public, anon, authenticated;
revoke all on sequence public.scope_history_id_seq from public, anon, authenticated;

-- ---- Who may ---------------------------------------------------------------------------------------------------

/** Chief Engineers and Admins, for as long as they are. */
create or replace function public.scopex_edits(p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select p_user is not null and is_member(p_user) and (user_has_permission(p_user, 'site.admin')
    or exists (select 1 from profile_roles where user_id = p_user and role = eval_seed_key('ce')));
$$;
/** On the website, not through an AI: the map isn't one of its tools (130). */
create or replace function public.scopex_need_look()
returns void language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or ai_client() is not null or not is_member(auth.uid()) then raise exception 'The CE Scope Map is only for people on the team.' using errcode = 'OS403'; end if;
end;
$$;
create or replace function public.scopex_need_edit()
returns void language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform scopex_need_look();
  if not scopex_edits(auth.uid()) then raise exception 'Only Chief Engineers and Admins can change the CE Scope Map.' using errcode = 'OS403'; end if;
end;
$$;
create or replace function public.scopex_me()
returns text language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select coalesce(nullif(btrim(full_name), ''), email) from profiles where id = auth.uid()), '') $$;

-- ---- What can be in it --------------------------------------------------------------------------------------------

/** What a part is when nobody has filled it in. */
create or replace function public.scopex_part(p_body jsonb, p_key text)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$
  select coalesce(nullif(p_body -> p_key, 'null'), case when p_key in ('helps', 'links', 'subs') or p_key like 'does.%' then '[]'::jsonb
    when p_key in ('checked', 'division', 'x', 'y') then 'null'::jsonb when p_key = 'removed' then 'false'::jsonb else '""'::jsonb end);
$$;

/** Which circles an owner or a place names. */
create or replace function public.scopex_ces(p text)
returns text[] language sql immutable set search_path = public, pg_temp
as $$ select case when p in ('shared', 'all') then array['aero', 'vd', 'powertrain', 'electrical'] else coalesce(array(select x from unnest(string_to_array(p, '-')) x where x in ('aero', 'vd', 'powertrain', 'electrical')), '{}') end $$;

/** One part as it is kept, or a plain reason why it can't be. Text stays exactly as typed, only without spaces around it. */
create or replace function public.scopex_clean(p_kind text, p_key text, p_value jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_ces  constant text[] := array['aero', 'vd', 'powertrain', 'electrical'];
  v_max  int;
  v      text;
  v_list text[];
begin
  if p_value is null or not (case p_kind
      when 'topic' then p_key in ('name', 'short', 'owner', 'helps', 'region', 'x', 'y', 'about', 'notes', 'confirm', 'links', 'subs') or p_key in ('does.aero', 'does.vd', 'does.powertrain', 'does.electrical')
      when 'rule' then p_key in ('name', 'about', 'rule', 'notes')
      when 'division' then p_key in ('division', 'color', 'tagline', 'mission') else false end) then
    raise exception 'There is no "%" to change here.', p_key;
  end if;

  if p_key in ('x', 'y') then
    if jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric not between 0 and 1400 then raise exception 'That place isn''t on the map.'; end if;
    return to_jsonb(round((p_value #>> '{}')::numeric)::int);
  end if;

  if p_key in ('helps', 'links', 'subs') or p_key like 'does.%' then
    if jsonb_typeof(p_value) <> 'array' or exists (select 1 from jsonb_array_elements(p_value) x where jsonb_typeof(x) <> 'string') then raise exception 'That isn''t a list.'; end if;
    v_list := array(select btrim(x) from jsonb_array_elements_text(p_value) with ordinality t(x, i) where btrim(x) <> '' order by i);
    if p_key = 'helps' then
      if not v_list <@ v_ces then raise exception 'That Chief Engineer isn''t on the map.'; end if;
      v_list := array(select x from unnest(v_ces) x where x = any (v_list));   -- always in the same order, each once
    elsif p_key = 'subs' then
      if cardinality(v_list) > 20 then raise exception 'A topic can have 20 subsystems.'; end if;
      v_list := array(select s.id::text from org_subsystems s where s.id::text = any (v_list) order by s.name, s.id);
    elsif p_key = 'links' then
      if cardinality(v_list) > 20 then raise exception 'A topic can have 20 links.'; end if;
      foreach v in array v_list loop
        if v !~* '^https?://[^[:space:]"''<>\\]+$' or length(v) > 1000 then raise exception '"%" isn''t a web address. It starts with https://', left(v, 80); end if;
      end loop;
    else
      if cardinality(v_list) > 40 then raise exception 'That is a lot of jobs: 40 lines at most.'; end if;
      if exists (select 1 from unnest(v_list) x where length(x) > 500) then raise exception 'One of those lines is too long (500 letters at most).'; end if;
    end if;
    return to_jsonb(v_list);
  end if;

  if p_key = 'division' and p_value = 'null' then return p_value; end if;
  if jsonb_typeof(p_value) <> 'string' then raise exception 'That isn''t text.'; end if;
  v := btrim(p_value #>> '{}', E' \t\r\n');
  if p_key = 'division' then
    if v = '' then return 'null'; end if;
    if not exists (select 1 from org_divisions d where d.id::text = v) then raise exception 'That division isn''t there any more.'; end if;
    return to_jsonb(v);
  end if;
  if p_key = 'owner' and not v = any (v_ces || 'shared'::text) then raise exception 'Choose who owns it.'; end if;
  -- a place on the map: one circle, or several with a rule for where they meet
  if p_key = 'region' and not v = any (v_ces) and not exists (select 1 from scope_records where kind = 'rule' and id = v) then raise exception 'There is no such place on the map.'; end if;
  if p_key = 'color' and v !~ '^#[0-9a-fA-F]{6}$' then raise exception 'Choose a color.'; end if;
  if p_key = 'name' and (v = '' or v ~ E'[\r\n]') then raise exception 'Give it a name.'; end if;
  if p_key = 'short' and v ~ E'[\r\n]' then raise exception 'The short label is one line.'; end if;
  v_max := case p_key when 'name' then 80 when 'short' then 30 when 'tagline' then 200 else 4000 end;
  if length(v) > v_max then raise exception 'That text is too long (% letters at most).', v_max; end if;
  return to_jsonb(v);
end;
$$;

/** "owner, notes": what changed, in the words the page uses. */
create or replace function public.scopex_words(p_keys text[])
returns text language sql immutable set search_path = public, pg_temp
as $$
  select string_agg(w, ', ' order by o) from (select distinct o, w from (values ('name', 1, 'the name'), ('short', 2, 'the short label'), ('owner', 3, 'who owns it'), ('helps', 4, 'who helps'),
      ('region', 5, 'its place'), ('division', 5, 'which division it is'), ('color', 5, 'the color'), ('tagline', 6, 'the short text'), ('mission', 6, 'what it is responsible for'), ('about', 7, 'what it is'),
      ('does.aero', 8, 'who does what'), ('does.vd', 8, 'who does what'), ('does.powertrain', 8, 'who does what'), ('does.electrical', 8, 'who does what'), ('rule', 9, 'the rule'),
      ('subs', 10, 'the subsystems'), ('links', 11, 'the links'), ('notes', 12, 'the notes'), ('confirm', 13, 'what is still to confirm')) t(k, o, w) where k = any (p_keys)) x;
$$;

create or replace function public.scopex_name(p_kind text, p_body jsonb)
returns text language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select d.name from org_divisions d where p_kind = 'division' and d.id::text = p_body ->> 'division'), p_body ->> 'name', 'A topic') $$;

-- ---- Telling the other Chief Engineers -------------------------------------------------------------------------------

-- One more kind of notice, next to whichever there are by now.
do $$
declare v_kinds text;
begin
  select string_agg(distinct quote_literal(m[1]), ', ') into v_kinds from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') m
  where c.conname = 'os_notices_kind_check' and c.conrelid = 'public.os_notices'::regclass and m[1] <> 'scope';
  if v_kinds is null then raise exception 'os_notices has no list of kinds to add to'; end if;
  alter table public.os_notices drop constraint os_notices_kind_check;
  execute format('alter table public.os_notices add constraint os_notices_kind_check check (kind in (%s, %L))', v_kinds, 'scope');
end $$;

/** The Chief Engineers of a division on the map, from People. */
create or replace function public.scopex_chiefs(p_ce text)
returns uuid[] language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(array_agg(distinct po.user_id), '{}') from scope_records r
  join org_divisions d on d.id::text = r.body ->> 'division'
  join person_org po on true
  left join org_subsystems s on s.id = po.subsystem_id
  join profile_roles pr on pr.user_id = po.user_id and pr.role = eval_seed_key('ce')
  where r.kind = 'division' and r.id = p_ce and coalesce(s.division_id, po.division_id) = d.id and is_member(po.user_id);
$$;

/** One line in Inbox → Updates for the other Chief Engineers on it. A newer change to the same topic replaces the line before. */
create or replace function public.scopex_tell(p_kind text, p_id text, p_before jsonb, p_after jsonb, p_text text)
returns void language sql security definer set search_path = public, pg_temp
as $$
  with ces as (
    select unnest(case p_kind when 'topic' then scopex_ces(b ->> 'owner') || scopex_ces(b ->> 'region') || array(select jsonb_array_elements_text(scopex_part(b, 'helps'))) else scopex_ces(p_id) end) as ce
    from (values (p_before), (p_after)) t(b)),
  who as (select distinct unnest(scopex_chiefs(ce)) as id from (select distinct ce from ces) x)
  insert into os_notices (user_id, kind, ref_id, actor_name, title, body)
  select w.id, 'scope', r.notice_id, scopex_me(), left('CE Scope Map: ' || p_text, 300), 'Changed by ' || scopex_me() || '. Open it to see what changed; you can take it back there.'
  from who w cross join scope_records r where r.kind = p_kind and r.id = p_id and w.id is distinct from auth.uid()
  on conflict (user_id, kind, ref_id) do update set created_at = now(), read_at = null, actor_name = excluded.actor_name, title = excluded.title, body = excluded.body;
$$;

do $$ begin
  if to_regprocedure('public.my_notice_updates_before_scope()') is null then alter function public.my_notice_updates() rename to my_notice_updates_before_scope; end if;
end $$;
/** What was there, with changes to the CE Scope Map. Run as the person. */
create or replace function public.my_notice_updates()
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select my_notice_updates_before_scope() || coalesce((select jsonb_agg(jsonb_build_object('id', 's' || s.id, 'app', 'scope', 'kind', 'scope', 'title', s.title, 'note', s.body,
      'href', 'scope-map/#/scope/changes', 'at', s.created_at, 'unread', s.read_at is null)) from os_notices s where s.user_id = auth.uid() and s.kind = 'scope'), '[]');
$$;

-- ---- Saving --------------------------------------------------------------------------------------------------------------

/** The new body goes in, with its line in the history. Returns that line's number, or null when nothing is different. The caller has checked who asks and holds the row. */
create or replace function public.scopex_put(p_kind text, p_id text, p_new jsonb, p_text text, p_takes_back bigint)
returns bigint language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  r       scope_records;
  v       jsonb := p_new;
  v_keys  text[];
  v_words boolean;
  v_id    bigint;
begin
  select * into r from scope_records where kind = p_kind and id = p_id;
  if p_kind = 'topic' then   -- who owns it doesn't also help with it
    v := v || jsonb_build_object('helps', case when v ->> 'owner' = 'shared' then '[]'::jsonb else scopex_part(v, 'helps') - (v ->> 'owner') end);
  end if;
  select array_agg(k) into v_keys from (select jsonb_object_keys(r.body) union select jsonb_object_keys(v)) t(k) where scopex_part(r.body, k) is distinct from scopex_part(v, k);
  if v_keys is null then return null; end if;
  v_words := exists (select 1 from unnest(v_keys) k where k not in ('x', 'y', 'region', 'checked', 'removed'));
  -- its words changed, so nobody has checked them as they are now (taking a change back brings the mark back too)
  if v_words and p_takes_back is null and not 'checked' = any (v_keys) and scopex_part(v, 'checked') <> 'null' then
    v := v || '{"checked": null}';
    v_keys := v_keys || 'checked'::text;
  end if;
  update scope_records set body = v, version = version + v_words::int where kind = p_kind and id = p_id;
  insert into scope_history (kind, on_id, text, before, after, by_id, by_name, takes_back)
  select p_kind, p_id, left(coalesce(p_text, scopex_name(p_kind, v) || case when v_words or 'region' = any (v_keys) then ': changed ' || scopex_words(v_keys) else ': moved its label' end), 400),
    jsonb_object_agg(k, scopex_part(r.body, k)), jsonb_object_agg(k, scopex_part(v, k)), auth.uid(), scopex_me(), p_takes_back from unnest(v_keys) k
  returning id into v_id;
  if v_words or v_keys && array['region', 'removed'] then
    perform scopex_tell(p_kind, p_id, r.body, v, (select h.text from scope_history h where h.id = v_id));
  end if;
  return v_id;
end;
$$;

/** The record, held until this is done, once the person may change it. */
create or replace function public.scopex_hold(p_kind text, p_id text)
returns public.scope_records language plpgsql security definer set search_path = public, pg_temp
as $$
declare r scope_records;
begin
  perform scopex_need_edit();
  select * into r from scope_records where kind = p_kind and id = p_id for update;
  if r.id is null then raise exception 'That isn''t on the map.'; end if;
  return r;
end;
$$;

/**
 * Save the parts that changed. `p_was` is what the page showed for those parts before: when somebody changed one of them
 * meanwhile it's refused (OS409) and the page shows both. Two people changing different parts don't get in each other's way.
 */
create or replace function public.scope_save(p_kind text, p_id text, p_set jsonb, p_was jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare r scope_records := scopex_hold(p_kind, p_id); v jsonb := r.body; k text; w jsonb; v_theirs text[] := '{}';
begin
  if scopex_part(r.body, 'removed') = 'true' then raise exception 'Somebody removed this from the map meanwhile. Changes has it: Undo brings it back.' using errcode = 'OS409'; end if;
  if jsonb_typeof(p_set) is distinct from 'object' then raise exception 'There is nothing to save.'; end if;
  for k, w in select * from jsonb_each(p_set) loop
    w := scopex_clean(p_kind, k, w);
    if scopex_part(r.body, k) is distinct from w and scopex_part(r.body, k) is distinct from scopex_part(coalesce(p_was, '{}'), k) then v_theirs := v_theirs || k; end if;
    v := v || jsonb_build_object(k, w);
  end loop;
  if cardinality(v_theirs) > 0 then raise exception 'Somebody changed % at the same time.', scopex_words(v_theirs) using errcode = 'OS409'; end if;
  return jsonb_build_object('change', scopex_put(p_kind, p_id, v, null, null));
end;
$$;

create or replace function public.scope_add(p_body jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare v jsonb := '{"removed": true}'; k text; w jsonb; v_id text := gen_random_uuid()::text;
begin
  perform scopex_need_edit();
  perform pg_advisory_xact_lock(hashtext('scope_add'));
  if (select count(*) from scope_records where kind = 'topic' and scopex_part(body, 'removed') = 'false') >= 300 then raise exception 'The map is full (300 topics).'; end if;
  if jsonb_typeof(p_body) is distinct from 'object' or not p_body ?& array['name', 'owner', 'region', 'x', 'y'] then raise exception 'A topic needs a name, an owner and a place on the map.'; end if;
  for k, w in select * from jsonb_each(p_body) loop v := v || jsonb_build_object(k, scopex_clean('topic', k, w)); end loop;
  insert into scope_records (kind, id, body) values ('topic', v_id, v);
  return jsonb_build_object('id', v_id, 'change', scopex_put('topic', v_id, v || '{"removed": false}', 'Added ' || (v ->> 'name'), null));
end;
$$;

/** Off the map, not gone: Undo in Changes brings it back, whenever. */
create or replace function public.scope_remove(p_id text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare r scope_records := scopex_hold('topic', p_id);
begin
  return jsonb_build_object('change', scopex_put('topic', p_id, r.body || '{"removed": true}', 'Removed ' || (r.body ->> 'name') || ' from the map', null));
end;
$$;

/** "Checked", and taking that off again. `p_version`: the words the person had in front of them, so nobody checks what they haven't seen. */
create or replace function public.scope_check(p_id text, p_on boolean, p_version int)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare r scope_records := scopex_hold('topic', p_id);
begin
  if scopex_part(r.body, 'removed') = 'true' then raise exception 'Somebody removed this from the map meanwhile.' using errcode = 'OS409'; end if;
  if p_on is null then raise exception 'Checked, or not checked?'; end if;
  if p_on and r.version is distinct from p_version then raise exception 'Somebody changed this topic meanwhile. Read it again, then mark it as checked.' using errcode = 'OS409'; end if;
  if p_on = (scopex_part(r.body, 'checked') <> 'null') then return jsonb_build_object('change', null); end if;
  return jsonb_build_object('change', scopex_put('topic', p_id, r.body || jsonb_build_object('checked', case when p_on then jsonb_build_object('at', now(), 'by', scopex_me()) end),
    case when p_on then 'Marked ' || (r.body ->> 'name') || ' as checked' else 'Took the checked mark off ' || (r.body ->> 'name') end, null));
end;
$$;

/** Many labels at once ("Tidy up all labels"): { topic: [x, y] }. One line in the history. */
create or replace function public.scope_places(p_places jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_before jsonb := '{}'; v_after jsonb := '{}'; r scope_records; w jsonb; v_id bigint;
begin
  perform scopex_need_edit();
  if jsonb_typeof(p_places) is distinct from 'object' then raise exception 'There is nothing to save.'; end if;
  for r in select * from scope_records where kind = 'topic' and p_places ? id order by id for update loop
    w := p_places -> r.id;
    if jsonb_typeof(w) <> 'array' or jsonb_array_length(w) <> 2 then raise exception 'That place isn''t on the map.'; end if;
    w := jsonb_build_array(scopex_clean('topic', 'x', w -> 0), scopex_clean('topic', 'y', w -> 1));
    if w = jsonb_build_array(r.body -> 'x', r.body -> 'y') then continue; end if;
    v_before := v_before || jsonb_build_object(r.id, jsonb_build_array(r.body -> 'x', r.body -> 'y'));
    v_after := v_after || jsonb_build_object(r.id, w);
    update scope_records set body = body || jsonb_build_object('x', w -> 0, 'y', w -> 1) where kind = 'topic' and id = r.id;
  end loop;
  if v_after = '{}' then return jsonb_build_object('change', null); end if;
  insert into scope_history (kind, text, before, after, by_id, by_name) values ('places', 'Tidied up the labels', v_before, v_after, auth.uid(), scopex_me()) returning id into v_id;
  return jsonb_build_object('change', v_id);
end;
$$;

/**
 * Take a change back: only the parts it changed. When one of those was changed again since, it's refused (OS409) unless
 * `p_later`: then the later changes to those parts go back with it. Taking back is a line in the history too.
 */
create or replace function public.scope_undo(p_change bigint, p_later boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare h scope_history; r scope_records; l scope_history; v jsonb; v_keys text[]; v_ids bigint[]; k text; w jsonb; v_id bigint;
begin
  perform scopex_need_edit();
  select * into h from scope_history where id = p_change;
  if h.id is null or h.kind = 'start' or h.takes_back is not null then raise exception 'That can''t be taken back.'; end if;

  if h.kind = 'places' then
    perform 1 from scope_records where kind = 'topic' and h.after ? id order by id for update;
    select * into h from scope_history where id = p_change for update;
    if h.undone_at is not null then raise exception '% already took this back.', h.undone_by_name using errcode = 'OS409'; end if;
    for k, w in select * from jsonb_each(h.before) loop   -- a label somebody moved since then stays there
      update scope_records set body = body || jsonb_build_object('x', w -> 0, 'y', w -> 1)
      where kind = 'topic' and id = k and jsonb_build_array(body -> 'x', body -> 'y') = h.after -> k;
    end loop;
    insert into scope_history (kind, text, before, after, by_id, by_name, takes_back) values ('places', 'Took back: ' || h.text, h.after, h.before, auth.uid(), scopex_me(), h.id) returning id into v_id;
    update scope_history set undone_at = now(), undone_by_name = scopex_me() where id = h.id;
    return jsonb_build_object('change', v_id);
  end if;

  r := scopex_hold(h.kind, h.on_id);
  select * into h from scope_history where id = p_change for update;
  if h.undone_at is not null then raise exception '% already took this back.', h.undone_by_name using errcode = 'OS409'; end if;
  if scopex_part(r.body, 'removed') = 'true' and not h.before ? 'removed' then raise exception 'This was removed from the map. Take that back first.'; end if;
  if not coalesce(p_later, false) and exists (select 1 from jsonb_object_keys(h.after) x where scopex_part(r.body, x) is distinct from h.after -> x) then
    raise exception 'This was changed again since then.' using errcode = 'OS409', detail = 'later';
  end if;
  v := r.body;
  v_keys := array(select jsonb_object_keys(h.before));
  v_ids := array[h.id];
  for l in select * from scope_history where kind = h.kind and on_id = h.on_id and id > h.id and undone_at is null and takes_back is null order by id loop
    if v_keys && array(select jsonb_object_keys(l.before)) then
      v_keys := v_keys || array(select jsonb_object_keys(l.before));
      v_ids := v_ids || l.id;
    end if;
  end loop;
  for l in select * from scope_history where id = any (v_ids) order by id desc loop v := v || l.before; end loop;
  v_id := scopex_put(h.kind, h.on_id, v, 'Took back: ' || h.text || case cardinality(v_ids) when 1 then '' when 2 then ', and one later change' else ', and ' || cardinality(v_ids) - 1 || ' later changes' end, h.id);
  update scope_history set undone_at = now(), undone_by_name = scopex_me() where id = any (v_ids);
  return jsonb_build_object('change', v_id);
end;
$$;

-- ---- Reading ---------------------------------------------------------------------------------------------------------------

/** The whole map: everything on it, the real divisions with their subsystems and Spaces, and who the Chief Engineers are. */
create or replace function public.scope_home()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_spaces uuid[];
begin
  perform scopex_need_look();
  v_spaces := pm_visible();
  return jsonb_build_object('edit', scopex_edits(auth.uid()),
    'mine', (select coalesce(jsonb_agg(r.id), '[]') from scope_records r where r.kind = 'division' and exists (select 1 from person_org po left join org_subsystems s on s.id = po.subsystem_id
        where po.user_id = auth.uid() and coalesce(s.division_id, po.division_id)::text = r.body ->> 'division')),
    'records', (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'id', id, 'version', version, 'body', body) order by created_at, body ->> 'name', id), '[]') from scope_records where scopex_part(body, 'removed') = 'false'),
    'chiefs', (select coalesce(jsonb_object_agg(r.id, (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(btrim(p.full_name), ''), p.email)) order by p.full_name), '[]')
        from profiles p where p.id = any (scopex_chiefs(r.id)))), '{}') from scope_records r where r.kind = 'division'),
    'divisions', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'subs', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name,
          'space', (select p.key from pm_projects p where p.subsystem_id = s.id and p.archived_at is null and p.id = any (v_spaces) order by p.created_at limit 1)) order by s.sort, s.name), '[]')
        from org_subsystems s where s.division_id = d.id and s.archived_at is null)) order by d.sort, d.name), '[]') from org_divisions d where d.archived_at is null),
    'last', (select jsonb_build_object('text', h.text, 'by', h.by_name, 'at', h.at, 'start', h.kind = 'start') from scope_history h order by h.id desc limit 1));
end;
$$;

/** The changes, newest first, 60 at a time: before the one with this number (null: from the top), of one topic (null: everything). */
create or replace function public.scope_changes(p_before bigint, p_topic text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform scopex_need_look();
  return (select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'kind', h.kind, 'on', h.on_id, 'text', h.text, 'by', h.by_name, 'at', h.at, 'back', h.takes_back is not null,
      'undone', h.undone_at, 'undone_by', h.undone_by_name, 'before', case when h.kind = 'places' then null else h.before end, 'after', case when h.kind = 'places' then null else h.after end) order by h.id desc), '[]')
    from (select * from scope_history where (p_before is null or id < p_before) and (p_topic is null or (kind = 'topic' and on_id = p_topic)) order by id desc limit 60) h);
end;
$$;

revoke execute on function public.scopex_edits(uuid), public.scopex_need_look(), public.scopex_need_edit(), public.scopex_me(), public.scopex_part(jsonb, text), public.scopex_ces(text),
  public.scopex_clean(text, text, jsonb), public.scopex_words(text[]), public.scopex_name(text, jsonb), public.scopex_chiefs(text), public.scopex_tell(text, text, jsonb, jsonb, text),
  public.scopex_put(text, text, jsonb, text, bigint), public.scopex_hold(text, text) from public, anon, authenticated;
revoke execute on function public.scope_home(), public.scope_changes(bigint, text), public.scope_save(text, text, jsonb, jsonb), public.scope_add(jsonb), public.scope_remove(text),
  public.scope_check(text, boolean, int), public.scope_places(jsonb), public.scope_undo(bigint, boolean), public.my_notice_updates() from public, anon;
grant execute on function public.scope_home(), public.scope_changes(bigint, text), public.scope_save(text, text, jsonb, jsonb), public.scope_add(jsonb), public.scope_remove(text),
  public.scope_check(text, boolean, int), public.scope_places(jsonb), public.scope_undo(bigint, boolean), public.my_notice_updates() to authenticated;

-- ---- What the old page said ---------------------------------------------------------------------------------------------------
-- Preliminary: the Chief Engineers haven't checked it yet, so no topic has the "checked" mark. No names of people.
-- "subs" are names here; the ones that are subsystems on this site are linked below, and the rest is left out.
insert into public.scope_records (kind, id, body)
select x ->> 'kind', x ->> 'id', x -> 'body' from jsonb_array_elements($scope$
[
 {"kind":"division","id":"aero","body":{"name":"Aero / Structures","color":"#1F7A6B","tagline":"Structural and aerodynamic systems","mission":"Own the shape and the structure of the car: aerodynamic development, the composite and metallic structure that carries every load, and the mounting and packaging interfaces that every other domain bolts into."}},
 {"kind":"division","id":"vd","body":{"name":"Vehicle Dynamics","color":"#C2622A","tagline":"Dynamic and driver-interface systems","mission":"Own how the car behaves and how the driver commands it: suspension and handling, braking, steering, and the mechanical driver interfaces and cockpit package."}},
 {"kind":"division","id":"powertrain","body":{"name":"Powertrain","color":"#8A3F7A","tagline":"HV energy and propulsion integration","mission":"Own the vehicle-level energy and propulsion system end to end — Solar Array to MPPT to HV Bus and Battery to Motor Controller to Motor — including its architecture, requirements, safety behavior, and integration into the mechanical and electrical car. Powertrain is the deliberate bridge between Mechanical and Electrical."}},
 {"kind":"division","id":"electrical","body":{"name":"Electrical","color":"#2F5FA8","tagline":"LV, electronics, communications, controls","mission":"Own the functional development of every electronic system on the car: LV architecture, PCB design, embedded firmware, communications, vehicle controls, telemetry, and the electronics inside the BMS, MPPT, and motor-controller interfaces."}},
 {"kind":"rule","id":"aero-vd","body":{"name":"Aero/Structures ↔ Vehicle Dynamics","about":"Where suspension, steering, and braking loads meet the structure, and where the driver package meets the body.","rule":"Vehicle Dynamics defines hardpoint locations and load cases; Aero/Structures owns the structure that reacts them and can require a geometry change if the structure cannot meet its margins.","notes":""}},
 {"kind":"rule","id":"aero-powertrain","body":{"name":"Aero/Structures ↔ Powertrain","about":"Where HV energy hardware gets physically carried by the car: pack mounting, array-on-body integration, and motor mounting.","rule":"Powertrain defines the envelope, mass, retention, and access requirements; Aero/Structures owns the structure and mounting that satisfies them.","notes":""}},
 {"kind":"rule","id":"powertrain-electrical","body":{"name":"Powertrain ↔ Electrical","about":"The densest boundary on the car. Electrical builds the electronics of the energy chain; Powertrain owns what those electronics must accomplish in the vehicle.","rule":"Electrical owns the electronics and their functionality — hardware, firmware, configuration, comms, and bench validation. Powertrain owns the system requirements, the HV architecture those electronics serve, and validation of the integrated energy chain in the car. Neither can change a shared interface unilaterally.","notes":"This is the interface that most often causes confusion. When in doubt, ask: is the question about how the board works (Electrical) or about what the car needs it to do (Powertrain)?"}},
 {"kind":"rule","id":"vd-electrical","body":{"name":"Vehicle Dynamics ↔ Electrical","about":"Everything the driver touches: the mechanical interface belongs to Vehicle Dynamics, the sensing and signaling belongs to Electrical.","rule":"Vehicle Dynamics defines what control exists, where it sits, and how it feels; Electrical owns the sensing, signal path, redundancy, and display implementation.","notes":""}},
 {"kind":"rule","id":"aero-electrical","body":{"name":"Aero/Structures ↔ Electrical","about":"Where electronics have to live inside a structure: boxes, routing, penetrations, and anything that breaks the body surface.","rule":"Electrical specifies volume, connector faces, penetration count, and antenna placement; Aero/Structures owns the enclosure structure, routing paths, and sealing.","notes":""}},
 {"kind":"rule","id":"vd-powertrain","body":{"name":"Vehicle Dynamics ↔ Powertrain","about":"How propulsion and energy hardware change the way the car drives and stops.","rule":"Powertrain defines the torque and regen envelope the hardware can deliver; Vehicle Dynamics defines the behavior the driver should experience within that envelope. Electrical implements the resulting control logic.","notes":"Regen is the classic three-way item — see the Brakes and Motor Controller entries."}},
 {"kind":"rule","id":"all","body":{"name":"Whole-Car Responsibilities","about":"Work no single domain can own, held jointly by all four Chief Engineers. These sit in the center of the Venn, where all four ellipses overlap.","rule":"All four CEs hold these jointly. Each CE owns its own slice and is responsible for raising conflicts early; unresolved conflicts escalate to team leadership.","notes":""}},
 {"kind":"topic","id":"aero-body","body":{"name":"Aero Body","short":"","owner":"aero","helps":["powertrain","electrical"],"region":"aero","x":432,"y":144,"about":"The external aerodynamic surface and body panels, including the canopy and every opening, closeout, and clearance in the outer shape.","does.aero":["Aerodynamic shape development and drag/lift targets","Body panel design, composite layup, and fit","Canopy, access panels, and closeouts","Body-to-wheel and body-to-suspension clearances"],"does.powertrain":["States the solar array area, curvature limits, and cell layout the body must accommodate"],"does.electrical":["States antenna, light, and sensor locations that must break the surface"],"notes":"Body surface and array integration is a standing Aero/Powertrain negotiation: Aero owns the surface, Powertrain owns what the array needs from it.","confirm":"","links":[],"subs":["Aerobody"]}},
 {"kind":"topic","id":"chassis","body":{"name":"Chassis / Structures","short":"Chassis","owner":"aero","helps":["vd","powertrain"],"region":"aero","x":516,"y":180,"about":"The primary load-carrying structure of the car and the load paths between suspension, occupant, battery, and body.","does.aero":["Structural architecture and load path definition","Structural analysis, margins, and mass budget","Roll structure and occupant protection structure","Composite and metallic joint design"],"does.vd":["Supplies suspension, steering, and brake hardpoint locations and load cases"],"does.powertrain":["Supplies battery enclosure mass, mounting loads, and crash/retention requirements"],"notes":"","confirm":"","links":[],"subs":["Structures"]}},
 {"kind":"topic","id":"mounting-structures","body":{"name":"Component Mounting & Enclosure Structures","short":"Mounting Structures","owner":"aero","helps":["electrical","powertrain"],"region":"aero","x":508,"y":216,"about":"The brackets, trays, enclosure shells, and mounting hardware that hold electrical boxes, HV components, and the battery enclosure to the structure.","does.aero":["Enclosure shell structure, brackets, and fastening","Mounting loads, vibration, and retention","Harness routing paths, tie-downs, and penetration locations","Serviceability and access clearance"],"does.electrical":["Specifies box internal volume, connector faces, penetration count, and thermal needs"],"does.powertrain":["Specifies HV component packaging envelopes, isolation clearances, and service access"],"notes":"Split rule of thumb: Aero owns the box and how it attaches; Electrical or Powertrain owns what goes inside it.","confirm":"Confirm the enclosure split (structure vs. internals) with leadership.","links":[],"subs":[]}},
 {"kind":"topic","id":"suspension","body":{"name":"Suspension","short":"","owner":"vd","helps":["aero"],"region":"vd","x":296,"y":472,"about":"Suspension geometry, springs and damping, uprights, hubs, and the resulting handling behavior of the car.","does.vd":["Suspension kinematics and geometry","Spring, damper, and compliance selection","Upright, hub, and wheel bearing design","Handling targets and dynamic validation"],"does.aero":["Designs and validates the structure that reacts suspension loads at the hardpoints"],"notes":"","confirm":"","links":[],"subs":["Suspension"]}},
 {"kind":"topic","id":"brakes","body":{"name":"Brakes","short":"","owner":"vd","helps":["aero","electrical","powertrain"],"region":"vd","x":236,"y":332,"about":"The friction braking system: pedal, hydraulics, calipers, rotors, and stopping performance, plus how friction braking blends with regen.","does.vd":["Brake system sizing and stopping distance performance","Pedal assembly, hydraulics, and brake balance","Regen blending behavior from the driver's point of view"],"does.aero":["Brake mounting structure and caliper mounting"],"does.electrical":["Brake sensing electronics, brake light actuation, and signal to controls"],"does.powertrain":["Defines the regen torque envelope the motor and pack can accept"],"notes":"Regen is a three-way item: VD owns the driver-facing behavior, Powertrain owns the energy envelope, Electrical owns the sensing and control implementation.","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"steering","body":{"name":"Steering","short":"","owner":"vd","helps":["aero","electrical"],"region":"vd","x":272,"y":436,"about":"The steering system from wheel to tie rod, including steering ratio, feel, and the mechanical mounting of the steering wheel assembly.","does.vd":["Steering geometry, ratio, and feel","Rack, column, and tie rod design","Steering wheel mechanical assembly and mounting"],"does.aero":["Steering column and rack mounting structure"],"does.electrical":["Steering-wheel electronics: buttons, display, and the wiring across the column"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"cockpit","body":{"name":"Cockpit / Driver Packaging","short":"Cockpit","owner":"vd","helps":["aero","electrical"],"region":"vd","x":244,"y":368,"about":"Driver seating position, ergonomics, visibility, restraints, and the mechanical layout of everything the driver reaches or looks at, plus auxiliary mechanical systems in the compartment.","does.vd":["Driver position, reach, and visibility","Seat, restraints, and egress","Placement of controls and displays from an ergonomics standpoint","Auxiliary mechanical systems (driver cooling, ventilation)"],"does.aero":["Driver compartment structure, canopy geometry, and egress opening"],"does.electrical":["Electronics behind the displays, switches, and driver fan control"],"notes":"","confirm":"","links":[],"subs":["Cockpit"]}},
 {"kind":"topic","id":"battery-pack","body":{"name":"Battery Pack","short":"","owner":"powertrain","helps":["electrical","aero"],"region":"powertrain","x":908,"y":108,"about":"The HV energy storage system: cells, module architecture, internal HV path, thermal behavior, and the enclosure requirements that make it safe and serviceable.","does.powertrain":["Cell selection, pack topology, and energy/power sizing","Module and interconnect design, internal HV path, and fusing","Thermal behavior and pack-level safety requirements","Enclosure requirements, service disconnect, and regulation compliance for the pack","Charge and discharge limits at the system level"],"does.electrical":["BMS electronics, cell sensing hardware, and pack instrumentation"],"does.aero":["Battery enclosure structure, mounting, and retention into the chassis"],"notes":"","confirm":"","links":[],"subs":["Battery Pack"]}},
 {"kind":"topic","id":"solar-array","body":{"name":"Solar Array","short":"","owner":"powertrain","helps":["electrical","aero"],"region":"powertrain","x":868,"y":216,"about":"The photovoltaic energy source: cell layout, string architecture, encapsulation, and how array power reaches the MPPTs and the HV bus.","does.powertrain":["Array sizing, string architecture, and MPPT allocation","Array-to-bus power path, contactors, and protection","Encapsulation and array power performance targets"],"does.electrical":["Array wiring, bypass/blocking protection, and MPPT input interface"],"does.aero":["Body surface geometry, array bonding, and surface integration"],"notes":"","confirm":"Confirm the split of array encapsulation and cell-string layout between Powertrain, Electrical, and Aero.","links":[],"subs":["Solar Array"]}},
 {"kind":"topic","id":"motor","body":{"name":"Motor","short":"","owner":"powertrain","helps":["aero","vd"],"region":"powertrain","x":1040,"y":180,"about":"The traction motor, its selection, its mechanical mounting and drivetrain interface, and the torque it delivers to the wheel.","does.powertrain":["Motor selection and efficiency targets","Motor mounting requirements and drivetrain interface","Torque and power delivery envelope, including regen capability","Motor thermal behavior and protection"],"does.aero":["Motor mounting structure and reaction of drive torque into the chassis"],"does.vd":["Motor/wheel interface, unsprung mass, and the handling effect of drive and regen torque"],"notes":"","confirm":"","links":[],"subs":["Motor"]}},
 {"kind":"topic","id":"hv-architecture","body":{"name":"HV Architecture","short":"","owner":"powertrain","helps":["electrical"],"region":"powertrain","x":908,"y":144,"about":"The system-level design of the high-voltage side of the car: bus topology, isolation strategy, contactor and precharge scheme, and startup/shutdown behavior.","does.powertrain":["HV bus topology and source/load arrangement","Isolation strategy, creepage/clearance, and HV safety concept","Contactor and precharge scheme, fusing strategy","System startup, shutdown, and fault-response sequencing","HV requirements flowed down to BMS, MPPT, and motor controller"],"does.electrical":["Contactor drive, interlock, and HV sensing electronics that implement the architecture"],"notes":"This is the clearest example of the Powertrain role: it owns the concept and requirements, Electrical builds the boards that execute them.","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"hv-distribution","body":{"name":"HV Distribution","short":"","owner":"powertrain","helps":["electrical","aero"],"region":"powertrain","x":880,"y":180,"about":"The physical HV power path outside the pack: HV cabling, connectors, terminations, fusing hardware, and the service disconnect.","does.powertrain":["HV cable sizing, routing requirements, and connector selection","Fusing and protection hardware placement","Service disconnect and safe-state procedures"],"does.electrical":["Termination workmanship, HV harness build, and continuity/isolation verification"],"does.aero":["Routing paths, strain relief, and structural penetrations for HV cable"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"bms","body":{"name":"BMS","short":"","owner":"electrical","helps":["powertrain"],"region":"powertrain-electrical","x":1040,"y":240,"about":"Battery management electronics and firmware: cell monitoring, protection, balancing, state estimation, and the fault path that opens the pack.","does.electrical":["BMS hardware design, cell sensing, and PCB layout","BMS firmware: measurement, balancing, state estimation, fault detection","CAN reporting of pack state to the vehicle","Bench validation of protection thresholds and trip behavior"],"does.powertrain":["Defines protection thresholds, charge/discharge limits, and required trip behavior","Defines the pack safety concept the BMS must enforce","Owns validation of BMS behavior installed in the pack and in the car"],"notes":"Electrical is Primary Owner because it designs and validates the electronics. Powertrain is Integration Owner because the numbers the BMS enforces come from the pack safety concept.","confirm":"","links":[],"subs":["Battery Systems"]}},
 {"kind":"topic","id":"mppt","body":{"name":"MPPT","short":"","owner":"electrical","helps":["powertrain"],"region":"powertrain-electrical","x":1008,"y":400,"about":"Maximum power point tracking converters between the solar array strings and the HV bus, including their tracking algorithm and protection behavior.","does.electrical":["MPPT hardware design or selection, and converter electronics","Tracking algorithm, efficiency, and thermal behavior","MPPT telemetry and CAN reporting","Bench validation across array operating conditions"],"does.powertrain":["Defines number of channels, input/output voltage windows, and power targets","Defines array string allocation to each MPPT","Defines behavior on HV bus fault and during startup/shutdown"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"motor-controller","body":{"name":"Motor Controller","short":"","owner":"electrical","helps":["powertrain"],"region":"powertrain-electrical","x":1008,"y":368,"about":"The inverter/controller that converts HV bus power into motor phase current, including its configuration, comms interface, and fault handling in the vehicle.","does.electrical":["Controller electrical interface, configuration, and parameter set","Comms integration (CAN) and fault/status handling","Throttle and regen command path from vehicle controls","Bring-up, diagnostics, and validation of controller behavior"],"does.powertrain":["Defines torque, current, and regen limits and the operating envelope","Defines HV connection, precharge interaction, and shutdown behavior","Owns motor/controller pairing and integrated propulsion validation"],"notes":"When the controller is a purchased unit, Electrical's functional ownership is configuration, comms integration, and fault handling rather than internal circuit design. Update this note if a controller is ever developed in house.","confirm":"Wording assumes a commercial controller. Revisit if the team builds its own.","links":[],"subs":[]}},
 {"kind":"topic","id":"lv-architecture","body":{"name":"LV Architecture","short":"","owner":"electrical","helps":["powertrain"],"region":"electrical","x":1140,"y":416,"about":"The low-voltage power system: supplemental battery, LV generation and distribution, protection, and the power budget for every electronic load on the car.","does.electrical":["LV power source, charging, and supplemental battery management","LV distribution, fusing, and protection","LV power budget and load management","Grounding and reference scheme across the vehicle"],"does.powertrain":["States LV supply needs for HV-side control electronics and contactor drive"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"embedded-controls","body":{"name":"Embedded Systems & Vehicle Controls","short":"Embedded Systems","owner":"electrical","helps":["powertrain","vd"],"region":"electrical","x":1184,"y":368,"about":"The vehicle control units, their firmware, and the control logic that turns driver input and system state into commands for the rest of the car.","does.electrical":["VCU hardware and PCB design","Firmware architecture, state machines, and fault handling","Control logic for drive, regen, lighting, and auxiliary systems","Software validation and version control"],"does.powertrain":["Defines required drive states, HV enable conditions, and shutdown sequencing"],"does.vd":["Defines pedal mapping, regen blending feel, and driver-facing control behavior"],"notes":"","confirm":"","links":[],"subs":["Vehicle Controls","Firmware"]}},
 {"kind":"topic","id":"comms-network","body":{"name":"Communications Network","short":"Comms Network","owner":"electrical","helps":["powertrain"],"region":"electrical","x":1164,"y":332,"about":"The vehicle CAN network: physical layer, node addressing, message set, and the contract every node communicates against.","does.electrical":["Network topology, termination, and physical layer","CAN message dictionary (DBC) and versioning","Node bring-up, bus loading, and diagnostics"],"does.powertrain":["Defines what HV system state must be reported, at what rate, and what must trigger action"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"telemetry","body":{"name":"Telemetry & Data Acquisition","short":"Telemetry","owner":"electrical","helps":["aero","powertrain"],"region":"electrical","x":1116,"y":456,"about":"On-car data logging, the radio link to the chase vehicle, and the ground-side tools used to watch the car during testing and racing.","does.electrical":["Telemetry hardware, radio link, and antenna selection","Logging, data pipeline, and ground station software","Channel list and sample rates"],"does.aero":["Antenna and telemetry component packaging and mounting"],"does.powertrain":["Defines the energy and HV channels that must be visible during a race"],"notes":"","confirm":"","links":[],"subs":["Telemetry"]}},
 {"kind":"topic","id":"wiring-harness","body":{"name":"Wiring Harness","short":"","owner":"electrical","helps":["aero"],"region":"electrical","x":1100,"y":492,"about":"The LV wiring harness: circuit definition, wire sizing, connectors, terminations, and the build and verification of every loom on the car.","does.electrical":["Circuit definition, wire gauge, and connector selection","Harness drawings, build, and labeling","Continuity and insulation verification"],"does.aero":["Routing paths, clips and tie-downs, penetration locations, and clearance from moving parts"],"notes":"The harness itself is Electrical's. Where it physically runs is a shared item — see Harness Routing in the Aero/Structures ↔ Electrical overlap.","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"driver-controls","body":{"name":"Driver Controls & Instrumentation","short":"Driver Controls","owner":"electrical","helps":["vd"],"region":"vd-electrical","x":880,"y":708,"about":"The electronics the driver touches and reads: throttle and brake sensing, switches, steering-wheel electronics, displays, and indicator lighting.","does.electrical":["Throttle and brake sensor electronics and signal conditioning","Switches, steering-wheel electronics, and their wiring","Display, fault indicators, and lighting control","Redundancy and plausibility checks on driver inputs"],"does.vd":["Defines pedal travel, force, and mechanical mounting","Defines control placement and reach from the driver seat","Defines what the driver needs to see and when"],"notes":"Split rule of thumb: Vehicle Dynamics decides what the control is and where it lives; Electrical decides how it senses, signals, and displays.","confirm":"Confirm the driver-controls split between VD and Electrical.","links":[],"subs":["Vehicle Controls"]}},
 {"kind":"topic","id":"vehicle-packaging","body":{"name":"Vehicle Packaging","short":"","owner":"shared","helps":[],"region":"all","x":700,"y":536,"about":"Making everything physically fit at once: volume claims, clearances, mass and CG targets, service access, and resolving conflicts between domains.","does.aero":["Owns the master package space, volume allocation, and clearance arbitration"],"does.vd":["Owns driver package and suspension travel envelopes"],"does.powertrain":["Owns HV component and pack envelopes and their mass placement"],"does.electrical":["Owns electronics box volumes and harness routing volume"],"notes":"Held jointly by all four CEs. Escalate unresolved conflicts to team leadership.","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"vehicle-safety","body":{"name":"Vehicle Safety","short":"","owner":"shared","helps":[],"region":"all","x":700,"y":568,"about":"Occupant protection, HV safety, fire and fault response, safe shutdown, and the operating procedures that keep people safe around the car.","does.aero":["Roll structure, occupant protection, and egress"],"does.vd":["Braking performance, restraint integration, and driver egress time"],"does.powertrain":["HV isolation, contactor and interlock concept, and safe-state behavior"],"does.electrical":["Fault detection, indication, and the electronics that execute safe shutdown"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"regulation-compliance","body":{"name":"Regulation Compliance","short":"Regulations","owner":"shared","helps":[],"region":"all","x":700,"y":472,"about":"Meeting and documenting the competition regulations that apply to each domain, and passing scrutineering.","does.aero":["Dimensional, structural, visibility, and body-related regulations"],"does.vd":["Braking, steering, stability, and driver-space regulations"],"does.powertrain":["Battery, array, HV isolation, and energy-storage regulations"],"does.electrical":["Electrical safety, wiring, lighting, and BPS-related regulations"],"notes":"Keep a clause-by-clause owner list alongside this file.","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"system-requirements","body":{"name":"System-Level Requirements","short":"System Requirements","owner":"shared","helps":[],"region":"all","x":700,"y":504,"about":"The vehicle-level targets each domain designs against, and the flow-down from vehicle targets to subsystem requirements.","does.aero":["Drag, mass, and structural margin targets"],"does.vd":["Handling, braking, and driver-ergonomics targets"],"does.powertrain":["Energy, range, and propulsion performance targets"],"does.electrical":["Power budget, reliability, and controls behavior targets"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"vehicle-testing","body":{"name":"Vehicle Testing","short":"","owner":"shared","helps":[],"region":"all","x":700,"y":600,"about":"Planning and running subsystem, integration, and full-vehicle testing, and closing the loop from test results back into design.","does.aero":["Structural and aero validation testing"],"does.vd":["Handling, braking, and dynamic testing"],"does.powertrain":["Pack, array, and propulsion energy testing"],"does.electrical":["Bench, HIL, and vehicle electrical validation"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"competition-readiness","body":{"name":"Competition Readiness","short":"","owner":"shared","helps":[],"region":"all","x":700,"y":440,"about":"Getting the car and the team ready to race: scrutineering preparation, spares, documentation, race procedures, and trackside support capability.","does.aero":["Body spares, repair capability, and structural scrutineering evidence"],"does.vd":["Setup sheets, alignment, and dynamic scrutineering readiness"],"does.powertrain":["Pack documentation, charging procedures, and energy strategy"],"does.electrical":["Diagnostics, telemetry at the track, and electrical spares"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"suspension-hardpoints","body":{"name":"Suspension Hardpoints","short":"Susp. Hardpoints","owner":"aero","helps":["vd"],"region":"aero-vd","x":388,"y":368,"about":"The attachment points where suspension loads enter the structure, and the local reinforcement that carries them.","does.vd":["Defines hardpoint locations from suspension kinematics","Supplies peak load cases and load directions"],"does.aero":["Designs local reinforcement and the surrounding load path","Verifies structural margin at every attachment","Signs off before hardpoint locations are frozen"],"notes":"Neither CE can move a hardpoint alone. Freeze these early — they drive both the suspension geometry and the chassis design.","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"chassis-load-paths","body":{"name":"Chassis Load Paths","short":"Load Paths","owner":"aero","helps":["vd"],"region":"aero-vd","x":388,"y":304,"about":"How suspension, braking, and cornering loads travel from the wheels through the structure to the rest of the car.","does.aero":["Defines and analyses the primary load paths","Sets structural margins and the mass budget"],"does.vd":["Supplies the load cases the structure must survive","Flags handling effects of structural compliance"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"steering-mounting","body":{"name":"Steering Mounting","short":"","owner":"aero","helps":["vd"],"region":"aero-vd","x":388,"y":336,"about":"The structural mounting of the steering rack and column, and the stiffness it needs to preserve steering feel.","does.vd":["Defines rack and column positions, loads, and required mounting stiffness"],"does.aero":["Designs the mounting structure and verifies stiffness and margin"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"brake-mounting","body":{"name":"Brake Mounting","short":"","owner":"aero","helps":["vd"],"region":"aero-vd","x":312,"y":240,"about":"Caliper mounting, pedal box mounting, and the structure that reacts braking torque.","does.vd":["Defines caliper and pedal box positions and braking loads"],"does.aero":["Designs caliper mounts, pedal box structure, and the torque reaction path"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"driver-packaging","body":{"name":"Driver Packaging","short":"","owner":"vd","helps":["aero"],"region":"aero-vd","x":352,"y":272,"about":"Fitting the driver into the car: seating position, reach, visibility, and the structure and canopy built around them.","does.vd":["Defines seating position, reach envelope, visibility, and the egress requirement"],"does.aero":["Designs the compartment structure, canopy geometry, and egress opening"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"wheel-body-clearance","body":{"name":"Wheel / Body Clearance","short":"Wheel Clearance","owner":"aero","helps":["vd"],"region":"aero-vd","x":388,"y":400,"about":"Keeping the body clear of the wheels through full suspension travel and steering lock.","does.vd":["Supplies the swept envelope through full travel and lock"],"does.aero":["Shapes the body and wheel fairings around that envelope"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"battery-enclosure-mounting","body":{"name":"Battery Enclosure Mounting","short":"Pack Mounting","owner":"aero","helps":["powertrain"],"region":"aero-powertrain","x":700,"y":324,"about":"How the battery enclosure attaches to the chassis and stays attached under load.","does.powertrain":["Defines pack mass, retention loads, and required service access","Defines isolation and clearance requirements at the mounts"],"does.aero":["Designs the mounts, verifies retention margin, and integrates them into the load path"],"notes":"","confirm":"","links":[],"subs":["Battery Pack","Structures"]}},
 {"kind":"topic","id":"battery-packaging","body":{"name":"Battery Packaging","short":"","owner":"powertrain","helps":["aero"],"region":"aero-powertrain","x":700,"y":228,"about":"Where the pack sits in the car, how big it is allowed to be, and what that does to the rest of the vehicle package.","does.powertrain":["Sets pack envelope, orientation, and service access needs"],"does.aero":["Arbitrates the volume claim against every other system and the body surface"],"notes":"","confirm":"","links":[],"subs":["Battery Pack"]}},
 {"kind":"topic","id":"array-body-integration","body":{"name":"Solar Array / Body Integration","short":"Array / Body","owner":"aero","helps":["powertrain","electrical"],"region":"aero-powertrain","x":700,"y":196,"about":"Getting the array onto the body surface: curvature limits, bonding, encapsulation, and the surface area available.","does.powertrain":["Defines required array area, string layout, and curvature limits"],"does.aero":["Owns the body surface geometry, bonding method, and surface finish"],"does.electrical":["Owns array wiring exit points and protection hardware"],"notes":"","confirm":"Confirm who owns encapsulation and cell-string layout.","links":[],"subs":["Solar Array","Aerobody"]}},
 {"kind":"topic","id":"motor-mounting","body":{"name":"Motor Mounting","short":"","owner":"aero","helps":["powertrain"],"region":"aero-powertrain","x":700,"y":292,"about":"The structure that holds the motor and reacts drive and regen torque into the chassis.","does.powertrain":["Defines motor position, mounting pattern, and torque reaction requirement"],"does.aero":["Designs the mount and torque reaction structure and verifies margin"],"notes":"","confirm":"","links":[],"subs":["Motor","Structures"]}},
 {"kind":"topic","id":"hv-component-packaging","body":{"name":"HV Component Packaging","short":"HV Packaging","owner":"powertrain","helps":["aero"],"region":"aero-powertrain","x":700,"y":260,"about":"Where HV boxes, contactors, fuses, and cabling physically live, with the isolation and service clearances they need.","does.powertrain":["Defines HV component envelopes, isolation clearances, and service access"],"does.aero":["Provides mounting locations and routing space inside the package"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"hv-sensing","body":{"name":"HV Sensing","short":"","owner":"electrical","helps":["powertrain"],"region":"powertrain-electrical","x":1012,"y":336,"about":"Measuring HV bus voltage, current, and isolation, and reporting it accurately enough for the system to act on.","does.electrical":["Designs sensing hardware, isolation barriers, and signal conditioning","Validates accuracy and failure modes on the bench"],"does.powertrain":["Defines what must be measured, to what accuracy, and how fast","Defines what a sensing fault must cause the car to do"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"contactor-interlock","body":{"name":"Contactor / Interlock Controls","short":"Contactor / Interlock","owner":"electrical","helps":["powertrain"],"region":"powertrain-electrical","x":1040,"y":272,"about":"The drive electronics and interlock chain that physically open and close the HV contactors, including precharge.","does.electrical":["Designs contactor drive, precharge control, and the interlock chain","Validates that the electronics fail to a safe state"],"does.powertrain":["Defines the contactor and precharge scheme and the sequencing it must follow","Defines every condition that must open the contactors"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"hv-comms","body":{"name":"HV System Communications","short":"HV Comms","owner":"electrical","helps":["powertrain"],"region":"powertrain-electrical","x":1012,"y":304,"about":"The CAN traffic between HV systems and vehicle controls: what BMS, MPPT, and the controller report, and what the vehicle commands back.","does.electrical":["Owns the message dictionary, bus segmentation, and node implementation","Owns timeout and bus-fault behavior"],"does.powertrain":["Defines which HV states must be reported, at what rate, and what must trigger action"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"steering-wheel-electronics","body":{"name":"Steering Wheel Electronics","short":"Wheel Electronics","owner":"electrical","helps":["vd"],"region":"vd-electrical","x":684,"y":768,"about":"Buttons, indicators, and wiring carried on the steering wheel, and how signals cross the rotating column.","does.electrical":["Designs the wheel board, switch matrix, and the column wiring solution"],"does.vd":["Defines which controls live on the wheel, their layout, and reach"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"throttle-sensing","body":{"name":"Throttle Sensing","short":"","owner":"electrical","helps":["vd"],"region":"vd-electrical","x":700,"y":736,"about":"Turning pedal position into a trustworthy torque request, including redundancy and plausibility checking.","does.electrical":["Designs sensor selection, redundancy, signal conditioning, and plausibility logic"],"does.vd":["Defines pedal travel, force, and the mapping from travel to requested torque"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"brake-sensing","body":{"name":"Brake Sensing","short":"","owner":"electrical","helps":["vd"],"region":"vd-electrical","x":700,"y":704,"about":"Detecting brake application for brake lights, regen cut, and control logic.","does.electrical":["Designs the sensor or switch, its signal path, and brake light actuation"],"does.vd":["Defines the actuation point and how braking must interact with regen"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"displays","body":{"name":"Displays","short":"","owner":"electrical","helps":["vd"],"region":"vd-electrical","x":520,"y":708,"about":"What the driver can see: speed, state of charge, fault indication, and any strategy information shown while driving.","does.electrical":["Designs display hardware, firmware, and the data path that feeds it"],"does.vd":["Defines what the driver needs to see, when, and where it must sit to be readable"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"electronics-enclosure-mounting","body":{"name":"Electronics Enclosure Mounting","short":"Enclosure Mount","owner":"aero","helps":["electrical"],"region":"aero-electrical","x":972,"y":564,"about":"The front and rear electrical boxes: their shells, where they mount, and how they are opened for service.","does.electrical":["Specifies internal volume, board layout, connector faces, and thermal needs"],"does.aero":["Designs the enclosure shell, mounting, sealing, and service access"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"harness-routing","body":{"name":"Harness Routing","short":"","owner":"aero","helps":["electrical"],"region":"aero-electrical","x":952,"y":596,"about":"Where every loom physically runs through the car, and how it is supported and kept clear of moving parts.","does.electrical":["Defines loom count, bundle diameter, connector locations, and separation rules"],"does.aero":["Owns routing paths, clips and tie-downs, and clearance from moving structure"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"enclosure-penetrations","body":{"name":"Enclosure Penetrations","short":"Penetrations","owner":"aero","helps":["electrical"],"region":"aero-electrical","x":944,"y":628,"about":"Every hole through a structural panel or box wall for wiring, and how each one is sealed.","does.electrical":["Specifies where wiring must pass through and the grommet or gland required"],"does.aero":["Owns hole placement in structure, local reinforcement, and sealing"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"antenna-telemetry-packaging","body":{"name":"Antenna / Telemetry Packaging","short":"Antenna","owner":"aero","helps":["electrical"],"region":"aero-electrical","x":984,"y":532,"about":"Where the telemetry antenna sits so it can actually transmit, without wrecking the body surface or the array.","does.electrical":["Specifies antenna type, ground plane, and the placement needed for link margin"],"does.aero":["Provides a mounting location and surface treatment the body can accept"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"regen-behavior","body":{"name":"Regen Behavior","short":"","owner":"vd","helps":["powertrain","electrical"],"region":"vd-powertrain","x":448,"y":596,"about":"How much the car slows when the driver lifts or brakes, and how regen blends with friction braking.","does.vd":["Defines the deceleration the driver should feel and the blend with friction braking"],"does.powertrain":["Defines the regen torque and current the motor and pack can accept"],"does.electrical":["Implements the blending logic and the command path to the controller"],"notes":"Three CEs touch this. Vehicle Dynamics owns the feel, but it cannot exceed the envelope Powertrain sets.","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"torque-delivery","body":{"name":"Torque Delivery","short":"","owner":"powertrain","helps":["vd"],"region":"vd-powertrain","x":456,"y":628,"about":"How much drive torque is available, how it is limited, and how smoothly it is applied.","does.powertrain":["Sets the torque and power envelope and any derating behavior"],"does.vd":["Defines the driveability and smoothness the car should have within it"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"motor-wheel-interface","body":{"name":"Motor / Wheel Interface","short":"Motor / Wheel","owner":"powertrain","helps":["vd","aero"],"region":"vd-powertrain","x":428,"y":564,"about":"The mechanical join between the motor and the driven wheel, and the unsprung mass it adds.","does.powertrain":["Owns the motor-to-wheel mechanical interface and its torque capacity"],"does.vd":["Owns the handling consequences of unsprung mass and rotating inertia"],"does.aero":["Owns the surrounding structure and fairing clearance"],"notes":"","confirm":"","links":[],"subs":[]}},
 {"kind":"topic","id":"mass-cg-effects","body":{"name":"Mass / CG Effects","short":"Mass / CG","owner":"vd","helps":["powertrain","aero"],"region":"vd-powertrain","x":416,"y":532,"about":"What the pack's mass and position do to weight distribution, CG height, and how the car handles.","does.vd":["Sets the mass and CG targets the car must hit to handle acceptably"],"does.powertrain":["Owns pack mass and works its placement toward those targets"],"does.aero":["Owns whether the structure can carry the pack where it is wanted"],"notes":"","confirm":"","links":[],"subs":[]}}
]
$scope$::jsonb) x
on conflict do nothing;

/** The map's names and the site's, compared by their letters only: "Aero / Structures" is Aerostructures. */
do $$
begin
  if exists (select 1 from scope_history) then return; end if;
  update scope_records r set body = r.body || jsonb_build_object('division', (select d.id from org_divisions d
    where d.archived_at is null and regexp_replace(lower(d.name), '[^a-z]', '', 'g') = regexp_replace(lower(r.body ->> 'name'), '[^a-z]', '', 'g') order by d.sort limit 1)) where kind = 'division';
  update scope_records r set body = r.body || jsonb_build_object('subs', (select coalesce(jsonb_agg(s.id order by s.name, s.id), '[]') from org_subsystems s
    where s.archived_at is null and exists (select 1 from jsonb_array_elements_text(r.body -> 'subs') n where regexp_replace(lower(n), '[^a-z]', '', 'g') = regexp_replace(lower(s.name), '[^a-z]', '', 'g')))) where kind = 'topic';
  insert into scope_history (kind, text) values ('start', 'Everything on the old page moved in (its 2026-2027 version, September 2026)');
end $$;

select public.migration_done(162, '162_scope_map.sql');
