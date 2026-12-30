-- Everything a person can do in Events, People and roles, Solar Evals, the CE Scope Map, the alumni page, My account, Admin and New season, their AI can do
-- (the doors are 173's). Each ability is one row at the end of this file and one function aix_<name> that runs as the person and calls the function the page uses.
-- Evaluations are read only through ai_eval_ok, and nothing here says that one about the reader exists before its page would.
select public.migration_begin(174);

-- ---- Names people know, turned into what the pages save ------------------------------------------------------------------

/** "2027-03-31 18:00" on the team's clock as a moment, as the pages read it (the first of the two 1:30s in November). '' stays empty. */
create or replace function public.ai_moment(p text)
returns timestamptz language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v text := btrim(coalesce(p, ''));
begin
  if v = '' then return null; end if;
  if v !~ '^\d{4}-\d{2}-\d{2}[ T]\d{1,2}:\d{2}(:\d{2})?$' or not is_valid_date(left(v, 10)) then raise exception '"%" should be a day and a time in Florida, like 2027-03-31 18:00.', left(v, 40); end if;
  return evx_clock(replace(v, 'T', ' ')::timestamp, 'America/New_York');
exception when datetime_field_overflow or invalid_datetime_format then raise exception '"%" should be a day and a time in Florida, like 2027-03-31 18:00.', left(v, 40);
end;
$$;

create or replace function public.aix_id(p text)
returns uuid language sql immutable set search_path = public, pg_temp
as $$ select case when btrim(p) ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then btrim(p)::uuid end $$;

create or replace function public.aix_div(p text)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid;
begin
  select id into v from org_divisions where archived_at is null and (id = aix_id(p) or ai_plain_key(name) = ai_plain_key(p)) limit 1;
  if v is null then raise exception 'There is no division called "%". There are: %.', left(p, 60), (select string_agg(name, ', ' order by sort, name) from org_divisions where archived_at is null); end if;
  return v;
end;
$$;
create or replace function public.aix_sub(p text)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid;
begin
  select id into v from org_subsystems where archived_at is null and (id = aix_id(p) or ai_plain_key(name) = ai_plain_key(p)) limit 1;
  if v is null then raise exception 'There is no subsystem called "%". There are: %.', left(p, 60), (select left(string_agg(name, ', ' order by name), 500) from org_subsystems where archived_at is null); end if;
  return v;
end;
$$;
create or replace function public.aix_role(p text)
returns text language plpgsql stable set search_path = public, pg_temp
as $$
declare v text;
begin
  select key into v from roles where key = p or ai_plain_key(label) = ai_plain_key(p) limit 1;
  if v is null then raise exception 'There is no role called "%". There are: %.', left(p, 60), (select string_agg(label, ', ' order by sort, key) from roles); end if;
  return v;
end;
$$;
create or replace function public.aix_name(p uuid)
returns text language sql stable set search_path = public, pg_temp
as $$ select coalesce(nullif(btrim(full_name), ''), email) from profiles where id = p $$;
create or replace function public.aix_texts(p jsonb)
returns setof text language sql immutable set search_path = public, pg_temp
as $$ select btrim(x) from jsonb_array_elements_text(case when jsonb_typeof(p) = 'array' then p else '[]' end) x where btrim(x) <> '' $$;
create or replace function public.aix_minutes(p text)
returns int language plpgsql immutable set search_path = public, pg_temp
as $$
begin
  if btrim(coalesce(p, '')) !~ '^\d{1,2}:\d{2}$' or split_part(p, ':', 1)::int > 24 or split_part(p, ':', 2)::int > 59 or (split_part(p, ':', 1)::int = 24 and split_part(p, ':', 2)::int > 0) then
    raise exception '"%" should be a time like 18:00.', left(p, 20);
  end if;
  return split_part(p, ':', 1)::int * 60 + split_part(p, ':', 2)::int;
end;
$$;
create or replace function public.aix_clock(p int)
returns text language sql immutable set search_path = public, pg_temp
as $$ select lpad((p / 60)::text, 2, '0') || ':' || lpad((p % 60)::text, 2, '0') $$;
/** Two short lists of words side by side for a confirm page: rows whose value isn't empty. */
create or replace function public.aix_rows(variadic p text[])
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select coalesce(jsonb_agg(jsonb_build_array(p[i], p[i + 1]) order by i), '[]') from generate_series(1, cardinality(p) - 1, 2) i where coalesce(p[i + 1], '') <> '' $$;
create or replace function public.aix_yes(p boolean)
returns text language sql immutable set search_path = public, pg_temp
as $$ select case when p then 'Yes' when not p then 'No' end $$;
/** An email goes to people only while messages are on: said in the answer, so nobody counts on one that isn't sent. */
create or replace function public.aix_told(p text)
returns text language sql stable set search_path = public, pg_temp
as $$ select case when coalesce((select value -> 'enabled' = 'true'::jsonb from app_settings where key = 'notifications'), false) then p else p || ' (messages are switched off for the team, so no email goes out)' end $$;

create or replace function public.aix_day(p text)
returns date language plpgsql immutable set search_path = public, pg_temp
as $$
begin
  if p !~ '^\d{4}-\d{2}-\d{2}$' then raise exception '"%" should be a day like 2027-03-31.', left(p, 40); end if;
  return p::date;
exception when datetime_field_overflow or invalid_datetime_format then raise exception '"%" should be a day like 2027-03-31.', left(p, 40);
end;
$$;

-- ---- Events ------------------------------------------------------------------------------------------------------------------

-- Who else is going: one body, two doors. The page's own door keeps refusing an AI; ai_going checks the person the same way and lets their AI read what the page shows.
create or replace function public.evx_going(p_event uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(p.full_name order by lower(p.full_name), p.id), '[]')
  from ev_events e
  join ev_rsvps r on r.event_id = e.id and r.answer = 'yes' and r.user_id <> auth.uid()
  join ev_invitees i on i.event_id = e.id and i.user_id = r.user_id and not i.excused
  join profiles p on p.id = r.user_id and coalesce(trim(p.full_name), '') <> ''
  where e.id = p_event and e.kind = 'event' and e.ask_rsvp and e.cancelled_at is null
    and coalesce(e.ends_at, e.starts_at + interval '6 hours') > now()
    and is_member(r.user_id)
    and auth.uid() is not null and is_member(auth.uid())
    and exists (select 1 from ev_invitees me where me.event_id = e.id and me.user_id = auth.uid());
$$;
revoke execute on function public.evx_going(uuid) from public, anon, authenticated;
create or replace function public.ev_going(p_event uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$ select case when ai_client() is null then evx_going(p_event) else '[]' end $$;
revoke execute on function public.ev_going(uuid) from public, anon;
grant execute on function public.ev_going(uuid) to authenticated;
create or replace function public.ai_going(p_event uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$ select case when auth.uid() is not null and is_member(auth.uid()) then evx_going(p_event) else '[]' end $$;
revoke execute on function public.ai_going(uuid) from public, anon;
grant execute on function public.ai_going(uuid) to authenticated;

/** The names behind "who's invited", for somebody who makes events: who gets the email. Everyone on the team can read the lists it is made of. */
create or replace function public.ai_invite_names(p_invite jsonb, p_not uuid[] default '{}')
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not is_member(auth.uid()) then raise exception 'Only for people on the team.' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(coalesce(nullif(full_name, ''), email) order by lower(full_name), id), '[]') from profiles where id in (select ev_invite_people(p_invite)) and id <> all (p_not) and id <> auth.uid());
end;
$$;
revoke execute on function public.ai_invite_names(jsonb, uuid[]) from public, anon;
grant execute on function public.ai_invite_names(jsonb, uuid[]) to authenticated;

/** An event, poll or schedule by its id, or by its whole name while only one still counts. */
create or replace function public.aix_ev_id(p_kind text, p text)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid[]; k text := lower(btrim(coalesce(p, ''))); v_word text := case p_kind when 'schedule' then 'shift schedule' else p_kind end;
begin
  if aix_id(p) is not null then
    case p_kind when 'event' then select array_agg(id) into v from ev_events where id = aix_id(p) and kind = 'event';
      when 'shift' then select array_agg(id) into v from ev_events where id = aix_id(p) and kind = 'shift';
      when 'poll' then select array_agg(id) into v from ev_polls where id = aix_id(p);
      else select array_agg(id) into v from ev_schedules where id = aix_id(p); end case;
  elsif p_kind in ('event', 'shift') then
    select array_agg(id) into v from ev_events where kind = p_kind and lower(btrim(title)) = k and cancelled_at is null and coalesce(ends_at, starts_at + interval '6 hours') > now();
    if v is null then select array_agg(id) into v from ev_events where kind = p_kind and lower(btrim(title)) = k; end if;
  elsif p_kind = 'poll' then select array_agg(id) into v from ev_polls where lower(btrim(title)) = k;
  else select array_agg(id) into v from ev_schedules where lower(btrim(title)) = k and not is_template; end if;
  if v is null then raise exception 'There is no % "%" that this person can see. %', v_word, left(p, 80), case p_kind when 'poll' then 'events_polls lists them.' when 'event' then 'events_find lists them.' else 'events_shifts lists them.' end; end if;
  if cardinality(v) > 1 then raise exception 'More than one % is called "%". Use its id.', v_word, left(p, 80); end if;
  return v[1];
end;
$$;

create or replace function public.aix_ev_category(p text)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid;
begin
  if btrim(coalesce(p, '')) = '' then return null; end if;
  select id into v from ev_categories where archived_at is null and (id = aix_id(p) or lower(btrim(name)) = lower(btrim(p))) limit 1;
  if v is null then raise exception 'There is no category "%". There are: %.', left(p, 60), coalesce((select string_agg(name, ', ' order by sort) from ev_categories where archived_at is null), 'none yet'); end if;
  return v;
end;
$$;

/** {everyone, divisions, subsystems, positions, people, lists} in names, as the pages save it. Null when nobody was named. */
create or replace function public.aix_ev_invite(p jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select nullif(jsonb_strip_nulls(jsonb_build_object('all', case when (p ->> 'everyone')::boolean then true end,
    'divisions', (select jsonb_agg(distinct aix_div(x)) from aix_texts(p -> 'divisions') x), 'subsystems', (select jsonb_agg(distinct aix_sub(x)) from aix_texts(p -> 'subsystems') x),
    'roles', (select jsonb_agg(distinct aix_role(x)) from aix_texts(p -> 'positions') x), 'people', (select jsonb_agg(distinct ai_person(x)) from aix_texts(p -> 'people') x),
    'lists', (select jsonb_agg(distinct (select l.id from ev_lists l where l.archived_at is null and (l.id = aix_id(x) or lower(btrim(l.name)) = lower(x)))) from aix_texts(p -> 'lists') x))), '{}');
$$;
create or replace function public.aix_ev_invited(p jsonb, p_names boolean default true)
returns text language sql stable set search_path = public, pg_temp
as $$
  select case when p is null or p = '{}' then 'Nobody yet' when (p ->> 'all')::boolean then 'Everyone on the team' else coalesce(concat_ws(', ',
    case when (p ->> 'link')::boolean then 'anyone on the team with the link' end,
    (select string_agg(name, ', ' order by name) from org_divisions where p -> 'divisions' ? id::text), (select string_agg(name, ', ' order by name) from org_subsystems where p -> 'subsystems' ? id::text),
    (select string_agg(label, ', ' order by sort) from roles where p -> 'roles' ? key), (select case when p_names or count(*) <= 2 then string_agg(aix_name(id), ', ' order by full_name) else count(*) || ' people' end from profiles where p -> 'people' ? id::text),
    (select string_agg('the list ' || name, ', ' order by name) from ev_lists where p -> 'lists' ? id::text),
    case when jsonb_array_length(coalesce(p -> 'joined', '[]')) > 0 then jsonb_array_length(p -> 'joined') || ' who joined by link' end), '') end;
$$;
/** Sign-in questions as people read them, and back (a question that is there already keeps its id, so its answers stay). */
create or replace function public.aix_ev_questions(p jsonb, p_now jsonb default '[]')
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', (select o ->> 'id' from jsonb_array_elements(p_now) o where lower(btrim(o ->> 'label')) = lower(btrim(q ->> 'question')) limit 1), 'label', q ->> 'question',
    'type', case coalesce(q ->> 'answer', 'text') when 'yes_no' then 'check' when 'choice' then 'select' else coalesce(q ->> 'answer', 'text') end,
    'required', coalesce((q ->> 'needed')::boolean, false), 'options', coalesce(q -> 'choices', '[]'))) order by n), '[]')
  from jsonb_array_elements(coalesce(p, '[]')) with ordinality y(q, n);
