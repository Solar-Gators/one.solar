/**
 * one.solar: the ONE list of everything people can change, in every app. Admin's front page, its search box, the settings in
 * Ctrl/⌘ + K and the "Where this shows" links all read it. Added or moved a settings page? Change it here
 * (tests/settingsList.test.mjs fails when a settings page is missing or an address doesn't exist).
 *
 * An entry:
 *   id, name   what it's called on the page
 *   line       one line on what it does (shown under the name)
 *   group      where Admin's front page lists it (GROUPS); 'yours' = your own account, for everyone on the team
 *   app        which app it's in
 *   href       its address, from the site's root
 *   spot       the id (or data-spot) of the part of the page it's about: that part is marked when it's opened. tab-x: the page's tab x
 *   need       any of these permissions lets you change it. The database checks too: this list only decides what's shown
 *   and        …and any of these too, when one permission isn't enough
 *   words      what people would type, each a word or a short phrase. Everyday words, not ours
 *   shows      where a change shows up (the page's "Where this shows" line): { name, href, need?, latest? }. latest: open the newest request
 *   spots      parts of the same page worth finding by themselves: { line, spot, words, href?, need? }
 */
import { findIn } from './find-words.js';

export const GROUPS = [
  ['people', 'People'],
  ['season', 'Season & car'],
  ['look', 'Look & messages'],
  ['orders', 'Orders'],
  ['money', 'Finances & sponsors'],
  ['apps', 'Other apps'],
  ['behind', 'Behind the scenes'],
];

const ORG = ['settings.edit', 'inventory.manage'];

