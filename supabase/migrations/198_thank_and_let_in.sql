select public.migration_begin(198);

-- 198: say thank you, and tell people when an alum waits.
--
--   1. A sponsor whose money or parts came in waits for a thank-you: on their page, and in the Inbox of whoever leads them (else of who runs
--      Sponsors), until they are marked thanked. Only what comes in from now on: sponsors already in Received stay quiet.
--   2. Alumni who asked to join, with a confirmed address, are one line in the Inbox of everybody who may approve them. An alum who is
--      approved gets one email. A "no" sends nothing.

-- ---- 1. thank a sponsor -------------------------------------------------------------------------------------------------

/* The day it came in, kept while they are thanked, so undoing that brings back the same day. Null: nobody is asked. */
alter table public.sponsor_cards add column if not exists thank_since date;

create or replace function public.sponsor_came_in()
returns trigger
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_was text := sponsor_stage_kind(old.stage); v_now text := sponsor_stage_kind(new.stage);
begin
  if v_now = 'received' and v_was not in ('received', 'done') then new.thank_since := os_today();
  elsif v_now not in ('received', 'done') then new.thank_since := null;
  end if;
  return new;
end;
$$;
revoke execute on function public.sponsor_came_in() from public, anon, authenticated;
drop trigger if exists sponsor_came_in on public.sponsor_cards;
create trigger sponsor_came_in before update of stage on public.sponsor_cards for each row
  when (old.stage is distinct from new.stage) execute function public.sponsor_came_in();

/* 104, and 198: a new card that starts where something came in waits for a thank-you too, unless it is written down for an earlier season. */
create or replace function public.save_sponsor_card(p_id uuid, p_fields jsonb)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_on text := nullif(trim(coalesce(p_fields ->> 'received_on', '')), '');
begin
  if v_on is not null and v_on !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Dates must look like 2027-01-15.'; end if;
  v_id := save_sponsor_card_086(p_id, p_fields - 'received_on');
  if p_fields ? 'received_on' then
    update sponsor_cards set received_on = v_on::date, updated_at = now() where id = v_id and received_on is distinct from v_on::date;
  end if;
  if p_id is null then
    update sponsor_cards set thank_since = os_today() where id = v_id and sponsor_stage_kind(stage) = 'received'
      and (season = '' or season >= coalesce((select value ->> 'season' from app_settings where key = 'general'), ''));
  end if;
  return v_id;
end;
$$;

/** They were thanked (or, p_on false: not after all). For the same people as "Log contact" (147). It only moves the card: nothing is sent to the sponsor. */
create or replace function public.sponsor_thanked(p_id uuid, p_on boolean default true)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  c sponsor_cards; v_kind text; v_to text; v_last sponsor_activity;
  v_stages jsonb := (select value -> 'stages' from app_settings where key = 'sponsors');
begin
  select * into c from sponsor_cards where id = p_id for update;
  if not found then raise exception 'That card was deleted by someone else.'; end if;
  if not (has_permission('sponsors.edit') or (coalesce(c.owner_id = auth.uid(), false) and has_permission('sponsors.view'))) then
    raise exception 'Only whoever is reaching out to them (the lead) or the Business Coordinator can do this.';
  end if;
  v_kind := sponsor_stage_kind(c.stage);
  if coalesce(p_on, true) then
    if v_kind = 'done' then return; end if;   -- somebody was faster
    if v_kind <> 'received' then raise exception 'Nothing came in from % yet.', c.name; end if;
    v_to := (select s ->> 'key' from jsonb_array_elements(v_stages) with ordinality y(s, o) where s ->> 'kind' = 'done' order by o limit 1);
    if v_to is null then   -- a board without a stage for it
      update sponsor_cards set thank_since = null, updated_at = now() where id = p_id;
      perform log_sponsor_activity(p_id, 'edited', 'marked them thanked');
      return;
    end if;
  else
    if v_kind = 'received' then
      update sponsor_cards set thank_since = coalesce(thank_since, os_today()), updated_at = now() where id = p_id;
      return;
    end if;
    select * into v_last from sponsor_activity where card_id = p_id and kind = 'moved' order by id desc limit 1;
    if v_kind <> 'done' or v_last.to_stage is distinct from c.stage or sponsor_stage_kind(v_last.from_stage) <> 'received'
       or not (has_permission('sponsors.edit') or coalesce(v_last.actor_id = auth.uid(), false)) then
      raise exception 'The card was changed since. Reload the page.';
    end if;
    v_to := v_last.from_stage;
  end if;
  update sponsor_cards set stage = v_to, updated_at = now() where id = p_id;
  perform log_sponsor_activity(p_id, 'moved', '', c.stage, v_to);
  perform notify_sponsor_watchers(p_id, format('moved from %s to %s', sponsor_stage_label(c.stage), sponsor_stage_label(v_to)));
