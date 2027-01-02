/**
 * Orders, Finances, Sponsors and Admin are separate one.solar apps (each with its own address, top bar
 * and menu) built from this same code. Each app's page says which one it is: <body data-app="finances">.
 *
 *   orders/    Home, New request, Requests, Queue, Archive, Export
 *   finances/  #/finances
 *   sponsors/  #/sponsors, #/sponsors/<card>
 *   admin/     #/admin/…
 *   inventory/ #/inventory/… (050)
 *   projects/  #/projects/… (051)
 *   events/    #/events/… (064)
 *   vault/     #/vault, #/vault/s/<subsystem>, #/vault/f/<folder> (129): PLM Vault
 *   scope-map/ #/scope, #/scope/list… (162): the CE Scope Map
 *   account/   #/account: My account & notifications, for all of one.solar; #/account/ai: Your AI (130)
 *   help/      #/help: Help and "Your first week", for all of one.solar
 *   inbox/     #/inbox: what's waiting on you in every app (the bell); #/deleted: recently deleted, from every app
 *   people/    #/people, #/people/<id>: everyone on the team, and a page per person
 *   sign-in/   #/sign-in: the one sign-in page (every app sends signed-out people there, ?next= brings them back)
 *
 * Choose a new password works in every app (an email link lands on the page it was asked from). A link to another
 * app's page (an old orders/#/account or orders/#/sponsors/… link, or Finances linking to a request) goes to that app.
 */
import { appUrl } from '../../shared/onesolar.js';

export const APPS = {
  orders: { name: 'Orders', home: '/home' },
  finances: { name: 'Finances', home: '/finances' },
  sponsors: { name: 'Sponsors', home: '/sponsors' },
  admin: { name: 'Admin', home: '/admin' },
  inventory: { name: 'Inventory', home: '/inventory' },
  projects: { name: 'Workbench', home: '/projects' },
  events: { name: 'Events', home: '/events' },
  vault: { name: 'PLM Vault', home: '/vault' },
  scope: { name: 'CE Scope Map', home: '/scope' },
  account: { name: 'My account', home: '/account' },
  help: { name: 'Help', home: '/help' },
  inbox: { name: 'Inbox', home: '/inbox' },
  people: { name: 'People', home: '/people' },
  signin: { name: 'Sign in', home: '/sign-in' },
};

export const APP = APPS[document.body.dataset.app] ? document.body.dataset.app : 'orders';

/** Where this app opens: Orders' Home, the Finances page, the Sponsors board, the first Admin page. */
export const homePath = () => APPS[APP].home;

/** Which app a page belongs to, or null for the pages every app has. */
export function appOf(path) {
  if (/^\/finances(\/|$)/.test(path)) return 'finances';
  if (/^\/sponsors(\/|$)/.test(path)) return 'sponsors';
  if (/^\/admin(\/|$)/.test(path)) return 'admin';
  if (/^\/inventory(\/|$)/.test(path)) return 'inventory';
  if (/^\/projects(\/|$)/.test(path)) return 'projects';
  if (/^\/events(\/|$)/.test(path)) return 'events';
  if (/^\/vault(\/|$)/.test(path)) return 'vault';
  if (/^\/scope(\/|$)/.test(path)) return 'scope';
  if (/^\/account(\/|$)/.test(path)) return 'account';
  if (path === '/help') return 'help';
  if (/^\/inbox(\/|$)/.test(path) || path === '/deleted') return 'inbox';
  if (/^\/people(\/|$)/.test(path)) return 'people';
  if (path === '/sign-in') return 'signin';
  if (path === '/reset-password') return null;
  return 'orders';
}

/** Is this page Workbench's? Its front page too, which opens without an address of its own (/projects/). */
export const inWorkbench = (hash = location.hash) => appOf((hash.replace(/^#/, '') || homePath()).split('?')[0]) === 'projects';

/** The folder an app lives in, when it isn't the app's key. */
export const FOLDER = { signin: 'sign-in', scope: 'scope-map' };
export const folderOf = (app) => FOLDER[app] || app;

/** The full address of a page in whichever app it belongs to. */
export const pageUrl = (path) => `${appUrl(`${folderOf(appOf(path) || APP)}/`)}#${path}`;
