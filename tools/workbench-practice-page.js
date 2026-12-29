/** The made-up team, its work and the switch between people on Workbench's practice copy (tools/workbench-practice.mjs). Never part of the real site. */
import { supabase } from '/orders/js/supabase.js';

const SESSION = 'sg-orders-fake-session', CAR = 'practice-car.glb';
const carUrl = document.querySelector('script[data-car]')?.dataset.car;
const sql = (q, p = []) => window.fakeSql(q, p);

// ---- the people: [short name, name, roles, subsystem, leads it]. SWITCH says who is on the switch.
const PEOPLE = [
  ['ada', 'Ada Admin', ['member', 'admin']],
  ['lee', 'Lee Lead', ['member', 'subsystem_lead'], 'Battery Pack', true],
  ['mel', 'Mel Member', ['member'], 'Battery Pack'],
  ['gus', 'Gus Guest', ['guest']],
  ['fern', 'Fern Sol', ['member', 'subsystem_lead'], 'Firmware', true],
  ['stu', 'Stu Ray', ['member', 'subsystem_lead'], 'Strategy', true],
  ['tess', 'Tess Volt', ['member'], 'Telemetry', true],
  ['cole', 'Cole Watts', ['member'], 'Vehicle Controls', true],
  ['sunny', 'Sunny Fields', ['member', 'subsystem_lead'], 'Solar Array', true],
  ['moe', 'Moe Torr', ['member'], 'Motor', true],
  ['erin', 'Erin Foyle', ['member'], 'Aerobody', true],
  ['sam', 'Sam Beam', ['member'], 'Structures', true],
  ['cass', 'Cass Seat', ['member'], 'Cockpit', true],
  ['sue', 'Sue Spring', ['member'], 'Suspension', true],
  ['vic', 'Vic Chek', ['member']],
  ['nia', 'Nia New', ['member'], 'Battery Pack'],
];
const SWITCH = [['mel', 'Member'], ['nia', 'New member'], ['lee', 'Lead'], ['ada', 'Admin'], ['gus', 'Guest']];
const mail = (k) => `practice-${k}@ufl.edu`;
const ON_MAP = { Aerostructures: 'aero', Electrical: 'electrical', Powertrain: 'powertrain', 'Vehicle Dynamics': 'vd' };   // its place on the CE Scope Map, which has its color
const TEAM = {
  Aerostructures: ['Aerobody', 'Structures'],
  Electrical: ['Battery Systems', 'Telemetry', 'Vehicle Controls', 'Firmware', 'Strategy'],
  Powertrain: ['Battery Pack', 'Motor', 'Solar Array'],
  'Vehicle Dynamics': ['Cockpit', 'Suspension'],
};