end;
$$;

/** My lines for "Waiting on you": sponsors to thank. A lead who can't see Sponsors any more counts as none. */
create or replace function public.sponsor_thanks_inbox()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  with mine as (
    select c.id, c.name, case when c.amount > 0 and not sponsor_gift(c.kind) then '$' || regexp_replace(to_char(c.amount, 'FM999,999,999,990.00'), '\.00$', '') || ' came in ' else 'It came in ' end as what,
           least(coalesce(c.received_on, c.thank_since), os_today()) as day
    from sponsor_cards c
    where c.thank_since is not null and sponsor_stage_kind(c.stage) = 'received' and (has_permission('sponsors.view') or has_permission('sponsors.edit'))
      and case when coalesce(user_has_permission(c.owner_id, 'sponsors.view') or user_has_permission(c.owner_id, 'sponsors.edit'), false)
               then c.owner_id = auth.uid() else runs_sponsors(auth.uid()) end
    order by day, c.name limit 10)
  select coalesce(jsonb_agg(jsonb_build_object('app', 'sponsors', 'kind', 'thank', 'title', 'Thank ' || name,
    'note', 'Sponsors · ' || what || case os_today() - day when 0 then 'today' when 1 then 'yesterday' else (os_today() - day) || ' days ago' end,
    'href', 'sponsors/#/sponsors/' || id, 'count', null, 'due', null, 'urgent', false) order by day, name), '[]') from mine;
$$;

-- ---- 2. alumni who wait -------------------------------------------------------------------------------------------------

/** One line for all of them, for who may approve alumni. Only addresses somebody confirmed: the others can't be approved yet. */
create or replace function public.sgaa_waiting_inbox()
returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare n int;
begin
  if not coalesce(sgaa_can('sgaa.alumni'), false) then return '[]'; end if;
  select count(*) into n from sgaa_alumni_queue() q where q.confirmed;
  if n = 0 then return '[]'; end if;
  return jsonb_build_array(jsonb_build_object('app', 'people', 'kind', 'alum_join', 'title', case when n = 1 then '1 alum wants' else n || ' alumni want' end || ' to join the Alumni page',
    'note', 'Alumni › Manage › Alumni', 'href', 'sgaa/#/manage/alumni', 'count', n, 'due', null, 'urgent', false));
end;
$$;

/* 052, and 198: a yes sends the alum one email. By address, because messages to an account stop when somebody isn't on the team (044). */
create or replace function public.sgaa_review_alum(p_user uuid, p_approve boolean, p_note text default '')
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform sgaa_require('sgaa.alumni');
  if not exists (select 1 from sgaa_alumni where user_id = p_user and status = 'pending') then
    if sgaa_is_alum(p_user) then return; end if;   -- someone else already did
    raise exception 'They haven''t asked to join as an alum.';
  end if;
  if is_member(p_user) then raise exception 'They''re on the team. They become an alum when they graduate.'; end if;
  if p_approve then
    if not exists (select 1 from auth.users where id = p_user and email_confirmed_at is not null) then
      raise exception 'They haven''t confirmed their email address yet.';
    end if;
    perform sgaa_make_alum(p_user, 'sgaa_review_alum', p_note);
    if sgaa_mail_on() and (select value -> 'events' -> 'sgaa_joined' -> 'email' from app_settings where key = 'notifications') is distinct from 'false'::jsonb then   -- on unless an Admin turned it off
      insert into notification_outbox (event, email, channel, payload)
      select 'sgaa_joined', p.email, 'email', jsonb_build_object('recipient_name', p.full_name, 'app_path', 'sgaa/#/') from profiles p where p.id = p_user and p.email <> '';
    end if;
  else
    update sgaa_alumni set status = 'declined', reviewed_by = auth.uid(), reviewed_name = coalesce(my_display_name(), ''),
           reviewed_at = now(), review_note = sgaa_text(p_note, 300), updated_at = now()
    where user_id = p_user;
  end if;
end;
$$;

