select public.migration_begin(79);
-- =============================================================================
-- 079: Budget line — which budget category a request's money comes from, picked on the request
-- =============================================================================
--
--   Before: a request counted against the budget category named by its answer to one dropdown (Subsystem), or a
--   category the Treasurer typed on Finances. Categories nest (058: Powertrain → Battery Pack → Cells, Competition →
--   Track fee), but the form could only offer the flat Subsystem list.
--
--   Now every request has a Budget line: a request field of type "budget" (key budget_line, kept in requests.data)
--   whose choices are the categories in Finances → Budget, shown as paths ("Powertrain › Battery Pack › Cells").
--     * The requester picks it. It starts as their answer to the field budgets used to follow (budgets.defaultFrom,
--       usually Subsystem), and is filled in from that answer whenever it's left empty (trigger below).
--     * The Treasurer can change it at any time: set_request_budget_line(), kept in the request's History.
--     * Budgets now follow it (budgets.field = 'budget_line'), so totals, "over budget" checks (budget_problem) and
--       Finances read it through request_category() exactly as before.
--     * Existing requests get their current category: the Treasurer's Finances choice if there was one, else their
--       answer. Those Finances choices move onto the requests, so the request holds the one answer.
--     * Renaming a category renames it on requests too; deleting one moves its requests to the category above it.
--   Nothing changes for a team that hasn't set up budgets: the field is added hidden.
-- =============================================================================

-- ---- 0. Form settings accept the new field type ----------------------------------------------------
-- validate_form_fields as in 009, with "budget" added to the request field types (a Budget line answer is a
-- category name, checked like text by clean_custom_fields).
create or replace function public.validate_form_fields(p_fields jsonb, p_kind text)
returns void
language plpgsql immutable set search_path = public, pg_temp
as $$
declare
  v_builtin text[] := case p_kind
    when 'request' then array['title', 'requester', 'subsystem', 'priority', 'needed_by', 'justification']
    else array['item_name', 'vendor', 'product_link', 'part_number', 'quantity', 'unit_price', 'shipping_cost', 'notes'] end;
  v_locked text[] := array['title', 'item_name', 'quantity', 'unit_price'];
  v_types  text[] := case p_kind
    when 'request' then array['text', 'textarea', 'number', 'date', 'select', 'yesno', 'url', 'section', 'budget']
    else array['text', 'textarea', 'number', 'date', 'select', 'yesno', 'url'] end;
  v_what   text := case p_kind when 'request' then 'request' else 'item' end;
  v_field  jsonb;
  v_key    text;
  v_label  text;
  v_keys   text[] := '{}';
  v_b      text;
  v_cond   jsonb;
