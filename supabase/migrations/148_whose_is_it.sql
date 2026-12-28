select public.migration_begin(148);

-- 148: whose is it? Checks that compare a record's person with the one signed in always answer yes or no.
-- !! 148 IS A STAND-IN NUMBER: give it its real one before pushing.
--
-- Everyone who may change something still may: its owner, who added it, who helps on it, and roles with the permission. Nothing
-- saved changes. Each function below is the current one with only that check made certain.

-- "Edit items", or it's theirs and their role can create items (051).
create or replace function public.pmx_may_edit(p_item pm_items)
returns boolean
language sql
stable security definer
set search_path = public, pg_temp
as $$
  select coalesce('edit' = any(c), false) or (coalesce('create' = any(c), false) and (coalesce(p_item.owner_id = auth.uid(), false) or coalesce(p_item.reporter_id = auth.uid(), false)
      or exists (select 1 from pm_people where item_id = p_item.id and user_id = auth.uid() and kind = 'collab')))
  from (select pmx_caps_for(p_item.project_id, auth.uid()) as c) x;
$$;

-- "Contacted them" on a sponsor (027).
create or replace function public.log_sponsor_contact(p_id uuid, p_date date, p_note text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_card   sponsor_cards;
  v_stages jsonb := (select value -> 'stages' from app_settings where key = 'sponsors');
  v_to     text;
  v_date   date := coalesce(p_date, os_today());
  v_note   text := left(trim(coalesce(p_note, '')), 5000);
begin
  select * into v_card from sponsor_cards where id = p_id for update;
  if not found then raise exception 'That card was deleted by someone else.'; end if;
  if not (has_permission('sponsors.edit') or (coalesce(v_card.owner_id = auth.uid(), false) and has_permission('sponsors.view'))) then
    raise exception 'Only whoever is reaching out to them (the lead) or the Business Coordinator can log this.';
  end if;
  if v_date > os_today() then raise exception 'The date contacted can''t be in the future.'; end if;
  update sponsor_cards set contacted_on = greatest(coalesce(contacted_on, v_date), v_date), updated_at = now() where id = p_id;
  perform log_sponsor_activity(p_id, 'contacted', concat_ws(': ', 'Contacted them' || case when v_date <> os_today() then ' on ' || to_char(v_date, 'Mon FMDD') else '' end, nullif(v_note, '')));
  if v_card.stage = v_stages -> 0 ->> 'key' then
    v_to := coalesce((select s ->> 'key' from jsonb_array_elements(v_stages) s where s ->> 'key' = 'contacted'), v_stages -> 1 ->> 'key');
    if v_to is not null and v_to <> v_card.stage then
      update sponsor_cards set stage = v_to where id = p_id;
      perform log_sponsor_activity(p_id, 'moved', '', v_card.stage, v_to);
    end if;
  end if;
  perform notify_sponsor_watchers(p_id, concat_ws(': ', 'contacted them', nullif(left(v_note, 300), '')));
end;
$$;

-- The member's comment on their evaluation (036).
create or replace function public.eval_member_comment(p_id uuid, p_text text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare e evals; s jsonb;
begin
  select * into e from evals where id = p_id and kind = 'ce';
  s := coalesce(e.type_settings, eval_default_settings());
  if e.id is null or not coalesce((s ->> 'comments')::boolean, true)
     or not coalesce((e.status = 'shared' and e.member_id = auth.uid()), false)
        and not coalesce(e.subject_id = auth.uid() and eval_stage_ok(e.status, s -> 'visibility' -> 'eval' ->> 'subject'), false) then
    raise exception 'You can only comment on an eval that has been shared with you.';
  end if;
  update evals set member_comments = left(coalesce(p_text, ''), 4000), member_commented_at = now() where id = p_id;
end;
$$;

-- Putting a deleted event back (096).
create or replace function public.restore_deleted_record_096(p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  d deleted_records;
  v_parent uuid;
  v_done jsonb;
begin
  select * into d from deleted_records where id = p_id for update;
  if not found then raise exception 'That deleted item is no longer kept.'; end if;
  if d.kind not in ('event', 'work_item') then
    v_done := restore_deleted_record_047(p_id);
    -- 096: the sponsor cards that counted toward this source do again (unless they were given another one since)
    if d.kind = 'fund' then
      update sponsor_cards set fund_id = d.record_id
      where fund_id is null and id in (select (x #>> '{}')::uuid from jsonb_array_elements(coalesce(d.children -> 'linked_sponsor_cards', '[]')) x);
    end if;
    return v_done;
  end if;
  if d.restored_at is not null then
    raise exception '% was already restored by % on %.', d.label, coalesce(nullif(d.restored_by_name, ''), 'someone'), to_char(os_day(d.restored_at), 'Mon DD');
  end if;
  if not is_member() then raise exception 'Sign in first.'; end if;

  if d.kind = 'event' then
    if not (coalesce(d.deleted_by = auth.uid(), false) or ev_sees_all()) then
      raise exception 'Only whoever deleted it, or someone who sees every event, can put it back.';
    end if;
    if exists (select 1 from ev_events where id = d.record_id) then raise exception '% is already there.', d.label; end if;
    perform os_put_back(d.children -> 'parts');
    insert into os_comments select * from jsonb_populate_recordset(null::os_comments, d.children -> 'comments') on conflict do nothing;
    insert into ev_log (event_id, actor_id, actor_name, action, details)
    values (d.record_id, auth.uid(), coalesce(my_display_name(), ''), 'restored',
            jsonb_build_object('deleted_by', d.deleted_by_name, 'deleted_at', d.deleted_at));
  else
    if not exists (select 1 from pm_projects where id = d.scope_id) then raise exception 'Its Space was deleted too, so % can''t go back.', d.label; end if;
    perform pmx_need(d.scope_id, 'delete');
    if exists (select 1 from pm_items where id = d.record_id) then raise exception '% is already there.', d.label; end if;
    -- under something that has gone since: it comes back at the top level
    v_parent := (d.snapshot ->> 'parent_id')::uuid;
    if v_parent is not null and not exists (select 1 from pm_items where id = v_parent) then
      d.children := jsonb_set(d.children, '{parts,0,rows,0,parent_id}', 'null');
    end if;
    perform os_put_back(d.children -> 'parts');
    perform pmx_log(d.scope_id, d.record_id, 'restored', format('Put back (deleted by %s on %s)', coalesce(nullif(d.deleted_by_name, ''), 'someone'), to_char(os_day(d.deleted_at), 'Mon DD')), '{}');
  end if;

  update deleted_records set restored_at = now(), restored_by_name = coalesce(my_display_name(), '') where id = d.id;
  return jsonb_build_object('kind', d.kind, 'record_id', d.record_id, 'label', d.label,
    'path', case when d.kind = 'event' then 'events/#/events/e/' || d.record_id else 'projects/#/projects/item/' || (d.snapshot ->> 'key') end);
end;
$$;

select public.migration_done(148, '148_whose_is_it.sql');