// ---- the work: { Space: { about, health, say, items } }; an item is [title, state, owner, due, more], days counted from today.
// state: todo, doing, review, done. more: under (the title of what it's part of), start, big (work with parts), day (a milestone),
// pri, about, steps ('x ' in front: ticked), wait (what it's waiting on), after (titles that come first), say ([who, words, pinned]), folder.
const WORK = {
  'Battery Pack': {
    about: 'The pack: cells, modules, busbars and the box they sit in.', health: 'at_risk', say: ['lee', 'Four modules are welded. The busbar drawing holds up the rest, so it goes first this week.'],
    items: [
      ['Build the pack', 'doing', 'lee', 45, { big: 1, start: -30 }],
      ['Prove the pack is safe', 'todo', 'lee', 60, { big: 1, start: 5 }],
      ['Busbar drawing', 'doing', 'mel', -2, { under: 'Build the pack', start: -12, pri: 'high', about: 'Copper busbars between the modules, with the hole pattern the cell holders use.\n\nThe drawing goes to the shop, so give every size in millimetres.',
        steps: ['x Measure the cell holders', 'x Choose the copper thickness', 'Add the bolt sizes', 'Have Lee check it'], folder: 'C:\\Team\\Battery Pack\\Busbars',
        say: [['lee', 'We measured it: 3 mm copper stays under 60 °C at 80 A. Use 3 mm.', 1], ['mel', 'Good, I changed the drawing to 3 mm. Only the bolt sizes are left.']] }],
      ['Weld test strips', 'review', 'mel', 1, { under: 'Build the pack', start: -6, about: 'Ten strips at three weld settings, then pull each one until it tears.', say: [['mel', 'Setting 2 is best: it tore at 41 N on average, and the cell can stayed whole.', 1]] }],
      ['Assemble module 5', 'todo', 'mel', 4, { under: 'Build the pack', start: 1, after: ['Busbar drawing'], pri: 'high' }],
      ['Assemble module 6', 'todo', '', 9, { under: 'Build the pack', start: 5, after: ['Assemble module 5'] }],
      ['Order fuse holders', 'todo', 'lee', 2, { under: 'Prove the pack is safe', wait: 'the supplier\'s price, until Friday' }],
      ['Vent path drawing', 'todo', 'mel', -5, { under: 'Prove the pack is safe', steps: ['Measure the box', 'Draw the vent holes', 'Ask Lee to check it'] }],
      ['Isolation test', 'todo', 'lee', 20, { under: 'Prove the pack is safe', start: 14, after: ['Assemble module 6'], about: 'Done when every module reads more than 500 ohms per volt to the box.' }],
      ['Label the pack box', 'todo', '', null, {}],
      ['Cut the insulation sheets', 'todo', '', 12, {}],
      ['Sort the cells by capacity', 'done', 'mel', -14, { under: 'Build the pack', start: -28 }],
      ['Print the cell holders', 'done', 'mel', -9, { under: 'Build the pack', start: -20 }],
      ['Pack ready for the car', 'todo', 'lee', 45, { day: 1 }],
    ] },
  'Battery Systems': { about: 'Battery management: measuring, balancing and switching the pack off in time.', items: [
    ['Balance board, second version', 'doing', 'cole', 6, { start: -8, pri: 'high' }], ['Fan speed by temperature', 'todo', '', 11, {}], ['Contactor wiring check', 'review', 'cole', 0, { start: -3 }], ['Order current sensors', 'done', 'cole', -7, {}]] },
  Firmware: { about: 'The code on every board in the car.', health: 'on_track', say: ['fern', 'The driver display talks to every board now.'], items: [
    ['Code for the first drive', 'doing', 'fern', 30, { big: 1, start: -20 }], ['Motor controller messages', 'doing', 'fern', 3, { under: 'Code for the first drive', start: -5, pri: 'high' }],
    ['Watchdog on the balance board', 'todo', 'mel', 5, { under: 'Code for the first drive', wait: 'the second balance board from Battery Systems', about: 'If the board hangs, it has to restart by itself and open the contactors.' }],
    ['Log to the memory card', 'todo', '', 12, { under: 'Code for the first drive' }], ['Update boards over the car\'s network', 'todo', '', null, {}], ['Speed on the driver display', 'done', 'fern', -4, { under: 'Code for the first drive' }]] },
  Strategy: { about: 'How fast to drive, and when to charge.', items: [
    ['Race day model', 'doing', 'stu', 25, { big: 1, start: -10 }], ['Sun forecast by the hour', 'doing', 'stu', 1, { under: 'Race day model', start: -4 }], ['Rolling resistance numbers', 'todo', 'stu', 8, { under: 'Race day model', wait: 'Suspension to weigh each wheel' }], ['Practice race plan', 'todo', '', 16, {}]] },
  Telemetry: { about: 'What the car sends to the chase car.', items: [['Antenna on the canopy', 'todo', 'tess', 7, { after: ['Canopy hinge'] }], ['Live map in the chase car', 'doing', 'tess', 14, { start: -6 }], ['Radio range test', 'done', 'tess', -11, {}]] },
  'Vehicle Controls': { about: 'Pedals, lights, switches and the horn.', items: [['Brake light switch', 'todo', 'cole', -1, { pri: 'high' }], ['Steering wheel buttons', 'doing', 'cole', 5, { start: -3 }], ['Horn is loud enough', 'todo', '', 19, {}]] },
  Motor: { about: 'The hub motor and its controller.', health: 'on_track', say: ['moe', 'The motor ran for an hour on the bench without getting hot.'], items: [['Bench test at full power', 'review', 'moe', 2, { start: -4 }], ['Motor cable drawing', 'todo', 'moe', 10, {}], ['Spare hub', 'todo', '', null, {}], ['Mount the test stand', 'done', 'moe', -12, {}]] },
  'Solar Array': { about: 'Cells, panels and power trackers.', health: 'at_risk', say: ['sunny', 'Two cracked cells on panel 3. We can fix it if the spares arrive this week.'], items: [
    ['Twelve panels on the car', 'doing', 'sunny', 40, { big: 1, start: -25 }], ['Replace cracked cells on panel 3', 'todo', 'sunny', 0, { under: 'Twelve panels on the car', wait: 'spare cells, in the mail', pri: 'high' }],
    ['Laminate panel 7', 'doing', 'sunny', 3, { under: 'Twelve panels on the car', start: -1 }], ['Laminate panel 8', 'todo', '', 6, { under: 'Twelve panels on the car', after: ['Laminate panel 7'] }], ['Power tracker settings', 'todo', '', 15, {}], ['Panels 1 to 6', 'done', 'sunny', -6, { under: 'Twelve panels on the car', start: -24 }]] },
  Aerobody: { about: 'The outside of the car.', items: [['Canopy hinge', 'doing', 'erin', 4, { start: -7 }], ['Sand the top shell', 'todo', '', 8, {}], ['Wheel covers', 'todo', 'erin', 21, {}], ['Mold for the nose', 'done', 'erin', -10, {}]] },
  Structures: { about: 'The frame and what everything bolts to.', items: [['Roll cage sums', 'review', 'sam', -1, { start: -15, pri: 'high' }], ['Battery box brackets', 'todo', 'sam', 6, { after: ['Vent path drawing'] }], ['Weigh the frame', 'done', 'sam', -8, {}]] },
  Cockpit: { about: 'Where the driver sits.', items: [['Seat mount', 'doing', 'cass', 2, { start: -4 }], ['Driver gets out in 10 seconds', 'todo', 'cass', 13, {}], ['Air vents', 'todo', '', null, {}]] },
  Suspension: { about: 'Wheels, brakes and steering.', items: [['Upright drawing', 'doing', 'sue', 5, { start: -9 }], ['Weigh each wheel', 'todo', 'sue', 7, {}], ['Brake pedal force', 'todo', '', 17, {}], ['Choose the shocks', 'done', 'sue', -13, {}]] },
  VDR: { about: 'The papers inspectors read before the race, one for each part of the car.', key: 'VDR', lead: 'vic', health: 'on_track', say: ['vic', 'Three of eight papers are written.'], items: [
    ['Papers for inspection', 'doing', 'vic', 35, { big: 1, start: -15 }], ['Battery paper', 'doing', 'lee', 7, { under: 'Papers for inspection', after: ['Vent path drawing'], steps: ['x Cell data sheet', 'Fuse sizes', 'Vent path picture'] }], ['Roll cage paper', 'todo', 'sam', 9, { under: 'Papers for inspection', after: ['Roll cage sums'] }],
    ['Lights paper', 'todo', '', 12, { under: 'Papers for inspection' }], ['Brakes paper', 'done', 'sue', -3, { under: 'Papers for inspection' }], ['Send everything', 'todo', 'vic', 35, { day: 1 }]] },
};

