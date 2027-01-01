select public.migration_begin(187);

-- =============================================================================
-- The sign-in page's picture, title, text and links are settings
-- =============================================================================
-- Until now they were in the code. They are kept in the settings "appearance", under "signIn", beside the logo and the sign-in message: whoever
-- may change those ("Customize lists & appearance") may change these, and signed-out people read them with the same rule ("public appearance").
-- What isn't there is as it comes (os_sign_in_standard), so nothing looks different until somebody changes something.
-- * The picture itself is a file in a public bucket, and the settings have only its name. A logo is small; a photo in the settings would be
--   sent to everybody with every page, and the sign-in page would wait for it.
-- * The links are for everybody: only http, https or a path on this site.
-- * An AI can prepare the words and the links (admin_sign_in_page). The picture stays on the website, as the logo does.

/** What the page says as it comes. The same as STANDARD in shared/sign-in-page.js (compared in tests/signInPage.test.mjs). */
create or replace function public.os_sign_in_standard()
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select '{"title": "The UF Solar Gators engineering hub", "text": "Parts orders, work and timelines, inventory, events and evals for the team, with one account.",
  "links": [{"name": "Solar Gators website", "href": "https://ufsolargators.org/"}, {"name": "Team wiki", "href": "https://wiki.ufsolargators.org/"}, {"name": "Alumni", "href": "sgaa/"}]}'::jsonb $$;

/** An address a link on the sign-in page may have: http(s)://…, or a path on this site like sgaa/ or /events/. The page has the same rule (linkHref). */
create or replace function public.os_sign_in_address(p text)
returns boolean language sql immutable set search_path = public, pg_temp
as $$ select coalesce(length(p) <= 300 and (p ~* '^https?://[a-z0-9][^[:space:][:cntrl:]"''<>\\]*$' or p ~ '^(/|/?[A-Za-z0-9_-]+([/#?][A-Za-z0-9_.~%#?=&/+-]*)?)$'), false) $$;

create or replace function public.validate_sign_in_page_settings(p jsonb)
returns void language plpgsql immutable set search_path = public, pg_temp
as $$
declare k text; l jsonb;
begin
  if p is null or p = 'null' then return; end if;
  if jsonb_typeof(p) <> 'object' or p - '{picture,alt,x,y,title,text,links}'::text[] <> '{}' then raise exception 'The sign-in page can have a picture, its description, a title, a text and links.'; end if;
  foreach k in array array['picture', 'alt', 'title', 'text'] loop
    if p ? k and (jsonb_typeof(p -> k) <> 'string' or p ->> k ~ '[[:cntrl:]]') then raise exception 'The sign-in page''s % has to be plain text on one line.', case k when 'alt' then 'picture description' else k end; end if;
  end loop;
  if p ? 'picture' and p ->> 'picture' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$' then raise exception 'Choose the picture of the sign-in page again.'; end if;
  foreach k in array array['x', 'y'] loop
    if p ? k and (jsonb_typeof(p -> k) <> 'number' or (p ->> k)::numeric not between 0 and 100) then raise exception 'Choose again what stays in view of the sign-in page''s picture.'; end if;
  end loop;
  if length(p ->> 'title') > 80 then raise exception 'The sign-in page''s title can have 80 characters.'; end if;
  if length(p ->> 'text') > 300 then raise exception 'The sign-in page''s text can have 300 characters.'; end if;
  if length(p ->> 'alt') > 200 then raise exception 'The picture description can have 200 characters.'; end if;
  if not p ? 'links' then return; end if;
  if jsonb_typeof(p -> 'links') <> 'array' or jsonb_array_length(p -> 'links') > 6 then raise exception 'The sign-in page can have 6 links.'; end if;
  for l in select * from jsonb_array_elements(p -> 'links') loop
    if jsonb_typeof(l) <> 'object' or l - '{name,href}'::text[] <> '{}' or jsonb_typeof(l -> 'name') is distinct from 'string' or jsonb_typeof(l -> 'href') is distinct from 'string'
      or btrim(l ->> 'name') = '' or length(l ->> 'name') > 40 or l ->> 'name' ~ '[[:cntrl:]]' then raise exception 'Each link on the sign-in page needs a name, 40 characters at most, and an address.'; end if;
    if not os_sign_in_address(l ->> 'href') then raise exception 'The address of "%" must start with https://, or be a path on this site such as sgaa/.', l ->> 'name'; end if;
  end loop;
end;
$$;

