/** #/inventory/items/new, from "+ New", the search or a delivery: the first page with the short form over it. Who can't add is told whom to ask. */
import { can } from './kit.js';
import { renderInvShelf } from './shelf.js';
import { renderInvItemForm } from './itemForm.js';

export function renderInvNew(el, ctx) {
  if (!can.receive()) return renderInvItemForm(el, ctx);
  ctx.params = { ...ctx.params, adding: true };
  return renderInvShelf(el, ctx);
}
