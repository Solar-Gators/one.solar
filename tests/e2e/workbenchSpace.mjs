/**
 * A made-up Space with some of everything a board and an item's page can show, for the tests of how Workbench looks
 * (workbenchLook.spec.mjs): people, late and blocked work, things that wait on each other, steps, a picture, comments.
 */
import { signUp, sql } from './helpers.mjs';

const pass = ['look', 'fake', 'e2e', '167'].join('-');
export const LEE = { name: 'Lee Lead', email: 'look-lee@ufl.edu', password: pass };

/** Signs Lee up, makes the Space PACK and gives { space, item: title → { id, key }, person: first name → id }. */
export async function packSpace(page) {
  await signUp(page, LEE, ['member', 'admin']);
  await sql(page, 'update profiles set accepted_at = now() where email = $1', [LEE.email]);
  return page.evaluate(async (lee) => {
    const q = (s, a = []) => window.fakeSql(s, a);
    const { supabase } = await import('/orders/js/supabase.js');
    const person = { lee: (await q('select id from profiles where email = $1', [lee]))[0].id };
    for (const [k, name] of [['mel', 'Mel Member'], ['sam', 'Sam Beam']]) {
      [{ id: person[k] }] = await q(`insert into auth.users (id, email, password, raw_user_meta_data) values (gen_random_uuid(), $1, 'x', $2) returning id`, [`look-${k}@ufl.edu`, { full_name: name }]);
      await q('update profiles set accepted_at = now() where id = $1', [person[k]]);
      await q(`insert into profile_roles (user_id, role) values ($1, 'member') on conflict do nothing`, [person[k]]);
    }
    const made = await supabase.rpc('pm_save_project', { p_id: null, p: { key: 'PACK', name: 'Battery Pack', description: 'The pack: cells, modules, busbars and the box they sit in.' } });
    if (made.error) throw new Error(made.error.message);
    const space = made.data.id;
    const types = Object.fromEntries((await q('select id, name, workflow_id from pm_types where project_id = $1', [space])).map((t) => [t.name, t]));
    const statuses = await q('select id, name, category, workflow_id from pm_statuses where project_id = $1 order by sort', [space]);
    const item = {};
    let n = 0;
    const add = async (title, { kind = 'Task', at = 'todo', nth = 0, owner = null, due = null, priority = 'medium', under = null, blocked = '', description = '', acceptance = '', steps = [], waits = [] } = {}) => {
      const s = statuses.filter((x) => x.workflow_id === types[kind].workflow_id && x.category === at)[nth];
      n += 1;
      const [row] = await q(`insert into pm_items (project_id, key, seq, title, type_id, status_id, category, priority, owner_id, reporter_id, due_date, rank, parent_id, blocked, blocked_reason, description, acceptance)
        values ($1, $2, $3::int, $4, $5, $6, $7, $8, $9, $10, current_date + $11::int, $3::int, $12, $13, $14, $15, $16) returning id, key`,
      [space, `PACK-${n}`, n, title, types[kind].id, s.id, at, priority, person[owner] || null, person.lee, due, item[under]?.id || null, !!blocked, blocked, description, acceptance]);
      item[title] = row;
      for (const [k, [text, done]] of steps.entries()) await q('insert into pm_checklist (item_id, project_id, text, done, sort) values ($1, $2, $3, $4, $5)', [row.id, space, text, done, k + 1]);
      for (const from of waits) await q('insert into pm_deps (from_item, to_item, from_project, to_project) values ($1, $2, $3, $3)', [item[from].id, row.id, space]);
    };
    const pic = crypto.randomUUID();
    await add('Build the pack', { kind: 'Project', owner: 'lee', due: 40 });
    await add('Busbar drawing', { at: 'doing', owner: 'lee', due: -2, priority: 'high', under: 'Build the pack', description: `Copper, 3 mm, for modules 5 and 6.\n![The bar](picture:${pic} 480x240)`,
      acceptance: 'Sam can cut the bars from the drawing without asking.', steps: [['Measure the gap between modules', true], ['Draw the bar', true], ['Add the bolt sizes', false], ['Ask Sam to check it', false]] });
    await add('Assemble module 5', { owner: 'mel', due: 4, priority: 'high', under: 'Build the pack', waits: ['Busbar drawing'] });
    await add('Assemble module 6', { due: 9, under: 'Build the pack', waits: ['Assemble module 5'] });
    await add('Order fuse holders', { owner: 'lee', due: 2, blocked: 'the supplier\'s price, until Friday' });
    await add('Weld test strips', { at: 'doing', nth: 1, owner: 'mel', due: 1, under: 'Build the pack' });
    await add('Pick a paint', { priority: 'low' });
    await add('Sort the cells by capacity', { at: 'done', owner: 'mel', due: -14, under: 'Build the pack' });
    await q(`update pm_items set completed_at = now() where project_id = $1 and category = 'done'`, [space]);
    const canvas = Object.assign(document.createElement('canvas'), { width: 480, height: 240 });
    const g = canvas.getContext('2d');
    g.fillStyle = '#e9eef5'; g.fillRect(0, 0, 480, 240);
    g.fillStyle = '#d98b4a'; g.fillRect(60, 80, 360, 80);
    g.fillStyle = '#ffffff'; for (const x of [110, 200, 290, 380]) { g.beginPath(); g.arc(x, 120, 13, 0, 7); g.fill(); }
    const file = await new Promise((done) => canvas.toBlob(done, 'image/png'));
    const path = `picture/${item['Busbar drawing'].id}/${pic}.png`;
    const sent = await supabase.storage.from('attachments').upload(path, file, { contentType: 'image/png', upsert: false });
    if (sent.error) throw new Error(sent.error.message);
    const kept = await supabase.rpc('pm_add_picture', { p_kind: 'item', p_owner: item['Busbar drawing'].id, p_picture: pic, p_path: path, p_file_name: 'bar.png', p_size: file.size, p_mime: 'image/png' });
    if (kept.error) throw new Error(kept.error.message);
    return { space, item, person };
  }, LEE.email);
}
/** Another person looks at the same browser's site: the next page that opens is theirs. */
export const lookAs = (page, id) => page.evaluate(async (who) => {
  const [user] = await window.fakeSql('select id, email from profiles where id = $1', [who]);
  localStorage.setItem('sg-orders-fake-session', JSON.stringify({ user }));
}, id);
/** Pictures of what a test is looking at, for people (LOOK_SHOTS=a folder): light, dark and a phone. */
export async function shots(page, name, { full = false } = {}) {
  const to = process.env.LOOK_SHOTS;
  if (!to) return;
  const was = page.viewportSize();
  const take = async (as) => {
    await page.mouse.move(2, 2);
    if (full) {   // the whole page in one window, so the bar and the menu are at the top of the picture
      const { width, height } = page.viewportSize();
      await page.setViewportSize({ width, height: Math.max(height, await page.evaluate(() => document.documentElement.scrollHeight)) });
      await page.evaluate(() => scrollTo(0, 0));
    }
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${to}/${name}-${as}.png` });
  };
  await page.setViewportSize({ width: 1280, height: 960 });
  await take('light');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await take('dark');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await page.setViewportSize({ width: 390, height: 844 });
  await take('phone');
  await page.setViewportSize(was);
}
