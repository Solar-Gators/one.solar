/**
 * npm run function <name> (tools/function.mjs): the text it prints is the function as it is now, also where no migration file has it.
 *
 *   node tests/showFunction.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { tests } from './support/ai-team.mjs';
import { fingerprint, freshDb } from './support/supabase-stub.mjs';
import { definitions, OUT } from '../tools/schema-docs.mjs';
import { show } from '../tools/function.mjs';

const db = await freshDb(), at = definitions();
const { test, done } = tests('Show a function as it is now');
const marked = readdirSync(OUT).filter((f) => f !== 'README.md').flatMap((f) => [...readFileSync(new URL(f, OUT), 'utf8').matchAll(/^- `(\w+).*\d{3}:\d+, changed later/gm)].map((m) => m[1]));

await test('running what it prints changes nothing: same text, same people who may call it', async () => {
  assert.ok(marked.length);
  const before = await fingerprint(db);
  for (const name of [...marked, 'my_inbox', 'limits_check', 'os_schedule_ran', 'has_permission']) await db.exec(await show(db, name, at));
  assert.deepEqual(await fingerprint(db), before);
});

await test('it says where the text is written, or that no file has it', async () => {
  for (const name of marked) assert.match(await show(db, name, at), /copy this text, not that one/, name);
  assert.match(await show(db, 'public.aix_counted_cards(jsonb, jsonb)', at), /^-- written in \d{3}_\w+\.sql, line \d+\n/);
});

await test('a name that is not there: it says what comes close', async () => {
  await assert.rejects(show(db, 'my_site', at), /no function called my_site\. There are: my_site_inbox/);
});
done();
await db.close();
