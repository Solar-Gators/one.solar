-- 1. A connected AI adds up last season's sponsors by the same rule as the page: a type somebody ticked as parts (or as money) in the
--    settings of the Sponsors board counts like that, whatever its name says. Nothing that was saved changes.
-- 2. An Admin gets one line in the Inbox when the schedule that sends messages, or the list of SharePoint files, has stopped. It is gone by
--    itself when it runs again. Nothing is said about one that was never set up. After how many days is a setting (Admin, Notifications).
select public.migration_begin(199);

-- ---- 1. Sponsor cards ------------------------------------------------------------------------------------------------------------

/** Sponsor cards that count as money, as countedCards in orders/js/seasonMath.js: paid, or promised. gift: parts, as the board's settings say (sponsor_gift). */
create or replace function public.aix_counted_cards(p_cards jsonb, p_stages jsonb)
returns table(id text, fund text, amount numeric, gift boolean, paid boolean) language sql stable set search_path = public, pg_temp
as $$
  select c ->> 'id', c ->> 'fund_id', coalesce((c ->> 'amount')::numeric, 0), sponsor_gift(c ->> 'kind'), s.kind in ('received', 'done')
  from jsonb_array_elements(coalesce(p_cards, '[]')) c join lateral (select coalesce(nullif(s ->> 'kind', ''), 'open') as kind, sponsor_means(s) = 'promised' as says from jsonb_array_elements(case when jsonb_typeof(p_stages) = 'array' then p_stages else '[]' end) s where s ->> 'key' = c ->> 'stage' limit 1) s on true
  where s.kind in ('received', 'done') or s.says;
$$;

-- ---- 2. Something stopped --------------------------------------------------------------------------------------------------------

/** When the schedule last came by to send messages (supabase/ops/cron_send_notifications.sql). Empty until the first time. */
create table if not exists public.os_schedule_state (one boolean primary key default true check (one), last_run timestamptz);
insert into public.os_schedule_state (one) values (true) on conflict do nothing;
alter table public.os_schedule_state enable row level security;
revoke all on public.os_schedule_state from public, anon, authenticated;

/** The sender says so at the end of each run the schedule started (not one that somebody on the website started). */
create or replace function public.os_schedule_ran()
returns void language sql security definer set search_path = public, pg_temp
as $$ insert into os_schedule_state (one, last_run) values (true, now()) on conflict (one) do update set last_run = excluded.last_run $$;
revoke execute on function public.os_schedule_ran() from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.os_schedule_ran() to service_role;
end if; end $$;

/** When a warning shows: the standard, and the least and most somebody can set. The same list as shared/limits.js (tests/limits.test.mjs compares them). Nothing for people outside the team. */
create or replace function public.limit_rules()
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select case when auth.uid() is null or is_member() then '{"needed_soon": [3, 0, 30], "delivery_late": [14, 1, 180], "dept_late": [7, 1, 180], "stock_low": [21, 1, 365], "budget_near": [80, 1, 100], "update_missing": [14, 1, 180], "no_subsystem": [14, 0, 180], "messages_stopped": [1, 0, 30], "files_stopped": [14, 0, 180]}'::jsonb end $$;

/** Whether these limits can be saved: known ones, in range, and each that changes by somebody who may change it. */
create or replace function public.limits_check(p jsonb)
returns void language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare r record; v_old jsonb := coalesce((select value from app_settings where key = 'limits'), '{}'); v_ok boolean;
begin
  if jsonb_typeof(p) is distinct from 'object' then raise exception 'Settings must be a JSON object.'; end if;
  for r in select k, p -> k as v from (select jsonb_object_keys(p) as k union select jsonb_object_keys(v_old)) x where p -> k is distinct from v_old -> k loop
    if r.v is not null then
      if not limit_rules() ? r.k then raise exception 'There is no warning called "%".', left(r.k, 40); end if;
      if r.v::text !~ '^\d{1,4}$' or r.v::text::int not between (limit_rules() -> r.k ->> 1)::int and (limit_rules() -> r.k ->> 2)::int then
        raise exception 'Use a whole number from % to %.', limit_rules() -> r.k ->> 1, limit_rules() -> r.k ->> 2;
      end if;
    end if;
    v_ok := is_member() and case r.k
      when 'needed_soon' then has_permission('settings.edit') when 'delivery_late' then has_permission('settings.edit')
      when 'dept_late' then has_permission('finances.edit')
      when 'stock_low' then has_permission('inventory.manage')
      when 'budget_near' then has_permission('finances.edit') and (has_permission('request.order') or has_permission('workflow.edit'))
      when 'update_missing' then has_permission('projects.manage')
      when 'no_subsystem' then has_permission('people.subsystems') or has_permission('users.manage')
      when 'messages_stopped' then has_permission('site.admin') when 'files_stopped' then has_permission('site.admin')
      else has_permission('settings.edit') end;
    if v_ok is not true then raise exception 'Your role does not allow this action.'; end if;
  end loop;
end;
$$;

/**
 * For who runs the site, one "Waiting on you" line for what has stopped: the schedule that sends messages, and the list of SharePoint files
 * (a re-scan comes every week). [] for everyone else, while all is fine, for one never set up, and with its limit at 0.
 */
