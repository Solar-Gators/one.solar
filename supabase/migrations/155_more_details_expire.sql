select public.migration_begin(155);

-- =============================================================================
-- More personal details go after a year
-- =============================================================================
--
--   1. The yearly clearing (142) also takes: the email address on the evals of a person whose account was deleted, the
--      sender's address on alumni page messages, and which browser an error report came from.
--      What people wrote stays, and so do names, sponsor contacts and comments on work items.
--   2. Deleting an account also empties the person's rows in os_saved_once (145) and pm_last_moves (151).
--
--   No function's arguments change, so pages opened before this keep working.
-- =============================================================================

-- ---- 1. after a year --------------------------------------------------------------------------------------------------
-- Exactly these columns, besides the ones listed in 142:
--   evals            member_email             of a person whose account was deleted more than a year ago
--   eval_deletions   that address in snapshot of the same people
--   sgaa_messages    from_email               of messages sent more than a year ago
--   client_errors    ua                       of errors and problem reports first seen more than a year ago

/** Was the account behind this address deleted before p_before? By the account if there is one, or else the list of removed people. */
create or replace function public.person_email_expired(p_account uuid, p_email text, p_before timestamptz)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select case when exists (select 1 from profiles where id = p_account)
    then exists (select 1 from profiles where id = p_account and deleted_at < p_before)
    else exists (select 1 from removed_people where lower(email) = lower(p_email) and removed_at < p_before)
      and not exists (select 1 from removed_people where lower(email) = lower(p_email) and removed_at >= p_before)
      and not exists (select 1 from profiles where lower(email) = lower(p_email)) end;   -- they came back
$$;

/** Same as 142, plus the four above. Runs with the Workbench's timed work. It takes nothing, and nobody can call it. */
create or replace function public.person_details_expire()
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c_before constant timestamptz := now() - interval '1 year';
begin
  update notification_outbox set email = '', payload = '{}', error = '', details_cleared_at = now()
  where created_at < c_before and details_cleared_at is null;

  update role_changes c set target_email = ''
  where c.target_email <> '' and c.changed_at < c_before and case
    when exists (select 1 from profiles where id = c.target_id) then exists (select 1 from profiles where id = c.target_id and deleted_at < c_before)
    -- a guest who never joined, or someone deleted before 142: no profile, so the last thing known about them counts
    else not exists (select 1 from role_changes l where l.target_id = c.target_id and l.changed_at >= c_before)
      and not exists (select 1 from removed_people r where lower(r.email) = lower(c.target_email) and r.removed_at >= c_before) end;

  -- Before the list of removed people is cleared: it's how an eval without an account is recognised.
  update evals e set member_email = '' where e.member_email <> '' and person_email_expired(
    coalesce(e.subject_id, e.member_id, case when e.kind = 'self' then e.evaluator_id end), e.member_email, c_before);
  -- The kept copy of a deleted eval: the same address in it. The rest of the copy stays, so it can still be put back.
  update eval_deletions d set snapshot = jsonb_set(d.snapshot, '{member_email}', '""')
  where coalesce(d.snapshot ->> 'member_email', '') <> '' and person_email_expired(
    coalesce(d.snapshot ->> 'subject_id', d.snapshot ->> 'member_id', case when d.snapshot ->> 'kind' = 'self' then d.snapshot ->> 'evaluator_id' end)::uuid,
    d.snapshot ->> 'member_email', c_before);

  update sgaa_messages set from_email = '' where created_at < c_before and from_email <> '';
  update client_errors set ua = '' where at < c_before and ua <> '';

  update removed_people set email = '' where removed_at < c_before and email <> '';

  -- The same lines of the message log, in the kept copy of an order that was deleted (083, 107). The rest of the copy stays.
  update deleted_records d set children = jsonb_set(d.children, '{parts}', (
    select jsonb_agg(case when part ->> 't' <> 'notification_outbox' then part else jsonb_set(part, '{rows}', (
        select jsonb_agg(case when (line ->> 'created_at')::timestamptz >= c_before or line ->> 'details_cleared_at' is not null then line
                              else line || jsonb_build_object('email', '', 'payload', '{}'::jsonb, 'error', '', 'details_cleared_at', now()) end order by m)
        from jsonb_array_elements(part -> 'rows') with ordinality l(line, m))) end order by n)
    from jsonb_array_elements(d.children -> 'parts') with ordinality p(part, n)))
  where jsonb_path_exists(d.children, '$.parts[*] ? (@.t == "notification_outbox").rows[*]') and exists (
    select 1 from jsonb_path_query(d.children, '$.parts[*] ? (@.t == "notification_outbox").rows[*]') line
    where (line ->> 'created_at')::timestamptz < c_before and line ->> 'details_cleared_at' is null);
