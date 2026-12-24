select public.migration_begin(100);

-- =============================================================================
-- 100: notices and emails quote formatted text without its marks
-- =============================================================================
--
--   Text boxes have a formatting toolbar now (shared/rich-text.js), and keep bold as **bold**. A notice or an email shows
--   plain words, so what it quotes from a comment or a note loses the marks. Nothing stored is changed.
-- =============================================================================

/** The words only: no **, *, # or link addresses (the same rules as plainText in shared/rich-text.js). */
create or replace function public.os_plain_text(p_text text)
returns text language sql immutable set search_path = public, pg_temp
as $$
  select regexp_replace(regexp_replace(regexp_replace(regexp_replace(coalesce(p_text, ''),
    '\[([^]]+)\]\((?:https?://|mailto:)[^[:space:])]+\)', '\1', 'g'),
    '^[ \t]*#{1,3}[ \t]+', '', 'gn'),
    '\*\*([^[:space:]*](?:[^*]*[^[:space:]*])?)\*\*', '\1', 'g'),
    '(^|[^*[:alnum:]_])\*([^[:space:]*](?:[^*\n]*[^[:space:]*])?)\*(?![*[:alnum:]_])', '\1\2', 'g');
$$;
revoke execute on function public.os_plain_text(text) from public, anon, authenticated;

create or replace function public.pmx_notify(p_users uuid[], p_kind text, p_item uuid, p_title text, p_body text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
as $$
declare
  v_item     pm_items;
  v_settings jsonb := (select value from app_settings where key = 'notifications');
  v_ev       jsonb := v_settings -> 'events' -> 'project_update';
  v_actor    text := coalesce(my_display_name(), 'one.solar');
  v_person   profiles;
  v_pref     jsonb;
  v_payload  jsonb;
  v_quiet    boolean := coalesce(current_setting('pm.quiet', true), '') = '1';
  v_system   boolean := coalesce(current_setting('pm.system', true), '') = '1';   -- a timed reminder: nobody "did" it
begin
  if v_system then v_actor := 'one.solar'; end if;
  p_body := os_plain_text(p_body);
  select * into v_item from pm_items where id = p_item;
  if v_item.id is null then return; end if;
  v_payload := jsonb_build_object('what', v_item.key || ': ' || p_title, 'details', regexp_replace(p_body, '\s+', ' ', 'g'),
    'actor', v_actor, 'app_path', 'projects/#/projects/item/' || v_item.key);
  for v_person in
    select pr.* from profiles pr where pr.id = any(p_users) and (v_system or pr.id is distinct from auth.uid())
      and 'view' = any(pmx_caps_for(v_item.project_id, pr.id))
  loop
    v_pref := coalesce((select notify -> p_kind from pm_prefs where user_id = v_person.id), '{}');
    if (v_pref -> 'inapp') is distinct from 'false'::jsonb then
      update pm_notifications set title = p_title, body = p_body, actor_name = v_actor, created_at = now()
      where id = (select id from pm_notifications where user_id = v_person.id and item_id = p_item and kind = p_kind
                    and read_at is null and created_at > now() - interval '10 minutes' order by id desc limit 1);
      if not found then
        insert into pm_notifications (user_id, project_id, item_id, kind, title, body, actor_name)
        values (v_person.id, v_item.project_id, p_item, p_kind, p_title, p_body, v_actor);
      end if;
    end if;
    -- Email / Teams: not for bulk edits, and only the kinds that ask something of the person unless they opted in.
    if v_quiet or v_settings is null or (v_settings -> 'enabled') is distinct from 'true'::jsonb or v_ev is null then continue; end if;
    if (v_pref -> 'email') = 'false'::jsonb then continue; end if;
    if p_kind not in ('assigned', 'mentioned', 'review', 'due', 'dependency', 'automation') and (v_pref -> 'email') is distinct from 'true'::jsonb then continue; end if;
    if (v_ev -> 'email') = 'true'::jsonb and v_person.notify_email
       and (v_person.notify_events -> 'project_update' -> 'email') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, recipient_id, email, channel, payload)
      values ('project_update', v_person.id, v_person.email, 'email', v_payload || jsonb_build_object('recipient_name', v_person.full_name));
    end if;
    if (v_ev -> 'teams') = 'true'::jsonb and v_person.notify_teams
       and (v_person.notify_events -> 'project_update' -> 'teams') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, recipient_id, email, channel, payload)
      values ('project_update', v_person.id, v_person.email, 'teams', v_payload || jsonb_build_object('recipient_name', v_person.full_name));
    end if;
  end loop;
end;
$$;

create or replace function public.add_sponsor_comment(p_id uuid, p_body text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
as $$
begin
  if not (has_permission('sponsors.edit') or has_permission('sponsors.view')) then
    raise exception 'Your role does not allow this action (sponsors.view).';
  end if;
  if coalesce(trim(p_body), '') = '' then raise exception 'Write something first.'; end if;
  if not exists (select 1 from sponsor_cards where id = p_id) then raise exception 'That card was deleted by someone else.'; end if;
  perform log_sponsor_activity(p_id, 'comment', left(trim(p_body), 5000));
  perform notify_sponsor_watchers(p_id, format('new note: %s', left(os_plain_text(trim(p_body)), 300)));
end;
$$;

select public.migration_done(100, '100_plain_notices.sql');
