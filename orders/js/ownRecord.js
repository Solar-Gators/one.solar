/**
 * A request or a part opens beside the list it stands in, in every app (peek.js). From another app its link is the whole address,
 * "/orders/#/requests/SG27-104": here it's "#/requests/SG27-104", as in its own app. People, events, sponsors, evaluations and
 * Workbench items keep their own page. Anything else is given back as it is.
 */
const RECORD = /(?:^|\/)(?:orders\/(?=#\/requests\/)|inventory\/(?=#\/inventory\/items\/))(#\/.*)$/;
export const ownRecord = (href) => String(href || '').match(RECORD)?.[1] || String(href || '');

/** Is this link (`href`: as ownRecord gives it) a request or a part in a list, or the next one to do? Not one in a sentence, or one that opens a tab. */
const LISTS = 'li, tr, .os-next, .os-plist, .ns-row, .os-inbox, .today';
export const inList = (a, href) => /^#\/(requests|inventory\/items)\//.test(href) && !a.target && !!a.closest(LISTS);
