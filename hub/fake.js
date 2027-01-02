/**
 * A made-up Supabase client for trying the home screen on localhost (?fake).
 *   ?fake              a Member
 *   ?fake=ce           Chief Engineer (accepts new people, 043)
 *   ?fake=admin        Admin (Admin → Home screen; saved in this browser)
 *   ?fake=treasurer    Treasurer (Finances, Queue)
 *   ?fake=coordinator  Business Coordinator (Sponsors, Finances)
 *   ?fake=guest        a Guest: signed up, not accepted into the team yet (040)
 *   ?fake=alumni       a former member (deactivated, 044)
 *   ?fake=alum         an alum (a former member who graduated, 052: their place is SGAA)
 *   ?fake=out          signed out
 * Only loaded on localhost; it never talks to the real database.
 */
const PERMS = {
  guest: [],
  alumni: [],
  member: ['inventory.view', 'inventory.use'],
  admin: ['users.manage', 'workflow.edit', 'site.admin', 'site.customize', 'settings.edit', 'request.review', 'request.order', 'finances.view', 'sponsors.view', 'people.accept', 'inventory.view', 'inventory.use', 'inventory.receive', 'inventory.count', 'inventory.manage'],
  ce: ['request.review', 'sponsors.view', 'evals.write', 'evals.view', 'people.accept', 'inventory.view', 'inventory.use', 'inventory.receive', 'inventory.count'],
  treasurer: ['request.order', 'finances.view', 'finances.edit', 'sponsors.view', 'inventory.view', 'inventory.use', 'inventory.receive'],
  coordinator: ['sponsors.view', 'sponsors.edit', 'finances.view', 'inventory.view', 'inventory.use'],
};
// "Today" (078): what my_today would return for each fake role.
function todayFor(role) {
  const at = (days, h) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, 0, 0, 0); return d.toISOString(); };
  const lead = ['admin', 'treasurer', 'officer', 'lead'].includes(role);
  return {
    season: '2026-2027',
    coming: [
      { kind: 'event', title: 'General body meeting', starts_at: at(1, 18), ends_at: at(1, 19), location: 'NEB 100', role: '', going: null, asks: true, others: ['Sam Example', 'Sue Example', 'Cass Example', 'Tess Example'], href: 'events/#/events/e/fake-1' },
      { kind: 'shift', title: 'Shop day', starts_at: at(3, 10), ends_at: at(3, 14), location: 'Shop', role: 'Fabrication', going: 'yes', href: 'events/#/events/s/1' },
      { kind: 'event', title: 'Sponsor dinner', starts_at: at(6, 19), ends_at: at(6, 21), location: '', role: '', going: 'yes', asks: true, others: ['Sam Example', 'Sue Example'], href: 'events/#/events/e/2' },
    ],
    requests: [
      { number: 'SG27-104', title: 'Battery spot welder tips', status: 'Submitted', updated_at: at(-1, 12) },
      { number: 'SG27-097', title: 'M5 socket head screws', status: 'Ordered', updated_at: at(-3, 12) },
    ],
    counts: lead ? { open_requests: 14, to_approve: 3, to_order: 2, my_work: 6, my_overdue: 1 } : { my_work: 4, my_overdue: 0 },
  };
}

// "Waiting on you" (067): what my_inbox would return for each fake role.
function inboxFor(role) {
  const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const row = (app, kind, title, note, href, extra = {}) => ({ app, kind, title, note, href, count: null, due: null, urgent: false, ...extra });
  const mine = [
    row('orders', 'request', 'Battery spot welder tips', 'SG27-104 · sent back: make the changes and resubmit', 'orders/#/requests/SG27-104', { urgent: true }),
    row('projects', 'item', 'BAT-12 · Pack thermal test plan', 'Workbench · overdue since Nov 20', 'projects/#/projects/item/BAT-12', { urgent: true, due: day(-5) }),
    row('evals', 'eval', 'Finish your self-evaluation', 'Solar Evals · Fall 2026 · draft', 'evals/#/evals/fake-1'),
    row('events', 'rsvp', 'Are you coming? General body meeting', 'Events · Tue Dec 1, 6:30 PM', 'events/#/events/e/fake-1', { due: day(1) }),
    row('orders', 'request', 'Spare fuses', 'SG27-109 · draft: not submitted yet', 'orders/#/requests/SG27-109'),
  ];
  const queues = {
    admin: [row('orders', 'queue', '3 requests to approve', 'Orders › Queue › To approve', 'orders/#/approvals', { count: 3 }),
      row('sponsors', 'follow_up', 'Follow up with Acme Volts', 'Sponsors · follow-up was due Nov 21', 'sponsors/#/sponsors/fake-1', { urgent: true, due: day(-2) })],
    ce: [row('orders', 'queue', '3 requests to approve', 'Orders › Queue › To approve', 'orders/#/approvals', { count: 3 })],
    treasurer: [row('orders', 'queue', '2 approved requests to order', 'Orders › Queue › To order', 'orders/#/treasurer', { count: 2 })],
    coordinator: [row('sponsors', 'follow_up', 'Follow up with Acme Volts', 'Sponsors · follow-up was due Nov 21', 'sponsors/#/sponsors/fake-1', { urgent: true, due: day(-2) })],
  };
  const all = [...mine, ...(queues[role] || [])];
  const joining = PERMS[role]?.includes('people.accept') ? waiting.filter((w) => w.email_confirmed).length : 0;   // 102
  if (joining) all.push(row('people', 'join', `${joining} ${joining === 1 ? 'person wants' : 'people want'} to join the team`, 'Today › Waiting to join the team', 'index.html#waiting', { count: joining, first: true }));
  return role === 'member' ? [] : all.sort((a, b) => !!b.first - !!a.first || b.urgent - a.urgent);
}

