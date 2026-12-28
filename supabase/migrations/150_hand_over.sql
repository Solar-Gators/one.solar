select public.migration_begin(150);

-- 150: hand over everything someone still holds, in one go.
--
-- * hand_over_list: what a person holds (Workbench items, Spaces they lead, sponsors, orders, evaluations, events), who it could
--   go to, and for what the viewer can't move only how many and who can.
-- * hand_over_save: all of it or none of it, by the rules that already hold for moving each thing on its own.
-- * hand_over_undo: puts back what nobody has changed since, and says what it left.
-- * A finished evaluation that was never shared: once its writer has left, an Admin may take it over to share it. The writer
--   stays its writer; the words can't be changed.

create table if not exists public.hand_overs (
  id         uuid primary key,                       -- made by the page, so sending the same save twice hands over once
  user_id    uuid not null references public.profiles(id) on delete cascade,
  by_id      uuid references public.profiles(id) on delete set null,
  by_name    text not null default '',
  at         timestamptz not null default now(),
  lines      jsonb not null,                         -- [{ kind, id, title, to, stamp, was }]
  undone_at  timestamptz,
  left_lines jsonb not null default '[]'             -- what Undo left, because someone had changed it
);
create index if not exists hand_overs_user_idx on public.hand_overs (user_id, at desc);
alter table public.hand_overs enable row level security;   -- no read rule: only the functions below read it
revoke all on public.hand_overs from public, anon, authenticated;

-- ---- A finished evaluation taken over ---------------------------------------------------------------
alter table public.evals add column if not exists keeper_id uuid references public.profiles(id) on delete set null;
comment on column public.evals.keeper_id is 'The Admin who may share it, because its writer (evaluator_id) left before sharing it (150)';
create index if not exists evals_keeper_idx on public.evals (keeper_id) where keeper_id is not null;

drop policy if exists "keeper reads" on public.evals;
create policy "keeper reads" on public.evals for select to authenticated
  using (keeper_id = (select auth.uid()) and kind <> 'self' and status <> 'draft'
    and exists (select 1 from profile_roles r where r.user_id = (select auth.uid()) and r.role = 'admin'));   -- it ends with the role

