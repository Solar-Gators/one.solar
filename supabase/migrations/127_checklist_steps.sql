select public.migration_begin(127);

-- =============================================================================
-- 127: a Workbench checklist is saved one step at a time
-- =============================================================================
--
--   The page used to send the whole list for every tick (pm_save_checklist, 051), as it last saw it: two quick ticks, or two
--   people, undid each other. Now each change is its own call, and gives back the whole list as it is after it:
--   1. pm_add_check(item, step, text): a new step at the end. The page makes the step's id, so sending it again after a lost
--      answer doesn't add it twice.
--   2. pm_tick_check(item, step, done)
--   3. pm_remove_check(item, step)
--   A tick on a step somebody else removed changes nothing; the list that comes back shows it's gone.
--   Who may do it is the same as before. pm_save_checklist stays as it was, for pages opened before this update.
--   Nothing stored is changed.
-- =============================================================================

/** The item, held until this change is done (so changes to one checklist happen one after the other), if I may change its checklist. */
create or replace function public.pmx_checklist_item(p_item uuid)
returns pm_items language plpgsql security definer set search_path = public, pg_temp
as $$
declare o pm_items;
begin
  select * into o from pm_items where id = p_item for update;
  if o.id is null then raise exception 'That item doesn''t exist.'; end if;
  perform pmx_need(o.project_id, 'view');
  if not pmx_may_edit(o) then perform pmx_need(o.project_id, 'edit'); end if;
  return o;
end;
$$;

/** After a change: the item counts as changed; the whole checklist, in order: [{ id, text, done }]. */
create or replace function public.pmx_checklist_now(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  update pm_items set updated_at = now() where id = p_item;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'text', text, 'done', done) order by sort, id), '[]') from pm_checklist where item_id = p_item);
end;
$$;

/** Add a step at the end. p_step: its id, made by the page. */
create or replace function public.pm_add_check(p_item uuid, p_step uuid, p_text text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare o pm_items;
begin
  o := pmx_checklist_item(p_item);
  if p_step is null then raise exception 'That step has no id.'; end if;
  if trim(coalesce(p_text, '')) = '' then raise exception 'Write something first.'; end if;
  if not exists (select 1 from pm_checklist where id = p_step and item_id = p_item) then
    if (select count(*) from pm_checklist where item_id = p_item) >= 100 then raise exception 'A checklist can have up to 100 lines.'; end if;
    insert into pm_checklist (id, item_id, project_id, text, sort)
    values (p_step, p_item, o.project_id, left(trim(p_text), 300), (select coalesce(max(sort), 0) + 1 from pm_checklist where item_id = p_item));
  end if;
  return pmx_checklist_now(p_item);
end;
$$;

/** Tick a step, or take the tick away. Ticking one that's already ticked keeps who ticked it first, and when. */
create or replace function public.pm_tick_check(p_item uuid, p_step uuid, p_done boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform pmx_checklist_item(p_item);
  update pm_checklist set done = coalesce(p_done, false), done_by = case when p_done then auth.uid() end, done_at = case when p_done then now() end
  where id = p_step and item_id = p_item and done is distinct from coalesce(p_done, false);
  return pmx_checklist_now(p_item);
end;
$$;

create or replace function public.pm_remove_check(p_item uuid, p_step uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform pmx_checklist_item(p_item);
  delete from pm_checklist where id = p_step and item_id = p_item;
  return pmx_checklist_now(p_item);
end;
$$;

revoke execute on function public.pmx_checklist_item(uuid) from public, anon, authenticated;
revoke execute on function public.pmx_checklist_now(uuid) from public, anon, authenticated;
revoke execute on function public.pm_add_check(uuid, uuid, text) from public, anon;
revoke execute on function public.pm_tick_check(uuid, uuid, boolean) from public, anon;
revoke execute on function public.pm_remove_check(uuid, uuid) from public, anon;
grant execute on function public.pm_add_check(uuid, uuid, text), public.pm_tick_check(uuid, uuid, boolean), public.pm_remove_check(uuid, uuid) to authenticated;

select public.migration_done(127, '127_checklist_steps.sql');
