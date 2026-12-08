select public.migration_begin(93);

-- =============================================================================
-- 093: @mentions anywhere in a Workbench item
-- =============================================================================
--
--   "@First Last" told someone only in a comment written in the comment box (the page found the names and passed
--   them to pm_comment). Now the database finds them itself, wherever they're written:
--     * an item's description, "Done means" (acceptance) and its own text fields (custom), when the item is
--       added or changed: only the people newly mentioned are told, so saving again doesn't repeat it;
--     * every comment: the comment box, the comment asked for when moving an item, and an edited comment
--       (only the people the edit adds).
--   The person must be able to see the item (pmx_notify checks), and nobody is told about their own mention.
--   They get it as "mentioned" (Inbox, and email if they get those), the same as a comment mention.
-- =============================================================================

/** Team members named as "@First Last" in p_text (not part of a longer word; "@Ana Li" isn't also "@Ana"). */
create or replace function public.pmx_mentioned(p_text text)
returns uuid[] language plpgsql stable security definer set search_path = public, pg_temp
as $$
declare
  v_left text := lower(coalesce(p_text, ''));
  v_out  uuid[] := '{}';
  v_pat  text;
  r      record;
begin
  if strpos(v_left, '@') = 0 then return v_out; end if;
  -- longest names first; a name found is taken out, so a shorter name inside it isn't found again
  for r in select p.id, lower(trim(p.full_name)) as name from profiles p
           where is_member(p.id) and length(trim(coalesce(p.full_name, ''))) > 1
           order by length(trim(p.full_name)) desc
  loop
    v_pat := '(?<![[:alnum:]])@' || regexp_replace(r.name, '([.*+?^${}()|\[\]\\])', '\\\1', 'g') || '(?![[:alnum:]])';
    if v_left ~ v_pat then
      v_out := v_out || r.id;
      v_left := regexp_replace(v_left, v_pat, ' ', 'g');
    end if;
  end loop;
  return v_out;
end;
$$;

/** The text of an item's own fields, one per line (for finding mentions in long-text fields). */
create or replace function public.pmx_custom_text(p_custom jsonb)
returns text language sql immutable set search_path = public, pg_temp
as $$ select string_agg(value, E'\n') from jsonb_each_text(coalesce(p_custom, '{}')) where jsonb_typeof(p_custom) = 'object'; $$;

create or replace function public.pmx_item_mentions()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  f      record;
  v_who  uuid[];
  v_told uuid[] := '{}';
begin
  for f in
    select * from (values
      (1, 'the description of',  new.description,                case when tg_op = 'UPDATE' then old.description end),
      (2, 'what done means for', new.acceptance,                 case when tg_op = 'UPDATE' then old.acceptance end),
      (3, 'a field on',          pmx_custom_text(new.custom),    case when tg_op = 'UPDATE' then pmx_custom_text(old.custom) end)) x(n, label, nv, ov)
    order by n
  loop
    if f.nv is null or strpos(f.nv, '@') = 0 or f.nv is not distinct from f.ov then continue; end if;
    v_who := array(select x from unnest(pmx_mentioned(f.nv)) x
                   where not (x = any(pmx_mentioned(f.ov))) and not (x = any(v_told)));
    if cardinality(v_who) > 0 then
      perform pmx_notify(v_who, 'mentioned', new.id, 'You were mentioned: ' || new.title,
        coalesce(my_display_name(), 'Someone') || ' mentioned you in ' || f.label || ' ' || new.key || ': ' || left(regexp_replace(f.nv, '\s+', ' ', 'g'), 300));
      v_told := v_told || v_who;
    end if;
  end loop;
  return new;
end;
$$;

drop trigger if exists pm_items_mentions on public.pm_items;
create trigger pm_items_mentions after insert or update of description, acceptance, custom on public.pm_items
  for each row execute function public.pmx_item_mentions();

/**
 * A comment's mentions. pm_comment passes the ones the page found and tells them itself; this adds (and tells)
 * any others, including in the comment asked for when moving an item, and those an edit adds.
 */
create or replace function public.pmx_comment_mentions()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  v_had   uuid[] := case when tg_op = 'UPDATE' then coalesce(old.mentions, '{}') else coalesce(new.mentions, '{}') end;
  v_found uuid[];
  v_new   uuid[];
  v_item  pm_items;
begin
  if new.author_id is null or new.deleted_at is not null or strpos(coalesce(new.body, ''), '@') = 0 then return new; end if;
  v_found := array(select x from unnest(pmx_mentioned(new.body)) x where 'view' = any(pmx_caps_for(new.project_id, x)));
  v_new := array(select x from unnest(v_found) x where not (x = any(v_had)));
  new.mentions := array(select distinct x from unnest(coalesce(new.mentions, '{}') || v_found) x);
  if cardinality(v_new) > 0 then
    select * into v_item from pm_items where id = new.item_id;
    perform pmx_notify(v_new, 'mentioned', new.item_id, 'You were mentioned: ' || coalesce(v_item.title, ''),
      coalesce(my_display_name(), 'Someone') || ' mentioned you on ' || coalesce(v_item.key, 'an item') || ': ' || left(new.body, 300));
  end if;
  return new;
end;
$$;

drop trigger if exists pm_comments_mentions on public.pm_comments;
create trigger pm_comments_mentions before insert or update of body on public.pm_comments
  for each row execute function public.pmx_comment_mentions();

revoke execute on function public.pmx_mentioned(text), public.pmx_custom_text(jsonb), public.pmx_item_mentions(), public.pmx_comment_mentions() from public, anon, authenticated;

select public.migration_done(93, '093_workbench_mentions.sql');
