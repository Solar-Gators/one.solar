select public.migration_begin(174);

-- =============================================================================
-- Solar Evals: whoever an evaluation is about reads it when its type says so
-- =============================================================================
--
--   "Who sees what" of an eval type has a row for the person evaluated. That row now decides for them everywhere, also when
--   a role, a position or being asked for input lets them read other people's evaluations. "The person evaluated" is found by
--   account, by the self-eval it was started from, or by the email address on it.
--
--   Whoever writes an evaluation, everybody's own self-evals, and what anyone reads about somebody else stay as they were.
--   The Summary's averages are worked out from the evaluations its reader can open, so they follow by themselves.
-- =============================================================================

/**
 * Is this an evaluation about the signed-in person that they may not read yet? Only for evaluations, not self-evals, and it
 * doesn't look at who wrote it: whoever asks does (eval_closed, and the read rule below).
 */
create or replace function public.eval_closed_to_me(p_settings jsonb, p_status text, p_subject uuid, p_member uuid, p_email text, p_self uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select not coalesce(p_status = 'shared' and p_member = auth.uid(), false)
    and not coalesce(eval_stage_ok(p_status, coalesce(p_settings, eval_default_settings()) -> 'visibility' -> 'eval' ->> 'subject'), false)
    and (coalesce(auth.uid() in (p_subject, p_member), false)
      or exists (select 1 from profiles where id = auth.uid() and btrim(email) <> '' and lower(btrim(email)) = lower(btrim(p_email)))
      or exists (select 1 from evals s where s.id = p_self and s.kind = 'self' and s.evaluator_id = auth.uid()));
$$;
revoke execute on function public.eval_closed_to_me(jsonb, text, uuid, uuid, text, uuid) from public, anon;
grant execute on function public.eval_closed_to_me(jsonb, text, uuid, uuid, text, uuid) to authenticated;

/** The same for a row, for the functions below. The writer's own is never closed to them. */
create or replace function public.eval_closed(e evals)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select e.kind <> 'self' and e.evaluator_id is distinct from auth.uid()
    and eval_closed_to_me(e.type_settings, e.status, e.subject_id, e.member_id, e.member_email, e.self_eval_id);
$$;
revoke execute on function public.eval_closed(evals) from public, anon, authenticated;

-- "as restrictive": on top of every other read rule, those of today and any added later.
drop policy if exists "about you: when its type says" on public.evals;
create policy "about you: when its type says" on public.evals as restrictive for select to authenticated using (
  kind = 'self' or evaluator_id = (select auth.uid())
  or not public.eval_closed_to_me(type_settings, status, subject_id, member_id, member_email, self_eval_id)
);

/** 084's. Your own self-eval is always yours to read: the answer doesn't depend on the evaluation made from it. */
create or replace function public.eval_answers_visible(p_self uuid)
returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare s evals; c evals; v jsonb;
begin
  if auth.uid() is null or not is_member() then return false; end if;
  select * into s from evals where id = p_self and kind = 'self';
  if s.id is null or s.status = 'draft' then return false; end if;
  if s.evaluator_id = auth.uid() then return true; end if;   -- your own answers, whatever became of them
  select * into c from evals where self_eval_id = p_self and kind = 'ce';
  v := coalesce(s.type_settings, eval_default_settings()) -> 'visibility' -> 'answers';
  return exists (
    select 1 from (values
        ((coalesce(c.evaluator_id, s.ce_id) = auth.uid()), v ->> 'evaluator'),
        ((auth.uid() = any(s.input_ids || coalesce(c.input_ids, '{}'))), v ->> 'input'),
        (has_permission('evals.view'), v ->> 'viewers'),
        (eval_rule_match(coalesce(s.type_settings, eval_default_settings()) -> 'visibility' -> 'extraWho', auth.uid()), v ->> 'extra'),
        (coalesce(v ->> 'leads', 'never') <> 'never' and eval_is_subsystem_lead_of(auth.uid(), s.evaluator_id, s.division, s.subsystem), v ->> 'leads')
      ) as a(who, lvl)
    where a.who and case a.lvl
      when 'submitted' then true
      when 'final'     then c.status in ('final', 'shared')
      when 'shared'    then c.status = 'shared'
      else false end);
end;
$$;

/** 168's: the AI tools follow the same rule as the pages. */
create or replace function public.ai_eval_ok(e public.evals)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select is_member() and not eval_closed(e); $$;

-- ---- The records kept beside an evaluation ----------------------------------------------------------
/** A deleted evaluation follows the rule it had, from its kept copy. */
create or replace function public.eval_deleted_closed(p_deletion uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select eval_closed(jsonb_populate_record(null::evals, d.snapshot)) from eval_deletions d where d.id = p_deletion), false); $$;
create or replace function public.eval_id_closed(p_eval uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select eval_closed(e) from evals e where e.id = p_eval), false); $$;
revoke execute on function public.eval_deleted_closed(uuid), public.eval_id_closed(uuid) from public, anon;
grant execute on function public.eval_deleted_closed(uuid), public.eval_id_closed(uuid) to authenticated;

