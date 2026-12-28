-- Trying again after a lost connection never saves twice, and an order never says "submitted" while it's still a draft.
-- Only adds: one table that remembers what each page's save did, and one function. No row already saved is changed.
-- Every permission check stays where it is: os_save_once calls the same functions the pages call today, as the same person.
select public.migration_begin(145);

/** What a page's save did, so the same save sent again is answered instead of done again. Nobody reads it. */
create table if not exists public.os_saved_once (
  user_id  uuid not null references public.profiles(id) on delete cascade,
  once_id  uuid not null,              -- made by the page when the form is first sent
  what     text not null,
  sent     text not null default '',   -- a fingerprint of what was sent, to tell if it was changed before trying again
  result   jsonb,
  saved_at timestamptz not null default now(),
  primary key (user_id, once_id)
);
alter table public.os_saved_once enable row level security;
revoke all on public.os_saved_once from public, anon, authenticated;

/**
 * Save something new, once. The page sends the same p_once every time it tries; the same person sending it again gets
 * the first answer. Returns { result, again, same }: again = it was already saved; same = and what was sent is unchanged.
 * A save that's refused leaves nothing behind, so it can be put right and sent again.
 */
create or replace function public.os_save_once(p_once uuid, p_what text, p jsonb)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_uid    uuid := auth.uid();
  v_sent   text := md5(coalesce(p, '{}')::text);
  v_first  os_saved_once;
  v_result jsonb;
begin
  if v_uid is null then raise exception 'You must be signed in.'; end if;
  if p_once is null then raise exception 'This save has no id.'; end if;
  -- Two at once: the second waits here for the first to finish.
  insert into os_saved_once (user_id, once_id, what, sent) values (v_uid, p_once, p_what, v_sent) on conflict do nothing;
  if not found then
    select * into v_first from os_saved_once where user_id = v_uid and once_id = p_once;
    if v_first.what <> p_what then raise exception 'This save''s id was used for something else.'; end if;
    return jsonb_build_object('result', v_first.result, 'again', true, 'same', v_first.sent = v_sent);
  end if;

  if p_what = 'purchase' then
    v_result := save_purchase_checked(null, p -> 'fields', null);
  elsif p_what = 'comment' then
    v_result := to_jsonb(os_add_comment(p ->> 'kind', (p ->> 'id')::uuid, p ->> 'body'));
  elsif p_what = 'item_comment' then
    v_result := jsonb_build_object('id', pm_comment((p ->> 'item')::uuid, p ->> 'body',
      array(select x::uuid from jsonb_array_elements_text(coalesce(p -> 'mentions', '[]')) x)) -> 'id');
  elsif p_what = 'sponsor_note' then
    perform add_sponsor_comment((p ->> 'id')::uuid, p ->> 'body');
  elsif p_what = 'sponsor_contact' then
    perform log_sponsor_contact((p ->> 'id')::uuid, nullif(p ->> 'date', '')::date, p ->> 'note');
  else
    raise exception 'Unknown kind of save.';
  end if;

  update os_saved_once set result = v_result where user_id = v_uid and once_id = p_once;
  return jsonb_build_object('result', v_result, 'again', false, 'same', true);
end;
$$;

revoke execute on function public.os_save_once(uuid, text, jsonb) from public, anon;
grant execute on function public.os_save_once(uuid, text, jsonb) to authenticated;

/**
 * 045, and 145: a try after the first one was saved without the page hearing about it does what was asked this time.
 * Still that same draft: it takes what's in the form now, and is submitted if that's what was pressed.
 * Already submitted (or changed since on its own page) and the form says something else: refused, with its number as the
 * detail, instead of leaving the changes out without a word.
 */
create or replace function public.save_request_once(p_client_token uuid, p_request jsonb, p_items jsonb, p_action text)
returns text
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_number text;
  v_sent   text := md5(jsonb_build_array(p_request, p_items)::text);
  r        requests;
  v_first  os_saved_once;
begin
  if p_client_token is null then return save_request(null, p_request, p_items, p_action); end if;
  select * into r from requests where client_token = p_client_token and created_by = auth.uid() for update;
  if found then
    select * into v_first from os_saved_once where user_id = auth.uid() and once_id = p_client_token and what = 'request';
    if not found then   -- first saved before 145, or long ago (the list is tidied): what was sent isn't known
      if r.status <> 'Draft' then
        raise exception '% was already submitted on an earlier try.', r.request_number using errcode = 'OS409', detail = r.request_number;
      elsif p_action <> 'submit' then return r.request_number; end if;
    elsif v_first.sent = v_sent and (r.status <> 'Draft' or p_action <> 'submit') then
      return r.request_number;
    elsif r.status <> 'Draft' then
      raise exception '% was already submitted on an earlier try, without your last changes.', r.request_number
        using errcode = 'OS409', detail = r.request_number;
    elsif (v_first.result ->> 'updated_at')::timestamptz is distinct from r.updated_at then
      raise exception '% was already saved as a draft on an earlier try, and was changed since.', r.request_number
        using errcode = 'OS409', detail = r.request_number;
    end if;
    v_number := save_request(r.id, p_request, p_items, p_action);
  else
    begin
      v_number := save_request(null, p_request, p_items, p_action);
      update requests set client_token = p_client_token where request_number = v_number;
    exception when unique_violation then
      -- The same form got there first a moment ago (two clicks at once, or a reload while it was sent): that one counts.
      if not exists (select 1 from requests where client_token = p_client_token and created_by = auth.uid()) then raise; end if;
      return save_request_once(p_client_token, p_request, p_items, p_action);
    end;
  end if;
  insert into os_saved_once (user_id, once_id, what, sent, result)
  select auth.uid(), p_client_token, 'request', v_sent, jsonb_build_object('updated_at', q.updated_at)
  from requests q where q.request_number = v_number
  on conflict (user_id, once_id) do update set sent = excluded.sent, result = excluded.result, saved_at = now();
  return v_number;
end;
$$;

/**
 * 142, and 145: the timed work (supabase/ops/cron_projects.sql, or whoever opens the Workbench, at most every 30 minutes)
 * also tidies the list above, so no save has to. A try is never repeated after 30 days: what the pages keep lasts 12 hours,
 * an unfinished request 30 days. A draft's row stays while it's a draft: it tells whether the draft was changed since.
 */
create or replace function public.pm_run_scheduled()
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare v jsonb := pmx_run_scheduled_base(); v_n int;
begin
  if coalesce((v ->> 'ran')::boolean, false) is false then return v; end if;
  begin
    perform person_details_expire();
  exception when others then
    raise warning 'Personal details weren''t cleared: %', sqlerrm;
  end;
  begin
    delete from os_saved_once s where s.saved_at < now() - interval '30 days'
      and not (s.what = 'request' and exists (select 1 from requests r where r.client_token = s.once_id and r.status = 'Draft'));
  exception when others then
    raise warning 'The list of saves wasn''t tidied: %', sqlerrm;
  end;
  perform set_config('pm.system', '1', true);
  v_n := pmx_order_alerts();
  perform set_config('pm.system', '', true);
  return v || jsonb_build_object('order_alerts', v_n);
end;
$$;

select public.migration_done(145, '145_safe_saving.sql');
