select public.migration_begin(184);

-- =============================================================================
-- What an AI looks for, it finds
-- =============================================================================
-- 1. "abilities" also names the everyday tools ("assign a task" is update_item), knows other forms of a word and other words for the same
--    thing, and lets a rare word count for more than one that is everywhere. It answers with the two best in full, eight more in a line
--    each and how many are left, and no longer with five in full and forty names.
-- 2. "search" and "team_files_find" look again when nothing has all the words as typed: with their beginnings, and without words like
--    "order" or "file". A file is then also found by its folder. The answer says what was looked for.
-- 3. A Workbench board and a sponsor's history say how to go on, and three lists keep their order from page to page.
-- 4. The Treasurer's line in "inbox_waiting" says "6 requests to buy, 1 already sent" like the pages, and a reminder about an event says "Can't" like the button.
-- Nobody finds more than before of what isn't theirs: the same tables with the same rules are asked, and an ability or a tool is only
-- offered to somebody who can use it.

-- ---- 1. The words -----------------------------------------------------------------------------------------------------------

/** Words that say nothing about what is looked for. The second list counts a little in "abilities": "new part" isn't "part". */
create or replace function public.ai_filler(p text)
returns boolean language sql immutable set search_path = public, pg_temp
as $$
  select p = any ('{the,an,of,to,in,is,on,for,my,and,or,it,at,do,does,did,can,me,with,what,which,how,this,that,from,are,was,were,have,has,had,been,be,you,please,every,we,our,us,im,there,their,they,its,if,any,some,want,by,all,new,add,not,no,who,when,where,about,someone,something,somebody,need,show,list,give,make,get}')
$$;

/** How a word is looked for: a space and its beginning, so "batteries" finds "battery". A short one has to be the whole word or a form of it ("car" isn't "card"): then it is a pattern. */
create or replace function public.ai_word_like(p text)
returns text language sql immutable security definer set search_path = public, pg_temp
as $$
  select case when length(s) >= 5 then ' ' || rtrim(s, 'y') when length(s) = 4 then ' ' || s
    else '\m' || s || '(' || right(s, 1) || '?(ing|ed|er)s?|e|ed|es|s|ies|y)?\M' end
  from (select case when p ~ '([a-z])\1$' then p when length(os_stem(p)) < 4 and p ~ '(er|or|al)s?$' then rtrim(p, 's') else os_stem(p) end as s) x   -- "order" isn't a form of "ord"
$$;

/** What people say, and what it is called here. Only for finding: nothing is renamed. */
create or replace function public.ai_other_words()
returns table(said text, here text) language sql immutable set search_path = public, pg_temp
as $$ select * from (values
  ('task todo chore', 'item'),
  ('subtask', 'sub item parent'),
  ('purchase buy bought po', 'order buy'),
  ('request', 'order request'),
  ('reimburse repay refund', 'paid back reimburse refund'),
  ('money cash funds', 'money funding spent'),
  ('spend spent cost price expense', 'spending spent money cost'),
  ('block stuck wait depend', 'waits blocked dependency'),
  ('shortage run scarce', 'low'),
  ('gantt schedule', 'timeline schedule'),
  ('pinout', 'pin'),
  ('trace', 'wires goes pin'),
  ('bug crash glitch', 'problem error'),
  ('stock shelf', 'parts stock inventory'),
  ('part component supply screw bolt tool material', 'parts inventory'),
  ('meeting workday practice session', 'event meeting'),
  ('deadline', 'date due'),
  ('email mail notification alert', 'messages notifications'),
  ('income revenue', 'income money funding'),
  ('donation donate', 'gave donation money'),
  ('approve approval sign', 'approve decision'),
  ('overdue behind', 'late'),
  ('responsible charge ask', 'owner topic job'),
  ('several multiple bulk many', 'several many bulk'),
  ('restore recover undelete', 'back deleted restore'),
  ('cable wiring harness', 'wire wiring'),
  ('member teammate people person someone', 'person people'),
  ('file document doc pdf spreadsheet drawing photo', 'files document'),
  ('document', 'files'),
  ('progress status', 'status progress'),
  ('team subsystem division', 'subsystem'),
  ('rsvp', 'answer invitation'),
  ('company', 'sponsor'),
  ('alumni alum graduate', 'alumni alum'),
  ('evaluation feedback review', 'eval evaluation'),
  ('done finish complete tick', 'finished done state'),
  ('assign', 'assignee assign'),
  ('cancel', 'cancel'),
  ('change edit update modify', 'change'),
  ('delete remove', 'remove delete'),
  ('create make start', 'add create'),
  ('find look search locate', 'find search'),
  ('vendor supplier store shop', 'vendor supplier'),
  ('package shipment delivery', 'arrived delivery order'),
  ('wire', 'wire'),
  ('car vehicle', 'car'),
  ('draft', 'draft')) x $$;

