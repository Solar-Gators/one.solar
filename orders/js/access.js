/**
 * Who may open what, for the menus and the router: known before any page's own code is loaded (pageCode.js), so keep this
 * file small and without imports. The database checks every permission again.
 */

/** Any of these opens Inventory (050) and Workbench (051). What someone can do there is checked page by page. */
export const INV_PERMS = ['inventory.view', 'inventory.use', 'inventory.receive', 'inventory.count', 'inventory.manage'];
export const PM_PERMS = ['projects.view', 'projects.create', 'projects.manage'];

const ANY_ADMIN = ['users.manage', 'settings.edit', 'site.customize', 'seasons.manage', 'workflow.edit', 'site.admin'];

/**
 * Admin pages, each shown only with its permission, grouped by where they apply:
 *   one.solar    — every app: accounts and positions, the team and season, logo, banner, notifications, home screen
 *   Orders      — only the Orders app: the request form, approvals, how requests are shown
 *   Other apps  — Sponsors, Finances and Solar Evals keep their settings inside each app; one page links there
 * Also used by the router. [key, label, permissions, group, hidden]
 * Hidden pages are reached from another page: Request page / Request lists / Excel
 * templates are sections of "Lists, layout & Excel", and History opens from the "History" link on each page.
 */
export const ADMIN_TABS = [
  ['users', 'People', ['users.manage', 'people.subsystems'], 'one.solar'],   // opens the People app
  ['org', 'Divisions & subsystems', ['settings.edit', 'inventory.manage'], 'one.solar'],
  ['roles', 'Roles & permissions', ['users.manage', 'roles.edit'], 'one.solar'],
  ['season', 'Team & season', ['settings.edit', 'seasons.manage'], 'one.solar'],
  ['brand', 'Logo & accent', ['site.customize'], 'one.solar'],
  ['logos', 'Logos and icons', ['site.admin'], 'one.solar'],
  ['text', 'Banner & messages', ['site.customize'], 'one.solar'],
  ['intros', 'Page intros', ['site.customize'], 'one.solar'],
  ['notifications', 'Notifications', ['site.admin'], 'one.solar'],
  ['diagnostics', 'Diagnostics', ['site.admin'], 'one.solar'],
  ['sharepoint', 'SharePoint channels', ['site.admin'], 'one.solar'],
  ['ai', 'AI access', ['site.admin'], 'one.solar'],
  ['home', 'Home screen', ['site.customize'], 'one.solar'],
  ['fields', 'Request form', ['settings.edit'], 'Orders'],
  ['dropdowns', 'Dropdowns & rules', ['settings.edit'], 'Orders'],
  ['workflow', 'Approval rules', ['workflow.edit'], 'Orders'],
  ['display', 'Lists, layout & Excel', ['site.customize'], 'Orders'],
  ['appearance', 'Statuses & colors', ['site.customize'], 'Orders'],
  ['import', 'Import old orders', ['seasons.manage'], 'Orders'],
  ['apps', 'Sponsors, Finances & Evals', ANY_ADMIN, 'Other apps'],
  ['lists', 'Request lists', ['site.customize'], 'Orders', true],
  ['page', 'Request page', ['site.customize'], 'Orders', true],
  ['exports', 'Excel templates', ['site.customize'], 'Orders', true],
  ['history', 'History', ['users.manage', 'settings.edit', 'site.customize', 'workflow.edit', 'site.admin'], 'one.solar', true],
];

/** Not cleared yet, and the account was made after the removal: they signed up again. */
export const rejoinedFlag = (person, removed) =>
  removed.find((r) => r.email && !r.cleared_at && r.email.toLowerCase() === (person.email || '').toLowerCase()
    && new Date(r.removed_at) <= new Date(person.created_at)) || null;
