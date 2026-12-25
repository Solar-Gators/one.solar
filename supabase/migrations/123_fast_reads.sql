select public.migration_begin(123);

-- =============================================================================
-- 123: long lists load faster (the permission check runs once per read, not once per row)
-- =============================================================================
--
-- A read rule like `using (has_permission('finances.view'))` asks the same question again for every row. Written as
-- `using ((select has_permission('finances.view')))` the database asks once and uses the answer for the whole read.
-- Orders and Workbench rules were already written that way; this rewrites the rules of the other tables that get long.
--
--   Each rule below is its current version with (select …) around the checks that don't depend on the row. Nothing else
--   changes: who can read what stays exactly the same. No data is touched.
--   tests/fastReads.test.mjs refuses a new rule written the slow way.
-- =============================================================================

-- Sponsors
alter policy "sponsor readers" on public.sponsor_cards using ((select has_permission('sponsors.view')) or (select has_permission('sponsors.edit')));
alter policy "sponsor readers" on public.sponsor_activity using ((select has_permission('sponsors.view')) or (select has_permission('sponsors.edit')));
alter policy "sponsor readers" on public.sponsor_watchers using ((select has_permission('sponsors.view')) or (select has_permission('sponsors.edit')));
alter policy "sponsor readers" on public.sponsor_promises
  using (removed_at is null and ((select has_permission('sponsors.view')) or (select has_permission('sponsors.edit'))));

-- Finances
alter policy "finances readers" on public.finance_purchases using ((select has_permission('finances.view')) or (select has_permission('finances.edit')));
alter policy "finances readers" on public.finance_rows using ((select has_permission('finances.view')) or (select has_permission('finances.edit')));
alter policy "finances readers" on public.finance_funds using ((select has_permission('finances.view')) or (select has_permission('finances.edit')));
alter policy "finances readers" on public.finance_payments using ((select has_permission('finances.view')) or (select has_permission('finances.edit')));
alter policy "finances readers" on public.budget_moves
  using ((select has_permission('finances.view')) or (select has_permission('finances.edit'))
      or (select has_permission('request.order')) or (select has_permission('workflow.edit')));

-- Inventory
alter policy "inventory read" on public.inventory_items using ((select inv_can_view()));
alter policy "inventory read" on public.inventory_stock using ((select inv_can_view()));
alter policy "inventory read" on public.inventory_movements using ((select inv_can_view()));
alter policy "inventory read" on public.inventory_ops using ((select inv_can_view()));
alter policy "inventory read" on public.inventory_receipts using ((select inv_can_view()));
alter policy "inventory read" on public.inventory_audit using ((select inv_can_view()));
alter policy "inventory read" on public.inventory_count_lines using ((select inv_can_view()));
alter policy "inventory read" on public.inventory_lots using ((select inv_can_view()));
alter policy "inventory read" on public.inventory_order_links using ((select inv_can_view()));
alter policy "inventory read" on public.inventory_supplier_parts using ((select inv_can_view()));
alter policy "inventory read" on public.inventory_units using ((select inv_can_view()));

-- People and settings
alter policy "signed-in read" on public.profiles using (id = auth.uid() or (select is_member()));
alter policy "signed-in read" on public.profile_roles using (user_id = auth.uid() or (select is_member()));
alter policy "team read" on public.person_org using ((select is_member()));
alter policy "people managers read" on public.role_changes using ((select has_permission('users.manage')));
alter policy "signed-in read" on public.settings_history using ((select is_member()));
alter policy "leads read" on public.notification_outbox using ((select has_permission('site.admin')));
alter policy "admins read" on public.client_errors using ((select is_member()) and (select has_permission('site.admin')));

-- Old seasons, files from SharePoint, Recently deleted, evals
alter policy "signed-in read" on public.archive_orders using ((select is_member()));
alter policy "sharepoint_files_read" on public.sharepoint_files
  using ((select has_permission('site.admin')) or ((select is_member()) and not exists (
    select 1 from sharepoint_channels c where c.library = sharepoint_files.library and c.folder = sharepoint_files.channel and c.hidden)));
alter policy "editors read" on public.deleted_records
  using ((select is_member()) and (
       (kind = 'sponsor_card' and (select has_permission('sponsors.edit')))
    or (kind in ('finance_sheet', 'finance_row', 'purchase', 'fund') and (select has_permission('finances.edit')))
    or (kind = 'event' and (deleted_by = auth.uid() or (select ev_sees_all())))
    or (kind = 'work_item' and pm_may_delete_in(scope_id))
    or (kind = 'request' and (scope_id = auth.uid() or (select has_permission('seasons.manage'))))));
alter policy "eval readers" on public.evals
  using ((select is_member()) and case when kind = 'self'
    then evaluator_id = auth.uid() or (status <> 'draft' and eval_answers_visible(id))
    else evaluator_id = auth.uid() or eval_visible_to_me(type_settings, status, subject_id, member_id, input_ids) end);
alter policy "troubleshooting readers" on public.evals
  using ((select has_permission('evals.all')) and (kind <> 'self' or status <> 'draft'));

select public.migration_done(123, '123_fast_reads.sql');
