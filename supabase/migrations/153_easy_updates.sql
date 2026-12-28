select public.migration_begin(153);

-- 153: keeping an item up to date in one press: Start and Done on Today and after checking in to an event, and an item that
-- starts by itself when its owner ticks a step or adds a file. All of it goes through the same moves as the Board (pm_transition).
-- !! 153 IS A STAND-IN NUMBER: give it its real one before pushing.

-- How an item was before its last one-press move, for Undo (the history itself can't be changed). One line per item; only the functions here read it.
create table if not exists public.pm_last_moves (
  item_id      uuid primary key references public.pm_items(id) on delete cascade,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  event_id     bigint not null,                 -- the move's own line in the item's history
  progress     int not null,
  actual_start date,
  by_itself    boolean not null default false,
  undone       boolean not null default false,
  made_at      timestamptz not null default now()
);
create index if not exists pm_last_moves_user_idx on public.pm_last_moves (user_id);
alter table public.pm_last_moves enable row level security;
revoke all on public.pm_last_moves from anon, authenticated;

/**
 * The move "Start" ('doing') or "Done" ('done') makes for the person signed in: to the first such status their item can go to from
 * where it is. Nothing when they can't make that move (never a later status instead), and never for a process (150): only its builders move those.
 */
create or replace function public.pmx_easy_move(p_item pm_items, p_to text)
returns pm_transitions language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_wf  uuid := (select workflow_id from pm_types where id = p_item.type_id);
  v_to  uuid;
  t     pm_transitions;
begin
  if p_item.archived_at is not null or p_item.category in (p_to, 'done') or p_to not in ('doing', 'done') or pmx_is_process(p_item.type_id)
     or not coalesce('transition' = any(pmx_caps_for(p_item.project_id, auth.uid())), false) then return null; end if;
  select s.id into v_to from pm_transitions m join pm_statuses s on s.id = m.to_status
  where m.workflow_id = v_wf and (m.from_status = p_item.status_id or m.from_status is null) and s.category = p_to order by s.sort, s.name limit 1;
  for t in select * from pm_transitions m where m.workflow_id = v_wf and m.to_status = v_to and (m.from_status = p_item.status_id or m.from_status is null)
           order by m.from_status nulls last, m.sort, m.name loop
    if (cardinality(t.role_ids) = 0 or has_permission('projects.manage')
        or exists (select 1 from pm_members m where m.project_id = p_item.project_id and m.user_id = auth.uid() and m.role_id = any(t.role_ids))
        or exists (select 1 from pm_projects p where p.id = p_item.project_id and p.visibility = 'team' and p.team_role_id = any(t.role_ids)))
       and pmx_matches(p_item.id, t.conditions) then return t; end if;
  end loop;
  return null;
end;
$$;

/** What a move still asks for: { to, comment, approval, fields: [names] }; null when there's no such move. */
create or replace function public.pmx_easy_needs(p_item pm_items, p_to text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  t      pm_transitions := pmx_easy_move(p_item, p_to);
  v_miss text[];
begin
  if t.id is null then return null; end if;
  v_miss := pmx_missing(p_item, t.require_fields || pmx_required(p_item.project_id, p_item.type_id, 'transition', t.id));
  return jsonb_build_object('to', (select name from pm_statuses where id = t.to_status), 'comment', t.require_comment,
    'approval', t.require_approval and not (pmx_can(p_item.project_id, 'approve') and not (t.no_self_approval and p_item.owner_id = auth.uid())),
    'fields', case when cardinality(v_miss) > 0 then jsonb_build_array(pmx_field_names(p_item.project_id, v_miss)) else '[]'::jsonb end);
end;
$$;

/** What I can do with these items in one press (by id or by key; ones I can't see are left out). */
create or replace function public.pm_easy_moves(p_ids uuid[], p_keys text[])
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform pmx_open();
  if coalesce(cardinality(p_ids), 0) + coalesce(cardinality(p_keys), 0) > 200 then raise exception 'Ask for up to 200 items at a time.'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'key', i.key, 'title', i.title, 'category', i.category, 'due_date', i.due_date,
      'status', (select name from pm_statuses where id = i.status_id), 'blocked', i.blocked, 'blocked_reason', i.blocked_reason,
      'process', pmx_is_process(i.type_id), 'start', pmx_easy_needs(i, 'doing'), 'done', pmx_easy_needs(i, 'done'), 'edit', pmx_may_edit(i),
      'waits_on', (select x.title from pm_deps d join pm_items x on x.id = d.from_item where d.to_item = i.id and x.category <> 'done' and x.archived_at is null
                     and x.project_id = any(pm_visible()) order by d.created_at, d.id limit 1))), '[]')
    from pm_items i where i.archived_at is null and (i.id = any(p_ids) or i.key = any(p_keys)) and i.project_id = any(pm_visible()));
end;
$$;

/** Keeps how things were before the move just made (the first status line after p_after). */
create or replace function public.pmx_keep_move(p_was pm_items, p_after bigint, p_by_itself boolean)
returns void language sql security definer set search_path = public, pg_temp
as $$
  insert into pm_last_moves (item_id, user_id, event_id, progress, actual_start, by_itself)
  select p_was.id, auth.uid(), min(id), p_was.progress, p_was.actual_start, p_by_itself from pm_events where item_id = p_was.id and kind = 'status' and id > p_after having min(id) is not null
  on conflict (item_id) do update set user_id = excluded.user_id, event_id = excluded.event_id, progress = excluded.progress, actual_start = excluded.actual_start,
    by_itself = excluded.by_itself, undone = false, made_at = now();
$$;

