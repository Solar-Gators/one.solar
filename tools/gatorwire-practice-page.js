/** The switch between people on the GatorWire practice copy (tools/gatorwire-practice.mjs). Never part of the real site. */
import { supabase } from '/orders/js/supabase.js';
import { demoProject } from '/tests/support/gatorwire-demo.mjs';

const PEOPLE = [['eli@practice.invalid', 'Eli Electrical', 'Electrical lead'], ['vic@practice.invalid', 'Vic Viewer', 'Can\'t edit'], ['gia@practice.invalid', 'Gia Granted', 'Given access']];
const SESSION = 'sg-orders-fake-session';
const sql = (q, p = []) => window.fakeSql(q, p);

async function setUp() {
  if ((await sql('select 1 from gw_cars limit 1')).length) return;
  await sql(`insert into org_divisions (id, name, sort) values ('10000000-0000-0000-0000-000000000001', 'Electrical', 1), ('10000000-0000-0000-0000-000000000002', 'Powertrain', 2) on conflict do nothing`);
  await sql(`insert into org_subsystems (id, division_id, name, sort) values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'Telemetry', 1) on conflict do nothing`);
  await sql(`update app_settings set value = (select jsonb_build_object('divisions', jsonb_agg(id)) from org_divisions where name in ('Electrical', 'Powertrain')) where key = 'gatorwire'`);
  await sql(`insert into roles (key, label) values (eval_seed_key('subsystem_lead'), 'Subsystem Lead') on conflict do nothing`);
  for (const [email, name] of PEOPLE) {
    await sql(`insert into auth.users (email, password, raw_user_meta_data, email_confirmed_at) values ($1, 'practice-only-1', jsonb_build_object('full_name', $2::text), now()) on conflict do nothing`, [email, name]);
    await sql(`insert into profile_roles (user_id, role) select id, 'member' from profiles where email = $1 on conflict do nothing`, [email]);
    await sql(`delete from profile_roles where role in ('guest', 'admin') and user_id = (select id from profiles where email = $1)`, [email]);
  }
  await sql(`insert into profile_roles (user_id, role) select id, eval_seed_key('subsystem_lead') from profiles where email = $1 on conflict do nothing`, [PEOPLE[0][0]]);
  await sql(`insert into person_org (user_id, division_id, subsystem_id, main, leads) select id, '10000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', true, true from profiles where email = $1 on conflict do nothing`, [PEOPLE[0][0]]);
  await sql(`insert into gw_editors (user_id, given_by_name) select id, 'Eli Electrical' from profiles where email = $1`, [PEOPLE[2][0]]);
  await be(PEOPLE[0][0]);
  const { error } = await supabase.rpc('gw_start', { p_name: 'Car 5 (made up)', p_program: null, p_how: 'file', p_from: null, p_text: JSON.stringify(demoProject()) });
  if (error) throw error;
}
async function be(email) {
  const [{ id }] = await sql('select id from auth.users where email = $1', [email]);
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) await supabase.auth.signUp({ email: 'stage@practice.invalid', password: 'practice-only-1', options: { data: { full_name: 'Stage hand' } } });
  const s = JSON.parse(localStorage.getItem(SESSION));
  s.user = { ...s.user, id, email };
  localStorage.setItem(SESSION, JSON.stringify(s));
}

const bar = document.createElement('div');
bar.style.cssText = 'position:fixed;z-index:2900;left:12px;bottom:12px;display:flex;flex-wrap:wrap;gap:4px;max-width:calc(100vw - 24px);padding:6px;border-radius:10px;background:#6b21a8;color:#fff;font:600 13px/1.3 system-ui,sans-serif;box-shadow:0 6px 20px #0005';
bar.innerHTML = '<span style="padding:6px">Setting up…</span>';
document.body.append(bar);
try {
  const first = !localStorage.getItem(SESSION);
  await setUp();
  if (first) { await be(PEOPLE[1][0]); location.reload(); }
  const now = JSON.parse(localStorage.getItem(SESSION) || 'null')?.user.email;
  const button = (label, small, on, go) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.style.cssText = `padding:5px 10px;border:0;border-radius:7px;font:inherit;text-align:left;cursor:pointer;background:${on ? '#fff' : '#ffffff22'};color:${on ? '#6b21a8' : '#fff'}`;
    b.append(label, Object.assign(document.createElement('small'), { textContent: small, style: 'display:block;font-weight:400' }));
    b.onclick = go;
    bar.append(b);
  };
  bar.textContent = '';
  for (const [email, name, what] of PEOPLE) button(name, what, email === now, async () => { await be(email); location.reload(); });
  button('Inbox', 'of this person', location.pathname.startsWith('/inbox'), () => { location.href = location.pathname.startsWith('/inbox') ? '/gatorwire/' : '/inbox/'; });
  button('Start over', 'everything new', false, async () => { for (const k of Object.keys(localStorage)) if (/^gatorwire:/.test(k)) localStorage.removeItem(k); await window.fakeReset(); localStorage.removeItem(SESSION); location.href = '/gatorwire/'; });
} catch (e) {
  bar.textContent = `Couldn't set up the practice copy: ${e.message}`;
}