begin
  if coalesce(jsonb_typeof(p_fields), '') <> 'array' then
    raise exception 'The % field list is missing.', v_what;
  end if;
  if jsonb_array_length(p_fields) > 80 then
    raise exception 'Too many % fields (80 max).', v_what;
  end if;

  for v_field in select * from jsonb_array_elements(p_fields) loop
    v_key := v_field ->> 'key';
    v_label := trim(coalesce(v_field ->> 'label', ''));
    if v_key is null or v_key !~ '^[a-z][a-z0-9_]{0,39}$' then
      raise exception 'Invalid field key "%".', v_key;
    end if;
    if v_key = any(v_keys) then raise exception 'The field "%" appears twice.', v_key; end if;
    v_keys := array_append(v_keys, v_key);
    if v_label = '' then raise exception 'Every field needs a label.'; end if;

    if v_key = any(v_builtin) then
      if (v_field -> 'builtin') is distinct from 'true'::jsonb then
        raise exception '"%" is a built-in field.', v_label;
      end if;
    else
      if (v_field -> 'builtin') = 'true'::jsonb then
        raise exception '"%" is not a built-in field.', v_label;
      end if;
      if not coalesce(v_field ->> 'type', '') = any(v_types) then
        raise exception 'The field "%" has an unknown type.', v_label;
      end if;
      if v_field ->> 'type' = 'select'
         and (coalesce(jsonb_typeof(v_field -> 'options'), '') <> 'array' or jsonb_array_length(v_field -> 'options') = 0) then
        raise exception 'The dropdown "%" needs at least one option.', v_label;
      end if;
      if v_field ->> 'type' = 'section' and (v_field -> 'required') = 'true'::jsonb then
        raise exception 'The section heading "%" can''t be required.', v_label;
      end if;
    end if;

    if v_key = any(v_locked)
       and ((v_field -> 'required') is distinct from 'true'::jsonb or (v_field -> 'hidden') = 'true'::jsonb or v_field ? 'showIf') then
      raise exception '"%" must stay required and always shown.', v_label;
    end if;

    -- Condition: { field, op, value }
    v_cond := v_field -> 'showIf';
    if v_cond is not null and jsonb_typeof(v_cond) <> 'null' then
      if jsonb_typeof(v_cond) <> 'object' or coalesce(v_cond ->> 'field', '') !~ '^[a-z][a-z0-9_]{0,39}$' then
        raise exception 'The condition on "%" needs a field to check.', v_label;
      end if;
      if v_cond ->> 'field' = v_key then
        raise exception '"%" can''t depend on itself.', v_label;
      end if;
      if coalesce(v_cond ->> 'op', '') not in ('equals', 'notEquals', 'isOneOf', 'isFilled', 'isEmpty') then
        raise exception 'The condition on "%" has an unknown rule.', v_label;
      end if;
      if v_cond ->> 'op' in ('equals', 'notEquals', 'isOneOf') and coalesce(v_cond #>> '{value}', '') in ('', '[]') then
        raise exception 'The condition on "%" needs a value to compare with.', v_label;
      end if;
    end if;

    -- Limits
    if v_field ? 'min' and coalesce(v_field ->> 'min', '') !~ '^-?\d*\.?\d+$' then
      raise exception 'The minimum for "%" must be a number.', v_label;
    end if;
    if v_field ? 'max' and coalesce(v_field ->> 'max', '') !~ '^-?\d*\.?\d+$' then
      raise exception 'The maximum for "%" must be a number.', v_label;
    end if;
    if v_field ? 'min' and v_field ? 'max' and (v_field ->> 'min')::numeric > (v_field ->> 'max')::numeric then
      raise exception 'The minimum for "%" is more than its maximum.', v_label;
    end if;
    if v_field ? 'maxLength'
       and (coalesce(v_field ->> 'maxLength', '') !~ '^\d+$' or (v_field ->> 'maxLength')::int not between 1 and 5000) then
      raise exception 'The maximum length for "%" must be between 1 and 5000.', v_label;
    end if;
  end loop;

  -- Conditions on request fields must point at a request field.
  if p_kind = 'request' then
    for v_field in select * from jsonb_array_elements(p_fields) where value ? 'showIf' and jsonb_typeof(value -> 'showIf') = 'object' loop
      if not (v_field #>> '{showIf,field}') = any(v_keys) then
        raise exception 'The condition on "%" refers to a field that doesn''t exist.', v_field ->> 'label';
      end if;
    end loop;
  end if;

  foreach v_b in array v_builtin loop
    if not v_b = any(v_keys) then
      raise exception 'The built-in field "%" can''t be removed — hide it instead.', v_b;
    end if;
  end loop;
end;
$$;




-- ---- 1. The field, and budgets follow it ---------------------------------------------------------------
do $$
declare
  v_form   jsonb := coalesce((select value from app_settings where key = 'form'), '{}');
  v_fields jsonb := v_form -> 'requestFields';
  v_b      jsonb := (select value -> 'budgets' from app_settings where key = 'workflow');
  v_old    text := coalesce(v_b ->> 'field', '');
  v_new    jsonb := '[]';
  v_f      jsonb;
  v_placed boolean := false;
  v_def    jsonb;
begin
  if v_old = 'budget_line' then return; end if;   -- already done
  v_def := jsonb_build_object(
    'key', 'budget_line', 'label', 'Budget line', 'type', 'budget', 'required', false, 'hidden', v_old = '',
    'help', 'Where the money comes from. It starts as your subsystem; pick something more specific if you know it.');
  -- Before any admin edits the form, the settings hold no list: write the built-in order the site shows.
  if v_fields is null or jsonb_typeof(v_fields) <> 'array' or jsonb_array_length(v_fields) = 0 then
    v_fields := '[{"key":"title","builtin":true},{"key":"requester","builtin":true},{"key":"subsystem","builtin":true},
                  {"key":"priority","builtin":true},{"key":"needed_by","builtin":true},{"key":"justification","builtin":true}]';
  end if;
  if exists (select 1 from jsonb_array_elements(v_fields) f where f ->> 'key' = 'budget_line') then return; end if;
  -- Right after the field budgets followed (or after Subsystem).
  for v_f in select * from jsonb_array_elements(v_fields) loop
    v_new := v_new || jsonb_build_array(v_f);
    if not v_placed and v_f ->> 'key' = coalesce(nullif(v_old, ''), 'subsystem') then
      v_new := v_new || jsonb_build_array(v_def);
      v_placed := true;
    end if;
  end loop;
  if not v_placed then v_new := v_new || jsonb_build_array(v_def); end if;
  insert into app_settings (key, value) values ('form', jsonb_set(v_form, '{requestFields}', v_new))
  on conflict (key) do update set value = jsonb_set(app_settings.value, '{requestFields}', v_new), updated_at = now();

  if v_old <> '' then
    -- Every request gets the category it counts against today, then budgets follow the new field.
    update requests r set data = coalesce(r.data, '{}') || jsonb_build_object('budget_line', c.cat)
    from (select id, trim(request_category(id, v_old)) cat from requests) c
    where c.id = r.id and c.cat <> '';
    update finance_purchases set category = '' where request_id is not null and category <> '';
    update app_settings set value = jsonb_set(jsonb_set(value, '{budgets,field}', '"budget_line"'), '{budgets,defaultFrom}', to_jsonb(v_old))
    where key = 'workflow';
  end if;
end;
$$;

-- ---- 2. Left empty: filled in from the answer it starts from -------------------------------------------
create or replace function public.requests_fill_budget_line()
returns trigger
language plpgsql set search_path = public, pg_temp
as $$
declare
  v_from text := (select value -> 'budgets' ->> 'defaultFrom' from app_settings where key = 'workflow');
  v_val  text;
begin
  if coalesce(v_from, '') = '' or coalesce(trim(new.data ->> 'budget_line'), '') <> '' then return new; end if;
  if not exists (select 1 from app_settings, jsonb_array_elements(value -> 'requestFields') f
                 where key = 'form' and f ->> 'key' = 'budget_line' and coalesce(f ->> 'hidden', 'false') <> 'true') then
    return new;
  end if;
  v_val := trim(coalesce(form_value(to_jsonb(new), v_from), ''));
  if v_val <> '' then new.data := coalesce(new.data, '{}') || jsonb_build_object('budget_line', v_val); end if;
  return new;
end;
$$;
drop trigger if exists requests_fill_budget_line on public.requests;
create trigger requests_fill_budget_line before insert or update on public.requests
  for each row execute function public.requests_fill_budget_line();

-- ---- 3. The Treasurer changes it, at any time ------------------------------------------------------------
alter table public.request_events drop constraint if exists request_events_kind_check;
alter table public.request_events add constraint request_events_kind_check
  check (kind in ('submitted', 'resubmitted', 'withdrawn', 'ordered', 'received', 'edited', 'cancelled', 'restored',
                  'arrived', 'unreceived', 'items_edited', 'linked', 'inventory', 'budget_line'));

/** Every budget category name (lower-cased → as written): budgets, the tree and the order. */
create or replace function public.budget_category_names()
returns table (lower_name text, name text)
language sql stable security definer set search_path = public, pg_temp
as $$
  with b as (select coalesce(value -> 'budgets', '{}') b from app_settings where key = 'workflow'),
  names as (
    select key n from b, jsonb_each(coalesce(b -> 'amounts', '{}'))
    union all select key from b, jsonb_each_text(coalesce(b -> 'parents', '{}'))
    union all select value from b, jsonb_each_text(coalesce(b -> 'parents', '{}'))
    union all select value from b, jsonb_array_elements_text(coalesce(b -> 'order', '[]')))
  select distinct on (lower(trim(n))) lower(trim(n)), trim(n) from names where trim(n) <> '' order by lower(trim(n)), n;
$$;
revoke execute on function public.budget_category_names() from public, anon;
grant execute on function public.budget_category_names() to authenticated;

create or replace function public.set_request_budget_line(p_request_id uuid, p_line text, p_note text default '')
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_req  requests%rowtype;
  v_line text := trim(coalesce(p_line, ''));
  v_old  text;
  v_name text;
begin
  if not (has_permission('request.order') or has_permission('finances.edit')) then
    raise exception 'Only the Treasurer can change a request''s budget line.';
  end if;
  select * into v_req from requests where id = p_request_id for update;
  if not found then raise exception 'That request was not found.'; end if;
  if length(trim(coalesce(p_note, ''))) > 500 then raise exception 'Keep the note under 500 characters.'; end if;
  if v_line <> '' then
    select name into v_name from budget_category_names() where lower_name = lower(v_line);
    if v_name is null then raise exception 'Pick one of the budget categories (Finances → Budget).'; end if;
    v_line := v_name;
  end if;
  v_old := coalesce(v_req.data ->> 'budget_line', '');
  if lower(v_old) = lower(v_line) then return v_line; end if;
  update requests set data = case when v_line = '' then coalesce(data, '{}') - 'budget_line'
                                  else coalesce(data, '{}') || jsonb_build_object('budget_line', v_line) end,
                      updated_at = now(), updated_by = auth.uid()
  where id = p_request_id;
  -- Left empty, it goes back to the answer it starts from (trigger); record what it ended up as.
  select coalesce(data ->> 'budget_line', '') into v_line from requests where id = p_request_id;
  update finance_purchases set category = '' where request_id = p_request_id and category <> '';
  insert into request_events (request_id, kind, actor_id, actor_name, changes, note)
  values (p_request_id, 'budget_line', auth.uid(),
          coalesce((select full_name from profiles where id = auth.uid()), ''),
          array[v_old, v_line], trim(coalesce(p_note, '')));
  return v_line;
end;
$$;
revoke execute on function public.set_request_budget_line(uuid, text, text) from public, anon;
grant execute on function public.set_request_budget_line(uuid, text, text) to authenticated;

-- ---- 4. Renaming a category renames it on requests; deleting one moves them up -------------------------
create or replace function public.rename_category(p_from text, p_to text, p_drop_budget boolean default false)
returns int
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_from    text := trim(coalesce(p_from, ''));
  v_to      text := trim(coalesce(p_to, ''));
  v_b       jsonb := coalesce((select value -> 'budgets' from app_settings where key = 'workflow'), '{}');
  v_field   text := coalesce(v_b ->> 'field', '');
  v_amounts jsonb := coalesce(v_b -> 'amounts', '{}');
  v_old     numeric;
  v_new     numeric;
  v_key     text;
  v_order   jsonb;
  v_moved   int := 0;
  v_n       int;
begin
  if not (has_permission('request.order') or has_permission('workflow.edit')) then
    raise exception 'Only the Treasurer can change budgets.';
  end if;
  if v_from = '' or v_to = '' then raise exception 'Give the category a name.'; end if;
  if length(v_to) > 80 then raise exception 'Category names can be at most 80 characters.'; end if;

  if v_field = 'budget_line' then
    -- 079: the request holds its budget line, in every status.
    update requests set data = data || jsonb_build_object('budget_line', v_to), updated_at = now()
    where lower(trim(data ->> 'budget_line')) = lower(v_from);
    get diagnostics v_moved = row_count;
  else
    -- Requests: point their ledger line at the new category ('' when that's their own answer).
    with moved as (
      insert into finance_purchases (request_id, season, category, updated_by)
      select r.id, r.season,
             case when lower(trim(form_value(to_jsonb(r), v_field))) = lower(v_to) then '' else v_to end, auth.uid()
      from requests r
      where r.status in ('Approved', 'Ordered', 'Received')
        and lower(trim(request_category(r.id, v_field))) = lower(v_from)
      on conflict (request_id) do update set category = excluded.category, updated_at = now(), updated_by = auth.uid()
      returning 1)
    select count(*) into v_moved from moved;
  end if;
  -- Purchases added on Finances.
  update finance_purchases set category = v_to, updated_at = now(), updated_by = auth.uid()
  where request_id is null and lower(trim(category)) = lower(v_from);
  get diagnostics v_n = row_count;
  v_moved := v_moved + v_n;

  -- Budgets: the old one moves over (added to the new one's if both exist).
  select sum(value::numeric) into v_old from jsonb_each_text(v_amounts) where lower(trim(key)) = lower(v_from);
  select sum(value::numeric) into v_new from jsonb_each_text(v_amounts) where lower(trim(key)) = lower(v_to) and lower(v_to) <> lower(v_from);
  if p_drop_budget then v_old := null; end if;
  for v_key in select key from jsonb_each(v_amounts) where lower(trim(key)) in (lower(v_from), lower(v_to)) loop
    v_amounts := v_amounts - v_key;
  end loop;
  if v_old is not null or v_new is not null then
    v_amounts := v_amounts || jsonb_build_object(v_to, to_char(coalesce(v_old, 0) + coalesce(v_new, 0), 'FM999999990.00'));
  end if;

  -- Order: the new name takes the old one's place (or keeps its own, when combining).
  select coalesce(jsonb_agg(x order by i), '[]') into v_order from (
    select distinct on (lower(x)) x, i from (
      select case when lower(trim(v)) in (lower(v_from), lower(v_to)) then v_to else v end as x, i
      from jsonb_array_elements_text(coalesce(v_b -> 'order', '[]')) with ordinality as t(v, i)) a
    order by lower(x), i) b;

  update app_settings set
    value = jsonb_set(jsonb_set(value, '{budgets,amounts}', v_amounts), '{budgets,order}', v_order),
    updated_at = now(), updated_by = auth.uid()
  where key = 'workflow' and value ? 'budgets';
  return v_moved;
end;
$$;
revoke execute on function public.rename_category(text, text, boolean) from public, anon;
grant execute on function public.rename_category(text, text, boolean) to authenticated;

create or replace function public.budget_rename_parents(p_from text, p_to text, p_deleting boolean default false)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_p    jsonb := coalesce((select value -> 'budgets' -> 'parents' from app_settings where key = 'workflow'), '{}');
  v_from text := lower(trim(coalesce(p_from, '')));
  v_to   text := trim(coalesce(p_to, ''));
  v_up   text := (select value from jsonb_each_text(v_p) where lower(trim(key)) = v_from limit 1);
  v_new  jsonb := '{}';
  r record;
begin
  if not (has_permission('request.order') or has_permission('workflow.edit')) then
    raise exception 'Only the Treasurer can change budgets.';
  end if;
  for r in select key c, value p from jsonb_each_text(v_p) loop
    if lower(trim(r.c)) = v_from then
      continue when p_deleting or v_to = '';
      r.c := v_to;
    end if;
    if lower(trim(r.p)) = v_from then
      if p_deleting or v_to = '' then
        continue when v_up is null;
        r.p := v_up;
      else
        r.p := v_to;
      end if;
    end if;
    continue when lower(trim(r.c)) = lower(trim(r.p)) or v_new ? r.c;
    v_new := v_new || jsonb_build_object(r.c, r.p);
  end loop;
  update app_settings set value = jsonb_set(value, '{budgets,parents}', v_new), updated_at = now(), updated_by = auth.uid()
  where key = 'workflow' and value ? 'budgets';
  -- 079: deleting a category moves the requests on it to the category above it (or back to their starting answer).
  if p_deleting and v_from <> '' then
    update requests set data = case when v_up is null then data - 'budget_line' else data || jsonb_build_object('budget_line', v_up) end,
                        updated_at = now()
    where lower(trim(data ->> 'budget_line')) = v_from;
  end if;
end;
$$;
revoke execute on function public.budget_rename_parents(text, text, boolean) from public, anon;
grant execute on function public.budget_rename_parents(text, text, boolean) to authenticated;

select public.migration_done(79, '079_budget_line.sql');
