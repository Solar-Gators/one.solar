-- 094: functions the website never calls are no longer callable from outside.
--
-- Supabase lets every signed-in account run every new function in `public`, so a helper stays callable
-- unless a migration takes that away from `authenticated` as well as from `public` and `anon`. Helpers
-- trust whoever called them to have checked permissions already.
--
-- Only grants change here, no function or data. The functions people do use are security definer: they run
-- as the owner, so they can still call these. Kept callable: what the site calls, and what row-level
-- security runs as the person. tests/rpc.test.mjs (d) fails when a new helper is left callable.
select public.migration_begin(94);

-- Everything else
revoke execute on function
  public.budget_above(jsonb, text),
  public.budget_below(jsonb, text),
  public.budget_category_names(),
  public.first_last_key(text),
  public.fmt_money(numeric),
  public.is_admin(uuid),
  public.ledger_step_kind(text),
  public.my_name(),
  public.name_key(text),
  public.pm_may_edit_kinds(),
  public.request_category(uuid, text),
  public.sgaa_insider(),
  public.sgaa_is_alum(uuid),
  public.sharepoint_channel_of(text, text, boolean),
  public.sharepoint_name_key(text),
  public.sharepoint_uid_of(text),
  public.wording_field_keys()
  from public, anon, authenticated;

-- Solar Evals
revoke execute on function
  public.check_rubric(jsonb),
  public.eval_assigned_evaluators(text, uuid),
  public.eval_chart_feedback(text, uuid),
  public.eval_check_inputs(jsonb, uuid[], uuid[], text, uuid),
  public.eval_check_ratings(jsonb, jsonb),
  public.eval_check_rule(jsonb, text, text[]),
  public.eval_check_settings(jsonb),
  public.eval_check_settings_039(jsonb),
  public.eval_check_settings_base(jsonb),
  public.eval_clean_questions(jsonb),
  public.eval_default_settings(),
  public.eval_inputs_from(jsonb),
  public.eval_latest_template(text),
  public.eval_lbl(jsonb, text),
  public.eval_notify_inputs(uuid, uuid[], uuid[]),
  public.eval_require_evaluator(jsonb, text),
  public.eval_rule_match(jsonb, uuid),
  public.eval_self_visible(uuid),
  public.eval_slug(text),
  public.eval_stage_ok(text, text),
  public.eval_subject_account(evals),
  public.eval_template_fits(text, jsonb),
  public.eval_type_assigned(text),
  public.eval_type_for_new(text),
  public.eval_type_questions(jsonb, uuid)
  from public, anon, authenticated;

-- Events
revoke execute on function
  public.ev_invite_people(jsonb),
  public.ev_run_scheduled(boolean),
  public.evx_answers(jsonb, jsonb),
  public.evx_apply_roles(uuid, jsonb, boolean),
  public.evx_check_place(ev_shift_roles, uuid, boolean),
  public.evx_clean_invite(jsonb, boolean),
  public.evx_code(uuid, bigint),
  public.evx_conflicts(uuid, timestamp with time zone, timestamp with time zone, uuid),
  public.evx_eligible(jsonb, uuid),
  public.evx_generate_series(uuid, date),
  public.evx_log(uuid, text, uuid, jsonb),
  public.evx_log_about(uuid, uuid, uuid, text, uuid, jsonb),
  public.evx_not_a_shift(uuid),
  public.evx_notify(uuid[], text, text, text),
  public.evx_promote(uuid),
  public.evx_questions(jsonb),
  public.evx_require_creator(),
  public.evx_require_member(),
  public.evx_require_runs(uuid),
  public.evx_require_runs_poll(uuid),
  public.evx_require_runs_schedule(uuid),
  public.evx_rule_dates(jsonb),
  public.evx_shift_changed(uuid, boolean, boolean, text),
  public.evx_sync_invitees(uuid),
  public.evx_sync_poll_invitees(uuid),
  public.evx_sync_schedule_invitees(uuid),
  public.evx_when(timestamp with time zone, text)
  from public, anon, authenticated;

select public.migration_done(94, '094_internal_functions.sql');
