/**
 * A request in a making Space (Build, 148), drawn for the person who looks at it: its picture, the steps it goes through and one card that says
 * what is next. For the requester: who is making it, then where it is and "Got it". For its builder: their next step. Which moves there are, who may make them and what each asks for is the workflow's own
 * (movesFor, runMove); nothing here is by the name of a step, so a Space may call its steps anything.
 */
import { esc, fmtDate, plainText } from '../../ui.js';
import { firstNames, layoutFor, movesFor } from '../../projects/core.js';
import { dateWords, face, kindTile, nextCard, stepPath, workKind } from '../../../../shared/look.js';
import { icon } from '../../../../shared/icons.js';
import { mayMoveItem, personName, rich } from './kit.js';

const PICTURE = /!\[[^\]]*\]\(picture:[0-9a-f-]{36}[^)]*\)/;
const firstPicture = (text) => PICTURE.exec(text || '')?.[0] || '';
/** The words of a request without the picture its card shows already. */
export const besidesPicture = (text) => (text || '').replace(PICTURE, '').trim();
const pictureHtml = (text, itemId) => (firstPicture(text) ? rich(firstPicture(text), `item:${itemId}`) : '');

/** What was answered; each process has its own copy of the questions, numbered: how_many, how_many_2, … */
const plain = (key) => key.replace(/_\d+$/, '');
const answer = (item, key) => String(item.custom?.[key] ?? Object.entries(item.custom || {}).find(([k]) => plain(k) === key)?.[1] ?? '').trim();
/** "2 pieces" and "PETG, any color", as far as they were said. "Not sure" isn't said: the builder chooses. */
function askedIn(item) {
  const [n, material, color] = ['how_many', 'material', 'color'].map((k) => answer(item, k));
  return { pieces: Number(n) ? `${Number(n)} piece${Number(n) === 1 ? '' : 's'}` : '',
    madeOf: [/^not sure$/i.test(material) ? '' : material, /^any( color)?$/i.test(color) ? 'any color' : color].filter(Boolean).join(', ') };
}

/** Where a request is and who can do what: { steps, now, stopped, handover, done, builds, forward, others, mine } */
function whereItIs(b, cfg, item, { pending = false } = {}) {
  const type = cfg.typeById.get(item.type_id);
  const all = cfg.statuses.filter((s) => s.workflow_id === type?.workflow_id && !s.archived_at).sort((x, y) => x.sort - y.sort);
  const end = all.find((s) => s.category === 'done');
  const now = cfg.statusById.get(item.status_id);
  const stopped = now?.category === 'done' && now.id !== end?.id;   // "Not made"
  const way = all.filter((s) => s.category !== 'done' || s.id === end?.id);
  const steps = stopped ? [way[0], now] : way;
  const moves = mayMoveItem(b, item) && !pending ? movesFor(cfg, item, cfg.who) : [];
  const further = (t) => { const to = way.findIndex((s) => s.id === t.to_status); return to > way.findIndex((s) => s.id === item.status_id) ? to : 0; };
  const forward = stopped ? null : moves.filter(further).sort((x, y) => further(x) - further(y))[0] || null;
  // made, and waiting for the requester: the move to the end isn't one of the builders' own
  const handover = !!end && now?.category !== 'done' && cfg.transitions.some((t) => t.workflow_id === type.workflow_id && t.from_status === item.status_id && t.to_status === end.id && !t.role_ids?.length);
  const builds = !!cfg.builders?.some((x) => x.type_id === item.type_id && x.user_id === b.me);
  return { steps, now, stopped, handover, done: now?.category === 'done' && !stopped, builds, forward, others: moves.filter((t) => t !== forward),
    // whose move it is: the requester's when it's ready, its builder's before that, any builder's while nobody has it
    mine: !!forward && (handover ? item.reporter_id === b.me : item.owner_id ? item.owner_id === b.me : builds) };
}

const button = (t, main) => `<button type="button" class="btn${main ? ' btn-primary' : ''}" data-make-move="${esc(t.id)}">${esc(/^doesn't fit$/i.test(t.name) ? 'It doesn\'t fit' : t.name)}</button>`;
/** "Needed tomorrow", "Needed Jan 2": when, as one chip in the colors of every date. */
function neededChip(item, over) {
  const { text, tone } = dateWords(item.due_date, { done: over });
  return text ? `<span class="os-date${tone ? ` is-${tone}` : ''}" title="${esc(`Needed by ${fmtDate(item.due_date)}`)}">${icon('events', 13)}<span>${esc(tone === 'late' ? text : `Needed ${/^[A-Z][a-z]{2} \d/.test(text) ? text : text.toLowerCase()}`)}</span></span>` : '';
}

