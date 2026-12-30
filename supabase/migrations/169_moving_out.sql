-- Moving an item out of a Space takes it away from the people there, like archiving it does: whoever runs the Space it goes to can
--   archive it, and in a private Space the team no longer sees it. So it now needs the same as archiving (running the Space it
--   leaves), or having created the item. Before, anyone who worked in the Space could move anybody's item out.
-- Unchanged: adding items in the Space it goes to is still needed, Admins move anything, and items already moved stay where they are.
select public.migration_begin(169);

/**
 * Move an item to another project. It gets that project's next number (its old name still opens it), keeps its
 * whole history, comments, checklist, documents and links. Items that were under it stay behind, under what it
 * was under. p: { project_id, type_id, status_id }
 * Out of a Space: whoever runs it, or whoever created the item and still works there. Not its owner: anyone who works there can
 * make themselves the owner.
 */
create or replace function public.pm_move_item(p_id uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o        pm_items;
  n        pm_items;
  v_to     uuid := pmx_uuid(p ->> 'project_id');
  v_type   pm_types;
  v_st     pm_statuses;
  v_seq    int;
  v_key    text;
  v_drop   jsonb;
  r        record;
  v_res    uuid;
begin
  select * into o from pm_items where id = p_id for update;
  if o.id is null then raise exception 'That item doesn''t exist.'; end if;
  perform pmx_need(o.project_id, 'edit');
  if o.created_by is distinct from auth.uid() then perform pmx_need(o.project_id, 'archive'); end if;
  perform pmx_need(v_to, 'create');
  if v_to = o.project_id then raise exception 'It''s already in that project.'; end if;
  select * into v_type from pm_types where id = pmx_uuid(p ->> 'type_id') and project_id = v_to and archived_at is null;
  if v_type.id is null then raise exception 'Pick what kind of item it becomes in the other project.' using errcode = 'OS428', detail = '["type_id"]'; end if;
  select * into v_st from pm_statuses where workflow_id = v_type.workflow_id and (id = pmx_uuid(p ->> 'status_id') or pmx_uuid(p ->> 'status_id') is null) order by sort, name limit 1;
  if v_st.id is null then raise exception 'Pick a status from the other project''s workflow.'; end if;
  update pm_projects set item_seq = item_seq + 1 where id = v_to returning item_seq, key into v_seq, v_key;
  select coalesce(jsonb_object_agg(e.key, e.value), '{}') into v_drop from jsonb_each(o.custom) e
  where not exists (select 1 from pm_fields f where f.project_id = v_to and f.key = e.key and f.archived_at is null and f.type <> 'formula'
                      and (cardinality(f.type_ids) = 0 or v_type.id = any(f.type_ids)));
  update pm_items set parent_id = o.parent_id, version = version + 1 where parent_id = o.id;
  insert into pm_item_aliases (key, item_id, project_id) values (o.key, o.id, v_to) on conflict (key) do update set item_id = excluded.item_id, project_id = excluded.project_id;
  update pm_item_aliases set project_id = v_to where item_id = o.id;
  update pm_approvals set status = 'cancelled', note = 'The item moved to another project.', decided_at = now() where item_id = o.id and status = 'pending';
  update pm_items set project_id = v_to, type_id = v_type.id, seq = v_seq, key = v_key || '-' || v_seq, parent_id = null, sprint_id = null,
    status_id = v_st.id, category = v_st.category, custom = o.custom - array(select jsonb_object_keys(v_drop)),
    completed_at = case when v_st.category = 'done' then coalesce(completed_at, now()) end,
    rank = (select coalesce(max(rank), 0) + 1000 from pm_items where project_id = v_to), version = version + 1, updated_at = now()
  where id = o.id returning * into n;
  begin
    n.custom := pmx_clean_custom(v_to, v_type.id, n.custom, '{}');
  exception when others then
    v_drop := v_drop || n.custom;
    update pm_items set custom = '{}' where id = o.id;
  end;
  perform set_config('pm.move', '1', true);
  update pm_events set project_id = v_to where item_id = o.id;
  perform set_config('pm.move', '', true);
  update pm_people set project_id = v_to where item_id = o.id;
  update pm_checklist set project_id = v_to where item_id = o.id;
  update pm_comments set project_id = v_to where item_id = o.id;
  update pm_approvals set project_id = v_to where item_id = o.id;
  update pm_refs set project_id = v_to where item_id = o.id;
  update pm_deps set from_project = v_to where from_item = o.id;
  update pm_deps set to_project = v_to where to_item = o.id;
  update pm_notifications set project_id = v_to where item_id = o.id;
  for r in select l.id as link_id, s.* from pm_resource_links l join pm_resources s on s.id = l.resource_id where l.item_id = o.id loop
    insert into pm_resources (project_id, url, title, category, provider, kind, file_type, meta, created_by)
    values (v_to, r.url, r.title, r.category, r.provider, r.kind, r.file_type, r.meta, r.created_by)
    on conflict (project_id, url) do update set updated_at = now() returning id into v_res;
    update pm_resource_links set resource_id = v_res, project_id = v_to where id = r.link_id;
  end loop;
  perform pmx_log(v_to, o.id, 'moved', 'Moved from ' || o.key || ' to ' || n.key, jsonb_build_object('from_project', o.project_id, 'old_key', o.key, 'dropped_fields', v_drop));
  perform pmx_log(o.project_id, null, 'moved', o.key || ' "' || o.title || '" moved to ' || n.key, '{}');
  select * into n from pm_items where id = o.id;
  return to_jsonb(n);
end;
$$;

revoke execute on function public.pm_move_item(uuid, jsonb) from public, anon;
grant execute on function public.pm_move_item(uuid, jsonb) to authenticated;

select public.migration_done(169, '169_moving_out.sql');
