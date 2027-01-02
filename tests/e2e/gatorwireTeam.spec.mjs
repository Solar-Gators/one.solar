/**
 * The team's wiring in GatorWire (migration 134): looking without access, asking for it, a lead allowing it, saving by
 * itself, two people at once, a failed save, a new car, bringing in a file, a locked car, and a phone. Made-up wiring only.
 * Three people take turns in one browser: switching is changing who the fake backend thinks is signed in.
 */
import { test, expect } from '@playwright/test';
import { open, signUp, sql, watch, atOnce } from './helpers.mjs';
import { colorProject, demoProject } from '../support/gatorwire-demo.mjs';

test.describe.configure({ timeout: 240_000 });   // several people signing in one after another, each a fresh page

const LEAD = { name: 'Eli Electrical', email: 'eli@ufl.edu', password: 'password-1' };
const shape = (page, id) => page.locator(`.diagram-paper g[data-cell-id="cell-${id}"]`);
const side = (page, label) => page.locator('.gw-side').getByLabel(label, { exact: true });
const state = (page) => page.locator('.gwt-state b');
const box = (page) => page.locator('.gwt-window');
const menu = async (page, name) => { await page.locator('.gwt-state').click(); await box(page).getByRole('button', { name }).click(); };
const text = (change) => JSON.stringify(demoProject(change));
const stored = async (page) => JSON.parse((await sql(page, 'select v.body from gw_versions v join gw_cars c on c.id = v.car_id and c.version = v.version order by c.created_at limit 1')).at(0).body).dataset;
const by = async (page, email, fn, args) => (await sql(page,   // a teammate, on another computer
  `select ${fn}(${args.map((_, i) => `$${i + 2}`).join(', ')}) as r from (select set_config('request.jwt.claim.sub', (select id::text from profiles where email = $1), false)) who`, [email, ...args]))[0].r;

/**
 * A teammate saves in the very moment this person commits theirs (`type`: their key press or leaving the box): the page can't have
 * looked in between, which it does by itself now and then, and neither change knows of the other.
 */
async function meanwhile(page, event, email, id, project, type) {
  await expect(state(page)).toHaveText('Saved');
  await page.evaluate(([name, params]) => {
    window.theirSave = new Promise((ok, no) => addEventListener(name, () => window.fakeSql(`select gw_save($2, (select version from gw_cars where id = $2), $3) as r
      from (select set_config('request.jwt.claim.sub', (select id::text from profiles where email = $1), false)) who`, params).then(() => ok(true), no), { once: true, capture: true }));
  }, [event, [email, id, project]]);
  await type();
  await page.evaluate(() => window.theirSave);
}

async function become(page, email, path = '/gatorwire/', landmark = '.studio-shell') {
  const [who] = await sql(page, 'select id, email from auth.users where email = $1', [email]);
  await page.evaluate((u) => { const s = JSON.parse(localStorage.getItem('sg-orders-fake-session')); s.user = { ...s.user, ...u }; localStorage.setItem('sg-orders-fake-session', JSON.stringify(s)); }, who);
  await page.goto('about:blank');
  await open(page, path, landmark);
}
/** Eli leads Telemetry in Electrical; Vic and Gia are members. `car` false: no car yet. */
async function team(page, { car = true } = {}) {
  const problems = await watch(page);
  await page.addInitScript(() => { if (location.protocol !== 'about:') localStorage.setItem('gatorwire:details', 'open'); });
  await signUp(page, LEAD, ['member']);
  await sql(page, `insert into org_divisions (id, name, sort) values ('10000000-0000-0000-0000-000000000001', 'Electrical', 1) on conflict do nothing`);
  await sql(page, `insert into org_subsystems (id, division_id, name, sort) values ('20000000-0000-0000-0000-000000000001', (select id from org_divisions where lower(name) = 'electrical' limit 1), 'Telemetry', 1) on conflict do nothing`);
  await sql(page, `update app_settings set value = jsonb_build_object('divisions', (select jsonb_agg(id) from org_divisions where lower(name) = 'electrical')) where key = 'gatorwire'`);
  await sql(page, `insert into roles (key, label) values (eval_seed_key('subsystem_lead'), 'Subsystem Lead') on conflict do nothing`);
  await sql(page, `insert into profile_roles (user_id, role) select id, eval_seed_key('subsystem_lead') from profiles where email = 'eli@ufl.edu' on conflict do nothing`);
  await sql(page, `insert into person_org (user_id, division_id, subsystem_id, main, leads) select p.id, s.division_id, s.id, true, true from profiles p, org_subsystems s where p.email = 'eli@ufl.edu' and s.name = 'Telemetry'`);
  for (const [name, email] of [['Vic Viewer', 'vic@ufl.edu'], ['Gia Granted', 'gia@ufl.edu']]) {
    await sql(page, `insert into auth.users (email, password, raw_user_meta_data, email_confirmed_at) values ($1, 'practice-only-1', jsonb_build_object('full_name', $2::text), now())`, [email, name]);
    await sql(page, `insert into profile_roles (user_id, role) select id, 'member' from profiles where email = $1 on conflict do nothing`, [email]);
    await sql(page, `delete from profile_roles where role = 'guest' and user_id = (select id from profiles where email = $1)`, [email]);
  }
  if (car) await by(page, LEAD.email, 'gw_start', ['Demo Car 5', null, 'file', null, text()]);
  return problems;
}

