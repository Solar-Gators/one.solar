-- The Inbox helps you go on: "Stuck" can ask one person, a part that came is told to whoever's work waits for it, and self-evals
-- that were sent to you are one line. Nobody sees more than before: items, orders, parts and comments are read with the person's own
-- access, and the self-evals are counted from the list they already have in Solar Evals (eval_inbox), without a name.
select public.migration_begin(195);

-- ---- 1. Your part is here ----------------------------------------------------------------------------------------------

-- One more kind of notice, next to whichever there are by now (the way 162 does it). Its ref_id is the link between the item and the order (pm_refs).
do $$
declare v_kinds text;
begin
  select string_agg(distinct quote_literal(m[1]), ', ') into v_kinds from pg_constraint c, regexp_matches(pg_get_constraintdef(c.oid), '''([a-z_]+)''', 'g') m
  where c.conname = 'os_notices_kind_check' and c.conrelid = 'public.os_notices'::regclass and m[1] <> 'part_here';
  if v_kinds is null then raise exception 'os_notices has no list of kinds to add to'; end if;
  alter table public.os_notices drop constraint os_notices_kind_check;
  execute format('alter table public.os_notices add constraint os_notices_kind_check check (kind in (%s, %L))', v_kinds, 'part_here');
end $$;

/**
 * What came with an order, in words: { what: "Nickel strip", amount: "4 rolls", place: "Cabinet B" }, and several: true for more than one part. The place only when all of it was put
 * into Inventory in one place. Read as the person: what they can't open in Orders or Inventory isn't said.
 */
create or replace function public.os_part_here(p_request uuid)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  with lines as (select i.id, trim(i.item_name) as name, i.quantity, i.position from request_items i where i.request_id = p_request and trim(coalesce(i.item_name, '')) <> ''),
    one as (select l.* from lines l where (select count(*) from lines) = 1),
    came as (select c.* from inventory_receipts c where c.request_id = p_request and c.reversed_at is null),
    unit as (select sum(c.qty) as n, min(u.label) as label, min(u.dimension) as dimension from came c join inventory_items t on t.id = c.item_id join inventory_units u on u.code = t.unit
      where c.request_item_id = (select id from one) having count(distinct u.code) = 1)
  select jsonb_strip_nulls(jsonb_build_object(
    'what', (select name from lines order by position, id limit 1) || (select case when count(*) = 2 then ' and 1 more part' when count(*) > 2 then ' and ' || count(*) - 1 || ' more parts' else '' end from lines),
    'several', (select nullif(count(*) > 1, false) from lines),
    'amount', coalesce((select trim_scale(n) || case when dimension = 'count' then '' when dimension <> label or n = 1 then ' ' || label when label = 'box' then ' boxes' else ' ' || label || 's' end from unit),
      (select trim_scale(quantity)::text from one where quantity > 0)),
    'place', (select min(l.name) from came c join inventory_locations l on l.id = c.location_id where c.destination = 'stock' having count(distinct l.id) = 1)));
$$;

-- Whoever's work waits for an order is told when it arrives, as they already are when it isn't coming: 179's function with these lines added.
do $patch$
declare
  v text := replace(pg_get_functiondef('public.os_notice_request()'::regprocedure), E'\r', '');
  p record;
begin
  if strpos(v, 'part_here') = 0 then
    for p in select * from (values
      ($x$  if v_event is null then   -- put back$x$, $x$  delete from os_notices where kind = 'part_here' and ref_id in (select id from pm_refs where kind = 'order' and ref_id = new.id);   -- 195
  if v_event is null then   -- put back$x$),
      ($x$    set created_at = now(), read_at = null, actor_name = excluded.actor_name, title = excluded.title, body = excluded.body;
$x$, $x$    set created_at = now(), read_at = null, actor_name = excluded.actor_name, title = excluded.title, body = excluded.body;
  -- 195: it's here: the owner of the work that waits for it, unless they were just told about the order itself
  insert into os_notices (user_id, kind, ref_id, actor_name)
  select i.owner_id, 'part_here', f.id, coalesce(my_display_name(), '')
  from pm_refs f join pm_items i on i.id = f.item_id join pm_projects j on j.id = i.project_id
  where v_event = 'received' and f.kind = 'order' and f.ref_id = new.id and i.archived_at is null and i.category <> 'done' and j.archived_at is null
    and i.owner_id is distinct from auth.uid() and i.owner_id is distinct from new.created_by and is_member(i.owner_id) and 'view' = any(pmx_caps_for(i.project_id, i.owner_id))
    and (select notify -> 'dependency' -> 'inapp' from pm_prefs where user_id = i.owner_id) is distinct from 'false'::jsonb
    and not exists (select 1 from os_notices n where n.user_id = i.owner_id and n.kind = 'order' and n.ref_id = new.id and n.title = 'Received' and n.read_at is null)
  on conflict (user_id, kind, ref_id) do update set created_at = now(), read_at = null, actor_name = excluded.actor_name;
$x$)) x(was, becomes)
    loop
      p.was := replace(p.was, E'\r', '');
      if (length(v) - length(replace(v, p.was, ''))) / length(p.was) <> 1 then raise exception 'os_notice_request(): this isn''t there once: %', p.was; end if;
      v := replace(v, p.was, replace(p.becomes, E'\r', ''));
    end loop;
    execute v;
  end if;
