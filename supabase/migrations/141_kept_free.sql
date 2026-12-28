select public.migration_begin(141);

-- 141: an empty stand-in, on this local branch only. The number is kept for another branch's change; its real file
-- replaces this one before anything is pushed. Never run it on the real database.

select public.migration_done(141, '141_kept_free.sql');