test('without access: everything can be looked at, nothing invites a change, and asking once is enough', async ({ page }) => {
  const problems = await team(page);
  await become(page, 'vic@ufl.edu');
  await expect(page.locator('.gwt-car')).toContainText('Demo Car 5');
  await expect(state(page)).toHaveText('View only');
  await shape(page, 'J-001').click();
  await expect(page.locator('.gw-side')).toBeVisible();

  // Plain text, no boxes to fill in, and one line that says what to do about it.
  const panel = page.locator('.gw-side');
  await expect(panel.locator('.gw-reading')).toContainText('Connector typeNot filled in yet');
  await expect(panel.locator('.gw-fold').locator('input, select, textarea')).toHaveCount(0);
  await expect(panel).toContainText('You can look at the wiring, but not change it.');
  await expect(page.getByRole('button', { name: 'Edit drawing' })).toHaveCount(0);
  await page.getByRole('button', { name: 'File' }).click();
  await expect(page.locator('.gw-file .menu-popover')).toContainText('Save file');
  await expect(page.locator('.gw-file .menu-popover')).not.toContainText(/Upload a drawing|Clear all/);
  await page.keyboard.press('Escape');

  // The board: every pin and wire, none of the controls for changing them, by mouse or by keyboard.
  await page.getByRole('button', { name: 'Open pins and wires' }).click();
  await expect(page.locator('.ce-head-hint')).toHaveText('Click a wire to see where it goes.');
  await expect(page.locator('.gw-main .ce-contact').first()).toBeVisible();
  for (const control of ['.ce-grip', '.ce-node-title > button:not(.ce-node-name)', '.ce-drop-node', '.ce-place', '.ce-contact-add', '.ce-gap-insert', '.ce-extend', '.gw-card-facts.empty']) {
    expect(await page.locator(`.gw-main ${control}`).evaluateAll((all) => all.filter((el) => el.checkVisibility()).length), control).toBe(0);
  }
  await page.locator('.gw-main .ce-contact').first().dispatchEvent('click');
  await page.locator('.gw-main button.ce-node-name').first().dispatchEvent('click');
  await expect(page.locator('.ce-hint, .ce-node-rename')).toHaveCount(0);
  await page.locator('.ce-line-hit').first().dispatchEvent('click');
  await expect(panel.locator('.gw-reading')).toContainText('GaugeNot filled in yet');
  await page.getByRole('button', { name: 'Back to the drawing' }).click();

  // The list, without tick boxes for changing several.
  await page.getByRole('button', { name: /Parts & wires/ }).click();
  await expect(page.locator('.gw-rows tbody tr')).toHaveCount(15);
  await expect(page.locator('.gw-rows input')).toHaveCount(0);
  await page.locator('.gw-table .gw-close').click();

  await panel.getByRole('button', { name: 'Ask for access' }).click();
  await expect(box(page)).toContainText('Eli Electrical will see it.');
  await box(page).getByLabel(/What do you want to change/).fill('Adding the horn');
  await box(page).getByRole('button', { name: 'Ask for access' }).click();
  await expect(box(page)).toContainText(/Asked on \w+ \d+\./);
  await expect(box(page).getByRole('button', { name: 'Ask for access' })).toHaveCount(0);
  await box(page).getByRole('button', { name: 'Keep looking' }).click();
  await expect(box(page)).toHaveCount(0);   // it was sent: nothing would be lost, so nothing is asked
  await expect(panel).toContainText(/You asked to change it on \w+ \d+\./);
  await page.reload();   // …and it still knows next time
  await shape(page, 'J-001').click();
  await expect(panel).toContainText(/You asked to change it on/);
  await expect(panel.getByRole('button', { name: 'Ask for access' })).toHaveCount(0);

  // A car nobody has drawn yet: no buttons that wouldn't work.
  await by(page, LEAD.email, 'gw_start', ['Demo Car 6', null, 'blank', null, JSON.stringify({ ...demoProject(), dataset: demoProject((ds) => { for (const k of ['components', 'connectors', 'junctions', 'segments', 'links', 'enclosures']) ds[k] = []; }).dataset, diagram: { drawio: '<mxfile><diagram><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel></diagram></mxfile>', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 420"><text>No drawing yet</text></svg>' } })]);
  await page.reload();
  await expect(page.locator('.gwt-car')).toContainText('Demo Car 5');   // a car just started doesn't take everyone along
  await page.locator('.gwt-car').click();
  await Promise.all([page.waitForEvent('load'), page.locator('.pm-pick-opt', { hasText: 'Demo Car 6' }).click()]);
  await expect(page.locator('.gw-empty-page')).toHaveText('Nothing drawn yet for this car');

  // The database refuses too, whatever the page shows.
  const id = (await sql(page, `select id from gw_cars where name = 'Demo Car 5'`)).at(0).id;
  await expect(by(page, 'vic@ufl.edu', 'gw_save', [id, 1, text((ds) => { ds.connectors[0].notes = 'sneaked in'; })])).rejects.toThrow(/access/i);
  expect((await sql(page, 'select count(*)::int as n from gw_requests')).at(0).n).toBe(1);
  expect((await stored(page)).connectors[0].overrides?.manufacturer).toBeUndefined();
  expect(problems).toEqual([]);
});

test('a lead allows it from the Inbox; then the change saves by itself, and says who made it', async ({ page }) => {
  const problems = await team(page);
  await by(page, 'vic@ufl.edu', 'gw_ask', [null, 'Adding the horn']);
  await become(page, LEAD.email, '/inbox/', '.os-inbox-row');
  await page.locator('.os-inbox-row', { hasText: 'Vic Viewer asks to edit the wiring' }).click();
  await expect(page.locator('.os-inbox-preview')).toContainText('Adding the horn');
  await page.locator('.os-inbox-preview').getByRole('button', { name: 'Allow' }).click();
  await expect(page.locator('.os-inbox-row', { hasText: 'Vic Viewer' })).toHaveCount(0);

  await become(page, 'vic@ufl.edu', '/inbox/#/inbox/updates', '.os-inbox-row');
  await expect(page.locator('.os-inbox-row').first()).toContainText('You can edit the wiring now');
  await open(page, '/gatorwire/', '.studio-shell');
  await expect(state(page)).toHaveText('Saved');
  await shape(page, 'J-001').click();
  await side(page, 'Maker').fill('Deutsch');
  await side(page, 'Maker').press('Enter');
  await expect(state(page)).toHaveText(/Saving/);
  await expect.poll(async () => (await stored(page)).connectors.find((c) => c.id === 'J-001').overrides?.manufacturer?.value).toBe('Deutsch');
  await expect(page.locator('.gwt-state')).toContainText('Saved by you');
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.endsWith(':draft')))).toEqual([]);

  await become(page, 'gia@ufl.edu');
  await expect(page.locator('.gwt-state')).toContainText('Saved by Vic Viewer');
  expect(problems).toEqual([]);
});

test('a window that was closed is gone at once, also when the browser is slow to say so', async ({ page }) => {
  await team(page);
  await become(page, LEAD.email);
  await page.evaluate(() => document.addEventListener('close', (e) => e.stopImmediatePropagation(), true));   // it never says so
  for (let i = 0; i < 2; i++) {
    await page.locator('.gwt-state').click();
    await expect(box(page)).toBeVisible();
    await box(page).locator('.gwt-x').click();
    await expect(box(page)).toHaveCount(0);
  }
});

test('giving access with the picker, answering in GatorWire, and ending it', async ({ page }) => {
  await team(page);
  await by(page, 'vic@ufl.edu', 'gw_ask', [null, '']);
  await become(page, LEAD.email, '/gatorwire/#access');
  await expect(box(page)).toContainText('Vic Viewer');
  await box(page).getByRole('button', { name: 'Not now' }).click();
  await expect(box(page).getByText('Asking')).toHaveCount(0);
  await box(page).getByRole('button', { name: 'Give someone access' }).click();
  await page.locator('.pm-pick-q').fill('gia');
  await page.locator('.pm-pick-opt').click();
  await expect(box(page)).toContainText('Eli Electrical gave it on');
  await box(page).getByRole('button', { name: 'End access' }).click();
  await page.locator('.ask-dialog [data-ask-ok]').click();
  await expect(box(page)).toContainText('Nobody yet.');
  await become(page, 'vic@ufl.edu');
  await menu(page, 'Ask for access to edit');
  await expect(box(page)).toContainText('Eli Electrical said not now');
});

test('two people at once: both changes are kept, and the same thing changed twice is asked about', async ({ page }) => {
  await team(page);
  await become(page, LEAD.email);
  await expect(state(page)).toHaveText('Saved');
  const id = (await sql(page, 'select id from gw_cars')).at(0).id;
  // Gia, elsewhere, writes a note on the battery plug while Eli fills in its maker: both are kept, with nothing to ask.
  await sql(page, `insert into gw_editors (user_id) select id from profiles where email = 'gia@ufl.edu'`);
  await by(page, 'gia@ufl.edu', 'gw_save', [id, 1, text((ds) => { ds.connectors.find((c) => c.id === 'J-001').notes = 'Gia was here'; ds.connectors.find((c) => c.id === 'J-004').notes = 'Gia: spare'; })]);
  await shape(page, 'J-001').click();
  await side(page, 'Maker').fill('Deutsch');
  await side(page, 'Maker').press('Enter');
  await expect.poll(async () => { const c = (await stored(page)).connectors; return [c.find((x) => x.id === 'J-001').overrides?.manufacturer?.value, c.find((x) => x.id === 'J-001').notes]; }).toEqual(['Deutsch', 'Gia was here']);
  await page.locator('.gw-close').click();

  const { text: now } = await by(page, 'gia@ufl.edu', 'gw_open', [id, null]);
  const next = JSON.parse(now);
  next.dataset.connectors.find((c) => c.id === 'J-004').notes = 'Gia: for the horn';
  await shape(page, 'J-004').click();
  await side(page, 'Notes').fill('Eli: for the fan');
  await meanwhile(page, 'focusout', 'gia@ufl.edu', id, JSON.stringify(next), () => side(page, 'Notes').blur());
  await page.locator('.gw-close').click();
  await expect(page.getByRole('dialog', { name: 'Changes that clash' })).toBeVisible();
  await page.getByText('Take theirs').first().click();
  await page.locator('.share-actions .primary').click();
  await expect(state(page)).toHaveText('Saved');
  expect((await stored(page)).connectors.find((c) => c.id === 'J-004').notes).toBe('Gia: for the horn');
});

test('half typed while a teammate saves the same: nothing typed is lost or moved, and leaving the box asks which to keep', async ({ page }) => {
  const problems = await team(page);
  await sql(page, `insert into gw_editors (user_id) select id from profiles where email = 'gia@ufl.edu'`);
  await become(page, LEAD.email);
  await expect(state(page)).toHaveText('Saved');
  const [{ id }] = await sql(page, 'select id from gw_cars');
  const record = (ds, x) => ds.connectors.find((c) => c.id === x);
  /** Gia saves a change, and this page looks for changes now instead of within half a minute. */
  const gia = async (change) => {
    const { text: now, version } = await by(page, 'gia@ufl.edu', 'gw_open', [id, null]);
    const next = JSON.parse(now);
    change(next.dataset);
    await by(page, 'gia@ufl.edu', 'gw_save', [id, version, JSON.stringify(next)]);
    await page.evaluate(() => { window.dispatchEvent(new Event('online')); });
    await expect(page.locator('.gwt-state')).toContainText('Saved by Gia Granted');
  };
  const notes = side(page, 'Notes');
  const asks = page.getByRole('dialog', { name: 'Changes that clash' });
  const note = async () => record(await stored(page), 'J-004').notes;
  await shape(page, 'J-004').click();

  // Both write the note: hers waits, and what's being typed stays, with the cursor where it is.
  await notes.fill('Eli: for the fan');
  await notes.evaluate((el) => el.setSelectionRange(5, 5));
  await gia((ds) => { record(ds, 'J-004').notes = 'Gia: for the horn'; record(ds, 'J-004').name = 'Horn plug'; });
  await page.waitForTimeout(500);
  await expect(notes).toHaveValue('Eli: for the fan');
  await expect(notes).toBeFocused();
  expect(await notes.evaluate((el) => el.selectionStart)).toBe(5);
  await notes.blur();
  await expect(asks).toBeVisible();
  await expect(asks.locator('.conflict-item small')).toHaveText('notes:  yours "Eli: for the fan"  ·  theirs "Gia: for the horn"');   // not the name, which only she changed
  if (process.env.GW_SHOTS) { await page.setViewportSize({ width: 1280, height: 800 }); await page.waitForTimeout(300); await page.screenshot({ path: `${process.env.GW_SHOTS}/typed-over-a-teammate.png` }); }
  await page.getByText('Keep mine').click();
  await page.locator('.share-actions .primary').click();
  await expect.poll(note).toBe('Eli: for the fan');
  expect(record(await stored(page), 'J-004').name).toBe('Horn plug');   // hers, and nothing to ask
  expect((await sql(page, `select count(*)::int as n from gw_versions where by_name = 'Gia Granted' and body like '%Gia: for the horn%'`))[0].n).toBe(1);   // under Older versions

  // Typed and put back, or the same words: nothing to ask, and hers shows.
  await expect(state(page)).toHaveText('Saved');
  await notes.fill('Something');
  await gia((ds) => { record(ds, 'J-004').notes = 'Gia: second'; });
  await notes.fill('Eli: for the fan');
  await notes.blur();
  await expect(notes).toHaveValue('Gia: second');
  await notes.fill('The same');
  await gia((ds) => { record(ds, 'J-004').notes = 'The same'; });
  await notes.blur();
  await expect(state(page)).toHaveText('Saved');
  await expect(asks).toHaveCount(0);

  // A number too: the length of a wire, where Enter saves it and goes on to the next one.
  await page.locator('.gw-close').click();
  await page.getByRole('button', { name: /Parts & wires/ }).click();
  await page.locator('.gw-rows tbody tr', { hasText: 'W-001' }).locator('button').first().click();
  const length = page.getByLabel('Length', { exact: true });
  await length.fill('350');
  await gia((ds) => { ds.segments.find((s) => s.id === 'W-001').length_mm = { state: 'VALUE', value: 900 }; });
  await length.press('Enter');
  await expect(asks).toContainText(/yours .*350.* theirs .*900/);
  await page.getByText('Take theirs').click();
  await page.locator('.share-actions .primary').click();
  await expect(state(page)).toHaveText('Saved');
  expect((await stored(page)).segments.find((s) => s.id === 'W-001').length_mm.value).toBe(900);
  await page.locator('.gw-table .gw-close').click();

  // The name of a pin on the board is a box of the build's own: it stays too, although she gave that pin another name.
  await shape(page, 'J-004').click();
  await page.getByRole('button', { name: 'Open pins and wires' }).click();
  const card = page.locator('.gw-main [data-node="J-004"]').first();
  await card.getByTitle(/^Rename or remove/).click();
  const pin = card.locator('.ce-contact-edit input').first();
  const was = await pin.inputValue();
  await pin.fill('HORN');
  await gia((ds) => { const c = record(ds, 'J-004').cavities.find((x) => x.cavity === was); c.cavity = 'BEEP'; for (const s of ds.segments) for (const e of [s.end_a, s.end_b]) if (e.connector === 'J-004' && e.cavity === was) e.cavity = 'BEEP'; });
  await page.waitForTimeout(500);
  await expect(pin).toBeFocused();
  await expect(pin).toHaveValue('HORN');
  await pin.press('Enter');
  await expect(asks).toContainText('HORN');
  await expect(asks).toContainText('BEEP');
  await page.getByRole('button', { name: 'All mine' }).click();
  await page.locator('.share-actions .primary').click();
  await expect(state(page)).toHaveText('Saved');
  expect(record(await stored(page), 'J-004').cavities.map((c) => c.cavity)).toContain('HORN');

  // A save on its way, slowly, when she had saved something else: what is changed meanwhile here isn't lost.
  await page.getByRole('button', { name: 'Back to the drawing' }).click();
  await page.evaluate(async () => {   // her version takes its time to arrive
    const { supabase } = await import('/orders/js/supabase.js');
    const real = supabase.rpc.bind(supabase);
    supabase.rpc = (fn, args) => (fn === 'gw_open' && !window.goOn ? new Promise((go) => { window.goOn = go; }).then(() => real(fn, args)) : real(fn, args));
  });
  const { text: latest, version } = await by(page, 'gia@ufl.edu', 'gw_open', [id, null]);
  const third = JSON.parse(latest);
  record(third.dataset, 'J-001').notes = 'Gia: third';
  await by(page, 'gia@ufl.edu', 'gw_save', [id, version, JSON.stringify(third)]);
  await shape(page, 'J-004').click();
  await side(page, 'Maker').fill('Deutsch');
  await side(page, 'Maker').press('Enter');
  await page.waitForFunction(() => window.goOn);
  await notes.fill('Eli: while it was saving');
  await notes.blur();
  await page.evaluate(() => window.goOn());
  await expect.poll(async () => { const { connectors } = await stored(page); const plug = connectors.find((c) => c.id === 'J-004'); return [connectors.find((c) => c.id === 'J-001').notes, plug.overrides?.manufacturer?.value, plug.notes]; }).toEqual(['Gia: third', 'Deutsch', 'Eli: while it was saving']);
  await expect(notes).toHaveValue('Eli: while it was saving');

  // She changed the drawing, which needs the page loaded again: what is typed until that button is pressed comes along.
  await expect(state(page)).toHaveText('Saved');
  const { text: drawn, version: before } = await by(page, 'gia@ufl.edu', 'gw_open', [id, null]);
  const redrawn = JSON.parse(drawn);
  redrawn.diagram.drawio = redrawn.diagram.drawio.replace('</mxfile>', ' </mxfile>');
  redrawn.diagram.svg = redrawn.diagram.svg.replace('</svg>', ' </svg>');
  await by(page, 'gia@ufl.edu', 'gw_save', [id, before, JSON.stringify(redrawn)]);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const apply = page.getByRole('button', { name: 'Apply and reload' });
  await expect(apply).toBeVisible();
  await notes.fill('Eli: before the new drawing');
  await Promise.all([page.waitForEvent('load'), apply.click()]);
  await expect.poll(note, { timeout: 30_000 }).toBe('Eli: before the new drawing');
  expect(problems).toEqual([]);
});

test('the legend belongs to the car: a viewer only reads it, and two people changing it at once are combined or asked', async ({ page }) => {
  const problems = await team(page, { car: false });
  const withRows = (rows) => JSON.stringify(colorProject((ds) => { if (rows) ds.project.legend = { rows }; }));
  await by(page, LEAD.email, 'gw_start', ['Demo Car 5', null, 'file', null, withRows()]);
  await become(page, LEAD.email);
  const how = page.getByRole('button', { name: 'How this works' });
  const card = page.getByRole('region', { name: 'How this works' });
  await how.click();
  await card.getByRole('button', { name: 'Edit legend' }).click();
  await card.getByLabel('Words for: Pink line').fill('Brake light');
  const [{ id }] = await sql(page, 'select id from gw_cars');
  await by(page, LEAD.email, 'gw_save', [id, 1, withRows([{ id: 'connector', words: 'A plug' }])]);
  await card.getByRole('button', { name: 'Hide: Purple: Lights' }).click();
  await expect.poll(async () => (await stored(page)).project.legend?.rows.map((r) => r.id).sort(), { timeout: 60_000 }).toEqual(['connector', 'line-7a5aa8', 'line-ff00aa']);
  await expect(card.getByLabel(/^Words for: Light grey box/)).toHaveValue('A plug');   // on this screen too

  // The same row both ways: it asks, in words.
  const theirs = await stored(page);
  theirs.project.legend.rows.find((r) => r.id === 'connector').words = 'Their plug';
  await card.getByLabel(/^Words for: Light grey box/).fill('My plug');
  await meanwhile(page, 'keydown', LEAD.email, id, JSON.stringify({ ...colorProject(), dataset: theirs }), () => page.keyboard.press('Enter'));
  await expect(page.locator('.conflict-item')).toContainText('The legend: yours “My plug”  ·  theirs “Their plug”', { timeout: 60_000 });
  await page.getByRole('button', { name: 'All theirs' }).click();
  await page.getByRole('button', { name: 'Keep these' }).click();
  await expect(state(page)).toHaveText('Saved');

  // Someone who can only look: the same card, without a way to change it or the row nobody named.
  await become(page, 'vic@ufl.edu');
  await how.click();
  await expect(card).toContainText('Their plug');
  await expect(card).toContainText('Brake light');
  await expect(card).not.toContainText('Purple');
  await expect(card.getByRole('button')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // …and a double click opens the wires, to look at.
  const [x, y] = await shape(page, 'L-0001').locator('.diagram-hit').evaluate((el) => { const p = el.getPointAtLength(el.getTotalLength() * 0.6).matrixTransform(el.getScreenCTM()); return [p.x, p.y]; });
  await atOnce(page, () => page.mouse.dblclick(x, y));
  await expect(page.locator('.ce-head-hint')).toHaveText('Click a wire to see where it goes.');
  await expect(page.locator('.gw-reading')).toBeVisible();
  await expect(page.locator('.gw-side').locator('input, select, textarea')).toHaveCount(0);
  await page.getByRole('button', { name: 'Back to the drawing' }).click();
  await expect(page.locator('.gw-shell')).toHaveCount(0);
  expect(problems).toEqual([]);
});

test('a save that fails is said, kept in this browser, and sent later, even after closing the page', async ({ page }) => {
  await team(page);
  await become(page, LEAD.email);
  await expect(state(page)).toHaveText('Saved');
  await page.evaluate(() => localStorage.setItem('sg-fake-fail', 'gw_save, gw_look, gw_open'));
  await shape(page, 'J-001').click();
  await side(page, 'Maker').fill('Deutsch');
  await side(page, 'Maker').press('Enter');
  await expect(state(page)).toHaveText('Not saved');
  await expect(page.locator('.gwt-state')).toContainText('Kept in this browser');
  await page.goto('about:blank');
  await open(page, '/gatorwire/', '.studio-shell');
  await shape(page, 'J-001').click();
  await expect(side(page, 'Maker')).toHaveValue('Deutsch');
  await page.evaluate(() => localStorage.removeItem('sg-fake-fail'));
  await expect.poll(async () => (await stored(page)).connectors.find((c) => c.id === 'J-001').overrides?.manufacturer?.value, { timeout: 60_000 }).toBe('Deutsch');
});

test('a link from the search to something of another car, or this one: what isn\'t saved yet, or half typed, isn\'t lost', async ({ page }) => {
  const problems = await team(page);
  await by(page, LEAD.email, 'gw_start', ['Demo Car 6', null, 'file', null, text()]);   // the newest: the one the search looks at
  const [{ id }] = await sql(page, `select id from gw_cars where name = 'Demo Car 5'`);
  const car5 = async () => { await page.evaluate((x) => localStorage.setItem('gatorwire:open', x), id); await become(page, LEAD.email); await expect(page.locator('.gwt-car')).toContainText('Demo Car 5'); await expect(state(page)).toHaveText('Saved'); };
  const jump = (to) => page.evaluate((x) => { location.hash = `#show=${x}`; }, to);
  const maker = async (what) => (await stored(page)).connectors.find((c) => c.id === what).overrides?.manufacturer?.value;

  // half typed in car 5, then the link: car 6 opens, and car 5 has the word
  await car5();
  await shape(page, 'J-001').click();
  await side(page, 'Maker').fill('Deutsch');
  await jump('J-003');
  await expect(page.locator('.gwt-car')).toContainText('Demo Car 6');
  await expect(page.locator('.gw-side')).toContainText('Fan plug');
  expect(await maker('J-001')).toBe('Deutsch');

  // it can't be saved now: it stays in this browser, and is there when car 5 is opened again
  await car5();
  await shape(page, 'J-001').click();
  await page.evaluate(() => localStorage.setItem('sg-fake-fail', 'gw_save'));
  await side(page, 'Maker').fill('Molex');
  await jump('J-003');
  await expect(page.locator('.gwt-car')).toContainText('Demo Car 6');
  await expect(page.locator('.gw-side')).toContainText('Fan plug');
  await page.evaluate((x) => { localStorage.removeItem('sg-fake-fail'); localStorage.setItem('gatorwire:open', x); }, id);
  await open(page, '/gatorwire/', '.studio-shell');
  await expect(page.locator('.gwt-car')).toContainText('Demo Car 5');
  await expect.poll(() => maker('J-001'), { timeout: 60_000 }).toBe('Molex');

  // and within the same car the page only moves on
  await sql(page, `delete from gw_cars where name = 'Demo Car 6'`);
  await car5();
  await shape(page, 'J-001').click();
  await side(page, 'Maker').fill('Amphenol');
  await jump('J-003');
  await expect(page.locator('.gw-side')).toContainText('Fan plug');
  await expect.poll(() => maker('J-001'), { timeout: 30_000 }).toBe('Amphenol');
  expect(problems.filter((p) => !/gw_save|sg-fake-fail|500|400/.test(p))).toEqual([]);
});

test('access that ends, or a car that gets locked, while someone is editing: their work isn\'t lost', async ({ page }) => {
  await team(page);
  await sql(page, `insert into gw_editors (user_id) select id from profiles where email = 'vic@ufl.edu'`);
  await become(page, 'vic@ufl.edu');
  await expect(state(page)).toHaveText('Saved');
  await sql(page, 'delete from gw_editors');
  await shape(page, 'J-001').click();
  await side(page, 'Maker').fill('Deutsch');
  await side(page, 'Maker').press('Enter');
  await expect(state(page)).toHaveText('Not saved');
  await page.locator('.gw-close').click();
  await page.locator('.gwt-state').click();
  await expect(box(page)).toContainText('You have changes that weren\'t saved');
  const [file] = await Promise.all([page.waitForEvent('download'), box(page).getByRole('button', { name: 'Save my changes as a file' }).click()]);
  expect(file.suggestedFilename()).toMatch(/^demo-car-5-my-changes-.*\.json$/);
  await box(page).getByRole('button', { name: 'Throw my changes away' }).click();
  await page.locator('.ask-dialog [data-ask-ok]').click();
  await expect(state(page)).toHaveText('View only');
});

test('locking, unlocking, naming and bringing back an older version', async ({ page }) => {
  await team(page);
  await become(page, LEAD.email);
  await menu(page, 'Lock, so nobody can change it');
  await expect(box(page).getByRole('button', { name: 'Unlock' })).toBeVisible();
  await box(page).getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.gwt-car')).toContainText('Locked');
  await shape(page, 'J-001').click();
  await expect(page.locator('.gw-side')).toContainText('Eli Electrical locked Demo Car 5');
  await page.locator('.gw-side').getByRole('button', { name: 'Unlock' }).click();
  await expect(page.locator('.ask-dialog')).toContainText('Demo Car 5 is locked');
  await page.locator('.ask-dialog [data-ask-ok]').click();   // Unlock
  await expect(page.locator('.gwt-car')).not.toContainText('Locked');
  await side(page, 'Maker').fill('Deutsch');
  await side(page, 'Maker').press('Enter');
  // in the database, not only "Saved" on screen: on a slow computer that can still be about the version before
  await expect.poll(async () => (await stored(page)).connectors.find((c) => c.id === 'J-001').overrides?.manufacturer?.value).toBe('Deutsch');
  await expect(page.locator('.gwt-state')).toContainText('Saved by you');
  await expect(state(page)).toHaveText('Saved');
  await page.locator('.gw-close').click();
  await menu(page, 'Older versions');
  await expect(box(page).locator('li').first()).toContainText('1 connector changed');
  await box(page).locator('li').last().getByRole('button', { name: 'Name it' }).click();
  await page.fill('#ask-text', 'As drawn');
  await page.locator('.ask-dialog [data-ask-ok]').click();
  await expect(box(page).locator('li').last()).toContainText('As drawn');
  await box(page).locator('li').last().getByRole('button', { name: 'Bring back' }).click();
  await Promise.all([page.waitForEvent('load'), page.locator('.ask-dialog [data-ask-ok]').click()]);   // the page opens again with it
  await expect(state(page)).toHaveText('Saved');
  expect((await stored(page)).connectors.find((c) => c.id === 'J-001').overrides?.manufacturer).toBeUndefined();
});

test('bringing in a file says it matches; then a new car copies it, with the lengths to check again', async ({ page }) => {
  const problems = await team(page, { car: false });
  await become(page, LEAD.email);
  await expect(page.locator('.gwt-car')).toContainText('On my own');
  await page.locator('.gwt-car').click();
  await page.locator('.pm-pick-opt', { hasText: 'Bring in a file' }).click();
  await page.setInputFiles('#gwt-file', { name: 'demo.json', mimeType: 'application/json', buffer: Buffer.from(text((ds) => { ds.segments[0].length_mm = { state: 'VALUE', value: 350 }; ds.segments[0].notes = 'Under the seat'; ds.project.legend = { rows: [{ id: 'connector', words: 'A plug' }] }; })) });
  await expect(box(page).locator('.gwt-counts')).toContainText('15');
  await page.fill('#gwt-name', 'Demo Car 5');
  await box(page).getByRole('button', { name: 'Bring it in' }).click();
  await expect(box(page)).toContainText('It all matches the file.');
  await page.keyboard.press('Escape');   // it's there now: closing asks nothing
  await expect(page.locator('.gwt-window, .ask-dialog')).toHaveCount(0);
  await page.locator('.gwt-car').click();
  await page.locator('.pm-pick-opt', { hasText: 'Demo Car 5' }).click();
  await expect(page.locator('.gwt-car')).toContainText('Demo Car 5');

  await page.locator('.gwt-car').click();
  await page.locator('.pm-pick-opt', { hasText: 'Start a new car' }).click();
  await page.fill('#gwt-name', 'Demo Car 6');
  await box(page).getByRole('button', { name: 'Start the car' }).click();
  await expect(page.locator('.gwt-car')).toContainText('Demo Car 6');
  await expect(shape(page, 'J-001')).toBeVisible();
  const six = JSON.parse((await sql(page, `select body from gw_versions v join gw_cars c on c.id = v.car_id where c.name = 'Demo Car 6'`)).at(0).body).dataset;
  expect(six.project.legend).toEqual({ rows: [{ id: 'connector', words: 'A plug' }] });   // the legend goes along
  expect([six.project.name, six.segments[0].length_mm, six.segments[0].notes]).toEqual(['Demo Car 6', { state: 'TBD' }, 'Under the seat\nLength on Demo Car 5: 350 mm. Check it again.']);
  expect((await stored(page)).segments[0].length_mm).toEqual({ state: 'VALUE', value: 350 });
  expect(problems).toEqual([]);
});

test('signed out: GatorWire still works on your own, and the old GitHub copy is offered as a file', async ({ page }) => {
  const problems = await watch(page);
  await page.goto('/gatorwire/onesolar-light.css');
  await page.evaluate((t) => {
    const changed = JSON.parse(t);
    changed.dataset.segments[0].notes = 'never sent';
    localStorage.setItem('gatorwire:shared', '{"owner":"a","repo":"b","path":"project.json"}');
    localStorage.setItem('gatorwire:shared:token', 'not-a-real-token');
    localStorage.setItem('gatorwire:shared:base', JSON.stringify({ sha: 'x', text: t }));
    localStorage.setItem('gatorwire:workspace:draft', JSON.stringify(changed));
  }, text());
  await open(page, '/gatorwire/', '.studio-shell');
  await expect(state(page)).toHaveText('Only in this browser');
  await expect(shape(page, 'J-001')).toBeVisible();
  await expect(page.locator('.gwt-old')).toContainText('changes that were never sent');
  expect(await page.evaluate(() => localStorage.getItem('gatorwire:shared:token'))).toBeNull();   // the file doesn't need it
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('.gwt-old [data-save]').click()]);
  expect(file.suggestedFilename()).toMatch(/\.json$/);
  await page.locator('.gwt-old [data-done]').click();
  expect(await page.evaluate(() => [localStorage.getItem('gatorwire:shared:token'), !!localStorage.getItem('gatorwire:workspace:draft')])).toEqual([null, true]);
  await expect(page.locator('.os-signin')).toBeVisible();
  expect(problems).toEqual([]);
});

test('while one.solar is being updated: a calm message, your own copy, and the way in once it\'s there', async ({ page }) => {
  const problems = await team(page);
  await page.evaluate((t) => { localStorage.setItem('gatorwire:shared', '{}'); localStorage.setItem('gatorwire:workspace:draft', t); }, text());
  await sql(page, 'alter function public.gw_home() rename to gw_home_later');   // the page went live before the migration ran
  await page.clock.install();
  await become(page, LEAD.email);
  const bar = page.locator('.gwt-old');
  await expect(bar).toContainText('GatorWire is being updated');
  await expect(bar).toHaveCount(1);
  await expect(shape(page, 'J-001')).toBeVisible();   // what this browser had
  await page.locator('.gwt-car').click();
  await expect(page.locator('.pm-pick-opt', { hasText: 'Sign in' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await sql(page, 'alter function public.gw_home_later() rename to gw_home');
  await page.clock.fastForward(61_000);
  await bar.getByRole('button', { name: 'Open them' }).click();
  await expect(page.locator('.gwt-car')).toContainText('Demo Car 5');
  expect(problems).toEqual([]);
});

test('a guest doesn\'t get the team\'s wiring; a file opened in a car opens on your own', async ({ page }) => {
  await team(page);
  await sql(page, `delete from profile_roles where user_id = (select id from profiles where email = 'gia@ufl.edu')`);
  await sql(page, `insert into profile_roles (user_id, role) select id, 'guest' from profiles where email = 'gia@ufl.edu'`);
  await become(page, 'gia@ufl.edu');
  await expect(page.locator('.gwt-car')).toContainText('On my own');
  await expect(shape(page, 'J-001')).toHaveCount(0);
  await page.locator('.gwt-state').click();
  await expect(box(page)).toContainText('The team\'s wiring is for people on the team');
  await sql(page, `update profile_roles set role = 'alumni' where user_id = (select id from profiles where email = 'gia@ufl.edu')`);
  await become(page, 'gia@ufl.edu');
  await expect(page.locator('.gwt-car')).toContainText('On my own');
  await expect(shape(page, 'J-001')).toHaveCount(0);
  await become(page, LEAD.email);
  await expect(page.locator('.gwt-car')).toContainText('Demo Car 5');
  await page.locator('input[type=file][accept*="json"]').first().setInputFiles({ name: 'mine.json', mimeType: 'application/json', buffer: Buffer.from(text((ds) => { ds.connectors[0].name = 'My own plug'; })) });
  await page.locator('.ask-dialog [data-ask-ok]').click();
  await expect(page.locator('.gwt-car')).toContainText('On my own');
  expect((await stored(page)).connectors[0].name).toBe('Battery plug');
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true });
  test('the car, the state and asking for access fit', async ({ page }) => {
    await team(page);
    await become(page, 'vic@ufl.edu');
    await expect(page.locator('.gwt-car')).toBeInViewport();
    await expect(page.locator('.gwt-state')).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await menu(page, 'Ask for access to edit');
    const b = await box(page).boundingBox();
    expect(b.x >= 0 && b.x + b.width <= 390).toBe(true);
    await expect(box(page).getByRole('button', { name: 'Ask for access' })).toBeInViewport();
  });
});

test('signed out in another tab: the car goes from the screen and from this browser; what wasn\'t saved yet is there, and saved, when they are back', async ({ page, context }) => {
  const problems = await team(page);
  await become(page, LEAD.email);
  await expect(state(page)).toHaveText('Saved');
  const keys = () => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('gatorwire:') && k !== 'gatorwire:details').map((k) => k.replace(/[\da-f-]{36}/g, 'id')).sort());
  expect(await keys()).toContain('gatorwire:team');
  const session = await page.evaluate(() => localStorage.getItem('sg-orders-fake-session'));
  const tab = await context.newPage();
  await tab.goto('/shared/assets/apple-touch-icon.png');
  const signOutThere = () => tab.evaluate(async () => {
    await (await import('/shared/forget.js')).forgetPerson();
    localStorage.removeItem('sg-orders-fake-session');
  });
  const back = async () => {
    await expect(page.locator('.os-lock a')).toHaveAttribute('href', '/sign-in/?next=%2Fgatorwire%2F');
    await tab.evaluate((s) => localStorage.setItem('sg-orders-fake-session', s), session);
    await page.goto('about:blank');
    await open(page, '/gatorwire/', '.studio-shell');
  };

  // Everything saved: nothing of the car stays
  await signOutThere();
  await expect(page.locator('.os-lock h1')).toHaveText('You signed out');
  await page.waitForTimeout(1000);   // whatever the page still had planned
  expect(await page.evaluate(() => document.documentElement.innerText)).not.toMatch(/Demo Car|J-001/);
  await expect(page.locator('.studio-shell')).toHaveCount(0);
  expect(await keys()).toEqual([]);
  await back();

  // A change that isn't saved yet
  await shape(page, 'J-001').click();
  await side(page, 'Maker').fill('PN-LAST-MINUTE');
  await side(page, 'Maker').press('Enter');
  await expect(state(page)).not.toHaveText('Saved');
  await signOutThere();
  await expect(page.locator('.os-lock')).toContainText('Your last changes are kept for you.');
  expect(await keys()).toEqual(['gatorwire:car:id:id', 'gatorwire:car:id:id:draft']);
  expect(JSON.stringify(await stored(page))).not.toContain('PN-LAST-MINUTE');
  await back();
  await expect(state(page)).toHaveText('Saved', { timeout: 20_000 });
  expect(JSON.stringify(await stored(page))).toContain('PN-LAST-MINUTE');

  // In the middle of saving: once that save is through there is nothing left to keep
  await page.evaluate(async () => {
    const { supabase } = await import('/orders/js/supabase.js');
    const rpc = supabase.rpc.bind(supabase);
    supabase.rpc = (fn, args) => (fn === 'gw_save' ? rpc(fn, args).then((r) => new Promise((ok) => setTimeout(() => { window.saveDone = true; ok(r); }, 3000))) : rpc(fn, args));
  });
  await shape(page, 'J-001').click();
  await side(page, 'Maker').fill('PN-MEANWHILE');
  await side(page, 'Maker').press('Enter');
  await expect(state(page)).toContainText('Saving', { timeout: 20_000 });
  await signOutThere();
  await expect(page.locator('.os-lock h1')).toHaveText('You signed out');
  await page.waitForFunction(() => window.saveDone);
  await expect.poll(keys).toEqual([]);
  await page.waitForTimeout(500);
  expect(await keys()).toEqual([]);
  expect(JSON.stringify(await stored(page))).toContain('PN-MEANWHILE');
  expect(problems).toEqual([]);
});