// ---- Build, a making Space (148), from its template. Lee and Sam print, Sam cuts. [process, title, who asks, days, pieces, material, color, words, drawing, steps]
const holder = (x) => {
  x.fillStyle = '#eef2f7'; x.fillRect(0, 0, 900, 600);
  x.fillStyle = '#3f6fb5'; x.beginPath(); x.roundRect(120, 150, 660, 320, 40); x.fill();
  x.fillStyle = '#eef2f7';
  for (let n = 0; n < 8; n++) { x.beginPath(); x.arc(215 + (n % 4) * 157, n < 4 ? 235 : 385, 58, 0, 7); x.fill(); }
};
const duct = (x) => {
  x.fillStyle = '#eef2f7'; x.fillRect(0, 0, 900, 600);
  x.fillStyle = '#7c8896'; x.beginPath(); [[140, 180], [420, 230], [760, 120], [760, 480], [420, 400], [140, 430]].forEach(([a, b], n) => x[n ? 'lineTo' : 'moveTo'](a, b)); x.fill();
  x.fillStyle = '#39424e'; x.fillRect(735, 120, 40, 360); x.fillRect(120, 180, 30, 250);
};
const plate = (x) => {
  x.fillStyle = '#eef2f7'; x.fillRect(0, 0, 900, 600);
  x.fillStyle = '#9aa7b4'; x.beginPath(); x.moveTo(200, 480); x.lineTo(200, 130); x.lineTo(330, 130); x.lineTo(700, 400); x.lineTo(700, 480); x.fill();
  x.fillStyle = '#eef2f7'; for (const [a, b] of [[265, 200], [265, 415], [620, 435]]) { x.beginPath(); x.arc(a, b, 24, 0, 7); x.fill(); }
};
const REQUESTS = [
  ['3D print', 'Two spare cell holders', 'mel', 1, 2, 'PETG', 'any color', 'Two of ours cracked. Same holes as before.', holder, [['sam', 'Review'], ['sam', 'Start'], ['sam', 'Ready to pickup', 'Shelf B in the shop, in the bag with your name', 2]]],
  ['3D print', 'Duct for the battery fan', 'lee', 3, 1, 'PLA', 'black', 'It goes between the fan and the box, so the air doesn\'t leak.', duct, [['sam', 'Review'], ['sam', 'Start']]],
  ['3D print', 'Clips for the wiring', 'mel', 6, 12, 'Not sure', '', 'They hold the wires along the frame.', null, []],
  ['3D print', 'Mirror brackets', 'erin', -2, 2, 'PETG', '', 'For both sides.', duct, [['sam', 'Review']]],
  ['Water jet', 'Seat mount plate', 'cass', 5, 1, 'Not sure', '', 'The three holes take M8 bolts.', plate, []],
  ['Water jet', 'Brake pedal plate', 'mel', 8, 2, 'Not sure', '', 'From the drawing of last week.', plate, [['sam', 'Review'], ['sam', 'Start']]],
  ['3D print', 'Knob for the radio', 'tess', -4, 1, 'PLA', 'red', 'Any knob that turns.', null, [['sam', 'Review'], ['sam', 'Start'], ['sam', 'Ready to pickup', 'On your desk', 1], ['tess', 'Got it']]],
];
/** Call one of the site's functions as somebody. */
async function as(k, fn, ...args) {
  const [row] = await sql(`with me as materialized (select set_config('request.jwt.claim.sub', (select id::text from profiles where email = $1), true) as id)
    select to_jsonb(${fn}(${args.map((_, n) => `$${n + 2}`).join(', ')})) as r from me where me.id <> ''`, [mail(k), ...args.map((x) => (x && typeof x === 'object' ? JSON.stringify(x) : x))]);
  return row.r;
}
async function setUpBuild() {
  const id = Object.fromEntries((await sql(`select id, replace(split_part(email, '@', 1), 'practice-', '') as k from profiles where email like 'practice-%'`)).map((p) => [p.k, p.id]));
  const [template] = await sql(`select id from pm_templates where name = 'Build (3D prints)' and archived_at is null`);
  const { id: space } = await as('ada', 'pm_save_project', null, { name: 'Build', key: 'MAKE', template_id: template.id });
  await sql(`update pm_projects set description = 'Parts made for the team: ask here, and a builder makes it.', lead_id = $2 where id = $1`, [space, id.sam]);
  const [print] = await sql('select id from pm_types where project_id = $1', [space]);
  await as('ada', 'pm_add_process', space, { name: 'Water jet', icon: '✂', color: 'teal', copy_from: print.id });
  const types = Object.fromEntries((await sql('select id, name from pm_types where project_id = $1', [space])).map((t) => [t.name, t.id]));
  for (const [type, who] of [['3D print', 'sam'], ['3D print', 'lee'], ['Water jet', 'sam']]) await as('ada', 'pm_set_builder', types[type], id[who], true);
  const fields = await sql('select key, type_ids from pm_fields where project_id = $1', [space]);
  for (const [type, title, who, days, n, material, color, words, draw, moves] of REQUESTS) {
    const key = (name) => fields.find((f) => f.type_ids.includes(types[type]) && f.key.replace(/_\d+$/, '') === name)?.key;
    const custom = Object.fromEntries([[key('how_many'), n], [key('material'), material], [key('color'), color]].filter(([k, v]) => k && v));
    const { id: item } = await as(who, 'pm_create_item', crypto.randomUUID(), { project_id: space, type_id: types[type], title, description: words, custom, due_date: new Date().toLocaleDateString('en-CA') });
    await sql(`update pm_items set due_date = current_date + $2::int where id = $1`, [item, days]);
    const file = new File(['made up'], `${title.toLowerCase().replaceAll(' ', '-')}.stl`, { type: 'model/stl' }), path = `item/${item}/${crypto.randomUUID()}.stl`;
    await supabase.storage.from('attachments').upload(path, file);
    await as(who, 'pm_add_file', item, key('model'), path, file.name, 1_840_000, 'model/stl', '', null);
    if (draw) await putPicture(item, who, draw, 900, 600, 420, title).then((mark) => sql('update pm_items set description = $2 where id = $1', [item, `${words}\n\n${mark}`]));
    for (const [by, name, comment, good] of moves) {
      const [t] = await sql(`select t.id from pm_transitions t join pm_items i on i.status_id = t.from_status where i.id = $1 and t.name = $2`, [item, name]);
      await as(by, 'pm_transition', item, t.id, { comment: comment || '', ...(good ? { fields: { custom: { good_pieces: good } } } : {}) });
    }
  }
  await sql('update pm_notifications set read_at = now()');
}

