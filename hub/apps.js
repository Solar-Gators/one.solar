/**
 * The apps on the one.solar home screen. Add, remove or reorder cards here.
 *
 *   id        short name, used for the icon colour
 *   name      card title
 *   blurb     one line on what it's for
 *   href      where it opens: a folder of this site (orders/#/new, evals/), or a full URL
 *   icon      an emoji or a short symbol
 *   access    'public'  anyone, signed in or not
 *             'signedIn' anyone with an Order Form account
 *             ['perm', …] only people whose role has one of these Order Form permissions
 *             'nobody'  hidden for everyone, Admins too (an app that's on hold)
 *   links     optional shortcuts under the card: [{ label, href, access }]
 *   note      optional small print (e.g. "Not live yet")
 *   section   which heading it's under on the home screen (an id from SECTIONS below)
 *
 * Admins can also change all of this on the home screen itself (✎ Edit home screen): rename a
 * card, move it, put it in another section, choose who sees it, or add links to other sites.
 * Those choices are saved in the database and win over what's written here.
 *
 * Hiding a card is only for tidiness. Each app's own database rules still decide
 * who can see what; anyone can type an app's address.
 */
/** The headings on the home screen, in order. Admins can rename, reorder and add more. */
export const SECTIONS = [
  { id: 'apps', name: 'Team apps' },
  { id: 'tools', name: 'Engineering tools' },
  { id: 'links', name: 'Links' },
];

export const APPS = [
  {
    id: 'orders',
    section: 'apps',
    name: 'Orders',
    blurb: 'Request parts and follow them through approval, ordering and delivery.',
    href: 'orders/#/home',
    icon: '📦',
    access: 'signedIn',
    links: [
      { label: 'New request', href: 'orders/#/new' },
      { label: 'My requests', href: 'orders/#/requests?owner=mine' },
      { label: 'Queue', href: 'orders/#/queue', access: ['request.review', 'request.order'] },
    ],
  },
  {
    id: 'inventory',
    section: 'apps',
    name: 'Inventory',
    blurb: 'What we have in the shop. Used one up? Tap −. Something arrived? One tap adds it.',
    href: 'inventory/',
    icon: '🧰',
    access: ['inventory.view', 'inventory.use', 'inventory.receive', 'inventory.count', 'inventory.manage'],
    links: [
      { label: 'Scan a label', href: 'inventory/#/inventory/scan' },
    ],
  },
  {
    id: 'sponsors',
    section: 'apps',
    name: 'Sponsors',
    blurb: 'Sponsorships and donations from first contact to thank-you, for every car.',
    href: 'sponsors/',
    icon: '🤝',
    access: ['sponsors.view', 'sponsors.edit'],
  },
  {
    id: 'finances',
    section: 'apps',
    name: 'Finances',
    blurb: 'Budgets, purchases and funding: what we have and what we spent.',
    href: 'finances/',
    icon: '💵',
    access: ['finances.view', 'finances.edit'],
  },
  {
    id: 'projects',
    section: 'apps',
    name: 'Workbench',
    blurb: 'Plan and track the work: your tasks, boards, timelines with dependencies, milestones and documents, in a Space for each subsystem.',
    href: 'projects/',
    icon: '📋',
    access: ['projects.view', 'projects.create', 'projects.manage'],
    links: [
      { label: 'My work', href: 'projects/#/projects' },
      { label: 'Dashboards', href: 'projects/#/projects/dashboards' },
    ],
  },
  {
    id: 'vault',
    section: 'apps',
    name: 'PLM Vault',
    blurb: "Each subsystem's projects: CAD, boards, parts lists and drawings, in folders its leads set up.",
    href: 'vault/',
    icon: '🗄️',
    access: 'nobody',   // on hold since 2026-12-27: no card, no menu entry. Its address still works for Admins (vaultx_in in 129)
  },
  {
    id: 'events',
    section: 'apps',
    name: 'Events',
    blurb: 'Town halls, testing days and other team events: RSVP, check in with a QR code, and see who came.',
    href: 'events/',
    icon: '📅',
    access: 'signedIn',
    links: [
      { label: 'My schedule', href: 'events/#/events' },
      { label: 'Attendance stats', href: 'events/#/events/stats', access: ['events.attendance'] },
    ],
  },
  {
    id: 'evals',
    section: 'apps',
    name: 'Solar Evals',
    blurb: 'Semester member reviews: CE rubrics and evaluations, filled out online.',
    href: 'evals/',
    icon: '📝',
    access: 'signedIn',
  },
  {
    id: 'gatorwire',
    section: 'tools',
    name: 'Wiring (GatorWire)',   // its own page is called GatorWire
    blurb: 'The wiring of the car: every wire, connector and splice, on the drawing. The team works on it together.',
    href: 'gatorwire/',
    icon: '🔌',
    access: 'public',
  },
  {
    id: 'scope',
    section: 'tools',
    name: 'CE Scope Map',
    blurb: 'Who owns what: Chief Engineer responsibilities and where their scopes overlap.',
    href: 'scope-map/',
    icon: '🗺️',
    access: 'public',
  },
  {
    id: 'admin',
    section: 'apps',
    name: 'Admin',
    blurb: 'Settings for all of one.solar (people, roles, the season, logo, notifications) and for each app.',
    href: 'admin/',
    icon: '⚙️',
    access: ['users.manage', 'settings.edit', 'site.customize', 'seasons.manage', 'workflow.edit', 'site.admin'],
    links: [
      { label: 'People', href: 'people/#/people', access: ['users.manage'] },
      { label: 'Roles & permissions', href: 'admin/#/admin/roles', access: ['users.manage'] },
      { label: 'Notifications', href: 'admin/#/admin/notifications', access: ['site.admin'] },
    ],
  },
  {
    id: 'website',
    section: 'links',
    name: 'Solar Gators website',
    blurb: 'Our official site: the team, the cars, our sponsors and how to join.',
    href: 'https://ufsolargators.org/',
    icon: '🌐',
    access: 'public',
  },
  {
    id: 'sgaa',
    section: 'apps',
    name: 'Alumni',
    blurb: 'For Solar Gators alumni: what the team needs, how to help, updates and events.',
    href: 'sgaa/',
    icon: '🎓',
    access: 'public',
  },
];
