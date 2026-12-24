select public.migration_begin(104);

-- =============================================================================
-- 104: Finances: money that came in, payment by payment
-- =============================================================================
--
--   A funding source had one "received" total and one date, however many times it paid. Now each payment is kept with
--   its own day, amount and note (Finances → Funding → + Money in), and adds itself to the total.
--     finance_payments              one row per payment into a funding source: how much, when, a note.
--     add_fund_payment              adds one, and adds it to the source's received total.
--     delete_fund_payment           takes one off again (and off the total).
--     save_fund                     same as before, but the received total can't go below its payments.
--     delete_fund / put it back     a deleted source keeps its payments, and gets them back when it's restored.
--     sponsor_cards.received_on     the day a sponsor's money came in (save_sponsor_card takes it).
--
--   Nothing already saved changes: what a source had received stays its total, with the date it had.
-- =============================================================================

create table if not exists public.finance_payments (
  id uuid primary key default gen_random_uuid(),
  fund_id uuid not null references public.finance_funds(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  received_on date not null,
  note text not null default '',
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id) on delete set null
);
create index if not exists finance_payments_fund_idx on public.finance_payments (fund_id, received_on);

alter table public.finance_payments enable row level security;
drop policy if exists "finances readers" on public.finance_payments;
create policy "finances readers" on public.finance_payments for select to authenticated
  using (has_permission('finances.view') or has_permission('finances.edit'));
revoke all on public.finance_payments from public, anon, authenticated;
grant select on public.finance_payments to authenticated;
drop trigger if exists require_member_write on public.finance_payments;
create trigger require_member_write before insert or update or delete on public.finance_payments
  for each row execute function public.require_member_write();

alter table public.sponsor_cards add column if not exists received_on date;

create or replace function public.add_fund_payment(p_fund uuid, p_amount text, p_on text, p_note text default '')
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_amount text := trim(coalesce(p_amount, ''));
begin
  perform require_permission('finances.edit');
  if v_amount !~ '^\d{1,9}(\.\d{1,2})?$' or v_amount::numeric <= 0 then
    raise exception 'Enter an amount more than $0, like 2500 or 2500.50.';
  end if;
  if coalesce(p_on, '') !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Pick the day it came in.'; end if;
  perform 1 from finance_funds where id = p_fund for update;
  if not found then raise exception 'That funding source was deleted by someone else.'; end if;
  insert into finance_payments (fund_id, amount, received_on, note, created_by)
  values (p_fund, v_amount::numeric, p_on::date, left(trim(coalesce(p_note, '')), 300), auth.uid())
  returning id into v_id;
  update finance_funds set received = coalesce(received, 0) + v_amount::numeric, updated_at = now(), updated_by = auth.uid() where id = p_fund;
  return v_id;
end;
$$;

create or replace function public.delete_fund_payment(p_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_fund uuid;
  v_amount numeric;
begin
  perform require_permission('finances.edit');
  select fund_id into v_fund from finance_payments where id = p_id;
  if not found then return; end if;   -- someone else took it off already
  perform 1 from finance_funds where id = v_fund for update;
  delete from finance_payments where id = p_id returning amount into v_amount;
  if v_amount is null then return; end if;
  update finance_funds set received = coalesce(received, 0) - v_amount, updated_at = now(), updated_by = auth.uid() where id = v_fund;
end;
$$;

-- ---- A source's received total never goes below the payments listed under it ------------------------------
alter function public.save_fund(uuid, jsonb) rename to save_fund_085;

create or replace function public.save_fund(p_id uuid, p_fields jsonb)
returns uuid
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_id uuid;
  v_paid numeric;
begin
  v_id := save_fund_085(p_id, p_fields);
  if p_fields ? 'received' then
    select sum(amount) into v_paid from finance_payments where fund_id = v_id;
    if v_paid is not null and coalesce((select received from finance_funds where id = v_id), 0) < v_paid then
      raise exception 'Its payments already add up to %. Take a payment off instead.', to_char(v_paid, 'FM$999,999,990.00');
    end if;
  end if;
  return v_id;
end;
$$;

-- ---- Deleting a source and putting it back (096's functions, with the payments) ---------------------------
create or replace function public.delete_fund(p_id uuid)
returns void
language plpgsql security definer set search_path = public, pg_temp
as $$
declare f finance_funds;
begin
  perform require_permission('finances.edit');
  select * into f from finance_funds where id = p_id;
  if found then
    perform keep_deleted('fund', f.id, coalesce(nullif(trim(f.name), ''), 'Funding source'), f.season, to_jsonb(f),
      jsonb_build_object('linked_sponsor_cards', coalesce((select jsonb_agg(id) from sponsor_cards where fund_id = f.id), '[]'),
                         'payments', coalesce((select jsonb_agg(to_jsonb(p)) from finance_payments p where p.fund_id = f.id), '[]')));
  end if;
  delete from finance_funds where id = p_id;
end;
$$;

alter function public.restore_deleted_record(bigint) rename to restore_deleted_record_096;

create or replace function public.restore_deleted_record(p_id bigint)
returns jsonb
language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_done jsonb := restore_deleted_record_096(p_id);
  d deleted_records;
begin
  select * into d from deleted_records where id = p_id;
  if d.kind = 'fund' then
    insert into finance_payments (id, fund_id, amount, received_on, note, created_at, created_by)
    select p.id, p.fund_id, p.amount, p.received_on, p.note, p.created_at, (select id from profiles where id = p.created_by)
    from jsonb_populate_recordset(null::finance_payments, coalesce(d.children -> 'payments', '[]')) p
    on conflict (id) do nothing;
  end if;
  return v_done;
end;
$$;

-- ---- The day a sponsor's money came in ---------------------------------------------------------------------
alter function public.save_sponsor_card(uuid, jsonb) rename to save_sponsor_card_086;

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
  return v_id;
end;
$$;

revoke execute on function public.save_fund_085(uuid, jsonb), public.save_sponsor_card_086(uuid, jsonb), public.restore_deleted_record_096(bigint)
  from public, anon, authenticated;
revoke execute on function public.add_fund_payment(uuid, text, text, text), public.delete_fund_payment(uuid), public.save_fund(uuid, jsonb),
  public.save_sponsor_card(uuid, jsonb), public.restore_deleted_record(bigint) from public, anon;
grant execute on function public.add_fund_payment(uuid, text, text, text), public.delete_fund_payment(uuid), public.save_fund(uuid, jsonb),
  public.save_sponsor_card(uuid, jsonb), public.restore_deleted_record(bigint) to authenticated;

select public.migration_done(104, '104_fund_payments.sql');