/** All of it in one go, by the same functions the site calls, each as the person it's from. */
const SEED = `create or replace function public.practice_seed(p jsonb) returns void language plpgsql as $f$
declare s record; i record; c record; x jsonb; v_space uuid; v_sub org_subsystems; v_type uuid; v_flow uuid; v_status record; v_id uuid; v_owner uuid; v_lead uuid; v_com uuid;
  who jsonb; made jsonb := '{}'; v_done text;
begin
  select jsonb_object_agg(replace(split_part(email, '@', 1), 'practice-', ''), id) into who from profiles where email like 'practice-%';
  for s in select key as name, value as v from jsonb_each(p) loop
    v_sub := null; v_space := null;
    select * into v_sub from org_subsystems where name = s.name;
    select id into v_space from pm_projects where subsystem_id = v_sub.id and archived_at is null limit 1;
    perform set_config('request.jwt.claim.sub', who ->> 'ada', false);
    if v_space is null then v_space := (pm_save_project(null, jsonb_build_object('name', s.name, 'key', s.v ->> 'key', 'subsystem_id', v_sub.id)) ->> 'id')::uuid; end if;
    v_lead := coalesce((who ->> (s.v ->> 'lead'))::uuid, (select user_id from person_org where subsystem_id = v_sub.id and leads limit 1), (who ->> 'cole')::uuid);
    update pm_projects set description = s.v ->> 'about', lead_id = v_lead where id = v_space;
    for i in select value as v from jsonb_array_elements(s.v -> 'items') loop
      perform set_config('request.jwt.claim.sub', v_lead::text, false);
      x := coalesce(i.v -> 4, '{}');
      select id, workflow_id into v_type, v_flow from pm_types where project_id = v_space and archived_at is null
        and is_milestone = (x ? 'day') and (x ? 'day' or level = case when x ? 'big' then 0 else 1 end) order by level, sort limit 1;
      v_owner := (who ->> nullif(i.v ->> 2, ''))::uuid;
      v_id := (pm_create_item(gen_random_uuid(), jsonb_strip_nulls(jsonb_build_object('project_id', v_space, 'type_id', v_type, 'title', i.v ->> 0, 'description', x ->> 'about',
        'priority', x ->> 'pri', 'parent_id', made ->> (x ->> 'under'), 'due_date', current_date + (i.v ->> 3)::int, 'start_date', current_date + (x ->> 'start')::int))) ->> 'id')::uuid;
      made := made || jsonb_build_object(i.v ->> 0, v_id);
      select * into v_status from pm_statuses where workflow_id = v_flow and category = case i.v ->> 1 when 'review' then 'doing' else i.v ->> 1 end
        order by case when i.v ->> 1 = 'review' then -sort else sort end limit 1;
      update pm_items set status_id = v_status.id, category = v_status.category, owner_id = v_owner, blocked = x ? 'wait', blocked_reason = coalesce(x ->> 'wait', ''),
        completed_at = case when v_status.category = 'done' then now() + make_interval(days => coalesce((i.v ->> 3)::int, -1)) end,
        progress = case v_status.category when 'done' then 100 else 0 end where id = v_id;
      insert into pm_checklist (item_id, project_id, text, done, sort) select v_id, v_space, regexp_replace(t, '^x ', ''), t like 'x %', o from jsonb_array_elements_text(coalesce(x -> 'steps', '[]')) with ordinality y(t, o);
      for c in select value as v from jsonb_array_elements(coalesce(x -> 'say', '[]')) loop
        perform set_config('request.jwt.claim.sub', who ->> (c.v ->> 0), false);
        v_com := (pm_comment(v_id, c.v ->> 1, '{}') ->> 'id')::uuid;
        if jsonb_array_length(c.v) > 2 then perform pm_pin_comment(v_com, true); end if;
      end loop;
      if x ? 'folder' then perform pm_add_path(v_id, x ->> 'folder', ''); end if;
    end loop;
    if s.v ? 'health' then
      perform set_config('request.jwt.claim.sub', who ->> (s.v -> 'say' ->> 0), false);
      perform pm_post_space_update(v_space, s.v ->> 'health', s.v -> 'say' ->> 1);
    end if;
  end loop;
  perform set_config('request.jwt.claim.sub', who ->> 'ada', false);
  for s in select e.value as v from jsonb_each(p) sp, jsonb_array_elements(sp.value -> 'items') e where e.value -> 4 ? 'after' loop
    for v_done in select jsonb_array_elements_text(s.v -> 4 -> 'after') loop
      perform pm_link(jsonb_build_object('from', made ->> v_done, 'to', made ->> (s.v ->> 0)));
    end loop;
  end loop;
  update pm_notifications set read_at = now() where created_at <= now();
  perform set_config('request.jwt.claim.sub', '', false);
end $f$`;

