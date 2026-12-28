select public.migration_begin(150);

-- =============================================================================
-- A subsystem's new name: Orders follows a Chief Engineer's rename, and the Workbench Space follows too
-- =============================================================================
--
--   1. Naming subsystems is a Chief Engineer's job, so when one renames a subsystem, Orders follows everywhere it keeps the
--      name (146), also where an approval rule or a budget line has it. Only the rename: who approves, the amounts and
--      everything else in Orders' settings need the same rights as before, and so do linking an old choice, adding and
--      archiving. Who may rename at all hasn't changed.
--   2. The subsystem's Workbench Space is renamed with it, whoever renames it, unless somebody gave the Space a name of its
--      own (then it isn't called what the subsystem was called). Its key and its items' numbers stay. A Space that was left
--      behind by an earlier rename isn't touched: it looks the same as one with a name of its own.
--
--   This file renames nothing by itself.
-- =============================================================================

/** Is the person pressing a Chief Engineer? */
create or replace function public.org_is_chief_engineer()
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select is_member() and exists (select 1 from profile_roles where user_id = auth.uid() and role = eval_seed_key('ce')) $$;

-- 146's; new: a Chief Engineer's rename.
create or replace function public.org_subsystem_orders()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_form  jsonb;
  v_list  jsonb;
  v_taken boolean;
begin
  if tg_op = 'UPDATE' and new.name <> old.name then
    -- One of Orders' own choices? (A name this subsystem had, that Orders still offers, is its own, unless someone said it's Orders'.)
    v_taken := os_name_key(new.name) <> os_name_key(old.name)
       and exists (select 1 from app_settings a, jsonb_array_elements_text(case when jsonb_typeof(a.value -> 'subsystems') = 'array' then a.value -> 'subsystems' else '[]' end) x
                   where a.key = 'form' and os_name_key(x) = os_name_key(new.name)
                     and (coalesce(a.value -> 'ownSubsystems', '[]') ? x
                          or not exists (select 1 from org_subsystem_names n where n.subsystem_id = new.id and os_name_key(n.name_key) = os_name_key(new.name))))
       and not exists (select 1 from org_subsystems where id <> new.id and archived_at is null and os_name_key(name) = os_name_key(new.name));
    if not (org_is_chief_engineer() or org_may_change_orders(old.name) and org_may_change_orders(new.name)) then
      if v_taken then   -- Orders isn't changed, now or by the next rename: the choice stays Orders'
        insert into org_name_changes (kind, subsystem_id, old_name, new_name, changed_by, changed_by_name, before)
        values ('renamed', new.id, old.name, new.name, auth.uid(), coalesce(my_display_name(), ''), '{"apart": true}');
      end if;
    elsif v_taken then   -- two different things would become one, and nobody could tell them apart again
      raise exception '"%" is a choice of its own in Orders, with its own requests. Pick another name. If it means the same as "%", link the two first: Orders → Settings → Dropdowns & rules.', new.name, old.name;
    elsif not org_named_apart(new.id, old.name) then
      perform org_orders_rename('renamed', new.id, old.name, new.name);
    end if;
  end if;
  if tg_op = 'UPDATE' and (new.archived_at is null) = (old.archived_at is null) then return null; end if;
  if auth.uid() is not null and not has_permission('settings.edit') then return null; end if;
  select value into v_form from app_settings where key = 'form' for update;
  v_list := v_form -> 'subsystems';
  if v_list is null or jsonb_typeof(v_list) <> 'array' then return null; end if;
  if new.archived_at is null then
    if not exists (select 1 from jsonb_array_elements_text(v_list) x where os_name_key(x) = os_name_key(new.name)) then
      v_list := org_choices_sorted(v_list || jsonb_build_array(new.name));
    end if;
    update requests set subsystem_id = new.id where subsystem_id is null and os_name_key(subsystem) = os_name_key(new.name);   -- asked for before it was on the team's list
  elsif not org_named_apart(new.id, new.name) and not exists (select 1 from org_subsystems where id <> new.id and archived_at is null and os_name_key(name) = os_name_key(new.name)) then
    v_list := coalesce((select jsonb_agg(x order by i) from jsonb_array_elements_text(v_list) with ordinality t(x, i) where os_name_key(x) <> os_name_key(new.name)), '[]');
  end if;
  -- (the form needs at least one choice: the last one stays)
  if jsonb_array_length(v_list) > 0 and v_list <> v_form -> 'subsystems' then
    perform set_config('onesolar.org_rename', 'on', true);   -- a new one may have a name another used to have
    update app_settings set value = jsonb_set(value, '{subsystems}', v_list) || jsonb_build_object('renamedSubsystems',
        coalesce(value -> 'renamedSubsystems', '{}') - case when new.archived_at is null then new.name else '' end),
      updated_at = now(), updated_by = auth.uid() where key = 'form';
    perform set_config('onesolar.org_rename', '', true);
  end if;
  return null;
end;
$$;

create or replace function public.pmx_space_renamed()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  p pm_projects;
begin
  for p in select * from pm_projects where subsystem_id = new.id and archived_at is null
             and os_name_key(name) = os_name_key(left(trim(old.name), 120)) for update loop
    update pm_projects set name = left(trim(new.name), 120),
      -- the sentence it was made with has the name in it too (072); one somebody wrote stays
      description = case when starts_with(description, 'The ' || trim(old.name) || ' subsystem''s Space')
        then left('The ' || trim(new.name) || substr(description, length('The ' || trim(old.name)) + 1), 2000) else description end,
      version = version + 1, updated_at = now()
    where id = p.id;
    perform pmx_log(p.id, null, 'project', format('Renamed from "%s" to "%s", with its subsystem', p.name, left(trim(new.name), 120)), jsonb_build_object('subsystem', new.id));
  end loop;
  return null;
end;
$$;
drop trigger if exists org_subsystem_space_name on public.org_subsystems;
create trigger org_subsystem_space_name after update of name on public.org_subsystems
  for each row when (new.name is distinct from old.name) execute function public.pmx_space_renamed();

revoke execute on function public.org_is_chief_engineer(), public.pmx_space_renamed() from public, anon, authenticated;

select public.migration_done(150, '150_subsystem_names.sql');