end;
$$;

-- ---- 2. deleting an account --------------------------------------------------------------------------------------------
/** Same as 142, plus os_saved_once and pm_last_moves (151). */
create or replace function public.person_account_deleted()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_p     profiles;
  v_old   text[];
  v_was   text := coalesce(current_setting('onesolar.roles_logged', true), '');
  v       pm_views;
  v_to    uuid;
begin
  select * into v_p from profiles where id = old.id for update;
  if not found then return null; end if;
  if v_p.accepted_at is null and not is_member(old.id) and not is_former_member(old.id) then
    delete from profiles where id = old.id;
    return null;
  end if;

  if not is_former_member(old.id) then   -- deleted in Supabase while still on the team
    v_old := roles_of(old.id);
    perform set_config('onesolar.roles_logged', 'on', true);
    insert into profile_roles (user_id, role) values (old.id, 'alumni');   -- replaces every other role
    if v_was <> 'on' then perform log_role_change(old.id, v_old, roles_of(old.id), 'deactivate_person', 'The account was deleted.'); end if;
    perform set_config('onesolar.roles_logged', v_was, true);
  end if;

  -- Boards and views others use go on: to the Space's lead, somebody else who may manage its boards, or an Admin.
  -- One shared with some people goes to one of them who can open it. Private ones go with the account.
  for v in select * from pm_views where owner_id = old.id and sharing <> 'private' loop
    if v.sharing = 'people' then
      select s.u into v_to from unnest(v.shared_with) with ordinality s(u, n)
      where s.u <> old.id and is_member(s.u) and (v.project_id is null or 'view' = any (pmx_caps_for(v.project_id, s.u))) order by s.n limit 1;
    else
      select c.u into v_to from (
        select lead_id as u, 1 as n, null::timestamptz as since from pm_projects where id = v.project_id
        union all select user_id, 2, added_at from pm_members where project_id = v.project_id
        union all select user_id, case when user_id = auth.uid() then 3 else 4 end, null from profile_roles where role = 'admin') c
      where c.u <> old.id and is_member(c.u) and (v.project_id is null or 'boards' = any (pmx_caps_for(v.project_id, c.u)))
      order by c.n, c.since, c.u limit 1;
    end if;
    if v_to is not null then update pm_views set owner_id = v_to, shared_with = array_remove(shared_with, v_to) where id = v.id; end if;
  end loop;

  -- What was only theirs.
  delete from pm_views where owner_id = old.id;
  delete from pm_members where user_id = old.id;
  delete from pm_people where user_id = old.id and kind = 'watch';
  delete from eval_assignments where (subject_kind = 'person' and subject_value = old.id::text)   -- as 053 does: the general rule takes over
    or (evaluator_kind = 'person' and evaluator_value = old.id::text);
  delete from gw_editors where user_id = old.id;
  delete from gw_requests where user_id = old.id;
  delete from pm_prefs where user_id = old.id;
  delete from pm_notifications where user_id = old.id;
  delete from os_notices where user_id = old.id;
  delete from os_mentions where user_id = old.id;
  delete from notification_outbox where recipient_id = old.id;
  delete from request_watchers where user_id = old.id;
  delete from sponsor_watchers where user_id = old.id;
  delete from inventory_prefs where user_id = old.id;
  delete from vault_prefs where user_id = old.id;
  delete from ai_requests where user_id = old.id;
  delete from ai_log where user_id = old.id;
  delete from ai_connections where user_id = old.id;
  delete from sgaa_contacts where user_id = old.id;
  delete from sgaa_alumni where user_id = old.id;
  delete from os_saved_once where user_id = old.id;   -- 145: what their pages saved, to answer the same save sent twice
  delete from pm_last_moves where user_id = old.id;   -- 151: their own Undo
  delete from season_people where user_id = old.id;   -- 138: someone who is removed goes from past seasons' lists too

  update profiles set full_name = coalesce(nullif(btrim(full_name), ''), 'A former member'), email = 'deleted:' || id,
    notify_email = false, notify_teams = false, notify_events = '{}', deleted_at = now() where id = old.id;
  return null;
end;
$$;
-- Accounts deleted since 145.
delete from public.os_saved_once where user_id in (select id from public.profiles where deleted_at is not null);

revoke execute on function public.person_email_expired(uuid, text, timestamptz), public.person_details_expire(), public.person_account_deleted()
  from public, anon, authenticated;

select public.migration_done(155, '155_more_details_expire.sql');
