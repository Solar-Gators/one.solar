/**
 * The sign-in page's picture, title, text and links (Admin → Banner & messages): what the page makes of the settings, who may change them, and
 * the same through an AI.
 *
 *   node tests/signInPage.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STANDARD, MOST, PICTURES, signInLook, landingHtml, linkAddress, linkHref, pictureAttrs, standIn } from '../shared/sign-in-page.js';
import { heroHtml } from '../sgaa/home.js';
import { aiTeam, tests } from './support/ai-team.mjs';

const { test, done } = tests('The sign-in page');
const ROOT = 'https://one.example.test/';
const appUrl = (p = '') => new URL(p, ROOT).href;
const flat = (html) => html.replace(/\s+/g, ' ').replace(/> </g, '><').replace(/&#39;/g, "'").trim();
const page = (signIn, url = (n) => `https://files.example.test/${n}`) => landingHtml(signInLook({ signIn }, url), appUrl, '<div class="auth-wrap"></div>');
const PIC = '11111111-2222-3333-4444-555555555555.jpg';

await test('without settings it is exactly the page it was', () => {
  const was = `<section class="os-landing-hero" aria-label="UF Solar Gators">
      <a class="os-landing-brand" href="${ROOT}">
        <span class="os-landing-logo"><img src="${ROOT}shared/assets/solar-gators-logo.png" alt="Solar Gators" width="800" height="237"></span>
        <span>one<span class="brand-accent">.solar</span></span>
      </a>
      <div class="os-landing-photo"><img src="${ROOT}shared/assets/landing-flare.jpg" alt="Flare, the Solar Gators' solar car, on track" width="1400" height="700"></div>
      <div class="os-landing-copy">
        <p class="os-landing-title">The UF Solar Gators engineering hub</p>
        <p>Parts orders, work and timelines, inventory, events and evals for the team, with one account.</p>
      </div>
    </section>
    <section class="os-landing-side"><div class="auth-wrap"></div><nav class="os-landing-links" aria-label="Public links">
      <a href="https://ufsolargators.org/" rel="noopener">Solar Gators website</a>
      <a href="https://wiki.ufsolargators.org/" rel="noopener">Team wiki</a>
      <a href="${ROOT}sgaa/">Alumni</a>
    </nav></section>`;
  for (const nothing of [undefined, null, {}, [], 'x', { title: '', text: ' ', picture: '' }, { title: 5, text: {}, links: 'x', x: 'a', y: null, picture: 7 }]) assert.equal(flat(page(nothing)), flat(was));
  assert.equal(flat(landingHtml(signInLook(undefined), appUrl, '<div class="auth-wrap"></div>')), flat(was));
  const css = readFileSync(new URL('../shared/onesolar.css', import.meta.url), 'utf8');
  assert.ok(css.includes(`object-position: ${STANDARD.x}% ${STANDARD.y}%`), 'the spot in Admin is where the page has it');
  assert.match(heroHtml({}), /<img src="\.\.\/shared\/assets\/landing-flare\.jpg" alt="The team&#39;s solar car on the road" width="1400" height="700" fetchpriority="high">/);
});

await test('every text is escaped, whatever is in the settings', () => {
  const bad = '"><script>alert(1)</script><img src=x onerror=alert(1)>';
  const html = page({ title: bad, text: bad, alt: bad, picture: PIC, links: [{ name: bad.slice(0, 40), href: 'https://example.org/' }] }, () => 'https://files.example.test/"onerror="x');
  assert.ok(!/<script|<img src=x|"onerror/.test(html));
  assert.equal(html.match(/<img /g).length, 2);
  assert.ok(!/<script/.test(heroHtml({}, { look: signInLook({ signIn: { picture: PIC, alt: bad } }, () => 'https://x.test/a.jpg') })));
});

const GOOD = ['https://example.org', 'http://example.org/a?b=c&d#e', 'HTTPS://Example.org/', 'sgaa/', '/sgaa/', '/', 'events', 'events/#/events', '/orders/?x=1#/new'];
const BAD = ['', ' ', 'javascript:alert(1)', 'JaVaScript:alert(1)', 'java\nscript:alert(1)', 'data:text/html,x', 'vbscript:x', '//evil.test', '/\\evil.test', '\\\\evil.test', 'https:/evil.test', 'https://', 'https://a b', 'https://a"b', "https://a'b", 'https://a<b', 'mailto:a@b.c', 'ftp://a.b', 'blob:x', '#x', '?x', '../x', 'x:y', '/a b', `https://a.b/${'c'.repeat(300)}`];
await test('links: only http, https or a path on this site', () => {
  for (const g of GOOD) assert.equal(linkAddress(g), g);
  for (const b of BAD) assert.equal(linkHref(b, ROOT), '', b);
  assert.equal(linkAddress(' example.org/shop '), 'https://example.org/shop');
  assert.equal(linkHref('/sgaa//evil.test', ROOT), `${ROOT}sgaa//evil.test`);
  assert.equal(linkHref('a/../../../b', ROOT), `${ROOT}b`);
  const html = page({ links: BAD.map((href) => ({ name: 'Bad', href })).slice(0, 5).concat({ name: 'Good', href: '/events/' }, { name: 'Seventh', href: '/' }, null) });
  assert.ok(!html.includes('Bad') && html.includes(`<a href="${ROOT}events/">Good</a>`) && !html.includes('Seventh'));
  assert.ok(!page({ links: [] }).includes('<nav'), 'no links: no empty line');
});

await test('the picture: where it is cut, and the standard one when it is gone or its address can\'t be made', () => {
  const look = signInLook({ signIn: { picture: PIC, alt: 'The team', x: 20, y: 80 } }, (n) => `https://files.example.test/${n}`);
  assert.match(pictureAttrs(look, { src: 'old.jpg', alt: 'Old' }), new RegExp(`^src="https://files.example.test/${PIC}" alt="The team" .* style="object-position: 20% 80%" data-standard="old.jpg" data-standard-alt="Old"$`));
  assert.equal(signInLook({ signIn: { picture: PIC } }, () => 'x').alt, '', 'not the words about another picture');
  for (const url of [() => '', () => null, () => { throw new Error('x'); }]) assert.ok(page({ picture: PIC, alt: 'The team' }, url).includes('landing-flare.jpg" alt="Flare'));
  for (const x of [-1, 101, '5;color:red', NaN]) assert.equal(signInLook({ signIn: { x, y: 5 } }).at, '');
  let heard;
  standIn({ addEventListener: (type, fn, capture) => { assert.deepEqual([type, capture], ['error', true]); heard = fn; } });
  const img = { src: 'gone', alt: 'The team', style: { objectPosition: '20% 80%' }, dataset: { standard: 'old.jpg', standardAlt: 'Old' } };
  heard({ target: img });
  assert.deepEqual([img.src, img.alt, img.style.objectPosition], ['old.jpg', 'Old', '']);
  img.src = 'still';
  heard({ target: img });
  heard({ target: {} });
  assert.equal(img.src, 'still', 'once');
  assert.ok(heroHtml({}, { look }).includes(PIC), 'the Alumni page has the same one');
});

// ---- the database ------------------------------------------------------------------------------------------------------
const t = await aiTeam();
const { one, admin } = t;
const mel = await t.person('Mel Member', ['member']), cleo = await t.person('Cleo Chief', ['ce', 'member']);
const look = async () => (await one(`select value from app_settings where key = 'appearance'`)).value;
const save = async (who, signIn) => t.by(who, 'update_settings', 'appearance', { ...(await look()), signIn });

await test('only who may change the logo changes it, and signed-out people read it', async () => {
  for (const who of [mel, cleo, null]) await assert.rejects(save(who, { title: 'Mine' }), /site\.customize|permission/i);
  await save(admin, { title: 'Our workshop', picture: PIC, alt: 'The team', x: 20, y: 80.5, links: [{ name: 'Shop', href: 'https://example.org/' }, { name: 'Events', href: '/events/' }] });
  const { rows } = await t.as(null, () => t.db.query(`select value -> 'signIn' as s from app_settings where key = 'appearance'`));
  assert.equal(rows[0].s.title, 'Our workshop');
  await t.as(null, async () => assert.equal((await t.db.query(`update app_settings set value = '{}'`).catch(() => ({ affectedRows: 0 }))).affectedRows ?? 0, 0));
});

await test('the database refuses what the page would leave out', async () => {
  const before = await look();
  const link = (href, name = 'x') => ({ links: [{ name, href }] });
  for (const bad of ['x', 5, [], { more: 1 }, { title: 5 }, { title: 'a\nb' }, { title: 'x'.repeat(81) }, { text: 'x'.repeat(301) }, { alt: 'x'.repeat(201) }, { x: 101 }, { y: -1 }, { x: '5' },
    { picture: '../x.jpg' }, { picture: 'https://evil.test/x.jpg' }, { picture: PIC.replace('jpg', 'svg') }, { picture: 'data:image/svg+xml,x' }, { picture: '' },
    { links: {} }, { links: [5] }, { links: [{ name: 'x' }] }, { links: [{ name: 'x', href: '/', onclick: 'x' }] }, link('/', ' '), link('/', 'x'.repeat(41)), { links: Array(7).fill({ name: 'x', href: '/' }) }]) {
    await assert.rejects(save(admin, bad), /sign-in page|picture/i, JSON.stringify(bad));
  }
  // the page and the database have one rule for addresses
  for (const g of GOOD) await save(admin, link(g));
  for (const b of BAD) await assert.rejects(save(admin, link(b)), /address of "x"/, b);
  assert.deepEqual([MOST.title, MOST.text, MOST.alt, MOST.links, MOST.name, MOST.href], [80, 300, 200, 6, 40, 300]);
  await save(admin, before.signIn);
  assert.deepEqual(await look(), before);
});

await test('going back to an earlier version has the same check; the picture\'s place is public, for JPEGs, and only the same people add to it', async () => {
  const bad = (await one(`insert into settings_history (key, value) values ('appearance', $1) returning id`, [{ signIn: { links: [{ name: 'x', href: 'javascript:x' }] } }])).id;
  await assert.rejects(t.by(admin, 'restore_settings_version', bad), /address of "x"/);
  const sql = readFileSync(new URL(`../supabase/migrations/${(await import('../orders/js/migrations.js')).MIGRATIONS.find((f) => f.endsWith('_sign_in_page.sql'))}`, import.meta.url), 'utf8');
  assert.match(sql, new RegExp(`values \\('${PICTURES}', '${PICTURES}', true, 1048576, array\\['image/jpeg'\\]\\)`));
  assert.match(sql, /for insert to authenticated with check \(bucket_id = 'site-pictures' and \(select public\.is_member\(\)\) and \(select public\.has_permission\('site\.customize'\)\)/);
  assert.ok(!/for (update|delete|all)/.test(sql));
});

await test('through an AI: the words and the links, after the person\'s yes, and what the page says now', async () => {
  assert.deepEqual(await one('select os_sign_in_standard() as s').then((r) => r.s), { title: STANDARD.title, text: STANDARD.text, links: STANDARD.links });
  await t.by(admin, 'update_settings', 'appearance', {});
  const says = async (q) => JSON.stringify((await t.look(admin, 'admin_settings', { group: 'appearance', q })).settings);
  assert.match(await says('title'), /engineering hub/);
  await t.does(admin, 'admin_sign_in_page', { title: 'Our workshop', text: 'All in one place.', message: 'Use your school email.', note: 'x' });
  await t.confirm(admin);
  assert.deepEqual(await look(), { signInMessage: 'Use your school email.', signIn: { title: 'Our workshop', text: 'All in one place.' } });
  await t.does(admin, 'admin_sign_in_page', { link: 'add', name: 'Shop', address: 'https://example.org/shop', after: 'Team wiki' }, { other: { after: 'Alumni' } });
  await t.confirm(admin);
  assert.deepEqual((await look()).signIn.links.map((l) => l.name), ['Solar Gators website', 'Team wiki', 'Shop', 'Alumni']);
  await t.does(admin, 'admin_sign_in_page', { link: 'change', which: 'shop', name: 'Our shop', address: '/events/', after: '' }, { other: { which: 'Alumni' } });
  await t.confirm(admin);
  assert.deepEqual((await look()).signIn.links[0], { name: 'Our shop', href: '/events/' });
  await t.does(admin, 'admin_sign_in_page', { link: 'remove', which: 'Our shop' }, { other: { which: 'Alumni' } });
  await t.confirm(admin);
  assert.ok(!('links' in (await look()).signIn), 'the standard ones are kept as nothing');
  await t.does(admin, 'admin_sign_in_page', { title: '', text: STANDARD.text, message: '' });
  await t.confirm(admin);
  assert.deepEqual(await look(), { signInMessage: '' });
  await save(admin, { picture: PIC });
  await t.does(admin, 'admin_sign_in_page', { picture_description: 'The team at the track' });
  await t.confirm(admin);
  assert.deepEqual((await look()).signIn, { picture: PIC, alt: 'The team at the track' });
  await t.refused(/address of "x"/, admin, 'admin_sign_in_page', { link: 'add', name: 'x', address: 'javascript:alert(1)' });
  await t.refused(/no link called/, admin, 'admin_sign_in_page', { link: 'remove', which: 'Nothing' });
  await t.refused(/isn't used with/, admin, 'admin_sign_in_page', { title: 'x', name: 'y' });
  await t.refused(/like that already/, admin, 'admin_sign_in_page', { title: STANDARD.title });
  for (const who of [mel, cleo]) await t.refused(/./, who, 'admin_sign_in_page', { title: 'x' });
});

await t.db.close();
done();
