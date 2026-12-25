select public.migration_begin(111);

-- =============================================================================
-- 111: Sponsors: what we promised each sponsor
-- =============================================================================
--
--   1. sponsor_promises: one line per promise (what, by when, who, done by whom and when) on a sponsor card.
--      Read by people who can see Sponsors; changed by people with "Edit sponsors", like the card itself. The person named
--      on a promise may also tick it off (or back on) when they can only see Sponsors, and nothing else about it.
--      A removed promise is only hidden (removed_at), so Undo puts it back exactly as it was.
--   2. Renewing a card and "Ask again" move the unfinished ones to the new season's card. Moved, not copied: a promise is
--      kept once, so ticking it off ends it everywhere. The finished ones stay with the season they were kept in.
--   3. Deleting and restoring a sponsor keeps them.
--   4. my_inbox(): late ones and those due within a week, for the person named; for whoever runs Sponsors when nobody is
--      named, or when the person named can't open Sponsors any more (they left or handed over).
--   Nothing stored before this is changed.
-- =============================================================================

create table if not exists public.sponsor_promises (
  id           uuid primary key default gen_random_uuid(),
  card_id      uuid not null references public.sponsor_cards(id) on delete cascade,
  what         text not null check (length(what) between 1 and 200),
  due_on       date,
  owner_id     uuid references public.profiles(id) on delete set null,
  done_at      timestamptz,
  done_by      uuid references public.profiles(id) on delete set null,
  done_by_name text not null default '',
  removed_at   timestamptz,
  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now()
);
create index if not exists sponsor_promises_card_idx on public.sponsor_promises (card_id);
create index if not exists sponsor_promises_open_idx on public.sponsor_promises (due_on) where done_at is null and removed_at is null;

alter table public.sponsor_promises enable row level security;
drop policy if exists "sponsor readers" on public.sponsor_promises;
create policy "sponsor readers" on public.sponsor_promises for select to authenticated
  using (removed_at is null and (has_permission('sponsors.view') or has_permission('sponsors.edit')));
revoke all on public.sponsor_promises from public, anon, authenticated;
grant select on public.sponsor_promises to authenticated;
drop trigger if exists require_member_write on public.sponsor_promises;
create trigger require_member_write before insert or update or delete on public.sponsor_promises
  for each row execute function public.require_member_write();

-- ---- 1. adding, changing, ticking off, removing --------------------------------------------------------------------

/** Add (p_id null, to p_card) or change a promise. p_fields: any of what, due_on, owner_id ('' = none), done. Returns its id. */
create or replace function public.save_sponsor_promise(p_id uuid, p_card uuid, p_fields jsonb)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  p       sponsor_promises;
  v_owner uuid;
begin
  -- the person named may tick their own, and only that, without "Edit sponsors"
  if not (p_id is not null and has_permission('sponsors.view') and p_fields - 'done' = '{}'::jsonb
          and exists (select 1 from sponsor_promises where id = p_id and owner_id = auth.uid() and removed_at is null)) then
    perform require_permission('sponsors.edit');
  end if;
  if p_id is null then
    if not exists (select 1 from sponsor_cards where id = p_card) then raise exception 'That sponsor card was not found. It may have been deleted.'; end if;
    p.id := gen_random_uuid();
    p.card_id := p_card;
  else
    select * into p from sponsor_promises where id = p_id and removed_at is null for update;
    if not found then raise exception 'That promise was removed by someone else.'; end if;
    -- somebody else got it while we waited for the row
    if p.owner_id is distinct from auth.uid() then perform require_permission('sponsors.edit'); end if;
  end if;

  if p_id is null or p_fields ? 'what' then
    p.what := trim(regexp_replace(coalesce(p_fields ->> 'what', ''), '\s+', ' ', 'g'));
    if p.what = '' then raise exception 'Write what you promised.'; end if;
    if length(p.what) > 200 then raise exception 'Keep a promise to one line (200 characters).'; end if;
  end if;
  if p_fields ? 'due_on' then p.due_on := nullif(p_fields ->> 'due_on', '')::date; end if;
  if p_fields ? 'owner_id' then
    v_owner := nullif(p_fields ->> 'owner_id', '')::uuid;
    if v_owner is not null and v_owner is distinct from p.owner_id
       and not (user_has_permission(v_owner, 'sponsors.view') or user_has_permission(v_owner, 'sponsors.edit')) then
      raise exception 'Pick someone who can see Sponsors, so they can open it.';
    end if;
    p.owner_id := v_owner;
  end if;
  -- ticking one that's already ticked keeps who did it first
  if p_fields ? 'done' and (p_fields ->> 'done')::boolean is distinct from (p.done_at is not null) then
    if (p_fields ->> 'done')::boolean then
      p.done_at := now(); p.done_by := auth.uid(); p.done_by_name := coalesce(my_display_name(), '');
    else
      p.done_at := null; p.done_by := null; p.done_by_name := '';
    end if;
  end if;

  insert into sponsor_promises (id, card_id, what, due_on, owner_id, done_at, done_by, done_by_name, created_by)
  values (p.id, p.card_id, p.what, p.due_on, p.owner_id, p.done_at, p.done_by, coalesce(p.done_by_name, ''), auth.uid())
  on conflict (id) do update set what = excluded.what, due_on = excluded.due_on, owner_id = excluded.owner_id,
    done_at = excluded.done_at, done_by = excluded.done_by, done_by_name = excluded.done_by_name;
  return p.id;
