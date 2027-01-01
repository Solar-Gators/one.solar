/**
 * When a warning shows, in every app: after how many days, or at what share of a budget. Settings "limits" (192) hold only what somebody
 * changed; the rest is the standard. Each is changed in its own app (orders/js/limitRows.js). The database has the same list (limit_rules()).
 *   limit('needed_soon')   the number that counts now
 */
export const LIMITS = {
  needed_soon: { standard: 3, min: 0, max: 30, unit: 'days', name: 'Needed soon', line: 'How long before a date turns amber' },
  delivery_late: { standard: 14, min: 1, max: 180, unit: 'days', name: 'Delivery is late', line: 'How long after it was ordered' },
  dept_late: { standard: 7, min: 1, max: 180, unit: 'days', name: 'Too long with the department', line: 'How long after it was sent or handed in' },
  stock_low: { standard: 21, min: 1, max: 365, unit: 'days', name: 'Low soon', line: 'When it runs out within this time' },
  budget_near: { standard: 80, min: 1, max: 100, unit: '%', name: 'Budget nearly used up', line: 'How much of it is used' },
  update_missing: { standard: 14, min: 1, max: 180, unit: 'days', name: 'Update missing', line: 'How long after the last one' },
  no_subsystem: { standard: 14, min: 0, max: 180, unit: 'days', name: 'No subsystem yet', line: 'How long after someone joined' },
  messages_stopped: { standard: 1, min: 0, max: 30, unit: 'days', name: 'Scheduled messages stopped', line: 'How long after the schedule last ran. 0 is never' },
  files_stopped: { standard: 14, min: 0, max: 180, unit: 'days', name: 'SharePoint list stopped', line: 'How long after the last update of the list. 0 is never' },
};
const KEY = 'onesolar.limits';   // remembered, so a page that has to ask for them is right at once the next time
const clean = (v) => Object.fromEntries(Object.entries(v && typeof v === 'object' ? v : {}).filter(([k, n]) => LIMITS[k] && Number.isInteger(n) && n >= LIMITS[k].min && n <= LIMITS[k].max));
const remembered = () => {
  try {
    return clean(JSON.parse(localStorage.getItem(KEY)));
  } catch {
    return {};
  }
};
let now = remembered();

export const limit = (key) => now[key] ?? LIMITS[key].standard;
/** The settings as they were read: what counts from now on. */
export function useLimits(value) {
  now = clean(value);
  try {
    localStorage.setItem(KEY, JSON.stringify(now));
  } catch {
    /* private window: asked again next time */
  }
}
/** For a page that doesn't read the settings itself. It never fails: then the last ones count. */
export async function loadLimits(db) {
  try {
    const { data } = await db.from('app_settings').select('value').eq('key', 'limits').maybeSingle();
    if (data) useLimits(data.value);
  } catch {
    /* offline */
  }
}
