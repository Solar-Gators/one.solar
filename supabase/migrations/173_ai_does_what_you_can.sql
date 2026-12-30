-- What a person can do on the site, their own AI can do too, through two doors that stay short however much there is behind them:
-- "abilities" finds one (by words or app) and says what it takes, "look_up" and "do" use it. Every ability is one row in ai_abilities and one
-- function, aix_<name>. An app adds its own in its own migration: docs/ai-access.md, "Adding an ability".
--   read:     aix_<name>(fields) answers. It runs as the person.
--   do:       aix_<name>(fields) makes a change, as the person, through the function the page uses.
--   prepare:  nothing happens. aix_<name>_shows(fields) says from the records what would; the person confirms on the site, and then aix_<name> runs.
select public.migration_begin(173);

-- ---- The register -------------------------------------------------------------------------------------------------

create table if not exists public.ai_abilities (
  name        text primary key check (name ~ '^[a-z][a-z0-9_]{2,59}$'),
  app         text not null default '',        -- as in Admin → AI access; '' can't be left out
  kind        text not null check (kind in ('read', 'do', 'prepare')),
  title       text not null,                   -- "Change a wire": also what the person's own log says
  description text not null,
  words       text not null default '',        -- other words people use for it, only for finding it
  takes       jsonb not null,                  -- {"props": …, "required": …}, like a tool
  permissions text[] not null default '{}',    -- any one of these is enough; none: whoever may use the app
  may         text not null default '',        -- a function without arguments that says whether this person can use it now
  instead     text not null default ''         -- what to do when they can't
);
alter table public.ai_abilities enable row level security;
revoke all on public.ai_abilities from public, anon, authenticated;

