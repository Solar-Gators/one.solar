select public.migration_begin(200);

-- "Accept" on work in review finishes it and accepts it in one press, and Undo takes both back. The rules are pm_transition's and
-- pm_accept's own; an item can still be finished and accepted in two steps. Nobody may do more than before.

/**
 * Finish and accept, as one. p_transition: the move to take (empty: the one "Done" takes). p: as for pm_transition.
 * A move that waits for somebody else's approval only asks for it. The history has both; the owner gets one message, the acceptance.
 */
create or replace function public.pm_accept_done(p_item uuid, p_transition uuid, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o      pm_items;
  n      pm_items;
  v_tr   uuid := p_transition;
  v_last bigint;
  r      jsonb;
begin
  select * into o from pm_items where id = p_item for update;
  if o.id is null then raise exception 'That item doesn''t exist.'; end if;
  perform pmx_need(o.project_id, 'approve');
  if o.category = 'done' then   -- somebody else was first
    return case when o.accepted_at is null then pm_accept(p_item, true) else to_jsonb(o) end;
  end if;
  v_tr := coalesce(v_tr, (pmx_easy_move(o, 'done')).id);
  if v_tr is null then raise exception '% can''t go to done from "%" in one press. Open it to see where it can go.', o.key, (select name from pm_statuses where id = o.status_id); end if;
  if not exists (select 1 from pm_transitions t join pm_statuses s on s.id = t.to_status where t.id = v_tr and s.category = 'done') then
    raise exception 'That move doesn''t finish %, so it can''t be accepted with it.', o.key;
  end if;
  select coalesce(max(id), 0) into v_last from pm_events where item_id = p_item;
  r := pm_transition(p_item, v_tr, coalesce(p, '{}'));
  if (r -> 'pending') is not distinct from 'true'::jsonb then return r; end if;
  select * into n from pm_items where id = p_item;
  -- a rule may have moved it on; and who accepted it before stays the one who did
  if n.category = 'done' and n.accepted_at is null then
    r := pm_accept(p_item, true);
    delete from pm_notifications a where a.item_id = p_item and a.user_id = n.owner_id and a.kind = 'status' and a.created_at = now() and a.read_at is null
      and exists (select 1 from pm_notifications x where x.item_id = p_item and x.user_id = a.user_id and x.kind = 'review' and x.created_at = now());
    delete from notification_outbox a where a.recipient_id = n.owner_id and a.created_at = now() and a.payload ->> 'item_id' = p_item::text and a.payload ->> 'kind' = 'status'
      and exists (select 1 from notification_outbox x where x.recipient_id = a.recipient_id and x.channel = a.channel and x.device_id is not distinct from a.device_id
        and x.created_at = now() and x.payload ->> 'item_id' = p_item::text and x.payload ->> 'kind' = 'review');
  else
    r := to_jsonb(n);
  end if;
  perform pmx_keep_move(o, v_last, false);
  return r;
end;
$$;

/** Undo (151). An acceptance made in the same press goes too: it has the very moment of the move. Any other acceptance stays. */
create or replace function public.pm_undo_move(p_item uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o     pm_items;
  e     pm_events;
  w     pm_last_moves;
  s     pm_statuses;
  v_acc boolean;
  v_got boolean;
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
  v_acc := coalesce(o.accepted_at = e.created_at and o.accepted_by = auth.uid(), false);   -- accepted in the same press
  if v_acc then perform pmx_need(o.project_id, 'approve'); end if;
  update pm_items set status_id = s.id, category = s.category, version = version + 1, updated_at = now(),
    completed_at = case when s.category = 'done' then completed_at end,
    progress = w.progress, actual_start = w.actual_start,
    accepted_at = case when not v_acc then accepted_at end, accepted_by = case when not v_acc then accepted_by end
  where id = p_item returning * into o;
  update pm_last_moves set undone = true where item_id = p_item;
  if w.by_itself then perform pmx_log(o.project_id, p_item, 'undone', 'Said it hasn''t started: it won''t move by itself again', '{"by_itself": true}'); end if;
  if v_acc then perform pmx_log(o.project_id, p_item, 'accepted', 'Acceptance withdrawn', '{}'); end if;
  perform pmx_log(o.project_id, p_item, 'status', 'Undid it: back to "' || s.name || '"', jsonb_build_object('from', e.data -> 'to', 'to', s.id,
    'from_name', e.data -> 'to_name', 'to_name', s.name, 'transition', 'Undo', 'how', 'undo', 'comment', ''));
  -- what that move told people, if they haven't read it (it was written at the same moment)
  delete from pm_notifications where created_at = e.created_at and read_at is null
    and ((item_id = p_item and (kind = 'status' or v_acc and kind = 'review')) or (kind = 'dependency' and item_id in (select to_item from pm_deps where from_item = p_item)));
  if v_acc then   -- messages that wait don't go out; whoever read it or got it already hears that it was taken back
    update notification_outbox set status = 'cancelled', error = 'Not sent: it was undone.'
    where created_at = e.created_at and status = 'pending' and payload ->> 'item_id' = p_item::text and payload ->> 'kind' in ('review', 'status');
    v_got := exists (select 1 from pm_notifications where created_at = e.created_at and item_id = p_item and kind = 'review')
      or exists (select 1 from notification_outbox where created_at = e.created_at and status <> 'cancelled' and payload ->> 'item_id' = p_item::text and payload ->> 'kind' = 'review');
    if v_got then
      perform pmx_notify(array[o.owner_id], 'review', p_item, 'Acceptance withdrawn: ' || o.title, coalesce(my_display_name(), 'Someone') || ' withdrew the acceptance of ' || o.key || '.');
    end if;
  end if;
  return to_jsonb(o);
end;
$$;
revoke execute on function public.pm_accept_done(uuid, uuid, jsonb) from public, anon;
grant execute on function public.pm_accept_done(uuid, uuid, jsonb) to authenticated;

-- ---- the person's AI: prepared, and said yes to on the website ---------------------------------------------------

/** Is this item at the step where work waits for somebody to look at it? As the page decides it (orders/js/projects/quickWork.js, reviewSteps). */
create or replace function public.ai_work_in_review(i pm_items)
returns boolean language sql stable set search_path = public, pg_temp
as $$
  with f as (select workflow_id as id from pm_types where id = i.type_id), gates as (select t.from_status from pm_transitions t, f where t.workflow_id = f.id and t.require_approval)
  select case when i.category <> 'doing' and not exists (select 1 from gates where from_status = i.status_id) or i.category = 'done' then false
    when exists (select 1 from gates) then exists (select 1 from gates where from_status = i.status_id)
    else (select count(*) > 1 and (array_agg(s.id order by s.sort desc, s.id desc))[1] = i.status_id from pm_statuses s, f where s.workflow_id = f.id and s.category = 'doing') end;
$$;

create or replace function public.aix_workbench_accept_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare i pm_items; v_yes boolean := coalesce((a ->> 'accepted')::boolean, true); m jsonb;
begin
  perform ai_team_only();
  select * into i from pm_items where id = ai_item(a ->> 'item');
  if v_yes and i.category <> 'done' and ai_work_in_review(i) then   -- one yes finishes and accepts it
    m := pm_easy_moves(array[i.id], null) -> 0;
    if m is null or (m ->> 'process')::boolean or jsonb_typeof(m -> 'done') is distinct from 'object' then raise exception '% can''t be finished and accepted in one step. Open it to see where it can go.', i.key; end if;
    if (m #>> '{done,approval}')::boolean then raise exception '% needs somebody else''s approval first.', i.key; end if;
    if (m #>> '{done,comment}')::boolean or m #> '{done,fields}' <> '[]' then raise exception 'Finishing % asks for something first. They accept it on its page.', i.key; end if;
  elsif (i.accepted_at is not null) = v_yes then raise exception '% is%accepted.', i.key, case when v_yes then ' already ' else ' not ' end;
  elsif v_yes and i.category <> 'done' then raise exception '% isn''t finished yet, so it can''t be accepted.', i.key;
  end if;
  return jsonb_build_object('title', case when v_yes then 'Accept this work?' else 'Take the acceptance back?' end, 'yes', case when v_yes then 'Accept it' else 'Take it back' end, 'name', i.key || ': ' || i.title, 'link', 'projects/#/projects/item/' || i.key,
    'before', case when m is not null then ai_work_status(i.status_id) when v_yes then 'Not reviewed' else 'Accepted by ' || ai_work_name(i.accepted_by) end,
    'after', case when m is not null then (m #>> '{done,to}') || ', reviewed and accepted' when v_yes then 'Reviewed and accepted' else 'Not accepted' end,
    'rows', jsonb_build_array(jsonb_build_array('State', ai_work_status(i.status_id)), jsonb_build_array('Whose it is', ai_work_name(i.owner_id)), jsonb_build_array('What done means', nullif(i.acceptance, ''))), 'warning', case when i.owner_id is not null then ai_work_name(i.owner_id) || ' is told.' end,
    'record', jsonb_build_object('table', 'pm_items', 'id', i.id), 'print', ai_version(to_jsonb(i)), 'fields', a || jsonb_build_object('item', i.id));
end;
$$;
create or replace function public.aix_workbench_accept(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare i pm_items; r jsonb;
begin
  perform ai_team_only();
  select * into i from pm_items where id = ai_item(a ->> 'item');
  if coalesce((a ->> 'accepted')::boolean, true) and i.category <> 'done' then
    r := pm_accept_done(i.id, null, '{}');
    if r ->> 'accepted_at' is null then raise exception '% needs somebody else''s approval first, so nothing was changed.', i.key; end if;
  else
    perform pm_accept(i.id, coalesce((a ->> 'accepted')::boolean, true));
  end if;
  return '{}';
end;
$$;
revoke execute on function public.ai_work_in_review(pm_items), public.aix_workbench_accept_shows(jsonb), public.aix_workbench_accept(jsonb) from public, anon;
grant execute on function public.ai_work_in_review(pm_items), public.aix_workbench_accept_shows(jsonb), public.aix_workbench_accept(jsonb) to authenticated;

select public.ai_abilities_add($a$[
 {"name": "workbench_accept", "app": "projects", "kind": "prepare", "title": "Accept finished work", "description": "Prepare accepting work: what is in review is finished and accepted with one yes, what is done is accepted. Or taking an acceptance back.", "words": "review sign off build ready finish", "props": {"item": {"type": "string", "maxLength": 60}, "accepted": {"type": "boolean"}}, "required": ["item"]}
]$a$);

select public.migration_done(200, '200_accept_finishes.sql');
