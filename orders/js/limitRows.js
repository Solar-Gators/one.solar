/**
 * Changing when a warning shows (shared/limits.js), in the settings of the app it belongs to: a row on a settings page, or a small
 * dialog where the app has no such page. Each saves by itself. limits_check() in the database decides who may (192).
 */
import { api } from './api.js';
import { esc } from './ui.js';
import { setRow } from './setRows.js';
import { pickDialog } from './pickDialog.js';
import { toast } from '../../shared/toast.js';
import { friendlyMessage } from './messages.js';
import { LIMITS, limit } from '../../shared/limits.js';

export const limitsReady = (config) => Number(config.schemaVersion) >= 192;
const isSet = (config, key) => config.limits?.[key] !== undefined;
const spoken = (key, n) => (LIMITS[key].unit === '%' ? `${n}%` : `${n} day${n === 1 ? '' : 's'}`);

const control = (config, key) => {
  const l = LIMITS[key];
  return `<input id="l-${key}" type="number" min="${l.min}" max="${l.max}" step="1" required value="${limit(key)}" data-limit-of="${key}" aria-describedby="l-${key}-line"><span>${l.unit}</span>${
    isSet(config, key) ? `<button type="button" class="link-btn" data-limit-standard="${key}" title="${esc(spoken(key, l.standard))}">Use the standard one</button>` : ''}`;
};
/** A row per warning, for setGroup(). Call bindLimits on the box they are in. */
export const limitRows = (config, keys) => (limitsReady(config) ? keys.map((key) => setRow({ id: `l-${key}`, name: LIMITS[key].name, line: LIMITS[key].line, control: control(config, key) })) : []);

/** value: a number, or null for the standard one. */
export async function save({ config, reloadConfig }, key, value) {
  const next = { ...(config.limits || {}) };
  if (value === null || value === LIMITS[key].standard) delete next[key]; else next[key] = value;
  await api.updateSettings('limits', next);
  await reloadConfig();
}
const whole = (input) => {
  const n = Number(input.value);
  const { min, max } = LIMITS[input.dataset.limitOf];
  if (input.value.trim() === '' || !Number.isInteger(n) || n < min || n > max) throw new Error(`Use a whole number from ${min} to ${max}.`);
  return n;
};

export function bindLimits(box, ctx, { saved = null } = {}) {
  const change = async (key, value) => {
    const cell = box.querySelector(`[data-limit-of="${key}"]`).closest('.set-control');
    try {
      await save(ctx, key, value === undefined ? whole(cell.querySelector('input')) : value);
      cell.innerHTML = control(ctx.config, key);
      toast('Saved.');
      saved?.();
    } catch (err) {
      cell.innerHTML = control(ctx.config, key);
      toast(friendlyMessage(err), 'error');
    }
  };
  box.addEventListener('change', (e) => e.target.dataset.limitOf && (e.stopPropagation(), change(e.target.dataset.limitOf)));
  box.addEventListener('click', (e) => e.target.dataset.limitStandard && change(e.target.dataset.limitStandard, null));
}

/** The same in a dialog. Resolves to true when it was saved. */
export async function askLimit(key, ctx) {
  const l = LIMITS[key];
  const done = await pickDialog({
    title: `${l.name}: when it shows`,
    body: `<div class="field"><label for="ask-limit">${esc(l.line)}</label><div class="with-unit"><input id="ask-limit" type="number" min="${l.min}" max="${l.max}" step="1" required value="${limit(key)}" data-limit-of="${key}"><span>${l.unit}</span></div></div>
      ${isSet(ctx.config, key) ? `<p><button type="button" class="link-btn" data-back>Use the standard one (${esc(spoken(key, l.standard))})</button></p>` : ''}`,
    read: async (form) => (await save(ctx, key, whole(form.querySelector('input'))), true),
    onOpen: (form) => form.querySelector('[data-back]')?.addEventListener('click', () => {
      form.querySelector('input').value = l.standard;
      form.requestSubmit();
    }),
  });
  if (done) toast('Saved.');
  return !!done;
}
