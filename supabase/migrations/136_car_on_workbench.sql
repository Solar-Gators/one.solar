-- The 3D car on the first page of Workbench: everyone accepted on the team may read the one model file shown now, and which
-- subsystem its parts belong to. Nothing else of the PLM Vault opens: vaultx_in (129) and the rules of its tables stay as they are.
select public.migration_begin(136);

/**
 * The car to show: { path, parts: [{ part, sub }] }. The current car's newest model, or else the newest there is. Null without one,
 * and for anyone who isn't on the team. parts: only what a lead chose for a whole subsystem ("division / subsystem"), as ids;
 * a project's own row has a third step and is left out, and so is the folder a row opens.
 */
create or replace function public.pm_car_model()
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('path', m.path, 'parts', coalesce((
           select jsonb_agg(jsonb_build_object('part', v.part, 'sub', v.subsystem_id) order by v.part)
           from vault_parts v where v.program_id is not distinct from m.program_id and v.part not like '% / % / %'), '[]'))
  from vault_models m left join pm_programs p on p.id = m.program_id
  where is_member()
  order by coalesce(p.is_current, false) desc, m.created_at desc, m.id
  limit 1;
$$;
revoke execute on function public.pm_car_model() from public, anon;
grant execute on function public.pm_car_model() to authenticated;

-- That one file, by its exact name. Older models, other cars' models and adding one stay with 129's rules.
do $storage$
begin
  if to_regclass('storage.objects') is null then return; end if;
  execute 'drop policy if exists "workbench: the car shown now" on storage.objects';
  execute $p$ create policy "workbench: the car shown now" on storage.objects for select to authenticated
    using (bucket_id = 'vault-models' and name = (select public.pm_car_model() ->> 'path')) $p$;
end
$storage$;

-- What's due on Today and in the Inbox says "Workbench", the app's name since 072, not "Projects". Only these words change.
do $$
begin
  execute replace(pg_get_functiondef('public.my_inbox_075()'::regprocedure), '''Projects · ', '''Workbench · ');
end;
$$;

select public.migration_done(136, '136_car_on_workbench.sql');
