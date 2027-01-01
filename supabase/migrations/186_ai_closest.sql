select public.migration_begin(186);

-- =============================================================================
-- An AI's "search" shows the closest when nothing has every word
-- =============================================================================
-- "roll cage simulation" found nothing when the record says "sims", or when one word is nowhere. Now, and only after both looks of 184 found
-- nothing: the few records that hold the most of the words, the rare ones counting more, each with the words it lacks ("missing").
-- * Found in another form, or with its words in different places (the title and a comment), nothing is missing, and only those come.
-- * Nothing comes when fewer than half of the words are there, or only words that are everywhere. At most five come.
-- * Names of uploaded files on an item aren't looked at here, only what is written in the item and its links.
-- * The same tables are read as the person, with the conditions "search" has (ai_read). How often a word is there is counted in what this
--   person sees, and "missing" only repeats their own words, so neither says anything about a record they can't see.
-- The pages' own search is not changed.

/** What the team writes short, and the word itself. Other forms of each are found by the rule in ai_word_forms. */
create or replace function public.ai_short_words()
returns table(words text) language sql immutable set search_path = public, pg_temp
as $$ select * from (values ('sim simulation'), ('mfg manufacturing'), ('calc calculation'), ('config configuration'), ('spec specification'), ('mech mechanical'), ('elec electrical'), ('batt battery'),
  ('aero aerodynamics'), ('comp competition'), ('temp temperature'), ('proto prototype'), ('accel acceleration'), ('analysis analyses analyze')) x $$;

/** A word without its ending, a little further than os_stem: "simulated" and "simulation" → "simul", "inspection" → "inspect". */
create or replace function public.ai_word_base(p text)
returns text language sql immutable security definer set search_path = public, pg_temp
as $$
  select case when p ~ '([a-z])\1$' then p when length(s) < 4 and p ~ '(er|or|al)s?$' then rtrim(p, 's')
    when p ~ '^.{5,}[ts]ions?$' and p !~ 'ations?$' then regexp_replace(p, 'ions?$', '') when s ~ '^.{5,}at$' then left(s, -2) when length(s) >= 5 then rtrim(s, 'y') else s end
  from (select os_stem(p) as s) x
$$;

/**
 * A pattern for a word in all its forms: its base and any common ending (simul + ations, ate, ated…), and the same for its short or long word.
 * Only whole words: "form" isn't "formula". A word of five letters or more also counts inside another one, as in the first look.
 */
create or replace function public.ai_word_forms(p text)
returns text language sql immutable security definer set search_path = public, pg_temp
as $$
  select string_agg(case when b ~ '^\d+$' then '\m' || b || '\M'
      else '\m' || b || right(b, 1) || '?(y|ies|ied|e|es|s|ed|ers?|ing|ings|ors?|als?|ally|ions?|ments?|ations?|at(e|es|ed|ing|ors?))?\M' end, '|' order by b) || case when length(p) >= 5 then '|' || rtrim(p, 's') else '' end
  from (select ai_word_base(p) as b union
    select ai_word_base(x) from ai_short_words() f, regexp_split_to_table(f.words, ' ') x where exists (select 1 from regexp_split_to_table(f.words, ' ') y where ai_word_base(y) = ai_word_base(p))) z
$$;

/** The words of a question that say something: without fillers and without what a kind of record is called. As ai_loose, each as it was typed. */
create or replace function public.ai_telling_words(p text)
returns table(n int, word text, look text) language sql immutable security definer set search_path = public, pg_temp
as $$
  select (row_number() over (order by o))::int, w, ai_word_forms(w) from (
    select w, min(o) as o from regexp_split_to_table(lower(left(coalesce(p, ''), 300)), '[^[:alnum:]]+') with ordinality x(w, o)
    where length(w) > 1 and not ai_filler(w) and w !~ '^(orders?|requests?|tasks?|items?|parts?|events?|files?|documents?|docs?|folders?|sharepoint|spreadsheets?|excel|presentations?|powerpoint|slides?|photos?|pictures?|spaces?|sponsors?|person|people|find|search|called|named)$'
    group by 1 order by 2 limit 10) y
$$;

/**
 * The closest, at most five: { results: [{ kind, id, title, sub, also_in, missing }], complete }. Complete: nothing is missing in any.
 * p_off: the apps that were left out; p_app: only this one. Runs as the person: row-level security, and the conditions of "search".
 */
create or replace function public.ai_closest(p_q text, p_off jsonb, p_app text)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  v_looks text[]; v_words text[]; v_any text; v_of int; v_all int;
  v_not   jsonb := ai_not_shown();
  v_in    text[] := array(select x from unnest('{projects,events,orders,people,inventory,sponsors,vault,evals}'::text[]) x where not p_off ? x and (p_app is null or p_app = x));