/** The card at the top of a request's page. events: its history, newest first. */
export function requestCard(b, cfg, item, { events = [], mayEdit = false, pending = false, holdHtml = '' } = {}) {
  const at = whereItIs(b, cfg, item, { pending });
  const nameOf = firstNames(b.people);
  const asker = item.reporter_id === b.me ? 'you' : item.reporter_id ? nameOf(item.reporter_id) : 'someone';
  const maker = item.owner_id ? nameOf(item.owner_id) : '';
  const last = events.find((e) => e.kind === 'status');
  const said = plainText(last?.data?.comment || '').trim();
  // what the move to here asked for, in words: "2 good pieces"
  const counted = cfg.transitions.filter((t) => t.to_status === item.status_id).flatMap((t) => t.require_fields || []).filter((k) => k.startsWith('cf.'))
    .map((k) => cfg.fields.find((f) => f.key === k.slice(3))).filter((f, n, l) => f && l.indexOf(f) === n && answer(item, f.key)).map((f) => (f.type === 'integer' ? `${Number(answer(item, f.key))} ${f.name.toLowerCase()}` : `${f.name}: ${answer(item, f.key)}`));
  const end = (s) => (s && !/[.!?]$/.test(s) ? `${s}.` : s);
  const needed = item.due_date ? `${asker === 'you' ? 'You need' : `${asker} needs`} it by ${fmtDate(item.due_date)}.` : '';
  const [ico, title, text] = at.stopped ? ['stop', 'It wasn\'t made', said]
    : at.handover ? ['place', asker === 'you' ? 'Ready for you to pick up' : `Ready for ${asker} to pick up`, [end(said), end(counted.join(', '))].filter(Boolean).join(' ')]
      : !maker ? ['clock', at.builds ? 'Nobody is making this yet' : 'Waiting for a builder', [at.builds ? end(at.forward?.description || '') : 'A builder looks at it next.', needed].filter(Boolean).join(' ')]
        : item.owner_id === b.me ? ['hand', at.now?.category === 'doing' ? 'You\'re making this' : 'You\'re checking this', [last?.data?.comment ? end(said) : '', needed].filter(Boolean).join(' ')]
          : ['hand', `${maker} is ${at.now?.category === 'doing' ? 'making it' : 'checking it'}`, [last?.data?.comment ? end(said) : '', needed].filter(Boolean).join(' ')];
  const buttons = [...at.others.map((t) => button(t, false)), at.forward ? button(at.forward, at.mine) : ''].join('');
  const tile = `<span class="pm-make-ico" aria-hidden="true">${icon(ico, 24)}</span>`;
  const say = at.done ? '' : at.mine ? nextCard({ title, tileHtml: tile, factsHtml: text ? `<span class="pm-make-said">${esc(text)}</span>` : '', actionsHtml: buttons })
    : `<section class="pm-make-say${at.stopped ? ' is-stopped' : ''}" aria-label="${esc(title)}">${tile}<div><h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ''}</div>${buttons ? `<div class="pm-make-do">${buttons}</div>` : ''}</section>`;
  const { pieces, madeOf } = askedIn(item);
  const chip = (i, words) => (words ? `<span class="chip pm-with-ico">${icon(i, 13)}${esc(words)}</span>` : '');
  const who = (id, before) => `<span class="pm-make-who">${face(personName(b, id), { alone: false })}<span>${before} ${esc(personName(b, id))}</span></span>`;
  const picture = pictureHtml(item.description, item.id);
  const path = stepPath(at.steps.map((s, i) => ({ id: s.id, name: s.name, category: s.category, fill: at.stopped ? undefined : i / Math.max(1, at.steps.length - 1), stopped: at.stopped && s.id === item.status_id })), item.status_id, { label: 'Where it is' });
  return `<section class="card pm-make${picture ? ' has-picture' : ''}" data-request aria-label="This request">
    ${picture ? `<div class="pm-make-pic">${picture}</div>` : ''}
    <div class="pm-make-main">${path}${say}${holdHtml}
      <div class="pm-make-chips">${chip('orders', pieces)}${chip('sliders', madeOf)}<span class="pm-make-files" data-request-files></span>${neededChip(item, at.done || at.stopped)}
        ${!picture && mayEdit ? `<button type="button" class="btn btn-sm btn-ghost" data-add-picture>${icon('camera', 14)} Add a picture</button>` : ''}</div>
      <div class="pm-make-people">${item.owner_id ? who(item.owner_id, at.done || at.handover ? 'Made by' : 'Builder:') : ''}${item.owner_id && item.reporter_id ? '<span aria-hidden="true">·</span>' : ''}${item.reporter_id ? who(item.reporter_id, item.owner_id ? 'for' : 'Asked by') : ''}</div></div></section>`;
}
/** Its files as chips, once they're known. */
export const fileChips = (list) => list.map((a) => `<a class="chip pm-with-ico" href="${esc(a.href || '#')}" target="_blank" rel="noopener noreferrer" title="${esc(`Open ${a.file_name}`)}">${icon('file', 13)}<span>${esc(a.file_name)}</span></a>`).join('');

/** What a request's page leaves out until "Show everything": what was asked is in the card, and the rest is for work that is planned. */
export const quietField = (cfg, item, key) => !(key === 'due_date' || (layoutFor(cfg, item.type_id, 'create').some((s) => s.fields.some((f) => f.key === key)) && !['cf.how_many', 'cf.material', 'description'].includes(plain(key))));
/** The process as an icon: a printer, a cutter, else a wrench. */
export const requestTile = (type, size = 'md') => kindTile(workKind(type) === 'task' ? 'machine' : workKind(type), { size, name: type?.name || '' });
