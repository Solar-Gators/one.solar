select public.migration_begin(106);

-- =============================================================================
-- 106: starting a season can't go wrong for good
-- =============================================================================
--
--   A practice season change (December 2026) showed that two people pressing Start skipped a year, a typed year could skip
--   more, nothing could be taken back, and a draft from last season was submitted against last season's budget.
--   1. season_changes: who started which season, and when; and if it was undone.
--   2. start_new_season(): only the season right after this one, and not a second one within six months unless the calendar
--      has caught up with it.
--   3. undo_new_season(): back to the season before, until something is submitted, bought or received in the new one.
--   4. save_request(): submitting something from an earlier season gives it this season's number and budget. Its old
--      number is kept in requests.former_numbers, so links in old emails still open it.
--   Nothing stored before this is changed.
-- =============================================================================

create table if not exists public.season_changes (
  id               bigint generated always as identity primary key,
  from_season      text not null,
  to_season        text not null,
  from_prefix      text,                          -- general.seasonPrefix and seasonStarted before, to put back
  from_started     text,
  started_at       timestamptz not null default now(),
  started_by       uuid references public.profiles(id) on delete set null,
  started_by_name  text not null default '',
  undone_at        timestamptz,
  undone_by_name   text not null default ''
);
alter table public.season_changes enable row level security;
drop policy if exists "members" on public.season_changes;
create policy "members" on public.season_changes for select to authenticated using (is_member());
revoke all on public.season_changes from anon, authenticated;
grant select on public.season_changes to authenticated;

alter table public.requests add column if not exists former_numbers text[] not null default '{}';

/** Start the season after this one, e.g. '2027-2028'. Returns the new ID prefix (e.g. 'SG27'). 106: never skips a year. */
create or replace function public.start_new_season(p_season text)
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_general jsonb;
  v_current text;
  v_new     text := trim(coalesce(p_season, ''));
  v_start   int;
  v_prefix  text;
  v_last    season_changes;
  v_next    text;
begin
  perform require_permission('seasons.manage');
  if v_new !~ '^\d{4}-\d{4}$' or split_part(v_new, '-', 2)::int <> split_part(v_new, '-', 1)::int + 1 then
    raise exception 'Enter the season as YYYY-YYYY, e.g. 2027-2028.';
  end if;
  v_start := split_part(v_new, '-', 1)::int;

  select value into v_general from app_settings where key = 'general' for update;   -- one at a time
  v_current := coalesce(v_general ->> 'season', '');
  select * into v_last from season_changes where undone_at is null order by id desc limit 1;
  if v_new = v_current and v_last.to_season = v_current then
    raise exception '% has already started: % started it on %.', v_current,
      coalesce(nullif(v_last.started_by_name, ''), 'someone'), to_char(v_last.started_at at time zone 'America/New_York', 'FMMonth FMDD');
  end if;
  if v_current ~ '^\d{4}-\d{4}$' then
    if v_start <= split_part(v_current, '-', 1)::int then
      raise exception 'The new season must come after the current one (%).', v_current;
    end if;
    v_next := format('%s-%s', split_part(v_current, '-', 1)::int + 1, split_part(v_current, '-', 1)::int + 2);
    if v_new <> v_next then raise exception 'The season after % is %. A year can''t be skipped.', v_current, v_next; end if;
  end if;
  -- Two people both starting "the next season" used to skip a year.
  if v_last.to_season = v_current and v_last.started_at > now() - interval '180 days'
     and v_start > extract(year from now() at time zone 'America/New_York')::int then
    raise exception '% only started on % (by %), so it''s too early for %.', v_current,
      to_char(v_last.started_at at time zone 'America/New_York', 'FMMonth FMDD'), coalesce(nullif(v_last.started_by_name, ''), 'someone'), v_new;
  end if;
  if exists (select 1 from requests where season = v_new) then
    raise exception 'There are already requests in %.', v_new;
  end if;

  v_prefix := coalesce(nullif(v_general ->> 'requestIdPrefix', ''), 'SG') || right(v_start::text, 2);
  insert into season_changes (from_season, to_season, from_prefix, from_started, started_by, started_by_name)
  values (v_current, v_new, v_general ->> 'seasonPrefix', v_general ->> 'seasonStarted', auth.uid(), coalesce(my_display_name(), ''));
  update app_settings
     set value = v_general || jsonb_build_object('season', v_new, 'seasonPrefix', v_prefix,
                                                 'seasonStarted', (now() at time zone 'America/New_York')::date),
         updated_at = now(), updated_by = auth.uid()
   where key = 'general';
  insert into request_counters (season, last) values (v_new, 0) on conflict (season) do nothing;
  return v_prefix;
