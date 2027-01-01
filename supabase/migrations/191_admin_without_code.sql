select public.migration_begin(191);

-- =============================================================================
-- More of Admin without code, and History can put back every kind of settings
-- =============================================================================
-- * Three new groups of settings, each with its standard in the website's code. What nobody changed isn't here: empty is standard.
--     first_week   { role: text }   "Your first week" in Help                    roles.edit
--     accounts     { list: [{ key, name, note }] }   New season, last step        seasons.manage
--     ai_steps     { list: ["chatgpt" | { key, name, open, steps, use, note }] }  site.admin
-- * Settings that have a function of their own (sponsors, inventory, sgaa, gatorwire, ai) go back through that function, with its checks:
--   whoever may save them may put them back, nobody else.
-- * The team's own logo is also kept as a picture with an address (appearance.logoMail), because emails and Teams can't show the one in the settings.

-- ---- Checks ------------------------------------------------------------------------------------------------------------

create or replace function public.validate_first_week(p jsonb)
returns void language plpgsql immutable set search_path = public, pg_temp
as $$
declare r record;
begin
  for r in select k, v from jsonb_each(p) e(k, v) loop
    if r.k !~ '^[a-z0-9_]{1,60}$' or jsonb_typeof(r.v) <> 'string' or btrim(r.v #>> '{}') = '' then raise exception 'A first week is a text for one role.'; end if;
    if length(r.v #>> '{}') > 5000 then raise exception 'A first week can have 5,000 characters.'; end if;
  end loop;
end;
$$;

create or replace function public.validate_season_accounts(p jsonb)
returns void language plpgsql immutable set search_path = public, pg_temp
as $$
declare a jsonb; v_list jsonb := p -> 'list';
begin
  if p = '{}' then return; end if;
  if p - 'list' <> '{}' or jsonb_typeof(v_list) is distinct from 'array' then raise exception 'The accounts must be a list.'; end if;
  if jsonb_array_length(v_list) not between 1 and 20 then raise exception 'The list needs 1 to 20 accounts.'; end if;
  for a in select * from jsonb_array_elements(v_list) loop
    if jsonb_typeof(a) <> 'object' or a - '{key,name,note}'::text[] <> '{}' or coalesce(a ->> 'key', '') !~ '^[a-z0-9-]{1,40}$'
      or jsonb_typeof(a -> 'name') is distinct from 'string' or coalesce(jsonb_typeof(a -> 'note'), 'string') <> 'string' then raise exception 'Each account needs a name.'; end if;
    if length(btrim(a ->> 'name')) not between 1 and 60 then raise exception 'An account''s name has 1 to 60 characters.'; end if;
    if length(a ->> 'note') > 120 then raise exception 'The line beside an account can have 120 characters.'; end if;
  end loop;
  if (select count(distinct x ->> 'key') <> count(*) or count(distinct lower(btrim(x ->> 'name'))) <> count(*) from jsonb_array_elements(v_list) x) then raise exception 'Two accounts have the same name.'; end if;
end;
$$;

create or replace function public.validate_ai_steps(p jsonb)
returns void language plpgsql immutable set search_path = public, pg_temp
as $$
declare a jsonb; k text; v_list jsonb := p -> 'list';
begin
  if p = '{}' then return; end if;
  if p - 'list' <> '{}' or jsonb_typeof(v_list) is distinct from 'array' then raise exception 'The AIs must be a list.'; end if;
  if jsonb_array_length(v_list) not between 1 and 12 then raise exception 'The list needs 1 to 12 AIs.'; end if;
  for a in select * from jsonb_array_elements(v_list) loop
    if jsonb_typeof(a) = 'string' then   -- as it comes
      if a #>> '{}' !~ '^[a-z0-9-]{1,40}$' then raise exception 'Each AI needs a name.'; end if;
      continue;
    end if;
    if jsonb_typeof(a) <> 'object' or a - '{key,name,open,steps,use,note}'::text[] <> '{}' or coalesce(a ->> 'key', '') !~ '^[a-z0-9-]{1,40}$' then raise exception 'Each AI needs a name.'; end if;
    foreach k in array array['name', 'open', 'steps', 'use', 'note'] loop
      if jsonb_typeof(a -> k) is distinct from 'string' then raise exception 'What an AI says has to be text.'; end if;
    end loop;
    if length(btrim(a ->> 'name')) not between 1 and 40 then raise exception 'An AI''s name has 1 to 40 characters.'; end if;
    if a ->> 'open' <> '' and (length(a ->> 'open') > 300 or a ->> 'open' !~* '^https://[a-z0-9][^[:space:][:cntrl:]"''<>\\]*$') then raise exception 'The address of % must start with https://', a ->> 'name'; end if;
    if btrim(a ->> 'steps') = '' then raise exception 'Write the steps for %.', a ->> 'name'; end if;
    if length(a ->> 'steps') > 3000 or length(a ->> 'use') > 300 or length(a ->> 'note') > 600 then raise exception 'The text for % is too long.', a ->> 'name'; end if;
  end loop;
  if (select count(distinct coalesce(x ->> 'key', x #>> '{}')) <> count(*) from jsonb_array_elements(v_list) x) then raise exception 'An AI is on the list twice.'; end if;
end;
$$;

-- ---- Putting an earlier version back -----------------------------------------------------------------------------------

/** p_old over p_now: what only p_now has stays, at every level. */
create or replace function public.settings_over(p_now jsonb, p_old jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select case when jsonb_typeof(p_now) = 'object' and jsonb_typeof(p_old) = 'object'
  then p_now || coalesce((select jsonb_object_agg(k, case when p_now ? k then settings_over(p_now -> k, v) else v end) from jsonb_each(p_old) e(k, v)), '{}') else p_old end $$;

/** Was this version saved before that update? p_update: its file's name without the number. */
create or replace function public.settings_before_update(p_at timestamptz, p_update text)
returns boolean language sql stable set search_path = public, pg_temp
as $$ select coalesce((select p_at < applied_at from schema_migrations where name ~ ('^\d+_' || p_update || '\.sql$')), false) $$;

/** What a version of the settings puts back, as it would be saved now. What it doesn't have yet stays as it is now:
      - a part of the settings (in Notifications also one message, or one way to send it), and the order form's Budget line;
      - a permission nobody had in any version up to it: whoever has it today keeps it. Roles made since then keep theirs too.
    The approval rules come back without their budgets: today's stay.
    Where empty means standard (the version is empty, or one of the kinds below) it is standard again. AI access and push themselves stay on or off. */
create or replace function public.settings_version_value(h settings_history)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := h.value; n jsonb; f jsonb;
begin
  if h.key = 'permissions' then
    return (select coalesce(jsonb_object_agg(r.key, (select coalesce(jsonb_agg(p.key order by p.key), '[]') from permissions p
        where v -> r.key ? p.key or (exists (select 1 from role_permissions t where t.role = r.key and t.permission = p.key)
          and not exists (select 1 from settings_history o, jsonb_each(o.value) e where o.key = 'permissions' and o.id <= h.id and e.value ? p.key)))), '{}')
      from roles r where v ? r.key);
  end if;
  n := coalesce((select value from app_settings where key = h.key), '{}');
  if h.key in ('first_week', 'accounts', 'ai_steps', 'gatorwire') then return v;
  elsif h.key = 'notifications' then
    return n || v || (select coalesce(jsonb_object_agg(k, settings_over(n -> k, v -> k)), '{}') from unnest('{events,templates}'::text[]) k where n ? k and v ? k)
      || case when n ? 'push' then jsonb_build_object('push', n -> 'push') else '{}' end;
  elsif h.key = 'workflow' then   -- only the approval rules: budgets have a history of their own, in Finances
    return (n || v) - 'budgets' || case when n ? 'budgets' then jsonb_build_object('budgets', n -> 'budgets') else '{}' end;
  elsif h.key = 'ai' then return n || v || jsonb_build_object('on', coalesce(n -> 'on', 'false'));
  elsif h.key = 'appearance' then
    if not v ? 'signIn' and n ? 'signIn' and settings_before_update(h.changed_at, 'sign_in_page') then v := v || jsonb_build_object('signIn', n -> 'signIn'); end if;
    if h.value = '{}' then return v; end if;
    return (n - '{signIn,logoMail}'::text[]) || v   -- the picture for messages belongs to its logo
      || case when not v ? 'logoMail' and n ? 'logoMail' and v -> 'logo' = n -> 'logo' then jsonb_build_object('logoMail', n -> 'logoMail') else '{}' end;
  elsif v = '{}' then return v;
  end if;
  if h.key = 'form' and settings_before_update(h.changed_at, 'budget_line') and not coalesce(v -> 'requestFields' @> '[{"key": "budget_line"}]', true) then
    select x into f from jsonb_array_elements(n -> 'requestFields') x where x ->> 'key' = 'budget_line';
    if f is not null then
      v := jsonb_set(v, '{requestFields}', (select jsonb_agg(x order by i, second) from (
        select x, i, 0 as second from jsonb_array_elements(v -> 'requestFields') with ordinality y(x, i)
        union all select f, i, 1 from jsonb_array_elements(v -> 'requestFields') with ordinality y(x, i) where x ->> 'key' = 'subsystem') z));
    end if;
  end if;
  return n || v;
end;
$$;

/** A rule about a budget category that is gone would never match: "the rule \"X\" …", or null. Categories: the budget's, and the answers budgets go by. */
create or replace function public.settings_rule_without_category()
returns text language sql stable set search_path = public, pg_temp
as $$
  with w as (select value v, coalesce(value -> 'budgets', '{}') b from app_settings where key = 'workflow'),
  f as (select x ->> 'key' as key, x ->> 'type' as type, case x ->> 'key' when 'subsystem' then s.value -> 'subsystems' when 'priority' then s.value -> 'priorities' else x -> 'options' end as options
    from app_settings s, jsonb_array_elements(s.value -> 'requestFields') y(x) where s.key = 'form'),
  asked as (select r ->> 'name' as rule, r -> 'when' ->> 'field' as field, c, i
    from w, jsonb_array_elements(case when jsonb_typeof(v -> 'rules') = 'array' then v -> 'rules' else '[]' end) with ordinality y(r, i),
      jsonb_array_elements_text(case when jsonb_typeof(r -> 'when' -> 'value') = 'array' then r -> 'when' -> 'value' else jsonb_build_array(r -> 'when' -> 'value') end) z(c)
    where coalesce(r -> 'when' ->> 'op', 'equals') in ('equals', 'notEquals', 'isOneOf') and btrim(c) <> '')
  select format('The rule "%s" is for the budget category "%s", which no longer exists. Nothing was restored.', coalesce(nullif(btrim(rule), ''), 'Rule ' || i), c)
  from asked a, w
  where (a.field in (coalesce(b ->> 'field', 'subsystem'), coalesce(b ->> 'defaultFrom', '')) or exists (select 1 from f where f.key = a.field and f.type = 'budget'))
    and not exists (select 1 from budget_category_names() where lower_name = lower(btrim(c)))
    and not exists (select 1 from f, jsonb_array_elements_text(case when jsonb_typeof(f.options) = 'array' then f.options else '[]' end) z(o)
      where f.key in (a.field, coalesce(b ->> 'defaultFrom', '')) and lower(btrim(o)) = lower(btrim(c)))
  order by i limit 1
$$;

/** For the question before it is put back: { now, then }. Only a version the person may read. */
create or replace function public.settings_version_change(p_id bigint)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare h settings_history;
begin
  if not is_member() then raise exception 'Only people on the team can do that.' using errcode = 'OS403'; end if;
  select * into h from settings_history where id = p_id;
  if not found then raise exception 'That version no longer exists.'; end if;
  return jsonb_build_object('now', aix_settings_now(h.key), 'then', settings_version_value(h));
end;
$$;

/** 008's, and: what that version didn't have yet stays, and settings with a save of their own go through it. Uses the same checks as a normal save. */
create or replace function public.restore_settings_version(p_id bigint)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_row    settings_history;
  v_before bigint := (select coalesce(max(id), 0) from settings_history);
  v_value  jsonb;
begin
  if not is_member() then raise exception 'Only people on the team can do that.' using errcode = 'OS403'; end if;
  select * into v_row from settings_history where id = p_id;
  if not found then raise exception 'That version no longer exists.'; end if;
  v_value := settings_version_value(v_row);
  case v_row.key
    when 'permissions' then
      perform set_permission_matrix(v_value);
    when 'sponsors' then perform save_sponsor_settings(v_value);
    when 'inventory' then perform inventory_save_settings(v_value);
    when 'sgaa' then perform sgaa_save_settings(v_value);
    when 'gatorwire' then   -- a division that is gone stays gone
      perform gw_set_divisions(array(select x::uuid from jsonb_array_elements_text(coalesce(v_value -> 'divisions', '[]')) x));
    when 'ai' then perform ai_save_team(v_value);
    else perform update_settings(v_row.key, v_value);
  end case;
  if v_row.key = 'workflow' and settings_rule_without_category() is not null then raise exception '%', settings_rule_without_category(); end if;   -- (after the save: subsystems have today's names now)
  -- Label the new version (if anything actually changed).
  update settings_history
     set note = format('Restored the version from %s', to_char(v_row.changed_at at time zone 'America/New_York', 'Mon DD, YYYY HH12:MI AM'))
   where id = (select max(id) from settings_history where key = v_row.key) and id > v_before;
end;
$$;

-- ---- The accounts are for whoever may start a season ---------------------------------------------------------------------

alter policy "signed-in read" on public.app_settings using (
  key in ('general', 'appearance', 'onesolar')
  or ((select is_member()) and (key <> 'workflow' or (select sees_finances()) or (select old_pages_still_open()))
    and (key <> 'accounts' or (select has_permission('seasons.manage')))));
alter policy "signed-in read" on public.settings_history using ((select is_member()) and (key <> 'workflow' or (select sees_finances()))
  and (key <> 'accounts' or (select has_permission('seasons.manage'))));

-- ---- The team's logo in messages -----------------------------------------------------------------------------------------
-- The bucket of 188 takes PNGs too, for a logo with a see-through background. The same people may add one; nobody changes or deletes one.
do $storage$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  update storage.buckets set allowed_mime_types = array['image/jpeg', 'image/png'] where id = 'site-pictures';
  execute 'drop policy if exists "site pictures: add" on storage.objects';
  execute $p$ create policy "site pictures: add" on storage.objects for insert to authenticated with check (bucket_id = 'site-pictures' and (select public.is_member()) and (select public.has_permission('site.customize'))
    and name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|png)$') $p$;
end
$storage$;

-- ---- For an AI ---------------------------------------------------------------------------------------------------------

/** The accounts of New season's last step: the team's own list, else as it comes. The same as ACCOUNTS in orders/js/seasonAccounts.js (compared in tests/adminWithoutCode.test.mjs). */
create or replace function public.aix_season_accounts()
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select case when is_member() and has_permission('seasons.manage') then coalesce((select value -> 'list' from app_settings where key = 'accounts'),
  '[{"key": "supabase", "name": "Supabase", "note": "The database. At least 2 people"}, {"key": "github", "name": "GitHub", "note": "The code. At least 2 people"},
    {"key": "email", "name": "Email flow", "note": "Add the new owner before the old UF account closes"}, {"key": "gmail", "name": "Team Gmail", "note": "In the team''s password manager"}]'::jsonb) end $$;
create or replace function public.aix_season_account_lines(p jsonb)
returns text language sql immutable set search_path = public, pg_temp
as $$ select coalesce(string_agg(concat_ws(': ', x ->> 'name', nullif(x ->> 'note', '')), E'\n' order by n), '') from jsonb_array_elements(p) with ordinality y(x, n) $$;

create or replace function public.aix_admin_season_accounts(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform aix_put_settings('accounts', aix_admin_season_accounts_shows(a) -> 'print' -> 'then'); return '{}'; end; $$;
create or replace function public.aix_admin_season_accounts_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_now jsonb := aix_season_accounts(); v jsonb; o jsonb; n jsonb; v_at int; v_after int; w text := a ->> 'action'; v_names text; v_new jsonb;
begin
  perform ai_team_only();
  perform aix_admin_only('seasons.manage', 'start a season');
  select string_agg(x ->> 'name', ', ' order by i) into v_names from jsonb_array_elements(v_now) with ordinality y(x, i);
  v := v_now;
  if w = 'standard' then
    perform aix_not_with(a, '{which,name,about,after}', w);
    v_new := '{}';
    v := '[]';
  else
    if w = 'add' then
      perform aix_not_with(a, '{which}', w);
      if btrim(coalesce(a ->> 'name', '')) = '' then raise exception 'The account needs a name.'; end if;
      n := jsonb_build_object('key', 'a-' || md5(v_now::text || btrim(a ->> 'name')), 'name', btrim(a ->> 'name'), 'note', btrim(coalesce(a ->> 'about', '')));
      v_at := jsonb_array_length(v);
    else
      select x, (i - 1)::int into o, v_at from jsonb_array_elements(v) with ordinality y(x, i) where ai_plain_key(x ->> 'name') = ai_plain_key(a ->> 'which') limit 1;
      if o is null then raise exception 'There is no account called "%". There are: %.', left(a ->> 'which', 60), v_names; end if;
      if w = 'remove' then perform aix_not_with(a, '{name,about,after}', w); end if;
      v := v - v_at;
      if w = 'change' then
        n := o || case when btrim(coalesce(a ->> 'name', '')) <> '' then jsonb_build_object('name', btrim(a ->> 'name')) else '{}' end || case when a ? 'about' then jsonb_build_object('note', btrim(a ->> 'about')) else '{}' end;
      end if;
    end if;
    if n is not null then
      if a ? 'after' then
        v_at := 0;
        if btrim(a ->> 'after') <> '' then
          select i::int into v_after from jsonb_array_elements(v) with ordinality y(x, i) where ai_plain_key(x ->> 'name') = ai_plain_key(a ->> 'after') limit 1;
          if v_after is null then raise exception '"%" isn''t another account on the list.', left(a ->> 'after', 60); end if;
          v_at := v_after;
        end if;
      end if;
      v := coalesce((select jsonb_agg(x order by i) from jsonb_array_elements(v) with ordinality y(x, i) where i <= v_at), '[]') || jsonb_build_array(n)
        || coalesce((select jsonb_agg(x order by i) from jsonb_array_elements(v) with ordinality y(x, i) where i > v_at), '[]');
    end if;
    if v = v_now then raise exception 'It is like that already.'; end if;
    v_new := jsonb_build_object('list', v);
    perform validate_season_accounts(v_new);
  end if;
  if w = 'standard' and not exists (select 1 from app_settings where key = 'accounts' and value <> '{}') then raise exception 'It is the standard list already.'; end if;
  return jsonb_build_object('title', 'Change the accounts to hand over?', 'yes', 'Change them', 'name', 'New season, last step', 'link', 'admin/#/admin/new-season/7',
    'rows', aix_change('Accounts', aix_season_account_lines(v_now), case when w = 'standard' then 'The standard list' else aix_season_account_lines(v) end),
    'print', jsonb_build_object('now', v_now, 'then', v_new), 'fields', a);
end;
$$;

create or replace function public.aix_admin_first_week(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform aix_put_settings('first_week', aix_admin_first_week_shows(a) -> 'print' -> 'then'); return '{}'; end; $$;
create or replace function public.aix_admin_first_week_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare s jsonb := coalesce((select value from app_settings where key = 'first_week'), '{}'); r text := aix_role(a ->> 'role'); v jsonb; x text := btrim(coalesce(a ->> 'text', ''));
begin
  perform ai_team_only();
  perform aix_admin_only('roles.edit', 'edit roles');
  if r in ('guest', 'alumni') then raise exception 'People with that role aren''t on the team, so they have no first week.'; end if;
  x := replace(x, '](' || ai_url(''), ']({}');   -- a page here is kept without the site's own address, as the page does it
  x := regexp_replace(x, '\]\(\{\}([^)]*)\)', ']({\1})', 'g');
  v := s - r || case when x = '' then '{}' else jsonb_build_object(r, x) end;
  if v = s then raise exception 'It is like that already.'; end if;
  perform validate_first_week(v);
  return jsonb_build_object('title', 'Change the first week of a role?', 'yes', 'Change it', 'name', (select label from roles where key = r), 'link', 'admin/#/admin/roles',
    'rows', aix_change('In Help', coalesce(s ->> r, 'The standard text, if there is one'), case when x = '' then 'The standard text, if there is one' else x end),
    'print', jsonb_build_object('now', s, 'then', v), 'fields', a);
end;
$$;

select public.ai_abilities_add($json$[
 {"name": "admin_first_week", "app": "", "kind": "prepare", "title": "Change a role's first week", "description": "What somebody with this role does first, shown to them in Help. The whole text: it replaces what is there.", "words": "admin onboarding help new member start guide",
  "props": {"role": {"type": "string", "maxLength": 60}, "text": {"type": "string", "maxLength": 5000, "description": "A line starting with - for each step; [words](https://…) for a link. Empty: the standard text"}, "note": {"type": "string", "maxLength": 1000, "description": "Why, in their words"}},
  "required": ["role", "text"], "permissions": ["roles.edit"]},
 {"name": "admin_season_accounts", "app": "", "kind": "prepare", "title": "Change the accounts to hand over", "description": "The list in the last step of a new season: accounts outside one.solar that get a new owner. Ticking one is season_save_step.", "words": "admin new season supabase github gmail transition owner password",
  "props": {"action": {"type": "string", "enum": ["add", "change", "remove", "standard"], "description": "standard: the list as it came"}, "which": {"type": "string", "maxLength": 60, "description": "The account that is there"}, "name": {"type": "string", "maxLength": 60}, "about": {"type": "string", "maxLength": 120, "description": "The line beside it. Never a password"}, "after": {"type": "string", "maxLength": 60, "description": "The account it comes after. Empty: first"}, "note": {"type": "string", "maxLength": 1000, "description": "Why, in their words"}},
  "required": ["action"], "permissions": ["seasons.manage"]}
]$json$);
update public.ai_abilities set takes = jsonb_set(takes, '{props,accounts_done,description}', '"Their names, like GitHub"') where name = 'season_save_step';

-- ---- In place ------------------------------------------------------------------------------------------------------------

do $patch$
declare p record; v text;
begin
  for p in select fn, replace(was, E'\r', '') as was, replace(becomes, E'\r', '') as becomes from (values   -- (Windows line ends in this file don't matter)
    ('public.aix_home_apps()', $x$Semester member reviews: CE rubrics and evaluations, filled out online.$x$, $x$Semester reviews of members, filled out online.$x$),
    -- three more groups, and their checks; also for going back to an earlier version
    ('public.update_settings(text, jsonb)', $x$  elsif p_key = 'ledger' then
    perform require_permission('finances.edit');$x$, $x$  elsif p_key = 'ledger' then
    perform require_permission('finances.edit');
  elsif p_key = 'first_week' then
    perform require_permission('roles.edit');
  elsif p_key = 'accounts' then
    perform require_permission('seasons.manage');
  elsif p_key = 'ai_steps' then
    perform ai_website_open();
    perform require_permission('site.admin');$x$),
    ('public.update_settings(text, jsonb)', $x$  if p_key = 'onesolar' then
    perform validate_onesolar_settings(p_value);
  end if;$x$, $x$  if p_key = 'onesolar' then
    perform validate_onesolar_settings(p_value);
  end if;
  if p_key = 'first_week' then perform validate_first_week(p_value); end if;
  if p_key = 'accounts' then perform validate_season_accounts(p_value); end if;
  if p_key = 'ai_steps' then perform validate_ai_steps(p_value); end if;$x$),
    ('public.update_settings(text, jsonb)', $x$  if p_key = 'appearance' and coalesce(p_value ->> 'accent', '')$x$, $x$  if p_key = 'appearance' and coalesce(p_value ->> 'logoMail', '') !~ '^([0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.png)?$' then
    raise exception 'Choose the logo again.';
  end if;
  if p_key = 'appearance' and coalesce(p_value ->> 'accent', '')$x$),
    -- the list of accounts is the team's
    ('public.aix_season_step(jsonb, jsonb)', $x$        if k not in ('supabase', 'github', 'email', 'gmail') then raise exception 'The accounts are supabase, github, email and gmail.'; end if;
        if not v ? k$x$, $x$        v_id := (select y ->> 'key' from jsonb_array_elements(aix_season_accounts()) y where y ->> 'key' = lower(k) or ai_plain_key(y ->> 'name') = ai_plain_key(k) limit 1);
        if v_id is null then raise exception 'There is no account called "%". There are: %.', left(k, 60), (select string_agg(y ->> 'name', ', ' order by i) from jsonb_array_elements(aix_season_accounts()) with ordinality z(y, i)); end if;
        k := v_id; v_id := (select y ->> 'name' from jsonb_array_elements(aix_season_accounts()) y where y ->> 'key' = k);
        if not v ? k$x$),
    ('public.aix_season_step(jsonb, jsonb)', $x$v_says := v_says || (k || ' is handed over, checked by ' || aix_name(auth.uid())); else v_says := v_says || (k || ' was ticked already'); end if;$x$,
      $x$v_says := v_says || (v_id || ' is handed over, checked by ' || aix_name(auth.uid())); else v_says := v_says || (v_id || ' was ticked already'); end if;$x$),
    ('public.aix_season_step(jsonb, jsonb)', $x$v ?& array['supabase', 'github', 'email', 'gmail']$x$, $x$has_permission('seasons.manage') and v ?& array(select y ->> 'key' from jsonb_array_elements(aix_season_accounts()) y)$x$),
    -- how far AIs may go and what people press to connect one are on the website only; a sponsor board's stages move cards
    ('public.aix_admin_restore_settings_shows(jsonb)', $x$'appearance', 'permissions')$x$, $x$'appearance', 'permissions', 'ai', 'ai_steps', 'sponsors')$x$),
    ('public.aix_admin_restore_settings_shows(jsonb)', $x$aix_settings_diff(h.key, h.value)$x$, $x$aix_settings_diff(h.key, settings_version_value(h))$x$)) x(fn, was, becomes)
  loop
    v := replace(pg_get_functiondef(p.fn::regprocedure), E'\r', '');
    if (length(v) - length(replace(v, p.was, ''))) / length(p.was) <> 1 then raise exception '%: this isn''t there once: %', p.fn, p.was; end if;
    execute replace(v, p.was, p.becomes);
  end loop;
end $patch$;

-- What two permissions are, in the words of the pages they open.
update public.permissions set description = 'Logo, banner, home screen, Help text, request lists, colors and Excel files.' where key = 'site.customize';
update public.permissions set description = 'Change the eval forms.' where key = 'evals.templates';

-- The page has been called "Alumni page" for a while. Only the text as it came (052): one that somebody wrote stays. By nobody, as in 189: a page that was open can't save over it.
update public.app_settings set value = jsonb_set(value, '{templates,sgaa_message,subject}', '"Alumni page: {what}"'), updated_at = now(), updated_by = null where key = 'notifications' and value #>> '{templates,sgaa_message,subject}' = 'Alumni hub: {what}';
update public.app_settings set value = jsonb_set(value, '{templates,sgaa_message,body}', to_jsonb(replace(value #>> '{templates,sgaa_message,body}', 'on the alumni hub.', 'on the Alumni page.'))), updated_at = now(), updated_by = null
  where key = 'notifications' and replace(value #>> '{templates,sgaa_message,body}', E'\r', '') = replace('Hi {first_name}, {from_name} ({from_kind}) sent you a message on the alumni hub.
About: {need}
{details}
Reply to this email to answer {from_name} directly.', E'\r', '');

revoke execute on function public.validate_first_week(jsonb), public.validate_season_accounts(jsonb), public.validate_ai_steps(jsonb) from public, anon, authenticated;
grant execute on function public.validate_first_week(jsonb), public.validate_season_accounts(jsonb) to authenticated;   -- an AI's change is checked before the person is asked
revoke execute on function public.settings_rule_without_category() from public, anon, authenticated;
revoke execute on function public.settings_over(jsonb, jsonb), public.settings_before_update(timestamptz, text), public.settings_version_value(settings_history), public.settings_version_change(bigint), public.restore_settings_version(bigint) from public, anon;
grant execute on function public.settings_over(jsonb, jsonb), public.settings_before_update(timestamptz, text), public.settings_version_value(settings_history), public.settings_version_change(bigint) to authenticated;
grant execute on function public.restore_settings_version(bigint) to authenticated;

select public.migration_done(191, '191_admin_without_code.sql');