-- The pictures: anybody may look (the page is public). Only whoever may change the logo adds one; nobody changes or deletes one from the site, so
-- an earlier version of the settings can always be put back. The page makes every picture a small JPEG first.
do $storage$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('site-pictures', 'site-pictures', true, 1048576, array['image/jpeg']) on conflict (id) do nothing;
  execute 'drop policy if exists "site pictures: add" on storage.objects';
  execute $p$ create policy "site pictures: add" on storage.objects for insert to authenticated with check (bucket_id = 'site-pictures' and (select public.is_member()) and (select public.has_permission('site.customize'))
    and name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.jpg$') $p$;
end
$storage$;

-- ---- For an AI ---------------------------------------------------------------------------------------------------------

/** The words and links as the page shows them now: the team's own, else as they come. */
create or replace function public.aix_sign_in_now(p_look jsonb)
returns jsonb language sql immutable set search_path = public, pg_temp
as $$ select os_sign_in_standard() || coalesce(p_look -> 'signIn', '{}') || jsonb_build_object('message', coalesce(p_look ->> 'signInMessage', '')) $$;
create or replace function public.aix_sign_in_links(p_look jsonb)
returns text language sql immutable set search_path = public, pg_temp
as $$ select coalesce(string_agg((l ->> 'name') || ' (' || (l ->> 'href') || ')', ', ' order by n), '') from jsonb_array_elements(aix_sign_in_now(p_look) -> 'links') with ordinality y(l, n) $$;

create or replace function public.aix_admin_sign_in_page(a jsonb)
returns jsonb language plpgsql set search_path = public, pg_temp
as $$ begin perform ai_team_only(); perform aix_put_settings('appearance', aix_admin_sign_in_page_shows(a) -> 'print' -> 'then'); return '{}'; end; $$;
create or replace function public.aix_admin_sign_in_page_shows(a jsonb)
returns jsonb language plpgsql stable set search_path = public, pg_temp
as $$
declare s jsonb := coalesce((select value from app_settings where key = 'appearance'), '{}'); v_std jsonb := os_sign_in_standard(); g jsonb; k text; x text; v_links jsonb; o jsonb; n jsonb; v_at int; v_after int; v jsonb; w text := a ->> 'link'; v_rows jsonb := '[]';
begin
  perform ai_team_only();
  perform aix_admin_only('site.customize', 'change the sign-in page');
  if not a ?| array['title', 'text', 'message', 'picture_description', 'link'] then raise exception 'Say what to change.'; end if;
  g := coalesce(s -> 'signIn', '{}'); v := s;
  -- words: an empty one, or the standard one, is kept as nothing, as the page does it
  foreach k in array array['title', 'text'] loop
    if a ? k then
      x := btrim(a ->> k);
      g := g - k || case when x in ('', v_std ->> k) then '{}' else jsonb_build_object(k, x) end;
    end if;
  end loop;
  if a ? 'picture_description' then
    if not g ? 'picture' then raise exception 'That is for the team''s own picture, and the sign-in page has the standard one. A picture is chosen on the website.'; end if;
    g := g - 'alt' || case when btrim(a ->> 'picture_description') = '' then '{}' else jsonb_build_object('alt', btrim(a ->> 'picture_description')) end;
  end if;
  if a ? 'message' then v := v || jsonb_build_object('signInMessage', btrim(a ->> 'message')); end if;
  if w is null then perform aix_not_with(a, '{which,name,address,after}', 'nothing in "link"');
  elsif w = 'standard' then
    perform aix_not_with(a, '{which,name,address,after}', w);
    g := g - 'links';
  else
    v_links := aix_sign_in_now(s) -> 'links';
    if w = 'add' then
      perform aix_not_with(a, '{which}', w);
      if btrim(coalesce(a ->> 'name', '')) = '' or btrim(coalesce(a ->> 'address', '')) = '' then raise exception 'A link needs a name and an address.'; end if;
      n := jsonb_build_object('name', btrim(a ->> 'name'), 'href', btrim(a ->> 'address'));
      v_at := jsonb_array_length(v_links);
    else
      select l, (i - 1)::int into o, v_at from jsonb_array_elements(v_links) with ordinality y(l, i) where ai_plain_key(l ->> 'name') = ai_plain_key(a ->> 'which') limit 1;
      if o is null then raise exception 'There is no link called "%". There are: %.', left(a ->> 'which', 60), coalesce((select string_agg(l ->> 'name', ', ') from jsonb_array_elements(v_links) l), 'none'); end if;
      if w = 'remove' then perform aix_not_with(a, '{name,address,after}', w); end if;
      v_links := v_links - v_at;
      n := case when w = 'change' then o || jsonb_strip_nulls(jsonb_build_object('name', nullif(btrim(a ->> 'name'), ''), 'href', nullif(btrim(a ->> 'address'), ''))) end;
    end if;
    if n is not null then
      if a ? 'after' then
        if btrim(a ->> 'after') = '' then v_at := 0;
        else
          select i::int into v_after from jsonb_array_elements(v_links) with ordinality y(l, i) where ai_plain_key(l ->> 'name') = ai_plain_key(a ->> 'after') limit 1;
          if v_after is null then raise exception '"%" isn''t another link on the sign-in page.', left(a ->> 'after', 60); end if;
          v_at := v_after;
        end if;
      end if;
      v_links := coalesce((select jsonb_agg(l order by i) from jsonb_array_elements(v_links) with ordinality y(l, i) where i <= v_at), '[]') || jsonb_build_array(n)
        || coalesce((select jsonb_agg(l order by i) from jsonb_array_elements(v_links) with ordinality y(l, i) where i > v_at), '[]');
    end if;
    g := g - 'links' || case when v_links = v_std -> 'links' then '{}' else jsonb_build_object('links', v_links) end;
  end if;
  v := v - 'signIn' || case when g = '{}' then '{}' else jsonb_build_object('signIn', g) end;
  perform validate_sign_in_page_settings(v -> 'signIn');
  if aix_sign_in_now(v) = aix_sign_in_now(s) then raise exception 'It is like that already.'; end if;
  foreach k in array array['title', 'text', 'message'] loop
    if a ? k then v_rows := v_rows || aix_change(case k when 'message' then 'Message under the sign-in box' else initcap(k) end, aix_sign_in_now(s) ->> k, aix_sign_in_now(v) ->> k); end if;
  end loop;
  if a ? 'picture_description' then v_rows := v_rows || aix_change('Picture description', s -> 'signIn' ->> 'alt', g ->> 'alt'); end if;
  if w is not null then v_rows := v_rows || aix_change('Links', aix_sign_in_links(s), aix_sign_in_links(v)); end if;
  return jsonb_build_object('title', 'Change the sign-in page?', 'yes', 'Change it', 'name', 'Sign-in page', 'link', 'admin/#/admin/text', 'rows', v_rows,
    'warning', 'Anybody can read this page, without signing in.' || case when w in ('add', 'change') then ' People press its links trusting the team: check the address.' else '' end, 'print', jsonb_build_object('now', s, 'then', v), 'fields', a);
end;
$$;

select public.ai_abilities_add($json$[
 {"name": "admin_sign_in_page", "app": "", "kind": "prepare", "title": "Change the sign-in page", "description": "The title, the text, the message and the links on the page where people sign in. Its picture is chosen on the website.", "words": "admin login landing welcome words front",
  "props": {"title": {"type": "string", "maxLength": 80, "description": "Empty: the standard one"}, "text": {"type": "string", "maxLength": 300, "description": "Under the title. Empty: the standard one"}, "message": {"type": "string", "maxLength": 500, "description": "Under the sign-in box. Empty: none"},
   "picture_description": {"type": "string", "maxLength": 200, "description": "For people who can't see the picture"}, "link": {"type": "string", "enum": ["add", "change", "remove", "standard"], "description": "One link at the bottom; standard: all as they came"}, "which": {"type": "string", "maxLength": 40, "description": "The link that is there"},
   "name": {"type": "string", "maxLength": 40}, "address": {"type": "string", "maxLength": 300, "description": "https://…, or a path on this site"}, "after": {"type": "string", "maxLength": 40, "description": "The link it comes after. Empty: first"}, "note": {"type": "string", "maxLength": 1000, "description": "Why, in their words"}},
  "permissions": ["site.customize"]}
]$json$);

-- ---- In place (update_settings is 106's with a line of 125's) ----------------------------------------------------------

do $patch$
declare p record; v text;
begin
  for p in select * from (values
    -- whatever saves the looks, also going back to an earlier version, is checked
    ('public.update_settings(text, jsonb)', $x$  if p_key = 'workflow' and coalesce(jsonb_typeof(p_value -> 'rules'), 'array') <> 'array' then$x$, $x$  if p_key = 'appearance' then
    perform validate_sign_in_page_settings(p_value -> 'signIn');
  end if;
  if p_key = 'workflow' and coalesce(jsonb_typeof(p_value -> 'rules'), 'array') <> 'array' then$x$),
    -- an AI reads what the page says now, also where nobody changed it
    ('public.aix_admin_settings(jsonb)', $x$aix_flat(s.value - 'logo')$x$, $x$aix_flat(s.value - 'logo' || case when s.key = 'appearance' then jsonb_build_object('signIn', aix_sign_in_now(s.value) - 'message') else '{}' end)$x$)) x(fn, was, becomes)
  loop
    v := replace(pg_get_functiondef(p.fn::regprocedure), E'\r', '');
    if (length(v) - length(replace(v, p.was, ''))) / length(p.was) <> 1 then raise exception '%: this isn''t there once: %', p.fn, p.was; end if;
    execute replace(v, p.was, p.becomes);
  end loop;
end $patch$;

revoke execute on function public.os_sign_in_standard(), public.os_sign_in_address(text), public.validate_sign_in_page_settings(jsonb), public.aix_sign_in_now(jsonb), public.aix_sign_in_links(jsonb),
  public.aix_admin_sign_in_page(jsonb), public.aix_admin_sign_in_page_shows(jsonb) from public, anon;
grant execute on function public.os_sign_in_standard(), public.os_sign_in_address(text), public.validate_sign_in_page_settings(jsonb), public.aix_sign_in_now(jsonb), public.aix_sign_in_links(jsonb),
  public.aix_admin_sign_in_page(jsonb), public.aix_admin_sign_in_page_shows(jsonb) to authenticated;

select public.migration_done(187, '187_sign_in_page.sql');