end $patch$;

-- The line in Updates is about the work: one for each item that waits for the order. What came is from Orders and where it is from Inventory: an AI that is kept
-- out of Orders (ai_work_off, always empty on the website) doesn't get the line, and one kept out of Inventory gets it without the place.
do $$ begin
  if to_regprocedure('public.my_notice_updates_194()') is null then alter function public.my_notice_updates() rename to my_notice_updates_194; end if;
end $$;
create or replace function public.my_notice_updates()
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select my_notice_updates_194()
    || coalesce((select jsonb_agg(jsonb_build_object('id', 's' || s.id, 'app', 'projects', 'kind', 'part_here', 'title', 'Your part is here: ' || i.title,
      'note', (h ->> 'what') || case when h ? 'several' then ' are here' else ' is here' end || coalesce(': ' || nullif(concat_ws(', ', h ->> 'amount', 'in ' || (h ->> 'place')), ''), '.'),
      'href', 'projects/#/projects/item/' || i.key, 'part', h || jsonb_build_object('item', i.id), 'at', s.created_at, 'unread', s.read_at is null))
      from (select * from os_notices where user_id = auth.uid() and kind = 'part_here' order by read_at is null desc, created_at desc limit 30) s
      join pm_refs f on f.id = s.ref_id join pm_items i on i.id = f.item_id join requests r on r.id = f.ref_id and r.status = 'Received'
      cross join lateral (select case when (select ai_work_off()) ? 'inventory' then x - 'place' else x end as h from os_part_here(r.id) x) k
      where i.archived_at is null and h ? 'what' and not (select ai_work_off()) ? 'orders'), '[]');
$$;
-- my_updates() says for each line which record it is about (167): for this one, the item.
do $patch$
declare
  v     text := replace(pg_get_functiondef('public.my_updates()'::regprocedure), E'\r', '');
  v_was constant text := 'left join pm_items i on a.one and i.id = p.item_id';
begin
  if strpos(v, '{part,item}') = 0 then
    if (length(v) - length(replace(v, v_was, ''))) / length(v_was) <> 1 then raise exception 'my_updates(): the join to the item isn''t there once'; end if;
    execute replace(v, v_was, $x$left join pm_items i on a.one and i.id = coalesce(p.item_id, (l.x #>> '{part,item}')::uuid)$x$);
  end if;
end $patch$;

revoke execute on function public.os_part_here(uuid), public.my_notice_updates(), public.my_notice_updates_194() from public, anon;
grant execute on function public.os_part_here(uuid), public.my_notice_updates(), public.my_notice_updates_194() to authenticated;   -- my_updates calls them as the person

-- ---- 2. Stuck: ask the person who can help -----------------------------------------------------------------------------

-- Who was asked about an item that can't go on, by whom and since when. One open question per item; it closes when the item goes on.
create table if not exists public.pm_help_asks (
  id          uuid primary key default gen_random_uuid(),
  item_id     uuid not null references public.pm_items(id) on delete cascade,
  asked_by    uuid not null references public.profiles(id) on delete cascade,
  asked_to    uuid not null references public.profiles(id) on delete cascade,
  question    text not null check (length(question) between 1 and 500),
  asked_at    timestamptz not null default now(),
  answered_at timestamptz,
  comment_id  uuid references public.pm_comments(id) on delete set null,   -- the answer
  closed_at   timestamptz
);
create unique index if not exists pm_help_asks_open_idx on public.pm_help_asks (item_id) where closed_at is null;
create index if not exists pm_help_asks_to_idx on public.pm_help_asks (asked_to) where closed_at is null;
create index if not exists pm_help_asks_by_idx on public.pm_help_asks (asked_by) where closed_at is null;
alter table public.pm_help_asks enable row level security;
drop policy if exists "the two people" on public.pm_help_asks;
create policy "the two people" on public.pm_help_asks for select to authenticated using ((select is_member()) and (select auth.uid()) in (asked_by, asked_to));
revoke all on public.pm_help_asks from anon, authenticated;
grant select on public.pm_help_asks to authenticated;

/** Who can be asked about an item: the people who may comment there, not me, whoever leads the group first. [{ id, name, leads }] */
create or replace function public.pm_who_can_help(p_item uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare o pm_items; v_sub uuid; v_lead uuid; v_name text;
begin
  select * into o from pm_items where id = p_item;
  if o.id is null then raise exception 'That item doesn''t exist.'; end if;
  perform pmx_need(o.project_id, 'view');
  select coalesce(o.subsystem_id, p.subsystem_id), p.lead_id, p.name into v_sub, v_lead, v_name from pm_projects p where p.id = o.project_id;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'leads', x.leads) order by x.leads is null, lower(x.name)), '[]') from (
    select p.id, coalesce(nullif(trim(p.full_name), ''), p.email) as name,
      case when p.id = any(subsystem_leads(v_sub)) then (select b.name from org_subsystems b where b.id = v_sub) when p.id = v_lead then v_name end as leads
    from profiles p where p.id <> auth.uid() and is_member(p.id) and 'comment' = any(pmx_caps_for(o.project_id, p.id))) x);