export const SETTINGS = [
  // ---- your own (My account): everyone on the team, always offered before the team's ----
  { id: 'my-notifications', name: 'Your own notifications', line: 'Which emails, Teams and push messages you get', group: 'yours', app: 'My account', href: 'account/#/account', spot: 'notify-table',
    words: ['stop emails', 'stop getting emails', 'turn off emails', 'too many emails', 'unsubscribe', 'mute', 'my notifications', 'teams messages', 'alerts', 'reminders', 'email me', 'push notifications', 'get the app', 'my devices'] },
  { id: 'my-profile', name: 'Your name', line: 'The name people see', group: 'yours', app: 'My account', href: 'account/#/account', spot: 'profile-form',
    words: ['change my name', 'profile', 'rename me', 'my account', 'nickname'] },
  { id: 'my-email', name: 'Your email address', line: 'The address you sign in with', group: 'yours', app: 'My account', href: 'account/#/account', spot: 'email',
    words: ['change my email', 'new email', 'personal email', 'graduating', 'sign in address', 'my account'] },
  { id: 'my-password', name: 'Your password', line: 'Change the password you sign in with', group: 'yours', app: 'My account', href: 'account/#/account', spot: 'password-form',
    words: ['change password', 'reset password', 'login', 'sign in', 'security'] },
  { id: 'my-team', name: 'Your division & subsystems', line: 'Which part of the team you are in', group: 'yours', app: 'My account', href: 'account/#/account', spot: 'org-card',
    words: ['join a subsystem', 'change my subsystem', 'my team', 'my division', 'switch teams'] },
  { id: 'my-roles', name: 'Your roles', line: 'Hand a role over to someone, or leave notes for them', group: 'yours', app: 'My account', href: 'account/#/account', spot: 'roles-card',
    words: ['hand over my role', 'step down', 'successor', 'my position', 'notes for the next person'] },
  { id: 'my-hours', name: 'Your hours for the team', line: 'How many hours a week you have, for Workbench', group: 'yours', app: 'My account', href: 'account/#/account', spot: 'hours-form', need: ['projects.view', 'projects.create', 'projects.manage'],
    words: ['availability', 'free time', 'hours a week', 'workload', 'busy'] },
  { id: 'my-ai', name: 'Your AI', line: 'Connect ChatGPT, Claude or Gemini to one.solar', group: 'yours', app: 'My account', href: 'account/#/account/ai',
    words: ['connect ai', 'chatgpt', 'claude', 'gemini', 'assistant', 'mcp', 'connector'] },

  // ---- People ----
  { id: 'people', name: 'People', line: 'Accept, roles, who is in what, former members', group: 'people', app: 'People', href: 'people/#/people', need: ['users.manage', 'people.subsystems'],
    words: ['users', 'accounts', 'members', 'accept', 'new member', 'let someone in', 'waiting to join', 'join', 'guest', 'give a role', 'make someone an admin', 'admin access', 'who has admin', 'remove someone', 'delete an account', 'kick', 'deactivate', 'graduate', 'graduated', 'alumni', 'left the team', 'reactivate', 'email address of a person', 'promote', 'treasurer', 'chief engineer',
      'put someone on', 'join brakes', 'suspension lead', 'subsystem lead', 'team lead', 'who leads', 'make someone a lead', 'put someone in a subsystem', 'move a person', 'teams', 'team members', 'roster', 'assign to a team'],
    spots: [
      { line: 'When "No subsystem yet" shows (under ⋯)', words: ['no subsystem yet', 'without a subsystem', 'needs attention'], need: ['users.manage'] },
      { line: 'People who asked to join', href: 'people/#/people?show=waiting', words: ['waiting to join', 'who wants to join', 'accept a new member'], need: ['users.manage'] },
      { line: 'People who left the team or graduated', href: 'people/#/people?who=former', words: ['former member', 'former members', 'bring someone back', 'reactivate'], need: ['users.manage'] },
      { line: 'Who was given or lost a role, and when', href: 'people/#/people?show=changes', spot: 'role-changes', words: ['role changes', 'who changed a role', 'log of roles'], need: ['users.manage'] },
    ] },
  { id: 'org', name: 'Divisions & subsystems', line: 'Names, order and who leads each one', group: 'people', app: 'Admin', href: 'admin/#/admin/org', need: ORG,
    words: ['rename subsystem', 'rename a division', 'who leads', 'choose a lead', 'subsystem', 'subsystems', 'add a subsystem', 'new subsystem', 'team names', 'teams', 'department', 'archive a subsystem', 'suspension', 'battery', 'aero'] },
  { id: 'roles', name: 'Roles & permissions', line: 'What each role may do, and who can do what', group: 'people', app: 'Admin', href: 'admin/#/admin/roles', need: ['users.manage', 'roles.edit'],
    words: ['permissions', 'roles', 'access', 'rights', 'what can a role do', 'who can', 'allowed', 'new role', 'rename a role', 'positions', 'admin access', 'president', 'let leads', 'cant see a page'],
    spots: [
      { line: 'Who can do this? Type what, or a name', spot: 'who-can', words: ['who can', 'who is allowed', 'what can someone do', 'who has access'] },
      { line: 'Add, rename or delete a role', spot: 'roles', words: ['add a role', 'delete a role', 'create a position'], need: ['roles.edit'] },
      { line: 'Which positions are part of the E-board', spot: 'roles', words: ['e-board', 'eboard', 'board member', 'officers'], need: ['roles.edit'] },
      { line: 'Tick what each role may do', spot: 'permissions', words: ['give access', 'take away access', 'change permissions'], need: ['roles.edit'] },
      { line: "What each role does in its first week", spot: 'roles', words: ['first week', 'onboarding', 'help for new members', 'getting started'], need: ['roles.edit'] },
    ] },

  // ---- Season & car ----
  { id: 'season', name: 'Team & season', line: 'Team name, sign-up emails, this season', group: 'season', app: 'Admin', href: 'admin/#/admin/season', need: ['settings.edit', 'seasons.manage'],
    words: ['season', 'year', 'team name', 'current season'],
    spots: [
      { line: 'The name of the team', spot: 's-team', words: ['rename the team', 'solar gators name'], need: ['settings.edit'] },
      { line: 'The letters request numbers start with', spot: 's-prefix', words: ['request number', 'ticket number', 'prefix', 'numbering', 'order id'], need: ['settings.edit'] },
      { line: 'Which email addresses may sign up', spot: 's-domains', words: ['email', 'domain', 'gmail', 'ufl', 'who can sign up', 'sign up', 'register', 'create account', 'outside email'], need: ['settings.edit'], and: ['site.admin'] },
      { line: 'Whether former members may still sign in', spot: 's-former', words: ['former members sign in', 'graduated sign in', 'old members'], need: ['settings.edit'], and: ['site.admin'] },
      { line: 'Whether people may sign up as an alum', spot: 's-alumni', words: ['alumni', 'alumni sign up', 'join as an alum'], need: ['settings.edit'], and: ['site.admin'] },
      { line: 'When this season started', spot: 'season-card', words: ['season start', 'start date', 'season started'] },
    ] },
  { id: 'new-season', name: 'New season', line: 'The seven steps, once a year', group: 'season', app: 'Admin', href: 'admin/#/admin/new-season', need: ['seasons.manage'],
    words: ['next year', 'start a season', 'season', 'end the season', 'rollover', 'new year', 'handover', 'who is coming back', 'undo new season', 'graduation'],
    spots: [{ line: 'The accounts to hand over', href: 'admin/#/admin/new-season/7', words: ['accounts to hand over', 'supabase account', 'github account', 'team gmail', 'passwords of the team'] }] },
  { id: 'cars', name: 'Car cycles', line: 'Add the next car', group: 'season', app: 'Workbench', href: 'projects/#/projects/all', need: ['projects.create', 'projects.manage'],
    words: ['car', 'cars', 'new car', 'add a car', 'vehicle', 'next car', 'which car'] },

  // ---- Look & messages ----
  { id: 'notifications', name: 'Notifications', line: 'Which emails, Teams messages and push notifications go out', group: 'look', app: 'Admin', href: 'admin/#/admin/notifications', need: ['site.admin'],
    shows: [{ name: 'My account', href: 'account/#/account?spot=notify-table' }, { name: 'Inbox', href: 'inbox/' }],
    words: ['message wording', 'teams message', 'wording of an email', 'email', 'emails', 'mail', 'teams', 'teams messages', 'messages', 'alerts', 'reminders', 'push', 'push notifications'],
    spots: [
      { line: 'Turn push notifications on or off for the team', spot: 'n-push', words: ['push', 'push for everyone'] },
      { line: 'Turn all emails and Teams messages on or off', spot: 'n-enabled', words: ['stop emails', 'stop all emails', 'turn off emails for everyone', 'pause messages', 'silence'] },
      { line: 'How long to wait before "needs your approval"', spot: 'n-delay', words: ['delay', 'wait before sending', 'approval email late'] },
      { line: 'How long Approve and Mark as Ordered can be undone', spot: 'n-undo', words: ['undo', 'seconds', 'take back approval'] },
      { line: 'Which message goes out when, and how it is worded', spot: 'events', words: ['email wording', 'change the text of an email', 'message text', 'approved email', 'template'] },
      { line: 'Messages that were sent, and ones that failed', spot: 'log', words: ['email not sent', 'failed emails', 'did not get an email', 'sent messages', 'resend', 'retry'] },
      { line: 'Send yourself a test message', spot: 'n-test', words: ['test email', 'try a message'] },
    ] },
  { id: 'text', name: 'Banner & messages', line: 'Announcement, sign-in page, Help page', group: 'look', app: 'Admin', href: 'admin/#/admin/text', need: ['site.customize'],
    words: ['banner', 'announcement', 'message to everyone'],
    spots: [
      { line: 'The announcement at the top of every page', spot: 'ann-text', words: ['banner', 'announcement', 'notice', 'news', 'tell everyone', 'message at the top', 'yellow bar'] },
      { line: 'The picture on the sign-in page', spot: 'signin-choose', words: ['login picture', 'sign in picture', 'photo of the car', 'login page image', 'alumni page picture', 'front picture'] },
      { line: 'The title, text and links on the sign-in page', spot: 'signin-title', words: ['login page text', 'sign in page', 'login page', 'words under the picture', 'links at the bottom'] },
      { line: 'The message on the sign-in page', spot: 'signin-msg', words: ['welcome message', 'sign in message'] },
      { line: "Your team's own words on the Help page", spot: 'help-text', words: ['help page', 'instructions', 'guide', 'faq'] },
      { line: "A line under a page's title", spot: 'intros', words: ['page intro', 'subtitle', 'description', 'text under the title', 'page text', 'explanation'] },
    ] },
  { id: 'home', name: 'Home screen', line: 'Cards, links and their order', group: 'look', app: 'Admin', href: 'admin/#/admin/home', need: ['site.customize'],
    words: ['front page', 'add a link', 'add an app', 'cards', 'start page', 'sidebar', 'menu', 'hide an app', 'app order', 'drive folder', 'landing page', 'dashboard'] },
  { id: 'brand', name: 'Logo & accent', line: 'Logo and main color', group: 'look', app: 'Admin', href: 'admin/#/admin/brand', need: ['site.customize'],
    words: ['logo', 'picture', 'image', 'color', 'colour', 'accent', 'theme', 'brand', 'orange'],
    spots: [
      { line: 'The picture at the top left of every page', spot: 'logo-file', words: ['logo', 'change the logo', 'upload a logo'] },
      { line: 'The main color of buttons and links', spot: 'accent', words: ['button color', 'accent color', 'main color', 'orange'] },
    ] },
  { id: 'logos', name: 'Logos and icons', line: 'Pictures of vendors, sponsors and funding', group: 'look', app: 'Admin', href: 'admin/#/admin/logos', need: ['site.admin'],
    words: ['vendor logo', 'sponsor logo', 'company logo', 'shop picture', 'vendor icon', 'funding icon', 'piggy bank', 'add a logo', 'change a logo', 'spelling of a vendor'] },

  // ---- Orders ----
  { id: 'fields', name: 'Request form', line: 'The questions people fill in', group: 'orders', app: 'Orders', href: 'orders/#/settings/fields', need: ['settings.edit'],
    shows: [{ name: 'New request', href: 'orders/#/new' }, { name: 'Request page', href: 'orders/#/requests', latest: 'request' }, { name: 'Excel export', href: 'orders/#/export' }],
    words: ['make optional', 'justification', 'needed by', 'field', 'fields', 'form', 'order form', 'question', 'required', 'optional', 'mandatory', 'add a question', 'hide a question', 'reorder the form', 'help text', 'when must a field be filled in', 'purchase form'] },
  { id: 'dropdowns', name: 'Dropdowns & rules', line: 'Choices in each list, one vendor, shipping', group: 'orders', app: 'Orders', href: 'orders/#/settings/dropdowns', need: ['settings.edit'],
    shows: [{ name: 'New request', href: 'orders/#/new' }, { name: 'Request page', href: 'orders/#/requests', latest: 'request' }, { name: 'Excel export', href: 'orders/#/export' }],
    words: ['dropdown', 'choices', 'options', 'list of vendors', 'menu choices'],
    spots: [
      { line: 'The choices in each list', spot: 'dd-lists', words: ['choices', 'options', 'add an option', 'cost center', 'priority names', 'category list'] },
      { line: 'The priority a new request starts with', spot: 's-default-priority', words: ['default priority', 'urgent', 'normal priority'] },
      { line: 'One vendor on each request', spot: 's-one-vendor', words: ['vendor', 'one vendor', 'supplier', 'shop', 'several vendors', 'store'] },
      { line: 'Shipping cost on the request', spot: 's-shipping', words: ['shipping', 'delivery cost', 'postage'] },
      { line: 'Ask for the order number', spot: 's-order-number', words: ['order number', 'confirmation number', 'receipt number'] },
      { line: 'When an order is late, and when a date turns amber', spot: 'order-warnings', words: ['late delivery', 'needed soon', 'when is an order late', 'warning', 'amber', 'yellow date'] },
    ] },
  { id: 'workflow', name: 'Approval rules', line: 'Who approves what, over how much', group: 'orders', app: 'Orders', href: 'orders/#/settings/workflow', need: ['workflow.edit'],
    words: ['orders above', 'over 1000', 'two people approve', 'both have to approve', 'approve', 'who approves', 'approval', 'approver', 'sign off', 'limit', 'amount', 'over 500', 'needs approval', 'auto approve', 'skip approval', 'spending limit', 'second approval'] },
  { id: 'display', name: 'Lists, layout & Excel', line: 'Columns, request page, exports', group: 'orders', app: 'Orders', href: 'orders/#/settings/display', need: ['site.customize'],
    words: ['columns', 'layout', 'table', 'list columns'],
    spots: [
      { line: 'The columns and filters of the request lists', href: 'orders/#/settings/display/lists', spot: 'lists', words: ['columns', 'sort', 'filters', 'request list', 'add a column'] },
      { line: 'What the page of one request shows', href: 'orders/#/settings/display/page', spot: 'layout-body', words: ['request page', 'details box', 'items table', 'copy buttons'] },
      { line: 'What an Excel download contains', href: 'orders/#/settings/display/exports', spot: 'exports-body', words: ['excel', 'export', 'spreadsheet', 'download', 'xlsx', 'csv', 'template', 'google sheets'] },
    ] },
  { id: 'appearance', name: 'Statuses & colors', line: 'Names and colors of each status', group: 'orders', app: 'Orders', href: 'orders/#/settings/appearance', need: ['site.customize'],
    words: ['status', 'statuses', 'color', 'colour', 'colors', 'stage', 'label', 'rename a status', 'priority color', 'ordered', 'received', 'tag color'] },
  { id: 'import', name: 'Import old orders', line: 'Bring in a past season', group: 'orders', app: 'Orders', href: 'orders/#/settings/import', need: ['seasons.manage'],
    words: ['import', 'old orders', 'past season', 'spreadsheet of orders', 'upload excel', 'last year', 'history of orders'] },

  // ---- Finances & sponsors ----
  { id: 'budget', name: 'Budget', line: 'Budget lines and their amounts', group: 'money', app: 'Finances', href: 'finances/#/finances/edit-budgets', need: ['finances.edit'], and: ['request.order', 'workflow.edit'],
    words: ['budget', 'budget lines', 'money', 'amount for a subsystem', 'budget category', 'how much can we spend', 'limit', 'funds', 'move money'],
    spots: [{ line: 'When a budget is nearly used up, and a reason for going over', spot: 'budget-settings', words: ['budget warning', 'nearly used up', '80 percent', 'over budget', 'written reason'] }] },
  { id: 'trips', name: 'Competitions', line: 'What people buy themselves there, and who is owed what', group: 'money', app: 'Finances', href: 'finances/#/finances/trips', need: ['finances.edit'],
    words: ['competition', 'trip', 'receipts', 'i bought something', 'team card', 'approval on a trip', 'paid back', 'reimbursement'] },
  { id: 'steps', name: 'Purchasing steps', line: "The department's steps, from sent to paid", group: 'money', app: 'Finances', href: 'finances/#/finances/purchases', spot: 'edit-steps', need: ['finances.edit'],
    words: ['purchase steps', 'department steps', 'paid', 'submitted', 'stage', 'treasurer steps', 'status of a purchase', 'reimbursement'] },
  { id: 'sponsor-stages', name: 'Sponsor board settings', line: 'Stages, sponsor types, where money goes', group: 'money', app: 'Sponsors', href: 'sponsors/#/sponsors', spot: 'board-settings', need: ['sponsors.edit'],
    shows: [{ name: 'Sponsor board', href: 'sponsors/#/sponsors' }, { name: 'Funding in Finances', href: 'finances/#/finances/funding', need: ['finances.view', 'finances.edit'] }],
    words: ['sponsor stages', 'stage', 'stages', 'sponsor', 'sponsors', 'sponsor types', 'donor', 'donation', 'sponsor columns', 'board columns', 'funding line'] },
  { id: 'sponsor-tags', name: 'Sponsor tags', line: 'Rename tags or join two into one', group: 'money', app: 'Sponsors', href: 'sponsors/#/sponsors', spot: 'sp-tags', need: ['sponsors.edit'],
    words: ['tags', 'tag', 'merge tags', 'duplicate tags', 'in-kind', 'label'] },

  // ---- Other apps ----
  { id: 'eval-types', name: 'Eval types', line: 'Who evaluates whom, and when', group: 'apps', app: 'Solar Evals', href: 'evals/#/setup', need: ['evals.types'],
    words: ['evaluation', 'evals', 'eval settings', 'review', 'self eval', 'peer review', 'who sees an eval', 'feedback', 'eval groups', 'performance review'],
    spots: [{ line: 'The emails each kind of eval sends', spot: 'setup-emails', words: ['eval emails', 'email', 'emails', 'stop emails', 'eval reminders'] }] },
  { id: 'eval-forms', name: 'Eval forms', line: 'The questions and scores', group: 'apps', app: 'Solar Evals', href: 'evals/#/rubrics', need: ['evals.templates'],
    words: ['eval form', 'form', 'rubric', 'scores', 'rating', 'evaluation questions', 'grading'] },
  { id: 'events', name: 'Event categories', line: 'Town hall, workday, outreach…', group: 'apps', app: 'Events', href: 'events/#/events/setup', spot: 'ev-categories', need: ['events.create'],
    shows: [{ name: 'New event', href: 'events/#/events/new' }, { name: 'All events', href: 'events/#/events/all' }, { name: 'Attendance stats', href: 'events/#/events/stats', need: ['events.attendance'] }],
    words: ['event categories', 'event types', 'kinds of events', 'meeting types', 'event color', 'calendar colors'] },
  { id: 'event-questions', name: 'Sign-in questions & lists', line: 'What to ask at check-in, and lists of people for shifts', group: 'apps', app: 'Events', href: 'events/#/events/setup', spot: 'ev-questions', need: ['events.create'],
    words: ['check in questions', 'attendance form', 'sign in questions', 'sign up questions', 'trained machinists', 'drivers list', 'shift lists', 'form'] },
  { id: 'locations', name: 'Shop locations', line: 'Rooms, cabinets, shelves, bins', group: 'apps', app: 'Inventory', href: 'inventory/#/inventory/setup/locations', need: ['inventory.manage'],
    words: ['shelf names', 'shelves', 'rename a shelf', 'location', 'locations', 'shelf', 'cabinet', 'bin', 'drawer', 'room', 'where parts are kept', 'storage', 'toolbox'] },
  { id: 'counting', name: 'Counting parts', line: 'How often to count, and who checks', group: 'apps', app: 'Inventory', href: 'inventory/#/inventory/setup/settings', need: ['inventory.manage'],
    words: ['count', 'counts', 'counting', 'how often to count', 'stock take', 'inventory settings', 'recount', 'expiry', 'expired parts', 'lots'],
    spots: [{ line: 'When a part says "Low soon"', spot: 'stock-warnings', words: ['low soon', 'running low', 'stock warning', 'low stock'] }] },
  { id: 'part-categories', name: 'Part categories', line: 'Fasteners, wire, bearings…', group: 'apps', app: 'Inventory', href: 'inventory/#/inventory/setup/categories', need: ['inventory.manage'],
    words: ['part types', 'kinds of parts', 'categories', 'inventory categories', 'sort parts'] },
  { id: 'inv-import', name: 'Import parts', line: 'Bring in parts from a spreadsheet', group: 'apps', app: 'Inventory', href: 'inventory/#/inventory/setup/import', need: ['inventory.manage'],
    words: ['upload part list', 'part list', 'parts list', 'import inventory', 'upload parts', 'spreadsheet of parts', 'excel', 'bulk add'] },
  { id: 'eval-questions', name: 'Questionnaires', line: 'The questions of a self-eval, and the standard ones', group: 'apps', app: 'Solar Evals', href: 'evals/#/questions', need: ['evals.templates', 'evals.write'],
    words: ['self eval questions', 'questionnaire', 'survey', 'questions before an eval', 'default questions', 'standard questions'] },
  { id: 'eval-assign', name: 'Who evaluates whom', line: 'By position, or for one person', group: 'apps', app: 'Solar Evals', href: 'evals/#/assign', need: ['evals.assign'],
    words: ['assign evaluators', 'evaluator', 'eval chart', 'who does my eval', 'change evaluator'] },
  { id: 'kinds', name: 'Kinds of work', line: 'Task, test, design review… and their fields', group: 'apps', app: 'Workbench', href: 'projects/#/projects/kinds', need: ['projects.kinds', 'projects.manage'],
    words: ['work item types', 'task types', 'kinds of tasks', 'issue types', 'custom fields', 'item fields'] },
  { id: 'templates', name: 'Workbench templates', line: 'What a new Space starts with', group: 'apps', app: 'Workbench', href: 'projects/#/projects/templates', need: ['projects.create', 'projects.manage'],
    words: ['template', 'project template', 'space template', 'workflow template', 'starting columns', 'board columns'] },
  { id: 'spaces', name: 'Spaces', line: 'A new Space, or the settings of one', group: 'apps', app: 'Workbench', href: 'projects/#/projects/all', need: ['projects.create', 'projects.manage'],
    words: ['new space', 'project settings', 'add a project', 'space settings', 'who is in a space', 'workbench'],
    spots: [{ line: 'When a Space says "Update missing" (under ⋯)', words: ['update missing', 'space update', 'how often to post an update'], need: ['projects.manage'] }] },
  { id: 'sgaa', name: 'Alumni pages', line: 'What the team needs, updates, events, contacts', group: 'apps', app: 'Alumni', href: 'sgaa/#/manage', need: ['sgaa.edit'],
    words: ['alumni', 'alumni page', 'sgaa', 'alumni needs', 'alumni news', 'alumni contacts'] },
  { id: 'sgaa-alumni', name: 'Approve alumni', line: 'People who signed up as an alum', group: 'apps', app: 'Alumni', href: 'sgaa/#/manage/alumni', need: ['sgaa.alumni'],
    words: ['alumni', 'accept an alum', 'alumni waiting', 'graduates'] },
  { id: 'gatorwire', name: 'Who can edit the wiring', line: 'The divisions that may change GatorWire', group: 'apps', app: 'GatorWire', href: 'gatorwire/#access', need: ['site.admin'],
    words: ['gatorwire', 'wiring', 'who can edit', 'wire diagram', 'harness', 'electrical'] },

  // ---- Behind the scenes ----
  { id: 'diagnostics', name: 'Diagnostics', line: 'Errors and problem reports', group: 'behind', app: 'Admin', href: 'admin/#/admin/diagnostics', need: ['site.admin'],
    words: ['errors', 'bug', 'bugs', 'something is broken', 'problem reports', 'crash', 'not working', 'health'] },
  { id: 'sharepoint', name: 'SharePoint channels', line: 'Which Teams channel feeds which Space', group: 'behind', app: 'Admin', href: 'admin/#/admin/sharepoint', need: ['site.admin'],
    words: ['sharepoint', 'files', 'onedrive', 'channel', 'teams files', 'file sync', 'folders', 'documents'] },
  { id: 'ai', name: 'AI access', line: 'Who may connect their own AI, and what it may do', group: 'behind', app: 'Admin', href: 'admin/#/admin/ai', need: ['site.admin'],
    words: ['ai', 'chatgpt', 'claude', 'gemini', 'turn off ai', 'artificial intelligence', 'bots', 'mcp'],
    spots: [
      { line: 'Turn connecting an AI on or off', spot: 'ai-on', words: ['turn on ai', 'allow ai', 'block ai'] },
      { line: 'The most any AI may do', spot: 'ai-limit', words: ['ai limits', 'read only ai'] },
      { line: 'Which apps an AI may use', spot: 'ai-apps', words: ['ai apps', 'hide finances from ai'] },
      { line: 'Who has connected an AI', spot: 'ai-who', words: ['who uses ai', 'connected ais', 'disconnect ai'] },
      { line: 'How to connect each AI', spot: 'ai-steps', words: ['ai steps', 'connect chatgpt', 'connect claude', 'add an ai', 'ai instructions'] },
    ] },
  { id: 'history', name: 'History', line: 'Earlier versions of every setting', group: 'behind', app: 'Admin', href: 'admin/#/admin/history', need: ['users.manage', 'settings.edit', 'site.customize', 'workflow.edit', 'site.admin'],
    words: ['undo', 'go back', 'restore', 'earlier version', 'who changed', 'revert', 'log', 'previous settings', 'audit'] },
];

