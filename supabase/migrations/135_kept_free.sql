-- An empty stand-in: this number belongs to a small release that isn't in this branch yet. Replaced when it is.
select public.migration_begin(135);
select public.migration_done(135, '135_kept_free.sql');
