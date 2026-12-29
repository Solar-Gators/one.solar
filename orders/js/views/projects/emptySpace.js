/** A Space with nothing in it yet, on its Board and its List: a drawing, one sentence and one button, instead of buttons and columns for nothing. */
import { pm } from '../../projects/api.js';
import { builderRole } from '../../projects/core.js';
import { emptyPage } from '../../../../shared/look.js';
import { can } from './kit.js';
import { newItem } from './command.js';

/**
 * Draws it when the Space really has nothing (→ true): no item of any car, finished or archived. Call it only when the page found
 * nothing, so a Space with work never pays for the question. setUp: draws the board after all, for whoever sets one up before there is work.
 */
const settingUp = new Set();   // Spaces whose empty board someone asked for
export async function emptySpace(el, { b, project, cfg }, { setUp = null } = {}) {
  if (!project || project.archived_at || (setUp && settingUp.has(project.id))) return false;
  const { total } = await pm.search({ project: project.id, archived: true, limit: 1 }).catch(() => ({ total: 1 }));
  if (total) return false;
  const may = can(b, project.id, 'create');
  const asks = !!builderRole(cfg);   // people send requests here (148)
  // the words of the workflow new items get: from its first step to its last
  const type = cfg.types.find((t) => !t.archived_at && t.level === 1 && !t.is_milestone) || cfg.types[0];
  const steps = cfg.statuses.filter((s) => s.workflow_id === type?.workflow_id).sort((x, y) => x.sort - y.sort);
  const way = steps.length > 1 ? `It moves from ${steps[0].name} to ${steps.filter((s) => s.category === 'done')[0]?.name || steps.at(-1).name} as people work on it.` : '';
  el.innerHTML = emptyPage({ drawing: 'board',
    title: asks ? `Nothing asked for in ${project.name} yet` : `${project.name}: what needs doing first?`,
    text: `${may ? asks ? 'Send the first request.' : 'Add the first job.' : 'Nobody has added anything yet.'} ${way}`.trim(),
    actionHtml: may ? `<button type="button" class="btn btn-primary" data-first-item>${asks ? '+ Send the first request' : '+ Add the first item'}</button>` : '',
    moreHtml: setUp && can(b, project.id, 'boards') ? '<div class="pm-empty-more"><button type="button" class="btn btn-sm btn-ghost" data-set-up-board>Set up the board first</button></div>' : '' });
  el.querySelector('[data-set-up-board]')?.addEventListener('click', () => { settingUp.add(project.id); setUp(); });
  el.querySelector('[data-first-item]')?.addEventListener('click', newItem);
  return true;
}