/** Where a change to this setting shows up, as links this person can open. */
export const whereShown = (id, { can }) => (SETTINGS.find((s) => s.id === id)?.shows || []).filter((x) => !x.need || x.need.some((p) => can(p)));

export const settingById = (id) => SETTINGS.find((s) => s.id === id);

/** May this person change it? `can` is the app's own permission check; `member`: on the team (not a Guest or former member). */
export const maySee = (s, { can, member = true }) => Boolean(member) && [s.need, s.and].every((list) => !list || list.some((p) => can(p)));

/** The address that opens a setting at its spot. */
export const settingHref = (s) => {
  if (!s.spot) return s.href;
  return `${s.href}${s.href.split('#')[1]?.includes('?') ? '&' : '?'}spot=${encodeURIComponent(s.spot)}`;
};

/** The settings this person may change, each part of a page that can be found by itself as its own entry. */
export function mySettings(who) {
  return SETTINGS.filter((s) => maySee(s, who)).flatMap((s) => [s, ...(s.spots || []).filter((p) => maySee(p, who))
    .map((p) => ({ ...s, spots: undefined, ...p, need: p.need || s.need, and: p.and || s.and, part: true }))]);
}

/**
 * Settings that fit the words typed, best first: your own before the team's, and each page once (at the part of it that fits
 * best). every: only what fits every word typed. Each: { id, name, line, app, group, href } with the full address, spot included.
 */
export function findSettings(q, who, max = 8, { every = false } = {}) {
  const hits = findIn(mySettings(who), q, (s) => ({ name: s.name, words: s.words, line: s.line, also: `${s.app} settings` }), { every });
  const top = hits[0]?.score || 0;
  const once = new Set();
  const list = hits.filter(({ item }) => !once.has(item.id) && once.add(item.id));
  // Your own first, but only when it fits about as well as the best one: "email" is yours, "budget" isn't.
  const mine = list.filter(({ item, score }) => item.group === 'yours' && score >= top * 0.6).slice(0, 2);
  const mineIds = new Set(mine.map((h) => h.item.id));
  const team = list.filter(({ item }) => item.group !== 'yours');
  const rest = list.filter(({ item }) => item.group === 'yours' && !mineIds.has(item.id));
  return [...mine, ...team, ...rest].slice(0, max).map(({ item }) => ({ ...item, href: settingHref(item) }));
}

/** Seven groups for Admin's front page: [{ key, name, items }], only what this person may change, without their own account. */
export const settingGroups = (who) => GROUPS.map(([key, name]) => ({ key, name, items: SETTINGS.filter((s) => s.group === key && maySee(s, who)) }))
  .filter((g) => g.items.length);