async function setUp() {
  if ((await sql(`select 1 from profiles where email = 'practice-ada@ufl.edu'`)).length && (await sql('select 1 from pm_items limit 1')).length) return;
  await sql(`insert into roles (key, label) values (eval_seed_key('subsystem_lead'), 'Subsystem Lead') on conflict do nothing`);
  let d = 0;
  for (const [division, subs] of Object.entries(TEAM)) {
    await sql(`insert into org_divisions (name, sort) select $1, $2 where not exists (select 1 from org_divisions where name = $1)`, [division, ++d]);
    await sql(`update scope_records r set body = r.body || jsonb_build_object('division', d.id) from org_divisions d where r.kind = 'division' and r.id = $2 and d.name = $1`, [division, ON_MAP[division]]);
    for (const [i, name] of subs.entries()) await sql(`insert into org_subsystems (division_id, name, sort) select id, $2, $3 from org_divisions where name = $1 and not exists (select 1 from org_subsystems where name = $2)`, [division, name, i + 1]);
  }
  for (const [k, name, roles, sub, leads] of PEOPLE) {
    await sql(`insert into auth.users (email, password, raw_user_meta_data, email_confirmed_at) values ($1, 'practice-only-1', jsonb_build_object('full_name', $2::text), now()) on conflict do nothing`, [mail(k), name]);
    await sql(`delete from profile_roles where user_id = (select id from profiles where email = $1)`, [mail(k)]);
    for (const r of roles) await sql(`insert into profile_roles (user_id, role) select id, case when $2 = 'subsystem_lead' then eval_seed_key('subsystem_lead') else $2 end from profiles where email = $1 on conflict do nothing`, [mail(k), r]);
    if (sub) await sql(`insert into person_org (user_id, division_id, subsystem_id, main, leads) select p.id, s.division_id, s.id, true, $3 from profiles p, org_subsystems s where p.email = $1 and s.name = $2 on conflict do nothing`, [mail(k), sub, !!leads]);
  }
  await sql(SEED);
  await sql('select practice_seed($1::jsonb)', [JSON.stringify(WORK)]);
  await putPictures();
  await setUpBuild();
}