$$;
create or replace function public.aix_ev_asks(p jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$
  select jsonb_agg(ai_lean(jsonb_build_object('question', q -> 'label', 'answer', case q ->> 'type' when 'check' then 'yes_no' when 'select' then 'choice' else q ->> 'type' end, 'needed', q -> 'required', 'choices', q -> 'options')) order by n)
  from jsonb_array_elements(coalesce(p, '[]')) with ordinality y(q, n);
$$;

/** What the form of an event saves, for "version" and for what it was before. */
create or replace function public.aix_ev_form(e ev_events)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select jsonb_build_object('title', e.title, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'location', e.location, 'notes', e.notes, 'category_id', e.category_id, 'invite', e.invite - 'joined', 'ask_rsvp', e.ask_rsvp,
    'allow_walkins', e.allow_walkins, 'late_after_min', e.late_after_min, 'host_id', e.host_id, 'cohosts', to_jsonb(e.cohosts), 'teams_link', e.teams_link, 'remind_hour', e.remind_hour, 'questions', e.questions);
$$;
/** The same in words, for the person: {"Starts": "Tue 2027-03-30 18:00"}. */
create or replace function public.aix_ev_says(p jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select coalesce(jsonb_object_agg(w, v), '{}') from (select n, w, case k
      when 'starts_at' then ai_when((x #>> '{}')::timestamptz) when 'ends_at' then ai_when((nullif(x #>> '{}', ''))::timestamptz)
      when 'category_id' then (select name from ev_categories where id::text = x #>> '{}') when 'invite' then aix_ev_invited(x)
      when 'host_id' then aix_name(aix_id(x #>> '{}')) when 'cohosts' then (select string_agg(aix_name(aix_id(c)), ', ') from aix_texts(x) c)
      when 'questions' then (select string_agg(q ->> 'label', '; ' order by o) from jsonb_array_elements(x) with ordinality y(q, o))
      when 'ask_rsvp' then aix_yes((x #>> '{}')::boolean) when 'allow_walkins' then aix_yes((x #>> '{}')::boolean) when 'remind_hour' then aix_yes((x #>> '{}')::boolean)
      else x #>> '{}' end as v
    from (values (1, 'title', 'Title'), (2, 'starts_at', 'Starts'), (3, 'ends_at', 'Ends'), (4, 'location', 'Place'), (5, 'category_id', 'Category'), (6, 'invite', 'Invited'), (7, 'host_id', 'Host'), (8, 'cohosts', 'Co-hosts'),
      (9, 'notes', 'Notes'), (10, 'teams_link', 'Teams link'), (11, 'ask_rsvp', 'Asks who is coming'), (12, 'allow_walkins', 'Others may walk in'), (13, 'remind_hour', 'Reminder an hour before'), (14, 'late_after_min', 'Late after (minutes)'), (15, 'questions', 'Sign-in questions')) f(n, k, w),
      lateral (select p -> k as x) y where p ? k) z where coalesce(v, '') <> '';
$$;
create or replace function public.aix_says_rows(p jsonb, p_before jsonb default null)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select coalesce(jsonb_agg(jsonb_build_array(k, case when p_before is null then left(v, 500) else left(coalesce(nullif(p_before ->> k, ''), 'Nothing'), 250) || ' → ' || left(coalesce(nullif(v, ''), 'Nothing'), 250) end) order by k), '[]') from jsonb_each_text(p) x(k, v) $$;

/** The fields of an event, by name, as its form saves them. Only what was given. */
create or replace function public.aix_ev_fields(a jsonb, e ev_events)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := '{}'; v_start timestamptz := coalesce(ai_moment(a ->> 'start'), e.starts_at); v_end timestamptz;
begin
  if a ? 'title' then v := v || jsonb_build_object('title', btrim(a ->> 'title')); end if;
  if coalesce(a ->> 'start', '') <> '' then v := v || jsonb_build_object('starts_at', v_start); end if;
  if a ? 'end' then v := v || jsonb_build_object('ends_at', ai_moment(a ->> 'end'));
  -- a start that moves takes the end along, as on the form
  elsif v ? 'starts_at' and e.ends_at is not null then v := v || jsonb_build_object('ends_at', v_start + (e.ends_at - e.starts_at)); end if;
  if a ? 'place' then v := v || jsonb_build_object('location', btrim(a ->> 'place')); end if;
  if a ? 'notes' then v := v || jsonb_build_object('notes', a ->> 'notes'); end if;
  if a ? 'category' then v := v || jsonb_build_object('category_id', aix_ev_category(a ->> 'category')); end if;
  if a ? 'invite' then
    v := v || jsonb_build_object('invite', coalesce(aix_ev_invite(a -> 'invite') - 'lists', '{}'));
    if v -> 'invite' = '{}' then raise exception 'Say who is invited: everyone, or some divisions, subsystems, positions or people.'; end if;
  end if;
  if a ? 'host' then v := v || jsonb_build_object('host_id', ai_person(a ->> 'host')); end if;
  if a ? 'cohosts' then v := v || jsonb_build_object('cohosts', (select coalesce(jsonb_agg(distinct ai_person(x)), '[]') from aix_texts(a -> 'cohosts') x)); end if;
  if a ? 'ask_coming' then v := v || jsonb_build_object('ask_rsvp', a -> 'ask_coming'); end if;
  if a ? 'walk_ins' then v := v || jsonb_build_object('allow_walkins', a -> 'walk_ins'); end if;
  if a ? 'remind_hour_before' then v := v || jsonb_build_object('remind_hour', a -> 'remind_hour_before'); end if;
  if a ? 'late_after_minutes' then v := v || jsonb_build_object('late_after_min', a -> 'late_after_minutes'); end if;
  if a ? 'teams_link' then v := v || jsonb_build_object('teams_link', btrim(a ->> 'teams_link')); end if;
  if a ? 'questions' then v := v || jsonb_build_object('questions', aix_ev_questions(a -> 'questions', coalesce(e.questions, '[]'))); end if;
  v_end := case when v ? 'ends_at' then (v ->> 'ends_at')::timestamptz else e.ends_at end;
  if v_end < v_start then raise exception 'The end is before the start.'; end if;
  if e.id is null then
    if coalesce(v ->> 'title', '') = '' then raise exception 'What is the event called? Give a title.'; end if;
    if not v ? 'starts_at' then raise exception 'When does it start? Give start, like 2027-03-31 18:00.'; end if;
    if not v ? 'invite' then raise exception 'Say who is invited: everyone, or some divisions, subsystems, positions or people.'; end if;
  end if;
  return v;
end;
$$;

create or replace function public.aix_events_find(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare me uuid := auth.uid(); v_past boolean := coalesce((a ->> 'past')::boolean, false); w text[] := ai_words(a ->> 'q'); v jsonb; v_cat uuid := aix_ev_category(a ->> 'category');
begin
  select jsonb_agg(x.r order by case when v_past then x.at end desc, x.at) into v from (
    select e.starts_at as at, ai_lean(jsonb_build_object('id', e.id, 'title', e.title, 'when', ai_when(e.starts_at), 'ends', ai_when(e.ends_at), 'place', e.location, 'category', c.name, 'host', aix_name(e.host_id), 'cancelled', e.cancelled_at is not null,
        'invited', exists (select 1 from ev_invitees i where i.event_id = e.id and i.user_id = me), 'my_answer', (select case r.answer when 'yes' then 'going' when 'no' then 'cant' else 'maybe' end from ev_rsvps r where r.event_id = e.id and r.user_id = me),
        'i_came', exists (select 1 from ev_attendance t where t.event_id = e.id and t.user_id = me), 'do_differently', ai_cut(e.lesson, 300))) || jsonb_build_object('of', count(*) over ()) as r
    from ev_events e left join ev_categories c on c.id = e.category_id
    where e.kind = 'event' and (w = '{}' or ai_has(concat_ws(' ', e.title, e.location, e.notes, e.lesson), w)) and (v_cat is null or e.category_id = v_cat)
      and (coalesce(e.ends_at, e.starts_at + interval '6 hours') < now()) = v_past and (a ->> 'from' is null or os_day(e.starts_at) >= (a ->> 'from')::date) and (a ->> 'to' is null or os_day(e.starts_at) <= (a ->> 'to')::date)
    order by case when v_past then e.starts_at end desc, e.starts_at limit 50) x;
  return ai_list('events', v, a) || jsonb_build_object('page', ai_url('events/'));
end;
$$;

create or replace function public.aix_events_open(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e ev_events; me uuid := auth.uid(); v_all boolean; v jsonb;
begin
  select * into e from ev_events where id = aix_ev_id('event', a ->> 'event');
  v_all := ev_runs(e.id) or ev_sees_all();
  v := ai_lean(jsonb_build_object('id', e.id, 'title', e.title, 'when', ai_when(e.starts_at), 'ends', ai_when(e.ends_at), 'place', e.location, 'category', (select name from ev_categories where id = e.category_id), 'notes', e.notes,
    'cancelled', case when e.cancelled_at is not null then coalesce(nullif(e.cancel_note, ''), 'Yes') end, 'host', aix_name(e.host_id), 'cohosts', (select jsonb_agg(aix_name(x)) from unnest(e.cohosts) x), 'invited', aix_ev_invited(e.invite, v_all),
    'teams_link', e.teams_link, 'asks_who_is_coming', e.ask_rsvp, 'walk_ins', e.allow_walkins, 'reminder_an_hour_before', e.remind_hour, 'late_after_minutes', e.late_after_min, 'sign_in_questions', aix_ev_asks(e.questions), 'check_in_open', e.checkin_open,
    'my_answer', (select jsonb_strip_nulls(jsonb_build_object('answer', case r.answer when 'yes' then 'going' when 'no' then 'cant' else 'maybe' end, 'reason', nullif(r.note, ''))) from ev_rsvps r where r.event_id = e.id and r.user_id = me),
    'i_am_excused', (select coalesce(nullif(i.excused_note, ''), 'Yes') from ev_invitees i where i.event_id = e.id and i.user_id = me and i.excused),
    'i_checked_in', (select ai_when(t.checked_in_at) || case when t.late then ', late' else '' end from ev_attendance t where t.event_id = e.id and t.user_id = me),
    'others_going', ai_going(e.id), 'do_differently_next_time', e.lesson, 'written_by', e.lesson_by_name,
    'comments', (select jsonb_agg(jsonb_build_object('id', c.id, 'by', c.author_name, 'at', ai_when(c.created_at), 'text', ai_cut(c.body, 1000)) order by c.created_at) from (select * from os_comments where kind = 'event' and ref_id = e.id and deleted_at is null order by created_at desc limit 20) c),
    'i_run_it', ev_runs(e.id), 'link', ai_url('events/#/events/e/' || e.id)));
  if v_all then v := v || jsonb_build_object('answers', (select jsonb_build_object('invited', count(*), 'going', count(*) filter (where r.answer = 'yes' and not i.excused), 'maybe', count(*) filter (where r.answer = 'maybe' and not i.excused), 'cant', count(*) filter (where r.answer = 'no' and not i.excused),
      'no_answer', count(*) filter (where r.answer is null and not i.excused), 'excused', count(*) filter (where i.excused)) from ev_invitees i left join ev_rsvps r on r.event_id = i.event_id and r.user_id = i.user_id where i.event_id = e.id), 'more', 'events_attendance has the names'); end if;
  if ev_runs(e.id) then v := v || jsonb_build_object('version', ai_version(aix_ev_form(e))); end if;
  return v;
end;
$$;

/** One person at one event, as orders/js/events/core.js standing() says it (tests/aiPeople.test.mjs compares the two). */
create or replace function public.aix_ev_standing(e ev_events, p_invited boolean, p_excused boolean, p_answer text, p_came boolean, p_late boolean)
returns text language sql stable set search_path = public, pg_temp
as $$
  select case when p_came then case when p_late then 'late' else 'came' end when not coalesce(p_invited, false) then '' when e.cancelled_at is not null then 'cancelled'
    when coalesce(p_excused, false) or p_answer = 'no' then 'excused' when e.starts_at <= now() and coalesce(e.ends_at, e.starts_at + interval '6 hours') < now() then 'missed' else 'invited' end;
$$;

create or replace function public.aix_events_attendance(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e ev_events; v jsonb; v_who text := a ->> 'show';
begin
  select * into e from ev_events where id = coalesce((select id from ev_events where id = aix_id(a ->> 'event') and kind = 'shift'), aix_ev_id('event', a ->> 'event'));
  if not (ev_runs(e.id) or ev_sees_all()) then raise exception 'Only the event''s hosts and people who may see attendance see everybody''s answers. events_open has this person''s own answer and who else is going.'; end if;
  select jsonb_agg(ai_lean(jsonb_build_object('person', aix_name(x.uid), 'answer', case x.answer when 'yes' then 'going' when 'no' then 'cant' else x.answer end, 'reason', nullif(x.note, ''), 'attendance', x.st,
      'checked_in', ai_when(x.checked_in_at), 'walk_in', x.walk_in, 'excused_because', nullif(x.excused_note, ''),
      'sign_in_answers', (select jsonb_object_agg(q ->> 'label', x.answers -> (q ->> 'id')) from jsonb_array_elements(e.questions) q where coalesce(x.answers ->> (q ->> 'id'), '') <> ''))) order by lower(aix_name(x.uid))) into v
  from (select coalesce(i.user_id, t.user_id) as uid, r.answer, r.note, t.checked_in_at, t.walk_in, t.answers, i.excused_note, i.excused, aix_ev_standing(e, i.user_id is not null, i.excused, r.answer, t.user_id is not null, t.late) as st
      from (select * from ev_invitees where event_id = e.id) i full join (select * from ev_attendance where event_id = e.id) t on t.user_id = i.user_id
      left join ev_rsvps r on r.event_id = e.id and r.user_id = coalesce(i.user_id, t.user_id)) x
  where v_who is null or case v_who when 'came' then x.st in ('came', 'late') when 'no_answer' then x.answer is null and x.st = 'invited' when 'going' then x.answer = 'yes' and not coalesce(x.excused, false) when 'maybe' then x.answer = 'maybe' and not coalesce(x.excused, false)
      when 'cant' then x.answer = 'no' when 'not_here' then x.checked_in_at is null and x.st <> 'excused' else x.st = v_who end;
  return jsonb_build_object('event', e.title, 'when', ai_when(e.starts_at)) || ai_list('people', v, a) || jsonb_build_object('link', ai_url('events/#/events/e/' || e.id));
end;
$$;

/** Attendance rates by person, event, division, subsystem or month: the sums of orders/js/events/stats.js (tests/aiPeople.test.mjs compares them). A person who may not see attendance gets their own. */
create or replace function public.aix_events_rates(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  v_all boolean := ev_sees_all(); v_by text := coalesce(a ->> 'by', 'person'); v jsonb; v_kinds text := coalesce(a ->> 'count', 'events'); v_cat uuid := aix_ev_category(a ->> 'category');
  v_who uuid := case when v_all then case when a ? 'person' then ai_person(a ->> 'person') end else auth.uid() end;
  v_div uuid := case when a ? 'division' then aix_div(a ->> 'division') end; v_sub uuid := case when a ? 'subsystem' then aix_sub(a ->> 'subsystem') end; v_from date := (a ->> 'from')::date; v_to date := (a ->> 'to')::date;
begin
  if not v_all then
    if a ? 'person' and ai_person(a ->> 'person') <> auth.uid() then raise exception 'This person may only see their own attendance.'; end if;
    v_by := 'person'; v_div := null; v_sub := null;
  end if;
  if a ? 'semester' then
    if a ->> 'semester' !~* '^(spring|summer|fall) \d{4}$' then raise exception 'A semester is like Fall 2026.'; end if;
    v_from := greatest(v_from, make_date(right(a ->> 'semester', 4)::int, case lower(split_part(a ->> 'semester', ' ', 1)) when 'spring' then 1 when 'summer' then 5 else 8 end, 1));
    v_to := least(v_to, make_date(right(a ->> 'semester', 4)::int, case lower(split_part(a ->> 'semester', ' ', 1)) when 'spring' then 4 when 'summer' then 7 else 12 end, case lower(split_part(a ->> 'semester', ' ', 1)) when 'spring' then 30 else 31 end));
  end if;
  with ev as (select e.*, to_char(os_day(e.starts_at), 'YYYY-MM') as month from ev_events e where e.cancelled_at is null and e.starts_at <= now() and (v_kinds = 'both' or e.kind = case v_kinds when 'shifts' then 'shift' else 'event' end)
      and (v_cat is null or e.category_id = v_cat) and (v_from is null or os_day(e.starts_at) >= v_from) and (v_to is null or os_day(e.starts_at) <= v_to)),
  who as (select p.id, aix_name(p.id) as name from profiles p where is_member(p.id) and (v_who is null or p.id = v_who)
      and (v_div is null or exists (select 1 from person_org o where o.user_id = p.id and o.division_id = v_div)) and (v_sub is null or exists (select 1 from person_org o where o.user_id = p.id and o.subsystem_id = v_sub))),
  rec as (select e.id as event_id, e.month, e.starts_at, coalesce(i.user_id, t.user_id) as uid, i.user_id is not null as invited, r.answer,
      aix_ev_standing((select x from ev_events x where x.id = e.id), i.user_id is not null, i.excused, r.answer, t.user_id is not null, t.late) as st
    from ev e cross join lateral (select user_id from ev_invitees where event_id = e.id union select user_id from ev_attendance where event_id = e.id) u
    left join ev_invitees i on i.event_id = e.id and i.user_id = u.user_id left join ev_attendance t on t.event_id = e.id and t.user_id = u.user_id left join ev_rsvps r on r.event_id = e.id and r.user_id = u.user_id),
  per as (select w.id, w.name, m.month, count(*) filter (where c.invited) as invited, count(*) filter (where c.st in ('came', 'late')) as came, count(*) filter (where c.invited and c.st in ('came', 'late')) as came_invited, count(*) filter (where c.st = 'late') as late,
      count(*) filter (where c.st in ('came', 'late') and not c.invited) as walk_ins, count(*) filter (where c.st = 'excused') as excused, count(*) filter (where c.st = 'missed') as missed, max(c.starts_at) filter (where c.st in ('came', 'late')) as last
    from who w cross join (select distinct case when v_by = 'month' then month end as month from ev) m left join rec c on c.uid = w.id and c.st <> 'invited' and (m.month is null or c.month = m.month) group by 1, 2, 3),
  rated as (select *, case when invited - excused > 0 then came_invited::float8 / (invited - excused) end as rate from per)
  select case v_by
    when 'person' then (select jsonb_agg(ai_lean(jsonb_build_object('person', name)) || jsonb_build_object('rate', floor(rate * 100 + 0.5), 'invited', invited, 'came', came, 'late', late, 'walk_ins', walk_ins, 'excused', excused, 'missed', missed, 'last_came', os_day(last)) order by rate nulls last, lower(name)) from rated)
    when 'event' then (select jsonb_agg(jsonb_build_object('event', x.title, 'id', x.id, 'when', ai_when(x.starts_at), 'invited', x.invited, 'going', x.yes, 'came', x.came, 'late', x.late, 'walk_ins', x.walk, 'excused', x.excused, 'missed', x.missed, 'rate', floor(x.ci::float8 / nullif(x.invited, 0) * 100 + 0.5)) order by x.starts_at desc)
      from (select e.id, e.title, e.starts_at, count(*) filter (where c.invited) as invited, count(*) filter (where c.invited and c.answer = 'yes') as yes, count(*) filter (where c.st in ('came', 'late')) as came, count(*) filter (where c.st = 'late') as late, count(*) filter (where c.st in ('came', 'late') and not c.invited) as walk,
          count(*) filter (where c.st = 'excused') as excused, count(*) filter (where c.st = 'missed') as missed, count(*) filter (where c.invited and c.st in ('came', 'late')) as ci from ev e left join rec c on c.event_id = e.id group by 1, 2, 3) x)
    else (select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('month', g.month)) || jsonb_build_object('group', g.name, 'people', g.people, 'rate', floor(g.avg * 100 + 0.5)) order by g.month, g.none, g.name)
      from (select r.month, case when o.id is null then case when v_by = 'subsystem' then 'Not in a subsystem' else 'Not in a division' end else o.name end as name, o.id is null as none, count(*) as people, avg(r.rate) as avg
        from rated r left join lateral (select distinct s.id, s.name from person_org po join org_subsystems s on s.id = po.subsystem_id where v_by = 'subsystem' and po.user_id = r.id union select distinct d.id, d.name from person_org po join org_divisions d on d.id = po.division_id where v_by <> 'subsystem' and po.user_id = r.id) o on true
        group by 1, 2, 3) g where v_by <> 'month' or (not g.none and g.avg is not null)) end into v;
  return ai_list('rates', v, a) || jsonb_build_object('how', case v_by when 'event' then 'rate: of the people invited, how many came, in percent' else 'rate: of the events they were invited to and not excused from (or said they can''t), how many they came to, in percent' end) || case when v_all then '{}' else '{"only": "This person''s own attendance"}'::jsonb end;
end;
$$;

create or replace function public.aix_ev_shift_state(p text)
returns text language sql immutable set search_path = public, pg_temp
as $$ select case p when 'proposed' then 'suggested' when 'requested' then 'waiting for approval' when 'pending' then 'has to confirm' when 'waitlisted' then 'on the waitlist' else p end $$;

create or replace function public.aix_events_shifts(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare me uuid := auth.uid(); v_sch uuid := case when a ? 'schedule' then aix_ev_id('schedule', a ->> 'schedule') end; v_clash jsonb := ev_my_conflicts(); s ev_schedules; v jsonb; v_more jsonb := '{}';
begin
  select jsonb_agg(x.r order by x.at, x.id) into v from (
    select e.starts_at as at, e.id, ai_lean(jsonb_build_object('id', e.id, 'shift', e.title, 'when', ai_when(e.starts_at), 'ends', ai_when(e.ends_at), 'place', e.location, 'notes', ai_cut(e.notes, 300), 'cancelled', e.cancelled_at is not null, 'teams_link', e.teams_link,
        'schedule_state', case when h.status <> 'published' then h.status end, 'sign_up', case when h.mode = 'self' and h.status = 'published' then case when now() < h.signup_opens_at then 'opens ' || ai_when(h.signup_opens_at) when now() > h.signup_closes_at then 'closed' else 'open' end end,
        'me', (select ai_lean(jsonb_build_object('role', r.name, 'state', aix_ev_shift_state(c.status))) from ev_commitments c join ev_shift_roles r on r.id = c.role_id where c.event_id = e.id and c.user_id = me and c.status in ('requested', 'pending', 'confirmed', 'waitlisted') limit 1),
        'offers', (select jsonb_agg(ai_lean(jsonb_build_object('from', aix_name(w.from_user), 'to', aix_name(w.to_user), 'role', r.name, 'note', nullif(w.note, '')))) from ev_swaps w join ev_commitments c on c.id = w.commitment_id join ev_shift_roles r on r.id = c.role_id where w.event_id = e.id and w.status = 'offered'),
        'clashes_with', (select jsonb_agg(z ->> 'title') from jsonb_array_elements(v_clash) q, jsonb_array_elements(q -> 'with') z where q ->> 'event_id' = e.id::text)))
      || jsonb_build_object('of', count(*) over (), 'roles', (select jsonb_agg(ai_lean(jsonb_build_object('role', r.name, 'needs', greatest(r.min_people - k.held, 0), 'at_least', r.min_people, 'most', r.max_people, 'only_for', case when r.eligible is not null then aix_ev_invited(r.eligible) end, 'waitlist', k.waiting, 'on_it', k.names)) order by r.sort)
        from ev_shift_roles r cross join lateral (select count(*) filter (where c.status in ('requested', 'pending', 'confirmed')) as held, count(*) filter (where c.status = 'waitlisted') as waiting,
          jsonb_agg(aix_name(c.user_id) || case when c.status = 'confirmed' then '' else ' (' || aix_ev_shift_state(c.status) || ')' end order by c.created_at) filter (where c.status in ('proposed', 'requested', 'pending', 'confirmed')) as names from ev_commitments c where c.role_id = r.id) k where r.event_id = e.id)) as r
    from ev_events e join ev_schedules h on h.id = e.schedule_id
    where e.kind = 'shift' and not h.is_template and (v_sch is null or h.id = v_sch) and (coalesce((a ->> 'past')::boolean, false) or e.ends_at > now()) and (a ->> 'from' is null or os_day(e.starts_at) >= (a ->> 'from')::date) and (a ->> 'to' is null or os_day(e.starts_at) <= (a ->> 'to')::date)
      and (not coalesce((a ->> 'mine')::boolean, false) or exists (select 1 from ev_commitments c where c.event_id = e.id and c.user_id = me and c.status in ('requested', 'pending', 'confirmed', 'waitlisted')))
      and (not coalesce((a ->> 'open_only')::boolean, false) or (e.cancelled_at is null and h.status = 'published' and exists (select 1 from ev_shift_roles r where r.event_id = e.id and (r.max_people is null or r.max_people > (select count(*) from ev_commitments c where c.role_id = r.id and c.status in ('requested', 'pending', 'confirmed'))))))
    order by e.starts_at, e.id limit 50) x;
  if v_sch is not null then
    select * into s from ev_schedules where id = v_sch;
    v_more := jsonb_build_object('schedule', ai_lean(jsonb_build_object('id', s.id, 'title', s.title, 'notes', ai_cut(s.notes, 1000), 'state', s.status, 'how', case s.mode when 'self' then 'people sign up' when 'assign' then 'the organizers give them out' when 'poll_assign' then 'people say when they can, the organizers give them out' else 'people say when they can, one.solar suggests' end,
      'place', s.location, 'organizers', (select jsonb_agg(aix_name(x)) from unnest(array_remove(s.host_id || s.cohosts, null)) x), 'asked', aix_ev_invited(s.invite, ev_runs_schedule(s.id)), 'sign_up_opens', ai_when(s.signup_opens_at), 'sign_up_closes', ai_when(s.signup_closes_at), 'sign_ups_need_approval', s.approve_signups, 'waitlist', s.waitlist, 'swaps', s.allow_swaps,
      'cancel_until_hours_before', nullif(s.cancel_cutoff_h, 0), 'each_at_least', s.per_member_min, 'each_at_most', s.per_member_max, 'link', ai_url('events/#/events/s/' || s.id), 'version', case when ev_runs_schedule(s.id) then ai_version(aix_ev_schedule_form(s)) end)));
  else
    v_more := jsonb_build_object('schedules', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'title', x.title, 'state', x.status)), '[]') from (select * from ev_schedules where not is_template and status <> 'closed' order by created_at desc limit 20) x));
  end if;
  return v_more || ai_list('shifts', v, a);
end;
$$;

create or replace function public.aix_events_shift_answer(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare e ev_events; me uuid := auth.uid(); v_do text := a ->> 'action'; c ev_commitments; w ev_swaps; r ev_shift_roles; v jsonb; v_n int; v_say text; v_to uuid;
begin
  select * into e from ev_events where id = aix_ev_id('shift', a ->> 'shift');
  select * into c from ev_commitments where event_id = e.id and user_id = me and status in ('requested', 'pending', 'confirmed', 'waitlisted') limit 1;
  if v_do = 'sign_up' then
    select count(*) into v_n from ev_shift_roles where event_id = e.id;
    select * into r from ev_shift_roles x where x.event_id = e.id and case when a ? 'role' then lower(btrim(x.name)) = lower(btrim(a ->> 'role')) else v_n = 1 end limit 1;
    if r.id is null then raise exception 'Say which role: %.', (select string_agg(name, ', ' order by sort) from ev_shift_roles where event_id = e.id); end if;
    v := ev_sign_up(r.id, coalesce(a ->> 'note', ''));
    v_say := case v -> 'commitment' ->> 'status' when 'requested' then 'Signed up, waiting for an organizer to approve it. They were told.' when 'waitlisted' then 'It is full, so they are on the waitlist.' else 'Signed up.' end
      || case when jsonb_array_length(v -> 'conflicts') > 0 then ' Careful, at the same time: ' || (select string_agg(z ->> 'title', ', ') from jsonb_array_elements(v -> 'conflicts') z) || '.' else '' end;
  elsif v_do in ('cancel', 'confirm', 'decline', 'offer') then
    if c.id is null then raise exception 'This person isn''t on that shift.'; end if;
    if v_do = 'cancel' then perform ev_cancel_commitment(c.id, coalesce(a ->> 'note', '')); v_say := 'They are off the shift.';
    elsif v_do = 'offer' then
      v_to := case when a ? 'person' then ai_person(a ->> 'person') end;
      perform ev_offer_swap(c.id, v_to, coalesce(a ->> 'note', '')); v_say := 'Offered to ' || coalesce(aix_name(v_to) || ', who was told', 'anyone on the schedule') || '. The shift stays theirs until somebody takes it.';
    else perform ev_answer_assignment(c.id, v_do = 'confirm', coalesce(a ->> 'note', '')); v_say := case v_do when 'confirm' then 'Confirmed.' else 'Said they can''t. The organizers were told.' end; end if;
  elsif v_do = 'withdraw_offer' then
    select * into w from ev_swaps where event_id = e.id and from_user = me and status = 'offered' limit 1;
    if w.id is null then raise exception 'This person has no open offer for that shift.'; end if;
    perform ev_withdraw_swap(w.id); v_say := 'The offer is taken back. The shift is still theirs.';
  else
    select count(*) into v_n from ev_swaps s where s.event_id = e.id and s.status = 'offered' and s.from_user <> me and (s.to_user = me or s.to_user is null) and (not a ? 'person' or s.from_user = ai_person(a ->> 'person'));
    if v_n > 1 then raise exception 'More than one person offers that shift. Say whose, in "person".'; end if;
    select * into w from ev_swaps s where s.event_id = e.id and s.status = 'offered' and s.from_user <> me and (s.to_user = me or s.to_user is null) and (not a ? 'person' or s.from_user = ai_person(a ->> 'person')) limit 1;
    if w.id is null then raise exception 'Nobody offers that shift to this person.'; end if;
    perform ev_answer_swap(w.id, v_do = 'take'); v_say := case v_do when 'take' then 'The shift is theirs now. ' else 'Said no. ' end || aix_name(w.from_user) || ' was told.';
  end if;
  return jsonb_build_object('done', v_say, 'shift', e.title || ', ' || ai_when(e.starts_at), 'link', ai_url('events/#/events/s/' || e.schedule_id));
end;
$$;

-- ---- "Find a time" ----

/** A saved answer in words: [{"day": "2027-01-12", "free": ["16:00-18:30"], "maybe": ["19:00-20:00"]}]. */
create or replace function public.aix_ev_marks(p ev_polls, p_marks jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select case when p.grid = 'shifts' then (select jsonb_agg(jsonb_build_object('shift', e.title, 'id', e.id, 'when', ai_when(e.starts_at), 'answer', case p_marks ->> e.id::text when '1' then 'free' when '2' then 'maybe' else 'no' end) order by e.starts_at) from ev_events e where p_marks ? e.id::text)
  else (select jsonb_agg(ai_lean(jsonb_build_object('day', d, 'free', f, 'maybe', m)) order by d) from (
    select d, jsonb_agg(span order by a) filter (where c = '1') as f, jsonb_agg(span order by a) filter (where c = '2') as m from (
      select d, c, min(i) as a, aix_clock(p.day_start + min(i) * p.slot_min) || '-' || aix_clock(p.day_start + (max(i) + 1) * p.slot_min) as span
      from (select d, i, substr(p_marks ->> d::text, i + 1, 1) as c, i - row_number() over (partition by d, substr(p_marks ->> d::text, i + 1, 1) order by i) as run from unnest(p.dates) d, generate_series(0, (p.day_end - p.day_start) / p.slot_min - 1) i) s
      where c in ('1', '2') group by d, c, run) z group by d) y) end;
$$;

/** The best times of a poll, ranked as orders/js/events/slots.js bestTimes() does (tests/aiPeople.test.mjs compares them): who must come first, then most free, most maybe, earliest. */
create or replace function public.aix_ev_best(p ev_polls, p_rows jsonb, p_required uuid[])
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare n int := (p.day_end - p.day_start) / p.slot_min; v_len int := greatest(1, ceil(p.length_min::numeric / p.slot_min)::int); w record; v_out jsonb := '[]';
begin
  for w in
    select d, s, count(*) filter (where a = 'yes') as yes, count(*) filter (where a = 'maybe') as maybe,
      coalesce(array_agg(uid) filter (where a = 'no' and uid = any (p_required)), '{}') || array(select r from unnest(p_required) r where not exists (select 1 from jsonb_array_elements(p_rows) x where x ->> 'user_id' = r::text)) as missing,
      jsonb_agg(uid) filter (where a = 'yes') as free, jsonb_agg(uid) filter (where a = 'maybe') as mayb
    from (select d, s, (r ->> 'user_id')::uuid as uid, case when substr(coalesce(r -> 'marks' ->> d::text, ''), s + 1, v_len) ~ ('^1{' || v_len || '}$') then 'yes' when substr(coalesce(r -> 'marks' ->> d::text, ''), s + 1, v_len) ~ ('^[12]{' || v_len || '}$') then 'maybe' else 'no' end as a
      from unnest(p.dates) d, generate_series(0, n - v_len) s, jsonb_array_elements(p_rows) r) z
    group by d, s order by cardinality(coalesce(array_agg(uid) filter (where a = 'no' and uid = any (p_required)), '{}')), 3 desc, 4 desc, d, s
  loop
    exit when jsonb_array_length(v_out) >= 5;
    continue when w.yes = 0 and w.maybe = 0;
    continue when exists (select 1 from jsonb_array_elements(v_out) x where x ->> 'date' = w.d::text and (x ->> 'start')::int < w.s + v_len and w.s < (x ->> 'start')::int + v_len);
    v_out := v_out || jsonb_build_object('date', w.d, 'start', w.s, 'startMin', p.day_start + w.s * p.slot_min, 'endMin', p.day_start + (w.s + v_len) * p.slot_min, 'yes', w.yes, 'maybe', w.maybe, 'missing', to_jsonb(w.missing), 'free', w.free, 'mayb', w.mayb);
  end loop;
  return v_out;
end;
$$;

create or replace function public.aix_events_polls(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare me uuid := auth.uid(); p ev_polls; r jsonb; v jsonb; v_names boolean; v_rows jsonb;
begin
  if not a ? 'poll' then
    select jsonb_agg(ai_lean(jsonb_build_object('id', x.id, 'title', x.title, 'by', aix_name(x.host_id), 'answer_by', ai_when(x.deadline), 'state', case when x.event_id is not null then 'decided' when x.closed_at is not null or x.deadline < now() then 'closed' else 'open' end,
        'i_answered', exists (select 1 from ev_availability v where v.poll_id = x.id and v.user_id = me), 'i_am_asked', exists (select 1 from ev_poll_invitees i where i.poll_id = x.id and i.user_id = me))) || jsonb_build_object('of', x.n) order by x.created_at desc) into v
    from (select *, count(*) over () as n from ev_polls where coalesce((a ->> 'closed')::boolean, false) or (closed_at is null and event_id is null and (deadline is null or deadline > now())) order by created_at desc limit 50) x;
    return ai_list('polls', v, a);
  end if;
  select * into p from ev_polls where id = aix_ev_id('poll', a ->> 'poll');
  r := ev_poll_results(p.id);
  v_names := (r ->> 'names')::boolean;
  v_rows := r -> 'rows';
  if p.grid = 'times' then
    select jsonb_agg(ai_lean(jsonb_build_object('day', x ->> 'date', 'from', aix_clock((x ->> 'startMin')::int), 'to', aix_clock((x ->> 'endMin')::int), 'free', x -> 'yes', 'maybe', x -> 'maybe',
      'who_is_free', case when v_names then (select jsonb_agg(aix_name(aix_id(u))) from aix_texts(x -> 'free') u) end, 'who_maybe', case when v_names then (select jsonb_agg(aix_name(aix_id(u))) from aix_texts(x -> 'mayb') u) end,
      'without_someone_who_must_come', case when v_names then (select jsonb_agg(aix_name(aix_id(u))) from aix_texts(x -> 'missing') u) end)) order by o) into v
    from jsonb_array_elements(aix_ev_best(p, v_rows, case when v_names then p.required else '{}' end)) with ordinality y(x, o);
  else
    select jsonb_agg(jsonb_build_object('shift', e.title, 'when', ai_when(e.starts_at), 'free', (select count(*) from jsonb_array_elements(v_rows) x where x -> 'marks' ->> e.id::text = '1'), 'maybe', (select count(*) from jsonb_array_elements(v_rows) x where x -> 'marks' ->> e.id::text = '2')) order by e.starts_at) into v
    from ev_events e where e.schedule_id = p.schedule_id and e.kind = 'shift';
  end if;
  return ai_lean(jsonb_build_object('id', p.id, 'title', p.title, 'notes', p.notes, 'by', aix_name(p.host_id), 'about', case p.grid when 'shifts' then 'which shifts people can do' end, 'days', case when p.grid = 'times' then to_jsonb(p.dates) end, 'from', case when p.grid = 'times' then aix_clock(p.day_start) end, 'to', case when p.grid = 'times' then aix_clock(p.day_end) end,
    'step_minutes', case when p.grid = 'times' then p.slot_min end, 'meeting_minutes', case when p.grid = 'times' then p.length_min end, 'maybe_allowed', p.allow_maybe, 'answer_by', ai_when(p.deadline), 'state', case when p.event_id is not null then 'decided' when p.closed_at is not null or p.deadline < now() then 'closed' else 'open' end,
    'asked', aix_ev_invited(p.invite, ev_runs_poll(p.id)), 'must_come', case when v_names then (select jsonb_agg(aix_name(x)) from unnest(p.required) x) end, 'my_answer', (select aix_ev_marks(p, v.marks) from ev_availability v where v.poll_id = p.id and v.user_id = me), 'i_answered', exists (select 1 from ev_availability v where v.poll_id = p.id and v.user_id = me),
    'link', ai_url('events/#/events/poll/' || p.id), 'version', case when ev_runs_poll(p.id) then ai_version(aix_ev_poll_form(p)) end, 'waiting_for', (select jsonb_agg(aix_name(aix_id(u))) from aix_texts(r -> 'waiting') u),
    'notes_from_people', case when v_names then (select jsonb_object_agg(aix_name((x ->> 'user_id')::uuid), x ->> 'note') from jsonb_array_elements(v_rows) x where coalesce(x ->> 'note', '') <> '') end))
    || jsonb_build_object('people_asked', r -> 'invited', 'people_answered', r -> 'answered', 'best_times', coalesce(v, '[]'));
end;
$$;

create or replace function public.aix_events_answer_poll(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare p ev_polls; v jsonb := '{}'; t jsonb; d date; s text; i int; n int; f int; u int; v_was jsonb; v_shift uuid; v_mark text;
begin
  select * into p from ev_polls where id = aix_ev_id('poll', a ->> 'poll');
  select jsonb_build_object('times', aix_ev_marks(p, marks), 'note', nullif(note, '')) into v_was from ev_availability where poll_id = p.id and user_id = auth.uid();
  n := (p.day_end - p.day_start) / p.slot_min;
  if p.grid = 'times' then select jsonb_object_agg(x, repeat('0', n)) into v from unnest(p.dates) x; end if;
  for t in select * from jsonb_array_elements(coalesce(a -> 'times', '[]')) loop
    v_mark := case when coalesce((t ->> 'maybe')::boolean, false) then '2' else '1' end;
    if v_mark = '2' and not p.allow_maybe then raise exception 'This poll doesn''t take "maybe": only free or not.'; end if;
    if p.grid = 'shifts' then
      if not t ? 'shift' then raise exception 'This poll asks about shifts: give "shift", its id from events_polls or events_shifts.'; end if;
      v_shift := aix_ev_id('shift', t ->> 'shift');
      v := v || jsonb_build_object(v_shift, v_mark);
      continue;
    end if;
    if not (t ? 'day' and t ? 'from' and t ? 'to') then raise exception 'Each time needs day, from and to.'; end if;
    d := (t ->> 'day')::date; f := aix_minutes(t ->> 'from'); u := aix_minutes(t ->> 'to');
    if not d = any (p.dates) then raise exception '% isn''t in this poll. It has: %.', d, (select string_agg(x::text, ', ' order by x) from unnest(p.dates) x); end if;
    if u <= f then raise exception 'On % the end is before the start.', d; end if;
    s := v ->> d::text;
    -- a step counts when all of it is inside what they said
    for i in 0 .. n - 1 loop
      if p.day_start + i * p.slot_min >= f and p.day_start + (i + 1) * p.slot_min <= u then s := overlay(s placing v_mark from i + 1 for 1); end if;
    end loop;
    v := v || jsonb_build_object(d, s);
  end loop;
  if p.grid = 'shifts' then
    select coalesce(jsonb_object_agg(e.id, coalesce(v ->> e.id::text, '0')), '{}') into v from ev_events e where e.schedule_id = p.schedule_id and e.kind = 'shift' and e.cancelled_at is null and e.starts_at > now();
  end if;
  perform ev_save_availability(p.id, v, coalesce(a ->> 'note', v_was ->> 'note', ''));
  return jsonb_strip_nulls(jsonb_build_object('done', 'Saved for "' || p.title || '". This is now their whole answer; it can be changed until the poll closes.', 'now', aix_ev_marks(p, v), 'was', v_was, 'link', ai_url('events/#/events/poll/' || p.id)));
end;
$$;

create or replace function public.aix_ev_poll_form(p ev_polls)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select jsonb_build_object('title', p.title, 'notes', p.notes, 'invite', p.invite - 'joined', 'dates', to_jsonb(p.dates), 'day_start', p.day_start, 'day_end', p.day_end, 'slot_min', p.slot_min, 'length_min', p.length_min, 'required', to_jsonb(p.required), 'cohosts', to_jsonb(p.cohosts), 'allow_maybe', p.allow_maybe, 'names_visible', p.names_visible, 'deadline', p.deadline) $$;

create or replace function public.aix_ev_poll_fields(a jsonb, p ev_polls)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := '{}'; n jsonb;
begin
  if a ? 'title' then v := v || jsonb_build_object('title', btrim(a ->> 'title')); end if;
  if a ? 'notes' then v := v || jsonb_build_object('notes', a ->> 'notes'); end if;
  if a ? 'ask' then v := v || jsonb_build_object('invite', coalesce(aix_ev_invite(a -> 'ask') - 'lists', '{}')); if v -> 'invite' = '{}' then raise exception 'Say who is asked: everyone, or some divisions, subsystems, positions or people.'; end if; end if;
  if a ? 'days' then
    v := v || jsonb_build_object('dates', (select jsonb_agg(d order by d) from (select distinct aix_day(d) as d from aix_texts(a -> 'days') d) x));
  end if;
  if a ? 'from' then v := v || jsonb_build_object('day_start', aix_minutes(a ->> 'from')); end if;
  if a ? 'to' then v := v || jsonb_build_object('day_end', aix_minutes(a ->> 'to')); end if;
  if a ? 'step_minutes' then v := v || jsonb_build_object('slot_min', a -> 'step_minutes'); end if;
  if a ? 'meeting_minutes' then v := v || jsonb_build_object('length_min', a -> 'meeting_minutes'); end if;
  if a ? 'must_come' then v := v || jsonb_build_object('required', (select coalesce(jsonb_agg(distinct ai_person(x)), '[]') from aix_texts(a -> 'must_come') x)); end if;
  if a ? 'cohosts' then v := v || jsonb_build_object('cohosts', (select coalesce(jsonb_agg(distinct ai_person(x)), '[]') from aix_texts(a -> 'cohosts') x)); end if;
  if a ? 'maybe_allowed' then v := v || jsonb_build_object('allow_maybe', a -> 'maybe_allowed'); end if;
  if a ? 'show_names' then v := v || jsonb_build_object('names_visible', a -> 'show_names'); end if;
  if a ? 'answer_by' then v := v || jsonb_build_object('deadline', ai_moment(a ->> 'answer_by')); end if;
  -- the rules the page says in words and the database only refuses
  n := case when p.id is null then '{"day_start": 960, "day_end": 1260, "slot_min": 30, "length_min": 60}' else aix_ev_poll_form(p) end || v;
  if coalesce(n ->> 'title', '') = '' then raise exception 'What is the poll about? Give a title.'; end if;
  if p.id is null and not v ? 'invite' then raise exception 'Say who is asked: everyone, or some divisions, subsystems, positions or people.'; end if;
  if coalesce(p.grid, 'times') = 'times' then
    if coalesce(jsonb_array_length(nullif(n -> 'dates', 'null')), 0) = 0 then raise exception 'Give at least one day.'; end if;
    if jsonb_array_length(n -> 'dates') > 31 then raise exception 'At most 31 days in one poll.'; end if;
    if (n ->> 'slot_min')::int not in (15, 30, 60) then raise exception 'Steps are 15, 30 or 60 minutes.'; end if;
    if (n ->> 'day_end')::int <= (n ->> 'day_start')::int then raise exception 'The hours end before they start.'; end if;
    if ((n ->> 'day_end')::int - (n ->> 'day_start')::int) % (n ->> 'slot_min')::int <> 0 then raise exception 'From % to % isn''t a whole number of %-minute steps.', aix_clock((n ->> 'day_start')::int), aix_clock((n ->> 'day_end')::int), n ->> 'slot_min'; end if;
    if (n ->> 'length_min')::int > (n ->> 'day_end')::int - (n ->> 'day_start')::int then raise exception 'The meeting is longer than the hours of a day.'; end if;
  end if;
  return v;
end;
$$;
create or replace function public.aix_events_save_poll(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare p ev_polls; v jsonb; r jsonb; v_was jsonb; v_say text := 'Saved. Nobody was emailed.';
begin
  if a ? 'poll' then
    select * into p from ev_polls where id = aix_ev_id('poll', a ->> 'poll');
    v := aix_ev_poll_fields(a, p);
    if v <> '{}' then
      v := ai_changed(aix_ev_poll_form(p), a ->> 'version', v, 'The poll ' || p.title); v_was := v -> 'was';
      if v -> 'save' -> 'dates' is distinct from to_jsonb(p.dates) and exists (select 1 from unnest(p.dates) d where not v -> 'save' -> 'dates' ? d::text) and exists (select 1 from ev_availability where poll_id = p.id) then v_say := v_say || ' What people had answered for the days taken off is gone.'; end if;
      perform ev_save_poll(p.id, (select jsonb_object_agg(k, v -> 'save' -> k) from jsonb_object_keys(v_was) k) || '{"notify": false}');
    end if;
    if a ? 'open' then perform ev_set_poll_open(p.id, (a ->> 'open')::boolean); v_say := v_say || case when (a ->> 'open')::boolean then ' It is open for answers.' else ' It is closed.' end; end if;
    return jsonb_strip_nulls(jsonb_build_object('done', v_say, 'was', v_was, 'link', ai_url('events/#/events/poll/' || p.id)));
  end if;
  r := ev_save_poll(null, aix_ev_poll_fields(a, null) || '{"notify": false}');
  return jsonb_build_object('done', 'Made the poll "' || (r ->> 'title') || '". It is in the Inbox of the people asked; nobody was emailed.', 'id', r ->> 'id', 'link', ai_url('events/#/events/poll/' || (r ->> 'id')));
end;
$$;

/** The poll as it would be, with emails to the people newly asked. */
create or replace function public.aix_events_email_poll(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare p ev_polls;
begin
  if a ? 'poll' then select * into p from ev_polls where id = aix_ev_id('poll', a ->> 'poll'); end if;
  perform ev_save_poll(p.id, aix_ev_poll_fields(a - 'note', p) || '{"notify": true}');
  return '{}';
end;
$$;
create or replace function public.aix_events_email_poll_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare p ev_polls; v jsonb; n jsonb; v_who jsonb;
begin
  if a ? 'poll' then select * into p from ev_polls where id = aix_ev_id('poll', a ->> 'poll'); end if;
  v := aix_ev_poll_fields(a - 'note', p);
  n := case when p.id is null then '{"day_start": 960, "day_end": 1260, "length_min": 60}' else aix_ev_poll_form(p) end || v;
  v_who := ai_invite_names(n -> 'invite', array(select user_id from ev_poll_invitees where poll_id = p.id));
  if v_who = '[]' then raise exception 'Nobody new is asked by this, so nobody would be emailed. Use events_save_poll.'; end if;
  return jsonb_build_object('title', case when p.id is null then 'Make this poll and email the people asked?' else 'Save this poll and email the people newly asked?' end, 'yes', 'Save and email them', 'name', n ->> 'title', 'link', case when p.id is not null then 'events/#/events/poll/' || p.id end,
    'rows', aix_rows('Days', (select string_agg(d, ', ') from aix_texts(n -> 'dates') d), 'Hours', aix_clock((n ->> 'day_start')::int) || ' to ' || aix_clock((n ->> 'day_end')::int), 'Meeting', (n ->> 'length_min') || ' minutes', 'Asked', aix_ev_invited(n -> 'invite'), 'Answer by', ai_when((n ->> 'deadline')::timestamptz), 'Notes', n ->> 'notes'),
    'items', v_who, 'warning', aix_told('An email goes to ' || jsonb_array_length(v_who) || ' ' || case jsonb_array_length(v_who) when 1 then 'person' else 'people' end || ': the names below.'), 'print', to_jsonb(p)) || case when p.id is not null then jsonb_build_object('record', jsonb_build_object('table', 'ev_polls', 'id', p.id)) else '{}' end;
end;
$$;

-- ---- Making and changing events ----

create or replace function public.aix_events_save(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare e ev_events; v jsonb; r jsonb; v_was jsonb; v_tell text := '';
begin
  if a ? 'event' then
    select * into e from ev_events where id = aix_ev_id('event', a ->> 'event');
    v := ai_changed(aix_ev_form(e), a ->> 'version', aix_ev_fields(a, e), 'The event ' || e.title); v_was := v -> 'was';
    r := ev_save_event(e.id, (select jsonb_object_agg(k, v -> 'save' -> k) from jsonb_object_keys(v_was) k) || '{"notify": false}');
    if v_was ?| array['starts_at', 'ends_at', 'location'] and e.starts_at > now() then v_tell := ' Nobody was told that it moved: events_save_and_tell does that next time, a comment tells people too.'; end if;
    return jsonb_build_object('done', 'Saved "' || (r ->> 'title') || '".' || v_tell, 'was', aix_ev_says(v_was), 'link', ai_url('events/#/events/e/' || e.id));
  end if;
  r := ev_save_event(null, aix_ev_fields(a, null) || '{"notify": false}');
  return jsonb_build_object('done', 'Made the event "' || (r ->> 'title') || '", ' || ai_when((r ->> 'starts_at')::timestamptz) || '. The people invited see it in Events; nobody was emailed.', 'id', r ->> 'id', 'link', ai_url('events/#/events/e/' || (r ->> 'id')));
end;
$$;

create or replace function public.aix_events_save_and_tell(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare e ev_events;
begin
  if a ? 'event' then select * into e from ev_events where id = aix_ev_id('event', a ->> 'event'); end if;
  perform ev_save_event(e.id, aix_ev_fields(a - 'note', e) || jsonb_build_object('notify', true) || case when e.id is not null then '{"tell_moved": true}' else '{}'::jsonb end);
  return '{}';
end;
$$;
create or replace function public.aix_events_save_and_tell_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e ev_events; v jsonb; n jsonb; v_new jsonb; v_moved boolean; v_still jsonb := '[]'; v_items jsonb;
begin
  if a ? 'event' then select * into e from ev_events where id = aix_ev_id('event', a ->> 'event'); end if;
  v := aix_ev_fields(a - 'note', e);
  n := case when e.id is null then v else aix_ev_form(e) || v end;
  v_new := ai_invite_names(n -> 'invite', array(select user_id from ev_invitees where event_id = e.id));
  v_moved := e.id is not null and (n ->> 'starts_at' is distinct from to_jsonb(e.starts_at) #>> '{}' or n ->> 'ends_at' is distinct from to_jsonb(e.ends_at) #>> '{}' or n ->> 'location' is distinct from e.location);
  if v_moved then select coalesce(jsonb_agg(aix_name(i.user_id) || ' (it moved)' order by aix_name(i.user_id)), '[]') into v_still from ev_invitees i where i.event_id = e.id and i.user_id <> auth.uid() and not i.excused
    and not exists (select 1 from ev_rsvps r where r.event_id = e.id and r.user_id = i.user_id and r.answer = 'no'); end if;
  v_items := v_new || v_still;
  if v_items = '[]' then raise exception 'Nobody new is invited and nothing moved, so nobody would be told. Use events_save.'; end if;
  return jsonb_strip_nulls(jsonb_build_object('title', case when e.id is null then 'Make this event and email the people invited?' else 'Change this event and tell people?' end, 'yes', 'Save and tell them', 'name', n ->> 'title', 'link', case when e.id is not null then 'events/#/events/e/' || e.id end,
    'rows', case when e.id is null then aix_says_rows(aix_ev_says(v)) else aix_says_rows(aix_ev_says(v) , aix_ev_says(aix_ev_form(e))) end, 'items', v_items,
    'warning', aix_told('A message goes to ' || jsonb_array_length(v_items) || ' ' || case jsonb_array_length(v_items) when 1 then 'person' else 'people' end || ': the names below.'), 'print', case when e.id is not null then ai_version(aix_ev_form(e)) end,
    'record', case when e.id is not null then jsonb_build_object('table', 'ev_events', 'id', e.id) end));
end;
$$;

create or replace function public.aix_events_cancel(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ev_save_event(aix_ev_id('event', a ->> 'event'), jsonb_build_object('cancelled', not coalesce((a ->> 'bring_back')::boolean, false), 'cancel_note', case when coalesce((a ->> 'bring_back')::boolean, false) then '' else coalesce(a ->> 'reason', '') end)); return '{}'; end; $$;
create or replace function public.aix_events_cancel_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e ev_events; v_back boolean := coalesce((a ->> 'bring_back')::boolean, false);
begin
  select * into e from ev_events where id = aix_ev_id('event', a ->> 'event');
  if (e.cancelled_at is not null) <> v_back then raise exception '"%" is %.', e.title, case when v_back then 'not cancelled' else 'already cancelled' end; end if;
  return jsonb_build_object('title', case when v_back then 'Bring this event back?' else 'Cancel this event?' end, 'yes', case when v_back then 'Bring it back' else 'Cancel the event' end, 'name', e.title, 'link', 'events/#/events/e/' || e.id, 'before', case when v_back then 'Cancelled' else 'On' end, 'after', case when v_back then 'On again' else 'Cancelled' end,
    'rows', aix_rows('When', ai_when(e.starts_at), 'Place', e.location, 'Invited', (select count(*)::text from ev_invitees where event_id = e.id), 'Reason people see', case when not v_back then a ->> 'reason' end),
    'warning', case when coalesce(e.ends_at, e.starts_at + interval '6 hours') > now() then aix_told('Everyone invited is told.') end, 'record', jsonb_build_object('table', 'ev_events', 'id', e.id), 'print', ai_version(aix_ev_form(e)), 'fields', a || jsonb_build_object('event', e.id));
end;
$$;

create or replace function public.aix_events_remind(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ev_ask_again(aix_ev_id('event', a ->> 'event')); return '{}'; end; $$;
create or replace function public.aix_events_remind_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e ev_events; v jsonb;
begin
  select * into e from ev_events where id = aix_ev_id('event', a ->> 'event');
  if not ev_runs(e.id) then raise exception 'Only the event''s host, its co-hosts or an Admin can do that.'; end if;
  select coalesce(jsonb_agg(aix_name(i.user_id) order by aix_name(i.user_id)), '[]') into v from ev_invitees i where i.event_id = e.id and not i.excused and i.user_id <> auth.uid() and is_member(i.user_id) and not exists (select 1 from ev_rsvps r where r.event_id = e.id and r.user_id = i.user_id);
  return jsonb_build_object('title', 'Remind the people who haven''t answered?', 'yes', 'Remind them', 'name', e.title, 'link', 'events/#/events/e/' || e.id, 'rows', aix_rows('When', ai_when(e.starts_at), 'No answer yet', jsonb_array_length(v) || ' people'), 'items', v,
    'warning', aix_told('They are asked in their Inbox and by email. Once a day at most.'), 'record', jsonb_build_object('table', 'ev_events', 'id', e.id), 'fields', a || jsonb_build_object('event', e.id));
end;
$$;

/** The same event every week up to a day, as orders/js/events/slots.js weeklyTimes() makes it (compared in tests/aiPeople.test.mjs). */
create or replace function public.aix_ev_weekly(p_start timestamptz, p_end timestamptz, p_until date, p_skip jsonb default '[]')
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('day', os_day(s), 'starts_at', s, 'ends_at', n) order by s), '[]') from (
    select ai_moment(to_char((p_start at time zone 'America/New_York') + make_interval(days => 7 * i), 'YYYY-MM-DD HH24:MI')) as s, ai_moment(to_char((p_end at time zone 'America/New_York') + make_interval(days => 7 * i), 'YYYY-MM-DD HH24:MI')) as n
    from generate_series(0, 25) i) x where os_day(s) <= p_until and not p_skip ? os_day(s)::text;
$$;
create or replace function public.aix_events_repeat(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v jsonb := aix_ev_fields(a - array['note', 'until', 'skip', 'email'], null);
begin
  perform ev_save_repeat(v || jsonb_build_object('notify', coalesce((a ->> 'email')::boolean, false)), (select jsonb_agg(x - 'day') from jsonb_array_elements(aix_ev_weekly((v ->> 'starts_at')::timestamptz, (v ->> 'ends_at')::timestamptz, (a ->> 'until')::date, coalesce(a -> 'skip', '[]'))) x));
  return '{}';
end;
$$;
create or replace function public.aix_events_repeat_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := aix_ev_fields(a - array['note', 'until', 'skip', 'email'], null); t jsonb; v_mail boolean := coalesce((a ->> 'email')::boolean, false);
begin
  t := aix_ev_weekly((v ->> 'starts_at')::timestamptz, (v ->> 'ends_at')::timestamptz, (a ->> 'until')::date, coalesce(a -> 'skip', '[]'));
  if t = '[]' then raise exception 'There is no date left in that.'; end if;
  return jsonb_build_object('title', 'Make this event every week?', 'yes', 'Make ' || jsonb_array_length(t) || case jsonb_array_length(t) when 1 then ' event' else ' events' end, 'name', v ->> 'title', 'rows', aix_says_rows(aix_ev_says(v)),
    'items', (select jsonb_agg(ai_when((x ->> 'starts_at')::timestamptz) order by x ->> 'starts_at') from jsonb_array_elements(t) x), 'warning', case when v_mail then aix_told('One email goes to the ' || jsonb_array_length(ai_invite_names(v -> 'invite')) || ' people invited.') when jsonb_array_length(t) = 26 then 'At most 26 at once: later weeks are made separately.' end);
end;
$$;

create or replace function public.aix_events_delete(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := aix_ev_id(a ->> 'kind', a ->> 'id');
begin
  case a ->> 'kind' when 'event' then perform ev_delete_event(v_id); when 'poll' then perform ev_delete_poll(v_id); when 'shift' then perform ev_delete_shift(v_id); else perform ev_delete_schedule(v_id); end case;
  return '{}';
end;
$$;
create or replace function public.aix_events_delete_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare k text := a ->> 'kind'; v_id uuid := aix_ev_id(k, a ->> 'id'); e ev_events; p ev_polls; s ev_schedules; v jsonb;
begin
  if k in ('event', 'shift') then
    select * into e from ev_events where id = v_id;
    v := jsonb_build_object('name', e.title, 'link', case k when 'event' then 'events/#/events/e/' || e.id else 'events/#/events/s/' || e.schedule_id end, 'rows', aix_rows('When', ai_when(e.starts_at), 'Invited', (select count(*)::text from ev_invitees where event_id = e.id), 'Answered', (select count(*)::text from ev_rsvps where event_id = e.id), 'Came', (select count(*)::text from ev_attendance where event_id = e.id)),
      'record', jsonb_build_object('table', 'ev_events', 'id', e.id), 'warning', case k when 'event' then 'Its answers and attendance go too. It can be put back from Recently deleted for a while. Nobody is told: cancelling tells people.' else 'This can''t be undone.' end);
  elsif k = 'poll' then
    select * into p from ev_polls where id = v_id;
    v := jsonb_build_object('name', p.title, 'link', 'events/#/events/poll/' || p.id, 'rows', aix_rows('Answers', (select count(*)::text from ev_availability where poll_id = p.id)), 'record', jsonb_build_object('table', 'ev_polls', 'id', p.id), 'warning', 'Everybody''s answers go too. This can''t be undone.', 'twice', true);
  else
    select * into s from ev_schedules where id = v_id;
    v := jsonb_build_object('name', s.title, 'link', 'events/#/events/s/' || s.id, 'rows', aix_rows('Shifts', (select count(*)::text from ev_events where schedule_id = s.id), 'People on them', (select count(*)::text from ev_commitments where schedule_id = s.id and status in ('requested', 'pending', 'confirmed', 'waitlisted'))),
      'record', jsonb_build_object('table', 'ev_schedules', 'id', s.id), 'warning', 'Its shifts and everybody''s sign-ups go too, and nobody is told. This can''t be undone.', 'twice', true);
  end if;
  return v || jsonb_build_object('title', 'Delete this ' || case k when 'schedule' then 'shift schedule' else k end || '?', 'yes', 'Delete it', 'fields', a || jsonb_build_object('id', v_id));
end;
$$;

create or replace function public.aix_events_link(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare k text := coalesce(a ->> 'kind', 'event'); v_id uuid := aix_ev_id(k, a ->> 'id'); v_do text := coalesce(a ->> 'action', 'on'); v jsonb;
begin
  if v_do <> 'new' then
    execute format('select invite - ''joined'' from %I where id = $1', case k when 'event' then 'ev_events' when 'poll' then 'ev_polls' else 'ev_schedules' end) into v using v_id;
    v := case v_do when 'on' then v || '{"link": true}' else v - 'link' end;
    case k when 'event' then perform ev_save_event(v_id, jsonb_build_object('invite', v)); when 'poll' then perform ev_save_poll(v_id, jsonb_build_object('invite', v)); else perform ev_save_schedule(v_id, jsonb_build_object('invite', v)); end case;
  end if;
  if v_do <> 'off' then perform ev_invite_link(k, v_id, v_do = 'new'); end if;
  return '{}';
end;
$$;
create or replace function public.aix_events_link_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare k text := coalesce(a ->> 'kind', 'event'); v_id uuid := aix_ev_id(k, a ->> 'id'); v_do text := coalesce(a ->> 'action', 'on'); t text; v jsonb;
begin
  execute format('select title, invite from %I where id = $1', case k when 'event' then 'ev_events' when 'poll' then 'ev_polls' else 'ev_schedules' end) into t, v using v_id;
  if v_do = 'off' and v = '{"link": true}' then raise exception 'Only people with the link are invited, so without it nobody would be. Invite somebody first.'; end if;
  return jsonb_build_object('title', case v_do when 'on' then 'Let anyone on the team with the link in?' when 'off' then 'Turn the invite link off?' else 'Make a new invite link?' end, 'yes', case v_do when 'on' then 'Turn the link on' when 'off' then 'Turn it off' else 'Make a new one' end, 'name', t,
    'link', 'events/#/events/' || case k when 'event' then 'e/' when 'poll' then 'poll/' else 's/' end || v_id, 'before', aix_ev_invited(v), 'after', case v_do when 'on' then aix_ev_invited(v || '{"link": true}') when 'off' then aix_ev_invited(v - 'link') end,
    'warning', case v_do when 'on' then 'Whoever on the team gets the link can add themselves. The link is on its page, to copy and share.' when 'new' then 'The link people have now stops working.' end, 'record', jsonb_build_object('table', case k when 'event' then 'ev_events' when 'poll' then 'ev_polls' else 'ev_schedules' end, 'id', v_id), 'fields', a || jsonb_build_object('id', v_id));
end;
$$;
create or replace function public.aix_events_join(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v jsonb := ev_join_link(regexp_replace(btrim(a ->> 'link'), '^.*[/=]', ''));
begin
  return jsonb_build_object('done', case when (v ->> 'joined')::boolean then 'Joined "' else 'They were already invited to "' end || (v ->> 'title') || '".', 'kind', v ->> 'kind', 'id', v ->> 'id');
end;
$$;

-- ---- At the event ----

create or replace function public.aix_events_check_in(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := coalesce((select id from ev_events where id = aix_id(a ->> 'event') and kind = 'shift'), aix_ev_id('event', a ->> 'event')); e ev_events; x text; u uuid; v_do text := a ->> 'action'; v_done text[] := '{}'; v_not text[] := '{}';
begin
  select * into e from ev_events where id = v_id;
  if v_do in ('open', 'close') then
    if v_do = 'open' and e.starts_at > now() + interval '2 hours' and not coalesce((a ->> 'early')::boolean, false) then raise exception '"%" starts %, more than two hours from now. Ask whether to open check-in already, and send early: true if so.', e.title, ai_when(e.starts_at); end if;
    perform ev_set_checkin(e.id, v_do = 'open');
    return jsonb_build_object('done', case v_do when 'open' then 'Check-in is open. The code is on the event''s page, for the screen in the room.' else 'Check-in is closed.' end, 'link', ai_url('events/#/events/e/' || e.id));
  end if;
  if not exists (select 1 from aix_texts(a -> 'people')) then raise exception 'Say who, in "people".'; end if;
  for x in select * from aix_texts(a -> 'people') loop
    u := ai_person(x);
    begin
      case v_do when 'came' then perform ev_host_check_in(e.id, u); when 'came_late' then perform ev_host_check_in(e.id, u, true); when 'undo' then perform ev_remove_attendance(e.id, u); when 'late' then perform ev_set_late(e.id, u, true); when 'on_time' then perform ev_set_late(e.id, u, false);
        when 'excuse' then perform ev_set_excused(e.id, u, true, coalesce(a ->> 'note', '')); else perform ev_set_excused(e.id, u, false); end case;
      v_done := v_done || aix_name(u);
    exception when sqlstate 'OS409' or sqlstate 'P0002' then v_not := v_not || (aix_name(u) || ': ' || sqlerrm);
    end;
  end loop;
  if v_done = '{}' then raise exception 'Nothing was changed. %', array_to_string(v_not, ' '); end if;
  return jsonb_strip_nulls(jsonb_build_object('done', case v_do when 'came' then 'Checked in: ' when 'came_late' then 'Checked in as late: ' when 'undo' then 'Check-in taken back: ' when 'late' then 'Marked as late: ' when 'on_time' then 'Marked as on time: ' when 'excuse' then 'Excused: ' else 'Not excused any more: ' end || array_to_string(v_done, ', ') || '.',
    'not_changed', to_jsonb(nullif(v_not, '{}')), 'event', e.title, 'link', ai_url('events/#/events/e/' || e.id)));
end;
$$;

create or replace function public.aix_ev_not_there(p_event uuid)
returns uuid[] language sql stable set search_path = public, pg_temp
as $$ select coalesce(array_agg(i.user_id order by i.user_id), '{}') from ev_invitees i where i.event_id = p_event and not i.excused and not exists (select 1 from ev_attendance t where t.event_id = i.event_id and t.user_id = i.user_id) $$;
create or replace function public.aix_events_excuse_rest(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ declare v_id uuid := aix_ev_id('event', a ->> 'event'); begin perform ev_set_excused_many(v_id, aix_ev_not_there(v_id), true, coalesce(a ->> 'reason', '')); return '{}'; end; $$;
create or replace function public.aix_events_excuse_rest_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e ev_events; v uuid[];
begin
  select * into e from ev_events where id = aix_ev_id('event', a ->> 'event'); v := aix_ev_not_there(e.id);
  if not (ev_runs(e.id) or ev_sees_all()) then raise exception 'Only the event''s hosts or people who can see attendance can excuse someone.'; end if;
  if v = '{}' then raise exception 'Nobody is left to excuse.'; end if;
  return jsonb_build_object('title', 'Excuse everyone who wasn''t there?', 'yes', 'Excuse ' || cardinality(v), 'name', e.title, 'link', 'events/#/events/e/' || e.id, 'rows', aix_rows('When', ai_when(e.starts_at), 'Because', a ->> 'reason'), 'items', (select jsonb_agg(aix_name(u) order by aix_name(u)) from unnest(v) u),
    'warning', 'It then doesn''t count against their attendance.', 'record', jsonb_build_object('table', 'ev_events', 'id', e.id), 'fields', a || jsonb_build_object('event', e.id));
end;
$$;

create or replace function public.aix_events_next_time(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare e ev_events; r jsonb;
begin
  select * into e from ev_events where id = aix_ev_id('event', a ->> 'event');
  if coalesce(e.lesson, '') <> '' and not a ? 'was' then raise exception 'Something is written there already: "%". Send it back in "was" with the whole new text, so nobody''s words are lost.', ai_cut(e.lesson, 2000); end if;
  r := ev_save_lesson(e.id, a ->> 'text', a ->> 'was');
  return jsonb_strip_nulls(jsonb_build_object('done', 'Saved for the next time.', 'was', e.lesson, 'link', ai_url('events/#/events/e/' || e.id)));
end;
$$;

create or replace function public.aix_events_log(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare k text := coalesce(a ->> 'kind', 'event'); v_id uuid := aix_ev_id(k, a ->> 'id'); v jsonb;
begin
  select jsonb_agg(ai_lean(jsonb_build_object('at', ai_when(l.at), 'who', l.actor_name, 'did', replace(l.action, '_', ' '), 'person', aix_name(l.user_id), 'note', l.details ->> 'note', 'about', case when l.event_id is distinct from v_id then l.details ->> 'title' end)) || jsonb_build_object('of', l.n) order by l.at desc, l.id desc) into v
  from (select *, count(*) over () as n from ev_log where case k when 'poll' then poll_id when 'schedule' then schedule_id else event_id end = v_id order by at desc, id desc limit 50) l;
  if v is null then raise exception 'There is no log this person may see. The hosts and people who may see attendance see it.'; end if;
  return ai_list('log', v, a);
end;
$$;

-- ---- Shift schedules ----

create or replace function public.aix_ev_schedule_form(s ev_schedules)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select jsonb_build_object('title', s.title, 'notes', s.notes, 'category_id', s.category_id, 'location', s.location, 'cohosts', to_jsonb(s.cohosts), 'invite', s.invite - 'joined', 'mode', s.mode, 'approve_signups', s.approve_signups, 'confirm_assignments', s.confirm_assignments, 'waitlist', s.waitlist, 'allow_swaps', s.allow_swaps,
  'no_double_booking', s.no_double_booking, 'signup_opens_at', s.signup_opens_at, 'signup_closes_at', s.signup_closes_at, 'cancel_cutoff_h', s.cancel_cutoff_h, 'per_member_min', s.per_member_min, 'per_member_max', s.per_member_max, 'late_after_min', s.late_after_min, 'event_id', s.event_id) $$;
create or replace function public.aix_events_save_schedule(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare s ev_schedules; v jsonb := '{}'; r jsonb; v_was jsonb;
begin
  if a ? 'schedule' then select * into s from ev_schedules where id = aix_ev_id('schedule', a ->> 'schedule'); end if;
  if a ? 'title' then v := v || jsonb_build_object('title', btrim(a ->> 'title')); end if;
  if a ? 'notes' then v := v || jsonb_build_object('notes', a ->> 'notes'); end if;
  if a ? 'place' then v := v || jsonb_build_object('location', btrim(a ->> 'place')); end if;
  if a ? 'category' then v := v || jsonb_build_object('category_id', aix_ev_category(a ->> 'category')); end if;
  if a ? 'for_event' then v := v || jsonb_build_object('event_id', case when a ->> 'for_event' <> '' then aix_ev_id('event', a ->> 'for_event') end); end if;
  if a ? 'ask' then v := v || jsonb_build_object('invite', coalesce(aix_ev_invite(a -> 'ask') - 'lists', '{}')); end if;
  if a ? 'cohosts' then v := v || jsonb_build_object('cohosts', (select coalesce(jsonb_agg(distinct ai_person(x)), '[]') from aix_texts(a -> 'cohosts') x)); end if;
  if a ? 'how' then v := v || jsonb_build_object('mode', case a ->> 'how' when 'sign_up' then 'self' when 'give_out' then 'assign' when 'ask_then_give_out' then 'poll_assign' else 'poll_suggest' end); end if;
  if a ? 'approve_sign_ups' then v := v || jsonb_build_object('approve_signups', a -> 'approve_sign_ups'); end if;
  if a ? 'people_confirm' then v := v || jsonb_build_object('confirm_assignments', a -> 'people_confirm'); end if;
  if a ? 'waitlist' then v := v || jsonb_build_object('waitlist', a -> 'waitlist'); end if;
  if a ? 'swaps' then v := v || jsonb_build_object('allow_swaps', a -> 'swaps'); end if;
  if a ? 'no_double_booking' then v := v || jsonb_build_object('no_double_booking', a -> 'no_double_booking'); end if;
  if a ? 'sign_up_opens' then v := v || jsonb_build_object('signup_opens_at', ai_moment(a ->> 'sign_up_opens')); end if;
  if a ? 'sign_up_closes' then v := v || jsonb_build_object('signup_closes_at', ai_moment(a ->> 'sign_up_closes')); end if;
  if a ? 'cancel_until_hours_before' then v := v || jsonb_build_object('cancel_cutoff_h', a -> 'cancel_until_hours_before'); end if;
  if a ? 'each_at_least' then v := v || jsonb_build_object('per_member_min', nullif(a -> 'each_at_least', '0')); end if;
  if a ? 'each_at_most' then v := v || jsonb_build_object('per_member_max', nullif(a -> 'each_at_most', '0')); end if;
  if s.id is null then
    if coalesce(v ->> 'title', '') = '' then raise exception 'What are the shifts for? Give a title.'; end if;
    if coalesce(v -> 'invite', '{}') = '{}' then raise exception 'Say who is asked: everyone, or some divisions, subsystems, positions or people.'; end if;
    r := ev_save_schedule(null, v);
    return jsonb_build_object('done', 'Made the shift schedule "' || (r ->> 'title') || '" as a draft: only its organizers see it. Add shifts with events_save_shift.', 'id', r ->> 'id', 'link', ai_url('events/#/events/s/' || (r ->> 'id')));
  end if;
  v := ai_changed(aix_ev_schedule_form(s), a ->> 'version', v, 'The schedule ' || s.title); v_was := v -> 'was';
  r := ev_save_schedule(s.id, (select jsonb_object_agg(k, v -> 'save' -> k) from jsonb_object_keys(v_was) k) || '{"notify": false}');
  return jsonb_build_object('done', 'Saved "' || (r ->> 'title') || '". Nobody was emailed.', 'was', aix_ev_says(v_was) || (v_was - array['title', 'notes', 'category_id', 'location', 'cohosts', 'invite']), 'link', ai_url('events/#/events/s/' || s.id));
end;
$$;

create or replace function public.aix_ev_roles(p jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select jsonb_agg(jsonb_build_object('name', coalesce(nullif(btrim(r ->> 'role'), ''), 'Anyone'), 'min', coalesce(r -> 'at_least', '1'), 'max', r -> 'most', 'eligible', aix_ev_invite(r -> 'only_for')) order by n) from jsonb_array_elements(p) with ordinality y(r, n) $$;
/** What a shift would save. */
create or replace function public.aix_ev_shift_fields(a jsonb, e ev_events)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := '{}'; v_start timestamptz := coalesce(ai_moment(a ->> 'start'), e.starts_at); v_end timestamptz := coalesce(ai_moment(a ->> 'end'), case when a ? 'start' then ai_moment(a ->> 'start') + (e.ends_at - e.starts_at) else e.ends_at end);
begin
  if v_start is null or v_end is null then raise exception 'A shift needs a start and an end, like 2027-03-31 18:00.'; end if;
  if v_end <= v_start then raise exception 'A shift needs an end after its start.'; end if;
  if v_start is distinct from e.starts_at or v_end is distinct from e.ends_at then v := jsonb_build_object('starts_at', v_start, 'ends_at', v_end); end if;
  if a ? 'label' then v := v || jsonb_build_object('label', btrim(a ->> 'label')); end if;
  if a ? 'place' then v := v || jsonb_build_object('location', btrim(a ->> 'place')); end if;
  if a ? 'notes' then v := v || jsonb_build_object('notes', a ->> 'notes'); end if;
  if a ? 'teams_link' then v := v || jsonb_build_object('teams_link', btrim(a ->> 'teams_link')); end if;
  return v;
end;
$$;
create or replace function public.aix_ev_on_it(p_event uuid)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select coalesce(jsonb_agg(aix_name(user_id) order by aix_name(user_id)), '[]') from ev_commitments where event_id = p_event and status in ('requested', 'pending', 'confirmed', 'waitlisted') $$;

create or replace function public.aix_events_save_shift(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare e ev_events; s ev_schedules; v jsonb; r jsonb; v_rule jsonb; v_start int; v_end int;
begin
  if a ? 'shift' then
    select * into e from ev_events where id = aix_ev_id('shift', a ->> 'shift');
    v := aix_ev_shift_fields(a, e);
    if v ? 'starts_at' and aix_ev_on_it(e.id) <> '[]' then raise exception 'People are on this shift, so moving it tells them and asks them to confirm again. Use events_change_shift for that: the person confirms it on the website.'; end if;
    if v = '{}' and not a ? 'roles' then raise exception 'Nothing would change.'; end if;
    if v <> '{}' then r := ev_save_shift(e.id, v); end if;
    if a ? 'roles' then perform ev_save_roles(e.id, aix_ev_roles(a -> 'roles')); end if;
    return jsonb_build_object('done', 'Saved the shift. Nobody was told.', 'was', ai_lean(jsonb_build_object('when', ai_when(e.starts_at), 'ends', ai_when(e.ends_at), 'label', e.shift_label, 'place', e.location, 'notes', e.notes)), 'link', ai_url('events/#/events/s/' || e.schedule_id));
  end if;
  if not a ? 'schedule' then raise exception 'Say which schedule it belongs to (events_save_schedule makes one).'; end if;
  select * into s from ev_schedules where id = aix_ev_id('schedule', a ->> 'schedule');
  if a ? 'roles' and jsonb_array_length(a -> 'roles') = 0 then raise exception 'A shift needs at least one role (e.g. "Anyone").'; end if;
  if a ? 'repeat' then
    if not (a ? 'start' and a ? 'end') then raise exception 'Give the first shift''s start and end.'; end if;
    v_start := aix_minutes(right(btrim(a ->> 'start'), 5)); v_end := aix_minutes(right(btrim(a ->> 'end'), 5));
    v_rule := jsonb_build_object('freq', a -> 'repeat' ->> 'every', 'every', 1, 'from', left(a ->> 'start', 10), 'until', a -> 'repeat' ->> 'until', 'start', aix_clock(v_start), 'length_min', case when v_end > v_start then v_end - v_start else v_end + 1440 - v_start end)
      || case when a -> 'repeat' ->> 'every' = 'weekly' then jsonb_build_object('days', coalesce((select jsonb_agg(array_position('{sun,mon,tue,wed,thu,fri,sat}'::text[], lower(left(d, 3))) - 1) from aix_texts(a -> 'repeat' -> 'weekdays') d), jsonb_build_array(extract(dow from ai_moment(a ->> 'start') at time zone 'America/New_York')::int))) else '{}' end
      || case when a -> 'repeat' ? 'split_minutes' then jsonb_build_object('split_min', a -> 'repeat' -> 'split_minutes') else '{}' end;
    if v_rule -> 'days' @> 'null' then raise exception 'Weekdays are like Monday.'; end if;
    r := ev_save_series(null, jsonb_strip_nulls(jsonb_build_object('schedule_id', s.id, 'rule', v_rule, 'roles', aix_ev_roles(a -> 'roles'), 'label', a ->> 'label', 'location', a ->> 'place', 'skip_dates', a -> 'repeat' -> 'skip')));
    return jsonb_build_object('done', 'Added ' || (r ->> 'added') || ' shifts to "' || s.title || '".' || case s.status when 'draft' then ' It is still a draft.' else ' People asked on it can see them.' end, 'link', ai_url('events/#/events/s/' || s.id));
  end if;
  r := ev_save_shift(null, jsonb_strip_nulls(aix_ev_shift_fields(a, null) || jsonb_build_object('schedule_id', s.id, 'roles', aix_ev_roles(a -> 'roles'))));
  return jsonb_build_object('done', 'Added the shift ' || ai_when((r ->> 'starts_at')::timestamptz) || ' to "' || s.title || '".' || case s.status when 'draft' then ' It is still a draft.' else '' end, 'id', r ->> 'id', 'link', ai_url('events/#/events/s/' || s.id));
end;
$$;

create or replace function public.aix_events_change_shift(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare e ev_events;
begin
  select * into e from ev_events where id = aix_ev_id('shift', a ->> 'shift');
  perform ev_save_shift(e.id, case a ->> 'action' when 'cancel' then jsonb_build_object('cancelled', true, 'cancel_note', coalesce(a ->> 'reason', '')) when 'bring_back' then '{"cancelled": false}'::jsonb else aix_ev_shift_fields(a, e) end);
  return '{}';
end;
$$;
create or replace function public.aix_events_change_shift_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e ev_events; v jsonb; k text := a ->> 'action'; v_who jsonb;
begin
  select * into e from ev_events where id = aix_ev_id('shift', a ->> 'shift'); v_who := aix_ev_on_it(e.id);
  v := aix_ev_shift_fields(a, e);
  if k = 'move' and not v ? 'starts_at' then raise exception 'Give the new start, or end.'; end if;
  if (k = 'cancel' and e.cancelled_at is not null) or (k = 'bring_back' and e.cancelled_at is null) then raise exception 'It is already like that.'; end if;
  return jsonb_build_object('title', case k when 'cancel' then 'Cancel this shift?' when 'bring_back' then 'Bring this shift back?' else 'Move this shift?' end, 'yes', case k when 'cancel' then 'Cancel the shift' when 'bring_back' then 'Bring it back' else 'Move it' end, 'name', e.title, 'link', 'events/#/events/s/' || e.schedule_id,
    'before', case when k = 'bring_back' then 'Cancelled' else ai_when(e.starts_at) || ' to ' || ai_when(e.ends_at) end, 'after', case k when 'cancel' then 'Cancelled' when 'bring_back' then 'On again, with nobody on it' else ai_when((v ->> 'starts_at')::timestamptz) || ' to ' || ai_when((v ->> 'ends_at')::timestamptz) end,
    'rows', aix_rows('Reason people see', case when k = 'cancel' then a ->> 'reason' end), 'items', v_who, 'warning', case when v_who <> '[]' then case k when 'cancel' then 'These people are taken off it and told.' when 'move' then 'These people are told and have to confirm again.' end end,
    'record', jsonb_build_object('table', 'ev_events', 'id', e.id), 'print', e.updated_at, 'fields', a || jsonb_build_object('shift', e.id));
end;
$$;

create or replace function public.aix_events_copy_schedule(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare r jsonb := ev_copy_schedule(coalesce((select id from ev_schedules where is_template and (id = aix_id(a ->> 'schedule') or lower(btrim(title)) = lower(btrim(a ->> 'schedule'))) limit 1), aix_ev_id('schedule', a ->> 'schedule')), (a ->> 'first_day')::date, a ->> 'title', coalesce((a ->> 'as_template')::boolean, false));
begin return jsonb_build_object('done', 'Copied as "' || (r ->> 'title') || '", a draft with the same shifts and nobody on them.', 'id', r ->> 'id', 'link', ai_url('events/#/events/s/' || (r ->> 'id'))); end;
$$;

create or replace function public.aix_events_assign(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare e ev_events; f ev_events; u uuid := ai_person(a ->> 'person'); c ev_commitments; r ev_shift_roles; k text := a ->> 'action'; v jsonb; v_n int; v_draft boolean;
begin
  select * into e from ev_events where id = aix_ev_id('shift', a ->> 'shift');
  select status = 'draft' into v_draft from ev_schedules where id = e.schedule_id;
  if k in ('put', 'move') then
    if k = 'move' then select * into f from ev_events where id = aix_ev_id('shift', a ->> 'to_shift'); else f := e; end if;
    select count(*) into v_n from ev_shift_roles where event_id = f.id;
    select * into r from ev_shift_roles x where x.event_id = f.id and case when a ? 'role' then lower(btrim(x.name)) = lower(btrim(a ->> 'role')) else v_n = 1 end limit 1;
    if r.id is null then raise exception 'Say which role: %.', (select string_agg(name, ', ' order by sort) from ev_shift_roles where event_id = f.id); end if;
  end if;
  if k = 'put' then
    v := ev_assign(r.id, u);
    return jsonb_build_object('done', aix_name(u) || ' is on ' || e.title || ' (' || r.name || ')' || case when v -> 'commitment' ->> 'status' = 'pending' then ', and has to confirm' else '' end || case when v_draft then '. The schedule is a draft, so they weren''t told.' else '. They were told.' end
      || case when jsonb_array_length(v -> 'conflicts') > 0 then ' At the same time they have: ' || (select string_agg(z ->> 'title', ', ') from jsonb_array_elements(v -> 'conflicts') z) || '.' else '' end, 'link', ai_url('events/#/events/s/' || e.schedule_id));
  end if;
  select * into c from ev_commitments where event_id = e.id and user_id = u and status in ('proposed', 'requested', 'pending', 'confirmed', 'waitlisted') limit 1;
  if c.id is null then raise exception '% isn''t on that shift.', aix_name(u); end if;
  case k when 'move' then perform ev_move_commitment(c.id, r.id); when 'take_off' then perform ev_cancel_commitment(c.id, coalesce(a ->> 'note', '')); else perform ev_decide_signup(c.id, k = 'approve'); end case;
  return jsonb_build_object('done', aix_name(u) || case k when 'move' then ' is now on ' || f.title || ' (' || r.name || ')' when 'take_off' then ' is off ' || e.title when 'approve' then ' is on ' || e.title else ' was told it isn''t this time' end || case when c.status = 'proposed' or u = auth.uid() then '.' else '. They were told.' end, 'link', ai_url('events/#/events/s/' || e.schedule_id));
end;
$$;

/** Who could take which open shift: the choosing of orders/js/events/shifts.js suggest() (compared in tests/aiPeople.test.mjs). People free, allowed, under their most and not twice at once; fairest spread first. */
create or replace function public.aix_ev_suggest(p_schedule uuid)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  s ev_schedules; v_people uuid[]; v_ans jsonb; v_h jsonb := '{}'; v_c jsonb := '{}'; v_busy jsonb := '{}'; v_on jsonb := '{}'; o record; k int; u uuid; best uuid; best_score float8; v_score float8; v_rows jsonb := '[]'; v_un jsonb := '[]'; v_places jsonb; x jsonb; v_free text;
begin
  select * into s from ev_schedules where id = p_schedule;
  select coalesce(array_agg(user_id order by user_id::text collate "C"), '{}') into v_people from ev_schedule_invitees where schedule_id = p_schedule;
  select coalesce(jsonb_object_agg(a.user_id, a.marks), '{}') into v_ans from ev_availability a where a.poll_id = (select id from ev_polls where schedule_id = p_schedule and grid = 'shifts' order by created_at desc limit 1);
  -- hours, count and times each of them has here already
  for o in select c.user_id, e.id, e.starts_at, e.ends_at, extract(epoch from e.ends_at - e.starts_at) / 3600 as h from ev_commitments c join ev_events e on e.id = c.event_id where c.schedule_id = p_schedule and c.status in ('proposed', 'requested', 'pending', 'confirmed') loop
    v_on := v_on || jsonb_build_object(o.id || ':' || o.user_id, true);
    v_h := v_h || jsonb_build_object(o.user_id, coalesce((v_h ->> o.user_id::text)::float8, 0) + o.h);
    v_c := v_c || jsonb_build_object(o.user_id, coalesce((v_c ->> o.user_id::text)::int, 0) + 1);
    v_busy := v_busy || jsonb_build_object(o.user_id, coalesce(v_busy -> o.user_id::text, '[]') || jsonb_build_object('a', o.starts_at, 'b', o.ends_at));
  end loop;
  for o in
    with open as (select r.id as role, e.id as shift, e.starts_at, e.ends_at, r.eligible, r.min_people - (select count(*) from ev_commitments c where c.role_id = r.id and c.status in ('proposed', 'requested', 'pending', 'confirmed')) as places
        from ev_shift_roles r join ev_events e on e.id = r.event_id where e.schedule_id = p_schedule and e.kind = 'shift' and e.cancelled_at is null and e.starts_at > now()),
      can as (select q.*, (select count(*) from unnest(v_people) y where aix_ev_can(q.shift, q.starts_at, q.ends_at, q.eligible, y, v_ans, v_on, v_c, v_busy, s)) as n from open q where q.places > 0)
    select * from can order by n::float8 / places, starts_at, role::text collate "C"
  loop
    for k in 0 .. o.places - 1 loop
      best := null;
      foreach u in array v_people loop
        continue when not aix_ev_can(o.shift, o.starts_at, o.ends_at, o.eligible, u, v_ans, v_on, v_c, v_busy, s);
        v_score := case when v_ans -> u::text ->> o.shift::text = '2' then -2 else 0 end + case when coalesce(s.per_member_min, 0) > coalesce((v_c ->> u::text)::int, 0) then 2 else 0 end - coalesce((v_h ->> u::text)::float8, 0);
        if best is null or v_score > best_score then best := u; best_score := v_score; end if;
      end loop;
      if best is null then v_un := v_un || jsonb_build_object('role_id', o.role, 'event_id', o.shift, 'short', o.places - k); exit; end if;
      v_rows := v_rows || jsonb_build_object('role_id', o.role, 'event_id', o.shift, 'user_id', best);
      v_on := v_on || jsonb_build_object(o.shift || ':' || best, true);
      v_h := v_h || jsonb_build_object(best, coalesce((v_h ->> best::text)::float8, 0) + extract(epoch from o.ends_at - o.starts_at) / 3600);
      v_c := v_c || jsonb_build_object(best, coalesce((v_c ->> best::text)::int, 0) + 1);
      v_busy := v_busy || jsonb_build_object(best, coalesce(v_busy -> best::text, '[]') || jsonb_build_object('a', o.starts_at, 'b', o.ends_at));
    end loop;
  end loop;
  return jsonb_build_object('rows', v_rows, 'unfilled', v_un);
end;
$$;
create or replace function public.aix_ev_can(p_shift uuid, p_from timestamptz, p_to timestamptz, p_eligible jsonb, u uuid, p_ans jsonb, p_on jsonb, p_count jsonb, p_busy jsonb, s ev_schedules)
returns boolean language sql stable set search_path = public, pg_temp
as $$
  select coalesce(coalesce(p_ans -> u::text ->> p_shift::text, '0') in ('1', '2') and not p_on ? (p_shift || ':' || u) and (s.per_member_max is null or coalesce((p_count ->> u::text)::int, 0) < s.per_member_max)
    and (not s.no_double_booking or not exists (select 1 from jsonb_array_elements(coalesce(p_busy -> u::text, '[]')) b where (b ->> 'a')::timestamptz < p_to and p_from < (b ->> 'b')::timestamptz))
    and (p_eligible is null or (p_eligible ->> 'all')::boolean or p_eligible -> 'people' ? u::text or exists (select 1 from person_org o where o.user_id = u and (p_eligible -> 'divisions' ? o.division_id::text or p_eligible -> 'subsystems' ? o.subsystem_id::text))
      or exists (select 1 from profile_roles r where r.user_id = u and p_eligible -> 'roles' ? r.role) or exists (select 1 from ev_list_members m where m.user_id = u and p_eligible -> 'lists' ? m.list_id::text)), false);
$$;
create or replace function public.aix_events_suggest_shifts(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := aix_ev_id('schedule', a ->> 'schedule'); v jsonb; n int;
begin
  if not ev_runs_schedule(v_id) then raise exception 'Only the schedule''s organizers or an Admin can do that.'; end if;
  if coalesce((a ->> 'clear')::boolean, false) then n := ev_clear_proposals(v_id); return jsonb_build_object('done', n || ' suggestions taken away.'); end if;
  if not exists (select 1 from ev_polls where schedule_id = v_id and grid = 'shifts') then raise exception 'Ask which shifts people can do first (the suggestions use their answers).'; end if;
  v := aix_ev_suggest(v_id);
  if v -> 'rows' = '[]' then raise exception '%', case when v -> 'unfilled' = '[]' then 'Every shift already has its minimum.' else 'Nobody who said they''re free is left for the open places.' end; end if;
  n := ev_propose(v_id, v -> 'rows');
  return jsonb_build_object('done', n || ' suggestions added. Only the organizers see them; events_publish sends them out.', 'who', (select jsonb_agg(aix_name((x ->> 'user_id')::uuid) || ': ' || e.title || ', ' || ai_when(e.starts_at) order by e.starts_at) from jsonb_array_elements(v -> 'rows') x join ev_events e on e.id = (x ->> 'event_id')::uuid),
    'places_nobody_is_free_for', (select coalesce(sum((x ->> 'short')::int), 0) from jsonb_array_elements(v -> 'unfilled') x), 'link', ai_url('events/#/events/s/' || v_id));
end;
$$;

create or replace function public.aix_events_publish(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := aix_ev_id('schedule', a ->> 'schedule');
begin
  if a ->> 'what' = 'suggestions' then perform ev_publish_proposals(v_id); else perform ev_publish_schedule(v_id, case a ->> 'what' when 'publish' then 'published' when 'reopen' then 'published' when 'close' then 'closed' else 'draft' end, coalesce((a ->> 'email')::boolean, false)); end if;
  return '{}';
end;
$$;
create or replace function public.aix_events_publish_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare s ev_schedules; k text := a ->> 'what'; v jsonb := '[]'; v_mail boolean := coalesce((a ->> 'email')::boolean, false);
begin
  select * into s from ev_schedules where id = aix_ev_id('schedule', a ->> 'schedule');
  if not ev_runs_schedule(s.id) then raise exception 'Only the schedule''s organizers or an Admin can do that.'; end if;
  if (k = 'publish' and s.status <> 'draft') or (k = 'reopen' and s.status <> 'closed') or (k = 'close' and s.status <> 'published') or (k = 'back_to_draft' and s.status = 'draft') then raise exception 'That schedule is %.', s.status; end if;
  if k = 'suggestions' then
    select coalesce(jsonb_agg(aix_name(c.user_id) || ': ' || e.title || ', ' || ai_when(e.starts_at) order by e.starts_at, aix_name(c.user_id)), '[]') into v from ev_commitments c join ev_events e on e.id = c.event_id where c.schedule_id = s.id and c.status = 'proposed';
    if v = '[]' then raise exception 'There are no suggestions on this schedule.'; end if;
  elsif k = 'publish' then v := (select coalesce(jsonb_agg(e.title || ', ' || ai_when(e.starts_at) order by e.starts_at), '[]') from ev_events e where e.schedule_id = s.id and e.cancelled_at is null); end if;
  return jsonb_build_object('title', case k when 'publish' then 'Publish these shifts?' when 'suggestions' then 'Give out the suggested shifts?' when 'close' then 'Close sign-up?' when 'reopen' then 'Open sign-up again?' else 'Make it a draft again?' end, 'yes', case k when 'publish' then 'Publish' when 'suggestions' then 'Give them out' when 'close' then 'Close it' when 'reopen' then 'Open it' else 'Back to draft' end,
    'name', s.title, 'link', 'events/#/events/s/' || s.id, 'before', initcap(s.status), 'after', case k when 'suggestions' then null when 'close' then 'Closed' when 'back_to_draft' then 'Draft' else 'Published' end, 'rows', aix_rows('Asked', aix_ev_invited(s.invite)), 'items', v,
    'warning', case when k = 'suggestions' then aix_told('Everybody on the list is told.') when k = 'publish' and v_mail then aix_told('An email goes to the ' || (select count(*) from ev_schedule_invitees where schedule_id = s.id) || ' people asked.') when k = 'publish' then 'The people asked see it in Events. Nobody is emailed.' end,
    'record', jsonb_build_object('table', 'ev_schedules', 'id', s.id), 'fields', a || jsonb_build_object('schedule', s.id));
end;
$$;

create or replace function public.aix_events_pick_time(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare p ev_polls; r jsonb; v_start timestamptz := ai_moment(a ->> 'start');
begin
  select * into p from ev_polls where id = aix_ev_id('poll', a ->> 'poll');
  if p.event_id is not null then raise exception 'That poll is already decided.'; end if;
  r := ev_save_event(null, jsonb_strip_nulls(jsonb_build_object('title', coalesce(nullif(btrim(a ->> 'title'), ''), p.title), 'notes', p.notes, 'starts_at', v_start, 'ends_at', v_start + make_interval(mins => coalesce((a ->> 'minutes')::int, p.length_min)), 'location', a ->> 'place', 'invite', p.invite - 'joined' || case when jsonb_array_length(coalesce(p.invite -> 'joined', '[]')) > 0 then jsonb_build_object('people', coalesce(p.invite -> 'people', '[]') || (p.invite -> 'joined')) else '{}' end, 'cohosts', to_jsonb(p.cohosts), 'notify', false)));
  perform ev_decide_poll(p.id, (r ->> 'id')::uuid);
  return '{}';
end;
$$;
create or replace function public.aix_events_pick_time_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare p ev_polls; v_start timestamptz := ai_moment(a ->> 'start');
begin
  select * into p from ev_polls where id = aix_ev_id('poll', a ->> 'poll');
  if v_start is null then raise exception 'Give the start, like 2027-03-31 18:00.'; end if;
  return jsonb_build_object('title', 'Make the event at this time?', 'yes', 'Make it and tell people', 'name', coalesce(nullif(btrim(a ->> 'title'), ''), p.title), 'link', 'events/#/events/poll/' || p.id, 'rows', aix_rows('When', ai_when(v_start) || ' to ' || ai_when(v_start + make_interval(mins => coalesce((a ->> 'minutes')::int, p.length_min))), 'Place', a ->> 'place', 'Invited', aix_ev_invited(p.invite), 'Answers so far', (ev_poll_results(p.id) ->> 'answered') || ' of ' || (ev_poll_results(p.id) ->> 'invited')),
    'warning', aix_told('The poll closes and everybody asked is told.'), 'record', jsonb_build_object('table', 'ev_polls', 'id', p.id), 'fields', a || jsonb_build_object('poll', p.id));
end;
$$;

create or replace function public.aix_events_setup(a jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select jsonb_build_object('categories', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'color', color) order by sort), '[]') from ev_categories where archived_at is null),
    'lists_of_people', (select coalesce(jsonb_agg(jsonb_build_object('name', l.name, 'by', aix_name(l.created_by), 'people', (select jsonb_agg(aix_name(m.user_id) order by aix_name(m.user_id)) from ev_list_members m where m.list_id = l.id)) order by l.name), '[]') from ev_lists l where l.archived_at is null),
    'question_sets', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'questions', aix_ev_asks(questions)) order by name), '[]') from ev_templates where archived_at is null),
    'schedule_templates', (select coalesce(jsonb_agg(title order by title), '[]') from ev_schedules where is_template));
$$;
create or replace function public.aix_events_save_setup(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare k text := a ->> 'kind'; n text := btrim(a ->> 'name'); v_id uuid; v jsonb := '{}'; v_was jsonb;
begin
  if a ? 'new_name' then v := jsonb_build_object('name', btrim(a ->> 'new_name')); end if;
  if a ? 'archive' then v := v || jsonb_build_object('archived', a -> 'archive'); end if;
  if k = 'category' then
    select id, jsonb_build_object('name', name, 'color', color) into v_id, v_was from ev_categories where lower(btrim(name)) = lower(n) order by archived_at nulls first limit 1;
    if a ? 'color' then v := v || jsonb_build_object('color', a ->> 'color'); end if;
    perform ev_save_category(v_id, case when v_id is null then jsonb_build_object('name', n) else '{}' end || v);
  elsif k = 'question_set' then
    select id, jsonb_build_object('name', name, 'questions', aix_ev_asks(questions)) into v_id, v_was from ev_templates where lower(btrim(name)) = lower(n) order by archived_at nulls first limit 1;
    if a ? 'questions' then v := v || jsonb_build_object('questions', aix_ev_questions(a -> 'questions')); end if;
    if v_id is null and jsonb_array_length(coalesce(v -> 'questions', '[]')) = 0 then raise exception 'Give the questions of the set.'; end if;
    perform ev_save_template(v_id, case when v_id is null then jsonb_build_object('name', n) else '{}' end || v);
  else
    select l.id, jsonb_build_object('name', l.name, 'people', (select jsonb_agg(aix_name(m.user_id)) from ev_list_members m where m.list_id = l.id)) into v_id, v_was from ev_lists l where lower(btrim(l.name)) = lower(n) order by l.archived_at nulls first limit 1;
    if a ? 'people' then v := v || jsonb_build_object('members', (select coalesce(jsonb_agg(distinct ai_person(x)), '[]') from aix_texts(a -> 'people') x)); end if;
    perform ev_save_list(v_id, case when v_id is null then jsonb_build_object('name', n) else '{}' end || v);
  end if;
  return jsonb_strip_nulls(jsonb_build_object('done', case when v_id is null then 'Added "' else 'Saved "' end || n || '".', 'was', v_was));
end;
$$;

-- ---- The register ------------------------------------------------------------------------------------------------------------

select public.ai_abilities_add($json$[
 {"name":"events_find","app":"events","kind":"read","title":"Look through events","description":"Events this person can see, with their own answer: coming up, or past ones with what to do differently next time.","words":"calendar meetings workdays past history lessons","props":{"q":{"type":"string","maxLength":100,"description":"Words in the title, place or notes"},"past":{"type":"boolean"},"from":{"type":"string","format":"date"},"to":{"type":"string","format":"date"},"category":{"type":"string","maxLength":40},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"events_open","app":"events","kind":"read","title":"Open an event","description":"One event in full: notes, hosts, who is invited, who else is going, Teams link, comments, lesson, their own answer. For its hosts also the counts and the version for a change.","words":"details who is going coming attending","props":{"event":{"type":"string","maxLength":120,"description":"Its id or whole title"}},"required":["event"]},
 {"name":"events_attendance","app":"events","kind":"read","title":"Who answered and who came","description":"For the hosts of an event and people who see attendance: everyone's answer with the reason, who came, late, missed or excused.","words":"check-in rsvp present absent missing","props":{"event":{"type":"string","maxLength":120,"description":"Its id or whole title. A shift by its id"},"show":{"type":"string","enum":["going","maybe","cant","no_answer","came","late","not_here","missed","excused"]},"limit":{"type":"integer","min":1,"max":50}},"required":["event"]},
 {"name":"events_rates","app":"events","kind":"read","title":"Attendance rates","description":"How much people come: by person, event, division, subsystem or month, lowest rate first for people. Somebody who may not see attendance gets their own.","words":"attendance statistics percent turnout semester my own","props":{"by":{"type":"string","enum":["person","event","division","subsystem","month"]},"person":{"type":"string","maxLength":200},"division":{"type":"string"},"subsystem":{"type":"string"},"semester":{"type":"string","maxLength":20,"description":"Like Fall 2026"},"from":{"type":"string","format":"date"},"to":{"type":"string","format":"date"},"category":{"type":"string","maxLength":40},"count":{"type":"string","enum":["events","shifts","both"],"description":"events if left out"},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"events_shifts","app":"events","kind":"read","title":"Shifts","description":"Shifts this person can see: who is on them, how many are still needed, their own state, offers to swap and clashes. With a schedule, also its rules.","words":"volunteer schedule sign up open mine swap","props":{"schedule":{"type":"string","maxLength":120,"description":"Its id or title"},"mine":{"type":"boolean","description":"Only shifts they are on"},"open_only":{"type":"boolean","description":"Only with places left"},"from":{"type":"string","format":"date"},"to":{"type":"string","format":"date"},"past":{"type":"boolean"},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"events_shift_answer","app":"events","kind":"do","title":"Answer about a shift","description":"Sign up, cancel, confirm or decline a shift they were given, offer theirs to someone (or anyone), take or refuse one that is offered. Only when they said so.","words":"volunteer swap give away trade drop","props":{"shift":{"type":"string","maxLength":120,"description":"Its id"},"action":{"type":"string","enum":["sign_up","cancel","confirm","decline","offer","withdraw_offer","take","refuse"]},"role":{"type":"string","maxLength":40,"description":"If the shift has several"},"person":{"type":"string","maxLength":200,"description":"To whom, or whose"},"note":{"type":"string","maxLength":500}},"required":["shift","action"]},
 {"name":"events_polls","app":"events","kind":"read","title":"Find a time: polls","description":"Polls asking when people are free. With a poll: its days and hours, their own answer, the best times, and who hasn't answered (as far as they may see).","words":"when free availability doodle meeting results","props":{"poll":{"type":"string","maxLength":120,"description":"Its id or title"},"closed":{"type":"boolean","description":"Closed ones too"},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"events_answer_poll","app":"events","kind":"do","title":"Say when they are free","description":"Save this person's whole answer to a poll: every time they are free. An empty list means never. Only what they said.","words":"availability doodle find a time","props":{"poll":{"type":"string","maxLength":120,"description":"Its id or title"},"times":{"type":"array","maxItems":60,"items":{"props":{"day":{"type":"string","format":"date"},"from":{"type":"string","maxLength":20,"description":"Like 18:00"},"to":{"type":"string","maxLength":20},"maybe":{"type":"boolean","description":"Only if needed"},"shift":{"type":"string","description":"For a poll about shifts, instead of a day"}}}},"note":{"type":"string","maxLength":300}},"required":["poll","times"]},
 {"name":"events_save","app":"events","kind":"do","title":"Create or change an event","description":"Without telling anyone: people see it in Events. To email people use events_save_and_tell, to cancel events_cancel.","words":"create new edit move reschedule invite meeting workday","props":{"event":{"type":"string","maxLength":120,"description":"Its id or whole title. Leave out for a new one"},"title":{"type":"string","maxLength":120},"start":{"type":"string","maxLength":20,"description":"Like 2027-03-31 18:00"},"end":{"type":"string","maxLength":20,"description":"The same"},"place":{"type":"string","maxLength":200},"notes":{"type":"string","maxLength":5000,"description":"The whole text"},"category":{"type":"string","maxLength":40},"invite":{"type":"object","props":{"everyone":{"type":"boolean"},"divisions":{"type":"array"},"subsystems":{"type":"array"},"positions":{"type":"array","description":"Like Chief Engineer"},"people":{"type":"array","maxItems":100,"description":"Names"}},"description":"Who is invited, all of them"},"host":{"type":"string","maxLength":200},"cohosts":{"type":"array"},"ask_coming":{"type":"boolean","description":"Ask who is coming"},"walk_ins":{"type":"boolean","description":"Others may come too"},"remind_hour_before":{"type":"boolean"},"late_after_minutes":{"type":"integer","min":0,"max":600},"teams_link":{"type":"string","maxLength":2000},"questions":{"type":"array","maxItems":20,"description":"Asked at sign-in","items":{"props":{"question":{"type":"string","maxLength":200},"answer":{"type":"string","enum":["text","yes_no","choice","number"]},"needed":{"type":"boolean"},"choices":{"type":"array"}},"required":["question"]}},"version":{"type":"string","description":"From the look-up. Needed for a change"}}},
 {"name":"events_save_and_tell","app":"events","kind":"prepare","title":"Save an event and tell people","description":"Prepare making an event and emailing the people invited; or changing one and telling who is newly invited, and everyone still coming if the time or place moved.","words":"create invite email move reschedule notify","props":{"event":{"type":"string","maxLength":120,"description":"Its id or whole title. Leave out for a new one"},"title":{"type":"string","maxLength":120},"start":{"type":"string","maxLength":20,"description":"Like 2027-03-31 18:00"},"end":{"type":"string","maxLength":20,"description":"The same"},"place":{"type":"string","maxLength":200},"notes":{"type":"string","maxLength":5000,"description":"The whole text"},"category":{"type":"string","maxLength":40},"invite":{"type":"object","props":{"everyone":{"type":"boolean"},"divisions":{"type":"array"},"subsystems":{"type":"array"},"positions":{"type":"array","description":"Like Chief Engineer"},"people":{"type":"array","maxItems":100,"description":"Names"}},"description":"Who is invited, all of them"},"host":{"type":"string","maxLength":200},"cohosts":{"type":"array"},"ask_coming":{"type":"boolean","description":"Ask who is coming"},"walk_ins":{"type":"boolean","description":"Others may come too"},"remind_hour_before":{"type":"boolean"},"late_after_minutes":{"type":"integer","min":0,"max":600},"teams_link":{"type":"string","maxLength":2000},"questions":{"type":"array","maxItems":20,"description":"Asked at sign-in","items":{"props":{"question":{"type":"string","maxLength":200},"answer":{"type":"string","enum":["text","yes_no","choice","number"]},"needed":{"type":"boolean"},"choices":{"type":"array"}},"required":["question"]}},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}}},
 {"name":"events_cancel","app":"events","kind":"prepare","title":"Cancel an event","description":"Prepare cancelling an event, or bringing it back. Everyone invited is told.","words":"call off uncancel","props":{"event":{"type":"string","maxLength":120,"description":"Its id or whole title"},"reason":{"type":"string","maxLength":500,"description":"People see it"},"bring_back":{"type":"boolean"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["event"]},
 {"name":"events_remind","app":"events","kind":"prepare","title":"Remind people to answer","description":"Prepare a reminder to everyone invited who hasn't answered. Once a day at most.","words":"nudge ask again rsvp","props":{"event":{"type":"string","maxLength":120,"description":"Its id or whole title"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["event"]},
 {"name":"events_repeat","app":"events","kind":"prepare","title":"Repeat an event every week","description":"Prepare the same event every week up to a day, at most 26.","words":"recurring series repeat","props":{"title":{"type":"string","maxLength":120},"start":{"type":"string","maxLength":20,"description":"Like 2027-03-31 18:00"},"end":{"type":"string","maxLength":20,"description":"The same"},"place":{"type":"string","maxLength":200},"notes":{"type":"string","maxLength":5000,"description":"The whole text"},"category":{"type":"string","maxLength":40},"invite":{"type":"object","props":{"everyone":{"type":"boolean"},"divisions":{"type":"array"},"subsystems":{"type":"array"},"positions":{"type":"array","description":"Like Chief Engineer"},"people":{"type":"array","maxItems":100,"description":"Names"}},"description":"Who is invited, all of them"},"host":{"type":"string","maxLength":200},"cohosts":{"type":"array"},"ask_coming":{"type":"boolean","description":"Ask who is coming"},"walk_ins":{"type":"boolean","description":"Others may come too"},"remind_hour_before":{"type":"boolean"},"late_after_minutes":{"type":"integer","min":0,"max":600},"teams_link":{"type":"string","maxLength":2000},"questions":{"type":"array","maxItems":20,"description":"Asked at sign-in","items":{"props":{"question":{"type":"string","maxLength":200},"answer":{"type":"string","enum":["text","yes_no","choice","number"]},"needed":{"type":"boolean"},"choices":{"type":"array"}},"required":["question"]}},"until":{"type":"string","format":"date","description":"The last day it may be on"},"skip":{"type":"array","maxItems":26,"description":"Days to leave out, like 2027-03-17"},"email":{"type":"boolean","description":"One email to the people invited"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["title","start","invite","until"],"permissions":["events.create","site.admin"]},
 {"name":"events_delete","app":"events","kind":"prepare","title":"Delete an event, poll or shift","description":"Prepare deleting one. Cancelling an event is better when people should know.","words":"remove","props":{"kind":{"type":"string","enum":["event","poll","schedule","shift"]},"id":{"type":"string","maxLength":120,"description":"Its id or whole title"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["kind","id"]},
 {"name":"events_link","app":"events","kind":"prepare","title":"Invite by link","description":"Prepare letting anyone on the team with the link join, turning that off, or making a new link. The link itself is on the page.","words":"share open","props":{"kind":{"type":"string","enum":["event","poll","schedule"]},"id":{"type":"string","maxLength":120,"description":"Its id or whole title"},"action":{"type":"string","enum":["on","off","new"]},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["id"]},
 {"name":"events_join","app":"events","kind":"do","title":"Join with an invite link","description":"Join an event, poll or schedule with a link somebody shared with them.","words":"invitation","props":{"link":{"type":"string","maxLength":500,"description":"The link, or its code"}},"required":["link"]},
 {"name":"events_check_in","app":"events","kind":"do","title":"Check people in, excuse them","description":"For the hosts: mark who came, take that back, late or on time, excused or not; open or close check-in with the code. They can't check themselves in here.","words":"attendance present mark late absent","props":{"event":{"type":"string","maxLength":120,"description":"Its id or whole title. A shift by its id"},"action":{"type":"string","enum":["came","came_late","undo","late","on_time","excuse","not_excused","open","close"]},"people":{"type":"array","maxItems":50,"description":"Names"},"note":{"type":"string","maxLength":500,"description":"Why excused"},"early":{"type":"boolean","description":"Open more than two hours early"}},"required":["event","action"]},
 {"name":"events_excuse_rest","app":"events","kind":"prepare","title":"Excuse everyone who wasn't there","description":"Prepare excusing everyone invited who hasn't checked in.","words":"absent attendance","props":{"event":{"type":"string","maxLength":120,"description":"Its id or whole title"},"reason":{"type":"string","maxLength":500},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["event"]},
 {"name":"events_next_time","app":"events","kind":"do","title":"What to do differently next time","description":"Write what to do differently, on an event that is over. For its hosts.","words":"lesson learned retro review","props":{"event":{"type":"string","maxLength":120,"description":"Its id or whole title"},"text":{"type":"string","maxLength":2000,"description":"The whole text"},"was":{"type":"string","maxLength":2000,"description":"What it said before, if anything"}},"required":["event","text"]},
 {"name":"events_log","app":"events","kind":"read","title":"What happened with an event","description":"The log of an event, poll or shift schedule, newest first. For its hosts and people who see attendance.","words":"history changes who","props":{"kind":{"type":"string","enum":["event","shift","poll","schedule"]},"id":{"type":"string","maxLength":120,"description":"Its id or whole title"},"limit":{"type":"integer","min":1,"max":50}},"required":["id"]},
 {"name":"events_save_poll","app":"events","kind":"do","title":"Create or change a poll","description":"Ask when people are free, change such a poll, close it or open it again. Nobody is emailed (events_email_poll does that).","words":"find a time doodle availability","props":{"poll":{"type":"string","maxLength":120,"description":"Its id or title. Leave out for a new one"},"title":{"type":"string","maxLength":120},"notes":{"type":"string","maxLength":5000},"ask":{"type":"object","props":{"everyone":{"type":"boolean"},"divisions":{"type":"array"},"subsystems":{"type":"array"},"positions":{"type":"array","description":"Like Chief Engineer"},"people":{"type":"array","maxItems":100,"description":"Names"}},"description":"Who is asked, all of them"},"days":{"type":"array","maxItems":31,"description":"Like 2027-01-12"},"from":{"type":"string","maxLength":20,"description":"Earliest, like 16:00 (that is the usual)"},"to":{"type":"string","maxLength":20,"description":"Latest, like 21:00"},"step_minutes":{"type":"integer","min":15,"max":60,"description":"15, 30 or 60"},"meeting_minutes":{"type":"integer","min":15,"max":1440},"must_come":{"type":"array","description":"Names"},"cohosts":{"type":"array"},"maybe_allowed":{"type":"boolean"},"show_names":{"type":"boolean","description":"Everyone asked sees who is free"},"answer_by":{"type":"string","maxLength":20,"description":"Like 2027-01-10 20:00"},"version":{"type":"string","description":"From the look-up. Needed for a change"},"open":{"type":"boolean","description":"false closes it"}}},
 {"name":"events_email_poll","app":"events","kind":"prepare","title":"Save a poll and email people","description":"Prepare making or changing a poll and emailing the people newly asked.","words":"find a time doodle availability invite","props":{"poll":{"type":"string","maxLength":120,"description":"Its id or title. Leave out for a new one"},"title":{"type":"string","maxLength":120},"notes":{"type":"string","maxLength":5000},"ask":{"type":"object","props":{"everyone":{"type":"boolean"},"divisions":{"type":"array"},"subsystems":{"type":"array"},"positions":{"type":"array","description":"Like Chief Engineer"},"people":{"type":"array","maxItems":100,"description":"Names"}},"description":"Who is asked, all of them"},"days":{"type":"array","maxItems":31,"description":"Like 2027-01-12"},"from":{"type":"string","maxLength":20,"description":"Earliest, like 16:00 (that is the usual)"},"to":{"type":"string","maxLength":20,"description":"Latest, like 21:00"},"step_minutes":{"type":"integer","min":15,"max":60,"description":"15, 30 or 60"},"meeting_minutes":{"type":"integer","min":15,"max":1440},"must_come":{"type":"array","description":"Names"},"cohosts":{"type":"array"},"maybe_allowed":{"type":"boolean"},"show_names":{"type":"boolean","description":"Everyone asked sees who is free"},"answer_by":{"type":"string","maxLength":20,"description":"Like 2027-01-10 20:00"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}}},
 {"name":"events_pick_time","app":"events","kind":"prepare","title":"Pick the time of a poll","description":"Prepare the event at the time they picked. The poll closes and everybody asked is told.","words":"decide find a time","props":{"poll":{"type":"string","maxLength":120,"description":"Its id or title"},"start":{"type":"string","maxLength":20,"description":"Like 2027-01-12 18:00"},"minutes":{"type":"integer","min":15,"max":1440,"description":"The poll's length if left out"},"title":{"type":"string","maxLength":120},"place":{"type":"string","maxLength":200},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["poll","start"]},
 {"name":"events_save_schedule","app":"events","kind":"do","title":"Create or change a shift schedule","description":"A new one is a draft only its organizers see. Shifts are added with events_save_shift, publishing is events_publish.","words":"volunteer shifts create","props":{"schedule":{"type":"string","maxLength":120,"description":"Its id or title. Leave out for a new one"},"title":{"type":"string","maxLength":120},"notes":{"type":"string","maxLength":5000},"place":{"type":"string","maxLength":200},"category":{"type":"string","maxLength":40},"ask":{"type":"object","props":{"everyone":{"type":"boolean"},"divisions":{"type":"array"},"subsystems":{"type":"array"},"positions":{"type":"array","description":"Like Chief Engineer"},"people":{"type":"array","maxItems":100,"description":"Names"}},"description":"Who is asked"},"how":{"type":"string","enum":["sign_up","give_out","ask_then_give_out","ask_then_suggest"]},"approve_sign_ups":{"type":"boolean"},"people_confirm":{"type":"boolean","description":"People confirm shifts they are given"},"waitlist":{"type":"boolean"},"swaps":{"type":"boolean"},"no_double_booking":{"type":"boolean"},"sign_up_opens":{"type":"string","maxLength":20},"sign_up_closes":{"type":"string","maxLength":20},"cancel_until_hours_before":{"type":"integer","min":0,"max":336},"each_at_least":{"type":"integer","min":0,"max":200,"description":"Shifts for each person"},"each_at_most":{"type":"integer","min":0,"max":200},"cohosts":{"type":"array"},"for_event":{"type":"string","maxLength":120,"description":"An event it belongs to"},"version":{"type":"string","description":"From the look-up. Needed for a change"}}},
 {"name":"events_save_shift","app":"events","kind":"do","title":"Add or change a shift","description":"Add a shift (or one that repeats) to a schedule, or change its words, place and roles. Moving one that people are on is events_change_shift.","words":"volunteer create roles","props":{"shift":{"type":"string","maxLength":120,"description":"Its id, to change it"},"schedule":{"type":"string","maxLength":120,"description":"For a new one: id or title"},"start":{"type":"string","maxLength":20,"description":"Like 2027-03-31 18:00"},"end":{"type":"string","maxLength":20},"label":{"type":"string","maxLength":80},"place":{"type":"string","maxLength":200},"notes":{"type":"string","maxLength":2000},"teams_link":{"type":"string","maxLength":2000},"roles":{"type":"array","maxItems":20,"description":"All its roles","items":{"props":{"role":{"type":"string","maxLength":40,"description":"Anyone if left out"},"at_least":{"type":"integer","min":0,"max":500},"most":{"type":"integer","min":1,"max":500},"only_for":{"type":"object","props":{"everyone":{"type":"boolean"},"divisions":{"type":"array"},"subsystems":{"type":"array"},"positions":{"type":"array","description":"Like Chief Engineer"},"people":{"type":"array","maxItems":100,"description":"Names"}}}}}},"repeat":{"type":"object","props":{"every":{"type":"string","enum":["daily","weekly"]},"weekdays":{"type":"array","maxItems":7,"description":"Like Monday"},"until":{"type":"string","format":"date"},"skip":{"type":"array","maxItems":60,"description":"Days to leave out"},"split_minutes":{"type":"integer","min":15,"max":720,"description":"Cut each into shorter shifts"}}}}},
 {"name":"events_change_shift","app":"events","kind":"prepare","title":"Move or cancel a shift","description":"Prepare moving a shift people are on, cancelling it or bringing it back. They are told.","words":"reschedule call off","props":{"shift":{"type":"string","maxLength":120,"description":"Its id"},"action":{"type":"string","enum":["move","cancel","bring_back"]},"start":{"type":"string","maxLength":20},"end":{"type":"string","maxLength":20},"reason":{"type":"string","maxLength":500,"description":"People see it"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["shift","action"]},
 {"name":"events_copy_schedule","app":"events","kind":"do","title":"Copy a shift schedule","description":"A new draft with the same shifts from another day on, or a template.","words":"again reuse template","props":{"schedule":{"type":"string","maxLength":120,"description":"Its id or title"},"first_day":{"type":"string","format":"date"},"title":{"type":"string","maxLength":120},"as_template":{"type":"boolean"}},"required":["schedule","first_day"],"permissions":["events.create","site.admin"]},
 {"name":"events_assign","app":"events","kind":"do","title":"Put people on shifts","description":"For the organizers: put someone on a shift, move them, take them off, approve or refuse a sign-up. The person is told.","words":"volunteer assign give","props":{"shift":{"type":"string","maxLength":120,"description":"Its id"},"person":{"type":"string","maxLength":200},"action":{"type":"string","enum":["put","move","take_off","approve","refuse"]},"role":{"type":"string","maxLength":40,"description":"If the shift has several"},"to_shift":{"type":"string","maxLength":120,"description":"For move: its id"},"note":{"type":"string","maxLength":500}},"required":["shift","person","action"]},
 {"name":"events_suggest_shifts","app":"events","kind":"do","title":"Suggest who takes which shift","description":"Fill open places from what people said they can do, spread fairly. Only the organizers see the suggestions.","words":"assign automatic fill volunteer","props":{"schedule":{"type":"string","maxLength":120,"description":"Its id or title"},"clear":{"type":"boolean","description":"Take the suggestions away again"}},"required":["schedule"]},
 {"name":"events_publish","app":"events","kind":"prepare","title":"Publish shifts","description":"Prepare publishing a schedule, giving out the suggested shifts, closing or reopening sign-up, or back to a draft.","words":"volunteer schedule send","props":{"schedule":{"type":"string","maxLength":120,"description":"Its id or title"},"what":{"type":"string","enum":["publish","suggestions","close","reopen","back_to_draft"]},"email":{"type":"boolean","description":"Email the people asked, when publishing"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["schedule","what"]},
 {"name":"events_setup","app":"events","kind":"read","title":"Categories, lists and question sets","description":"What event makers reuse: categories, lists of people, sign-in questions, schedule templates.","words":"settings","props":{}},
 {"name":"events_save_setup","app":"events","kind":"do","title":"Save a category, list or question set","description":"Add, rename or archive one, or change what is in it.","words":"settings people group color","props":{"kind":{"type":"string","enum":["category","people_list","question_set"]},"name":{"type":"string","maxLength":80},"new_name":{"type":"string","maxLength":80},"color":{"type":"string","enum":["gray","blue","teal","pink","purple","navy"]},"people":{"type":"array","maxItems":200,"description":"All its names"},"questions":{"type":"array","maxItems":20,"description":"Asked at sign-in","items":{"props":{"question":{"type":"string","maxLength":200},"answer":{"type":"string","enum":["text","yes_no","choice","number"]},"needed":{"type":"boolean"},"choices":{"type":"array"}},"required":["question"]}},"archive":{"type":"boolean"}},"required":["kind","name"],"permissions":["events.create","site.admin"]}
]$json$);

select public.migration_done(174, '174_ai_people_and_events.sql');
