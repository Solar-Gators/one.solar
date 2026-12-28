select public.migration_begin(138);

-- 138: an empty stand-in, on this local branch only. The number is kept for another branch's change; its real file
-- replaces this one before anything is pushed. Never run it on the real database.

select public.migration_done(138, '138_kept_free.sql');
