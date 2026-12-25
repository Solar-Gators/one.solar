select public.migration_begin(115);

-- =============================================================================
-- 115: "What should we do differently next time?" on an event that's over
-- =============================================================================
--
--   1. Three new columns on ev_events: the answer, who wrote it last and when. Whoever can see the event can read it
--      (the table's read rule, unchanged). They can be empty (null) on purpose: an event deleted before this and put
--      back later has no value for them.
--   2. ev_save_lesson(): the event's host, its co-hosts or an Admin writes, changes or clears it, once the event is over.
--   Nothing stored before this is changed.
-- =============================================================================

alter table public.ev_events add column if not exists lesson text check (length(lesson) <= 2000),
  add column if not exists lesson_by_name text, add column if not exists lesson_at timestamptz;

/** p_was: the answer the person saw when they started writing, so two hosts don't write over each other. */
create or replace function public.ev_save_lesson(p_event uuid, p_text text, p_was text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v      ev_events;
  v_text text := nullif(trim(coalesce(p_text, '')), '');
begin
  v := evx_require_runs(p_event);
  perform evx_not_a_shift(p_event);
  select * into v from ev_events where id = p_event for update;
  if v.cancelled_at is not null then raise exception 'This event was cancelled.'; end if;
  -- No end time counts as six hours, as on the pages (orders/js/events/core.js).
  if coalesce(v.ends_at, v.starts_at + interval '6 hours') > now() then raise exception 'You can write this once the event is over.'; end if;
  if length(v_text) > 2000 then raise exception 'That''s too long: at most 2,000 characters.'; end if;
  if v.lesson is distinct from nullif(trim(coalesce(p_was, '')), '') and v.lesson is distinct from v_text then
    raise exception '% changed this while you were writing. Copy your text, reload the page and add it.', coalesce(nullif(v.lesson_by_name, ''), 'Someone')
      using errcode = 'OS409';
  end if;
  if v.lesson is distinct from v_text then
    update ev_events set lesson = v_text,
      lesson_by_name = case when v_text is not null then coalesce(my_display_name(), '') end,
      lesson_at = case when v_text is not null then now() end
    where id = p_event returning * into v;
    perform evx_log(p_event, case when v_text is null then 'lesson_cleared' else 'lesson' end);
  end if;
  return jsonb_build_object('lesson', v.lesson, 'lesson_by_name', v.lesson_by_name, 'lesson_at', v.lesson_at);
end;
$$;
revoke execute on function public.ev_save_lesson(uuid, text, text) from public, anon;
grant execute on function public.ev_save_lesson(uuid, text, text) to authenticated;

select public.migration_done(115, '115_event_lessons.sql');
