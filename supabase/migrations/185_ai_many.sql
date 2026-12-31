-- Several everyday changes in one go, and a list of what an AI changed.
--
-- 1. "do" takes "list": up to 25 sets of fields for one ability. Only for abilities marked "many" in the register: quiet ones, that tell nobody or
--    only leave a line in somebody's Inbox, and that answer with what was there before. Each entry goes through the door like a change of its own
--    (fields, level, app, rights, approvals), is done or refused alone, counts towards the limits and has its own line in the log. Whoever is told, is told once.
-- 2. The log keeps which record an AI changed: its number (BAT-12) or its id, never a name or a text. Only its own person sees it, on Your AI and
--    through "my_ai_changes".
-- 3. The same new thing sent twice within ten minutes is made once, and the AI hears so. "again" makes it once more.
select public.migration_begin(185);

-- ---- The register ------------------------------------------------------------------------------------------------

alter table public.ai_abilities add column if not exists many text[];
alter table public.ai_abilities add column if not exists makes text;
alter table public.ai_abilities add column if not exists about text not null default '';
comment on column public.ai_abilities.many is 'Not null: "do" takes a list of it. What is in it can''t be in a list ("changes.ask_approval").';
comment on column public.ai_abilities.makes is 'Not null: it makes something new, so the same twice within ten minutes is asked about. A field''s name: only without that field.';
comment on column public.ai_abilities.about is 'Which record it changes, for the log: "item id" (kind, field), "item - $.key" (from the answer), several with ";", "*kind record" when a field says the kind.';

