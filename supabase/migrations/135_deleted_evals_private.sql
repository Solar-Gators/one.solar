-- The list of deleted evals shows who, what and when (059). The kept copy itself, with the answers and the feedback notes,
-- is only for putting an eval back, which eval_restore does in the database. Nobody reads it directly.
select public.migration_begin(135);

revoke all on public.eval_deletions from public, anon, authenticated;
grant select (id, eval_id, kind, status, type_id, semester, subject_name, evaluator_name, linked, note, deleted_by, deleted_by_name,
              deleted_at, restored_at, restored_by_name) on public.eval_deletions to authenticated;

-- "See every eval (troubleshooting)" (055) was given to Admins for a while to find problems. It's taken away again; it can be
-- ticked in Admin -> Roles & permissions if it's ever needed.
delete from public.role_permissions where role = 'admin' and permission = 'evals.all';
select public.record_permissions_snapshot();

select public.migration_done(135, '135_deleted_evals_private.sql');
