/**
 * An item as a card on a board. Read from the top: what it waits on (amber: another item, red: blocked), its title, when it's
 * due, how far its steps are, who has it. A late one has a red edge. A request to a builder (148) leads with its picture and what
 * is asked for, and shows who asked and who builds. The tick box, the number, Move and ⋯ come up over the card when it's pointed
 * at or reached with the keyboard; a touch screen always shows them, but not the number.
 *
 * The names of what a card waits on, and its picture, are read once for the whole board (cardExtras), never per card.
 */
import { esc } from '../../ui.js';
import { pm } from '../../projects/api.js';
import { movesFor, isProcess } from '../../projects/core.js';
import { signedLinks } from '../../pictureStore.js';
import { icon } from '../../../../shared/icons.js';
import { ring, face, kindTile, workKind, daysTo } from '../../../../shared/look.js';
import { can, itemHref, personName, ie, waitWords, foundLine } from './kit.js';
import { pickBox } from './select.js';

const PICTURES_FOR = 450;      // unfinished cards a board looks for pictures for
const TOO_BIG = 5_000_000;     // a picture this heavy would make a board slow on a phone

/** For these items: { waits: item → names of what it waits on ('' for one I can't see), pictures: item → its picture's path }. */
export async function cardExtras(items, { pictures = true } = {}) {
  const open = items.filter((i) => i.category !== 'done');
  const [waits, paths] = await Promise.all([
    pm.waitsOn(open.filter((i) => Number(i.open_deps)).map((i) => i.id), items).catch(() => new Map()),
    pictures ? pm.firstPictures(open.slice(0, PICTURES_FOR).map((i) => i.id), TOO_BIG).catch(() => new Map()) : new Map(),
  ]);
  return { waits, pictures: paths };
}
/** Gives the cards' pictures their addresses, all in one question. One that can't be shown leaves no gap. */
export async function showPictures(el) {
  const boxes = [...el.querySelectorAll('[data-cover]')];
  if (!boxes.length) return;
  const links = await signedLinks(boxes.map((n) => n.dataset.cover)).catch(() => new Map());
  for (const box of boxes) {
    const href = links.get(box.dataset.cover);
    if (!href) box.remove();
    else {
      box.onerror = () => box.remove();
      box.src = href;
    }
  }
}

/** "After Busbar drawing", "After Busbar drawing and Vent path", "After Busbar drawing and 2 more". n: how many there are. */
export function afterWords(names, n = names.length) {
  const known = names.map((x) => x || 'an item you can\'t see');
  if (!known.length) return `After ${n} other item${n === 1 ? '' : 's'}`;
  const more = Math.max(n, known.length) - 1;
  return `After ${known[0]}${more === 1 && known[1] ? ` and ${known[1]}` : more ? ` and ${more} more` : ''}`;
}
/** What a builder is asked for: "2 pieces, PETG". The questions keep these keys in every process (how_many, how_many_2, …). */
const ASKED = /^(how_many|material)(_\d+)?$/;
export function askedFor(i) {
  const of = (key) => Object.entries(i.custom || {}).find(([k, v]) => ASKED.exec(k)?.[1] === key && v !== '' && v !== null)?.[1];
  const [n, stuff] = [of('how_many'), of('material')];
  return [n === undefined ? '' : `${n} piece${Number(n) === 1 ? '' : 's'}`, stuff && !/^not sure$/i.test(stuff) ? stuff : ''].filter(Boolean).join(', ');
}
/** Its own place says it already, so a card field isn't shown a second time. */
export const saidOnCard = (cfg, i, key) => key.startsWith('cf.') && ASKED.test(key.slice(3)) && isProcess(cfg, cfg?.typeById.get(i.type_id));

