select public.migration_begin(84);

-- =============================================================================
-- 084: Solar Evals: any Chief Engineer reads Member evals; subsystem leads read their members' self-evals
-- =============================================================================
--
--   1. The Member eval: every Chief Engineer can read every member's eval and self-eval answers (not only
--      the member's own CE), at the same point the "See all evals" row allows (once the eval is finished,
--      by default). It's the type's "Also readable by" row (Setup → Member eval → Who sees what), so it
--      can be changed there. People who can "See all evals" keep what they had.
--
--   2. A new "Who sees what" row for self-eval answers: "Their subsystem leads". A subsystem lead is
--      someone in the Subsystem Lead position who is in the same subsystem as the person (Admin →
--      Divisions & people, or the subsystem on the self-eval). Off ("never") for every type, except the
--      Member eval, where leads read their members' answers as soon as they're submitted.
--
--   Both also go into the copy of the settings each Member eval keeps, so evals already written follow them.
-- =============================================================================

/** Is p_lead a subsystem lead of p_member: in the Subsystem Lead position, and in one of the same subsystems? */
create or replace function public.eval_is_subsystem_lead_of(p_lead uuid, p_member uuid, p_division text default '', p_subsystem text default '')
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select p_lead is not null and p_member is not null and p_lead <> p_member
    and exists (select 1 from profile_roles where user_id = p_lead and role = eval_seed_key('subsystem_lead'))
    and exists (
      select 1 from person_org l
      where l.user_id = p_lead and l.subsystem_id is not null
        and (l.subsystem_id in (select m.subsystem_id from person_org m where m.user_id = p_member and m.subsystem_id is not null)
             or l.subsystem_id = (select x.subsystem_id from person_org_match(p_division, p_subsystem) x)));
$$;

/** 044's version, plus "Their subsystem leads" (visibility.answers.leads). */
create or replace function public.eval_answers_visible(p_self uuid)
returns boolean
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare s evals; c evals; v jsonb;
begin
  if auth.uid() is null or not is_member() then return false; end if;
  select * into s from evals where id = p_self and kind = 'self';
  if s.id is null or s.status = 'draft' then return false; end if;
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

-- The settings check (036 + 039), plus the new row.
alter function public.eval_check_settings(jsonb) rename to eval_check_settings_039;

create or replace function public.eval_check_settings(s jsonb)
returns void
language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform eval_check_settings_039(s);
  if not (coalesce(s -> 'visibility' -> 'answers' ->> 'leads', 'never') = any(array['never', 'submitted', 'final', 'shared'])) then
    raise exception '"Who sees what": choose when their subsystem leads see the self-eval answers.';
  end if;
end;
$$;

revoke execute on function public.eval_check_settings(jsonb), public.eval_check_settings_039(jsonb) from public, anon;
revoke execute on function public.eval_is_subsystem_lead_of(uuid, uuid, text, text) from public, anon, authenticated;

-- The Member eval: "Also readable by" = Chief Engineers (when "See all evals" is), and subsystem leads see answers once submitted.
create or replace function public.eval_084_visibility(v jsonb, ce text)
returns jsonb
language plpgsql immutable set search_path = public, pg_temp
as $$
begin
  if v is null then return v; end if;
  if ce is not null and coalesce(v -> 'extraWho' ->> 'rule', 'none') = 'none' then   -- not when someone already set "Also"
    v := jsonb_set(v, '{extraWho}', jsonb_build_object('rule', 'role', 'value', ce));
    v := jsonb_set(v, '{answers,extra}', to_jsonb(coalesce(v -> 'answers' ->> 'viewers', 'final')));
    v := jsonb_set(v, '{eval,extra}', to_jsonb(coalesce(v -> 'eval' ->> 'viewers', 'final')));
  end if;
  if v ? 'answers' and not (v -> 'answers' ? 'leads') then
    v := jsonb_set(v, '{answers,leads}', '"submitted"');
  end if;
  return v;
end;
$$;

update public.eval_types
set settings = jsonb_set(settings, '{visibility}', public.eval_084_visibility(settings -> 'visibility', public.eval_seed_key('ce'))),
    updated_at = now(), updated_by_name = 'one.solar update (084)'
where id = 'member' and settings ? 'visibility';
insert into public.eval_type_history (type_id, name, description, active, settings, note, saved_by_name)
select id, name, description, active, settings, 'Any Chief Engineer reads Member evals; subsystem leads read their members'' self-evals once submitted (084).', 'one.solar update (084)'
from public.eval_types where id = 'member';

update public.evals
set type_settings = jsonb_set(type_settings, '{visibility}', public.eval_084_visibility(type_settings -> 'visibility', public.eval_seed_key('ce')))
where coalesce(type_id, 'member') = 'member' and type_settings ? 'visibility';

drop function public.eval_084_visibility(jsonb, text);

select public.migration_done(84, '084_eval_ce_and_lead_access.sql');
