select public.migration_begin(142);

-- 142: an empty stand-in, on this local branch only. The number is kept for another branch's change; its real file
-- replaces this one before anything is pushed. Never run it on the real database.

select public.migration_done(142, '142_kept_free.sql');
