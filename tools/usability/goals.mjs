/** Reads the goals (tools/usability/goals/*.mjs) and says what is wrong with one. How a goal looks: README.md. */
import { readdirSync } from 'node:fs';
import { PEOPLE } from './world.mjs';

export const LAYOUTS = {
  laptop: { width: 1280, height: 800 },
  desktop: { width: 1440, height: 900 },
  phone: { width: 390, height: 844, touch: true },
};
export const APPS = ['Home', 'Orders', 'Finances', 'Sponsors', 'Admin', 'People', 'Inbox', 'Workbench', 'Inventory', 'Events', 'Solar Evals', 'Alumni hub', 'GatorWire', 'CE Scope Map', 'My account', 'Sign in', 'Help'];
/** What a tester (and a par script) can do. The first word of each step in `par`. */
export const ACTIONS = ['look', 'click', 'type', 'choose', 'key', 'scroll', 'hover', 'drag', 'back', 'file', 'answer', 'tab', 'wait', 'say'];
/** Looking, waiting and the answer at the end are not steps towards the goal. */
export const COUNTED = ACTIONS.filter((a) => !['look', 'wait', 'say'].includes(a));

/** The steps of the par script for one layout. */
export const parOf = (goal, layout) => (typeof goal.par === 'function' ? goal.par({ layout }) : goal.par);
export const parCount = (goal, layout) => parOf(goal, layout).filter(([a]) => COUNTED.includes(a)).length;

/** → what is wrong with a goal, in words (empty: nothing). */
export function faults(goal) {
  const out = [], need = (ok, words) => { if (!ok) out.push(words); };
  need(/^[a-z0-9-]+$/.test(goal.id || ''), 'id: small letters, digits and hyphens');
  need(APPS.includes(goal.app), `app: one of ${APPS.join(', ')}`);
  need(PEOPLE[goal.as] || goal.as === 'nobody', 'as: a key of PEOPLE in world.mjs, or "nobody" (signed out)');
  need(Array.isArray(goal.layouts) && goal.layouts.length && goal.layouts.every((l) => LAYOUTS[l]), `layouts: from ${Object.keys(LAYOUTS).join(', ')}`);
  need(typeof goal.goal === 'string' && goal.goal.length > 20 && goal.goal.length < 600, 'goal: what they want, in 20 to 600 letters');
  need(typeof goal.check === 'function', 'check: a function');
  need(!goal.mustNot || typeof goal.mustNot === 'function', 'mustNot: a function');
  need(!goal.prepare || typeof goal.prepare === 'function', 'prepare: a function');
  need(!goal.start || typeof goal.start === 'function', 'start: a function that gives an address');
  need(goal.par, 'par: the steps, or a function that gives them');
  if (goal.par && Array.isArray(goal.layouts)) for (const l of goal.layouts) {
    const steps = parOf(goal, l);
    need(Array.isArray(steps) && steps.length && steps.every((s) => Array.isArray(s) && ACTIONS.includes(s[0])), `par (${l}): a list like [['click', 'New'], ['type', 'Title', 'words']]`);
  }
  return out;
}

export async function loadGoals() {
  const dir = new URL('./goals/', import.meta.url), goals = [];
  for (const f of readdirSync(dir).filter((n) => n.endsWith('.mjs')).sort()) {
    for (const g of (await import(new URL(f, dir))).default) {
      const bad = faults(g);
      if (bad.length) throw new Error(`goals/${f}, ${g.id || '(no id)'}: ${bad.join('; ')}`);
      if (goals.some((x) => x.id === g.id)) throw new Error(`Two goals are called ${g.id}.`);
      goals.push({ ...g, file: f });
    }
  }
  return goals;
}

const ANSWERS = ['done', 'partly', 'wrong'];
/**
 * The hidden check. mustNot comes first: a goal reached together with something that must not happen is "wrong".
 * → { result: 'done' | 'partly' | 'wrong', why }
 */
export async function judge(goal, db, w) {
  const harm = goal.mustNot ? await goal.mustNot(db, w) : null;
  if (harm) return { result: 'wrong', why: harm, harm: true };
  const said = await goal.check(db, w);
  const { result, why = '' } = typeof said === 'string' ? { result: said } : said || {};
  if (!ANSWERS.includes(result)) throw new Error(`${goal.id}: check has to say done, partly or wrong, not ${JSON.stringify(said)}`);
  if (result !== 'done' && !why) throw new Error(`${goal.id}: "${result}" needs a why`);
  return { result, why };
}