/** c: the item's Space's set-up. parent: the item it's under, if the board says so. extraHtml: the card fields people chose. */
export function itemCard(i, { b, c, waits = [], picture = '', parent = null, extraHtml = '', dim = false }) {
  const type = c?.typeById.get(i.type_id);
  const [done, build, drag] = [i.category === 'done', isProcess(c, type), !!c && can(b, i.project_id, 'transition')];
  const late = !done && daysTo(i.due_date) < 0;
  const band = done ? '' : `${i.blocked ? `<p class="pm-card-band is-blocked" title="${esc(waitWords(i))}">${icon('stop', 14)}<span>${esc(waitWords(i).replace(/^Waiting on: /, 'Waiting on '))}</span></p>` : ''}${
    Number(i.open_deps) ? `<p class="pm-card-band is-after" title="${esc(afterWords(waits, Number(i.open_deps)))}">${icon('hourglass', 14)}<span>${esc(afterWords(waits, Number(i.open_deps)))}</span></p>` : ''}`;
  const name = `<a class="kcard-name" href="${itemHref(i.key)}">${esc(i.title)}</a>`;
  const quiet = `${i.priority !== 'medium' && !done ? ie(b, c, i, 'priority', 'word') : ''}${parent
    ? `<button type="button" class="pm-card-parent" data-parent-filter="${esc(parent.id)}" title="${esc(`Under ${parent.key} ${parent.title}. Click to see only the items under it.`)}">${icon('projects', 13)}<span>${esc(parent.title)}</span></button>` : ''}`;
  const asked = build ? askedFor(i) : '';
  const facts = `${i.due_date ? ie(b, c, i, 'due', 'short') : ''}${Number(i.steps) ? `<span class="pm-card-n" title="Checklist steps that are done">${ring(i.steps_done, i.steps, { size: 16, what: 'steps done' })}<span aria-hidden="true">${i.steps_done}/${i.steps}</span></span>` : ''}${
    Number(i.children) ? `<span class="pm-card-n" title="Items under it that are done">${icon('projects', 14)}${i.children_done}/${i.children}</span>` : ''}`;
  const tools = `<span class="pm-card-tools">${pickBox(i)}<a class="pm-keylink" href="${itemHref(i.key)}">${esc(i.key)}</a>${
    drag && !done ? `<button type="button" class="pm-card-move" data-card-move="${esc(i.id)}" aria-haspopup="menu" aria-label="Move ${esc(i.key)}">Move <span aria-hidden="true">▾</span></button>` : ''
  }<button type="button" class="btn btn-sm btn-ghost pm-card-menu" data-card-menu="${esc(i.id)}" aria-label="More for ${esc(i.key)}">⋯</button></span>`;
  // a request: who asked → who builds it. Without a builder there's a button to take it, for whoever may
  const asker = build && i.reporter_id && i.reporter_id !== i.owner_id ? `${face(personName(b, i.reporter_id))}${i.owner_id ? icon('arrow', 13) : ''}` : '';
  const take = build && !i.owner_id && i.category === 'todo' && drag ? movesFor(c, i, c.who).find((t) => t.from_status && c.statusById.get(t.to_status)?.category !== 'done') : null;   // not the requester's own "Withdraw"
  const owner = build && !i.owner_id ? '' : `<span class="pm-card-owner${i.owner_id ? '' : ' is-empty'}">${ie(b, c, i, 'owner', 'avatar')}</span>`;
  return `<article class="kcard pm-card${late ? ' is-overdue' : ''}${build ? ' is-build' : ''}${dim ? ' is-dim' : ''}" data-card="${esc(i.id)}" ${drag ? 'draggable="true"' : ''} tabindex="-1">
    ${picture && !done ? `<img class="pm-card-cover" data-cover="${esc(picture)}" alt="" decoding="async" draggable="false">` : ''}${band}
    <div class="pm-card-in"><div class="kcard-head">${build ? `${kindTile(workKind(type), { size: 'sm', name: type.name })}<div>${name}${asked ? `<div class="pm-card-asked">${esc(asked)}</div>` : ''}</div>` : name}</div>
      ${foundLine(i)}${quiet ? `<div class="pm-card-quiet">${quiet}</div>` : ''}${extraHtml ? `<div class="kcard-tags">${extraHtml}</div>` : ''}
      <div class="kcard-meta pm-card-foot"><span class="pm-card-facts">${facts}</span><span class="pm-card-end">${tools}${asker}${owner}</span></div>
      ${take ? `<button type="button" class="btn btn-sm pm-card-take" data-card-take="${esc(i.id)}" data-tr="${esc(take.id)}">${icon('hand', 15)} ${esc(/^review$/i.test(take.name) ? 'Review it' : take.name)}</button>` : ''}</div>
  </article>`;
}