end;
$$;

/** What stops the last season change from being undone, in words; '' when nothing does. */
create or replace function public.season_undo_problem()
returns text
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  c season_changes;
  n int;
begin
  if not has_permission('seasons.manage') then return 'Your role can''t start or undo a season.'; end if;
  select * into c from season_changes where undone_at is null order by id desc limit 1;
  if c.id is null or c.to_season <> current_season() or c.from_season = '' then return 'There''s no season change to undo.'; end if;
  select count(*) into n from requests where season = c.to_season and status <> 'Draft';
  if n > 0 then return format('%s request%s already submitted in %s.', n, case when n = 1 then ' was' else 's were' end, c.to_season); end if;
  select count(*) into n from finance_purchases where season = c.to_season and created_at >= c.started_at;
  if n > 0 then return format('%s purchase%s already added to %s in Finances.', n, case when n = 1 then ' was' else 's were' end, c.to_season); end if;
  select count(*) into n from finance_funds where season = c.to_season and updated_at >= c.started_at;
  if n > 0 then return format('%s funding source%s already added to %s in Finances.', n, case when n = 1 then ' was' else 's were' end, c.to_season); end if;
  return '';
end;
$$;

/** Take the last season change back. Drafts begun since then move back with it. Returns the season it's now. */
create or replace function public.undo_new_season()
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c   season_changes;
  g   jsonb;
  why text;
  r   record;
begin
  perform require_permission('seasons.manage');
  select value into g from app_settings where key = 'general' for update;
  why := season_undo_problem();
  if why <> '' then raise exception 'This can''t be undone any more. %', why; end if;
  select * into c from season_changes where undone_at is null order by id desc limit 1 for update;

  g := (g - 'seasonPrefix' - 'seasonStarted') || jsonb_build_object('season', c.from_season)
    || case when c.from_prefix is null then '{}'::jsonb else jsonb_build_object('seasonPrefix', c.from_prefix) end
    || case when c.from_started is null then '{}'::jsonb else jsonb_build_object('seasonStarted', c.from_started) end;
  update app_settings set value = g, updated_at = now(), updated_by = auth.uid() where key = 'general';   -- 097 puts the budgets back
  for r in select id from requests where season = c.to_season order by created_at, request_number loop
    update requests set season = c.from_season, request_number = next_request_number(),
           former_numbers = array_append(former_numbers, request_number) where id = r.id;
  end loop;
  delete from request_counters where season = c.to_season;
  update season_changes set undone_at = now(), undone_by_name = coalesce(my_display_name(), '') where id = c.id;
  return c.from_season;
end;
$$;
revoke execute on function public.season_undo_problem(), public.undo_new_season() from public, anon;
grant execute on function public.season_undo_problem(), public.undo_new_season() to authenticated;

-- The day a season started is kept like the season itself: saving the team settings can't change it (077 otherwise).
create or replace function public.update_settings(p_key text, p_value jsonb)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_locked jsonb;
begin
  if p_key in ('general', 'form') then
    perform require_permission('settings.edit');
  elsif p_key in ('lists', 'appearance', 'layout', 'exports', 'onesolar') then
    perform require_permission('site.customize');
  elsif p_key = 'workflow' then
    perform require_permission('workflow.edit');
  elsif p_key = 'notifications' then
    perform require_permission('site.admin');
  elsif p_key = 'ledger' then
    perform require_permission('finances.edit');
  else
    raise exception 'Unknown settings key "%".', p_key;
  end if;
  if jsonb_typeof(p_value) <> 'object' then
    raise exception 'Settings must be a JSON object.';
  end if;

  if p_key = 'form' then
    if coalesce(jsonb_typeof(p_value -> 'subsystems'), '') <> 'array' or jsonb_array_length(p_value -> 'subsystems') = 0 then
      raise exception 'At least one subsystem is required.';
    end if;
    if coalesce(jsonb_typeof(p_value -> 'priorities'), '') <> 'array' or jsonb_array_length(p_value -> 'priorities') = 0 then
      raise exception 'At least one priority is required.';
    end if;
    perform validate_form_fields(p_value -> 'requestFields', 'request');
    perform validate_form_fields(p_value -> 'itemFields', 'item');
  end if;

  if p_key = 'appearance' and length(coalesce(p_value ->> 'logo', '')) > 400000 then
    raise exception 'The logo is too large. Use an image under 300 KB.';
  end if;
  if p_key = 'appearance' and coalesce(p_value ->> 'accent', '') !~ '^(#[0-9a-fA-F]{6})?$' then
    raise exception 'The accent color must look like #f26b1d.';
  end if;

  if p_key = 'workflow' and coalesce(jsonb_typeof(p_value -> 'rules'), 'array') <> 'array' then
    raise exception 'Workflow rules must be a list.';
  end if;
  if p_key = 'notifications' and coalesce(p_value ->> 'siteUrl', '') !~ '^(https?://\S+)?$' then
    raise exception 'The site address must start with https://';
  end if;
  if p_key = 'ledger' then
    perform validate_ledger_settings(p_value);
  end if;
  if p_key = 'onesolar' then
    perform validate_onesolar_settings(p_value);
  end if;

  if p_key = 'general' then
    select coalesce(jsonb_object_agg(k, value -> k), '{}') into v_locked
    from app_settings, unnest(array['schemaVersion', 'season', 'seasonPrefix', 'seasonStarted']) k
    where key = 'general' and value ? k;
    p_value := (p_value - 'schemaVersion' - 'season' - 'seasonPrefix' - 'seasonStarted') || v_locked;
  end if;

  insert into app_settings (key, value, updated_at, updated_by)
  values (p_key, p_value, now(), auth.uid())
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
end;
$$;