/** Example pictures in texts (161), drawn here: [item, 'description' | 'acceptance' | who comments, words before, what it shows, width, draw, height, words after]. */
const line = (x, color, width, ...points) => { x.strokeStyle = color; x.lineWidth = width; x.beginPath(); points.forEach(([a, b], n) => x[n ? 'lineTo' : 'moveTo'](a, b)); x.stroke(); };
const busbar = (x) => {
  Object.assign(x, { fillStyle: '#f7f9fc', font: '600 26px system-ui, sans-serif' });
  x.fillRect(0, 0, 1000, 560);
  for (let a = 0; a <= 1000; a += 40) line(x, '#dfe6f0', 1, [a, 0], [a, 560]);
  for (let a = 0; a <= 560; a += 40) line(x, '#dfe6f0', 1, [0, a], [1000, a]);
  x.fillStyle = '#d98b4a';
  x.fillRect(120, 200, 760, 140);
  x.fillStyle = '#f7f9fc';
  for (const a of [200, 400, 600, 800]) { x.beginPath(); x.arc(a, 270, 26, 0, 7); x.fill(); }
  line(x, '#23405f', 3, [120, 400], [880, 400]); line(x, '#23405f', 3, [200, 150], [400, 150]);
  x.fillStyle = '#23405f';
  x.fillText('190 mm', 455, 440); x.fillText('50 mm', 262, 135); x.fillText('Example busbar, 3 mm copper', 120, 60);
};
const strips = (x) => {
  x.fillStyle = '#39424e'; x.fillRect(0, 0, 900, 600);
  for (let n = 0; n < 5; n++) {
    x.fillStyle = '#c9ced6'; x.fillRect(90 + n * 150, 80, 90, 440);
    for (let k = 0; k < 4; k++) { x.fillStyle = n === 3 ? '#7d2f23' : '#6b7480'; x.beginPath(); x.arc(135 + n * 150, 230 + k * 45, 13, 0, 7); x.fill(); }
  }
  Object.assign(x, { fillStyle: '#fff', font: '600 26px system-ui, sans-serif' }); x.fillText('Example: strip 4 tore', 90, 50);
};
const gauge = (x) => {
  x.fillStyle = '#10151c'; x.fillRect(0, 0, 700, 420);
  Object.assign(x, { fillStyle: '#9fe870', font: '700 130px ui-monospace, monospace' }); x.fillText('612 Ω/V', 70, 240);
  Object.assign(x, { fillStyle: '#c9d3de', font: '600 26px system-ui, sans-serif' }); x.fillText('Example reading', 70, 330);
};
const PICTURES = [
  ['Busbar drawing', 'description', '', 'The bar with its four holes', 460, busbar, [1000, 560], 'Keep 50 mm between the holes.'],
  ['Busbar drawing', 'mel', 'Bolt sizes still go here, next to each hole:', '', 260, busbar, [1000, 560], ''],
  ['Weld test strips', 'lee', 'Strip 4 tore at the weld. Which setting was it?', 'Five test strips, the fourth one torn', 380, strips, [900, 600], ''],
  ['Isolation test', 'acceptance', 'A reading like this one, or higher:', 'A meter that reads 612 ohms per volt', 300, gauge, [700, 420], ''],
];
/** Draws a picture, keeps it as one of an item's own, and gives its mark for a text. */
async function putPicture(item, by, draw, w, h, width, alt) {
  const [who] = await sql('select id, full_name from profiles where email = $1', [mail(by)]);
  const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
  draw(c.getContext('2d'));
  const file = await new Promise((done) => c.toBlob(done, 'image/png'));
  const id = crypto.randomUUID(), path = `picture/${item}/${id}.png`;
  await supabase.storage.from('attachments').upload(path, file);
  await sql(`insert into attachments (pm_item_id, picture, path, file_name, size, mime, uploaded_by, uploaded_by_name) values ($1, $2, $3, 'Example.png', $4, 'image/png', $5, $6)`, [item, id, path, file.size, who.id, who.full_name]);
  return `![${alt}](picture:${id} ${width}x${Math.round((width * h) / w)})`;
}
async function putPictures() {
  for (const [title, where, words, alt, width, draw, [w, h], after] of PICTURES) {
    const [item] = await sql('select id, project_id, description from pm_items where title = $1', [title]);
    const by = PEOPLE.some(([k]) => k === where) ? where : 'mel';
    const text = [words, await putPicture(item.id, by, draw, w, h, width, alt), after].filter(Boolean).join('\n');
    if (where === 'description') await sql(`update pm_items set description = $2 where id = $1`, [item.id, `${item.description}\n\n${text}`]);
    else if (where === 'acceptance') await sql(`update pm_items set acceptance = $2 where id = $1`, [item.id, text]);
    else await sql(`insert into pm_comments (item_id, project_id, author_id, body) select $1, $2, id, $4 from profiles where email = $3`, [item.id, item.project_id, mail(by), text]);
  }
}