create or replace function public.os_stopped_inbox()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v_messages date; v_files date;
begin
  if auth.uid() is null or not has_permission('site.admin') then return '[]'; end if;
  select os_day(last_run) into v_messages from os_schedule_state where team_limit('messages_stopped') > 0 and last_run < now() - make_interval(days => team_limit('messages_stopped'));
  if team_limit('files_stopped') > 0 and exists (select 1 from sharepoint_sync_keys) then
    select os_day(x.last) into v_files from (select greatest(max(seen_at), max(scanned_at)) as last from sharepoint_files) x where x.last < now() - make_interval(days => team_limit('files_stopped'));
  end if;
  if v_messages is null and v_files is null then return '[]'; end if;
  return jsonb_build_array(jsonb_build_object('app', 'admin', 'kind', 'site',
    'title', case when v_files is null then 'Scheduled messages have stopped' when v_messages is null then 'The SharePoint list has stopped' else 'Scheduled messages and the SharePoint list have stopped' end,
    'note', 'Last ran ' || concat_ws(' and ', to_char(v_messages, 'Mon FMDD'), to_char(v_files, 'Mon FMDD')),
    'href', case when v_messages is null then 'admin/#/admin/sharepoint' else 'admin/#/admin/notifications' end,
    'count', num_nonnulls(v_messages, v_files), 'due', null, 'urgent', false));
end;
$$;
revoke execute on function public.os_stopped_inbox() from public, anon;
grant execute on function public.os_stopped_inbox() to authenticated;

/** "Waiting on you" for who runs the site: problem reports nobody resolved and messages that could not be sent, and what has stopped (199). Empty for everyone else. */
create or replace function public.my_site_inbox()
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  n int;
  m int;
begin
  if auth.uid() is null or not has_permission('site.admin') then return '[]'; end if;
  select count(*) into n from client_errors where kind = 'report' and status = 'new' and last_at > now() - interval '90 days';
  select count(*) into m from notification_outbox where status = 'failed' and failed_at > now() - interval '14 days';
  if n + m = 0 then return os_stopped_inbox(); end if;
  return jsonb_build_array(jsonb_build_object('app', 'admin', 'kind', 'site',
    'title', concat_ws(' and ', case when n > 0 then n || case when n = 1 then ' problem report' else ' problem reports' end end,
                                case when m > 0 then m || case when m = 1 then ' message that could not be sent' else ' messages that could not be sent' end end),
    'note', case when n > 0 then 'Admin › Diagnostics' else 'Admin › Notifications' end,
    'href', case when n > 0 then 'admin/#/admin/diagnostics' else 'admin/#/admin/notifications' end,
    'count', n + m, 'due', null, 'urgent', false)) || os_stopped_inbox();
end;
$$;

/** What the person sees before the yes. */
create or replace function public.aix_admin_warnings_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare w text := a ->> 'warning'; s app_settings; v jsonb; v_unit text := case when a ->> 'warning' = 'budget_near' then '%' else ' days' end;
begin
  perform ai_team_only();
  if (a ? 'value') = coalesce((a ->> 'standard')::boolean, false) then raise exception 'Send a "value", or "standard": true to go back to the standard.'; end if;
  select * into s from app_settings where key = 'limits';
  v := case when a ? 'value' then s.value || jsonb_build_object(w, a -> 'value') else s.value - w end;
  perform limits_check(v);
  if v = s.value then raise exception 'It is already like that, so there is nothing to change.'; end if;
  return jsonb_build_object('title', 'Change when this warning shows?', 'yes', 'Change it', 'name', case w when 'needed_soon' then 'Needed soon' when 'delivery_late' then 'A delivery is late' when 'dept_late' then 'Too long with the department' when 'stock_low' then 'Low soon' when 'budget_near' then 'A budget is nearly used up' when 'update_missing' then 'A Space''s update is missing' when 'messages_stopped' then 'Scheduled messages stopped' when 'files_stopped' then 'SharePoint list stopped' else 'No subsystem yet' end, 'link', 'admin/#/admin',
    'record', '{"table": "app_settings", "id": "limits", "column": "key"}'::jsonb, 'print', ai_version(s.value), 'before', team_limit(w) || v_unit, 'after', coalesce(a ->> 'value', limit_rules() -> w ->> 0) || v_unit || case when a ? 'value' then '' else ' (the standard)' end, 'fields', a);
end;
$$;

select public.ai_abilities_add($a$[
 {"name":"admin_warnings","app":"","kind":"prepare","title":"Change when a warning shows","description":"Prepare changing one: needed soon (3 days), late delivery (14), too long with the department (7), low soon in Inventory (21), budget nearly used (80 %), Space update missing (14), no subsystem yet (14), scheduled messages stopped (1), SharePoint list stopped (14); for the last two 0 is never.","words":"limit threshold late soon low days","props":{"warning":{"type":"string","enum":["needed_soon","delivery_late","dept_late","stock_low","budget_near","update_missing","no_subsystem","messages_stopped","files_stopped"]},"value":{"type":"integer","min":0,"max":365,"description":"Days, or percent of a budget"},"standard":{"type":"boolean","description":"Back to the standard"}},"required":["warning"],"permissions":["settings.edit","inventory.manage","workflow.edit","finances.edit","projects.manage","people.subsystems","users.manage","site.admin"],"instead":"Who runs that app does this."}
]$a$);

select public.migration_done(199, '199_rules_and_stopped.sql');
