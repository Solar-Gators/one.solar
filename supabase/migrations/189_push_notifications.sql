select public.migration_begin(189);

-- =============================================================================
-- 189: push notifications, on phones and computers
-- =============================================================================
--
--   1. Push is a third way to send what email and Teams send, in the same outbox: the same log, tries, Retry and checks. One row per
--      device. On for the team from the start, with only requests to approve, event reminders and shifts ticked. Nobody gets one until
--      they turn it on for a phone or computer of their own, and an Admin can turn all of it off. While messages are off, so is push.
--   2. push_devices: where a browser can be reached. Nobody can read it, not even their own rows: push_state says what My account shows.
--      A person adds devices only for themselves, ten at most, and only addresses of Apple, Google, Mozilla and Microsoft.
--   3. push_keys: what signs the messages. The sender makes it the first time. Only the sender can read it.
--   4. Anything here may show on a locked screen: push_kinds says which words a kind may use. No amounts, comments or reasons, and
--      for an evaluation nothing at all. Whether the person may still see it is checked again right before sending.
--   5. claim_notifications never hands out a push: the sender from before this update would give it to Teams. The new one asks
--      claim_push, which doesn't wait for the limit of the Teams bot (187).
--   6. "Shifts and availability polls" is two kinds now: event_schedule (shifts) and event_poll. What was chosen carries over.
-- =============================================================================

-- ---- tables --------------------------------------------------------------------------------------------------------

create table if not exists public.push_devices (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  name       text not null default '',
  created_at timestamptz not null default now(),
  seen_at    timestamptz not null default now()   -- the person last had one.solar open on it, to the day (shared/push.js); 60 days of silence and it goes (claim_push)
);
create index if not exists push_devices_user on public.push_devices (user_id);
alter table public.push_devices enable row level security;
revoke all on public.push_devices from public, anon, authenticated;

create table if not exists public.push_keys (
  one         boolean primary key default true check (one),
  public_key  text not null,
  private_key jsonb not null,
  created_at  timestamptz not null default now()
);
alter table public.push_keys enable row level security;
revoke all on public.push_keys from public, anon, authenticated;

alter table public.profiles add column if not exists notify_push boolean not null default true;
alter table public.profiles add column if not exists push_asked boolean not null default false;   -- "Get a reminder on this phone?" was asked

alter table public.notification_outbox add column if not exists device_id uuid references public.push_devices(id) on delete set null;
create index if not exists notification_outbox_device on public.notification_outbox (device_id) where device_id is not null;
alter table public.notification_outbox drop constraint if exists notification_outbox_channel_check;
alter table public.notification_outbox add constraint notification_outbox_channel_check check (channel in ('email', 'teams', 'push'));

-- ---- what the team and each person chose so far --------------------------------------------------------------------