/** Start or finish an item in one press. p: { comment }. Same answers and refusals as pm_transition ({ pending } when it needs an approval). */
create or replace function public.pm_quick_move(p_item uuid, p_to text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o      pm_items;
  t      pm_transitions;
  v_last bigint;
  r      jsonb;
begin
  select * into o from pm_items where id = p_item for update;
  if o.id is null then raise exception 'That item doesn''t exist.'; end if;
  perform pmx_need(o.project_id, 'transition');
  if o.category = p_to then return to_jsonb(o); end if;   -- already there (another tab, or two taps)
  t := pmx_easy_move(o, p_to);
  if t.id is null then raise exception '% can''t go there from "%" in one press. Open it to see where it can go.', o.key, (select name from pm_statuses where id = o.status_id); end if;
  select coalesce(max(id), 0) into v_last from pm_events where item_id = p_item;
  r := pm_transition(p_item, t.id, jsonb_build_object('comment', coalesce(p ->> 'comment', '')));
  if (r -> 'pending') is distinct from 'true'::jsonb then perform pmx_keep_move(o, v_last, false); end if;
  return r;
end;
$$;

/**
 * The owner ticked a step ('step') or added a file ('file'): an item that hasn't started moves to its first "in progress" status. Gives
 * back the item, or null when nothing moved: not theirs, already started, a process, a move they can't make or that asks for something
 * first (a field, a comment, an approval), or they pressed Undo on this before.
 */
create or replace function public.pm_start_by_itself(p_item uuid, p_why text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o       pm_items;
  t       pm_transitions;
  n       jsonb;
  v_last  bigint;
  v_quiet text := coalesce(current_setting('pm.quiet', true), '');
begin
  if p_why is null or p_why not in ('step', 'file') then raise exception 'Unknown reason.'; end if;
  select * into o from pm_items where id = p_item for update;
  if o.id is null then raise exception 'That item doesn''t exist.'; end if;
  perform pmx_need(o.project_id, 'view');
  if o.category <> 'todo' or o.owner_id is distinct from auth.uid() then return null; end if;
  n := pmx_easy_needs(o, 'doing');
  if n is null or n -> 'comment' = 'true'::jsonb or n -> 'approval' = 'true'::jsonb or jsonb_array_length(n -> 'fields') > 0 then return null; end if;
  if exists (select 1 from pm_events where item_id = p_item and kind = 'undone' and data ->> 'by_itself' = 'true') then return null; end if;
  t := pmx_easy_move(o, 'doing');
  select coalesce(max(id), 0) into v_last from pm_events where item_id = p_item;
  perform set_config('pm.quiet', '1', true);   -- no emails about a move nobody pressed
  perform pmx_set_status(p_item, t, '', 'itself');
  perform set_config('pm.quiet', v_quiet, true);
  perform pmx_keep_move(o, v_last, true);
  perform pmx_log(o.project_id, p_item, 'started', 'It moved by itself, because ' || case p_why when 'step' then 'the owner ticked a step' else 'the owner added a file' end, '{}');
  return (select to_jsonb(i) from pm_items i where i.id = p_item);
end;
$$;

/** Undo my own last move, if it was one of the two above and the item hasn't moved since: back to the status, progress and start it had. */
create or replace function public.pm_undo_move(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o   pm_items;
  e   pm_events;
  w   pm_last_moves;
  s   pm_statuses;
begin
  select * into o from pm_items where id = p_item for update;
  if o.id is null then raise exception 'That item doesn''t exist.'; end if;
  perform pmx_need(o.project_id, 'transition');
  select * into e from pm_events where item_id = p_item and kind = 'status' order by id desc limit 1;
  select * into s from pm_statuses where id = pmx_uuid(e.data ->> 'from');
  select * into w from pm_last_moves where item_id = p_item;
  if s.id is null or w.event_id is distinct from e.id or w.user_id is distinct from auth.uid() or w.undone or o.archived_at is not null
     or e.data ->> 'to' is distinct from o.status_id::text or e.created_at < now() - interval '1 day' then
    raise exception '% has changed since, so this can''t be undone. Open it and pick its status.', o.key using errcode = 'OS409';
  end if;
  update pm_items set status_id = s.id, category = s.category, version = version + 1, updated_at = now(),
    completed_at = case when s.category = 'done' then completed_at end,
    progress = w.progress, actual_start = w.actual_start
  where id = p_item returning * into o;
  update pm_last_moves set undone = true where item_id = p_item;
  if w.by_itself then perform pmx_log(o.project_id, p_item, 'undone', 'Said it hasn''t started: it won''t move by itself again', '{"by_itself": true}'); end if;
  perform pmx_log(o.project_id, p_item, 'status', 'Undid it: back to "' || s.name || '"', jsonb_build_object('from', e.data -> 'to', 'to', s.id,
    'from_name', e.data -> 'to_name', 'to_name', s.name, 'transition', 'Undo', 'how', 'undo', 'comment', ''));
  -- what that move told people, if they haven't read it (it was written at the same moment)
  delete from pm_notifications where created_at = e.created_at and read_at is null
    and ((item_id = p_item and kind = 'status') or (kind = 'dependency' and item_id in (select to_item from pm_deps where from_item = p_item)));
  return to_jsonb(o);
end;
$$;

revoke execute on function public.pmx_easy_move(pm_items, text), public.pmx_easy_needs(pm_items, text), public.pmx_keep_move(pm_items, bigint, boolean) from public, anon, authenticated;
revoke execute on function public.pm_easy_moves(uuid[], text[]), public.pm_quick_move(uuid, text, jsonb), public.pm_start_by_itself(uuid, text), public.pm_undo_move(uuid) from public, anon;
grant execute on function public.pm_easy_moves(uuid[], text[]), public.pm_quick_move(uuid, text, jsonb), public.pm_start_by_itself(uuid, text), public.pm_undo_move(uuid) to authenticated;

select public.migration_done(153, '153_easy_updates.sql');
