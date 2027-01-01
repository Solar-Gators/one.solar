/**
 * Shows a database function as it is now, to copy before changing it:
 *
 *   npm run function my_site_inbox              (several names are fine)
 *
 * A migration can change a few words inside a function without writing it again, so for some of them no file has the current text.
 * This runs every migration on a database in memory and asks that one. It never looks at the live database.
 */
import { pathToFileURL } from 'node:url';
import { freshDb } from '../tests/support/supabase-stub.mjs';
import { definitions, isWrittenAt } from './schema-docs.mjs';

/** What to print for a name: its current text, where it was last written whole, and who may call it. `at`: definitions(). */
export async function show(db, name, at = definitions()) {
  const fn = name.replace(/^public\./, '').replace(/\(.*$/, '').toLowerCase();
  const { rows } = await db.query(`select p.oid::regprocedure::text as id, pg_get_functiondef(p.oid) as text, p.prosrc as src,
      has_function_privilege('authenticated', p.oid, 'execute') as team, has_function_privilege('anon', p.oid, 'execute') as anyone
    from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p') and p.proname = $1 order by 1`, [fn]);
  if (!rows.length) {
    const near = (await db.query(`select distinct proname as n from pg_proc where pronamespace = 'public'::regnamespace and strpos(proname, $1) > 0 order by 1 limit 12`, [fn])).rows.map((r) => r.n);
    throw new Error(`There is no function called ${fn}.${near.length ? ` There are: ${near.join(', ')}.` : ' Look in docs/reference/schema/.'}`);
  }
  return rows.map((r) => {
    const same = (at[fn] || []).findLast((d) => isWrittenAt(d, r.src)), last = at[fn]?.at(-1);
    const where = same ? `written in ${same.file}, line ${same.line}` : last ? `changed after it was written in ${last.file}, line ${last.line}: copy this text, not that one` : 'built by a migration';
    const id = `public.${r.id.replace(/^public\./, '')}`;
    return `-- ${where}\n${r.text.replace(/\r/g, '').trimEnd()};\n`
      + (r.anyone ? `-- anyone may call it, signed out too\n` : `revoke execute on function ${id} from public, anon${r.team ? '' : ', authenticated'};\n`)
      + (r.team ? `grant execute on function ${id} to authenticated;\n` : '');
  }).join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const names = process.argv.slice(2);
  if (!names.length) { console.error('Which one? npm run function <name>'); process.exitCode = 1; } else {
    const db = await freshDb(), at = definitions();
    for (const name of names) {
      try { console.log(await show(db, name, at)); } catch (err) { console.error(err.message); process.exitCode = 1; }
    }
    await db.close();
  }
}