alter policy "assigners read" on public.eval_deletions
  using (((select has_permission('evals.assign')) or (select has_permission('evals.all'))) and not eval_deleted_closed(id));
revoke select (linked) on public.eval_deletions from authenticated;   -- which evaluations were started from it: only for putting it back
alter policy "assigners read" on public.eval_evaluator_changes
  using (((select has_permission('evals.assign')) or (select has_permission('evals.all'))) and not eval_id_closed(eval_id));

-- ---- The message log ---------------------------------------------------------------------------------
alter table public.notification_outbox
  add column if not exists about_eval uuid,   -- no reference: the message outlives the evaluation
  add column if not exists about_id   uuid references public.profiles(id) on delete set null;
comment on column public.notification_outbox.about_eval is 'The evaluation (not a self-eval) this message is about';
comment on column public.notification_outbox.about_id is 'Whose evaluation it is';

/**
 * A message to somebody else about the reader's evaluation, which they may not read yet. After the evaluation is gone, its kept
 * copy counts, else whom the message says it was about (their name, where no account was known).
 */
create or replace function public.eval_message_closed(p_event text, p_to uuid, p_eval uuid, p_about uuid, p_payload jsonb)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select p_event = 'eval_update' and p_eval is not null and p_to is distinct from auth.uid() and coalesce(
    (select eval_closed(e) from evals e where e.id = p_eval),
    (select eval_closed(jsonb_populate_record(null::evals, d.snapshot)) from eval_deletions d where d.eval_id = p_eval order by d.deleted_at desc limit 1),
    p_about = auth.uid(),
    exists (select 1 from profiles where id = auth.uid() and btrim(full_name) <> '' and lower(btrim(full_name)) = lower(btrim(p_payload ->> 'member'))));
$$;
revoke execute on function public.eval_message_closed(text, uuid, uuid, uuid, jsonb) from public, anon;
grant execute on function public.eval_message_closed(text, uuid, uuid, uuid, jsonb) to authenticated;

-- The messages that are there already: asking for input, and any other whose link opens an evaluation
with m as (
  select id, substring(payload ->> 'app_path' from 'evals/#/evals/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})')::uuid as eval, payload ->> 'what' as what
  from public.notification_outbox where event = 'eval_update' and about_eval is null
), x as (
  select m.id, m.eval, coalesce(
      (select coalesce(public.eval_subject_account(e), e.member_id) from public.evals e where e.id = m.eval),
      (select coalesce(public.eval_subject_account(g), g.member_id) from public.eval_deletions d, jsonb_populate_record(null::public.evals, d.snapshot) g where d.eval_id = m.eval order by d.deleted_at desc limit 1)) as about
  from m where m.eval is not null and coalesce(
      (select e.kind <> 'self' from public.evals e where e.id = m.eval),
      (select d.kind <> 'self' from public.eval_deletions d where d.eval_id = m.eval limit 1),
      m.what like 'Your input on %')
)
update public.notification_outbox o set about_eval = x.eval,
  about_id = (select p.id from public.profiles p where p.id = x.about)   -- a kept copy can name an account that is gone
from x where x.id = o.id;

