-- Everything a person can do in Events, People and roles, Solar Evals, the CE Scope Map, the alumni page, My account, Admin and New season, their AI can do
-- (the doors are 173's). Each ability is one row at the end of this file and one function aix_<name> that runs as the person and calls the function the page uses.
-- Evaluations are read only through ai_eval_ok, and nothing here says that one about the reader exists before its page would.
select public.migration_begin(177);

/** Every ability and every page before a yes asks this: only for people on the team. True, or refused in these words. (175's, the same.) */
create or replace function public.ai_team_only()
returns boolean language plpgsql stable set search_path = public, pg_temp
as $$ begin if not coalesce(is_member(), false) then raise exception 'This is only for people on the team.'; end if; return true; end; $$;
revoke execute on function public.ai_team_only() from public, anon;
grant execute on function public.ai_team_only() to authenticated;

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
/** A row for a confirm page, or none without a text. */
create or replace function public.aix_row(p_label text, p_text text)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select case when coalesce(p_text, '') = '' then '[]' else jsonb_build_array(jsonb_build_array(p_label, p_text)) end $$;
/** Labels and texts by turns, as rows: those with a text. */
create or replace function public.aix_rows(variadic p text[])
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select coalesce(jsonb_agg(x order by i, n), '[]') from generate_series(1, cardinality(p) - 1, 2) i, jsonb_array_elements(aix_row(p[i], p[i + 1])) with ordinality y(x, n) $$;
/** What a value was and will be: a row of three, which the page shows one under the other. Nothing at all when neither is given. */
create or replace function public.aix_change(p_label text, p_old text, p_new text)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select case when coalesce(p_old, '') = coalesce(p_new, '') then aix_row(p_label || ', stays', p_new) else jsonb_build_array(jsonb_build_array(p_label, coalesce(p_old, ''), coalesce(p_new, ''))) end $$;
/** Fields that would be left aside are refused, so what somebody says yes to is all that was asked for. */
create or replace function public.aix_not_with(a jsonb, p_keys text[], p_what text)
returns void language plpgsql immutable set search_path = public, pg_temp
as $$ declare k text := (select x from unnest(p_keys) x where a ? x limit 1); begin if k is not null then raise exception '"%" isn''t used with %. Leave it out.', k, p_what; end if; end; $$;
/** People by name as their ids, for what is kept until the yes: single fields and lists. */
create or replace function public.aix_people_ids(a jsonb, variadic p_keys text[])
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select a || coalesce((select jsonb_object_agg(k, case when jsonb_typeof(a -> k) = 'array' then (select coalesce(jsonb_agg(ai_person(x) order by n), '[]') from jsonb_array_elements_text(a -> k) with ordinality y(x, n)) else to_jsonb(ai_person(a ->> k)) end) from unnest(p_keys) k where a ? k and a -> k <> 'null'), '{}') $$;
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


revoke execute on function public.ai_moment(text) from public, anon;
grant execute on function public.ai_moment(text) to authenticated;

/** Is an app open to AIs? One the team left out (Admin → AI access) is left out of every answer, so abilities that reach into another app ask here. */
create or replace function public.aix_on(p_app text)
returns boolean language sql stable set search_path = public, pg_temp
as $$ select not coalesce((select value -> 'apps_off' ? p_app from app_settings where key = 'ai'), false) $$;
create or replace function public.aix_need_app(p_app text)
returns void language plpgsql stable set search_path = public, pg_temp
as $$ begin if not aix_on(p_app) then raise exception 'The team left this app out for AIs. Its page on the website still works.'; end if; end; $$;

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
  select coalesce(jsonb_object_agg(w, coalesce(v, '')), '{}') from (select n, w, case k
      when 'starts_at' then ai_when((x #>> '{}')::timestamptz) when 'ends_at' then ai_when((nullif(x #>> '{}', ''))::timestamptz)
      when 'category_id' then (select name from ev_categories where id::text = x #>> '{}') when 'invite' then aix_ev_invited(x)
      when 'host_id' then aix_name(aix_id(x #>> '{}')) when 'cohosts' then (select string_agg(aix_name(aix_id(c)), ', ') from aix_texts(x) c)
      when 'questions' then (select string_agg((q ->> 'label') || ' (' || concat_ws(', ', case q ->> 'type' when 'check' then 'yes or no' when 'select' then 'one of: ' || (select string_agg(c, ', ') from jsonb_array_elements_text(q -> 'options') c) else q ->> 'type' end, case when (q ->> 'required')::boolean then 'needed' end) || ')', '; ' order by o) from jsonb_array_elements(x) with ordinality y(q, o))
      when 'ask_rsvp' then aix_yes((x #>> '{}')::boolean) when 'allow_walkins' then aix_yes((x #>> '{}')::boolean) when 'remind_hour' then aix_yes((x #>> '{}')::boolean)
      else x #>> '{}' end as v
    from (values (1, 'title', 'Title'), (2, 'starts_at', 'Starts'), (3, 'ends_at', 'Ends'), (4, 'location', 'Place'), (5, 'category_id', 'Category'), (6, 'invite', 'Invited'), (7, 'host_id', 'Host'), (8, 'cohosts', 'Co-hosts'),
      (9, 'notes', 'Notes'), (10, 'teams_link', 'Teams link'), (11, 'ask_rsvp', 'Asks who is coming'), (12, 'allow_walkins', 'Others may walk in'), (13, 'remind_hour', 'Reminder an hour before'), (14, 'late_after_min', 'Late after (minutes)'), (15, 'questions', 'Sign-in questions')) f(n, k, w),
      lateral (select p -> k as x) y where p ? k) z;
$$;
create or replace function public.aix_says_rows(p jsonb, p_before jsonb default null)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select coalesce(jsonb_agg(x order by k, n), '[]') from jsonb_each_text(p) y(k, v), jsonb_array_elements(case when p_before is null then aix_row(k, v) else aix_change(k, p_before ->> k, v) end) with ordinality z(x, n) $$;
/** Who is invited or asked, with ids for names: kept until the yes. */
create or replace function public.aix_ev_invite_ids(p jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  if (p ->> 'everyone')::boolean and p - 'everyone' <> '{}' then raise exception 'Everyone includes the others. Send only everyone.'; end if;
  return aix_people_ids(p, 'people') || jsonb_strip_nulls(jsonb_build_object('divisions', (select jsonb_agg(aix_div(x)) from aix_texts(p -> 'divisions') x), 'subsystems', (select jsonb_agg(aix_sub(x)) from aix_texts(p -> 'subsystems') x), 'positions', (select jsonb_agg(aix_role(x)) from aix_texts(p -> 'positions') x)));
end;
$$;
create or replace function public.aix_ev_ids(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select aix_people_ids(a, 'host', 'cohosts', 'must_come') || jsonb_strip_nulls(jsonb_build_object('invite', case when a ? 'invite' then aix_ev_invite_ids(a -> 'invite') end, 'ask', case when a ? 'ask' then aix_ev_invite_ids(a -> 'ask') end, 'category', case when coalesce(a ->> 'category', '') <> '' then aix_ev_category(a ->> 'category') end))
  );
end;
$$;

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
  perform ai_team_only();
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
  perform ai_team_only();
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

/** One person at one event, as orders/js/events/core.js standing() says it (tests/aiEvents.test.mjs compares the two). */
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
  perform ai_team_only();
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

/** Attendance rates by person, event, division, subsystem or month: the sums of orders/js/events/stats.js (tests/aiEvents.test.mjs compares them). A person who may not see attendance gets their own. */
create or replace function public.aix_events_rates(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  v_all boolean := ev_sees_all(); v_by text := coalesce(a ->> 'by', 'person'); v jsonb; v_kinds text := coalesce(a ->> 'count', 'events'); v_cat uuid := aix_ev_category(a ->> 'category');
  v_who uuid := case when v_all then case when a ? 'person' then ai_person(a ->> 'person') end else auth.uid() end;
  v_div uuid := case when a ? 'division' then aix_div(a ->> 'division') end; v_sub uuid := case when a ? 'subsystem' then aix_sub(a ->> 'subsystem') end; v_from date := (a ->> 'from')::date; v_to date := (a ->> 'to')::date;
begin
  perform ai_team_only();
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
  perform ai_team_only();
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
  perform ai_team_only();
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

/** The best times of a poll, ranked as orders/js/events/slots.js bestTimes() does (tests/aiEvents.test.mjs compares them): who must come first, then most free, most maybe, earliest. */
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
  perform ai_team_only();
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
  perform ai_team_only();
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
  perform ai_team_only();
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
  perform ai_team_only();
  if a ? 'poll' then select * into p from ev_polls where id = aix_ev_id('poll', a ->> 'poll'); end if;
  perform ev_save_poll(p.id, aix_ev_poll_fields(a - 'note', p) || '{"notify": true}');
  return '{}';
end;
$$;
create or replace function public.aix_ev_poll_says(n jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select jsonb_build_object('Title', n ->> 'title', 'Days', coalesce((select string_agg(d, ', ') from aix_texts(n -> 'dates') d), ''), 'Hours', aix_clock((n ->> 'day_start')::int) || ' to ' || aix_clock((n ->> 'day_end')::int), 'Steps', coalesce(n ->> 'slot_min', '30') || ' minutes', 'Meeting', (n ->> 'length_min') || ' minutes', 'Asked', aix_ev_invited(n -> 'invite'), 'Answer by', coalesce(ai_when((n ->> 'deadline')::timestamptz), ''), 'Notes', coalesce(n ->> 'notes', ''),
  'Has to come', coalesce((select string_agg(aix_name(aix_id(x)), ', ') from aix_texts(n -> 'required') x), ''), 'Co-organizers', coalesce((select string_agg(aix_name(aix_id(x)), ', ') from aix_texts(n -> 'cohosts') x), ''), '"Maybe" can be answered', coalesce(aix_yes((n ->> 'allow_maybe')::boolean), ''), 'Everyone sees who answered what', coalesce(aix_yes((n ->> 'names_visible')::boolean), '')) $$;
create or replace function public.aix_events_email_poll_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare p ev_polls; v jsonb; n jsonb; v_who jsonb;
begin
  perform ai_team_only();
  if a ? 'poll' then select * into p from ev_polls where id = aix_ev_id('poll', a ->> 'poll'); end if;
  v := aix_ev_poll_fields(a - 'note', p);
  n := case when p.id is null then '{"day_start": 960, "day_end": 1260, "length_min": 60}' else aix_ev_poll_form(p) end || v;
  v_who := ai_invite_names(n -> 'invite', array(select user_id from ev_poll_invitees where poll_id = p.id));
  if v_who = '[]' then raise exception 'Nobody new is asked by this, so nobody would be emailed. Use events_save_poll.'; end if;
  return jsonb_build_object('title', case when p.id is null then 'Make this poll and email the people asked?' else 'Save this poll and email the people newly asked?' end, 'yes', 'Save and email them', 'name', n ->> 'title', 'link', case when p.id is not null then 'events/#/events/poll/' || p.id end,
    'rows', case when p.id is null then aix_says_rows(aix_ev_poll_says(n)) else (select aix_says_rows(jsonb_object_agg(k, x), aix_ev_poll_says(aix_ev_poll_form(p))) from jsonb_each_text(aix_ev_poll_says(n)) y(k, x) where x is distinct from aix_ev_poll_says(aix_ev_poll_form(p)) ->> k) end,
    'items', v_who, 'warning', aix_told('An email goes to ' || jsonb_array_length(v_who) || ' ' || case jsonb_array_length(v_who) when 1 then 'person' else 'people' end || ': the names below.'), 'print', to_jsonb(p), 'fields', aix_ev_ids(a) || case when p.id is not null then jsonb_build_object('poll', p.id) else '{}' end) || case when p.id is not null then jsonb_build_object('record', jsonb_build_object('table', 'ev_polls', 'id', p.id)) else '{}' end;
end;
$$;

-- ---- Making and changing events ----

/** Its reminder would go out right away: the site emails everybody invited who hasn't said no as soon as an event with the reminder on starts within the hour (evx_remind_hour). */
create or replace function public.aix_ev_soon(p jsonb)
returns boolean language sql stable set search_path = public, pg_temp
as $$ select coalesce((p ->> 'remind_hour')::boolean, false) and (p ->> 'starts_at')::timestamptz > now() and (p ->> 'starts_at')::timestamptz <= now() + interval '1 hour' $$;
create or replace function public.aix_ev_soon_says(p jsonb)
returns text language sql stable set search_path = public, pg_temp
as $$ select case when aix_ev_soon(p) then ' ' || aix_told('It starts within the hour with its reminder on, so everybody invited who hasn''t said no gets the reminder by email in the next minutes too.') else '' end $$;
create or replace function public.aix_events_save(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare e ev_events; v jsonb; r jsonb; v_was jsonb; v_tell text := '';
begin
  perform ai_team_only();
  if a ? 'event' then
    select * into e from ev_events where id = aix_ev_id('event', a ->> 'event');
    v := ai_changed(aix_ev_form(e), a ->> 'version', aix_ev_fields(a, e), 'The event ' || e.title); v_was := v -> 'was';
    if e.cancelled_at is null and v_was ?| array['starts_at', 'remind_hour', 'invite'] and aix_ev_soon(aix_ev_form(e) || (select jsonb_object_agg(k, v -> 'save' -> k) from jsonb_object_keys(v_was) k)) then raise exception 'It would start within the hour with its reminder on, so people would get an email. Use events_save_and_tell, or turn remind_hour_before off.'; end if;
    r := ev_save_event(e.id, (select jsonb_object_agg(k, v -> 'save' -> k) from jsonb_object_keys(v_was) k) || '{"notify": false}');
    if v_was ?| array['starts_at', 'ends_at', 'location'] and e.starts_at > now() then v_tell := ' Nobody was told that it moved: events_save_and_tell does that next time, a comment tells people too.'; end if;
    return jsonb_build_object('done', 'Saved "' || (r ->> 'title') || '".' || v_tell, 'was', aix_ev_says(v_was), 'link', ai_url('events/#/events/e/' || e.id));
  end if;
  if aix_ev_soon(aix_ev_fields(a, null)) then raise exception 'It starts within the hour with its reminder on, so people would get an email. Use events_save_and_tell, or leave remind_hour_before out.'; end if;
  r := ev_save_event(null, aix_ev_fields(a, null) || '{"notify": false}');
  return jsonb_build_object('done', 'Made the event "' || (r ->> 'title') || '", ' || ai_when((r ->> 'starts_at')::timestamptz) || '. The people invited see it in Events; nobody was emailed.', 'id', r ->> 'id', 'link', ai_url('events/#/events/e/' || (r ->> 'id')));
end;
$$;

create or replace function public.aix_events_save_and_tell(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare e ev_events;
begin
  perform ai_team_only();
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
  perform ai_team_only();
  if a ? 'event' then select * into e from ev_events where id = aix_ev_id('event', a ->> 'event'); end if;
  v := aix_ev_fields(a - 'note', e);
  n := case when e.id is null then v else aix_ev_form(e) || v end;
  v_new := ai_invite_names(n -> 'invite', array(select user_id from ev_invitees where event_id = e.id));
  v_moved := e.id is not null and (n ->> 'starts_at' is distinct from to_jsonb(e.starts_at) #>> '{}' or n ->> 'ends_at' is distinct from to_jsonb(e.ends_at) #>> '{}' or n ->> 'location' is distinct from e.location);
  if v_moved then select coalesce(jsonb_agg(aix_name(i.user_id) || ' (it moved)' order by aix_name(i.user_id)), '[]') into v_still from ev_invitees i where i.event_id = e.id and i.user_id <> auth.uid() and not i.excused
    and not exists (select 1 from ev_rsvps r where r.event_id = e.id and r.user_id = i.user_id and r.answer = 'no'); end if;
  v_items := v_new || v_still;
  if v_items = '[]' and not (aix_ev_soon(n) and (e.id is null or n is distinct from aix_ev_form(e))) then raise exception 'Nobody new is invited and nothing moved, so nobody would be told. Use events_save.'; end if;
  return jsonb_strip_nulls(jsonb_build_object('title', case when e.id is null then 'Make this event and email the people invited?' else 'Change this event and tell people?' end, 'yes', 'Save and tell them', 'name', n ->> 'title', 'link', case when e.id is not null then 'events/#/events/e/' || e.id end,
    'rows', case when e.id is null then aix_says_rows(aix_ev_says(v)) else aix_says_rows(aix_ev_says(v) , aix_ev_says(aix_ev_form(e))) end, 'items', v_items,
    'warning', btrim(case when v_items <> '[]' then aix_told('A message goes to ' || jsonb_array_length(v_items) || ' ' || case jsonb_array_length(v_items) when 1 then 'person' else 'people' end || ': the names below.') else '' end || aix_ev_soon_says(n)), 'print', case when e.id is not null then ai_version(aix_ev_form(e)) end,
    'record', case when e.id is not null then jsonb_build_object('table', 'ev_events', 'id', e.id) end, 'fields', aix_ev_ids(a) || case when e.id is not null then jsonb_build_object('event', e.id) else '{}' end));
end;
$$;

create or replace function public.aix_events_cancel(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform ev_save_event(aix_ev_id('event', a ->> 'event'), jsonb_build_object('cancelled', not coalesce((a ->> 'bring_back')::boolean, false), 'cancel_note', case when coalesce((a ->> 'bring_back')::boolean, false) then '' else coalesce(a ->> 'reason', '') end)); return '{}'; end; $$;
create or replace function public.aix_events_cancel_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e ev_events; v_back boolean := coalesce((a ->> 'bring_back')::boolean, false);
begin
  perform ai_team_only();
  select * into e from ev_events where id = aix_ev_id('event', a ->> 'event');
  if v_back then perform aix_not_with(a, '{reason}', 'bring_back'); end if;
  if (e.cancelled_at is not null) <> v_back then raise exception '"%" is %.', e.title, case when v_back then 'not cancelled' else 'already cancelled' end; end if;
  return jsonb_build_object('title', case when v_back then 'Bring this event back?' else 'Cancel this event?' end, 'yes', case when v_back then 'Bring it back' else 'Cancel the event' end, 'name', e.title, 'link', 'events/#/events/e/' || e.id, 'before', case when v_back then 'Cancelled' else 'On' end, 'after', case when v_back then 'On again' else 'Cancelled' end,
    'rows', aix_rows('When', ai_when(e.starts_at), 'Place', e.location, 'Invited', (select count(*)::text from ev_invitees where event_id = e.id), 'Reason people see', case when not v_back then a ->> 'reason' end),
    'warning', case when coalesce(e.ends_at, e.starts_at + interval '6 hours') > now() then aix_told('Everyone invited is told.') end, 'record', jsonb_build_object('table', 'ev_events', 'id', e.id), 'print', ai_version(aix_ev_form(e)), 'fields', a || jsonb_build_object('event', e.id));
end;
$$;

create or replace function public.aix_events_remind(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform ev_ask_again(aix_ev_id('event', a ->> 'event')); return '{}'; end; $$;
create or replace function public.aix_events_remind_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e ev_events; v jsonb;
begin
  perform ai_team_only();
  select * into e from ev_events where id = aix_ev_id('event', a ->> 'event');
  if not ev_runs(e.id) then raise exception 'Only the event''s host, its co-hosts or an Admin can do that.'; end if;
  select coalesce(jsonb_agg(aix_name(i.user_id) order by aix_name(i.user_id)), '[]') into v from ev_invitees i where i.event_id = e.id and not i.excused and i.user_id <> auth.uid() and is_member(i.user_id) and not exists (select 1 from ev_rsvps r where r.event_id = e.id and r.user_id = i.user_id);
  return jsonb_build_object('title', 'Remind the people who haven''t answered?', 'yes', 'Remind them', 'name', e.title, 'link', 'events/#/events/e/' || e.id, 'rows', aix_rows('When', ai_when(e.starts_at), 'No answer yet', jsonb_array_length(v) || ' people'), 'items', v,
    'warning', aix_told('They are asked in their Inbox and by email. Once a day at most.'), 'record', jsonb_build_object('table', 'ev_events', 'id', e.id), 'fields', a || jsonb_build_object('event', e.id));
end;
$$;

/** The same event every week up to a day, as orders/js/events/slots.js weeklyTimes() makes it (compared in tests/aiEvents.test.mjs). */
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
  perform ai_team_only();
  perform ev_save_repeat(v || jsonb_build_object('notify', coalesce((a ->> 'email')::boolean, false)), (select jsonb_agg(x - 'day') from jsonb_array_elements(aix_ev_weekly((v ->> 'starts_at')::timestamptz, (v ->> 'ends_at')::timestamptz, (a ->> 'until')::date, coalesce(a -> 'skip', '[]'))) x));
  return '{}';
end;
$$;
create or replace function public.aix_events_repeat_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := aix_ev_fields(a - array['note', 'until', 'skip', 'email'], null); t jsonb; v_mail boolean := coalesce((a ->> 'email')::boolean, false);
begin
  perform ai_team_only();
  t := aix_ev_weekly((v ->> 'starts_at')::timestamptz, (v ->> 'ends_at')::timestamptz, (a ->> 'until')::date, coalesce(a -> 'skip', '[]'));
  if (v ->> 'starts_at')::timestamptz <= now() then raise exception 'The first date, %, is in the past. Give a start that is still to come.', ai_when((v ->> 'starts_at')::timestamptz); end if;
  if t = '[]' then raise exception 'There is no date left in that.'; end if;
  return jsonb_build_object('title', 'Make this event every week?', 'yes', 'Make ' || jsonb_array_length(t) || case jsonb_array_length(t) when 1 then ' event' else ' events' end, 'name', v ->> 'title', 'rows', aix_says_rows(aix_ev_says(v)) || aix_rows('Every week until', to_char((a ->> 'until')::date, 'FMMon FMDD, YYYY'), 'Not on', (select string_agg(to_char(aix_day(d), 'FMMon FMDD, YYYY'), ', ') from aix_texts(a -> 'skip') d)), 'fields', aix_ev_ids(a),
    'items', (select jsonb_agg(ai_when((x ->> 'starts_at')::timestamptz) order by x ->> 'starts_at') from jsonb_array_elements(t) x), 'warning', nullif(concat_ws(' ', case when v_mail then aix_told('One email goes to the ' || jsonb_array_length(ai_invite_names(v -> 'invite')) || ' people invited.') end, case when jsonb_array_length(t) = 26 then 'At most 26 at once: later weeks are made separately.' end, nullif(btrim(aix_ev_soon_says(v || (t -> 0))), '')), ''));
end;
$$;

create or replace function public.aix_events_delete(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := aix_ev_id(a ->> 'kind', a ->> 'id');
begin
  perform ai_team_only();
  case a ->> 'kind' when 'event' then perform ev_delete_event(v_id); when 'poll' then perform ev_delete_poll(v_id); when 'shift' then perform ev_delete_shift(v_id); else perform ev_delete_schedule(v_id); end case;
  return '{}';
end;
$$;
create or replace function public.aix_events_delete_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare k text := a ->> 'kind'; v_id uuid := aix_ev_id(k, a ->> 'id'); e ev_events; p ev_polls; s ev_schedules; v jsonb;
begin
  perform ai_team_only();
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
  perform ai_team_only();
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
  perform ai_team_only();
  execute format('select title, invite from %I where id = $1', case k when 'event' then 'ev_events' when 'poll' then 'ev_polls' else 'ev_schedules' end) into t, v using v_id;
  if v_do = 'on' and coalesce((v ->> 'link')::boolean, false) then raise exception 'The link is on already: it is on its page, to copy and share.'; end if;
  if v_do <> 'on' and not coalesce((v ->> 'link')::boolean, false) then raise exception 'There is no invite link: it is off.'; end if;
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
  perform ai_team_only();
  return jsonb_build_object('done', case when (v ->> 'joined')::boolean then 'Joined "' else 'They were already invited to "' end || (v ->> 'title') || '".', 'kind', v ->> 'kind', 'id', v ->> 'id');
end;
$$;

-- ---- At the event ----

create or replace function public.aix_events_check_in(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := coalesce((select id from ev_events where id = aix_id(a ->> 'event') and kind = 'shift'), aix_ev_id('event', a ->> 'event')); e ev_events; x text; u uuid; v_do text := a ->> 'action'; v_done text[] := '{}'; v_not text[] := '{}';
begin
  perform ai_team_only();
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
as $$ declare v_id uuid := aix_ev_id('event', a ->> 'event'); begin perform ai_team_only(); perform ev_set_excused_many(v_id, aix_ev_not_there(v_id), true, coalesce(a ->> 'reason', '')); return '{}'; end; $$;
create or replace function public.aix_events_excuse_rest_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e ev_events; v uuid[];
begin
  perform ai_team_only();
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
  perform ai_team_only();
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
  perform ai_team_only();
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
  perform ai_team_only();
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
  perform ai_team_only();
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
  perform ai_team_only();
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
  perform ai_team_only();
  select * into e from ev_events where id = aix_ev_id('shift', a ->> 'shift'); v_who := aix_ev_on_it(e.id);
  perform aix_not_with(a, case k when 'cancel' then '{start,end}'::text[] when 'move' then '{reason}' else '{start,end,reason}' end, k);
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
begin perform ai_team_only(); return jsonb_build_object('done', 'Copied as "' || (r ->> 'title') || '", a draft with the same shifts and nobody on them.', 'id', r ->> 'id', 'link', ai_url('events/#/events/s/' || (r ->> 'id'))); end;
$$;

create or replace function public.aix_events_assign(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare e ev_events; f ev_events; u uuid := ai_person(a ->> 'person'); c ev_commitments; r ev_shift_roles; k text := a ->> 'action'; v jsonb; v_n int; v_draft boolean;
begin
  perform ai_team_only();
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

/** Who could take which open shift: the choosing of orders/js/events/shifts.js suggest() (compared in tests/aiEvents.test.mjs). People free, allowed, under their most and not twice at once; fairest spread first. */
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
  perform ai_team_only();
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
  perform ai_team_only();
  if a ->> 'what' = 'suggestions' then perform ev_publish_proposals(v_id); else perform ev_publish_schedule(v_id, case a ->> 'what' when 'publish' then 'published' when 'reopen' then 'published' when 'close' then 'closed' else 'draft' end, coalesce((a ->> 'email')::boolean, false)); end if;
  return '{}';
end;
$$;
create or replace function public.aix_events_publish_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare s ev_schedules; k text := a ->> 'what'; v jsonb := '[]'; v_mail boolean := coalesce((a ->> 'email')::boolean, false);
begin
  perform ai_team_only();
  select * into s from ev_schedules where id = aix_ev_id('schedule', a ->> 'schedule');
  if not ev_runs_schedule(s.id) then raise exception 'Only the schedule''s organizers or an Admin can do that.'; end if;
  if k <> 'publish' then perform aix_not_with(a, '{email}', k); end if;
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
  perform ai_team_only();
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
  perform ai_team_only();
  select * into p from ev_polls where id = aix_ev_id('poll', a ->> 'poll');
  if v_start is null then raise exception 'Give the start, like 2027-03-31 18:00.'; end if;
  return jsonb_build_object('title', 'Make the event at this time?', 'yes', 'Make it and tell people', 'name', coalesce(nullif(btrim(a ->> 'title'), ''), p.title), 'link', 'events/#/events/poll/' || p.id, 'rows', aix_rows('When', ai_when(v_start) || ' to ' || ai_when(v_start + make_interval(mins => coalesce((a ->> 'minutes')::int, p.length_min))), 'Place', a ->> 'place', 'Invited', aix_ev_invited(p.invite), 'Answers so far', (ev_poll_results(p.id) ->> 'answered') || ' of ' || (ev_poll_results(p.id) ->> 'invited')),
    'warning', aix_told('The poll closes and everybody asked is told.'), 'record', jsonb_build_object('table', 'ev_polls', 'id', p.id), 'fields', a || jsonb_build_object('poll', p.id));
end;
$$;

create or replace function public.aix_events_setup(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select jsonb_build_object('categories', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'color', color) order by sort), '[]') from ev_categories where archived_at is null),
    'lists_of_people', (select coalesce(jsonb_agg(jsonb_build_object('name', l.name, 'by', aix_name(l.created_by), 'people', (select jsonb_agg(aix_name(m.user_id) order by aix_name(m.user_id)) from ev_list_members m where m.list_id = l.id)) order by l.name), '[]') from ev_lists l where l.archived_at is null),
    'question_sets', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'questions', aix_ev_asks(questions)) order by name), '[]') from ev_templates where archived_at is null),
    'schedule_templates', (select coalesce(jsonb_agg(title order by title), '[]') from ev_schedules where is_template))
  );
end;
$$;
create or replace function public.aix_events_save_setup(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare k text := a ->> 'kind'; n text := btrim(a ->> 'name'); v_id uuid; v jsonb := '{}'; v_was jsonb;
begin
  perform ai_team_only();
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

-- ---- People and roles --------------------------------------------------------------------------------------------------------

/** Anybody with an account: on the team, waiting to join, or gone. By full name, email or id; somebody on the team first. */
create or replace function public.aix_anyone(p text)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare k text := lower(btrim(coalesce(p, ''))); v uuid[];
begin
  if k = 'me' then return auth.uid(); end if;
  select array_agg(id) into v from profiles where deleted_at is null and is_member(id) and (lower(email) = k or lower(btrim(full_name)) = k or id::text = k);
  if v is null then select array_agg(id) into v from profiles where deleted_at is null and (lower(email) = k or lower(btrim(full_name)) = k or id::text = k); end if;
  if v is null then raise exception 'Nobody here is called "%". people_find has the full names.', left(p, 80); end if;
  if cardinality(v) > 1 then raise exception 'More than one person is called "%". Use their email.', left(p, 80); end if;
  return v[1];
end;
$$;
create or replace function public.aix_roles_of(p uuid)
returns text[] language sql stable set search_path = public, pg_temp
as $$ select coalesce(array_agg(role order by role), '{}') from profile_roles where user_id = p $$;
create or replace function public.aix_role_names(p text[])
returns text language sql stable set search_path = public, pg_temp
as $$ select coalesce((select string_agg(label, ', ' order by sort, key) from roles where key = any(p) and (key <> 'member' or p <@ array['member'])), 'Member') $$;
/** "Battery (main, leads it), Mechanical" */
create or replace function public.aix_places(p uuid)
returns text language sql stable set search_path = public, pg_temp
as $$ select string_agg(coalesce(s.name, d.name) || case when o.main and o.leads then ' (main, leads it)' when o.main then ' (main)' when o.leads then ' (leads it)' else '' end, ', ' order by o.main desc, coalesce(s.name, d.name))
  from person_org o join org_divisions d on d.id = o.division_id left join org_subsystems s on s.id = o.subsystem_id where o.user_id = p $$;
/** What set_person_org takes, from names: added to, or taken from, what they are in now. "leads" is never sent, so it stays as it is. */
create or replace function public.aix_places_after(p_user uuid, a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb; t text; o jsonb;
begin
  if a ? 'places' then return a -> 'places'; end if;   -- worked out when it was prepared
  select coalesce(jsonb_agg(jsonb_build_object('division_id', division_id, 'subsystem_id', subsystem_id, 'main', main) order by main desc, id), '[]') into v from person_org where user_id = p_user;
  for t in select * from aix_texts(a -> 'leave') loop
    o := ai_org(t);
    if not exists (select 1 from jsonb_array_elements(v) x where case when o ? 'division' then x ->> 'division_id' = o ->> 'division' and x ->> 'subsystem_id' is null else x ->> 'subsystem_id' = o -> 'subs' ->> 0 end) then raise exception '% isn''t in %.', aix_name(p_user), o ->> 'name'; end if;
    select coalesce(jsonb_agg(x), '[]') into v from jsonb_array_elements(v) x where not case when o ? 'division' then x ->> 'division_id' = o ->> 'division' and x ->> 'subsystem_id' is null else x ->> 'subsystem_id' = o -> 'subs' ->> 0 end;
  end loop;
  for t in select * from aix_texts(a -> 'join') union all select a ->> 'main' where coalesce(a ->> 'main', '') <> '' loop
    o := ai_org(t);
    if not exists (select 1 from jsonb_array_elements(v) x where case when o ? 'division' then x ->> 'division_id' = o ->> 'division' and x ->> 'subsystem_id' is null else x ->> 'subsystem_id' = o -> 'subs' ->> 0 end) then
      v := v || case when o ? 'division' then jsonb_build_object('division_id', o -> 'division', 'subsystem_id', null, 'main', false)
        else jsonb_build_object('division_id', (select division_id from org_subsystems where id = (o -> 'subs' ->> 0)::uuid), 'subsystem_id', o -> 'subs' -> 0, 'main', false) end;
    end if;
  end loop;
  if coalesce(a ->> 'main', '') <> '' then
    o := ai_org(a ->> 'main');
    select jsonb_agg(x || jsonb_build_object('main', case when o ? 'division' then x ->> 'division_id' = o ->> 'division' and x ->> 'subsystem_id' is null else x ->> 'subsystem_id' = o -> 'subs' ->> 0 end)) into v from jsonb_array_elements(v) x;
  end if;
  return v;
end;
$$;
create or replace function public.aix_places_say(p jsonb)
returns text language sql stable set search_path = public, pg_temp
as $$ select coalesce(string_agg(coalesce((select name from org_subsystems where id = (x ->> 'subsystem_id')::uuid), (select name from org_divisions where id = (x ->> 'division_id')::uuid)) || case when (x ->> 'main')::boolean then ' (main)' else '' end, ', ' order by (x ->> 'main')::boolean desc, n), 'Nowhere')
  from jsonb_array_elements(p) with ordinality y(x, n) $$;

/** The role that leads subsystems: eval_seed_key('subsystem_lead'), which people can't call (compared in tests/aiPeople.test.mjs). */
create or replace function public.aix_lead_role()
returns text language sql stable set search_path = public, pg_temp
as $$ select coalesce((select key from roles where key = 'subsystem_lead'), (select key from roles where lower(trim(label)) = 'subsystem lead' and key not in ('guest', 'alumni') order by sort, key limit 1)) $$;
/**
 * Who leads the places somebody is newly put in, and whether this person becomes a lead: as set_person_org does it. Somebody with the lead role who leads nothing yet
 * leads the first subsystem somebody else puts them in. p_role: they have the role by then; p_given: it is given together with this.
 */
create or replace function public.aix_lead_rows(p_user uuid, p_places jsonb, p_role boolean, p_given boolean default false)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare r record; v jsonb := '[]'; v_was text; v_free boolean := p_role and not exists (select 1 from person_org where user_id = p_user and leads); v_one uuid;
begin
  if v_free and p_given then   -- the role alone makes them lead the only place they are in
    select (array_agg(o.subsystem_id))[1] into v_one from person_org o join org_subsystems s on s.id = o.subsystem_id and s.archived_at is null where o.user_id = p_user having count(*) = 1;
    if v_one is not null then v_free := false; end if;
  end if;
  for r in select s.id, s.name from (select v_one as id, 0 as n where v_one is not null union all select (x ->> 'subsystem_id')::uuid, n from jsonb_array_elements(p_places) with ordinality y(x, n) where x ->> 'subsystem_id' is not null and not exists (select 1 from person_org o where o.user_id = p_user and o.subsystem_id = (x ->> 'subsystem_id')::uuid)) z join org_subsystems s on s.id = z.id order by z.n loop
    select string_agg(aix_name(user_id), ', ' order by aix_name(user_id)) into v_was from person_org where subsystem_id = r.id and leads and user_id <> p_user;
    if v_free or r.id = v_one then v := v || aix_change('Who leads ' || r.name, coalesce(v_was, 'Nobody'), concat_ws(', ', v_was, aix_name(p_user))); v_free := false;
    else v := v || aix_row('Who leads ' || r.name || ' already', coalesce(v_was, 'Nobody')); end if;
  end loop;
  return v;
end;
$$;
create or replace function public.aix_lead_warning(p_rows jsonb)
returns text language sql immutable set search_path = public, pg_temp
as $$ select coalesce((select ' They become a lead of ' || string_agg(substr(x ->> 0, 11), ', ') || ', because they have the lead role and lead nothing yet: they manage its Space from then on.' from jsonb_array_elements(p_rows) x where jsonb_array_length(x) = 3 having count(*) > 0), '') $$;

create or replace function public.aix_people_open(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare p profiles; v_season text := (select value ->> 'season' from app_settings where key = 'general'); v_roles text[]; v_att jsonb;
begin
  perform ai_team_only();
  select * into p from profiles where id = aix_anyone(a ->> 'person');
  v_roles := aix_roles_of(p.id);
  if aix_on('events') and is_member(p.id) and (p.id = auth.uid() or has_permission('events.attendance') or has_permission('site.admin')) then v_att := aix_events_rates(jsonb_build_object('person', p.id)) -> 'rates' -> 0; end if;
  return ai_lean(jsonb_build_object('person', aix_name(p.id), 'email', p.email, 'state', case when 'alumni' = any(v_roles) then 'not on the team any more' when not is_member(p.id) then 'waiting to join' end,
    'roles', aix_role_names(v_roles), 'subsystems', aix_places(p.id), 'joined', os_day(coalesce(p.accepted_at, p.created_at)),
    'open_work', case when aix_on('projects') then (select ai_lean(jsonb_build_object('count', count(*), 'overdue', count(*) filter (where due_date < os_day(now())), 'next', (select jsonb_agg(ai_lean(jsonb_build_object('key', key, 'title', title, 'due', due_date)) order by due_date nulls last, key) from (select key, title, due_date from pm_items where owner_id = p.id and archived_at is null and category <> 'done' order by due_date nulls last, key limit 5) x)))
      from pm_items where owner_id = p.id and archived_at is null and category <> 'done') end,
    'requests', case when aix_on('orders') then (select ai_lean(jsonb_build_object('count', count(*), 'this_season', count(*) filter (where season = v_season), 'last', (select jsonb_agg(jsonb_build_object('number', request_number, 'title', title, 'status', status) order by created_at desc) from (select * from requests where created_by = p.id order by created_at desc limit 5) x))) from requests where created_by = p.id) end,
    'shifts_coming', case when aix_on('events') then (select jsonb_agg(jsonb_build_object('shift', e.title, 'when', ai_when(e.starts_at)) order by e.starts_at) from ev_commitments c join ev_events e on e.id = c.event_id where c.user_id = p.id and c.status = 'confirmed' and e.cancelled_at is null and e.starts_at > now()) end,
    'attendance', v_att - 'person', 'parts_used', case when aix_on('inventory') then (select jsonb_agg(ai_lean(jsonb_build_object('part', i.name, 'how_many', m.qty, 'on', m.occurred_on)) order by m.created_at desc) from (select * from inventory_movements where actor_id = p.id and kind in ('consume', 'direct_use') and not reversal order by created_at desc limit 5) m join inventory_items i on i.id = m.item_id) end,
    'link', ai_url('people/#/people/' || p.id)));
end;
$$;

create or replace function public.aix_people_who_may(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_words text[] := ai_words(coalesce(a ->> 'q', '')); v jsonb; k text := case when a ? 'position' then aix_role(a ->> 'position') end;
begin
  perform ai_team_only();
  if k in ('guest', 'alumni') then   -- not on the team: nothing of what a Member may, and their names only for those who look after them
    return (select jsonb_build_object('position', r.label, 'on_the_team', false, 'may', (select coalesce(jsonb_agg(coalesce(p.label, x.permission) order by p.sort, x.permission), '[]') from role_permissions x left join permissions p on p.key = x.permission where x.role = k),
      'people', case when has_permission('users.manage') or k = 'guest' and has_permission('people.accept') then (select coalesce(jsonb_agg(aix_name(u.user_id) order by aix_name(u.user_id)), '[]') from profile_roles u where u.role = k) else to_jsonb('Only people who manage people see who they are.'::text) end) from roles r where r.key = k);
  end if;
  if a ? 'position' then
    return (select jsonb_build_object('position', r.label, 'may', (select coalesce(jsonb_agg(coalesce(p.label, x.permission) order by p.sort, x.permission), '[]') from (select distinct permission from role_permissions where role in (r.key, 'member')) x left join permissions p on p.key = x.permission),
      'people', (select coalesce(jsonb_agg(aix_name(u.user_id) order by aix_name(u.user_id)), '[]') from profile_roles u where u.role = r.key and is_member(u.user_id))) from roles r where r.key = k);
  end if;
  if v_words = '{}' then
    return jsonb_build_object('positions', (select jsonb_agg(ai_lean(jsonb_build_object('position', r.label, 'people', (select count(*) from profile_roles u where u.role = r.key and is_member(u.user_id)))) order by r.sort, r.label) from roles r where r.key not in ('guest', 'alumni')),
      'permissions', (select string_agg(label, ', ' order by sort, key) from permissions), 'note', 'Ask with q (like "approve") or position for who may do what.');
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('permission', p.label, 'means', p.description, 'positions', (select string_agg(r.label, ', ' order by r.sort, r.key) from role_permissions x join roles r on r.key = x.role where x.permission = p.key),
    'people', case when exists (select 1 from role_permissions where role = 'member' and permission = p.key) then '"Everyone on the team"'::jsonb else (select coalesce(jsonb_agg(distinct aix_name(u.user_id)), '[]') from profile_roles u join role_permissions x on x.role = u.role and x.permission = p.key where is_member(u.user_id)) end, 'of', p.of) order by p.sort, p.key), '[]') into v
  from (select *, count(*) over () as of from permissions where ai_has(key || ' ' || label || ' ' || coalesce(description, ''), v_words) order by sort, key limit 50) p;
  return ai_list('permissions', v, a);
end;
$$;

/** One of this person's roles, or one whose notes they may read: "Treasurer", "Battery lead". {role, sub, label} */
create or replace function public.aix_position(p text, p_any boolean default false)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := my_role_notes(); r jsonb;
begin
  select x into r from jsonb_array_elements(case when p_any then (v -> 'mine') || (v -> 'all') else (v -> 'mine') end) x where ai_plain_key(x ->> 'label') = ai_plain_key(p) limit 1;
  if r is null then raise exception 'There is no role called "%" with notes for this person. There are: %.', left(p, 60), coalesce((select string_agg(distinct x ->> 'label', ', ') from jsonb_array_elements(case when p_any then (v -> 'mine') || (v -> 'all') else (v -> 'mine') end) x), 'none'); end if;
  return r;
end;
$$;
create or replace function public.aix_people_role_notes(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare r jsonb; v jsonb;
begin
  perform ai_team_only();
  if not a ? 'role' then
    v := my_role_notes();
    return ai_lean(jsonb_build_object('own_roles', (select jsonb_agg(ai_lean(jsonb_build_object('role', x -> 'label', 'has_it_now', x -> 'holds', 'own_notes_written', x -> 'written', 'finish_until', os_day((x ->> 'until')::timestamptz), 'notes_from_others', nullif(x ->> 'others', '0')::int))) from jsonb_array_elements(v -> 'mine') x),
      'every_role_with_notes', (select jsonb_agg(jsonb_build_object('role', x -> 'label', 'notes', x -> 'notes')) from jsonb_array_elements(v -> 'all') x))) || jsonb_build_object('note', 'Ask with a role to read its notes.');
  end if;
  r := aix_position(a ->> 'role', true);
  v := role_notes_of(r ->> 'role', aix_id(r ->> 'sub'));
  return ai_lean(jsonb_build_object('role', v -> 'label', 'who_has_it', v -> 'holders', 'may_write', v -> 'may_write', 'finish_until', os_day((v ->> 'until')::timestamptz),
    'own_notes', case when jsonb_typeof(v -> 'mine') = 'object' then ai_lean(jsonb_build_object('season', v -> 'mine' -> 'season', 'unfinished', v -> 'mine' -> 'unfinished', 'every_year', v -> 'mine' -> 'yearly', 'contacts', v -> 'mine' -> 'contacts', 'do_differently', v -> 'mine' -> 'differently', 'version', ai_version(v -> 'mine'))) end,
    'from_others', (select jsonb_agg(ai_lean(jsonb_build_object('season', x -> 'season', 'by', x -> 'by', 'unfinished', x -> 'unfinished', 'every_year', x -> 'yearly', 'contacts', x -> 'contacts', 'do_differently', x -> 'differently'))) from jsonb_array_elements(v -> 'notes') x),
    'link', ai_url('account/#/account/notes/' || (r ->> 'role') || case when r ->> 'sub' <> '' then '/' || (r ->> 'sub') else '' end)));
end;
$$;
create or replace function public.aix_people_save_role_notes(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare r jsonb := aix_position(a ->> 'role'); v jsonb; v_mine jsonb; v_new jsonb; v_was jsonb;
begin
  perform ai_team_only();
  v := role_notes_of(r ->> 'role', aix_id(r ->> 'sub'));
  if not (v ->> 'may_write')::boolean then raise exception 'You can only write notes for a role you have, or for 30 days after you hand it over.'; end if;
  v_mine := case when jsonb_typeof(v -> 'mine') = 'object' then v -> 'mine' end;
  v_new := (select coalesce(jsonb_object_agg(case k when 'every_year' then 'yearly' when 'do_differently' then 'differently' else k end, x), '{}') from jsonb_each(a) y(k, x) where k in ('unfinished', 'every_year', 'contacts', 'do_differently'));
  if v_new = '{}' then raise exception 'Say what to write: unfinished, every_year, contacts or do_differently.'; end if;
  if v_mine is not null then
    v_new := ai_changed(v_mine, a ->> 'version', v_new, 'Your notes for ' || (r ->> 'label'));
    v_was := v_new -> 'was'; v_new := v_new -> 'save';
  end if;
  perform save_role_note(r ->> 'role', aix_id(r ->> 'sub'), v_new, (v_mine ->> 'written_at')::timestamptz);
  return ai_lean(jsonb_build_object('done', 'Notes for ' || (r ->> 'label') || ' saved. Whoever has the role next can read them.', 'was', v_was));
end;
$$;

create or replace function public.aix_people_my_subsystems(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v jsonb := aix_places_after(auth.uid(), a); v_was text := aix_places(auth.uid());
begin
  perform ai_team_only();
  if cardinality(array(select aix_texts(a -> 'join'))) + cardinality(array(select aix_texts(a -> 'leave'))) = 0 and coalesce(a ->> 'main', '') = '' then raise exception 'Say which to join, leave, or make the main one.'; end if;
  if exists (select 1 from person_org o where o.user_id = auth.uid() and o.leads and not exists (select 1 from jsonb_array_elements(v) x where x ->> 'subsystem_id' = o.subsystem_id::text)) then
    raise exception 'They lead that subsystem. Hand the role over first (people_hand_over_role).';
  end if;
  perform set_person_org(auth.uid(), v);
  return ai_lean(jsonb_build_object('done', 'They are now in: ' || coalesce(aix_places(auth.uid()), 'no subsystem') || '. The leads of a new one are told.', 'was', coalesce(v_was, 'no subsystem')));
end;
$$;

create or replace function public.aix_people_set_subsystems(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform set_person_org(ai_person(a ->> 'person'), aix_places_after(ai_person(a ->> 'person'), a)); return '{}'; end; $$;
create or replace function public.aix_people_set_subsystems_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare u uuid := ai_person(a ->> 'person'); v jsonb := aix_places_after(u, a); v_lead jsonb := aix_lead_rows(u, v, aix_lead_role() = any(aix_roles_of(u)));
begin
  perform ai_team_only();
  if u = auth.uid() then raise exception 'For themselves, use people_my_subsystems.'; end if;
  return jsonb_build_object('title', 'Change their subsystems?', 'yes', 'Change them', 'name', aix_name(u), 'link', 'people/#/people/' || u, 'before', coalesce(aix_places(u), 'Nowhere'), 'after', aix_places_say(v), 'rows', v_lead,
    'warning', 'Being in a subsystem gives access to its Space.' || aix_lead_warning(v_lead) || case when exists (select 1 from person_org o where o.user_id = u and o.leads and not exists (select 1 from jsonb_array_elements(v) x where x ->> 'subsystem_id' = o.subsystem_id::text)) then ' They lead one of the places they leave.' else '' end,
    'record', jsonb_build_object('table', 'profiles', 'id', u), 'print', ai_version(to_jsonb(coalesce(aix_places(u), ''))), 'fields', a || jsonb_build_object('person', u, 'places', v));
end;
$$;

create or replace function public.aix_people_waiting(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select ai_list('waiting', coalesce((select jsonb_agg(ai_lean(jsonb_build_object('person', w.full_name, 'email', w.email, 'since', os_day(w.created_at))) || jsonb_build_object('email_confirmed', w.email_confirmed)
      || ai_lean(jsonb_build_object('removed_before', (select string_agg(os_day(r.removed_at) || coalesce(': ' || nullif(r.note, ''), ''), ' · ' order by r.removed_at) from removed_people r where lower(r.email) = lower(w.email) and r.cleared_at is null))) order by w.created_at desc) from waiting_people() w), '[]'), a)
    || case when exists (select 1 from waiting_people() w where not w.email_confirmed) then jsonb_build_object('note', 'The message to confirm an email address can be sent again on the website: Home, "Resend email" next to the person.') else '{}' end
  );
end;
$$;
create or replace function public.aix_people_accept(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare u uuid := aix_anyone(a ->> 'person');
begin
  perform ai_team_only();
  perform accept_member(u);
  if exists (select 1 from aix_texts(a -> 'roles')) then perform set_user_roles(u, array(select aix_role(x) from aix_texts(a -> 'roles') x)); end if;
  if a ?| array['join', 'main'] then perform set_person_org(u, aix_places_after(u, a)); end if;
  return '{}';
end;
$$;
create or replace function public.aix_people_accept_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare u uuid := aix_anyone(a ->> 'person'); w record; v_roles text[] := array(select aix_role(x) from aix_texts(a -> 'roles') x); v_lead jsonb; v_role boolean := aix_lead_role() = any(array(select aix_role(x) from aix_texts(a -> 'roles') x));
begin
  perform ai_team_only();
  v_lead := aix_lead_rows(u, case when a ?| array['join', 'main'] then aix_places_after(u, a) else '[]' end, v_role, v_role);
  if is_member(u) then raise exception '% is on the team already.', aix_name(u); end if;
  select * into w from waiting_people() where id = u;
  if w.id is null then raise exception '% isn''t waiting to join.', aix_name(u); end if;
  return jsonb_build_object('title', 'Accept this person into the team?', 'yes', 'Accept', 'name', aix_name(u), 'link', 'admin/#/admin/users', 'before', 'Waiting to join', 'after', 'On the team: ' || aix_role_names(coalesce(nullif(v_roles, '{}'), array['member'])),
    'rows', aix_rows('Email', w.email, 'Subsystems', case when a ?| array['join', 'main'] then aix_places_say(aix_places_after(u, a)) end, 'Removed before', (select string_agg(os_day(r.removed_at) || coalesce(': ' || nullif(r.note, ''), ''), ' · ' order by r.removed_at) from removed_people r where lower(r.email) = lower(w.email) and r.cleared_at is null)) || v_lead,
    'warning', 'They can open the team''s pages from then on.' || aix_lead_warning(v_lead), 'twice', true, 'record', jsonb_build_object('table', 'profiles', 'id', u), 'print', ai_version(to_jsonb(aix_roles_of(u))), 'fields', a || jsonb_build_object('person', u) || case when a ? 'roles' then jsonb_build_object('roles', to_jsonb(v_roles)) else '{}' end || case when a ?| array['join', 'main'] then jsonb_build_object('places', aix_places_after(u, a)) else '{}' end);
end;
$$;
create or replace function public.aix_people_turn_away(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform decline_guest(aix_anyone(a ->> 'person'), coalesce(a ->> 'reason', '')); return '{}'; end; $$;
create or replace function public.aix_people_turn_away_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare u uuid := aix_anyone(a ->> 'person'); w record;
begin
  perform ai_team_only();
  select * into w from waiting_people() where id = u;
  if w.id is null then raise exception '% isn''t waiting to join.', aix_name(u); end if;
  return jsonb_build_object('title', 'Turn this person away?', 'yes', 'Turn away', 'name', aix_name(u), 'link', 'admin/#/admin/users', 'before', 'Waiting to join', 'after', 'Account deleted', 'rows', aix_rows('Email', w.email, 'Reason, for the team', a ->> 'reason'),
    'warning', 'This deletes the account and can''t be undone. They can sign up again.', 'twice', true, 'record', jsonb_build_object('table', 'profiles', 'id', u), 'print', ai_version(to_jsonb(aix_roles_of(u))), 'fields', a || jsonb_build_object('person', u));
end;
$$;

create or replace function public.aix_people_choose_leads(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform org_choose_leads(aix_sub(a ->> 'subsystem'), array(select ai_person(x) from aix_texts(a -> 'people') x)); return '{}'; end; $$;
create or replace function public.aix_people_choose_leads_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare s uuid := aix_sub(a ->> 'subsystem'); v uuid[] := array(select ai_person(x) from aix_texts(a -> 'people') x); v_was text;
begin
  perform ai_team_only();
  if auth.uid() = any(v) and not has_permission('site.admin') then raise exception 'Nobody makes themselves a subsystem''s lead. Ask an Admin.'; end if;
  select string_agg(aix_name(user_id), ', ' order by aix_name(user_id)) into v_was from person_org where subsystem_id = s and leads;
  return jsonb_build_object('title', 'Change who leads this subsystem?', 'yes', 'Change the leads', 'name', (select name from org_subsystems where id = s), 'link', 'admin/#/admin/org', 'before', coalesce(v_was, 'Nobody'), 'after', coalesce((select string_agg(aix_name(u), ', ' order by aix_name(u)) from unnest(v) u), 'Nobody'),
    'warning', 'Whoever is new gets the lead role if they don''t have it, and manages this subsystem''s Space.', 'twice', true, 'record', jsonb_build_object('table', 'org_subsystems', 'id', s), 'print', ai_version(to_jsonb(coalesce(v_was, ''))), 'fields', a || jsonb_build_object('subsystem', s, 'people', to_jsonb(v)));
end;
$$;

/**
 * What somebody holds, for handing over. Evaluations are always left out, and said to be in the same words whether there are any or not: one of them can be about the reader.
 * So somebody whose only reason to open the list is an evaluation gets the same refusal as somebody with no reason at all.
 */
create or replace function public.aix_held(p_user uuid)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  begin v := hand_over_list(p_user);
  exception when insufficient_privilege then raise exception 'You can''t hand over this person''s work.'; end;
  v := v || jsonb_build_object('groups', (select coalesce(jsonb_agg(g), '[]') from jsonb_array_elements(v -> 'groups') g where g ->> 'kind' not in ('eval', 'finished') and aix_on(aix_held_app(g ->> 'kind'))), 'others', (select coalesce(jsonb_agg(g), '[]') from jsonb_array_elements(v -> 'others') g where g ->> 'kind' not in ('eval', 'finished') and aix_on(aix_held_app(g ->> 'kind'))));
  if p_user <> auth.uid() and v -> 'groups' = '[]' and not has_permission('users.manage') then raise exception 'You can''t hand over this person''s work.'; end if;
  return v;
end;
$$;
create or replace function public.aix_held_app(p text)
returns text language sql immutable set search_path = public, pg_temp
as $$ select case when p in ('item', 'space', 'builder', 'making') then 'projects' when p in ('sponsor', 'promise') then 'sponsors' when p = 'request' then 'orders' when p = 'event' then 'events' else '' end $$;
create or replace function public.aix_held_word(p text)
returns text language sql immutable set search_path = public, pg_temp
as $$ select case p when 'item' then 'items' when 'space' then 'spaces' when 'builder' then 'builder_lists' when 'making' then 'things_to_make' when 'sponsor' then 'sponsors' when 'request' then 'orders' when 'event' then 'events' else p end $$;
create or replace function public.aix_people_held_work(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := aix_held(aix_anyone(coalesce(a ->> 'person', 'me')));
begin
  perform ai_team_only();
  return jsonb_build_object('person', v -> 'name', 'can_be_handed_over', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('what', aix_held_word(g ->> 'kind'), 'space', g -> 'space', 'count', g -> 'n', 'suggested', aix_name((g -> 'to' ->> 'id')::uuid),
      'list', (select jsonb_agg(ai_lean(jsonb_build_object('id', coalesce(nullif(l -> 'code', '""'), l -> 'id'), 'title', l ->> 'title', 'day', l -> 'day'))) from (select l from jsonb_array_elements(g -> 'lines') l limit 10) x)))), '[]') from jsonb_array_elements(v -> 'groups') g))
    || ai_lean(jsonb_build_object('somebody_else_has_to', (select jsonb_agg(ai_lean(jsonb_build_object('what', aix_held_word(g ->> 'kind'), 'space', g -> 'space', 'count', g -> 'n', 'ask', g -> 'lead' -> 'name'))) from jsonb_array_elements(v -> 'others') g)))
    || jsonb_build_object('note', 'Evaluations are never listed here. They are handed over on the website.');
end;
$$;
create or replace function public.aix_hand_over_lines(a jsonb, p_user uuid, p_to uuid)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb; v_all jsonb;
begin
  select coalesce(jsonb_agg(l || jsonb_build_object('code', lower(coalesce(l ->> 'code', '')), 'says', concat_ws(' ', nullif(l ->> 'code', ''), nullif(l ->> 'title', ''))) order by l ->> 'kind', l ->> 'id'), '[]') into v_all
  from jsonb_array_elements(aix_held(p_user) -> 'groups') g, jsonb_array_elements(g -> 'lines') l
  where (not a ? 'what' or a -> 'what' ? aix_held_word(g ->> 'kind')) and (not a ? 'space' or ai_plain_key(g ->> 'space') = ai_plain_key(a ->> 'space'));
  if exists (select 1 from aix_texts(a -> 'ids') x where not exists (select 1 from jsonb_array_elements(v_all) l where l ->> 'id' = btrim(x) or l ->> 'code' = lower(btrim(x)) and btrim(x) <> '')) then raise exception 'Some of those aren''t in what they hold and may be handed over. people_held_work lists them.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('kind', l -> 'kind', 'id', l -> 'id', 'to', p_to, 'title', l -> 'says') order by n), '[]') into v from jsonb_array_elements(v_all) with ordinality y(l, n)
  where not a ? 'ids' or exists (select 1 from aix_texts(a -> 'ids') x where l ->> 'id' = btrim(x) or l ->> 'code' = lower(btrim(x)) and btrim(x) <> '');
  if v = '[]' then raise exception 'There is nothing like that to hand over. people_held_work lists what there is.'; end if;
  return v;
end;
$$;
create or replace function public.aix_people_hand_over(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare u uuid := aix_anyone(coalesce(a ->> 'person', 'me')); t uuid := ai_person(a ->> 'to');
begin
  perform ai_team_only();
  perform hand_over_save(gen_random_uuid(), u, (select jsonb_agg(l - 'title') from jsonb_array_elements(aix_hand_over_lines(a, u, t)) l));
  return '{}';
end;
$$;
create or replace function public.aix_people_hand_over_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare u uuid := aix_anyone(coalesce(a ->> 'person', 'me')); t uuid := ai_person(a ->> 'to'); v jsonb;
begin
  perform ai_team_only();
  if u = t then raise exception 'That is the same person.'; end if;
  v := aix_hand_over_lines(a, u, t);
  return jsonb_build_object('title', case when u = auth.uid() then 'Hand over your work?' else 'Hand over this person''s work?' end, 'yes', 'Hand it over', 'name', jsonb_array_length(v) || case when jsonb_array_length(v) = 1 then ' thing of ' else ' things of ' end || aix_name(u), 'before', aix_name(u), 'after', aix_name(t),
    'items', (select jsonb_agg(l -> 'title') from jsonb_array_elements(v) l), 'warning', 'Evaluations aren''t part of this. It can be undone for one day.', 'record', jsonb_build_object('table', 'profiles', 'id', u), 'print', ai_version(v), 'fields', a || jsonb_build_object('person', u, 'to', t) || case when a ? 'ids' then jsonb_build_object('ids', (select jsonb_agg(l -> 'id') from jsonb_array_elements(v) l)) else '{}' end);
end;
$$;
/** This person's own hand-overs of the last day, which they can still take back. One with evaluations in it is taken back on the website. */
create or replace function public.ai_my_hand_overs()
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'from', aix_name(h.user_id), 'at', h.at, 'things', (select jsonb_agg(jsonb_build_object('title', l -> 'title', 'to', aix_name((l ->> 'to')::uuid))) from jsonb_array_elements(h.lines) l)) order by h.at desc), '[]')
  from hand_overs h where auth.uid() is not null and is_member(auth.uid()) and h.by_id = auth.uid() and h.undone_at is null and h.at > now() - interval '1 day'
    and not exists (select 1 from jsonb_array_elements(h.lines) l where l ->> 'kind' in ('eval', 'finished'));
$$;
revoke execute on function public.ai_my_hand_overs() from public, anon;
grant execute on function public.ai_my_hand_overs() to authenticated;
create or replace function public.aix_people_undo_hand_over(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform hand_over_undo((aix_people_undo_hand_over_shows(a) -> 'fields' ->> 'id')::uuid); return '{}'; end; $$;
create or replace function public.aix_people_undo_hand_over_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := (select x from jsonb_array_elements(ai_my_hand_overs()) x where not a ? 'id' or x ->> 'id' = a ->> 'id' limit 1);
begin
  perform ai_team_only();
  if v is null then raise exception 'There is nothing they handed over in the last day that can be undone here.'; end if;
  return jsonb_build_object('title', 'Take this hand-over back?', 'yes', 'Take it back', 'name', 'What was handed over on ' || ai_when((v ->> 'at')::timestamptz), 'before', 'Handed over', 'after', 'Back with ' || (v ->> 'from'), 'items', (select jsonb_agg((l ->> 'title') || ' (now ' || (l ->> 'to') || ')') from jsonb_array_elements(v -> 'things') l),
    'warning', 'Something that was changed since stays where it is.', 'record', jsonb_build_object('table', 'profiles', 'id', auth.uid()), 'fields', a || jsonb_build_object('id', v -> 'id'));
end;
$$;

create or replace function public.aix_my_position(p text)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := my_positions() -> 'positions'; r jsonb;
begin
  select x into r from jsonb_array_elements(coalesce(v, '[]')) x where p in ((x ->> 'role') || ':' || (x ->> 'sub'), x ->> 'label') or ai_plain_key(x ->> 'label') = ai_plain_key(p) limit 1;
  if r is null then raise exception 'They don''t have a role called "%". They have: %.', left(p, 60), coalesce((select string_agg(x ->> 'label', ', ') from jsonb_array_elements(v) x), 'none that can be handed over'); end if;
  return r;
end;
$$;
create or replace function public.aix_people_hand_over_role(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare r jsonb := aix_my_position(a ->> 'role'); t uuid := case when a ->> 'to' <> 'nobody' then ai_person(a ->> 'to') end;
begin
  perform ai_team_only();
  if a ->> 'when' = 'next_season' then perform hand_over_role(r ->> 'role', aix_id(r ->> 'sub'), t); else perform hand_over_role_now(r ->> 'role', aix_id(r ->> 'sub'), t); end if;
  return '{}';
end;
$$;
create or replace function public.aix_people_hand_over_role_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare r jsonb := aix_my_position(a ->> 'role'); v_next boolean := a ->> 'when' = 'next_season'; t uuid := case when not (a ->> 'to' = 'nobody' and a ->> 'when' = 'next_season') then ai_person(a ->> 'to') end; v_s jsonb := season_questions();
begin
  perform ai_team_only();
  if v_next and not (v_s ->> 'open')::boolean then raise exception 'The season has already started. Hand the role over now instead.'; end if;
  if t = auth.uid() then raise exception 'Pick someone else on the team.'; end if;
  return jsonb_build_object('title', case when t is null then 'Keep this role after all?' when v_next then 'Hand this role over next season?' else 'Hand this role over now?' end, 'yes', case when t is null then 'Keep it' else 'Hand it over' end, 'name', r ->> 'label', 'link', 'account/#/account',
    'before', aix_name(auth.uid()) || case when v_next and r ->> 'to' is not null then ', then ' || aix_name((r ->> 'to')::uuid) else '' end, 'after', case when t is null then aix_name(auth.uid()) when v_next then aix_name(t) || ' when ' || (v_s ->> 'season') || ' starts' else aix_name(t) end,
    'warning', case when not v_next then 'You don''t keep the role: what only it may do, you can''t do any more from then on, and only somebody else can give it back.' end, 'twice', true, 'record', jsonb_build_object('table', 'profiles', 'id', auth.uid()), 'print', ai_version(r), 'fields', a || jsonb_build_object('role', (r ->> 'role') || ':' || (r ->> 'sub'), 'to', coalesce(t::text, 'nobody')));
end;
$$;

create or replace function public.aix_people_role_changes(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare u uuid := case when a ? 'person' then aix_anyone(a ->> 'person') end; v jsonb;
begin
  perform ai_team_only();
  select coalesce(jsonb_agg(ai_lean(jsonb_build_object('at', ai_when(c.changed_at), 'person', coalesce(nullif(c.target_name, ''), c.target_email), 'what', case c.via when 'accept_member' then 'accepted' when 'decline_guest' then 'turned away' when 'deactivate_person' then 'left the team' when 'graduate_person' then 'graduated' when 'reactivate_person' then 'came back' when 'rename' then 'changed their name' else 'roles changed' end,
    'before', aix_role_names(c.old_roles), 'after', aix_role_names(c.new_roles), 'by', c.actor_name, 'note', c.note)) || jsonb_build_object('of', c.of) order by c.changed_at desc), '[]') into v
  from (select *, count(*) over () as of from role_changes where (u is null or target_id = u) and (not a ? 'from' or os_day(changed_at) >= (a ->> 'from')::date) order by changed_at desc, id desc limit 50) c;
  return ai_list('changes', v, a);
end;
$$;

create or replace function public.aix_people_leave(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare u uuid := aix_anyone(a ->> 'person');
begin
  perform ai_team_only();
  case a ->> 'what' when 'graduated' then perform graduate_person(u, coalesce(a ->> 'note_for_the_log', '')); when 'left' then perform deactivate_person(u, coalesce(a ->> 'note_for_the_log', ''));
    when 'back' then perform reactivate_person(u, array(select aix_role(x) from aix_texts(a -> 'roles') x)); when 'alum' then perform sgaa_set_alum(u, true); else perform sgaa_set_alum(u, false); end case;
  return '{}';
end;
$$;
create or replace function public.aix_people_leave_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare u uuid := aix_anyone(a ->> 'person'); v_what text := a ->> 'what'; v_former boolean := 'alumni' = any(aix_roles_of(aix_anyone(a ->> 'person'))); v_roles text[] := array(select aix_role(x) from aix_texts(a -> 'roles') x); v_held jsonb;
begin
  perform ai_team_only();
  if v_what <> 'back' then perform aix_not_with(a, '{roles}', v_what); end if;
  if v_what not in ('graduated', 'left') then perform aix_not_with(a, '{note_for_the_log}', v_what); end if;
  if v_what in ('graduated', 'left') then
    if v_former then raise exception '% has left the team already.', aix_name(u); end if;
    if u = auth.uid() then raise exception 'You can''t deactivate yourself. Ask someone else who manages people.'; end if;
    v_held := aix_held(u);
  elsif not v_former then raise exception '% hasn''t left the team.', aix_name(u); end if;
  return jsonb_build_object('title', case v_what when 'graduated' then 'Make this person an alum?' when 'left' then 'Take this person off the team?' when 'back' then 'Let this person back in?' when 'alum' then 'Mark as an alum?' else 'Not an alum after all?' end,
    'yes', case v_what when 'graduated' then 'They graduated' when 'left' then 'Take them off the team' when 'back' then 'Let them back in' when 'alum' then 'Mark as alum' else 'Take the mark away' end, 'name', aix_name(u), 'link', 'people/#/people/' || u,
    'before', case when v_former then 'Not on the team' else aix_role_names(aix_roles_of(u)) end, 'after', case v_what when 'back' then aix_role_names(coalesce(nullif(v_roles, '{}'), array['member'])) when 'left' then 'Not on the team' when 'not_alum' then 'Not on the team, no Alumni page' else 'Alumni: opens the Alumni page only' end,
    'rows', aix_rows('Note', a ->> 'note_for_the_log', 'Still holds', (select nullif(string_agg((g ->> 'n') || ' ' || replace(aix_held_word(g ->> 'kind'), '_', ' '), ', '), '') from jsonb_array_elements(coalesce((v_held -> 'groups') || (v_held -> 'others'), '[]')) g)),
    'warning', case when v_what in ('graduated', 'left') then 'They lose every role and access to the team''s pages. Their history stays, and they can be let back in. Hand over their work first.' when v_what = 'back' then 'They can open the team''s pages again.' end, 'twice', true,
    'record', jsonb_build_object('table', 'profiles', 'id', u), 'print', ai_version(to_jsonb(aix_roles_of(u))), 'fields', a || jsonb_build_object('person', u) || case when a ? 'roles' then jsonb_build_object('roles', to_jsonb(v_roles)) else '{}' end);
end;
$$;

create or replace function public.aix_people_removed(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select ai_list('removed', coalesce((select jsonb_agg(ai_lean(jsonb_build_object('id', r.id, 'person', r.full_name, 'email', r.email, 'on', os_day(r.removed_at), 'by', r.removed_by_name, 'note', r.note, 'had', aix_role_names(r.roles), 'mark_cleared', os_day(r.cleared_at))) || jsonb_build_object('of', r.of) order by r.removed_at desc)
    from (select *, count(*) over () as of from removed_people where not a ? 'q' or ai_has(full_name || ' ' || email, ai_words(a ->> 'q')) order by removed_at desc limit 50) r), '[]'), a)
  );
end;
$$;
create or replace function public.aix_people_clear_mark(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform clear_removed_flag(a ->> 'email'); return '{}'; end; $$;
create or replace function public.aix_people_clear_mark_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare r removed_people;
begin
  perform ai_team_only();
  select * into r from removed_people where lower(email) = lower(btrim(a ->> 'email')) and cleared_at is null order by removed_at desc limit 1;
  if r.id is null then raise exception 'Nobody who was removed has that email and a mark.'; end if;
  return jsonb_build_object('title', 'Clear the "removed before" mark?', 'yes', 'Clear the mark', 'name', coalesce(nullif(r.full_name, ''), r.email), 'link', 'admin/#/admin/users', 'before', 'Marked as removed', 'after', 'No mark when they sign up again', 'rows', aix_rows('Email', r.email, 'Removed on', os_day(r.removed_at)::text, 'Note', r.note),
    'record', jsonb_build_object('table', 'removed_people', 'id', r.id));
end;
$$;

create or replace function public.aix_people_fill_places(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform person_org_fill_from_evals(); return '{}'; end; $$;
/** Who has no place is no secret. Who gets one is not said: it would say about whom there is an evaluation. */
create or replace function public.aix_people_fill_places_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  perform aix_need_app('evals');
  return jsonb_build_object('title', 'Fill in missing subsystems from evaluations?', 'yes', 'Fill them in', 'name', 'Everyone without a subsystem or division', 'link', 'admin/#/admin/users',
    'rows', aix_rows('Who has none now', coalesce((select string_agg(aix_name(p.id), ', ' order by aix_name(p.id)) from profiles p where p.deleted_at is null and not aix_roles_of(p.id) && '{guest,alumni}' and not exists (select 1 from person_org o where o.user_id = p.id)), 'Nobody')),
    'warning', 'Someone whose evaluation names a subsystem is put there. Being in one opens its Space. Nobody who has a place is moved, and leads are left for you to place.');
end;
$$;
create or replace function public.aix_people_remove(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ declare u uuid := aix_anyone(a ->> 'person'); begin perform ai_team_only(); perform remove_person(u, case when 'alumni' = any(aix_roles_of(u)) then 'Deleted (former member)' else 'Deleted (guest)' end); return '{}'; end; $$;
create or replace function public.aix_people_remove_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare u uuid := aix_anyone(a ->> 'person'); v_roles text[] := aix_roles_of(aix_anyone(a ->> 'person')); v_former boolean; v_held jsonb; p profiles;
begin
  perform ai_team_only();
  if not 'admin' = any(aix_roles_of(auth.uid())) then raise exception 'Only an Admin can delete an account.'; end if;
  if u = auth.uid() then raise exception 'You can''t delete your own account here.'; end if;
  v_former := 'alumni' = any(v_roles);
  if not v_former and v_roles <> '{guest}' then raise exception '% is on the team. Take them off first (people_leave): that keeps their history.', aix_name(u); end if;
  select * into p from profiles where id = u;
  v_held := case when v_former then aix_held(u) end;
  return jsonb_build_object('title', 'Delete this account for good?', 'yes', 'Delete permanently', 'name', aix_name(u), 'link', 'people/#/people/' || u,
    'rows', aix_rows('Email', p.email, 'They are', case when v_former then 'a former member' else 'a guest who never joined' end, 'Still holds', (select nullif(string_agg((g ->> 'n') || ' ' || replace(aix_held_word(g ->> 'kind'), '_', ' '), ', '), '') from jsonb_array_elements(coalesce((v_held -> 'groups') || (v_held -> 'others'), '[]')) g)),
    'items', case when v_former then jsonb_build_array('Deleted: their login, settings, notifications, Space memberships, watch lists, private Workbench views, AI connections, Alumni page details and place in past seasons'' team lists.',
      'Kept, with their name: what they did for the team, like orders, approvals, comments, evaluations and attendance.', 'Boards they shared go to someone who can manage them. What they still hold has nobody after this, so hand it over first.', 'Their email address is kept for one year, in the list of removed people, in the role history and on their evaluations, then cleared.')
      else jsonb_build_array('Deleted: their account with everything in it.', 'Their email address is kept for one year, in the list of removed people and in the role history, then cleared.') end || jsonb_build_array('If they sign up again with that address within the year, they are flagged.'),
    'warning', 'This can''t be undone.', 'twice', true, 'record', jsonb_build_object('table', 'profiles', 'id', u), 'print', ai_version(jsonb_build_array(v_roles, v_held)), 'fields', a || jsonb_build_object('person', u));
end;
$$;

-- divisions and subsystems
create or replace function public.aix_place(p_kind text, p text, p_in text default null)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid[];
begin
  if p_kind = 'division' then select array_agg(id order by archived_at is not null) into v from org_divisions where id = aix_id(p) or ai_plain_key(name) = ai_plain_key(p) and archived_at is null; if v is null then select array_agg(id) into v from org_divisions where ai_plain_key(name) = ai_plain_key(p); end if;
  else select array_agg(id) into v from org_subsystems where id = aix_id(p) or ai_plain_key(name) = ai_plain_key(p) and archived_at is null; if v is null then select array_agg(id) into v from org_subsystems where ai_plain_key(name) = ai_plain_key(p); end if; end if;
  if v is null then raise exception 'There is no % called "%".', p_kind, left(p, 60); end if;
  if cardinality(v) > 1 then raise exception 'More than one % is called "%". Use its id: %.', p_kind, left(p, 60), array_to_string(v, ', '); end if;
  return v[1];
end;
$$;
create or replace function public.aix_people_save_place(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare k text := a ->> 'kind'; v uuid := case when a ? 'which' then aix_place(a ->> 'kind', a ->> 'which') end; d org_divisions; s org_subsystems;
begin
  perform ai_team_only();
  if k = 'division' then select * into d from org_divisions where id = v; else select * into s from org_subsystems where id = v; end if;
  case a ->> 'action'
    when 'icon' then perform org_subsystem_icon(v, case when a ->> 'icon' = 'fits_its_name' then '' else a ->> 'icon' end);
    when 'add' then if k = 'division' then perform org_save_division(null, a ->> 'name', null); else perform org_save_subsystem(null, aix_place('division', a ->> 'division'), a ->> 'name', null); end if;
    when 'rename' then if k = 'division' then perform org_save_division(v, a ->> 'name', null); else perform org_save_subsystem(v, s.division_id, a ->> 'name', null); end if;
    when 'move' then perform org_save_subsystem(v, aix_place('division', a ->> 'division'), s.name, null);
    when 'put_after' then perform org_reorder(k, array(select id from (
        select x.id, row_number() over (order by x.sort, x.name) * 2 as n from (select id, sort, name from org_divisions where k = 'division' and archived_at is null union all select id, sort, name from org_subsystems where k = 'subsystem' and archived_at is null and division_id = s.division_id) x where x.id <> v
        union all select v, case when coalesce(a ->> 'after', '') = '' then 0 else (select n * 2 + 1 from (select x.id, row_number() over (order by x.sort, x.name) as n from (select id, sort, name from org_divisions where k = 'division' and archived_at is null union all select id, sort, name from org_subsystems where k = 'subsystem' and archived_at is null and division_id = s.division_id) x where x.id <> v) y
          where y.id = aix_place(k, a ->> 'after')) end) z order by n));
    else if k = 'division' then perform org_archive_division(v, a ->> 'action' = 'archive'); else perform org_archive_subsystem(v, a ->> 'action' = 'archive'); end if;
  end case;
  return '{}';
end;
$$;
create or replace function public.aix_people_save_place_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare k text := a ->> 'kind'; w text := a ->> 'action'; v uuid; v_name text; v_div text; v_off boolean; v_people int; f jsonb := a; v_table text := case a ->> 'kind' when 'division' then 'org_divisions' else 'org_subsystems' end;
begin
  perform ai_team_only();
  perform aix_not_with(a, array(select x from unnest('{name,division,after,which,icon}'::text[]) x where not case x when 'icon' then w = 'icon' when 'name' then w in ('add', 'rename') when 'division' then w = 'move' or w = 'add' and k = 'subsystem' when 'after' then w = 'put_after' else w <> 'add' end), w || ' ' || k);
  if w in ('add', 'rename') and coalesce(btrim(a ->> 'name'), '') = '' then raise exception 'Give the % a name.', k; end if;
  if w = 'move' and k = 'division' then raise exception 'Only a subsystem can move to another division.'; end if;
  if w = 'icon' and k = 'division' then raise exception 'Only a subsystem has an icon.'; end if;
  if w = 'icon' and not a ? 'icon' then raise exception 'Say which icon.'; end if;
  if (w = 'move' or w = 'add' and k = 'subsystem') and not a ? 'division' then raise exception 'Say which division.'; end if;
  if w <> 'add' then
    if not a ? 'which' then raise exception 'Say which %.', k; end if;
    v := aix_place(k, a ->> 'which'); f := f || jsonb_build_object('which', v);
    if k = 'division' then select name, archived_at is not null into v_name, v_off from org_divisions where id = v; select count(distinct user_id) into v_people from person_org where division_id = v;
    else select s.name, s.archived_at is not null, d.name into v_name, v_off, v_div from org_subsystems s join org_divisions d on d.id = s.division_id where s.id = v; select count(*) into v_people from person_org where subsystem_id = v; end if;
    if w in ('archive', 'bring_back') and v_off = (w = 'archive') then raise exception '% is % already.', v_name, case when v_off then 'archived' else 'in use' end; end if;
  end if;
  if a ? 'division' then f := f || jsonb_build_object('division', aix_place('division', a ->> 'division')); end if;
  if coalesce(a ->> 'after', '') <> '' then f := f || jsonb_build_object('after', aix_place(k, a ->> 'after')); end if;
  return jsonb_build_object('title', case w when 'add' then 'Add this ' when 'rename' then 'Rename this ' when 'move' then 'Move this ' when 'archive' then 'Archive this ' when 'bring_back' then 'Bring back this ' when 'icon' then 'Change the icon of this ' else 'Change the place in the list of this ' end || k || '?', 'yes', case w when 'add' then 'Add it' when 'rename' then 'Rename it' when 'move' then 'Move it' when 'archive' then 'Archive it' when 'bring_back' then 'Bring it back' when 'icon' then 'Change the icon' else 'Change the order' end,
    'name', coalesce(v_name, a ->> 'name'), 'link', 'admin/#/admin/org', 'before', case w when 'add' then 'Not there' when 'icon' then (select coalesce(icon, 'fits its name') from org_subsystems where id = v) when 'rename' then v_name when 'move' then v_div when 'put_after' then 'Order now: ' || case k when 'division' then (select string_agg(name, ', ' order by sort, name) from org_divisions where archived_at is null) else (select string_agg(name, ', ' order by sort, name) from org_subsystems where archived_at is null and division_id = (select division_id from org_subsystems where id = v)) end else case when v_off then 'Archived' else 'In use' end end,
    'after', case w when 'icon' then replace(a ->> 'icon', '_', ' ') when 'add' then a ->> 'name' when 'rename' then a ->> 'name' when 'move' then (select name from org_divisions where id = (f ->> 'division')::uuid) when 'archive' then 'Archived' when 'bring_back' then 'In use' else case when coalesce(a ->> 'after', '') = '' then 'First' else 'After ' || coalesce((select name from org_divisions where id::text = f ->> 'after'), (select name from org_subsystems where id::text = f ->> 'after')) end end,
    'rows', aix_rows('Division', case when w = 'add' and k = 'subsystem' then (select name from org_divisions where id = (f ->> 'division')::uuid) end, 'People in it', v_people::text), 'warning', case when w in ('rename', 'move', 'archive') then 'Spaces, budgets, events and evaluations follow.' end)
    || case when v is not null then jsonb_build_object('record', jsonb_build_object('table', v_table, 'id', v)) else '{}' end || jsonb_build_object('fields', f);
end;
$$;

-- ---- My account ------------------------------------------------------------------------------------------------------------------

/** The rows of My account → Notifications (myEvents and WORKBENCH in orders/js/views/account.js; compared in tests/aiPeople.test.mjs). */
create or replace function public.aix_messages()
returns table(key text, app text, what text, channels text[], by_default boolean, email_default boolean) language sql stable set search_path = public, pg_temp
as $$
  with s as (select (select value from app_settings where key = 'ledger') ->> 'showStepsInOrders' as steps, coalesce((select value -> 'rules' from app_settings where key = 'workflow'), '[]') as rules)
  select v.key, v.app, v.what, v.channels, v.by_default, v.email_default from s, lateral (values
    (1, 'submitted', 'Orders', 'A request needs your approval', '{email,teams}'::text[], false, null::boolean, has_permission('request.review') or has_permission('workflow.edit') or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(s.rules) = 'array' then s.rules else '[]' end) r where (r -> 'disabled') is distinct from 'true' and r -> 'then' -> 'people' ? auth.uid()::text)),
    (2, 'ready_to_order', 'Orders', 'A request is approved and ready to order', '{email,teams}', false, null, has_permission('request.order')),
    (3, 'approved', 'Orders', 'Your request was approved', '{inbox,email,teams}', false, null, true),
    (4, 'changes_requested', 'Orders', 'Changes were requested on your request', '{email,teams}', false, null, true),
    (5, 'rejected', 'Orders', 'Your request was rejected', '{inbox,email,teams}', false, null, true),
    (6, 'cancelled', 'Orders', 'Your approved request was cancelled before ordering', '{inbox,email,teams}', false, null, true),
    (7, 'ordered', 'Orders', 'Your request was ordered', '{inbox,email,teams}', false, null, true),
    (8, 'received', 'Orders', 'Your request arrived', '{inbox,email,teams}', false, null, true),
    (9, 'purchase_step', 'Orders', 'Your approved request (or one you watch) moves to another purchasing step', '{email,teams}', false, null, s.steps in ('requester', 'team')),
    (10, 'items_changed', 'Orders', 'The Treasurer changed the items on your request', '{email,teams}', false, null, true),
    (11, 'request_update', 'Orders', 'A request you watch changes status', '{inbox,email,teams}', false, null, true),
    (12, 'project_update', 'Workbench', 'All Workbench messages', '{email,teams}', false, null, pm_can_open()),
    (13, 'event_invite', 'Events', 'You''re invited to an event or a "Find a time" poll, or an event is cancelled', '{email}', true, null, true),
    (14, 'event_reminder', 'Events', 'An event you''re invited to starts in an hour', '{email,teams}', true, null, true),
    (15, 'event_schedule', 'Events', 'You were put on a shift, or a shift you signed up for changed', '{email}', true, null, true),
    (16, 'sponsor_update', 'Sponsors', 'You''re made the lead for a sponsor, or a card you watch moves or gets a note', '{inbox,email,teams}', false, null, has_permission('sponsors.view') or has_permission('sponsors.edit')),
    (17, 'eval_update', 'Solar Evals', 'News about evaluations you take part in', '{email,teams}', false, null, true),
    (18, 'workbench_assigned', 'Workbench', 'Something is assigned to you', '{inbox,email_and_teams}', true, true, pm_can_open()),
    (19, 'workbench_mentioned', 'Workbench', 'Someone mentions you', '{inbox,email_and_teams}', true, true, pm_can_open()),
    (20, 'workbench_review', 'Workbench', 'Someone asks for your approval, or decides on a request you made', '{inbox,email_and_teams}', true, true, pm_can_open()),
    (21, 'workbench_due', 'Workbench', 'Something of yours is due tomorrow, today, or overdue', '{inbox,email_and_teams}', true, true, pm_can_open()),
    (22, 'workbench_dependency', 'Workbench', 'What you were waiting on is finished, or an order for it isn''t coming', '{inbox,email_and_teams}', true, true, pm_can_open()),
    (23, 'workbench_automation', 'Workbench', 'A Space rule sends you a message', '{inbox,email_and_teams}', true, true, pm_can_open()),
    (24, 'workbench_comment', 'Workbench', 'A comment on something you''re on', '{inbox,email_and_teams}', true, false, pm_can_open()),
    (25, 'workbench_status', 'Workbench', 'A status change on something you''re on', '{inbox,email_and_teams}', true, false, pm_can_open()),
    (26, 'workbench_updated', 'Workbench', 'Dates, priority or owner change on something you''re on', '{inbox,email_and_teams}', true, false, pm_can_open())) v(n, key, app, what, channels, by_default, email_default, mine)
  where ai_team_only() and v.mine order by v.n;
$$;
create or replace function public.aix_message_team(p_key text, p_channel text, p_default boolean)
returns boolean language sql stable set search_path = public, pg_temp
as $$ select case when not ai_team_only() then null when p_channel not in ('email', 'teams') then true when p_default then coalesce((value -> 'events' -> p_key -> p_channel) <> 'false', true) else coalesce((value -> 'events' -> p_key -> p_channel) = 'true', false) end from (select (select value from app_settings where key = 'notifications') as value) x $$;
create or replace function public.aix_account_settings(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select ai_lean(jsonb_build_object('name', p.full_name, 'email', p.email, 'roles', aix_role_names(aix_roles_of(p.id)), 'subsystems', aix_places(p.id), 'hours_a_week', w.hours_per_week, 'handed_over_lately', (select jsonb_agg(jsonb_build_object('id', x -> 'id', 'from', x -> 'from', 'things', jsonb_array_length(x -> 'things'))) from jsonb_array_elements(ai_my_hand_overs()) x)))
    || jsonb_build_object('all_email', p.notify_email is not false, 'all_teams', p.notify_teams is not false,
    'messages', (select jsonb_agg(jsonb_build_object('message', m.key, 'when', m.what) || (select jsonb_object_agg(c, case
        when m.key like 'workbench\_%' then to_jsonb(case c when 'inbox' then coalesce((w.notify -> substr(m.key, 11) ->> 'inapp')::boolean, true) else coalesce((w.notify -> substr(m.key, 11) ->> 'email')::boolean, m.email_default) end)
        when not aix_message_team(m.key, c, m.by_default) then '"off for the team"' else to_jsonb(coalesce(p.notify_events -> m.key -> c <> 'false', true)) end) from unnest(m.channels) c)) from aix_messages() m),
    'note', 'Requests to approve or order, changes asked for, and invitations are always in the Inbox until they are done.')
  from profiles p left join pm_prefs w on w.user_id = p.id where p.id = auth.uid()
  );
end;
$$;
create or replace function public.aix_account_messages(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare p profiles; v_ev jsonb; v_wb jsonb; c jsonb; m record; v_on boolean; v_was jsonb := '[]'; k text;
begin
  perform ai_team_only();
  select * into p from profiles where id = auth.uid();
  v_ev := coalesce(p.notify_events, '{}'); v_wb := coalesce((select notify from pm_prefs where user_id = auth.uid()), '{}');
  if not a ?| array['changes', 'all_email', 'all_teams'] then raise exception 'Say which messages to turn on or off.'; end if;
  if a ?| array['all_email', 'all_teams'] then
    v_was := v_was || jsonb_build_object('all_email', p.notify_email is not false, 'all_teams', p.notify_teams is not false);
    perform update_my_notification_prefs(coalesce((a ->> 'all_email')::boolean, p.notify_email), coalesce((a ->> 'all_teams')::boolean, p.notify_teams));
  end if;
  for c in select * from jsonb_array_elements(coalesce(a -> 'changes', '[]')) loop
    select * into m from aix_messages() x where x.key = c ->> 'message';
    if m.key is null then raise exception 'There is no message "%" for this person. account_settings lists them.', left(c ->> 'message', 40); end if;
    k := c ->> 'where'; v_on := (c ->> 'on')::boolean;
    if not k = any(m.channels) then raise exception '"%" can''t be changed for %. It can for: %.', m.what, k, array_to_string(m.channels, ', '); end if;
    if not aix_message_team(m.key, k, m.by_default) then raise exception 'The team''s leads turned % off for "%", so there is nothing to choose.', k, m.what; end if;
    if m.key like 'workbench\_%' then
      v_was := v_was || jsonb_build_object('message', m.key, 'where', k, 'on', coalesce((v_wb -> substr(m.key, 11) ->> case k when 'inbox' then 'inapp' else 'email' end)::boolean, k = 'inbox' or m.email_default));
      v_wb := v_wb || jsonb_build_object(substr(m.key, 11), coalesce(v_wb -> substr(m.key, 11), '{}') || jsonb_build_object(case k when 'inbox' then 'inapp' else 'email' end, v_on));
    else   -- on is the default: only "off" is kept
      v_was := v_was || jsonb_build_object('message', m.key, 'where', k, 'on', coalesce(v_ev -> m.key -> k <> 'false', true));
      v_ev := case when v_on then v_ev || jsonb_build_object(m.key, coalesce(v_ev -> m.key, '{}') - k) else v_ev || jsonb_build_object(m.key, coalesce(v_ev -> m.key, '{}') || jsonb_build_object(k, false)) end;
      if v_ev -> m.key = '{}' then v_ev := v_ev - m.key; end if;
    end if;
  end loop;
  if v_ev is distinct from coalesce(p.notify_events, '{}') then perform update_my_notification_events(v_ev); end if;
  if v_wb is distinct from coalesce((select notify from pm_prefs where user_id = auth.uid()), '{}') then perform pm_save_prefs(jsonb_build_object('notify', v_wb)); end if;
  return jsonb_build_object('done', 'Message choices saved.', 'was', v_was, 'link', ai_url('account/#/account'));
end;
$$;
create or replace function public.aix_account_save(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_was jsonb := '{}';
begin
  perform ai_team_only();
  if not a ?| array['name', 'hours_a_week', 'no_hours'] then raise exception 'Say what to change: name or hours_a_week.'; end if;
  if a ? 'name' then v_was := v_was || jsonb_build_object('name', (select full_name from profiles where id = auth.uid())); perform update_my_profile(a ->> 'name'); end if;
  if a ?| array['hours_a_week', 'no_hours'] then
    v_was := v_was || jsonb_build_object('hours_a_week', (select hours_per_week from pm_prefs where user_id = auth.uid()));
    perform pm_save_prefs(jsonb_build_object('hours_per_week', case when coalesce((a ->> 'no_hours')::boolean, false) then null else a -> 'hours_a_week' end));
  end if;
  return jsonb_build_object('done', 'Saved in My account.', 'was', v_was, 'link', ai_url('account/#/account'));
end;
$$;

-- ---- New season ------------------------------------------------------------------------------------------------------------------

create or replace function public.aix_season_answer(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare u uuid := ai_person(coalesce(a ->> 'person', 'me')); q jsonb := season_questions(); v_was text;
begin
  perform ai_team_only();
  if u = auth.uid() and not (q ->> 'asked')::boolean and not has_permission('seasons.manage') then raise exception 'Nobody is asked yet: the question comes in May.'; end if;
  v_was := case when u = auth.uid() then q ->> 'answer' else (select answer from season_answers where season = q ->> 'season' and user_id = u) end;
  perform answer_season(case a ->> 'answer' when 'coming_back' then 'back' when 'no_answer' then '' else a ->> 'answer' end, u);
  return jsonb_build_object('done', 'Answer for ' || (q ->> 'season') || ' saved: ' || aix_name(u) || ', ' || replace(a ->> 'answer', '_', ' ') || '. Nothing changes until the season starts.', 'was', coalesce(case v_was when 'back' then 'coming_back' else v_was end, 'no_answer'));
end;
$$;

/** Every lead position now and in the plan: who has it, and who gets it. */
create or replace function public.aix_season_leads(p jsonb)
returns table(role text, sub text, label text, has uuid, gets uuid, problem text, by_name text) language sql stable set search_path = public, pg_temp
as $$
  with r as (select x ->> 'key' as key, x ->> 'label' as label, coalesce((x ->> 'lead')::boolean, false) as lead, n from jsonb_array_elements(p -> 'roles') with ordinality y(x, n)),
  pos as (
    select r.key as role, '' as sub, r.label, r.n, 0::bigint as m from r where not r.lead and (r.key in ('treasurer', 'ce') or exists (select 1 from jsonb_array_elements(p -> 'people') u where u -> 'roles' ? r.key))
    union all select r.key, s ->> 'id', (s ->> 'name') || ' lead', 1000, m from r, jsonb_array_elements(p -> 'subsystems') with ordinality z(s, m) where r.lead),
  has as (select pos.*, (u ->> 'id')::uuid as uid, u ->> 'answer' as answer from pos left join jsonb_array_elements(p -> 'people') u on u -> 'roles' ? pos.role
    and (pos.sub = '' or exists (select 1 from jsonb_array_elements(p -> 'places') o where o ->> 'user' = u ->> 'id' and o ->> 'sub' = pos.sub and (o ->> 'leads')::boolean))),
  pick as (select x ->> 'role' as role, coalesce(x ->> 'sub', '') as sub, aix_id(x ->> 'from') as was, aix_id(x ->> 'to') as gets, x ->> 'problem' as problem, x ->> 'by_name' as by_name from jsonb_array_elements(p -> 'choices' -> 'leads') x)
  select h.role, h.sub, h.label, h.uid, coalesce(k.gets, case when coalesce(h.answer, '') not in ('graduating', 'leaving') then h.uid end), k.problem, k.by_name from has h
    left join pick k on k.role = h.role and k.sub = h.sub and k.was is not distinct from h.uid order by h.n, h.m, h.label;
$$;
create or replace function public.aix_season_plan(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare p jsonb := season_plan(); w text := coalesce(a ->> 'show', 'steps'); v jsonb; v_steps text[] := '{Who is coming back,Last season''s orders,This year''s leads,Work not finished,Start the season,Money,Outside one.solar}';
begin
  perform ai_team_only();
  case w
    when 'people' then
      select coalesce(jsonb_agg(ai_lean(jsonb_build_object('person', x -> 'name', 'answer', case x ->> 'answer' when 'back' then 'coming_back' else coalesce(x ->> 'answer', 'no_answer') end, 'filled_in_by', x -> 'answer_by', 'open_items', nullif(x ->> 'items', '0')::int, 'work_goes_to', case p -> 'choices' -> 'leavers' ->> (x ->> 'id') when 'none' then 'nobody' else aix_name(aix_id(p -> 'choices' -> 'leavers' ->> (x ->> 'id'))) end, 'waits_for', x -> 'leave_problem')) order by x ->> 'name'), '[]') into v
      from jsonb_array_elements(p -> 'people') x where not a ? 'answer' or coalesce(x ->> 'answer', 'no_answer') = case a ->> 'answer' when 'coming_back' then 'back' else a ->> 'answer' end;
      return ai_list('people', v, a) || jsonb_build_object('season', p -> 'season');
    when 'leads' then
      select coalesce(jsonb_agg(ai_lean(jsonb_build_object('role', l.label, 'has_it', aix_name(l.has), 'gets_it', aix_name(l.gets), 'needs_an_admin', l.problem))), '[]') into v from aix_season_leads(p) l;
      return ai_list('leads', v, a) || jsonb_build_object('season', p -> 'season');
    when 'orders' then
      perform aix_need_app('orders');
      select coalesce(jsonb_agg(ai_lean(jsonb_build_object('number', x -> 'number', 'title', x -> 'title', 'who', x -> 'requester', 'status', x -> 'status', 'season', x -> 'season', 'total', ai_money((x ->> 'total')::numeric), 'own_choice', p -> 'choices' -> 'orders' -> 'one' -> (x ->> 'id'))) order by x ->> 'number'), '[]') into v from jsonb_array_elements(p -> 'requests') x;
      return ai_list('orders', v, a) || jsonb_build_object('season', p -> 'season', 'choices', coalesce((p -> 'choices' -> 'orders') - array['one', 'purchases', 'funds'], '{}'));
    when 'money' then
      perform aix_need_app('finances');
      if not sees_finances() then raise exception 'Only people who can see Finances can see this.'; end if;
      if jsonb_typeof(p -> 'started') = 'object' then raise exception 'The season has started, so these were already carried out.'; end if;
      select coalesce(jsonb_agg(ai_lean(jsonb_build_object('id', m.id, 'kind', case m.kind when 'funds' then 'money_to_come' else 'purchase' end, 'name', m.name, 'about', m.says, 'choice', case p -> 'choices' -> 'orders' -> m.kind ->> m.id::text when 'drop' then 'not_buying' when 'gone' then 'not_coming' else p -> 'choices' -> 'orders' -> m.kind ->> m.id::text end)) order by m.kind desc, m.name), '[]') into v from aix_season_open_money(p ->> 'from') m;
      return ai_list('money', v, a) || jsonb_build_object('season', p -> 'season');
    when 'spaces' then
      perform aix_need_app('projects');
      select coalesce(jsonb_agg(ai_lean(jsonb_build_object('space', x -> 'name', 'open', x -> 'open', 'late', x -> 'late', 'without_an_owner', nullif(x ->> 'unowned', '0')::int, 'decided', p -> 'choices' -> 'work' -> (x ->> 'id') -> 'choice', 'by', p -> 'choices' -> 'work' -> (x ->> 'id') -> 'by', 'this_person_may_decide', x -> 'mine'))), '[]') into v from jsonb_array_elements(p -> 'spaces') x;
      return ai_list('spaces', v, a) || jsonb_build_object('season', p -> 'season');
    else
      return ai_lean(jsonb_build_object('season', p -> 'season', 'after', p -> 'from', 'started', case when jsonb_typeof(p -> 'started') = 'object' then jsonb_build_object('on', os_day((p -> 'started' ->> 'at')::timestamptz), 'by', p -> 'started' -> 'by', 'cannot_be_undone_because', nullif(p -> 'started' ->> 'undo_problem', '')) end,
        'steps', (select jsonb_agg(ai_lean(jsonb_build_object('step', n, 'what', v_steps[n], 'done', case when n = 5 then jsonb_typeof(p -> 'started') = 'object' else p -> 'done' ? n::text end, 'by', p -> 'done' -> n::text -> 'by'))) from generate_series(1, 7) n),
        'answers', (select jsonb_object_agg(k, c) from (select case coalesce(x ->> 'answer', '') when 'back' then 'coming_back' when '' then 'no_answer' else x ->> 'answer' end as k, count(*) as c from jsonb_array_elements(p -> 'people') x group by 1) y),
        'orders_open', case when aix_on('orders') then nullif(jsonb_array_length(p -> 'requests'), 0) end, 'money_to_decide', case when jsonb_typeof(p -> 'started') <> 'object' and aix_on('finances') and sees_finances() then (select nullif(count(*), 0) from aix_season_open_money(p ->> 'from')) end, 'spaces_undecided', (select nullif(count(*), 0) from jsonb_array_elements(p -> 'spaces') x where p -> 'choices' -> 'work' -> (x ->> 'id') is null),
        'no_treasurer_next', not exists (select 1 from aix_season_leads(p) l where l.role = 'treasurer' and l.gets is not null), 'open_items_without_an_owner', case when aix_on('projects') then (select jsonb_agg(x -> 'key') from jsonb_array_elements(coalesce(p -> 'started' -> 'unowned', '[]')) x) end, 'link', ai_url('admin/#/admin/new-season/1')))
        || jsonb_build_object('note', 'Starting the season, and undoing it, is only on the website.');
  end case;
end;
$$;

create or replace function public.aix_season_work(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform decide_season_work((aix_season_work_shows(a) -> 'fields' ->> 'space')::uuid, case a ->> 'choice' when 'carry_on' then 'carry' else a ->> 'choice' end); return '{}'; end; $$;
create or replace function public.aix_season_work_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare p pm_projects; v_open int; q jsonb := season_questions();
begin
  perform ai_team_only();
  select * into p from pm_projects where archived_at is null and (id = aix_id(a ->> 'space') or lower(key) = lower(btrim(a ->> 'space')) or ai_plain_key(name) = ai_plain_key(a ->> 'space')) limit 1;
  perform aix_need_app('projects');
  if p.id is null then raise exception 'There is no Space called "%" that this person can see.', left(a ->> 'space', 60); end if;
  select count(*) into v_open from pm_items where project_id = p.id and archived_at is null and category <> 'done';
  return jsonb_build_object('title', 'Decide about this Space''s unfinished work?', 'yes', 'Save the decision', 'name', p.name, 'link', 'projects/#/projects/' || p.key, 'after', case a ->> 'choice' when 'carry_on' then 'Carry on with it in ' || (q ->> 'season') when 'archive' then 'Archive all of it' else 'Leave it as it is' end,
    'rows', aix_rows('Open items', v_open::text), 'warning', case when not (q ->> 'open')::boolean and a ->> 'choice' <> 'leave' then 'The season has started, so this happens right away.' else 'It happens when the season starts.' end, 'record', jsonb_build_object('table', 'pm_projects', 'id', p.id), 'print', v_open::text || (q ->> 'open'), 'fields', a || jsonb_build_object('space', p.id));
end;
$$;

/** What New season saves for a step, from words, on top of what is saved now: {choices, done, seen, says}. */
/** Does the money a sponsor or a source of this kind gives come as things? As isInKind in orders/js/ledger.js. */
create or replace function public.aix_gift(p_kind text) returns boolean language sql immutable set search_path = public, pg_temp as $$ select coalesce(p_kind, '') ~* 'in[[:space:]-]?kind|discount|donated (parts|goods|services)' $$;
/** Sponsor cards that count as money, as countedCards in orders/js/seasonMath.js: paid, or promised. */
create or replace function public.aix_counted_cards(p_cards jsonb, p_stages jsonb)
returns table(id text, fund text, amount numeric, gift boolean, paid boolean) language sql immutable set search_path = public, pg_temp
as $$
  select c ->> 'id', c ->> 'fund_id', coalesce((c ->> 'amount')::numeric, 0), aix_gift(c ->> 'kind'), s.kind in ('received', 'done')
  from jsonb_array_elements(coalesce(p_cards, '[]')) c join lateral (select coalesce(nullif(s ->> 'kind', ''), 'open') as kind, concat_ws(' ', s ->> 'key', s ->> 'label') as says from jsonb_array_elements(case when jsonb_typeof(p_stages) = 'array' then p_stages else '[]' end) s where s ->> 'key' = c ->> 'stage' limit 1) s on true
  where s.kind in ('received', 'done') or s.kind = 'open' and s.says ~* 'commit|pledge|promis';
$$;
/** The purchasing steps that count as spent, as SPENT in orders/js/ledger.js. */
create or replace function public.aix_spent_steps(p_ledger jsonb)
returns setof text language sql immutable set search_path = public, pg_temp
as $$
  select unnest('{ordered,received,paid}'::text[]) union select s ->> 'key' from jsonb_array_elements(case when jsonb_typeof(p_ledger -> 'steps') = 'array' then p_ledger -> 'steps' else '[]' end) s where s ->> 'counts' = 'spent' and s ->> 'key' not in ('to_submit', 'sent', 'dept_approved', 'cancelled');
$$;
/** What step 2 asks about in Finances: purchases never ordered, and money still to come. As unfinished() in orders/js/seasonMath.js. */
create or replace function public.aix_season_open_money(p_from text)
returns table(kind text, id uuid, name text, amount numeric, says text) language sql stable set search_path = public, pg_temp
as $$
  with aside as (select (x ->> 'id')::uuid as id from jsonb_array_elements(finance_refunds()) x where x ->> 'status' not in ('Approved', 'Ordered', 'Received')),
  cards as (select * from aix_counted_cards((select jsonb_agg(to_jsonb(c)) from sponsor_cards c where c.season = p_from), (select value -> 'stages' from app_settings where key = 'sponsors')))
  select 'purchases', p.id, coalesce(nullif(p.description, ''), 'No name'), p.amount, coalesce(ai_money(p.amount), 'No cost yet') || ', never ordered' from finance_purchases p
  where p.season = p_from and p.request_id is null and p.dept_status <> 'cancelled' and p.dept_status not in (select * from aix_spent_steps((select value from app_settings where key = 'ledger'))) and p.id not in (select a.id from aside a)
  union all
  select 'funds', f.id, f.name, f.expected - f.came - f.due, ai_money(f.expected - f.came - f.due) || ' of ' || ai_money(f.expected) || ' still to come'
  from (select f.id, f.name, coalesce(f.expected, 0) as expected, coalesce(f.received, 0) as received, coalesce(f.received, 0) + coalesce((select sum(c.amount) from cards c where c.fund = f.id::text and c.paid and not c.gift), 0) as came, coalesce((select sum(c.amount) from cards c where c.fund = f.id::text and not c.paid and not c.gift), 0) as due
    from finance_funds f where f.season = p_from and not aix_gift(f.kind)) f where f.expected - f.came - f.due > 0 and f.expected > f.received;
$$;
/** What a season took in and spent, and what is left: as leftOver() in orders/js/views/financeSeason.js, compared in tests/aiPeople.test.mjs. */
create or replace function public.aix_season_left(p_from text)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  with f as materialized (select finished_season(p_from) as j), k as materialized (select case when jsonb_typeof(j -> 'kept') = 'object' then j -> 'kept' end as k, j -> 'cards' as cards from f),
  here as (select r.id::text as id, r.status, (select sum(order_line_total(i.quantity, i.unit_price) + coalesce(i.shipping_cost, 0)) from request_items i where i.request_id = r.id) as total from requests r where r.season = p_from and r.status in ('Approved', 'Ordered', 'Received', 'Cancelled')),
  orders as (select * from here union all select x ->> 'id', x ->> 'status', (x ->> 'total')::numeric from k, jsonb_array_elements(k.k -> 'requests') x where not exists (select 1 from here h where h.id = x ->> 'id')),   -- one deleted since was still paid
  aside as (select x ->> 'id' as id from jsonb_array_elements(finance_refunds()) x where x ->> 'status' not in ('Approved', 'Ordered', 'Received') and not exists (select 1 from orders o where o.id = x ->> 'request_id' and o.status in ('Approved', 'Ordered', 'Received'))),
  steps as (select x as step from aix_spent_steps(coalesce((select k.k -> 'ledger' from k), (select value from app_settings where key = 'ledger'))) x),
  spent as (select coalesce((select sum(round(total, 2)) from orders where status in ('Ordered', 'Received')), 0) + coalesce((select sum(p.amount) from finance_purchases p where p.season = p_from and p.request_id is null and p.dept_status in (select step from steps) and p.id::text not in (select id from aside)), 0) as n),
  paid_then as (select c.* from k, aix_counted_cards(k.k -> 'cards', k.k -> 'stages') c where c.paid),
  paid as (select * from paid_then union all select c.* from k, aix_counted_cards(k.cards, (select value -> 'stages' from app_settings where key = 'sponsors')) c where c.paid and c.id not in (select id from paid_then)),
  came as (select coalesce((select sum(coalesce(f.received, 0)) from finance_funds f where f.season = p_from and not aix_gift(f.kind)), 0)
    + coalesce((select sum(c.amount) from paid c where not c.gift and not exists (select 1 from finance_funds f where f.id::text = c.fund and f.season = p_from and aix_gift(f.kind))), 0) as n)
  select jsonb_build_object('received', round(came.n, 2), 'spent', round(spent.n, 2), 'left', round(came.n - spent.n, 2)) from came, spent;
$$;
create or replace function public.aix_season_step(a jsonb, p jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare c jsonb := p -> 'choices'; v jsonb; v_seen jsonb; v_says text[] := '{}'; x jsonb; u uuid; r record; k text; v_done boolean := coalesce((a ->> 'done')::boolean, false); v_id text; v_opts jsonb := '{"approved":["keep","move","cancel"],"ordered":["ask","leave"],"drafts":["move","delete","leave"],"submitted":["leave","move"]}';
begin
  perform aix_not_with(a, array(select w from unnest('{work_goes_to,orders,one_by_one,purchases,money_to_come,leads,accounts_done,done}'::text[]) w where not case a ->> 'step' when 'leavers' then w in ('work_goes_to', 'done') when 'orders' then w in ('orders', 'one_by_one', 'purchases', 'money_to_come', 'done') when 'leads' then w in ('leads', 'done') when 'accounts' then w = 'accounts_done' else false end), 'the step ' || (a ->> 'step'));
  case a ->> 'step'
    when 'leavers' then
      select coalesce(jsonb_object_agg(l.k, l.x), '{}') into v_seen from jsonb_each(coalesce(c -> 'leavers', '{}')) l(k, x) where exists (select 1 from jsonb_array_elements(p -> 'people') y where y ->> 'id' = l.k and y ->> 'answer' in ('graduating', 'leaving'));
      v := v_seen;
      for x in select * from jsonb_array_elements(coalesce(a -> 'work_goes_to', '[]')) loop
        u := ai_person(x ->> 'from');
        if not exists (select 1 from jsonb_array_elements(p -> 'people') y where y ->> 'id' = u::text and y ->> 'answer' in ('graduating', 'leaving')) then raise exception '% isn''t leaving, so there is nothing to give away.', aix_name(u); end if;
        v_id := case when x ->> 'to' = 'nobody' then 'none' else ai_person(x ->> 'to')::text end;
        if v_id <> 'none' and exists (select 1 from jsonb_array_elements(p -> 'people') y where y ->> 'id' = v_id and y ->> 'answer' in ('graduating', 'leaving')) then raise exception '% is leaving too.', aix_name(v_id::uuid); end if;
        v := v || jsonb_build_object(u::text, v_id); v_says := v_says || (aix_name(u) || '''s work goes to ' || case v_id when 'none' then 'nobody' else aix_name(v_id::uuid) end);
      end loop;
    when 'orders' then
      if jsonb_typeof(p -> 'started') = 'object' then raise exception 'The season has started, so these were already carried out.'; end if;
      v_seen := c -> 'orders'; v := coalesce(v_seen, '{}');
      for k, v_id in select e.k, e.x from jsonb_each_text(coalesce(a -> 'orders', '{}')) e(k, x) loop
        if not coalesce(v_opts -> k ? v_id, false) then raise exception 'For % the choices are: %.', k, coalesce((select string_agg(o, ', ') from jsonb_array_elements_text(v_opts -> k) o), 'none. The groups are approved, ordered, drafts and submitted'); end if;
        v := v || jsonb_build_object(k, v_id); v_says := v_says || (k || ' orders: ' || v_id);
      end loop;
      for x in select * from jsonb_array_elements(coalesce(a -> 'one_by_one', '[]')) loop
        select y ->> 'id' as id, y ->> 'number' as nr, case y ->> 'status' when 'Approved' then 'approved' when 'Ordered' then 'ordered' when 'Submitted' then 'submitted' else 'drafts' end as g into r from jsonb_array_elements(p -> 'requests') y where lower(y ->> 'number') = lower(btrim(x ->> 'order'));
        if r.id is null then raise exception 'Order % isn''t one of those to decide about.', left(x ->> 'order', 30); end if;
        if not coalesce(v_opts -> r.g ? (x ->> 'choice'), false) then raise exception 'For % the choices are: %.', r.nr, (select string_agg(o, ', ') from jsonb_array_elements_text(v_opts -> r.g) o); end if;
        v := v || jsonb_build_object('one', coalesce(v -> 'one', '{}') || jsonb_build_object(r.id, x ->> 'choice')); v_says := v_says || (r.nr || ': ' || (x ->> 'choice'));
      end loop;
      if a ?| array['purchases', 'money_to_come'] then
        perform aix_need_app('finances');
        if not has_permission('finances.edit') then raise exception 'Only the Treasurer can choose what happens to last season''s money.'; end if;
        for k, x in select 'purchases', y from jsonb_array_elements(coalesce(a -> 'purchases', '[]')) y union all select 'funds', y from jsonb_array_elements(coalesce(a -> 'money_to_come', '[]')) y loop
          if (select count(*) from aix_season_open_money(p ->> 'from') m where m.kind = k and ai_plain_key(m.name) = ai_plain_key(x ->> 'which')) > 1 then raise exception 'More than one is called "%". Use its id, from season_plan with show money.', left(x ->> 'which', 60); end if;
          select m.* into r from aix_season_open_money(p ->> 'from') m where m.kind = k and (m.id = aix_id(x ->> 'which') or ai_plain_key(m.name) = ai_plain_key(x ->> 'which'));
          if not found then raise exception '"%" isn''t one of those to decide about. season_plan with show money lists them.', left(x ->> 'which', 60); end if;
          v := v || jsonb_build_object(k, coalesce(v -> k, '{}') || jsonb_build_object(r.id, case x ->> 'choice' when 'not_buying' then 'drop' when 'not_coming' then 'gone' when 'move' then 'move' else 'leave' end));
          v_says := v_says || (r.name || ' (' || r.says || '): ' || replace(x ->> 'choice', '_', ' '));
        end loop;
      end if;
    when 'leads' then
      select coalesce(jsonb_agg(jsonb_build_object('role', l -> 'role', 'sub', coalesce(l ->> 'sub', ''), 'from', coalesce(l ->> 'from', ''), 'to', coalesce(l ->> 'to', ''))), '[]') into v_seen from jsonb_array_elements(coalesce(c -> 'leads', '[]')) l;
      v := v_seen;
      for x in select * from jsonb_array_elements(coalesce(a -> 'leads', '[]')) loop
        select * into r from aix_season_leads(p) l where ai_plain_key(l.label) = ai_plain_key(x ->> 'role') and (not x ? 'instead_of' or l.has = ai_person(x ->> 'instead_of'));
        if not found then raise exception 'There is no role called "%" in the plan. season_plan with show leads lists them.', left(x ->> 'role', 60); end if;
        if (select count(*) from aix_season_leads(p) l where ai_plain_key(l.label) = ai_plain_key(x ->> 'role') and (not x ? 'instead_of' or l.has = ai_person(x ->> 'instead_of'))) > 1 then raise exception 'Several people are %. Say instead_of whom.', r.label; end if;
        u := ai_person(x ->> 'to');
        if exists (select 1 from jsonb_array_elements(p -> 'people') y where y ->> 'id' = u::text and y ->> 'answer' in ('graduating', 'leaving')) then raise exception '% is leaving.', aix_name(u); end if;
        select coalesce(jsonb_agg(l), '[]') into v from jsonb_array_elements(v) l where not (l ->> 'role' = r.role and l ->> 'sub' = r.sub and l ->> 'from' = coalesce(r.has::text, ''));
        if u is distinct from r.has or r.has <> auth.uid() then v := v || jsonb_build_array(jsonb_build_object('role', r.role, 'sub', r.sub, 'from', coalesce(r.has::text, ''), 'to', u)); end if;
        v_says := v_says || (r.label || ': ' || aix_name(u) || case when r.has is null then '' when r.has = u then ' stays' else ' instead of ' || aix_name(r.has) end);
      end loop;
      -- saving makes a pick nobody who may give the role stands behind this person's own: said, as the page asks
      v_says := v_says || array(select 'Also becomes your pick: ' || aix_name(l.gets) || ' as ' || l.label from aix_season_leads(p) l where l.gets is not null and l.gets is distinct from l.has and coalesce(l.problem, '') <> '' and l.by_name is null);
    when 'ask_leads' then v := '{}'; v_done := true; v_says := '{Every lead who hasn''t decided is asked in their Inbox}';
    else
      v_seen := coalesce(c -> 'outside', '{}'); v := v_seen;
      for k in select * from aix_texts(a -> 'accounts_done') loop
        if k not in ('supabase', 'github', 'email', 'gmail') then raise exception 'The accounts are supabase, github, email and gmail.'; end if;
        if not v ? k then v := v || jsonb_build_object(k, jsonb_build_object('by', coalesce(aix_name(auth.uid()), ''), 'at', now())); v_says := v_says || (k || ' is handed over, checked by ' || aix_name(auth.uid())); else v_says := v_says || (k || ' was ticked already'); end if;
      end loop;
      v_done := v ?& array['supabase', 'github', 'email', 'gmail'];
  end case;
  if v_says = '{}' and not v_done then raise exception 'Say what to choose for this step.'; end if;
  return jsonb_build_object('choices', v, 'seen', v_seen, 'done', v_done, 'says', to_jsonb(v_says));
end;
$$;
create or replace function public.aix_season_step_no(p text)
returns int language sql immutable set search_path = public, pg_temp
as $$ select case p when 'leavers' then 1 when 'orders' then 2 when 'leads' then 3 when 'ask_leads' then 4 else 7 end $$;
create or replace function public.aix_season_save_step(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare p jsonb := season_plan(); v jsonb := aix_season_step(a, p); n int := aix_season_step_no(a ->> 'step');
begin
  perform ai_team_only();
  perform save_season_step_seen(p ->> 'season', n, v -> 'choices', case when (v ->> 'done')::boolean then true end, v -> 'seen');
  if n in (1, 3) and jsonb_typeof(p -> 'started') = 'object' then perform finish_season_people(); end if;   -- as the page: after the start it happens at once
  return '{}';
end;
$$;
/** Who leaves and who gets a role if the plan is carried out now, by name. */
create or replace function public.aix_season_people_say(p jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select coalesce((select jsonb_agg((x ->> 'name') || case x ->> 'answer' when 'graduating' then ' becomes an alum' else ' is taken off the team' end order by x ->> 'name') from jsonb_array_elements(p -> 'people') x where x ->> 'answer' in ('graduating', 'leaving') and coalesce(x ->> 'leave_problem', '') = ''), '[]')
    || coalesce((select jsonb_agg(aix_name(l.gets) || ' becomes ' || l.label order by l.label) from aix_season_leads(p) l where l.gets is not null and l.gets is distinct from l.has and coalesce(l.problem, '') = ''), '[]');
$$;
create or replace function public.aix_season_save_step_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare p jsonb := season_plan(); v jsonb := aix_season_step(a, p); v_now boolean := jsonb_typeof(p -> 'started') = 'object' and a ->> 'step' in ('leavers', 'leads');
begin
  perform ai_team_only();
  return jsonb_build_object('title', 'Save this step of the new season?', 'yes', case when v_now then 'Save and do it now' else 'Save' end, 'name', (p ->> 'season') || ': ' || case a ->> 'step' when 'leavers' then 'who is coming back' when 'orders' then 'last season''s orders' when 'leads' then 'this year''s leads' when 'ask_leads' then 'work not finished' else 'accounts outside one.solar' end,
    'link', 'admin/#/admin/new-season/' || aix_season_step_no(a ->> 'step'), 'rows', aix_rows('Marked as done', aix_yes((v ->> 'done')::boolean)), 'items', (v -> 'says') || case when v_now then aix_season_people_say(p) else '[]' end,
    'warning', case when v_now then 'The season has started, so this happens at once. People who leave lose access.' when a ->> 'step' in ('leavers', 'orders', 'leads') then 'Nothing changes until the season starts.' end,
    'print', ai_version(jsonb_build_array(v -> 'seen', p -> 'season', case when v_now then p -> 'people' end)), 'fields', a || jsonb_strip_nulls(jsonb_build_object('work_goes_to', (select jsonb_agg(aix_people_ids(x, 'from') || case when x ->> 'to' = 'nobody' then '{}' else aix_people_ids(x - 'from', 'to') - 'from' end) from jsonb_array_elements(a -> 'work_goes_to') x), 'leads', (select jsonb_agg(aix_people_ids(x, 'to', 'instead_of')) from jsonb_array_elements(a -> 'leads') x))));
end;
$$;

create or replace function public.aix_season_finish_people(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform finish_season_people(); return '{}'; end; $$;
create or replace function public.aix_season_finish_people_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare p jsonb := season_plan(); v jsonb := aix_season_people_say(season_plan());
begin
  perform ai_team_only();
  if jsonb_typeof(p -> 'started') is distinct from 'object' then raise exception 'The season hasn''t started yet.'; end if;
  if v = '[]' then raise exception 'There is nobody left that this person can finish.'; end if;
  return jsonb_build_object('title', 'Finish the people changes of this season now?', 'yes', 'Do it now', 'name', p ->> 'season', 'link', 'admin/#/admin/new-season/5', 'items', v, 'warning', 'People who leave lose access to the team''s pages.', 'print', ai_version(jsonb_build_array(p -> 'people', p -> 'choices' -> 'leads', p -> 'places')));
end;
$$;

/** One sponsor under several spellings: sponsorKey() in orders/js/sponsorGroups.js (compared in tests/aiPeople.test.mjs). */
create or replace function public.aix_season_sponsor_key(p_key text, p_name text)
returns text language sql immutable set search_path = public, pg_temp
as $$
  with w as (select x, n from regexp_split_to_table(btrim(regexp_replace(regexp_replace(replace(lower(regexp_replace(normalize(coalesce(p_name, ''), NFKD), U&'[\0300-\036F]', '', 'g')), '&', ' and '), '\(.*?\)', ' ', 'g'), '[^a-z0-9]+', ' ', 'g')), ' ') with ordinality y(x, n) where x <> ''),
  k as (select * from w where x <> all ('{the,inc,incorporated,llc,ltd,limited,corp,corporation,co,company,companies,international,intl,usa,us,america,americas,group,holdings,technologies,technology,tech,engineering,stores,store,industries,manufacturing,mfg,plc,gmbh,ag,sa,of}'::text[]))
  select coalesce(nullif(p_key, ''), (select string_agg(case when length(x) > 3 and x like '%s' and x not like '%ss' then left(x, -1) else x end, ' ' order by n) from (select * from k union all select * from w where not exists (select 1 from k)) z));
$$;
/** Sponsors who gave last season and aren't on this season's board, as step 6 lists them. */
create or replace function public.aix_season_again(p_from text, p_season text)
returns table(id uuid, name text) language sql stable set search_path = public, pg_temp
as $$
  with paid as (select x ->> 'key' as key from jsonb_array_elements(coalesce((select value -> 'stages' from app_settings where key = 'sponsors'), '[]')) x where x ->> 'kind' in ('received', 'done')),
  c as (select s.*, coalesce(aix_season_sponsor_key(s.sponsor_key, s.name), s.id::text) as who from sponsor_cards s)
  select distinct on (c.who) c.id, c.name from c where exists (select 1 from c x where x.who = c.who and x.season = p_from and x.stage in (select key from paid)) and not exists (select 1 from c x where x.who = c.who and x.season = p_season) order by c.who, c.season desc, c.created_at desc;
$$;
create or replace function public.aix_season_money(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v jsonb := aix_season_money_shows(a) -> 'fields'; v_season text := season_questions() ->> 'season'; v_car text;
begin
  perform ai_team_only();
  if (a ->> 'copy_budgets')::boolean then perform copy_season_budgets(v ->> 'from'); end if;
  if (a ->> 'left_over')::boolean then
    perform save_fund(aix_id(v ->> 'late'), jsonb_build_object('season', v_season, 'name', 'Left over from ' || (v ->> 'from'), 'kind', 'Other', 'expected', v ->> 'left', 'received', v ->> 'left', 'notes', 'Added on the New season page'));
  end if;
  if jsonb_array_length(coalesce(v -> 'ids', '[]')) > 0 then
    select car into v_car from sponsor_cards where car <> '' order by created_at desc limit 1;
    perform ask_sponsors_again(array(select jsonb_array_elements_text(v -> 'ids')::uuid), v_season, coalesce(v_car, ''));
  end if;
  if (a ->> 'done')::boolean then
    perform save_season_step_seen(v_season, 6, jsonb_build_object('budgets', case when (a ->> 'copy_budgets')::boolean then 'copy' else '' end, 'left', case when (a ->> 'left_over')::boolean then 'in' else 'out' end, 'sponsors', case when (a ->> 'all_sponsors')::boolean then 'all' when a ? 'sponsors' then 'some' else 'none' end), true, null);
  end if;
  return '{}';
end;
$$;
create or replace function public.aix_season_money_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare q jsonb := season_questions(); p jsonb := season_plan(); v_from text; v_ids jsonb := '[]'; v_names jsonb := '[]'; v_b jsonb; t text; v_left jsonb; v_late uuid; v_undo boolean;
begin
  perform ai_team_only();
  if (q ->> 'open')::boolean then raise exception 'This opens once the season has started.'; end if;
  if p -> 'done' ? '6' then raise exception '% set up the money already. Finances has it.', coalesce(nullif(p -> 'done' -> '6' ->> 'by', ''), 'Someone'); end if;
  if not (has_permission('finances.edit') and has_permission('request.order')) then raise exception 'This part is for the Treasurer.'; end if;
  select from_season into v_from from season_changes where undone_at is null order by id desc limit 1;
  if coalesce((a ->> 'copy_budgets')::boolean, false) then
    select season, budgets into v_from, v_b from season_budgets where season = v_from;
    if v_b is null then raise exception 'No budgets were kept for last season.'; end if;
  end if;
  if (a ->> 'all_sponsors')::boolean or a ? 'sponsors' then
    if not (has_permission('sponsors.view') or has_permission('sponsors.edit')) then raise exception 'Whoever runs the Sponsors board does this.'; end if;
    for t in select * from aix_texts(a -> 'sponsors') loop if not exists (select 1 from aix_season_again(v_from, q ->> 'season') s where ai_plain_key(s.name) = ai_plain_key(t)) then raise exception '"%" isn''t a sponsor to ask again. There are: %.', left(t, 60), coalesce((select left(string_agg(name, ', '), 500) from aix_season_again(v_from, q ->> 'season')), 'none'); end if; end loop;
    select coalesce(jsonb_agg(s.id order by s.name), '[]'), coalesce(jsonb_agg(s.name order by s.name), '[]') into v_ids, v_names from aix_season_again(v_from, q ->> 'season') s where (a ->> 'all_sponsors')::boolean or exists (select 1 from aix_texts(a -> 'sponsors') x where ai_plain_key(x) = ai_plain_key(s.name));
  end if;
  if (a ->> 'left_over')::boolean then
    perform aix_need_app('finances'); perform aix_need_app('sponsors');
    t := (select from_season from season_changes where undone_at is null order by id desc limit 1);
    select id into v_late from finance_funds where season = q ->> 'season' and name = 'Left over from ' || t and notes = 'Came after ' || t || ' ended' order by position limit 1;
    if exists (select 1 from finance_funds where season = q ->> 'season' and name = 'Left over from ' || t and id is distinct from v_late) then raise exception 'What was left over is in Finances already.'; end if;
    v_left := aix_season_left(t);
    if (v_left ->> 'left')::numeric = 0 then raise exception 'Nothing was left over.'; end if;
    v_undo := coalesce(p -> 'started' ->> 'undo_problem', '') = '';
  end if;
  if v_b is null and v_ids = '[]' and v_left is null and not coalesce((a ->> 'done')::boolean, false) then raise exception 'Say what to do: copy_budgets, left_over, which sponsors to ask again, or done.'; end if;
  return jsonb_build_object('title', 'Set up the new season''s money?', 'yes', 'Set it up', 'name', q ->> 'season', 'link', 'admin/#/admin/new-season/6',
    'rows', aix_rows('Budgets', case when v_b is not null then 'Copy ' || (select count(*) from jsonb_object_keys(coalesce(v_b -> 'amounts', '{}'))) || ' categories from ' || v_from || '. One that has an amount now keeps it' end, 'Sponsors to ask again', nullif(jsonb_array_length(v_ids), 0)::text, case when v_left ->> 'left' like '-%' then 'Too much spent in ' else 'Left over from ' end || t, 'took in ' || ai_money((v_left ->> 'received')::numeric) || ', spent ' || ai_money((v_left ->> 'spent')::numeric) || ': ' || replace(ai_money((v_left ->> 'left')::numeric), '$-', '-$'),
      'It becomes', case when v_left is not null then 'A funding source, received' || case when v_late is not null then '. It takes the place of the one for money that came late' else '' end end, 'Sponsors'' money', case when v_left is not null and not (has_permission('sponsors.view') or has_permission('sponsors.edit')) then 'Not counted: you don''t see the Sponsors board' end,
      'Marked as done', case when (a ->> 'done')::boolean then 'Yes. This step closes, and leaves your Inbox' end), 'items', v_names,
    'warning', case when v_undo then 'With what was left over brought in, starting the season can''t be undone any more.' end, 'print', ai_version(jsonb_build_array(v_b, v_ids, v_left, v_late)), 'fields', a || jsonb_build_object('from', v_from, 'ids', v_ids) || case when v_left is not null then jsonb_build_object('from', t, 'late', v_late, 'left', v_left ->> 'left') else '{}' end);
end;
$$;

create or replace function public.aix_season_past(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_season text := coalesce(a ->> 'season', (select from_season from season_changes where undone_at is null order by id desc limit 1)); v jsonb; k jsonb;
begin
  perform ai_team_only();
  if v_season is null then raise exception 'No season has ended on one.solar yet.'; end if;
  v := finished_season(v_season); k := v -> 'kept';
  if not aix_on('finances') then k := '{}'; v := v || '{"late": []}'; end if;
  if not aix_on('sponsors') then v := v || '{"cards": []}'; end if;
  return ai_lean(jsonb_build_object('season', v_season, 'ended', os_day((v ->> 'ended')::timestamptz), 'kept', jsonb_typeof(k) = 'object',
    'budgets', (select jsonb_agg(jsonb_build_object('category', e.k, 'budget', ai_money(e.x::numeric)) order by e.k) from jsonb_each_text(coalesce(k -> 'budgets' -> 'amounts', '{}')) e(k, x) where e.x ~ '^\d+(\.\d+)?$'), 'notes', ai_cut(k ->> 'notes', 2000),
    'sponsors', (select jsonb_agg(ai_lean(jsonb_build_object('sponsor', x -> 'name', 'stage', x -> 'stage', 'amount', ai_money((x ->> 'amount')::numeric))) order by x ->> 'name') from jsonb_array_elements(v -> 'cards') x),
    'after_it_ended', (select jsonb_agg(ai_lean(jsonb_build_object('what', x -> 'what', 'amount', ai_money((x ->> 'amount')::numeric), 'on', x -> 'on', 'by', x -> 'by'))) from jsonb_array_elements(v -> 'late') x), 'link', ai_url('finances/#/finances?season=' || v_season)));
end;
$$;

-- ---- Solar Evals -----------------------------------------------------------------------------------------------------------------
-- An evaluation about the reader counts as not there until its page shows it to them: aix_eval says so in one sentence for "no such
-- evaluation" and "not yours to see", and every list below leaves those out through ai_eval_ok.

create or replace function public.aix_eval_semester()
returns text language sql stable set search_path = public, pg_temp
as $$ select case when m <= 5 then 'Spring ' when m <= 7 then 'Summer ' else 'Fall ' end || y from (select extract(month from os_day(now())) as m, extract(year from os_day(now())) as y) x $$;
/** "Fall 2026" as a number that sorts (semesterKey in evals/summary.js); null for a label that can't be read. */
create or replace function public.aix_eval_semester_no(p text)
returns numeric language sql immutable set search_path = public, pg_temp
as $$ select (case when length(m[2]) = 2 then 2000 + m[2]::int else m[2]::int end) * 10 + case lower(m[1]) when 'winter' then 0 when 'spring' then 1 when 'summer' then 2 else 3 end
  from (select regexp_match(coalesce(p, ''), '\m(winter|spring|summer|fall|autumn)\M\D*(\d{4}|\d{2})\M', 'i') as m) x where m is not null $$;
create or replace function public.aix_eval(p text)
returns evals language plpgsql stable set search_path = public, pg_temp
as $$
declare e evals;
begin
  select * into e from evals y where y.id = aix_id(p) and ai_eval_ok(y);
  if e.id is null then raise exception 'There is no evaluation with that id that this person can open. The tool evals lists them.'; end if;
  return e;
end;
$$;
create or replace function public.aix_eval_about_me(e evals)
returns boolean language sql stable set search_path = public, pg_temp
as $$ select auth.uid() in (e.subject_id, e.member_id) or (e.kind = 'self' and e.evaluator_id = auth.uid()) or (coalesce(e.member_email, '') <> '' and lower(e.member_email) = (select lower(email) from profiles where id = auth.uid())) $$;
create or replace function public.aix_eval_arr(p jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select case when jsonb_typeof(p) = 'array' then p else '[]' end $$;
create or replace function public.aix_eval_rows(p_rubric jsonb)
returns table(n bigint, page text, c jsonb) language sql immutable set search_path = public, pg_temp
as $$ select row_number() over (order by p.n, k.n), p.p ->> 'name', k.c from jsonb_array_elements(aix_eval_arr(p_rubric -> 'pages')) with ordinality p(p, n), jsonb_array_elements(aix_eval_arr(p.p -> 'criteria')) with ordinality k(c, n) $$;
/** The boxes for words, with what each is for (boxRole in evals/index.html). */
create or replace function public.aix_eval_boxes(p_rubric jsonb)
returns table(n bigint, id text, title text, role text, page text) language sql immutable set search_path = public, pg_temp
as $$ select row_number() over (order by p.n, k.n), k.b ->> 'id', k.b ->> 'title', case when k.b ? 'role' then k.b ->> 'role' when k.b ->> 'id' = 'comments' or k.b ->> 'title' ~* 'member.*comment' then 'comments' when k.b ->> 'id' = 'evidence' or k.b ->> 'title' ~* 'evidence|contribution' then 'evidence' else '' end, p.p ->> 'name'
  from jsonb_array_elements(aix_eval_arr(p_rubric -> 'pages')) with ordinality p(p, n), jsonb_array_elements(aix_eval_arr(p.p -> 'boxes')) with ordinality k(b, n) $$;

/**
 * Who may evaluate whom in a kind of eval, as the page works it out (evaluatorsFor in evals/index.html): somebody's assigned evaluators, or everyone who fits.
 * People who may assign get everyone's; anybody else the pairs they are in themselves. Their own only where the self-eval page shows it to them. It says nothing about evaluations that exist.
 */
create or replace function public.ai_eval_pairs(p_type text)
returns table(subject uuid, evaluator uuid, assigned boolean) language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare s jsonb := (select settings from eval_types where id = p_type and active); me uuid := auth.uid(); v_all boolean := has_permission('evals.assign'); v_fit uuid[]; p uuid; v_as uuid[]; v_on boolean;
begin
  if me is null or not is_member(me) or s is null then return; end if;
  v_fit := array(select id from profiles where is_member(id) and eval_rule_match(s -> 'evaluators', id));
  v_on := eval_type_assigned(p_type);
  for p in select id from profiles where is_member(id) and eval_rule_match(s -> 'subjects', id) and (v_all and id <> me or me = any(v_fit) and id <> me or id = me and coalesce((s -> 'questionnaire' ->> 'on')::boolean, false)) loop
    v_as := case when v_on then eval_assigned_evaluators(p_type, p) else '{}' end;
    return query select p, x, cardinality(v_as) > 0 from unnest(v_fit) x where x <> p and (v_all and p <> me or me in (p, x))
      and case when cardinality(v_as) > 0 then x = any(v_as) when v_on then not coalesce((s ->> 'strict')::boolean, false) and x <> all (eval_chart_feedback(p_type, p)) else true end;
    if v_all and p <> me and cardinality(v_as) = 0 then return query select p, null::uuid, false; end if;
  end loop;
end;
$$;
revoke execute on function public.ai_eval_pairs(text) from public, anon;
grant execute on function public.ai_eval_pairs(text) to authenticated;
/** The kinds of eval, and whether this person writes them or gets a self-eval of them. */
create or replace function public.ai_eval_kinds()
returns table(id text, name text, settings jsonb, writes boolean, self_eval boolean) language sql stable security definer set search_path = public, pg_temp
as $$ select t.id, t.name, t.settings, eval_rule_match(t.settings -> 'evaluators', auth.uid()), coalesce((t.settings -> 'questionnaire' ->> 'on')::boolean, false) and eval_rule_match(t.settings -> 'subjects', auth.uid())
  from eval_types t where t.active and auth.uid() is not null and is_member(auth.uid()) order by t.sort, t.name $$;
revoke execute on function public.ai_eval_kinds() from public, anon;
grant execute on function public.ai_eval_kinds() to authenticated;

create or replace function public.aix_eval_kind(p text, p_for text default '')
returns eval_types language plpgsql stable set search_path = public, pg_temp
as $$
declare t eval_types; v_ids text[] := array(select id from ai_eval_kinds() where p_for = '' or p_for = 'write' and writes or p_for = 'self' and self_eval);
begin
  if coalesce(p, '') = '' then
    select * into t from eval_types where id = any(v_ids) and (cardinality(v_ids) = 1 or id = 'member');
  else select * into t from eval_types where id = any(v_ids) and (id = lower(btrim(p)) or ai_plain_key(name) = ai_plain_key(p)) limit 1; end if;
  if t.id is null then raise exception '%', case when v_ids = '{}' then case p_for when 'write' then 'This person isn''t set up to write any kind of evaluation.' else 'There is no self-eval for this person to write.' end
    else 'Say which kind of evaluation: ' || (select string_agg(name, ', ' order by sort) from eval_types where id = any(v_ids)) || '.' end; end if;
  return t;
end;
$$;
/** A form by its name, or the one the page would pick for somebody: their position's on the chart, else their division's, else the main one. Its latest version. */
create or replace function public.aix_eval_form(t eval_types, p_user uuid, p_form text)
returns eval_templates language plpgsql stable set search_path = public, pg_temp
as $$
declare v_top text := t.settings -> 'form' ->> 'track'; v_track text; v eval_templates; d text;
begin
  if coalesce(p_form, '') <> '' then
    select k.id into v_track from eval_tracks k where k.id = lower(btrim(p_form)) or ai_plain_key(k.name) = ai_plain_key(p_form) or ai_plain_key(regexp_replace(k.name, '\s+(CE|members)$', '', 'i')) = ai_plain_key(p_form) order by k.id <> v_top, k.parent_id is distinct from v_top limit 1;
    if v_track is null then raise exception 'There is no form called "%". evals_setup lists them.', left(p_form, 60); end if;
  elsif coalesce((t.settings -> 'form' ->> 'variants')::boolean, false) and p_user is not null then
    if t.settings -> 'evaluators' ->> 'rule' = 'chart' then
      select c.form_id into v_track from eval_chart c where c.type_id = t.id and c.form_id is not null and exists (select 1 from profile_roles r where r.user_id = p_user and r.role = c.role) order by c.sort limit 1;
    end if;
    select lower(btrim(x.name)) into d from person_org o join org_divisions x on x.id = o.division_id where o.user_id = p_user order by o.main desc limit 1;
    if v_track is null and d is not null then
      select k.id into v_track from eval_tracks k, lateral (select btrim(regexp_replace(lower(k.name), '\s*\m(ce|members)\s*$', '')) as bare) b where k.parent_id = v_top and (b.bare = d or strpos(lower(k.name), d) > 0 or strpos(d, b.bare) > 0) order by b.bare <> d, k.sort limit 1;
    end if;
  end if;
  select * into v from eval_templates where track_id = v_track order by created_at desc limit 1;
  if v.id is null and coalesce(p_form, '') <> '' then raise exception 'The form "%" has no saved version yet, so nothing can be written on it.', (select name from eval_tracks where id = v_track); end if;
  if v.id is null then select * into v from eval_templates where track_id = v_top order by created_at desc limit 1; end if;
  if v.id is null then raise exception '% evals need a form with a saved version first.', t.name; end if;
  return v;
end;
$$;
create or replace function public.aix_eval_variant(p_track text)
returns text language sql stable set search_path = public, pg_temp
as $$ select case when parent_id is not null then regexp_replace(name, '\s+(CE|members)$', '', 'i') else '' end from eval_tracks where id = p_track $$;
create or replace function public.aix_eval_words(p_status text, p_kind text)
returns text language sql immutable set search_path = public, pg_temp
as $$ select case p_status when 'draft' then 'draft' when 'shared' then 'shared' else case when p_kind = 'self' then 'sent in' else 'finished, not shared' end end $$;

-- their own self-eval
create or replace function public.aix_self_answers(e evals)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select jsonb_agg(ai_lean(jsonb_build_object('n', n, 'question', q ->> 'text', 'hint', q ->> 'hint')) || jsonb_build_object('answer', coalesce(e.answers ->> (q ->> 'id'), '')) order by n) from jsonb_array_elements(aix_eval_arr(e.rubric -> 'questions')) with ordinality y(q, n) $$;
create or replace function public.aix_my_self(p_id text, p_draft boolean default true)
returns evals language plpgsql stable set search_path = public, pg_temp
as $$
declare e evals;
begin
  if coalesce(p_id, '') <> '' then select * into e from evals where id = aix_id(p_id) and kind = 'self' and evaluator_id = auth.uid();
  else select * into e from evals where kind = 'self' and evaluator_id = auth.uid() order by status = 'draft' desc, created_at desc limit 1; end if;
  if coalesce(p_id, '') = '' and p_draft and (select count(*) from evals where kind = 'self' and evaluator_id = auth.uid() and status = 'draft') > 1 then
    raise exception 'They have more than one self-eval open: %. Say which, by its id.', (select string_agg(coalesce((select name from eval_types where id = x.type_id), 'Self-eval') || ', ' || x.semester || ' (' || x.id || ')', '; ' order by x.created_at) from evals x where x.kind = 'self' and x.evaluator_id = auth.uid() and x.status = 'draft'); end if;
  if e.id is null then raise exception 'They have no self-eval like that. evals_save_self starts one.'; end if;
  if p_draft and e.status <> 'draft' then raise exception 'That self-eval was sent in. Taking it back is on the website.'; end if;
  return e;
end;
$$;
create or replace function public.aix_evals_my_self_eval(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e evals; v_kinds jsonb;
begin
  perform ai_team_only();
  if a ? 'id' then e := aix_my_self(a ->> 'id', false); else select * into e from evals where kind = 'self' and evaluator_id = auth.uid() order by status = 'draft' desc, created_at desc limit 1; end if;
  if e.id is not null and (a ? 'id' or e.status = 'draft' or e.semester = aix_eval_semester()) then
    return ai_lean(jsonb_build_object('id', e.id, 'kind', (select name from eval_types where id = e.type_id), 'status', aix_eval_words(e.status, 'self'), 'semester', e.semester, 'division', e.division, 'subsystem', e.subsystem, 'evaluator', aix_name(e.ce_id),
      'input_from', (select jsonb_agg(aix_name(x)) from unnest(e.input_ids) x), 'questions', aix_self_answers(e), 'link', ai_url('evals/#/evals/' || e.id)))
      || case when e.status = 'draft' and e.ce_id is null then jsonb_build_object('may_pick_as_evaluator', (select coalesce(jsonb_agg(aix_name(evaluator) order by aix_name(evaluator)), '[]') from ai_eval_pairs(e.type_id) where subject = auth.uid())) else '{}' end;
  end if;
  select coalesce(jsonb_agg(ai_lean(jsonb_build_object('kind', k.name, 'may_pick_as_evaluator', (select jsonb_agg(aix_name(evaluator) order by aix_name(evaluator)) from ai_eval_pairs(k.id) where subject = auth.uid()),
    'questions', (select jsonb_agg(q -> 'text' order by n) from jsonb_array_elements(case when k.settings -> 'questionnaire' ->> 'source' = 'questionnaire' then coalesce((select questions from eval_questionnaires where id::text = k.settings -> 'questionnaire' ->> 'id'), eval_default_questions()) else eval_default_questions() end) with ordinality y(q, n))))), '[]') into v_kinds from ai_eval_kinds() k where k.self_eval;
  return ai_lean(jsonb_build_object('none_started_for', aix_eval_semester(), 'can_start', v_kinds, 'last_one', e.id)) || jsonb_build_object('note', 'evals_save_self starts one. The questions can change with the evaluator they pick.');
end;
$$;
create or replace function public.aix_evals_save_self(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare e evals; t eval_types; v eval_templates; v_id uuid; p jsonb := '{}'; x jsonb; q jsonb; v_ans jsonb; v_was jsonb := '[]'; v_pick uuid[]; v_new boolean := false; v_ce uuid; v_now text;
begin
  perform ai_team_only();
  if a ? 'kind' then t := aix_eval_kind(a ->> 'kind', 'self'); end if;
  if a ? 'id' then
    e := aix_my_self(a ->> 'id');
    if t.id is not null and e.type_id is distinct from t.id then raise exception 'That self-eval is a "%", not a "%", so nothing was written in it.', (select name from eval_types where id = e.type_id), t.name; end if;
  else   -- the draft that is open, and never one of another kind
    if t.id is null and (select count(distinct type_id) from evals where kind = 'self' and evaluator_id = auth.uid() and status = 'draft') > 1 then
      raise exception 'They have more than one self-eval open: %. Say which kind.', (select string_agg(distinct y.name, ', ') from evals x join eval_types y on y.id = x.type_id where x.kind = 'self' and x.evaluator_id = auth.uid() and x.status = 'draft'); end if;
    select * into e from evals where kind = 'self' and evaluator_id = auth.uid() and status = 'draft' and (t.id is null or type_id = t.id) order by created_at desc limit 1;
  end if;
  if e.id is null then
    v_new := true; if t.id is null then t := aix_eval_kind(null, 'self'); end if; v := aix_eval_form(t, auth.uid(), null);
    if exists (select 1 from evals where kind = 'self' and evaluator_id = auth.uid() and type_id = t.id and semester = coalesce(a ->> 'semester', aix_eval_semester()) and status <> 'draft') then raise exception 'They sent in a self-eval for % already.', coalesce(a ->> 'semester', aix_eval_semester()); end if;
    v_pick := array(select evaluator from ai_eval_pairs(t.id) where subject = auth.uid() and assigned);
    p := jsonb_build_object('type_id', t.id, 'template_id', v.id, 'semester', coalesce(a ->> 'semester', aix_eval_semester()),
      'division', coalesce((select d.name from person_org o join org_divisions d on d.id = o.division_id where o.user_id = auth.uid() order by o.main desc limit 1), aix_eval_variant(v.track_id), ''), 'subsystem', coalesce((select s.name from person_org o join org_subsystems s on s.id = o.subsystem_id where o.user_id = auth.uid() order by o.main desc limit 1), ''));
    if cardinality(v_pick) = 1 and not a ? 'evaluator' then p := p || jsonb_build_object('ce_id', v_pick[1]); end if;
  else t.id := e.type_id; end if;
  p := p || (select coalesce(jsonb_object_agg(k, a -> k), '{}') from unnest('{semester,division,subsystem}'::text[]) k where a ? k);
  if a ? 'evaluator' then
    v_ce := ai_person(a ->> 'evaluator');
    if not exists (select 1 from ai_eval_pairs(t.id) where subject = auth.uid() and evaluator = v_ce) then raise exception '% can''t be picked as their evaluator. These can: %.', aix_name(v_ce), coalesce((select string_agg(aix_name(evaluator), ', ') from ai_eval_pairs(t.id) where subject = auth.uid()), 'nobody yet; an Admin or the President assigns one'); end if;
    p := p || jsonb_build_object('ce_id', v_ce);
  end if;
  if a ? 'input_from' then p := p || jsonb_build_object('input_ids', (select coalesce(jsonb_agg(ai_person(y)), '[]') from aix_texts(a -> 'input_from') y)); end if;
  if p <> '{}' then
    v_id := eval_self_save(e.id, p);
    select * into e from evals where id = v_id;   -- another evaluator can mean other questions
  end if;
  if a ? 'answers' then
    v_ans := e.answers;
    for x in select * from jsonb_array_elements(a -> 'answers') loop
      select z into q from jsonb_array_elements(aix_eval_arr(e.rubric -> 'questions')) with ordinality y(z, n) where n = (x ->> 'n')::int;
      if q is null then raise exception 'There is no question %. It has % questions.', x ->> 'n', jsonb_array_length(aix_eval_arr(e.rubric -> 'questions')); end if;
      v_now := coalesce(v_ans ->> (q ->> 'id'), '');
      if btrim(v_now) <> '' and btrim(v_now) is distinct from btrim(coalesce(x ->> 'was', '')) then raise exception 'Question % has an answer already, so it was not replaced: "%". To replace it, send that text as "was".', x ->> 'n', left(v_now, 1500); end if;
      if v_now <> '' then v_was := v_was || jsonb_build_object('n', x -> 'n', 'answer', v_now); end if;
      v_ans := v_ans || jsonb_build_object(q ->> 'id', x ->> 'answer');
    end loop;
    perform eval_self_save(e.id, jsonb_build_object('answers', v_ans));
    e.answers := v_ans;
  end if;
  return ai_lean(jsonb_build_object('done', case when v_new then 'A self-eval was started' else 'Self-eval saved' end || '. Nobody else can read it until it is sent in.', 'id', e.id, 'was', v_was, 'evaluator', aix_name(e.ce_id), 'evaluator_missing', e.ce_id is null, 'questions', aix_self_answers(e), 'link', ai_url('evals/#/evals/' || e.id)));
end;
$$;
create or replace function public.aix_evals_submit_self(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform eval_self_submit((aix_my_self(a ->> 'id')).id, true); return '{}'; end; $$;
create or replace function public.aix_evals_submit_self_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e evals := aix_my_self(a ->> 'id'); v_no text;
begin
  perform ai_team_only();
  if e.ce_id is null then raise exception 'Pick who evaluates them first (evals_save_self with evaluator).'; end if;
  if not exists (select 1 from jsonb_each_text(e.answers) x where btrim(x.value) <> '') then raise exception 'Answer at least one question first.'; end if;
  select string_agg('No answer yet for "' || (q ->> 'text') || '"', E'\n' order by n) into v_no from jsonb_array_elements(aix_eval_arr(e.rubric -> 'questions')) with ordinality y(q, n) where btrim(coalesce(e.answers ->> (q ->> 'id'), '')) = '' and coalesce(q ->> 'hint', '') !~* 'optional';
  return jsonb_build_object('title', 'Submit your self-eval?', 'yes', 'Submit it', 'name', 'Self-eval, ' || coalesce((select name from eval_types where id = e.type_id) || ', ', '') || e.semester, 'link', 'evals/#/evals/' || e.id, 'before', 'Draft, only for you', 'after', 'Submitted to ' || aix_name(e.ce_id),
    'items', (select jsonb_agg((q ->> 'text') || ' — ' || coalesce(nullif(btrim(e.answers ->> (q ->> 'id')), ''), 'No answer') order by n) from jsonb_array_elements(aix_eval_arr(e.rubric -> 'questions')) with ordinality y(q, n)), 'rows', aix_rows('Still empty', v_no),
    'warning', 'It can only be taken back until they start their eval.' || case when (e.type_settings -> 'notify' ->> 'submitted')::boolean then ' ' || aix_told('They are told.') else '' end, 'record', jsonb_build_object('table', 'evals', 'id', e.id), 'print', ai_version(e.answers), 'fields', a || jsonb_build_object('id', e.id));
end;
$$;

-- an eval this person writes
create or replace function public.aix_my_eval(p text)
returns evals language plpgsql stable set search_path = public, pg_temp
as $$
declare e evals := aix_eval(p);
begin
  if e.kind = 'self' or e.evaluator_id is distinct from auth.uid() then raise exception 'Only the person who wrote that evaluation can do that.'; end if;
  return e;
end;
$$;
create or replace function public.aix_eval_state(e evals)
returns text language sql stable set search_path = public, pg_temp
as $$ select ai_version(jsonb_build_array(e.ratings, e.answers, e.fields, e.semester, e.division, e.subsystem, e.review_date, e.input_ids, e.status, e.member_name)) $$;
/** What to look at before finishing: evalProblems in evals/index.html (the same words; compared in tests/aiEvals.test.mjs). */
create or replace function public.aix_eval_problems(e evals)
returns text[] language sql stable set search_path = public, pg_temp
as $$
  with n as (select case when jsonb_array_length(aix_eval_arr(e.rubric -> 'scale')) = 0 then 5 else jsonb_array_length(aix_eval_arr(e.rubric -> 'scale')) end as n)
  select array(select 'No rating' || case when coalesce((e.rubric ->> 'noOption')::boolean, true) then ' or N/O' else '' end || ' for “' || coalesce(nullif(r.c ->> 'name', ''), 'untitled') || '”.' from aix_eval_rows(e.rubric) r where coalesce(e.ratings -> (r.c ->> 'id'), 'null') = 'null' order by r.n)
    || array(select 'Ratings away from the middle need specific examples in “' || b.title || '”.' from (select * from aix_eval_boxes(e.rubric) where role = 'evidence' order by n limit 1) b, n
      where btrim(coalesce(e.answers ->> b.id, '')) = '' and exists (select 1 from jsonb_each(e.ratings) x where jsonb_typeof(x.value) = 'number' and case when n.n % 2 = 1 then (x.value::text)::numeric <> (n.n + 1) / 2 else (x.value::text)::numeric not in (n.n / 2, n.n / 2 + 1) end))
    || array(select 'No name for the person.' where btrim(coalesce(e.member_name, '')) = '');
$$;
/** Whoever newly gives input is told by the database, where the kind says so. */
create or replace function public.aix_eval_told(e evals, p_old uuid[])
returns text language sql stable set search_path = public, pg_temp
as $$ select case when (e.type_settings -> 'notify' ->> 'input')::boolean and exists (select 1 from unnest(e.input_ids) x where x <> all (p_old)) then ' ' || aix_told('Asked for input, and told: ' || (select string_agg(aix_name(x), ', ') from unnest(e.input_ids) x where x <> all (p_old))) || '.' else '' end $$;
/** One that is there keeps its form: another one asked for is refused, not left aside. */
create or replace function public.aix_eval_same_form(p_what text, p_label text, p_type text, p_user uuid, p_form text)
returns void language plpgsql stable set search_path = public, pg_temp
as $$
declare v_is text; t eval_types;
begin
  if coalesce(p_form, '') = '' then return; end if;
  select * into t from eval_types where id = p_type;
  select id into v_is from eval_tracks where strpos(p_label, name || ' · ') = 1 order by length(name) desc limit 1;
  if v_is is distinct from (aix_eval_form(t, p_user, p_form)).track_id then
    raise exception '% is on the form "%" already, so it can''t go on with another one. Leave form out.', p_what, p_label; end if;
end;
$$;
create or replace function public.aix_evals_start(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid; t eval_types; u uuid; v eval_templates; r record; v_n int; v_had boolean := false;
begin
  perform ai_team_only();
  if not a ? 'person' then raise exception 'Say who it is about.'; end if;
  u := ai_person(a ->> 'person');
  if u = auth.uid() then raise exception 'Nobody writes their own evaluation. For a self-eval, use evals_save_self.'; end if;
  -- a self-eval they sent in that waits for this person: from that
  select count(*) over () as n, i.* into r from eval_inbox() i where i.member_id = u and (not a ? 'semester' or i.semester = a ->> 'semester') and (not a ? 'kind' or ai_plain_key(i.type_name) = ai_plain_key(a ->> 'kind')) order by i.submitted_at desc limit 1;
  if r.self_id is not null and (a ? 'semester' or r.semester = aix_eval_semester() or r.ce_eval_id is null) then
    perform aix_eval_same_form('Their self-eval', r.template_label, r.type_id, u, a ->> 'form');
    v_had := r.ce_eval_id is not null; v_id := eval_start_review(r.self_id);
  else
    t := aix_eval_kind(a ->> 'kind', 'write');
    if not exists (select 1 from ai_eval_pairs(t.id) where subject = u and evaluator = auth.uid()) then raise exception 'They don''t evaluate % in "%". Somebody else is assigned, or it isn''t for them.', aix_name(u), t.name; end if;
    select id into v_id from evals where kind <> 'self' and evaluator_id = auth.uid() and subject_id = u and type_id = t.id and semester = coalesce(a ->> 'semester', aix_eval_semester()) limit 1;
    v_had := v_id is not null;
    if v_had then perform aix_eval_same_form('The evaluation', (select template_label from evals where id = v_id), t.id, u, a ->> 'form'); end if;
    if v_id is null then
      v := aix_eval_form(t, u, a ->> 'form');
      v_id := eval_save(null, jsonb_build_object('type_id', t.id, 'template_id', v.id, 'subject_id', u, 'semester', coalesce(a ->> 'semester', aix_eval_semester()),
        'division', coalesce(nullif(aix_eval_variant(v.track_id), ''), (select d.name from person_org o join org_divisions d on d.id = o.division_id where o.user_id = u order by o.main desc limit 1), ''), 'subsystem', coalesce((select s.name from person_org o join org_subsystems s on s.id = o.subsystem_id where o.user_id = u order by o.main desc limit 1), '')));
    end if;
  end if;
  return jsonb_build_object('done', case when v_had then 'They had started that evaluation already.' else 'A draft was started for ' || aix_name(u) || '.' || (select aix_eval_told(e, '{}') from evals e where e.id = v_id) end || ' evals_form shows its questions.', 'id', v_id, 'link', ai_url('evals/#/evals/' || v_id));
end;
$$;
create or replace function public.aix_evals_form(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e evals := aix_my_eval(a ->> 'id');
begin
  perform ai_team_only();
  return ai_lean(jsonb_build_object('id', e.id, 'person', e.member_name, 'status', aix_eval_words(e.status, e.kind), 'semester', e.semester, 'division', e.division, 'subsystem', e.subsystem, 'review_date', e.review_date, 'input_from', (select jsonb_agg(aix_name(x)) from unnest(e.input_ids) x),
    'scale', aix_eval_arr(e.rubric -> 'scale'), 'to_rate', (select jsonb_agg(ai_lean(jsonb_build_object('what', r.c ->> 'name', 'part', r.page, 'levels', aix_eval_arr(r.c -> 'levels'))) || jsonb_build_object('rating', coalesce(e.ratings -> (r.c ->> 'id'), 'null')) order by r.n) from aix_eval_rows(e.rubric) r),
    'to_write', (select jsonb_agg(jsonb_build_object('title', b.title, 'text', coalesce(e.answers ->> b.id, '')) order by b.n) from aix_eval_boxes(e.rubric) b where b.role <> 'comments'),
    'notes_from_input', (select jsonb_agg(jsonb_build_object('by', n.author_name, 'text', n.body) order by n.updated_at) from eval_input_notes n where n.eval_id = e.id), 'still_to_do', to_jsonb(aix_eval_problems(e)), 'version', aix_eval_state(e), 'link', ai_url('evals/#/evals/' || e.id)))
    || jsonb_build_object('note', 'Only the person gives ratings. Never suggest one, and never fill one in that they didn''t say.');
end;
$$;
create or replace function public.aix_evals_write(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare e evals := aix_my_eval(a ->> 'id'); x jsonb; r jsonb; b record; v_r jsonb; v_a jsonb; v_was jsonb := '{}'; p jsonb := '{}'; v_n int; v_val jsonb; k text; v_old uuid[];
begin
  perform ai_team_only();
  v_old := e.input_ids;
  if e.status <> 'draft' then raise exception 'It is finished, so others may read it. Move it back to draft first (evals_set_stage).'; end if;
  if coalesce(a ->> 'version', '') = '' then raise exception 'Read it with evals_form first and send the "version" it gives you, so nothing written since is lost.'; end if;
  if a ->> 'version' <> aix_eval_state(e) then raise exception 'It was changed since you read it, so nothing was saved. Read it again with evals_form.' using errcode = 'OS409'; end if;
  v_r := e.ratings; v_a := e.answers; v_n := greatest(jsonb_array_length(aix_eval_arr(e.rubric -> 'scale')), 1);
  for x in select * from jsonb_array_elements(coalesce(a -> 'ratings', '[]')) loop
    select c into r from aix_eval_rows(e.rubric) where ai_plain_key(c ->> 'name') = ai_plain_key(x ->> 'what') or c ->> 'id' = x ->> 'what' order by n limit 1;
    if r is null then raise exception 'There is nothing called "%" to rate. evals_form lists it.', left(x ->> 'what', 80); end if;
    v_val := case when lower(btrim(x ->> 'rating')) in ('no', 'n/o', 'not observed') then '"NO"'::jsonb when x ->> 'rating' ~ '^\d{1,2}$' and (x ->> 'rating')::int between 1 and v_n then to_jsonb((x ->> 'rating')::int) when lower(x ->> 'rating') = 'none' then null else '"?"'::jsonb end;
    if v_val = '"?"' then raise exception 'The rating for "%" should be 1 to %, NO (not observed), or none to take it out.', r ->> 'name', v_n; end if;
    v_was := v_was || jsonb_build_object(r ->> 'name', coalesce(v_r -> (r ->> 'id'), 'null'));
    v_r := case when v_val is null then v_r - (r ->> 'id') else v_r || jsonb_build_object(r ->> 'id', v_val) end;
  end loop;
  for x in select * from jsonb_array_elements(coalesce(a -> 'words', '[]')) loop
    select * into b from aix_eval_boxes(e.rubric) z where z.role <> 'comments' and (ai_plain_key(z.title) = ai_plain_key(x ->> 'title') or z.id = x ->> 'title') limit 1;
    if b.id is null then raise exception 'There is no box called "%" to write in. There are: %.', left(x ->> 'title', 80), coalesce((select string_agg('"' || z.title || '"', ', ') from aix_eval_boxes(e.rubric) z where z.role <> 'comments'), 'none'); end if;
    v_was := v_was || jsonb_build_object(b.title, coalesce(v_a -> b.id, '""')); v_a := v_a || jsonb_build_object(b.id, x ->> 'text');
  end loop;
  foreach k in array '{semester,division,subsystem,review_date}'::text[] loop
    if a ? k then p := p || jsonb_build_object(k, a -> k); v_was := v_was || jsonb_build_object(k, to_jsonb(e) -> k); end if;
  end loop;
  if a ? 'input_from' then p := p || jsonb_build_object('input_ids', (select coalesce(jsonb_agg(ai_person(y)), '[]') from aix_texts(a -> 'input_from') y)); v_was := v_was || jsonb_build_object('input_from', (select coalesce(jsonb_agg(aix_name(y)), '[]') from unnest(e.input_ids) y)); end if;
  if v_r <> e.ratings then p := p || jsonb_build_object('ratings', v_r); end if;
  if v_a <> e.answers then p := p || jsonb_build_object('answers', v_a); end if;
  if p = '{}' then raise exception 'That is what it says already.'; end if;
  perform eval_save(e.id, p);
  select * into e from evals where id = e.id;
  return jsonb_build_object('done', 'Draft saved. It isn''t finished or shared.' || aix_eval_told(e, v_old), 'was', v_was, 'version', aix_eval_state(e), 'still_to_do', to_jsonb(aix_eval_problems(e)), 'link', ai_url('evals/#/evals/' || e.id));
end;
$$;

create or replace function public.aix_evals_set_stage(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform eval_set_status((aix_my_eval(a ->> 'id')).id, case a ->> 'stage' when 'finished' then 'final' when 'shared' then 'shared' when 'not_shared' then 'final' else 'draft' end); return '{}'; end; $$;
create or replace function public.aix_evals_set_stage_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e evals := aix_my_eval(a ->> 'id'); w text := a ->> 'stage'; s jsonb := e.type_settings; v_read text; v_to text;
begin
  perform ai_team_only();
  if w = 'finished' and e.status <> 'draft' or w = 'shared' and e.status = 'shared' or w = 'draft' and e.status = 'draft' then raise exception 'It is % already.', aix_eval_words(e.status, e.kind); end if;
  if w = 'not_shared' and e.status <> 'shared' then raise exception 'It isn''t shared.'; end if;
  if w = 'shared' and e.status = 'draft' then raise exception 'Finish it before sharing it.'; end if;
  if w = 'shared' and s -> 'visibility' -> 'eval' ->> 'subject' in ('never', 'final') then raise exception '%', case when s -> 'visibility' -> 'eval' ->> 'subject' = 'never' then 'This kind of evaluation isn''t shared with the person.' else 'They can already read it once it is finished.' end; end if;
  v_to := case w when 'draft' then 'draft' when 'shared' then 'shared' else 'final' end;
  -- who may read it then, as the page lists it
  v_read := concat_ws(', ', aix_name(auth.uid()), case when aix_eval_stage_reads(v_to, s, 'subject') then e.member_name end, case when cardinality(e.input_ids) > 0 and aix_eval_stage_reads(v_to, s, 'input') then (select string_agg(aix_name(x), ', ') from unnest(e.input_ids) x) end,
    case when aix_eval_stage_reads(v_to, s, 'viewers') then 'people whose role can "See all evals"' end, case when aix_eval_stage_reads(v_to, s, 'extra') then aix_eval_rule(s -> 'visibility' -> 'extraWho') end);
  return jsonb_build_object('title', case w when 'finished' then 'Mark this evaluation finished?' when 'shared' then 'Share this evaluation?' when 'not_shared' then 'Stop sharing this evaluation?' else 'Move this evaluation back to draft?' end, 'yes', case w when 'finished' then 'Mark finished' when 'shared' then 'Share it' when 'not_shared' then 'Stop sharing' else 'Back to draft' end,
    'name', e.member_name || ', ' || e.semester, 'link', 'evals/#/evals/' || e.id, 'before', initcap(left(aix_eval_words(e.status, e.kind), 1)) || substr(aix_eval_words(e.status, e.kind), 2), 'after', case w when 'finished' then 'Finished' when 'shared' then 'Shared with ' || e.member_name when 'not_shared' then 'Finished, not shared' else 'Draft' end,
    'rows', aix_rows('Can read it then', v_read), 'items', case when w = 'finished' then to_jsonb(aix_eval_problems(e)) else '[]' end,
    'warning', case when w = 'shared' then 'What they have read can''t be unseen.' || case when (s -> 'notify' ->> 'shared')::boolean then ' ' || aix_told('They are told.') else '' end when w = 'finished' then nullif(concat_ws(' ', case when aix_eval_problems(e) <> '{}' then 'Look at the list first.' end, case when (s -> 'notify' ->> 'finished')::boolean then aix_told('They are told that it is complete.') end), '') end,
    'record', jsonb_build_object('table', 'evals', 'id', e.id), 'print', aix_eval_state(e), 'fields', a || jsonb_build_object('id', e.id));
end;
$$;
create or replace function public.aix_eval_stage_reads(p_status text, s jsonb, p_who text)
returns boolean language sql stable set search_path = public, pg_temp
as $$ select case s -> 'visibility' -> 'eval' ->> p_who when 'draft' then true when 'final' then p_status in ('final', 'shared') when 'shared' then p_status = 'shared' else false end $$;
/** A rule in words: ruleText in evals/index.html. */
create or replace function public.aix_eval_rule(r jsonb)
returns text language sql stable set search_path = public, pg_temp
as $$ select case coalesce(r ->> 'rule', '') when 'anyone' then 'anyone on the team' when 'permission' then 'people whose role can "' || coalesce((select label from permissions where key = r ->> 'value'), r ->> 'value') || '"' when 'role' then 'people in the ' || coalesce((select label from roles where key = r ->> 'value'), r ->> 'value') || ' role'
    when 'group' then 'the "' || coalesce((select name from eval_groups where id = r ->> 'value'), '?') || '" group' when 'person' then coalesce(aix_name(aix_id(r ->> 'value')), 'one person') when 'chart' then 'whoever the evaluation chart says' else 'nobody else' end
  || coalesce(', except ' || (select string_agg(coalesce(l.label, x), ', ') from jsonb_array_elements_text(aix_eval_arr(r -> 'except')) x left join roles l on l.key = x), '') || case when coalesce(r ->> 'except_others', '') <> '' then ', not counting people whose role has its own eval' else '' end $$;

create or replace function public.aix_evals_meeting(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform eval_schedule_meeting((aix_my_eval(a ->> 'id')).id, ai_moment(a ->> 'at'), coalesce(a ->> 'place', '')); return '{}'; end; $$;
create or replace function public.aix_evals_meeting_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e evals := aix_my_eval(a ->> 'id'); v timestamptz := ai_moment(a ->> 'at');
begin
  perform ai_team_only();
  if v is null then perform aix_not_with(a, '{place}', 'taking the meeting off'); end if;
  if e.status = 'draft' then raise exception 'Mark the evaluation finished first.'; end if;
  if not coalesce((e.type_settings ->> 'meeting')::boolean, true) then raise exception 'This kind of evaluation doesn''t have a meeting.'; end if;
  return jsonb_build_object('title', case when v is null then 'Take the eval meeting off?' else 'Set this eval meeting?' end, 'yes', case when v is null then 'Take it off' else 'Set the meeting' end, 'name', e.member_name || ', ' || e.semester, 'link', 'evals/#/evals/' || e.id,
    'before', coalesce(ai_when(e.meeting_at) || coalesce(', ' || nullif(e.meeting_place, ''), ''), 'No meeting'), 'after', coalesce(ai_when(v) || coalesce(', ' || nullif(btrim(a ->> 'place'), ''), ''), 'No meeting'), 'warning', case when v is not null and (e.type_settings -> 'notify' ->> 'meeting')::boolean then aix_told('They are told the time and the place.') when v is null then 'They aren''t told, so tell them yourself.' end,
    'record', jsonb_build_object('table', 'evals', 'id', e.id), 'print', aix_eval_state(e), 'fields', a || jsonb_build_object('id', e.id));
end;
$$;
create or replace function public.aix_evals_comment(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare e evals := aix_eval(a ->> 'id');
begin
  perform ai_team_only();
  if e.kind = 'self' or not aix_eval_about_me(e) then raise exception 'They can only comment on an evaluation of themselves that they may read.'; end if;
  if btrim(coalesce(e.member_comments, '')) <> '' and btrim(e.member_comments) is distinct from btrim(coalesce(a ->> 'was', '')) then raise exception 'They wrote comments there already, so they were not replaced: "%". To replace them, send that text as "was".', left(e.member_comments, 2000); end if;
  perform eval_member_comment(e.id, a ->> 'text');
  return ai_lean(jsonb_build_object('done', 'Comments saved on the evaluation. Its evaluator can read them.', 'was', e.member_comments, 'link', ai_url('evals/#/evals/' || e.id)));
end;
$$;
create or replace function public.aix_evals_input_note(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare e evals := aix_eval(a ->> 'id'); v_now text := (select body from eval_input_notes where eval_id = aix_id(a ->> 'id') and author_id = auth.uid());
begin
  perform ai_team_only();
  if btrim(coalesce(v_now, '')) <> '' and btrim(v_now) is distinct from btrim(coalesce(a ->> 'was', '')) then raise exception 'They wrote a note there already, so it was not replaced: "%". To replace it, send that text as "was".', left(v_now, 2000); end if;
  if length(a ->> 'text') > 4000 then raise exception 'A note holds 4,000 characters.'; end if;
  perform eval_input_note_save(e.id, a ->> 'text');
  return ai_lean(jsonb_build_object('done', case when btrim(a ->> 'text') = '' then 'The note was taken away.' else 'Note saved. Only its evaluator reads it.' end, 'was', v_now, 'link', ai_url('evals/#/evals/' || e.id)));
end;
$$;
create or replace function public.aix_evals_delete_draft(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform eval_delete((aix_evals_delete_draft_shows(a) -> 'fields' ->> 'id')::uuid); return '{}'; end; $$;
create or replace function public.aix_evals_delete_draft_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e evals := aix_eval(a ->> 'id');
begin
  perform ai_team_only();
  if e.evaluator_id is distinct from auth.uid() then raise exception 'Only the person who wrote it can delete it.'; end if;
  if e.status <> 'draft' then raise exception 'Only drafts can be deleted.'; end if;
  return jsonb_build_object('title', 'Delete this draft?', 'yes', 'Delete it', 'name', case when e.kind = 'self' then 'Your self-eval, ' else 'Evaluation of ' || e.member_name || ', ' end || coalesce((select name from eval_types where id = e.type_id) || ', ', '') || e.semester, 'link', 'evals/#/evals/' || e.id, 'before', 'Draft', 'after', 'Gone', 'warning', 'What is written in it is gone for good.', 'twice', true, 'record', jsonb_build_object('table', 'evals', 'id', e.id), 'print', aix_eval_state(e), 'fields', a || jsonb_build_object('id', e.id));
end;
$$;

create or replace function public.aix_evals_to_do(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v_sem text := coalesce(a ->> 'semester', aix_eval_semester()); v jsonb;
begin
  perform ai_team_only();
  select coalesce(jsonb_agg(ai_lean(jsonb_build_object('person', i.member_name, 'semester', i.semester, 'kind', i.type_name, 'sent_in', os_day(i.submitted_at), 'state', case coalesce(i.ce_status, '') when '' then 'not started' when 'draft' then 'started' when 'final' then 'finished, not shared' else 'shared' end, 'meeting', ai_when(i.meeting_at), 'eval', i.ce_eval_id)) order by i.ce_status = 'shared', i.submitted_at), '[]') into v from eval_inbox() i where is_member() and (a ? 'semester' and i.semester = v_sem or not a ? 'semester' and (i.semester = v_sem or i.ce_status is distinct from 'shared'));
  return ai_list('self_evals_sent_to_them', v, a) || ai_lean(jsonb_build_object('semester', v_sem,
    -- from who evaluates whom and what was sent to this person, so it can't say whether anyone started
    'not_sent_in_yet', (select jsonb_agg(ai_lean(jsonb_build_object('person', aix_name(p.subject), 'kind', k.name)) order by aix_name(p.subject)) from ai_eval_kinds() k join eval_types t on t.id = k.id cross join lateral (select subject from ai_eval_pairs(k.id) x where x.assigned and x.evaluator = auth.uid() and not exists (select 1 from ai_eval_pairs(k.id) y where y.subject = x.subject and y.evaluator <> auth.uid())) p
      where (k.settings -> 'questionnaire' ->> 'on')::boolean and not exists (select 1 from eval_inbox() i where i.member_id = p.subject and i.type_id = k.id and i.semester = v_sem) and not exists (select 1 from evals e where e.kind <> 'self' and e.evaluator_id = auth.uid() and e.subject_id = p.subject and e.type_id = k.id and e.semester = v_sem)),
    'own_drafts', (select jsonb_agg(jsonb_build_object('id', e.id, 'person', e.member_name, 'semester', e.semester, 'still_to_do', cardinality(aix_eval_problems(e))) order by e.updated_at desc) from evals e where e.kind <> 'self' and e.evaluator_id = auth.uid() and e.status = 'draft' and ai_eval_ok(e)),
    'asked_for_input', (select jsonb_agg(jsonb_build_object('id', e.id, 'person', e.member_name, 'evaluator', aix_name(e.evaluator_id), 'note_written', exists (select 1 from eval_input_notes n where n.eval_id = e.id and n.author_id = auth.uid()))) from evals e where e.kind <> 'self' and e.status = 'draft' and auth.uid() = any(e.input_ids) and ai_eval_ok(e) and (e.type_settings -> 'input' ->> 'notes')::boolean)));
end;
$$;

-- averages: evals/summary.js (compared in tests/aiEvals.test.mjs)
create or replace function public.aix_eval_five(p jsonb, p_levels int)
returns float8 language sql immutable set search_path = public, pg_temp
as $$ select case when jsonb_typeof(p) = 'number' and p_levels >= 2 and (p::text)::numeric between 1 and p_levels then 1 + (((p::text)::float8 - 1) * 4) / (p_levels - 1) end $$;
create or replace function public.aix_eval_scored(p_type text)
returns table(id uuid, semester text, division text, subsystem text, avg float8, cats jsonb, person text) language sql stable set search_path = public, pg_temp
as $$
  with t as (select settings, not (coalesce((settings -> 'form' ->> 'variants')::boolean, false) and exists (select 1 from eval_tracks where parent_id = settings -> 'form' ->> 'track') and coalesce(nullif(settings -> 'labels' ->> 'variant', ''), 'Division') !~* 'division') as org from eval_types where id = p_type),
  e as (select e.*, greatest(jsonb_array_length(aix_eval_arr(e.rubric -> 'scale')), 0) as levels from evals e where e.kind <> 'self' and e.status in ('final', 'shared') and coalesce(e.type_id, 'member') = p_type and ai_eval_ok(e) and (not aix_eval_about_me(e) or e.status = 'shared')),
  r as (select e.id, r.n, r.c, aix_eval_five(e.ratings -> (r.c ->> 'id'), case when e.levels = 0 then 5 else e.levels end) as v from e, aix_eval_rows(e.rubric) r),
  c as (select id, btrim(c ->> 'name') as name, avg(v) as v from r where v is not null and btrim(coalesce(c ->> 'name', '')) <> '' and not coalesce((c ->> 'writeIn')::boolean, false) group by 1, 2)
  -- where the person is in People, as the page places it; somebody who isn't there keeps what their evaluation says
  select e.id, coalesce(nullif(regexp_replace(btrim(e.semester), '\s+', ' ', 'g'), ''), 'No semester'), coalesce(nullif(regexp_replace(btrim(coalesce(o.div, e.division)), '\s+', ' ', 'g'), ''), 'No division'), regexp_replace(btrim(case when o.div is not null then coalesce(o.sub, '') else e.subsystem end), '\s+', ' ', 'g'), (select avg(v) from r where r.id = e.id), (select jsonb_object_agg(c.name, c.v) from c where c.id = e.id), e.member_name
  from e cross join t left join lateral (select d.name as div, s.name as sub from person_org g join org_divisions d on d.id = g.division_id left join org_subsystems s on s.id = g.subsystem_id where t.org and g.user_id = coalesce(e.subject_id, e.member_id) order by g.main desc, g.id limit 1) o on true
  where exists (select 1 from r where r.id = e.id and r.v is not null);
$$;
create or replace function public.aix_evals_summary(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare t eval_types := aix_eval_kind(coalesce(a ->> 'kind', 'member')); w text := coalesce(a ->> 'by', 'team'); v jsonb;
begin
  perform ai_team_only();
  with x as (select * from aix_eval_scored(t.id) s where (not a ? 'semester' or lower(s.semester) = lower(btrim(a ->> 'semester'))) and (not a ? 'division' or lower(s.division) = lower(btrim(a ->> 'division')))),
  g as (
    select null::text as k, null::text as k2, semester, avg(avg) as avg, count(*) as n from x where w = 'team' group by semester
    union all select min(division), null, semester, avg(avg), count(*) from x where w = 'division' group by lower(division), semester
    union all select min(subsystem), min(division), semester, avg(avg), count(*) from x where w = 'subsystem' and subsystem <> '' group by lower(division), lower(subsystem), semester
    union all select c.key, null, semester, avg(c.value::float8), count(*) from x, jsonb_each_text(x.cats) c where w = 'question' group by c.key, semester
    union all select person, id::text, semester, avg, null from x where w = 'eval')
  select coalesce(jsonb_agg(ai_lean(jsonb_build_object(case w when 'question' then 'question' when 'eval' then 'person' else w end, case when w = 'team' then null else k end, 'division', case when w = 'subsystem' then k2 end, 'id', case when w = 'eval' then k2 end, 'semester', semester, 'evals', n)) || jsonb_build_object('average', round(avg::numeric, 2))
    order by aix_eval_semester_no(semester) desc nulls last, case when w = 'eval' then -avg end, lower(k), lower(k2)), '[]') into v from g;
  return ai_list('averages', v, a) || jsonb_build_object('kind', t.name, 'out_of', 5, 'note', 'Finished evaluations only. One about this person counts only once it is shared with them.');
end;
$$;
create or replace function public.aix_evals_compare(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e evals := aix_eval(a ->> 'id'); w evals; v_n int; v_m int;
begin
  perform ai_team_only();
  if e.kind = 'self' then raise exception 'Self-evals have no scores to compare.'; end if;
  select * into w from evals x where x.kind <> 'self' and x.id <> e.id and x.status in ('final', 'shared') and x.type_id is not distinct from e.type_id and ai_eval_ok(x) and (case when coalesce(e.subject_id, e.member_id) is not null then coalesce(x.subject_id, x.member_id) = coalesce(e.subject_id, e.member_id) else lower(btrim(x.member_name)) = lower(btrim(e.member_name)) end)
    and aix_eval_semester_no(x.semester) < aix_eval_semester_no(e.semester) order by aix_eval_semester_no(x.semester) desc limit 1;
  if w.id is null then raise exception 'There is no earlier evaluation of the same kind that this person can open.'; end if;
  v_n := greatest(jsonb_array_length(aix_eval_arr(e.rubric -> 'scale')), 2); v_m := greatest(jsonb_array_length(aix_eval_arr(w.rubric -> 'scale')), 2);
  return jsonb_build_object('person', e.member_name, 'now', e.semester, 'before', w.semester, 'before_id', w.id, 'scores', (select coalesce(jsonb_agg(jsonb_build_object('what', r.c ->> 'name', 'now', x.v, 'before', y.v, 'change', round((x.v - y.v)::numeric, 2)) order by r.n), '[]') from aix_eval_rows(e.rubric) r left join lateral (select c from aix_eval_rows(w.rubric) o where ai_plain_key(o.c ->> 'name') = ai_plain_key(r.c ->> 'name') limit 1) o on true
    cross join lateral (select aix_eval_five(e.ratings -> (r.c ->> 'id'), v_n) as v) x cross join lateral (select aix_eval_five(w.ratings -> (o.c ->> 'id'), v_m) as v) y where x.v is not null or y.v is not null), 'note', 'On a scale of 1 to 5.');
end;
$$;

-- who evaluates whom
create or replace function public.aix_eval_labels(p text[])
returns text language sql stable set search_path = public, pg_temp
as $$ select string_agg(label, ', ' order by sort, key) from roles where key = any(p) $$;
create or replace function public.aix_evals_who(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb; v_sees boolean := has_permission('evals.assign'); t eval_types;
begin
  perform ai_team_only();
  if a ? 'person' or coalesce((a ->> 'everyone')::boolean, false) then
    if not v_sees and coalesce(a ->> 'person', '') <> 'me' then raise exception 'Only people who assign evaluations can look up who evaluates somebody. Without a person, this shows the chart.'; end if;
    t := aix_eval_kind(a ->> 'kind');
    with p as (select subject, evaluator, assigned from ai_eval_pairs(t.id) where not a ? 'person' and subject <> auth.uid() or a ? 'person' and subject = ai_person(a ->> 'person'))
    select coalesce(jsonb_agg(ai_lean(jsonb_build_object('person', aix_name(subject), 'evaluated_by', (select jsonb_agg(aix_name(x) order by aix_name(x)) from unnest(ev) x), 'not_on_the_chart_can_pick_from', nullif(free, 0))) order by aix_name(subject)), '[]') into v
    from (select subject, array_agg(evaluator) filter (where assigned) as ev, count(evaluator) filter (where not assigned) as free from p group by subject) x;
    return ai_list('people', v, a) || jsonb_build_object('kind', t.name, 'note', 'This is who may write an evaluation, not whether there is one.');
  end if;
  select coalesce(jsonb_agg(ai_lean(jsonb_build_object('position', (select label from roles where key = c.role), 'under', (select label from roles where key = c.reports_to), 'kind', (select name from eval_types where id = c.type_id), 'evaluated_by', aix_eval_labels(c.evaluators), 'feedback_from', aix_eval_labels(c.feedback), 'feedback_picked_from', aix_eval_labels(c.feedback_pick), 'form', (select name from eval_tracks where id = c.form_id), 'note', c.note)) order by c.sort), '[]') into v from eval_chart c;
  return jsonb_build_object('chart', v, 'kinds_that_use_it', (select coalesce(jsonb_agg(name), '[]') from eval_types where settings -> 'evaluators' ->> 'rule' = 'chart'))
    || case when v_sees then jsonb_build_object('exceptions', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', (select name from eval_types where id = x.type_id), 'who', case x.subject_kind when 'role' then (select label from roles where key = x.subject_value) else aix_name(aix_id(x.subject_value)) end, 'evaluated_by', case x.evaluator_kind when 'role' then (select label from roles where key = x.evaluator_value) else aix_name(aix_id(x.evaluator_value)) end) order by x.created_at), '[]') from eval_assignments x where x.subject_value <> auth.uid()::text), 'note', 'Lines about this person are never listed here.') else '{}' end;
end;
$$;
create or replace function public.aix_eval_side(p text)
returns text[] language plpgsql stable set search_path = public, pg_temp
as $$
declare k text := (select key from roles where key not in ('guest', 'alumni') and (key = p or ai_plain_key(label) = ai_plain_key(p)) limit 1);
begin if k is not null then return array['role', k]; end if; return array['person', ai_person(p)::text]; end;
$$;
create or replace function public.aix_evals_assign(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare f jsonb := aix_evals_assign_shows(a) -> 'fields';
begin
  perform ai_team_only();
  if a ->> 'action' = 'remove' then perform eval_unassign((f ->> 'id')::uuid);
  else perform eval_assign(jsonb_build_object('type_id', f -> 'kind', 'subject_kind', f -> 'who_kind', 'subject_value', f -> 'who', 'evaluator_kind', f -> 'by_kind', 'evaluator_value', f -> 'by')); end if;
  return '{}';
end;
$$;
create or replace function public.aix_evals_assign_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare t eval_types := aix_eval_kind(a ->> 'kind'); s text[] := aix_eval_side(a ->> 'who'); b text[] := aix_eval_side(a ->> 'by'); x eval_assignments; v_who text; v_by text; v_was text;
begin
  perform ai_team_only();
  if s[2] = auth.uid()::text then raise exception 'Who evaluates themselves is changed on the website.'; end if;
  if s[1] = 'role' and s[2] = any(aix_roles_of(auth.uid())) then raise exception 'They have that position themselves, so who evaluates it is changed on the website.'; end if;
  if s = b then raise exception 'Nobody evaluates themselves. Pick someone else.'; end if;
  v_who := case s[1] when 'role' then (select label from roles where key = s[2]) else aix_name(s[2]::uuid) end; v_by := case b[1] when 'role' then (select label from roles where key = b[2]) else aix_name(b[2]::uuid) end;
  select * into x from eval_assignments where type_id = t.id and subject_kind = s[1] and subject_value = s[2] and evaluator_kind = b[1] and evaluator_value = b[2];
  if (x.id is null) = (a ->> 'action' = 'remove') then raise exception '%', case when x.id is null then 'There is no such exception.' else 'That is there already.' end; end if;
  select string_agg(case evaluator_kind when 'role' then (select label from roles where key = evaluator_value) else aix_name(aix_id(evaluator_value)) end, ', ' order by created_at) into v_was from eval_assignments where type_id = t.id and subject_kind = s[1] and subject_value = s[2];
  return jsonb_build_object('title', case when x.id is null then 'Set who evaluates them?' else 'Take this exception away?' end, 'yes', case when x.id is null then 'Set it' else 'Take it away' end, 'name', v_who || ', ' || t.name, 'link', 'evals/#/assign', 'before', coalesce('Evaluated by ' || v_was, 'As the chart says'), 'after', case when x.id is null then 'Evaluated by ' || concat_ws(', ', v_was, v_by) else 'Not by ' || v_by || ' any more' end,
    'warning', case when s[1] = 'person' then 'Exceptions for a person replace what the chart says for them.' end, 'record', jsonb_build_object('table', 'eval_types', 'id', t.id), 'print', ai_version(to_jsonb(coalesce(v_was, ''))), 'fields', a || jsonb_strip_nulls(jsonb_build_object('kind', t.id, 'who_kind', s[1], 'who', s[2], 'by_kind', b[1], 'by', b[2], 'id', x.id)));
end;
$$;
create or replace function public.aix_evals_save_chart(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare f jsonb := aix_evals_save_chart_shows(a) -> 'fields';
begin
  perform ai_team_only();
  if f -> 'save' is null then perform eval_chart_remove(f ->> 'position'); else perform eval_chart_save(f ->> 'position', f -> 'save'); end if;
  return '{}';
end;
$$;
create or replace function public.aix_evals_save_chart_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare k text := aix_role(a ->> 'position'); c eval_chart; n eval_chart; v_save jsonb; v_off boolean := coalesce((a ->> 'take_off')::boolean, false);
begin
  perform ai_team_only();
  if k = any(aix_roles_of(auth.uid())) then raise exception 'They have that position themselves, so who evaluates it is changed on the website.'; end if;
  if v_off then perform aix_not_with(a, '{evaluated_by,feedback_from,feedback_picked_from,under,kind,form,about}', 'take_off'); end if;
  select * into c from eval_chart where role = k; n := c;
  if v_off then
    if c.role is null then raise exception 'That position isn''t on the chart.'; end if;
  else
    if not a ?| array['under', 'kind', 'evaluated_by', 'feedback_from', 'feedback_picked_from', 'form', 'about'] then raise exception 'Say what to change.'; end if;
    if a ? 'under' then n.reports_to := case when a ->> 'under' = '' then null else aix_role(a ->> 'under') end; end if;
    if a ? 'kind' then n.type_id := (aix_eval_kind(a ->> 'kind')).id; end if;
    if a ? 'evaluated_by' then n.evaluators := array(select aix_role(x) from aix_texts(a -> 'evaluated_by') x); end if;
    if a ? 'feedback_from' then n.feedback := array(select aix_role(x) from aix_texts(a -> 'feedback_from') x); end if;
    if a ? 'feedback_picked_from' then n.feedback_pick := array(select aix_role(x) from aix_texts(a -> 'feedback_picked_from') x); end if;
    if a ? 'form' then n.form_id := case when a ->> 'form' = '' then null else (aix_eval_form((select t from eval_types t where t.id = coalesce(n.type_id, 'member')), null, a ->> 'form')).track_id end; end if;
    if a ? 'about' then n.note := a ->> 'about'; end if;
    v_save := jsonb_build_object('reports_to', n.reports_to, 'type_id', coalesce(n.type_id, 'member'), 'evaluators', coalesce(to_jsonb(n.evaluators), '[]'), 'feedback', coalesce(to_jsonb(n.feedback), '[]'), 'feedback_pick', coalesce(to_jsonb(n.feedback_pick), '[]'), 'form_id', n.form_id, 'note', coalesce(n.note, ''));
  end if;
  return jsonb_build_object('title', case when v_off then 'Take this position off the evaluation chart?' else 'Change the evaluation chart?' end, 'yes', case when v_off then 'Take it off' else 'Change it' end, 'name', (select label from roles where key = k), 'link', 'evals/#/assign',
    'before', case when c.role is null then 'Not on the chart' else 'Evaluated by ' || coalesce(aix_eval_labels(c.evaluators), 'nobody') end, 'after', case when v_off then 'Not on the chart' else 'Evaluated by ' || coalesce(aix_eval_labels(n.evaluators), 'nobody') end,
    'rows', case when v_off then '[]' else aix_change('Kind', (select name from eval_types where id = c.type_id), (select name from eval_types where id = coalesce(n.type_id, 'member'))) || aix_change('Under', (select label from roles where key = c.reports_to), (select label from roles where key = n.reports_to)) || aix_change('Feedback from', aix_eval_labels(c.feedback), aix_eval_labels(n.feedback))
      || aix_change('Feedback picked from', aix_eval_labels(c.feedback_pick), aix_eval_labels(n.feedback_pick)) || aix_change('Form', (select name from eval_tracks where id = c.form_id), (select name from eval_tracks where id = n.form_id)) || aix_change('Note', c.note, n.note) end,
    'warning', case when v_off then 'Positions under it move up one place.' else 'This decides who writes, and with that who reads, evaluations of everyone in this position.' end, 'print', ai_version(coalesce(to_jsonb(c), '{}')), 'fields', a || jsonb_build_object('position', k) || case when v_off then '{}' else jsonb_build_object('save', v_save) || jsonb_strip_nulls(jsonb_build_object('under', case when a ? 'under' then coalesce(n.reports_to, '') end, 'kind', case when a ? 'kind' then n.type_id end, 'evaluated_by', case when a ? 'evaluated_by' then to_jsonb(n.evaluators) end, 'feedback_from', case when a ? 'feedback_from' then to_jsonb(n.feedback) end, 'feedback_picked_from', case when a ? 'feedback_picked_from' then to_jsonb(n.feedback_pick) end, 'form', case when a ? 'form' then coalesce(n.form_id, '') end)) end);
end;
$$;
create or replace function public.aix_evals_change_evaluator(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ declare f jsonb := aix_evals_change_evaluator_shows(a) -> 'fields'; begin perform ai_team_only(); perform eval_change_evaluator((f ->> 'id')::uuid, (f ->> 'to')::uuid, coalesce(a ->> 'reason', '')); return '{}'; end; $$;
create or replace function public.aix_evals_change_evaluator_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare e evals := aix_eval(a ->> 'id'); u uuid := ai_person(a ->> 'to');
begin
  perform ai_team_only();
  if aix_eval_about_me(e) then raise exception 'Evaluations about themselves are changed on the website.'; end if;
  if u = coalesce(case when e.kind = 'self' then e.evaluator_id end, e.subject_id, e.member_id) then raise exception 'Someone can''t be their own evaluator.'; end if;
  if e.kind <> 'self' and e.status <> 'draft' then raise exception 'It is finished. Its evaluator has to move it back to draft first.'; end if;
  return jsonb_build_object('title', 'Give this evaluation to someone else to write?', 'yes', 'Change the evaluator', 'name', e.member_name || ', ' || e.semester, 'link', 'evals/#/evals/' || e.id, 'before', aix_name(case when e.kind = 'self' then e.ce_id else e.evaluator_id end), 'after', aix_name(u), 'rows', aix_rows('Reason', a ->> 'reason'),
    'warning', 'What was written goes along to the new evaluator.' || case when e.kind = 'self' and e.status <> 'draft' then ' ' || aix_told('They are told that it waits for them.') else '' end, 'record', jsonb_build_object('table', 'evals', 'id', e.id), 'fields', a || jsonb_build_object('id', e.id, 'to', u));
end;
$$;

-- questions, questionnaires, forms, kinds
create or replace function public.aix_questions_say(p jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select coalesce(jsonb_agg(ai_lean(jsonb_build_object('question', q ->> 'text', 'hint', q ->> 'hint')) order by n), '[]') from jsonb_array_elements(aix_eval_arr(p)) with ordinality y(q, n) $$;
/** The questions as the database keeps them; one with the same words keeps its id, so answers in drafts stay with it. */
create or replace function public.aix_questions_make(p jsonb, p_old jsonb)
returns jsonb language plpgsql immutable set search_path = public, pg_temp
as $$
declare v jsonb := '[]'; x jsonb; v_id text;
begin
  for x in select * from jsonb_array_elements(aix_eval_arr(p)) loop
    if btrim(coalesce(x ->> 'question', '')) = '' then raise exception 'Every question needs some text.'; end if;
    v_id := coalesce((select q ->> 'id' from jsonb_array_elements(aix_eval_arr(p_old)) q where lower(btrim(q ->> 'text')) = lower(btrim(x ->> 'question')) limit 1), 'q-' || left(md5(lower(btrim(x ->> 'question'))), 10));
    if exists (select 1 from jsonb_array_elements(v) q where q ->> 'id' = v_id) then raise exception 'The same question is there twice: "%".', left(x ->> 'question', 100); end if;
    v := v || jsonb_build_object('id', v_id, 'text', btrim(x ->> 'question'), 'hint', btrim(coalesce(x ->> 'hint', '')));
  end loop;
  if jsonb_array_length(v) not between 1 and 20 then raise exception 'Keep between 1 and 20 questions.'; end if;
  return v;
end;
$$;
create or replace function public.aix_evals_questions(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select jsonb_build_object('questions', aix_questions_say(eval_questions_for(auth.uid())), 'their_own', exists (select 1 from eval_questions where owner_id = auth.uid()), 'version', ai_version(eval_questions_for(auth.uid())), 'note', 'These are asked in the self-evals of people who pick them as evaluator.')
  );
end;
$$;
create or replace function public.aix_evals_save_questions(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_old jsonb := eval_questions_for(auth.uid());
begin
  perform ai_team_only();
  if coalesce(a ->> 'version', '') = '' then raise exception 'Read them with evals_questions first and send the "version" it gives you.'; end if;
  if a ->> 'version' <> ai_version(v_old) then raise exception 'The questions were changed since you read them, so nothing was saved. Read them again.' using errcode = 'OS409'; end if;
  perform eval_questions_save(aix_questions_make(a -> 'questions', v_old));
  return jsonb_build_object('done', 'Questions saved for the self-evals sent to them. Ones already sent in keep the questions they answered.', 'was', aix_questions_say(v_old), 'link', ai_url('evals/#/questionnaires'));
end;
$$;
create or replace function public.aix_evals_setup(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare t eval_types; f eval_templates; q eval_questionnaires; k eval_tracks;
begin
  perform ai_team_only();
  if a ? 'kind' then
    select * into t from eval_types where id = lower(btrim(a ->> 'kind')) or ai_plain_key(name) = ai_plain_key(a ->> 'kind') limit 1;
    if t.id is null then raise exception 'There is no kind of evaluation called "%".', left(a ->> 'kind', 60); end if;
    return ai_lean(jsonb_build_object('kind', t.name, 'about', t.description, 'in_use', t.active, 'who_is_evaluated', aix_eval_rule(t.settings -> 'subjects'), 'who_evaluates', aix_eval_rule(t.settings -> 'evaluators'), 'who_gives_input', case when (t.settings -> 'input' ->> 'on')::boolean then aix_eval_rule(t.settings -> 'input') end,
      'self_eval', (t.settings -> 'questionnaire' ->> 'on')::boolean, 'meeting', (t.settings ->> 'meeting')::boolean, 'form', (select name from eval_tracks where id = t.settings -> 'form' ->> 'track'), 'who_reads_the_evaluation_from_which_stage', t.settings -> 'visibility' -> 'eval', 'who_reads_the_self_eval_from_which_stage', t.settings -> 'visibility' -> 'answers', 'who_else_reads', aix_eval_rule(t.settings -> 'visibility' -> 'extraWho'), 'who_is_told_when', t.settings -> 'notify')) ;
  elsif a ? 'form' then
    select * into k from eval_tracks where id = lower(btrim(a ->> 'form')) or ai_plain_key(name) = ai_plain_key(a ->> 'form') limit 1;
    if k.id is null then raise exception 'There is no form called "%".', left(a ->> 'form', 60); end if;
    select * into f from eval_templates where track_id = k.id and (not a ? 'form_version' or ai_plain_key(label) = ai_plain_key(a ->> 'form_version')) order by created_at desc limit 1;
    return ai_lean(jsonb_build_object('form', k.name, 'version', f.label, 'by', f.author_name, 'about', f.note, 'scale', f.rubric -> 'scale', 'to_rate', (select jsonb_agg(ai_lean(jsonb_build_object('name', r.c ->> 'name', 'part', r.page, 'about', r.c ->> 'sub', 'levels', r.c -> 'levels')) order by r.n) from aix_eval_rows(f.rubric) r), 'to_write', (select jsonb_agg(b.title order by b.n) from aix_eval_boxes(f.rubric) b),
      'versions', (select jsonb_agg(label order by created_at desc) from eval_templates where track_id = k.id)));
  elsif a ? 'questionnaire' then
    select * into q from eval_questionnaires where ai_plain_key(name) = ai_plain_key(a ->> 'questionnaire') limit 1;
    if q.id is null then raise exception 'There is no questionnaire called "%".', left(a ->> 'questionnaire', 60); end if;
    return jsonb_build_object('questionnaire', q.name, 'questions', aix_questions_say(q.questions));
  end if;
  return jsonb_build_object('kinds', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('name', name, 'about', description, 'switched_off', not active)) order by sort), '[]') from eval_types), 'forms', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('name', x.name, 'of', (select name from eval_tracks where id = x.parent_id), 'latest_version', (select label from eval_templates where track_id = x.id order by created_at desc limit 1))) order by x.sort), '[]') from eval_tracks x),
    'questionnaires', (select coalesce(jsonb_agg(name order by name), '[]') from eval_questionnaires), 'groups', (select coalesce(jsonb_agg(jsonb_build_object('name', g.name, 'people', (select coalesce(jsonb_agg(aix_name(x)), '[]') from unnest(g.members) x)) order by g.name), '[]') from eval_groups g));
end;
$$;
-- kinds and groups
create or replace function public.aix_eval_type(p text)
returns eval_types language plpgsql stable set search_path = public, pg_temp
as $$
declare t eval_types;
begin
  select * into t from eval_types where id = lower(btrim(p)) or ai_plain_key(name) = ai_plain_key(p) order by id <> lower(btrim(p)) limit 1;
  if t.id is null then raise exception 'There is no kind of evaluation called "%". There are: %.', left(p, 60), (select string_agg(name, ', ' order by sort) from eval_types); end if;
  return t;
end;
$$;
create or replace function public.aix_eval_group(p text)
returns eval_groups language plpgsql stable set search_path = public, pg_temp
as $$
declare g eval_groups;
begin
  select * into g from eval_groups where id = lower(btrim(p)) or ai_plain_key(name) = ai_plain_key(p) order by id <> lower(btrim(p)) limit 1;
  if g.id is null then raise exception 'There is no group called "%". There are: %.', left(p, 60), coalesce((select string_agg(name, ', ' order by name) from eval_groups), 'none'); end if;
  return g;
end;
$$;
/** { who, which, except } as the settings keep it, starting from the rule there is now. */
create or replace function public.aix_eval_make_rule(p jsonb, p_now jsonb, p_what text)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare w text := p ->> 'who'; v text; r jsonb;
begin
  if coalesce(w, '') = '' and not p ? 'except' then raise exception '%: say who.', p_what; end if;
  if coalesce(w, '') = '' then r := p_now;
  else
    if (w in ('permission', 'position', 'group', 'person')) <> (coalesce(p ->> 'which', '') <> '') then raise exception '%: "which" goes with permission, position, group or person.', p_what; end if;
    if w = 'nobody' and p_what <> 'Who else reads it' or w = 'chart' and p_what not in ('Who is evaluated', 'Who evaluates') then raise exception '%: that can''t be "%".', p_what, w; end if;
    case w when 'permission' then select key into v from permissions where key = p ->> 'which' or ai_plain_key(label) = ai_plain_key(p ->> 'which') limit 1; if v is null then raise exception 'There is no permission called "%". people_who_may finds them.', left(p ->> 'which', 60); end if;
      when 'position' then v := aix_role(p ->> 'which'); when 'group' then v := (aix_eval_group(p ->> 'which')).id; when 'person' then v := ai_person(p ->> 'which')::text; else null; end case;
    r := jsonb_strip_nulls(jsonb_build_object('rule', case w when 'position' then 'role' when 'nobody' then 'none' else w end, 'value', v, 'except', p_now -> 'except', 'except_others', p_now -> 'except_others'));
  end if;
  if p ? 'except' then r := (r - 'except') || case when jsonb_array_length(p -> 'except') > 0 then jsonb_build_object('except', to_jsonb(array(select distinct aix_role(x) from aix_texts(p -> 'except') x))) else '{}' end; end if;
  return r;
end;
$$;
/** All the settings of a kind, in the page's words and order. */
create or replace function public.aix_eval_kind_words(t eval_types)
returns table(n int, label text, says text) language sql stable set search_path = public, pg_temp
as $$
  with s as (select t.settings as s, t.settings -> 'visibility' -> 'eval' as v, t.settings -> 'visibility' -> 'answers' as w),
  sees as (select '{"never": "Never", "draft": "While it''s being written", "submitted": "As soon as it''s submitted", "final": "Once the evaluation is finished", "shared": "Once the evaluation is shared"}'::jsonb as x)
  select x.n::int, x.l, x.v from s, sees, lateral (values
    (1, 'Name', t.name), (2, 'Description', t.description), (3, 'People can start new ones', aix_yes(t.active)),
    (4, 'The person evaluated is called', s.s -> 'labels' ->> 'subject'), (5, 'The evaluator is called', s.s -> 'labels' ->> 'evaluator'), (6, 'Someone giving input is called', s.s -> 'labels' ->> 'input'), (7, 'A variant of the form is called', s.s -> 'labels' ->> 'variant'),
    (8, 'Who is evaluated', aix_eval_rule((s.s -> 'subjects') - 'except_others')), (9, 'Leave out people whose role has its own evaluation', aix_yes(coalesce(s.s -> 'subjects' ->> 'except_others', 'false') not in ('', 'false'))),
    (10, 'Who evaluates', aix_eval_rule(s.s -> 'evaluators')), (11, 'Somebody says who evaluates whom', aix_yes(coalesce((s.s ->> 'assigned')::boolean, false))), (12, 'Only who is assigned can start one', aix_yes(coalesce((s.s ->> 'strict')::boolean, false))),
    (13, 'Who gives input', case when (s.s -> 'input' ->> 'on')::boolean then aix_eval_rule(s.s -> 'input') || ', up to ' || (s.s -> 'input' ->> 'max') || ', picked by ' || case s.s -> 'input' ->> 'pickedBy' when 'subject' then 'the person evaluated' when 'evaluator' then 'the evaluator' else 'the person evaluated or the evaluator' end || case when (s.s -> 'input' ->> 'notes')::boolean then ', can leave private notes for the evaluator' else '' end else 'Nobody' end),
    (14, 'Form', (select name from eval_tracks where id = s.s -> 'form' ->> 'track')), (15, 'People pick a variant of the form', aix_yes((s.s -> 'form' ->> 'variants')::boolean)), (16, 'Other forms they can pick', coalesce((select string_agg(k.name, ', ' order by k.sort, k.name) from eval_tracks k where k.id in (select jsonb_array_elements_text(aix_eval_arr(s.s -> 'form' -> 'also')))), 'None')),
    (17, 'Self-evaluation', case when (s.s -> 'questionnaire' ->> 'on')::boolean then case when s.s -> 'questionnaire' ->> 'source' = 'questionnaire' then 'Yes, the "' || coalesce((select name from eval_questionnaires where id::text = s.s -> 'questionnaire' ->> 'id'), '?') || '" questionnaire' else 'Yes, each evaluator''s own questions' end else 'No' end),
    (18, 'Meeting', aix_yes((s.s ->> 'meeting')::boolean)), (19, 'The person evaluated can comment', aix_yes((s.s ->> 'comments')::boolean)),
    (20, 'The person evaluated reads the evaluation', sees.x ->> (s.v ->> 'subject')), (21, 'Someone giving input reads the evaluation', sees.x ->> (s.v ->> 'input')), (22, 'People with "See all evals" read the evaluation', sees.x ->> (s.v ->> 'viewers')), (23, 'Who else reads', aix_eval_rule(s.s -> 'visibility' -> 'extraWho')), (24, 'They read the evaluation', sees.x ->> (s.v ->> 'extra')),
    (25, 'The evaluator reads the self-evaluation', sees.x ->> (s.w ->> 'evaluator')), (26, 'Someone giving input reads the self-evaluation', sees.x ->> (s.w ->> 'input')), (27, 'People with "See all evals" read the self-evaluation', sees.x ->> (s.w ->> 'viewers')), (28, 'Their subsystem leads read the self-evaluation', sees.x ->> coalesce(s.w ->> 'leads', 'never')), (29, 'Who else reads, the self-evaluation', sees.x ->> (s.w ->> 'extra')),
    (30, 'Email: self-evaluation submitted', aix_yes((s.s -> 'notify' ->> 'submitted')::boolean)), (31, 'Email: asked for input', aix_yes((s.s -> 'notify' ->> 'input')::boolean)), (32, 'Email: evaluation finished', aix_yes((s.s -> 'notify' ->> 'finished')::boolean)), (33, 'Email: meeting scheduled', aix_yes((s.s -> 'notify' ->> 'meeting')::boolean)), (34, 'Email: evaluation shared', aix_yes((s.s -> 'notify' ->> 'shared')::boolean))) x(n, l, v);
$$;
/** The database's own check of a kind's settings (eval_check_settings), before the person is asked. */
create or replace function public.ai_eval_check_kind(p jsonb)
returns void language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  perform require_permission('evals.types');
  perform eval_check_settings(p);
end;
$$;
revoke all on function public.ai_eval_check_kind(jsonb) from public, anon;
grant execute on function public.ai_eval_check_kind(jsonb) to authenticated;
/** Does whoever asks fit this rule? About themselves only (eval_rule_match isn't open to signed-in people, as it answers about anyone). */
create or replace function public.ai_eval_rule_fits(r jsonb)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select is_member() and coalesce(eval_rule_match(r, auth.uid()), false) $$;
revoke execute on function public.ai_eval_rule_fits(jsonb) from public, anon;
grant execute on function public.ai_eval_rule_fits(jsonb) to authenticated;
/**
 * Would these settings let whoever asks read an evaluation about themselves before it is shared? Said by the settings alone: whether there
 * is such an evaluation is never looked at, and never said.
 */
create or replace function public.aix_eval_opens_own(s jsonb)
returns boolean language sql stable set search_path = public, pg_temp
as $$
  select coalesce(s #>> '{visibility,eval,subject}', 'never') not in ('shared', 'never')
    or coalesce(s #>> '{visibility,eval,extra}', 'never') not in ('shared', 'never') and ai_eval_rule_fits(s -> 'visibility' -> 'extraWho');
$$;
create or replace function public.aix_evals_save_kind(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare f jsonb := aix_evals_save_kind_shows(a) -> 'fields'; m jsonb := f -> 'made';
begin
  perform ai_team_only();
  case a ->> 'action' when 'delete' then perform eval_type_delete(f ->> 'kind'); when 'apply_to_started' then perform eval_type_apply(f ->> 'kind');
    else perform eval_type_save(case when a ->> 'action' = 'change' then f ->> 'kind' end, m ->> 'name', m ->> 'description', (m ->> 'active')::boolean, m -> 'settings', coalesce(a ->> 'note', '')); end case;
  return '{}';
end;
$$;
create or replace function public.aix_evals_save_kind_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare w text := a ->> 'action'; t eval_types; n eval_types; s jsonb; k text; v text; x jsonb; v_rows jsonb; f jsonb := '{}';
  v_rules jsonb := '{"who_is_evaluated": ["subjects", "Who is evaluated"], "who_evaluates": ["evaluators", "Who evaluates"], "who_gives_input": ["input", "Who gives input"]}';
  v_names jsonb := '{"person_evaluated": "subject", "input_giver": "input", "see_all_evals": "viewers", "others": "extra", "evaluator": "evaluator", "subsystem_leads": "leads", "form_variant": "variant"}';
begin
  perform ai_team_only();
  if w = 'add' then
    if coalesce(btrim(a ->> 'name'), '') = '' then raise exception 'Give the new kind a name.'; end if;
    if a ? 'kind' then raise exception 'For a new one, "name" is its name, and "like" the kind to copy the settings from.'; end if;
    if exists (select 1 from eval_types where lower(name) = lower(btrim(a ->> 'name'))) then raise exception 'There''s already a kind called "%".', btrim(a ->> 'name'); end if;
    t := aix_eval_type(coalesce(nullif(a ->> 'like', ''), 'member'));
    f := jsonb_build_object('like', t.id);
    n := t; n.settings := t.settings - 'beforeChart'; n.id := null; n.description := ''; n.active := true;
  else
    if coalesce(a ->> 'kind', '') = '' then raise exception 'Say which kind.'; end if;
    perform aix_not_with(a, '{like}', w);
    t := aix_eval_type(a ->> 'kind'); f := jsonb_build_object('kind', t.id); n := t;
  end if;
  if w = 'apply_to_started' and aix_eval_opens_own(t.settings) then raise exception 'With these settings people read an evaluation about themselves before it is shared, and that would include whoever asks. That is for the website.'; end if;
  if w in ('delete', 'apply_to_started') then
    perform aix_not_with(a, array(select q from jsonb_object_keys(a) q where q not in ('action', 'kind', 'note', 'made')), w);
    if w = 'delete' and not exists (select 1 from eval_types where active and id <> t.id) then raise exception 'Keep at least one kind switched on.'; end if;
    return jsonb_build_object('title', case w when 'delete' then 'Delete this kind of evaluation?' else 'Give evaluations already started these settings?' end, 'yes', case w when 'delete' then 'Delete it' else 'Give them these settings' end, 'name', t.name, 'link', 'evals/#/setup/' || t.id, 'twice', true,
      'rows', case when w = 'apply_to_started' then (select jsonb_agg(jsonb_build_array(q.label, coalesce(q.says, '')) order by q.n) from aix_eval_kind_words(t) q where q.n > 3) else '[]' end,
      'warning', case w when 'delete' then 'This can''t be undone. A kind that evaluations were written with can''t be deleted, only switched off.' else 'Every evaluation of this kind that isn''t shared yet changes: who can read it, what is emailed next, and the steps left. Shared ones keep theirs.' end,
      'record', jsonb_build_object('table', 'eval_types', 'id', t.id), 'print', ai_version(to_jsonb(t)), 'fields', a || f);
  end if;
  s := n.settings;
  if a ? 'name' then n.name := btrim(a ->> 'name'); if n.name = '' then raise exception 'Give it a name.'; end if; end if;
  if exists (select 1 from eval_types where lower(name) = lower(n.name) and id is distinct from n.id) then raise exception 'There''s already a kind called "%".', n.name; end if;
  if a ? 'about' then n.description := btrim(a ->> 'about'); end if;
  if a ? 'switched_on' then n.active := (a ->> 'switched_on')::boolean; end if;
  if w = 'change' and not n.active and not exists (select 1 from eval_types where active and id <> t.id) then raise exception 'Keep at least one kind switched on.'; end if;
  for k, v in select * from jsonb_each_text(coalesce(a -> 'call_them', '{}')) loop s := jsonb_set(s, array['labels', v_names ->> k], to_jsonb(btrim(v))); end loop;
  for k, x in select * from jsonb_each(v_rules) loop
    if a ? k then s := jsonb_set(s, array[x ->> 0], case when k = 'who_gives_input' then (s -> 'input') - '{rule,value,except}'::text[] || aix_eval_make_rule(a -> k, s -> 'input', x ->> 1) - 'except_others' else aix_eval_make_rule(a -> k, s -> (x ->> 0), x ->> 1) end); end if;
  end loop;
  if a ? 'own_evaluation_first' then s := jsonb_set(s, '{subjects}', (s -> 'subjects') - 'except_others' || case when (a ->> 'own_evaluation_first')::boolean then '{"except_others": true}'::jsonb else '{}' end); end if;
  if a ? 'assigned' then s := s || jsonb_build_object('assigned', a -> 'assigned'); end if;
  if a ? 'only_assigned' then s := s || jsonb_build_object('strict', a -> 'only_assigned'); end if;
  if a ? 'input' then s := jsonb_set(s, '{input}', (s -> 'input') || (select coalesce(jsonb_object_agg(case i.key when 'up_to' then 'max' when 'picked_by' then 'pickedBy' when 'private_notes' then 'notes' else i.key end, case i.value #>> '{}' when 'person_evaluated' then '"subject"'::jsonb else i.value end), '{}') from jsonb_each(a -> 'input') i)); end if;
  if a ? 'form' then
    select id into v from eval_tracks where id = lower(btrim(a ->> 'form')) or ai_plain_key(name) = ai_plain_key(a ->> 'form') order by id <> lower(btrim(a ->> 'form')) limit 1;
    if v is null then raise exception 'There is no form called "%". evals_setup lists them.', left(a ->> 'form', 60); end if;
    f := f || jsonb_build_object('form', v);
    s := jsonb_set(s, '{form,track}', to_jsonb(v));
    if exists (select 1 from eval_tracks where id = v and parent_id is not null) then s := jsonb_set(s, '{form,variants}', 'false'); end if;   -- as the page: one variant can't have variants
    s := jsonb_set(s, '{form,also}', coalesce((select jsonb_agg(o) from jsonb_array_elements(aix_eval_arr(s -> 'form' -> 'also')) o where o #>> '{}' <> (select coalesce(parent_id, id) from eval_tracks where id = v)), '[]'));
  end if;
  if a ? 'form_variants' then s := jsonb_set(s, '{form,variants}', a -> 'form_variants'); end if;
  if a ? 'other_forms' then
    x := '[]';
    for k in select * from aix_texts(a -> 'other_forms') loop
      select id into v from eval_tracks where id = lower(btrim(k)) or ai_plain_key(name) = ai_plain_key(k) order by id <> lower(btrim(k)) limit 1;
      if v is null then raise exception 'There is no form called "%". evals_setup lists them.', left(k, 60); end if;
      if v = s -> 'form' ->> 'track' then raise exception '% is the form already.', left(k, 60); end if;
      if not x ? v then x := x || to_jsonb(v); end if;
    end loop;
    f := f || jsonb_build_object('other_forms', x); s := jsonb_set(s, '{form,also}', x);
  end if;
  if a ? 'self_evaluation' then s := jsonb_set(s, '{questionnaire,on}', a -> 'self_evaluation'); end if;
  if a ? 'questions' then
    if ai_plain_key(a ->> 'questions') = ai_plain_key('evaluator''s own') then s := jsonb_set(jsonb_set(s, '{questionnaire,source}', '"evaluator"'), '{questionnaire,id}', 'null');
    else
      select id::text into v from eval_questionnaires where id::text = a ->> 'questions' or ai_plain_key(name) = ai_plain_key(a ->> 'questions') limit 1;
      if v is null then raise exception 'There is no questionnaire called "%". Say one of these, or "evaluator''s own": %.', left(a ->> 'questions', 60), coalesce((select string_agg(name, ', ') from eval_questionnaires), 'none yet'); end if;
      f := f || jsonb_build_object('questions', v); s := jsonb_set(jsonb_set(s, '{questionnaire,source}', '"questionnaire"'), '{questionnaire,id}', to_jsonb(v));
    end if;
    if not (s -> 'questionnaire' ->> 'on')::boolean then raise exception 'There is no self-evaluation in this kind. Say self_evaluation too.'; end if;
  end if;
  if a ? 'meeting' then s := s || jsonb_build_object('meeting', a -> 'meeting'); end if;
  for k, v in select * from jsonb_each_text(coalesce(a -> 'reads_evaluation', '{}')) loop s := jsonb_set(s, array['visibility', 'eval', v_names ->> k], to_jsonb(v)); end loop;
  for k, v in select * from jsonb_each_text(coalesce(a -> 'reads_self_evaluation', '{}')) loop s := jsonb_set(s, array['visibility', 'answers', v_names ->> k], to_jsonb(v)); end loop;
  if a ? 'who_else_reads' then s := jsonb_set(s, '{visibility,extraWho}', aix_eval_make_rule(a -> 'who_else_reads', s -> 'visibility' -> 'extraWho', 'Who else reads it') - 'except_others'); end if;
  for k, x in select * from jsonb_each(coalesce(a -> 'emails', '{}')) loop s := jsonb_set(s, array['notify', case k when 'asked_for_input' then 'input' else k end], x); end loop;
  -- as the page: who leaves notes reads it while it's written, and nobody comments on what they never see
  if (a -> 'input' ->> 'private_notes')::boolean and not a -> 'reads_evaluation' ? 'input_giver' then s := jsonb_set(s, '{visibility,eval,input}', '"draft"'); end if;
  if a -> 'reads_evaluation' ->> 'person_evaluated' = 'never' and not a ? 'comments' then s := s || '{"comments": false}'; end if;
  if a ? 'comments' then s := s || jsonb_build_object('comments', a -> 'comments'); end if;
  if s #>> '{visibility,extraWho,rule}' = 'none' and ('never' <> s #>> '{visibility,eval,extra}' or 'never' <> s #>> '{visibility,answers,extra}') then raise exception 'Others can read it, so say who_else_reads.'; end if;
  perform ai_eval_check_kind(s);
  -- (a change elsewhere in a kind that is like that already is no new way in)
  if aix_eval_opens_own(s) and (w = 'add' or (s #>> '{visibility,eval,subject}', s #>> '{visibility,eval,extra}', s #> '{visibility,extraWho}') is distinct from (t.settings #>> '{visibility,eval,subject}', t.settings #>> '{visibility,eval,extra}', t.settings #> '{visibility,extraWho}')) then raise exception 'With these settings people read an evaluation about themselves before it is shared, and that would include whoever asks. That is for the website.'; end if;
  n.settings := s;
  select coalesce(jsonb_agg(case when w = 'add' then jsonb_build_array(z.label, coalesce(z.says, '')) else jsonb_build_array(z.label, coalesce(y.says, ''), coalesce(z.says, '')) end order by z.n), '[]') into v_rows
    from aix_eval_kind_words(n) z join aix_eval_kind_words(t) y using (n) where w = 'add' or z.says is distinct from y.says;
  if v_rows = '[]' then raise exception 'That is how it is already.'; end if;
  foreach k in array '{who_is_evaluated,who_evaluates,who_gives_input,who_else_reads}'::text[] loop
    if a ? k then x := case k when 'who_is_evaluated' then s -> 'subjects' when 'who_evaluates' then s -> 'evaluators' when 'who_gives_input' then s -> 'input' else s -> 'visibility' -> 'extraWho' end; f := f || jsonb_build_object(k, a -> k || jsonb_strip_nulls(jsonb_build_object('which', case when a -> k ? 'which' then x -> 'value' end, 'except', case when a -> k ? 'except' then coalesce(x -> 'except', '[]') end))); end if;
  end loop;
  return jsonb_build_object('title', case w when 'add' then 'Add this kind of evaluation?' else 'Change this kind of evaluation?' end, 'yes', case w when 'add' then 'Add it' else 'Change it' end, 'name', case w when 'add' then n.name else t.name end, 'link', 'evals/#/setup' || coalesce('/' || n.id, ''), 'rows', case when w = 'add' then aix_rows('Copied from', t.name) else '[]' end || v_rows,
    'warning', case when w = 'add' then case when n.active then 'Whoever fits "Who evaluates" and "Who is evaluated" can start one right away.' end else 'New evaluations go by this. Ones already started keep their settings.' end,
    'print', ai_version(to_jsonb(t))) || case when w = 'change' then jsonb_build_object('record', jsonb_build_object('table', 'eval_types', 'id', t.id)) else '{}' end
    || jsonb_build_object('fields', a || f || jsonb_build_object('made', jsonb_build_object('name', n.name, 'description', coalesce(n.description, ''), 'active', n.active, 'settings', s)));
end;
$$;
create or replace function public.aix_evals_kind_by_chart(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform eval_chart_use((aix_eval_type(a ->> 'kind')).id, (a ->> 'on')::boolean); return '{}'; end; $$;
create or replace function public.aix_evals_kind_by_chart_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare t eval_types := aix_eval_type(a ->> 'kind'); s jsonb; v_on boolean := (a ->> 'on')::boolean; b jsonb; v_subject jsonb; v_writer jsonb;
begin
  perform ai_team_only();
  s := t.settings; b := s -> 'beforeChart';
  -- what eval_chart_use makes of it
  if v_on and s -> 'evaluators' ->> 'rule' = 'chart' then v_writer := s -> 'evaluators'; v_subject := s -> 'subjects';   -- nothing changes
  elsif v_on then v_writer := '{"rule": "chart"}'; v_subject := case when s -> 'subjects' ->> 'rule' <> 'anyone' then '{"rule": "chart"}' else s -> 'subjects' end;
  else v_subject := case when s -> 'subjects' ->> 'rule' = 'chart' then coalesce(b -> 'subjects', '{"rule": "anyone"}') else s -> 'subjects' end; v_writer := case when s -> 'evaluators' ->> 'rule' = 'chart' then coalesce(b -> 'evaluators', '{"rule": "permission", "value": "evals.write"}') else s -> 'evaluators' end; end if;
  return jsonb_build_object('title', case when v_on then 'Let the evaluation chart decide for this kind?' else 'Give this kind its own rules again?' end, 'yes', case when v_on then 'Use the chart' else 'Use its own rules' end, 'name', t.name, 'link', 'evals/#/assign', 'rows', aix_change('Who is evaluated', aix_eval_rule(s -> 'subjects'), aix_eval_rule(v_subject)) || aix_change('Who evaluates', aix_eval_rule(s -> 'evaluators'), aix_eval_rule(v_writer)),
    'warning', case when v_subject is not distinct from s -> 'subjects' and v_writer is not distinct from s -> 'evaluators' then 'Nothing changes: it is like that already.' else 'This decides who writes evaluations of this kind from now on.' end, 'record', jsonb_build_object('table', 'eval_types', 'id', t.id), 'print', ai_version(s), 'fields', a || jsonb_build_object('kind', t.id));
end;
$$;
create or replace function public.aix_evals_save_group(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare f jsonb := aix_evals_save_group_shows(a) -> 'fields';
begin
  perform ai_team_only();
  if (a ->> 'remove')::boolean then perform eval_group_delete(f ->> 'id'); else perform eval_group_save(f ->> 'id', f ->> 'save_name', array(select jsonb_array_elements_text(f -> 'members')::uuid)); end if;
  return '{}';
end;
$$;
create or replace function public.aix_evals_save_group_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare g eval_groups; v uuid[]; v_name text; v_off boolean := coalesce((a ->> 'remove')::boolean, false); v_used text; u uuid; v_add uuid[] := '{}'; v_take uuid[] := '{}'; t text;
begin
  perform ai_team_only();
  select * into g from eval_groups where id = lower(btrim(a ->> 'group')) or ai_plain_key(name) = ai_plain_key(a ->> 'group') order by id <> lower(btrim(a ->> 'group')) limit 1;
  if g.id is null and (v_off or a ? 'new_name' or a ? 'take_out') then g := aix_eval_group(a ->> 'group'); end if;   -- says which there are
  select string_agg(name, ', ' order by sort) into v_used from eval_types where settings::text like '%"value": "' || g.id || '"%';
  if v_off then
    perform aix_not_with(a, '{new_name,add,take_out}', 'remove');
    if v_used is not null then raise exception 'That group is used by %. Change those first.', v_used; end if;
  end if;
  v := coalesce(g.members, '{}');
  for t in select * from aix_texts(a -> 'add') loop u := ai_person(t); if u = any(v) then raise exception '% is in it already.', aix_name(u); end if; v_add := v_add || u; end loop;
  for t in select * from aix_texts(a -> 'take_out') loop u := ai_person(t); if not u = any(v) then raise exception '% isn''t in it.', aix_name(u); end if; v_take := v_take || u; end loop;
  -- a group that reads evaluations, now or in the settings started ones still have: nobody lets themselves in
  if auth.uid() = any(v_add) and g.id is not null and exists (select 1 from (select settings as s from eval_types union all select settings from eval_type_history) x where x.s #>> '{visibility,extraWho,rule}' = 'group' and x.s #>> '{visibility,extraWho,value}' = g.id) then
    raise exception 'People in this group read evaluations, so they can''t add themselves here. That is for the website.';
  end if;
  v := array(select distinct x from unnest(v || v_add) x where not x = any(v_take));
  v_name := coalesce(nullif(btrim(a ->> 'new_name'), ''), g.name, btrim(a ->> 'group'));
  if exists (select 1 from eval_groups where lower(name) = lower(v_name) and id is distinct from g.id) then raise exception 'There''s already a group called "%".', v_name; end if;
  if g.id is not null and not v_off and v_name = g.name and v @> g.members and g.members @> v then raise exception 'Say what to change.'; end if;
  return jsonb_build_object('title', case when v_off then 'Delete this group?' when g.id is null then 'Add this group?' else 'Change this group?' end, 'yes', case when v_off then 'Delete it' when g.id is null then 'Add it' else 'Change it' end, 'name', coalesce(g.name, v_name), 'link', 'evals/#/groups',
    'rows', case when v_off then aix_rows('People in it', (select string_agg(coalesce(aix_name(x), 'A former member'), ', ' order by aix_name(x)) from unnest(g.members) x)) else aix_change('Name', g.name, v_name) || aix_change('People in it', (select string_agg(coalesce(aix_name(x), 'A former member'), ', ' order by aix_name(x)) from unnest(g.members) x), coalesce((select string_agg(coalesce(aix_name(x), 'A former member'), ', ' order by aix_name(x)) from unnest(v) x), 'Nobody')) end || aix_rows('Used by', v_used),
    'warning', case when v_used is not null then 'This changes at once who fits those kinds: who writes, gives input or reads.' end, 'print', ai_version(coalesce(to_jsonb(g), '{}')),
    'fields', a || jsonb_build_object('id', g.id, 'save_name', v_name, 'members', to_jsonb(v), 'group', coalesce(g.id, a ->> 'group')) || case when a ? 'add' then jsonb_build_object('add', to_jsonb(v_add)) else '{}' end || case when a ? 'take_out' then jsonb_build_object('take_out', to_jsonb(v_take)) else '{}' end);
end;
$$;
create or replace function public.aix_evals_save_questionnaire(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare f jsonb := aix_evals_save_questionnaire_shows(a) -> 'fields';
begin
  perform ai_team_only();
  if (a ->> 'remove')::boolean then perform eval_questionnaire_remove((f ->> 'id')::uuid); else perform eval_questionnaire_save((f ->> 'id')::uuid, f ->> 'save_name', f -> 'made'); end if;
  return '{}';
end;
$$;
create or replace function public.aix_evals_save_questionnaire_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare q eval_questionnaires; v jsonb; v_off boolean := coalesce((a ->> 'remove')::boolean, false);
begin
  perform ai_team_only();
  if v_off then perform aix_not_with(a, '{questions,new_name}', 'remove'); end if;
  select * into q from eval_questionnaires where id = aix_id(a ->> 'id') or not a ? 'id' and ai_plain_key(name) = ai_plain_key(a ->> 'name') limit 1;
  if q.id is null and (v_off or a ? 'id') then raise exception 'There is no questionnaire called "%".', left(a ->> 'name', 60); end if;
  if q.id is null and a ? 'new_name' then raise exception 'There is no questionnaire called "%" to rename. For a new one, give its name and questions, without new_name. There are: %.', left(a ->> 'name', 60), coalesce((select string_agg(name, ', ' order by name) from eval_questionnaires), 'none'); end if;
  if not v_off then
    if q.id is null and not a ? 'questions' then raise exception 'A new questionnaire needs questions.'; end if;
    v := case when a ? 'questions' then aix_questions_make(a -> 'questions', q.questions) else q.questions end;
  end if;
  return jsonb_build_object('title', case when v_off then 'Remove this questionnaire?' when q.id is null then 'Add this questionnaire?' else 'Change this questionnaire?' end, 'yes', case when v_off then 'Remove it' when q.id is null then 'Add it' else 'Change it' end, 'name', coalesce(q.name, a ->> 'name'), 'link', 'evals/#/questionnaires',
    'before', case when q.id is null then 'Not there' else jsonb_array_length(q.questions) || ' questions' end, 'after', case when v_off then 'Removed' else jsonb_array_length(v) || ' questions' end, 'items', (select coalesce(jsonb_agg(concat_ws(' — ', x ->> 'text', nullif(x ->> 'hint', ''))), '[]') from jsonb_array_elements(coalesce(v, q.questions)) x), 'rows', aix_rows('New name', case when q.id is not null then nullif(a ->> 'new_name', q.name) end, 'Questions now', case when not v_off then (select string_agg(concat_ws(' — ', x ->> 'text', nullif(x ->> 'hint', '')), E'\n' order by n) from jsonb_array_elements(q.questions) with ordinality y(x, n)) end),
    'warning', case when not v_off then 'Kinds of evaluation that use it ask these questions from then on. Self-evals that were sent in keep theirs.' end, 'print', ai_version(coalesce(to_jsonb(q), '{}')), 'fields', a || jsonb_strip_nulls(jsonb_build_object('id', q.id, 'save_name', coalesce(a ->> 'new_name', q.name, a ->> 'name'), 'made', v)));
end;
$$;
/** A new version of a form from its latest one, with rows and boxes changed by name. */
create or replace function public.aix_eval_rubric(p jsonb, a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare r jsonb := p; x jsonb; v_n int := jsonb_array_length(p -> 'scale'); pg int; i int; it jsonb; v_kind text; v_key text; v_list jsonb;
begin
  for v_kind, x in select 'criteria', e from jsonb_array_elements(aix_eval_arr(a -> 'to_rate')) e union all select 'boxes', e from jsonb_array_elements(aix_eval_arr(a -> 'to_write')) e loop
    v_key := case v_kind when 'criteria' then 'name' else 'title' end;
    select z.n - 1, y.n - 1, y.e into pg, i, it from jsonb_array_elements(r -> 'pages') with ordinality z(e, n), jsonb_array_elements(aix_eval_arr(z.e -> v_kind)) with ordinality y(e, n) where ai_plain_key(y.e ->> v_key) = ai_plain_key(x ->> 'name') limit 1;
    if coalesce(jsonb_array_length(x -> 'levels'), v_n) <> v_n then raise exception '"%" needs % level descriptions, from lowest to highest.', left(x ->> 'name', 80), v_n; end if;
    if coalesce((x ->> 'remove')::boolean, false) then
      if it is null then raise exception 'There is nothing called "%" on the form.', left(x ->> 'name', 80); end if;
      r := r #- array['pages', pg::text, v_kind, i::text];
    elsif it is null then
      if v_kind = 'criteria' and not x ? 'levels' then raise exception '"%" is new on the form, so it needs % level descriptions.', left(x ->> 'name', 80), v_n; end if;
      select z.n - 1 into pg from jsonb_array_elements(r -> 'pages') with ordinality z(e, n) where not x ? 'part' or ai_plain_key(z.e ->> 'name') = ai_plain_key(x ->> 'part') order by z.n desc limit 1;
      if pg is null then raise exception 'There is no part called "%". There are: %.', left(x ->> 'part', 60), (select string_agg(e ->> 'name', ', ') from jsonb_array_elements(r -> 'pages') e); end if;
      it := case v_kind when 'criteria' then jsonb_build_object('id', 'c-' || left(md5(lower(x ->> 'name')), 10), 'name', btrim(x ->> 'name'), 'sub', coalesce(x ->> 'about', ''), 'tag', '', 'levels', x -> 'levels', 'writeIn', false) else jsonb_build_object('id', 'b-' || left(md5(lower(x ->> 'name')), 10), 'title', btrim(x ->> 'name'), 'role', '') end;
      v_list := aix_eval_arr(r #> array['pages', pg::text, v_kind]) || jsonb_build_array(it);
      r := jsonb_set(r, array['pages', pg::text, v_kind], v_list);
    else
      it := it || case when coalesce(x ->> 'new_name', '') <> '' then jsonb_build_object(v_key, btrim(x ->> 'new_name')) else '{}' end || case when v_kind = 'criteria' and x ? 'levels' then jsonb_build_object('levels', x -> 'levels') else '{}' end || case when v_kind = 'criteria' and x ? 'about' then jsonb_build_object('sub', x -> 'about') else '{}' end;
      r := jsonb_set(r, array['pages', pg::text, v_kind, i::text], it);
    end if;
    if it is not null and x ? 'part' and not exists (select 1 from jsonb_array_elements(r -> 'pages') with ordinality z(e, n) where n - 1 = pg and ai_plain_key(z.e ->> 'name') = ai_plain_key(x ->> 'part')) then raise exception '"%" can''t move to another part here.', left(x ->> 'name', 80); end if;
    if v_kind = 'criteria' and coalesce((x ->> 'remove')::boolean, false) then perform aix_not_with(x, '{new_name,about,levels}', 'remove'); end if;
    it := null; pg := null;
  end loop;
  if not exists (select 1 from aix_eval_rows(r)) then raise exception 'A form needs at least one thing to rate.'; end if;
  return r;
end;
$$;
create or replace function public.aix_evals_save_form(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare f jsonb := aix_evals_save_form_shows(a) -> 'fields'; v_track text := f ->> 'track';
begin
  perform ai_team_only();
  case a ->> 'action'
    when 'new_version' then perform eval_template_save(v_track, a ->> 'version_name', coalesce(a ->> 'about', ''), (f ->> 'based_on')::uuid, f -> 'rubric');
    when 'new_form' then
      v_track := eval_form_save(null, a ->> 'new_name', null, f ->> 'parent');
      perform eval_template_save(v_track, coalesce(a ->> 'version_name', 'v1.0'), coalesce(a ->> 'about', ''), (f ->> 'based_on')::uuid, f -> 'rubric');
    when 'rename' then perform eval_form_save(v_track, a ->> 'new_name', null, null);
    when 'remove_version' then perform eval_template_remove((f ->> 'based_on')::uuid);
    else perform eval_form_remove(v_track); end case;
  return '{}';
end;
$$;
create or replace function public.aix_evals_save_form_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare w text := a ->> 'action'; k eval_tracks; v eval_templates; r jsonb; v_diff jsonb;
begin
  perform ai_team_only();
  perform aix_not_with(a, case w when 'new_version' then '{new_name}'::text[] when 'new_form' then '{}' when 'rename' then '{version_name,about,to_rate,to_write}' when 'remove_version' then '{new_name,about,to_rate,to_write}' else '{new_name,version_name,about,to_rate,to_write}' end, w);
  select * into k from eval_tracks where id = lower(btrim(a ->> 'form')) or ai_plain_key(name) = ai_plain_key(a ->> 'form') order by id <> lower(btrim(a ->> 'form')) limit 1;
  if k.id is null then raise exception 'There is no form called "%". evals_setup lists them.', left(a ->> 'form', 60); end if;
  if w in ('new_form', 'rename') and btrim(coalesce(a ->> 'new_name', '')) = '' then raise exception 'Give it a new_name.'; end if;
  if w = 'new_version' and btrim(coalesce(a ->> 'version_name', '')) = '' then raise exception 'Give the version a name, like Spring 2027.'; end if;
  if w = 'remove_version' and not a ? 'version_name' then raise exception 'Say which version.'; end if;
  select * into v from eval_templates where track_id = k.id and (w <> 'remove_version' or ai_plain_key(label) = ai_plain_key(a ->> 'version_name')) order by created_at desc limit 1;
  if v.id is null and w <> 'rename' then raise exception 'That form has no such version.'; end if;
  if w in ('new_version', 'new_form') then
    r := aix_eval_rubric(v.rubric, a);
    if w = 'new_version' and r = v.rubric then raise exception 'Say what is different in the new version: to_rate or to_write.'; end if;
    select coalesce(jsonb_agg(x order by o, n), '[]') into v_diff from (
      select 1 as o, n.n, case when o.c is null then 'New: ' when n.c = o.c then 'Same: ' else 'Changed: ' end || (n.c ->> 'name') || case when o.c is not null and o.c ->> 'name' <> n.c ->> 'name' then ' (was ' || (o.c ->> 'name') || ')' else '' end || case when n.c ->> 'sub' is distinct from o.c ->> 'sub' then ' — ' || coalesce(nullif(n.c ->> 'sub', ''), 'no line under it') else '' end || case when o.c is null then ' (in ' || n.page || ')' else '' end || case when o.c is null or n.c -> 'levels' <> o.c -> 'levels' then ': ' || (select string_agg(l || '. ' || t, ' ' order by l) from jsonb_array_elements_text(n.c -> 'levels') with ordinality y(t, l)) else '' end as x
        from aix_eval_rows(r) n left join aix_eval_rows(v.rubric) o on o.c ->> 'id' = n.c ->> 'id'
      union all select 2, o.n, 'Taken out: ' || (o.c ->> 'name') from aix_eval_rows(v.rubric) o where not exists (select 1 from aix_eval_rows(r) n where n.c ->> 'id' = o.c ->> 'id')
      union all select 3, b.n, case when o.id is null then 'New box to write in: ' || b.title || ' (in ' || b.page || ')' when o.title = b.title then 'Same: ' else 'Box renamed: ' || b.title || ' (was ' || o.title || ')' end from aix_eval_boxes(r) b left join aix_eval_boxes(v.rubric) o on o.id = b.id
      union all select 4, o.n, 'Box taken out: ' || o.title from aix_eval_boxes(v.rubric) o where not exists (select 1 from aix_eval_boxes(r) b where b.id = o.id)) z where x not like 'Same: %';
  end if;
  return jsonb_build_object('title', case w when 'new_version' then 'Save a new version of this form?' when 'new_form' then 'Add this form?' when 'rename' then 'Rename this form?' when 'remove_version' then 'Remove this version?' else 'Remove this form?' end, 'yes', case w when 'new_version' then 'Save the version' when 'new_form' then 'Add the form' when 'rename' then 'Rename it' else 'Remove it' end,
    'name', case w when 'new_form' then a ->> 'new_name' when 'remove_version' then k.name || ', ' || v.label else k.name end, 'link', 'evals/#/rubrics', 'before', case w when 'new_form' then 'Not there' when 'new_version' then v.label when 'rename' then k.name else 'In use' end, 'after', case w when 'new_form' then 'Made from ' || k.name || ', ' || v.label when 'new_version' then a ->> 'version_name' when 'rename' then a ->> 'new_name' else 'Removed' end,
    'items', coalesce(v_diff, '[]'), 'rows', aix_rows('About', a ->> 'about', 'Name of the version', case when w = 'new_form' then coalesce(a ->> 'version_name', 'v1.0') end), 'warning', case when w = 'new_version' then 'New evaluations use the latest version. Ones already going keep theirs.' when w like 'remove%' then 'Evaluations written with it keep it.' end,
    'print', ai_version(jsonb_build_array(k.name, v.id)), 'fields', a || jsonb_strip_nulls(jsonb_build_object('form', k.id, 'track', k.id, 'based_on', v.id, 'parent', coalesce(k.parent_id, k.id), 'rubric', r)));
end;
$$;

-- ---- CE Scope Map ------------------------------------------------------------------------------------------------------------------
-- The page's functions refuse an AI on purpose (162). Each body moves, word for word, to a closed function without the check of who asks;
-- the page's function keeps its check, and the AI's door below makes its own: the same people, and nobody more.
create or replace function public.scopex_get(p_kind text, p_id text)
returns scope_records language plpgsql security definer set search_path = public, pg_temp
as $$
declare r scope_records;
begin
  select * into r from scope_records where kind = p_kind and id = p_id for update;
  if r.id is null then raise exception 'That isn''t on the map.'; end if;
  return r;
end;
$$;
revoke execute on function public.scopex_get(text, text) from public, anon, authenticated;
create or replace function public.scopex_save_do(p_kind text, p_id text, p_set jsonb, p_was jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare r scope_records := scopex_get(p_kind, p_id); v jsonb := r.body; k text; w jsonb; v_theirs text[] := '{}';
begin
  if scopex_part(r.body, 'removed') = 'true' then raise exception 'Somebody removed this from the map meanwhile. Changes has it: Undo brings it back.' using errcode = 'OS409'; end if;
  if jsonb_typeof(p_set) is distinct from 'object' then raise exception 'There is nothing to save.'; end if;
  for k, w in select * from jsonb_each(p_set) loop
    w := scopex_clean(p_kind, k, w);
    if scopex_part(r.body, k) is distinct from w and scopex_part(r.body, k) is distinct from scopex_part(coalesce(p_was, '{}'), k) then v_theirs := v_theirs || k; end if;
    v := v || jsonb_build_object(k, w);
  end loop;
  if cardinality(v_theirs) > 0 then raise exception 'Somebody changed % at the same time.', scopex_words(v_theirs) using errcode = 'OS409'; end if;
  return jsonb_build_object('change', scopex_put(p_kind, p_id, v, null, null));
end;
$$;
revoke execute on function public.scopex_save_do(text, text, jsonb, jsonb) from public, anon, authenticated;
create or replace function public.scope_save(p_kind text, p_id text, p_set jsonb, p_was jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$ begin perform scopex_need_edit(); return scopex_save_do(p_kind, p_id, p_set, p_was); end; $$;
create or replace function public.scopex_add_do(p_body jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare v jsonb := '{"removed": true}'; k text; w jsonb; v_id text := gen_random_uuid()::text;
begin
  perform pg_advisory_xact_lock(hashtext('scope_add'));
  if (select count(*) from scope_records where kind = 'topic' and scopex_part(body, 'removed') = 'false') >= 300 then raise exception 'The map is full (300 topics).'; end if;
  if jsonb_typeof(p_body) is distinct from 'object' or not p_body ?& array['name', 'owner', 'region', 'x', 'y'] then raise exception 'A topic needs a name, an owner and a place on the map.'; end if;
  for k, w in select * from jsonb_each(p_body) loop v := v || jsonb_build_object(k, scopex_clean('topic', k, w)); end loop;
  insert into scope_records (kind, id, body) values ('topic', v_id, v);
  return jsonb_build_object('id', v_id, 'change', scopex_put('topic', v_id, v || '{"removed": false}', 'Added ' || (v ->> 'name'), null));
end;
$$;
revoke execute on function public.scopex_add_do(jsonb) from public, anon, authenticated;
create or replace function public.scope_add(p_body jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$ begin perform scopex_need_edit(); return scopex_add_do(p_body); end; $$;
create or replace function public.scopex_remove_do(p_id text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare r scope_records := scopex_get('topic', p_id);
begin
  return jsonb_build_object('change', scopex_put('topic', p_id, r.body || '{"removed": true}', 'Removed ' || (r.body ->> 'name') || ' from the map', null));
end;
$$;
revoke execute on function public.scopex_remove_do(text) from public, anon, authenticated;
create or replace function public.scope_remove(p_id text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$ begin perform scopex_need_edit(); return scopex_remove_do(p_id); end; $$;
create or replace function public.scopex_check_do(p_id text, p_on boolean, p_version integer)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare r scope_records := scopex_get('topic', p_id);
begin
  if scopex_part(r.body, 'removed') = 'true' then raise exception 'Somebody removed this from the map meanwhile.' using errcode = 'OS409'; end if;
  if p_on is null then raise exception 'Checked, or not checked?'; end if;
  if p_on and r.version is distinct from p_version then raise exception 'Somebody changed this topic meanwhile. Read it again, then mark it as checked.' using errcode = 'OS409'; end if;
  if p_on = (scopex_part(r.body, 'checked') <> 'null') then return jsonb_build_object('change', null); end if;
  return jsonb_build_object('change', scopex_put('topic', p_id, r.body || jsonb_build_object('checked', case when p_on then jsonb_build_object('at', now(), 'by', scopex_me()) end),
    case when p_on then 'Marked ' || (r.body ->> 'name') || ' as checked' else 'Took the checked mark off ' || (r.body ->> 'name') end, null));
end;
$$;
revoke execute on function public.scopex_check_do(text, boolean, integer) from public, anon, authenticated;
create or replace function public.scope_check(p_id text, p_on boolean, p_version integer)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$ begin perform scopex_need_edit(); return scopex_check_do(p_id, p_on, p_version); end; $$;
create or replace function public.scopex_undo_do(p_change bigint, p_later boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare h scope_history; r scope_records; l scope_history; v jsonb; v_keys text[]; v_ids bigint[]; k text; w jsonb; v_id bigint;
begin
  select * into h from scope_history where id = p_change;
  if h.id is null or h.kind = 'start' or h.takes_back is not null then raise exception 'That can''t be taken back.'; end if;

  if h.kind = 'places' then
    perform 1 from scope_records where kind = 'topic' and h.after ? id order by id for update;
    select * into h from scope_history where id = p_change for update;
    if h.undone_at is not null then raise exception '% already took this back.', h.undone_by_name using errcode = 'OS409'; end if;
    for k, w in select * from jsonb_each(h.before) loop   -- a label somebody moved since then stays there
      update scope_records set body = body || jsonb_build_object('x', w -> 0, 'y', w -> 1)
      where kind = 'topic' and id = k and jsonb_build_array(body -> 'x', body -> 'y') = h.after -> k;
    end loop;
    insert into scope_history (kind, text, before, after, by_id, by_name, takes_back) values ('places', 'Took back: ' || h.text, h.after, h.before, auth.uid(), scopex_me(), h.id) returning id into v_id;
    update scope_history set undone_at = now(), undone_by_name = scopex_me() where id = h.id;
    return jsonb_build_object('change', v_id);
  end if;

  r := scopex_get(h.kind, h.on_id);
  select * into h from scope_history where id = p_change for update;
  if h.undone_at is not null then raise exception '% already took this back.', h.undone_by_name using errcode = 'OS409'; end if;
  if scopex_part(r.body, 'removed') = 'true' and not h.before ? 'removed' then raise exception 'This was removed from the map. Take that back first.'; end if;
  if not coalesce(p_later, false) and exists (select 1 from jsonb_object_keys(h.after) x where scopex_part(r.body, x) is distinct from h.after -> x) then
    raise exception 'This was changed again since then.' using errcode = 'OS409', detail = 'later';
  end if;
  v := r.body;
  v_keys := array(select jsonb_object_keys(h.before));
  v_ids := array[h.id];
  for l in select * from scope_history where kind = h.kind and on_id = h.on_id and id > h.id and undone_at is null and takes_back is null order by id loop
    if v_keys && array(select jsonb_object_keys(l.before)) then
      v_keys := v_keys || array(select jsonb_object_keys(l.before));
      v_ids := v_ids || l.id;
    end if;
  end loop;
  for l in select * from scope_history where id = any (v_ids) order by id desc loop v := v || l.before; end loop;
  v_id := scopex_put(h.kind, h.on_id, v, 'Took back: ' || h.text || case cardinality(v_ids) when 1 then '' when 2 then ', and one later change' else ', and ' || cardinality(v_ids) - 1 || ' later changes' end, h.id);
  update scope_history set undone_at = now(), undone_by_name = scopex_me() where id = any (v_ids);
  return jsonb_build_object('change', v_id);
end;
$$;
revoke execute on function public.scopex_undo_do(bigint, boolean) from public, anon, authenticated;
create or replace function public.scope_undo(p_change bigint, p_later boolean)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$ begin perform scopex_need_edit(); return scopex_undo_do(p_change, p_later); end; $$;
create or replace function public.scopex_changes_do(p_before bigint, p_topic text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  return (select coalesce(jsonb_agg(jsonb_build_object('id', h.id, 'kind', h.kind, 'on', h.on_id, 'text', h.text, 'by', h.by_name, 'at', h.at, 'back', h.takes_back is not null,
      'undone', h.undone_at, 'undone_by', h.undone_by_name, 'before', case when h.kind = 'places' then null else h.before end, 'after', case when h.kind = 'places' then null else h.after end) order by h.id desc), '[]')
    from (select * from scope_history where (p_before is null or id < p_before) and (p_topic is null or (kind = 'topic' and on_id = p_topic)) order by id desc limit 60) h);
end;
$$;
revoke execute on function public.scopex_changes_do(bigint, text) from public, anon, authenticated;
create or replace function public.scope_changes(p_before bigint, p_topic text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$ begin perform scopex_need_look(); return scopex_changes_do(p_before, p_topic); end; $$;

/** The records themselves, for the tools below: anyone accepted on the team, as scope_home gives them to the page. */
create or replace function public.ai_scope_records(p_kind text)
returns table(id text, name text, body jsonb, meets text[], places jsonb) language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not is_member(auth.uid()) then raise exception 'The CE Scope Map is only for people on the team.' using errcode = 'OS403'; end if;
  return query select r.id, scopex_name(r.kind, r.body), r.body, scopex_ces(r.id), jsonb_build_array(r.body -> 'x', r.body -> 'y') from scope_records r where r.kind = p_kind and scopex_part(r.body, 'removed') = 'false';
end;
$$;
/** Every change, with the check the page makes: Chief Engineers and Admins (scopex_edits). */
create or replace function public.ai_scope_do(p_what text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not is_member(auth.uid()) then raise exception 'The CE Scope Map is only for people on the team.' using errcode = 'OS403'; end if;
  if not scopex_edits(auth.uid()) then raise exception 'Only Chief Engineers and Admins can change the CE Scope Map.' using errcode = 'OS403'; end if;
  return case p_what when 'save' then scopex_save_do(p ->> 'kind', p ->> 'id', p -> 'set', p -> 'was') when 'add' then scopex_add_do(p -> 'body') when 'remove' then scopex_remove_do(p ->> 'id')
    when 'check' then scopex_check_do(p ->> 'id', (p ->> 'on')::boolean, (select version from scope_records where kind = 'topic' and id = p ->> 'id')) when 'undo' then scopex_undo_do((p ->> 'change')::bigint, (p ->> 'later')::boolean) end;
end;
$$;
create or replace function public.ai_scope_changes(p_before bigint, p_topic text)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not is_member(auth.uid()) then raise exception 'The CE Scope Map is only for people on the team.' using errcode = 'OS403'; end if;
  return scopex_changes_do(p_before, p_topic);
end;
$$;
create or replace function public.ai_scope_edits()
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce(scopex_edits(auth.uid()), false) $$;
revoke execute on function public.ai_scope_records(text), public.ai_scope_do(text, jsonb), public.ai_scope_changes(bigint, text), public.ai_scope_edits() from public, anon;
grant execute on function public.ai_scope_records(text), public.ai_scope_do(text, jsonb), public.ai_scope_changes(bigint, text), public.ai_scope_edits() to authenticated;

create or replace function public.aix_scope_may()
returns void language plpgsql stable set search_path = public, pg_temp
as $$ begin if not ai_scope_edits() then raise exception 'Only Chief Engineers and Admins can change the CE Scope Map.' using errcode = 'OS403'; end if; end; $$;
create or replace function public.aix_scope_ce(p text)
returns text language plpgsql stable set search_path = public, pg_temp
as $$
declare v text := case when ai_plain_key(p) = 'shared' then 'shared' else (select d.id from ai_scope_records('division') d where d.id = lower(btrim(p)) or ai_plain_key(d.name) = ai_plain_key(p) or ai_plain_key(d.body ->> 'name') = ai_plain_key(p) limit 1) end;
begin
  if v is null then raise exception 'There is no Chief Engineer division called "%" on the map. There are: %, or shared.', left(p, 60), (select string_agg(name, ', ' order by id) from ai_scope_records('division')); end if;
  return v;
end;
$$;
create or replace function public.aix_scope_ce_name(p text)
returns text language sql stable set search_path = public, pg_temp
as $$ select case when p = 'shared' then 'Shared' else coalesce((select name from ai_scope_records('division') where id = p), p) end $$;
create or replace function public.aix_scope_one(a jsonb, out kind text, out id text, out name text, out body jsonb)
language plpgsql stable set search_path = public, pg_temp
as $$
begin
  kind := case a ->> 'kind' when 'meeting' then 'rule' when 'division' then 'division' else 'topic' end;
  select r.id, r.name, r.body into id, name, body from ai_scope_records(kind) r where r.id = a ->> 'which' or ai_plain_key(r.name) = ai_plain_key(a ->> 'which') or ai_plain_key(r.body ->> 'name') = ai_plain_key(a ->> 'which') order by r.id <> a ->> 'which' limit 1;
  if id is null then raise exception 'There is nothing called "%" on the map. scope_map lists the topics; scope_open without a name lists the rest.', left(a ->> 'which', 80); end if;
end;
$$;
/** The six colors of the map, as TONES in shared/look.js. */
create or replace function public.aix_tones() returns jsonb language sql immutable set search_path = public, pg_temp as $$ select '{"yellow": "#f5c400", "teal": "#2a9db5", "plum": "#7b3b5e", "blue": "#0021a5", "orange": "#fa4616", "purple": "#9a4fd6"}'::jsonb $$;
create or replace function public.aix_tone_name(p text) returns text language sql immutable set search_path = public, pg_temp as $$ select coalesce((select k from jsonb_each_text(aix_tones()) t(k, x) where x = lower(p)), p) $$;
/** A record in words an AI can send back. */
create or replace function public.aix_scope_say(p_kind text, b jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select case p_kind when 'topic' then jsonb_build_object('name', b -> 'name', 'short', coalesce(b -> 'short', '""'), 'owner', aix_scope_ce_name(b ->> 'owner'), 'helps', (select coalesce(jsonb_agg(aix_scope_ce_name(x)), '[]') from jsonb_array_elements_text(coalesce(nullif(b -> 'helps', 'null'), '[]')) x),
      'where', coalesce((select body ->> 'name' from ai_scope_records('rule') where id = b ->> 'region'), aix_scope_ce_name(b ->> 'region')), 'about', coalesce(b -> 'about', '""'), 'notes', coalesce(b -> 'notes', '""'), 'still_to_confirm', coalesce(b -> 'confirm', '""'), 'links', coalesce(nullif(b -> 'links', 'null'), '[]'),
      'subsystems', (select coalesce(jsonb_agg(s.name order by s.name), '[]') from org_subsystems s where b -> 'subs' ? s.id::text), 'who_does_what', (select coalesce(jsonb_agg(jsonb_build_object('division', aix_scope_ce_name(substr(k, 6)), 'jobs', x) order by k), '[]') from jsonb_each(b) y(k, x) where k like 'does.%' and x <> '[]'),
      'checked', coalesce(nullif(b -> 'checked', 'null') ->> 'by', 'no'), 'label_at', jsonb_build_object('x', b -> 'x', 'y', b -> 'y'))
    when 'rule' then jsonb_build_object('name', b -> 'name', 'about', coalesce(b -> 'about', '""'), 'rule', coalesce(b -> 'rule', '""'), 'notes', coalesce(b -> 'notes', '""'))
    else jsonb_build_object('division', (select name from org_divisions where id::text = b ->> 'division'), 'color', aix_tone_name(b ->> 'color'), 'tagline', coalesce(b -> 'tagline', '""'), 'mission', coalesce(b -> 'mission', '""')) end;
$$;
create or replace function public.aix_scope_open(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare r record;
begin
  perform ai_team_only();
  if not a ? 'which' then return jsonb_build_object('divisions', (select coalesce(jsonb_agg(name order by id), '[]') from ai_scope_records('division')), 'meetings', (select coalesce(jsonb_agg(x.body ->> 'name' order by id), '[]') from ai_scope_records('rule') x), 'topics', (select count(*) from ai_scope_records('topic'))); end if;
  r := aix_scope_one(a);
  return aix_scope_say(r.kind, r.body) || jsonb_build_object('kind', case r.kind when 'rule' then 'meeting' else r.kind end, 'id', r.id, 'version', ai_version(r.body - 'x' - 'y'), 'link', ai_url('scope-map/'));
end;
$$;
create or replace function public.aix_scope_set(p_kind text, a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := '{}'; k text; x jsonb; v_ok text[] := case p_kind when 'topic' then '{name,short,owner,helps,where,about,notes,still_to_confirm,links,subsystems,who_does_what,label_at}'::text[] when 'rule' then '{name,about,rule,notes}' else '{tagline,mission,color,team_division}' end;
begin
  for k in select y from jsonb_object_keys(a) y where y in ('name', 'short', 'owner', 'helps', 'where', 'about', 'notes', 'still_to_confirm', 'links', 'subsystems', 'who_does_what', 'rule', 'tagline', 'mission', 'color', 'team_division', 'label_at') loop
    if not k = any(v_ok) then raise exception '"%" isn''t part of that. It has: %.', k, array_to_string(v_ok, ', '); end if;
    if k = 'owner' then v := v || jsonb_build_object('owner', aix_scope_ce(a ->> k));
    elsif k = 'helps' then v := v || jsonb_build_object('helps', (select coalesce(jsonb_agg(aix_scope_ce(y)), '[]') from aix_texts(a -> k) y));
    elsif k = 'where' then v := v || jsonb_build_object('region', coalesce((select id from ai_scope_records('rule') r where r.id = a ->> k or ai_plain_key(r.body ->> 'name') = ai_plain_key(a ->> k) limit 1), aix_scope_ce(a ->> k)));
    elsif k = 'subsystems' then v := v || jsonb_build_object('subs', (select coalesce(jsonb_agg(aix_sub(y)), '[]') from aix_texts(a -> k) y));
    elsif k = 'color' then v := v || jsonb_build_object('color', aix_tones() -> (a ->> k));
    elsif k = 'team_division' then v := v || jsonb_build_object('division', aix_place('division', a ->> k));
    elsif k = 'label_at' then v := v || jsonb_build_object('x', a -> k -> 'x', 'y', a -> k -> 'y');
    elsif k = 'who_does_what' then for x in select * from jsonb_array_elements(a -> k) loop v := v || jsonb_build_object('does.' || aix_scope_ce(x ->> 'division'), x -> 'jobs'); end loop;
    else v := v || jsonb_build_object(case k when 'still_to_confirm' then 'confirm' else k end, a -> k); end if;
  end loop;
  return v;
end;
$$;
create or replace function public.aix_scope_save(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare r record; v jsonb; v_set jsonb; p float8[]; v_was jsonb;
begin
  perform ai_team_only();
  perform aix_scope_may();
  if not a ? 'which' then
    if coalesce(a ->> 'kind', 'topic') <> 'topic' then raise exception 'Say which one to change. Only topics can be added.'; end if;
    v_set := aix_scope_set('topic', a);
    if not v_set ?& array['name', 'owner'] then raise exception 'A new topic needs a name and an owner.'; end if;
    if exists (select 1 from ai_scope_records('topic') t where ai_plain_key(t.name) = ai_plain_key(a ->> 'name')) then raise exception 'There is a topic called "%" already. To change it, send which.', a ->> 'name'; end if;
    if not v_set ? 'region' then v_set := v_set || jsonb_build_object('region', case when v_set ->> 'owner' = 'shared' then (select id from ai_scope_records('rule') order by cardinality(meets) desc, id limit 1) else v_set ->> 'owner' end); end if;
    -- a free place near the others that are there; somebody moves the label on the map if it should be elsewhere
    with t as (select (places ->> 0)::float8 as x, (places ->> 1)::float8 as y, body ->> 'region' = v_set ->> 'region' as here from ai_scope_records('topic')),
    m as (select coalesce(avg(x) filter (where here), avg(x), 700) as x, coalesce(avg(y) filter (where here), avg(y), 450) as y from t),
    c as (select least(greatest(m.x + q * 14 * cos(d * 0.7853981634), 40), 1360) as x, least(greatest(m.y + q * 14 * sin(d * 0.7853981634), 40), 1360) as y, q as r from m, generate_series(0, 40) q, generate_series(0, 7) d)
    select array[c.x, c.y] into p from c order by coalesce((select min(greatest(abs(t.x - c.x) / 90, abs(t.y - c.y) / 26)) from t), 9) < 1, c.r limit 1;
    v := ai_scope_do('add', jsonb_build_object('body', jsonb_build_object('x', round(p[1]::numeric), 'y', round(p[2]::numeric)) || v_set));
    return jsonb_build_object('done', '"' || (a ->> 'name') || '" was added to the map. The Chief Engineers it touches are told in their Inbox.', 'id', v -> 'id', 'change', v -> 'change', 'say_this', case when not a ? 'label_at' then 'Its label was put in a free place. label_at moves it.' end, 'link', ai_url('scope-map/'));
  end if;
  r := aix_scope_one(a); v_set := aix_scope_set(r.kind, a);
  if v_set = '{}' then raise exception 'Say what to change.'; end if;
  if coalesce(a ->> 'version', '') = '' then raise exception 'Read it with scope_open first and send the "version" it gives you, so nobody''s change is lost.'; end if;
  if a ->> 'version' <> ai_version(r.body - 'x' - 'y') then raise exception 'It was changed since you read it, so nothing was saved. Read it again with scope_open.' using errcode = 'OS409'; end if;
  v := ai_scope_do('save', jsonb_build_object('kind', r.kind, 'id', r.id, 'set', v_set, 'was', r.body));
  if v ->> 'change' is null then raise exception 'It says that already.'; end if;
  v_was := aix_scope_say(r.kind, r.body);
  return jsonb_build_object('done', '"' || r.name || '" was changed. ' || case when (select bool_and(k in ('x', 'y')) from jsonb_object_keys(v_set) k) then '' else 'The Chief Engineers it touches are told in their Inbox. ' end || 'scope_undo takes it back.', 'change', v -> 'change', 'was', (select coalesce(jsonb_object_agg(k, x), '{}') from jsonb_each(v_was) y(k, x) where a ? k), 'link', ai_url('scope-map/'))
    || case when r.kind = 'topic' and coalesce(r.body -> 'checked', 'null') <> 'null' and coalesce((select body -> 'checked' from ai_scope_records('topic') t where t.id = r.id), 'null') = 'null' then jsonb_build_object('say_this', 'It was marked as checked. That mark is gone, because the words changed.') else '{}' end;
end;
$$;
/** What changed, without marks, and with names for ids. */
create or replace function public.aix_scope_part(p jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select jsonb_object_agg(case when k like 'does.%' then 'jobs of ' || aix_scope_ce_name(substr(k, 6)) else case k when 'confirm' then 'still_to_confirm' when 'region' then 'where' when 'subs' then 'subsystems' else k end end,
  case when k = 'color' then to_jsonb(aix_tone_name(x #>> '{}')) when k = 'owner' then to_jsonb(aix_scope_ce_name(x #>> '{}')) when k = 'helps' and jsonb_typeof(x) = 'array' then (select coalesce(jsonb_agg(aix_scope_ce_name(y)), '[]') from jsonb_array_elements_text(x) y) when k = 'division' then to_jsonb((select d.name from org_divisions d where d.id::text = x #>> '{}')) when k = 'subs' and jsonb_typeof(x) = 'array' then (select coalesce(jsonb_agg(s.name), '[]') from org_subsystems s where x ? s.id::text) when jsonb_typeof(x) = 'string' then to_jsonb(ai_cut(x #>> '{}', 300)) else x end)
  from jsonb_each(case when jsonb_typeof(p) = 'object' then p else '{}' end) y(k, x) where k <> 'checked' $$;
create or replace function public.aix_scope_changes(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb; v_id text;
begin
  perform ai_team_only();
  if a ? 'topic' then v_id := (aix_scope_one(jsonb_build_object('which', a -> 'topic'))).id; end if;
  select coalesce(jsonb_agg(ai_lean(jsonb_build_object('change', c -> 'id', 'what', c ->> 'text', 'by', c ->> 'by', 'at', ai_when((c ->> 'at')::timestamptz), 'taken_back_by', c ->> 'undone_by', 'before', aix_scope_part(c -> 'before'), 'after', aix_scope_part(c -> 'after'))) order by n), '[]') into v
    from jsonb_array_elements(ai_scope_changes((a ->> 'before')::bigint, v_id)) with ordinality y(c, n);
  return ai_list('changes', v, a);
end;
$$;
create or replace function public.aix_scope_undo(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v jsonb;
begin
  perform ai_team_only();
  perform aix_scope_may();
  begin
    v := ai_scope_do('undo', jsonb_build_object('change', a -> 'change', 'later', coalesce(a -> 'also_later', 'false')));
  exception when sqlstate 'OS409' then
    if sqlerrm like 'This was changed again%' then raise exception 'It was changed again since then. Ask the person; with also_later the later changes to the same words are taken back too.' using errcode = 'OS409'; end if;
    raise;
  end;
  return jsonb_build_object('done', 'Taken back. The Chief Engineers it touches are told in their Inbox.', 'change', v -> 'change', 'link', ai_url('scope-map/'));
end;
$$;
create or replace function public.aix_scope_check(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare f jsonb := aix_scope_check_shows(a) -> 'fields';
begin
  perform ai_team_only();
  perform ai_scope_do(case when a ->> 'action' = 'remove' then 'remove' else 'check' end, jsonb_build_object('id', f -> 'which', 'on', a ->> 'action' = 'checked'));
  return '{}';
end;
$$;
create or replace function public.aix_scope_check_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare r record; w text := a ->> 'action'; s jsonb; v_on boolean;
begin
  perform ai_team_only();
  perform aix_scope_may();
  r := aix_scope_one(jsonb_build_object('which', a -> 'which')); s := aix_scope_say('topic', r.body); v_on := s ->> 'checked' <> 'no';
  if w = 'checked' and v_on or w = 'not_checked' and not v_on then raise exception 'It is % already.', case when v_on then 'marked as checked' else 'not marked as checked' end; end if;
  return jsonb_build_object('title', case w when 'checked' then 'Mark this topic as checked?' when 'remove' then 'Remove this topic from the map?' else 'Take the checked mark off?' end, 'yes', case w when 'checked' then 'It is right' when 'remove' then 'Remove it' else 'Take it off' end, 'name', r.name, 'link', 'scope-map/',
    'before', case when w = 'remove' then 'On the map' when v_on then 'Checked by ' || (s ->> 'checked') else 'Not checked' end, 'after', case w when 'checked' then 'Checked by you' when 'remove' then 'Not on the map' else 'Not checked' end,
    'rows', aix_rows('Owner', s ->> 'owner', 'Helps', (select string_agg(x, ', ') from jsonb_array_elements_text(s -> 'helps') x), 'What it is', s ->> 'about', 'Notes', s ->> 'notes', 'Still to confirm', s ->> 'still_to_confirm'), 'items', (select coalesce(jsonb_agg((x ->> 'division') || ' — ' || (select string_agg(y, '; ') from jsonb_array_elements_text(x -> 'jobs') y)), '[]') from jsonb_array_elements(s -> 'who_does_what') x),
    'warning', case w when 'checked' then 'This says that you read it and it is right.' when 'remove' then 'The Chief Engineers it touches are told in their Inbox. The list of changes can bring it back.' end, 'print', ai_version(r.body - 'x' - 'y'), 'fields', a || jsonb_build_object('which', r.id));
end;
$$;

-- ---- Alumni page -------------------------------------------------------------------------------------------------------------------

/**
 * What to look at before words go public: flagsIn() and nameRule() of sgaa/idea.js, one line each. tests/aiAlumni.test.mjs compares the two.
 * p: {field: text}. The page only warns, so this warns too: on the confirm page, where the person sees it.
 */
create or replace function public.aix_public_flags(p jsonb)
returns text[] language plpgsql stable set search_path = public, pg_temp
as $$
declare v text[] := '{}'; k text; x text; r text[]; m text; v_seen text[]; v_names text;
  v_rules constant text[][] := array[['\$\s?\d[\d,]*(?:\.\d+)?k?|\y\d[\d,.]*\s?(?:dollars|USD)\y', 'looks like a price'], ['[\w.+-]+@[\w-]+(?:\.[\w-]+)+', 'is an email address'],
    ['(?:\+?1[-. ]?)?\(?\y\d{3}\)?[-. ]\d{3}[-. ]\d{4}\y', 'looks like a phone number'], ['\yhttps?://[^\s)]+|\ywww\.[^\s)]+', 'is a link'],
    ['\y[\w-]+\.(?:pdf|step|stp|stl|3mf|dxf|xlsx?|docx?|pptx?|csv|zip|sldprt|sldasm|png|jpe?g)\y', 'is a file name']];
begin
  select string_agg(regexp_replace(w, '([.*+?^${}()|\[\]\\])', '\\\1', 'g'), '|' order by length(w) desc) into v_names from (
    select distinct w from profiles q, lateral (select btrim(q.full_name) as n) f, lateral unnest(array[f.n] || regexp_split_to_array(f.n, '\s+')) w where f.n <> '' and strpos(f.n, '@') = 0 and length(w) > 2 and w ~ '^[[:upper:]]') y;
  for k, x in select * from jsonb_each_text(p) loop
    v_seen := '{}';
    foreach r slice 1 in array v_rules || case when v_names is not null then array[['(?<![[:alpha:]\d])(?:' || v_names || ')(?![[:alpha:]\d])', 'is a teammate''s name']] else '{}'::text[][] end loop
      for m in select y[1] from regexp_matches(coalesce(x, ''), '(' || r[1] || ')', case when r[2] = 'is a teammate''s name' then 'g' else 'gi' end) y loop
        if exists (select 1 from unnest(v_seen) s where strpos(s, m) > 0) then continue; end if;
        v_seen := v_seen || m; v := v || ('"' || m || '" ' || r[2] || ' (' || k || ')');
      end loop;
    end loop;
  end loop;
  return v;
end;
$$;
create or replace function public.aix_public_warning(p jsonb, p_more text default '')
returns text language sql stable set search_path = public, pg_temp
as $$ select 'Anyone on the internet can read this.' || coalesce(' Look at these first: ' || nullif(array_to_string(aix_public_flags(p), '; '), '') || '.', '') || case when p_more <> '' then ' ' || p_more else '' end $$;

create or replace function public.aix_need(p text)
returns uuid language plpgsql stable set search_path = public, pg_temp
as $$
declare v uuid[];
begin
  select array_agg(id) into v from sgaa_needs where id = aix_id(p) or ai_plain_key(title) = ai_plain_key(p) and status <> 'archived';
  -- somebody who shares from a Space can't read a draft in the table; they know it by its work item or its id
  if v is null and aix_id(p) is not null then return aix_id(p); end if;
  if v is null then raise exception 'There is nothing called "%" on the Alumni page. alumni_page lists what is there.', left(p, 80); end if;
  if cardinality(v) > 1 then raise exception 'More than one is called "%". Use its id: %.', left(p, 60), array_to_string(v, ', '); end if;
  return v[1];
end;
$$;
create or replace function public.aix_alumni_page(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare h jsonb := sgaa_hub(); w text := coalesce(a ->> 'show', 'needs'); v jsonb; v_edit boolean := (h ->> 'canEdit')::boolean;
begin
  perform ai_team_only();
  if coalesce((a ->> 'drafts')::boolean, false) and not v_edit then raise exception 'Drafts are for people who edit the Alumni page. For the ask of a work item, use alumni_ask.'; end if;
  if w = 'needs' then
    if (a ->> 'drafts')::boolean then select coalesce(jsonb_agg(aix_need_say(n) order by n.updated_at desc), '[]') into v from sgaa_needs n where n.status = 'draft' and not n.item_gone;
    else select coalesce(jsonb_agg(ai_lean(jsonb_build_object('id', n ->> 'id', 'title', n ->> 'title', 'summary', n ->> 'summary', 'missing', n ->> 'missing', 'about_cost', n -> 'cost', 'needed_by', n ->> 'neededBy', 'subsystem', n ->> 'subsystem', 'ended', case when n ->> 'status' = 'met' then coalesce(nullif(n ->> 'outcome', ''), 'sorted') end, 'arrived_money', nullif(n -> 'arrivedMoney', '0'), 'arrived_other', nullif(n -> 'arrivedOther', '0'))
      || case when a ? 'id' then jsonb_build_object('why', n -> 'why', 'in_the_way', n -> 'blocker', 'details', n -> 'body', 'if_nobody_helps', n -> 'fallback') else '{}' end) order by o), '[]') into v from jsonb_array_elements(h -> 'needs') with ordinality y(n, o) where not a ? 'id' or n ->> 'id' = a ->> 'id'; end if;
  elsif w = 'updates' then
    select coalesce(jsonb_agg(ai_lean(jsonb_build_object('id', u.id, 'title', u.title, 'day', os_day(u.created_at), 'by', u.author_name, 'about', (select title from sgaa_needs where id = u.need_id), 'draft', not u.published, 'text', case when a ? 'id' then u.body else ai_cut(u.body, 300) end, 'pictures', nullif((select count(*) from sgaa_update_images i where i.update_id = u.id), 0))) || jsonb_build_object('pinned', u.pinned) order by u.pinned desc, u.created_at desc), '[]') into v
      from sgaa_updates u where u.published = not coalesce((a ->> 'drafts')::boolean, false) and (not a ? 'id' or u.id::text = a ->> 'id');
  elsif w = 'events' then
    select coalesce(jsonb_agg(ai_lean(jsonb_build_object('id', e.id, 'title', e.title, 'starts', ai_when(e.starts_at), 'ends', ai_when(e.ends_at), 'place', e.location, 'about', e.body, 'places', e.capacity, 'cancelled', case when e.cancelled then true end, 'draft', case when not e.published then true end, 'going', (select x -> 'going' from jsonb_array_elements(h -> 'events') x where x ->> 'id' = e.id::text), 'this_person_goes', case when exists (select 1 from sgaa_rsvps r where r.event_id = e.id and r.user_id = auth.uid()) then true end,
      'who', case when a ? 'id' and v_edit then (select jsonb_agg(ai_lean(jsonb_build_object('name', r.full_name, 'email', r.email, 'guests', nullif(r.guests, 0), 'note', r.note))) from sgaa_event_rsvps(e.id) r) end)) order by e.starts_at), '[]') into v
      from sgaa_events e where e.published = not coalesce((a ->> 'drafts')::boolean, false) and (a ? 'id' and e.id::text = a ->> 'id' or not a ? 'id' and coalesce(e.ends_at, e.starts_at) > now() - interval '180 days');
  elsif w = 'contacts' then
    select coalesce(jsonb_agg(ai_lean(jsonb_build_object('id', c ->> 'id', 'title', c ->> 'title', 'name', c ->> 'name', 'about', c ->> 'blurb', 'topics', nullif(c -> 'topics', '[]'))) order by o), '[]') into v from jsonb_array_elements(h -> 'contacts') with ordinality y(c, o);
  else return ai_lean(jsonb_build_object('title', h -> 'settings' ->> 'title', 'intro', h -> 'settings' ->> 'intro', 'how_to_help', h -> 'settings' ->> 'howToHelp', 'giving_link', h -> 'settings' ->> 'giveUrl', 'giving_button', h -> 'settings' ->> 'giveLabel', 'link', ai_url('sgaa/'))); end if;
  return ai_list(w, v, a) || jsonb_build_object('link', ai_url('sgaa/'));
end;
$$;
create or replace function public.aix_need_say(n sgaa_needs)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select ai_lean(jsonb_build_object('id', n.id, 'title', n.title, 'summary', n.summary, 'why', n.why, 'in_the_way', n.blocker, 'missing', n.missing, 'about_cost', n.cost_estimate, 'needed_by', n.needed_by, 'if_nobody_helps', n.fallback, 'details', n.body, 'quantity', n.quantity, 'subsystem', n.subsystem, 'kind', n.kind, 'urgency', n.urgency, 'status', n.status, 'contact', (select title from sgaa_contacts where id = n.contact_id), 'picture', case when n.photo_path <> '' then true end)) || jsonb_build_object('version', n.updated_at) $$;
create or replace function public.aix_alumni_find(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare w text[] := ai_words(a ->> 'q'); v jsonb;
begin
  perform ai_team_only();
  select coalesce(jsonb_agg(ai_lean(jsonb_build_object('name', d.full_name, 'graduated', d.grad_year, 'major', d.major, 'employer', d.employer, 'job', d.job_title, 'city', d.city, 'linkedin', d.linkedin, 'would_talk_about', d.mentor_topics, 'about', d.bio, 'on_the_team', d.team_roles, 'email', d.email)) order by d.grad_year desc nulls last, d.full_name), '[]') into v
    from sgaa_directory() d where w = '{}' or ai_has(concat_ws(' ', d.full_name, d.grad_year, d.major, d.employer, d.job_title, d.city, d.mentor_topics, d.bio, d.team_roles), w);
  return ai_list('alumni', v, a) || jsonb_build_object('note', 'Each person chose what others see here.', 'link', ai_url('sgaa/#/directory'));
end;
$$;

-- the ask of a work item: {title, summary, why, blocker, missing, cost, neededBy, fallback, body, subsystem, kind}, as sgaa_save_ask takes it
create or replace function public.aix_ask_fields(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select coalesce(jsonb_object_agg(f.t, case f.k when 'needed_by' then to_jsonb(coalesce(aix_day(nullif(a ->> 'needed_by', ''))::text, '')) when 'about_cost' then to_jsonb(coalesce(a ->> 'about_cost', '')) else a -> f.k end), '{}')
  from (values ('title', 'title'), ('summary', 'summary'), ('why', 'why'), ('in_the_way', 'blocker'), ('missing', 'missing'), ('about_cost', 'cost'), ('needed_by', 'neededBy'), ('if_nobody_helps', 'fallback'), ('details', 'body'), ('subsystem', 'subsystem'), ('kind', 'kind'), ('quantity', 'quantity'), ('urgency', 'urgency')) f(k, t) where a ? f.k
  );
end;
$$;
/** The public words by the page's headings: what a confirm page shows and what the warnings look at. */
create or replace function public.aix_ask_words(n jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select jsonb_build_object('Title', coalesce(n ->> 'title', ''), 'In one sentence', coalesce(n ->> 'summary', ''), 'Why it matters', coalesce(n ->> 'why', ''), 'What''s in the way', coalesce(n ->> 'blocker', ''), 'The one thing missing', coalesce(n ->> 'missing', ''), 'If nobody can help by then', coalesce(n ->> 'fallback', ''), 'More about it', coalesce(n ->> 'body', '')) $$;
create or replace function public.aix_ask_all(n jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select aix_ask_words(n) || jsonb_build_object('Rough cost', coalesce('$' || trim_scale(nullif(regexp_replace(coalesce(n ->> 'cost', ''), '[$,\s]', '', 'g'), '')::numeric)::text, ''), 'Needed by', coalesce(n ->> 'neededBy', ''), 'Subsystem', coalesce(n ->> 'subsystem', ''), 'Kind of help', coalesce(n ->> 'kind', ''), 'How much', coalesce(n ->> 'quantity', ''), 'How urgent', coalesce(n ->> 'urgency', ''), 'Picture', case when coalesce(n ->> 'photo', '') <> '' then 'Yes, the one that is there' else '' end) $$;
/** Rows of a first version, or of what is different. */
create or replace function public.aix_words_rows(p_new jsonb, p_old jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select coalesce(jsonb_agg(x order by k, n), '[]') from jsonb_each_text(p_new) y(k, v), jsonb_array_elements(case when p_old is null then aix_row(k, v) when v is distinct from p_old ->> k then aix_change(k, p_old ->> k, v) else '[]' end) with ordinality z(x, n) $$;
create or replace function public.aix_ask(p_item text)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare i pm_items; v jsonb;
begin
  perform aix_need_app('projects');
  select * into i from pm_items where id = ai_item(p_item);
  if i.id is null then raise exception 'There is no item "%".', left(p_item, 60); end if;
  v := sgaa_ask_of(i.id);
  if v is null then raise exception 'They can''t put % on the Alumni page. Leads of its Space, Chief Engineers, Admins and people who edit that page can.', i.key; end if;
  return v || jsonb_build_object('item', i.id, 'key', i.key, 'item_title', i.title);
end;
$$;
create or replace function public.aix_alumni_ask(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := aix_ask(a ->> 'item'); n jsonb := aix_ask(a ->> 'item') -> 'need';
begin
  perform ai_team_only();
  if jsonb_typeof(n) is distinct from 'object' then return jsonb_build_object('item', v -> 'key', 'ask', null, 'note', 'There is no ask for it yet. alumni_save_ask writes a draft nobody outside sees.'); end if;
  return jsonb_build_object('item', v -> 'key', 'ask', ai_lean(jsonb_build_object('id', n ->> 'id', 'status', case n ->> 'status' when 'draft' then 'draft' when 'open' then 'public' else 'ended' end, 'title', n ->> 'title', 'summary', n ->> 'summary', 'why', n ->> 'why', 'in_the_way', n ->> 'blocker', 'missing', n ->> 'missing', 'about_cost', n -> 'cost', 'needed_by', n ->> 'neededBy', 'if_nobody_helps', n ->> 'fallback', 'details', n ->> 'body', 'subsystem', n ->> 'subsystem', 'kind', n ->> 'kind')),
    'version', n -> 'seen', 'look_at', to_jsonb(aix_public_flags(aix_ask_words(n))));
end;
$$;
create or replace function public.aix_alumni_save_ask(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v jsonb := aix_ask(a ->> 'item'); n jsonb; f jsonb := aix_ask_fields(a - array['quantity', 'urgency']); v_id uuid;
begin
  perform ai_team_only();
  n := case when jsonb_typeof(v -> 'need') = 'object' then v -> 'need' end;
  if n ->> 'status' <> 'draft' then raise exception 'It is on the public page already, so changing it is for alumni_publish_ask: the person confirms it on the website.'; end if;
  if n is not null and coalesce(a ->> 'version', '') = '' then raise exception 'There is a draft. Read it with alumni_ask first and send the "version" it gives you.'; end if;
  if f = '{}' and n is not null then raise exception 'Say what to change.'; end if;
  v_id := sgaa_save_ask((v ->> 'item')::uuid, f || jsonb_build_object('status', 'draft') || case when n is not null then jsonb_build_object('seen', a -> 'version') else '{}' end);
  v := aix_ask(a ->> 'item') -> 'need';
  return ai_lean(jsonb_build_object('done', 'Draft saved. Only people who may share from this Space and who edit the Alumni page see it.', 'id', v_id, 'version', v -> 'seen', 'was', case when n is not null then (select jsonb_object_agg(k, n -> k) from jsonb_object_keys(f) k) end, 'look_at_before_it_goes_public', nullif(to_jsonb(aix_public_flags(aix_ask_words(v))), '[]'), 'link', ai_url('sgaa/#/show/' || (aix_ask(a ->> 'item') ->> 'item'))));
end;
$$;
create or replace function public.aix_alumni_publish_ask(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare f jsonb := aix_alumni_publish_ask_shows(a) -> 'fields'; v jsonb := aix_ask(a ->> 'item'); n jsonb;
begin
  perform ai_team_only();
  n := coalesce(nullif(v -> 'need', 'null'), jsonb_build_object('title', v -> 'item_title'));
  if (a ->> 'take_down')::boolean then perform sgaa_share_from_projects(null, (f ->> 'item')::uuid, false);
  else perform sgaa_save_ask((f ->> 'item')::uuid, jsonb_strip_nulls(jsonb_build_object('title', n -> 'title', 'summary', n -> 'summary', 'missing', n -> 'missing')) || aix_ask_fields(a - array['quantity', 'urgency']) || jsonb_build_object('status', 'open')); end if;
  return '{}';
end;
$$;
create or replace function public.aix_alumni_publish_ask_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb := aix_ask(a ->> 'item'); n jsonb; x jsonb; v_off boolean := coalesce((a ->> 'take_down')::boolean, false); v_out jsonb;
begin
  perform ai_team_only();
  n := case when jsonb_typeof(v -> 'need') = 'object' then v -> 'need' end;
  v_out := jsonb_build_object('link', 'sgaa/#/show/' || (v ->> 'item'), 'record', jsonb_build_object('table', 'pm_items', 'id', v -> 'item'), 'print', n, 'fields', a || jsonb_build_object('item', v -> 'item'));
  if v_off then
    perform aix_not_with(a, '{title,summary,why,in_the_way,missing,about_cost,needed_by,if_nobody_helps,details,subsystem,kind}', 'take_down');
    if n is null then raise exception 'There is no ask for that item.'; end if;
    return v_out || jsonb_build_object('title', case when n ->> 'status' = 'draft' then 'Delete this draft for the Alumni page?' else 'Take this off the Alumni page?' end, 'yes', case when n ->> 'status' = 'draft' then 'Delete the draft' else 'Take it off' end, 'name', n ->> 'title', 'before', case n ->> 'status' when 'draft' then 'A draft' else 'On the public page' end, 'after', case n ->> 'status' when 'draft' then 'Gone' else 'Not on the page' end);
  end if;
  x := coalesce(n, jsonb_build_object('title', v -> 'item_title')) || aix_ask_fields(a - array['quantity', 'urgency']);
  if btrim(coalesce(x ->> 'title', '')) = '' or btrim(coalesce(x ->> 'summary', '')) = '' or btrim(coalesce(x ->> 'missing', '')) = '' then raise exception 'It needs a title, a summary (one sentence on what is cool about it) and missing (what would help).'; end if;
  return v_out || jsonb_build_object('title', case when n ->> 'status' = 'open' then 'Change this on the public Alumni page?' when n ->> 'status' = 'met' then 'Open this again on the public Alumni page?' else 'Put this on the public Alumni page?' end, 'yes', case when n ->> 'status' = 'open' then 'Change it' else 'Make it public' end, 'name', x ->> 'title', 'before', case n ->> 'status' when 'open' then 'Public' when 'draft' then 'A draft' when 'met' then 'Ended' else 'Not there' end, 'after', case when n ->> 'status' = 'met' then 'Open. How it ended is taken off' else 'Public' end,
    'rows', aix_words_rows(aix_ask_all(x), case when n ->> 'status' = 'open' then aix_ask_all(n) end), 'warning', aix_public_warning(aix_ask_words(x)));
end;
$$;

-- offers
create or replace function public.aix_offer(p text, out o jsonb, out n jsonb)
language plpgsql stable set search_path = public, pg_temp
as $$
declare r record;
begin
  for r in select sgaa_offers_of(x.id) as v from sgaa_needs x where x.status in ('open', 'met') loop
    select y into o from jsonb_array_elements(coalesce(r.v -> 'offers', '[]')) y where y ->> 'id' = p;
    if o is not null then n := r.v - 'offers'; return; end if;
  end loop;
  raise exception 'There is no offer with that id that this person may answer. alumni_offers lists them.';
end;
$$;
create or replace function public.aix_offer_say(o jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select ai_lean(jsonb_build_object('id', o ->> 'id', 'from', o ->> 'name', 'email', o ->> 'email', 'alum', o -> 'alum', 'kind', o ->> 'kind', 'amount', o -> 'amount', 'what', o ->> 'detail', 'terms', o ->> 'terms', 'note', o ->> 'note', 'state', o ->> 'state', 'answer', o ->> 'answer', 'answered_by', o ->> 'answeredBy', 'day', os_day((o ->> 'at')::timestamptz), 'arrived', o -> 'arrived', 'on_sponsors_board', case when o ->> 'card' is not null and aix_on('sponsors') then true end, 'thanked', o -> 'told')) $$;
create or replace function public.aix_alumni_offers(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb; x jsonb;
begin
  perform ai_team_only();
  if a ? 'need' then
    x := sgaa_offers_of(aix_need(a ->> 'need'));
    if x is null then raise exception 'They can''t read the offers for that. Its contact, leads of its Space and people who read alumni messages can.'; end if;
    return ai_list('offers', (select coalesce(jsonb_agg(aix_offer_say(o) order by n), '[]') from jsonb_array_elements(x -> 'offers') with ordinality y(o, n)), a) || ai_lean(jsonb_build_object('need', x ->> 'title', 'id', x ->> 'id', 'ended', nullif(x ->> 'outcome', ''), 'link', ai_url('sgaa/#/offers/' || (x ->> 'id'))));
  end if;
  select coalesce(jsonb_agg(ai_lean(jsonb_build_object('need', s.v ->> 'title', 'id', s.v ->> 'id', 'offers', jsonb_array_length(s.v -> 'offers'), 'to_answer', (select count(*) from jsonb_array_elements(s.v -> 'offers') o where o ->> 'state' = 'new'))) order by s.v ->> 'title'), '[]') into v
    from (select sgaa_offers_of(n.id) as v from sgaa_needs n where n.status in ('open', 'met')) s where jsonb_array_length(coalesce(s.v -> 'offers', '[]')) > 0;
  return ai_list('needs_with_offers', v, a);
end;
$$;
create or replace function public.aix_alumni_answer_offer(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ declare r record; begin perform ai_team_only(); r := aix_offer(a ->> 'offer'); perform sgaa_answer_offer((r.o ->> 'id')::uuid, a ->> 'answer', coalesce(a ->> 'text', ''), r.o ->> 'state'); return '{}'; end; $$;
create or replace function public.aix_alumni_answer_offer_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare r record; k text := a ->> 'answer'; o jsonb;
begin
  perform ai_team_only();
  r := aix_offer(a ->> 'offer'); o := r.o;
  if o ->> 'state' = k and k <> 'question' then raise exception 'That is the answer already.'; end if;
  if k = 'question' and btrim(coalesce(a ->> 'text', '')) = '' then raise exception 'Write the question in text.'; end if;
  return jsonb_build_object('title', case k when 'yes' then 'Say yes to this offer?' when 'no' then 'Say "not now" to this offer?' else 'Ask them a question?' end, 'yes', case when (r.n ->> 'mail')::boolean and coalesce(o ->> 'email', '') <> '' then 'Send the answer' else 'Save the answer' end, 'name', (o ->> 'name') || ', for ' || (r.n ->> 'title'), 'link', 'sgaa/#/offers/' || (r.n ->> 'id'),
    'before', case o ->> 'state' when 'new' then 'No answer yet' when 'yes' then 'Yes' when 'no' then 'Not now' else 'A question was asked' end, 'after', case k when 'yes' then 'Yes please' when 'no' then 'Not now' else 'A question' end,
    'rows', aix_rows('To', o ->> 'email', 'They offer', concat_ws(', ', case when o ->> 'amount' is not null then '$' || (o ->> 'amount') end, o ->> 'detail', o ->> 'terms'), 'Their note', o ->> 'note', 'Your words', a ->> 'text'),
    'warning', case when coalesce(o ->> 'email', '') = '' then 'They left no email address, so nothing is sent.' when not (r.n ->> 'mail')::boolean then 'The site''s email is turned off, so nothing is sent.' else 'An email goes to them in your name, with ' || case k when 'yes' then '"Yes please, we''d love your help"' when 'no' then 'thanks and "Not now"' else 'thanks' end || ' and your words. Answers come to your email address.' end, 'print', o, 'fields', a || jsonb_build_object('offer', o ->> 'id'));
end;
$$;
create or replace function public.aix_alumni_offer_arrived(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare r record; v_on boolean := coalesce((a ->> 'arrived')::boolean, true);
begin
  perform ai_team_only();
  r := aix_offer(a ->> 'offer');
  perform sgaa_offer_arrived((r.o ->> 'id')::uuid, v_on);
  return jsonb_build_object('done', 'Marked as ' || case when v_on then 'arrived. The public page counts it, without a name.' else 'not arrived.' end, 'link', ai_url('sgaa/#/offers/' || (r.n ->> 'id')));
end;
$$;
create or replace function public.aix_alumni_offer_card(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ declare r record; v uuid; begin perform ai_team_only(); perform aix_need_app('sponsors'); r := aix_offer(a ->> 'offer'); v := sgaa_offer_card((r.o ->> 'id')::uuid); return jsonb_build_object('done', case when r.o ->> 'card' is null then 'The offer is on the Sponsors board.' else 'It was on the Sponsors board already.' end, 'card', v, 'link', ai_url('sponsors/')); end; $$;
create or replace function public.aix_alumni_end_need(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  if a ->> 'action' = 'end' then perform sgaa_end_need(aix_need(a ->> 'need'), a ->> 'how', coalesce(a ->> 'thanks', '')); else perform sgaa_tell_helpers(aix_need(a ->> 'need'), a ->> 'text'); end if;
  return '{}';
end;
$$;
create or replace function public.aix_alumni_end_need_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare n jsonb := sgaa_offers_of(aix_need(a ->> 'need')); w text := a ->> 'action'; v jsonb; v_out jsonb;
begin
  perform ai_team_only();
  if n is null then raise exception 'Its contact, leads of its Space and people who read alumni messages can do that.'; end if;
  v_out := jsonb_build_object('name', n ->> 'title', 'link', 'sgaa/#/offers/' || (n ->> 'id'), 'record', jsonb_build_object('table', 'sgaa_needs', 'id', n -> 'id'), 'print', n, 'fields', a || jsonb_build_object('need', n -> 'id'));
  if w = 'end' then
    perform aix_not_with(a, '{text}', 'end');
    if not a ? 'how' then raise exception 'Say how it ended: helped, bought or dropped.'; end if;
    if a ->> 'how' <> 'helped' then perform aix_not_with(a, '{thanks}', a ->> 'how'); end if;
    return v_out || jsonb_build_object('title', 'Say on the Alumni page how this ended?', 'yes', 'Save how it ended', 'before', case when n ->> 'status' = 'open' then 'Open' else coalesce(nullif(n ->> 'outcome', ''), 'Sorted') end, 'after', case a ->> 'how' when 'helped' then 'An alum helped' when 'bought' then 'The team bought it' else 'Dropped, so it leaves the page' end, 'rows', aix_rows('Thanks on the page', a ->> 'thanks'), 'warning', aix_public_warning(jsonb_build_object('Thanks', coalesce(a ->> 'thanks', ''))));
  end if;
  perform aix_not_with(a, '{how,thanks}', 'tell_helpers');
  if n ->> 'outcome' is distinct from 'helped' then raise exception 'First say that an alum helped (action end, how helped).'; end if;
  if length(btrim(coalesce(a ->> 'text', ''))) < 20 then raise exception 'Write a few sentences about what their help became.'; end if;
  if length(a ->> 'text') > 3000 then raise exception 'That holds 3,000 characters.'; end if;
  select coalesce(jsonb_agg(distinct (o ->> 'name') || ', ' || (o ->> 'email')), '[]') into v from jsonb_array_elements(n -> 'offers') o where (o ->> 'arrived')::boolean and not (o ->> 'told')::boolean and coalesce(o ->> 'email', '') <> '';
  if v = '[]' then raise exception 'Nobody is left to tell. Mark what arrived first.'; end if;
  return v_out || jsonb_build_object('title', 'Email the people who helped?', 'yes', 'Send it', 'rows', aix_rows('Your words', a ->> 'text'), 'items', v, 'warning', 'An email goes to each of them in your name. It can''t be taken back.');
end;
$$;

-- messages
create or replace function public.aix_alumni_messages(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select ai_list('messages', coalesce(jsonb_agg(ai_lean(jsonb_build_object('at', ai_when(m.created_at), 'from', m.from_name, 'email', m.from_email, 'to', m.to_name, 'about', m.need_title, 'subject', m.subject, 'text', ai_cut(m.body, case when m.n <= 5 then 3000 else 300 end))) order by m.n), '[]'), a) from (select x.*, row_number() over (order by created_at desc) as n from sgaa_messages x where is_member()) m
  );
end;
$$;
create or replace function public.aix_alumni_message(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ declare f jsonb := aix_alumni_message_shows(a) -> 'fields'; begin perform ai_team_only(); perform sgaa_send_message((f ->> 'contact')::uuid, (f ->> 'need')::uuid, coalesce(a ->> 'subject', ''), a ->> 'text'); return '{}'; end; $$;
create or replace function public.aix_alumni_message_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare c jsonb; v_need uuid := case when a ? 'need' then aix_need(a ->> 'need') end; v_title text;
begin
  perform ai_team_only();
  select x into c from jsonb_array_elements(sgaa_hub() -> 'contacts') x where x ->> 'id' = a ->> 'contact' or ai_plain_key(x ->> 'title') = ai_plain_key(a ->> 'contact') or ai_plain_key(x ->> 'name') = ai_plain_key(a ->> 'contact') limit 1;
  if c is null then raise exception 'There is no contact called "%". alumni_page with show contacts lists them.', left(a ->> 'contact', 60); end if;
  if v_need is not null then select title into v_title from sgaa_needs where id = v_need and status in ('open', 'met'); if v_title is null then raise exception 'That isn''t on the Alumni page.'; end if; end if;
  return jsonb_build_object('title', 'Send this message?', 'yes', 'Send it', 'name', (c ->> 'title') || ': ' || (c ->> 'name'), 'link', 'sgaa/#/messages', 'rows', aix_rows('About', v_title, 'Subject', coalesce(nullif(btrim(a ->> 'subject'), ''), v_title, 'A message from an alum'), 'Message', a ->> 'text'), 'warning', 'It goes out in your name, with your email address to answer to.', 'fields', a || jsonb_strip_nulls(jsonb_build_object('contact', c ->> 'id', 'need', v_need)));
end;
$$;
create or replace function public.aix_alumni_rsvp(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid; t text; n int; v_on boolean := (a ->> 'going')::boolean;
begin
  perform ai_team_only();
  select id, title into v_id, t from sgaa_events where published and (id = aix_id(a ->> 'event') or ai_plain_key(title) = ai_plain_key(a ->> 'event')) order by starts_at desc limit 1;
  if v_id is null then raise exception 'There is no alumni event called "%".', left(a ->> 'event', 80); end if;
  if not v_on then perform aix_not_with(a, '{guests,text}', 'not going'); end if;
  n := sgaa_rsvp(v_id, v_on, coalesce((a ->> 'guests')::int, 0), coalesce(a ->> 'text', ''));
  return jsonb_build_object('done', case when v_on then 'Answered: going to "' else 'Answered: not going to "' end || t || '".', 'going_in_all', n, 'link', ai_url('sgaa/'));
end;
$$;

-- their own card
create or replace function public.aix_alumni_my_card(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select ai_lean(jsonb_build_object('status', p ->> 'status', 'graduated', p -> 'gradYear', 'major', p ->> 'major', 'employer', p ->> 'employer', 'job', p ->> 'jobTitle', 'city', p ->> 'city', 'linkedin', p ->> 'linkedin', 'would_talk_about', p ->> 'mentorTopics', 'about', p ->> 'bio', 'on_the_team', p ->> 'teamRoles')) || jsonb_build_object('listed', p -> 'listed', 'who_sees', p -> 'visibility', 'version', ai_version(p), 'note', 'all: the team and alumni. team: the team. hidden: nobody. Only people who left the team are in the directory.') from sgaa_my_profile() p
  );
end;
$$;
create or replace function public.aix_alumni_save_card(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare p jsonb := sgaa_my_profile(); f jsonb; v jsonb;
begin
  perform ai_team_only();
  select coalesce(jsonb_object_agg(x.t, a -> x.k), '{}') into f from (values ('graduated', 'gradYear'), ('major', 'major'), ('employer', 'employer'), ('job', 'jobTitle'), ('city', 'city'), ('linkedin', 'linkedin'), ('would_talk_about', 'mentorTopics'), ('about', 'bio'), ('on_the_team', 'teamRoles')) x(k, t) where a ? x.k;
  v := ai_changed(p, a ->> 'version', f, 'Their card');
  perform sgaa_save_profile((select jsonb_object_agg(k, f -> k) from jsonb_object_keys(v -> 'was') k));
  return jsonb_build_object('done', 'Card saved.', 'was', v -> 'was', 'who_sees', (select jsonb_object_agg(k, x) from jsonb_each(p -> 'visibility') y(k, x)), 'link', ai_url('sgaa/#/profile'));
end;
$$;
create or replace function public.aix_alumni_card_privacy(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform sgaa_save_profile(case when a ? 'listed' then jsonb_build_object('listed', a -> 'listed') else '{}' end || case when a ? 'who_sees' then jsonb_build_object('visibility', a -> 'who_sees') else '{}' end); return '{}'; end; $$;
create or replace function public.aix_alumni_card_privacy_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare p jsonb := sgaa_my_profile(); r jsonb; w constant jsonb := '{"all": "The team and alumni", "team": "The team", "hidden": "Nobody"}'; f constant jsonb := '{"employer": "Employer", "job_title": "Job", "city": "City", "linkedin": "LinkedIn", "mentor_topics": "What you''d talk about", "bio": "About you", "major": "Major", "team_roles": "On the team", "email": "Email"}';
begin
  perform ai_team_only();
  select coalesce(jsonb_agg(z order by k), '[]') into r from jsonb_each_text(coalesce(a -> 'who_sees', '{}')) y(k, x), jsonb_array_elements(aix_change('Who sees: ' || (f ->> k), w ->> coalesce(p -> 'visibility' ->> k, case when k = 'email' then 'hidden' else 'all' end), w ->> x)) z;
  if a ? 'listed' then r := aix_change('In the directory', aix_yes((p ->> 'listed')::boolean), aix_yes((a ->> 'listed')::boolean)) || r; end if;
  if r = '[]' then raise exception 'Say what to change: listed, or who_sees.'; end if;
  return jsonb_build_object('title', 'Change who sees your alumni card?', 'yes', 'Change it', 'name', aix_name(auth.uid()), 'link', 'sgaa/#/profile', 'rows', r, 'print', p, 'fields', a);
end;
$$;

-- for people who edit the page
create or replace function public.aix_alumni_words(k text, a jsonb, p_id uuid)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb; v_ok text[] := case k when 'need' then '{title,summary,why,in_the_way,missing,about_cost,needed_by,if_nobody_helps,details,quantity,subsystem,kind,urgency,contact}'::text[] when 'update' then '{title,text,about_need,pinned}' else '{title,text,place,start,end,places,answers_open}' end; x text;
begin
  select y into x from jsonb_object_keys(a) y where y not in ('what', 'id', 'version', 'note', 'action', 'made') and not y = any(v_ok) limit 1;
  if x is not null then raise exception 'A % has no "%". It has: %.', k, x, array_to_string(v_ok, ', '); end if;
  if k = 'need' then
    v := aix_ask_fields(a);
    if a ? 'contact' then v := v || jsonb_build_object('contactId', case when a ->> 'contact' = '' then '' else coalesce((select id::text from sgaa_contacts where id = aix_id(a ->> 'contact') or ai_plain_key(title) = ai_plain_key(a ->> 'contact') limit 1), 'x') end); if v ->> 'contactId' = 'x' then raise exception 'There is no contact called "%".', left(a ->> 'contact', 60); end if; end if;
  elsif k = 'update' then v := jsonb_strip_nulls(jsonb_build_object('title', a -> 'title', 'body', a -> 'text', 'pinned', a -> 'pinned')) || case when a ? 'about_need' then jsonb_build_object('needId', case when a ->> 'about_need' = '' then '' else aix_need(a ->> 'about_need')::text end) else '{}' end;
  else v := jsonb_strip_nulls(jsonb_build_object('title', a -> 'title', 'body', a -> 'text', 'location', a -> 'place', 'startsAt', ai_moment(a ->> 'start'), 'rsvpOpen', a -> 'answers_open')) || case when a ? 'end' then jsonb_build_object('endsAt', coalesce(ai_moment(a ->> 'end')::text, '')) else '{}' end || case when a ? 'places' then jsonb_build_object('capacity', case when a ->> 'places' = '0' then '' else a ->> 'places' end) else '{}' end; end if;
  return v;
end;
$$;
/** One of them as it is: the row, whether the public sees it, and the version. */
create or replace function public.aix_alumni_one(k text, p text, out id uuid, out name text, out r jsonb, out public boolean)
language plpgsql stable set search_path = public, pg_temp
as $$
begin
  if not sgaa_can('sgaa.edit') then raise exception 'Only people who edit the Alumni page can do that.'; end if;
  if k = 'need' then select x.id, x.title, jsonb_build_object('title', x.title, 'summary', x.summary, 'why', x.why, 'blocker', x.blocker, 'missing', x.missing, 'cost', x.cost_estimate, 'neededBy', x.needed_by, 'fallback', x.fallback, 'body', x.body, 'quantity', x.quantity, 'subsystem', x.subsystem, 'kind', x.kind, 'urgency', x.urgency, 'contactId', x.contact_id, 'photo', x.photo_path, 'status', x.status), x.status in ('open', 'met') into id, name, r, public from sgaa_needs x where x.id = aix_need(p) and x.status <> 'archived';
  elsif k = 'update' then select x.id, x.title, jsonb_build_object('title', x.title, 'body', x.body, 'needId', x.need_id, 'pinned', x.pinned), x.published into id, name, r, public from sgaa_updates x where x.id = aix_id(p) or ai_plain_key(x.title) = ai_plain_key(p) order by x.created_at desc limit 1;
  else select x.id, x.title, jsonb_build_object('title', x.title, 'body', x.body, 'location', x.location, 'startsAt', x.starts_at, 'endsAt', x.ends_at, 'capacity', x.capacity, 'rsvpOpen', x.rsvp_open, 'cancelled', x.cancelled), x.published into id, name, r, public from sgaa_events x where x.id = aix_id(p) or ai_plain_key(x.title) = ai_plain_key(p) order by x.created_at desc limit 1; end if;
  if id is null then raise exception 'There is no % like "%".', k, left(p, 80); end if;
end;
$$;
create or replace function public.aix_alumni_put(k text, p_id uuid, p jsonb, p_public boolean)
returns uuid language plpgsql set search_path = public, pg_temp
as $$
begin
  return case k when 'need' then sgaa_save_need(p_id, p || jsonb_build_object('status', case when p_public then 'open' else 'draft' end)) when 'update' then sgaa_save_update(p_id, p || jsonb_build_object('published', p_public)) else sgaa_save_event(p_id, p || jsonb_build_object('published', p_public)) end;
end;
$$;
create or replace function public.aix_alumni_say(k text, p jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select case k when 'need' then aix_ask_all(p) || jsonb_build_object('Contact', coalesce((select title from sgaa_contacts where id = aix_id(p ->> 'contactId')), ''))
  when 'update' then jsonb_build_object('Title', coalesce(p ->> 'title', ''), 'Text', coalesce(p ->> 'body', ''), 'About', coalesce((select title from sgaa_needs where id = aix_id(p ->> 'needId')), ''), 'Stays on top', coalesce(aix_yes((p ->> 'pinned')::boolean), ''))
  else jsonb_build_object('Title', coalesce(p ->> 'title', ''), 'Text', coalesce(p ->> 'body', ''), 'Place', coalesce(p ->> 'location', ''), 'Starts', coalesce(ai_when(nullif(p ->> 'startsAt', '')::timestamptz), ''), 'Ends', coalesce(ai_when(nullif(p ->> 'endsAt', '')::timestamptz), ''), 'Places', coalesce(p ->> 'capacity', ''), 'People can answer', coalesce(aix_yes((p ->> 'rsvpOpen')::boolean), '')) end $$;
create or replace function public.aix_alumni_save_draft(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare k text := a ->> 'what'; f jsonb; x record; v_id uuid; v_was jsonb; v_old uuid;
begin
  perform ai_team_only();
  if a ? 'id' then
    x := aix_alumni_one(k, a ->> 'id');
    v_old := x.id;
    if x.public then raise exception 'It is on the public page already, so changing it is for alumni_publish: the person confirms it on the website.'; end if;
    f := aix_alumni_words(k, a, x.id);
    if f = '{}' then raise exception 'Say what to change.'; end if;
    if coalesce(a ->> 'version', '') = '' or a ->> 'version' <> ai_version(x.r) then raise exception 'To change a draft, send its version. It is now % and says: %', ai_version(x.r), left(ai_lean(aix_alumni_say(k, x.r))::text, 3000); end if;
    select jsonb_object_agg(y, x.r -> y) into v_was from jsonb_object_keys(f) y;
  else
    if not sgaa_can('sgaa.edit') then raise exception 'Only people who edit the Alumni page can do that.'; end if;
    if btrim(coalesce(a ->> 'title', '')) = '' then raise exception 'Give it a title.'; end if;
    f := aix_alumni_words(k, a, null);
  end if;
  v_id := aix_alumni_put(k, v_old, f, false);
  x := aix_alumni_one(k, v_id::text);
  return ai_lean(jsonb_build_object('done', 'Draft saved. Only people who edit the Alumni page see it.', 'id', v_id, 'version', ai_version(x.r), 'was', v_was, 'look_at_before_it_goes_public', nullif(to_jsonb(aix_public_flags(case k when 'need' then aix_ask_words(x.r) else aix_alumni_say(k, x.r) end)), '[]'), 'link', ai_url('sgaa/')));
end;
$$;
create or replace function public.aix_alumni_publish(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare k text := a ->> 'what'; w text := a ->> 'action'; x record; f jsonb;
begin
  perform ai_team_only();
  x := aix_alumni_one(k, a ->> 'id');
  if w = 'delete' then
    if k = 'need' then perform sgaa_delete_need(x.id); elsif k = 'update' then perform sgaa_delete_update(x.id); else perform sgaa_delete_event(x.id); end if;
  elsif w in ('cancel_event', 'bring_back_event') then perform sgaa_save_event(x.id, jsonb_build_object('cancelled', w = 'cancel_event'));
  elsif w = 'take_down' then perform aix_alumni_put(k, x.id, '{}', false);
  else
    f := aix_alumni_words(k, a, x.id);
    if w = 'publish' and k = 'need' and x.r ->> 'status' = 'met' then perform sgaa_save_need(x.id, f || '{"status": "met"}');   -- it stays ended
    else perform aix_alumni_put(k, x.id, f, true); end if;
  end if;
  return '{}';
end;
$$;
create or replace function public.aix_alumni_publish_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare k text := a ->> 'what'; w text := a ->> 'action'; x record; f jsonb; n jsonb; v_keys text[]; v_out jsonb;
begin
  perform ai_team_only();
  x := aix_alumni_one(k, a ->> 'id'); f := aix_alumni_words(k, a, x.id);
  if w not in ('publish', 'reopen') and f <> '{}' then v_keys := array(select y from jsonb_object_keys(a) y where y not in ('what', 'id', 'note', 'action')); perform aix_not_with(a, v_keys, w); end if;
  if w in ('cancel_event', 'bring_back_event') and k <> 'event' then raise exception 'Only events can be cancelled.'; end if;
  if w = 'cancel_event' and (x.r ->> 'cancelled')::boolean or w = 'bring_back_event' and not (x.r ->> 'cancelled')::boolean or w = 'take_down' and not x.public then raise exception 'It is already like that.'; end if;
  if w = 'reopen' and (k <> 'need' or x.r ->> 'status' <> 'met') then raise exception 'Only a need that has ended can be opened again.'; end if;
  n := x.r || f;
  if w = 'publish' and x.public and aix_alumni_say(k, n) = aix_alumni_say(k, x.r) then raise exception 'It is public already, and nothing would change.'; end if;
  if w in ('publish', 'reopen') and k = 'need' and (btrim(coalesce(n ->> 'summary', '')) = '') then raise exception 'Say in one sentence what is cool about it (summary).'; end if;
  v_out := jsonb_build_object('name', x.name, 'link', 'sgaa/', 'before', case when (x.r ->> 'cancelled')::boolean then 'Cancelled' when k = 'need' and x.r ->> 'status' = 'met' then 'Ended' when x.public then 'Public' else 'A draft' end, 'record', jsonb_build_object('table', case k when 'need' then 'sgaa_needs' when 'update' then 'sgaa_updates' else 'sgaa_events' end, 'id', x.id), 'print', x.r,
    'fields', a || jsonb_build_object('id', x.id) || case when nullif(f ->> 'contactId', '') is not null then jsonb_build_object('contact', f -> 'contactId') else '{}' end || case when nullif(f ->> 'needId', '') is not null then jsonb_build_object('about_need', f -> 'needId') else '{}' end);
  if w = 'reopen' then return v_out || jsonb_build_object('title', 'Open this need again on the public Alumni page?', 'yes', 'Open it again', 'after', 'Open. How it ended is taken off', 'rows', aix_words_rows(aix_alumni_say(k, n), aix_alumni_say(k, x.r)), 'warning', aix_public_warning(aix_ask_words(n))); end if;
  if w = 'publish' then return v_out || jsonb_build_object('title', case when x.public then 'Change this ' else 'Put this ' end || k || ' on the public Alumni page?', 'yes', case when x.public then 'Change it' else 'Make it public' end, 'after', case when k = 'need' and x.r ->> 'status' = 'met' then 'Ended' else 'Public' end, 'rows', aix_words_rows(aix_alumni_say(k, n), case when x.public then aix_alumni_say(k, x.r) end), 'warning', aix_public_warning(case k when 'need' then aix_ask_words(n) else aix_alumni_say(k, n) end)); end if;
  return v_out || jsonb_build_object('title', case w when 'delete' then 'Delete this ' when 'cancel_event' then 'Cancel this ' when 'bring_back_event' then 'Bring back this ' else 'Take this off the public page: ' end || k || '?', 'yes', case w when 'delete' then 'Delete it' when 'cancel_event' then 'Cancel the event' when 'bring_back_event' then 'Bring it back' else 'Take it off' end, 'after', case w when 'delete' then 'Gone' when 'cancel_event' then 'Cancelled' when 'bring_back_event' then 'On again' else 'A draft' end,
    'rows', case when k = 'event' then aix_rows('Answers', (select count(*)::text from sgaa_rsvps where event_id = x.id)) else '[]' end, 'warning', case when w = 'delete' and not (k = 'need' and x.public) then 'This can''t be undone.' when w = 'cancel_event' then 'The page says so. Nobody gets an email about it.' end, 'twice', w = 'delete');
end;
$$;
create or replace function public.aix_alumni_save_contact(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare f jsonb := aix_alumni_save_contact_shows(a) -> 'fields';
begin
  perform ai_team_only();
  if (a ->> 'remove')::boolean then perform sgaa_delete_contact((f ->> 'contact')::uuid); else perform sgaa_save_contact((f ->> 'contact')::uuid, f -> 'save'); end if;
  return '{}';
end;
$$;
create or replace function public.aix_alumni_save_contact_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare c sgaa_contacts; f jsonb; v_off boolean := coalesce((a ->> 'remove')::boolean, false); v_new jsonb; v_old jsonb;
begin
  perform ai_team_only();
  if not sgaa_can('sgaa.edit') then raise exception 'Only people who edit the Alumni page can do that.'; end if;
  if a ? 'contact' then select * into c from sgaa_contacts where id = aix_id(a ->> 'contact') or ai_plain_key(title) = ai_plain_key(a ->> 'contact') limit 1; if c.id is null then raise exception 'There is no contact called "%".', left(a ->> 'contact', 60); end if; end if;
  if v_off then perform aix_not_with(a, '{person,title,about,topics,active}', 'remove'); if c.id is null then raise exception 'Say which contact.'; end if; end if;
  if c.id is null and not (a ? 'person' and a ? 'title') then raise exception 'A new contact needs a person and a title.'; end if;
  f := jsonb_strip_nulls(jsonb_build_object('userId', case when a ? 'person' then ai_person(a ->> 'person') end, 'title', a -> 'title', 'blurb', a -> 'about', 'topics', a -> 'topics', 'active', a -> 'active'));
  if not v_off and f = '{}' then raise exception 'Say what to change.'; end if;
  v_old := jsonb_build_object('Person', coalesce(aix_name(c.user_id), ''), 'Title', coalesce(c.title, ''), 'About', coalesce(c.blurb, ''), 'Topics', coalesce(array_to_string(c.topics, ', '), ''), 'Shown', coalesce(aix_yes(c.active), ''));
  v_new := v_old || jsonb_strip_nulls(jsonb_build_object('Person', aix_name(aix_id(f ->> 'userId')), 'Title', f ->> 'title', 'About', f ->> 'blurb', 'Topics', case when a ? 'topics' then coalesce((select string_agg(x, ', ') from aix_texts(a -> 'topics') x), '') end, 'Shown', aix_yes((f ->> 'active')::boolean)));
  if not v_off and v_new = v_old then raise exception 'That is what it says already.'; end if;
  return jsonb_build_object('title', case when v_off then 'Remove this contact from the Alumni page?' when c.id is null then 'Add this contact to the Alumni page?' else 'Change this contact on the Alumni page?' end, 'yes', case when v_off then 'Remove it' when c.id is null then 'Add it' else 'Change it' end, 'name', coalesce(c.title, a ->> 'title'), 'link', 'sgaa/', 'rows', case when v_off then aix_words_rows(v_old, null) else aix_words_rows(v_new, case when c.id is not null then v_old end) end,
    'warning', case when not v_off then 'The title and the words are public. The name is only for the team and alumni, and their messages go to this person.' end, 'print', to_jsonb(c), 'fields', a || jsonb_strip_nulls(jsonb_build_object('contact', c.id, 'person', f -> 'userId')) || jsonb_build_object('save', f));
end;
$$;
create or replace function public.aix_alumni_save_page(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform sgaa_save_settings(aix_alumni_page_fields(a)); return '{}'; end; $$;
create or replace function public.aix_alumni_page_fields(a jsonb)
returns jsonb language plpgsql immutable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select coalesce(jsonb_object_agg(f.t, a -> f.k), '{}') from (values ('title', 'title'), ('intro', 'intro'), ('how_to_help', 'howToHelp'), ('giving_link', 'giveUrl'), ('giving_button', 'giveLabel')) f(k, t) where a ? f.k
  );
end;
$$;
create or replace function public.aix_alumni_save_page_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare f jsonb := aix_alumni_page_fields(a); s jsonb := coalesce(sgaa_hub() -> 'settings', '{}'); l constant jsonb := '{"title": "Title", "intro": "Intro", "howToHelp": "How to help", "giveUrl": "Giving link", "giveLabel": "Giving button"}'; r jsonb;
begin
  perform ai_team_only();
  if not sgaa_can('sgaa.edit') then raise exception 'Only people who edit the Alumni page can do that.'; end if;
  if coalesce(f ->> 'giveUrl', '') <> '' and f ->> 'giveUrl' !~ '^https://' then raise exception 'The giving link has to start with https://'; end if;
  select coalesce(jsonb_agg(x order by k, n), '[]') into r from jsonb_each_text(f) y(k, v), jsonb_array_elements(case when coalesce(s ->> k, '') is distinct from v then aix_change(l ->> k, s ->> k, v) else '[]' end) with ordinality z(x, n);
  if r = '[]' then raise exception 'Nothing would change.'; end if;
  return jsonb_build_object('title', 'Change the words on the Alumni page?', 'yes', 'Change them', 'name', 'Alumni page', 'link', 'sgaa/', 'rows', r, 'warning', aix_public_warning(f - 'giveUrl', case when f ? 'giveUrl' then 'The giving link is where people send money: check it letter by letter.' else '' end), 'twice', f ? 'giveUrl', 'print', (select jsonb_object_agg(k, s -> k) from jsonb_object_keys(f) k), 'fields', a);
end;
$$;
create or replace function public.aix_alumni_waiting(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select ai_list('waiting', coalesce(jsonb_agg(ai_lean(jsonb_build_object('id', q.user_id, 'name', q.full_name, 'email', q.email, 'graduated', q.grad_year, 'on_the_team', q.team_roles, 'note', q.note, 'since', os_day(q.requested_at))) || jsonb_build_object('email_confirmed', q.confirmed) order by q.requested_at), '[]'), a) from sgaa_alumni_queue() q
  );
end;
$$;
create or replace function public.aix_alumni_decide(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform sgaa_review_alum((aix_alumni_decide_shows(a) -> 'fields' ->> 'person')::uuid, a ->> 'answer' = 'accept', coalesce(a ->> 'text', '')); return '{}'; end; $$;
create or replace function public.aix_alumni_decide_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare q record; v_yes boolean := a ->> 'answer' = 'accept';
begin
  perform ai_team_only();
  select * into q from sgaa_alumni_queue() x where x.user_id = aix_id(a ->> 'person') or lower(x.email) = lower(btrim(a ->> 'person')) or ai_plain_key(x.full_name) = ai_plain_key(a ->> 'person') limit 1;
  if q.user_id is null then raise exception 'Nobody called "%" is waiting to join as an alum.', left(a ->> 'person', 60); end if;
  if v_yes and not q.confirmed then raise exception 'They haven''t confirmed their email address yet.'; end if;
  return jsonb_build_object('title', case when v_yes then 'Accept this person as an alum?' else 'Decline this person as an alum?' end, 'yes', case when v_yes then 'Accept' else 'Decline' end, 'name', q.full_name, 'link', 'sgaa/#/manage', 'before', 'Waiting', 'after', case when v_yes then 'Alum: opens the Alumni page and its directory' else 'Declined' end,
    'rows', aix_rows('Email', q.email, 'Graduated', q.grad_year::text, 'On the team', q.team_roles, 'Their note', q.note, 'Your words', a ->> 'text'), 'warning', case when not v_yes and coalesce(a ->> 'text', '') <> '' then 'They can read your words.' end, 'record', jsonb_build_object('table', 'profiles', 'id', q.user_id), 'fields', a || jsonb_build_object('person', q.user_id));
end;
$$;

-- ---- Admin -------------------------------------------------------------------------------------------------------------------------

/** A settings value as lines: {a: {b: 1}} is "a.b" and "1"; a list of plain values is one line. */
create or replace function public.aix_flat(p jsonb, p_at text default '')
returns table(k text, v text) language plpgsql immutable set search_path = public, pg_temp
as $$
declare n text; x jsonb; i int := 0;
begin
  if jsonb_typeof(p) = 'object' then for n, x in select * from jsonb_each(p) loop return query select * from aix_flat(x, concat_ws('.', nullif(p_at, ''), n)); end loop;
  elsif jsonb_typeof(p) = 'array' and exists (select 1 from jsonb_array_elements(p) e where jsonb_typeof(e) in ('object', 'array')) then
    for x in select * from jsonb_array_elements(p) loop i := i + 1; return query select * from aix_flat(x, p_at || '.' || i); end loop;
  else return query select p_at, case when jsonb_typeof(p) = 'array' then coalesce((select string_agg(coalesce(e, 'nothing'), ', ' order by o) from jsonb_array_elements_text(p) with ordinality y(e, o)), '') else coalesce(p #>> '{}', '') end; end if;
end;
$$;
create or replace function public.aix_admin_only(p_perm text, p_what text)
returns void language plpgsql stable set search_path = public, pg_temp
as $$ begin if not (is_member() and has_permission(p_perm)) then raise exception 'Only people who may % can do that.', p_what using errcode = 'OS403'; end if; end; $$;
create or replace function public.aix_settings_app(p_key text)
returns text language sql immutable set search_path = public, pg_temp
as $$ select case when p_key in ('workflow', 'workflow_open', 'form', 'lists', 'exports', 'layout') then 'orders' when p_key = 'ledger' then 'finances' when p_key in ('sponsors', 'inventory', 'gatorwire', 'sgaa') then p_key else '' end $$;
create or replace function public.aix_admin_settings(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb; s app_settings; w text[] := ai_words(a ->> 'q');
begin
  perform ai_team_only();
  if a ? 'group' then
    select * into s from app_settings where key = lower(btrim(a ->> 'group')) and aix_on(aix_settings_app(key));
    if s.key is null then raise exception 'There is no group of settings called "%" that this person can read. There are: %.', left(a ->> 'group', 40), (select string_agg(key, ', ' order by key) from app_settings where aix_on(aix_settings_app(key))); end if;
    select coalesce(jsonb_agg(jsonb_build_object('setting', f.k, 'value', ai_cut(coalesce((select aix_name(p.id) from profiles p where p.id = aix_id(f.v)), f.v), 600)) order by f.k), '[]') into v from aix_flat(s.value - 'logo') f where w = '{}' or ai_has(f.k || ' ' || f.v, w);
    return ai_list('settings', v, a) || jsonb_build_object('group', s.key, 'changed', ai_when(s.updated_at), 'link', ai_url('admin/#/admin'));
  end if;
  select coalesce(jsonb_agg(ai_lean(jsonb_build_object('group', key, 'changed', ai_when(updated_at), 'by', aix_name(updated_by))) order by key), '[]') into v from app_settings where aix_on(aix_settings_app(key));
  return jsonb_build_object('groups', v, 'workflow', 'Approval rules and budgets', 'form', 'The order form', 'onesolar', 'The home screen', 'notifications', 'Messages: which are sent, and their words', 'link', ai_url('admin/#/admin'));
end;
$$;
create or replace function public.aix_settings_now(p_key text)
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select case when p_key = 'permissions' then (select jsonb_object_agg(r.key, (select coalesce(jsonb_agg(p.permission order by p.permission), '[]') from role_permissions p where p.role = r.key)) from roles r) else (select value from app_settings where key = p_key) end $$;
/** Every value of a settings group with its place, also empty ones: so a comparison leaves nothing out. */
create or replace function public.aix_flat_all(p jsonb, p_at jsonb default '[]', p_k text default '')
returns table(at jsonb, k text, j jsonb) language plpgsql immutable set search_path = public, pg_temp
as $$
declare n text; x jsonb; i int := 0;
begin
  if jsonb_typeof(p) = 'object' and p <> '{}' then for n, x in select * from jsonb_each(p) loop return query select * from aix_flat_all(x, p_at || to_jsonb(n), concat_ws('.', nullif(p_k, ''), n)); end loop;
  elsif jsonb_typeof(p) = 'array' and exists (select 1 from jsonb_array_elements(p) e where jsonb_typeof(e) in ('object', 'array')) then
    for x in select * from jsonb_array_elements(p) loop i := i + 1; return query select * from aix_flat_all(x, p_at || to_jsonb(i), p_k || '.' || i); end loop;
  else return query select p_at, p_k, p; end if;
end;
$$;
/** A value in words, where words say all of it: else as it is kept ("", [], null, a list with commas in its lines). Nothing for one that isn't there. */
create or replace function public.aix_setting_words(p jsonb)
returns text language sql immutable set search_path = public, pg_temp
as $$ select case when p is null then null when jsonb_typeof(p) = 'array' and p <> '[]' and not exists (select 1 from jsonb_array_elements(p) x where jsonb_typeof(x) <> 'string' or x #>> '{}' like '%,%' or x #>> '{}' = '') then (select string_agg(x, ', ' order by n) from jsonb_array_elements_text(p) with ordinality y(x, n))
  when p in ('""', 'null', '[]', '{}') or jsonb_typeof(p) in ('array', 'object') then p::text else p #>> '{}' end $$;
/** All that differs between a version and now. Two that would read the same (5 and "5") are written as they are kept. */
create or replace function public.aix_settings_diff(p_key text, p_then jsonb)
returns table(k text, v_then text, v_now text) language sql stable set search_path = public, pg_temp
as $$
  select d.k, case when same then d.t::text else aix_setting_words(d.t) end, case when same then d.n::text else aix_setting_words(d.n) end
  from (select coalesce(t.k, n.k) as k, t.j as t, n.j as n, t.j is not null and n.j is not null and (jsonb_typeof(t.j) <> jsonb_typeof(n.j) or aix_setting_words(t.j) = aix_setting_words(n.j)) as same
    from aix_flat_all(p_then) t full join aix_flat_all(aix_settings_now(p_key)) n on n.at = t.at where t.j is distinct from n.j and coalesce(t.at, n.at) ->> 0 not in ('schemaVersion', 'season', 'seasonPrefix', 'seasonStarted')) d
$$;
create or replace function public.aix_admin_settings_history(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare h settings_history; v jsonb; v_now jsonb;
begin
  perform ai_team_only();
  if a ? 'id' then
    select * into h from settings_history where id = (a ->> 'id')::bigint and aix_on(aix_settings_app(key));
    if h.id is null then raise exception 'There is no version with that number.'; end if;
    return ai_list('different_from_now', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('setting', d.k, 'then', ai_cut(d.v_then, 400), 'now', ai_cut(d.v_now, 400))) order by d.k), '[]') from aix_settings_diff(h.key, h.value) d), a) || jsonb_build_object('group', h.key, 'saved', ai_when(h.changed_at), 'by', h.changed_by_name);
  end if;
  select coalesce(jsonb_agg(ai_lean(jsonb_build_object('id', x.id, 'group', x.key, 'saved', ai_when(x.changed_at), 'by', x.changed_by_name, 'note', x.note)) order by x.id desc), '[]') into v from (select * from settings_history where (not a ? 'group' or key = lower(btrim(a ->> 'group'))) and aix_on(aix_settings_app(key)) order by id desc limit 50) x;
  return ai_list('versions', v, a);
end;
$$;
create or replace function public.aix_admin_restore_settings(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform restore_settings_version((a ->> 'id')::bigint); return '{}'; end; $$;
create or replace function public.aix_admin_restore_settings_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare h settings_history; v jsonb; n int;
begin
  perform ai_team_only();
  select * into h from settings_history where id = (a ->> 'id')::bigint and aix_on(aix_settings_app(key));
  if h.id is null then raise exception 'There is no version with that number.'; end if;
  if h.key in ('workflow', 'form', 'layout', 'exports', 'appearance', 'permissions') then raise exception 'Going back to an earlier "%" is on the website only: one wrong save there can stop orders for everyone, or has to be looked at.', h.key; end if;
  select coalesce(jsonb_agg(x order by d.k, y.n), '[]'), count(distinct (d.k, d.v_now, d.v_then)) into v, n from aix_settings_diff(h.key, h.value) d, jsonb_array_elements(aix_change(d.k, d.v_now, d.v_then)) with ordinality y(x, n);
  if n = 0 then raise exception 'That version says the same as now.'; end if;
  if n > 40 then raise exception 'That would change % settings at once. Do it on the website, where each can be looked at.', n; end if;
  return jsonb_build_object('title', 'Go back to an earlier version of these settings?', 'yes', 'Go back to it', 'name', h.key || ', saved ' || ai_when(h.changed_at) || ' by ' || coalesce(nullif(h.changed_by_name, ''), 'somebody'), 'link', 'admin/#/admin', 'rows', v, 'warning', 'What was changed since then in this group is replaced, for the whole team.', 'print', ai_version(aix_settings_now(h.key)), 'fields', a);
end;
$$;

/** One group of settings with some keys changed, saved the way the page does: never over somebody's newer save. */
create or replace function public.aix_put_settings(p_key text, p_value jsonb)
returns void language plpgsql set search_path = public, pg_temp
as $$ begin perform update_settings_checked(p_key, p_value, (select updated_at from app_settings where key = p_key)); end; $$;

-- one line of a dropdown on the order form
create or replace function public.aix_form_list(p text, out key text, out label text, out at text[], out lines jsonb)
language plpgsql stable set search_path = public, pg_temp
as $$
declare f jsonb := (select value from app_settings where app_settings.key = 'form'); r record; v_all text[] := '{Priority}';
begin
  if ai_plain_key(p) in ('priority', 'priorities') then key := 'priorities'; label := 'Priority'; at := '{priorities}'; lines := f -> 'priorities'; return; end if;
  for r in select g, (n - 1)::text as i, x from unnest('{requestFields,itemFields}'::text[]) g, jsonb_array_elements(coalesce(f -> g, '[]')) with ordinality y(x, n) where jsonb_typeof(x -> 'options') = 'array' and coalesce(x ->> 'key', '') not in ('subsystem', 'priority') loop
    v_all := v_all || (r.x ->> 'label');
    if ai_plain_key(r.x ->> 'label') = ai_plain_key(p) or r.x ->> 'key' = p then key := r.x ->> 'key'; label := r.x ->> 'label'; at := array[r.g, r.i, 'options']; lines := r.x -> 'options'; return; end if;
  end loop;
  if ai_plain_key(p) in ('subsystem', 'subsystems') then raise exception 'Subsystems on the order form follow the team''s divisions and subsystems: people_save_place changes those.'; end if;
  raise exception 'The order form has no list called "%". There are: %.', left(p, 60), array_to_string(v_all, ', ');
end;
$$;
create or replace function public.aix_admin_list_line(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare l record; f jsonb := (select value from app_settings where key = 'form'); v jsonb := aix_admin_list_line_shows(a) -> 'print' -> 'then';
begin
  perform ai_team_only();
  l := aix_form_list(a ->> 'list'); f := jsonb_set(f, l.at, v);
  if l.key = 'priorities' and not v ? coalesce(f ->> 'defaultPriority', '') then f := f || jsonb_build_object('defaultPriority', v -> 0); end if;
  perform aix_put_settings('form', f);
  return '{}';
end;
$$;
create or replace function public.aix_admin_list_line_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare l record; w text := a ->> 'action'; x text := btrim(a ->> 'line'); y text := btrim(coalesce(a ->> 'new_name', '')); v jsonb; v_has boolean;
begin
  perform ai_team_only();
  perform aix_admin_only('settings.edit', 'change the order form''s settings');
  l := aix_form_list(a ->> 'list'); v_has := l.lines ? x;
  if w <> 'rename' then perform aix_not_with(a, '{new_name}', w); elsif y = '' then raise exception 'Give the new_name.'; end if;
  if x = '' or x ~ '[\r\n]' or y ~ '[\r\n]' then raise exception 'One line of text, please.'; end if;
  if w = 'add' and v_has or w = 'rename' and l.lines ? y then raise exception 'That is on the list already.'; end if;
  if w <> 'add' and not v_has then raise exception '"%" isn''t on that list. It has: %.', left(x, 60), (select string_agg(z, ', ') from jsonb_array_elements_text(l.lines) z); end if;
  if w = 'add' then v := l.lines || to_jsonb(x); else select coalesce(jsonb_agg(case when z = x then y else z end order by n), '[]') into v from jsonb_array_elements_text(l.lines) with ordinality q(z, n) where w = 'rename' or z <> x; end if;
  if v = '[]' then raise exception 'A list on the order form needs at least one line.'; end if;
  return jsonb_build_object('title', case w when 'add' then 'Add this to a list on the order form?' when 'rename' then 'Rename this on the order form?' else 'Take this off a list on the order form?' end, 'yes', case w when 'add' then 'Add it' when 'rename' then 'Rename it' else 'Take it off' end, 'name', l.label || ': ' || x, 'link', 'orders/#/settings/dropdowns', 'before', (select string_agg(z, ', ') from jsonb_array_elements_text(l.lines) z), 'after', (select string_agg(z, ', ') from jsonb_array_elements_text(v) z),
    'warning', case when w = 'rename' then 'Orders that have the old name keep it.' when w = 'remove' then 'Orders that have it keep it.' end || case when w <> 'add' and l.key = 'priorities' and (select value ->> 'defaultPriority' from app_settings where key = 'form') = x then ' It was the usual one: "' || (v ->> 0) || '" is from then on.' else '' end, 'print', jsonb_build_object('now', l.lines, 'then', v), 'fields', a || jsonb_build_object('list', l.key, 'line', x));
end;
$$;

-- a link on the home screen
/** The cards of the home screen as they come: APPS and SECTIONS in hub/apps.js, compared in tests/aiAdmin.test.mjs. */
create or replace function public.aix_home_apps()
returns table(n int, id text, name text, blurb text, icon text, section text) language sql immutable set search_path = public, pg_temp
as $$ select * from (values
  (1, 'orders', 'Orders', 'Request parts and follow them through approval, ordering and delivery.', '📦', 'apps'),
  (2, 'inventory', 'Inventory', 'What we have in the shop. Used one up? Tap −. Something arrived? One tap adds it.', '🧰', 'apps'),
  (3, 'sponsors', 'Sponsors', 'Sponsorships and donations from first contact to thank-you, for every car.', '🤝', 'apps'),
  (4, 'finances', 'Finances', 'Budgets, purchases and funding: what we have and what we spent.', '💵', 'apps'),
  (5, 'projects', 'Workbench', 'Plan and track the work: your tasks, boards, timelines with dependencies, milestones and documents, in a Space for each subsystem.', '📋', 'apps'),
  (6, 'vault', 'PLM Vault', 'Each subsystem''s projects: CAD, boards, parts lists and drawings, in folders its leads set up.', '🗄️', 'apps'),
  (7, 'events', 'Events', 'Town halls, testing days and other team events: RSVP, check in with a QR code, and see who came.', '📅', 'apps'),
  (8, 'evals', 'Solar Evals', 'Semester member reviews: CE rubrics and evaluations, filled out online.', '📝', 'apps'),
  (9, 'gatorwire', 'GatorWire', 'The wiring of the car: every wire, connector and splice, on the drawing. The team works on it together.', '🔌', 'tools'),
  (10, 'scope', 'CE Scope Map', 'Who owns what: Chief Engineer responsibilities and where their scopes overlap.', '🗺️', 'tools'),
  (11, 'admin', 'Admin', 'Settings for all of one.solar (people, roles, the season, logo, notifications) and for each app.', '⚙️', 'apps'),
  (12, 'website', 'Solar Gators website', 'Our official site: the team, the cars, our sponsors and how to join.', '🌐', 'links'),
  (13, 'sgaa', 'Alumni', 'For Solar Gators alumni: what the team needs, how to help, updates and events.', '🎓', 'apps')) x $$;
create or replace function public.aix_home_sections(s jsonb)
returns table(n bigint, id text, name text) language sql immutable set search_path = public, pg_temp
as $$ select n, x ->> 'id', x ->> 'name' from jsonb_array_elements(case when jsonb_typeof(s -> 'sections') = 'array' and s -> 'sections' <> '[]' then s -> 'sections' else '[{"id":"apps","name":"Team apps"},{"id":"tools","name":"Engineering tools"},{"id":"links","name":"Links"}]'::jsonb end) with ordinality y(x, n) $$;
/** Every card with what was changed about it, in the order of the page (cardsOf in hub/home.js). */
create or replace function public.aix_home_cards(s jsonb)
returns table(n bigint, id text, name text, blurb text, icon text, section text, added boolean) language sql immutable set search_path = public, pg_temp
as $$
  with a as (select x.n::bigint as n, x.id, x.name, x.blurb, x.icon, x.section, false as added from aix_home_apps() x
    union all select 100 + i, x ->> 'id', x ->> 'name', coalesce(x ->> 'blurb', ''), coalesce(x ->> 'icon', '🔗'), 'links', true from jsonb_array_elements(coalesce(s -> 'links', '[]')) with ordinality y(x, i))
  select row_number() over (order by coalesce(array_position(array(select jsonb_array_elements_text(coalesce(s -> 'order', '[]'))), a.id), 1000 + a.n)), a.id, coalesce(nullif(o.o ->> 'name', ''), a.name), coalesce(o.o ->> 'blurb', a.blurb), coalesce(nullif(o.o ->> 'icon', ''), a.icon), coalesce(nullif(o.o ->> 'section', ''), a.section), a.added
  from a cross join lateral (select coalesce(s -> 'cards' -> a.id, '{}') as o) o;
$$;
create or replace function public.aix_home_card_say(p_id text, s jsonb)
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select jsonb_build_object('Name', c.name, 'Words under it', c.blurb, 'Sign', c.icon, 'Section', coalesce((select x.name from aix_home_sections(s) x where x.id = c.section), c.section),
    'Who sees it', case s -> 'cards' -> c.id ->> 'show' when 'everyone' then 'Everyone, even signed out' when 'signedIn' then 'Anyone signed in' when 'hidden' then 'Nobody' when 'roles' then 'Only ' || coalesce((select string_agg(coalesce(r.label, k), ', ' order by r.sort, k) from jsonb_array_elements_text(s -> 'cards' -> c.id -> 'roles') k left join roles r on r.key = k), 'nobody') else 'As it comes: who may open it' end,
    'Place', coalesce('After ' || (select y.name from aix_home_cards(s) y where y.section = c.section and y.n < c.n order by y.n desc limit 1), 'First'))
  from aix_home_cards(s) c where c.id = p_id;
$$;
create or replace function public.aix_admin_home_card(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform aix_put_settings('onesolar', aix_admin_home_card_shows(a) -> 'print' -> 'then'); return '{}'; end; $$;
create or replace function public.aix_admin_home_card_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare s jsonb := coalesce((select value from app_settings where key = 'onesolar'), '{}'); c record; b record; o jsonb; v jsonb; v_ids text[]; v_after text; v_roles text[]; v_section text; f jsonb := '{}';
begin
  perform ai_team_only();
  perform aix_admin_only('site.customize', 'change the home screen');
  select * into c from aix_home_cards(s) x where x.id = lower(btrim(a ->> 'which')) or ai_plain_key(x.name) = ai_plain_key(a ->> 'which') order by x.id <> lower(btrim(a ->> 'which')) limit 1;
  if c.id is null then raise exception 'There is no card called "%". There are: %.', left(a ->> 'which', 60), (select string_agg(name, ', ' order by n) from aix_home_cards(s)); end if;
  f := jsonb_build_object('which', c.id); o := coalesce(s -> 'cards' -> c.id, '{}');
  if (a ->> 'as_it_came')::boolean then
    perform aix_not_with(a, '{name,words,sign,section,who_sees,positions,after}', 'as_it_came');
    if c.added then raise exception 'That is a link somebody added. admin_home_link changes or removes it.'; end if;
    if o = '{}' then raise exception 'It is as it came already.'; end if;
    o := '{}';
  else
    if not a ?| array['name', 'words', 'sign', 'section', 'who_sees', 'positions', 'after'] then raise exception 'Say what to change.'; end if;
    if c.added and a ?| array['name', 'words', 'sign'] then raise exception 'That is a link somebody added. admin_home_link changes its words.'; end if;
    if a ? 'name' and btrim(a ->> 'name') = '' then raise exception 'Give it a name.'; end if;
    if a ? 'positions' and coalesce(a ->> 'who_sees', '') <> 'positions' then raise exception '"positions" goes with who_sees "positions".'; end if;
    if a ->> 'who_sees' = 'positions' then
      v_roles := array(select distinct aix_role(x) from aix_texts(a -> 'positions') x); f := f || jsonb_build_object('positions', to_jsonb(v_roles));
      if v_roles = '{}' then raise exception 'Say which positions.'; end if;
    end if;
    select x.* into b from aix_home_apps() x where x.id = c.id;
    -- as the page keeps them: only what isn't as it came
    if a ? 'name' then o := o - 'name' || case when btrim(a ->> 'name') <> b.name then jsonb_build_object('name', btrim(a ->> 'name')) else '{}' end; end if;
    if a ? 'words' then o := o - 'blurb' || case when btrim(a ->> 'words') <> b.blurb then jsonb_build_object('blurb', btrim(a ->> 'words')) else '{}' end; end if;
    if nullif(btrim(a ->> 'sign'), '') is not null then o := o - 'icon' || case when btrim(a ->> 'sign') <> b.icon then jsonb_build_object('icon', btrim(a ->> 'sign')) else '{}' end; elsif a ? 'sign' then raise exception 'Give it a sign, like an emoji.'; end if;
    if a ? 'who_sees' then o := o - '{show,roles}'::text[] || case a ->> 'who_sees' when 'as_it_comes' then '{}' when 'positions' then jsonb_build_object('show', 'roles', 'roles', to_jsonb(v_roles)) else jsonb_build_object('show', case a ->> 'who_sees' when 'signed_in' then 'signedIn' when 'nobody' then 'hidden' else 'everyone' end) end; end if;
    if a ? 'section' then
      select x.id into v_section from aix_home_sections(s) x where x.id = a ->> 'section' or ai_plain_key(x.name) = ai_plain_key(a ->> 'section') limit 1;
      if v_section is null then raise exception 'There is no section called "%". There are: %.', left(a ->> 'section', 60), (select string_agg(name, ', ' order by n) from aix_home_sections(s)); end if;
      f := f || jsonb_build_object('section', v_section);
      o := o - 'section' || case when v_section <> coalesce(b.section, 'links') then jsonb_build_object('section', v_section) else '{}' end;
    end if;
  end if;
  v := s || jsonb_build_object('cards', coalesce(s -> 'cards', '{}') - c.id || case when o <> '{}' then jsonb_build_object(c.id, o) else '{}' end);
  if a ? 'after' then
    v_section := (select x.section from aix_home_cards(v) x where x.id = c.id);
    if btrim(a ->> 'after') <> '' then
      select x.id into v_after from aix_home_cards(v) x where x.section = v_section and x.id <> c.id and (x.id = a ->> 'after' or ai_plain_key(x.name) = ai_plain_key(a ->> 'after')) limit 1;
      if v_after is null then raise exception '"%" isn''t another card in the same section.', left(a ->> 'after', 60); end if;
      f := f || jsonb_build_object('after', v_after);
    end if;
    v_ids := array(select x.id from aix_home_cards(v) x where x.id <> c.id order by x.n);
    v_ids := case when v_after is null then coalesce(v_ids[:coalesce((select min(i) from generate_subscripts(v_ids, 1) i join aix_home_cards(v) x on x.id = v_ids[i] where x.section = v_section), 1) - 1], '{}') || c.id || v_ids[coalesce((select min(i) from generate_subscripts(v_ids, 1) i join aix_home_cards(v) x on x.id = v_ids[i] where x.section = v_section), 1):]
      else v_ids[:array_position(v_ids, v_after)] || c.id || v_ids[array_position(v_ids, v_after) + 1:] end;
    v := v || jsonb_build_object('order', to_jsonb(v_ids));
  end if;
  if aix_home_card_say(c.id, v) = aix_home_card_say(c.id, s) then raise exception 'It is like that already.'; end if;
  return jsonb_build_object('title', 'Change this card on the home screen?', 'yes', 'Change it', 'name', c.name, 'rows', (select coalesce(jsonb_agg(jsonb_build_array(k, coalesce(w.x, ''), z.x) order by array_position('{Name,Words under it,Sign,Section,Who sees it,Place}', k)), '[]') from jsonb_each_text(aix_home_card_say(c.id, v)) z(k, x) join jsonb_each_text(aix_home_card_say(c.id, s)) w(k, x) using (k) where w.x is distinct from z.x),
    'warning', 'For everyone on the team. It only tidies the home screen: who can open an app stays as it is.', 'print', jsonb_build_object('now', s, 'then', v), 'fields', a || f);
end;
$$;

create or replace function public.aix_admin_home_link(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform aix_put_settings('onesolar', aix_admin_home_link_shows(a) -> 'print' -> 'then'); return '{}'; end; $$;
create or replace function public.aix_admin_home_link_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare s jsonb := coalesce((select value from app_settings where key = 'onesolar'), '{}'); w text := a ->> 'action'; o jsonb; n jsonb; v jsonb; v_id text;
begin
  perform ai_team_only();
  perform aix_admin_only('site.customize', 'change the home screen');
  if w = 'add' then
    if not (a ? 'name' and a ? 'address') then raise exception 'A link needs a name and an address.'; end if;
    v_id := 'link-' || left(md5(lower(a ->> 'name') || (a ->> 'address')), 8);
    if exists (select 1 from jsonb_array_elements(coalesce(s -> 'links', '[]')) x where x ->> 'id' = v_id or ai_plain_key(x ->> 'name') = ai_plain_key(a ->> 'name')) then raise exception 'There is a link with that name already.'; end if;
  else
    select x into o from jsonb_array_elements(coalesce(s -> 'links', '[]')) x where x ->> 'id' = a ->> 'which' or ai_plain_key(x ->> 'name') = ai_plain_key(a ->> 'which') limit 1;
    if o is null then raise exception 'There is no added link called "%". There are: %. admin_home_card changes the cards of the apps.', left(a ->> 'which', 60), coalesce((select string_agg(x ->> 'name', ', ') from jsonb_array_elements(coalesce(s -> 'links', '[]')) x), 'none'); end if;
    v_id := o ->> 'id';
  end if;
  if w = 'add' then perform aix_not_with(a, '{which}', w); end if;
  if w = 'remove' then perform aix_not_with(a, '{name,address,words,sign,for_everyone}', w); v := s || jsonb_build_object('links', (select coalesce(jsonb_agg(x order by i), '[]') from jsonb_array_elements(s -> 'links') with ordinality y(x, i) where x ->> 'id' <> v_id), 'cards', coalesce(s -> 'cards', '{}') - v_id, 'order', coalesce(s -> 'order', '[]') - v_id);
  else
    n := coalesce(o, jsonb_build_object('id', v_id, 'icon', '🔗', 'blurb', '')) || jsonb_strip_nulls(jsonb_build_object('name', nullif(btrim(a ->> 'name'), ''), 'href', btrim(a ->> 'address'), 'blurb', btrim(a ->> 'words'), 'icon', nullif(btrim(a ->> 'sign'), '')));
    if n ->> 'href' !~* '^https://[^\s"''<>\\]+$' and n ->> 'href' !~ '^[a-z0-9][a-z0-9/_-]*/$' then raise exception 'The address must start with https://, or be a folder of this site such as inventory/.'; end if;
    v := s || jsonb_build_object('links', case when o is null then coalesce(s -> 'links', '[]') || jsonb_build_array(n) else (select jsonb_agg(case when x ->> 'id' = v_id then n else x end order by i) from jsonb_array_elements(s -> 'links') with ordinality y(x, i)) end);
    if o is null or a ? 'for_everyone' then v := jsonb_set(v || jsonb_build_object('cards', coalesce(v -> 'cards', '{}')), array['cards', v_id], coalesce(v -> 'cards' -> v_id, '{"roles": [], "section": "links"}') || jsonb_build_object('show', case when (a ->> 'for_everyone')::boolean then 'everyone' else 'signedIn' end)); end if;
    if o is null and jsonb_typeof(s -> 'order') = 'array' and s -> 'order' <> '[]' then v := v || jsonb_build_object('order', (s -> 'order') || to_jsonb(v_id)); end if;
  end if;
  if v = s then raise exception 'It is like that already.'; end if;
  return jsonb_build_object('title', case w when 'add' then 'Put this link on the home screen?' when 'remove' then 'Take this link off the home screen?' else 'Change this link on the home screen?' end, 'yes', case w when 'add' then 'Add the link' when 'remove' then 'Take it off' else 'Change it' end, 'name', coalesce(o ->> 'name', n ->> 'name'),
    'rows', case w when 'remove' then aix_rows('Address', o ->> 'href') else aix_words_rows(aix_home_link_say(n, v), case when o is not null then aix_home_link_say(o, s) end) end, 'warning', case when w <> 'remove' then 'People press it trusting the team: check the address.' end, 'print', jsonb_build_object('now', s, 'then', v), 'fields', a || case when o is not null then jsonb_build_object('which', v_id) else '{}' end);
end;
$$;
create or replace function public.aix_home_link_say(l jsonb, s jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select jsonb_build_object('Name', coalesce(l ->> 'name', ''), 'Address', coalesce(l ->> 'href', ''), 'Words under it', coalesce(l ->> 'blurb', ''), 'Sign', coalesce(l ->> 'icon', ''), 'Who sees it', case s -> 'cards' -> (l ->> 'id') ->> 'show' when 'everyone' then 'Everyone, signed in or not' when 'roles' then 'Some positions' when 'hidden' then 'Nobody' when 'signedIn' then 'People who are signed in' else 'As usual for links' end) $$;

-- messages
/** The words in { } a message may use: PLACEHOLDERS in orders/js/workflow.js (compared in tests/aiAdmin.test.mjs). */
create or replace function public.aix_message_words()
returns text[] language sql immutable set search_path = public, pg_temp
as $$ select '{request_number,title,requester,first_name,total,vendor,approver,comment,ticket,where,received_by,status,changes,step,rule,link,sponsor,stage,what,actor,details,member,semester,from_name,from_kind,need}'::text[] $$;
create or replace function public.aix_admin_message(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform aix_put_settings('notifications', aix_admin_message_shows(a) -> 'print' -> 'then'); return '{}'; end; $$;
create or replace function public.aix_admin_message_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare s jsonb := (select value from app_settings where key = 'notifications'); k text; t jsonb; e jsonb; v jsonb; x text;
begin
  perform ai_team_only();
  perform aix_admin_only('site.admin', 'change the team''s messages');
  select y into k from (select jsonb_object_keys(s -> 'events') union select jsonb_object_keys(s -> 'templates')) z(y) where y = lower(replace(btrim(a ->> 'message'), ' ', '_'));
  if k is null then raise exception 'There is no message called "%". There are: %.', left(a ->> 'message', 60), (select string_agg(y, ', ' order by y) from jsonb_object_keys(s -> 'events') y); end if;
  t := coalesce(s -> 'templates' -> k, '{}'); e := coalesce(s -> 'events' -> k, '{}');
  for x in select m[1] from regexp_matches(concat_ws(' ', a ->> 'subject', a ->> 'body'), '\{([^{}]*)\}', 'g') m loop
    if not x = any(aix_message_words()) then raise exception '{%} isn''t a word a message can fill in. There are: %.', left(x, 40), (select string_agg('{' || y || '}', ', ') from unnest(aix_message_words()) y); end if;
  end loop;
  if a ? 'subject' and btrim(a ->> 'subject') = '' or a ? 'body' and btrim(a ->> 'body') = '' then raise exception 'A message needs a subject and a text.'; end if;
  v := s || jsonb_build_object('templates', coalesce(s -> 'templates', '{}') || case when a ?| array['subject', 'body'] then jsonb_build_object(k, t || jsonb_strip_nulls(jsonb_build_object('subject', a -> 'subject', 'body', a -> 'body'))) else '{}' end,
    'events', coalesce(s -> 'events', '{}') || case when a ?| array['by_email', 'to_teams'] then jsonb_build_object(k, e || jsonb_strip_nulls(jsonb_build_object('email', a -> 'by_email', 'teams', a -> 'to_teams'))) else '{}' end);
  if v = s then raise exception 'It is like that already.'; end if;
  return jsonb_build_object('title', 'Change this message of the team''s?', 'yes', 'Change it', 'name', replace(k, '_', ' '), 'link', 'admin/#/admin/notifications', 'rows', case when a ? 'subject' then aix_change('Subject', t ->> 'subject', a ->> 'subject') else '[]' end || case when a ? 'body' then aix_change('Text', t ->> 'body', a ->> 'body') else '[]' end
    || case when a ? 'by_email' then aix_change('Sent by email', aix_yes((e ->> 'email')::boolean), aix_yes((a ->> 'by_email')::boolean)) else '[]' end || case when a ? 'to_teams' then aix_change('Posted in Teams', aix_yes((e ->> 'teams')::boolean), aix_yes((a ->> 'to_teams')::boolean)) else '[]' end,
    'warning', 'Everyone who gets this message gets it like this from then on.' || case when a -> 'by_email' = 'false' or a -> 'to_teams' = 'false' then ' People may count on the one you switch off.' else '' end, 'print', jsonb_build_object('now', s, 'then', v), 'fields', a || jsonb_build_object('message', k));
end;
$$;
/** Messages this may talk about: kinds known to have nothing to do with evaluations, and without a word about one, since its person may be the reader. A new kind stays out until it is added here. */
create or replace function public.aix_outbox_ok(m notification_outbox)
returns boolean language sql stable set search_path = public, pg_temp
as $$ select m.event = any('{test,submitted,approved,rejected,cancelled,changes_requested,ready_to_order,ordered,received,request_update,items_changed,sponsor_update,project_update,event_invite,event_schedule,event_reminder,event_ask,sgaa_message,sgaa_answer,sgaa_confirm,sgaa_became}'::text[]) and m.payload::text !~* '\meval(s|\M|uat)' and aix_on(case when m.request_id is not null then 'orders' when m.event ~ '^sponsor' then 'sponsors' when m.event ~ '^event' then 'events' when m.event ~ '^project' then 'projects' when m.event ~ '^sgaa' then 'sgaa' else '' end) $$;
create or replace function public.aix_admin_sent(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb; w text := coalesce(a ->> 'show', 'problems');
begin
  perform ai_team_only();
  perform aix_admin_only('site.admin', 'read the list of messages');
  select coalesce(jsonb_agg(ai_lean(jsonb_build_object('id', m.id, 'kind', replace(m.event, '_', ' '), 'to', coalesce(aix_name(m.recipient_id), m.email), 'by', m.channel, 'state', m.status, 'about', coalesce(m.payload ->> 'title', m.payload ->> 'what', (select request_number from requests where id = m.request_id)), 'made', ai_when(m.created_at), 'sent', ai_when(m.sent_at), 'tries', nullif(m.attempts, 0), 'problem', ai_cut(m.error, 300), 'may_have_arrived', case when m.maybe_arrived then true end, 'of', m.n)) order by m.id desc), '[]') into v
  from (select o.*, count(*) over () as n from notification_outbox o where aix_outbox_ok(o) and case w when 'problems' then o.status = 'failed' or o.status = 'pending' and o.attempts > 0 when 'waiting' then o.status = 'pending' else true end order by o.id desc limit 50) m;
  return ai_list('messages', v, a) || jsonb_build_object('switched_on', coalesce((select value -> 'enabled' from app_settings where key = 'notifications'), 'false'), 'note', 'Messages that could be about evaluations are never listed here, and aren''t counted.', 'link', ai_url('admin/#/admin/notifications'));
end;
$$;
create or replace function public.aix_admin_send_again(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ declare x text; begin perform ai_team_only(); for x in select * from aix_texts(a -> 'ids') loop perform retry_notification(x::bigint); end loop; return '{}'; end; $$;
create or replace function public.aix_admin_send_again_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb; x text; m notification_outbox; v_items jsonb := '[]'; v_seen jsonb := '[]';
begin
  perform ai_team_only();
  perform aix_admin_only('site.admin', 'send messages again');
  if not exists (select 1 from aix_texts(a -> 'ids')) then raise exception 'Say which: their ids, from admin_sent.'; end if;
  for x in select * from aix_texts(a -> 'ids') loop
    if x !~ '^\d{1,18}$' then raise exception '"%" isn''t the id of a message.', left(x, 30); end if;
    select * into m from notification_outbox o where o.id = x::bigint and aix_outbox_ok(o);
    if m.id is null then raise exception 'There is no message % here.', x; end if;
    if m.status <> 'failed' then raise exception 'Message % didn''t fail: it is %.', x, m.status; end if;
    v_items := v_items || to_jsonb(replace(m.event, '_', ' ') || ' to ' || coalesce(aix_name(m.recipient_id), m.email) || ', of ' || ai_when(m.created_at)); v_seen := v_seen || to_jsonb(m.status || m.attempts || coalesce(m.failed_at::text, ''));
  end loop;
  return jsonb_build_object('title', 'Send these messages again?', 'yes', 'Send again', 'name', jsonb_array_length(v_items) || case jsonb_array_length(v_items) when 1 then ' message' else ' messages' end, 'link', 'admin/#/admin/notifications', 'items', v_items, 'print', v_seen, 'fields', a);
end;
$$;
create or replace function public.aix_admin_test_message(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin
  perform ai_team_only();
  if (select count(*) from notification_outbox where event = 'test' and recipient_id = auth.uid() and created_at > now() - interval '1 day') >= 3 then raise exception 'Three test messages went to this person since yesterday already. admin_sent with show all says what became of them.'; end if;
  perform queue_test_notification('email'); return jsonb_build_object('done', 'A test email to this person''s own address is waiting to go out. admin_sent with show all says if it went.'); end; $$;

-- problems
create or replace function public.aix_admin_problems(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare v jsonb; w text := coalesce(a ->> 'show', 'new');
begin
  perform ai_team_only();
  perform aix_admin_only('site.admin', 'read the problem reports');
  select coalesce(jsonb_agg(ai_lean(jsonb_build_object('id', c.id, 'kind', case c.kind when 'report' then 'written by a person' else 'error' end, 'what', case when a ? 'id' then coalesce(nullif(c.detail, ''), c.message) else ai_cut(c.message, 200) end, 'message', case when a ? 'id' then c.message end, 'page', case when c.path ~* 'evals' then 'Solar Evals' else c.path end, 'app', c.app, 'who', aix_name(c.user_id), 'times', c.count, 'last', ai_when(c.last_at), 'version', c.version, 'state', case c.status when 'resolved' then 'solved' else 'new' end, 'of', c.n)) order by c.kind = 'report' desc, c.last_at desc), '[]') into v
  from (select e.*, count(*) over () as n from client_errors e where case when a ? 'id' then e.id = (a ->> 'id')::bigint else (w = 'all' or e.status = case w when 'solved' then 'resolved' else 'new' end) and (coalesce((a ->> 'reports_only')::boolean, false) = false or e.kind = 'report') end order by e.kind = 'report' desc, e.last_at desc limit 50) c;
  return ai_list('problems', v, a) || jsonb_build_object('link', ai_url('admin/#/admin/diagnostics'), 'last_database_updates', (select jsonb_agg(ai_lean(jsonb_build_object('number', m.version, 'name', m.name, 'state', m.status, 'at', ai_when(m.applied_at))) order by m.version desc) from (select * from schema_migrations order by version desc limit 5) m));
end;
$$;
create or replace function public.aix_admin_solve_problem(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare c client_errors; v_on boolean := coalesce((a ->> 'solved')::boolean, true);
begin
  perform ai_team_only();
  perform aix_admin_only('site.admin', 'mark problems as solved');
  select * into c from client_errors where id = (a ->> 'id')::bigint;
  if c.id is null then raise exception 'There is no problem with that number.'; end if;
  perform set_client_error_status(c.id, case when v_on then 'resolved' else 'new' end);
  return jsonb_build_object('done', case when v_on then 'Marked as solved.' else 'Open again.' end, 'what', ai_cut(c.message, 200), 'was', case c.status when 'resolved' then 'solved' else 'new' end);
end;
$$;
create or replace function public.aix_report_problem(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare t text := btrim(a ->> 'text');
begin
  perform ai_team_only();
  if t = '' then raise exception 'Say what went wrong.'; end if;
  perform log_client_error(jsonb_build_object('kind', 'report', 'app', 'ai', 'message', left(t, 200), 'detail', t, 'path', coalesce(a ->> 'page', '')));
  return jsonb_build_object('done', 'The report was sent to the people who look after one.solar, with this person''s name.');
end;
$$;

-- positions
create or replace function public.aix_permission(p text)
returns text language plpgsql stable set search_path = public, pg_temp
as $$
declare v text := (select key from permissions where key = p or ai_plain_key(label) = ai_plain_key(p) limit 1);
begin if v is null then raise exception 'There is no permission called "%". people_who_may finds them by words.', left(p, 80); end if; return v; end;
$$;
create or replace function public.aix_admin_position(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare w text := a ->> 'action'; f jsonb := aix_admin_position_shows(a) -> 'fields'; k text := f ->> 'position';
begin
  perform ai_team_only();
  case w when 'add' then perform create_role(a ->> 'new_name'); when 'rename' then perform rename_role(k, a ->> 'new_name'); when 'delete' then perform delete_role(k);
    else perform set_permission_matrix(jsonb_build_object(k, (select coalesce(jsonb_agg(p), '[]') from (select permission as p from role_permissions where role = k and permission <> f ->> 'permission' union select f ->> 'permission' where w = 'allow') x))); end case;
  return '{}';
end;
$$;
create or replace function public.aix_admin_position_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare w text := a ->> 'action'; k text; l text; p text; v_has boolean; v_who jsonb;
begin
  perform ai_team_only();
  perform aix_admin_only('roles.edit', 'edit roles and permissions');
  if w = 'add' then perform aix_not_with(a, '{position,permission}', w); elsif w in ('rename', 'delete') then perform aix_not_with(a, '{permission}', w); end if;
  if w not in ('add', 'rename') then perform aix_not_with(a, '{new_name}', w); elsif btrim(coalesce(a ->> 'new_name', '')) = '' then raise exception 'Give the new_name.'; end if;
  if w = 'add' then return jsonb_build_object('title', 'Add this role?', 'yes', 'Add it', 'name', a ->> 'new_name', 'link', 'admin/#/admin/roles', 'before', 'Not there', 'after', 'A role that may do nothing extra yet', 'fields', a); end if;
  if not a ? 'position' then raise exception 'Say which role.'; end if;
  k := aix_role(a ->> 'position'); select label into l from roles where key = k;
  select coalesce(jsonb_agg(aix_name(user_id) order by aix_name(user_id)), '[]') into v_who from profile_roles where role = k;
  if w in ('allow', 'disallow') then
    if not a ? 'permission' then raise exception 'Say which permission.'; end if;
    p := aix_permission(a ->> 'permission'); v_has := exists (select 1 from role_permissions where role = k and permission = p);
    if v_has = (w = 'allow') then raise exception 'It is like that already.'; end if;
    return jsonb_build_object('title', case w when 'allow' then 'Let everyone in this role do this?' else 'Take this permission from this role?' end, 'yes', case w when 'allow' then 'Allow it' else 'Take it away' end, 'name', l || ': ' || (select label from permissions where key = p), 'link', 'admin/#/admin/roles', 'before', aix_yes(v_has), 'after', aix_yes(not v_has), 'rows', aix_rows('What it lets them do', (select description from permissions where key = p), 'People in this role now', jsonb_array_length(v_who)::text), 'items', v_who,
      'warning', 'This is for everyone who has or gets this role.', 'twice', true, 'print', (select jsonb_agg(permission order by permission) from role_permissions where role = k), 'fields', a || jsonb_build_object('position', k, 'permission', p));
  end if;
  return jsonb_build_object('title', case w when 'rename' then 'Rename this role?' else 'Delete this role?' end, 'yes', case w when 'rename' then 'Rename it' else 'Delete it' end, 'name', l, 'link', 'admin/#/admin/roles', 'before', l, 'after', case w when 'rename' then a ->> 'new_name' else 'Gone' end, 'items', case when w = 'delete' then v_who else '[]' end,
    'warning', case when w = 'delete' then 'Everyone listed loses it and what it lets them do. This can''t be undone.' end, 'twice', w = 'delete', 'print', v_who, 'fields', a || jsonb_build_object('position', k));
end;
$$;

-- SharePoint folders
create or replace function public.aix_admin_sharepoint(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  perform aix_admin_only('site.admin', 'see where SharePoint folders go');
  return ai_list('folders', (select coalesce(jsonb_agg(ai_lean(jsonb_build_object('folder', c.folder, 'library', c.library, 'goes_to', coalesce((select name from org_subsystems where id = c.subsystem_id), (select name || ' (whole division)' from org_divisions where id = c.division_id)), 'hidden', case when c.hidden then true end, 'only_a_guess', case when c.guessed and c.division_id is not null then true end, 'set_by', c.updated_by_name)) order by c.folder), '[]') from sharepoint_channels c), a);
end;
$$;
create or replace function public.aix_admin_set_sharepoint(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ declare s jsonb := aix_admin_set_sharepoint_shows(a) -> 'print' -> 'then'; begin perform ai_team_only(); perform sharepoint_channel_set(s ->> 'library', s ->> 'folder', (s ->> 'division')::uuid, (s ->> 'subsystem')::uuid, (s ->> 'hidden')::boolean); return '{}'; end; $$;
create or replace function public.aix_admin_set_sharepoint_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare c sharepoint_channels; o jsonb; v_div uuid; v_sub uuid; v_hide boolean; v_n int; v_was text; v_is text;
begin
  perform ai_team_only();
  perform aix_admin_only('site.admin', 'change where SharePoint folders go');
  select count(*) into v_n from sharepoint_channels where lower(folder) = lower(btrim(a ->> 'folder')) and (not a ? 'library' or library = a ->> 'library');
  if v_n <> 1 then raise exception '%', case when v_n = 0 then 'There is no such folder. admin_sharepoint lists them.' else 'Several libraries have that folder. Say which library.' end; end if;
  select * into c from sharepoint_channels where lower(folder) = lower(btrim(a ->> 'folder')) and (not a ? 'library' or library = a ->> 'library');
  if not a ?| array['goes_to', 'hidden'] then raise exception 'Say where it goes, or hidden.'; end if;
  v_div := c.division_id; v_sub := c.subsystem_id; v_hide := coalesce((a ->> 'hidden')::boolean, c.hidden);
  if a ? 'goes_to' then
    v_div := null; v_sub := null;
    if a ? 'ids' then v_div := aix_id(a -> 'ids' ->> 0); v_sub := aix_id(a -> 'ids' ->> 1);
    elsif a ->> 'goes_to' <> 'nowhere' then o := ai_org(a ->> 'goes_to'); if o ? 'division' then v_div := (o ->> 'division')::uuid; else v_sub := (o -> 'subs' ->> 0)::uuid; select division_id into v_div from org_subsystems where id = v_sub; end if; end if;
  end if;
  v_was := coalesce((select name from org_subsystems where id = c.subsystem_id), (select name || ' (whole division)' from org_divisions where id = c.division_id), 'Nowhere'); v_is := coalesce((select name from org_subsystems where id = v_sub), (select name || ' (whole division)' from org_divisions where id = v_div), 'Nowhere');
  if v_was = v_is and v_hide = c.hidden and not c.guessed then raise exception 'It is like that already.'; end if;
  return jsonb_build_object('title', 'Change where this SharePoint folder goes?', 'yes', 'Change it', 'name', c.library || ': ' || c.folder, 'link', 'admin/#/admin/sharepoint', 'before', v_was || case when c.hidden then ', hidden' else '' end || case when c.guessed then ' (a guess)' else '' end, 'after', v_is || case when v_hide then ', hidden' else '' end, 'warning', 'Whoever can open that Space sees the names of the files in this folder.',
    'print', jsonb_build_object('now', to_jsonb(c), 'then', jsonb_build_object('library', c.library, 'folder', c.folder, 'division', v_div, 'subsystem', v_sub, 'hidden', v_hide)), 'fields', a || jsonb_build_object('library', c.library, 'folder', c.folder) || case when a ? 'goes_to' then jsonb_build_object('ids', jsonb_build_array(v_div, v_sub)) else '{}' end);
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
 {"name":"events_save_setup","app":"events","kind":"do","title":"Save a category, list or question set","description":"Add, rename or archive one, or change what is in it.","words":"settings people group color","props":{"kind":{"type":"string","enum":["category","people_list","question_set"]},"name":{"type":"string","maxLength":80},"new_name":{"type":"string","maxLength":80},"color":{"type":"string","enum":["gray","blue","teal","pink","purple","navy"]},"people":{"type":"array","maxItems":200,"description":"All its names"},"questions":{"type":"array","maxItems":20,"description":"Asked at sign-in","items":{"props":{"question":{"type":"string","maxLength":200},"answer":{"type":"string","enum":["text","yes_no","choice","number"]},"needed":{"type":"boolean"},"choices":{"type":"array"}},"required":["question"]}},"archive":{"type":"boolean"}},"required":["kind","name"],"permissions":["events.create","site.admin"]},
 {"name":"people_open","app":"people","kind":"read","title":"Open a person's page","description":"What someone is doing: roles, subsystems, open work, requests, coming shifts, parts used and, as far as this person may see it, attendance.","words":"profile member who is what is working on","props":{"person":{"type":"string","maxLength":200,"description":"Full name or email, or me"}},"required":["person"]},
 {"name":"people_who_may","app":"people","kind":"read","title":"Who may do what","description":"Who can do something, like approve orders: the permission, the positions that have it and the people. Or everything one position may do.","words":"permissions roles rights allowed can approve","props":{"q":{"type":"string","maxLength":100,"description":"Like approve, or budget"},"position":{"type":"string","maxLength":60,"description":"Like Treasurer"},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"people_role_notes","app":"people","kind":"read","title":"Notes for whoever has a role next","description":"Notes that people with a role left for the next one: unfinished things, what happens every year, contacts, what to do differently.","words":"handover successor transition","props":{"role":{"type":"string","maxLength":100,"description":"Like Treasurer, or Battery lead. Leave out for the list"}}},
 {"name":"people_save_role_notes","app":"people","kind":"do","title":"Write notes for a role","description":"Save this person's own notes for whoever has their role next. Give the whole text of a box; boxes you leave out stay.","words":"handover successor transition","props":{"role":{"type":"string","maxLength":100,"description":"Like Treasurer, or Battery lead"},"unfinished":{"type":"string","maxLength":10000},"every_year":{"type":"string","maxLength":10000},"contacts":{"type":"string","maxLength":10000},"do_differently":{"type":"string","maxLength":10000},"version":{"type":"string","description":"From the look-up. Needed for a change"}},"required":["role"]},
 {"name":"people_my_subsystems","app":"people","kind":"do","title":"Change their own subsystems","description":"Put this person in a subsystem or division, take them out, or change their main one. The leads of a new one are told.","words":"join leave team division","props":{"join":{"type":"array","description":"Subsystem or division names"},"leave":{"type":"array","description":"The same"},"main":{"type":"string","description":"Their main one"}}},
 {"name":"people_set_subsystems","app":"people","kind":"prepare","title":"Change someone's subsystems","description":"Put someone else in subsystems or take them out. Being in one gives access to its Space.","words":"join leave team division move","props":{"person":{"type":"string","maxLength":200,"description":"Full name or email"},"join":{"type":"array","description":"Subsystem or division names"},"leave":{"type":"array","description":"The same"},"main":{"type":"string","description":"Their main one"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["person"],"permissions":["users.manage","people.subsystems"],"instead":"Someone in people_find with \"Manage people\" can do it."},
 {"name":"people_waiting","app":"people","kind":"read","title":"Who waits to join","description":"People who signed up and aren't accepted yet, whether their email is confirmed, and if they were removed before.","words":"guests signup pending","props":{"limit":{"type":"integer","min":1,"max":50}},"permissions":["people.accept"]},
 {"name":"people_accept","app":"people","kind":"prepare","title":"Accept someone into the team","description":"Let someone who waits to join in, with roles and subsystems if they said so.","words":"guest signup approve new member","props":{"person":{"type":"string","maxLength":200,"description":"Full name or email"},"roles":{"type":"array","description":"Besides Member, like Treasurer"},"join":{"type":"array","description":"Subsystem or division names"},"main":{"type":"string","description":"Their main one"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["person"],"permissions":["people.accept"]},
 {"name":"people_turn_away","app":"people","kind":"prepare","title":"Turn someone away","description":"Say no to someone who waits to join. Deletes their account for good.","words":"guest signup decline reject","props":{"person":{"type":"string","maxLength":200,"description":"Full name or email"},"reason":{"type":"string","maxLength":300,"description":"Kept for the team"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["person"],"permissions":["people.accept"]},
 {"name":"people_choose_leads","app":"people","kind":"prepare","title":"Choose who leads a subsystem","description":"Set the leads of a subsystem: the whole list, so anyone left out stops leading it.","words":"subsystem lead","props":{"subsystem":{"type":"string","maxLength":80},"people":{"type":"array","maxItems":10,"description":"Everyone who leads it from now on"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["subsystem","people"],"permissions":["users.manage"]},
 {"name":"people_held_work","app":"people","kind":"read","title":"What someone still holds","description":"Work that could be handed over, of this person or somebody else: items, Spaces, sponsors, orders, events, with who could take it.","words":"hand over handover leaving responsibilities","props":{"person":{"type":"string","maxLength":200,"description":"Leave out for their own"}}},
 {"name":"people_hand_over","app":"people","kind":"prepare","title":"Hand over work","description":"Give what someone holds to another person: all of it, one kind, one Space, or single things by id. Evaluations are handed over on the website.","words":"handover reassign leaving give","props":{"person":{"type":"string","maxLength":200,"description":"Whose work. Leave out for their own"},"to":{"type":"string","maxLength":200,"description":"Full name or email"},"what":{"type":"array","description":"Any of: items, spaces, builder_lists, things_to_make, sponsors, orders, events"},"space":{"type":"string","maxLength":100,"description":"Only from this Space"},"ids":{"type":"array","maxItems":200,"description":"From people_held_work, or an item's key"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["to"]},
 {"name":"people_undo_hand_over","app":"people","kind":"prepare","title":"Take a hand-over back","description":"Give back what this person handed over in the last day.","words":"handover undo","props":{"id":{"type":"string","maxLength":40,"description":"From account_settings. Leave out for the last one"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}}},
 {"name":"people_hand_over_role","app":"people","kind":"prepare","title":"Hand over a role","description":"Give one of this person's own roles to somebody, now or when the next season starts.","words":"successor resign step down","props":{"role":{"type":"string","maxLength":100,"description":"Like Treasurer, or Battery lead"},"to":{"type":"string","maxLength":200,"description":"Full name or email. nobody takes back a pick for next season"},"when":{"type":"string","enum":["now","next_season"]},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["role","to","when"]},
 {"name":"people_role_changes","app":"people","kind":"read","title":"Role changes so far","description":"Who got or lost which roles, who was accepted, left or came back, when and by whom.","words":"history log","props":{"person":{"type":"string","maxLength":200,"description":"Full name or email"},"from":{"type":"string","format":"date"},"limit":{"type":"integer","min":1,"max":50}},"permissions":["users.manage"]},
 {"name":"people_leave","app":"people","kind":"prepare","title":"Someone leaves or comes back","description":"Graduated (becomes an alum), left (off the team), back (on the team again), or change the alum mark of someone who left.","words":"graduate deactivate reactivate alumni remove","props":{"person":{"type":"string","maxLength":200,"description":"Full name or email"},"what":{"type":"string","enum":["graduated","left","back","alum","not_alum"]},"roles":{"type":"array","description":"For back, besides Member"},"note_for_the_log":{"type":"string","maxLength":300},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["person","what"],"permissions":["users.manage"]},
 {"name":"people_removed","app":"people","kind":"read","title":"People who were removed","description":"People who were turned away or removed from the site, with the reason, and whether the mark was cleared.","words":"deleted turned away","props":{"q":{"type":"string","maxLength":100,"description":"Name or email"},"limit":{"type":"integer","min":1,"max":50}},"permissions":["users.manage"]},
 {"name":"people_clear_mark","app":"people","kind":"prepare","title":"Clear a \"removed before\" mark","description":"So someone who was removed can sign up again without the warning.","words":"removed flag","props":{"email":{"type":"string","maxLength":200},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["email"],"permissions":["users.manage"]},
 {"name":"people_save_place","app":"people","kind":"prepare","title":"Change divisions and subsystems","description":"Add, rename, archive, bring back or reorder a division or subsystem, change a subsystem's icon, or move a subsystem to another division.","words":"org structure new subsystem","props":{"kind":{"type":"string","enum":["division","subsystem"]},"action":{"type":"string","enum":["add","rename","move","archive","bring_back","put_after","icon"]},"which":{"type":"string","maxLength":80,"description":"Its name or id. Not for add"},"name":{"type":"string","maxLength":80,"description":"The new name"},"division":{"type":"string","maxLength":80,"description":"For a new subsystem, or to move to"},"after":{"type":"string","maxLength":80,"description":"For put_after. Leave out for first"},"icon":{"type":"string","enum":["battery","sun","motor","chip","code","antenna","sliders","bolt","route","wing","frame","spring","disc","wheel","seat","wrench","printer","gauge","shield","chart","finances","sponsors","camera","speaker","people","orders","fits_its_name"]},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["kind","action"],"permissions":["settings.edit","inventory.manage"]},
 {"name":"people_fill_places","app":"people","kind":"prepare","title":"Fill in subsystems from evaluations","description":"Put everyone who has no subsystem yet in the one their evaluation names.","words":"missing division place","props":{"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"permissions":["users.manage"]},
 {"name":"people_remove","app":"people","kind":"prepare","title":"Delete someone's account","description":"Delete the account of a former member or a guest for good. Only an Admin. People on the team leave first, with people_leave.","words":"remove person erase","props":{"person":{"type":"string","maxLength":200,"description":"Full name or email"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["person"],"permissions":["users.manage"]},
 {"name":"account_settings","app":"","kind":"read","title":"This person's own settings","description":"Their name, roles, hours a week, and which messages they get in the Inbox, by email and on Teams.","words":"notifications preferences my account","props":{}},
 {"name":"account_messages","app":"","kind":"do","title":"Turn their messages on or off","description":"Choose which messages this person gets, by place. \"off for the team\" can't be changed here.","words":"notifications email teams inbox mute","props":{"changes":{"type":"array","maxItems":30,"items":{"props":{"message":{"type":"string","maxLength":40,"description":"From account_settings"},"where":{"type":"string","enum":["inbox","email","teams","email_and_teams"]},"on":{"type":"boolean"}},"required":["message","where","on"]}},"all_email":{"type":"boolean"},"all_teams":{"type":"boolean"}}},
 {"name":"account_save","app":"","kind":"do","title":"Change their name or hours","description":"Change this person's own name, or the hours a week they have for the team.","words":"profile rename availability","props":{"name":{"type":"string","maxLength":80},"hours_a_week":{"type":"number","min":0,"max":168},"no_hours":{"type":"boolean","description":"Empty it"}}},
 {"name":"season_answer","app":"","kind":"do","title":"Answer: back next season?","description":"Say if this person is coming back, graduating or leaving. People who plan the season can answer for somebody who told them.","words":"new season returning graduating","props":{"answer":{"type":"string","enum":["coming_back","graduating","leaving","no_answer"]},"person":{"type":"string","maxLength":200,"description":"Leave out for themselves"}},"required":["answer"]},
 {"name":"season_plan","app":"","kind":"read","title":"The plan for the new season","description":"What is done and left for the new season: steps, who comes back, leads, last season's orders, unfinished work by Space.","words":"next year transition returning","props":{"show":{"type":"string","enum":["steps","people","leads","orders","money","spaces"],"description":"money: purchases never ordered and money still to come"},"answer":{"type":"string","enum":["coming_back","graduating","leaving","no_answer"],"description":"With people"},"limit":{"type":"integer","min":1,"max":50}},"permissions":["seasons.manage"]},
 {"name":"season_work","app":"","kind":"prepare","title":"Decide about unfinished work","description":"For the new season: carry on with a Space's open work, archive all of it, or leave it.","words":"new season space archive","props":{"space":{"type":"string","maxLength":100},"choice":{"type":"string","enum":["carry_on","archive","leave"]},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["space","choice"]},
 {"name":"season_save_step","app":"","kind":"prepare","title":"Save a step of the new season","description":"Who takes the work of people who leave, what happens to last season's orders and money, who gets which role, ask the leads about open work, or tick accounts handed over. What you leave out stays.","words":"transition leaders treasurer","props":{"step":{"type":"string","enum":["leavers","orders","leads","ask_leads","accounts"]},"work_goes_to":{"type":"array","maxItems":100,"description":"For leavers","items":{"props":{"from":{"type":"string"},"to":{"type":"string","description":"Or nobody"}},"required":["from","to"]}},"orders":{"type":"object","props":{"approved":{"type":"string","enum":["keep","move","cancel"]},"ordered":{"type":"string","enum":["ask","leave"]},"drafts":{"type":"string","enum":["move","delete","leave"]},"submitted":{"type":"string","enum":["leave","move"]}}},"one_by_one":{"type":"array","maxItems":100,"items":{"props":{"order":{"type":"string","description":"Its number"},"choice":{"type":"string","description":"Of the same choices"}},"required":["order","choice"]}},"purchases":{"type":"array","maxItems":100,"items":{"props":{"which":{"type":"string","description":"From season_plan, money"},"choice":{"type":"string","enum":["not_buying","move","leave"]}},"required":["which","choice"]}},"money_to_come":{"type":"array","maxItems":100,"items":{"props":{"which":{"type":"string"},"choice":{"type":"string","enum":["still_waiting","not_coming"]}},"required":["which","choice"]}},"leads":{"type":"array","maxItems":60,"items":{"props":{"role":{"type":"string","description":"Like Treasurer, or Battery lead"},"to":{"type":"string"},"instead_of":{"type":"string","description":"If several have it"}},"required":["role","to"]}},"accounts_done":{"type":"array","description":"supabase, github, email, gmail"},"done":{"type":"boolean","description":"Tick the step as done"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["step"],"permissions":["seasons.manage"]},
 {"name":"season_finish_people","app":"","kind":"prepare","title":"Finish the people changes","description":"After the season started: carry out who leaves and who gets a role, as far as it still waits.","words":"transition alumni roles","props":{"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"permissions":["seasons.manage"]},
 {"name":"season_money","app":"","kind":"prepare","title":"Set up the new season's money","description":"After the season started: copy last season's budgets, bring in what was left over, put last season's sponsors on the board to ask again, and tick the step.","words":"budgets sponsors treasurer","props":{"copy_budgets":{"type":"boolean"},"left_over":{"type":"boolean","description":"Bring it in as a funding source"},"done":{"type":"boolean","description":"Nothing more to do here"},"all_sponsors":{"type":"boolean"},"sponsors":{"type":"array","description":"Only these"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"permissions":["finances.edit"]},
 {"name":"season_past","app":"","kind":"read","title":"How a season ended","description":"Budgets, sponsors and notes kept from a season that ended, and money that came or went after it.","words":"last year previous history finances","props":{"season":{"type":"string","maxLength":9,"description":"Like 2025-2026. Leave out for the last one"}},"may":"sees_finances"},
 {"name":"evals_my_self_eval","app":"evals","kind":"read","title":"Their own self-eval","description":"This person's self-eval: the questions with hints, what they wrote, who evaluates them. Or, if there is none yet, what they can start.","words":"self evaluation questions answers","props":{"id":{"type":"string","maxLength":40,"description":"An older one"}}},
 {"name":"evals_save_self","app":"evals","kind":"do","title":"Write in their self-eval","description":"Start a self-eval or save answers in the draft, in their own words. Never replaces an answer unless you send the old words as \"was\".","words":"self evaluation answer questions","props":{"id":{"type":"string","maxLength":40,"description":"Leave out for the open draft, or to start one"},"kind":{"type":"string","maxLength":60,"description":"Like Member eval. Leave out for the usual one"},"semester":{"type":"string","maxLength":20,"description":"Like Fall 2026"},"division":{"type":"string","maxLength":80},"subsystem":{"type":"string","maxLength":80},"evaluator":{"type":"string","maxLength":200,"description":"Who evaluates them"},"input_from":{"type":"array","maxItems":3,"description":"Like their subsystem lead"},"answers":{"type":"array","maxItems":20,"items":{"props":{"n":{"type":"integer","min":1,"max":20,"description":"The question's number"},"answer":{"type":"string","maxLength":4000},"was":{"type":"string","description":"What it says now, to replace it"}},"required":["n","answer"]}}}},
 {"name":"evals_submit_self","app":"evals","kind":"prepare","title":"Submit their self-eval","description":"Send the self-eval to their evaluator. The page lists what is still empty.","words":"self evaluation send hand in","props":{"id":{"type":"string","maxLength":40,"description":"Leave out for the open draft"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}}},
 {"name":"evals_to_do","app":"evals","kind":"read","title":"Evaluations to write","description":"For people who evaluate: self-evals sent to them and how far each one is, who hasn't sent one, their own drafts, and evaluations they were asked for input on.","words":"queue waiting inbox pending who has not sent","props":{"semester":{"type":"string","maxLength":20,"description":"Like Fall 2026"},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"evals_start","app":"evals","kind":"do","title":"Start an evaluation","description":"Start a draft about someone, from the self-eval they sent in if there is one. The person isn't told.","words":"review write begin new","props":{"person":{"type":"string","maxLength":200,"description":"Who it is about"},"kind":{"type":"string","maxLength":60,"description":"Like Member eval. Leave out for the usual one"},"semester":{"type":"string","maxLength":20,"description":"Like Fall 2026"},"form":{"type":"string","maxLength":80,"description":"Only for another form than the usual one"}},"required":["person"]},
 {"name":"evals_form","app":"evals","kind":"read","title":"The form of an evaluation they write","description":"What to rate with every level described, the boxes to write in, what is there now, notes from input, and what is still missing.","words":"draft rubric review write","props":{"id":{"type":"string","maxLength":40,"description":"Its id, from evals or evals_to_do"}},"required":["id"]},
 {"name":"evals_write","app":"evals","kind":"do","title":"Write in an evaluation","description":"Save words and ratings in their own draft. Only ratings the person told you: never suggest, guess or fill one in.","words":"draft rate score review","props":{"id":{"type":"string","maxLength":40,"description":"Its id, from evals or evals_to_do"},"version":{"type":"string","maxLength":20,"description":"From evals_form"},"ratings":{"type":"array","maxItems":60,"items":{"props":{"what":{"type":"string","description":"As on the form"},"rating":{"type":"string","maxLength":12,"description":"1 to the top level, NO for not observed, none to take it out"}},"required":["what","rating"]}},"words":{"type":"array","maxItems":20,"items":{"props":{"title":{"type":"string","description":"The box"},"text":{"type":"string","maxLength":8000,"description":"The whole text"}},"required":["title","text"]}},"semester":{"type":"string","maxLength":20,"description":"Like Fall 2026"},"division":{"type":"string","maxLength":80},"subsystem":{"type":"string","maxLength":80},"review_date":{"type":"string","format":"date"},"input_from":{"type":"array","maxItems":10,"description":"Who gives input: all of them"}},"required":["id","version"]},
 {"name":"evals_set_stage","app":"evals","kind":"prepare","title":"Finish or share an evaluation","description":"Move an evaluation they wrote: finished (others may read it), shared (the person reads it), not_shared, or back to draft.","words":"complete publish submit draft","props":{"id":{"type":"string","maxLength":40,"description":"Its id, from evals or evals_to_do"},"stage":{"type":"string","enum":["finished","shared","not_shared","draft"]},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["id","stage"]},
 {"name":"evals_meeting","app":"evals","kind":"prepare","title":"Set an eval meeting","description":"Set, move or take off the meeting about a finished evaluation they wrote.","words":"schedule talk","props":{"id":{"type":"string","maxLength":40,"description":"Its id, from evals or evals_to_do"},"at":{"type":"string","maxLength":20,"description":"Like 2027-03-31 18:00. Leave out to take it off"},"place":{"type":"string","maxLength":200},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["id"]},
 {"name":"evals_comment","app":"evals","kind":"do","title":"Comment on their own evaluation","description":"Save this person's comments on an evaluation of them that they can read. Its evaluator sees them.","words":"reply feedback respond","props":{"id":{"type":"string","maxLength":40,"description":"Its id, from evals or evals_to_do"},"text":{"type":"string","maxLength":4000,"description":"The whole text"},"was":{"type":"string","description":"What it says now, to replace it"}},"required":["id","text"]},
 {"name":"evals_input_note","app":"evals","kind":"do","title":"Give input on an evaluation","description":"Save the note this person was asked for on somebody's evaluation. Only its evaluator reads it.","words":"feedback lead","props":{"id":{"type":"string","maxLength":40,"description":"Its id, from evals or evals_to_do"},"text":{"type":"string","maxLength":4000,"description":"The whole note. Empty takes it away"},"was":{"type":"string","description":"What it says now, to replace it"}},"required":["id","text"]},
 {"name":"evals_delete_draft","app":"evals","kind":"prepare","title":"Delete their draft","description":"Delete a self-eval or an evaluation they are writing, while it is a draft.","words":"remove","props":{"id":{"type":"string","maxLength":40,"description":"Its id, from evals or evals_to_do"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["id"]},
 {"name":"evals_summary","app":"evals","kind":"read","title":"Averages of evaluations","description":"Average ratings by semester for the team, each division, subsystem or question, or the list of evaluations with their scores.","words":"statistics scores results trends","props":{"by":{"type":"string","enum":["team","division","subsystem","question","eval"]},"kind":{"type":"string","maxLength":60,"description":"Like Member eval. Leave out for the usual one"},"semester":{"type":"string","maxLength":20,"description":"Like Fall 2026"},"division":{"type":"string","maxLength":80},"limit":{"type":"integer","min":1,"max":50}},"permissions":["evals.view"]},
 {"name":"evals_compare","app":"evals","kind":"read","title":"Compare with the time before","description":"The scores of an evaluation next to the one of the semester before, for the same person.","words":"last time progress change trend","props":{"id":{"type":"string","maxLength":40,"description":"Its id, from evals or evals_to_do"}},"required":["id"]},
 {"name":"evals_who","app":"evals","kind":"read","title":"Who evaluates whom","description":"The evaluation chart by position. People who assign evaluations also see the exceptions, and who evaluates a person.","words":"chart assigned evaluator","props":{"person":{"type":"string","maxLength":200,"description":"Full name, email, or me"},"everyone":{"type":"boolean","description":"Each person, for one kind"},"kind":{"type":"string","maxLength":60,"description":"Like Member eval. Leave out for the usual one"},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"evals_assign","app":"evals","kind":"prepare","title":"Change who evaluates someone","description":"Add or take away an exception to the chart: a person or a position, evaluated by a person or a position.","words":"assignment evaluator","props":{"action":{"type":"string","enum":["add","remove"]},"who":{"type":"string","maxLength":200,"description":"A person or a position"},"by":{"type":"string","maxLength":200,"description":"The same"},"kind":{"type":"string","maxLength":60,"description":"Like Member eval. Leave out for the usual one"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["action","who","by"],"permissions":["evals.assign"]},
 {"name":"evals_save_chart","app":"evals","kind":"prepare","title":"Change the evaluation chart","description":"For one position: who evaluates it, who gives feedback, where it sits, which kind and form. What you leave out stays.","words":"positions hierarchy reports to","props":{"position":{"type":"string","maxLength":60},"evaluated_by":{"type":"array","description":"Positions, all of them"},"feedback_from":{"type":"array","description":"The same"},"feedback_picked_from":{"type":"array","description":"The same"},"under":{"type":"string","maxLength":60,"description":"Position above it, or empty"},"kind":{"type":"string","maxLength":60,"description":"Like Member eval. Leave out for the usual one"},"form":{"type":"string","maxLength":80},"about":{"type":"string","maxLength":400},"take_off":{"type":"boolean"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["position"],"permissions":["evals.assign"]},
 {"name":"evals_change_evaluator","app":"evals","kind":"prepare","title":"Give an evaluation to another evaluator","description":"Someone else writes an evaluation that isn't finished, or gets a self-eval that was sent in.","words":"reassign","props":{"id":{"type":"string","maxLength":40,"description":"Its id, from evals or evals_to_do"},"to":{"type":"string","maxLength":200,"description":"Full name or email"},"reason":{"type":"string","maxLength":500,"description":"Kept with it"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["id","to"],"permissions":["evals.assign"]},
 {"name":"evals_questions","app":"evals","kind":"read","title":"Their own self-eval questions","description":"The questions people answer in a self-eval they send to this person, with the version for a change.","words":"questionnaire","props":{},"permissions":["evals.write"]},
 {"name":"evals_save_questions","app":"evals","kind":"do","title":"Change their self-eval questions","description":"Replace the questions of self-evals sent to this person: the whole list.","words":"questionnaire edit","props":{"questions":{"type":"array","maxItems":20,"description":"All of them, in order","items":{"props":{"question":{"type":"string","maxLength":500},"hint":{"type":"string","maxLength":200}},"required":["question"]}},"version":{"type":"string","maxLength":20,"description":"From evals_questions"}},"required":["questions","version"],"permissions":["evals.write"]},
 {"name":"evals_setup","app":"evals","kind":"read","title":"Kinds, forms and questionnaires","description":"How Solar Evals is set up: kinds and who reads what, forms with their versions and level descriptions, questionnaires, groups.","words":"rubric types settings template","props":{"kind":{"type":"string","maxLength":60},"form":{"type":"string","maxLength":80},"form_version":{"type":"string","maxLength":60},"questionnaire":{"type":"string","maxLength":80}}},
 {"name":"evals_save_kind","app":"evals","kind":"prepare","title":"Change a kind of evaluation","description":"Add, change, switch off or delete a kind: who evaluates whom, who reads what from which stage, form, self-eval, meeting, emails. What you leave out stays. evals_setup shows it now.","words":"type settings visibility","props":{"action":{"type":"string","enum":["add","change","delete","apply_to_started"],"description":"apply_to_started gives unshared evaluations the settings of now"},"kind":{"type":"string","maxLength":60,"description":"Not for add"},"like":{"type":"string","maxLength":60,"description":"For add: copy from this kind"},"name":{"type":"string","maxLength":60},"about":{"type":"string","maxLength":600},"switched_on":{"type":"boolean"},"call_them":{"type":"object","props":{"person_evaluated":{"type":"string","maxLength":40},"evaluator":{"type":"string","maxLength":40},"input_giver":{"type":"string","maxLength":40},"form_variant":{"type":"string","maxLength":40}}},"who_is_evaluated":{"type":"object","props":{"who":{"type":"string","enum":["anyone","permission","position","group","person","chart","nobody"]},"which":{"type":"string","maxLength":200,"description":"The permission, position, group or person"},"except":{"type":"array","description":"Positions left out, all of them"}}},"who_evaluates":{"type":"object","props":{"who":{"type":"string","enum":["anyone","permission","position","group","person","chart","nobody"]},"which":{"type":"string","maxLength":200,"description":"The permission, position, group or person"},"except":{"type":"array","description":"Positions left out, all of them"}}},"own_evaluation_first":{"type":"boolean","description":"Leave out people whose position has its own"},"assigned":{"type":"boolean","description":"Somebody says who evaluates whom"},"only_assigned":{"type":"boolean","description":"Nobody else can start one"},"input":{"type":"object","props":{"on":{"type":"boolean"},"up_to":{"type":"integer","min":1,"max":10},"picked_by":{"type":"string","enum":["person_evaluated","evaluator","either"]},"private_notes":{"type":"boolean"}}},"who_gives_input":{"type":"object","props":{"who":{"type":"string","enum":["anyone","permission","position","group","person","chart","nobody"]},"which":{"type":"string","maxLength":200,"description":"The permission, position, group or person"},"except":{"type":"array","description":"Positions left out, all of them"}}},"form":{"type":"string","maxLength":80},"form_variants":{"type":"boolean","description":"People pick a variant"},"other_forms":{"type":"array","description":"All of them"},"self_evaluation":{"type":"boolean"},"questions":{"type":"string","maxLength":80,"description":"A questionnaire, or: evaluator's own"},"meeting":{"type":"boolean"},"comments":{"type":"boolean"},"reads_evaluation":{"type":"object","props":{"person_evaluated":{"type":"string","enum":["never","final","shared"]},"input_giver":{"type":"string","enum":["never","draft","final","shared"]},"see_all_evals":{"type":"string","enum":["never","final","shared"]},"others":{"type":"string","enum":["never","draft","final","shared"]}}},"who_else_reads":{"type":"object","props":{"who":{"type":"string","enum":["anyone","permission","position","group","person","chart","nobody"]},"which":{"type":"string","maxLength":200,"description":"The permission, position, group or person"},"except":{"type":"array","description":"Positions left out, all of them"}}},"reads_self_evaluation":{"type":"object","props":{"evaluator":{"type":"string","enum":["never","submitted","final","shared"]},"input_giver":{"type":"string","enum":["never","submitted","final","shared"]},"see_all_evals":{"type":"string","enum":["never","submitted","final","shared"]},"subsystem_leads":{"type":"string","enum":["never","submitted","final","shared"]},"others":{"type":"string","enum":["never","submitted","final","shared"]}}},"emails":{"type":"object","props":{"submitted":{"type":"boolean"},"asked_for_input":{"type":"boolean"},"finished":{"type":"boolean"},"meeting":{"type":"boolean"},"shared":{"type":"boolean"}}},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["action"],"permissions":["evals.types"]},
 {"name":"evals_kind_by_chart","app":"evals","kind":"prepare","title":"Let the chart decide for a kind","description":"Whether the evaluation chart says who evaluates whom for a kind, or its own rules do.","words":"positions assignments","props":{"kind":{"type":"string","maxLength":60,"description":"Like Member eval. Leave out for the usual one"},"on":{"type":"boolean"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["kind","on"],"permissions":["evals.assign","evals.types"]},
 {"name":"evals_save_group","app":"evals","kind":"prepare","title":"Change an evaluation group","description":"Add, rename or delete a group of people that kinds of evaluation go by, or change who is in it.","words":"list people leads advisors","props":{"group":{"type":"string","maxLength":60,"description":"Its name"},"new_name":{"type":"string","maxLength":60},"add":{"type":"array","description":"People"},"take_out":{"type":"array","description":"People"},"remove":{"type":"boolean"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["group"],"permissions":["evals.types"]},
 {"name":"evals_save_questionnaire","app":"evals","kind":"prepare","title":"Change a questionnaire","description":"Add, change, rename or remove a questionnaire that kinds of self-eval can use.","words":"questions template","props":{"name":{"type":"string","maxLength":80},"new_name":{"type":"string","maxLength":80},"questions":{"type":"array","maxItems":20,"description":"All of them, in order","items":{"props":{"question":{"type":"string","maxLength":500},"hint":{"type":"string","maxLength":200}},"required":["question"]}},"remove":{"type":"boolean"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["name"],"permissions":["evals.templates"]},
 {"name":"evals_save_form","app":"evals","kind":"prepare","title":"Change an evaluation form","description":"Save a new version of a form with rows or boxes changed, add a form based on another, rename or remove one.","words":"rubric template criteria version","props":{"action":{"type":"string","enum":["new_version","new_form","rename","remove_version","remove_form"]},"form":{"type":"string","maxLength":80,"description":"The form, or the one to start from"},"new_name":{"type":"string","maxLength":80},"version_name":{"type":"string","maxLength":60,"description":"Like Spring 2027"},"about":{"type":"string","maxLength":500,"description":"What changed"},"to_rate":{"type":"array","maxItems":40,"description":"Only what changes","items":{"props":{"name":{"type":"string","description":"As it is now, or new"},"new_name":{"type":"string"},"about":{"type":"string"},"levels":{"type":"array","maxItems":10,"description":"A description for each level, lowest first"},"part":{"type":"string","description":"For a new one: the page"},"remove":{"type":"boolean"}},"required":["name"]}},"to_write":{"type":"array","maxItems":20,"description":"Only what changes","items":{"props":{"name":{"type":"string","description":"The box's title"},"new_name":{"type":"string"},"part":{"type":"string"},"remove":{"type":"boolean"}},"required":["name"]}},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["action","form"],"permissions":["evals.templates"]},
 {"name":"scope_open","app":"","kind":"read","title":"One topic of the CE Scope Map","description":"All the words of a topic, of the rule where divisions meet, or of a division, with the version for a change. Without a name: what there is besides topics.","words":"chief engineer responsibility owner","props":{"which":{"type":"string","maxLength":100,"description":"Its name"},"kind":{"type":"string","enum":["topic","meeting","division"],"description":"meeting: where divisions meet. Leave out for a topic"}}},
 {"name":"scope_changes","app":"","kind":"read","title":"What changed on the CE Scope Map","description":"Who changed what, with the old and new words, newest first.","words":"history chief engineer responsibility","props":{"topic":{"type":"string","maxLength":100,"description":"Its name"},"before":{"type":"integer","description":"Older than this change"},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"scope_save","app":"","kind":"do","title":"Change the CE Scope Map","description":"Change a topic, a rule where divisions meet, or a division's words; or, without which, put a topic on the map. Lists are replaced whole.","words":"chief engineer responsibility owner add topic","props":{"which":{"type":"string","maxLength":100,"description":"Its name. Leave out for a topic that isn't there"},"kind":{"type":"string","enum":["topic","meeting","division"],"description":"meeting: where divisions meet. Leave out for a topic"},"version":{"type":"string","maxLength":20,"description":"From scope_open"},"name":{"type":"string","maxLength":80},"short":{"type":"string","maxLength":30,"description":"Label on the map"},"owner":{"type":"string","maxLength":60,"description":"A division, or shared"},"helps":{"type":"array","maxItems":4,"description":"Divisions"},"where":{"type":"string","maxLength":80,"description":"A division, or a meeting by its name"},"about":{"type":"string","maxLength":4000},"notes":{"type":"string","maxLength":4000},"still_to_confirm":{"type":"string","maxLength":4000},"links":{"type":"array","maxItems":20},"subsystems":{"type":"array","maxItems":20},"who_does_what":{"type":"array","maxItems":4,"items":{"props":{"division":{"type":"string"},"jobs":{"type":"array","maxItems":40,"description":"All of them"}},"required":["division","jobs"]}},"rule":{"type":"string","maxLength":4000,"description":"Only for a meeting"},"tagline":{"type":"string","maxLength":200,"description":"Only for a division"},"mission":{"type":"string","maxLength":4000,"description":"Only for a division"},"color":{"type":"string","enum":["yellow","teal","plum","blue","orange","purple"],"description":"Only for a division"},"team_division":{"type":"string","maxLength":80,"description":"Only for a division: which one of the team it is"},"label_at":{"type":"object","props":{"x":{"type":"integer","min":0,"max":1400},"y":{"type":"integer","min":0,"max":1400}},"description":"Where a topic's label is on the map"}},"may":"ai_scope_edits","instead":"Only Chief Engineers and Admins change the CE Scope Map."},
 {"name":"scope_undo","app":"","kind":"do","title":"Undo a change on the CE Scope Map","description":"Take back one change from scope_changes.","words":"revert restore","props":{"change":{"type":"integer","description":"Its number"},"also_later":{"type":"boolean","description":"Also later changes to the same words. Ask first"}},"required":["change"],"may":"ai_scope_edits","instead":"Only Chief Engineers and Admins change the CE Scope Map."},
 {"name":"scope_check","app":"","kind":"prepare","title":"Check or remove a scope topic","description":"Mark a topic of the CE Scope Map as checked by this person, take the mark off, or remove the topic.","words":"chief engineer confirm verify delete","props":{"which":{"type":"string","maxLength":100,"description":"The topic"},"action":{"type":"string","enum":["checked","not_checked","remove"]},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["which","action"],"may":"ai_scope_edits","instead":"Only Chief Engineers and Admins change the CE Scope Map."},
 {"name":"alumni_page","app":"sgaa","kind":"read","title":"Alumni page","description":"What the public Alumni page shows: needs, updates, events, contacts, or the words about how to help. With an id, one of them in full.","words":"sgaa donate help wanted alums","props":{"show":{"type":"string","enum":["needs","updates","events","contacts","words"]},"id":{"type":"string","maxLength":40},"drafts":{"type":"boolean","description":"Drafts, for people who edit it"},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"alumni_find","app":"sgaa","kind":"read","title":"Find an alum","description":"Former members by job, employer, city, major or what they would talk about, with what each chose to show.","words":"directory mentor network sgaa graduates","props":{"q":{"type":"string","maxLength":100},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"alumni_ask","app":"sgaa","kind":"read","title":"The ask of a work item","description":"What a Workbench item asks alumni for: draft or public, all words, and what to look at before it goes public.","words":"sgaa need request help","props":{"item":{"type":"string","maxLength":60,"description":"Its key, like BAT-12"}},"required":["item"]},
 {"name":"alumni_save_ask","app":"sgaa","kind":"do","title":"Draft an ask to alumni","description":"Write or change a draft that asks alumni for help with a Workbench item. Nothing goes public. No names, prices or links in the words.","words":"sgaa need request help donation","props":{"item":{"type":"string","maxLength":60,"description":"Its key, like BAT-12"},"version":{"type":"string","maxLength":40,"description":"From alumni_ask, for a draft that is there"},"title":{"type":"string","maxLength":120},"summary":{"type":"string","maxLength":300,"description":"One sentence: what is cool about it"},"why":{"type":"string","maxLength":2000,"description":"Why it matters"},"in_the_way":{"type":"string","maxLength":1000},"missing":{"type":"string","maxLength":160,"description":"The one thing that would help"},"about_cost":{"type":"string","maxLength":14,"description":"Dollars, like 250"},"needed_by":{"type":"string","format":"date"},"if_nobody_helps":{"type":"string","maxLength":300,"description":"What the team does then"},"details":{"type":"string","maxLength":10000},"subsystem":{"type":"string","maxLength":80},"kind":{"type":"string","enum":["parts","money","expertise","other"]}},"required":["item"]},
 {"name":"alumni_publish_ask","app":"sgaa","kind":"prepare","title":"Put an ask on the Alumni page","description":"Make a work item's ask public, change one that is, or take it down.","words":"sgaa share publish need","props":{"item":{"type":"string","maxLength":60,"description":"Its key, like BAT-12"},"take_down":{"type":"boolean"},"title":{"type":"string","maxLength":120},"summary":{"type":"string","maxLength":300,"description":"One sentence: what is cool about it"},"why":{"type":"string","maxLength":2000,"description":"Why it matters"},"in_the_way":{"type":"string","maxLength":1000},"missing":{"type":"string","maxLength":160,"description":"The one thing that would help"},"about_cost":{"type":"string","maxLength":14,"description":"Dollars, like 250"},"needed_by":{"type":"string","format":"date"},"if_nobody_helps":{"type":"string","maxLength":300,"description":"What the team does then"},"details":{"type":"string","maxLength":10000},"subsystem":{"type":"string","maxLength":80},"kind":{"type":"string","enum":["parts","money","expertise","other"]},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["item"]},
 {"name":"alumni_offers","app":"sgaa","kind":"read","title":"Offers from alumni","description":"Who offered to help and with what, for one need, or which needs have offers.","words":"sgaa donations answer","props":{"need":{"type":"string","maxLength":120,"description":"Its id or title"},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"alumni_answer_offer","app":"sgaa","kind":"prepare","title":"Answer an offer","description":"Say yes, not now, or ask a question. It goes out as an email in this person's name.","words":"sgaa reply donation","props":{"offer":{"type":"string","maxLength":40,"description":"Its id"},"answer":{"type":"string","enum":["yes","no","question"]},"text":{"type":"string","maxLength":2000,"description":"Their own words to add"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["offer","answer"]},
 {"name":"alumni_offer_arrived","app":"sgaa","kind":"do","title":"Mark an offer as arrived","description":"Say that what somebody offered has arrived, or that it hasn't after all.","words":"sgaa received donation","props":{"offer":{"type":"string","maxLength":40,"description":"Its id"},"arrived":{"type":"boolean","description":"Leave out for yes"}},"required":["offer"]},
 {"name":"alumni_offer_card","app":"sgaa","kind":"do","title":"Put an offer on the Sponsors board","description":"Fill in a sponsor card from an offer the team said yes to.","words":"sgaa donation sponsorship","props":{"offer":{"type":"string","maxLength":40,"description":"Its id"}},"required":["offer"],"permissions":["sponsors.edit"]},
 {"name":"alumni_end_need","app":"sgaa","kind":"prepare","title":"End a need, or thank who helped","description":"Say on the page how a need ended, or email the people who helped what it became.","words":"sgaa close finished thanks","props":{"need":{"type":"string","maxLength":120,"description":"Its id or title"},"action":{"type":"string","enum":["end","tell_helpers"]},"how":{"type":"string","enum":["helped","bought","dropped"]},"thanks":{"type":"string","maxLength":300,"description":"Public words, when an alum helped"},"text":{"type":"string","maxLength":3000,"description":"The email to who helped"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["need","action"]},
 {"name":"alumni_messages","app":"sgaa","kind":"read","title":"Messages from alumni","description":"Messages through the Alumni page that this person sent, got or may read.","words":"sgaa mail contact","props":{"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"alumni_message","app":"sgaa","kind":"prepare","title":"Write to an Alumni page contact","description":"Send a message to one of the contacts of the Alumni page, in this person's name.","words":"sgaa mail email","props":{"contact":{"type":"string","maxLength":80,"description":"Title or name"},"subject":{"type":"string","maxLength":150},"text":{"type":"string","maxLength":5000},"need":{"type":"string","maxLength":120,"description":"If it is about one"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["contact","text"]},
 {"name":"alumni_rsvp","app":"sgaa","kind":"do","title":"Answer an alumni event","description":"Say whether this person goes to an event of the Alumni page.","words":"sgaa rsvp attend coming","props":{"event":{"type":"string","maxLength":140,"description":"Its id or title"},"going":{"type":"boolean"},"guests":{"type":"integer","min":0,"max":5},"text":{"type":"string","maxLength":300,"description":"A note for the hosts"}},"required":["event","going"]},
 {"name":"alumni_my_card","app":"sgaa","kind":"read","title":"Their own alumni card","description":"What this person's card in the alumni directory says and who sees each line.","words":"sgaa profile privacy","props":{}},
 {"name":"alumni_save_card","app":"sgaa","kind":"do","title":"Change their alumni card","description":"Change the words on this person's own card. Who sees them stays.","words":"sgaa profile job employer","props":{"version":{"type":"string","maxLength":20,"description":"From alumni_my_card"},"graduated":{"type":"integer","min":1990,"max":2100,"description":"Year"},"major":{"type":"string","maxLength":80},"employer":{"type":"string","maxLength":120},"job":{"type":"string","maxLength":120},"city":{"type":"string","maxLength":80},"linkedin":{"type":"string","maxLength":200},"would_talk_about":{"type":"string","maxLength":300},"about":{"type":"string","maxLength":1000},"on_the_team":{"type":"string","maxLength":200}},"required":["version"]},
 {"name":"alumni_card_privacy","app":"sgaa","kind":"prepare","title":"Change who sees their alumni card","description":"Who sees each line of this person's card, and whether they are in the directory.","words":"sgaa profile hidden privacy","props":{"listed":{"type":"boolean"},"who_sees":{"type":"object","props":{"employer":{"type":"string","enum":["all","team","hidden"]},"job_title":{"type":"string","enum":["all","team","hidden"]},"city":{"type":"string","enum":["all","team","hidden"]},"linkedin":{"type":"string","enum":["all","team","hidden"]},"mentor_topics":{"type":"string","enum":["all","team","hidden"]},"bio":{"type":"string","enum":["all","team","hidden"]},"major":{"type":"string","enum":["all","team","hidden"]},"team_roles":{"type":"string","enum":["all","team","hidden"]},"email":{"type":"string","enum":["all","team","hidden"]}}},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}}},
 {"name":"alumni_save_draft","app":"sgaa","kind":"do","title":"Draft for the Alumni page","description":"Write or change a draft of a need, an update or an event of the Alumni page. Nothing goes public.","words":"sgaa news post write","props":{"what":{"type":"string","enum":["need","update","event"]},"id":{"type":"string","maxLength":140,"description":"Leave out for a new one"},"version":{"type":"string","maxLength":20,"description":"For one that is there"},"title":{"type":"string","maxLength":140},"text":{"type":"string","maxLength":10000,"description":"Of an update or event"},"summary":{"type":"string","maxLength":300,"description":"Of a need, like the rest"},"why":{"type":"string","maxLength":2000,"description":"Why it matters"},"in_the_way":{"type":"string","maxLength":1000},"missing":{"type":"string","maxLength":160,"description":"The one thing that would help"},"about_cost":{"type":"string","maxLength":14,"description":"Dollars, like 250"},"needed_by":{"type":"string","format":"date"},"if_nobody_helps":{"type":"string","maxLength":300,"description":"What the team does then"},"details":{"type":"string","maxLength":10000},"subsystem":{"type":"string","maxLength":80},"kind":{"type":"string","enum":["parts","money","expertise","other"]},"quantity":{"type":"string","maxLength":80},"urgency":{"type":"string","enum":["low","normal","high"]},"contact":{"type":"string","maxLength":80,"description":"Title of a contact"},"about_need":{"type":"string","maxLength":120,"description":"Of an update"},"pinned":{"type":"boolean"},"place":{"type":"string","maxLength":200,"description":"Of an event"},"start":{"type":"string","maxLength":16,"description":"Like 2027-03-31 18:00"},"end":{"type":"string","maxLength":16},"places":{"type":"integer","min":0,"max":10000,"description":"0 for no limit"},"answers_open":{"type":"boolean"}},"required":["what"],"permissions":["sgaa.edit"]},
 {"name":"alumni_publish","app":"sgaa","kind":"prepare","title":"Publish on the Alumni page","description":"Make a need, update or event public, change one that is, take it down, delete it, or cancel an event.","words":"sgaa news post remove","props":{"what":{"type":"string","enum":["need","update","event"]},"id":{"type":"string","maxLength":140,"description":"Its id or title"},"action":{"type":"string","enum":["publish","take_down","reopen","delete","cancel_event","bring_back_event"],"description":"reopen: a need that ended"},"title":{"type":"string","maxLength":140},"text":{"type":"string","maxLength":10000,"description":"Of an update or event"},"summary":{"type":"string","maxLength":300,"description":"Of a need, like the rest"},"why":{"type":"string","maxLength":2000,"description":"Why it matters"},"in_the_way":{"type":"string","maxLength":1000},"missing":{"type":"string","maxLength":160,"description":"The one thing that would help"},"about_cost":{"type":"string","maxLength":14,"description":"Dollars, like 250"},"needed_by":{"type":"string","format":"date"},"if_nobody_helps":{"type":"string","maxLength":300,"description":"What the team does then"},"details":{"type":"string","maxLength":10000},"subsystem":{"type":"string","maxLength":80},"kind":{"type":"string","enum":["parts","money","expertise","other"]},"quantity":{"type":"string","maxLength":80},"urgency":{"type":"string","enum":["low","normal","high"]},"contact":{"type":"string","maxLength":80,"description":"Title of a contact"},"about_need":{"type":"string","maxLength":120,"description":"Of an update"},"pinned":{"type":"boolean"},"place":{"type":"string","maxLength":200,"description":"Of an event"},"start":{"type":"string","maxLength":16,"description":"Like 2027-03-31 18:00"},"end":{"type":"string","maxLength":16},"places":{"type":"integer","min":0,"max":10000,"description":"0 for no limit"},"answers_open":{"type":"boolean"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["what","id","action"],"permissions":["sgaa.edit"]},
 {"name":"alumni_save_contact","app":"sgaa","kind":"prepare","title":"Change an Alumni page contact","description":"Add, change or remove somebody alumni can write to.","words":"sgaa person","props":{"contact":{"type":"string","maxLength":80,"description":"Title. Leave out for a new one"},"person":{"type":"string","maxLength":200,"description":"Full name or email"},"title":{"type":"string","maxLength":80},"about":{"type":"string","maxLength":500},"topics":{"type":"array","maxItems":12,"description":"All of them"},"active":{"type":"boolean","description":"Shown on the page"},"remove":{"type":"boolean"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"permissions":["sgaa.edit"]},
 {"name":"alumni_save_page","app":"sgaa","kind":"prepare","title":"Change the Alumni page's words","description":"The title, the intro, how to help, and the giving link and button.","words":"sgaa donate text settings","props":{"title":{"type":"string","maxLength":80},"intro":{"type":"string","maxLength":1000},"how_to_help":{"type":"string","maxLength":10000},"giving_link":{"type":"string","maxLength":300},"giving_button":{"type":"string","maxLength":60},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"permissions":["sgaa.edit"]},
 {"name":"alumni_waiting","app":"sgaa","kind":"read","title":"People who want to join as alumni","description":"Who asked to be accepted as an alum.","words":"sgaa queue approve requests","props":{"limit":{"type":"integer","min":1,"max":50}},"permissions":["sgaa.alumni"]},
 {"name":"alumni_decide","app":"sgaa","kind":"prepare","title":"Accept or decline an alum","description":"Accept somebody who asked to join as an alum, or decline.","words":"sgaa approve queue","props":{"person":{"type":"string","maxLength":200,"description":"Name or email"},"answer":{"type":"string","enum":["accept","decline"]},"text":{"type":"string","maxLength":300,"description":"Words they can read"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["person","answer"],"permissions":["sgaa.alumni"]},
 {"name":"admin_settings","app":"","kind":"read","title":"The site's settings","description":"What a setting is now: approval rules, order form, home screen, messages, seasons and more. Without a group: which groups there are.","words":"admin configuration workflow rules options","props":{"group":{"type":"string","maxLength":40,"description":"Like workflow, form, notifications"},"q":{"type":"string","maxLength":80,"description":"Words to find in it"},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"admin_settings_history","app":"","kind":"read","title":"Earlier versions of settings","description":"Who changed which settings when, or how one version differs from now.","words":"admin log undo previous","props":{"group":{"type":"string","maxLength":40},"id":{"type":"integer","description":"One version"},"limit":{"type":"integer","min":1,"max":50}}},
 {"name":"admin_restore_settings","app":"","kind":"prepare","title":"Go back to earlier settings","description":"Put back an earlier version of one group of settings. Not for approval rules, the order form or how pages look.","words":"admin undo revert","props":{"id":{"type":"integer","description":"From admin_settings_history"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["id"]},
 {"name":"admin_list_line","app":"","kind":"prepare","title":"Change a list on the order form","description":"Add, rename or remove one choice of a dropdown on the order form, like a priority.","words":"admin option dropdown vendor unit","props":{"list":{"type":"string","maxLength":80,"description":"The field, like Priority"},"action":{"type":"string","enum":["add","rename","remove"]},"line":{"type":"string","maxLength":120},"new_name":{"type":"string","maxLength":120},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["list","action","line"],"permissions":["settings.edit"]},
 {"name":"admin_home_link","app":"","kind":"prepare","title":"Change a link on the home screen","description":"Add, change or remove a link card on the home screen.","words":"admin hub card website","props":{"action":{"type":"string","enum":["add","change","remove"]},"which":{"type":"string","maxLength":80,"description":"The link that is there"},"name":{"type":"string","maxLength":60},"address":{"type":"string","maxLength":500,"description":"https://…, or a folder of this site"},"words":{"type":"string","maxLength":200},"sign":{"type":"string","maxLength":8,"description":"An emoji"},"for_everyone":{"type":"boolean","description":"Also people who aren't signed in"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["action"],"permissions":["site.customize"]},
 {"name":"admin_home_card","app":"","kind":"prepare","title":"Change a card on the home screen","description":"Rename an app's card, change its words, sign, section or place, choose who sees it, or put it back as it came.","words":"admin hub customize hide app","props":{"which":{"type":"string","maxLength":80,"description":"The card, like Orders"},"name":{"type":"string","maxLength":40},"words":{"type":"string","maxLength":140},"sign":{"type":"string","maxLength":8,"description":"An emoji"},"section":{"type":"string","maxLength":60,"description":"Like Team apps"},"who_sees":{"type":"string","enum":["as_it_comes","everyone","signed_in","positions","nobody"]},"positions":{"type":"array","description":"With who_sees positions"},"after":{"type":"string","maxLength":80,"description":"The card before it in its section. Empty for first"},"as_it_came":{"type":"boolean","description":"Undo every change to it"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["which"],"permissions":["site.customize"]},
 {"name":"admin_message","app":"","kind":"prepare","title":"Change a message the site sends","description":"The subject and text of one kind of email, and whether it goes out by email or to Teams.","words":"admin notification template wording","props":{"message":{"type":"string","maxLength":40,"description":"Like approved, from admin_settings notifications"},"subject":{"type":"string","maxLength":200},"body":{"type":"string","maxLength":4000,"description":"The whole text. Words like {title} are filled in"},"by_email":{"type":"boolean"},"to_teams":{"type":"boolean"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["message"],"permissions":["site.admin"]},
 {"name":"admin_sent","app":"","kind":"read","title":"Messages that were sent or failed","description":"Emails and Teams posts the site sent, that wait, or that failed and why.","words":"admin notification outbox delivery","props":{"show":{"type":"string","enum":["problems","waiting","all"]},"limit":{"type":"integer","min":1,"max":50}},"permissions":["site.admin"]},
 {"name":"admin_send_again","app":"","kind":"prepare","title":"Send failed messages again","description":"Try messages again that failed.","words":"admin notification retry","props":{"ids":{"type":"array","maxItems":20,"description":"From admin_sent"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["ids"],"permissions":["site.admin"]},
 {"name":"admin_test_message","app":"","kind":"do","title":"Send a test email to oneself","description":"A test email to this person's own address, to see if messages work.","words":"admin notification check","props":{},"permissions":["site.admin"]},
 {"name":"admin_problems","app":"","kind":"read","title":"Errors and problem reports","description":"Errors people ran into and problems they reported, and the last updates of the database.","words":"admin diagnostics bugs migrations","props":{"show":{"type":"string","enum":["new","solved","all"]},"reports_only":{"type":"boolean","description":"Only those written by people"},"id":{"type":"integer","description":"One in full"},"limit":{"type":"integer","min":1,"max":50}},"permissions":["site.admin"]},
 {"name":"admin_solve_problem","app":"","kind":"do","title":"Mark a problem as solved","description":"Mark an error or a report as solved, or open it again.","words":"admin diagnostics bug close","props":{"id":{"type":"integer"},"solved":{"type":"boolean","description":"Leave out for yes"}},"required":["id"],"permissions":["site.admin"]},
 {"name":"report_problem","app":"","kind":"do","title":"Report a problem with one.solar","description":"Tell the people who look after one.solar that something doesn't work, in this person's words and name.","words":"bug broken feedback support","props":{"text":{"type":"string","maxLength":2000},"page":{"type":"string","maxLength":200,"description":"Where, like orders/"}},"required":["text"]},
 {"name":"admin_position","app":"","kind":"prepare","title":"Change a role or what it may do","description":"Add, rename or delete a role, or give it or take from it one permission.","words":"admin position permission rights","props":{"action":{"type":"string","enum":["add","rename","delete","allow","disallow"]},"position":{"type":"string","maxLength":60,"description":"The role"},"new_name":{"type":"string","maxLength":60},"permission":{"type":"string","maxLength":120,"description":"Its label, from people_who_may"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["action"],"permissions":["roles.edit"]},
 {"name":"admin_sharepoint","app":"","kind":"read","title":"Where SharePoint folders go","description":"Which subsystem each SharePoint channel folder belongs to.","words":"admin teams channel files","props":{"limit":{"type":"integer","min":1,"max":50}},"permissions":["site.admin"]},
 {"name":"admin_set_sharepoint","app":"","kind":"prepare","title":"Change where a SharePoint folder goes","description":"Which subsystem or division shows a SharePoint channel folder, or hide it.","words":"admin teams channel files","props":{"folder":{"type":"string","maxLength":200},"library":{"type":"string","maxLength":200,"description":"If several have it"},"goes_to":{"type":"string","maxLength":80,"description":"A subsystem, a division, or nowhere"},"hidden":{"type":"boolean"},"note":{"type":"string","maxLength":1000,"description":"Why, in their words"}},"required":["folder"],"permissions":["site.admin"]}
]$json$);

select public.migration_done(177, '177_ai_people_and_events.sql');