/** The 3D car, from the path given on the command line: into this browser's own practice files. */
async function putCar() {
  if (!carUrl) return void (await sql('delete from vault_models where path = $1', [CAR]));
  if ((await sql('select 1 from vault_models where path = $1', [CAR])).length) return;
  const { error } = await supabase.storage.from('vault-models').upload(CAR, await (await fetch(carUrl)).blob());
  if (error) throw new Error(error.message);
  await sql(`insert into vault_models (path, name) values ($1, 'The car')`, [CAR]);
}

async function be(email) {
  const [{ id }] = await sql('select id from auth.users where email = $1', [email]);
  const { data: { session } } = await supabase.auth.getSession();
  const s = session || { user: { email_confirmed_at: new Date().toISOString() } };
  localStorage.setItem(SESSION, JSON.stringify({ ...s, user: { ...s.user, id, email, user_metadata: { full_name: PEOPLE.find((p) => mail(p[0]) === email)[1] } } }));
}

/** A work session that has started, with check-in open (Lee's), for the person on the switch: the page a scanned code opens. */
const SESSION_NOW = `create or replace function public.practice_session() returns text language plpgsql as $f$
declare v jsonb; v_id uuid;
begin
  perform set_config('request.jwt.claim.sub', (select id::text from profiles where email = 'practice-lee@ufl.edu'), false);
  v := to_jsonb(ev_save_event(null, jsonb_build_object('title', 'Work session', 'category_id', (select id from ev_categories order by sort limit 1), 'location', 'The shop', 'notes', '',
    'starts_at', now() - interval '10 minutes', 'ends_at', now() + interval '110 minutes', 'invite', '{"all": true}'::jsonb, 'cohosts', '[]'::jsonb, 'ask_rsvp', false, 'allow_walkins', true, 'questions', '[]'::jsonb, 'notify', false)));
  v_id := coalesce(v ->> 'id', v #>> '{}')::uuid;
  perform ev_set_checkin(v_id, true);
  return v_id || '?c=' || (to_jsonb(ev_checkin_code(v_id)) ->> 'code');
end $f$`;
async function checkIn() {
  await sql(SESSION_NOW);
  location.href = `/events/#/events/checkin/${(await sql('select practice_session() as at'))[0].at}`;
}

