-- Empty: keeps the numbers in a row on this branch. The real 144 takes its place.
select public.migration_begin(144);
select public.migration_done(144, '144_stand_in.sql');
