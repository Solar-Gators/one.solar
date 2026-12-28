-- Empty: keeps the numbers in a row on this branch. The real 143 takes its place.
select public.migration_begin(143);
select public.migration_done(143, '143_stand_in.sql');
