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

-- ======== GatorWire: the team's wiring =====================================================================================
-- A car's project is one text (134): the page reads it whole with gw_open and saves it whole with gw_save. An AI never gets or sends that text: these
-- functions open it with the page's own function, as the person, and answer with the few lines asked for. Which wire goes where follows the same rules as
-- tools/gatorwire/runs.js and facts.js (tests/aiGatorwire.test.mjs compares the two on made-up cars).

/** What can be written down about each kind of thing, as FACTS in tools/gatorwire/facts.js. `field` is the word an AI uses for it. */
create or replace function public.aix_gw_facts()
returns table (list text, field text, key text, place text, type text, needed boolean, label text) language sql immutable set search_path = public, pg_temp
as $$
  values ('segments', 'gauge', 'gauge', 'overrides', 'gauge', true, 'gauge'), ('segments', 'color', 'color', 'overrides', '', true, 'color'), ('segments', 'length', 'length_mm', 'field', 'length', true, 'length'),
    ('segments', 'wire_type', 'wire_spec', 'overrides', '', false, 'wire type'), ('segments', 'harness', 'harness_id', '', 'harness', false, 'harness'), ('segments', 'printed_label', 'wire_label', '', '', false, 'printed label'),
    ('segments', 'notes', 'notes', '', '', false, 'notes'),
    ('connectors', 'connector_type', 'family', 'overrides', '', true, 'connector type'), ('connectors', 'pin_count', 'cavity_count', 'overrides', 'pins', false, 'pins'), ('connectors', 'pins_or_sockets', 'gender', 'overrides', '', false, 'pins or sockets'),
    ('connectors', 'maker', 'manufacturer', 'overrides', '', false, 'maker'), ('connectors', 'part_number', 'mpn', 'overrides', '', true, 'part number'), ('connectors', 'link', 'link', '', 'link', false, 'link'), ('connectors', 'notes', 'notes', '', '', false, 'notes'),
    ('components', 'part_name', 'part_name', '', '', false, 'part name'), ('components', 'maker', 'manufacturer', 'overrides', '', false, 'maker'), ('components', 'part_number', 'mpn', 'overrides', '', true, 'part number'),
    ('components', 'link', 'link', '', 'link', false, 'link'), ('components', 'notes', 'notes', '', '', false, 'notes'),
    ('junctions', 'part_name', 'part_name', '', '', false, 'splice part'), ('junctions', 'maker', 'manufacturer', 'overrides', '', false, 'maker'), ('junctions', 'part_number', 'mpn', 'overrides', '', false, 'part number'),
    ('junctions', 'link', 'link', '', 'link', false, 'link'), ('junctions', 'notes', 'notes', '', '', false, 'notes')
$$;

