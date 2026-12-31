select public.migration_begin(181);

-- =============================================================================
-- 181: "Who does what" on the CE Scope Map only names who owns a topic or helps with it
-- =============================================================================
--   * When somebody unticks a division under "Who helps", what is written for it stays in the record and comes back when it is ticked
--     again. The page leaves it out until then (doing() in orders/js/scope/shape.js); here an AI's scope_map, scope_open and
--     scope_save leave it out too. Whoever may change the map reads in scope_open what is kept, as the page's form shows it.
-- Functions only: no record changes, and nobody gets a new right. Pages opened before this keep working.

/** The divisions whose jobs a topic shows: the owner's and the helpers', all four when they own it together. The same as doing() in orders/js/scope/shape.js. */
create or replace function public.aix_scope_doing(b jsonb)
returns text[] language sql immutable set search_path = public, pg_temp
as $$
  select array(select c from unnest(array['aero', 'vd', 'powertrain', 'electrical']) with ordinality t(c, i)
    where coalesce(nullif(b -> ('does.' || c), 'null'), '[]') <> '[]' and (b ->> 'owner' in ('shared', c) or coalesce(b -> 'helps' ? c, false)) order by i)
$$;

/** What is written for a division that neither owns the topic nor helps: { kept_not_shown: [{ division, jobs }] }, or {}. */
create or replace function public.aix_scope_kept(b jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select case when count(*) = 0 then '{}'::jsonb else jsonb_build_object('kept_not_shown', jsonb_agg(jsonb_build_object('division', aix_scope_ce_name(substr(k, 6)), 'jobs', x) order by k)) end
  from jsonb_each(b) y(k, x) where k like 'does.%' and jsonb_typeof(x) = 'array' and x <> '[]' and not substr(k, 6) = any (aix_scope_doing(b))
$$;

-- 168's, without the jobs that aren't shown: in the answer, and in what a search looks through
create or replace function public.ai_scope_map(p_q text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  w     text[] := ai_words(p_q);
  v     jsonb;
  v_ces jsonb;   -- { aero: "Aero / Structures" }
begin
  if auth.uid() is null or not is_member(auth.uid()) then raise exception 'The CE Scope Map is only for people on the team.' using errcode = 'OS403'; end if;
  select jsonb_object_agg(id, body ->> 'name') || '{"shared": "Shared"}' into v_ces from scope_records where kind = 'division';
  select jsonb_agg(case when w = '{}' then jsonb_build_object('topic', t.b -> 'name', 'owner', v_ces -> (t.b ->> 'owner'), 'helps', (select string_agg(v_ces ->> h, ', ') from jsonb_array_elements_text(t.b -> 'helps') h), 'of', t.n)
      else ai_lean(jsonb_build_object('topic', t.b -> 'name', 'owner', v_ces -> (t.b ->> 'owner'), 'about', t.b -> 'about', 'notes', t.b -> 'notes', 'still_to_confirm', t.b -> 'confirm', 'links', t.b -> 'links',
        'who_does_what', (select jsonb_object_agg(v_ces ->> substr(k, 6), x) from jsonb_each(t.b) y(k, x) where substr(k, 6) = any (aix_scope_doing(t.b)) and k like 'does.%'),
        'subsystems', (select jsonb_agg(s.name order by s.name) from org_subsystems s where t.b -> 'subs' ? s.id::text),
        'where_they_meet', (select r.body ->> 'rule' from scope_records r where r.kind = 'rule' and r.id = t.b ->> 'region'),
        'checked', scopex_part(t.b, 'checked') <> 'null')) || jsonb_build_object('of', t.n) end order by t.b ->> 'name') into v
  from (select r.body as b, count(*) over () as n from scope_records r where r.kind = 'topic' and scopex_part(r.body, 'removed') = 'false'
      and (w = '{}' or ai_has(concat_ws(' ', r.body ->> 'name', r.body ->> 'short', r.body ->> 'about', r.body ->> 'notes', (select string_agg(x::text, ' ') from jsonb_each(r.body) y(k, x) where k like 'does.%' and substr(k, 6) = any (aix_scope_doing(r.body)))), w))
    order by (w <> '{}' and ai_has(r.body ->> 'name', w)) desc, r.body ->> 'name' limit case when w = '{}' then 200 else 8 end) t;
  return jsonb_build_object('topics', coalesce((select jsonb_agg(e - 'of' order by o) from jsonb_array_elements(v) with ordinality x(e, o)), '[]'), 'total', coalesce((v -> 0 ->> 'of')::int, 0), 'page', ai_url('scope-map/'), 'say_this',
    case when exists (select 1 from scope_records where kind = 'topic' and scopex_part(body, 'removed') = 'false' and scopex_part(body, 'checked') = 'null') then 'Preliminary: the Chief Engineers have not checked all of this yet. A topic they did check says "checked".' end);
end;
$$;

-- 177's, the same
create or replace function public.aix_scope_say(p_kind text, b jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select case p_kind when 'topic' then jsonb_build_object('name', b -> 'name', 'short', coalesce(b -> 'short', '""'), 'owner', aix_scope_ce_name(b ->> 'owner'), 'helps', (select coalesce(jsonb_agg(aix_scope_ce_name(x)), '[]') from jsonb_array_elements_text(coalesce(nullif(b -> 'helps', 'null'), '[]')) x),
      'where', coalesce((select body ->> 'name' from ai_scope_records('rule') where id = b ->> 'region'), aix_scope_ce_name(b ->> 'region')), 'about', coalesce(b -> 'about', '""'), 'notes', coalesce(b -> 'notes', '""'), 'still_to_confirm', coalesce(b -> 'confirm', '""'), 'links', coalesce(nullif(b -> 'links', 'null'), '[]'),
      'subsystems', (select coalesce(jsonb_agg(s.name order by s.name), '[]') from org_subsystems s where b -> 'subs' ? s.id::text), 'who_does_what', (select coalesce(jsonb_agg(jsonb_build_object('division', aix_scope_ce_name(substr(k, 6)), 'jobs', x) order by k), '[]') from jsonb_each(b) y(k, x) where k like 'does.%' and substr(k, 6) = any (aix_scope_doing(b))),
      'checked', coalesce(nullif(b -> 'checked', 'null') ->> 'by', 'no'), 'label_at', jsonb_build_object('x', b -> 'x', 'y', b -> 'y'))
    when 'rule' then jsonb_build_object('name', b -> 'name', 'about', coalesce(b -> 'about', '""'), 'rule', coalesce(b -> 'rule', '""'), 'notes', coalesce(b -> 'notes', '""'))
    else jsonb_build_object('division', (select name from org_divisions where id::text = b ->> 'division'), 'color', aix_tone_name(b ->> 'color'), 'tagline', coalesce(b -> 'tagline', '""'), 'mission', coalesce(b -> 'mission', '""')) end;
$$;

create or replace function public.aix_scope_open(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare r record;
begin
  perform ai_team_only();
  if not a ? 'which' then return jsonb_build_object('divisions', (select coalesce(jsonb_agg(name order by id), '[]') from ai_scope_records('division')), 'meetings', (select coalesce(jsonb_agg(x.body ->> 'name' order by id), '[]') from ai_scope_records('rule') x), 'topics', (select count(*) from ai_scope_records('topic'))); end if;
  r := aix_scope_one(a);
  return aix_scope_say(r.kind, r.body) || case when r.kind = 'topic' and ai_scope_edits() then aix_scope_kept(r.body) else '{}' end || jsonb_build_object('kind', case r.kind when 'rule' then 'meeting' else r.kind end, 'id', r.id, 'version', ai_version(r.body - 'x' - 'y'), 'link', ai_url('scope-map/'));
end;
$$;

-- 177's; it also says when something written isn't shown
create or replace function public.aix_scope_save(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare r record; v jsonb; v_set jsonb; p float8[]; v_was jsonb; v_kept text;
begin
  perform ai_team_only();
  perform aix_scope_may();
  if not a ? 'which' then
    if coalesce(a ->> 'kind', 'topic') <> 'topic' then raise exception 'Say which one to change. Only topics can be added.'; end if;
    v_set := aix_scope_set('topic', a);
    if not v_set ?& array['name', 'owner'] then raise exception 'A new topic needs a name and an owner.'; end if;
    if exists (select 1 from ai_scope_records('topic') t where ai_plain_key(t.name) = ai_plain_key(a ->> 'name')) then raise exception 'There is a topic called "%" already. To change it, send which.', a ->> 'name'; end if;
    if not v_set ? 'region' then v_set := v_set || jsonb_build_object('region', case when v_set ->> 'owner' = 'shared' then (select id from ai_scope_records('rule') order by cardinality(meets) desc, id limit 1) else v_set ->> 'owner' end); end if;
    -- a free place near the others that are there; somebody moves the label on the map if it should be elsewhere
    with t as (select (places ->> 0)::float8 as x, (places ->> 1)::float8 as y, body ->> 'region' = v_set ->> 'region' as here from ai_scope_records('topic')),
    m as (select coalesce(avg(x) filter (where here), avg(x), 700) as x, coalesce(avg(y) filter (where here), avg(y), 450) as y from t),
    c as (select least(greatest(m.x + q * 14 * cos(d * 0.7853981634), 40), 1360) as x, least(greatest(m.y + q * 14 * sin(d * 0.7853981634), 40), 1360) as y, q as r from m, generate_series(0, 40) q, generate_series(0, 7) d)
    select array[c.x, c.y] into p from c order by coalesce((select min(greatest(abs(t.x - c.x) / 90, abs(t.y - c.y) / 26)) from t), 9) < 1, c.r limit 1;
    v := ai_scope_do('add', jsonb_build_object('body', jsonb_build_object('x', round(p[1]::numeric), 'y', round(p[2]::numeric)) || v_set));
    return jsonb_build_object('done', '"' || (a ->> 'name') || '" was added to the map. The Chief Engineers it touches are told in their Inbox.', 'id', v -> 'id', 'change', v -> 'change', 'say_this', case when not a ? 'label_at' then 'Its label was put in a free place. label_at moves it.' end, 'link', ai_url('scope-map/'));
  end if;
  r := aix_scope_one(a); v_set := aix_scope_set(r.kind, a);
  if v_set = '{}' then raise exception 'Say what to change.'; end if;
  if coalesce(a ->> 'version', '') = '' then raise exception 'Read it with scope_open first and send the "version" it gives you, so nobody''s change is lost.'; end if;
  if a ->> 'version' <> ai_version(r.body - 'x' - 'y') then raise exception 'It was changed since you read it, so nothing was saved. Read it again with scope_open.' using errcode = 'OS409'; end if;
  v := ai_scope_do('save', jsonb_build_object('kind', r.kind, 'id', r.id, 'set', v_set, 'was', r.body));
  if v ->> 'change' is null then raise exception 'It says that already.'; end if;
  v_was := aix_scope_say(r.kind, r.body);
  if r.kind = 'topic' then
    if a ? 'who_does_what' then v_was := v_was || aix_scope_kept(r.body); end if;
    if a ?| array['owner', 'helps', 'who_does_what'] then v_kept := (select string_agg(x ->> 'division', ', ') from ai_scope_records('topic') t, jsonb_array_elements(coalesce(aix_scope_kept(t.body) -> 'kept_not_shown', '[]')) x where t.id = r.id); end if;
  end if;
  return jsonb_build_object('done', '"' || r.name || '" was changed. ' || case when (select bool_and(k in ('x', 'y')) from jsonb_object_keys(v_set) k) then '' else 'The Chief Engineers it touches are told in their Inbox. ' end || 'scope_undo takes it back.', 'change', v -> 'change', 'was', (select coalesce(jsonb_object_agg(k, x), '{}') from jsonb_each(v_was) y(k, x) where a ? k or k = 'kept_not_shown'), 'link', ai_url('scope-map/'))
    || ai_lean(jsonb_build_object('say_this', nullif(concat_ws(' ', case when r.kind = 'topic' and coalesce(r.body -> 'checked', 'null') <> 'null' and coalesce((select body -> 'checked' from ai_scope_records('topic') t where t.id = r.id), 'null') = 'null' then 'It was marked as checked. That mark is gone, because the words changed.' end,
      'What is written for ' || v_kept || ' isn''t shown on the map, because they neither own it nor help. The text is kept and shows again when they help.'), '')));
end;
$$;

revoke execute on function public.aix_scope_doing(jsonb), public.aix_scope_kept(jsonb), public.ai_scope_map(text), public.aix_scope_say(text, jsonb), public.aix_scope_open(jsonb), public.aix_scope_save(jsonb) from public, anon;
grant execute on function public.aix_scope_doing(jsonb), public.aix_scope_kept(jsonb), public.ai_scope_map(text), public.aix_scope_say(text, jsonb), public.aix_scope_open(jsonb), public.aix_scope_save(jsonb) to authenticated;

select public.migration_done(181, '181_scope_who_does_what.sql');
