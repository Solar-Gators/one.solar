select public.migration_begin(146);

-- =============================================================================
-- 146: one place for the team's divisions, subsystems and people
-- =============================================================================
--
--   1. org_choose_leads(): Admin → Divisions & subsystems picks who leads a subsystem in one go. It gives the role and the
--      place through set_user_roles() and set_person_org(), so every rule of those two applies, and it's all or nothing.
--   2. The subsystem choices on an Orders request are the team's subsystems. Renaming, adding, archiving or moving one in
--      Admin → Divisions & subsystems does the same in Orders: the choice, the requests, "show if", approval rules, the
--      budget line that starts from it. Orders keeps choices of its own ("Other"). A choice is linked when its name is a
--      subsystem's (ignoring case and spaces); there is nothing else to keep in step. Choices that match nothing are left
--      as they are until someone links them (orders_link_subsystem), which can be undone.
--      Orders follows only for someone who may change the same things there (org_may_change_orders); for anyone else who
--      manages the list, it does what it did before this file. A subsystem never takes the name of a choice that isn't its
--      own, and a rename back moves only what is the subsystem's.
--
--   3. person_save(): the People page saves someone's roles and subsystems together.
--
--   This file changes no name, choice, rule or budget. What a rename or link replaces is kept in org_name_changes.
--   To undo the file: drop the triggers org_subsystem_orders and a_org_names_now; Orders' list is then its own again.
-- =============================================================================

/**
 * Who leads this subsystem: exactly these people. set_user_roles and set_person_org
 * decide what the person pressing may do, as always. Someone new gets the Subsystem Lead role and a place in it; someone who
 * stops leading stays in it and keeps the role (they may lead another), as when their "Lead" is switched off.
 */
create or replace function public.org_choose_leads(p_subsystem uuid, p_people uuid[])
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_role  text := eval_seed_key('subsystem_lead');
  v_new   uuid[] := coalesce(p_people, '{}');
  v_items jsonb;
  v_why   text;
  v       uuid;
begin
  perform require_permission('users.manage');
  if v_role is null then raise exception 'There''s no Subsystem Lead role any more. Add it in Admin → Roles & permissions first.'; end if;
  v_why := role_change_problem(v_role);
  if v_why <> '' then raise exception '%', v_why using errcode = '42501'; end if;
  if not exists (select 1 from org_subsystems where id = p_subsystem) then raise exception 'That subsystem doesn''t exist any more.'; end if;

  foreach v in array array(select user_id from person_org where subsystem_id = p_subsystem and leads
                           union select unnest(v_new)) loop
    continue when (v = any(v_new)) = exists (select 1 from person_org where user_id = v and subsystem_id = p_subsystem and leads);
    -- what they're in and lead now, before the role is given (giving it can make them lead the one place they're in)
    select coalesce(jsonb_agg(jsonb_build_object('division_id', division_id, 'subsystem_id', subsystem_id, 'main', main,
             'leads', case when subsystem_id = p_subsystem then v = any(v_new) else leads end)), '[]')
      into v_items from person_org where user_id = v;
    if v = any(v_new) then
      if not is_member(v) then raise exception 'Accept them into the team first.'; end if;
      if not exists (select 1 from jsonb_array_elements(v_items) x where x ->> 'subsystem_id' = p_subsystem::text) then
        v_items := v_items || jsonb_build_array(jsonb_build_object('subsystem_id', p_subsystem, 'main', v_items = '[]', 'leads', true));
      end if;
      if not exists (select 1 from profile_roles where user_id = v and role = v_role) then
        perform set_user_roles(v, array(select role from profile_roles where user_id = v and role not in ('member', 'guest', 'alumni')) || v_role);
      end if;
    end if;
    perform set_person_org(v, v_items);
  end loop;
end;
$$;
revoke execute on function public.org_choose_leads(uuid, uuid[]) from public, anon;
grant execute on function public.org_choose_leads(uuid, uuid[]) to authenticated;

-- ---- 2. Orders' subsystem list is the team's list ----------------------------------------------------------------

/** How names are compared: small letters, spaces ignored ("Solar array" = "SolarArray"). */
create or replace function public.os_name_key(p text)
returns text language sql immutable set search_path = public, pg_temp
as $$ select lower(regexp_replace(coalesce(p, ''), '\s+', '', 'g')) $$;
revoke execute on function public.os_name_key(text) from public, anon, authenticated;

/** What a rename or a link changed, with what was there before. Nothing is ever deleted from it. */
create table public.org_name_changes (
  id              bigint generated always as identity primary key,
  kind            text not null check (kind in ('renamed', 'linked', 'own')),
  subsystem_id    uuid references public.org_subsystems(id) on delete set null,
  old_name        text not null,
  new_name        text not null default '',
  changed_at      timestamptz not null default now(),
  changed_by      uuid references public.profiles(id) on delete set null,
  changed_by_name text not null default '',
  before          jsonb not null default '{}',   -- { requests: [{id, name, sub}], form, workflow, appearance, budget, kept: what had the new name already and isn't this subsystem's }
  after_hash      text not null default '',      -- the settings as it left them: Undo only when nobody changed them since
  undone_at       timestamptz
);
alter table public.org_name_changes enable row level security;
revoke all on public.org_name_changes from anon, authenticated;