/** 013, and 106: what's submitted from an earlier season becomes this season's. */
create or replace function public.save_request(p_id uuid, p_request jsonb, p_items jsonb, p_action text)
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_uid       uuid := auth.uid();
  v_submit    boolean := p_action = 'submit';
  v_form      jsonb;
  v_rf        jsonb;
  v_if        jsonb;
  v_errors    text[] := '{}';
  v_existing  requests;
  v_prev_snap jsonb;
  v_changes   text[] := '{}';
  v_id        uuid;
  v_number    text;
  v_title     text := trim(coalesce(p_request ->> 'title', ''));
  v_requester text := trim(coalesce(p_request ->> 'requester', ''));
  v_subsystem text := trim(coalesce(p_request ->> 'subsystem', ''));
  v_priority  text := trim(coalesce(p_request ->> 'priority', ''));
  v_needed    text := trim(coalesce(p_request ->> 'needed_by', ''));
  v_just      text := trim(coalesce(p_request ->> 'justification', ''));
  v_needed_by date;
  v_values    jsonb;
  v_custom    record;
  v_rdata     jsonb;
  v_field     jsonb;
  v_key       text;
  v_val       text;
  v_items     jsonb := '[]';
  v_item      jsonb;
  v_n         int := 0;
  v_qty_txt   text;
  v_price_txt text;
  v_label     text;
  v_qty_bad   boolean;
  v_price_bad boolean;
  v_ship_txt  text;
  v_ship_bad  boolean;
  v_vendors   text[];
  v_season    text := current_season();
