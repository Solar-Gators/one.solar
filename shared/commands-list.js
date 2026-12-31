/**
 * The pages and things to start that Ctrl/⌘ + K offers, the same list in every app: each only for people who may use it.
 * Orders, Inventory, Workbench, Events, Sponsors, Finances and Admin put them in front of you (orders/js/commands.js). Everywhere
 * else, Today and Solar Evals included, they turn up once you type (command-palette.js). Settings aren't here: settings-list.js.
 */
import { tripsNow } from './trip-open.js';

const INVENTORY = ['inventory.view', 'inventory.use', 'inventory.receive', 'inventory.count', 'inventory.manage'];
const WORKBENCH = ['projects.view', 'projects.create', 'projects.manage'];

/** [id, title, address, other words, icon, any of these permissions] (no permissions: everyone on the team). */
const LIST = [
  ['new-request', 'New request', 'orders/#/new', 'order buy purchase part paid back reimburse refund receipt', '＋'],
  ['my-requests', 'My requests', 'orders/#/requests?owner=mine', 'orders list', '→'],
  ['approvals', 'Requests to approve', 'orders/#/approvals', 'queue review approve', '→', ['request.review']],
  ['to-order', 'Requests to order', 'orders/#/treasurer', 'queue treasurer buy', '→', ['request.order']],
  ['inv-find', 'Inventory items', 'inventory/#/inventory/items', 'inventory stock parts search', '→', INVENTORY],
  ['inv-new', 'Add an inventory item', 'inventory/#/inventory/items/new', 'inventory new part create', '＋', ['inventory.receive', 'inventory.manage']],
  ['inv-receive', 'Receive a delivery', 'inventory/#/inventory/receive', 'inventory parts receiving check in', '＋', ['inventory.receive', 'inventory.manage']],
  ['inv-scan', 'Scan a label', 'inventory/#/inventory/scan', 'inventory qr barcode camera', '→', INVENTORY],
  ['pm-mine', 'My work', 'projects/#/projects', 'projects tasks assigned', '→', WORKBENCH],
  ['pm-all', 'All Spaces', 'projects/#/projects/all', 'projects spaces', '→', WORKBENCH],
  ['ev-mine', 'My schedule', 'events/#/events', 'events meetings rsvp shifts schedule', '→'],
  ['ev-new', 'New event', 'events/#/events/new', 'events meeting create', '＋', ['events.create']],
  ['ev-poll-new', 'Find a time (availability poll)', 'events/#/events/poll/new', 'when2meet availability poll meeting time', '＋', ['events.create']],
  ['ev-schedule-new', 'New shift schedule', 'events/#/events/schedule/new', 'shifts sign up schedule shop days volunteers', '＋', ['events.create']],
  ['sponsors', 'Sponsor board', 'sponsors/#/sponsors', 'sponsors donors', '→', ['sponsors.view', 'sponsors.edit']],
  ['finances', 'Finances', 'finances/#/finances', 'money budget ledger treasurer', '→', ['finances.view', 'finances.edit']],
  ['trip-new', 'Open a competition', 'finances/#/finances/trips?new=1', 'finances trip race travel receipts reimburse', '＋', ['finances.edit']],
];

/** Pages the side list has in every app. Only found by typing: they're already in view. */
const PLACES = [
  ['os-inbox', 'Inbox', 'inbox/', 'updates waiting messages notifications', '→'],
  ['os-people', 'People', 'people/', 'team members names', '→'],
  ['os-help', 'Help', 'help/', 'how to first week guide', '→'],
  ['os-timeline', 'Timeline (every Space)', 'projects/#/projects/timeline', 'gantt schedule dates workbench', '→', WORKBENCH],
];

/** Only while a competition is open (172, trip-open.js). */
const TRIP = [['bought', 'I bought something', 'orders/#/bought', 'competition trip receipt paid myself team card reimburse', '＋']];
const now = () => (tripsNow().length ? TRIP : []);

const allowed = (list, can) => list.filter(([, , , , , need]) => !need || need.some((p) => can(p)))
  .map(([id, title, href, keywords, icon]) => ({ id, title, href, keywords, icon }));
export const appCommands = (can) => allowed([...LIST, ...now()], can);
export const typedCommands = (can) => allowed([...LIST, ...now(), ...PLACES], can);