-- 173's, with many, makes and about. Left out, they stay as they are.
create or replace function public.ai_abilities_add(p jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare b jsonb; f text; v_fn text; v_knows constant text[] := array['name', 'app', 'kind', 'title', 'description', 'words', 'props', 'required', 'permissions', 'may', 'instead', 'many', 'makes', 'about'];
begin
  for b in select * from jsonb_array_elements(p) loop
    if b - v_knows <> '{}' then raise exception 'ai_abilities_add: % has something unknown in it: %', b ->> 'name', b - v_knows; end if;
    if exists (select 1 from jsonb_array_elements(ai_catalog()) t where t ->> 'name' = b ->> 'name') then raise exception 'ai_abilities_add: % is already a tool', b ->> 'name'; end if;
    foreach f in array array['aix_' || (b ->> 'name') || '(jsonb)', case when b ->> 'kind' = 'prepare' then 'aix_' || (b ->> 'name') || '_shows(jsonb)' end, nullif(b ->> 'may', '') || '()'] loop
      continue when f is null;
      if to_regprocedure('public.' || f) is null then raise exception 'ai_abilities_add: there is no function %', f; end if;
      if f like 'aix\_%' and (select prosecdef from pg_proc where oid = to_regprocedure('public.' || f)) then raise exception 'ai_abilities_add: % must not be "security definer": it has to run as the person', f; end if;
      if (f like '%\_shows(jsonb)' or (b ->> 'kind' = 'read' and f like 'aix\_%')) and (select provolatile from pg_proc where oid = to_regprocedure('public.' || f)) = 'v' then
        raise exception 'ai_abilities_add: % must be "stable": it only reads', f;
      end if;
    end loop;
    insert into ai_abilities (name, app, kind, title, description, words, takes, permissions, may, instead, many, makes, about)
    values (b ->> 'name', coalesce(b ->> 'app', ''), b ->> 'kind', b ->> 'title', b ->> 'description', coalesce(b ->> 'words', ''),
      jsonb_build_object('props', coalesce(b -> 'props', '{}'), 'required', coalesce(b -> 'required', '[]')),
      array(select jsonb_array_elements_text(coalesce(b -> 'permissions', '[]'))), coalesce(b ->> 'may', ''), coalesce(b ->> 'instead', ''),
      case when jsonb_typeof(b -> 'many') = 'array' then array(select jsonb_array_elements_text(b -> 'many')) end, b ->> 'makes', coalesce(b ->> 'about', ''))
    on conflict (name) do update set app = excluded.app, kind = excluded.kind, title = excluded.title, description = excluded.description, words = excluded.words,
      takes = excluded.takes, permissions = excluded.permissions, may = excluded.may, instead = excluded.instead, many = case when b ? 'many' then excluded.many else ai_abilities.many end,
      makes = case when b ? 'makes' then excluded.makes else ai_abilities.makes end, about = case when b ? 'about' then excluded.about else ai_abilities.about end;
  end loop;
  -- everything called aix_… that runs as the person may be called by them, and by nobody who isn't signed in
  for v_fn in select oid::regprocedure::text from pg_proc where pronamespace = 'public'::regnamespace and proname like 'aix\_%' and not prosecdef loop
    execute 'revoke execute on function ' || v_fn || ' from public, anon';
    execute 'grant execute on function ' || v_fn || ' to authenticated';
  end loop;
end;
$$;
-- what needs a yes never goes in a list, whoever marks it
alter table public.ai_abilities drop constraint if exists ai_abilities_many_do;
alter table public.ai_abilities add constraint ai_abilities_many_do check (many is null or kind = 'do');

-- The twelve. Before adding one: does it tell nobody, or only leave a line in the Inbox? Does its answer say what was there before? Never one that adds
-- money, gives access, decides, submits, or writes to people in somebody's name.
update public.ai_abilities set many = '{}' where name in ('record_watch', 'workbench_change_item', 'workbench_link_items', 'workbench_link_record', 'inventory_take', 'inventory_put_back', 'inventory_move',
  'inventory_save_part', 'inventory_save_lot', 'orders_budget_line', 'events_save_shift', 'sponsors_contact');
update public.ai_abilities set many = '{changes.ask_approval}' where name = 'workbench_change_item';
-- one entry is one shift: a repeat would make a whole series of each
update public.ai_abilities set many = '{repeat}' where name = 'events_save_shift';

-- What makes something new. Not what goes back and forth, and not "take one": said twice, that can be meant twice.
update public.ai_abilities a set makes = x.makes from (values ('workbench_create_items', ''), ('workbench_copy_item', ''), ('workbench_date', 'id'), ('workbench_team_date', 'id'), ('events_save', 'event'), ('events_save_shift', 'shift'),
  ('sponsors_contact', ''), ('sponsors_promise', 'id')) x(name, makes) where a.name = x.name;

-- Which record. An evaluation is never named in the log; GatorWire, the scope map, settings and somebody's own things have no number.
update public.ai_abilities a set about = x.about from (values
  ('record_watch', '*kind record'),
  ('events_answer_poll', 'poll poll'), ('events_assign', 'shift shift'), ('events_check_in', 'event event'), ('events_copy_schedule', 'schedule - $.id'), ('events_next_time', 'event event'), ('events_save', 'event event; event - $.id'),
  ('events_save_poll', 'poll poll; poll - $.id'), ('events_save_schedule', 'schedule schedule; schedule - $.id'), ('events_save_shift', 'shift shift; shift - $.id'), ('events_shift_answer', 'shift shift'), ('events_suggest_shifts', 'schedule schedule'),
  ('finances_add_link', 'purchase purchase'), ('finances_add_purchase', 'purchase - $.id'), ('finances_change_purchase', 'purchase id'),
  ('inventory_add_link', 'part part'), ('inventory_add_stock', 'part part'), ('inventory_correct', 'part part'), ('inventory_move', 'part part'), ('inventory_put_back', 'part part; used taken'), ('inventory_set_aside', 'part part'),
  ('inventory_take', 'part part'), ('inventory_undo', 'used id'), ('inventory_save_part', 'part part; part - $.sku'), ('inventory_save_supplier', 'part part; supplier id'), ('inventory_save_lot', 'lot id'), ('inventory_receive_order', 'order order'), ('inventory_restock', 'order - $.drafts[*].order'),
  ('orders_add_link', 'order order'), ('orders_answer', 'order order'), ('orders_arrived', 'order order'), ('orders_bought_add', 'order - $.order'), ('orders_budget_line', 'order order'), ('orders_change_draft', 'order order'),
  ('orders_fix_wording', 'order order'), ('orders_step', 'order order'), ('orders_submit', 'order order'), ('orders_watcher', 'order order'), ('orders_withdraw', 'order order'),
  ('workbench_about', 'space space'), ('workbench_add_link', 'item item; space space'), ('workbench_archive', 'item item'), ('workbench_ask_access', 'space space'), ('workbench_change_item', 'item id'), ('workbench_change_link', 'item item'),
  ('workbench_change_many', 'item ids'), ('workbench_copy_item', 'item - $.key'), ('workbench_create_items', 'item - $.key; item - $.items[*].key'), ('workbench_date', 'space space'), ('workbench_link_items', 'item item'), ('workbench_link_record', 'item item'),
  ('workbench_order', 'item item'), ('workbench_post_update', 'space space'), ('workbench_save_baseline', 'space space'), ('workbench_shift_dates', 'item ids; item - $.was[*].key'), ('workbench_sprint', 'space space'), ('workbench_undo_move', 'item item'), ('workbench_what_if', 'space space'),
  ('alumni_save_ask', 'item item'),
  ('sponsors_add_link', 'sponsor sponsor'), ('sponsors_claim', 'sponsor sponsor'), ('sponsors_contact', 'sponsor sponsor'), ('sponsors_note', 'sponsor sponsor'), ('sponsors_promise', 'sponsor sponsor'), ('sponsors_save', 'sponsor sponsor; sponsor - $.id'),
  ('sponsors_watcher', 'sponsor sponsor')) x(name, about) where a.name = x.name;

/** The same three for the everyday tools that change something. */
create or replace function public.ai_change_kind(p_tool text)
returns table(many text[], makes text, about text) language sql stable security definer set search_path = public, pg_temp
as $$
  select b.many, b.makes, b.about from ai_abilities b where b.name = p_tool and b.kind = 'do'
  union all
  select null, x.makes, x.about from (values ('comment', null, '*kind id'), ('create_item', '', 'item - $.key; item - $.items[*].key'), ('update_item', null, 'item id'), ('answer_event', null, 'event id'), ('create_order_draft', null, 'order - $.number'))
    x(name, makes, about) where x.name = p_tool
$$;

-- ---- The log: which record -----------------------------------------------------------------------------------------

alter table public.ai_log add column if not exists about text[] not null default '{}';
alter table public.ai_log add column if not exists batch bigint;
comment on column public.ai_log.about is 'What an AI changed: "item BAT-12", "sponsor <id>". A kind and a number or id, never a name or a text. Only its own person sees it.';
comment on column public.ai_log.batch is 'Entries of one list: the id of the call''s own line, which has its own id here.';

/** The records of one change, as "item BAT-12". Before the change with p_answer null (from the fields), else from its answer. As the person; {} when that isn't clear. */
create or replace function public.ai_about(p_about text, a jsonb, p_answer jsonb)
returns text[] language plpgsql stable set search_path = public, pg_temp
as $$
declare w text[]; k text; v_said text; v_out text[] := '{}'; v text; s text;
begin
  foreach s in array regexp_split_to_array(coalesce(p_about, ''), ';\s*') loop
    w := string_to_array(s, ' ');
    continue when cardinality(w) < 2 or cardinality(v_out) > 0 or (w[2] = '-') is distinct from (p_answer is not null);
    k := case when w[1] like '*%' then a ->> substr(w[1], 2) else w[1] end;
    for v_said in select x #>> '{}' from jsonb_path_query(coalesce(p_answer, '{}'), case when w[2] = '-' then w[3] else '$.none' end::jsonpath) x
      union all select x from jsonb_array_elements_text(case when p_answer is null then case jsonb_typeof(a -> w[2]) when 'array' then a -> w[2] when 'string' then jsonb_build_array(a -> w[2]) else '[]' end else '[]' end) x loop
      continue when btrim(coalesce(v_said, '')) = '';
      v := case when p_answer is not null then v_said
        when k = 'item' then (select key from pm_items where id = ai_item(v_said))
        when k = 'order' or (k = 'purchase' and v_said !~* '^[0-9a-f]{8}-') then (select coalesce(request_number, id::text) from requests where id = ai_order(v_said))
        when k = 'purchase' then v_said
        when k = 'part' then ai_part(v_said)::text
        when k = 'lot' then (select item_id::text from inventory_lots where id = v_said::uuid)
        when k = 'used' then (select min(item_id::text) from inventory_movements where op_id = v_said::uuid)
        when k = 'supplier' then (select item_id::text from inventory_supplier_parts where id = v_said::uuid)
        when k = 'sponsor' then ai_sponsor(v_said)::text
        when k = 'space' then (select key from pm_projects where id = ai_space(v_said))
        when k in ('event', 'shift', 'poll', 'schedule') then aix_ev_id(k, v_said)::text end;
      if k in ('lot', 'used', 'supplier') then k := 'part'; end if;
      if k = 'purchase' and v_said !~* '^[0-9a-f]{8}-' then k := 'order'; end if;
      -- a part's number is typed by people, so only one that looks like a number is kept
      if k = 'part' and v ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-' then v := (select case when sku ~ '^[A-Za-z]{0,6}[-_.]?\d[A-Za-z0-9._-]{0,30}$' then sku else id::text end from inventory_items where id = v::uuid); end if;
      if v is not null then v_out := v_out || (k || ' ' || v); end if;
    end loop;
  end loop;
  return v_out[1:50];
exception when others then return '{}';
end;
$$;

/** Writes the records on a line of the log that is still open. Anything that isn't a kind and a number is left out. */
create or replace function public.ai_log_about(p_log bigint, p_about text[])
returns void language sql security definer set search_path = public, pg_temp
as $$
  update ai_log set about = array(select x from unnest(p_about) x where x ~ '^(item|order|part|sponsor|event|shift|poll|schedule|space|purchase) [A-Za-z0-9._-]{1,60}$')
  where id = p_log and user_id = auth.uid() and client_id = left(ai_client(), 200) and ms is null
$$;

-- ---- The same new thing twice --------------------------------------------------------------------------------------

/** What an AI made in the last ten minutes, as a fingerprint of what was asked. Older ones count for nothing, and are deleted at anybody's next call or with the timed work (every half hour). */
create table if not exists public.ai_made (
  user_id uuid not null references public.profiles(id) on delete cascade,
  what    text not null,
  at      timestamptz not null default clock_timestamp(),
  about   text[] not null default '{}',
  primary key (user_id, what)
);
alter table public.ai_made enable row level security;
revoke all on public.ai_made from public, anon, authenticated;

create or replace function public.ai_makes(p_tool text, a jsonb)
returns text language sql stable security definer set search_path = public, pg_temp
as $$ select md5(p_tool || ' ' || jsonb_strip_nulls(a - 'again')::text) from ai_change_kind(p_tool) k where k.makes is not null and (k.makes = '' or coalesce(a ->> k.makes, '') = '') $$;

/** Null, or when the same was made and what it was: "2 minutes ago (BAT-12)". */
create or replace function public.ai_made_before(p_tool text, a jsonb)
returns text language sql volatile security definer set search_path = public, pg_temp
as $$
  select case when m.at >= now() then 'in this list already' when m.at > clock_timestamp() - interval '1 minute' then 'just now' when m.at > clock_timestamp() - interval '2 minutes' then '1 minute ago'
      else floor(extract(epoch from clock_timestamp() - m.at) / 60)::int || ' minutes ago' end
    || case when m.at < now() then coalesce(' (' || (select string_agg(split_part(x, ' ', 2), ', ') from unnest(m.about) x where split_part(x, ' ', 2) !~* '^[0-9a-f]{8}-') || ')', '') else '' end
  from ai_made m where m.user_id = auth.uid() and m.what = ai_makes(p_tool, a) and m.at > clock_timestamp() - interval '10 minutes'
$$;

create or replace function public.ai_made_note(p_tool text, a jsonb, p_about text[])
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare v text := ai_makes(p_tool, a);
begin
  if v is null or ai_client() is null then return; end if;
  insert into ai_made (user_id, what, about) values (auth.uid(), v, p_about) on conflict (user_id, what) do update set at = clock_timestamp(), about = excluded.about;
end;
$$;

-- ---- The door ----------------------------------------------------------------------------------------------------

/** A list with one entry is a change like any other, so it goes the way of one: emails, approvals and the answer too. */
create or replace function public.ai_single(p_tool text, a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := case when p_tool = 'do' then ai_entries(a) end;
begin
  if jsonb_typeof(v) = 'array' and jsonb_typeof(v -> 0) = 'object' and jsonb_array_length(v) = 1 and ai_fields(a) = '{}' and exists (select 1 from ai_change_kind(lower(btrim(a ->> 'name'))) k where k.many is not null) then
    return (a - 'list') || jsonb_build_object('fields', v -> 0);
  end if;
  return a;
end;
$$;

/** The entries of "do": a list, also when an app sends it as text. */
create or replace function public.ai_entries(a jsonb)
returns jsonb language plpgsql immutable set search_path = public, pg_temp
as $$
begin
  if jsonb_typeof(a -> 'list') = 'string' then return coalesce(nullif((a ->> 'list')::jsonb, 'null'), a -> 'list'); end if;
  return nullif(a -> 'list', 'null');
exception when others then return a -> 'list';
end;
$$;

/** How much work a list is: everything in the lists inside its entries (steps, labels, helpers), and one for every 1,000 characters. At most 60, or it could take too long. */
create or replace function public.ai_list_weight(p_list jsonb)
returns int language sql immutable set search_path = public, pg_temp
as $$ select coalesce(sum(jsonb_array_length(x)), 0)::int + length(p_list::text) / 1000 from jsonb_path_query(p_list, 'strict $[*].**') x where jsonb_typeof(x) = 'array' $$;

-- 173's, and: a list is checked as a whole here (is it marked, how long, is there room under the limits) and entry by entry in ai_many_begin;
-- the same new thing twice within ten minutes is asked about
create or replace function public.ai_begin(p_tool text, p_args jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_me uuid := auth.uid(); v_client text := ai_client(); v_min int; v_day int; v jsonb; v_code text := ''; v_error text; v_level text := ''; v_id bigint; v_list jsonb := case when p_tool = 'do' then ai_entries(p_args) end; n int := 0; v_made text;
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
    v_error := nullif(ai_args_problem(v -> 'tool', case when p_tool in ('look_up', 'do') then coalesce(p_args, '{}') || case when jsonb_typeof(p_args -> 'fields') = 'string' then jsonb_build_object('fields', ai_fields(p_args)) else '{}' end
      || case when v_list is not null then jsonb_build_object('list', v_list) else '{}' end else coalesce(p_args, '{}') end), '');
    if v_error is null and p_tool in ('look_up', 'do') then   -- 173: the ability is what counts, and what the log names
      v_tool := 'unknown';
      v_do := ai_ability(p_tool, p_args ->> 'name');
      v_tool := v_do ->> 'name';
      v_level := v_do ->> 'level';
      if v_list is not null then
        n := jsonb_array_length(v_list);
        if v_do -> 'many' = 'null' then v_error := v_tool || ' does one at a time: send "fields", not "list".' || case when v_do ->> 'kind' = 'prepare' then ' Each needs its own yes from the person.' else '' end;
        elsif n = 0 then v_error := 'The list is empty.';
        elsif ai_fields(p_args) <> '{}' then v_error := 'Send "fields" for one, or "list" for several, not both.';
        elsif n > 1 and ai_list_weight(v_list) > 60 then v_error := 'That is too much for one list, so nothing was changed: its steps, labels, helpers and long texts add up to ' || ai_list_weight(v_list) || ', and 60 is the most. Send it in smaller parts.';
        elsif v_min + n >= 60 or v_day + n >= 1000 then
          v_error := 'Each entry counts as a call: at most 60 in a minute and 1,000 in a day. There is room for ' || greatest(least(59 - v_min, 999 - v_day), 0) || ' now.' || case when v_day + n < 1000 then ' Wait a minute, or send fewer.' else '' end; v_code := 'limit'; n := 0;
        end if;
      else
        v_error := nullif(ai_args_problem(v_do -> 'takes', ai_fields(p_args)), '');
        if v_error is not null then v_error := v_error || ' ' || v_tool || ' takes: ' || left(ai_takes(v_do -> 'takes')::text, 3000); end if;
      end if;
    end if;
    if v_error is not null and v_code = '' then v_code := 'bad_args'; end if;
    if v_error is null and v_list is null and p_args -> 'again' is distinct from 'true' then
      v_made := ai_made_before(v_tool, case when p_tool = 'do' then ai_fields(p_args) else coalesce(p_args, '{}') end);
      if v_made is not null then v_error := 'The same was made ' || v_made || ', so nothing was made now. Look at that one first. If the person wants it once more, send this with "again": true.'; v_code := 'made'; end if;
    end if;
  exception when insufficient_privilege then
    get stacked diagnostics v_error = message_text, v_code = pg_exception_detail;
  end;
  delete from ai_log where user_id = v_me and at < now() - interval '180 days';
  delete from ai_made where at < now() - interval '10 minutes';
  insert into ai_log (user_id, client_id, tool, level, code) values (v_me, left(v_client, 200), v_tool, v_level, v_code) returning id into v_id;
  if v_error is not null then return jsonb_build_object('error', v_error, 'code', v_code); end if;
  if v_list is not null then
    update ai_log set batch = id where id = v_id;
    return jsonb_build_object('log', v_id, 'list', v_list);
  end if;
  return jsonb_build_object('log', v_id);
end;
$$;

/** One entry of a list at the door: its fields, as ai_begin checks those of a change of its own. Writes its line in the log, also when it is refused. */
create or replace function public.ai_many_begin(p_batch bigint, p_entry jsonb, p_again boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare h ai_log; b ai_abilities; v_error text; v_code text := ''; v_id bigint; k text;
begin
  select * into h from ai_log where id = p_batch and batch = id and user_id = auth.uid() and client_id = left(ai_client(), 200) and ms is null;
  if h.id is null or (select count(*) from ai_log where batch = p_batch) > 25 then raise exception 'Only from a list.'; end if;
  select * into b from ai_abilities where name = h.tool and many is not null;
  if b.name is null then raise exception 'Only from a list.'; end if;
  v_error := nullif(ai_args_problem(b.takes, p_entry), '');
  if v_error is not null then v_code := 'bad_args'; end if;
  if v_error is null then
    foreach k in array b.many loop
      if p_entry #> string_to_array(k, '.') is not null then v_error := '"' || k || '" isn''t for a list: do that one by itself.'; v_code := 'bad_args'; end if;
    end loop;
  end if;
  if v_error is null and not p_again then
    v_error := 'Made ' || ai_made_before(b.name, p_entry) || '.';
    if v_error is not null then v_code := 'made'; end if;
  end if;
  insert into ai_log (user_id, client_id, tool, level, code, batch, ms) values (h.user_id, h.client_id, h.tool, h.level, v_code, h.id, case when v_error is not null then 0 end) returning id into v_id;
  return jsonb_build_object('log', v_id) || case when v_error is not null then jsonb_build_object('error', v_error, 'code', v_code) else '{}' end;
end;
$$;

/** Our own sentences pass; the database's technical ones don't. */
create or replace function public.ai_error_said(p_state text, p_said text, p_detail text)
returns text language sql immutable set search_path = public, pg_temp
as $$
  select case when not (p_state = 'P0001' or p_state like 'OS%' or (p_state = '42501' and p_said !~* 'permission denied|row-level security')) then 'That didn''t work. Nothing was changed.'
    when p_said = 'Please fix the following:' then p_said || ' ' || replace(coalesce(p_detail, ''), E'\n', ' ') else p_said end   -- 168: the order form's list
$$;

alter table public.pm_notifications add column if not exists batch bigint;
comment on column public.pm_notifications.batch is 'News of one list (185): the lines with the same number are shown as one. Each keeps its own item, so what is shown is counted and named at that moment.';

/**
 * Tells people once about a list. The Inbox makes one line of everything somebody was given or that was changed at the same moment (105). The other kinds get
 * a number in common here, and my_updates_116 shows them as one line for each Space (mentions: one for the person). Messages about sponsors and shifts are
 * put together. Only what this very call wrote.
 */
create or replace function public.ai_many_tell()
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare g record;
begin
  if ai_client() is null then return; end if;
  update pm_notifications n set batch = x.batch from (
    select id, min(id) over w as batch, count(*) over w as n from pm_notifications
    where created_at = now() and read_at is null and kind in ('status', 'dependency', 'automation', 'mentioned')
    window w as (partition by user_id, kind, case when kind <> 'mentioned' then project_id end)) x where x.id = n.id and x.n > 1;
  for g in select recipient_id, channel, event, min(id) as id, count(*) as n, array_agg(id) as ids, string_agg(distinct payload ->> 'sponsor', ', ') as names, string_agg(payload ->> 'details', ' ' order by id) as said from notification_outbox
    where created_at = now() and status = 'pending' and event in ('sponsor_update', 'event_schedule', 'project_update') group by recipient_id, channel, event having count(*) > 1 loop
    update notification_outbox set payload = case when g.event = 'sponsor_update' then (payload - array['stage', 'amount', 'kind']) || jsonb_build_object('sponsor', g.n || ' sponsors', 'what', left('changes on ' || g.names, 600), 'path', '/sponsors')
      else payload || jsonb_build_object('what', g.n || case g.event when 'event_schedule' then ' changes to shifts' else ' changes in Workbench' end, 'details', left(g.said, 3000)) end where id = g.id;
    delete from notification_outbox where id = any(g.ids) and id <> g.id;
  end loop;
end;
$$;

/** "do" with a list of two or more (one is a single change, see ai_single). Runs as the person, each entry through ai_ability_run like a change of its own, and undone alone when it is refused. */
create or replace function public.ai_ability_many(a jsonb, p_batch bigint, p_list jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare
  v_name text := lower(btrim(a ->> 'name')); v_again boolean := coalesce(a -> 'again' = 'true', false); v_kind text := (select k.about from ai_change_kind(v_name) k); n int := jsonb_array_length(p_list);
  s jsonb; i int; b jsonb; v jsonb; v_about text[]; v_done jsonb := '[]'; v_no jsonb := '[]'; v_codes text[] := '{}'; v_error text; v_state text; v_more text; v_takes jsonb;
begin
  for s, i in select * from jsonb_array_elements(p_list) with ordinality loop
    b := ai_many_begin(p_batch, s, v_again);
    if b ? 'error' then
      v_no := v_no || jsonb_build_object('n', i, 'why', b -> 'error'); v_codes := v_codes || (b ->> 'code');
      continue;
    end if;
    begin
      perform set_config('pm.quiet', '1', true);   -- no email for each, as when a page changes several items
      v_about := ai_about(v_kind, s, null);
      v := ai_ability_run('do', jsonb_build_object('name', v_name, 'fields', s));
      if v_about = '{}' then v_about := ai_about(v_kind, s, v); end if;
      perform ai_log_about((b ->> 'log')::bigint, v_about);
      perform ai_made_note(v_name, s, v_about);
      v_done := v_done || (jsonb_build_object('n', i) || (v - array['link', 'key']));
      perform ai_end((b ->> 'log')::bigint, true, '{}');
    exception when others then
      get stacked diagnostics v_error = message_text, v_state = returned_sqlstate, v_more = pg_exception_detail;
      v_no := v_no || jsonb_build_object('n', i, 'why', ai_error_said(v_state, v_error, v_more)); v_codes := v_codes || 'failed'::text;
      perform ai_end((b ->> 'log')::bigint, false, null);
    end;
  end loop;
  perform set_config('pm.quiet', '', true);
  perform ai_many_tell();
  if 'bad_args' = any(v_codes) then select ai_takes(ai_ability('do', v_name) -> 'takes') into v_takes; end if;
  return jsonb_strip_nulls(jsonb_build_object(
    'says', jsonb_array_length(v_done) || ' of ' || n || ' done.' || case when v_no = '[]' then '' else ' "refused" says which not, by their place in the list, and why. Nothing was changed for those.' || case when v_done <> '[]' then ' The rest stays done: send only the refused ones again.' else '' end end
      || case when 'made' = any(v_codes) then ' To make what was made already once more, send only that with "again": true.' else '' end,
    'refused', (select jsonb_agg(jsonb_build_object('n', x.ns, 'why', x.why) order by x.first) from (select case when count(*) = 1 then min((r ->> 'n')::int)::text else string_agg(r ->> 'n', ', ' order by (r ->> 'n')::int) end as ns, r ->> 'why' as why, min((r ->> 'n')::int) as first
      from jsonb_array_elements(v_no) r group by r ->> 'why') x),
    'takes', v_takes)) || jsonb_build_object('did', v_done);
end;
$$;

-- ---- What an AI changed ----------------------------------------------------------------------------------------------

/** Own changes only, the last first: of a list one row with how many were refused. For Your AI and "my_ai_changes". */
create or replace function public.ai_my_changes(p jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_off jsonb := case when ai_client() is null then '[]' else ai_team() -> 'apps_off' end; v_most int := 50 + ai_skip(p);
begin
  if ai_client() is null then perform ai_website_open(); else perform ai_need('look_up'); end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('at', x.at, 'ai', x.ai, 'tool', x.tool, 'title', x.title, 'times', x.n, 'refused', x.refused, 'about', x.about, 'of', x.total) order by x.id desc), '[]') from (
    select g.id, g.at, g.ai, g.tool, g.title, g.n, g.refused, count(*) over () as total,
      (select coalesce(jsonb_agg(z.y order by z.o), '[]') from (select y, min(e.id) as o from ai_log e, unnest(e.about) y where e.user_id = auth.uid() and coalesce(e.batch, e.id) = g.one group by y) z) as about
    from (select coalesce(l.batch, l.id) as one, max(l.id) as id, max(l.at) as at, max(coalesce(c.name, '')) as ai, l.tool, max(coalesce(b.title, t.x ->> 'title')) as title, count(*) as n, count(*) filter (where not l.ok) as refused
      from ai_log l left join ai_connections c on c.user_id = l.user_id and c.client_id = l.client_id left join ai_abilities b on b.name = l.tool left join (select x from jsonb_array_elements(ai_catalog()) x) t on t.x ->> 'name' = l.tool
      where l.user_id = auth.uid() and l.at > now() - interval '180 days' and l.level <> 'read' and (b.kind = 'do' or (b.name is null and t.x is not null and l.tool not like 'request\_%' and l.tool <> 'do'))
        and (l.batch is distinct from l.id or not l.ok) and not v_off ? coalesce(b.app, t.x ->> 'app')
        and not exists (select 1 from unnest(l.about) y where v_off ? case split_part(y, ' ', 1) when 'item' then 'projects' when 'space' then 'projects' when 'order' then 'orders' when 'part' then 'inventory' when 'sponsor' then 'sponsors' when 'purchase' then 'finances' else 'events' end)
        and (coalesce(p ->> 'from', '') = '' or os_day(l.at) >= (p ->> 'from')::date) and (coalesce(p ->> 'to', '') = '' or os_day(l.at) <= (p ->> 'to')::date)
      group by 1, l.tool) g
    order by g.id desc limit v_most) x);
end;
$$;

create or replace function public.aix_my_ai_changes(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return ai_list('changes', (select jsonb_agg(ai_lean(jsonb_build_object('at', ai_when((x ->> 'at')::timestamptz), 'by', x -> 'ai', 'what', x -> 'title', 'records', (select string_agg(y, ', ') from jsonb_array_elements_text(x -> 'about') y),
      'times', case when x -> 'times' <> '1' then x -> 'times' end, 'refused', case when x -> 'refused' <> '0' then x -> 'refused' end)) || jsonb_build_object('of', x -> 'of') order by n)
    from jsonb_array_elements(ai_my_changes(a)) with ordinality y(x, n)), a) || '{"says": "Only which record, not what was changed in it: that is in the record''s own History."}';
end;
$$;

-- 173's, and: what it changed, with the records, and apart from that what it only looked at or prepared
create or replace function public.ai_log_recent()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_mine jsonb;
begin
  perform ai_website_open();
  select coalesce(jsonb_agg(jsonb_build_object('at', l.at, 'ai', coalesce(c.name, ''), 'tool', l.tool, 'level', l.level, 'ok', l.ok, 'title', (select case b.kind when 'prepare' then 'Prepared: ' else '' end || b.title from ai_abilities b where b.name = l.tool)) order by l.id desc), '[]') into v_mine
    from (select * from ai_log where user_id = auth.uid() and at > now() - interval '180 days' and batch is distinct from id order by at desc limit 50) l left join ai_connections c on c.user_id = l.user_id and c.client_id = l.client_id;
  return jsonb_build_object(
    'mine', v_mine,   -- the page as it was until now; one that is open can still ask for it
    'changes', (select coalesce(jsonb_agg((x - array['of', 'about']) || jsonb_build_object('about', (select coalesce(jsonb_agg(ai_about_shown(y) order by n), '[]') from jsonb_array_elements_text(x -> 'about') with ordinality z(y, n))) order by o), '[]')
      from jsonb_array_elements(ai_my_changes('{}')) with ordinality q(x, o) where o <= 50),
    'looked', (select coalesce(jsonb_agg(jsonb_build_object('at', l.at, 'ai', coalesce(c.name, ''), 'tool', l.tool, 'level', l.level, 'ok', l.ok, 'title', case b.kind when 'prepare' then 'Prepared: ' else '' end || b.title) order by l.id desc), '[]')
      from (select e.* from ai_log e left join ai_abilities z on z.name = e.tool where e.user_id = auth.uid() and e.at > now() - interval '180 days' and (e.level in ('read', '') or z.kind = 'prepare' or e.tool like 'request\_%' or e.tool in ('do', 'unknown')) order by e.id desc limit 50) l
      left join ai_connections c on c.user_id = l.user_id and c.client_id = l.client_id left join ai_abilities b on b.name = l.tool),
    'team', case when has_permission('site.admin') then (select coalesce(jsonb_agg(x order by x ->> 'name'), '[]') from (
      select jsonb_build_object('name', p.full_name, 'connections', (select count(*) from ai_connections c where c.user_id = p.id and c.revoked_at is null),
        'calls_today', count(l.id) filter (where os_day(l.at) = os_today()), 'calls_week', count(l.id), 'refused_week', count(l.id) filter (where not l.ok),
        'last_used', (select max(at) from ai_log z where z.user_id = p.id and z.at > now() - interval '180 days')) as x
      from profiles p left join ai_log l on l.user_id = p.id and l.at > now() - interval '7 days'
      where exists (select 1 from ai_connections c where c.user_id = p.id) group by p.id, p.full_name) y) end);
end;
$$;

/** One record of the log for the page: its number, or what kind of thing it is when it has none, and its address. */
create or replace function public.ai_about_shown(p text)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_strip_nulls(jsonb_build_object('kind', k, 'number', case when v !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-' then v end, 'link', case k
    when 'item' then 'projects/#/projects/item/' || v when 'order' then 'orders/#/requests/' || v when 'space' then 'projects/#/projects/p/' || v when 'sponsor' then 'sponsors/#/sponsors/' || v
    when 'event' then 'events/#/events/e/' || v when 'poll' then 'events/#/events/poll/' || v when 'schedule' then 'events/#/events/s/' || v
    when 'shift' then 'events/#/events/s/' || (select schedule_id from ev_events where id::text = v)
    when 'part' then 'inventory/#/inventory/items/' || (select id from inventory_items where id::text = v or sku = v limit 1) end))
  from (select split_part(p, ' ', 1) as k, substr(p, strpos(p, ' ') + 1) as v) x
$$;

select public.ai_abilities_add($json$[
 {"name": "my_ai_changes", "app": "", "kind": "read", "title": "What their AI changed", "description": "What this person's AIs changed on one.solar, the last first: when, what kind of change, and which records by number. Kept for 180 days.",
  "words": "ai did you do change changed history log undo mistake yesterday today what have", "props": {"from": {"type": "string", "format": "date"}, "to": {"type": "string", "format": "date"}, "limit": {"type": "integer", "min": 1, "max": 50}, "skip": {"type": "integer"}}}
]$json$);

-- ---- In place ----------------------------------------------------------------------------------------------------------

do $patch$
declare p record; v text;
begin
  for p in select * from (values
    ('public.ai_catalog()', $x$waits until the person confirms it on the website.","props":{"name":{"type":"string","maxLength":80},"fields":{"type":"object","any":true}}$x$,
      $x$waits until the person confirms it on the website.","props":{"name":{"type":"string","maxLength":80},"fields":{"type":"object","any":true},"list":{"type":"array","maxItems":25,"items":{"any":true},"description":"Up to 25 times fields at once, where abilities says so"},"again":{"type":"boolean","quiet":true}}$x$),
    ('public.ai_catalog()', $x$"assignee":{"type":"string","maxLength":200,"description":"Full name, email or me"}},"required":["title"]}$x$, $x$"assignee":{"type":"string","maxLength":200,"description":"Full name, email or me"},"again":{"type":"boolean","quiet":true}},"required":["title"]}$x$),
    -- the Inbox: one line for what a list told somebody, and only about items this person can open now. One query, as before; the count of unread ones is of what it shows
    ('public.my_updates_116()', $x$else n.id::text end as grp$x$, $x$when n.batch is not null then 'list|' || n.batch else n.id::text end as grp$x$),
    ('public.my_updates_116()', $x$select n.*, i.key as item_key, i.title as item_title,$x$, $x$select n.*,$x$),
    ('public.my_updates_116()', $x$ and i.id is not null then n.kind$x$, $x$ and n.item_id is not null then n.kind$x$),
    ('public.my_updates_116()', $x$from (select * from pm_notifications where user_id = me order by read_at is null desc, id desc limit 1000) n
      left join pm_items i on i.id = n.item_id),$x$, $x$from (select p.*, i.key as item_key, i.title as item_title from pm_notifications p left join pm_items i on i.id = p.item_id
        where p.user_id = me and (p.item_id is null or i.id is not null) order by p.read_at is null desc, p.id desc limit 1000) n),$x$),
    ('public.my_updates_116()', $x$at, unread, case when n > 1 then list end as list$x$, $x$at, unread, case when n > 1 then list end as list, case when n > 1 then ids end as ids$x$),
    ('public.my_updates_116()', $x$jsonb_agg(jsonb_build_object('title', item_key$x$, $x$jsonb_agg('n' || id order by id) as ids, jsonb_agg(jsonb_build_object('title', item_key$x$),
    ('public.my_updates_116()', $x$jsonb_build_object('title', item_key || ' · ' || item_title,$x$, $x$jsonb_build_object('title', item_key || ' · ' || case when kind in ('status', 'dependency', 'automation') then title else item_title end,$x$),
    ('public.my_updates_116()', $x$ || ' gave you ' || n || ' items'$x$, $x$ || ' gave you ' || n || ' items'
                  when kind = 'mentioned' then coalesce(nullif(actor_name, ''), 'Someone') || ' mentioned you on ' || n || ' items' when kind = 'status' then n || ' items were moved'
                  when kind = 'dependency' then 'News about ' || n || ' of your items' when kind = 'automation' then n || ' messages from a Space''s rules'$x$),
    ('public.my_updates_read(text[])', $x$    or (n.kind in ('assigned', 'updated') and exists$x$, $x$    or 'n' || n.batch = any(p_ids) or (n.batch is not null and exists (select 1 from pm_notifications f where f.user_id = auth.uid() and 'n' || f.id = any(p_ids) and f.batch = n.batch))
    or (n.kind in ('assigned', 'updated') and exists$x$),
    -- later news about an item isn't written over its place in such a line
    ('public.pmx_notify(uuid[], text, uuid, text, text)', $x$and read_at is null and created_at > now() - interval '10 minutes'$x$, $x$and read_at is null and batch is null and created_at > now() - interval '10 minutes'$x$),
    -- the runner: a list, and which record
    ('public.ai_run(text, jsonb)', $x$declare b jsonb := ai_begin(p_tool, p_args); a jsonb := coalesce(p_args, '{}');$x$, $x$declare a jsonb := ai_single(p_tool, coalesce(p_args, '{}')); b jsonb := ai_begin(p_tool, a);$x$),
    ('public.ai_work_told(uuid)', $x$|| ' was told.' end$x$, $x$|| case when current_setting('pm.quiet', true) = '1' then ' was told in their Inbox.' else ' was told.' end end$x$),
    ('public.ai_run(text, jsonb)', $x$when p_tool in ('look_up', 'do') then ai_ability_run(p_tool, a)$x$, $x$when b ? 'list' then ai_ability_many(a, (b ->> 'log')::bigint, b -> 'list')
              when p_tool in ('look_up', 'do') then ai_ability_run(p_tool, a)$x$),
    ('public.ai_run(text, jsonb)', $x$v_list text;$x$, $x$v_list text; v_tool text := case when p_tool = 'do' then lower(btrim(a ->> 'name')) else p_tool end; f jsonb := case when p_tool = 'do' then ai_fields(a) else a end; v_kind text; v_about text[];$x$),
    ('public.ai_run(text, jsonb)', $x$    v := case when p_tool = 'abilities'$x$, $x$    if p_tool !~ '^(look_up|request_)' and not b ? 'list' then select k.about into v_kind from ai_change_kind(v_tool) k; end if;
    if v_kind is not null then v_about := ai_about(v_kind, f, null); end if;
    v := case when p_tool = 'abilities'$x$),
    ('public.ai_run(text, jsonb)', $x$    if strpos(v::text, '(picture:') > 0$x$, $x$    if v_kind is not null then   -- the log keeps the record's number, and what was made is remembered for ten minutes
      if v_about = '{}' then v_about := ai_about(v_kind, f, v); end if;
      perform ai_log_about((b ->> 'log')::bigint, v_about);
      perform ai_made_note(v_tool, f, v_about);
    end if;
    if strpos(v::text, '(picture:') > 0$x$),
    ('public.ai_run(text, jsonb)', $x$    if not (v_state = 'P0001' or v_state like 'OS%' or (v_state = '42501' and v_error !~* 'permission denied|row-level security')) then v_error := 'That didn''t work. Nothing was changed.';
    elsif v_error = 'Please fix the following:' then v_error := v_error || ' ' || replace(v_list, E'\n', ' '); end if;   -- 168: the order form's list$x$, $x$    v_error := ai_error_said(v_state, v_error, v_list);$x$),
    -- "abilities" says which take a list
    ('public.ai_abilities_find(jsonb)', $x$'what', b ->> 'description')$x$, $x$'what', b ->> 'description', 'list', case when jsonb_typeof(b -> 'many') = 'array' then 'up to 25 sets of these fields at once' end)$x$),
    -- half a year is half a year, also for somebody whose AI doesn't call any more
    ('public.person_details_expire()', $x$  update notification_outbox set email = ''$x$, $x$  delete from ai_log where at < now() - interval '180 days';
  delete from ai_made where at < now() - interval '10 minutes';
  update notification_outbox set email = ''$x$),
    -- what was there before, where the answer didn't say it
    ('public.aix_record_watch(jsonb)', $x$declare r jsonb := ai_work_record(a ->> 'kind', a ->> 'record');$x$, $x$declare r jsonb := ai_work_record(a ->> 'kind', a ->> 'record'); v_was boolean;$x$),
    ('public.aix_record_watch(jsonb)', $x$  perform os_watch($x$, $x$  v_was := case r ->> 'kind' when 'request' then exists (select 1 from request_watchers where request_id = (r ->> 'id')::uuid and user_id = auth.uid())
    when 'sponsor' then exists (select 1 from sponsor_watchers where card_id = (r ->> 'id')::uuid and user_id = auth.uid()) else exists (select 1 from pm_people where item_id = (r ->> 'id')::uuid and user_id = auth.uid() and kind = 'watch') end;
  perform os_watch($x$),
    ('public.aix_record_watch(jsonb)', $x$else ' any more.' end)$x$, $x$else ' any more.' end, 'was', case when v_was then 'watching' else 'not watching' end)$x$),
    ('public.aix_workbench_link_items(jsonb)', $x$v uuid;$x$, $x$v uuid; d pm_deps;$x$),
    ('public.aix_workbench_link_items(jsonb)', $x$  perform ai_team_only();$x$, $x$  perform ai_team_only();
  select * into d from pm_deps where from_item = v_from and to_item = v_to;$x$),
    ('public.aix_workbench_link_items(jsonb)', $x$|| ' any more.');$x$, $x$|| ' any more.', 'was', jsonb_build_object('kind', d.kind, 'days', d.lag_days));$x$),
    ('public.aix_workbench_link_items(jsonb)', $x$|| ' now.');$x$, $x$|| ' now.', 'was', case when d.id is null then to_jsonb('not waiting'::text) else jsonb_build_object('kind', d.kind, 'days', d.lag_days) end);$x$),
    ('public.aix_workbench_link_record(jsonb)', $x$v_found jsonb; f pm_refs;$x$, $x$v_found jsonb; f pm_refs; v_was jsonb;$x$),
    ('public.aix_workbench_link_record(jsonb)', $x$  select * into f from pm_refs where item_id = i and kind = k and ref_id = v_id;$x$, $x$  select * into f from pm_refs where item_id = i and kind = k and ref_id = v_id;
  v_was := case when f.id is null then to_jsonb('not linked'::text) else ai_lean(jsonb_build_object('linked', true, 'note', f.note, 'quantity', f.qty)) end;$x$),
    ('public.aix_workbench_link_record(jsonb)', $x$|| upper(a ->> 'item') || '.');$x$, $x$|| upper(a ->> 'item') || '.', 'was', v_was);$x$),
    ('public.aix_workbench_link_record(jsonb)', $x$(a ->> 'quantity') else '' end || '.');$x$, $x$(a ->> 'quantity') else '' end || '.', 'was', v_was);$x$),
    ('public.aix_inventory_take(jsonb)', $x$v_still jsonb;$x$, $x$v_still jsonb; v_was numeric;$x$),
    ('public.aix_inventory_take(jsonb)', $x$  v_part := ai_part(a ->> 'part');$x$, $x$  v_part := ai_part(a ->> 'part'); v_was := ai_part_usable(v_part);$x$),
    ('public.aix_inventory_take(jsonb)', $x$|| '.', r, v_op);$x$, $x$|| '.', r, v_op) || jsonb_build_object('was', v_was);$x$),
    ('public.aix_inventory_put_back(jsonb)', $x$v_out numeric;$x$, $x$v_out numeric; v_was numeric;$x$),
    ('public.aix_inventory_put_back(jsonb)', $x$  r := inventory_return($x$, $x$  v_was := ai_part_usable(v_part);
  r := inventory_return($x$),
    ('public.aix_inventory_put_back(jsonb)', $x$|| '.', r, v_op);$x$, $x$|| '.', r, v_op) || jsonb_build_object('was', v_was);$x$),
    ('public.aix_inventory_move(jsonb)', $x$|| '.', r, v_op);$x$, $x$|| '.', r, v_op) || jsonb_build_object('was', (select name from inventory_locations where id = (w ->> 'place')::uuid));$x$),
    ('public.aix_orders_budget_line(jsonb)', $x$'was', v_was)$x$, $x$'was', coalesce(nullif(v_was, ''), 'no budget line'))$x$),
    ('public.aix_events_save_shift(jsonb)', $x$'place', e.location, 'notes', e.notes))$x$, $x$'place', e.location, 'notes', e.notes, 'roles', v_rule))$x$),
    ('public.aix_events_save_shift(jsonb)', $x$    v := aix_ev_shift_fields(a, e);$x$, $x$    v := aix_ev_shift_fields(a, e);
    if a ? 'roles' then select jsonb_agg(jsonb_build_object('role', z.name, 'at_least', z.min_people, 'most', z.max_people) order by z.sort) into v_rule from ev_shift_roles z where z.event_id = e.id; end if;$x$),
    ('public.aix_sponsors_contact(jsonb)', $x$c sponsor_cards;$x$, $x$c sponsor_cards; o sponsor_cards;$x$),
    ('public.aix_sponsors_contact(jsonb)', $x$  perform log_sponsor_contact($x$, $x$  select * into o from sponsor_cards where id = v_id;
  perform log_sponsor_contact($x$),
    ('public.aix_sponsors_contact(jsonb)', $x$'stage', (select label from ai_stages() where key = c.stage))$x$, $x$'stage', (select label from ai_stages() where key = c.stage), 'was', ai_lean(jsonb_build_object('stage', (select label from ai_stages() where key = o.stage), 'last_contacted', coalesce(o.contacted_on::text, 'never'), 'follow_up', case when v_next then coalesce(o.follow_up::text, 'none') end)))$x$)
    ) x(fn, was, becomes)
  loop
    v := replace(pg_get_functiondef(p.fn::regprocedure), E'\r', '');
    p.was := replace(p.was, E'\r', '');
    if (length(v) - length(replace(v, p.was, ''))) / length(p.was) <> 1 then raise exception '%: this isn''t there once: %', p.fn, p.was; end if;
    execute replace(v, p.was, replace(p.becomes, E'\r', ''));
  end loop;