end;
$$;

/** "Stuck", and ask one person: the item says what it waits on, and they find the question in their Inbox. Asking again replaces the question. */
create or replace function public.pm_ask_help(p_item uuid, p_who uuid, p_question text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o   pm_items;
  v_q text := left(trim(coalesce(p_question, '')), 500);
  r   jsonb;
begin
  select * into o from pm_items where id = p_item for update;
  if o.id is null then raise exception 'That item doesn''t exist.'; end if;
  perform pmx_need(o.project_id, 'view');
  if v_q = '' then raise exception 'Say what it is waiting on.'; end if;
  if o.category = 'done' or o.archived_at is not null then raise exception '% is finished, so there is nothing to ask.', o.key; end if;
  if p_who is null or p_who = auth.uid() then raise exception 'Pick somebody else who can help.'; end if;
  if not coalesce('comment' = any(pmx_caps_for(o.project_id, p_who)), false) then raise exception 'They can''t answer on this item. Pick somebody who can see this Space.'; end if;
  r := pm_update_item(p_item, null, jsonb_build_object('blocked', true, 'blocked_reason', v_q));   -- checks that I may change it
  update pm_help_asks set closed_at = now() where item_id = p_item and closed_at is null;
  insert into pm_help_asks (item_id, asked_by, asked_to, question) values (p_item, auth.uid(), p_who, v_q);
  return r;
end;
$$;

/** The item goes on, is finished or is put away: nobody has to answer any more. */
create or replace function public.pmx_help_over()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  update pm_help_asks set closed_at = now() where item_id = new.id and closed_at is null;
  return null;
end;
$$;
drop trigger if exists pm_items_help_over on public.pm_items;
create trigger pm_items_help_over after update on public.pm_items for each row
  when ((old.blocked and not new.blocked) or (new.category = 'done' and old.category <> 'done') or (new.archived_at is not null and old.archived_at is null)) execute function public.pmx_help_over();

/** What the person who was asked says on the item is the answer, wherever they write it. */
create or replace function public.pmx_help_answered()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  update pm_help_asks set answered_at = now(), comment_id = new.id where item_id = new.item_id and asked_to = new.author_id and answered_at is null and closed_at is null;
  return null;
end;
$$;
drop trigger if exists pm_comments_help_answered on public.pm_comments;
create trigger pm_comments_help_answered after insert on public.pm_comments for each row execute function public.pmx_help_answered();

revoke execute on function public.pmx_help_over(), public.pmx_help_answered() from public, anon, authenticated;
revoke execute on function public.pm_who_can_help(uuid), public.pm_ask_help(uuid, uuid, text) from public, anon;
grant execute on function public.pm_who_can_help(uuid), public.pm_ask_help(uuid, uuid, text) to authenticated;

-- ---- 3. Waiting on you -------------------------------------------------------------------------------------------------

/**
 * The lines for "Waiting on you": someone is stuck and asks me · my question was answered, so can I go on · self-evals sent to me that have no
 * evaluation yet, newest semester only, as one line that names nobody: the same ones as in their list in Solar Evals. Items and comments are read as the person.
 */
create or replace function public.os_helps_inbox()
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  with asks as (
      select a.*, a.asked_to = auth.uid() as for_me, i.key, i.title, i.due_date, s.name as status, coalesce(nullif(trim(p.full_name), ''), 'Someone') as who, c.body as said
      from pm_help_asks a join pm_items i on i.id = a.item_id left join pm_statuses s on s.id = i.status_id
        left join profiles p on p.id = case when a.asked_to = auth.uid() then a.asked_by else a.asked_to end left join pm_comments c on c.id = a.comment_id and c.deleted_at is null
      where is_member() and a.closed_at is null and i.blocked and i.archived_at is null
        and ((a.asked_to = auth.uid() and a.answered_at is null) or (a.asked_by = auth.uid() and c.id is not null))),
    evs as (
      select e.semester, aix_eval_semester_no(e.semester) as no from eval_inbox() e where is_member() and e.ce_eval_id is null),
    now as (select count(*) as n, case when count(distinct semester) = 1 then max(semester) else '' end as semester from evs where no is null or no = (select max(no) from evs))
  select coalesce((select jsonb_agg(jsonb_build_object('app', 'projects', 'kind', case when for_me then 'stuck' else 'unstuck' end,
        'title', split_part(who, ' ', 1) || case when for_me then ' is stuck and asks you' else ' answered. Can you go on?' end,
        'note', title || ': ' || left(os_plain_text(case when for_me then question else said end), 300), 'href', 'projects/#/projects/item/' || key, 'due', null, 'count', null, 'urgent', false,
        'help', jsonb_build_object('item', item_id, 'key', key, 'title', title, 'status', status, 'due', due_date, 'who', who, 'who_id', case when for_me then asked_by else asked_to end,
          'said', left(os_plain_text(case when for_me then question else said end), 1000), 'at', case when for_me then asked_at else answered_at end)) order by asked_at) from asks), '[]')
    || coalesce((select jsonb_build_array(jsonb_build_object('app', 'evals', 'kind', 'self_evals', 'title', n || case when n = 1 then ' self-eval' else ' self-evals' end || ' to answer',
        'note', semester, 'href', 'evals/#/evals', 'due', null, 'count', n, 'urgent', false)) from now where n > 0), '[]');
$$;

-- In front of whatever my_inbox() is by now. Nothing in it changes.
do $$ begin
  if to_regprocedure('public.my_inbox_before_helps()') is null then alter function public.my_inbox() rename to my_inbox_before_helps; end if;
end $$;
create or replace function public.my_inbox()
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select os_helps_inbox() || my_inbox_before_helps() $$;
revoke execute on function public.os_helps_inbox(), public.my_inbox(), public.my_inbox_before_helps() from public, anon;
grant execute on function public.os_helps_inbox(), public.my_inbox(), public.my_inbox_before_helps() to authenticated;

-- ---- 4. Their AI ---------------------------------------------------------------------------------------------------------

/** The question and the answers are in "inbox_waiting" already, and a comment on the item answers. */
create or replace function public.aix_workbench_ask_help(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_item uuid := ai_item(a ->> 'item'); v_who uuid := ai_person(a ->> 'who');
begin
  perform ai_team_only();
  perform pm_ask_help(v_item, v_who, a ->> 'question');
  return jsonb_build_object('done', 'Marked as stuck. ' || ai_work_name(v_who) || ' finds the question in their Inbox, and a comment of theirs on the item answers it.');
end;
$$;
revoke execute on function public.aix_workbench_ask_help(jsonb) from public, anon;
grant execute on function public.aix_workbench_ask_help(jsonb) to authenticated;
select public.ai_abilities_add('[
 {"name": "workbench_ask_help", "app": "projects", "kind": "do", "title": "Say I am stuck and ask somebody", "description": "Mark an item as stuck and ask one person who can help, often whoever leads the subsystem. They get the question in their Inbox. To answer such a question, comment on the item. Without somebody to ask: workbench_change_item with stuck_on.",
  "words": "blocked help question lead waiting", "props": {"item": {"type": "string", "maxLength": 60, "description": "Its key, like BAT-12"}, "who": {"type": "string", "maxLength": 200, "description": "Full name or email of who can help"}, "question": {"type": "string", "maxLength": 500}}, "required": ["item", "who", "question"], "about": "item item"}
]'::jsonb);

select public.migration_done(195, '195_inbox_helps.sql');
