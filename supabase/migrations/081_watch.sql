select public.migration_begin(81);
-- =============================================================================
-- 081: Watching, the same everywhere (plumbing consolidation, part 2)
--
--   Requests (016), sponsor cards (015) and Workbench items (051) each let people watch them, with their own table,
--   their own rule and their own piece of screen. The tables and rules stay; this adds one front door for all of
--   them, so every record page shows the same "Watching" panel (orders/js/watch.js):
--
--     * os_watch_info(kind, id): who is watching, whether I am, and whether I may add or remove other people.
--     * os_watch(kind, id, user, on): watch / stop watching, for me or (when allowed) for someone else.
--
--   Kinds: 'request', 'sponsor', 'item'. Who may add others is what it was: the requester or a lead on requests,
--   Edit sponsors on sponsor cards, and now on Workbench items, people who can change the item (before, only the
--   item's rules could add a watcher). The person added has to be able to see the item.
-- =============================================================================

create or replace function public.os_watch_info(p_kind text, p_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_users uuid[];
  v_manage boolean;
  v_owner uuid;
  v_item pm_items;
begin
  if auth.uid() is null or not is_member() then raise exception 'Sign in first.'; end if;
  if p_kind = 'request' then
    select created_by into v_owner from requests where id = p_id;
    if not found then raise exception 'That request no longer exists.'; end if;
    select array_agg(user_id order by created_at) into v_users from request_watchers where request_id = p_id;
    v_manage := v_owner = auth.uid() or has_permission('request.review') or has_permission('request.order');
  elsif p_kind = 'sponsor' then
    if not (has_permission('sponsors.edit') or has_permission('sponsors.view')) then
      raise exception 'Your role does not allow this action (sponsors.view).';
    end if;
    if not exists (select 1 from sponsor_cards where id = p_id) then raise exception 'That card was deleted by someone else.'; end if;
    select array_agg(user_id) into v_users from sponsor_watchers where card_id = p_id;
    v_manage := has_permission('sponsors.edit');
  elsif p_kind = 'item' then
    select * into v_item from pm_items where id = p_id;
    if v_item.id is null or not (v_item.project_id = any(pm_visible())) then raise exception 'That item doesn''t exist.'; end if;
    select array_agg(user_id) into v_users from pm_people where item_id = p_id and kind = 'watch';
    v_manage := v_item.archived_at is null and pmx_may_edit(v_item);
  else
    raise exception 'Unknown kind of record.';
  end if;
  return jsonb_build_object(
    'watchers', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(trim(p.full_name), ''), p.email, 'Someone'))
                                           order by array_position(v_users, p.id))
                          from profiles p where p.id = any(coalesce(v_users, '{}'))), '[]'::jsonb),
    'me', auth.uid() = any(coalesce(v_users, '{}')),
    'can_manage', coalesce(v_manage, false));
end;
$$;

create or replace function public.os_watch(p_kind text, p_id uuid, p_user uuid, p_on boolean)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_user uuid := coalesce(p_user, auth.uid());
  v_item pm_items;
begin
  if auth.uid() is null or not is_member() then raise exception 'Sign in first.'; end if;
  if p_kind = 'request' then
    perform set_request_watch(p_id, v_user, p_on);
  elsif p_kind = 'sponsor' then
    perform set_sponsor_watch(p_id, v_user, p_on);
  elsif p_kind = 'item' then
    if v_user = auth.uid() then
      perform pm_watch(p_id, p_on);
      return;
    end if;
    select * into v_item from pm_items where id = p_id;
    if v_item.id is null or not (v_item.project_id = any(pm_visible())) then raise exception 'That item doesn''t exist.'; end if;
    if v_item.archived_at is not null or not pmx_may_edit(v_item) then
      raise exception 'Only people who can change this item can add or remove other watchers.';
    end if;
    if p_on then
      if not ('view' = any(pmx_caps_for(v_item.project_id, v_user))) then
        raise exception 'That person can''t see this Space, so they can''t watch its items.';
      end if;
      insert into pm_people (item_id, user_id, kind, project_id) values (p_id, v_user, 'watch', v_item.project_id) on conflict do nothing;
    else
      delete from pm_people where item_id = p_id and user_id = v_user and kind = 'watch';
    end if;
  else
    raise exception 'Unknown kind of record.';
  end if;
end;
$$;

revoke execute on function public.os_watch_info(text, uuid) from public, anon;
revoke execute on function public.os_watch(text, uuid, uuid, boolean) from public, anon;
grant execute on function public.os_watch_info(text, uuid) to authenticated;
grant execute on function public.os_watch(text, uuid, uuid, boolean) to authenticated;

select public.migration_done(81, '081_watch.sql');
