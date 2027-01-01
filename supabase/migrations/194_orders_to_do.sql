-- The Treasurer's number is the same everywhere: what they can do now. The pages count it with waitsFor() and toBuy() in shared/open-requests.js;
-- this is that rule for the line in my_inbox() (the Inbox and Today) and for what an AI is told. Approved by the department and ready to place
-- counts, and so do purchases added in Finances that still need a step; people to pay back don't. tests/ordersToDo.test.mjs compares the two.
-- Nobody sees more than before: they run as the person, so the purchases are read under their own rules.
select public.migration_begin(194);

/** What an approved order waits for, by its step and the steps as they are set up (settings "ledger"): "ready", "to_submit" or "dept". As waitsFor(). */
create or replace function public.order_waits_for(p_step text, p_ledger jsonb)
returns text language sql immutable set search_path = public, pg_temp
as $$
  with s as (select distinct on (key) key, n, hidden from ai_ledger_steps_of(p_ledger) where counts = 'pipeline' order by key, n),
    at as (select key, n from s where key in (p_step, 'to_submit') order by key = p_step desc nulls last limit 1)
  select case when not exists (select 1 from s where s.n > at.n and not s.hidden) then 'ready'
    when at.key <> 'dept_approved' and (at.key = 'to_submit' or at.n < (select n from s where key = 'sent')) then 'to_submit' else 'dept' end from at;
$$;

/**
 * The Treasurer's count, as toBuy(): {buy: what they can do now, sent: with the department, says: "3 requests to order, 1 already sent"}. Approved
 * requests of every season and, for who changes Finances, this season's purchases added there. Who may not see Finances, or whose AI may not,
 * gets all requests as to order and never hears of a purchase.
 */
create or replace function public.orders_to_do()
returns jsonb language sql stable set search_path = public, pg_temp
as $$
  with me as (select f.sees, f.sees and has_permission('finances.edit') as changes, (select value from app_settings where key = 'ledger') as ledger, (select value ->> 'season' from app_settings where key = 'general') as season
      from (select sees_finances() and (ai_client() is null or ai_fin()) as sees) f),
    at as (select case when me.sees then (select f.dept_status from finance_purchases f where f.request_id = r.id) end as step, false as added from me, requests r where r.status = 'Approved'
      union all select f.dept_status, true from me, finance_purchases f where me.changes and f.request_id is null and f.season = me.season
        and f.dept_status in (select key from ai_ledger_steps_of(me.ledger) where counts = 'pipeline')),
    waits as (select step, added, order_waits_for(step, me.ledger) as w from me, (select step, added, count(*) from at group by 1, 2) x(step, added, n), generate_series(1, x.n)),
    n as (select count(*) filter (where w <> 'dept') as buy, count(*) filter (where w = 'dept') as sent, case when coalesce(bool_or(added), false) then 'purchase' else 'request' end as thing from waits)
  select jsonb_build_object('buy', buy, 'sent', sent, 'says', concat_ws(', ', case when buy > 0 then buy || ' ' || thing || case when buy = 1 then '' else 's' end || ' to order' end,
    case when sent > 0 and buy > 0 then sent || ' already sent' when sent > 0 then sent || ' ' || thing || case when sent = 1 then '' else 's' end || ' already sent' end)) from n;
$$;

/** The same for an AI: the words and the number of the line in "inbox_waiting". */
create or replace function public.ai_to_buy()
returns jsonb language sql stable set search_path = public, pg_temp
as $$ select orders_to_do() $$;

-- The line in the Inbox and on Today: the version there is now (172), with only these lines changed.
do $patch$
declare
  v text := replace(pg_get_functiondef('public.my_inbox_075()'::regprocedure), E'\r', '');
  p record;
begin
  if strpos(v, 'orders_to_do()') = 0 then   -- (else it is there already: run again after a failure)
    for p in select * from (values
      ($x$  mine uuid[];$x$, $x$  mine uuid[];
  todo jsonb;$x$),
      ($x$      select count(*) into n from requests where status = 'Approved';
      if n > 0 then$x$, $x$      todo := orders_to_do();   -- 194: what can be done now, in the words of the pages
      if todo ->> 'says' <> '' then$x$),
      ($x$'title', n || case when n = 1 then ' approved request' else ' approved requests' end || ' to order',$x$, $x$'title', todo ->> 'says',$x$),
      ($x$'note', 'Orders › Queue › To order', 'href', 'orders/#/treasurer', 'count', n,$x$, $x$'note', 'Orders › Queue › To order', 'href', 'orders/#/treasurer', 'count', nullif(todo -> 'buy', '0'),$x$)) x(was, becomes)
    loop
      p.was := replace(p.was, E'\r', '');
      if (length(v) - length(replace(v, p.was, ''))) / length(p.was) <> 1 then raise exception 'my_inbox_075(): this isn''t there once: %', p.was; end if;
      v := replace(v, p.was, replace(p.becomes, E'\r', ''));
    end loop;
    execute v;
  end if;
end $patch$;

-- They run as the person, inside my_inbox() and an AI's tools, so they have to be open to people too.
revoke execute on function public.order_waits_for(text, jsonb), public.orders_to_do(), public.ai_to_buy() from public, anon;
grant execute on function public.order_waits_for(text, jsonb), public.orders_to_do(), public.ai_to_buy() to authenticated;

select public.migration_done(194, '194_orders_to_do.sql');