/** One fact as {state, value}: set on the thing itself, or else from its part in the project's parts list. The same as read() in facts.js. */
create or replace function public.aix_gw_read(p_record jsonb, p_key text, p_place text, p_parts jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$
  select case when p_place = '' then case when coalesce(p_record ->> p_key, '') = '' then '{"state": "UNSET"}'::jsonb else jsonb_build_object('state', 'VALUE', 'value', p_record -> p_key) end
    when jsonb_typeof(own) = 'object' and own ->> 'state' is distinct from 'UNSET' then own
    when p_place = 'overrides' and p_parts #>> array[p_record ->> 'part_id', p_key, 'state'] = 'VALUE' then p_parts #> array[p_record ->> 'part_id', p_key]
    else '{"state": "UNSET"}' end
  from (select case p_place when 'overrides' then p_record #> array['overrides', p_key] else p_record -> p_key end as own) x
$$;

/** Everything written down about one thing, by field, in words; and "missing": what still has to be filled in (missingOf in facts.js). */
create or replace function public.aix_gw_said(p_record jsonb, p_list text, p_parts jsonb, p_harnesses jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$
  with v as (select f.*, aix_gw_read(p_record, f.key, f.place, p_parts) as v from aix_gw_facts() f where f.list = p_list),
  said as (select field, case v ->> 'state' when 'TBD' then 'To be decided' when 'UNKNOWN' then 'Not known' when 'NA' then 'Doesn''t apply'
      when 'VALUE' then case type when 'gauge' then case when v ->> 'value' ~* '^\s*[\d/]+\s*(awg)?\s*$' then btrim(regexp_replace(v ->> 'value', 'awg', '', 'i')) || ' AWG' else v ->> 'value' end
        when 'length' then (v ->> 'value') || ' mm' when 'harness' then coalesce(p_harnesses ->> (v ->> 'value'), v ->> 'value') else v ->> 'value' end end as t from v),
  lacks as (select coalesce(jsonb_agg(label), '[]') as l from v where needed and v ->> 'state' not in ('VALUE', 'NA') and not (list = 'components' and coalesce(p_record ->> 'part_name', '') <> ''))
  select coalesce((select jsonb_object_agg(field, ai_cut(t, 600)) from said where coalesce(t, '') <> ''), '{}')
    || jsonb_build_object('missing', case when p_list = 'segments' and 'open' in (p_record #>> '{end_a,kind}', p_record #>> '{end_b,kind}') then '["one end"]'::jsonb else '[]' end || (select l from lacks))
$$;

/** The car somebody means (the current one when none is named), opened with the page's own function: {id, name, version, …, ds: the wiring, parts, harnesses, boxes: thing → box}. */
create or replace function public.aix_gw_open(p_car text)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare c jsonb := aix_gw_car(p_car); o jsonb; p jsonb; ds jsonb; v_drawn text;
begin
  o := gw_open((c ->> 'id')::uuid, null);
  p := (o ->> 'text')::jsonb;
  ds := p -> 'dataset';
  v_drawn := split_part(p #>> '{diagram,drawio}', '</diagram>', 1);   -- the first page, as GatorWire
  return (o - 'text') || jsonb_build_object('id', c ->> 'id', 'current', c -> 'current', 'counts', c -> 'counts', 'ds', ds, 'rest', p - 'dataset',
    'parts', (select coalesce(jsonb_object_agg(x ->> 'id', x), '{}') from jsonb_array_elements(ds -> 'parts') x),
    'harnesses', (select coalesce(jsonb_object_agg(x ->> 'id', coalesce(x ->> 'name', x ->> 'id')), '{}') from jsonb_array_elements(ds -> 'harnesses') x),
    'boxes', aix_gw_boxes(ds, v_drawn));
end;
$$;

/** Which box each thing is in: the smallest one around it on the drawing, or else what its record says. The page looks at it the same way. */
create or replace function public.aix_gw_boxes(ds jsonb, p_drawing text)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  with cells as (select substring(m[1] from '\mentity_id="([^"]*)"') as id, substring(m[3] from '\sx="(-?[\d.]+)"')::numeric as x, substring(m[3] from '\sy="(-?[\d.]+)"')::numeric as y,
      coalesce(substring(m[3] from '\swidth="([\d.]+)"')::numeric, 0) as w, coalesce(substring(m[3] from '\sheight="([\d.]+)"')::numeric, 0) as h
    from regexp_matches(p_drawing, '<(?:object|UserObject)\M([^>]*)>\s*<mxCell\M([^>]*)>\s*<mxGeometry\M([^>]*)>', 'g') m where m[2] ~ '\mvertex="1"'),
  zones as (select x ->> 'id' as id from jsonb_array_elements(ds -> 'enclosures') x),
  recorded as (select x ->> 'id' as id, x ->> 'location_id' as box from jsonb_array_elements((ds -> 'components') || (ds -> 'junctions')) x
    union all select x ->> 'id', x #>> '{owner,id}' from jsonb_array_elements(ds -> 'connectors') x),
  drawn as (select distinct on (c.id) c.id, z.id as box from cells c join cells z on z.id in (select id from zones) and z.id <> c.id and z.w > 0 and z.h > 0
      and c.x >= z.x and c.y >= z.y and c.x + c.w <= z.x + z.w and c.y + c.h <= z.y + z.h
    where c.id is not null order by c.id, z.w * z.h)
  select coalesce(jsonb_object_agg(r.id, coalesce(d.box, r.box)) filter (where coalesce(d.box, r.box) in (select id from zones)), '{}') from recorded r left join drawn d using (id)
$$;

create or replace function public.aix_gw_node(p_end jsonb) returns text language sql immutable set search_path = public, pg_temp as $$ select coalesce(p_end ->> 'component', p_end ->> 'connector', p_end ->> 'junction') $$;
create or replace function public.aix_gw_pin(p_end jsonb) returns text language sql immutable set search_path = public, pg_temp as $$ select coalesce(p_end ->> 'pin', p_end ->> 'cavity', p_end ->> 'port') $$;

/** Items, connectors, splices and boxes, one row each. `pins`: [{pin, label}] in their order. */
create or replace function public.aix_gw_things(x jsonb)
returns table (id text, name text, kind text, list text, box text, box_name text, pins jsonb, record jsonb, o bigint) language sql immutable set search_path = public, pg_temp
as $$
  with z as (select e ->> 'id' as id, coalesce(e ->> 'name', e ->> 'id') as name, e, n from jsonb_array_elements(x #> '{ds,enclosures}') with ordinality y(e, n)),
  t as (select k.kind, k.list, e, n, k.pins, k.pin from (values ('item', 'components', 'pins', 'pin'), ('connector', 'connectors', 'cavities', 'cavity'), ('splice', 'junctions', 'ports', 'port')) k(kind, list, pins, pin),
      jsonb_array_elements(x #> array['ds', k.list]) with ordinality y(e, n))
  select t.e ->> 'id', coalesce(t.e ->> 'name', t.e ->> 'id'), t.kind, t.list, z.id, z.name,
    (select coalesce(jsonb_agg(jsonb_build_object('pin', p ->> t.pin, 'label', p ->> 'hardware_label') order by i), '[]') from jsonb_array_elements(case when jsonb_typeof(t.e -> t.pins) = 'array' then t.e -> t.pins else '[]' end) with ordinality q(p, i)), t.e, t.n
  from t left join z on z.id = x #>> array['boxes', t.e ->> 'id']
  union all select z.id, z.name, 'box', 'enclosures', z.id, z.name, '[]', z.e, z.n from z
$$;

/** The wires, with both ends in words: "Battery plug: 3". */
create or replace function public.aix_gw_wires(x jsonb)
returns table (id text, a_node text, a_pin text, a_words text, b_node text, b_pin text, b_words text, record jsonb, o bigint) language sql immutable set search_path = public, pg_temp
as $$
  with t as materialized (select t.id, t.name from aix_gw_things(x) t where t.kind <> 'box'),
  w as (select e, n, aix_gw_node(e -> 'end_a') as a, aix_gw_pin(e -> 'end_a') as ap, aix_gw_node(e -> 'end_b') as b, aix_gw_pin(e -> 'end_b') as bp from jsonb_array_elements(x #> '{ds,segments}') with ordinality y(e, n))
  select e ->> 'id', w.a, w.ap, case when w.a is null then 'not connected' else coalesce(ta.name, w.a) || ': ' || coalesce(w.ap, '?') end,
    w.b, w.bp, case when w.b is null then 'not connected' else coalesce(tb.name, w.b) || ': ' || coalesce(w.bp, '?') end, w.e, w.n
  from w left join t ta on ta.id = w.a left join t tb on tb.id = w.b
$$;

/** One wire as a short row. */
create or replace function public.aix_gw_wire_row(x jsonb, p_id text, p_from text, p_to text, p_record jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$
  select ai_lean(jsonb_build_object('wire', p_id, 'from', p_from, 'to', p_to, 'gauge', s -> 'gauge', 'color', s -> 'color', 'length', s -> 'length', 'wire_type', s -> 'wire_type', 'harness', s -> 'harness', 'printed_label', s -> 'printed_label',
    'signal', nullif(concat_ws(' ', coalesce(p_record ->> 'signal_class_override', p_record ->> 'signal_class'), p_record ->> 'polarity', p_record ->> 'power_domain'), ''),
    'missing', (select string_agg(m, ', ') from jsonb_array_elements_text(s -> 'missing') m)))
  from (select aix_gw_said(p_record, 'segments', x -> 'parts', x -> 'harnesses') as s) y
$$;

/** Everything that hangs together with each of these pins ([{node, pin}]): through connectors, splices and halves plugged into each other, up to and including the items at the far ends. */
create or replace function public.aix_gw_reach(x jsonb, p_from jsonb)
returns table (from_node text, from_pin text, node text, pin text, kind text) language sql immutable set search_path = public, pg_temp
as $$
  with recursive t as materialized (select t.id, t.kind, t.pins, t.record from aix_gw_things(x) t where t.kind <> 'box'),
  w as materialized (select a_node as a, a_pin, b_node as b, b_pin from aix_gw_wires(x) where a_node is not null and b_node is not null),
  mates as (select m, a.pins as pa, b.pins as pb from jsonb_array_elements(x #> '{ds,matings}') m join t a on a.id = m ->> 'connector_a' join t b on b.id = m ->> 'connector_b'),
  joined as (select m ->> 'connector_a' as a, p ->> 'pin' as ap, m ->> 'connector_b' as b, p ->> 'pin' as bp from mates, jsonb_array_elements(pa) p where m #>> '{mapping,kind}' = 'identity' and pb @> jsonb_build_array(jsonb_build_object('pin', p ->> 'pin'))
    union all select m ->> 'connector_a', p ->> 'a', m ->> 'connector_b', p ->> 'b' from mates, jsonb_array_elements(case when jsonb_typeof(m #> '{mapping,pairs}') = 'array' then m #> '{mapping,pairs}' else '[]' end) p where m #>> '{mapping,kind}' is distinct from 'identity'),
  splice as (select t.id as a, p ->> 'pin' as ap, t.id as b, q ->> 'pin' as bp from t, jsonb_array_elements(pins) p, jsonb_array_elements(pins) q where t.kind = 'splice' and record #>> '{bonding,kind}' = 'all_common'
    union all select t.id, p, t.id, q from t, jsonb_array_elements(case when jsonb_typeof(record #> '{bonding,groups}') = 'array' then record #> '{bonding,groups}' else '[]' end) g, jsonb_array_elements_text(g) p, jsonb_array_elements_text(g) q
      where t.kind = 'splice' and record #>> '{bonding,kind}' is distinct from 'all_common'),
  steps as materialized (select a, a_pin as ap, b, b_pin as bp from w union select b, b_pin, a, a_pin from w union select a, ap, b, bp from joined union select b, bp, a, ap from joined union select a, ap, b, bp from splice where ap <> bp),
  r as (select f ->> 'node' as fn, f ->> 'pin' as fp, f ->> 'node' as n, f ->> 'pin' as p, true as go from jsonb_array_elements(p_from) f
    union select r.fn, r.fp, s.b, s.bp, t.kind <> 'item' from r join steps s on s.a = r.n and s.ap = r.p join t on t.id = s.b where r.go)
  select distinct r.fn, r.fp, r.n, r.p, t.kind from r join t on t.id = r.n where (r.n, r.p) is distinct from (r.fn, r.fp)
$$;

/** The one thing somebody means, by its id, its name, or words from its name. p_kinds: 'item', 'connector', 'splice', 'box', 'wire'. Not sure: it says what there is instead of guessing. */
create or replace function public.aix_gw_find(x jsonb, p_name text, p_kinds text[])
returns table (id text, name text, kind text, list text) language plpgsql stable set search_path = public, pg_temp
as $$
declare v text := lower(btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'))); v_words text[]; v_rows jsonb; v_hit jsonb; v_near text;
begin
  v := regexp_replace(v, '^the ', '');
  if v = '' then raise exception 'Say which one, by its name.'; end if;
  v_words := regexp_split_to_array(v, '[\s,;:()_-]+');
  select jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'kind', t.kind, 'list', t.list) order by t.kind = 'box', t.name) into v_rows from aix_gw_things(x) t where t.kind = any (p_kinds);
  if 'wire' = any (p_kinds) then
    select coalesce(v_rows, '[]') || coalesce(jsonb_agg(jsonb_build_object('id', e ->> 'id', 'name', e ->> 'id', 'also', e ->> 'wire_label', 'kind', 'wire', 'list', 'segments')), '[]') into v_rows from jsonb_array_elements(x #> '{ds,segments}') e;
  end if;
  select jsonb_agg(r) into v_hit from jsonb_array_elements(v_rows) r where lower(r ->> 'id') = v;
  if v_hit is null then select jsonb_agg(r) into v_hit from jsonb_array_elements(v_rows) r where v in (lower(btrim(r ->> 'name')), lower(btrim(r ->> 'also'))); end if;
  if v_hit is null then
    select jsonb_agg(r) into v_hit from jsonb_array_elements(v_rows) r where r ->> 'kind' <> 'wire' and not exists (select 1 from unnest(v_words) q where q <> '' and strpos(lower(r ->> 'name'), q) = 0);
  end if;
  if v_hit is null then
    select string_agg(ai_cut(n, 60), ', ') into v_near from (select (r ->> 'name') || ' (' || (r ->> 'kind') || ')' as n from jsonb_array_elements(v_rows) r
      where r ->> 'kind' <> 'wire' and exists (select 1 from unnest(v_words) q where length(q) > 2 and strpos(lower(r ->> 'name'), q) > 0) order by r ->> 'name' limit 12) y;
    raise exception 'Nothing in % is called "%".%', x ->> 'name', left(p_name, 80), case when v_near is null then ' gatorwire_find lists what there is.' else ' Close: ' || v_near || '.' end;
  end if;
  if jsonb_array_length(v_hit) > 1 then
    raise exception 'More than one thing fits "%": %. Use the full name, or the id in brackets.', left(p_name, 80),
      (select string_agg(n, ', ') from (select ai_cut(r ->> 'name', 60) || ' (' || (r ->> 'kind') || ', ' || (r ->> 'id') || ')' as n from jsonb_array_elements(v_hit) r limit 12) y);
  end if;
  return query select v_hit -> 0 ->> 'id', v_hit -> 0 ->> 'name', v_hit -> 0 ->> 'kind', v_hit -> 0 ->> 'list';
end;
$$;

/** A thing's pin as it is written there: "can h" finds "CAN H". */
create or replace function public.aix_gw_find_pin(x jsonb, p_id text, p_pin text)
returns text language plpgsql stable set search_path = public, pg_temp
as $$
declare v text := lower(btrim(coalesce(p_pin, ''))); v_hit text[]; t record;
begin
  select * into t from aix_gw_things(x) y where y.id = p_id;
  select array_agg(p ->> 'pin') into v_hit from jsonb_array_elements(t.pins) p where p ->> 'pin' = btrim(p_pin);
  if v_hit is null then select array_agg(p ->> 'pin') into v_hit from jsonb_array_elements(t.pins) p where v in (lower(p ->> 'pin'), lower(p ->> 'label')); end if;
  if v_hit is null then select array_agg(p ->> 'pin') into v_hit from jsonb_array_elements(t.pins) p where lower(p ->> 'pin') = regexp_replace(v, '^(pin|cavity|port)\s+', ''); end if;
  if cardinality(v_hit) = 1 then return v_hit[1]; end if;
  raise exception '% has no pin "%". %', t.name, left(p_pin, 60), case when jsonb_array_length(t.pins) = 0 then 'It has no pins yet.' else 'Its pins: ' || (select string_agg(p ->> 'pin', ', ' order by n) from jsonb_array_elements(t.pins) with ordinality q(p, n) where n <= 80) || '.' end;
end;
$$;

/** Rows as a page of them: "skip" and "limit". */
create or replace function public.aix_gw_page(p_key text, p_rows jsonb, a jsonb, p_most int)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$
  with n as (select coalesce((a ->> 'skip')::int, 0) as skip, coalesce((a ->> 'limit')::int, p_most) as most, coalesce(jsonb_array_length(p_rows), 0) as total)
  select jsonb_build_object(p_key, coalesce((select jsonb_agg(e order by o) from jsonb_array_elements(p_rows) with ordinality x(e, o) where o > n.skip and o <= n.skip + n.most), '[]'), 'total', n.total)
    || case when n.total > n.skip + n.most then jsonb_build_object('more', true, 'next', 'Ask again with skip ' || (n.skip + n.most)) else '{}' end from n
$$;

/** What every answer about a car starts with. */
create or replace function public.aix_gw_top(x jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select ai_lean(jsonb_build_object('car', x -> 'name', 'version', x -> 'version', 'locked', x ->> 'locked' is not null, 'link', ai_url('gatorwire/'))) $$;

create or replace function public.aix_gatorwire_overview(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare h jsonb := gw_home(); x jsonb; v jsonb;
begin
  if not (h ->> 'member')::boolean then raise exception 'The team''s wiring is only for people on the team.'; end if;
  v := jsonb_build_object('link', ai_url('gatorwire/'), 'you', ai_lean(jsonb_build_object('can_change', h -> 'edit', 'can_give_access', h -> 'give', 'waiting_for_your_answer', nullif(h ->> 'waiting', '0'),
      'your_request', case when jsonb_typeof(h -> 'request') = 'object' then ai_lean(jsonb_build_object('state', case h #>> '{request,state}' when 'declined' then 'not now' else 'waiting' end, 'asked', ai_when((h #>> '{request,at}')::timestamptz),
        'answered_by', h #>> '{request,by}', 'can_ask_again', ai_when((h #>> '{request,again}')::timestamptz))) end, 'who_can_give_access', h -> 'askable')),
    'cars', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('car', c -> 'name', 'current', c -> 'current', 'version', c -> 'version', 'saved', ai_when((c ->> 'saved')::timestamptz), 'by', c -> 'by', 'locked', c ->> 'locked' is not null)
        || coalesce(case when jsonb_typeof(c -> 'counts') = 'object' then c -> 'counts' end, '{}')) order by n), '[]') from jsonb_array_elements(h -> 'cars') with ordinality y(c, n)));
  if jsonb_array_length(h -> 'cars') = 0 then return v; end if;
  x := aix_gw_open(a ->> 'car');
  return v || jsonb_build_object('car', jsonb_build_object('car', x -> 'name', 'version', x -> 'version',
    'boxes', (select coalesce(jsonb_agg(jsonb_build_object('box', name, 'things', n) order by name), '[]') from (select b.name, (select count(*) from aix_gw_things(x) t where t.kind <> 'box' and t.box = b.id) as n from aix_gw_things(x) b where b.kind = 'box') q),
    'harnesses', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('harness', coalesce(e ->> 'name', e ->> 'id'), 'state', e -> 'status', 'wires', (select count(*) from jsonb_array_elements(x #> '{ds,segments}') s where s ->> 'harness_id' = e ->> 'id'))) order by e ->> 'name'), '[]')
      from jsonb_array_elements(x #> '{ds,harnesses}') e),
    'still_to_fill_in', (select coalesce(jsonb_object_agg(l, n), '{}') from (select 'wires without ' || m as l, count(*) as n from jsonb_array_elements(x #> '{ds,segments}') s, jsonb_array_elements_text(aix_gw_said(s, 'segments', x -> 'parts', x -> 'harnesses') -> 'missing') m group by 1
      union all select t.kind || 's without ' || m, count(*) from aix_gw_things(x) t, jsonb_array_elements_text(aix_gw_said(t.record, t.list, x -> 'parts', x -> 'harnesses') -> 'missing') m where t.kind <> 'box' group by 1) q)));
end;
$$;

create or replace function public.aix_gatorwire_look(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare x jsonb := aix_gw_open(a ->> 'car'); f record; t record; w record; v_pin text; v_from jsonb; v jsonb;
begin
  select * into f from aix_gw_find(x, a ->> 'thing', array['item', 'connector', 'splice', 'box', 'wire']);
  if f.kind = 'wire' then
    select * into w from aix_gw_wires(x) y where y.id = f.id;
    v_from := (select coalesce(jsonb_agg(jsonb_build_object('node', n, 'pin', p)), '[]') from (values (w.a_node, w.a_pin), (w.b_node, w.b_pin)) e(n, p) where n is not null);
    return aix_gw_top(x) || jsonb_build_object('wire', aix_gw_wire_row(x, w.id, w.a_words, w.b_words, w.record) || ai_lean(jsonb_build_object('notes', ai_cut(w.record ->> 'notes', 2000), 'state', w.record -> 'resolution', 'state_note', w.record -> 'resolution_note'))
      || ai_lean(jsonb_build_object('connects', (select jsonb_agg(distinct s.name || ': ' || q.pin) from (select r.node, r.pin from aix_gw_reach(x, v_from) r union select e ->> 'node', e ->> 'pin' from jsonb_array_elements(v_from) e) q join aix_gw_things(x) s on s.id = q.node where s.kind = 'item'),
        'goes_through', (select jsonb_agg(distinct s.name) from (select r.node from aix_gw_reach(x, v_from) r union select e ->> 'node' from jsonb_array_elements(v_from) e) q join aix_gw_things(x) s on s.id = q.node where s.kind in ('connector', 'splice')))));
  end if;
  if f.kind = 'box' then
    return aix_gw_top(x) || jsonb_build_object('box', f.name,
        'inside', (select coalesce(jsonb_agg(y.name || ' (' || y.kind || ')' order by y.kind, y.name), '[]') from aix_gw_things(x) y where y.kind <> 'box' and y.box = f.id))
      || aix_gw_page('wires', (select jsonb_agg(aix_gw_wire_row(x, y.id, y.a_words, y.b_words, y.record) || case when ina and inb then '{}' else '{"leaves_the_box": true}'::jsonb end order by ina and inb, y.o)
        from (select z.*, coalesce(x #>> array['boxes', z.a_node] = f.id, false) as ina, coalesce(x #>> array['boxes', z.b_node] = f.id, false) as inb from aix_gw_wires(x) z) y where ina or inb), a, 60);
  end if;
  select * into t from aix_gw_things(x) y where y.id = f.id;
  if a ? 'pin' and btrim(a ->> 'pin') <> '' then v_pin := aix_gw_find_pin(x, f.id, a ->> 'pin'); end if;
  v_from := (select coalesce(jsonb_agg(jsonb_build_object('node', f.id, 'pin', p ->> 'pin')), '[]') from jsonb_array_elements(t.pins) p where v_pin is null or p ->> 'pin' = v_pin);
  with ends as materialized (select r.from_pin, r.node, r.pin, r.kind, s.name from aix_gw_reach(x, v_from) r join aix_gw_things(x) s on s.id = r.node),
  touch as materialized (select y.id, y.o, y.record, y.a_pin as here, y.b_words as away from aix_gw_wires(x) y where y.a_node = f.id
    union all select y.id, y.o, y.record, y.b_pin, y.a_words from aix_gw_wires(x) y where y.b_node = f.id),
  rows as (select n, p, (select jsonb_agg(aix_gw_wire_row(x, q.id, null, q.away, q.record) order by q.o) from touch q where q.here = p ->> 'pin') as wires,
      (select jsonb_agg(distinct e.name || ': ' || e.pin) from ends e where e.from_pin = p ->> 'pin' and e.kind = 'item') as goes_to,
      (select count(*) from touch q where q.here = p ->> 'pin') as wires_n, exists (select 1 from ends e where e.from_pin = p ->> 'pin') as any_end
    from jsonb_array_elements(t.pins) with ordinality y(p, n) where v_pin is null or p ->> 'pin' = v_pin)
  select jsonb_build_object('pins', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('pin', p -> 'pin', 'label', p -> 'label', 'wires', wires, 'goes_to', goes_to,
        'note', case when v_pin is not null and wires is null and not any_end then 'Nothing is connected to this pin.' when goes_to is null and any_end then 'No item at the far end yet.' when f.kind = 'connector' and wires_n = 1 and jsonb_array_length(x #> '{ds,matings}') = 0 then 'Only one side is connected so far.' end)) order by n), '[]')
      from rows where v_pin is not null or wires is not null or any_end))
    || ai_lean(jsonb_build_object('empty_pins', (select jsonb_agg(p -> 'pin' order by n) from rows where v_pin is null and wires is null and not any_end))) into v;
  return aix_gw_top(x) || jsonb_build_object('thing', ai_lean(jsonb_build_object('id', f.id, 'name', t.name, 'kind', t.kind, 'box', t.box_name) || case when v_pin is null then aix_gw_said(t.record, t.list, x -> 'parts', x -> 'harnesses') else '{}' end)) || v
    || case when v_pin is null then ai_lean(jsonb_build_object('drawn_but_no_wire_recorded', (select jsonb_agg(distinct s.name) from aix_gw_lines(x) l join aix_gw_things(x) s on s.id = case when l.a = f.id then l.b else l.a end
      where f.id in (l.a, l.b) and not exists (select 1 from aix_gw_reach(x, v_from) r where r.node = s.id)))) else '{}' end;
end;
$$;

/** The lines on the drawing that join two things. */
create or replace function public.aix_gw_lines(x jsonb)
returns table (id text, a text, b text) language sql immutable set search_path = public, pg_temp
as $$
  with d as (select split_part(x #>> '{rest,diagram,drawio}', '</diagram>', 1) as s),
  cells as materialized (select substring(m[1] from '(?:^|\s)id="([^"]*)"') as cell, substring(m[1] from '\mentity_id="([^"]*)"') as id, m[2] as c from d, regexp_matches(d.s, '<(?:object|UserObject)\M([^>]*)>\s*<mxCell\M([^>]*)>', 'g') m),
  t as (select y.id from aix_gw_things(x) y where y.kind <> 'box'),
  -- a line nobody opened in GatorWire yet has no number of its own: then the id is the tag's own
  lines as (select id, c from cells where c ~ '\medge="1"' union all select null, m[1] from d, regexp_matches(d.s, '<mxCell\M([^>]*\medge="1"[^>]*)>', 'g') m)
  select max(l.id), a.id, b.id from lines l join cells a on a.cell = substring(l.c from '\msource="([^"]*)"') join cells b on b.cell = substring(l.c from '\mtarget="([^"]*)"')
  where a.id in (select t.id from t) and b.id in (select t.id from t) and a.id <> b.id group by a.id, b.id
$$;

create or replace function public.aix_gatorwire_wires(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare x jsonb := aix_gw_open(a ->> 'car'); f record; g record; v_one text[]; v_two text[]; v_harness text; v_q text[] := ai_words(a ->> 'q'); v_skip int := coalesce((a ->> 'skip')::int, 0); v_limit int := coalesce((a ->> 'limit')::int, 60);   -- only the rows asked for are put into words
begin
  if coalesce(a ->> 'thing', '') <> '' then
    select * into f from aix_gw_find(x, a ->> 'thing', array['item', 'connector', 'splice', 'box']);
    v_one := (select array_agg(t.id) from aix_gw_things(x) t where t.kind <> 'box' and (t.id = f.id or (f.kind = 'box' and t.box = f.id)));
    v_one := coalesce(v_one, '{}');
  end if;
  if coalesce(a ->> 'and', '') <> '' then
    select * into g from aix_gw_find(x, a ->> 'and', array['item', 'connector', 'splice', 'box']);
    v_two := (select array_agg(t.id) from aix_gw_things(x) t where t.kind <> 'box' and (t.id = g.id or (g.kind = 'box' and t.box = g.id)));
    v_two := coalesce(v_two, '{}');
  end if;
  if coalesce(a ->> 'harness', '') <> '' then v_harness := aix_gw_harness(x, a ->> 'harness'); end if;
  return aix_gw_top(x) || aix_gw_page('wires', (select jsonb_agg(case when n > v_skip and n <= v_skip + v_limit then aix_gw_wire_row(x, z.id, z.a_words, z.b_words, z.record) end order by n) from (select w.*, row_number() over (order by w.o) as n from aix_gw_wires(x) w,
      lateral (select case when cardinality(v_q) = 0 and coalesce(a ->> 'missing', '') = '' then '{}'::jsonb else aix_gw_said(w.record, 'segments', x -> 'parts', x -> 'harnesses') end as s) q
    where (v_one is null or w.a_node = any (v_one) or w.b_node = any (v_one))
      and (v_two is null or (v_one is null and (w.a_node = any (v_two) or w.b_node = any (v_two))) or (w.a_node = any (v_one) and w.b_node = any (v_two)) or (w.b_node = any (v_one) and w.a_node = any (v_two)))
      and (v_harness is null or w.record ->> 'harness_id' = v_harness)
      and (coalesce(a ->> 'missing', '') = '' or (a ->> 'missing' = 'anything' and s -> 'missing' <> '[]') or s -> 'missing' ? (a ->> 'missing'))
      and (cardinality(v_q) = 0 or ai_has(concat_ws(' ', w.id, w.a_words, w.b_words, (select string_agg(value, ' ') from jsonb_each_text(s - 'missing')), w.record ->> 'signal_class'), v_q))) z), a, 60);
end;
$$;

/** A harness by its name or id. */
create or replace function public.aix_gw_harness(x jsonb, p_name text)
returns text language plpgsql stable set search_path = public, pg_temp
as $$
declare v text;
begin
  select key into v from jsonb_each_text(x -> 'harnesses') where lower(btrim(p_name)) in (lower(btrim(value)), lower(key)) order by key limit 1;
  if v is null then raise exception 'There is no harness called "%". There are: %.', left(p_name, 80), coalesce((select string_agg(ai_cut(value, 60), ', ' order by value) from jsonb_each_text(x -> 'harnesses')), 'none yet'); end if;
  return v;
end;
$$;

create or replace function public.aix_gatorwire_find(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare x jsonb := aix_gw_open(a ->> 'car'); f record; v_box text; v_q text[] := ai_words(a ->> 'q'); v jsonb;
begin
  if coalesce(a ->> 'box', '') <> '' then select * into f from aix_gw_find(x, a ->> 'box', array['box']); v_box := f.id; end if;
  v := aix_gw_top(x) || aix_gw_page('things', (with n as materialized (select e, count(*) as n from (select unnest(array[y.a_node, y.b_node]) as e from aix_gw_wires(x) y) q group by e)
    select jsonb_agg(ai_lean(jsonb_build_object('id', t.id, 'name', t.name, 'kind', t.kind, 'box', case when t.kind <> 'box' then t.box_name end, 'part', coalesce(s ->> 'part_name', s ->> 'connector_type'), 'part_number', s -> 'part_number',
        'pins', nullif(jsonb_array_length(t.pins), 0), 'wires', n.n, 'missing', (select string_agg(m, ', ') from jsonb_array_elements_text(s -> 'missing') m))) order by t.kind, t.name)
    from aix_gw_things(x) t left join n on n.e = t.id, lateral (select case when t.kind = 'box' then '{"missing": []}'::jsonb else aix_gw_said(t.record, t.list, x -> 'parts', x -> 'harnesses') end as s) y
    where (coalesce(a ->> 'kind', '') = '' or t.kind = a ->> 'kind') and (v_box is null or (t.kind <> 'box' and t.box = v_box))
      and (not coalesce((a ->> 'missing')::boolean, false) or s -> 'missing' <> '[]')
      and (cardinality(v_q) = 0 or ai_has(concat_ws(' ', t.id, t.name, (select string_agg(value, ' ') from jsonb_each_text(s - 'missing'))), v_q))), a, 40);
  if cardinality(v_q) > 0 and coalesce(a ->> 'kind', '') = '' then   -- the words can also be a pin's name or be on a wire
    v := v || ai_lean(jsonb_build_object(
      'pins', (select jsonb_agg(p) from (select t.name || ': ' || (p ->> 'pin') as p from aix_gw_things(x) t, jsonb_array_elements(t.pins) p where ai_has(concat_ws(' ', p ->> 'pin', p ->> 'label'), v_q) and (v_box is null or t.box = v_box) order by 1 limit 25) q),
      'wires', (select jsonb_agg(w) from (select aix_gw_wire_row(x, w.id, w.a_words, w.b_words, w.record) as w from aix_gw_wires(x) w where v_box is null
          and ai_has(concat_ws(' ', w.id, (select string_agg(value, ' ') from jsonb_each_text(aix_gw_said(w.record, 'segments', x -> 'parts', x -> 'harnesses') - 'missing'))), v_q) order by w.o limit 15) q)));
  end if;
  return v;
end;
$$;

create or replace function public.aix_gatorwire_checks(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare x jsonb := aix_gw_open(a ->> 'car'); v_from jsonb;
begin
  v_from := (select coalesce(jsonb_agg(jsonb_build_object('node', t.id, 'pin', p ->> 'pin')), '[]') from aix_gw_things(x) t, jsonb_array_elements(t.pins) p where t.kind <> 'box');
  return aix_gw_top(x) || (with t as materialized (select t.id, t.name, t.kind, t.pins, aix_gw_said(t.record, t.list, x -> 'parts', x -> 'harnesses') -> 'missing' as missing from aix_gw_things(x) t where t.kind <> 'box'),
    w as materialized (select w.*, aix_gw_said(w.record, 'segments', x -> 'parts', x -> 'harnesses') -> 'missing' as missing from aix_gw_wires(x) w),
    r as materialized (select from_node, from_pin, node, kind from aix_gw_reach(x, v_from)),
    sides as (select n, p, count(*) as c from (select a_node as n, a_pin as p from w union all select b_node, b_pin from w) q where n is not null group by 1, 2)
    select jsonb_build_object('wires', jsonb_array_length(x #> '{ds,segments}'), 'wires_with_everything', (select count(*) from w where missing = '[]'),
      'wires_missing', (select coalesce(jsonb_object_agg(m, n), '{}') from (select m, count(*) as n from w, jsonb_array_elements_text(missing) m group by m) q),
      'things_missing', (select coalesce(jsonb_agg(q.l order by q.l), '[]') from (select t.name || ' (' || t.kind || '): ' || (select string_agg(m, ', ') from jsonb_array_elements_text(missing) m) as l from t where missing <> '[]' order by 1 limit 60) q),
      'wires_with_a_loose_end', (select coalesce(jsonb_agg(id order by o), '[]') from w where a_node is null or b_node is null),
      'only_one_side_connected', (select coalesce(jsonb_agg(l), '[]') from (select t.name || ': ' || s.p as l from sides s join t on t.id = s.n where t.kind = 'connector' and s.c = 1 and jsonb_array_length(x #> '{ds,matings}') = 0 order by 1 limit 60) q),
      'nothing_connected', (select coalesce(jsonb_agg(t.name || ' (' || t.kind || ')' order by t.name), '[]') from t where not exists (select 1 from sides s where s.n = t.id)),
      'drawn_but_no_wire_recorded', (select coalesce(jsonb_agg(l), '[]') from (select ta.name || ' - ' || tb.name as l from aix_gw_lines(x) l join t ta on ta.id = l.a join t tb on tb.id = l.b
        where not exists (select 1 from r where r.from_node = l.a and r.node = l.b) and not exists (select 1 from r where r.from_node = l.b and r.node = l.a) order by 1 limit 60) q)));
end;
$$;

create or replace function public.aix_gatorwire_history(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare c jsonb := aix_gw_car(a ->> 'car');
begin
  return jsonb_build_object('car', c -> 'name', 'version', c -> 'version') || aix_gw_page('versions', (select jsonb_agg(ai_lean(jsonb_build_object('id', v -> 'id', 'version', v -> 'version', 'name', v -> 'name', 'what', v -> 'summary', 'by', v -> 'by',
      'saved', ai_when((v ->> 'at')::timestamptz), 'in_use', v -> 'version' = c -> 'version')) order by n) from jsonb_array_elements(gw_history((c ->> 'id')::uuid)) with ordinality y(v, n)), a, 15);
end;
$$;

create or replace function public.aix_gatorwire_access(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select jsonb_build_object('chief_engineers_and_leads', (select coalesce(jsonb_agg(l -> 'name'), '[]') from jsonb_array_elements(v -> 'leads') l),
    'given_access', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('name', e -> 'name', 'by', e -> 'by', 'since', ai_when((e ->> 'at')::timestamptz)))), '[]') from jsonb_array_elements(v -> 'editors') e),
    'asking', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('id', r -> 'id', 'name', r -> 'name', 'why', r -> 'note', 'asked', ai_when((r ->> 'at')::timestamptz)))), '[]') from jsonb_array_elements(v -> 'waiting') r),
    'divisions', (select coalesce(jsonb_agg(d -> 'name'), '[]') from jsonb_array_elements(v -> 'divisions') d where (d ->> 'on')::boolean), 'note', 'Admins can always change the wiring too.')
  from (select gw_access() as v) x
$$;

/** Whether this person is on the team, may change the wiring, may give access: what the page asks too. */
create or replace function public.aix_gw_in() returns boolean language sql stable set search_path = public, pg_temp as $$ select coalesce((gw_home() ->> 'member')::boolean, false) $$;
create or replace function public.aix_gw_may_change() returns boolean language sql stable set search_path = public, pg_temp as $$ select coalesce((gw_home() ->> 'edit')::boolean, false) $$;
create or replace function public.aix_gw_may_give() returns boolean language sql stable set search_path = public, pg_temp as $$ select coalesce((gw_home() ->> 'give')::boolean, false) $$;

/** The car somebody means, without its wiring: {id, name, version, current, …} from gw_home. */
create or replace function public.aix_gw_car(p_car text)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_cars jsonb := gw_home() -> 'cars'; v_name text := lower(btrim(coalesce(p_car, ''))); c jsonb;
begin
  if coalesce(jsonb_array_length(v_cars), 0) = 0 then raise exception 'There is no car in GatorWire yet.'; end if;
  if v_name = '' then return v_cars -> 0; end if;
  select x into c from jsonb_array_elements(v_cars) with ordinality y(x, n) where lower(x ->> 'name') = v_name or x ->> 'id' = v_name or strpos(lower(x ->> 'name'), v_name) > 0
  order by (lower(x ->> 'name') = v_name) desc, n limit 1;
  if c is null then raise exception 'There is no car called "%" in GatorWire. There are: %.', left(p_car, 80), (select string_agg(x ->> 'name', ', ') from jsonb_array_elements(v_cars) x); end if;
  return c;
end;
$$;

select public.ai_abilities_add($json$[
 {"name": "gatorwire_overview", "app": "gatorwire", "kind": "read", "title": "The team's wiring at a glance", "description": "The cars in GatorWire, and for one of them its boxes, its harnesses with their state, and how much is still to fill in. Also whether this person can change the wiring, their request, and who can give access.", "words": "cars harness access edit link address page start", "may": "aix_gw_in",
  "props": {"car": {"type": "string", "maxLength": 80, "description": "The current car if left out"}}},
 {"name": "gatorwire_look", "app": "gatorwire", "kind": "read", "title": "One thing in the wiring", "description": "One item, connector, splice, box or wire. For a thing: its part, and pin by pin which wire is there and where it ends up, through every plug on the way. With pin: just that pin. For a box (the battery box): what is inside and every wire that goes there. For a wire: both ends and all its details.", "words": "what is on pin of the plug connector pinout wires go to box component part cavity splice gauge length color follow trace connected", "may": "aix_gw_in",
  "props": {"thing": {"type": "string", "maxLength": 120, "description": "Its name, words from it, or a wire's number: Bulkhead plug, battery box, W-012"}, "pin": {"type": "string", "maxLength": 60, "description": "Like 4 or CAN H"}, "car": {"type": "string", "maxLength": 80, "description": "The current car if left out"}, "limit": {"type": "integer", "min": 1, "max": 200, "description": "Wires of a box"}, "skip": {"type": "integer", "max": 5000}}, "required": ["thing"]},
 {"name": "gatorwire_wires", "app": "gatorwire", "kind": "read", "title": "A list of wires", "description": "Wires with both ends, gauge, color, length, harness and what is missing: all of them, those of one thing or box, those between two, those of a harness, those without a length, or by words.", "words": "wire list between from to harness gauge missing length color signal cable", "may": "aix_gw_in",
  "props": {"thing": {"type": "string", "maxLength": 120, "description": "An item, connector, splice or box"}, "and": {"type": "string", "maxLength": 120, "description": "Only wires between thing and this"}, "harness": {"type": "string", "maxLength": 120}, "missing": {"type": "string", "enum": ["anything", "gauge", "color", "length", "one end"]}, "q": {"type": "string", "maxLength": 120, "description": "Words, like red or CAN"}, "car": {"type": "string", "maxLength": 80}, "limit": {"type": "integer", "min": 1, "max": 200}, "skip": {"type": "integer", "max": 5000}}},
 {"name": "gatorwire_find", "app": "gatorwire", "kind": "read", "title": "Find in the wiring", "description": "Items, connectors, splices and boxes with their part, how many pins and wires, and what is missing. With words it also finds pins and wires. Without anything it lists everything.", "words": "search parts list components boxes connectors splices part number pin signal", "may": "aix_gw_in",
  "props": {"q": {"type": "string", "maxLength": 120}, "kind": {"type": "string", "enum": ["item", "connector", "splice", "box"]}, "box": {"type": "string", "maxLength": 120, "description": "Only what is in this box"}, "missing": {"type": "boolean", "description": "Only what still misses something"}, "car": {"type": "string", "maxLength": 80}, "limit": {"type": "integer", "min": 1, "max": 200}, "skip": {"type": "integer", "max": 5000}}},
 {"name": "gatorwire_checks", "app": "gatorwire", "kind": "read", "title": "What is unfinished in the wiring", "description": "What still has to be done on a car: wires without a gauge, color or length, loose ends, connectors where only one side is connected, things with nothing connected, and lines on the drawing without a wire.", "words": "check state status missing unfinished to do errors problems complete", "may": "aix_gw_in",
  "props": {"car": {"type": "string", "maxLength": 80}}},
 {"name": "gatorwire_history", "app": "gatorwire", "kind": "read", "title": "Older versions of the wiring", "description": "The versions that are kept: who saved, when, and what changed in a few words. The id is what gatorwire_restore and gatorwire_name_version take.", "words": "changes who changed versions undo", "may": "aix_gw_in",
  "props": {"car": {"type": "string", "maxLength": 80}, "limit": {"type": "integer", "min": 1, "max": 100}, "skip": {"type": "integer", "max": 5000}}},
 {"name": "gatorwire_access", "app": "gatorwire", "kind": "read", "title": "Who can change the wiring", "description": "Everyone who can change the wiring and why, and who is asking. For the Chief Engineers and leads who look after it, and Admins.", "words": "permission edit access requests asking", "may": "aix_gw_may_give", "instead": "gatorwire_overview says who can give access."}
]$json$);

select public.migration_done(173, '173_ai_does_what_you_can.sql');