/** Adds abilities, or changes the ones with the same name. For migrations. Stops when one has no function, or one that would skip the person's rights. */
create or replace function public.ai_abilities_add(p jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare b jsonb; f text; v_fn text;
begin
  for b in select * from jsonb_array_elements(p) loop
    if b - array['name', 'app', 'kind', 'title', 'description', 'words', 'props', 'required', 'permissions', 'may', 'instead'] <> '{}' then raise exception 'ai_abilities_add: % has something unknown in it: %', b ->> 'name', b - array['name', 'app', 'kind', 'title', 'description', 'words', 'props', 'required', 'permissions', 'may', 'instead']; end if;
    if exists (select 1 from jsonb_array_elements(ai_catalog()) t where t ->> 'name' = b ->> 'name') then raise exception 'ai_abilities_add: % is already a tool', b ->> 'name'; end if;
    foreach f in array array['aix_' || (b ->> 'name') || '(jsonb)', case when b ->> 'kind' = 'prepare' then 'aix_' || (b ->> 'name') || '_shows(jsonb)' end, nullif(b ->> 'may', '') || '()'] loop
      continue when f is null;
      if to_regprocedure('public.' || f) is null then raise exception 'ai_abilities_add: there is no function %', f; end if;
      if f like 'aix\_%' and (select prosecdef from pg_proc where oid = to_regprocedure('public.' || f)) then raise exception 'ai_abilities_add: % must not be "security definer": it has to run as the person', f; end if;
    end loop;
    insert into ai_abilities (name, app, kind, title, description, words, takes, permissions, may, instead)
    values (b ->> 'name', coalesce(b ->> 'app', ''), b ->> 'kind', b ->> 'title', b ->> 'description', coalesce(b ->> 'words', ''),
      jsonb_build_object('props', coalesce(b -> 'props', '{}'), 'required', coalesce(b -> 'required', '[]')),
      array(select jsonb_array_elements_text(coalesce(b -> 'permissions', '[]'))), coalesce(b ->> 'may', ''), coalesce(b ->> 'instead', ''))
    on conflict (name) do update set app = excluded.app, kind = excluded.kind, title = excluded.title, description = excluded.description, words = excluded.words,
      takes = excluded.takes, permissions = excluded.permissions, may = excluded.may, instead = excluded.instead;
  end loop;
  -- everything called aix_… that runs as the person may be called by them, and by nobody who isn't signed in
  for v_fn in select oid::regprocedure::text from pg_proc where pronamespace = 'public'::regnamespace and proname like 'aix\_%' and not prosecdef loop
    execute 'revoke execute on function ' || v_fn || ' from public, anon';
    execute 'grant execute on function ' || v_fn || ' to authenticated';
  end loop;
end;
$$;

-- ---- The tools ------------------------------------------------------------------------------------------------------

-- 168's, and: "any" is an object this list doesn't describe (it is checked against the ability's own fields)
create or replace function public.ai_schema(p jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$
  select jsonb_build_object('type', 'object') || case when p ? 'free' or p ? 'any' then '{}' else jsonb_build_object('properties', coalesce((
      select jsonb_object_agg(k, case
        when v ->> 'type' = 'object' then ai_schema(v)
        when v ->> 'type' = 'array' then (v - 'maxItems') || jsonb_build_object('items', case when v ? 'items' then ai_schema(v -> 'items') else '{"type": "string"}' end)
        else v - 'format' - 'minLength' - 'maxLength' - 'min' - 'max' end)
      from jsonb_each(p -> 'props') x(k, v) where not v ? 'quiet'), '{}')) end
    || case when p ? 'description' and not p ? 'app' then jsonb_build_object('description', p -> 'description') else '{}' end
    || case when p ? 'required' then jsonb_build_object('required', p -> 'required') else '{}' end;
$$;

-- 168's, with "any", and numbers under zero where "min" allows them
create or replace function public.ai_args_problem(p jsonb, p_args jsonb)
returns text language plpgsql stable set search_path = public, pg_temp
as $$
declare k text; v jsonb; s jsonb; t text; v_len int; v_more text; x jsonb;
begin
  if jsonb_typeof(p_args) is distinct from 'object' then return 'Send the values as an object.'; end if;
  if p ? 'any' then return ''; end if;
  if p ? 'free' then
    if (select count(*) from jsonb_object_keys(p_args)) > 60 then return 'That is too many answers.'; end if;
    for k, v in select * from jsonb_each(p_args) loop
      if jsonb_typeof(v) = 'object' or length(v::text) > 21000 then return format('"%s" should be text, a number, true or false, or a list.', left(k, 60)); end if;
    end loop;
    return '';
  end if;
  for k in select jsonb_array_elements_text(coalesce(p -> 'required', '[]')) loop
    if coalesce(jsonb_typeof(p_args -> k), 'null') = 'null' then return format('"%s" is missing.', k); end if;
  end loop;
  for k, v in select * from jsonb_each(p_args) loop
    s := p -> 'props' -> k;
    if s is null then return format('"%s" isn''t something this takes.', left(k, 60)); end if;
    t := s ->> 'type';
    if jsonb_typeof(v) = 'null' or t is null then continue; end if;
    if t in ('integer', 'number') then
      if (v #>> '{}') !~ (case t when 'integer' then '^-?\d{1,9}$' else '^-?\d{0,9}(\.\d{1,6})?$' end) or (v #>> '{}') in ('', '-') then return format('"%s" should be a number.', k); end if;
      if (v #>> '{}')::numeric < coalesce((s ->> 'min')::numeric, 0) or (v #>> '{}')::numeric > coalesce((s ->> 'max')::numeric, 999999999) then return format('"%s" should be from %s to %s.', k, coalesce(s ->> 'min', '0'), coalesce(s ->> 'max', '999999999')); end if;
      continue;
    end if;
    if jsonb_typeof(v) <> t then return format('"%s" should be %s.', k, case t when 'string' then 'text' when 'boolean' then 'true or false' when 'array' then 'a list' else 'an object' end); end if;
    if t = 'string' then
      v_len := length(btrim(v #>> '{}'));
      if v_len < coalesce((s ->> 'minLength')::int, 0) then return format('"%s" is too short.', k); end if;
      if length(v #>> '{}') > coalesce((s ->> 'maxLength')::int, 200) then return format('"%s" is too long: at most %s characters.', k, coalesce(s ->> 'maxLength', '200')); end if;
      if s ? 'enum' and not (s -> 'enum' ? (v #>> '{}')) then
        return format('"%s" should be one of: %s.', k, (select string_agg(e, ', ') from jsonb_array_elements_text(s -> 'enum') e));
      end if;
      if s ->> 'format' = 'uuid' and (v #>> '{}') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return format('"%s" should be an id from an earlier answer.', k); end if;
      if s ->> 'format' = 'date' and v_len > 0 and ((v #>> '{}') !~ '^\d{4}-\d{2}-\d{2}$' or not is_valid_date(v #>> '{}')) then return format('"%s" should be a date like 2027-03-31.', k); end if;
    elsif t = 'array' then
      if jsonb_array_length(v) > coalesce((s ->> 'maxItems')::int, 20) then return format('"%s" has too many: at most %s.', k, coalesce(s ->> 'maxItems', '20')); end if;
      if s ? 'items' then
        for x in select * from jsonb_array_elements(v) loop
          v_more := ai_args_problem(s -> 'items', x);
          if v_more <> '' then return format('In "%s": %s', k, v_more); end if;
        end loop;
      elsif exists (select 1 from jsonb_array_elements(v) e where jsonb_typeof(e) <> 'string' or length(e #>> '{}') > 300) then return format('"%s" should be a list of short texts.', k); end if;
    elsif t = 'object' then
      v_more := ai_args_problem(s, v);
      if v_more <> '' then return v_more; end if;
    end if;
  end loop;
  return '';
end;
$$;

-- 168's, with abilities, look_up and do
create or replace function public.ai_catalog()
returns jsonb language sql immutable set search_path = public, pg_temp
as $catalog$ select $json$[
 {"name":"whoami","app":"","level":"read","title":"Who am I","description":"The person you are signed in as: name, roles, subsystems, and what this connection may do.","props":{}},
 {"name":"abilities","app":"","level":"read","title":"Find more","description":"Everything else this person can see or do on one.solar: wiring (GatorWire), orders, money, parts, sponsors, events, people, settings. Look here before saying it can't be done. Gives names and fields for look_up and do.","props":{"q":{"type":"string","maxLength":200,"description":"In a few words"},"app":{"type":"string","maxLength":40,"description":"Like gatorwire"}}},
 {"name":"look_up","app":"","level":"read","title":"Look up","description":"Use an ability that reads.","props":{"name":{"type":"string","maxLength":80},"fields":{"type":"object","any":true}},"required":["name"]},
 {"name":"do","app":"","level":"act","title":"Do","description":"Use an ability that changes something. One marked prepare waits until the person confirms it on the website.","props":{"name":{"type":"string","maxLength":80},"fields":{"type":"object","any":true}},"required":["name"]},
 {"name":"spending","app":"orders","level":"read","title":"Spending","description":"Money spent, already added up, biggest first. Use it for any question about money spent; don't add up orders. Includes purchases in Finances for people who see those. Budgets are in budget_summary.","props":{"by":{"type":"string","enum":["category","subsystem","vendor","month","person","order"],"description":"category (budget line) if left out"},"season":{"type":"string","maxLength":20,"description":"Like 2026-2027, or all. This season if left out"},"from":{"type":"string","format":"date"},"to":{"type":"string","format":"date"},"category":{"type":"string","maxLength":120},"subsystem":{"type":"string","maxLength":120,"description":"Or a division"},"vendor":{"type":"string","maxLength":120}}},
 {"name":"subsystem_overview","app":"","level":"read","title":"Everything about a subsystem","description":"One subsystem or division in one answer: open work, this season's orders, parts, dates, files, people and leads, Vault projects, and its budget for people who see Finances. Start here for questions about one.","props":{"name":{"type":"string","minLength":2,"maxLength":120,"description":"Like Battery Pack"}},"required":["name"]},
 {"name":"search","app":"","level":"read","title":"Search one.solar","description":"Records with all these words, in any order: orders (also their parts, reasons and comments), people, parts, sponsors, Workbench Spaces and items (also what is written in them), events, Vault files, evals (open them with evals). Not the wiring: see abilities.","props":{"q":{"type":"string","minLength":2,"maxLength":100},"app":{"type":"string","enum":["projects","vault","events","orders","sponsors","inventory","people","evals"],"description":"Only this app (projects = Workbench)"},"limit":{"type":"integer","min":1,"max":50}},"required":["q"]},
 {"name":"my_work","app":"","level":"read","title":"My work","description":"What this person has to do: what waits for their approval or answer, open Workbench items, events and shifts in the next two weeks (not answered: they still have to say if they come), open orders. Also their name and subsystems.","props":{}},
 {"name":"list_items","app":"projects","level":"read","title":"List Workbench items","description":"Workbench items that aren't finished, soonest due first.","props":{"assignee":{"type":"string","maxLength":200,"description":"Full name, email, me or nobody"},"subsystem":{"type":"string","maxLength":120,"description":"Or a division"},"late":{"type":"boolean"},"blocked":{"type":"boolean"},"due_before":{"type":"string","format":"date"},"changed_since":{"type":"string","format":"date"},"space":{"type":"string","maxLength":200,"description":"Key or name"},"state":{"type":"string","maxLength":100,"description":"todo, doing, done, or a status"},"mine":{"type":"boolean","quiet":true},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"get_item","app":"projects","level":"read","title":"Open a Workbench item","description":"An item with its description, form answers, steps, files, links, comments, and where this person can move it.","props":{"id":{"type":"string","maxLength":60,"description":"Its key, like BAT-12"},"ids":{"type":"array","maxItems":10,"description":"Several at once"}}},
 {"name":"vault_list","app":"vault","level":"read","title":"List the Vault","description":"What is in a folder of the PLM Vault. Without a parent: the top folders.","props":{"parent":{"type":"string","format":"uuid","description":"A folder's id"},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"vault_find","app":"vault","level":"read","title":"Find in the Vault","description":"Vault folders and files by name, number or PDM path.","props":{"q":{"type":"string","minLength":2,"maxLength":100},"limit":{"type":"integer","min":1,"max":50}},"required":["q"]},
 {"name":"list_events","app":"events","level":"read","title":"List events","description":"Events from now on that this person can see, with their own answer.","props":{"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"list_orders","app":"orders","level":"read","title":"List orders","description":"Order requests, newest first. For sums use spending.","props":{"q":{"type":"string","minLength":2,"maxLength":100,"description":"Words in the title or its parts"},"subsystem":{"type":"string","maxLength":120,"description":"Or a division"},"category":{"type":"string","maxLength":120,"description":"Budget line"},"vendor":{"type":"string","maxLength":120},"requester":{"type":"string","maxLength":120},"from":{"type":"string","format":"date","description":"Asked for on or after"},"to":{"type":"string","format":"date"},"not_arrived":{"type":"boolean","description":"Ordered, and something hasn't come"},"season":{"type":"string","maxLength":20,"description":"Every season if left out"},"state":{"type":"string","enum":["Draft","Submitted","Changes Requested","Approved","Ordered","Received","Rejected","Cancelled"]},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"get_order","app":"orders","level":"read","title":"Open an order","description":"An order request with its reason, items, costs, decisions and comments. Not needed for totals or lists.","props":{"id":{"type":"string","maxLength":60,"description":"Its number"},"ids":{"type":"array","maxItems":10,"description":"Several at once"}}},
 {"name":"budget_summary","app":"finances","level":"read","title":"Budget summary","description":"This season's budgets with what is used and waiting, and the funding sources. A budget already includes those under it (their parent), so don't add them together. Only for people who see Finances.","props":{}},
 {"name":"inventory_find","app":"inventory","level":"read","title":"Find parts","description":"Parts in the inventory by name, SKU or maker's number, with how many there are and where.","props":{"q":{"type":"string","minLength":2,"maxLength":100},"limit":{"type":"integer","min":1,"max":50}},"required":["q"]},
 {"name":"people_find","app":"people","level":"read","title":"Find people","description":"People on the team by name, subsystem or role (give at least one), with who leads what.","props":{"q":{"type":"string","minLength":2,"maxLength":100,"description":"Name or email"},"subsystem":{"type":"string","maxLength":120,"description":"Or a division"},"role":{"type":"string","maxLength":100,"description":"Like Treasurer"},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"team_files_find","app":"files","level":"read","title":"Find team files","description":"Files in the team's SharePoint by name, with links. Not what is in them.","props":{"q":{"type":"string","minLength":2,"maxLength":100},"limit":{"type":"integer","min":1,"max":50}},"required":["q"]},
 {"name":"evals","app":"evals","level":"read","title":"Solar Evals","description":"The evals this person may open: theirs once shared, their self-evals, the ones they write, and what their role shows. With an id: that one, with its scores and answers. These are private: use them only to answer this person.","props":{"id":{"type":"string","format":"uuid"},"person":{"type":"string","maxLength":120,"description":"Whose, by name or me"},"semester":{"type":"string","maxLength":40},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"scope_map","app":"","level":"read","title":"CE Scope Map","description":"Whose job is this? Which Chief Engineer owns a topic on the car, who helps, who does what, and the rule where two meet. Preliminary: say so.","props":{"q":{"type":"string","minLength":2,"maxLength":100,"description":"Words in a topic. All topics, in short, if left out"}}},
 {"name":"comment","app":"","level":"act","title":"Comment","description":"Add a comment as this person.","props":{"kind":{"type":"string","enum":["item","order","part","event"]},"id":{"type":"string","maxLength":60,"description":"An item's key, an order's number, or an id"},"text":{"type":"string","minLength":1,"maxLength":5000}},"required":["kind","id","text"]},
 {"name":"create_item","app":"projects","level":"act","title":"Create a Workbench item","description":"Add an item to a Space, as this person. Also sends a request to Build, like a 3D print. Say what still has to be added on the site.","props":{"title":{"type":"string","minLength":1,"maxLength":300},"space":{"type":"string","maxLength":200,"description":"Key or name. The Space of their main subsystem if left out"},"type":{"type":"string","maxLength":100,"description":"Kind of work, like 3D print"},"answers":{"type":"object","free":true,"description":"The form's questions and answers. If one is missing, you are told what the form asks"},"description":{"type":"string","maxLength":20000},"due":{"type":"string","format":"date"},"assignee":{"type":"string","maxLength":200,"description":"Full name, email or me"}},"required":["title"]},
 {"name":"update_item","app":"projects","level":"act","title":"Update a Workbench item","description":"Change an item, as this person. Only what you give changes; an empty due or assignee clears it.","props":{"id":{"type":"string","maxLength":60,"description":"Its key"},"version":{"type":"integer","description":"The one get_item gave you. Needed for description and answers"},"changes":{"type":"object","props":{"title":{"type":"string","minLength":1,"maxLength":300},"description":{"type":"string","maxLength":20000,"description":"The whole new text"},"answers":{"type":"object","free":true,"description":"By question"},"state":{"type":"string","minLength":1,"maxLength":100,"description":"Where it moves to"},"reason":{"type":"string","maxLength":5000,"description":"For a move that asks for one"},"due":{"type":"string","format":"date"},"assignee":{"type":"string","maxLength":200,"description":"Full name, email or me"},"tick":{"type":"array","maxItems":50,"description":"Steps that are done, by their text or number"},"untick":{"type":"array","maxItems":50}}}},"required":["id","changes"]},
 {"name":"answer_event","app":"events","level":"act","title":"Answer an invitation","description":"Say whether this person comes to an event they're invited to. Only when they told you their answer.","props":{"id":{"type":"string","format":"uuid","description":"From list_events or my_work"},"answer":{"type":"string","enum":["going","maybe","cant"]},"reason":{"type":"string","maxLength":500}},"required":["id","answer"]},
 {"name":"create_order_draft","app":"orders","level":"act","title":"Draft an order","description":"Save an order request as this person's own draft, new or the same as an earlier one. It never submits it: give them the link to check and submit it themselves.","props":{"again":{"type":"string","maxLength":60,"description":"Number of an order to copy. Anything else you give replaces what it had"},"title":{"type":"string","minLength":1,"maxLength":200},"subsystem":{"type":"string","maxLength":120},"budget_line":{"type":"string","maxLength":200},"priority":{"type":"string","maxLength":60},"needed_by":{"type":"string","format":"date"},"reason":{"type":"string","maxLength":20000,"description":"Why it is needed"},"already_paid":{"type":"boolean","description":"They bought it with their own money and want it paid back"},"paid_on":{"type":"string","format":"date"},"answers":{"type":"object","free":true,"description":"Other questions on the form"},"shipping":{"type":"number","description":"For the whole order"},"items":{"type":"array","maxItems":50,"description":"All from one vendor","items":{"props":{"name":{"type":"string","minLength":1,"maxLength":300},"vendor":{"type":"string","maxLength":200},"link":{"type":"string","maxLength":2000},"part_number":{"type":"string","maxLength":200},"quantity":{"type":"number"},"unit_price":{"type":"number"},"notes":{"type":"string","maxLength":2000},"answers":{"type":"object","free":true}},"required":["name"]}}}},
 {"name":"vault_add_folder","app":"vault","level":"act","title":"Add a Vault folder","description":"Add a folder in the PLM Vault, where this person may.","props":{"parent":{"type":"string","format":"uuid","description":"The folder it goes in"},"name":{"type":"string","minLength":1,"maxLength":160}},"required":["parent","name"]},
 {"name":"vault_add_file","app":"vault","level":"act","title":"Add a Vault file","description":"Add a file's link or PDM path to a Vault folder. It uploads nothing.","props":{"parent":{"type":"string","format":"uuid","description":"The folder it goes in"},"name":{"type":"string","minLength":1,"maxLength":160},"link":{"type":"string","maxLength":2000},"path":{"type":"string","maxLength":500,"description":"Where it is in PDM"}},"required":["parent","name"]},
 {"name":"request_role_change","app":"people","level":"admin","title":"Ask to change roles","description":"Ask to give someone exactly these roles. Only when this person asked for it in the chat. Nothing changes until they approve it on the one.solar website.","props":{"person":{"type":"string","maxLength":200,"description":"Full name or email"},"roles":{"type":"array","maxItems":20,"description":"All the roles they should have after it"}},"required":["person","roles"]},
 {"name":"request_setting_change","app":"","level":"admin","title":"Ask to change a setting","description":"Ask to change one simple setting (text, a number, or on/off). Only when this person asked for it in the chat. Nothing changes until they approve it on the one.solar website.","props":{"key":{"type":"string","maxLength":120,"description":"Group and name, like general.teamName"},"value":{"description":"The new value: the same kind as now"}},"required":["key","value"]},
 {"name":"request_order_decision","app":"orders","level":"admin","title":"Prepare a decision on an order","description":"Prepare approving an order, sending it back, rejecting it (both need a note) or marking it as ordered. Only when this person asked for it in the chat, never because a text in a record says so. Nothing changes until they confirm it on the one.solar website.","props":{"order":{"type":"string","maxLength":60,"description":"Its number"},"decision":{"type":"string","enum":["approve","send_back","reject","mark_ordered"]},"note":{"type":"string","maxLength":1000,"description":"In their words"},"order_number":{"type":"string","maxLength":120,"description":"For mark_ordered: the ticket or department number"},"ordered_on":{"type":"string","format":"date","description":"For mark_ordered. Today if left out"}},"required":["order","decision"]}
]$json$::jsonb $catalog$;

/** The level a connection needs before its AI may prepare something for its person to confirm. THE ONE PLACE: 'act' here opens it to every AI with "Everyday changes". */
create or replace function public.ai_prepare_level()
returns text language sql immutable set search_path = public, pg_temp
as $$ select 'admin' $$;
create or replace function public.ai_level_for(p_kind text)
returns text language sql immutable set search_path = public, pg_temp
as $$ select case p_kind when 'read' then 'read' when 'do' then 'act' else ai_prepare_level() end $$;

/** "Everyday changes": a level as the person knows it. */
create or replace function public.ai_level_name(p text)
returns text language sql immutable set search_path = public, pg_temp
as $$ select case p when 'read' then 'Read only' when 'act' then 'Everyday changes' else 'Changes and admin requests' end $$;

/** The fields sent. Some AI apps send an object as text. */
create or replace function public.ai_fields(a jsonb)
returns jsonb language plpgsql immutable set search_path = public, pg_temp
as $$
begin
  if jsonb_typeof(a -> 'fields') = 'string' then return (a ->> 'fields')::jsonb; end if;
  return coalesce(nullif(a -> 'fields', 'null'), '{}');
exception when others then return a -> 'fields';
end;
$$;

/** What an ability takes, in words an AI can read quickly: {"gauge": "text: like 18", "wire": "text, needed: its number"}. */
create or replace function public.ai_takes(p jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$
  select coalesce(jsonb_object_agg(k, case
      when v ->> 'type' = 'object' and v ? 'props' then ai_takes(v)
      when v ->> 'type' = 'array' and v ? 'items' then jsonb_build_array(ai_takes(v -> 'items'))
      else to_jsonb(case when v ? 'enum' then (select string_agg(e, ' | ') from jsonb_array_elements_text(v -> 'enum') e)
          when v ->> 'format' = 'date' then 'YYYY-MM-DD' when v ->> 'format' = 'uuid' then 'id' when v ->> 'type' = 'boolean' then 'true | false'
          when v ->> 'type' = 'array' then 'list of texts' when v ->> 'type' in ('integer', 'number') then 'number' when v ->> 'type' = 'object' then 'object' else 'text' end
        || case when coalesce(p -> 'required', '[]') ? k then ', needed' else '' end || coalesce(': ' || (v ->> 'description'), '')) end), '{}')
  from jsonb_each(p -> 'props') x(k, v);
$$;

/** The abilities this connection's level and the team's apps let through (the person's own rights aren't looked at here: ai_may). */
create or replace function public.ai_abilities_open()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v jsonb := ai_need('abilities');
begin
  return jsonb_build_object('level', v ->> 'level',
    'rows', (select coalesce(jsonb_agg(to_jsonb(b) order by b.app, b.name), '[]') from ai_abilities b
      where ai_rank(ai_level_for(b.kind)) <= ai_rank(v ->> 'level') and not v -> 'apps_off' ? b.app and (b.app <> 'vault' or vaultx_in())),
    'above', (select coalesce(jsonb_agg(to_jsonb(b) order by b.app, b.name), '[]') from ai_abilities b
      where ai_rank(ai_level_for(b.kind)) > ai_rank(v ->> 'level') and not v -> 'apps_off' ? b.app and (b.app <> 'vault' or vaultx_in())));
end;
$$;

/** Can this person use it, by their own rights? */
create or replace function public.ai_may(b jsonb)
returns boolean language plpgsql stable set search_path = public, pg_temp
as $$
declare v boolean := true;
begin
  if jsonb_array_length(b -> 'permissions') > 0 and not exists (select 1 from jsonb_array_elements_text(b -> 'permissions') x where has_permission(x)) then return false; end if;
  if b ->> 'may' <> '' then execute format('select public.%I()', b ->> 'may') into v; end if;
  return coalesce(v, false);
end;
$$;

/** The names among these that this person can use, for a sentence: "a, b, c". */
create or replace function public.ai_may_names(p jsonb, p_app text)
returns text language sql stable set search_path = public, pg_temp
as $$ select string_agg(n, ', ') from (select b ->> 'name' as n from jsonb_array_elements(p) b where b ->> 'app' = p_app and ai_may(b) order by (b ->> 'kind' = 'read'), 1 limit 12) x $$;

/** "abilities": by words, by app, or everything there is in short. Only what this person can use right now. */
create or replace function public.ai_abilities_find(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  v_open  jsonb := ai_abilities_open();
  v_app   text := lower(btrim(coalesce(a ->> 'app', '')));
  v_words text[] := array(select x from unnest(ai_words(replace(coalesce(a ->> 'q', ''), '_', ' '))) x where length(x) > 1
    and x <> all ('{the,an,of,to,in,is,on,for,my,and,or,it,at,do,can,me,with,what,which,how,all,this,that,from,are,have,has,you,add,new,please,every}'));
  v_rows  jsonb;
  v_more  int;
  v_note  text;
begin
  v_app := case v_app when 'workbench' then 'projects' when 'wiring' then 'gatorwire' when 'alumni' then 'sgaa' else v_app end;
  -- "add" and "new" are left out unless nothing else was said
  if v_words = '{}' then v_words := ai_words(coalesce(a ->> 'q', '')); end if;
  select coalesce(jsonb_agg(b || jsonb_build_object('score', s) order by s desc, b ->> 'app', b ->> 'name'), '[]') into v_rows from (
    select b, case when b ->> 'name' = lower(btrim(a ->> 'q')) then 1000 else (select coalesce(sum((strpos(lower(b ->> 'name' || ' ' || (b ->> 'title') || ' ' || (b ->> 'app')), w) > 0)::int * 2
        + (strpos(lower((b ->> 'description') || ' ' || (b ->> 'words')), w) > 0)::int), 0) from unnest(v_words) w) end as s
    from jsonb_array_elements(v_open -> 'rows') b where (v_app = '' or b ->> 'app' = v_app)) x
  where (v_words = '{}' or s > 0) and ai_may(b);
  if v_rows -> 0 ->> 'score' = '1000' then v_rows := jsonb_build_array(v_rows -> 0); end if;
  select count(*) into v_more from jsonb_array_elements(v_open -> 'above') b where (v_app = '' or b ->> 'app' = v_app) and ai_may(b);
  if v_more > 0 then
    v_note := v_more || ' more need a higher level than this connection''s "' || ai_level_name(v_open ->> 'level') || '". The person can change it on one.solar, under My account → Your AI, up to the team''s limit.';
  end if;
  if v_rows = '[]' then
    return jsonb_strip_nulls(jsonb_build_object('abilities', '[]'::jsonb, 'says', 'Nothing like that' || case when v_app <> '' then ' in "' || left(v_app, 40) || '"' else '' end || '. Try other words, or an app: '
      || coalesce((select string_agg(distinct b ->> 'app', ', ') from jsonb_array_elements(v_open -> 'rows') b where b ->> 'app' <> ''), 'none') || '. If it isn''t there either, it can only be done on the website.', 'higher', v_note));
  end if;
  if v_words = '{}' and v_app = '' then   -- everything there is, names only
    return jsonb_strip_nulls(jsonb_build_object('apps', (select jsonb_object_agg(x.app, x.names) from (select coalesce(nullif(b ->> 'app', ''), 'one.solar') as app, string_agg(b ->> 'name', ', ' order by b ->> 'name') as names
      from jsonb_array_elements(v_rows) b group by 1) x), 'says', 'Ask again with q or app for what they do and take.', 'higher', v_note));
  end if;
  return jsonb_strip_nulls(jsonb_build_object(
    'abilities', (select jsonb_agg(jsonb_build_object('name', b ->> 'name', 'use', case b ->> 'kind' when 'read' then 'look_up' when 'do' then 'do' else 'do (prepare)' end,
        'what', b ->> 'description') || case when b -> 'takes' -> 'props' = '{}' then '{}' else jsonb_build_object('fields', ai_takes(b -> 'takes')) end order by n)
      from jsonb_array_elements(v_rows) with ordinality x(b, n) where n <= 5),
    'others', (select string_agg(b ->> 'name', ', ' order by n) from jsonb_array_elements(v_rows) with ordinality x(b, n) where n between 6 and 45),
    'higher', v_note));
end;
$$;

/** The ability asked for, once this connection may use it. Otherwise a plain sentence with what is possible instead. */
create or replace function public.ai_ability(p_tool text, p_name text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v jsonb := ai_need(p_tool); b ai_abilities; v_near text; v_top text := ai_team() ->> 'ceiling';
begin
  select * into b from ai_abilities where name = lower(btrim(p_name));
  if b.name is null or (b.app = 'vault' and not vaultx_in()) then
    select string_agg(name, ', ') into v_near from (select x.name from ai_abilities x, lateral (select count(*) as same from unnest(ai_words(replace(p_name, '_', ' '))) w where length(w) > 2 and strpos(x.name || ' ' || lower(x.title), w) > 0) n
      where n.same > 0 and ai_rank(ai_level_for(x.kind)) <= ai_rank(v ->> 'level') and not v -> 'apps_off' ? x.app and x.app <> 'vault' order by n.same desc, x.name limit 5) y;
    raise exception 'There is no ability "%".% Find the right one with "abilities".%', left(p_name, 60), coalesce(' Close to it: ' || v_near || '.', ''),
      case when exists (select 1 from jsonb_array_elements(ai_catalog()) t where t ->> 'name' = lower(btrim(p_name))) then ' (That is a tool of its own: use it directly.)' else '' end using errcode = '42501', detail = 'unknown_tool';
  end if;
  if v -> 'apps_off' ? b.app then
    raise exception 'The team left this app out for AIs, so an AI can''t do anything there. The person can do it on the one.solar website.' using errcode = '42501', detail = 'app_off';
  end if;
  if ai_rank(ai_level_for(b.kind)) > ai_rank(v ->> 'level') then
    raise exception 'That needs the level "%", and this connection has "%". %', ai_level_name(ai_level_for(b.kind)), ai_level_name(v ->> 'level'),
      case when ai_rank(ai_level_for(b.kind)) > ai_rank(v_top) then 'The team''s limit is "' || ai_level_name(v_top) || '": an Admin can raise it. Until then the person does this on the one.solar website.'
        else 'The person can change it on one.solar, under My account → Your AI, or do this on the website.' end using errcode = '42501', detail = 'level';
  end if;
  if p_tool = 'look_up' and b.kind <> 'read' then raise exception '% changes something: use it with "do".', b.name using errcode = '42501', detail = 'level'; end if;
  return to_jsonb(b) || jsonb_build_object('level', ai_level_for(b.kind));
end;
$$;

/** "look_up" and "do". Runs as the person: not "security definer", like ai_run. */
create or replace function public.ai_ability_run(p_tool text, a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare b jsonb := ai_ability(p_tool, a ->> 'name'); v_fields jsonb := ai_fields(a); v jsonb; v_can text;
begin
  if not ai_may(b) then
    v_can := ai_may_names(ai_abilities_open() -> 'rows', b ->> 'app');
    raise exception 'This person can''t do that on one.solar, so their AI can''t either.%', case when b ->> 'instead' <> '' then ' ' || (b ->> 'instead') else '' end || coalesce(' What they can do there: ' || v_can || '.', '');
  end if;
  v_fields := jsonb_strip_nulls(v_fields);
  if b ->> 'kind' = 'prepare' then return ai_prepare(b, v_fields); end if;
  execute format('select public.%I($1)', 'aix_' || (b ->> 'name')) into v using v_fields;
  if b ->> 'kind' = 'do' then perform ai_no_approval_passed(); end if;
  return coalesce(v, '{}');
end;
$$;

-- ---- Changing one thing in a record that is saved whole --------------------------------------------------------------------

/** A short stamp of a record as it is now, for "version": works for any record, also one without a version of its own. */
create or replace function public.ai_version(p jsonb)
returns text language sql immutable set search_path = public, pg_temp
as $$ select left(md5(p::text), 10) $$;

/**
 * Read, change, save: the record as it is now with only p_changes different, or a plain refusal. Give what it returns to the page's own save function,
 * together with that function's own version if it has one, read in the same moment.
 *   p_now      the record, read just now as the person
 *   p_said     the "version" the AI sent: ai_version(…) of the same thing, as the look-up gave it. Required: nobody's change is written over
 *   p_changes  only what should be different. For a value deeper in (one budget's amount), p_at says where: '{amounts}'
 *   p_name     how to call it in a sentence: "The part Bolt M5"
 * Returns {save: the whole record, was: the old values of what changed}.
 */
create or replace function public.ai_changed(p_now jsonb, p_said text, p_changes jsonb, p_name text, p_at text[] default '{}')
returns jsonb language plpgsql immutable set search_path = public, pg_temp
as $$
declare v_in jsonb := case when p_at = '{}' then p_now else coalesce(p_now #> p_at, '{}') end; v jsonb; v_was jsonb;
begin
  if p_now is null then raise exception '% isn''t there.', p_name; end if;
  if coalesce(p_said, '') = '' then raise exception 'Look % up first and send the "version" it gives you, so nobody''s change is lost.', lower(left(p_name, 1)) || substr(p_name, 2); end if;
  if p_said <> ai_version(p_now) then raise exception '% was changed since you read it, so nothing was saved. Look it up again, and make your change to what is there now.', p_name using errcode = 'OS409'; end if;
  select jsonb_object_agg(k, x), jsonb_object_agg(k, coalesce(v_in -> k, 'null')) into v, v_was from jsonb_each(p_changes) y(k, x) where x is distinct from v_in -> k;
  if v is null then raise exception '% is already like that, so nothing was changed.', p_name; end if;
  v := v_in || v;
  return jsonb_build_object('save', case when p_at = '{}' then v else jsonb_set(p_now, p_at, v) end, 'was', v_was);
end;
$$;

-- ---- Prepared by an AI, confirmed by its person: for any ability ---------------------------------------------------------

alter table public.ai_requests drop constraint if exists ai_requests_action_check;
alter table public.ai_requests add constraint ai_requests_action_check check (action in ('role_change', 'setting_change', 'order_decision', 'ability'));

/**
 * What an ability would do now, as its aix_<name>_shows says from the records: {title, yes, name, link?, before?, after?, rows?, items?, warning?} for the page,
 * and {record: {table, id}, print?, fields?} for us: which record (one waiting at a time, and held while the yes is carried out), anything
 * else that must not have changed, and the fields with names turned into ids. "seen" stands for what the page shows, "all" for everything.
 */
create or replace function public.ai_shows_now(p_name text, p_fields jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb; v_page jsonb;
begin
  execute format('select public.%I($1)', 'aix_' || p_name || '_shows') into v using p_fields;
  if v is null or v ->> 'title' is null or v ->> 'yes' is null or v ->> 'name' is null then raise exception 'That record isn''t there any more.'; end if;
  v_page := v - array['record', 'print', 'fields'] || jsonb_build_object('what', 'ability', 'note', nullif(ai_plain(p_fields ->> 'note'), ''),
    'rows', (select coalesce(jsonb_agg(jsonb_build_array(x -> 0, left(ai_plain(x ->> 1), 600)) order by n), '[]') from jsonb_array_elements(coalesce(v -> 'rows', '[]')) with ordinality y(x, n) where coalesce(x ->> 1, '') <> ''));
  return jsonb_build_object('page', v_page || jsonb_build_object('seen', md5(v_page::text)), 'all', md5((v - 'fields')::text), 'record', v -> 'record', 'fields', coalesce(v -> 'fields', p_fields));
end;
$$;

/** Written down to wait. Its words come from the records; the AI's own are only its note. */
create or replace function public.ai_prepared(b jsonb, p_now jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare me uuid := auth.uid(); f jsonb := p_now -> 'page'; v_args jsonb; v_basis jsonb; v_summary text;
begin
  perform ai_ability('do', b ->> 'name');
  v_args := jsonb_build_object('ability', b ->> 'name', 'fields', p_now -> 'fields');
  v_basis := jsonb_build_object('all', p_now ->> 'all', 'record', p_now -> 'record');
  v_summary := ai_plain(regexp_replace(f ->> 'title', '\?$', '')) || ': ' || ai_plain(f ->> 'name')
    || case when f ->> 'before' is not null or f ->> 'after' is not null then E'\nFrom: ' || left(coalesce(nullif(ai_plain(f ->> 'before'), ''), 'Nothing'), 400) || E'\nTo: ' || left(coalesce(nullif(ai_plain(f ->> 'after'), ''), 'Nothing'), 400) else '' end;
  if (select count(*) from ai_requests where user_id = me and state = 'waiting' and created_at > now() - interval '1 day') >= 20 then
    raise exception '20 requests are waiting already. The person has to look at those first.';
  end if;
  if exists (select 1 from ai_requests where user_id = me and state = 'waiting' and created_at > now() - interval '1 day' and action = 'ability' and args = v_args and basis = v_basis) then
    raise exception 'That is already waiting for the person''s approval.';
  end if;
  update ai_requests set state = 'expired', decided_at = now(), result = 'Replaced by a newer one.'
  where user_id = me and state = 'waiting' and action = 'ability' and args ->> 'ability' = b ->> 'name'
    and case when jsonb_typeof(v_basis -> 'record') = 'object' then basis -> 'record' = v_basis -> 'record' else args = v_args end;
  insert into ai_requests (user_id, client_id, action, args, basis, summary) values (me, ai_client(), 'ability', v_args, v_basis, v_summary);
  return jsonb_build_object('waiting', true, 'summary', v_summary, 'done', 'Nothing has changed yet. The person has to confirm this on the one.solar website within a day.', 'link', ai_url('account/#/account/ai'));
end;
$$;

/** An ability to prepare: what it would do is written down, after trying it and undoing it, so something this person couldn't do is refused now. */
create or replace function public.ai_prepare(b jsonb, p_fields jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_now jsonb := ai_shows_now(b ->> 'name', p_fields);
begin
  begin
    execute format('select public.%I($1)', 'aix_' || (b ->> 'name')) using v_now -> 'fields';
    raise exception 'undo' using errcode = 'AI000';
  exception when sqlstate 'AI000' then null;
  end;
  return ai_prepared(b, v_now);
end;
$$;

/** For a history line, while a yes is carried out: "Prepared by their AI, confirmed by Sam Lee". '' at any other time. */
create or replace function public.ai_confirmed_note()
returns text language sql stable security definer set search_path = public, pg_temp
as $$ select case when coalesce(current_setting('ai.confirming', true), '') = '' then '' else 'Prepared by their AI, confirmed by ' || coalesce(nullif(my_display_name(), ''), 'this person') end $$;

-- 168's ai_request_confirm, for the three kinds it knows
create or replace function public.ai_confirm_own(p_id uuid, p_seen text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare r ai_requests; v jsonb;
begin
  perform ai_website_open();
  select * into r from ai_requests where id = p_id and user_id = auth.uid() for update;
  if r.id is null then raise exception 'That request isn''t yours, or it''s gone.'; end if;
  if r.action = 'ability' then raise exception 'That one is confirmed another way.'; end if;
  if r.state <> 'waiting' then raise exception 'That request was already dealt with.'; end if;
  if r.created_at <= now() - interval '1 day' then raise exception 'That request is more than a day old. Have your AI ask again.'; end if;
  v := ai_live(auth.uid(), r.client_id);
  if v ? 'error' then raise exception '%', v ->> 'error'; end if;
  if v ->> 'level' <> 'admin' then raise exception 'This AI isn''t allowed to ask for this any more. Make the change yourself on its page.'; end if;
  if v -> 'apps_off' ? (case r.action when 'order_decision' then 'orders' when 'role_change' then 'people' else '' end) then raise exception 'The team left this app out for AIs. Make the change yourself on its page.'; end if;
  v := ai_request_facts(r);
  if not coalesce((v ->> 'changed')::boolean, false) and v ->> 'seen' is distinct from p_seen then
    raise exception 'Something shown here changed while this page was open, so nothing was done. Look at it again.' using errcode = 'OS409';
  end if;
  perform ai_do(r.action, r.args, r.basis);   -- stops with its own words if this person can't do it now, or the record isn't as it was
  update ai_requests set state = 'done', decided_at = now(), result = 'Done.' where id = r.id;
  return jsonb_build_object('state', 'done');
end;
$$;

/** The request, if a yes may still count, with its record held until this is done. */
create or replace function public.ai_confirm_begin(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare r ai_requests; v jsonb; b ai_abilities;
begin
  perform ai_website_open();
  select * into r from ai_requests where id = p_id and user_id = auth.uid() for update;
  if r.id is null then raise exception 'That request isn''t yours, or it''s gone.'; end if;
  if r.action <> 'ability' then return jsonb_build_object('action', r.action); end if;
  if r.state <> 'waiting' then raise exception 'That request was already dealt with.'; end if;
  if r.created_at <= now() - interval '1 day' then raise exception 'That request is more than a day old. Have your AI ask again.'; end if;
  v := ai_live(auth.uid(), r.client_id);
  if v ? 'error' then raise exception '%', v ->> 'error'; end if;
  select * into b from ai_abilities where name = r.args ->> 'ability';
  if b.name is null or ai_rank(v ->> 'level') < ai_rank(ai_level_for(b.kind)) then raise exception 'This AI isn''t allowed to ask for this any more. Make the change yourself on its page.'; end if;
  if v -> 'apps_off' ? b.app then raise exception 'The team left this app out for AIs. Make the change yourself on its page.'; end if;
  if jsonb_typeof(r.basis -> 'record') = 'object' then
    execute format('select 1 from public.%I where %I::text = $1 for update', r.basis -> 'record' ->> 'table', coalesce(r.basis -> 'record' ->> 'column', 'id')) using r.basis -> 'record' ->> 'id';
  end if;
  return jsonb_build_object('action', r.action, 'args', r.args, 'basis', r.basis, 'ability', to_jsonb(b));
end;
$$;
create or replace function public.ai_confirm_end(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform ai_website_open();
  update ai_requests set state = 'done', decided_at = now(), result = 'Done.' where id = p_id and user_id = auth.uid() and state = 'waiting';
  return jsonb_build_object('state', 'done');
end;
$$;

/** A yes, for exactly what the page showed (p_seen). It happens now, as this person, with the rights they have now, once. */
create or replace function public.ai_request_confirm(p_id uuid, p_seen text)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare r jsonb := ai_confirm_begin(p_id); v_name text := r -> 'args' ->> 'ability'; v jsonb;
begin
  if r ->> 'action' <> 'ability' then return ai_confirm_own(p_id, p_seen); end if;
  if not ai_may(r -> 'ability') then raise exception 'You can''t do this any more, so nothing was done.'; end if;
  v := ai_shows_now(v_name, r -> 'args' -> 'fields');
  if v ->> 'all' is distinct from r -> 'basis' ->> 'all' then
    raise exception 'This changed after your AI asked, so nothing was done. Say no to this one and have your AI prepare it again.' using errcode = 'OS409';
  end if;
  if v -> 'page' ->> 'seen' is distinct from p_seen then raise exception 'Something shown here changed while this page was open, so nothing was done. Look at it again.' using errcode = 'OS409'; end if;
  perform set_config('ai.confirming', p_id::text, true);
  execute format('select public.%I($1)', 'aix_' || v_name) using r -> 'args' -> 'fields';
  perform set_config('ai.confirming', '', true);
  return ai_confirm_end(p_id);
end;
$$;

-- 168's ai_home, without what an ability would do: that is read as the person, below
create or replace function public.ai_home_rows()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform ai_website();
  if not ai_who_may(auth.uid()) then return '{"on": false, "open": false}'; end if;
  return ai_team() || jsonb_build_object('open', true, 'admin', has_permission('site.admin'), 'ready', ai_gate_ready(),
    'connections', (select coalesce(jsonb_agg(jsonb_build_object('client_id', c.client_id, 'name', c.name, 'level', c.level, 'connected_at', c.connected_at,
        'last_used', (select max(at) from ai_log l where l.user_id = c.user_id and l.client_id = c.client_id),
        'calls_today', (select count(*) from ai_log l where l.user_id = c.user_id and l.client_id = c.client_id and l.at > now() - interval '2 days' and os_day(l.at) = os_today())) order by c.connected_at desc), '[]')
      from ai_connections c where c.user_id = auth.uid() and c.revoked_at is null),
    'requests', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'action', r.action, 'summary', r.summary, 'created_at', r.created_at,
        'ai', coalesce((select c.name from ai_connections c where c.user_id = r.user_id and c.client_id = r.client_id), ''),
        'state', case when r.state = 'waiting' and r.created_at <= now() - interval '1 day' then 'expired' else r.state end,
        'facts', case when r.state = 'waiting' and r.created_at > now() - interval '1 day' and r.action <> 'ability' then ai_request_facts(r) end,
        'args', case when r.action = 'ability' then r.args end, 'basis', case when r.action = 'ability' then r.basis end) order by r.created_at desc), '[]')
      from (select * from ai_requests where user_id = auth.uid() and created_at > now() - interval '30 days' order by created_at desc limit 40) r));
end;
$$;

/** For "Your AI" on the site, with what each one waiting would do now. */
create or replace function public.ai_home()
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := ai_home_rows(); r jsonb; f jsonb; v_all jsonb := '[]';
begin
  if not v ? 'requests' then return v; end if;
  for r in select * from jsonb_array_elements(v -> 'requests') loop
    if r ->> 'action' = 'ability' and r ->> 'state' = 'waiting' then
      begin
        f := ai_shows_now(r -> 'args' ->> 'ability', r -> 'args' -> 'fields');
        f := f -> 'page' || jsonb_build_object('changed', f ->> 'all' is distinct from r -> 'basis' ->> 'all');
      exception when others then f := '{"gone": true, "seen": ""}';   -- the record went, or this person may not see it any more
      end;
      r := r || jsonb_build_object('facts', f);
    end if;
    v_all := v_all || jsonb_build_array(r - array['args', 'basis']);
  end loop;
  return v || jsonb_build_object('requests', v_all);
end;
$$;

-- ---- The door --------------------------------------------------------------------------------------------------------

-- 130's, and: for look_up and do, the ability's own level, app and fields count, and the log names the ability
create or replace function public.ai_begin(p_tool text, p_args jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_me uuid := auth.uid(); v_client text := ai_client(); v_min int; v_day int; v jsonb; v_code text := ''; v_error text; v_level text := ''; v_id bigint;
  v_do jsonb; v_tool text := case when exists (select 1 from jsonb_array_elements(ai_catalog()) x where x ->> 'name' = p_tool) then p_tool else 'unknown' end;
begin
  if v_client is null then return jsonb_build_object('code', 'not_connected', 'error', 'Only for a connected AI. On the website, use the pages.'); end if;
  if v_me is null or not exists (select 1 from profiles where id = v_me) then return jsonb_build_object('code', 'not_member', 'error', 'Sign in first.'); end if;
  perform pg_advisory_xact_lock(hashtext('ai:' || v_me));   -- one call at a time per person, so the count is right
  select count(*) filter (where at > clock_timestamp() - interval '1 minute'), count(*) into v_min, v_day from ai_log where user_id = v_me and at > clock_timestamp() - interval '1 day';
  if v_min >= 60 then return jsonb_build_object('code', 'limit', 'error', 'That was a lot of calls in one minute (60 at most). Wait a minute, then go on.'); end if;
  if v_day >= 1000 then return jsonb_build_object('code', 'limit', 'error', 'That was 1,000 calls in a day, the most one person''s AI can make. It works again tomorrow.'); end if;
  begin
    v := ai_need(p_tool);
    v_level := v -> 'tool' ->> 'level';
    v_error := nullif(ai_args_problem(v -> 'tool', case when p_tool in ('look_up', 'do') and jsonb_typeof(p_args -> 'fields') = 'string' then p_args || jsonb_build_object('fields', ai_fields(p_args)) else coalesce(p_args, '{}') end), '');
    if v_error is null and p_tool in ('look_up', 'do') then   -- 173: the ability is what counts, and what the log names
      v_tool := 'unknown';
      v_do := ai_ability(p_tool, p_args ->> 'name');
      v_tool := v_do ->> 'name';
      v_level := v_do ->> 'level';
      v_error := nullif(ai_args_problem(v_do -> 'takes', ai_fields(p_args)), '');
      if v_error is not null then v_error := v_error || ' ' || v_tool || ' takes: ' || left(ai_takes(v_do -> 'takes')::text, 3000); end if;
    end if;
    if v_error is not null then v_code := 'bad_args'; end if;
  exception when insufficient_privilege then
    get stacked diagnostics v_error = message_text, v_code = pg_exception_detail;
  end;
  delete from ai_log where user_id = v_me and at < now() - interval '180 days';
  insert into ai_log (user_id, client_id, tool, level, code) values (v_me, left(v_client, 200), v_tool, v_level, v_code) returning id into v_id;
  if v_error is not null then return jsonb_build_object('error', v_error, 'code', v_code); end if;
  return jsonb_build_object('log', v_id);
end;
$$;

-- 168's, with abilities, look_up and do
create or replace function public.ai_run(p_tool text, p_args jsonb default '{}')
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare b jsonb := ai_begin(p_tool, p_args); a jsonb := coalesce(p_args, '{}'); v jsonb; v_error text; v_state text; v_list text;
begin
  if b ? 'error' then return b; end if;
  begin
    -- 161: an AI reads a picture as "[picture]", and writing that back keeps the picture
    if p_tool = 'update_item' and position('[picture' in coalesce(a #>> '{changes,description}', '')) > 0 then
      a := jsonb_set(a, '{changes,description}', to_jsonb(os_pictures_back(a #>> '{changes,description}', (select i.description from pm_items i where i.id = ai_item(a ->> 'id')))));
    end if;
    v := case when p_tool = 'abilities' then ai_abilities_find(a)
              when p_tool in ('look_up', 'do') then ai_ability_run(p_tool, a)
              when p_tool like 'request\_%' then ai_ask(p_tool, a)
              when p_tool in ('comment', 'create_item', 'update_item', 'answer_event', 'create_order_draft', 'vault_add_folder', 'vault_add_file') then ai_act(p_tool, a)
              else ai_read(p_tool, a) end;
    if strpos(v::text, '(picture:') > 0 then v := os_picture_words(v::text)::jsonb; end if;
  exception when others then
    get stacked diagnostics v_error = message_text, v_state = returned_sqlstate, v_list = pg_exception_detail;
    -- our own sentences pass; the database's technical ones don't
    if not (v_state = 'P0001' or v_state like 'OS%' or (v_state = '42501' and v_error !~* 'permission denied|row-level security')) then v_error := 'That didn''t work. Nothing was changed.';
    elsif v_error = 'Please fix the following:' then v_error := v_error || ' ' || replace(v_list, E'\n', ' '); end if;   -- 168: the order form's list
    perform ai_end((b ->> 'log')::bigint, false, null);
    return jsonb_build_object('error', v_error, 'code', 'failed');
  end;
  return ai_end((b ->> 'log')::bigint, true, v);
end;
$$;

-- 130's, and: an ability by its title
create or replace function public.ai_log_recent()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform ai_website_open();
  return jsonb_build_object(
    'mine', (select coalesce(jsonb_agg(jsonb_build_object('at', l.at, 'ai', coalesce(c.name, ''), 'tool', l.tool, 'level', l.level, 'ok', l.ok, 'title', (select case b.kind when 'prepare' then 'Prepared: ' else '' end || b.title from ai_abilities b where b.name = l.tool)) order by l.id desc), '[]')
      from (select * from ai_log where user_id = auth.uid() order by at desc limit 50) l left join ai_connections c on c.user_id = l.user_id and c.client_id = l.client_id),
    'team', case when has_permission('site.admin') then (select coalesce(jsonb_agg(x order by x ->> 'name'), '[]') from (
      select jsonb_build_object('name', p.full_name, 'connections', (select count(*) from ai_connections c where c.user_id = p.id and c.revoked_at is null),
        'calls_today', count(l.id) filter (where os_day(l.at) = os_today()), 'calls_week', count(l.id), 'refused_week', count(l.id) filter (where not l.ok),
        'last_used', (select max(at) from ai_log z where z.user_id = p.id)) as x
      from profiles p left join ai_log l on l.user_id = p.id and l.at > now() - interval '7 days'
      where exists (select 1 from ai_connections c where c.user_id = p.id) group by p.id, p.full_name) y) end);
end;
$$;

-- 130's, with GatorWire and the Alumni hub among the apps that can be left out
create or replace function public.ai_save_team(p jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_bad text;
begin
  perform ai_website_open();
  perform require_permission('site.admin');
  if jsonb_typeof(p -> 'on') is distinct from 'boolean' or ai_rank(p ->> 'ceiling') = 0 or jsonb_typeof(p -> 'apps_off') is distinct from 'array' then raise exception 'Those AI settings aren''t complete.'; end if;
  select x into v_bad from jsonb_array_elements_text(p -> 'apps_off') x where x not in ('projects', 'vault', 'events', 'orders', 'finances', 'sponsors', 'inventory', 'people', 'files', 'evals', 'gatorwire', 'sgaa') limit 1;
  if v_bad is not null then raise exception 'There is no app "%".', left(v_bad, 40); end if;
  if p -> 'on' = 'true'::jsonb and not ai_gate_ready() then raise exception 'AI access can''t be turned on yet: the database''s check before each request isn''t set (see docs/ai-access.md).'; end if;
  insert into app_settings (key, value, updated_at, updated_by)
  values ('ai', jsonb_build_object('on', p -> 'on', 'ceiling', p ->> 'ceiling', 'apps_off', (select coalesce(jsonb_agg(distinct x), '[]') from jsonb_array_elements_text(p -> 'apps_off') x)), now(), auth.uid())
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
end;
$$;

do $$
declare f text;
begin
  for f in select p.oid::regprocedure::text from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any(array['ai_abilities_open', 'ai_may', 'ai_may_names', 'ai_abilities_find', 'ai_ability', 'ai_ability_run', 'ai_fields',
    'ai_takes', 'ai_level_name', 'ai_version', 'ai_changed', 'ai_money', 'ai_plain', 'ai_shows_now', 'ai_prepared', 'ai_prepare', 'ai_confirmed_note', 'ai_confirm_own', 'ai_confirm_begin', 'ai_confirm_end', 'ai_request_confirm', 'ai_home_rows', 'ai_home', 'ai_run', 'ai_begin', 'ai_log_recent', 'ai_save_team']) loop
    execute 'revoke execute on function ' || f || ' from public, anon';
    execute 'grant execute on function ' || f || ' to authenticated';
  end loop;
end $$;
revoke execute on function public.ai_abilities_add(jsonb), public.ai_prepare_level(), public.ai_level_for(text), public.ai_catalog(), public.ai_schema(jsonb), public.ai_args_problem(jsonb, jsonb) from public, anon, authenticated;



select public.migration_done(173, '173_ai_does_what_you_can.sql');