begin
  select array_agg(look order by n), array_agg(word order by n), string_agg(look, '|'), count(*) into v_looks, v_words, v_any, v_of from ai_telling_words(p_q);
  if v_of = 0 then return null; end if;
  select (select count(*) from pm_items where 'projects' = any (v_in)) + (select count(*) from requests where 'orders' = any (v_in)) + (select count(*) from inventory_items where 'inventory' = any (v_in)) into v_all;

  return (with texts as (
      -- Workbench
      select 'item' as kind, i.key as id, null::text as title, null::text as sub, x.place, x.body, i.category = 'done' as later, i.updated_at as at
        from pm_items i cross join lateral (values (null, i.key || ' ' || i.title), ('the description', i.description), ('"done means"', i.acceptance), ('what it''s waiting on', case when i.blocked then i.blocked_reason end)) x(place, body)
        where 'projects' = any (v_in) and x.body <> ''
      union all select 'item', i.key, null, null, f.name, i.custom ->> f.key, i.category = 'done', i.updated_at from pm_fields f join pm_items i on i.project_id = f.project_id
        where 'projects' = any (v_in) and f.archived_at is null and f.type in ('text', 'longtext', 'richtext', 'url', 'select', 'multiselect', 'tags') and i.custom ->> f.key <> ''
      union all select 'item', i.key, null, null, 'a comment', c.body, i.category = 'done', i.updated_at from pm_comments c join pm_items i on i.id = c.item_id where 'projects' = any (v_in) and c.deleted_at is null
      union all select 'item', i.key, null, null, 'the checklist', k.text, i.category = 'done', i.updated_at from pm_checklist k join pm_items i on i.id = k.item_id where 'projects' = any (v_in)
      union all select 'item', i.key, null, null, 'a link', concat_ws(' ', r.title, r.url), i.category = 'done', i.updated_at from pm_resource_links l join pm_resources r on r.id = l.resource_id join pm_items i on i.id = l.item_id where 'projects' = any (v_in)
      union all select 'project', key, name, key, null, key || ' ' || name, false, null from pm_projects where 'projects' = any (v_in)
      -- orders
      union all select 'request', o.request_number, null, null, x.place, x.body, false, o.created_at
        from requests o cross join lateral (values (null, o.request_number || ' ' || o.title), ('the reason', case when ai_shows(v_not, o.created_by, 'request:justification') then o.justification end)) x(place, body) where 'orders' = any (v_in)
      union all select 'request', o.request_number, null, null, 'what it has', concat_ws(' ', x.item_name, case when ai_shows(v_not, o.created_by, 'item:part_number') then x.part_number end, case when ai_shows(v_not, o.created_by, 'item:vendor') then x.vendor end), false, o.created_at
        from request_items x join requests o on o.id = x.request_id where 'orders' = any (v_in)
      union all select 'request', o.request_number, null, null, 'a comment', c.body, false, o.created_at from os_comments c join requests o on o.id = c.ref_id where 'orders' = any (v_in) and c.kind = 'request' and c.deleted_at is null
      -- the rest: one text each
      union all select 'person', p.id::text, p.full_name, null, null, p.full_name, false, null from profiles p where 'people' = any (v_in) and is_member() and is_member(p.id)
      union all select 'part', id::text, name, sku, null, concat_ws(' ', name, sku, mpn), false, null from inventory_items where 'inventory' = any (v_in) and status <> 'archived' and inv_can_view()
      union all select 'sponsor', id::text, name, season, null, concat_ws(' ', name, contact_name), false, null from sponsor_cards where 'sponsors' = any (v_in)
      union all select 'event', id::text, title, os_day(starts_at)::text, null, concat_ws(' ', title, location), false, starts_at from ev_events where 'events' = any (v_in) and kind = 'event'
      union all select 'schedule', id::text, title, 'Shift schedule', null, title, false, updated_at from ev_schedules where 'events' = any (v_in) and not is_template
      union all select 'poll', id::text, title, 'Find a time', null, title, false, updated_at from ev_polls where 'events' = any (v_in) and grid = 'times'
      union all select 'vault_' || n.kind, n.id::text, n.name, s.name, null, n.name, false, null from vault_nodes n join org_subsystems s on s.id = n.subsystem_id where 'vault' = any (v_in) and n.archived_at is null
      union all select 'eval', e.id::text, concat_ws(' · ', nullif(e.member_name, ''), coalesce(t.name, e.kind)), concat_ws(' · ', nullif(e.semester, ''), e.status), null, concat_ws(' ', e.member_name, t.name), false, e.updated_at
        from evals e left join eval_types t on t.id = e.type_id where 'evals' = any (v_in) and ai_eval_ok(e)
    ), hits as materialized (
      select t.kind, t.id, t.title, t.sub, t.place, t.later, t.at, n from (select * from texts where body ~* v_any) t, unnest(v_looks) with ordinality l(look, n) where os_picture_words(t.body) ~* l.look
    ), rare as materialized (select n, count(distinct kind || id) as df from hits group by n
    ), held as (
      select h.kind, h.id, max(h.title) as title, max(h.sub) as sub, bool_or(h.later) as later, max(h.at) as at, array_agg(distinct h.n) as has, string_agg(distinct h.place, ', ') filter (where h.place is not null) as places,
        bool_or(h.place is null) as named from hits h group by 1, 2
    ), scored as (
      select h.*, cardinality(h.has) as many, (select sum(ln(1 + v_all::float8 / r.df)) from rare r where r.n = any (h.has)) as s, (select bool_or(r.df <= greatest(8, v_all * case when cardinality(h.has) > 1 then 0.05 else 0.01 end)) from rare r where r.n = any (h.has)) as telling from held h
    ), same as (select *, count(*) over (partition by has) as alike, max(many) over () as best, max(s) over () as top from scored where many * 2 >= v_of
    ), closest as (
      select * from same where case when best = v_of then many = v_of else s >= top * 0.75 and (telling or many > 1 and alike <= 8) end
      order by many = v_of desc, s desc, named desc, later, at desc nulls last, kind, id limit 5)
    select jsonb_build_object('complete', bool_and(c.many = v_of), 'results', jsonb_agg(ai_lean(jsonb_build_object('kind', c.kind, 'id', c.id,
        'title', case c.kind when 'item' then (select i.key || ' · ' || i.title from pm_items i where i.key = c.id) when 'request' then (select o.request_number || ' · ' || coalesce(nullif(o.title, ''), 'Untitled request') from requests o where o.request_number = c.id) else c.title end,
        'sub', case c.kind when 'item' then (select i.category from pm_items i where i.key = c.id) when 'request' then (select request_state(o) from requests o where o.request_number = c.id) else c.sub end,
        'also_in', c.places, 'missing', (select string_agg(w, ', ' order by n) from unnest(v_words) with ordinality m(w, n) where n <> all (c.has)))) order by c.many = v_of desc, c.s desc, c.named desc, c.later, c.at desc nulls last, c.kind, c.id))
    from closest c having count(*) > 0);