do $$
declare v jsonb := (select value from app_settings where key = 'notifications'); k text;
begin
  if v is null or jsonb_typeof(v) <> 'object' or v ? 'push' then return; end if;   -- a second run changes nothing
  -- updated_at, and by nobody: an Admin page that was open already can't save over it. Parts may be missing. Only push is added: whether messages go out at all, and which by email and Teams, stays as it is
  foreach k in array '{events,templates}'::text[] loop
    if jsonb_typeof(v -> k) is distinct from 'object' then v := v || jsonb_build_object(k, '{}'::jsonb); end if;
  end loop;
  if v -> 'events' ? 'event_schedule' then v := jsonb_set(v, '{events,event_poll}', v #> '{events,event_schedule}'); end if;
  -- written out, so the sender from before this update has words for it too
  v := jsonb_set(v, '{templates,event_poll}', coalesce(v #> '{templates,event_schedule}', '{"subject": "{what}", "body": "Hi {first_name}, {details}"}'));
  foreach k in array '{submitted,event_reminder,event_schedule}'::text[] loop
    v := jsonb_set(v, array['events', k], case when jsonb_typeof(v #> array['events', k]) = 'object' then v #> array['events', k] else '{}' end || '{"push": true}');
  end loop;
  update app_settings set value = v || '{"push": {"on": true}}', updated_at = now(), updated_by = null where key = 'notifications';
  update profiles set notify_events = notify_events || jsonb_build_object('event_poll', notify_events -> 'event_schedule')
  where notify_events ? 'event_schedule' and not notify_events ? 'event_poll';
end $$;

-- ---- words ---------------------------------------------------------------------------------------------------------

/** Every kind of push: its words until an Admin changes them, and the {words} it may use. EVENTS in orders/js/workflow.js says the same (tests/push.test.mjs). */
create or replace function public.push_kinds()
returns table(event text, title text, body text, words text[]) language sql immutable set search_path = public, pg_temp
as $$ values
  ('submitted', 'Needs your approval: {title}', 'Asked by {requester}', '{title,requester,request_number}'::text[]),
  ('approved', 'Approved: {title}', '', '{title,requester,request_number}'),
  ('ready_to_order', 'Ready to order: {title}', 'Asked by {requester}', '{title,requester,request_number}'),
  ('changes_requested', 'Changes requested: {title}', 'Open it to see what to change.', '{title,requester,request_number}'),
  ('rejected', 'Rejected: {title}', 'Open it to see why.', '{title,requester,request_number}'),
  ('cancelled', 'Cancelled: {title}', 'Open it to see why.', '{title,requester,request_number}'),
  ('ordered', 'Ordered: {title}', '', '{title,requester,request_number}'),
  ('received', 'Arrived: {title}', '', '{title,requester,request_number}'),
  ('purchase_step', '{step}: {title}', '', '{title,requester,request_number,step}'),
  ('items_changed', 'Items changed: {title}', 'Open it to see what changed.', '{title,requester,request_number}'),
  ('request_update', '{status}: {title}', 'You watch this request.', '{title,requester,request_number,status}'),
  ('sponsor_update', '{sponsor}', '{what}', '{sponsor,what}'),
  ('project_update', '{what}', '{key}', '{what,key}'),
  ('eval_update', 'You have an update', '', '{}'),
  ('event_invite', '{what}', '{when}', '{what,when,where}'),
  ('event_reminder', '{event} at {time}', '{where}', '{event,when,time,where}'),
  ('event_schedule', '{what}', '{when}', '{what,when,where}'),
  ('event_poll', '{what}', '{when}', '{what,when,where}'),
  ('sgaa_message', 'New message on the Alumni page', 'From {from_kind}', '{from_kind}'),
  ('test', 'It works', 'Push notifications from one.solar look like this.', '{}')
$$;
revoke execute on function public.push_kinds() from public, anon, authenticated;
/** One kind, for who changes the team's messages (through an AI: aix_admin_message_shows runs as the person). */
create or replace function public.push_kind(p_event text)
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$ select to_jsonb(k) from push_kinds() k where k.event = p_event and has_permission('site.admin') $$;
revoke execute on function public.push_kind(text) from public, anon;
grant execute on function public.push_kind(text) to authenticated;

/** "Thu, Nov 12, 4 PM to 6 PM" */
create or replace function public.push_when(p_from timestamptz, p_to timestamptz, p_tz text default 'America/New_York')
returns text language sql stable set search_path = public, pg_temp
as $$
  select to_char(p_from at time zone z, 'FMDy, FMMon FMDD, ') || replace(to_char(p_from at time zone z, 'FMHH12:MI AM'), ':00', '')
    || case when p_to > p_from and (p_to at time zone z)::date = (p_from at time zone z)::date then ' to ' || replace(to_char(p_to at time zone z, 'FMHH12:MI AM'), ':00', '') else '' end
  from (select coalesce(p_tz, 'America/New_York') as z) t;
$$;
/** What a push may say about an event, and what it takes to see later if it's still true. */
create or replace function public.push_event(e public.ev_events, p_tz text default 'America/New_York')
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  select jsonb_build_object('event', e.title, 'when', push_when(e.starts_at, e.ends_at, p_tz), 'time', replace(to_char(e.starts_at at time zone coalesce(p_tz, 'America/New_York'), 'FMHH12:MI AM'), ':00', ''),
    'where', coalesce(evx_card(e, '', p_tz) ->> 'place', ''), 'event_id', e.id, 'starts_at', e.starts_at);
$$;
revoke execute on function public.push_when(timestamptz, timestamptz, text), public.push_event(public.ev_events, text) from public, anon, authenticated;

-- ---- queueing ------------------------------------------------------------------------------------------------------

/** Is push on for the team at all? */
create or replace function public.push_on()
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select coalesce((select value -> 'enabled' = 'true' and value -> 'push' -> 'on' = 'true' from app_settings where key = 'notifications'), false) $$;

/** Does the team send this kind as a push, and does this person take it? */
create or replace function public.push_wanted(p_user uuid, p_event text)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select push_on() and coalesce((select value -> 'events' -> p_event -> 'push' = 'true' from app_settings where key = 'notifications'), false)
    and exists (select 1 from profiles where id = p_user and notify_push and (notify_events -> p_event -> 'push') is distinct from 'false');
$$;

/** Queues one message for every device of these people. Only the words this kind may use are kept, so nothing else can ever be shown. */
create or replace function public.push_to(p_users uuid[], p_event text, p_payload jsonb, p_request uuid default null, p_eval uuid default null, p_about uuid default null)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_words text[] := (select k.words from push_kinds() k where k.event = p_event);
begin
  if v_words is null or not push_on() then return; end if;
  v_words := v_words || '{app_path,event_id,starts_at,item_id,kind}'::text[];
  insert into notification_outbox (event, request_id, recipient_id, email, channel, about_eval, about_id, device_id, payload)
  select p_event, p_request, p.id, p.email, 'push', p_eval, p_about, d.id,
    coalesce((select jsonb_object_agg(k, v) from jsonb_each(p_payload) x(k, v) where k = any(v_words)), '{}') || jsonb_build_object('recipient_id', p.id, 'device', d.name)
  from profiles p join push_devices d on d.user_id = p.id
  where p.id = any(p_users) and is_member(p.id) and push_wanted(p.id, p_event)
  order by p.id, d.created_at;
end;
$$;
revoke execute on function public.push_on() from public, anon;
grant execute on function public.push_on() to authenticated;
revoke execute on function public.push_wanted(uuid, text), public.push_to(uuid[], text, jsonb, uuid, uuid, uuid) from public, anon, authenticated;

-- ---- the same functions as before, each with push next to email and Teams ------------------------------------------

/** Messages about a request. */
create or replace function public.enqueue_notification(p_event text, p_request_id uuid, p_recipients uuid[])
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_settings jsonb := (select value from app_settings where key = 'notifications');
  v_ev       jsonb := v_settings -> 'events' -> p_event;
  v_payload  jsonb;
  v_person   profiles;
  v_cancel   request_events;
  v_edit     request_events;
begin
  if v_settings is null or (v_settings -> 'enabled') is distinct from 'true'::jsonb or v_ev is null then return; end if;
  if (v_ev -> 'email') is distinct from 'true'::jsonb and (v_ev -> 'teams') is distinct from 'true'::jsonb and (v_ev -> 'push') is distinct from 'true'::jsonb then return; end if;

  select * into v_cancel from request_events
  where request_id = p_request_id and kind = 'cancelled' order by id desc limit 1;
  if p_event = 'items_changed' then
    select * into v_edit from request_events
    where request_id = p_request_id and kind = 'items_edited' order by id desc limit 1;
  end if;

  select jsonb_build_object(
      'request_number', r.request_number, 'title', r.title, 'requester', r.requester,
      'status', request_state(r), 'season', r.season, 'total', request_total(r.id),
      'vendor', (select string_agg(distinct nullif(vendor, ''), ', ') from request_items i where i.request_id = r.id),
      'comment', case when v_edit.id is not null then v_edit.note
                      when r.status = 'Cancelled' then coalesce(v_cancel.note, '')
                      else coalesce((select comment from approvals a where a.request_id = r.id order by created_at desc limit 1), '') end,
      'approver', case when v_edit.id is not null then v_edit.actor_name
                       when r.status = 'Cancelled' then coalesce(v_cancel.actor_name, '')
                       else coalesce((select approver from approvals a where a.request_id = r.id order by created_at desc limit 1), '') end,
      'changes', case when v_edit.id is not null then array_to_string(v_edit.changes, chr(10)) else '' end,
      'ticket', coalesce((select department_order_number from order_information o where o.request_id = r.id), ''),
      'where', coalesce((select received_notes from order_information o where o.request_id = r.id), ''),
      'received_by', coalesce((select p.full_name from order_information o join profiles p on p.id = o.received_by where o.request_id = r.id), ''),
      'rule', coalesce(r.approval_plan ->> 'rule', ''))
    into v_payload
  from requests r where r.id = p_request_id;

  perform push_to(array_remove(p_recipients, auth.uid()), p_event, v_payload || jsonb_build_object('title', coalesce(nullif(v_payload ->> 'title', ''), v_payload ->> 'request_number'),
    'app_path', 'orders/#/requests/' || (v_payload ->> 'request_number')), p_request_id);

  for v_person in
    select * from profiles where id = any(p_recipients) and id is distinct from auth.uid()
  loop
    if (v_ev -> 'email') = 'true'::jsonb and v_person.notify_email
       and (v_person.notify_events -> p_event -> 'email') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, request_id, recipient_id, email, channel, payload)
      values (p_event, p_request_id, v_person.id, v_person.email, 'email', v_payload || jsonb_build_object('recipient_name', v_person.full_name, 'yours', v_person.id is not distinct from (select created_by from requests where id = p_request_id)));
    end if;
    if (v_ev -> 'teams') = 'true'::jsonb and v_person.notify_teams
       and (v_person.notify_events -> p_event -> 'teams') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, request_id, recipient_id, email, channel, payload)
      values (p_event, p_request_id, v_person.id, v_person.email, 'teams', v_payload || jsonb_build_object('recipient_name', v_person.full_name, 'yours', v_person.id is not distinct from (select created_by from requests where id = p_request_id)));
    end if;
  end loop;
end;
$$;

/** News on a sponsor's card. A push says what kind of news, never the note itself. */
create or replace function public.notify_sponsor_watchers(p_card uuid, p_what text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_settings jsonb := (select value from app_settings where key = 'notifications');
  v_ev       jsonb := v_settings -> 'events' -> 'sponsor_update';
  v_card     sponsor_cards;
  v_payload  jsonb;
  v_person   profiles;
begin
  if v_settings is null or (v_settings -> 'enabled') is distinct from 'true'::jsonb or v_ev is null then return; end if;
  select * into v_card from sponsor_cards where id = p_card;
  v_payload := jsonb_build_object(
    'sponsor', v_card.name, 'stage', sponsor_stage_label(v_card.stage), 'what', p_what,
    'actor', coalesce(my_display_name(), 'Someone'), 'amount', v_card.amount, 'kind', v_card.kind,
    'path', '/sponsors/' || v_card.id);
  perform push_to(array(select user_id from sponsor_watchers where card_id = p_card and user_id is distinct from auth.uid()), 'sponsor_update', jsonb_build_object(
    'sponsor', v_card.name, 'what', case when p_what like 'new note:%' then 'New note' when p_what like 'contacted them%' then 'Somebody contacted them' else upper(left(p_what, 1)) || substr(p_what, 2) end,
    'app_path', 'sponsors/#/sponsors/' || v_card.id));
  for v_person in
    select p.* from profiles p join sponsor_watchers w on w.user_id = p.id
    where w.card_id = p_card and p.id is distinct from auth.uid()
  loop
    if (v_ev -> 'email') = 'true'::jsonb and v_person.notify_email
       and (v_person.notify_events -> 'sponsor_update' -> 'email') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, recipient_id, email, channel, payload)
      values ('sponsor_update', v_person.id, v_person.email, 'email', v_payload || jsonb_build_object('recipient_name', v_person.full_name));
    end if;
    if (v_ev -> 'teams') = 'true'::jsonb and v_person.notify_teams
       and (v_person.notify_events -> 'sponsor_update' -> 'teams') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, recipient_id, email, channel, payload)
      values ('sponsor_update', v_person.id, v_person.email, 'teams', v_payload || jsonb_build_object('recipient_name', v_person.full_name));
    end if;
  end loop;
end;
$$;

/** News about an evaluation. A push has no word about it, so it's given none. */
create or replace function public.notify_eval(p_eval uuid, p_kind text, p_recipients uuid[])
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_settings jsonb := (select value from app_settings where key = 'notifications');
  v_ev       jsonb := v_settings -> 'events' -> 'eval_update';
  e          evals;
  s          jsonb;
  v_type     text;
  v_sem      text;
  v_actor    text := coalesce(my_display_name(), 'Someone');
  v_when     text;
  v_what     text;
  v_details  text;
  v_path     text;
  v_payload  jsonb;
  v_person   profiles;
  v_seen     text;
  v_eval     uuid;   -- 174: which evaluation it is about, and whose. A self-eval's messages say nothing about one.
  v_about    uuid;
begin
  if v_settings is null or (v_settings -> 'enabled') is distinct from 'true'::jsonb or v_ev is null then return; end if;
  select * into e from evals where id = p_eval;
  if e.id is null then return; end if;
  s := coalesce(e.type_settings, eval_default_settings());
  if e.kind <> 'self' then v_eval := e.id; v_about := coalesce(eval_subject_account(e), e.member_id); end if;
  if (s -> 'notify' ->> case p_kind when 'self_submitted' then 'submitted' else p_kind end) is distinct from 'true' then return; end if;
  v_type := coalesce((select name from eval_types where id = e.type_id), 'Solar Evals');
  v_sem := coalesce(nullif(e.semester, ''), 'this semester');
  v_seen := s -> 'visibility' -> 'eval' ->> 'subject';
  v_when := to_char(e.meeting_at at time zone 'America/New_York', 'FMDay, FMMonth FMDD "at" FMHH12:MI AM');
  v_path := 'evals/#/evals/' || e.id;

  if p_kind = 'self_submitted' then
    v_what := e.member_name || '''s self-eval is in';
    v_details := e.member_name || ' submitted their self-evaluation for ' || v_sem || '. Fill out your eval for them'
      || case s -> 'visibility' -> 'answers' ->> 'evaluator'
           when 'submitted' then '; their answers are on it.'
           when 'final' then '; you''ll see their answers once yours is finished.'
           else '.' end;
    v_path := 'evals/#/evals';
  elsif p_kind = 'input' then
    v_what := 'Your input on ' || e.member_name || '''s eval';
    v_details := v_actor || ' is writing ' || e.member_name || '''s ' || v_type || ' for ' || v_sem || ' and would like your input as '
      || lower(eval_lbl(s, 'input')) || '.'
      || case when s -> 'visibility' -> 'eval' ->> 'input' = 'draft'
              then ' You can read it in Solar Evals as they write it' || case when (s -> 'input' ->> 'notes')::boolean then ', and leave them notes' else '' end || '.'
              else ' Talk to them before they finish it.' end;
  elsif p_kind = 'finished' then
    v_what := case when v_seen = 'final' then 'Your evaluation is ready' else 'Your evaluation is complete' end;
    v_details := v_actor || ' finished your ' || v_type || ' for ' || v_sem || '.'
      || case when v_seen = 'final' then ' You can read it now' || case when (s ->> 'comments')::boolean then ', and add your own comments' else '' end || '.'
              when (s ->> 'meeting')::boolean then ' You''ll have a meeting to go over it; you''ll get the time and place.'
              else '' end;
    if v_seen <> 'final' then v_path := 'evals/#/evals'; end if;
  elsif p_kind = 'meeting' then
    v_what := 'Eval meeting: ' || v_when;
    v_details := v_actor || ' scheduled your eval meeting for ' || v_when
      || case when e.meeting_place <> '' then ' (' || e.meeting_place || ')' else '' end || '.';
    if e.kind <> 'self' and v_seen <> 'final' then v_path := 'evals/#/evals'; end if;
  elsif p_kind = 'shared' then
    v_what := 'Your evaluation is ready';
    v_details := v_actor || ' shared your ' || coalesce(nullif(e.semester, ''), '') || ' evaluation. You can read it'
      || case when e.self_eval_id is not null then ' next to your self-evaluation' else '' end
      || case when (s ->> 'comments')::boolean then ', and add your own comments' else '' end || '.';
  else
    return;
  end if;

  v_payload := jsonb_build_object(
    'what', v_what, 'details', regexp_replace(v_details, '\s+', ' ', 'g'), 'actor', v_actor,
    'member', e.member_name, 'semester', e.semester, 'app_path', v_path);
  perform push_to(array_remove(p_recipients, auth.uid()), 'eval_update', jsonb_build_object('app_path', v_path, 'kind', p_kind) || case when p_kind = 'meeting' then jsonb_build_object('starts_at', e.meeting_at) else '{}' end, null, v_eval, v_about);

  for v_person in
    select * from profiles where id = any(p_recipients) and id is distinct from auth.uid()
  loop
    if (v_ev -> 'email') = 'true'::jsonb and v_person.notify_email
       and (v_person.notify_events -> 'eval_update' -> 'email') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, recipient_id, email, channel, about_eval, about_id, payload)
      values ('eval_update', v_person.id, v_person.email, 'email', v_eval, v_about, v_payload || jsonb_build_object('recipient_name', v_person.full_name));
    end if;
    if (v_ev -> 'teams') = 'true'::jsonb and v_person.notify_teams
       and (v_person.notify_events -> 'eval_update' -> 'teams') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, recipient_id, email, channel, about_eval, about_id, payload)
      values ('eval_update', v_person.id, v_person.email, 'teams', v_eval, v_about, v_payload || jsonb_build_object('recipient_name', v_person.full_name));
    end if;
  end loop;
end;
$$;

/** Workbench's messages. Push goes by the same one choice per kind as email and Teams. */
create or replace function public.pmx_notify(p_users uuid[], p_kind text, p_item uuid, p_title text, p_body text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_item     pm_items;
  v_settings jsonb := (select value from app_settings where key = 'notifications');
  v_ev       jsonb := v_settings -> 'events' -> 'project_update';
  v_actor    text := coalesce(my_display_name(), 'one.solar');
  v_person   profiles;
  v_pref     jsonb;
  v_payload  jsonb;
  v_quiet    boolean := coalesce(current_setting('pm.quiet', true), '') = '1';
  v_system   boolean := coalesce(current_setting('pm.system', true), '') = '1';   -- a timed reminder: nobody "did" it
begin
  if v_system then v_actor := 'one.solar'; end if;
  p_body := os_plain_text(p_body);
  select * into v_item from pm_items where id = p_item;
  if v_item.id is null then return; end if;
  v_payload := jsonb_build_object('what', v_item.key || ': ' || p_title, 'details', regexp_replace(p_body, '\s+', ' ', 'g'),
    'actor', v_actor, 'app_path', 'projects/#/projects/item/' || v_item.key);
  for v_person in
    select pr.* from profiles pr where pr.id = any(p_users) and (v_system or pr.id is distinct from auth.uid())
      and 'view' = any(pmx_caps_for(v_item.project_id, pr.id))
  loop
    v_pref := coalesce((select notify -> p_kind from pm_prefs where user_id = v_person.id), '{}');
    if (v_pref -> 'inapp') is distinct from 'false'::jsonb then
      update pm_notifications set title = p_title, body = p_body, actor_name = v_actor, created_at = now()
      where id = (select id from pm_notifications where user_id = v_person.id and item_id = p_item and kind = p_kind
                    and read_at is null and batch is null and created_at > now() - interval '10 minutes' order by id desc limit 1);
      if not found then
        insert into pm_notifications (user_id, project_id, item_id, kind, title, body, actor_name)
        values (v_person.id, v_item.project_id, p_item, p_kind, p_title, p_body, v_actor);
      end if;
    end if;
    -- Email / Teams: not for bulk edits, and only the kinds that ask something of the person unless they opted in.
    if v_quiet or v_settings is null or (v_settings -> 'enabled') is distinct from 'true'::jsonb or v_ev is null then continue; end if;
    if (v_pref -> 'email') = 'false'::jsonb then continue; end if;
    if p_kind not in ('assigned', 'mentioned', 'review', 'due', 'dependency', 'automation') and (v_pref -> 'email') is distinct from 'true'::jsonb then continue; end if;
    perform push_to(array[v_person.id], 'project_update', jsonb_build_object('what', case when p_kind = 'automation' then 'From a rule: ' || v_item.title else p_title end, 'key', v_item.key,
      'item_id', p_item, 'kind', p_kind, 'app_path', 'projects/#/projects/item/' || v_item.key));
    if (v_ev -> 'email') = 'true'::jsonb and v_person.notify_email
       and (v_person.notify_events -> 'project_update' -> 'email') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, recipient_id, email, channel, payload)
      values ('project_update', v_person.id, v_person.email, 'email', v_payload || jsonb_build_object('recipient_name', v_person.full_name));
    end if;
    if (v_ev -> 'teams') = 'true'::jsonb and v_person.notify_teams
       and (v_person.notify_events -> 'project_update' -> 'teams') is distinct from 'false'::jsonb then
      insert into notification_outbox (event, recipient_id, email, channel, payload)
      values ('project_update', v_person.id, v_person.email, 'teams', v_payload || jsonb_build_object('recipient_name', v_person.full_name));
    end if;
  end loop;
end;
$$;

/** An alum writes to somebody on the team (or the other way round). */
create or replace function public.sgaa_send_message(p_contact uuid, p_need uuid, p_subject text, p_body text)
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_me       profiles;
  v_to       profiles;
  v_contact  sgaa_contacts;
  v_need     sgaa_needs;
  v_id       uuid;
  v_settings jsonb := (select value from app_settings where key = 'notifications');
  v_ev       jsonb := v_settings -> 'events' -> 'sgaa_message';
  v_mail     boolean := false;
begin
  perform sgaa_require_insider();
  if length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Write a message first.'; end if;
  if length(p_body) > 5000 then raise exception 'That message is too long (5,000 characters at most).'; end if;
  if (select count(*) from sgaa_messages where from_id = auth.uid() and created_at > now() - interval '1 hour') >= 5
     or (select count(*) from sgaa_messages where from_id = auth.uid() and created_at > now() - interval '1 day') >= 20 then
    raise exception 'You''ve sent a lot of messages recently. Please wait a little before sending more.';
  end if;
  select * into v_me from profiles where id = auth.uid();
  select * into v_need from sgaa_needs where id = p_need and status in ('open', 'met');
  select * into v_contact from sgaa_contacts where id = coalesce(p_contact, v_need.contact_id) and active;
  if v_contact.id is null then raise exception 'Choose who to contact.'; end if;
  select * into v_to from profiles where id = v_contact.user_id;
  if v_to.id is null or not is_member(v_to.id) then raise exception 'That person isn''t a contact anymore. Choose someone else.'; end if;

  insert into sgaa_messages (from_id, from_name, from_email, contact_id, to_id, to_name, need_id, need_title, subject, body)
  values (v_me.id, coalesce(nullif(v_me.full_name, ''), v_me.email), v_me.email, v_contact.id, v_to.id, v_to.full_name,
          v_need.id, coalesce(v_need.title, ''),
          coalesce(nullif(sgaa_text(p_subject, 150), ''), nullif(v_need.title, ''), 'A message from an alum'),
          trim(p_body))
  returning id into v_id;

  if v_settings is not null and (v_settings -> 'enabled') = 'true'::jsonb
     and (v_ev -> 'email') is distinct from 'false'::jsonb then   -- on unless an Admin turned it off
    insert into notification_outbox (event, recipient_id, email, channel, payload)
    values ('sgaa_message', v_to.id, v_to.email, 'email', jsonb_build_object(
      'recipient_name', v_to.full_name,
      'from_name', coalesce(nullif(v_me.full_name, ''), v_me.email),
      'from_kind', case when sgaa_is_alum() then 'an alum' else 'the team' end,
      'reply_to', v_me.email,
      'what', (select subject from sgaa_messages where id = v_id),
      'need', coalesce(v_need.title, ''),
      'details', trim(p_body),
      'app_path', 'sgaa/#/messages'));
    v_mail := true;
  end if;
  perform push_to(array[v_to.id], 'sgaa_message', jsonb_build_object('from_kind', case when sgaa_is_alum() then 'an alum' else 'the team' end, 'app_path', 'sgaa/#/messages'));
  update sgaa_messages set emailed = v_mail where id = v_id;
  return v_id;
end;
$$;

/**
 * Shifts and polls: event_poll when it's about a poll, event_schedule for everything else (both were event_schedule until now).
 * A push says when the shift is, not the whole sentence, which may have somebody's reason in it. So the shift is looked up by
 * the name and the time that are in the message.
 */
create or replace function public.evx_notify(p_users uuid[], p_what text, p_details text, p_path text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_channel text;
  v_kind text := case when p_path like '%/poll/%' or p_path like '%/e/%' then 'event_poll' else 'event_schedule' end;   -- /e/: what a poll decided
  v_push jsonb := '{}';
  e ev_events;
  v_tz text;
begin
  foreach v_channel in array '{email,teams}'::text[] loop
    continue when not evx_sends(v_kind, v_channel);
    insert into notification_outbox (event, recipient_id, email, channel, payload)
    select v_kind, p.id, p.email, v_channel, jsonb_build_object('recipient_name', p.full_name, 'what', p_what, 'details', p_details,
      'actor', coalesce(my_display_name(), ''), 'app_path', p_path)
    from profiles p where p.id = any(p_users) and p.id is distinct from auth.uid() and is_member(p.id) and evx_takes(p, v_kind, v_channel);
  end loop;

  if not push_on() then return; end if;
  if p_path like '%/e/%' then
    select * into e from ev_events where id = substring(p_path from '/e/([0-9a-f-]{36})$')::uuid;
    if e.id is not null then v_push := push_event(e) || jsonb_build_object('what', 'It''s decided: ' || e.title); end if;
  elsif v_kind = 'event_schedule' then
    select x.* into e from ev_events x left join ev_schedules s on s.id = x.schedule_id
    where x.kind = 'shift' and x.starts_at > now() - interval '1 day' and right(p_what, length(x.title) + 1) = ' ' || x.title and position(evx_when(x.starts_at, s.tz) in p_details) > 0
    order by position(evx_when(x.starts_at, s.tz) in p_details) desc, x.updated_at desc limit 1;
    if e.id is not null then
      select tz into v_tz from ev_schedules where id = e.schedule_id;
      v_push := push_event(e, v_tz);
      if p_what like 'Shift moved: %' then v_push := v_push || jsonb_build_object('when', 'Now ' || (v_push ->> 'when') || '. Can you still make it?');
      elsif p_what ~ '^(Shift cancelled|Taken off a shift): ' then v_push := v_push || jsonb_build_object('when', 'It was ' || (v_push ->> 'when') || '.'); end if;
    end if;
  end if;
  perform push_to(array_remove(p_users, auth.uid()), v_kind, jsonb_build_object('what', p_what, 'app_path', p_path) || v_push);
end;
$$;

/** Invitations, and what happens to the event after. */
create or replace function public.evx_invite_mail(p_users uuid[], p_what text, p_details text, p_path text, p_more jsonb DEFAULT '{}'::jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_channel text;
begin
  foreach v_channel in array '{email,teams}'::text[] loop
    continue when not evx_sends('event_invite', v_channel);
    insert into notification_outbox (event, recipient_id, email, channel, payload)
    select 'event_invite', p.id, p.email, v_channel, case v_channel when 'teams' then p_more else p_more - 'card' end || jsonb_build_object('recipient_name', p.full_name,
      'recipient_id', p.id, 'what', p_what, 'details', p_details, 'actor', coalesce(my_display_name(), ''), 'app_path', p_path)
    from profiles p where p.id = any(p_users) and p.id is distinct from auth.uid() and is_member(p.id) and evx_takes(p, 'event_invite', v_channel)
    order by p.id;
  end loop;
  perform push_to(array_remove(p_users, auth.uid()), 'event_invite',
    coalesce((select push_event(e) from ev_events e where e.id = substring(p_path from '/e/([0-9a-f-]{36})$')::uuid), '{}') || jsonb_build_object('what', p_what, 'app_path', p_path));
end;
$$;

/** The reminders: an hour before an event, a day before a shift. */
create or replace function public.evx_remind(p_event uuid, p_users uuid[], p_kind text, p_channels text[], p_what text, p_details text, p_path text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  e ev_events;
  v_tz text;
  v_person profiles;
  v_channel text;
begin
  select * into e from ev_events where id = p_event;
  select tz into v_tz from ev_schedules where id = e.schedule_id;
  perform push_to(p_users, p_kind, push_event(e, v_tz) || jsonb_build_object('what', p_what, 'app_path', p_path));
  foreach v_channel in array p_channels loop
    continue when not evx_sends(p_kind, v_channel);
    for v_person in select * from profiles where id = any(p_users) and is_member(id) order by id loop
      if evx_takes(v_person, p_kind, v_channel) then
        insert into notification_outbox (event, recipient_id, email, channel, payload)
        values (p_kind, v_person.id, v_person.email, v_channel, jsonb_build_object(
          'recipient_name', v_person.full_name, 'recipient_id', v_person.id, 'what', p_what, 'details', p_details,
          'actor', '', 'app_path', p_path, 'event_id', p_event, 'starts_at', e.starts_at)
          || case when v_channel = 'teams' and p_kind = 'event_schedule' then jsonb_build_object('card', evx_card(e, 'You''re on this shift. Can''t make it? Give it to someone in Events.', v_tz)) else '{}' end);
      end if;
    end loop;
  end loop;
end;
$$;

/** Several changes an AI made in one go are one message per person, each way, and per device. */
create or replace function public.ai_many_tell()
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare g record;
begin
  if ai_client() is null then return; end if;
  update pm_notifications n set batch = x.batch from (
    select id, min(id) over w as batch, count(*) over w as n from pm_notifications
    where created_at = now() and read_at is null and kind in ('status', 'dependency', 'automation', 'mentioned')
    window w as (partition by user_id, kind, case when kind <> 'mentioned' then project_id end)) x where x.id = n.id and x.n > 1;
  for g in select recipient_id, channel, device_id, event, min(id) as id, count(*) as n, array_agg(id) as ids, string_agg(distinct payload ->> 'sponsor', ', ') as names, string_agg(payload ->> 'details', ' ' order by id) as said,
      jsonb_agg(jsonb_strip_nulls(jsonb_build_object('app_path', payload -> 'app_path', 'item_id', payload -> 'item_id', 'event_id', payload -> 'event_id', 'starts_at', payload -> 'starts_at', 'kind', payload -> 'kind', 'what', payload -> 'what')) order by id) as each from notification_outbox
    where created_at = now() and status = 'pending' and event in ('sponsor_update', 'event_schedule', 'event_poll', 'project_update') group by recipient_id, channel, device_id, event having count(*) > 1 loop
    update notification_outbox set payload = case when g.channel = 'push' then (payload - array['when', 'where', 'time', 'event', 'key', 'item_id', 'event_id', 'starts_at', 'kind']) || jsonb_build_object('each', g.each) || case g.event
        when 'sponsor_update' then jsonb_build_object('sponsor', g.n || ' sponsors', 'what', left('Changes on ' || g.names, 200), 'app_path', 'sponsors/#/sponsors')
        when 'project_update' then jsonb_build_object('what', g.n || ' changes in Workbench', 'app_path', 'inbox/')
        else jsonb_build_object('what', g.n || case g.event when 'event_poll' then ' polls' else ' changes to shifts' end, 'app_path', 'events/#/events') end
      when g.event = 'sponsor_update' then (payload - array['stage', 'amount', 'kind']) || jsonb_build_object('sponsor', g.n || ' sponsors', 'what', left('changes on ' || g.names, 600), 'path', '/sponsors')
      else payload || jsonb_build_object('what', g.n || case g.event when 'event_schedule' then ' changes to shifts' when 'event_poll' then ' polls' else ' changes in Workbench' end, 'details', left(g.said, 3000)) end where id = g.id;
    delete from notification_outbox where id = any(g.ids) and id <> g.id;
  end loop;
end;
$$;

/** 187's; new: never a push (claim_push does those), and polls are a kind of their own. */
create or replace function public.claim_notifications(p_limit integer)
returns SETOF notification_outbox language plpgsql security definer set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  r notification_outbox;
  -- messages about events to Teams: no more for now, once twenty of any kind went there in the last 5 minutes
  v_full boolean := (select count(*) >= 20 from notification_outbox where channel = 'teams' and claimed_at > now() - interval '5 minutes');
begin
  update notification_outbox o set status = 'cancelled', error = 'No longer waiting for approval when it was due.'
  from requests r
  where o.status = 'pending' and o.event = 'submitted' and o.request_id = r.id
    and (r.status <> 'Submitted' or coalesce((r.approval_plan ->> 'submitted_at')::timestamptz, o.created_at) > o.created_at);

  -- a new try, but it stopped being true while it waited (a first try goes out as it always did)
  update notification_outbox set status = 'cancelled', error = left('Not sent again: ' || notification_outdated(event, request_id, payload), 1000)
  where status = 'pending' and attempts > 0 and send_after <= now() and notification_outdated(event, request_id, payload) <> '';

  -- an event's reminder is only worth sending while the event is still at that time, the first try too; on Teams the others may have waited as well
  update notification_outbox set status = 'cancelled', error = left('Not sent: ' || notification_outdated(event, request_id, payload), 1000)
  where status = 'pending' and (event = 'event_reminder' or channel = 'teams' and event in ('event_invite', 'event_schedule', 'event_poll')) and send_after <= now() and notification_outdated(event, request_id, payload) <> '';

  update notification_outbox set status = 'failed', failed_at = case when event <> 'test' then now() end,
    error = left('Not sent: more than a day had passed.' || case when error <> '' then ' The last problem was: ' || error else '' end, 1000)
  where status = 'pending' and greatest(due_at, retried_at) < now() - interval '1 day';

  -- cut off: the new sender had one message out, so that one is in doubt; the old one had up to 25, and they go out again
  update notification_outbox set status = 'pending', send_after = now()
  where status = 'sending' and claimed_at < now() - interval '10 minutes' and coalesce(claimed_with, 25) > 1 and attempts < 5;
  update notification_outbox set status = 'failed', failed_at = case when event <> 'test' then now() end, maybe_arrived = true,
    error = 'The sender stopped before it could confirm this one.'
  where status = 'sending' and claimed_at < now() - interval '10 minutes';

  for r in
  update notification_outbox set status = 'sending', attempts = attempts + 1, claimed_at = now(), claimed_with = p_limit
  where id in (
    select id from notification_outbox
    where channel <> 'push' and status = 'pending' and send_after <= now() and not (v_full and channel = 'teams' and event in ('event_invite', 'event_schedule', 'event_poll', 'event_reminder'))
    -- those after everything else, the reminders first
    order by case when channel <> 'teams' then 0 when event = 'event_reminder' then 1 when event in ('event_invite', 'event_schedule', 'event_poll') then 2 else 0 end, id limit p_limit
    for update skip locked)
  returning *
  loop
    -- The Teams link of the event a reminder is about, for the sender only: the log of messages never has it.
    if r.payload ? 'event_id' then
      r.payload := r.payload || jsonb_build_object('join_link', coalesce((select e.teams_link from ev_events e join ev_invitees i on i.event_id = e.id
        where e.id = (r.payload ->> 'event_id')::uuid and i.user_id = r.recipient_id and e.cancelled_at is null), ''));
    end if;
    return next r;
  end loop;
end;
$$;

/** A test message to yourself. A push goes to every device of yours, also before it's on for the team. */
create or replace function public.queue_test_notification(p_channel text)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_me profiles;
begin
  perform require_permission('site.admin');
  select * into v_me from profiles where id = auth.uid();
  if p_channel = 'push' then
    if not exists (select 1 from push_devices where user_id = v_me.id) then raise exception 'Turn on push notifications on this phone or computer first, in My account.'; end if;
    insert into notification_outbox (event, recipient_id, email, channel, device_id, payload)
    select 'test', v_me.id, v_me.email, 'push', d.id, jsonb_build_object('recipient_id', v_me.id, 'device', d.name, 'app_path', 'account/#/account') from push_devices d where d.user_id = v_me.id;
    return;
  end if;
  if p_channel not in ('email', 'teams') then raise exception 'Channel must be email, teams or push.'; end if;
  insert into notification_outbox (event, request_id, recipient_id, email, channel, payload)
  values ('test', null, v_me.id, v_me.email, p_channel, jsonb_build_object('recipient_name', v_me.full_name));
end;
$$;

/** Which messages I get, one by one. */
create or replace function public.update_my_notification_events(p_events jsonb)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_clean jsonb;
begin
  if auth.uid() is null then raise exception 'You must be signed in.'; end if;
  if jsonb_typeof(coalesce(p_events, '{}')) <> 'object' then raise exception 'Choices must be a JSON object.'; end if;
  -- Keep only known events and true/false per channel.
  select coalesce(jsonb_object_agg(e.key, jsonb_strip_nulls(jsonb_build_object(
           'email', case when jsonb_typeof(e.value -> 'email') = 'boolean' then e.value -> 'email' end,
           'teams', case when jsonb_typeof(e.value -> 'teams') = 'boolean' then e.value -> 'teams' end,
           'push', case when jsonb_typeof(e.value -> 'push') = 'boolean' then e.value -> 'push' end,
           'inbox', case when jsonb_typeof(e.value -> 'inbox') = 'boolean' then e.value -> 'inbox' end))), '{}')
    into v_clean
  from jsonb_each(coalesce(p_events, '{}')) e
  where e.key in ('submitted', 'approved', 'ready_to_order', 'changes_requested', 'rejected', 'cancelled', 'ordered', 'received', 'purchase_step',
                  'items_changed', 'request_update', 'sponsor_update', 'project_update', 'eval_update', 'event_invite', 'event_schedule', 'event_poll', 'event_reminder', 'sgaa_message')
    and jsonb_typeof(e.value) = 'object';
  update profiles set notify_events = v_clean where id = auth.uid();
end;
$$;

-- ---- an AI: the same choices, never a device --------------------------------------------------------------------------

create or replace function public.aix_message_team(p_key text, p_channel text, p_default boolean)
returns boolean language sql stable set search_path = public, pg_temp
as $$ select case when not ai_team_only() then null when p_channel = 'push' then push_on() and coalesce((value -> 'events' -> p_key -> 'push') = 'true', false) when p_channel not in ('email', 'teams') then true when p_default and not (p_channel = 'teams' and p_key in ('event_invite', 'event_schedule', 'event_poll')) then coalesce((value -> 'events' -> p_key -> p_channel) <> 'false', true) else coalesce((value -> 'events' -> p_key -> p_channel) = 'true', false) end from (select (select value from app_settings where key = 'notifications') as value) x $$;

create or replace function public.aix_messages()
returns TABLE(key text, app text, what text, channels text[], by_default boolean, email_default boolean) language sql stable set search_path = public, pg_temp
as $$
  with s as (select (select value from app_settings where key = 'ledger') ->> 'showStepsInOrders' as steps, coalesce((select value -> 'rules' from app_settings where key = 'workflow'), '[]') as rules)
  select v.key, v.app, v.what, v.channels, v.by_default, v.email_default from s, lateral (values
    (1.0, 'submitted', 'Orders', 'A request needs your approval', '{email,teams,push}'::text[], false, null::boolean, has_permission('request.review') or has_permission('workflow.edit') or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(s.rules) = 'array' then s.rules else '[]' end) r where (r -> 'disabled') is distinct from 'true' and r -> 'then' -> 'people' ? auth.uid()::text)),
    (2, 'ready_to_order', 'Orders', 'A request is approved and ready to order', '{email,teams,push}', false, null, has_permission('request.order')),
    (3, 'approved', 'Orders', 'Your request was approved', '{inbox,email,teams,push}', false, null, true),
    (4, 'changes_requested', 'Orders', 'Changes were requested on your request', '{email,teams,push}', false, null, true),
    (5, 'rejected', 'Orders', 'Your request was rejected', '{inbox,email,teams,push}', false, null, true),
    (6, 'cancelled', 'Orders', 'Your approved request was cancelled before ordering', '{inbox,email,teams,push}', false, null, true),
    (7, 'ordered', 'Orders', 'Your request was ordered', '{inbox,email,teams,push}', false, null, true),
    (8, 'received', 'Orders', 'Your request arrived', '{inbox,email,teams,push}', false, null, true),
    (9, 'purchase_step', 'Orders', 'Your approved request (or one you watch) moves to another purchasing step', '{email,teams,push}', false, null, s.steps in ('requester', 'team')),
    (10, 'items_changed', 'Orders', 'The Treasurer changed the items on your request', '{email,teams,push}', false, null, true),
    (11, 'request_update', 'Orders', 'A request you watch changes status', '{inbox,email,teams,push}', false, null, true),
    (12, 'project_update', 'Workbench', 'All Workbench messages', '{email,teams,push}', false, null, pm_can_open()),
    (13, 'event_invite', 'Events', 'You''re invited to an event, or an event is cancelled', '{email,teams,push}', true, null, true),
    (14, 'event_reminder', 'Events', 'An event you''re invited to starts in an hour', '{email,teams,push}', true, null, true),
    (15, 'event_schedule', 'Events', 'You were put on a shift, or a shift you signed up for changed', '{email,teams,push}', true, null, true),
    (15.5, 'event_poll', 'Events', 'Someone asks when you''re free, or a time was picked', '{email,teams,push}', true, null, true),
    (16, 'sponsor_update', 'Sponsors', 'You''re made the lead for a sponsor, or a card you watch moves or gets a note', '{inbox,email,teams,push}', false, null, has_permission('sponsors.view') or has_permission('sponsors.edit')),
    (17, 'eval_update', 'Solar Evals', 'News about evaluations you take part in', '{email,teams,push}', false, null, true),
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

create or replace function public.aix_outbox_ok(m notification_outbox)
returns boolean language sql stable set search_path = public, pg_temp
as $$ select m.event = any('{test,submitted,approved,rejected,cancelled,changes_requested,ready_to_order,ordered,received,request_update,items_changed,sponsor_update,project_update,event_invite,event_schedule,event_poll,event_reminder,event_ask,sgaa_message,sgaa_answer,sgaa_confirm,sgaa_became}'::text[]) and m.payload::text !~* '\meval(s|\M|uat)' and aix_on(case when m.request_id is not null then 'orders' when m.event ~ '^sponsor' then 'sponsors' when m.event ~ '^event' then 'events' when m.event ~ '^project' then 'projects' when m.event ~ '^sgaa' then 'sgaa' else '' end) $$;

create or replace function public.aix_account_settings(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
begin
  perform ai_team_only();
  return (
  select ai_lean(jsonb_build_object('name', p.full_name, 'email', p.email, 'roles', aix_role_names(aix_roles_of(p.id)), 'subsystems', aix_places(p.id), 'hours_a_week', w.hours_per_week, 'handed_over_lately', (select jsonb_agg(jsonb_build_object('id', x -> 'id', 'from', x -> 'from', 'things', jsonb_array_length(x -> 'things'))) from jsonb_array_elements(ai_my_hand_overs()) x)))
    || jsonb_build_object('all_email', p.notify_email is not false, 'all_teams', p.notify_teams is not false, 'all_push', p.notify_push,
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
  if not a ?| array['changes', 'all_email', 'all_teams', 'all_push'] then raise exception 'Say which messages to turn on or off.'; end if;
  if a ?| array['all_email', 'all_teams'] then
    v_was := v_was || jsonb_build_object('all_email', p.notify_email is not false, 'all_teams', p.notify_teams is not false);
    perform update_my_notification_prefs(coalesce((a ->> 'all_email')::boolean, p.notify_email), coalesce((a ->> 'all_teams')::boolean, p.notify_teams));
  end if;
  if a ? 'all_push' then v_was := v_was || jsonb_build_object('all_push', p.notify_push); perform update_my_push((a ->> 'all_push')::boolean); end if;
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

create or replace function public.aix_admin_message_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare s jsonb := (select value from app_settings where key = 'notifications'); k text; t jsonb; e jsonb; v jsonb; x text; p jsonb; q jsonb;
begin
  perform ai_team_only();
  perform aix_admin_only('site.admin', 'change the team''s messages');
  select y into k from (select jsonb_object_keys(s -> 'events') union select jsonb_object_keys(s -> 'templates')) z(y) where y = lower(replace(btrim(a ->> 'message'), ' ', '_'));
  if k is null then raise exception 'There is no message called "%". There are: %.', left(a ->> 'message', 60), (select string_agg(y, ', ' order by y) from jsonb_object_keys(s -> 'events') y); end if;
  t := coalesce(s -> 'templates' -> k, '{}'); e := coalesce(s -> 'events' -> k, '{}');
  for x in select m[1] from regexp_matches(concat_ws(' ', a ->> 'subject', a ->> 'body'), '\{([^{}]*)\}', 'g') m loop
    if not x = any(aix_message_words()) then raise exception '{%} isn''t a word a message can fill in. There are: %.', left(x, 40), (select string_agg('{' || y || '}', ', ') from unnest(aix_message_words()) y); end if;
  end loop;
  q := push_kind(k); p := jsonb_build_object('title', q -> 'title', 'body', q -> 'body') || coalesce(s -> 'pushTexts' -> k, '{}');
  if a ?| array['push_title', 'push_text'] then
    for x in select m[1] from regexp_matches(concat_ws(' ', a ->> 'push_title', a ->> 'push_text'), '\{([^{}]*)\}', 'g') m loop
      if not coalesce(q -> 'words' ? x, false) then raise exception 'A push can show on a locked screen, so this one can''t say {%}. It can use: %.', left(x, 40), coalesce(nullif((select string_agg('{' || y || '}', ', ') from jsonb_array_elements_text(q -> 'words') y), ''), 'no words in {}'); end if;
    end loop;
    if btrim(a ->> 'push_title') = '' then raise exception 'A push needs a title.'; end if;
  end if;
  if a ? 'subject' and btrim(a ->> 'subject') = '' or a ? 'body' and btrim(a ->> 'body') = '' then raise exception 'A message needs a subject and a text.'; end if;
  v := s || jsonb_build_object('templates', coalesce(s -> 'templates', '{}') || case when a ?| array['subject', 'body'] then jsonb_build_object(k, t || jsonb_strip_nulls(jsonb_build_object('subject', a -> 'subject', 'body', a -> 'body'))) else '{}' end,
    'events', coalesce(s -> 'events', '{}') || case when a ?| array['by_email', 'to_teams', 'by_push'] then jsonb_build_object(k, e || jsonb_strip_nulls(jsonb_build_object('email', a -> 'by_email', 'teams', a -> 'to_teams', 'push', a -> 'by_push'))) else '{}' end)
    || case when a ?| array['push_title', 'push_text'] then jsonb_build_object('pushTexts', coalesce(s -> 'pushTexts', '{}') || jsonb_build_object(k, p || jsonb_strip_nulls(jsonb_build_object('title', a -> 'push_title', 'body', a -> 'push_text')))) else '{}' end;
  if v = s then raise exception 'It is like that already.'; end if;
  return jsonb_build_object('title', 'Change this message of the team''s?', 'yes', 'Change it', 'name', replace(k, '_', ' '), 'link', 'admin/#/admin/notifications', 'rows', case when a ? 'subject' then aix_change('Subject', t ->> 'subject', a ->> 'subject') else '[]' end || case when a ? 'body' then aix_change('Text', t ->> 'body', a ->> 'body') else '[]' end
    || case when a ? 'by_email' then aix_change('Sent by email', aix_yes((e ->> 'email')::boolean), aix_yes((a ->> 'by_email')::boolean)) else '[]' end || case when a ? 'to_teams' then aix_change('Posted in Teams', aix_yes((e ->> 'teams')::boolean), aix_yes((a ->> 'to_teams')::boolean)) else '[]' end
    || case when a ? 'by_push' then aix_change('Sent as a push notification', aix_yes((e ->> 'push')::boolean), aix_yes((a ->> 'by_push')::boolean)) else '[]' end
    || case when a ? 'push_title' then aix_change('Push title', p ->> 'title', a ->> 'push_title') else '[]' end || case when a ? 'push_text' then aix_change('Push text', p ->> 'body', a ->> 'push_text') else '[]' end,
    'warning', 'Everyone who gets this message gets it like this from then on.' || case when a -> 'by_email' = 'false' or a -> 'to_teams' = 'false' or a -> 'by_push' = 'false' then ' People may count on the one you switch off.' else '' end, 'print', jsonb_build_object('now', s, 'then', v), 'fields', a || jsonb_build_object('message', k));
end;
$$;

update public.ai_abilities set takes = jsonb_set(jsonb_set(takes, '{props,all_push}', '{"type": "boolean"}'), '{props,changes,items,props,where,enum}', '["inbox", "email", "teams", "push", "email_and_teams"]'),
  description = 'Choose which messages this person gets, by place. push: push notifications on their phones and computers, which only they can add, in My account. email_and_teams goes for push too. "off for the team" can''t be changed here.', words = 'notifications email teams inbox mute push phone' where name = 'account_messages';
update public.ai_abilities set takes = jsonb_set(jsonb_set(jsonb_set(takes, '{props,by_push}', '{"type": "boolean", "description": "As a push notification"}'), '{props,push_title}', '{"type": "string", "maxLength": 120}'), '{props,push_text}', '{"type": "string", "maxLength": 200, "description": "May show on a locked screen"}'),
  description = 'The subject and text of one kind of message, and whether it goes out by email, to Teams or as a push notification.', words = 'admin notification template wording push' where name = 'admin_message';
update public.ai_abilities set description = 'Their name, roles, hours a week, and which messages they get in the Inbox, by email, on Teams and as push notifications.' where name = 'account_settings';

-- ---- devices, for the person themselves ----------------------------------------------------------------------------

/** Is this the address of a push service we know? The browser sends it, so the sender must not simply believe it (it checks again: pushAddress). */
create or replace function public.push_address_ok(p text)
returns boolean language sql immutable set search_path = public, pg_temp
as $$
  select coalesce(length(p) <= 2000 and p ~ '^https://([a-z0-9-]+\.push\.apple\.com|fcm\.googleapis\.com|jmt17\.google\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)/[A-Za-z0-9_./:=?&%~+-]+$', false);
$$;
revoke execute on function public.push_address_ok(text) from public, anon, authenticated;

/**
 * Push, as My account and the offer need it: is it on for the team, may I turn it on (an Admin can before the team), the key a browser
 * needs, my devices, and which of them this one is (p_endpoint: its own address, which only this browser knows).
 */
create or replace function public.push_state(p_endpoint text default '')
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or ai_client() is not null or not is_member() or not (push_on() or has_permission('site.admin')) then
    return jsonb_build_object('on', push_on(), 'may', false, 'key', '', 'devices', '[]'::jsonb);
  end if;
  return (select jsonb_build_object('on', push_on(), 'may', true, 'mine', p.notify_push, 'asked', p.push_asked,
    'key', coalesce((select public_key from push_keys), ''),
    'devices', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'since', d.created_at, 'here', d.endpoint = p_endpoint) order by d.created_at) from push_devices d where d.user_id = p.id), '[]'))
    from profiles p where p.id = auth.uid());
end;
$$;

/** This browser can be reached from now on, as mine. Was it somebody else's (a shared computer)? Then not any more, and what waited for them there isn't sent. */
create or replace function public.push_add_device(p_endpoint text, p_p256dh text, p_auth text, p_name text default '')
returns uuid language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_id uuid;
begin
  if auth.uid() is null then raise exception 'You must be signed in.'; end if;
  if ai_client() is not null then raise exception 'Only the person can do this, on the phone or computer itself.'; end if;
  if not is_member() then raise exception 'This is only for people on the team.'; end if;
  if not push_on() and not has_permission('site.admin') then raise exception 'Push notifications aren''t turned on for the team yet.'; end if;
  if not push_address_ok(p_endpoint) then raise exception 'This browser uses a push service one.solar doesn''t know. Try Chrome, Edge, Firefox or Safari.'; end if;
  if coalesce(p_p256dh, '') !~ '^[A-Za-z0-9_-]{87}$' or coalesce(p_auth, '') !~ '^[A-Za-z0-9_-]{22}$' then raise exception 'This browser sent something incomplete. Load the page again and try once more.'; end if;
  perform 1 from profiles where id = auth.uid() for update;   -- two at once can't both be the tenth
  update push_devices set p256dh = p_p256dh, auth = p_auth, seen_at = now() where endpoint = p_endpoint and user_id = auth.uid() returning id into v_id;
  if v_id is null then
    if (select count(*) from push_devices where user_id = auth.uid()) >= 10 then raise exception 'You have ten devices already. Remove one you don''t use in My account first.'; end if;
    delete from push_devices where endpoint = p_endpoint;
    insert into push_devices (user_id, endpoint, p256dh, auth, name)
    values (auth.uid(), p_endpoint, p_p256dh, p_auth, coalesce(nullif(btrim(left(regexp_replace(coalesce(p_name, ''), '[^[:alnum:] .()-]', '', 'g'), 40)), ''), 'A device')) returning id into v_id;
  end if;
  update profiles set push_asked = true where id = auth.uid() and not push_asked;
  return v_id;
end;
$$;

/** One of my devices goes: by its id (My account), or this browser by its address (signing out). */
create or replace function public.push_remove_device(p_id uuid default null, p_endpoint text default '')
returns void language sql security definer set search_path = public, pg_temp
as $$ delete from push_devices where user_id = auth.uid() and ai_client() is null and (id = p_id or endpoint = nullif(p_endpoint, '')) $$;

/** "No thanks": not asked again, on any device. */
create or replace function public.push_no_thanks()
returns void language sql security definer set search_path = public, pg_temp
as $$ update profiles set push_asked = true where id = auth.uid() $$;

/** All my push notifications on or off; the devices stay. */
create or replace function public.update_my_push(p_on boolean)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then raise exception 'You must be signed in.'; end if;
  update profiles set notify_push = coalesce(p_on, true) where id = auth.uid();
end;
$$;
revoke execute on function public.push_state(text), public.push_add_device(text, text, text, text), public.push_remove_device(uuid, text), public.push_no_thanks(), public.update_my_push(boolean) from public, anon;
grant execute on function public.push_state(text), public.push_add_device(text, text, text, text), public.push_remove_device(uuid, text), public.push_no_thanks(), public.update_my_push(boolean) to authenticated;

/** Off the team (left, deactivated, an alum or a guest now): their devices go. Checked at the end, because roles are often taken away and given again in one go. */
create or replace function public.push_devices_leave()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$ begin if not is_member(old.user_id) then delete from push_devices where user_id = old.user_id; end if; return null; end; $$;
revoke execute on function public.push_devices_leave() from public, anon, authenticated;
drop trigger if exists push_devices_leave on public.profile_roles;
create constraint trigger push_devices_leave after delete or update on public.profile_roles deferrable initially deferred for each row execute function public.push_devices_leave();

-- ---- sending (only the sender) -------------------------------------------------------------------------------------

/** What signs the messages. The sender brings a new pair when there is none; the first one stays. */
create or replace function public.push_sender_keys(p_public text default null, p_private jsonb default null)
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if p_public is not null and p_private is not null then insert into push_keys (public_key, private_key) values (p_public, p_private) on conflict do nothing; end if;
  return (select jsonb_build_object('public', public_key, 'private', private_key) from push_keys);
end;
$$;

/** Why this push shouldn't go out after all, or ''. Everything that decided it when it was queued is asked again: switches, team, and whether the person may still see it. */
create or replace function public.push_why_not(o public.notification_outbox)
returns text language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  u uuid := o.recipient_id; r requests; e ev_events; it pm_items; va evals; v_pref jsonb; v_said text := coalesce(o.payload ->> 'what', ''); v_kind text := coalesce(o.payload ->> 'kind', ''); v_id uuid; v_old text := ''; v_one jsonb;
begin
  if not exists (select 1 from push_devices where id = o.device_id and user_id = u) then return 'Push notifications were turned off on that device.'; end if;
  if not is_member(u) then return 'They aren''t on the team any more.'; end if;
  if o.event = 'test' then return ''; end if;
  if not push_on() then return 'Push notifications were turned off for the team.'; end if;
  if not push_wanted(u, o.event) then return 'This message was turned off.'; end if;
  if o.payload ? 'each' then   -- several in one message (ai_many_tell): it goes while one of them may
    for v_one in select x from jsonb_array_elements(o.payload -> 'each') x loop
      o.payload := v_one;
      v_old := push_why_not(o);
      exit when v_old = '';
    end loop;
    return v_old;
  end if;
  v_old := notification_outdated(o.event, o.request_id, o.payload);
  if v_old <> '' then return v_old; end if;

  if o.request_id is not null then
    select * into r from requests where id = o.request_id;
    if not (r.created_by is not distinct from u or user_has_permission(u, 'request.review')
      or case when r.trip_id is null then r.status <> 'Draft' or user_has_permission(u, 'request.order')
         else r.paid_by is not distinct from u or user_has_permission(u, 'finances.view') or user_has_permission(u, 'finances.edit') end) then return 'They can''t see that request any more.'; end if;
    if o.event = 'submitted' and exists (select 1 from approvals where request_id = r.id and approver_id = u and created_at > o.created_at) then return 'They answered already.'; end if;
  elsif o.event = 'sponsor_update' then
    if not (user_has_permission(u, 'sponsors.view') or user_has_permission(u, 'sponsors.edit')) then return 'They can''t see sponsors any more.'; end if;
    v_id := substring(o.payload ->> 'app_path' from '/sponsors/([0-9a-f-]{36})$')::uuid;
    if v_id is not null and not exists (select 1 from sponsor_cards where id = v_id) then return 'The sponsor was deleted.'; end if;
    if v_id is not null and not exists (select 1 from sponsor_watchers where card_id = v_id and user_id = u) then return 'They don''t watch that sponsor any more.'; end if;
  elsif o.event = 'project_update' then
    select * into it from pm_items where id = (o.payload ->> 'item_id')::uuid;
    if it.id is null or not ('view' = any(pmx_caps_for(it.project_id, u))) then return 'They can''t see that item any more.'; end if;
    if it.archived_at is not null or exists (select 1 from pm_projects where id = it.project_id and archived_at is not null) then return 'The item was archived.'; end if;
    v_pref := (select notify -> v_kind -> 'email' from pm_prefs where user_id = u);   -- the one choice for email, Teams and push (pmx_notify)
    if v_pref = 'false' or v_kind not in ('', 'assigned', 'mentioned', 'review', 'due', 'dependency', 'automation') and v_pref is distinct from 'true' then return 'They turned this kind of Workbench message off.'; end if;
    if v_kind = 'assigned' and it.owner_id is distinct from u then return 'It was given to someone else.'; end if;
    if v_kind = 'due' and (it.owner_id is distinct from u or it.category = 'done' or it.due_date is null or it.due_date > os_today() + 1) then return 'It isn''t due for them any more.'; end if;
    if v_kind = 'review' and v_said like 'Needs your approval: %' and not exists (select 1 from pm_approvals where item_id = it.id and status = 'pending') then return 'It was decided already.'; end if;
    if v_kind = 'status' and not exists (select 1 from pm_statuses s where s.id = it.status_id and starts_with(v_said, '"' || s.name || '": ')) then return 'It has another status by now.'; end if;
  elsif o.event = 'eval_update' then
    v_id := coalesce(o.about_eval, substring(o.payload ->> 'app_path' from '/evals/([0-9a-f-]{36})$')::uuid);
    if v_id is not null then
      select * into va from evals where id = v_id;
      if va.id is null then return 'The evaluation was deleted.'; end if;
      if v_kind = 'shared' and va.status <> 'shared' or v_kind = 'finished' and va.status not in ('final', 'shared') then return 'The evaluation isn''t out any more.'; end if;
      if v_kind = 'input' and not (u = any(va.input_ids)) then return 'They aren''t asked for input any more.'; end if;
      if v_kind in ('shared', 'finished', 'meeting') and not coalesce(u in (va.member_id, va.evaluator_id, eval_subject_account(va)), false) then return 'The evaluation isn''t theirs any more.'; end if;
      if v_kind = 'meeting' and va.meeting_at is distinct from (o.payload ->> 'starts_at')::timestamptz then return 'The meeting was moved or cancelled.'; end if;
    end if;
  elsif o.event = 'event_invite' then
    v_id := (o.payload ->> 'event_id')::uuid;
    if v_id is not null and not exists (select 1 from ev_invitees where event_id = v_id and user_id = u) then return 'They aren''t invited any more.'; end if;
  elsif o.event = 'event_schedule' and not o.payload ? 'event_id' then
    v_id := substring(o.payload ->> 'app_path' from '/s/([0-9a-f-]{36})')::uuid;
    if v_id is not null and not exists (select 1 from ev_schedules where id = v_id) then return 'The schedule was deleted.'; end if;
  elsif o.event = 'event_schedule' then
    select * into e from ev_events where id = (o.payload ->> 'event_id')::uuid;
    if e.id is null then return 'The shift was deleted.'; end if;
    if e.starts_at is distinct from (o.payload ->> 'starts_at')::timestamptz then return 'The shift was moved again.'; end if;
    if e.starts_at <= now() then return 'The shift has already started.'; end if;
    if (e.cancelled_at is not null) <> (v_said like 'Shift cancelled: %') then return case when e.cancelled_at is null then 'The shift is back on.' else 'The shift was cancelled.' end; end if;
    if v_said ~ '^(You''re on a shift|Confirm your shift|You''re in|You''re on|Shift moved|Shift changed|Tomorrow): '
       and not exists (select 1 from ev_commitments where event_id = e.id and user_id = u and status in ('requested', 'pending', 'confirmed', 'waitlisted')) then return 'They aren''t on the shift any more.'; end if;
  elsif o.event = 'event_poll' then
    v_id := substring(o.payload ->> 'app_path' from '/poll/([0-9a-f-]{36})$')::uuid;
    if v_id is not null and not exists (select 1 from ev_polls p join ev_poll_invitees i on i.poll_id = p.id where p.id = v_id and i.user_id = u and p.closed_at is null) then return 'The poll is closed, or they aren''t asked any more.'; end if;
    if o.payload ? 'event_id' then   -- "It's decided"
      select * into e from ev_events where id = (o.payload ->> 'event_id')::uuid;
      if e.id is null then return 'The event was deleted.'; end if;
      if e.cancelled_at is not null then return 'The event was cancelled.'; end if;
      if e.starts_at is distinct from (o.payload ->> 'starts_at')::timestamptz then return 'The event was moved.'; end if;
      if e.starts_at <= now() then return 'The event has already started.'; end if;
    end if;
  end if;
  return '';
end;
$$;

/**
 * The next push for the sender, with the device's address: { id, event, title, body, values, path, tag, to, at, ttl, urgent, device }. null: nothing is due.
 * Several requests waiting for the same person's approval come as one message (values.n, values.titles).
 */
create or replace function public.claim_push()
returns jsonb language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  o notification_outbox; x notification_outbox; d push_devices; v_kind record; v_why text; v_ids bigint[]; v_titles text[]; v_set jsonb; v_many boolean;
  v_closed boolean;   -- about an item in a Space only some people may open: its title stays off a locked screen
begin
  -- nobody opened one.solar there for 60 days (a session that ran out, a computer given away): nothing more goes to it
  delete from push_devices where seen_at < now() - interval '60 days';
  loop
    select * into o from notification_outbox where channel = 'push' and status = 'pending' and send_after <= now()
    order by case when event = 'event_reminder' then 0 else 1 end, id limit 1 for update skip locked;
    if o.id is null then return null; end if;
    if greatest(o.due_at, o.retried_at) < now() - interval '1 day' then
      update notification_outbox set status = 'failed', failed_at = case when event <> 'test' then now() end, error = left('Not sent: more than a day had passed.' || case when error <> '' then ' The last problem was: ' || error else '' end, 1000) where id = o.id;
      continue;
    end if;
    v_why := push_why_not(o);
    exit when v_why = '';
    update notification_outbox set status = 'cancelled', error = left('Not sent: ' || v_why, 1000) where id = o.id;
  end loop;

  v_ids := array[o.id];
  if o.event = 'submitted' then
    v_titles := array[coalesce(nullif(o.payload ->> 'title', ''), o.payload ->> 'request_number')];
    for x in select * from notification_outbox where channel = 'push' and status = 'pending' and event = 'submitted' and device_id = o.device_id and id <> o.id and send_after <= now() order by id limit 50 for update skip locked loop
      continue when push_why_not(x) <> '' or greatest(x.due_at, x.retried_at) < now() - interval '1 day';   -- its own turn says why
      v_ids := v_ids || x.id;
      v_titles := v_titles || coalesce(nullif(x.payload ->> 'title', ''), x.payload ->> 'request_number');
    end loop;
  end if;
  v_many := cardinality(v_ids) > 1;
  update notification_outbox set status = 'sending', attempts = attempts + 1, claimed_at = now(), claimed_with = 1,
    payload = case when v_many and id = o.id then payload || jsonb_build_object('with', to_jsonb(v_ids)) else payload - 'with' end
  where id = any(v_ids);

  select * into d from push_devices where id = o.device_id;
  select * into v_kind from push_kinds() k where k.event = o.event;
  v_set := (select value -> 'pushTexts' -> o.event from app_settings where key = 'notifications');
  v_closed := o.event = 'project_update' and not o.payload ? 'each' and not exists (select 1 from pm_items i join pm_projects p on p.id = i.project_id where i.id = (o.payload ->> 'item_id')::uuid and p.visibility = 'team');
  return jsonb_build_object('id', o.id, 'event', o.event,
    'title', case when v_closed then 'You have an update in Workbench' when v_many then '{n} requests need your approval' else coalesce(nullif(btrim(v_set ->> 'title'), ''), v_kind.title) end,
    'body', case when v_closed then '' when v_many then '{titles}' else coalesce(v_set ->> 'body', v_kind.body) end,
    'values', case when v_closed then '{}'::jsonb else coalesce((select jsonb_object_agg(w, coalesce(o.payload ->> w, '')) from unnest(v_kind.words) w), '{}') end || case when v_many then jsonb_build_object('n', cardinality(v_ids), 'titles', array_to_string(v_titles, ', ')) else '{}' end,
    'path', case when v_many then 'orders/#/requests?status=Submitted' else coalesce(o.payload ->> 'app_path', '') end,
    'tag', o.event || '-' || case when v_many then 'several' else coalesce(o.request_id::text, o.payload ->> 'event_id', o.payload ->> 'item_id', o.id::text) end,
    'to', o.recipient_id, 'at', o.due_at, 'urgent', o.event in ('event_reminder', 'event_schedule'),
    'ttl', case when o.event = 'event_reminder' then greatest(60, extract(epoch from (o.payload ->> 'starts_at')::timestamptz - now())::int) else 86400 end,
    'device', jsonb_build_object('endpoint', d.endpoint, 'p256dh', d.p256dh, 'auth', d.auth));
end;
$$;

/** How a push went, for it and the ones it stood for. p_gone: the push service says that device isn't there any more, so it's removed. */
create or replace function public.finish_push(p_id bigint, p_ok boolean, p_error text default '', p_gone boolean default false, p_unsure boolean default false)
returns void language plpgsql security definer set search_path = public, pg_temp
as $$
declare o notification_outbox; v bigint;
begin
  select * into o from notification_outbox where id = p_id and channel = 'push';
  if o.id is null then return; end if;
  for v in select p_id union select x::bigint from jsonb_array_elements_text(coalesce(o.payload -> 'with', '[]')) x loop
    if p_gone then update notification_outbox set status = 'cancelled', error = 'Not sent: that device can''t be reached any more, so it was removed.' where id = v and status = 'sending';
    elsif p_unsure then perform finish_notification_unsure(v, p_error);
    else perform finish_notification(v, p_ok, p_error); end if;
  end loop;
  if p_gone then delete from push_devices where id = o.device_id; end if;
end;
$$;
revoke execute on function public.push_sender_keys(text, jsonb), public.push_why_not(public.notification_outbox), public.claim_push(), public.finish_push(bigint, boolean, text, boolean, boolean) from public, anon, authenticated;
do $$ begin if exists (select 1 from pg_roles where rolname = 'service_role') then
  grant execute on function public.push_sender_keys(text, jsonb), public.claim_push(), public.finish_push(bigint, boolean, text, boolean, boolean) to service_role;
end if; end $$;

select public.migration_done(189, '189_push_notifications.sql');
