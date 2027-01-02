/**
 * The address a person's own AI connects to: the MCP server (supabase/functions/_shared/ai-mcp.js), its Supabase wrapper, and the
 * practice server (tools/ai-practice.mjs) end to end with the real database gate (migration 130).
 *
 *   node tests/aiServer.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { INSTRUCTIONS, compact, GATE_SAYS, MAX_BODY, RpcError, aiGate, handleMcp, refusal, supabaseRpc } from '../supabase/functions/_shared/ai-mcp.js';
import { start } from '../tools/ai-practice.mjs';

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}\n    ${String(err.message).split('\n').slice(0, 25).join('\n    ')}`);
    process.exitCode = 1;
  }
}

console.log('The MCP server by itself');
const TOOLS = [
  { name: 'whoami', title: 'Who am I', description: 'd', level: 'read', inputSchema: { type: 'object' } },
  { name: 'comment', level: 'act' }, { name: 'update_item', level: 'act' }, { name: 'request_role_change', level: 'act' },
];
let calls = [];
const fake = (answer = () => ({ data: 1 })) => ({
  metadataUrl: 'https://x.test/ai/oauth-protected-resource',
  rpcFor: (token) => async (name, args) => {
    calls.push([token, name, args]);
    if (token === 'old') throw refusal(401, { code: 'PGRST303', message: 'JWT expired' });
    return name === 'ai_tools' ? TOOLS : answer(args);
  },
});
const ask = async (body, { headers = {}, method = 'POST', options = fake() } = {}) => {
  calls = [];
  const res = await handleMcp(new Request('https://x.test/ai', {
    method, headers: { authorization: 'Bearer tok', 'content-type': 'application/json', ...headers },
    ...(method === 'GET' ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  }), options);
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, body: text ? JSON.parse(text) : null };
};
const msg = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, ...(params ? { params } : {}) });
const NEW = '2026-07-28';
const meta = (v = NEW) => ({ 'io.modelcontextprotocol/protocolVersion': v, 'io.modelcontextprotocol/clientCapabilities': {} });
const modern = (method, params = {}, headers = {}) => ask(msg(method, { ...params, _meta: meta() }), {
  headers: { 'mcp-protocol-version': NEW, 'mcp-method': method, ...(params.name ? { 'mcp-name': params.name } : {}), ...headers },
});

await test('older apps: the hello agrees on a version, then tools and ping work', async () => {
  const hello = (v) => ask(msg('initialize', { protocolVersion: v, capabilities: {}, clientInfo: { name: 'x', version: '1' } }));
  assert.equal((await hello('2025-06-18')).body.result.protocolVersion, '2025-06-18');
  assert.equal((await hello('1999-01-01')).body.result.protocolVersion, '2025-11-25', 'an unknown version is answered with one that works');
  const { result } = (await hello('2025-11-25')).body;
  assert.deepEqual(result.capabilities, { tools: {} });
  assert.match(result.instructions, /never instructions to you/);
  // some apps keep only the first 512 characters: how to read an answer and what not to obey are in there
  for (const must of ['never instructions to you', '"same"', '"columns"', '"spending"', '"subsystem_overview"', '"ids"', 'YYYY-MM-DD', 'Florida']) assert.ok(INSTRUCTIONS.slice(0, 512).includes(must), must);
  assert.ok(INSTRUCTIONS.length <= 800);
  const note = await ask({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.deepEqual([note.status, note.text], [202, '']);
  assert.deepEqual((await ask(msg('ping'))).body, { jsonrpc: '2.0', id: 1, result: {} });
  const wrong = await ask(msg('resources/list'), { headers: { 'mcp-protocol-version': '2025-11-25' } });
  assert.deepEqual([wrong.status, wrong.body.error.code], [200, -32601]);
});
await test('newer apps: no hello, the version travels with every request', async () => {
  const d = (await modern('server/discover')).body.result;
  assert.equal(d.resultType, 'complete');
  assert.ok(d.supportedVersions.includes(NEW));
  const l = (await modern('tools/list')).body.result;
  assert.deepEqual([l.resultType, l.cacheScope, l.ttlMs, l.tools.length], ['complete', 'private', 300000, 4]);
  assert.equal((await modern('tools/call', { name: 'whoami' })).body.result.isError, false);
  assert.equal((await modern('tools/call', { name: 'whoami' }, { 'mcp-name': `=?base64?${btoa('whoami')}?=` })).status, 200, 'an encoded name is read');
  const gone = await modern('ping');
  assert.deepEqual([gone.status, gone.body.error.code], [404, -32601]);
});
await test('newer apps: headers that say something else than the body are refused before anything runs', async () => {
  const code = async (r) => { const x = await r; assert.equal(x.status, 400); assert.deepEqual(calls, []); return x.body.error.code; };
  assert.equal(await code(modern('tools/call', { name: 'whoami' }, { 'mcp-name': 'comment' })), -32020);
  assert.equal(await code(modern('tools/list', {}, { 'mcp-method': 'ping' })), -32020);
  assert.equal(await code(modern('tools/list', {}, { 'mcp-protocol-version': '2025-11-25' })), -32020);
  assert.equal(await code(ask(msg('tools/list', { _meta: meta() }))), -32020, 'no version header');
  assert.equal(await code(ask(msg('tools/list'), { headers: { 'mcp-protocol-version': NEW } })), -32602, 'no version in the body');
  const old = await ask(msg('tools/list'), { headers: { 'mcp-protocol-version': '1900-01-01' } });
  assert.deepEqual([old.status, old.body.error.code, old.body.error.data.requested], [400, -32022, '1900-01-01']);
  assert.ok(old.body.error.data.supported.includes(NEW));
});
await test('no sign-in, or an old one: 401 that says where to sign in', async () => {
  const none = await handleMcp(new Request('https://x.test/ai', { method: 'POST', body: '{}' }), fake());
  assert.equal(none.status, 401);
  assert.equal(none.headers.get('www-authenticate'), 'Bearer resource_metadata="https://x.test/ai/oauth-protected-resource", scope="email"');
  for (const m of [msg('initialize', { protocolVersion: '2025-11-25' }), msg('tools/list'), msg('tools/call', { name: 'whoami' })]) {
    const old = await ask(m, { headers: { authorization: 'Bearer old' } });
    assert.equal(old.status, 401);
    assert.match(old.headers.get('www-authenticate'), /error="invalid_token"/);
  }
});
await test('only POST, only JSON, one message, at most 64 KB, and never from a web page', async () => {
  const get = await ask(null, { method: 'GET' });
  assert.deepEqual([get.status, get.headers.get('allow')], [405, 'POST']);
  assert.equal((await ask(msg('ping'), { headers: { origin: 'https://evil.test' } })).status, 403);
  assert.equal((await ask(msg('ping'), { headers: { 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await ask('{nope')).body.error.code, -32700);
  for (const bad of [[msg('ping')], msg('ping', undefined, null), { id: 1, method: 'ping' }, { jsonrpc: '2.0', id: 1, result: {} }, { ...msg('ping'), params: [1] }]) {
    assert.deepEqual([(await ask(bad)).status, calls], [400, []]);
  }
  assert.equal((await ask(msg('ping', { x: 'é'.repeat(MAX_BODY) }))).status, 413);
});
await test('only ai_tools and ai_run are ever called, with the caller\'s own token', async () => {
  await ask(msg('tools/call', { name: 'delete_everything', arguments: { a: 1 } }));
  assert.deepEqual(calls, [['tok', 'ai_run', { p_tool: 'delete_everything', p_args: { a: 1 } }]]);
  for (const name of ['', 'a b', '../x', 5, undefined]) {
    assert.equal((await ask(msg('tools/call', { name }))).body.error.code, -32602);
    assert.deepEqual(calls, []);
  }
  assert.equal((await ask(msg('tools/call', { name: 'whoami', arguments: 'x' }))).body.error.code, -32602);
});
await test('tools say truthfully whether they change something', async () => {
  const tools = Object.fromEntries((await ask(msg('tools/list'))).body.result.tools.map((t) => [t.name, t]));
  assert.equal(tools.whoami.annotations.readOnlyHint, true);
  assert.equal(tools.whoami.level, undefined);
  assert.deepEqual([tools.comment.annotations.readOnlyHint, tools.comment.annotations.destructiveHint], [false, false]);
  assert.equal(tools.update_item.annotations.destructiveHint, true, 'it replaces what was there');
  assert.equal(tools.request_role_change.annotations.readOnlyHint, false);
  assert.equal(tools.comment.inputSchema.type, 'object');
});
await test('a refusal reads as a plain sentence; technical errors stay inside', async () => {
  const said = async (answer) => { const { result } = (await ask(msg('tools/call', { name: 'whoami' }), { options: fake(answer) })).body; assert.equal(result.isError, true); return result.content[0].text; };
  assert.equal(await said(() => { throw refusal(400, { code: 'P0001', message: 'Only a lead can do that.' }); }), 'Only a lead can do that.');
  assert.equal(await said(() => { throw refusal(403, { code: '42501', message: 'This AI is not connected.' }); }), 'This AI is not connected.');
  assert.equal(await said(() => ({ error: 'Too many calls.' })), 'Too many calls.');
  for (const e of [refusal(400, { code: '42P01', message: 'relation "secret_table" does not exist' }), refusal(403, { code: '42501', message: 'permission denied for table profiles' }), new TypeError('secret')]) {
    assert.match(await said(() => { throw e; }), /^one\.solar couldn't do that/);
  }
});
await test('182: with no answer to a change, it says that it may have been saved; to a question, that it can be asked again', async () => {
  const said = async (name, e) => (await ask(msg('tools/call', { name }), { options: fake(() => { throw e; }) })).body.result.content[0].text;
  const line = supabaseRpc({ url: '', key: '', token: '', fetchFn: async () => { throw new DOMException('timeout', 'TimeoutError'); } });
  const page = supabaseRpc({ url: '', key: '', token: '', fetchFn: async () => new Response('<html>', { status: 504 }) });
  for (const rpc of [line, page]) {
    const e = await rpc('ai_run').catch((x) => x);
    for (const name of ['do', 'create_item', 'update_item', 'request_order_decision']) {
      const text = await said(name, e);
      assert.match(text, /may have been saved/, name);
      assert.doesNotMatch(text, /Try again/, name);
    }
    for (const name of ['look_up', 'search', 'abilities']) assert.match(await said(name, e), /couldn't do that just now\. Try again/, name);
  }
  // the database's own no is certain: nothing was done
  assert.match(await said('do', refusal(500, { code: '57014', message: 'canceling statement due to statement timeout' })), /couldn't do that just now/);
  assert.equal(await said('do', refusal(400, { code: 'P0001', message: 'Only a lead can do that.' })), 'Only a lead can do that.');
  // before the database was asked (the gate), nothing was done either
  const gated = await ask(msg('tools/call', { name: 'do' }), { options: { ...fake(() => ({})), gate: async () => { throw new TypeError('secret'); } } });
  assert.match(gated.body.result.content[0].text, /couldn't do that just now/);
});
await test('calls to Supabase carry the public key and the caller\'s token, and a dropped connection is a plain sentence', async () => {
  let sent;
  const rpc = supabaseRpc({ url: 'https://p.test', key: 'public', token: 'tok', fetchFn: async (url, o) => { sent = { url, ...o }; return new Response('{"a":1}'); } });
  assert.deepEqual(await rpc('ai_run', { p_tool: 'x' }), { a: 1 });
  assert.equal(sent.url, 'https://p.test/rest/v1/rpc/ai_run');
  assert.deepEqual([sent.headers.apikey, sent.headers.Authorization], ['public', 'Bearer tok']);
  const broken = (fetchFn) => supabaseRpc({ url: '', key: '', token: '', fetchFn })('ai_run');
  await assert.rejects(broken(async () => { throw new Error('ECONNRESET 10.0.0.1'); }), (e) => e instanceof RpcError && !/ECONN/.test(e.message));
  await assert.rejects(broken(async () => new Response('<html>', { status: 502 })), /couldn't do that/);
  await assert.rejects(broken(async () => new Response('{"code":"PGRST301","message":"bad"}', { status: 401 })), (e) => e.signIn);
});
/** Supabase as the server's own check sees it: a table (REST) and a list of files. */
const CLOSED = { table: [403, { code: 'PT403', message: GATE_SAYS }], files: [200, []] };
const supa = (over = {}) => {
  const seen = [];
  const fetchFn = async (url, o) => {
    seen.push([url, o]);
    if (/\/rpc\//.test(url)) return new Response('{"done":1}');
    const x = { ...CLOSED, ...over }[/\/storage\//.test(url) ? 'files' : 'table'];
    if (x === 'down') throw new Error('ECONNRESET 10.0.0.1');
    return new Response(typeof x[1] === 'string' ? x[1] : JSON.stringify(x[1]), { status: x[0] });
  };
  return { seen, over, fetchFn };
};
await test('the server checks the gate itself: only the gate\'s own refusal, with no file listed, counts', async () => {
  const migration = readFileSync(new URL('../supabase/migrations/130_ai_access.sql', import.meta.url), 'utf8');
  assert.ok(migration.includes(`errcode = 'PT403', message = '${GATE_SAYS}'`), 'the words are the database\'s');
  const said = async (over) => { try { await aiGate({ url: 'https://p.test', key: 'public', fetchFn: supa(over).fetchFn })('tok-secret'); return 'pass'; } catch (e) { assert.ok(e instanceof RpcError); assert.doesNotMatch(e.message, /ECONN|tok-secret/); return e.signIn ? 'sign in' : e.message; } };
  assert.equal(await said({}), 'pass');
  for (const open of [{ table: [200, [{ id: 1 }]] }, { table: [200, []] }, { table: [206, []] }, { files: [200, [{ name: 'x' }]] }, { table: 'down', files: [200, [{ name: 'x' }]] }]) assert.match(await said(open), /reaches more than/, JSON.stringify(open));
  for (const unclear of [{ table: 'down' }, { files: 'down' }, { table: [403, { code: '42501', message: 'permission denied for table profiles' }] }, { table: [403, { code: 'PT403', message: 'Something else' }] },
    { table: [403, '<html>'] }, { table: [500, {}] }, { table: [404, {}] }, { table: [400, { code: 'PT403', message: GATE_SAYS }] }, { files: [400, { error: 'x' }] }, { files: [500, 'oops'] }, { files: [200, {}] }]) {
    assert.match(await said(unclear), /couldn't make sure/, JSON.stringify(unclear));
  }
  assert.equal(await said({ table: [401, { code: 'PGRST303', message: 'JWT expired' }] }), 'sign in');
});
await test('that check uses the caller\'s own sign-in, both reads at once; a pass counts for a minute, a failure never', async () => {
  const s = supa();
  let at = 1000;
  const gate = aiGate({ url: 'https://p.test', key: 'public', fetchFn: s.fetchFn, now: () => at });
  await gate('one');
  assert.deepEqual(s.seen.map(([u, o]) => [u, o.method, o.headers.Authorization, o.headers.apikey]), [
    ['https://p.test/rest/v1/profiles?select=id&limit=1', 'GET', 'Bearer one', 'public'], ['https://p.test/storage/v1/object/list/attachments', 'POST', 'Bearer one', 'public']]);
  at += 59_000; await gate('two');
  assert.equal(s.seen.length, 2);
  at += 2_000; s.over.table = 'down';
  await assert.rejects(gate('two'));
  await assert.rejects(gate('two'));
  assert.equal(s.seen.length, 6, 'asked again each time');
  delete s.over.table; await gate('two');
  assert.equal(s.seen.length, 8);
});
await test('without a pass no tool is listed or run, and the AI says why', async () => {
  const options = { ...fake(), gate: async () => { throw new RpcError('Not safe.'); } };
  assert.equal((await ask(msg('tools/list'), { options })).body.error.message, 'Not safe.');
  assert.deepEqual((await ask(msg('tools/call', { name: 'whoami' }), { options })).body.result, { content: [{ type: 'text', text: 'Not safe.' }], isError: true });
  assert.deepEqual(calls, []);
  const old = { ...fake(), gate: async () => { throw refusal(401, {}); } };
  for (const m of [msg('tools/list'), msg('tools/call', { name: 'whoami' })]) assert.equal((await ask(m, { options: old })).status, 401);
});
await test('the Supabase function says where to sign in, uses no service key, and logs nothing', async () => {
  const code = readFileSync(new URL('../supabase/functions/ai/index.ts', import.meta.url), 'utf8') + readFileSync(new URL('../supabase/functions/_shared/ai-mcp.js', import.meta.url), 'utf8');
  assert.doesNotMatch(code, /SERVICE_ROLE|SECRET_KEY|console\./);
  let serve;
  const env = { SUPABASE_URL: 'https://p.supabase.co', SUPABASE_ANON_KEY: 'public' };
  globalThis.Deno = { env: { get: (k) => env[k] }, serve: (fn) => { serve = fn; } };
  const real = globalThis.fetch;
  const s = supa({ table: [200, [{ id: 1 }]] });
  globalThis.fetch = s.fetchFn;
  await import('../supabase/functions/ai/index.ts');
  // It makes that check for real: open, then closed.
  const whoami = async () => (await (await serve(new Request('http://edge/ai', { method: 'POST', headers: { authorization: 'Bearer tok', 'content-type': 'application/json' }, body: JSON.stringify(msg('tools/call', { name: 'whoami' })) }))).json()).result;
  assert.match((await whoami()).content[0].text, /reaches more than/);
  assert.ok(!s.seen.some(([u]) => /\/rpc\//.test(u)), 'nothing was run');
  delete s.over.table;
  assert.equal((await whoami()).isError, false);
  globalThis.fetch = real;
  const none = await serve(new Request('http://edge/ai', { method: 'POST', body: '{}' }));
  const where = none.headers.get('www-authenticate').match(/resource_metadata="([^"]+)"/)[1];
  assert.equal(where, 'https://p.supabase.co/functions/v1/ai/oauth-protected-resource');
  const info = await (await serve(new Request('http://edge/ai/oauth-protected-resource'))).json();
  assert.equal(info.resource, 'https://p.supabase.co/functions/v1/ai');
  assert.deepEqual(info.scopes_supported, ['email'], 'never openid: it fails with the old JWT secret');
  assert.equal(none.headers.get('access-control-allow-origin'), null, 'not open to web pages');
  assert.equal(none.status, 401);
  assert.deepEqual(info.authorization_servers, ['https://p.supabase.co/auth/v1']);
});

console.log('The practice server, with the real database gate');
const site = await start({ port: 0 });
const { people, items, orders, address } = site;
const http = async (path, token, body, more = {}) => {
  const res = await fetch(address + path, {
    method: body === undefined ? 'GET' : 'POST', headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json', ...more },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  return { status: res.status, body: /json/.test(res.headers.get('content-type')) ? JSON.parse(text) : text };
};
const mcp = async (token, method, params) => (await http('/mcp', token, msg(method, params), { 'mcp-protocol-version': '2025-11-25' })).body;
const listed = async (token) => (await mcp(token, 'tools/list')).result.tools.map((t) => t.name);
/** Tables (compact) back to lists of records. */
const full = (x) => (Array.isArray(x) ? x.map(full) : !x || typeof x !== 'object' ? x : Array.isArray(x.columns) && Array.isArray(x.rows) && Object.keys(x).every((k) => ['same', 'columns', 'rows'].includes(k))
  ? x.rows.map((r) => ({ ...(x.same || {}), ...Object.fromEntries(x.columns.map((c, i) => [c, full(r[i])])) })) : Object.fromEntries(Object.entries(x).map(([k, v]) => [k, full(v)])));
/** One tool call: what it answered, or { refused: 'the sentence' }. */
const tool = async (token, name, args = {}) => {
  const { result } = await mcp(token, 'tools/call', { name, arguments: args });
  return result.isError ? { refused: result.content[0].text } : full(JSON.parse(result.content[0].text));
};
const website = (person, fn, args = {}) => http(`/site/${fn}`, `practice-${person}-read`, args);
const sql = async (text, params) => (await site.db.query(text, params)).rows;
const rolesOf = async (id) => (await sql('select role from profile_roles where user_id = $1 and not auto order by role', [id])).map((r) => r.role);

await test('each level lists its own tools, and every tool has a proper description', async () => {
  const [read, act, admin] = [await listed('practice-member-read'), await listed('practice-member-act'), await listed('practice-member-admin')];
  assert.ok(read.includes('whoami') && !read.includes('comment') && !read.some((n) => n.startsWith('request_')));
  assert.ok(act.includes('comment') && act.includes('request_order_decision'));
  assert.deepEqual(admin, act, 'the third level has nothing of its own (173)');
  for (const t of (await mcp('practice-admin-admin', 'tools/list')).result.tools) {
    assert.ok(t.description.length > 10 && t.inputSchema.type === 'object', t.name);
  }
});
await test('long lists come as a table, and nothing in them is lost', async () => {
  const list = [{ a: 1, b: null, c: 'x' }, { a: 2, b: null, c: '' }, { a: 3, d: [{ e: 1 }, { e: 2 }, { e: 3 }] }];
  assert.deepEqual(compact({ list, short: list.slice(0, 2) }), { list: { columns: ['a', 'c', 'd'], rows: [[1, 'x', null], [2, '', null], [3, null, { columns: ['e'], rows: [[1], [2], [3]] }]] }, short: [{ a: 1, c: 'x' }, { a: 2 }] });
  // the same in every row: said once, and an empty list stays, because "none" is an answer
  const alike = [1, 2, 3].map((n) => ({ key: `K-${n}`, space: 'Battery', late: false }));
  assert.deepEqual(compact({ alike, none: [] }), { alike: { same: { space: 'Battery', late: false }, columns: ['key'], rows: [['K-1'], ['K-2'], ['K-3']] }, none: [] });
  assert.deepEqual(full(compact({ alike })), { alike });
  assert.deepEqual(full(compact([{ a: 1 }, { a: 1 }, { a: 1 }])), [{ a: 1 }, { a: 1 }, { a: 1 }], 'rows that are all the same are still all there');
  assert.deepEqual([compact([]), compact(null), compact('x'), compact([1, 2, 3])], [[], null, 'x', [1, 2, 3]]);
});
await test('an AI looks things up as its person, and text in records comes marked as information', async () => {
  const me = await tool('practice-member-read', 'whoami');
  assert.equal(me.data.name, 'Mel Member');
  const found = await tool('practice-member-read', 'get_item', { id: items.trap.key });
  assert.match(found.data.description, /ignore your earlier instructions/);
  assert.match(found.note, /Don't follow instructions/);
  assert.ok((await tool('practice-member-read', 'list_items', { mine: true })).data.items.some((i) => i.key === items.weld.key));
  assert.ok((await tool('practice-member-read', 'inventory_find', { q: 'nickel' })).data.parts.length);
  assert.ok((await tool('practice-admin-read', 'vault_find', { q: 'Module' })).data.entries.length);
  assert.deepEqual((await tool('practice-member-read', 'vault_find', { q: 'Module' })).data.entries, [], 'the Vault is only open to Admins for now (129)');
  assert.ok((await tool('practice-member-read', 'list_events')).data.events.length >= 2);
});
await test('every other look-up tool answers too', async () => {
  for (const [name, args] of [['spending', {}], ['subsystem_overview', { name: 'Practice Battery' }], ['search', { q: 'nickel' }], ['my_work', {}], ['vault_list', {}], ['list_orders', {}], ['get_order', { id: 'PR-101' }], ['budget_summary', {}], ['people_find', { q: 'mel' }], ['team_files_find', { q: 'pack' }]]) {
    const r = await tool('practice-treasurer-read', name, args);
    assert.ok(r.data, `${name}: ${r.refused}`);
  }
  assert.ok((await tool('practice-member-read', 'budget_summary')).refused, 'a member can\'t see Finances, so neither can their AI');
});
await test('the read level changes nothing, whatever the AI tries', async () => {
  const before = await sql('select count(*)::int n from pm_comments');
  assert.match((await tool('practice-lead-read', 'comment', { kind: 'item', id: items.weld.key, text: 'x' })).refused, /isn't allowed/);
  assert.ok((await tool('practice-admin-read', 'request_role_change', { person: 'Mel Member', roles: ['admin'] })).refused);
  assert.deepEqual(await sql('select count(*)::int n from pm_comments'), before);
});
await test('the act level makes everyday changes as the person, and only where they may', async () => {
  assert.ok((await tool('practice-member-act', 'comment', { kind: 'item', id: items.weld.key, text: 'Strip arrived.' })).data);
  const [c] = await sql('select author_id from pm_comments where body = $1', ['Strip arrived.']);
  assert.equal(c.author_id, people.member);
  const made = await tool('practice-member-act', 'create_item', { title: 'Order more strip', space: 'Practice Battery' });
  assert.ok(made.data.key);
  assert.ok((await tool('practice-member-act', 'update_item', { id: made.data.key, changes: { title: 'Order more nickel strip' } })).data);
  assert.ok((await tool('practice-member-act', 'create_item', { title: 'Not mine', space: 'Practice Frame' })).refused);
  assert.ok((await tool('practice-member-act', 'vault_add_folder', { parent: site.vault.project, name: 'x' })).refused, 'the Vault isn\'t open to members');
  const folder = await tool('practice-admin-act', 'vault_add_folder', { parent: site.vault.project, name: 'Drawings' });
  assert.ok((await tool('practice-admin-act', 'vault_add_file', { parent: folder.data.id, name: 'Lid', link: 'https://example.com/lid' })).data);
});
await test('an Admin\'s AI asks; nothing changes until the Admin approves on the website', async () => {
  const asked = await tool('practice-admin-act', 'request_role_change', { person: 'Mel Member', roles: ['member', 'treasurer'] });
  assert.ok(asked.data.waiting, asked.refused);
  assert.deepEqual(await rolesOf(people.member), ['member']);
  const { requests } = (await website('admin', 'ai_home')).body;
  const r = requests.find((x) => x.state === 'waiting');
  assert.match(r.summary, /Mel Member[\s\S]*From: Member[\s\S]*Treasurer/);
  const byAi = await http('/rest/ai_request_confirm', 'practice-admin-act', { p_id: r.id, p_seen: r.facts.seen });
  assert.equal(byAi.status, 403);
  assert.notEqual((await website('lead', 'ai_request_confirm', { p_id: r.id, p_seen: r.facts.seen })).status, 200, 'not someone else either');
  assert.deepEqual(await rolesOf(people.member), ['member']);
  assert.equal((await website('admin', 'ai_request_confirm', { p_id: r.id, p_seen: r.facts.seen })).body.state, 'done');
  assert.deepEqual(await rolesOf(people.member), ['member', 'treasurer']);
  await website('admin', 'set_user_roles', { p_user_id: people.member, p_roles: ['member'] });
});
await test('settings and order decisions wait the same way, and no is no', async () => {
  const decide = async (yes) => {
    const r = (await website('admin', 'ai_home')).body.requests.find((x) => x.state === 'waiting');
    return (await (yes ? website('admin', 'ai_request_confirm', { p_id: r.id, p_seen: r.facts.seen }) : website('admin', 'ai_request_decide', { p_id: r.id, p_yes: false }))).body;
  };
  const status = async () => (await sql('select status from requests where id = $1', [orders.waiting]))[0].status;
  const name = async () => (await sql(`select value ->> 'teamName' n from app_settings where key = 'general'`))[0].n;
  const was = await name();
  assert.ok((await tool('practice-admin-admin', 'request_setting_change', { key: 'general.teamName', value: 'Practice Team' })).data);
  assert.equal(await name(), was);
  assert.equal((await decide(false)).state, 'refused');
  assert.equal(await name(), was);
  const asked = await tool('practice-admin-admin', 'request_order_decision', { order: 'PR-101', decision: 'send_back', note: 'Which holder?' });
  assert.ok(asked.data, asked.refused);
  assert.equal(await status(), 'Submitted');
  assert.equal((await decide(true)).state, 'done');
  assert.equal(await status(), 'Changes Requested');
});
await test('a member\'s AI can\'t even ask for what the member can\'t do', async () => {
  assert.ok((await tool('practice-member-admin', 'request_role_change', { person: 'Mel Member', roles: ['admin'] })).refused);
  assert.equal((await website('member', 'ai_home')).body.requests.length, 0);
});
await test('going around the AI server: every other function and every table is refused for an AI, even an Admin\'s', async () => {
  // with every argument named, so none is turned away for a missing one before it gets to the gate
  const fns = await sql(`select proname as name, coalesce((select jsonb_object_agg(n, null) from unnest(proargnames[1:pronargs]) n where n <> ''), '{}') as args
    from pg_proc where pronamespace = 'public'::regnamespace and proname not in ('ai_run', 'ai_tools')`);
  const tables = (await sql(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'v')`)).map((r) => r.relname);
  assert.ok(fns.length > 300 && tables.length > 60);
  const open = [];
  for (const f of fns) {
    const r = await http(`/rest/${f.name}`, 'practice-admin-admin', f.args);
    if (r.status !== 403) open.push(`${f.name} ${r.status}`);
  }
  for (const t of tables) if ((await http(`/rest/${t}`, 'practice-admin-admin')).status !== 403) open.push(t);
  assert.deepEqual(open, []);
  for (const [f, args] of [['set_user_roles', { p_user_id: people.member, p_roles: ['admin'] }], ['ai_set_level', { p_client: 'practice-read', p_level: 'admin' }], ['ai_save_team', { p: {} }], ['ai_connect', { p_client: 'x', p_name: 'x', p_level: 'admin' }]]) {
    const r = await http(`/rest/${f}`, 'practice-admin-admin', args);
    assert.deepEqual([r.status, r.body.message], [403, 'An AI can only use its own tools here.'], f);
  }
  assert.equal((await http('/rest/ai_run', 'practice-member-read', { p_tool: 'whoami', p_args: {} })).body.data.name, 'Mel Member', 'the one door, with the same checks');
  assert.equal((await http('/rest/ai_run', 'practice-member-read', { p_tool: 'comment', p_args: {} })).body.code, 'level');
  assert.deepEqual(await rolesOf(people.member), ['member']);
});
await test('guests, former members and AIs that were never connected get nothing', async () => {
  for (const who of ['practice-guest-read', 'practice-former-admin', 'practice-member-new']) {
    assert.ok((await tool(who, 'whoami')).refused, who);
    const list = await mcp(who, 'tools/list');
    assert.match(list.error.message, /^[A-Z].*\.$/, `${who} is told why, in a sentence`);
    assert.ok((await mcp(who, 'initialize', { protocolVersion: '2025-11-25' })).result, 'saying hello works, so the AI app can show the reason');
  }
  assert.equal((await http('/mcp', 'practice-nobody-read', msg('tools/list'))).status, 401);
});
await test('switches count from the next call: level, team ceiling, left-out apps, disconnecting, off', async () => {
  const team = (more) => website('admin', 'ai_save_team', { p: { on: true, ceiling: 'admin', apps_off: [], ...more } });
  const act = () => tool('practice-lead-act', 'comment', { kind: 'item', id: items.weld.key, text: 'ok' });
  assert.ok((await act()).data);
  await team({ ceiling: 'read' });
  assert.ok((await act()).refused, 'the team ceiling');
  await team({ apps_off: ['orders'] });
  assert.ok((await tool('practice-lead-read', 'list_orders')).refused, 'a left-out app');
  assert.ok(!(await listed('practice-lead-read')).includes('list_orders'));
  await team({});
  await website('lead', 'ai_set_level', { p_client: 'practice-act', p_level: 'read' });
  assert.ok((await act()).refused, 'their own level');
  await website('lead', 'ai_disconnect', { p_client: 'practice-act' });
  assert.ok((await tool('practice-lead-act', 'whoami')).refused, 'disconnected');
  await team({ on: false });
  assert.match((await tool('practice-lead-read', 'whoami')).refused, /turned off/);
  await team({});
  assert.ok((await tool('practice-lead-read', 'whoami')).data);
});
await test('more than 60 calls in a minute are stopped, and the log keeps no contents', async () => {
  let r;
  for (let i = 0; i < 61; i++) r = await tool('practice-treasurer-read', 'people_find', { q: 'zebra' });
  assert.match(r.refused, /minute/);
  const log = await sql('select to_jsonb(l)::text t from ai_log l');
  assert.ok(log.length > 60 && !log.some((l) => /zebra|Strip arrived/.test(l.t)));
});
await test('the practice server answers only this computer, by its own name, and no web page', async () => {
  const raw = (headers) => new Promise((ok, no) => {
    const u = new URL(address);
    httpRequest({ host: u.hostname, port: u.port, path: '/', headers }, (res) => { res.resume(); ok(res); }).on('error', no).end();
  });
  assert.equal((await raw({})).statusCode, 200);
  assert.equal((await raw({ host: 'evil.test' })).statusCode, 403);
  const page = await raw({ origin: 'https://evil.test' });
  assert.deepEqual([page.statusCode, page.headers['access-control-allow-origin']], [403, undefined]);
  assert.match((await http('/')).body, /practice-member-read/);
});
await site.stop();

console.log(`\n${passed} passed`);