begin
  if v_uid is null then raise exception 'You must be signed in.'; end if;
  if p_action not in ('draft', 'submit') then raise exception 'action must be draft or submit'; end if;

  select value into v_form from app_settings where key = 'form';
  v_rf := coalesce(v_form -> 'requestFields', '[]');
  v_if := coalesce(v_form -> 'itemFields', '[]');
  if v_priority = '' then v_priority := coalesce(v_form ->> 'defaultPriority', ''); end if;

  -- Built-in request fields
  if v_title = '' then
    v_errors := array_append(v_errors, form_field_label(v_rf, 'title', 'Request title') || ' is required.');
  end if;
  if v_subsystem <> '' and not (v_form -> 'subsystems') ? v_subsystem then
    v_errors := array_append(v_errors, format('Unknown subsystem "%s".', v_subsystem));
  end if;
  if v_priority <> '' and not (v_form -> 'priorities') ? v_priority then
    v_errors := array_append(v_errors, format('Unknown priority "%s".', v_priority));
  end if;
  if v_needed <> '' then
    if is_valid_date(v_needed) then
      v_needed_by := v_needed::date;
    else
      v_errors := array_append(v_errors, form_field_label(v_rf, 'needed_by', 'Needed-by date') || ' must be a valid date.');
    end if;
  end if;

  if v_submit then
    v_values := jsonb_build_object('requester', v_requester, 'subsystem', v_subsystem, 'priority', v_priority,
                                   'needed_by', v_needed, 'justification', v_just);
    for v_field in select * from jsonb_array_elements(v_rf) loop
      continue when (v_field -> 'builtin') is distinct from 'true'::jsonb or v_field ->> 'key' = 'title'
                 or (v_field -> 'hidden') = 'true'::jsonb or (v_field -> 'required') is distinct from 'true'::jsonb
                 or not field_visible(v_field, p_request, null);
      if coalesce(v_values ->> (v_field ->> 'key'), '') = '' then
        v_errors := array_append(v_errors, (v_field ->> 'label') || ' is required.');
      end if;
    end loop;
  end if;

  -- Custom request fields
  select * into v_custom from clean_custom_fields(v_rf, p_request -> 'data', '', v_submit, p_request, null);
  v_rdata := v_custom.o_data;
  v_errors := v_errors || v_custom.o_errors;

  -- Items: drop fully blank rows, validate the rest.
  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]')) loop
    v_qty_txt   := regexp_replace(trim(coalesce(v_item ->> 'quantity', '')), '[$,]', '', 'g');
    v_price_txt := regexp_replace(trim(coalesce(v_item ->> 'unit_price', '')), '[$,]', '', 'g');
    v_ship_txt  := regexp_replace(trim(coalesce(v_item ->> 'shipping_cost', '')), '[$,]', '', 'g');
    continue when trim(coalesce(v_item ->> 'item_name', '')) = '' and trim(coalesce(v_item ->> 'vendor', '')) = ''
              and trim(coalesce(v_item ->> 'product_link', '')) = '' and trim(coalesce(v_item ->> 'part_number', '')) = ''
              and trim(coalesce(v_item ->> 'notes', '')) = '' and v_qty_txt = '' and v_price_txt = '' and v_ship_txt = ''
              and not exists (select 1 from jsonb_each_text(case when jsonb_typeof(v_item -> 'data') = 'object'
                                                                 then v_item -> 'data' else '{}' end) d
                              where trim(d.value) <> '');
    v_n := v_n + 1;
    v_label := 'Item ' || v_n || ': ';
    v_qty_bad := false;
    v_price_bad := false;
    v_ship_bad := false;

    if v_qty_txt <> '' and (v_qty_txt !~ '^\d*\.?\d+$' or v_qty_txt::numeric <= 0) then
      v_errors := array_append(v_errors, v_label || form_field_label(v_if, 'quantity', 'Quantity') || ' must be a positive number.');
      v_qty_txt := '';
      v_qty_bad := true;
    end if;
    if v_price_txt <> '' and v_price_txt !~ '^\d*\.?\d+$' then
      v_errors := array_append(v_errors, v_label || form_field_label(v_if, 'unit_price', 'Unit price') || ' must be a number of 0 or more.');
      v_price_txt := '';
      v_price_bad := true;
    end if;
    if v_ship_txt <> '' and v_ship_txt !~ '^\d*\.?\d+$' then
      v_errors := array_append(v_errors, v_label || form_field_label(v_if, 'shipping_cost', 'Shipping') || ' must be a number of 0 or more.');
      v_ship_txt := '';
      v_ship_bad := true;
    end if;

    if v_submit then
      -- Item name, quantity and unit price are always required; others per settings.
      foreach v_key in array array['item_name', 'vendor', 'product_link', 'part_number', 'quantity', 'unit_price', 'shipping_cost', 'notes'] loop
        select f into v_field from jsonb_array_elements(v_if) f where f ->> 'key' = v_key;
        continue when v_key not in ('item_name', 'quantity', 'unit_price')
                   and (v_field is null or (v_field -> 'required') is distinct from 'true'::jsonb or (v_field -> 'hidden') = 'true'::jsonb
                        or not field_visible(v_field, p_request, v_item));
        -- Already reported as invalid; don't also say it's missing.
        continue when (v_key = 'quantity' and v_qty_bad) or (v_key = 'unit_price' and v_price_bad)
                   or (v_key = 'shipping_cost' and v_ship_bad);
        v_val := case v_key when 'quantity' then v_qty_txt when 'unit_price' then v_price_txt
                            when 'shipping_cost' then v_ship_txt
                            else trim(coalesce(v_item ->> v_key, '')) end;
        if v_val = '' then
          v_errors := array_append(v_errors, v_label || form_field_label(v_if, v_key, initcap(replace(v_key, '_', ' '))) || ' is required.');
        end if;
      end loop;
    end if;

    select * into v_custom from clean_custom_fields(v_if, v_item -> 'data', v_label, v_submit, p_request, v_item);
    v_errors := v_errors || v_custom.o_errors;

    v_items := v_items || jsonb_build_object(
      'item_name',    trim(coalesce(v_item ->> 'item_name', '')),
      'vendor',       trim(coalesce(v_item ->> 'vendor', '')),
      'product_link', trim(coalesce(v_item ->> 'product_link', '')),
      'part_number',  trim(coalesce(v_item ->> 'part_number', '')),
      'quantity',     nullif(v_qty_txt, ''),
      'unit_price',   nullif(v_price_txt, ''),
      'shipping_cost', nullif(v_ship_txt, ''),
      'notes',        trim(coalesce(v_item ->> 'notes', '')),
      'data',         v_custom.o_data
    );
  end loop;
  if v_submit and v_n = 0 then v_errors := array_append(v_errors, 'Add at least one item.'); end if;

  -- One vendor per request (setting form.oneVendorPerRequest, on unless set to false;
  -- skipped when the Vendor field is hidden). Compared ignoring case and spacing.
  if (v_form -> 'oneVendorPerRequest') is distinct from 'false'::jsonb
     and not exists (select 1 from jsonb_array_elements(v_if) f where f ->> 'key' = 'vendor' and (f -> 'hidden') = 'true'::jsonb) then
    select array_agg(v order by v) into v_vendors from (
      select min(i ->> 'vendor') as v
      from jsonb_array_elements(v_items) i
      where trim(i ->> 'vendor') <> ''
      group by lower(regexp_replace(trim(i ->> 'vendor'), '\s+', ' ', 'g'))
    ) d;
    if cardinality(v_vendors) > 1 then
      v_errors := array_append(v_errors, format(
        'All items in a request must come from the same %s. This one has: %s. Split them into separate requests.',
        lower(form_field_label(v_if, 'vendor', 'Vendor')), array_to_string(v_vendors, ', ')));
    end if;
  end if;

  if cardinality(v_errors) > 0 then
    raise exception using message = 'Please fix the following:', detail = array_to_string(v_errors, E'\n');
  end if;

  if p_id is null then
    insert into requests (created_by, title, requester, subsystem, priority, needed_by, justification, data, status)
    values (v_uid, v_title, v_requester, v_subsystem, v_priority, v_needed_by, v_just, v_rdata,
            case when v_submit then 'Submitted' else 'Draft' end)
    returning id, request_number into v_id, v_number;
  else
    select * into v_existing from requests where id = p_id for update;
    if not found then raise exception 'Request not found.'; end if;
    if v_existing.created_by is distinct from v_uid then
      raise exception 'Only the person who created % can edit it.', v_existing.request_number;
    end if;
    if v_existing.status not in ('Draft', 'Changes Requested') then
      raise exception '% is "%" and can no longer be edited.', v_existing.request_number, v_existing.status;
    end if;
    update requests set
      title = v_title, requester = v_requester, subsystem = v_subsystem, priority = v_priority,
      needed_by = v_needed_by, justification = v_just, data = v_rdata,
      status = case when v_submit then 'Submitted' else 'Draft' end,
      updated_at = now()
    where id = p_id;
    delete from request_items where request_id = p_id;
    v_id := p_id;
    v_number := v_existing.request_number;
    -- 106: started in an earlier season and submitted now: it's this season's request, with this season's number and budget
    if v_submit and v_season <> '' and coalesce(v_existing.season, '') <> v_season then
      v_number := next_request_number();
      update requests set season = v_season, request_number = v_number,
             former_numbers = array_append(former_numbers, v_existing.request_number) where id = p_id;
    end if;
  end if;

  insert into request_items (request_id, position, item_name, vendor, product_link, part_number, quantity, unit_price, shipping_cost, notes, data)
  select v_id, (e.ord - 1)::int, e.item ->> 'item_name', e.item ->> 'vendor', e.item ->> 'product_link',
         e.item ->> 'part_number', (e.item ->> 'quantity')::numeric, (e.item ->> 'unit_price')::numeric,
         (e.item ->> 'shipping_cost')::numeric, e.item ->> 'notes', e.item -> 'data'
  from jsonb_array_elements(v_items) with ordinality as e(item, ord);

  if v_submit then
    -- History: first submission, or a resubmission with what changed since the
    -- reviewer last saw it (compared with the snapshot taken at that submission).
    select snapshot into v_prev_snap from request_events
    where request_id = v_id and kind in ('submitted', 'resubmitted') order by id desc limit 1;
    if v_prev_snap is not null then
      v_changes := describe_request_changes(v_prev_snap, request_snapshot(v_id), v_form);
    end if;
    if p_id is not null and v_number <> v_existing.request_number then
      v_changes := array_append(v_changes, format('Was %s in %s', v_existing.request_number, coalesce(nullif(v_existing.season, ''), 'an earlier season')));
    end if;
    insert into request_events (request_id, kind, actor_id, actor_name, changes, snapshot)
    values (v_id, case when v_prev_snap is null then 'submitted' else 'resubmitted' end,
            v_uid, my_display_name(), v_changes, request_snapshot(v_id));
    perform on_request_submitted(v_id);
  end if;

  return v_number;
end;
$$;

select public.migration_done(106, '106_season_safety.sql');