end $patch$;

revoke execute on function public.ai_abilities_add(jsonb), public.ai_list_weight(jsonb), public.ai_makes(text, jsonb), public.ai_made_before(text, jsonb), public.ai_about_shown(text) from public, anon, authenticated;
revoke execute on function public.ai_change_kind(text), public.ai_entries(jsonb), public.ai_single(text, jsonb), public.ai_about(text, jsonb, jsonb), public.ai_log_about(bigint, text[]), public.ai_made_note(text, jsonb, text[]), public.ai_begin(text, jsonb), public.ai_many_begin(bigint, jsonb, boolean),
  public.ai_error_said(text, text, text), public.ai_many_tell(), public.ai_ability_many(jsonb, bigint, jsonb), public.ai_my_changes(jsonb), public.ai_log_recent() from public, anon;
grant execute on function public.ai_change_kind(text), public.ai_entries(jsonb), public.ai_single(text, jsonb), public.ai_about(text, jsonb, jsonb), public.ai_log_about(bigint, text[]), public.ai_made_note(text, jsonb, text[]), public.ai_begin(text, jsonb), public.ai_many_begin(bigint, jsonb, boolean),
  public.ai_error_said(text, text, text), public.ai_many_tell(), public.ai_ability_many(jsonb, bigint, jsonb), public.ai_my_changes(jsonb), public.ai_log_recent() to authenticated;

select public.migration_done(185, '185_ai_many.sql');