end;
$$;

do $patch$
declare v text; was text; becomes text;
begin
  v := replace(pg_get_functiondef('public.ai_read(text,jsonb)'::regprocedure), E'\r', '');
  was := replace($x$      if a ->> 'app' is null and not v_off ? 'files' and exists (select 1 from sharepoint_files f$x$, E'\r', '');
  becomes := replace($x$      -- 186: the closest, when nothing has every word
      v := ai_closest(a ->> 'q', v_off, a ->> 'app');
      if v is not null then
        return ai_list('results', v -> 'results', a) || jsonb_build_object('says', case when v -> 'complete' = 'true' then 'All the words are there, but in another form or not in one place.'
          else 'No full match: nothing has all of these words. These are the closest (five at most), and "missing" is what wasn''t found in each. Say so.'
            || case when a ->> 'app' is null and not v_off ? 'files' and exists (select 1 from sharepoint_files f where not f.is_folder and f.last_change not in ('deleted', 'gone') and ai_has(f.folder_path || '/' || f.name, ai_words(coalesce(ai_loose(a ->> 'q'), a ->> 'q'))))
              then ' Files of the team do have them all: team_files_find.' else '' end end);
      end if;
      if a ->> 'app' is null and not v_off ? 'files' and exists (select 1 from sharepoint_files f$x$, E'\r', '');
  if (length(v) - length(replace(v, was, ''))) / length(was) <> 1 then raise exception 'ai_read: the place for the closest isn''t there once'; end if;
  execute replace(v, was, becomes);
  -- what the tool says of itself
  v := pg_get_functiondef('public.ai_catalog()'::regprocedure);
  if strpos(v, '"Records with all these words: ') = 0 then raise exception 'ai_catalog: what search says isn''t there'; end if;
  execute replace(v, '"Records with all these words: ', '"Records with these words, or the closest: ');
end $patch$;

revoke execute on function public.ai_short_words(), public.ai_word_base(text), public.ai_word_forms(text) from public, anon, authenticated;
revoke execute on function public.ai_telling_words(text), public.ai_closest(text, jsonb, text) from public, anon;
grant execute on function public.ai_telling_words(text), public.ai_closest(text, jsonb, text) to authenticated;

select public.migration_done(186, '186_ai_closest.sql');
