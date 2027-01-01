/**
 * Right after a release the browser still has some old files (it keeps each for 10 minutes). A page must not get old and
 * new ones together: sw.js asks again, and without it the loading message says so and its Reload brings the new ones.
 * A tiny site of its own, with the real sw.js and shared/theme.js, kept by the browser as GitHub Pages lets it.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';

const real = (f) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
const page = (body) => `<!doctype html><script src="/shared/theme.js"></script><main><p class="first-load">Loading…</p></main>${body}`;
const SAME = { '/sw.js': real('sw.js'), '/shared/theme.js': real('shared/theme.js') };
const OLD = { ...SAME, '/version.json': '{"sha":"old"}', '/shared/kit.js': 'export const one = 1;',
  '/': page('<script type="module">import { one } from "/shared/kit.js"; document.querySelector("main").textContent = "home " + one;</script>'),
  '/two/': page('<script type="module" src="/two/main.js"></script>'),
  '/two/main.js': 'import { one } from "/shared/kit.js"; document.querySelector("main").textContent = "two " + one;' };
const NEW = { ...OLD, '/version.json': '{"sha":"new"}', '/shared/kit.js': 'export const one = 1; export const more = 2;',
  '/two/main.js': 'import { more } from "/shared/kit.js"; document.querySelector("main").textContent = "two new " + more;' };

let live, silent, asked, server, home;
test.beforeEach(async () => {
  live = OLD; silent = false; asked = [];
  server = createServer((req, res) => {
    const path = req.url.split('?')[0], body = live[path];
    asked.push(path);
    if (silent && path === '/version.json') return;   // never answers
    if (body === undefined) return res.writeHead(404).end();
    const etag = `"${createHash('md5').update(body).digest('hex')}"`;
    const type = /\.js$/.test(path) ? 'text/javascript' : /json$/.test(path) ? 'application/json' : 'text/html; charset=utf-8';
    const head = { 'content-type': type, 'cache-control': 'max-age=600', etag };
    if (req.headers['if-none-match'] === etag) return res.writeHead(304, head).end();
    res.writeHead(200, head).end(body);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  home = `http://localhost:${server.address().port}`;
});
test.afterEach(() => { server.closeAllConnections(); server.close(); });

const main = (p) => p.locator('main');
/** Home is open, its files are kept, and the service worker is at work. */
async function openHome(p, { worker }) {
  await p.goto(home);
  await expect(main(p)).toHaveText('home 1');
  if (!worker) return;
  await p.evaluate(async () => { await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready; });
  await expect.poll(() => p.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await p.reload();
  await expect(main(p)).toHaveText('home 1');
}

test('after a release a page gets only new files, then is quick again, and opens without a connection', async ({ page: p, context }) => {
  await openHome(p, { worker: true });
  live = NEW;
  await p.goto(`${home}/two/`);
  await expect(main(p)).toHaveText('two new 2');
  // Ten minutes on, nothing is asked again but the version.
  await p.evaluate(async () => (await caches.open('onesolar-v1')).put('/sw-seen', new Response(JSON.stringify({ sha: 'new', at: Date.now() - 700_000 }))));
  asked = [];
  await p.goto(`${home}/two/`);
  await expect(main(p)).toHaveText('two new 2');
  expect(asked.filter((a) => a.endsWith('.js') && a !== '/sw.js')).toEqual([]);
  await context.setOffline(true);
  await new Promise((ok) => { server.close(ok); server.closeAllConnections(); });
  await p.goto(`${home}/two/`);
  await expect(main(p)).toHaveText('two new 2');
});

test('no answer about the version: the page opens as before', async ({ page: p }) => {
  await openHome(p, { worker: true });
  silent = true;
  await p.goto(`${home}/two/`);
  await expect(main(p)).toHaveText('two 1');
});

test('without the service worker the message says it was updated, and Reload opens the new version', async ({ page: p }) => {
  await openHome(p, { worker: false });
  live = NEW;
  await p.goto(`${home}/two/`);
  await expect(main(p)).toContainText('one.solar was just updated.');
  await main(p).getByRole('button', { name: 'Reload' }).click();
  await expect(main(p)).toHaveText('two new 2');
});
