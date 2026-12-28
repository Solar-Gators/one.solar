select public.migration_begin(143);

-- 143: an empty stand-in, on this local branch only. The number is kept for another branch's change; its real file
-- replaces this one before anything is pushed. Never run it on the real database.

select public.migration_done(143, '143_kept_free.sql');