/** More words for the everyday tools, as "words" in ai_abilities. A tool without a line here is still found by its name and what it says. */
create or replace function public.ai_tool_words()
returns table(tool text, words text) language sql immutable set search_path = public, pg_temp
as $$ select * from (values
  ('spending', 'spend spent cost vendor bought much month total paid money'),
  ('subsystem_overview', 'team summary report status overview who works'),
  ('search', 'find anything look up lookup where record name'),
  ('my_work', 'todo tasks next my agenda day'),
  ('list_items', 'tasks todo overdue open unassigned nobody taken blocked due'),
  ('get_item', 'task details steps description open read'),
  ('vault_list', 'cad folder drawings'),
  ('vault_find', 'cad drawing part number file'),
  ('list_events', 'calendar meeting schedule upcoming when build day'),
  ('list_orders', 'purchases requests status shipped overdue bought'),
  ('get_order', 'purchase request details arrived package tracking status'),
  ('budget_summary', 'money left remaining spent funds'),
  ('inventory_find', 'where stock have shelf tool quantity find parts'),
  ('people_find', 'who member contact email leads team responsible ask'),
  ('team_files_find', 'sharepoint document pdf spreadsheet drawing photo folder presentation file'),
  ('evals', 'evaluation feedback review'),
  ('scope_map', 'responsible responsibility who ask owner chief engineer'),
  ('comment', 'note reply leave say'),
  ('create_item', 'task subtask todo reminder request print build new project'),
  ('update_item', 'task done finish complete tick assign reassign due date status stuck subtask move check off'),
  ('answer_event', 'rsvp attend going cannot can''t come meeting invitation yes no'),
  ('create_order_draft', 'buy purchase request reorder need'),
  ('vault_add_folder', 'cad'),
  ('vault_add_file', 'cad drawing link'),
  ('request_role_change', 'permission make lead position role'),
  ('request_setting_change', 'setting site'),
  ('request_order_decision', 'approve reject send back changes sign off pending requests')) x $$;

/** The words to look for, each with its other words: n is the typed word, k how much it counts, look the beginning or the pattern (ai_word_like). */
create or replace function public.ai_find_words(p text)
returns table(n int, k float8, look text) language sql immutable security definer set search_path = public, pg_temp
as $$
  with typed as (select x as w, min(o)::int as n, ai_filler(x) as filler from regexp_split_to_table(lower(left(coalesce(p, ''), 300)), '[^a-z0-9]+') with ordinality t(x, o) where length(x) > 1 group by x),
    kept as (select w, n, case when not filler or (select bool_and(filler) from typed) then 1::float8 else 0.25 end as k from typed
      where not filler or (select bool_and(filler) from typed) or w = any ('{all,new,add,not,no,who,when,where,about,someone,something,somebody,need,list,show,give,make,get,want,every}'))
  select n, max(k), look from (
    select n, k, ai_word_like(w) as look from kept
    union all
    select t.n, 0.7, ai_word_like(h) from kept t join (select os_stem(s) as s, here from ai_other_words(), regexp_split_to_table(said, ' ') s) o on o.s = os_stem(t.w), regexp_split_to_table(o.here, ' ') h where t.k = 1) x
  group by n, look