// People waiting to be accepted (040), for those who can accept them (Admin, CE, E-board since 043).
let waiting = [
  { id: 'fake-guest-1', full_name: 'Sam Newcomer', email: 'sam.newcomer@ufl.edu', created_at: new Date(Date.now() - 864e5).toISOString(), email_confirmed: true },
  { id: 'fake-guest-2', full_name: '', email: 'j.doe@ufl.edu', created_at: new Date(Date.now() - 3 * 864e5).toISOString(), email_confirmed: false },
];

// "You're in" (118): a new person who hasn't picked a subsystem yet.
let firstWeek = {
  ask: true, places: [], chiefs: ['Blake Barros', 'Camila Castellano'],
  subsystems: [['1', 'Battery', 'Electrical'], ['2', 'Telemetry', 'Electrical'], ['3', 'Chassis', 'Mechanical']].map(([id, name, division]) => ({ id, name, division })),
  next: { title: 'General body meeting', starts_at: new Date(Date.now() + 864e5).toISOString(), location: 'NEB 100', href: 'events/#/events/e/1', going: null },
};

export function createFakeClient(kind) {
  let role = kind && PERMS[kind] ? kind : kind === 'alum' ? 'alumni' : 'member';
  let signedIn = kind !== 'out';
  const user = { id: 'fake-user', email: 'riley@ufl.edu' };
  const KEY = 'fake-onesolar-settings';
  const stored = () => {
    try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; }
  };
  // Logo, accent and banner: set localStorage "fake-onesolar-appearance" to try them, e.g.
  // {"announcement":{"text":"No orders during finals week","tone":"warning"}}
  const storedLook = () => {
    try { return JSON.parse(localStorage.getItem('fake-onesolar-appearance')); } catch { return null; }
  };
  const rows = {
    requests: (mine) => mine ? [
      { request_number: 'SG27-104', title: 'Battery spot welder tips', status: 'Changes Requested', created_by: user.id, needed_by: day(3), requester: 'Riley Tester',
        request_items: [{ item_name: 'Welder tips', vendor: 'Mouser', quantity: 2 }], approvals: [{ approver: 'Zara Zielinski', decision: 'request_changes', comment: 'These are for the old welder.', created_at: new Date().toISOString() }] },
      { request_number: 'SG27-097', title: 'M5 socket head screws', status: 'Ordered', created_by: user.id, needed_by: day(4), request_items: [{ item_name: 'Screws', vendor: 'McMaster-Carr', quantity: 1 }], approvals: [] },
      { request_number: 'SG27-109', title: 'Spare fuses', status: 'Draft', created_by: user.id, needed_by: null, request_items: [], approvals: [] },
    ] : [['Submitted', 3], ['Approved', 2], ['Ordered', 7]].flatMap(([status, n]) => Array(n).fill({ status })),   // this season's; my_today's 14 has two older ones
    profiles: () => [{ full_name: 'Riley Tester', email: user.email, created_at: new Date(Date.now() - 2 * 864e5).toISOString() }],
    profile_roles: () => [{ role }],
    sgaa_alumni: () => (kind === 'alum' ? [{ status: 'alum' }] : []),
    role_permissions: () => PERMS[role].map((permission) => ({ role, permission })),
    org_divisions: () => [{ id: 'd1', name: 'Electrical' }, { id: 'd2', name: 'Mechanical' }],
    org_subsystems: () => firstWeek.subsystems.map((s) => ({ id: s.id, name: s.name, division_id: s.division === 'Electrical' ? 'd1' : 'd2' })),
    person_org: () => [],
    roles: () => [
      { key: 'guest', label: 'Guest' }, { key: 'member', label: 'Member' }, { key: 'ce', label: 'Chief Engineer' }, { key: 'treasurer', label: 'Treasurer' },
      { key: 'coordinator', label: 'Business Coordinator' }, { key: 'admin', label: 'Admin' },
    ],
    app_settings: () => [
      ...(stored() ? [{ key: 'onesolar', value: stored() }] : []),
      ...(storedLook() ? [{ key: 'appearance', value: storedLook() }] : []),
    ],
  };
  const day = (n) => new Date(Date.now() + n * 864e5).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const query = (table) => {
    // Settings can be read signed out, like the real database.
    const where = [];
    // Only app_settings is filtered (by key); the other tables already return just this person's rows.
    const result = () => {
      let data = signedIn || table === 'app_settings' ? (rows[table] || (() => []))(where.some(([c]) => c === 'created_by')) : [];
      if (table === 'app_settings') data = data.filter((r) => where.every(([c, v]) => r[c] === v));
      return { data, error: null };
    };
    const q = {
      select: () => q,
      eq: (c, v) => (where.push([c, v]), q),
      in: () => q,
      neq: () => q,
      order: () => q,
      is: () => q,
      limit: () => q,
      maybeSingle: async () => ({ data: result().data[0] || null, error: null }),
      then: (ok, bad) => Promise.resolve(result()).then(ok, bad),
    };
    return q;
  };
  return {
    from: query,
    rpc: async (fn, { p_key, p_value, p_user, p_items } = {}) => {
      if (fn === 'my_today') return { data: signedIn && !['guest', 'alumni', 'alum'].includes(role) ? todayFor(role) : null, error: null };
      if (fn === 'my_first_week') return { data: signedIn && !['guest', 'alumni', 'alum'].includes(role) ? firstWeek : null, error: null };   // 118
      if (fn === 'set_person_org' && p_user !== user.id) return { data: null, error: null };
      if (fn === 'set_person_org') {
        const name = firstWeek.subsystems.find((s) => s.id === p_items?.[0]?.subsystem_id)?.name;
        firstWeek = { ...firstWeek, ask: false, places: [{ name, leads: ['Zara Zielinski'], space: { key: 'BATT', name, unowned: 23 } }] };
        return { data: null, error: null };
      }
      if (fn === 'season_welcome') return { data: signedIn && new URLSearchParams(location.search).has('newseason') ? { season: '2026-2027', places: [{ name: 'Battery', leads: ['Zara Zielinski'] }], open: 3 } : null, error: null };   // 107
      if (fn === 'my_inbox') return { data: signedIn && !['guest', 'alumni', 'alum'].includes(role) ? inboxFor(role) : [], error: null };
      if (['waiting_guests', 'waiting_people', 'waiting_removed_before', 'accept_member', 'decline_guest'].includes(fn)) {
        if (!PERMS[role].includes('people.accept')) return { data: null, error: { message: 'Your role does not allow this action (people.accept).' } };
        if (fn === 'accept_member' && waiting.find((w) => w.id === p_user)?.email_confirmed === false) {
          return { data: null, error: { message: "They haven't confirmed their email address yet." } };
        }
        if (fn === 'accept_member' || fn === 'decline_guest') waiting = waiting.filter((w) => w.id !== p_user);
        if (fn === 'waiting_removed_before') return { data: [], error: null };
        if (fn === 'waiting_guests') return { data: waiting.map(({ email_confirmed, ...w }) => w), error: null };
        return { data: fn === 'waiting_people' ? waiting : null, error: null };
      }
      if (fn !== 'update_settings' || p_key !== 'onesolar') return { error: { message: 'Not in fake mode.' } };
      if (!PERMS[role].includes('site.customize')) return { error: { message: 'Your role does not allow this action (site.customize).' } };
      localStorage.setItem(KEY, JSON.stringify(p_value));
      return { error: null };
    },
    auth: {
      getSession: async () => ({ data: { session: signedIn ? { user } : null } }),
      signInWithPassword: async ({ email, password }) => {
        if (!email || !password) return { error: { message: 'Invalid login credentials' } };
        signedIn = true;
        role = 'member';
        return { error: null };
      },
      signOut: async () => {
        signedIn = false;
        return { error: null };
      },
      // "Resend email" on the waiting list: nothing is sent here.
      resend: async ({ email } = {}) => ({ data: {}, error: email ? null : { message: 'An email address is required' } }),
    },
  };
}
