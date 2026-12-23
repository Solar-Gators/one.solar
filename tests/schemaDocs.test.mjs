/**
 * docs/reference/schema/ matches the database the migrations build. After adding a migration: npm run schema
 *
 *   node tests/schemaDocs.test.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { build, OUT } from '../tools/schema-docs.mjs';

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 12).join('\n    ')}`);
    process.exitCode = 1;
  }
}
const { pages, unplaced, lost } = await build();

console.log('Database reference');
await test('every table and function belongs to an app', () => assert.deepEqual(unplaced, [], 'add them to APPS in tools/schema-docs.mjs'));
await test('every function is found in the migration that made its current version', () => assert.deepEqual(lost, []));
await test('the pages are up to date (npm run schema)', () => {
  assert.ok(existsSync(OUT), 'missing: run npm run schema');
  assert.deepEqual(readdirSync(OUT).sort(), Object.keys(pages).sort());
  for (const [f, text] of Object.entries(pages)) {
    const saved = readFileSync(new URL(f, OUT), 'utf8').replace(/\r\n/g, '\n');
    assert.ok(saved === text, `docs/reference/schema/${f} is out of date: run npm run schema and commit it`);
  }
});

console.log(`\n${passed} passed`);
process.exit(process.exitCode || 0);
