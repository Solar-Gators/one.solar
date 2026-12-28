-- Empty: keeps the numbers in a row on this branch. The real 152 takes its place.
select public.migration_begin(152);
select public.migration_done(152, '152_stand_in.sql');