$$;

-- two that were found less well than before: what starts a new season is the plan, and "parts on order" are what is still to arrive
update public.ai_abilities set words = words || case name when 'season_plan' then ' start begin' else ' parts on order' end where name in ('season_plan', 'inventory_waiting');

-- ---- 2. "abilities" --------------------------------------------------------------------------------------------------------------

/** Can this person use this everyday tool? As in the list of tools (ai_may), and deciding orders only for who may, or whose turn it is. */
create or replace function public.ai_tool_may(t jsonb)
returns boolean language plpgsql stable set search_path = public, pg_temp
as $$
begin
  if not ai_may(t) then return false; end if;
  return t ->> 'name' <> 'request_order_decision' or has_permission('request.order') or has_permission('request.review')
    or exists (select 1 from jsonb_each(requests_waiting()) w where w.value -> 'mine' = 'true' or w.value -> 'can' ? auth.uid()::text);
end;
$$;

/** Every ability and everyday tool of the apps this AI may use, "above" when it needs a higher level than this connection has. Not yet whether this person may. */
create or replace function public.ai_findable()
returns table(b jsonb, tool boolean, above boolean) language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v jsonb := ai_need('abilities'); v_rank int := ai_rank(v ->> 'level');
begin
  return query
    select to_jsonb(x), false, ai_rank(ai_level_for(x.kind)) > v_rank from ai_abilities x where not v -> 'apps_off' ? x.app and (x.app <> 'vault' or vaultx_in())
    union all
    select (t - 'props' - 'required') || jsonb_build_object('words', coalesce(w.words, '')), true, ai_rank(t ->> 'level') > v_rank
    from jsonb_array_elements(ai_catalog()) t left join ai_tool_words() w on w.tool = t ->> 'name'
    where t ->> 'name' not in ('whoami', 'abilities', 'look_up', 'do') and not v -> 'apps_off' ? (t ->> 'app') and (t ->> 'app' <> 'vault' or vaultx_in());
end;
$$;

/**
 * 173's. A word counts most in the name and title, then in "words", then in the description, and more the fewer have it.
 * An ability's own name gives only that one, whole. Nothing asked: every name, by app.
 */
