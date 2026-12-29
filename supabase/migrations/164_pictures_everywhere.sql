select public.migration_begin(164);

-- 164: an empty stand-in, on this local branch only. The number is kept for the branch pictures-everywhere; its real file has the
-- same name and replaces this one when the two come together. Never run it on the real database.

select public.migration_done(164, '164_pictures_everywhere.sql');
