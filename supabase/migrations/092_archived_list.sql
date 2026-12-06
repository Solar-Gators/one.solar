select public.migration_begin(92);

-- =============================================================================
-- 092: Workbench List → "Show archived items"
-- =============================================================================
--
--   pm_archived(p) lists the archived items the signed-in person can see, newest archived first, so they can
--   be found again and restored. Only the item that was archived is listed, not the items archived with it
--   under it ("under" counts those); restoring it brings them back too (pm_archive_item).
--   p: { project (optional), q (key or title contains), limit (≤ 200), offset } → { total, items }
-- =============================================================================

create or replace function public.pm_archived(p jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_vis     uuid[] := pm_visible();
  v_project uuid := pmx_uuid(nullif(p ->> 'project', ''));
  v_q       text := lower(nullif(trim(coalesce(p ->> 'q', '')), ''));
  v_limit   int := least(greatest(coalesce(pmx_num(p ->> 'limit'), 50)::int, 1), 200);
  v_offset  int := greatest(coalesce(pmx_num(p ->> 'offset'), 0)::int, 0);
  v_out     jsonb;
begin
  perform pmx_open();
  with a as (
    select i.* from pm_items i
    where i.project_id = any(v_vis) and i.archived_at is not null
      and (v_project is null or i.project_id = v_project)
      and not exists (select 1 from pm_items pi where pi.id = i.parent_id and pi.archived_at is not null)
      and (v_q is null or strpos(lower(i.key), v_q) > 0 or strpos(lower(i.title), v_q) > 0))
  select jsonb_build_object(
    'total', (select count(*) from a),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('id', x.id, 'key', x.key, 'title', x.title, 'project_id', x.project_id, 'type_id', x.type_id,
          'status_id', x.status_id, 'category', x.category, 'owner_id', x.owner_id, 'archived_at', x.archived_at,
          'under', (select count(*) from pm_items c where c.parent_id = x.id and c.archived_at is not null))
        order by x.archived_at desc, x.seq desc)
      from (select * from a order by archived_at desc, seq desc limit v_limit offset v_offset) x), '[]'::jsonb))
  into v_out;
  return v_out;
end;
$$;

revoke execute on function public.pm_archived(jsonb) from public, anon;
grant execute on function public.pm_archived(jsonb) to authenticated;

select public.migration_done(92, '092_archived_list.sql');