-- 036's, with the keeper: may share it and stop sharing it, never take it back to a draft.
create or replace function public.eval_set_status(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare e evals; s jsonb; v_member uuid; v_seen text; v_type text; v_keeps boolean;
begin
  if auth.uid() is null then raise exception 'You must be signed in.'; end if;
  select * into e from evals where id = p_id;
  if e.id is null then raise exception 'That eval no longer exists.'; end if;
  s := coalesce(e.type_settings, eval_default_settings());
  v_seen := s -> 'visibility' -> 'eval' ->> 'subject';
  v_type := coalesce((select name from eval_types where id = e.type_id), 'These');
  if e.kind <> 'ce' then raise exception 'A self-eval is submitted by its %.', lower(eval_lbl(s, 'subject')); end if;
  v_keeps := e.keeper_id is not null and e.keeper_id = auth.uid() and is_admin();
  if e.evaluator_id is distinct from auth.uid() and not v_keeps then raise exception 'Only the % who wrote this eval can do that.', eval_lbl(s, 'evaluator'); end if;
  if p_status not in ('draft', 'final', 'shared') then raise exception 'Unknown status "%".', p_status; end if;
  if v_keeps and e.evaluator_id is distinct from auth.uid() and (p_status = 'draft' or e.status = 'draft') then
    raise exception 'You took this over to share it. Only the % who wrote it can change it.', eval_lbl(s, 'evaluator');
  end if;

  if p_status = 'final' then
    if trim(e.member_name) = '' then raise exception 'Add the %''s name first.', lower(eval_lbl(s, 'subject')); end if;
    if s -> 'subjects' ->> 'rule' <> 'anyone' and e.subject_id is null then
      raise exception 'Pick the % this eval is for first.', lower(eval_lbl(s, 'subject'));
    end if;
  end if;
  if p_status = 'shared' then
    if v_seen = 'never' then raise exception '% evals aren''t shared with the %.', v_type, lower(eval_lbl(s, 'subject')); end if;
    if v_seen = 'final' then raise exception 'The % can already read it once it''s finished.', lower(eval_lbl(s, 'subject')); end if;
    if e.status = 'draft' then raise exception 'Mark the eval finished before sharing it.'; end if;
    v_member := eval_subject_account(e);
    if v_member is null then
      raise exception 'Nobody has a one.solar account with the email "%" yet. Ask them to create one, then share again.', e.member_email;
    end if;
  end if;

  update evals set
    status       = p_status,
    finalized_at = case when p_status = 'draft' then null when e.finalized_at is null then now() else e.finalized_at end,
    shared_at    = case when p_status = 'shared' then now() else null end,
    member_id    = case when p_status = 'shared' then v_member else null end,
    keeper_id    = case when p_status = 'draft' then null else keeper_id end,   -- its writer came back and is changing it
    updated_at   = now()
  where id = p_id;

  if p_status = 'final' and e.status = 'draft' then
    v_member := eval_subject_account(e);
    if v_member is not null then perform notify_eval(p_id, 'finished', array[v_member]); end if;
  end if;
  if p_status = 'shared' and e.status <> 'shared' then
    perform notify_eval(p_id, 'shared', array[v_member]);
  end if;
end;
$$;

-- 101's: "from …" is whoever wrote it, also when an Admin shares it for them.
create or replace function public.os_notice_eval()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_need text := coalesce(new.type_settings, eval_default_settings()) -> 'visibility' -> 'eval' ->> 'subject';
  v_who  uuid;
  v_from text := coalesce(my_display_name(), '');
begin
  if new.kind = 'self' or eval_stage_ok(new.status, v_need) = eval_stage_ok(old.status, v_need) then return null; end if;
  if not eval_stage_ok(new.status, v_need) then
    delete from os_notices where kind = 'eval_shared' and ref_id = new.id;
    return null;
  end if;
  v_who := eval_subject_account(new);
  if v_who is null or v_who = auth.uid() then return null; end if;
  if new.keeper_id is not null and new.keeper_id = auth.uid() then
    v_from := coalesce((select nullif(trim(full_name), '') from profiles where id = new.evaluator_id), v_from);
  end if;
  insert into os_notices (user_id, kind, ref_id, actor_name) values (v_who, 'eval_shared', new.id, v_from)
  on conflict (user_id, kind, ref_id) do update set created_at = now(), read_at = null, actor_name = excluded.actor_name;
  return null;
end;
$$;

-- ---- What someone holds -----------------------------------------------------------------------------
/* Words somebody wrote: whoever takes the evaluation over would read them. */
create or replace function public.hand_over_eval_words(e evals)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select case when e.kind = 'self' then e.status <> 'draft'
    else e.ratings <> '{}'::jsonb or e.member_comments <> ''
      or exists (select 1 from jsonb_each(e.answers) a where a.value not in ('null'::jsonb, '""'::jsonb, '[]'::jsonb, '{}'::jsonb))
      or exists (select 1 from eval_input_notes n where n.eval_id = e.id) end;
$$;
revoke execute on function public.hand_over_eval_words(evals) from public, anon, authenticated;

/* Every line someone holds, seen by whoever asks: may = they may move it; title = '' when they may not open it.
   except = who it can't go to (nobody evaluates themself). stays = why it can't be handed over here. */
create or replace function public.hand_over_lines(p_user uuid)
returns table (kind text, id uuid, space uuid, code text, title text, day date, status text, may boolean, except_id uuid, stays text)
language sql stable security definer set search_path = public, pg_temp as $$
  with me as (select auth.uid() as id, is_admin() as admin, is_former_member(p_user) or not is_member(p_user) as gone,
                has_permission('sponsors.edit') as sponsors, has_permission('evals.assign') as evals,
                has_permission('request.review') or has_permission('request.order') or has_permission('settings.edit') as orders, pm_visible() as spaces),
  caps as (select p.id, pmx_caps_for(p.id, auth.uid()) as c from pm_projects p
    where p.archived_at is null and (p.lead_id = p_user or exists (select 1 from pm_items i where i.project_id = p.id and i.owner_id = p_user)
      or exists (select 1 from pm_builders b where b.project_id = p.id and b.user_id = p_user)))
  -- a request in a making Space (148) is 'making': only a builder can carry on with it
  select case when pmx_is_process(i.type_id) then 'making' else 'item' end, i.id, i.project_id, i.key, i.title, i.due_date, i.category, x.may, null::uuid, ''
  from pm_items i join caps c on c.id = i.project_id cross join me
  cross join lateral (select coalesce(i.project_id = any(me.spaces) and 'assign' = any(c.c) and pmx_may_edit(i), false) as may) x
  where i.owner_id = p_user and i.archived_at is null and i.category <> 'done'
  union all
  select 'space', p.id, p.id, p.key, p.name, null, '', coalesce(p.id = any(me.spaces) and array['configure', 'members'] <@ c.c and pmx_lead_caps() <@ c.c, false), null, ''
  from pm_projects p join caps c on c.id = p.id cross join me where p.lead_id = p_user
  union all
  select 'builder', t.id, t.project_id, '', t.name, null, '', coalesce(t.project_id = any(me.spaces) and 'members' = any(c.c), false), null, ''
  from pm_builders b join pm_types t on t.id = b.type_id join caps c on c.id = t.project_id cross join me where b.user_id = p_user and t.archived_at is null
  union all
  select 'sponsor', s.id, null, '', s.name, s.follow_up, 'card', me.sponsors, null, ''
  from sponsor_cards s cross join me
  where s.owner_id = p_user and (sponsor_stage_kind(s.stage) = 'open' or s.follow_up >= os_today() or (sponsor_stage_kind(s.stage) = 'won' and s.season = current_season()))
  union all
  select 'promise', q.id, null, s.name, q.what, q.due_on, 'promise', me.sponsors, null, ''
  from sponsor_promises q join sponsor_cards s on s.id = q.card_id cross join me
  where q.owner_id = p_user and q.done_at is null and q.removed_at is null
  union all
  select 'request', r.id, null, r.request_number, r.title, r.needed_by, r.status, me.orders and request_visible(r.id), null, ''
  from requests r cross join me where r.created_by = p_user and r.status in ('Draft', 'Changes Requested', 'Submitted', 'Approved', 'Ordered')
  union all
  -- an evaluation to write: a draft of theirs, or a self-evaluation sent to them that they haven't started from
  select 'eval', e.id, null, '',
    case when me.id = p_user or me.evals then e.member_name else '' end,
    e.review_date, e.semester, me.evals, case when e.kind = 'self' then e.evaluator_id else coalesce(e.subject_id, e.member_id) end,
    case when hand_over_eval_words(e) or exists (select 1 from evals o where o.id = e.self_eval_id and hand_over_eval_words(o)) then 'started' else '' end
  from evals e cross join me
  where (e.kind <> 'self' and e.evaluator_id = p_user and e.status = 'draft')
     or (e.kind = 'self' and e.ce_id = p_user and not exists (select 1 from evals o where o.self_eval_id = e.id and o.kind <> 'self'))
  union all
  -- finished, and nobody else can share it
  select 'finished', e.id, null, '', case when me.id = p_user or (me.admin and me.gone) then e.member_name else '' end, null, e.semester,
    me.admin and me.gone and x.subject is distinct from me.id, null, case when not me.gone then 'here' when me.admin and x.subject = me.id then 'yours' else '' end
  from evals e cross join me cross join lateral (select eval_subject_account(e) as subject) x
  where e.kind <> 'self' and e.evaluator_id = p_user and e.status = 'final'
    and coalesce(e.type_settings, eval_default_settings()) -> 'visibility' -> 'eval' ->> 'subject' = 'shared'
    and not coalesce(is_admin(e.keeper_id) and e.keeper_id is not null, false)
  union all
  select 'event', v.id, null, '', case when ev_sees(v.id) then v.title else '' end, os_day(v.starts_at), '', ev_runs(v.id), null, ''
  from ev_events v where v.host_id = p_user and v.kind <> 'shift' and v.cancelled_at is null and coalesce(v.ends_at, v.starts_at + interval '6 hours') > now()
  union all
  select 'schedule', s.id, null, '', case when ev_sees_schedule(s.id) then s.title else '' end, n.day, '', ev_runs_schedule(s.id), null, ''
  from ev_schedules s cross join lateral (select os_day(min(v.starts_at) filter (where v.starts_at > now())) as day, count(*) as n from ev_events v where v.schedule_id = s.id and v.cancelled_at is null) n
  where s.host_id = p_user and not s.is_template and s.status <> 'closed' and (n.day is not null or n.n = 0)
  union all
  select 'poll', l.id, null, '', case when ev_sees_poll(l.id) then l.title else '' end, os_day(l.deadline), '', ev_runs_poll(l.id), null, ''
  from ev_polls l where l.host_id = p_user and l.closed_at is null and (l.deadline is null or l.deadline > now())
    and (cardinality(l.dates) = 0 or os_today() <= (select max(d) from unnest(l.dates) d));
$$;
revoke execute on function public.hand_over_lines(uuid) from public, anon, authenticated;

/* May p_to carry on with a request of this process? Its builders, and who manages the Space's people (148). */
create or replace function public.hand_over_builds(p_type uuid, p_to uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from pm_builders where type_id = p_type and user_id = p_to)
    or coalesce('members' = any(pmx_caps_for((select project_id from pm_types where id = p_type), p_to)), false);
$$;
revoke execute on function public.hand_over_builds(uuid, uuid) from public, anon, authenticated;

/* May p_to have it? The same people who could open it. */
create or replace function public.hand_over_takes(p_kind text, p_space uuid, p_to uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(is_member(p_to) and case
    when p_kind in ('item', 'space') then 'view' = any(pmx_caps_for(p_space, p_to))
    when p_kind in ('builder', 'making') then array['view', 'transition'] <@ pmx_caps_for(p_space, p_to)
    when p_kind in ('sponsor', 'promise') then user_has_permission(p_to, 'sponsors.view') or user_has_permission(p_to, 'sponsors.edit')
    when p_kind = 'finished' then p_to = auth.uid() and is_admin()
    else true end, false);
$$;
revoke execute on function public.hand_over_takes(text, uuid, uuid) from public, anon, authenticated;

/* Whose name to suggest: { id, why, of }. A subsystem: whoever was picked to have the role next, then who leads it, then its Chief
   Engineer. Without one: any role they picked someone for. */
create or replace function public.hand_over_suggest(p_user uuid, p_kind text, p_space uuid, p_sub uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object('id', x.id, 'why', x.why, 'of', x.of) from (
    select h.to_user as id, 'next' as why, coalesce((select name || ' lead' from org_subsystems where id = h.sub), (select label from roles where key = h.role), '') as of, 1 as n, h.at as at
      from season_handovers h where h.from_user = p_user and (h.sub = p_sub or (p_space is null and (h.sub is null or p_sub is null)))
    union all
    select u, 'leads', (select name from org_subsystems where id = p_sub), 2, null from unnest(subsystem_leads(p_sub)) u
    union all
    select p.lead_id, 'leads', p.name, 3, null from pm_projects p where p.id = p_space
    union all
    select o.user_id, 'ce', d.name, 4, null from org_divisions d join person_org o on o.division_id = d.id
      join profile_roles r on r.user_id = o.user_id and r.role = eval_seed_key('ce')
      where d.id = coalesce((select division_id from org_subsystems where id = p_sub), (select division_id from pm_projects where id = p_space))) x
  where x.id is not null and x.id <> p_user and hand_over_takes(p_kind, p_space, x.id)
  order by x.n, x.at desc nulls last, x.id limit 1;
$$;
revoke execute on function public.hand_over_suggest(uuid, text, uuid, uuid) from public, anon, authenticated;

create or replace function public.hand_over_list(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  me       uuid := auth.uid();
  v_lines  jsonb;
  v_main   uuid;
  v_groups jsonb := '[]';
  v_others jsonb := '[]';
  g        record;
  v_to     jsonb;
  v_first  text;
  v_types  uuid[];    -- the processes of a group in a making Space
  v_lists  boolean;   -- and whether whoever asks may change their lists of builders
  v_whole  boolean;   -- the rest too, as numbers: not for somebody who can only assign items next to them
begin
  if me is null or not is_member() then raise exception 'Only people on the team can hand over work.' using errcode = '42501'; end if;
  if not exists (select 1 from profiles where id = p_user and deleted_at is null) then raise exception 'That person no longer has an account.'; end if;
  select coalesce(jsonb_agg(to_jsonb(l)), '[]') into v_lines from hand_over_lines(p_user) l;
  -- somebody else's: only for who takes people off the team, or can move at least one thing
  if p_user <> me and not has_permission('users.manage') and not exists (select 1 from jsonb_array_elements(v_lines) l where (l ->> 'may')::boolean) then
    raise exception 'You can''t hand over this person''s work.' using errcode = '42501';
  end if;
  v_whole := p_user = me or has_permission('users.manage') or exists (select 1 from jsonb_array_elements(v_lines) l where (l ->> 'may')::boolean
    and (l ->> 'kind' not in ('item', 'making') or 'members' = any(pmx_caps_for((l ->> 'space')::uuid, me))));
  if not v_whole then v_lines := (select jsonb_agg(l) from jsonb_array_elements(v_lines) l where (l ->> 'may')::boolean); end if;
  v_main := (select subsystem_id from person_org where user_id = p_user and subsystem_id is not null order by leads desc, main desc limit 1);

  for g in
    select case l ->> 'kind' when 'promise' then 'sponsor' when 'schedule' then 'event' when 'poll' then 'event' else l ->> 'kind' end as kind,
           case when l ->> 'kind' in ('item', 'space', 'builder', 'making') and (l ->> 'space')::uuid = any(pm_visible()) then (l ->> 'space')::uuid end as space,
           (l ->> 'may')::boolean as may, jsonb_agg(l order by l ->> 'day' nulls last, l ->> 'code', l ->> 'title') as lines, count(*)::int as n
    from jsonb_array_elements(v_lines) l group by 1, 2, 3
    order by array_position(array['space', 'builder', 'making', 'item', 'sponsor', 'request', 'eval', 'finished', 'event'],
      case l ->> 'kind' when 'promise' then 'sponsor' when 'schedule' then 'event' when 'poll' then 'event' else l ->> 'kind' end), 5 desc
  loop
    if not g.may then
      v_others := v_others || jsonb_build_object('kind', g.kind, 'n', g.n,
        'space', (select name from pm_projects where id = g.space),
        'lead', (select jsonb_build_object('name', p.full_name, 'of', q.name) from pm_projects q
                 join profiles p on p.id = q.lead_id or p.id = any(subsystem_leads(q.subsystem_id))
                 where q.id = g.space and p.id not in (p_user, me) and is_member(p.id) order by p.id is distinct from q.lead_id, p.full_name limit 1),
        'here', (select count(*) from jsonb_array_elements(g.lines) l where l ->> 'stays' = 'here'));
      continue;
    end if;
    if g.kind in ('builder', 'making') then
      v_types := array(select distinct coalesce(i.type_id, (l ->> 'id')::uuid) from jsonb_array_elements(g.lines) l left join pm_items i on i.id = (l ->> 'id')::uuid);
      v_lists := exists (select 1 from jsonb_array_elements(v_lines) l where l ->> 'kind' = 'builder' and (l ->> 'may')::boolean and (l ->> 'space')::uuid = g.space);
      -- somebody who builds it already; without one, the Space's lead
      v_to := (select jsonb_build_object('id', b.user_id, 'why', 'builds', 'of', string_agg(t.name, ', ' order by t.sort)) from pm_builders b join pm_types t on t.id = b.type_id
        where b.type_id = any(v_types) and b.user_id <> p_user and hand_over_takes(g.kind, g.space, b.user_id) group by b.user_id
        having g.kind = 'builder' or v_lists or count(*) = cardinality(v_types) order by count(*) desc, b.user_id limit 1);
      if v_to is null then
        v_to := hand_over_suggest(p_user, g.kind, g.space, (select subsystem_id from pm_projects where id = g.space));
        if not v_lists and exists (select 1 from unnest(v_types) t where not hand_over_builds(t, (v_to ->> 'id')::uuid)) then v_to := null; end if;
      end if;
    else
    v_to := case g.kind
      when 'finished' then null   -- an Admin decides to read it
      when 'sponsor' then (select jsonb_build_object('id', r.user_id, 'why', 'role', 'of', (select label from roles where key = r.role)) from profile_roles r
        where r.role = eval_seed_key('coordinator') and r.user_id <> p_user and hand_over_takes('sponsor', null, r.user_id) order by r.user_id limit 1)
      when 'eval' then (select jsonb_build_object('id', c.u, 'why', case when d.name is null then 'chart' else 'ce' end, 'of', d.name) from (
          select u, count(*) as n from jsonb_array_elements(g.lines) l join evals e on e.id = (l ->> 'id')::uuid
          cross join unnest(eval_assigned_evaluators(e.type_id, (l ->> 'except_id')::uuid)) u where u <> p_user and l ->> 'stays' = '' group by u order by 2 desc, u limit 1) c
        left join lateral (select v.name from person_org o join org_divisions v on v.id = o.division_id
          where o.user_id = c.u and exists (select 1 from profile_roles r where r.user_id = c.u and r.role = eval_seed_key('ce')) order by o.main desc limit 1) d on true)
      when 'event' then case when p_user <> me then hand_over_suggest(p_user, 'event', null, v_main) end
      when 'request' then hand_over_suggest(p_user, 'request', null, v_main)
      else hand_over_suggest(p_user, g.kind, g.space, (select subsystem_id from pm_projects where id = g.space)) end;
    end if;
    v_groups := v_groups || jsonb_build_object('kind', g.kind, 'n', g.n, 'space', (select name from pm_projects where id = g.space), 'to', v_to,
      'among', case when g.kind in ('item', 'space', 'sponsor', 'finished') then
        (select coalesce(jsonb_agg(p.id), '[]') from profiles p where p.id <> p_user and hand_over_takes(g.kind, g.space, p.id))
        when g.kind in ('builder', 'making') then
        (select coalesce(jsonb_agg(p.id), '[]') from profiles p where p.id <> p_user and hand_over_takes(g.kind, g.space, p.id)
          and (v_lists or not exists (select 1 from unnest(v_types) t where not hand_over_builds(t, p.id)))) end,
      'lines', (select jsonb_agg(l - 'may' - 'space') from jsonb_array_elements(g.lines) l));
  end loop;

  select coalesce(nullif(full_name, ''), email) into v_first from profiles where id = p_user;
  return jsonb_build_object('name', v_first, 'me', p_user = me, 'gone', not is_member(p_user), 'whole', v_whole, 'n', jsonb_array_length(v_lines), 'groups', v_groups, 'others', v_others,
    'people', case when v_groups = '[]' then '[]'::jsonb else (select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'name', coalesce(nullif(p.full_name, ''), p.email)) order by lower(p.full_name)), '[]')
      from profiles p where p.id <> p_user and is_member(p.id)) end);
end;
$$;
revoke execute on function public.hand_over_list(uuid) from public, anon;
grant execute on function public.hand_over_list(uuid) to authenticated;

-- ---- Saving it --------------------------------------------------------------------------------------
/* What says "nobody changed it since": compared again by Undo. */
create or replace function public.hand_over_stamp(p_kind text, p_id uuid)
returns text language sql stable security definer set search_path = public, pg_temp as $$
  select case p_kind
    when 'item'     then (select version || '|' || coalesce(owner_id::text, '') || '|' || (archived_at is not null) from pm_items where id = p_id)
    when 'making'   then hand_over_stamp('item', p_id)
    when 'builder'  then (select coalesce(string_agg(user_id::text, ',' order by user_id), '-') from pm_builders where type_id = p_id)
    when 'space'    then (select version || '|' || coalesce(lead_id::text, '') from pm_projects where id = p_id)
    when 'sponsor'  then (select updated_at || '|' || coalesce(owner_id::text, '') from sponsor_cards where id = p_id)
    when 'promise'  then (select md5(q::text) from sponsor_promises q where id = p_id)
    when 'request'  then (select updated_at || '|' || status || '|' || coalesce(created_by::text, '') from requests where id = p_id)
    when 'eval'     then (select string_agg(e.id || '|' || e.status || '|' || e.updated_at || '|' || coalesce(e.evaluator_id::text, '') || '|' || coalesce(e.ce_id::text, ''), ',' order by e.id)
                          from evals e where e.id = p_id or e.self_eval_id = p_id or e.id = (select self_eval_id from evals where id = p_id))
    when 'finished' then (select status || '|' || updated_at || '|' || coalesce(keeper_id::text, '') from evals where id = p_id)
    when 'event'    then (select updated_at || '|' || coalesce(host_id::text, '') from ev_events where id = p_id)
    when 'schedule' then (select updated_at || '|' || coalesce(host_id::text, '') from ev_schedules where id = p_id)
    when 'poll'     then (select updated_at || '|' || coalesce(host_id::text, '') from ev_polls where id = p_id) end;
$$;
revoke execute on function public.hand_over_stamp(text, uuid) from public, anon, authenticated;

/* "20 Workbench items, 1 Space and 2 orders" */
create or replace function public.hand_over_words(p_kinds text[])
returns text language sql immutable set search_path = public, pg_temp as $$
  with w as (select row_number() over (order by v.o) as r, count(*) over () as of, c.n || ' ' || case when c.n = 1 then v.one else v.many end as t
    from (values ('space', 1, 'Space to lead', 'Spaces to lead'), ('builder', 1.3, 'list of builders to be on', 'lists of builders to be on'), ('making', 1.6, 'request to make', 'requests to make'),
      ('item', 2, 'Workbench item', 'Workbench items'), ('sponsor', 3, 'sponsor', 'sponsors'),
      ('promise', 4, 'promise to a sponsor', 'promises to sponsors'), ('request', 5, 'order', 'orders'), ('eval', 6, 'evaluation to write', 'evaluations to write'),
      ('finished', 7, 'evaluation to share', 'evaluations to share'), ('event', 8, 'event', 'events'), ('schedule', 9, 'shift schedule', 'shift schedules'), ('poll', 10, 'poll', 'polls')) v(k, o, one, many)
    join (select k, count(*) as n from unnest(p_kinds) k group by k) c on c.k = v.k)
  select coalesce(string_agg(case when r = 1 then '' when r = of then ' and ' else ', ' end || t, '' order by r), '') from w;
$$;
revoke execute on function public.hand_over_words(text[]) from public, anon, authenticated;

create or replace function public.hand_over_save(p_id uuid, p_user uuid, p_lines jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  me      uuid := auth.uid();
  h       hand_overs;
  v_name  text;
  l       record;
  v_was   jsonb;
  v_out   jsonb := '[]';
  v_tos   uuid[];
begin
  if me is null or not is_member() then raise exception 'Only people on the team can hand over work.' using errcode = '42501'; end if;
  if p_id is null then raise exception 'Reload the page and try again.'; end if;
  -- one hand-over of a person at a time; the same one sent twice is saved once
  perform pg_advisory_xact_lock(hashtextextended('hand_over:' || p_user::text, 0));
  select * into h from hand_overs where id = p_id;
  if h.id is not null then
    if h.by_id is distinct from me or h.user_id <> p_user then raise exception 'Reload the page and try again.' using errcode = '42501'; end if;
    return jsonb_build_object('id', h.id, 'moved', jsonb_array_length(h.lines));
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Pick at least one person, or press Cancel.'; end if;
  if jsonb_array_length(p_lines) > 2000 then raise exception 'Hand over up to 2000 things at a time.'; end if;
  if (select count(*) <> count(distinct (x ->> 'kind') || (x ->> 'id')) from jsonb_array_elements(p_lines) x) then raise exception 'The same thing is in the list twice. Reload the page and try again.'; end if;
  select coalesce(nullif(full_name, ''), email) into v_name from profiles where id = p_user and deleted_at is null;
  if v_name is null then raise exception 'That person no longer has an account.'; end if;

  -- Everything is checked before anything moves. Lists of builders first: a request can only go to a builder. Spaces last: leading one can be what lets you move its items.
  for l in
    select x ->> 'kind' as kind, (x ->> 'id')::uuid as id, nullif(x ->> 'to', '')::uuid as to_id, n.id as held, n.space, n.code, n.title, n.may, n.except_id, n.stays
    from jsonb_array_elements(p_lines) x left join hand_over_lines(p_user) n on n.kind = x ->> 'kind' and n.id = (x ->> 'id')::uuid
    order by (x ->> 'kind') = 'space', array_position(array['builder', 'making', 'item', 'sponsor', 'promise', 'request', 'eval', 'finished', 'event', 'schedule', 'poll'], x ->> 'kind'), n.code
  loop
    if l.held is null then
      raise exception 'Something in this list changed while the window was open. Nothing was handed over. Close it and open it again.' using errcode = 'OS409';
    end if;
    if not l.may or l.stays <> '' then
      raise exception 'You can''t hand over % yourself. Nothing was handed over.', case when l.title = '' then 'one of these' else '"' || l.title || '"' end using errcode = '42501';
    end if;
    if l.to_id is null or l.to_id = p_user or l.to_id is not distinct from l.except_id or not hand_over_takes(l.kind, l.space, l.to_id) then
      raise exception '% can''t have "%". Pick someone else. Nothing was handed over.', coalesce((select nullif(full_name, '') from profiles where id = l.to_id), 'That person'),
        case when l.title = '' then 'this' else l.title end;
    end if;
    v_was := '{}';
    if l.kind = 'making' and not hand_over_builds((select type_id from pm_items where id = l.id), l.to_id) then
      raise exception '% isn''t a builder for "%", so they can''t make "%". Give them that list of builders too, or pick a builder. Nothing was handed over.',
        coalesce((select nullif(full_name, '') from profiles where id = l.to_id), 'That person'), (select t.name from pm_items i join pm_types t on t.id = i.type_id where i.id = l.id), l.title;
    end if;
    if l.kind in ('item', 'making') then
      perform set_config('pm.quiet', '1', true);
      perform pmx_update(l.id, null, jsonb_build_object('owner_id', l.to_id), false);
      perform set_config('pm.quiet', '', true);
    elsif l.kind = 'builder' then
      v_was := jsonb_build_object('already', exists (select 1 from pm_builders where type_id = l.id and user_id = l.to_id));
      perform pm_set_builder(l.id, l.to_id, true);
      perform pm_set_builder(l.id, p_user, false);
    elsif l.kind = 'space' then
      perform pm_save_project(l.id, jsonb_build_object('lead_id', l.to_id));
    elsif l.kind = 'sponsor' then
      v_was := jsonb_build_object('watched', exists (select 1 from sponsor_watchers where card_id = l.id and user_id = l.to_id));
      perform require_permission('sponsors.edit');
      update sponsor_cards set owner_id = l.to_id, updated_at = now() where id = l.id;
      insert into sponsor_watchers (card_id, user_id) values (l.id, l.to_id) on conflict do nothing;
      perform log_sponsor_activity(l.id, 'edited', 'Changed lead.');
    elsif l.kind = 'promise' then
      perform save_sponsor_promise(l.id, null, jsonb_build_object('owner_id', l.to_id));
    elsif l.kind = 'request' then
      v_was := (select jsonb_build_object('by_hand', owner_set_by_hand) from requests where id = l.id);
      perform set_request_owner(l.id, l.to_id);
    elsif l.kind = 'eval' then
      v_was := (select jsonb_agg(jsonb_build_object('id', e.id, 'evaluator', e.evaluator_id, 'ce', e.ce_id, 'inputs', e.input_ids)) from evals e
        where e.id = l.id or e.self_eval_id = l.id or e.id = (select self_eval_id from evals where id = l.id));
      perform eval_change_evaluator(l.id, l.to_id, 'Handed over');
    elsif l.kind = 'finished' then
      v_was := (select jsonb_build_object('keeper', keeper_id) from evals where id = l.id);
      update evals set keeper_id = l.to_id, updated_at = now() where id = l.id;
    elsif l.kind = 'event' then perform ev_save_event(l.id, jsonb_build_object('host_id', l.to_id));
    elsif l.kind = 'schedule' then perform ev_save_schedule(l.id, jsonb_build_object('host_id', l.to_id));
    elsif l.kind = 'poll' then perform ev_save_poll(l.id, jsonb_build_object('host_id', l.to_id));
    end if;
    v_out := v_out || jsonb_build_object('kind', l.kind, 'id', l.id, 'title', concat_ws(' ', nullif(l.code, ''), nullif(l.title, '')), 'to', l.to_id, 'was', v_was);
  end loop;

  select jsonb_agg(x || jsonb_build_object('stamp', hand_over_stamp(x ->> 'kind', (x ->> 'id')::uuid)) order by n) into v_out from jsonb_array_elements(v_out) with ordinality y(x, n);
  insert into hand_overs (id, user_id, by_id, by_name, lines) values (p_id, p_user, me, coalesce(my_display_name(), ''), v_out);

  -- One Inbox line for each person, in place of one for every thing.
  select array_agg(distinct (x ->> 'to')::uuid) into v_tos from jsonb_array_elements(v_out) x;
  delete from pm_notifications where kind = 'assigned' and created_at = now() and user_id = any(v_tos) and item_id in (select (x ->> 'id')::uuid from jsonb_array_elements(v_out) x where x ->> 'kind' in ('item', 'making'));
  delete from os_notices where kind = 'sponsor_lead' and created_at = now() and user_id = any(v_tos) and ref_id in (select (x ->> 'id')::uuid from jsonb_array_elements(v_out) x where x ->> 'kind' = 'sponsor');
  delete from notification_outbox where event = 'sponsor_update' and created_at = now() and recipient_id = any(v_tos);
  insert into os_notices (user_id, kind, ref_id, actor_name, title, body)
  select t.u, 'handover', p_id, coalesce(my_display_name(), ''),
    coalesce(my_display_name(), 'Someone') || ' handed you ' || count(*) || case when count(*) = 1 then ' thing' else ' things' end || case when p_user = me then '' else ' from ' || v_name end,
    hand_over_words(array_agg(x ->> 'kind'))
  from unnest(v_tos) t(u) join jsonb_array_elements(v_out) x on (x ->> 'to')::uuid = t.u where t.u <> me group by t.u;
  return jsonb_build_object('id', p_id, 'moved', jsonb_array_length(v_out));
end;
$$;
revoke execute on function public.hand_over_save(uuid, uuid, jsonb) from public, anon;
grant execute on function public.hand_over_save(uuid, uuid, jsonb) to authenticated;

/* Undo, by whoever saved it, for a day. What somebody changed since stays as it is, and is named. */
create or replace function public.hand_over_undo(p_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare
  me     uuid := auth.uid();
  h      hand_overs;
  l      jsonb;
  w      jsonb;
  v_id   uuid;
  v_left jsonb := '[]';
  v_back int := 0;
begin
  if me is null or not is_member() then raise exception 'Only people on the team can undo this.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('hand_over:' || (select user_id::text from hand_overs where id = p_id), 0));
  select * into h from hand_overs where id = p_id for update;
  if h.id is null or h.by_id is distinct from me then raise exception 'Only the person who handed it over can undo it.' using errcode = '42501'; end if;
  if h.undone_at is not null then
    return jsonb_build_object('back', jsonb_array_length(h.lines) - jsonb_array_length(h.left_lines), 'left', h.left_lines);
  end if;
  if h.at < now() - interval '1 day' then raise exception 'This was handed over more than a day ago. Change it where it is now.'; end if;
  if exists (select 1 from profiles where id = h.user_id and deleted_at is not null) then raise exception 'That person no longer has an account, so nothing can go back to them.'; end if;

  for l in select x from jsonb_array_elements(h.lines) x loop
    v_id := (l ->> 'id')::uuid;
    w := l -> 'was';
    -- held until the end, so nobody changes it between the check and the change
    case l ->> 'kind'
      when 'item', 'making' then perform 1 from pm_items where id = v_id for update;
      when 'builder' then perform 1 from pm_types where id = v_id for update;
      when 'space' then perform 1 from pm_projects where id = v_id for update;
      when 'sponsor' then perform 1 from sponsor_cards where id = v_id for update;
      when 'promise' then perform 1 from sponsor_promises where id = v_id for update;
      when 'request' then perform 1 from requests where id = v_id for update;
      when 'event' then perform 1 from ev_events where id = v_id for update;
      when 'schedule' then perform 1 from ev_schedules where id = v_id for update;
      when 'poll' then perform 1 from ev_polls where id = v_id for update;
      else perform 1 from evals e where e.id = v_id or e.self_eval_id = v_id or e.id = (select self_eval_id from evals where id = v_id) for update;
    end case;
    if hand_over_stamp(l ->> 'kind', v_id) is distinct from l ->> 'stamp' then
      v_left := v_left || jsonb_build_object('kind', l ->> 'kind', 'title', l ->> 'title');
      continue;
    end if;
    case l ->> 'kind'
      when 'item', 'making' then
        update pm_items set owner_id = h.user_id, version = version + 1, updated_at = now() where id = v_id;
        perform pmx_log((select project_id from pm_items where id = v_id), v_id, 'updated', 'Changed Owner',
          jsonb_build_object('changes', jsonb_build_object('owner_id', jsonb_build_array(l -> 'to', to_jsonb(h.user_id)))));
      when 'builder' then
        insert into pm_builders (type_id, user_id, project_id, added_by) select t.id, h.user_id, t.project_id, me from pm_types t where t.id = v_id on conflict do nothing;
        if not (w ->> 'already')::boolean then delete from pm_builders where type_id = v_id and user_id = (l ->> 'to')::uuid; end if;
        perform pmx_log(t.project_id, null, 'members', 'Put back the builders for "' || t.name || '" (a hand-over was undone)', '{}') from pm_types t where t.id = v_id;
      when 'space' then
        update pm_projects set lead_id = h.user_id, version = version + 1, updated_at = now() where id = v_id;
        perform pmx_log(v_id, null, 'project', 'Changed the project''s settings', '{}');
      when 'sponsor' then
        update sponsor_cards set owner_id = h.user_id, updated_at = now() where id = v_id;
        if not (w ->> 'watched')::boolean then delete from sponsor_watchers where card_id = v_id and user_id = (l ->> 'to')::uuid; end if;
        perform log_sponsor_activity(v_id, 'edited', 'Changed lead.');
      when 'promise' then update sponsor_promises set owner_id = h.user_id where id = v_id;
      when 'request' then update requests set created_by = h.user_id, owner_set_by_hand = (w ->> 'by_hand')::boolean, updated_at = now() where id = v_id;
      when 'eval' then
        perform set_config('onesolar.eval_reassign', 'on', true);
        update evals e set evaluator_id = (x ->> 'evaluator')::uuid, ce_id = (x ->> 'ce')::uuid, input_ids = array(select jsonb_array_elements_text(x -> 'inputs')::uuid), updated_at = now()
        from jsonb_array_elements(w) x where e.id = (x ->> 'id')::uuid;
        perform set_config('onesolar.eval_reassign', '', true);
        insert into eval_evaluator_changes (eval_id, from_id, to_id, note, changed_by, changed_by_name) values (v_id, (l ->> 'to')::uuid, h.user_id, 'Hand-over undone', me, coalesce(my_name(), ''));
      when 'finished' then update evals set keeper_id = (w ->> 'keeper')::uuid, updated_at = now() where id = v_id;
      when 'event' then update ev_events set host_id = h.user_id, updated_at = now() where id = v_id;
      when 'schedule' then
        update ev_schedules set host_id = h.user_id, updated_at = now() where id = v_id;
        update ev_events set host_id = h.user_id, updated_at = now() where schedule_id = v_id and kind = 'shift';
      when 'poll' then update ev_polls set host_id = h.user_id, updated_at = now() where id = v_id;
    end case;
    v_back := v_back + 1;
  end loop;

  delete from os_notices where kind = 'sponsor_lead' and created_at = now() and user_id = h.user_id;
  if v_left = '[]' then delete from os_notices where kind = 'handover' and ref_id = h.id;
  else   -- whoever got nothing in the end isn't told they did
    delete from os_notices n where n.kind = 'handover' and n.ref_id = h.id and not exists (
      select 1 from jsonb_array_elements(h.lines) x where (x ->> 'to')::uuid = n.user_id
        and exists (select 1 from jsonb_array_elements(v_left) y where y ->> 'title' = x ->> 'title' and y ->> 'kind' = x ->> 'kind'));
  end if;
  update hand_overs set undone_at = now(), left_lines = v_left where id = h.id;
  return jsonb_build_object('back', v_back, 'left', v_left);
end;
$$;
revoke execute on function public.hand_over_undo(uuid) from public, anon;
grant execute on function public.hand_over_undo(uuid) to authenticated;

-- ---- The line in the Inbox --------------------------------------------------------------------------
alter table public.os_notices drop constraint if exists os_notices_kind_check;
alter table public.os_notices add constraint os_notices_kind_check
  check (kind in ('eval_shared', 'event_cancelled', 'role', 'order', 'sponsor_lead', 'joined', 'wiring', 'paid_back', 'handover'));   -- (paid_back: 149's)

/* What came to me in one hand-over: which records, never their names. */
create or replace function public.hand_over_mine(p_id uuid)
returns table (kind text, id uuid) language sql stable security definer set search_path = public, pg_temp as $$
  select x ->> 'kind', (x ->> 'id')::uuid from hand_overs h cross join jsonb_array_elements(h.lines) x
  where h.id = p_id and (x ->> 'to')::uuid = auth.uid();
$$;
revoke execute on function public.hand_over_mine(uuid) from public, anon;
grant execute on function public.hand_over_mine(uuid) to authenticated;

/* What was there, with hand-overs. Each name is read with the person's own access. */
do $$ begin
  if to_regprocedure('public.my_notice_updates_149()') is null then alter function public.my_notice_updates() rename to my_notice_updates_149; end if;
end $$;
create or replace function public.my_notice_updates()
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select my_notice_updates_149()
    || coalesce((select jsonb_agg(jsonb_build_object('id', 's' || s.id, 'app', 'people', 'kind', 'handover', 'title', s.title, 'note', s.body,
      'href', coalesce(case when jsonb_array_length(t.list) = 1 then t.list -> 0 ->> 'href' end, 'inbox/#/inbox/updates'), 'at', s.created_at, 'unread', s.read_at is null,
      'list', case when jsonb_array_length(t.list) > 1 then t.list end))
      from (select * from os_notices where user_id = auth.uid() and kind = 'handover' order by read_at is null desc, created_at desc limit 20) s
      cross join lateral (select coalesce(jsonb_agg(jsonb_build_object('title', r.title, 'href', r.href) order by r.o, r.title), '[]') as list from hand_over_mine(s.ref_id) m cross join lateral (
        select 1 as o, 'Space: ' || p.name as title, 'projects/#/projects/p/' || p.key as href from pm_projects p where m.kind = 'space' and p.id = m.id
        union all select 1, 'Builder for ' || t.name, 'projects/#/projects/p/' || p.key from pm_types t join pm_projects p on p.id = t.project_id where m.kind = 'builder' and t.id = m.id
        union all select 2, i.key || ' · ' || i.title, 'projects/#/projects/item/' || i.key from pm_items i where m.kind in ('item', 'making') and i.id = m.id
        union all select 3, c.name, 'sponsors/#/sponsors/' || c.id from sponsor_cards c where m.kind = 'sponsor' and c.id = m.id
        union all select 4, c.name || ': ' || q.what, 'sponsors/#/sponsors/' || c.id from sponsor_promises q join sponsor_cards c on c.id = q.card_id where m.kind = 'promise' and q.id = m.id
        union all select 5, r.request_number || ' · ' || r.title, 'orders/#/requests/' || r.request_number from requests r where m.kind = 'request' and r.id = m.id
        union all select 6, 'Evaluation of ' || coalesce(nullif(e.member_name, ''), 'someone'), 'evals/#/evals/' || e.id from evals e where m.kind in ('eval', 'finished') and e.id = m.id
        union all select 7, v.title, 'events/#/events/e/' || v.id from ev_events v where m.kind = 'event' and v.id = m.id
        union all select 8, v.title, 'events/#/events/s/' || v.id from ev_schedules v where m.kind = 'schedule' and v.id = m.id
        union all select 9, v.title, 'events/#/events/poll/' || v.id from ev_polls v where m.kind = 'poll' and v.id = m.id) r) t), '[]');
$$;
revoke execute on function public.my_notice_updates() from public, anon;
grant execute on function public.my_notice_updates() to authenticated;

-- 148's; somebody who left the team doesn't count, so a list with only them on it tells the Space's lead
create or replace function public.pmx_tell_builders()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_to uuid[];
begin
  if not pmx_is_process(new.type_id) then return null; end if;
  select array_agg(user_id) into v_to from pm_builders where type_id = new.type_id and is_member(user_id);
  if v_to is null then v_to := array(select lead_id from pm_projects where id = new.project_id and lead_id is not null); end if;
  perform pmx_notify(v_to, 'review', new.id, 'New request: ' || new.title,
    coalesce(my_display_name(), 'Someone') || ' asked for ' || new.key || ' (' || (select name from pm_types where id = new.type_id) || ')'
    || coalesce(', needed by ' || to_char(new.due_date, 'FMMon FMDD'), '') || '.');
  return null;
end;
$$;
revoke execute on function public.pmx_tell_builders() from public, anon, authenticated;

select public.migration_done(150, '150_hand_over.sql');