// ---- the switch, where the practice mark is
const box = document.createElement('details');
box.className = 'practice-switch';
box.innerHTML = '<summary>Setting up the practice team…</summary><div></div>';
const style = document.createElement('style');
style.textContent = `.practice-mark { display: none }
.practice-switch { position: fixed; z-index: 3000; top: 0; left: 50%; transform: translateX(-50%); font: 600 12px/1.5 system-ui, sans-serif; color: #fff }
.practice-switch summary { padding: 1px 12px 2px; border-radius: 0 0 8px 8px; background: #6b21a8; list-style: none; cursor: pointer; white-space: nowrap; text-align: center }
.practice-switch div { display: grid; gap: 4px; margin-top: 4px; padding: 6px; border-radius: 10px; background: #6b21a8; box-shadow: 0 6px 20px #0005 }
.practice-switch button { padding: 7px 12px; border: 0; border-radius: 7px; background: #ffffff22; color: #fff; font: inherit; font-size: 13px; text-align: left; cursor: pointer }
.practice-switch button[aria-pressed="true"] { background: #fff; color: #6b21a8 }
@media print { .practice-switch { display: none } }`;
document.head.append(style);
document.body.append(box);
const [summary, list] = box.children;
try {
  const first = !localStorage.getItem(SESSION);
  await setUp();
  await putCar();
  if (first) { await be(mail('lee')); location.href = '/projects/'; await new Promise(() => {}); }   // the page starts again as the lead
  const now = JSON.parse(localStorage.getItem(SESSION) || 'null')?.user.email, at = SWITCH.find(([k]) => mail(k) === now);
  summary.textContent = `Practice, nothing is real · ${at ? at[1] : 'Someone else'} ▾`;
  const button = (label, on, go) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: label, onclick: go });
    if (on !== null) b.setAttribute('aria-pressed', String(on));
    list.append(b);
  };
  for (const [k, what] of SWITCH) button(`${what}: ${PEOPLE.find((p) => p[0] === k)[1]}`, mail(k) === now, async () => { await be(mail(k)); location.reload(); });
  button('Check in to a work session', null, checkIn);
  button('Start over: everything new', null, async () => { localStorage.clear(); await window.fakeReset(); location.href = '/projects/'; });
  document.addEventListener('click', (e) => { if (!box.contains(e.target)) box.open = false; });
} catch (e) {
  console.error(e);
  // a practice database from an earlier version that can't be brought up to date: a new one, once
  if (!sessionStorage.getItem('practice-again')) { sessionStorage.setItem('practice-again', '1'); await window.fakeReset(); }
  summary.textContent = `Couldn't set up the practice team: ${e.message}`;
}
