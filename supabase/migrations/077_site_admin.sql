select public.migration_begin(77);
-- 077: "Run one.solar": a team-wide permission for Admin → Notifications and Admin → Diagnostics.
--
--   Until now both pages needed "Workflow, budgets & notifications" (workflow.edit), an Orders permission, so
--   whoever runs the site also had to be able to change Orders' approval rules (and the other way round).
--   site.admin now covers:
--     * the "notifications" settings (who gets which message, by email / Teams, the site address)
--     * the notification log: reading it, "Retry", "Send me a test"
--     * Diagnostics: reading errors and problem reports, marking them resolved, clearing old ones
--   workflow.edit keeps Orders' approval rules and budgets.
--
--   Nobody loses anything: every position that had workflow.edit gets site.admin too. Like workflow.edit,
--   only an Admin can give a position that has it (role_is_privileged).

insert into public.permissions (key, label, description, sort) values
  ('site.admin', 'Run one.solar: notifications & diagnostics',
   'Choose which messages the team gets by email and Teams, see the message log, and see errors and problem reports from every app (Admin → Notifications, Admin → Diagnostics).', 95)
on conflict (key) do nothing;
insert into public.role_permissions (role, permission)
select role, 'site.admin' from public.role_permissions where permission = 'workflow.edit'
on conflict do nothing;
insert into public.role_permissions (role, permission) values ('admin', 'site.admin') on conflict do nothing;
select public.record_permissions_snapshot();

-- Only Admins hand out positions that can run the site.
create or replace function public.role_is_privileged(p_role text)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select p_role = 'admin' or exists (
    select 1 from role_permissions where role = p_role and permission in ('users.manage', 'roles.edit', 'workflow.edit', 'site.admin'));
$$;

-- ---- the notification log --------------------------------------------------------------------
drop policy if exists "leads read" on public.notification_outbox;
create policy "leads read" on public.notification_outbox for select to authenticated using (public.has_permission('site.admin'));

create or replace function public.retry_notification(p_id bigint)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform require_permission('site.admin');
  update notification_outbox set status = 'pending', attempts = 0, error = '' where id = p_id and status = 'failed';
end;
$$;

create or replace function public.queue_test_notification(p_channel text)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_me profiles;
begin
  perform require_permission('site.admin');
  select * into v_me from profiles where id = auth.uid();
  if p_channel not in ('email', 'teams') then raise exception 'Channel must be email or teams.'; end if;
  insert into notification_outbox (event, request_id, recipient_id, email, channel, payload)
  values ('test', null, v_me.id, v_me.email, p_channel, jsonb_build_object('recipient_name', v_me.full_name));
end;
$$;

-- ---- Diagnostics ----------------------------------------------------------------------------------
drop policy if exists "admins read" on public.client_errors;
create policy "admins read" on public.client_errors for select to authenticated
  using (public.is_member() and public.has_permission('site.admin'));

create or replace function public.set_client_error_status(p_id bigint, p_status text)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform require_permission('site.admin');
  if p_status not in ('new', 'resolved') then raise exception 'Unknown status.'; end if;
  update client_errors set status = p_status where id = p_id;
end;
$$;

create or replace function public.purge_old_diagnostics()
returns int
language plpgsql security definer set search_path = public, pg_temp
as $$
declare n int;
begin
  perform require_permission('site.admin');
  delete from client_errors where last_at < now() - interval '90 days';
  get diagnostics n = row_count;
  return n;
end;
$$;

-- ---- settings: "notifications" needs site.admin (029's function, one line changed) ------------------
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
    from app_settings, unnest(array['schemaVersion', 'season', 'seasonPrefix']) k
    where key = 'general' and value ? k;
    p_value := (p_value - 'schemaVersion' - 'season' - 'seasonPrefix') || v_locked;
  end if;

  insert into app_settings (key, value, updated_at, updated_by)
  values (p_key, p_value, now(), auth.uid())
  on conflict (key) do update set value = excluded.value, updated_at = now(), updated_by = auth.uid();
end;
$$;

select public.migration_done(77, '077_site_admin.sql');