alter policy "leads read" on public.notification_outbox using ((select has_permission('site.admin'))
  and (event <> 'eval_update' or about_eval is null or not eval_message_closed(event, recipient_id, about_eval, about_id, payload)));

/** 036's, saying whose evaluation a message is about. */
create or replace function public.notify_eval(p_eval uuid, p_kind text, p_recipients uuid[])
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_settings jsonb := (select value from app_settings where key = 'notifications');
  v_ev       jsonb := v_settings -> 'events' -> 'eval_update';
  e          evals;
  s          jsonb;
  v_type     text;
  v_sem      text;
  v_actor    text := coalesce(my_display_name(), 'Someone');
  v_when     text;
  v_what     text;
  v_details  text;
  v_path     text;
  v_payload  jsonb;
  v_person   profiles;
  v_seen     text;
  v_eval     uuid;   -- 174: which evaluation it is about, and whose. A self-eval's messages say nothing about one.
  v_about    uuid;
begin
  if v_settings is null or (v_settings -> 'enabled') is distinct from 'true'::jsonb or v_ev is null then return; end if;
  select * into e from evals where id = p_eval;
  if e.id is null then return; end if;
  s := coalesce(e.type_settings, eval_default_settings());
  if e.kind <> 'self' then v_eval := e.id; v_about := coalesce(eval_subject_account(e), e.member_id); end if;
  if (s -> 'notify' ->> case p_kind when 'self_submitted' then 'submitted' else p_kind end) is distinct from 'true' then return; end if;
  v_type := coalesce((select name from eval_types where id = e.type_id), 'Solar Evals');
  v_sem := coalesce(nullif(e.semester, ''), 'this semester');
  v_seen := s -> 'visibility' -> 'eval' ->> 'subject';
  v_when := to_char(e.meeting_at at time zone 'America/New_York', 'FMDay, FMMonth FMDD "at" FMHH12:MI AM');
  v_path := 'evals/#/evals/' || e.id;

  if p_kind = 'self_submitted' then
    v_what := e.member_name || '''s self-eval is in';
    v_details := e.member_name || ' submitted their self-evaluation for ' || v_sem || '. Fill out your eval for them'
      || case s -> 'visibility' -> 'answers' ->> 'evaluator'
           when 'submitted' then '; their answers are on it.'
           when 'final' then '; you''ll see their answers once yours is finished.'
           else '.' end;
    v_path := 'evals/#/evals';
  elsif p_kind = 'input' then
    v_what := 'Your input on ' || e.member_name || '''s eval';
    v_details := v_actor || ' is writing ' || e.member_name || '''s ' || v_type || ' for ' || v_sem || ' and would like your input as '
      || lower(eval_lbl(s, 'input')) || '.'
      || case when s -> 'visibility' -> 'eval' ->> 'input' = 'draft'
              then ' You can read it in Solar Evals as they write it' || case when (s -> 'input' ->> 'notes')::boolean then ', and leave them notes' else '' end || '.'
              else ' Talk to them before they finish it.' end;
  elsif p_kind = 'finished' then
    v_what := case when v_seen = 'final' then 'Your evaluation is ready' else 'Your evaluation is complete' end;
    v_details := v_actor || ' finished your ' || v_type || ' for ' || v_sem || '.'
      || case when v_seen = 'final' then ' You can read it now' || case when (s ->> 'comments')::boolean then ', and add your own comments' else '' end || '.'
              when (s ->> 'meeting')::boolean then ' You''ll have a meeting to go over it; you''ll get the time and place.'
              else '' end;
    if v_seen <> 'final' then v_path := 'evals/#/evals'; end if;
  elsif p_kind = 'meeting' then
    v_what := 'Eval meeting: ' || v_when;
    v_details := v_actor || ' scheduled your eval meeting for ' || v_when
      || case when e.meeting_place <> '' then ' (' || e.meeting_place || ')' else '' end || '.';
    if e.kind <> 'self' and v_seen <> 'final' then v_path := 'evals/#/evals'; end if;
  elsif p_kind = 'shared' then
    v_what := 'Your evaluation is ready';
    v_details := v_actor || ' shared your ' || coalesce(nullif(e.semester, ''), '') || ' evaluation. You can read it'
      || case when e.self_eval_id is not null then ' next to your self-evaluation' else '' end
      || case when (s ->> 'comments')::boolean then ', and add your own comments' else '' end || '.';
  else
    return;
  end if;

  v_payload := jsonb_build_object(
    'what', v_what, 'details', regexp_replace(v_details, '\s+', ' ', 'g'), 'actor', v_actor,
    'member', e.member_name, 'semester', e.semester, 'app_path', v_path);

  for v_person in
    select * from profiles where id = any(p_recipients) and id is distinct from auth.uid()
  loop
    if (v_ev -> 'email') = 'true'::jsonb and v_person.notify_email
       and (v_person.notify_events -> 'eval_update' -> 'email') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, recipient_id, email, channel, about_eval, about_id, payload)
      values ('eval_update', v_person.id, v_person.email, 'email', v_eval, v_about, v_payload || jsonb_build_object('recipient_name', v_person.full_name));
    end if;
    if (v_ev -> 'teams') = 'true'::jsonb and v_person.notify_teams
       and (v_person.notify_events -> 'eval_update' -> 'teams') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, recipient_id, email, channel, about_eval, about_id, payload)
      values ('eval_update', v_person.id, v_person.email, 'teams', v_eval, v_about, v_payload || jsonb_build_object('recipient_name', v_person.full_name));
    end if;
  end loop;
end;
$$;

/** 124's. */
create or replace function public.retry_failed_notifications(p_only_count boolean default false)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_ids bigint[];
  v_left int;
begin
  perform require_permission('site.admin');
  select coalesce(array_agg(o.id), '{}') into v_ids from notification_outbox o
  where (o.status = 'failed' or (o.status = 'pending' and o.attempts > 0)) and o.event <> 'test' and not o.old_backlog
    and o.due_at >= now() - interval '7 days' and notification_doubt(o) = '';
  select count(*) into v_left from notification_outbox
  where status = 'failed' and event <> 'test' and due_at >= now() - interval '30 days' and id <> all (v_ids) and not eval_message_closed(event, recipient_id, about_eval, about_id, payload);
  if not p_only_count then
    -- the status again: the sender may have taken one meanwhile
    update notification_outbox set status = 'pending', attempts = 0, error = '', failed_at = null, send_after = now(), retried_at = now()
    where id = any (v_ids) and (status = 'failed' or (status = 'pending' and attempts > 0));
  end if;
  -- all of them go out again; the number is of those the reader can see in the log
  return jsonb_build_object('retried', (select count(*) from notification_outbox o where o.id = any (v_ids) and not eval_message_closed(o.event, o.recipient_id, o.about_eval, o.about_id, o.payload)), 'left_out', v_left);
end;
$$;

/** 124's. */
create or replace function public.retry_notification(p_id bigint)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_doubt text;
begin
  perform require_permission('site.admin');
  select notification_doubt(o) into v_doubt from notification_outbox o where o.id = p_id and o.status = 'failed' and not eval_message_closed(o.event, o.recipient_id, o.about_eval, o.about_id, o.payload);
  if v_doubt <> '' then raise exception '%', v_doubt using errcode = 'OS428'; end if;
  perform retry_notification_anyway(p_id);
end;
$$;

/** 142's. */
create or replace function public.retry_notification_anyway(p_id bigint)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform require_permission('site.admin');
  if exists (select 1 from notification_outbox o where o.id = p_id and eval_message_closed(o.event, o.recipient_id, o.about_eval, o.about_id, o.payload)) then return; end if;
  if exists (select 1 from notification_outbox where id = p_id and details_cleared_at is not null) then
    raise exception 'This message is over a year old, so its address and text were cleared.';
  end if;
  update notification_outbox set status = 'pending', attempts = 0, error = '', failed_at = null, maybe_arrived = false, send_after = now(), retried_at = now()
  where id = p_id and status = 'failed';
end;
$$;

-- ---- What "Assign evaluators" can do: somebody else looks after an evaluation about you --------------

/** 059's. */
create or replace function public.eval_change_evaluator(p_eval uuid, p_to uuid, p_note text default '')
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  e      evals;
  v_from uuid;
  v_subj uuid;
  v_done text;
begin
  perform require_permission('evals.assign');
  select * into e from evals where id = p_eval for update;
  if e.id is null or eval_closed(e) then raise exception 'That eval doesn''t exist any more.'; end if;
  if e.kind = 'self' and e.evaluator_id = auth.uid() and e.status <> 'draft' then
    raise exception 'You sent this self-eval in, so somebody else who can assign evaluators has to move it.';
  end if;
  if length(coalesce(p_note, '')) > 500 then raise exception 'Keep the reason under 500 characters.'; end if;
  if p_to is null or not exists (select 1 from profiles where id = p_to) then raise exception 'Pick someone with a one.solar account.'; end if;
  if not exists (select 1 from profile_roles where user_id = p_to and role not in ('guest', 'alumni')) then
    raise exception '% isn''t on the team (a Guest or an alum).', coalesce((select nullif(trim(full_name), '') from profiles where id = p_to), 'That person');
  end if;
  v_from := case when e.kind = 'self' then e.ce_id else e.evaluator_id end;
  v_subj := case when e.kind = 'self' then e.evaluator_id else coalesce(e.subject_id, e.member_id, eval_subject_account(e)) end;
  if p_to is not distinct from v_from then return; end if;
  if p_to = v_subj or e.kind <> 'self' and exists (select 1 from profiles where id = p_to and btrim(email) <> '' and lower(btrim(email)) = lower(btrim(e.member_email))) then
    raise exception 'Someone can''t be their own evaluator.';
  end if;

  -- the CE eval that goes with it has to still be a draft to move
  select string_agg(distinct case status when 'final' then 'finished' else 'shared' end, ', ') into v_done
  from evals where kind <> 'self' and status <> 'draft'
    and ((e.kind = 'self' and self_eval_id = e.id) or (e.kind <> 'self' and id = e.id));
  if v_done is not null then
    raise exception 'The evaluation is already % by %. Take it back to a draft first, then change the evaluator.', v_done,
      coalesce((select nullif(trim(full_name), '') from profiles where id = v_from), 'the evaluator');
  end if;

  perform set_config('onesolar.eval_reassign', 'on', true);
  if e.kind = 'self' then
    update evals set ce_id = p_to, input_ids = array_remove(coalesce(input_ids, '{}'), p_to), updated_at = now() where id = e.id;
    update evals set evaluator_id = p_to, input_ids = array_remove(coalesce(input_ids, '{}'), p_to), updated_at = now()
    where self_eval_id = e.id and kind <> 'self' and status = 'draft';
  else
    update evals set evaluator_id = p_to, input_ids = array_remove(coalesce(input_ids, '{}'), p_to), updated_at = now() where id = e.id;
    if e.self_eval_id is not null then update evals set ce_id = p_to, updated_at = now() where id = e.self_eval_id; end if;
  end if;
  perform set_config('onesolar.eval_reassign', '', true);

  insert into eval_evaluator_changes (eval_id, from_id, to_id, note, changed_by, changed_by_name)
  values (e.id, v_from, p_to, trim(coalesce(p_note, '')), auth.uid(), coalesce(my_name(), ''));
  -- a submitted self-eval: the new evaluator is told it's waiting for them
  if e.kind = 'self' and e.status <> 'draft' then perform notify_eval(e.id, 'self_submitted', array[p_to]); end if;
end;
$$;

/** 059's. */
create or replace function public.eval_remove(p_eval uuid, p_note text default '')
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare e evals; v_id uuid; v_subj uuid; v_writer uuid;
begin
  perform require_permission('evals.assign');
  if length(coalesce(p_note, '')) > 500 then raise exception 'Keep the reason under 500 characters.'; end if;
  select * into e from evals where id = p_eval for update;
  if e.id is null or eval_closed(e) then raise exception 'That eval doesn''t exist any more.'; end if;
  v_subj := case when e.kind = 'self' then e.evaluator_id else coalesce(e.subject_id, e.member_id) end;
  v_writer := case when e.kind = 'self' then e.ce_id else e.evaluator_id end;
  insert into eval_deletions (eval_id, kind, status, type_id, semester, subject_name, evaluator_name, snapshot, notes, linked,
                              note, deleted_by, deleted_by_name)
  values (e.id, e.kind, e.status, e.type_id, e.semester,
          coalesce((select nullif(trim(full_name), '') from profiles where id = v_subj), coalesce(to_jsonb(e) ->> 'member_name', '')),
          coalesce((select nullif(trim(full_name), '') from profiles where id = v_writer), ''),
          to_jsonb(e),
          coalesce((select jsonb_agg(to_jsonb(n)) from eval_input_notes n where n.eval_id = e.id), '[]'),
          case when e.kind = 'self' then array(select id from evals where self_eval_id = e.id) else '{}' end,
          trim(coalesce(p_note, '')), auth.uid(), coalesce(my_name(), ''))
  returning id into v_id;
  delete from evals where id = e.id;
  return v_id;
end;
$$;

/** 059's. */
create or replace function public.eval_restore(p_deletion uuid)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare d eval_deletions; e evals;
begin
  perform require_permission('evals.assign');
  select * into d from eval_deletions where id = p_deletion for update;
  if d.id is null or eval_deleted_closed(d.id) then raise exception 'That deleted eval isn''t on the list any more.'; end if;
  if d.restored_at is not null then raise exception 'It was already put back.'; end if;
  if exists (select 1 from evals where id = d.eval_id) then raise exception 'That eval is already there.'; end if;
  e := jsonb_populate_record(null::evals, d.snapshot);
  -- the self-eval it started from is gone, or another evaluation took its place: keep it unlinked
  if e.self_eval_id is not null and (not exists (select 1 from evals where id = e.self_eval_id)
                                     or exists (select 1 from evals where self_eval_id = e.self_eval_id)) then
    e.self_eval_id := null;
  end if;
  perform set_config('onesolar.eval_reassign', 'on', true);
  insert into evals select e.*;
  perform set_config('onesolar.eval_reassign', '', true);
  insert into eval_input_notes select * from jsonb_populate_recordset(null::eval_input_notes, d.notes)
  where author_id in (select id from profiles)
  on conflict do nothing;
  if d.kind = 'self' and not exists (select 1 from evals where self_eval_id = d.eval_id) then
    update evals set self_eval_id = d.eval_id
    where id = (select x from unnest(d.linked) x join evals v on v.id = x and v.self_eval_id is null limit 1);
  end if;
  update eval_deletions set restored_at = now(), restored_by_name = coalesce(my_name(), '') where id = d.id;
  return d.eval_id;
end;
$$;

/** 065's, without the reader's own that they may not read yet. */
create or replace function public.eval_rule_check(p_type text)
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  t eval_types; s jsonb; e evals; v_subj uuid; v_writer uuid; v_who uuid[]; v_p text[]; v_ex text;
  v_out jsonb := '[]'; v_assigned boolean; v_strict boolean;
  nm text; wn text;
begin
  if auth.uid() is null then raise exception 'You must be signed in.'; end if;
  if not (has_permission('evals.types') or has_permission('evals.assign')) then
    raise exception 'Your role does not allow this action (evals.types).';
  end if;
  select * into t from eval_types where id = p_type;
  if t.id is null then raise exception 'That kind of eval doesn''t exist any more.'; end if;
  s := t.settings;
  v_assigned := eval_type_assigned(t.id);
  v_strict := eval_type_strict(t.id);
  for e in select * from evals where coalesce(type_id, 'member') = t.id order by updated_at desc loop
    continue when eval_closed(e);
    v_p := '{}';
    v_subj := case when e.kind = 'self' then e.evaluator_id else e.subject_id end;
    v_writer := case when e.kind = 'self' then e.ce_id else e.evaluator_id end;
    continue when v_subj is null or not is_member(v_subj);
    nm := coalesce((select nullif(trim(full_name), '') from profiles where id = v_subj), nullif(trim(e.member_name), ''), 'Someone');
    wn := coalesce((select nullif(trim(full_name), '') from profiles where id = v_writer), 'someone');
    if not eval_rule_match(s -> 'subjects', v_subj) then
      select string_agg(coalesce(ro.label, r.role), ', ' order by ro.sort) into v_ex
      from profile_roles r left join roles ro on ro.key = r.role
      where r.user_id = v_subj and r.role = any(eval_rule_except(s -> 'subjects'));
      if v_ex is not null then v_ex := v_ex || ','; end if;
      if v_ex is null and coalesce(s -> 'subjects' ->> 'except_others', '') <> '' then
        v_ex := nullif(array_to_string(eval_other_positions(t.id, v_subj), ', '), '');
        if v_ex is not null then v_ex := v_ex || ', which has its own eval,'; end if;
      end if;
      v_p := v_p || case when v_ex is not null then format('%s is %s and %s is left out for them.', nm, v_ex, t.name)
                         else format('%s isn''t someone who gets %s.', nm, t.name) end;
    end if;
    if v_writer is not null and v_assigned then
      v_who := eval_assigned_evaluators(t.id, v_subj);
      if not (v_writer = any(v_who)) then
        if v_writer = any(eval_chart_feedback(t.id, v_subj)) then
          v_p := v_p || format('%s gives feedback on %s''s eval; %s.', wn, nm,
            case when cardinality(v_who) > 0 then format('%s should write it', eval_names(v_who)) else 'nobody is assigned to write it yet' end);
        elsif cardinality(v_who) > 0 then
          v_p := v_p || format('%s %s, but %s is assigned.', case when e.kind = 'self' then 'Goes to' else 'Written by' end, wn, eval_names(v_who));
        elsif v_strict then
          v_p := v_p || format('Nobody is assigned to evaluate %s.', nm);
        end if;
      end if;
    end if;
    if cardinality(v_p) > 0 then
      v_out := v_out || jsonb_build_array(jsonb_build_object('id', e.id, 'kind', e.kind, 'status', e.status, 'semester', e.semester,
        'subject', nm, 'writer', case when v_writer is null then '' else wn end, 'problems', to_jsonb(v_p)));
    end if;
  end loop;
  return v_out;
end;
$$;

/* 172's. What concerns the reader's own evaluation is one of the lines somebody else hands over, and
   stays one to write until they may read it. */
CREATE OR REPLACE FUNCTION public.hand_over_lines(p_user uuid)
 RETURNS TABLE(kind text, id uuid, space uuid, code text, title text, day date, status text, may boolean, except_id uuid, stays text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
  from requests r cross join me where r.created_by = p_user and r.trip_id is null and r.status in ('Draft', 'Changes Requested', 'Submitted', 'Approved', 'Ordered')
  union all
  -- an evaluation to write: a draft of theirs, or a self-evaluation sent to them that they haven't started from
  select 'eval', e.id, null, '',
    case when me.id = p_user or (me.evals and not y.yours) then e.member_name else '' end,
    e.review_date, e.semester, me.evals and not y.yours, case when e.kind = 'self' then e.evaluator_id else coalesce(e.subject_id, e.member_id, eval_subject_account(e)) end,
    case when hand_over_eval_words(e) or exists (select 1 from evals o where o.id = e.self_eval_id and hand_over_eval_words(o)) then 'started' else '' end
  from evals e cross join me cross join lateral (select case when e.kind = 'self' then e.evaluator_id = me.id else eval_closed(e) end as yours) y
  where (e.kind <> 'self' and e.evaluator_id = p_user and (e.status = 'draft' or y.yours))
     or (e.kind = 'self' and e.ce_id = p_user and not exists (select 1 from evals o where o.self_eval_id = e.id and o.kind <> 'self'))
  union all
  -- finished, and nobody else can share it
  select 'finished', e.id, null, '', case when me.id = p_user or (me.admin and me.gone) then e.member_name else '' end, null, e.semester,
    me.admin and me.gone and x.subject is distinct from me.id, null, case when not me.gone then 'here' when me.admin and x.subject = me.id then 'yours' else '' end
  from evals e cross join me cross join lateral (select eval_subject_account(e) as subject) x
  where e.kind <> 'self' and e.evaluator_id = p_user and e.status = 'final' and not eval_closed(e)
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
$function$;

select public.migration_done(174, '174_eval_own_stage.sql');
