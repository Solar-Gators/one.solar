-- Connecting your own AI is open to everyone on the team, at two levels: "Read only" and "Everyday changes". The third (asking for
-- role, setting and order decisions) is put away for now: nobody can choose it and nothing uses it.
select public.migration_begin(133);

-- 130 said Admins. Guests and former members still can't: is_member is false for them.
create or replace function public.ai_who_may(p_user uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$ select p_user is not null and is_member(p_user) $$;

/** The highest level there is, for anyone. Every check goes through ai_team, so 'admin' here brings the third level back. */
create or replace function public.ai_highest()
returns text language sql immutable set search_path = public, pg_temp
as $$ select 'act' $$;
revoke execute on function public.ai_highest() from public, anon, authenticated;

-- 130, with the ceiling never over ai_highest, and that level for the pages
create or replace function public.ai_team()
returns jsonb language sql stable security definer set search_path = public, pg_temp
as $$
  select jsonb_build_object('on', coalesce(v -> 'on' = 'true'::jsonb, false), 'highest', ai_highest(),
    'ceiling', case when ai_rank(v ->> 'ceiling') = 0 then 'read' when ai_rank(v ->> 'ceiling') > ai_rank(ai_highest()) then ai_highest() else v ->> 'ceiling' end,
    'apps_off', case when jsonb_typeof(v -> 'apps_off') = 'array' then v -> 'apps_off' else '[]' end)
  from (select (select value from app_settings where key = 'ai') as v) x;
$$;

-- 130, without the Vault's tools for people the Vault isn't open to (they could only ever answer "not open")
create or replace function public.ai_tools()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare v jsonb := ai_need('whoami');
begin
  return (select jsonb_agg(jsonb_build_object('name', t ->> 'name', 'title', t ->> 'title', 'description', t ->> 'description', 'level', t ->> 'level', 'inputSchema', ai_schema(t)) order by o)
    from jsonb_array_elements(ai_catalog()) with ordinality x(t, o)
    where ai_rank(t ->> 'level') <= ai_rank(v ->> 'level') and not (v -> 'apps_off' ? (t ->> 'app')) and (t ->> 'app' <> 'vault' or vaultx_in()));
end;
$$;

-- Whoever had the third level gets the second, and what an AI had asked for and nobody approved is closed.
update public.ai_connections set level = 'act' where level = 'admin';
update public.app_settings set value = jsonb_set(value, '{ceiling}', '"act"') where key = 'ai' and value ->> 'ceiling' = 'admin';
update public.ai_requests set state = 'expired', decided_at = now(), result = 'AIs can''t ask for this any more.' where state = 'waiting';

select public.migration_done(133, '133_ai_for_everyone.sql');
