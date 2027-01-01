/**
 * What a stage of the Sponsors board means, and which types are parts and not money: said in the board's settings (192). Where nobody said
 * it yet, its words do. The database asks the same: sponsor_means() and sponsor_gift() (tests/sponsorMeans.test.mjs compares them).
 */
const text = (s) => `${s?.key ?? ''} ${s?.label ?? ''}`;

/** 'received', 'done' or 'lost'; for a stage still worked on 'asking', 'talks' or 'promised'. */
export function stageMeans(stage) {
  const kind = stage?.kind || 'open';
  if (kind !== 'open') return kind;
  if (['asking', 'talks', 'promised'].includes(stage.means)) return stage.means;
  return /commit|pledge|promis/i.test(text(stage)) ? 'promised' : /talk|negotiat|meeting/i.test(text(stage)) ? 'talks' : 'asking';
}
/** The stage with another meaning. `kind` stays what it was in every version: 'open' for one still worked on. */
export function withMeans({ means, ...stage }, next) {
  return ['received', 'done', 'lost'].includes(next) ? { ...stage, kind: next } : { ...stage, kind: 'open', means: next };
}

const PARTS = /in[\s-]?kind|discount|donated (parts|goods|services)/i;
let gifts = {};
/** The board's settings "gifts": { [type]: true (parts) | false (money) }. */
export const setGiftTypes = (value) => { gifts = value && typeof value === 'object' ? value : {}; };
/** Parts, services and discounts a sponsor gives instead of money. They can't pay for an order, so Finances and Sponsors keep them apart from cash. */
export function isInKind(kind) {
  const k = String(kind || '');
  return typeof gifts[k] === 'boolean' ? gifts[k] : PARTS.test(k);
}
/** The same for a funding source in Finances: its type's words say it, whatever is ticked on the Sponsors board. */
export const isFundInKind = (kind) => PARTS.test(String(kind || ''));
