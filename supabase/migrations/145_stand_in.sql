-- Empty: keeps the numbers in a row on this branch. The real 145 takes its place.
select public.migration_begin(145);
select public.migration_done(145, '145_stand_in.sql');