end;
$$;

/** Take a promise off the list (p_on), or put it back as it was (Undo). */
create or replace function public.remove_sponsor_promise(p_id uuid, p_on boolean)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  perform require_permission('sponsors.edit');
  update sponsor_promises set removed_at = case when p_on then now() end where id = p_id;
  if not found then raise exception 'That promise is no longer there.'; end if;
end;
$$;

-- ---- 2. the next season ---------------------------------------------------------------------------------------------

/** Move a card's unfinished promises to its next season's card, and say so on both. */
create or replace function public.move_sponsor_promises(p_from uuid, p_to uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  n      int;
  v_what text;
begin
  update sponsor_promises set card_id = p_to where card_id = p_from and done_at is null and removed_at is null;
  get diagnostics n = row_count;
  if n = 0 then return; end if;
  v_what := n || case when n = 1 then ' unfinished promise' else ' unfinished promises' end;
  perform log_sponsor_activity(p_to, 'renewed', v_what || ' came along from the earlier card.');
  perform log_sponsor_activity(p_from, 'edited', v_what || ' moved to the ' || (select season from sponsor_cards where id = p_to) || ' card.');
end;
$$;

do $$ begin
  if to_regprocedure('public.renew_sponsor_card_027(uuid, text)') is null then
    alter function public.renew_sponsor_card(uuid, text) rename to renew_sponsor_card_027;
  end if;
  if to_regprocedure('public.ask_sponsors_again_027(uuid[], text, text)') is null then
    alter function public.ask_sponsors_again(uuid[], text, text) rename to ask_sponsors_again_027;
  end if;
end $$;

/** 027, and 111: what's still owed comes along. */
create or replace function public.renew_sponsor_card(p_id uuid, p_season text)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_new uuid := renew_sponsor_card_027(p_id, p_season);
begin
  perform move_sponsor_promises(p_id, v_new);
  return v_new;
end;
$$;

/** 027, and 111: what's still owed comes along. */
create or replace function public.ask_sponsors_again(p_ids uuid[], p_season text, p_car text)
returns integer
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v_n integer := ask_sponsors_again_027(p_ids, p_season, p_car);
begin
  perform move_sponsor_promises(c.renewed_from, c.id) from sponsor_cards c where c.renewed_from = any(p_ids) and c.season = trim(p_season);
  return v_n;
end;
$$;

-- ---- 3. deleting and putting back -----------------------------------------------------------------------------------

/** 047, and 111: with its promises. */
create or replace function public.delete_sponsor_card(p_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare c sponsor_cards;
begin
  perform require_permission('sponsors.edit');
  select * into c from sponsor_cards where id = p_id;
  if found then
    perform keep_deleted('sponsor_card', c.id, c.name, c.season, to_jsonb(c), jsonb_build_object(
      'sponsor_activity', rows_as_json('sponsor_activity', 'card_id', array[c.id]),
      'sponsor_watchers', rows_as_json('sponsor_watchers', 'card_id', array[c.id]),
      'sponsor_promises', rows_as_json('sponsor_promises', 'card_id', array[c.id]),
      'attachments',      rows_as_json('attachments', 'sponsor_card_id', array[c.id]),
      'linked_finance_rows', (select coalesce(jsonb_agg(id), '[]') from finance_rows where sponsor_card_id = c.id)));
  end if;
  delete from sponsor_cards where id = p_id;
end;
$$;

do $$ begin
  if to_regprocedure('public.restore_deleted_record_107(bigint)') is null then
    alter function public.restore_deleted_record(bigint) rename to restore_deleted_record_107;
  end if;
end $$;

/** 107, and 111: a sponsor's promises. */
create or replace function public.restore_deleted_record(p_id bigint)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_done jsonb := restore_deleted_record_107(p_id);   -- checks who may
begin
  insert into sponsor_promises (id, card_id, what, due_on, owner_id, done_at, done_by, done_by_name, removed_at, created_by, created_at)
  select p.id, p.card_id, p.what, p.due_on, (select id from profiles where id = p.owner_id), p.done_at,
         (select id from profiles where id = p.done_by), p.done_by_name, p.removed_at, (select id from profiles where id = p.created_by), p.created_at
  from deleted_records d, jsonb_populate_recordset(null::sponsor_promises, coalesce(d.children -> 'sponsor_promises', '[]')) p
  where d.id = p_id and d.kind = 'sponsor_card'
  on conflict (id) do nothing;
  return v_done;
end;
$$;

-- ---- 4. the Inbox ---------------------------------------------------------------------------------------------------

/** Does this person run Sponsors? The Business Coordinators; if nobody has that role, everyone who can edit Sponsors. */
create or replace function public.runs_sponsors(p_user uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp
as $$
  select user_has_permission(p_user, 'sponsors.edit')
     and (exists (select 1 from profile_roles where user_id = p_user and role = 'coordinator')
          or not exists (select 1 from profile_roles r where r.role = 'coordinator' and user_has_permission(r.user_id, 'sponsors.edit')));
$$;

/** My rows for "Waiting on you": promises that are late or due within a week. */
create or replace function public.sponsor_promises_inbox()
returns jsonb
language sql stable security definer set search_path = public, pg_temp
as $$
  with t as (select (now() at time zone 'America/New_York')::date as today, auth.uid() as me),
  mine as (
    select p.what, p.due_on, p.due_on < t.today as late, c.id as card_id, c.name,
           user_has_permission(p.owner_id, 'sponsors.view') or user_has_permission(p.owner_id, 'sponsors.edit') as named,
           p.owner_id = t.me as is_me, t.today
    from sponsor_promises p join sponsor_cards c on c.id = p.card_id cross join t
    where p.done_at is null and p.removed_at is null and p.due_on <= t.today + 7
      and (has_permission('sponsors.view') or has_permission('sponsors.edit')))
  select coalesce(jsonb_agg(jsonb_build_object('app', 'sponsors', 'kind', 'promise', 'title', 'Promised to ' || r.name || ': ' || r.what,
    'note', 'Sponsors · ' || case when r.late then 'was due ' || to_char(r.due_on, 'Mon FMDD') when r.due_on = r.today then 'due today'
                                  else 'due ' || to_char(r.due_on, 'Dy Mon FMDD') end || case when coalesce(r.named, false) then '' else ' · nobody is on it' end,
    'href', 'sponsors/#/sponsors/' || r.card_id, 'count', null, 'due', r.due_on, 'urgent', r.late) order by r.due_on), '[]')
  from (select * from mine where case when coalesce(named, false) then is_me else runs_sponsors(auth.uid()) end order by due_on limit 10) r;
$$;

/** 107, and 111: what we promised sponsors, in with the follow-ups. */
create or replace function public.my_inbox()
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare
  n   int := 0;
  out jsonb := my_inbox_075();
begin
  if auth.uid() is null then return out; end if;
  -- most urgent first, then soonest, as in my_inbox_075
  select coalesce(jsonb_agg(x order by (x ->> 'urgent')::boolean desc, x ->> 'due' nulls last), '[]') into out
  from jsonb_array_elements(out || sponsor_promises_inbox()) x;
  out := season_inbox() || out;
  if not has_permission('people.accept') then return out; end if;
  select count(*) into n from waiting_people() w where w.email_confirmed;
  if n = 0 then return out; end if;
  return jsonb_build_array(jsonb_build_object('app', 'people', 'kind', 'join',
    'title', case when n = 1 then '1 person wants' else n || ' people want' end || ' to join the team',
    'note', 'Today › Waiting to join the team', 'href', 'index.html#waiting', 'count', n, 'due', null, 'urgent', false)) || out;
end;
$$;

revoke execute on function public.move_sponsor_promises(uuid, uuid), public.runs_sponsors(uuid), public.renew_sponsor_card_027(uuid, text),
  public.ask_sponsors_again_027(uuid[], text, text), public.restore_deleted_record_107(bigint) from public, anon, authenticated;
revoke execute on function public.save_sponsor_promise(uuid, uuid, jsonb), public.remove_sponsor_promise(uuid, boolean), public.sponsor_promises_inbox(),
  public.renew_sponsor_card(uuid, text), public.ask_sponsors_again(uuid[], text, text), public.delete_sponsor_card(uuid),
  public.restore_deleted_record(bigint) from public, anon;
grant execute on function public.save_sponsor_promise(uuid, uuid, jsonb), public.remove_sponsor_promise(uuid, boolean), public.sponsor_promises_inbox(),
  public.renew_sponsor_card(uuid, text), public.ask_sponsors_again(uuid[], text, text), public.delete_sponsor_card(uuid),
  public.restore_deleted_record(bigint) to authenticated;

select public.migration_done(111, '111_sponsor_promises.sql');