create or replace function public.ai_abilities_find(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  v_level text := ai_need('abilities') ->> 'level';
  q       text := btrim(coalesce(a ->> 'q', ''));
  v_said  text := lower(btrim(coalesce(a ->> 'app', '')));
  v_app   text;
  v_rows  jsonb;
  v_higher int;
  v_all   int;
  v_note  text;
  v_says  text;
begin
  v_app := case when v_said ~ '^(work ?bench|projects?|tasks?|items?)$' then 'projects' when v_said ~ '^(gator ?wire|wir(ing|es?)|harness)$' then 'gatorwire' when v_said ~ '^(sgaa|alum(ni|s)?)$' then 'sgaa'
    when v_said ~ '^(finances?|money|budgets?)$' then 'finances' when v_said ~ '^(orders?|purchas(es?|ing))$' then 'orders' when v_said ~ '^sponsors?$' then 'sponsors' when v_said ~ '^(events?|calendar)$' then 'events'
    when v_said ~ '^(inventory|parts?|stock)$' then 'inventory' when v_said ~ '^(people|persons?|members?|team)$' then 'people' when v_said ~ '^((solar )?evals?|evaluations?)$' then 'evals'
    when v_said ~ '^((plm )?vault|plm|cad)$' then 'vault' when v_said ~ '^(team )?files?$|^sharepoint$' then 'files' else '' end;
  if v_app = '' then q := btrim(q || ' ' || v_said); end if;   -- not one of the apps: then it is one more word

  if q <> '' then
    select jsonb_agg(b order by b ->> 'name') into v_rows from ai_findable() where not tool and not above and b ->> 'name' = lower(replace(q, ' ', '_')) and ai_may(b);
  end if;
  if v_rows is not null then v_all := 1; v_higher := 0;
  elsif q = '' then
    select coalesce(jsonb_agg(b order by b ->> 'app', b ->> 'name') filter (where not above), '[]'), count(*) filter (where not above), count(*) filter (where above) into v_rows, v_all, v_higher
      from (select b || jsonb_build_object('tool', tool) as b, above from ai_findable() where (v_app = '' and not tool or b ->> 'app' = v_app) and case when tool then ai_tool_may(b) else ai_may(b) end) x;
  else
    with things as materialized (   -- each text in small letters with a space before every word
      select f.b || jsonb_build_object('tool', f.tool) as b, f.above, ' ' || regexp_replace(lower(concat_ws(' ', f.b ->> 'name', f.b ->> 'title', case f.b ->> 'app' when 'projects' then 'workbench' else f.b ->> 'app' end)), '[^a-z0-9]+', ' ', 'g') as named,
        ' ' || regexp_replace(lower(f.b ->> 'words'), '[^a-z0-9]+', ' ', 'g') as words, ' ' || regexp_replace(lower(f.b ->> 'description'), '[^a-z0-9]+', ' ', 'g') as says from ai_findable() f
    ), hits as materialized (
      select t.b ->> 'name' as name, w.n, w.k, w.look, x.fits from things t cross join ai_find_words(q) w cross join lateral (select case
          when starts_with(w.look, ' ') then case when strpos(t.named, w.look) > 0 then case when strpos(t.words, w.look) > 0 then 2.5 else 2 end when strpos(t.words, w.look) > 0 then 1.6 when strpos(t.says, w.look) > 0 then 1 end
          else case when t.named ~ w.look then case when t.words ~ w.look then 2.5 else 2 end when t.words ~ w.look then 1.6 when t.says ~ w.look then 1 end end as fits) x
    ), rare as (select look, ln(1 + count(*)::float8 / greatest(count(fits), 1)) as r from hits group by look
    ), scored as (select name, sum(s) as s from (select h.name, h.n, max(h.k * h.fits * r.r) as s from hits h join rare r using (look) where h.fits is not null group by 1, 2) x group by 1
    ), theirs as (select t.b, t.above, s.s from things t join scored s on s.name = t.b ->> 'name'
      where (v_app = '' or t.b ->> 'app' = v_app) and case when (t.b ->> 'tool')::boolean then ai_tool_may(t.b) else ai_may(t.b) end)
    select coalesce((select jsonb_agg(b order by s desc, b ->> 'name') from (select * from theirs where not above order by s desc, b ->> 'name' limit 10) x), '[]'),
      count(*) filter (where not above), count(*) filter (where above) into v_rows, v_all, v_higher from theirs;
  end if;
  if v_higher > 0 then
    v_note := v_higher || ' more' || case when q <> '' then ' with such words' else '' end || case when v_higher = 1 then ' needs' else ' need' end || ' a higher level than this connection''s "' || ai_level_name(v_level) || '". The person can change it on one.solar, under My account → Your AI, up to the team''s limit.';
  end if;

  if v_rows = '[]' then
    return jsonb_strip_nulls(jsonb_build_object('abilities', '[]'::jsonb, 'says', 'Nothing like that' || case when v_app <> '' then ' in "' || left(v_said, 40) || '"' else '' end || '. Try other words, or an app: '
      || coalesce((select string_agg(distinct x.b ->> 'app', ', ') from ai_findable() x where not x.above and x.b ->> 'app' <> ''), 'none') || '. If it isn''t there either, it can only be done on the website.', 'higher', v_note));
  end if;
  if q = '' then   -- everything there is, or everything in an app: names only
    return jsonb_strip_nulls(jsonb_build_object('apps', (select jsonb_object_agg(x.app, x.names) from (select coalesce(nullif(b ->> 'app', ''), 'one.solar') as app, string_agg(b ->> 'name', ', ' order by b ->> 'name') as names
      from jsonb_array_elements(v_rows) b group by 1) x), 'says', 'Ask again with q for what they do and take: some words, or a name.', 'higher', v_note));
  end if;
  return jsonb_strip_nulls(jsonb_build_object(
    'abilities', (select jsonb_agg(jsonb_build_object('name', b ->> 'name', 'use', case when (b ->> 'tool')::boolean then 'a tool of its own' when b ->> 'kind' = 'read' then 'look_up' when b ->> 'kind' = 'do' then 'do' else 'do (prepare)' end,
        'what', b ->> 'description') || case when coalesce(b -> 'takes' -> 'props', '{}') = '{}' then '{}' else jsonb_build_object('fields', ai_takes(b -> 'takes')) end order by n)
      from jsonb_array_elements(v_rows) with ordinality x(b, n) where n <= 2),
    'others', (select jsonb_agg((b ->> 'name') || ' (' || case when (b ->> 'tool')::boolean then 'tool' when b ->> 'kind' = 'read' then 'look_up' else 'do' end || '): ' || (b ->> 'title') order by n)
      from jsonb_array_elements(v_rows) with ordinality x(b, n) where n > 2),
    'says', case when v_all > 2 then 'What another one takes: ask with its name as q.' || case when v_all > 10 then ' ' || (v_all - 10) || ' more fit less well.' else '' end end,
    'higher', v_note));
end;
$$;

-- ---- 3. "search" and "team_files_find" ----------------------------------------------------------------------------------------------

/** The typed words, for a second look: their beginnings, without fillers and without what a thing is called ("the order for welding gloves" → "weld glov"). Null when that is nothing new. */
create or replace function public.ai_loose(p text)
returns text language sql immutable security definer set search_path = public, pg_temp
as $$
  select nullif(string_agg(s, ' ' order by o), lower(btrim(coalesce(p, '')))) from (
    select case when w ~ '^[a-z]{5,}$' and length(rtrim(os_stem(w), 'y')) >= 4 then rtrim(os_stem(w), 'y') else w end as s, min(o) as o
    from regexp_split_to_table(lower(left(coalesce(p, ''), 300)), '[^[:alnum:].]+') with ordinality x(w, o)
    where length(w) > 1 and not ai_filler(w) and w !~ '^(orders?|requests?|tasks?|items?|parts?|events?|files?|documents?|docs?|folders?|sharepoint|spreadsheets?|excel|presentations?|powerpoint|slides?|photos?|pictures?|spaces?|sponsors?|person|people|find|search|called|named)$'
    group by 1) y
$$;

-- ---- The words and the count of the pages ----------------------------------------------------------------------------------------

/**
 * "6 requests to buy, 1 already sent": the approved requests, as toBuy() in shared/open-requests.js counts them. Sent is what their line in Finances
 * says: at "Request sent" or a step after it that isn't bought yet. Who may not see Finances, or whose AI may not, gets all of them as to buy.
 */
create or replace function public.ai_to_buy()
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  with steps as (select x ->> 'key' as key, o from app_settings s, jsonb_array_elements(case when jsonb_typeof(s.value -> 'steps') = 'array' then s.value -> 'steps' else '[]' end) with ordinality y(x, o)
      where s.key = 'ledger' and (x ->> 'key' in ('sent', 'dept_approved') or (x ->> 'counts' = 'pipeline' and x ->> 'key' <> 'to_submit'))),
    after as (select key from steps where o >= coalesce((select min(o) from steps where key = 'sent'), 0) union select unnest('{sent,dept_approved}'::text[])),
    n as (select count(*) filter (where not x.sent) as buy, count(*) filter (where x.sent) as sent from (
      select ai_fin() and exists (select 1 from finance_purchases f where f.request_id = r.id and f.dept_status in (select key from after)) as sent from requests r where r.status = 'Approved') x)
  select jsonb_build_object('buy', buy, 'says', concat_ws(', ', case when buy > 0 then buy || case when buy = 1 then ' request to buy' else ' requests to buy' end end, case when sent > 0 then sent || case when buy > 0 then ' already sent' when sent = 1 then ' request already sent' else ' requests already sent' end end)) from n;
$$;

do $patch$
declare p record; v text;
begin
  for p in select * from (values
    ('public.ai_read(text,jsonb)', $x$    -- each kind looks at 20 at most, so with that many there may be more
    return $x$,
     $x$    if v is null and not a ? 'again' then
      if ai_loose(a ->> 'q') is not null then
        v := ai_read('search', a || jsonb_build_object('q', ai_loose(a ->> 'q'), 'again', true));
        if jsonb_array_length(v -> 'results') > 0 then return v || jsonb_build_object('looked_for', ai_loose(a ->> 'q')); end if;
        v := null;
      end if;
      if a ->> 'app' is null and not v_off ? 'files' and exists (select 1 from sharepoint_files f where not f.is_folder and f.last_change not in ('deleted', 'gone') and ai_has(f.folder_path || '/' || f.name, ai_words(coalesce(ai_loose(a ->> 'q'), a ->> 'q')))) then
        return '{"results": [], "total": 0, "says": "No record has these words, but files of the team do: team_files_find."}';
      end if;
    end if;
    -- each kind looks at 20 at most, so with that many there may be more
    return $x$),
    ('public.ai_read(text,jsonb)', $x$    return ai_list('files', (select jsonb_agg(r) from ($x$,
     $x$    -- nothing with these words in its name: with the folders, and the words' beginnings
    if not exists (select 1 from sharepoint_files f where not f.is_folder and f.last_change not in ('deleted', 'gone') and ai_has(f.name, w)) then
      w := ai_words(coalesce(ai_loose(a ->> 'q'), a ->> 'q'));
      return ai_list('files', (select jsonb_agg(r) from (
        select f.name, f.folder_path as folder, f.link, os_day(f.modified_at) as changed, count(*) over () as "of" from sharepoint_files f
        where not f.is_folder and f.last_change not in ('deleted', 'gone') and ai_has(f.folder_path || '/' || f.name, w)
        order by (select count(*) from unnest(w) x where strpos(lower(f.name), x) > 0) desc, f.modified_at desc nulls last, f.library, f.item_id limit 50 + ai_skip(a)) r), a)
        || jsonb_build_object('looked_for', array_to_string(w, ' ') || ', also in the names of folders');
    end if;
    return ai_list('files', (select jsonb_agg(r) from ($x$),
    -- 4. two lists that had more and didn't say how to go on: a board goes on in every column at once ("next")
    ('public.ai_end(bigint,boolean,jsonb)', $x$  return jsonb_build_object('data', v, 'note',$x$, $x$  if p ? 'next' and not v_cut then v_next := (p ->> 'next')::int; end if;
  return jsonb_build_object('data', v, 'note',$x$),
    ('public.aix_workbench_board(jsonb)', $x$; v_most int :=$x$, $x$; v_out jsonb; v_most int :=$x$),
    ('public.aix_workbench_board(jsonb)', $x$return jsonb_build_object('space',$x$, $x$v_out := jsonb_build_object('space',$x$),
    ('public.aix_workbench_board(jsonb)', $x$'Only the last 14 days are listed');$x$, $x$'Only the last 14 days are listed');
  return v_out || case when jsonb_path_exists(v_out, '$.columns[*] ? (@.more == true)') then jsonb_build_object('_page', jsonb_build_object('next', ai_skip(a) + v_most)) else '{}' end;$x$),
    ('public.aix_sponsors_open(jsonb)', $x$    || jsonb_build_object('version', ai_version(to_jsonb(c)),$x$, $x$    || case when (select count(*) from sponsor_activity y where y.card_id = c.id) > ai_skip(a) + least(coalesce((a ->> 'limit')::int, 15), 50)
      then jsonb_build_object('more', true, '_page', jsonb_build_object('list', 'history', 'skip', ai_skip(a), 'in', null)) else '{}' end
    || jsonb_build_object('version', ai_version(to_jsonb(c)),$x$),
    -- the Treasurer's line in "inbox_waiting" (my_inbox itself stays: the pages put these words in themselves), and the button's word in a reminder
    ('public.aix_inbox_waiting(jsonb)', $x$'what', x ->> 'title', 'note', os_plain_text(x ->> 'note'),$x$,
     $x$'what', case when bought is not null then bought ->> 'says' else regexp_replace(x ->> 'title', '^(\d+ orders?) awaiting delivery$', '\1 on the way') end, 'note', regexp_replace(os_plain_text(x ->> 'note'), 'Awaiting delivery$', 'On the way'),$x$),
    ('public.aix_inbox_waiting(jsonb)', $x$'how_many', x -> 'count',$x$, $x$'how_many', case when bought is not null then nullif(bought -> 'buy', '0') else x -> 'count' end,$x$),
    ('public.aix_inbox_waiting(jsonb)', $x$ as late from l) z) q$x$, $x$ as late,
      case when kind = 'queue' and x ->> 'href' = 'orders/#/treasurer' and x ->> 'note' !~ 'Awaiting delivery$' then ai_to_buy() end as bought from l) z) q$x$),
    ('public.ev_ask_again(uuid)', $x$Maybe or Can''t make it.'$x$, $x$Maybe or Can''t.'$x$),
    -- shorter in every chat, and a file is found by its folder now
    ('public.ai_catalog()', $x$Files in the team's SharePoint by name, with links. Not what is in them.$x$, $x$SharePoint files by name or folder, with links. Not what is in them.$x$),
    ('public.ai_catalog()', $x$Look here before saying it can't be done. Gives names and fields for look_up and do.$x$, $x$Look here before saying it can't be done. Names and fields for look_up and do.$x$),
    ('public.ai_catalog()', $x$ Not the wiring: see abilities.$x$, $x$ For wiring see abilities.$x$),
    -- 5. three lists where rows of the same moment could change places between two pages
    ('public.aix_evals_to_do(jsonb)', $x$order by i.ce_status = 'shared', i.submitted_at)$x$, $x$order by i.ce_status = 'shared', i.submitted_at, i.self_id, i.type_id)$x$),
    ('public.aix_alumni_find(jsonb)', $x$order by d.grad_year desc nulls last, d.full_name)$x$, $x$order by d.grad_year desc nulls last, d.full_name, d.user_id)$x$),
    ('public.aix_alumni_messages(jsonb)', $x$(order by created_at desc)$x$, $x$(order by created_at desc, id)$x$)) x(fn, was, becomes)
  loop
    v := replace(pg_get_functiondef(p.fn::regprocedure), E'\r', '');
    p.was := replace(p.was, E'\r', '');
    if (length(v) - length(replace(v, p.was, ''))) / length(p.was) <> 1 then raise exception '%: this isn''t there once: %', p.fn, p.was; end if;
    execute replace(v, p.was, replace(p.becomes, E'\r', ''));
  end loop;
end $patch$;

revoke execute on function public.ai_filler(text), public.ai_word_like(text), public.ai_other_words(), public.ai_tool_words() from public, anon, authenticated;
revoke execute on function public.ai_find_words(text), public.ai_tool_may(jsonb), public.ai_findable(), public.ai_loose(text), public.ai_to_buy() from public, anon;
grant execute on function public.ai_find_words(text), public.ai_tool_may(jsonb), public.ai_findable(), public.ai_loose(text), public.ai_to_buy() to authenticated;

select public.migration_done(184, '184_ai_finds.sql');