/** A condition ({field, op, value}) about the subsystem, with the new name. p_both: two subsystems had that name, so it means both now. */
create or replace function public.org_cond_renamed(p_cond jsonb, p_old text, p_new text, p_both boolean)
returns jsonb language plpgsql immutable set search_path = public, pg_temp
as $$
declare v jsonb := p_cond -> 'value';
begin
  if p_cond ->> 'field' is distinct from 'subsystem' or v is null then return p_cond; end if;
  if jsonb_typeof(v) = 'array' then
    if not exists (select 1 from jsonb_array_elements_text(v) x where os_name_key(x) = os_name_key(p_old)) then return p_cond; end if;
    return p_cond || jsonb_build_object('value', (select jsonb_agg(n order by i) from (
      select n, min(i) i from (
        select case when os_name_key(x) = os_name_key(p_old) then p_new else x end n, i * 2 i from jsonb_array_elements_text(v) with ordinality t(x, i)
        union all select x, i * 2 - 1 from jsonb_array_elements_text(v) with ordinality t(x, i) where p_both and os_name_key(x) = os_name_key(p_old)) a
      group by n) b));
  end if;
  if os_name_key(v #>> '{}') <> os_name_key(p_old) then return p_cond; end if;
  if not p_both then return p_cond || jsonb_build_object('value', p_new); end if;
  if p_cond ->> 'op' = 'notEquals' then
    raise exception 'Two subsystems are called "%", and a rule says "is not %". Change that rule first, then rename.', p_old, p_old;
  end if;
  return p_cond || jsonb_build_object('op', 'isOneOf', 'value', jsonb_build_array(v #>> '{}', p_new));
end;
$$;

/** The Orders form settings with a subsystem's new name: the choice itself and every "show if". */
create or replace function public.org_form_renamed(p_form jsonb, p_old text, p_new text, p_both boolean)
returns jsonb language plpgsql immutable set search_path = public, pg_temp
as $$
declare k text;
begin
  if exists (select 1 from jsonb_array_elements_text(p_form -> 'subsystems') x where os_name_key(x) = os_name_key(p_old)) then
    p_form := jsonb_set(p_form, '{subsystems}', (select jsonb_agg(n order by i) from (
      select distinct on (os_name_key(n)) n, i from (
        select case when os_name_key(x) = os_name_key(p_old) then p_new else x end n, i * 2 i from jsonb_array_elements_text(p_form -> 'subsystems') with ordinality t(x, i)
        union all select x, i * 2 - 1 from jsonb_array_elements_text(p_form -> 'subsystems') with ordinality t(x, i) where p_both and os_name_key(x) = os_name_key(p_old)) a
      order by os_name_key(n), i) b));
  end if;
  foreach k in array array['requestFields', 'itemFields'] loop
    continue when jsonb_typeof(p_form -> k) is distinct from 'array';
    p_form := jsonb_set(p_form, array[k], coalesce((select jsonb_agg(case when jsonb_typeof(f -> 'showIf') = 'object'
      then f || jsonb_build_object('showIf', org_cond_renamed(f -> 'showIf', p_old, p_new, p_both)) else f end order by i)
      from jsonb_array_elements(p_form -> k) with ordinality t(f, i)), '[]'));
  end loop;
  return p_form;
end;
$$;

/** The approval rules with a subsystem's new name. */
create or replace function public.org_rules_renamed(p_workflow jsonb, p_old text, p_new text, p_both boolean)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$
  select case when jsonb_typeof(p_workflow -> 'rules') is distinct from 'array' then p_workflow
    else jsonb_set(p_workflow, '{rules}', coalesce((select jsonb_agg(case when jsonb_typeof(r -> 'when') = 'object'
      then r || jsonb_build_object('when', org_cond_renamed(r -> 'when', p_old, p_new, p_both)) else r end order by i)
      from jsonb_array_elements(p_workflow -> 'rules') with ordinality t(r, i)), '[]')) end;
$$;

/** Does an approval rule name this subsystem? One row per rule about subsystems: which of the two names it has. */
create or replace function public.org_rules_tell_apart(p_workflow jsonb, p_old text, p_new text)
returns boolean language sql immutable set search_path = public, pg_temp
as $$
  select coalesce(bool_or(has_old <> has_new), false) from (
    select exists (select 1 from jsonb_array_elements_text(v) x where os_name_key(x) = os_name_key(p_old)) has_old,
           exists (select 1 from jsonb_array_elements_text(v) x where os_name_key(x) = os_name_key(p_new)) has_new
    from jsonb_array_elements(case when jsonb_typeof(p_workflow -> 'rules') = 'array' then p_workflow -> 'rules' else '[]' end) r,
         lateral (select case jsonb_typeof(r -> 'when' -> 'value') when 'array' then r -> 'when' -> 'value' else jsonb_build_array(r #>> '{when,value}') end v) w
    where r #>> '{when,field}' = 'subsystem') y;
$$;

/** Is there a budget line that follows this name? Its name, or null. */
create or replace function public.org_budget_line_of(p_name text)
returns text language sql stable security definer set search_path = public, pg_temp
as $$
  select n.name from app_settings a, budget_category_names() n
  where a.key = 'workflow' and 'subsystem' in (a.value #>> '{budgets,field}', a.value #>> '{budgets,defaultFrom}') and os_name_key(n.name) = os_name_key(p_name) limit 1;
$$;

/**
 * May the person pressing change everywhere Orders keeps this name? The same rights as in Orders: the form is
 * settings.edit; an approval rule that names it also workflow.edit; a budget line also request.order or workflow.edit.
 */
create or replace function public.org_may_change_orders(p_name text)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select auth.uid() is null   -- (the database's own console)
    or has_permission('settings.edit') and (has_permission('workflow.edit')
      or not org_rules_tell_apart((select value from app_settings where key = 'workflow'), p_name, chr(1))
         and (has_permission('request.order') or org_budget_line_of(p_name) is null));
$$;

/**
 * A budget line that has a subsystem's name follows it, so what was bought still counts toward its budget. A finished
 * season keeps the name it had, and category_renames says so, as when a category is renamed in Finances (138). Only when requests start from the subsystem, and the name can't mean anything else. If it could (a division
 * or another subsystem has it too), or the new name is a line already, no line is renamed; a new name nobody budgeted
 * yet then goes under the old line. p_kept ({lined, bought}: ids) had the old name without being the subsystem's, and stays.
 * Returns 'renamed', 'under' or ''.
 */
create or replace function public.org_budget_line_renamed(p_old text, p_new text, p_both boolean, p_kept jsonb default '{}')
returns text language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_b    jsonb := (select value -> 'budgets' from app_settings where key = 'workflow' for update);
  v_old  text := org_budget_line_of(p_old);
  v_word text;
begin
  if v_old is null then return ''; end if;
  if os_name_key(p_new) <> os_name_key(p_old) and exists (select 1 from budget_category_names() where os_name_key(name) = os_name_key(p_new)) then return ''; end if;
  if p_both or exists (select 1 from org_divisions where archived_at is null and os_name_key(name) = os_name_key(p_old)) then
    v_b := jsonb_set(v_b, '{parents}', coalesce(v_b -> 'parents', '{}') || jsonb_build_object(p_new, v_old));
    v_word := 'under';
  else
    v_b := v_b || jsonb_build_object(
      'amounts', coalesce((select jsonb_object_agg(case when os_name_key(key) = os_name_key(p_old) then p_new else key end, value) from jsonb_each(v_b -> 'amounts')), '{}'),
      'parents', coalesce((select jsonb_object_agg(case when os_name_key(key) = os_name_key(p_old) then p_new else key end,
                                                   case when os_name_key(value) = os_name_key(p_old) then p_new else value end) from jsonb_each_text(v_b -> 'parents')), '{}'),
      'order', coalesce((select jsonb_agg(case when os_name_key(x) = os_name_key(p_old) then p_new else x end order by i)
                         from jsonb_array_elements_text(v_b -> 'order') with ordinality t(x, i)), '[]'));
    update requests set data = data || jsonb_build_object('budget_line', p_new) where os_name_key(data ->> 'budget_line') = os_name_key(p_old) and not season_closed(season)
      and not coalesce(p_kept -> 'lined', '[]') ? id::text;
    update finance_purchases set category = p_new where os_name_key(category) = os_name_key(p_old) and not season_closed(season)
      and not coalesce(p_kept -> 'bought', '[]') ? id::text;
    if lower(v_old) <> lower(p_new) then insert into category_renames (season, from_name, to_name) values (current_season(), v_old, p_new); end if;
    perform season_budgets_rename(v_old, p_new);
    v_word := 'renamed';
  end if;
  update app_settings set value = jsonb_set(value, '{budgets}', v_b), updated_at = now(), updated_by = auth.uid() where key = 'workflow';
  return v_word;
end;
$$;

create or replace function public.org_settings_hash()
returns text language sql stable security definer set search_path = public, pg_temp
as $$ select md5(string_agg(key || (value - 'schemaVersion')::text, '|' order by key)) from app_settings where key in ('form', 'workflow', 'appearance') $$;

/**
 * A name changes everywhere Orders keeps it: requests (every season), the choice on the form, "show if", approval
 * rules, colors and the budget line. What it was is kept in org_name_changes. Used by a rename in Admin → Divisions &
 * subsystems and by linking one of Orders' old choices. No right of its own: the callers check.
 *
 * A rename moves the subsystem's own requests only. What had the new name already without being this subsystem's (an old
 * request nobody linked, a purchase typed by hand) is written down as "kept", and stays when the subsystem is renamed
 * again. Renamed straight back (the page's Undo): the settings are put back as they were, unless they changed in between.
 */
create or replace function public.org_orders_rename(p_kind text, p_sub uuid, p_old text, p_new text)
returns bigint language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_form  jsonb := (select value from app_settings where key = 'form' for update);
  v_flow  jsonb := (select value from app_settings where key = 'workflow' for update);
  v_look  jsonb := (select value from app_settings where key = 'appearance' for update);
  v_reqs  jsonb;
  v_colors jsonb;
  v_budget text;
  v_id    bigint;
  v_both  boolean := os_name_key(p_old) <> os_name_key(p_new)
                     and exists (select 1 from org_subsystems where id <> p_sub and archived_at is null and os_name_key(name) = os_name_key(p_old));
  v_map   jsonb;
  v_last  org_name_changes;   -- the rename that gave it the name it has now
  v_kept  jsonb := '{}';
  v_back  boolean;
  v_exact boolean;
  v_line  text;
  k       text;
begin
  if p_old = p_new then return null; end if;
  if v_form is null or jsonb_typeof(v_form -> 'subsystems') <> 'array' then return null; end if;
  -- (back to the name Orders still has for it, after a rename Orders didn't follow: nothing there is joined)
  if os_name_key(p_old) <> os_name_key(p_new) and org_rules_tell_apart(v_flow, p_old, p_new)
     and not (exists (select 1 from org_subsystem_names n where n.subsystem_id = p_sub and os_name_key(n.name_key) = os_name_key(p_new))
              and not exists (select 1 from jsonb_array_elements_text(v_form -> 'subsystems') x where os_name_key(x) = os_name_key(p_old)))
     and (exists (select 1 from jsonb_array_elements_text(v_form -> 'subsystems') x where os_name_key(x) = os_name_key(p_new))
          or org_rules_tell_apart(v_flow, p_new, chr(1))) then
    raise exception 'Orders already has "%", and an approval rule treats it differently from "%". Make those rules the same first (Orders → Settings → Approval rules).', p_new, p_old;
  end if;

  if p_kind = 'renamed' then
    select * into v_last from org_name_changes where subsystem_id = p_sub and kind = 'renamed' and undone_at is null order by id desc limit 1;
    if v_last.new_name is distinct from p_old then v_last := null; end if;
  end if;
  v_kept  := coalesce(v_last.before -> 'kept', '{}');
  v_back  := v_last.id is not null and v_last.old_name = p_new;
  v_exact := v_back and v_last.after_hash = org_settings_hash();

  perform set_config('onesolar.org_rename', 'on', true);
  if os_name_key(p_old) <> os_name_key(p_new) then
    v_line := org_budget_line_of(p_new);   -- a budget line already: what is on it belongs there
    v_kept := jsonb_build_object('was', v_kept,
      'named', (select coalesce(jsonb_agg(id), '[]') from requests where os_name_key(subsystem) = os_name_key(p_new) and subsystem_id is null),
      'lined', (select coalesce(jsonb_agg(id), '[]') from requests where os_name_key(data ->> 'budget_line') = os_name_key(p_new) and v_line is null),
      'bought', (select coalesce(jsonb_agg(id), '[]') from finance_purchases where os_name_key(category) = os_name_key(p_new) and v_line is null));
  else
    v_kept := jsonb_build_object('was', v_kept) || v_kept;   -- only capitals or spaces: still the same ones
  end if;
  with hit as (select id, subsystem, subsystem_id from requests
               where os_name_key(subsystem) = os_name_key(p_old) and (subsystem_id = p_sub or (p_kind = 'linked' and subsystem_id is null))
                 and not coalesce(v_kept #> '{was,named}', '[]') ? id::text for update),
       done as (update requests r set subsystem = p_new, subsystem_id = p_sub from hit where r.id = hit.id)
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', subsystem, 'sub', subsystem_id)), '[]') into v_reqs from hit;
  if v_back then   -- as each one had it ("Solar  array")
    update requests r set subsystem = x.name from jsonb_to_recordset(v_last.before -> 'requests') x(id uuid, name text), jsonb_to_recordset(v_reqs) h(id uuid)
    where r.id = x.id and r.id = h.id and r.subsystem <> x.name and os_name_key(x.name) = os_name_key(p_new);
    update org_name_changes set undone_at = now() where id = v_last.id;
  end if;

  if not v_exact or v_last.before ->> 'budget' = 'renamed' then
    v_budget := org_budget_line_renamed(p_old, p_new, v_both and not v_exact, v_kept -> 'was');
  end if;
  if v_exact then
    foreach k in array array['workflow', 'appearance'] loop
      update app_settings set value = (v_last.before -> k) #- '{budgets,rev}', updated_at = now(), updated_by = auth.uid()
      where key = k and jsonb_typeof(v_last.before -> k) = 'object' and value #- '{budgets,rev}' <> (v_last.before -> k) #- '{budgets,rev}';
    end loop;
  else
    update app_settings set value = org_rules_renamed(value, p_old, p_new, v_both), updated_at = now(), updated_by = auth.uid()
      where key = 'workflow' and value <> org_rules_renamed(value, p_old, p_new, v_both);

    v_colors := v_look #> '{optionColors,subsystem}';
    if v_colors ? p_old and not v_colors ? p_new then
      update app_settings set value = jsonb_set(value, '{optionColors,subsystem}', (case when v_both then v_colors else v_colors - p_old end) || jsonb_build_object(p_new, v_colors -> p_old)),
        updated_at = now(), updated_by = auth.uid() where key = 'appearance';
    end if;
  end if;

  -- saved filters and links in browsers still have the old name: this says what it is now
  v_map := coalesce(v_form -> 'renamedSubsystems', '{}');
  v_map := coalesce((select jsonb_object_agg(key, case when value = p_old then p_new else value end) from jsonb_each_text(v_map)), '{}') - p_new;
  if not v_both then v_map := v_map || jsonb_build_object(p_old, p_new); end if;
  update app_settings set value = case when v_exact then v_last.before -> 'form' else org_form_renamed(value, p_old, p_new, v_both) end || jsonb_build_object('renamedSubsystems', v_map),
    updated_at = now(), updated_by = auth.uid() where key = 'form';
  perform set_config('onesolar.org_rename', '', true);

  insert into org_name_changes (kind, subsystem_id, old_name, new_name, changed_by, changed_by_name, before, after_hash)
  values (p_kind, p_sub, p_old, p_new, auth.uid(), coalesce(my_display_name(), ''),
          jsonb_build_object('requests', v_reqs, 'form', v_form, 'workflow', v_flow, 'appearance', v_look, 'budget', coalesce(v_budget, ''), 'kept', v_kept - 'was'), org_settings_hash())
  returning id into v_id;
  return v_id;
end;
$$;

/** Orders' choices in the team's order; its own extra ones after them, as they were. */
create or replace function public.org_choices_sorted(p_list jsonb)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_agg(x order by k is null, k, i) from (
    select x, i, (select min(o.n) from (select s.name, row_number() over (order by d.sort, d.name, s.sort, s.name) n
              from org_subsystems s join org_divisions d on d.id = s.division_id where s.archived_at is null) o where os_name_key(o.name) = os_name_key(x)) as k
    from jsonb_array_elements_text(p_list) with ordinality t(x, i)) a;
$$;

/** Was this subsystem given the name of one of Orders' own choices, by someone who can't change Orders? Then the choice isn't the subsystem's. */
create or replace function public.org_named_apart(p_sub uuid, p_name text)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce((select before ? 'apart' and new_name = p_name from org_name_changes where subsystem_id = p_sub and kind = 'renamed' and undone_at is null order by id desc limit 1), false);
$$;

/**
 * Adding, renaming, archiving and restoring a subsystem: Orders' list follows at once, when the person may change that in
 * Orders. If not (an Inventory manager), only the team's list changes, as before 146: Orders keeps the name it has, which
 * still means this subsystem (request_subsystem), and shows it under "Not linked yet" in Dropdowns & rules.
 */
create or replace function public.org_subsystem_orders()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_form  jsonb;
  v_list  jsonb;
  v_taken boolean;
begin
  if tg_op = 'UPDATE' and new.name <> old.name then
    -- One of Orders' own choices? (A name this subsystem had, that Orders still offers, is its own, unless someone said it's Orders'.)
    v_taken := os_name_key(new.name) <> os_name_key(old.name)
       and exists (select 1 from app_settings a, jsonb_array_elements_text(case when jsonb_typeof(a.value -> 'subsystems') = 'array' then a.value -> 'subsystems' else '[]' end) x
                   where a.key = 'form' and os_name_key(x) = os_name_key(new.name)
                     and (coalesce(a.value -> 'ownSubsystems', '[]') ? x
                          or not exists (select 1 from org_subsystem_names n where n.subsystem_id = new.id and os_name_key(n.name_key) = os_name_key(new.name))))
       and not exists (select 1 from org_subsystems where id <> new.id and archived_at is null and os_name_key(name) = os_name_key(new.name));
    if not (org_may_change_orders(old.name) and org_may_change_orders(new.name)) then
      if v_taken then   -- Orders isn't changed, now or by the next rename: the choice stays Orders'
        insert into org_name_changes (kind, subsystem_id, old_name, new_name, changed_by, changed_by_name, before)
        values ('renamed', new.id, old.name, new.name, auth.uid(), coalesce(my_display_name(), ''), '{"apart": true}');
      end if;
    elsif v_taken then   -- two different things would become one, and nobody could tell them apart again
      raise exception '"%" is a choice of its own in Orders, with its own requests. Pick another name. If it means the same as "%", link the two first: Orders → Settings → Dropdowns & rules.', new.name, old.name;
    elsif not org_named_apart(new.id, old.name) then
      perform org_orders_rename('renamed', new.id, old.name, new.name);
    end if;
  end if;
  if tg_op = 'UPDATE' and (new.archived_at is null) = (old.archived_at is null) then return null; end if;
  if auth.uid() is not null and not has_permission('settings.edit') then return null; end if;
  select value into v_form from app_settings where key = 'form' for update;
  v_list := v_form -> 'subsystems';
  if v_list is null or jsonb_typeof(v_list) <> 'array' then return null; end if;
  if new.archived_at is null then
    if not exists (select 1 from jsonb_array_elements_text(v_list) x where os_name_key(x) = os_name_key(new.name)) then
      v_list := org_choices_sorted(v_list || jsonb_build_array(new.name));
    end if;
    update requests set subsystem_id = new.id where subsystem_id is null and os_name_key(subsystem) = os_name_key(new.name);   -- asked for before it was on the team's list
  elsif not org_named_apart(new.id, new.name) and not exists (select 1 from org_subsystems where id <> new.id and archived_at is null and os_name_key(name) = os_name_key(new.name)) then
    v_list := coalesce((select jsonb_agg(x order by i) from jsonb_array_elements_text(v_list) with ordinality t(x, i) where os_name_key(x) <> os_name_key(new.name)), '[]');
  end if;
  -- (the form needs at least one choice: the last one stays)
  if jsonb_array_length(v_list) > 0 and v_list <> v_form -> 'subsystems' then
    perform set_config('onesolar.org_rename', 'on', true);   -- a new one may have a name another used to have
    update app_settings set value = jsonb_set(value, '{subsystems}', v_list) || jsonb_build_object('renamedSubsystems',
        coalesce(value -> 'renamedSubsystems', '{}') - case when new.archived_at is null then new.name else '' end),
      updated_at = now(), updated_by = auth.uid() where key = 'form';
    perform set_config('onesolar.org_rename', '', true);
  end if;
  return null;
end;
$$;
create trigger org_subsystem_orders after insert or update on public.org_subsystems
  for each row execute function public.org_subsystem_orders();

/** 050's, and 146: Orders' list goes in the same order, for someone who may change that list. */
alter function public.org_reorder(text, uuid[]) rename to org_reorder_050;
create or replace function public.org_reorder(p_kind text, p_ids uuid[])
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform org_reorder_050(p_kind, p_ids);   -- checks who may
  if not has_permission('settings.edit') then return; end if;
  update app_settings set value = jsonb_set(value, '{subsystems}', org_choices_sorted(value -> 'subsystems')), updated_at = now(), updated_by = auth.uid()
  where key = 'form' and jsonb_typeof(value -> 'subsystems') = 'array' and jsonb_array_length(value -> 'subsystems') > 0
    and value -> 'subsystems' <> org_choices_sorted(value -> 'subsystems');
end;
$$;

/** An earlier version put back from History, or a page opened before a rename: former names become today's. */
create or replace function public.org_names_now()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_form jsonb := case when new.key = 'form' then old.value else (select value from app_settings where key = 'form') end;
  r record;
begin
  if coalesce(current_setting('onesolar.org_rename', true), '') = 'on' then return new; end if;
  for r in select key as was, value as is_now from jsonb_each_text(coalesce(v_form -> 'renamedSubsystems', '{}'))
           where not exists (select 1 from jsonb_array_elements_text(v_form -> 'subsystems') x where os_name_key(x) = os_name_key(key)) loop
    new.value := case when new.key = 'form' then org_form_renamed(new.value, r.was, r.is_now, false) else org_rules_renamed(new.value, r.was, r.is_now, false) end;
  end loop;
  if new.key = 'form' and old.value ? 'renamedSubsystems' then new.value := new.value || jsonb_build_object('renamedSubsystems', old.value -> 'renamedSubsystems'); end if;
  return new;
end;
$$;
create trigger a_org_names_now before update on public.app_settings
  for each row when (new.key in ('form', 'workflow') and new.value is distinct from old.value) execute function public.org_names_now();

/** 099's, and 146: spaces don't matter. */
create or replace function public.request_subsystem(p_name text, p_person uuid)
returns uuid language sql stable security definer set search_path = public, pg_temp
as $$
  select x.id from (
    select s.id, 0 as former, s.archived_at, s.created_at, null::timestamptz as renamed_at from org_subsystems s where os_name_key(s.name) = os_name_key(p_name)
    union all
    select s.id, 1, s.archived_at, s.created_at, n.renamed_at from org_subsystem_names n join org_subsystems s on s.id = n.subsystem_id
    where os_name_key(n.name_key) = os_name_key(p_name)) x
  where os_name_key(p_name) <> ''
  order by x.former, x.archived_at is not null,
           exists (select 1 from person_org o where o.user_id = p_person and o.subsystem_id = x.id) desc, x.renamed_at desc, x.created_at, x.id
  limit 1;
$$;

/** 099's, and 146: a rename says itself which subsystem it is. */
create or replace function public.requests_fill_subsystem()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if coalesce(current_setting('onesolar.org_rename', true), '') = 'on' then return new; end if;
  if tg_op = 'UPDATE' and new.subsystem is not distinct from old.subsystem and old.subsystem_id is not null then return new; end if;
  if tg_op = 'INSERT' and new.subsystem_id is not null and exists (select 1 from org_subsystems where id = new.subsystem_id) then return new; end if;
  if tg_op = 'INSERT' then   -- an imported sheet with a name from before a rename
    new.subsystem := coalesce((select value -> 'renamedSubsystems' ->> new.subsystem from app_settings
                               where key = 'form' and not (value -> 'subsystems') ? new.subsystem), new.subsystem);
  end if;
  new.subsystem_id := request_subsystem(new.subsystem, new.created_by);
  return new;
end;
$$;

/** 106's, and 146: a form that was open during a rename still sends the old name: it's saved under the new one. */
alter function public.save_request(uuid, jsonb, jsonb, text) rename to save_request_106;
create or replace function public.save_request(p_id uuid, p_request jsonb, p_items jsonb, p_action text)
returns text language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_form jsonb := (select value from app_settings where key = 'form');
  v_was  text := trim(coalesce(p_request ->> 'subsystem', ''));
  v_now  text := v_form -> 'renamedSubsystems' ->> v_was;
begin
  if v_now is not null and not (v_form -> 'subsystems') ? v_was and (v_form -> 'subsystems') ? v_now then
    p_request := p_request || jsonb_build_object('subsystem', v_now);
    -- the budget line starts as the subsystem's name: the same, when the line was renamed with it
    if os_name_key(p_request #>> '{data,budget_line}') = os_name_key(v_was)
       and not exists (select 1 from budget_category_names() where os_name_key(name) = os_name_key(v_was)) then
      p_request := jsonb_set(p_request, '{data,budget_line}', to_jsonb(v_now));
    end if;
  end if;
  return save_request_106(p_id, p_request, p_items, p_action);
end;
$$;
revoke execute on function public.save_request(uuid, jsonb, jsonb, text) from public, anon;
grant execute on function public.save_request(uuid, jsonb, jsonb, text) to authenticated;

-- ---- Orders → Settings → Dropdowns & rules: the choices that aren't on the team's list ----------------------------

/** One of Orders' choices is this subsystem (they become one), or, with no subsystem, stays Orders' own choice. Returns what Undo needs. */
create or replace function public.orders_link_subsystem(p_choice text, p_subsystem uuid)
returns bigint language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_sub org_subsystems;
  v_id  bigint;
begin
  perform require_permission('settings.edit');
  if not exists (select 1 from app_settings, jsonb_array_elements_text(value -> 'subsystems') x where key = 'form' and x = p_choice) then
    raise exception '"%" isn''t one of the choices any more. Reload the page.', p_choice;
  end if;
  if exists (select 1 from org_subsystems where archived_at is null and os_name_key(name) = os_name_key(p_choice)) then
    raise exception '"%" is linked already: it''s on the team''s list.', p_choice;
  end if;
  if p_subsystem is null then
    insert into org_name_changes (kind, old_name, changed_by, changed_by_name, before)
    select 'own', p_choice, auth.uid(), coalesce(my_display_name(), ''), jsonb_build_object('form', value) from app_settings where key = 'form' returning id into v_id;
    update app_settings set value = value || jsonb_build_object('ownSubsystems', (select jsonb_agg(distinct x) from jsonb_array_elements(coalesce(value -> 'ownSubsystems', '[]') || jsonb_build_array(p_choice)) x)),
      updated_at = now(), updated_by = auth.uid() where key = 'form';
    return v_id;
  end if;
  select * into v_sub from org_subsystems where id = p_subsystem;
  if v_sub.id is null or v_sub.archived_at is not null then raise exception 'Pick a subsystem that''s on the team''s list.'; end if;
  if not org_may_change_orders(p_choice) then
    raise exception 'An approval rule or a budget line names "%". Linking it changes that too, so ask someone who can edit approval rules (an Admin).', p_choice;
  end if;
  insert into org_subsystem_names (subsystem_id, name_key) values (v_sub.id, lower(trim(p_choice))) on conflict do nothing;   -- an import that still says it means this one
  return org_orders_rename('linked', v_sub.id, p_choice, v_sub.name);
end;
$$;

/** Take a link back: the requests, the choice, the rules and the budget line as they were. */
create or replace function public.orders_unlink_subsystem(p_change bigint)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c org_name_changes;
  k text;
begin
  perform require_permission('settings.edit');
  select * into c from org_name_changes where id = p_change and kind in ('linked', 'own') for update;
  if not found or c.undone_at is not null then raise exception 'That was undone already.'; end if;
  if c.kind = 'own' then
    update app_settings set value = value || jsonb_build_object('ownSubsystems', coalesce(value -> 'ownSubsystems', '[]') - c.old_name), updated_at = now(), updated_by = auth.uid() where key = 'form';
  else
    if org_settings_hash() <> c.after_hash then
      raise exception 'Orders'' settings changed after "%" was linked, so it can''t be taken back in one go. Add the choice again, or put an earlier version back in History.', c.old_name;
    end if;
    if not org_may_change_orders(c.new_name) then
      raise exception 'An approval rule or a budget line names "%". Taking the link back changes that too, so ask someone who can edit approval rules (an Admin).', c.new_name;
    end if;
    perform set_config('onesolar.org_rename', 'on', true);
    if c.before ->> 'budget' = 'renamed' then perform org_budget_line_renamed(c.new_name, c.old_name, false, c.before -> 'kept'); end if;
    foreach k in array array['form', 'workflow', 'appearance'] loop
      update app_settings set value = (c.before -> k) #- '{budgets,rev}', updated_at = now(), updated_by = auth.uid()
      where key = k and jsonb_typeof(c.before -> k) = 'object' and value #- '{budgets,rev}' <> (c.before -> k) #- '{budgets,rev}';
    end loop;
    update requests r set subsystem = x.name, subsystem_id = x.sub
    from jsonb_to_recordset(c.before -> 'requests') x(id uuid, name text, sub uuid) where r.id = x.id and r.subsystem = c.new_name;
    delete from org_subsystem_names where subsystem_id = c.subsystem_id and name_key = lower(trim(c.old_name));
    perform set_config('onesolar.org_rename', '', true);
  end if;
  update org_name_changes set undone_at = now() where id = c.id;
end;
$$;

/** The last links, for the page's Undo. */
create or replace function public.orders_subsystem_links()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform require_permission('settings.edit');
  return coalesce((select jsonb_agg(jsonb_build_object('id', id, 'kind', kind, 'old', old_name, 'new', new_name, 'at', changed_at, 'by', changed_by_name,
      'requests', jsonb_array_length(coalesce(before -> 'requests', '[]')), 'undo', kind = 'own' or after_hash = org_settings_hash()) order by id desc)
    from (select * from org_name_changes where kind in ('linked', 'own') and undone_at is null order by id desc limit 10) c), '[]');
end;
$$;

revoke execute on function public.org_cond_renamed(jsonb, text, text, boolean), public.org_form_renamed(jsonb, text, text, boolean), public.org_rules_renamed(jsonb, text, text, boolean),
  public.org_rules_tell_apart(jsonb, text, text), public.org_budget_line_renamed(text, text, boolean, jsonb), public.org_budget_line_of(text), public.org_may_change_orders(text), public.org_named_apart(uuid, text), public.org_settings_hash(), public.org_orders_rename(text, uuid, text, text),
  public.org_choices_sorted(jsonb), public.org_subsystem_orders(), public.org_names_now(), public.org_reorder_050(text, uuid[]),
  public.save_request_106(uuid, jsonb, jsonb, text) from public, anon, authenticated;
revoke execute on function public.org_reorder(text, uuid[]), public.orders_link_subsystem(text, uuid), public.orders_unlink_subsystem(bigint), public.orders_subsystem_links() from public, anon;
grant execute on function public.org_reorder(text, uuid[]), public.orders_link_subsystem(text, uuid), public.orders_unlink_subsystem(bigint), public.orders_subsystem_links() to authenticated;

-- Requests whose subsystem differs from the team's only in spaces get their link. No name, choice, rule or budget is changed by this file.
alter table public.requests disable trigger user;
update public.requests set subsystem_id = public.request_subsystem(subsystem, created_by) where subsystem_id is null and trim(coalesce(subsystem, '')) <> '';
alter table public.requests enable trigger user;

-- ---- 3. The People page's Edit: roles and subsystems in one save -------------------------------------------------

/**
 * Save someone's roles and subsystems together, all or nothing (a part left null isn't touched). It runs with the
 * caller's own rights and only calls set_user_roles() and set_person_org(), which decide who may do what.
 */
create or replace function public.person_save(p_user uuid, p_roles text[] default null, p_items jsonb default null)
returns void
language plpgsql security invoker set search_path = public, pg_temp
as $$
begin
  if p_roles is not null then perform set_user_roles(p_user, p_roles); end if;
  if p_items is not null then perform set_person_org(p_user, p_items); end if;
end;
$$;
revoke execute on function public.person_save(uuid, text[], jsonb) from public, anon;
grant execute on function public.person_save(uuid, text[], jsonb) to authenticated;

-- Users and Divisions & people are one page now, People: what a permission is about says so.
update permissions set description = replace(replace(description, 'Admin → Divisions & people', 'People'), 'Admin → Users', 'People')
where description like '%Admin → Divisions & people%' or description like '%Admin → Users%';

select public.migration_done(146, '146_people_and_org.sql');