-- its words and its switch, in Admin → Notifications like the others
update public.app_settings set value = jsonb_set(value, '{events,sgaa_joined}', '{"email": true, "teams": false}'::jsonb, true)
where key = 'notifications' and jsonb_typeof(value -> 'events') = 'object' and not (value -> 'events') ? 'sgaa_joined';
update public.app_settings set value = jsonb_set(value, '{templates,sgaa_joined}', jsonb_build_object('subject', 'You''re in: the Solar Gators Alumni page',
  'body', 'Hi {first_name}, you can now message the team, sign up for events and find other alumni.'), true)
where key = 'notifications' and jsonb_typeof(value -> 'templates') = 'object' and not (value -> 'templates') ? 'sgaa_joined';

-- ---- the Inbox ------------------------------------------------------------------------------------------------------------

do $$ begin
  if to_regprocedure('public.my_inbox_197()') is null then alter function public.my_inbox() rename to my_inbox_197; end if;
end $$;
/* What was there, and these two. */
create or replace function public.my_inbox()
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select my_inbox_197() || sgaa_waiting_inbox() || sponsor_thanks_inbox() $$;

-- ---- what an AI can do ----------------------------------------------------------------------------------------------------

create or replace function public.aix_sponsors_thanked(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$
declare v_id uuid := ai_sponsor(a ->> 'sponsor'); c sponsor_cards;
begin
  perform ai_team_only();
  perform sponsor_thanked(v_id, a -> 'undo' is distinct from 'true');
  select * into c from sponsor_cards where id = v_id;
  return jsonb_build_object('done', case when a -> 'undo' = 'true' then c.name || ' still has to be thanked.' else c.name || ' is marked thanked. Nothing was sent to them.' end, 'stage', (select label from ai_stages() where key = c.stage));
end;
$$;

do $patch$
declare p record; v text;
begin
  for p in select * from (values
    ('public.aix_sponsors_open(jsonb)', $x$'came_in_on', c.received_on,$x$, $x$'came_in_on', c.received_on, 'needs_thanks', case when c.thank_since is not null and (select kind from ai_stages() where key = c.stage) = 'received' then true end,$x$),
    ('public.ai_waiting(jsonb)', $x$'space_access', 'wiring_access')$x$, $x$'space_access', 'wiring_access', 'alum_join', 'thank')$x$),
    ('public.ai_waiting(jsonb)', $x$when 'join' then 'new people'$x$, $x$when 'join' then 'new people' when 'alum_join' then 'new alumni' when 'thank' then 'sponsor to thank'$x$),
    ('public.aix_outbox_ok(notification_outbox)', 'sgaa_confirm,sgaa_became}', 'sgaa_confirm,sgaa_became,sgaa_joined}')
    ) x(fn, was, becomes)
  loop
    v := replace(pg_get_functiondef(p.fn::regprocedure), E'\r', '');
    continue when strpos(v, p.becomes) > 0;   -- there already: run again after a failure
    if (length(v) - length(replace(v, p.was, ''))) / length(p.was) <> 1 then raise exception '%: this isn''t there once: %', p.fn, p.was; end if;
    execute replace(v, p.was, p.becomes);
  end loop;
end $patch$;

-- ---- who may call what ----------------------------------------------------------------------------------------------------

revoke execute on function public.save_sponsor_card(uuid, jsonb), public.sponsor_thanked(uuid, boolean), public.sponsor_thanks_inbox(), public.sgaa_waiting_inbox(),
  public.sgaa_review_alum(uuid, boolean, text), public.my_inbox(), public.my_inbox_197(), public.aix_sponsors_thanked(jsonb) from public, anon;
grant execute on function public.save_sponsor_card(uuid, jsonb), public.sponsor_thanked(uuid, boolean), public.sponsor_thanks_inbox(), public.sgaa_waiting_inbox(),
  public.sgaa_review_alum(uuid, boolean, text), public.my_inbox(), public.my_inbox_197(), public.aix_sponsors_thanked(jsonb) to authenticated;

select public.ai_abilities_add($a$[
 {"name":"sponsors_thanked","app":"sponsors","kind":"do","title":"Mark a sponsor thanked","description":"The person thanked a sponsor for what came in: the card moves to Thanked and the reminder ends. Sends nothing to the sponsor. \"undo\": not thanked after all.","words":"thank you thanks gratitude donation received","props":{"sponsor":{"type":"string","maxLength":200,"description":"Its name or id"},"undo":{"type":"boolean"}},"required":["sponsor"],"permissions":["sponsors.view","sponsors.edit"],"instead":"Only for people who see Sponsors.","about":"sponsor sponsor"}
]$a$);

select public.migration_done(198, '198_thank_and_let_in.sql');
