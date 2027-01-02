/**
 * send-notifications — delivers queued messages from notification_outbox.
 *
 * The database queues a message whenever a request moves through the workflow
 * (see migration 010), when a watched Sponsors card moves or gets a note (015), and at the
 * Solar Evals steps (031: self-eval submitted, meeting scheduled, eval shared), and when an alum writes to a contact on the
 * alumni hub (052: emailed with Reply-To the alum, so replies go straight to them). The website calls this function right after each action,
 * and Admin → Notifications has a "Send now" button; each run sends everything
 * that's due. A message that fails waits longer before each new try (124: up to 5 tries, never more than a day late).
 *
 * Push notifications (189) are in the same outbox but are taken with claim_push, one per device, next to the others, so neither
 * waits for the other. The key that signs them is made here the first time and kept in the database: nothing to copy by hand.
 *
 * Nothing is sent twice: messages are taken one at a time, and one that may have gone out when the connection broke
 * is left for an Admin to decide about, not tried again.
 *
 * Secrets (Supabase → Edge Functions → Secrets). Set what you use:
 *   FLOW_URL     Power Automate "When a Teams webhook request is received" URL.
 *                Used for Teams messages, and for email too when SMTP isn't set
 *                (the flow sends it from Outlook).
 *   SMTP_USER    Gmail address that sends the emails, e.g. solargators.orders@gmail.com
 *   SMTP_PASS    That account's 16-letter Google "app password".
 *   SMTP_HOST / SMTP_PORT / SMTP_FROM_NAME   optional (smtp.gmail.com / 465 / team name).
 *   CRON_SECRET  optional: a long random string. The scheduled job (supabase/ops/cron_send_notifications.sql)
 *                sends it in an x-cron-secret header, so delayed messages go out without anyone on the site.
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.
 *
 * Who may run it (S-7): someone signed in who is on the team (not a Guest or former member), or the
 * scheduled job with CRON_SECRET. Anything else gets 401, so the public key alone can't trigger runs.
 * That means "Verify JWT" can be off for this function: it checks callers itself (the scheduled job has
 * no sign-in to send).
 *
 * Deploy: see docs/MAINTAINING.md → "Email, Teams & push notifications".
 * This file has no imports at the top so it can also be loaded by the Node tests.
 */

type Row = {
  id: number;
  event: string;
  request_id: string | null;
  email: string;
  channel: 'email' | 'teams';
  payload: Record<string, unknown>;
  due_at?: string; // when it was first meant to go out (124)
};
type Template = { subject: string; body: string };
export type Message = {
  subject: string; lines: string[]; link: string; linkLabel: string; facts: [string, string][]; logo?: string;
  /** Events (153): the Teams meeting, as a button of its own before the other one. */
  join?: string;
  /** SGAA (052): replies go to the alum who wrote, and the email says who it's from. */
  replyTo?: string; fromName?: string; footer?: string;
  /** A request: its name, what it costs, where it's from, and how far it is. Shown above the text. */
  request?: { title: string; amount: string; about: string; steps: Step[] };
  /** "This message is late…", above everything else. */
  late?: string;
};
/** One step of a request. back: it was sent back, so the first step is amber. */
export type Step = { label: string; look: 'done' | 'now' | 'back' | 'todo' };

/** A plain email address (no name, no line breaks): safe for a Reply-To header. */
export const plainEmail = (s: unknown) => {
  const v = String(s ?? '').trim();
  return /^[^\s@<>",;:]+@[^\s@<>",;:]+\.[^\s@<>",;:]+$/.test(v) && v.length <= 254 ? v : '';
};

/** The address of a Teams meeting on Microsoft's own sites, or ''. The same rule as evx_is_teams_link in the database, which checked it already. */
export const teamsLink = (s: unknown) => {
  const v = String(s ?? '');
  return v.length <= 1000 && (/^https:\/\/(teams\.microsoft\.com|teams\.cloud\.microsoft|teams\.live\.com)\/meet\/[a-z0-9]+(\?[a-z0-9%=&._~-]*)?$/i.test(v)
    || /^https:\/\/(teams\.microsoft\.com|teams\.cloud\.microsoft)\/l\/meetup-join\/19(:|%3a)[a-z0-9%@._~-]+\/[0-9]+(\?[a-z0-9%=&:@._~-]*)?$/i.test(v)) ? v : '';
};

/** The team's own logo, from Admin → Logo & accent: a file in the public bucket (191), or ''. */
export const ownLogoUrl = (supabaseUrl: string, name: unknown) => (/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.png$/.test(String(name ?? '')) ? `${supabaseUrl}/storage/v1/object/public/site-pictures/${name}` : '');

/** The team logo under every message: the copy the website itself serves (needs Website address in Admin, which is the
    Orders app's address; the shared files are one folder up). */
export const logoUrl = (siteUrl: string) => (siteUrl ? `${siteUrl.replace(/#.*$/, '').replace(/\/?$/, '/').replace(/\/orders\/$/, '/')}shared/assets/solar-gators-logo.png` : '');

export const FALLBACK: Record<string, Template> = {
  submitted: { subject: 'Needs your approval: {title}', body: '**{requester} asks for this.** You decide.' },
  approved: { subject: 'Approved: {title}', body: '**{approver} approved it.** The Treasurer buys it next.' },
  ready_to_order: { subject: 'Ready to order: {title}', body: '**{approver} approved it.** It\'s ready to buy.' },
  changes_requested: { subject: 'Changes requested: {title}', body: '**{approver} asked for changes:**\n{comment}' },
  rejected: { subject: 'Rejected: {title}', body: '**{approver} rejected it:**\n{comment}' },
  cancelled: { subject: 'Cancelled: {title}', body: '**{approver} cancelled it.**\nWhy: {comment}' },
  ordered: { subject: 'Ordered: {title}', body: '**It\'s on the way.** We tell you when it arrives.\nTicket number {ticket}' },
  received: { subject: 'Arrived: {title}', body: '**It\'s here.** Marked received by {received_by}.\nWhere: {where}' },
  purchase_step: { subject: '{step}: {title}', body: '**It\'s now at "{step}" with purchasing.**' },
  items_changed: { subject: 'Items changed: {title}', body: '**{approver} changed the items:**\n{changes}\nWhy: {comment}' },
  request_update: { subject: '{status}: {title}', body: '**It\'s now {status}.**\nYou\'re getting this because you watch it.' },
  sponsor_update: { subject: '{sponsor}: {what}', body: '{actor} updated {sponsor} on the Sponsors board: {what}.' },
  eval_update: { subject: 'Solar Evals: {what}', body: 'Hi {first_name}, {details}' },
  project_update: { subject: '{what}', body: 'Hi {first_name}, {details}' },
  event_invite: { subject: '{what}', body: 'Hi {first_name}, {details}' },
  event_schedule: { subject: '{what}', body: 'Hi {first_name}, {details}' },
  event_poll: { subject: '{what}', body: 'Hi {first_name}, {details}' },
  event_date_late: { subject: '{what}', body: 'Hi {first_name}, {details}' },
  event_reminder: { subject: '{what}', body: 'Hi {first_name}, {details}' },
  sgaa_message: {
    subject: 'Alumni page: {what}',
    body: 'Hi {first_name}, {from_name} ({from_kind}) sent you a message on the Alumni page.\nAbout: {need}\n{details}\nReply to this email to answer {from_name} directly.',
  },
  // "I can help" on the Alumni page (163). These three go to the person who offered, who may have no account.
  sgaa_confirm: {
    subject: 'Is this offer from you?',
    body: 'Someone, hopefully you, offered to help the Solar Gators with "{what}".\nOpen the link to send it to the team. It works for three days.\nWasn\'t you? Ignore this, and the offer is deleted.',
  },
  sgaa_answer: { subject: 'About your offer: {what}', body: 'Hi {first_name},\n{details}\nReply to this email to write to {from_name}.' },
  // approved as an alum (198): to someone who isn't on the team
  sgaa_joined: { subject: 'You\'re in: the Solar Gators Alumni page', body: 'Hi {first_name}, you can now message the team, sign up for events and find other alumni.' },
  sgaa_became: { subject: 'What your help became: {what}', body: 'Hi {first_name}, you helped the Solar Gators with "{what}". Here is what it became.\n{details}\nThank you,\n{from_name}' },
  test: {
    subject: 'Test message from one.solar',
    body: 'Hi {first_name}, notifications are working. You will get messages like this when requests need you or change status.',
  },
};

const money = (n: unknown) =>
  Number.isFinite(Number(n)) ? `$${Number(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : '';

/** Placeholder values for a queued message. */
export function placeholders(payload: Record<string, unknown>, siteUrl: string): Record<string, string> {
  const s = (k: string) => (payload[k] == null ? '' : String(payload[k]).trim());
  const base = siteUrl ? siteUrl.replace(/#.*$/, '').replace(/\/?$/, '/') : '';
  // Other one.solar apps on the same site. The website address is the Orders app (…/one.solar/orders/),
  // so the one.solar root is one folder up, and app paths like "evals/#/evals/…" are relative to it.
  const origin = base.match(/^https?:\/\/[^/]+/)?.[0] || '';
  const root = /\/orders\/$/.test(base) ? base.slice(0, -'orders/'.length) : '';
  let appPath = s('app_path');
  // Solar Evals moved from /Custom-Apps/solarevals to evals/ when the apps were combined (2026-11).
  if (root) appPath = appPath.replace(/^\/Custom-Apps\/solarevals\/?/, 'evals/');
  const appLink = !appPath ? '' : appPath.startsWith('/') ? (origin ? origin + appPath : '') : root ? root + appPath : '';
  // Sponsors, Finances and Admin are their own apps next to Orders (…/one.solar/sponsors/#/sponsors/…).
  const own = s('path').match(/^\/(sponsors|finances|admin)(\/|$)/)?.[1];
  const pathLink = root && own ? `${root}${own}/#${s('path')}` : '';
  return {
    request_number: s('request_number'),
    title: s('title'),
    requester: s('requester'),
    status: s('status'),
    season: s('season'),
    total: payload.total == null ? '' : money(payload.total),
    vendor: s('vendor'),
    comment: s('comment'),
    changes: s('changes'),
    step: s('step'),
    approver: s('approver'),
    ticket: s('ticket'),
    where: s('where'),
    received_by: s('received_by'),
    rule: s('rule'),
    recipient_name: s('recipient_name'),
    first_name: s('recipient_name').split(/\s+/)[0] || 'there',
    // Sponsors board
    sponsor: s('sponsor'),
    stage: s('stage'),
    what: s('what'),
    actor: s('actor'),
    kind: s('kind'),
    amount: payload.amount == null ? '' : money(payload.amount),
    // Solar Evals
    details: s('details'),
    member: s('member'),
    semester: s('semester'),
    // SGAA messages (052)
    from_name: s('from_name'),
    from_kind: s('from_kind'),
    need: s('need'),
    reply_to: plainEmail(payload.reply_to),
    link: appLink ? appLink : pathLink ? pathLink : base && s('path') ? `${base}#${s('path')}` : base && s('request_number') ? `${base}#/requests/${encodeURIComponent(s('request_number'))}` : base,
  };
}

/**
 * Fill {placeholders}. A line whose placeholders all came out empty is dropped
 * (so "Comment: {comment}" disappears when there's no comment).
 */
export function fill(template: string, values: Record<string, string>): string {
  return String(template || '')
    .split('\n')
    .filter((line) => {
      const keys = [...line.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((k) => k in values);
      return !keys.length || keys.some((k) => values[k] !== '');
    })
    .map((line) => line.replace(/\{(\w+)\}/g, (m, k) => (k in values ? values[k] : m)))
    .join('\n')
    .trim();
}

/** How far a request is, as steps; none for one that stopped. The event says it best; for the others, the status it had then. */
export function requestSteps(event: string, status: string, alreadyPaid = false): Step[] {
  const paid = alreadyPaid || /^(To be paid back|Paid back)$/i.test(status);
  const names = paid ? ['Sent', 'Approved', 'Paid back'] : ['Sent', 'Approved', 'Ordered', 'Here'];
  const at = ({ submitted: 'Submitted', approved: 'Approved', ready_to_order: 'Approved', changes_requested: 'Changes Requested', rejected: 'Rejected', cancelled: 'Cancelled',
    ordered: 'Ordered', received: 'Received' } as Record<string, string>)[event] || status;
  if (at === 'Changes Requested') return names.map((label, i) => (i ? { label, look: 'todo' } : { label: 'Sent back', look: 'back' }));
  const done = ({ Submitted: 1, Approved: 2, Ordered: paid ? 2 : 3, Received: paid ? 2 : 4, 'To be paid back': 2, 'Paid back': 3 } as Record<string, number>)[at] || 0;
  return done ? names.map((label, i) => ({ label, look: i < done - 1 ? 'done' : i === done - 1 ? 'now' : 'todo' })) : [];
}

/** The events about one request in Orders; every other message looks the way it did. */
const REQUEST_EVENTS = ['submitted', 'approved', 'ready_to_order', 'changes_requested', 'rejected', 'cancelled', 'ordered', 'received', 'purchase_step', 'items_changed', 'request_update'];
/** The ones that go to whoever asked for it; the others also say who that is. */
const TO_REQUESTER = ['approved', 'changes_requested', 'rejected', 'cancelled', 'ordered', 'received', 'items_changed'];

export function render(row: Pick<Row, 'event' | 'payload'>, settings: Record<string, any>): Message {
  // An event on Teams (187): a short sentence, with the day, time and place under it. An email has them in its sentence.
  const card = row.event.startsWith('event_') && row.payload?.card ? row.payload.card as Record<string, string> : null;
  const values = placeholders(card ? { ...row.payload, details: card.said } : row.payload || {}, settings?.siteUrl || '');
  const request = REQUEST_EVENTS.includes(row.event);
  if (request) values.title ||= values.request_number;
  // cancelled by whoever asked for it (179): then this goes to who approved it and the Treasurer. The database says whose it is.
  const toRequester = TO_REQUESTER.includes(row.event) && row.payload?.yours !== false;
  const t: Template = { ...FALLBACK[row.event], ...(settings?.templates?.[row.event] || {}) };
  const sponsor = row.event.startsWith('sponsor_');
  const evals = row.event.startsWith('eval_');
  const projects = row.event.startsWith('project_');
  const sgaa = row.event.startsWith('sgaa_');
  const helper = { sgaa_confirm: 'Yes, that\'s from me', sgaa_answer: 'See it on the Alumni page', sgaa_became: 'See it on the Alumni page', sgaa_joined: 'Open the Alumni page' }[row.event];   // to someone who offered help, or was let in
  const events = row.event.startsWith('event_');
  const all: [string, string][] = helper || request
    ? []
    : sgaa
    ? [['From', values.from_name], ['Reply to', values.reply_to]]
    : card
    ? [['Day', card.day || ''], ['Time', card.time || ''], ['Place', card.place || '']]
    : projects || events
    ? []
    : evals
    ? [['Member', values.member], ['Semester', values.semester]]
    : sponsor
    ? [['Sponsor', values.sponsor], ['Stage', values.stage], ['Type', values.kind], ['Amount', values.amount]]
    : [
        ['Request', values.request_number],
        ['Title', values.title],
        ['Requester', values.requester],
        ['Total', values.total],
        ['Vendor', values.vendor],
        ['Status', values.status],
      ];
  const facts = all.filter(([, v]) => v);
  return {
    subject: fill(t.subject || '{request_number}', values).split('\n')[0] || 'one.solar',
    lines: fill(t.body || '', values).split('\n').filter(Boolean),
    link: values.link,
    linkLabel: helper || (sgaa ? 'See your alumni messages' : events ? 'Open in Events' : projects ? 'Open in Workbench' : evals ? 'Open Solar Evals' : sponsor ? 'Open on the Sponsors board' : request ? (toRequester ? 'See your request' : 'See the request') : values.request_number ? `Open ${values.request_number}` : 'Open one.solar'),
    facts: row.event === 'test' ? [] : facts,
    logo: settings?.ownLogo || logoUrl(settings?.siteUrl || ''),
    ...(request ? { request: {
      title: values.title, amount: values.total,
      about: [values.vendor, values.request_number, !toRequester && values.requester ? `from ${values.requester}` : ''].filter(Boolean).join(' · '),
      steps: requestSteps(row.event, values.status, row.payload?.already_paid === true),
    } } : {}),
    ...(events && teamsLink(row.payload?.join_link) ? { join: teamsLink(row.payload.join_link) } : {}),
    ...(sgaa ? {
      replyTo: values.reply_to || undefined,
      // "Alex Alum via one.solar": recognizable in the inbox; the address is still the team's sender.
      fromName: values.from_name ? `${values.from_name.replace(/["<>\r\n]/g, '').slice(0, 60)} via one.solar` : undefined,
      footer: row.event === 'sgaa_joined' ? 'You get this once, because you asked to join the Solar Gators Alumni page.'
        : helper ? 'You get this because this address was typed into "I can help" on the Solar Gators Alumni page. We don\'t add you to any list.'
        : 'You get these because you\'re a contact on the Solar Gators Alumni page. Your email address isn\'t shown there; it\'s only revealed if you reply.',
    } : {}),
  };
}

/** "This message was meant to arrive on Tuesday, December 22 at 4:10 PM.", when it's over 2 hours late. */
export function lateLine(row: Pick<Row, 'due_at'>, now = Date.now()): string {
  const due = Date.parse(row.due_at || '');
  if (!due || now - due < 2 * 3600e3) return '';
  const at = (o: Intl.DateTimeFormatOptions) => new Date(due).toLocaleString('en-US', { timeZone: 'America/New_York', ...o });
  return `This message is late. It was meant to arrive on ${at({ weekday: 'long', month: 'long', day: 'numeric' })} at ${at({ hour: 'numeric', minute: '2-digit' })}, so things may have changed since.`;
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** A text's **bold words**, once it is safe to put in a page. */
const bold = (html: string) => html.replace(/\*\*(\S(?:.*?\S)?)\*\*/g, '<strong>$1</strong>');
const unbold = (s: string) => s.replace(/\*\*(\S(?:.*?\S)?)\*\*/g, '$1');

/** The request above the text. Plain table cells with a background, because Outlook draws nothing else reliably. */
function requestHtml(r: NonNullable<Message['request']>): string {
  const color = { done: '#0b2341', now: '#0b2341', back: '#b45309', todo: '#d6dde6' };
  const w = Math.floor(100 / (r.steps.length || 1));
  const said = r.steps.map((s) => `${s.label}${s.look === 'todo' ? ' (not yet)' : s.look === 'done' ? ' (done)' : ' (now)'}`).join(', ');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse"><tr>
<td style="font-size:21px;font-weight:700;line-height:1.3;color:#1f2937">${escapeHtml(r.title)}</td><td align="right" valign="top" style="padding:3px 0 0 16px;font-size:18px;font-weight:700;white-space:nowrap;color:#1f2937">${escapeHtml(r.amount)}</td></tr></table>
<p style="margin:3px 0 16px;color:#5d6673;font-size:14px">${escapeHtml(r.about)}</p>
${r.steps.length ? `<table width="100%" cellpadding="0" cellspacing="0" role="img" aria-label="${escapeHtml(said)}" style="border-collapse:separate;margin:0 0 20px"><tr>${
    r.steps.map((s, i) => `<td width="${w}%" height="8" bgcolor="${color[s.look]}" style="height:8px;line-height:8px;font-size:1px;background:${color[s.look]};border-radius:4px;${i ? 'border-left:4px solid #ffffff' : ''}">&nbsp;</td>`).join('')}</tr><tr>${
    r.steps.map((s, i) => `<td width="${w}%" style="padding:7px 0 0 ${i ? 5 : 1}px;font-size:13px;color:${s.look === 'now' ? '#1f2937' : s.look === 'back' ? '#92400e' : '#5d6673'}">${['now', 'back'].includes(s.look) ? `<strong>${escapeHtml(s.label)}</strong>` : escapeHtml(s.label)}</td>`).join('')}</tr></table>` : ''}`;
}

export function emailHtml(m: Message, teamName = 'Solar Gators'): string {
  const facts = m.facts
    .map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;color:#6b7280">${escapeHtml(k)}</td><td style="padding:2px 0">${escapeHtml(v)}</td></tr>`)
    .join('');
  return `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:15px;color:#1f2937;max-width:560px">
${m.late ? `<p style="margin:0 0 10px">${escapeHtml(m.late)}</p>` : ''}${m.request ? requestHtml(m.request) : ''}
${m.lines.map((l) => `<p style="margin:0 0 10px">${m.request ? bold(escapeHtml(l)) : escapeHtml(l)}</p>`).join('\n')}
${facts ? `<table style="border-collapse:collapse;margin:12px 0;font-size:14px">${facts}</table>` : ''}
${m.join ? `<p style="margin:18px 0"><a href="${escapeHtml(m.join)}" style="background:#0b2341;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600">Join on Teams</a></p>` : ''}
${m.link ? `<p style="margin:18px 0"><a href="${escapeHtml(m.link)}" style="background:${m.request ? '#c84e0b' : '#f26b1d'};color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:600">${escapeHtml(m.linkLabel)}</a></p>` : ''}
${m.logo ? `<img src="${escapeHtml(m.logo)}" alt="${escapeHtml(teamName)}" width="140" style="display:block;width:140px;height:auto;border:0;margin:28px 0 0">` : ''}
<p style="margin:${m.logo ? '10px' : '24px'} 0 0;font-size:12px;color:#9ca3af">${escapeHtml(m.footer || `${teamName} · one.solar. You can turn these messages off in My account.`)}</p>
</div>`;
}

export function emailText(m: Message): string {
  const r = m.request;
  const steps = r?.steps.map((s) => (s.look === 'todo' ? `(${s.label})` : s.look === 'done' ? s.label : `[${s.label}]`)).join(' > ');
  return [...(m.late ? [m.late, ...(r ? [''] : [])] : []), ...(r ? [[r.title, r.amount].filter(Boolean).join(', '), r.about, steps, ''] : []), ...(r ? m.lines.map(unbold) : m.lines), '', ...m.facts.map(([k, v]) => `${k}: ${v}`), '', m.join ? `Join on Teams: ${m.join}` : '', m.link ? `${m.linkLabel}: ${m.link}` : '']
    .join('\n')
    .trim();
}

/** The request in a Teams card: its amount beside the subject (which has its name), and its steps as colored boxes with the word in them. */
function requestCard(m: Message) {
  const r = m.request!;
  const col = (text: string, more = {}) => ({ type: 'Column', width: 'stretch', items: [{ type: 'TextBlock', text, wrap: true, ...more }] });
  return [
    { type: 'ColumnSet', columns: [col(m.subject, { weight: 'Bolder', size: 'Medium' }), ...(r.amount ? [{ ...col(r.amount, { weight: 'Bolder', size: 'Medium' }), width: 'auto' }] : [])] },
    { type: 'TextBlock', text: m.subject.includes(r.title) ? r.about : `${r.title} · ${r.about}`, isSubtle: true, wrap: true, spacing: 'None' },
    ...(r.steps.length ? [{ type: 'ColumnSet', spacing: 'Medium', columns: r.steps.map((s) => ({
      ...col(s.look === 'done' ? `✓ ${s.label}` : s.label, { size: 'Small', horizontalAlignment: 'Center', ...(s.look === 'todo' ? { isSubtle: true } : {}), ...(['now', 'back'].includes(s.look) ? { weight: 'Bolder' } : {}) }),
      style: s.look === 'todo' ? 'emphasis' : s.look === 'back' ? 'warning' : 'accent', spacing: 'Small' })) }] : []),
  ];
}

/** Adaptive card for Teams. */
export function teamsCard(m: Message) {
  return {
    type: 'AdaptiveCard',
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    version: '1.4',
    body: [
      ...(m.request ? requestCard(m) : [{ type: 'TextBlock', text: m.subject, weight: 'Bolder', size: 'Medium', wrap: true }]),
      ...(m.late ? [{ type: 'TextBlock', text: m.late, wrap: true, spacing: 'Small' }] : []),
      ...m.lines.map((text) => ({ type: 'TextBlock', text, wrap: true, spacing: 'Small' })),
      ...(m.facts.length ? [{ type: 'FactSet', facts: m.facts.map(([title, value]) => ({ title, value })) }] : []),
      ...(m.logo ? [{ type: 'Image', url: m.logo, altText: 'Solar Gators', width: '120px', spacing: 'Large' }] : []),
    ],
    actions: [...(m.join ? [{ type: 'Action.OpenUrl', title: 'Join on Teams', url: m.join }] : []), ...(m.link ? [{ type: 'Action.OpenUrl', title: m.linkLabel, url: m.link }] : [])],
  };
}

/**
 * What's POSTed to the Power Automate flow. `type`/`attachments` is the shape
 * Teams webhook flows expect; the rest is for the "who / which channel" steps.
 */
export function flowPayload(row: Pick<Row, 'email' | 'channel'>, m: Message, teamName = 'Solar Gators') {
  const card = teamsCard(m);
  return {
    type: 'message',
    attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null, content: card }],
    channel: row.channel,
    recipient: row.email,
    subject: m.subject,
    text: emailText(m),
    html: emailHtml(m, teamName),
    link: m.link,
    card: JSON.stringify(card),
    // SGAA messages: the flow's "Send an email" step can put this in Reply To ('' otherwise).
    replyTo: m.replyTo || '',
  };
}

// ---------------------------------------------------------------------------

/**
 * Did this message certainly NOT go out? Yes when the other side answered "no", or we never got through to it.
 * Anything else (the line dropped or went quiet part-way) might have arrived, so it must not be sent again by itself.
 */
export function surelyNotSent(err: any): boolean {
  if (err?.refused || err?.responseCode) return true; // an answer: from the flow, or from the mail server
  if (/^(EAUTH|EDNS|EENVELOPE|EMESSAGE|ETLS)$/.test(err?.code || '') || err?.syscall === 'connect') return true;
  return /dns error|ENOTFOUND|ECONNREFUSED|connection refused|tcp connect error|unreachable|^Connection timeout$|^Greeting never received$/i.test(`${err?.message || ''} ${err?.cause?.message || ''}`.trim());
}

/** An error where nothing was sent: not set up, or refused. */
const refused = (message: string) => Object.assign(new Error(message), { refused: true });

async function sendViaFlow(url: string, body: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) });
  if (res.ok) return;
  const message = `Power Automate answered ${res.status}: ${(await res.text()).slice(0, 300)}`;
  // 500, 502 and 504 can come after the flow already started; the others mean it never took the message.
  throw [500, 502, 504].includes(res.status) ? new Error(message) : refused(message);
}

let transport: any = null;
async function sendViaSmtp(env: (k: string) => string | undefined, to: string, m: Message, teamName: string) {
  if (!transport) {
    const nodemailer = (await import('npm:nodemailer@6.9.16')).default;
    const port = Number(env('SMTP_PORT') || 465);
    transport = nodemailer.createTransport({
      host: env('SMTP_HOST') || 'smtp.gmail.com',
      port,
      secure: port === 465,
      auth: { user: env('SMTP_USER'), pass: (env('SMTP_PASS') || '').replace(/\s+/g, '') },
      // Give up before the function's own time limit does, or nobody hears how it went.
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    });
  }
  await transport.sendMail({
    from: { name: m.fromName || env('SMTP_FROM_NAME') || `one.solar · ${teamName}`, address: env('SMTP_USER')! },
    ...(m.replyTo ? { replyTo: m.replyTo } : {}),
    to,
    subject: m.subject,
    text: emailText(m),
    html: emailHtml(m, teamName),
  });
}

// ---- Push notifications (189) ---------------------------------------------------------------------------------------

/** What claim_push gives: the words with {placeholders}, where a tap goes, and the device. */
export type Push = {
  id: number; event: string; title: string; body: string; values: Record<string, unknown>; path: string; tag: string; to: string; at: string; ttl: number; urgent: boolean;
  device: { endpoint: string; p256dh: string; auth: string };
};
export type PushKeys = { public: string; private: JsonWebKey };

const b64u = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const utf8 = (s: string) => new TextEncoder().encode(s);
const joined = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

/** The address, when it belongs to a push service we know (Apple, Google, Mozilla, Microsoft), or null. A browser sent it, so it could be anything: also an address inside a network. */
export function pushAddress(s: unknown): URL | null {
  let u: URL;
  try { u = new URL(String(s ?? '')); } catch { return null; }
  const known = /^([a-z0-9-]+\.push\.apple\.com|fcm\.googleapis\.com|jmt17\.google\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)$/;
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && known.test(u.hostname) ? u : null;
}

/** A new key pair: the public half goes to browsers, the private half only to the database. */
export async function newPushKeys(): Promise<PushKeys> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  return { public: b64u(await crypto.subtle.exportKey('raw', pair.publicKey)), private: await crypto.subtle.exportKey('jwk', pair.privateKey) };
}

/** Who sends it (RFC 8292): a note for this push service only, good for 12 hours. */
export async function pushSigned(to: URL, keys: PushKeys, contact: string, now = Date.now()): Promise<string> {
  const { kty, crv, x, y, d } = keys.private;
  const key = await crypto.subtle.importKey('jwk', { kty, crv, x, y, d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const said = `${b64u(utf8('{"typ":"JWT","alg":"ES256"}'))}.${b64u(utf8(JSON.stringify({ aud: to.origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: contact })))}`;
  return `vapid t=${said}.${b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, utf8(said)))}, k=${keys.public}`;
}

/** The text, locked so that only this device can read it (RFC 8291). The push service in between can't. `fixed`: the tests' own key and salt. */
export async function pushLocked(text: string, device: { p256dh: string; auth: string }, fixed?: { pair: CryptoKeyPair; salt: Uint8Array }): Promise<Uint8Array> {
  const curve = { name: 'ECDH', namedCurve: 'P-256' };
  const theirs = fromB64u(device.p256dh);
  const pair = fixed?.pair ?? await crypto.subtle.generateKey(curve, true, ['deriveBits']) as CryptoKeyPair;
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16));
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', theirs as BufferSource, curve, false, []) }, pair.privateKey, 256);
  const derive = async (from: BufferSource, s: Uint8Array, info: Uint8Array, bytes: number) => new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: s as BufferSource, info: info as BufferSource }, await crypto.subtle.importKey('raw', from, 'HKDF', false, ['deriveBits']), bytes * 8));
  const secret = await derive(shared, fromB64u(device.auth), joined(utf8('WebPush: info\0'), theirs, ours), 32);
  const key = await crypto.subtle.importKey('raw', await derive(secret as BufferSource, salt, utf8('Content-Encoding: aes128gcm\0'), 16) as BufferSource, 'AES-GCM', false, ['encrypt']);
  const iv = await derive(secret as BufferSource, salt, utf8('Content-Encoding: nonce\0'), 12);
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, joined(utf8(text), new Uint8Array([2])) as BufferSource));
  return joined(salt, new Uint8Array([0, 0, 16, 0, ours.length]), ours, body);
}

/** What the device gets (sw.js shows it). */
export function pushMessage(p: Push) {
  const values = Object.fromEntries(Object.entries(p.values || {}).map(([k, v]) => [k, String(v ?? '').trim()]));
  const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
  return { title: cut(fill(p.title, values).replace(/\s+/g, ' '), 120) || 'You have an update', body: cut(fill(p.body, values), 200), path: p.path, tag: p.tag, to: p.to, at: p.at };
}

/** One push to one device. 'gone': that device isn't there any more. Errors as with the others: `refused` when it certainly didn't go out. */
export async function sendPush(p: Push, keys: PushKeys, contact: string, fetchFn: typeof fetch = fetch): Promise<'sent' | 'gone'> {
  const to = pushAddress(p.device.endpoint);
  if (!to) return 'gone';   // never asked for
  let body: Uint8Array;
  try { body = await pushLocked(JSON.stringify(pushMessage(p)), p.device); } catch { return 'gone'; }   // keys no browser made
  const res = await fetchFn(to.href, {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10_000), body: body as BodyInit,
    headers: { Authorization: await pushSigned(to, keys, contact), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(p.ttl), Urgency: p.urgent ? 'high' : 'normal' },
  });
  const said = res.ok ? '' : (await res.text().catch(() => '')).replace(/https?:\/\/\S+/g, '…').slice(0, 200);   // never a device's address in the log
  if (res.ok) return 'sent';
  if (res.status === 404 || res.status === 410) return 'gone';
  throw refused(`The push service (${to.hostname.split('.').slice(-2).join('.')}) answered ${res.status}${said ? `: ${said}` : ''}`);
}

type Results = { sent: number; teams: number; push?: number; failed: number; errors: string[] };
/** Every push that's due. With a database from before 189 there is nothing to do; a problem here never stops email or Teams. */
export async function sendPushes(rest: (path: string, init?: RequestInit) => Promise<any>, settings: Record<string, any>, results: Results, stopAt: number, fetchFn: typeof fetch = fetch) {
  const call = (name: string, args: unknown = {}) => rest(`rpc/${name}`, { method: 'POST', body: JSON.stringify(args) });
  let keys: PushKeys | null;
  try {
    keys = await call('push_sender_keys');
    if (!keys?.private) {
      const made = await newPushKeys();
      keys = await call('push_sender_keys', { p_public: made.public, p_private: made.private });
    }
  } catch (err) {
    if (!/PGRST202|: 404 /.test(String((err as Error)?.message))) console.error('Push notifications: no key.');
    return;
  }
  const contact = (/^https:\/\/[^/\s]+/.exec(settings?.siteUrl || '') || ['https://one.ufsolargators.org'])[0];
  results.push = 0;
  for (let i = 0; i < 500 && Date.now() < stopAt; i++) {
    const p: Push | null = await call('claim_push');
    if (!p?.id) break;
    let error = '', gone = false, unsure = false;
    try {
      gone = await sendPush(p, keys!, contact, fetchFn) === 'gone';
    } catch (err) {
      error = (err instanceof Error ? err.message : String(err)).replace(/https?:\/\/\S+/g, '…') || 'It failed without saying why.';
      unsure = !surelyNotSent(err);
    }
    await call('finish_push', { p_id: p.id, p_ok: !error, p_error: error, p_gone: gone, p_unsure: unsure });
    if (error) {
      results.failed++;
      if (!results.errors.includes(error)) results.errors.push(error);
    } else if (!gone) {
      results.sent++;
      results.push++;
    }
  }
}

/** Two strings equal, in time that doesn't depend on where they differ. */
function sameSecret(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Who is calling: 'cron' (the scheduled job's secret), 'member' (a signed-in team member), or '' (refuse).
 * The sign-in token is checked with Supabase Auth, and membership in profile_roles (any role but Guest or
 * former member). Exported for tests, with fetch passed in.
 */
export async function caller(
  req: Request,
  env: (k: string) => string | undefined,
  fetchFn: typeof fetch = fetch,
): Promise<'cron' | 'member' | ''> {
  const cronSecret = env('CRON_SECRET') || '';
  if (cronSecret && sameSecret(req.headers.get('x-cron-secret') || '', cronSecret)) return 'cron';
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token || !token.includes('.')) return ''; // not a sign-in token (e.g. the public key)
  const url = env('SUPABASE_URL')!;
  const key = env('SUPABASE_SERVICE_ROLE_KEY')!;
  const who = await fetchFn(`${url}/auth/v1/user`, { headers: { apikey: key, Authorization: `Bearer ${token}` } });
  if (!who.ok) return '';
  if (fromAi(token)) return ''; // a person's connected AI signs in as them, but may not start a sending run
  const user = await who.json().catch(() => null);
  if (!user?.id || !/^[0-9a-f-]{36}$/i.test(user.id)) return '';
  const roles = await fetchFn(
    `${url}/rest/v1/profile_roles?user_id=eq.${user.id}&role=not.in.(guest,alumni)&select=role&limit=1`,
    { headers: { apikey: key, Authorization: `Bearer ${key}` } },
  );
  if (!roles.ok) return '';
  const rows = await roles.json().catch(() => []);
  return Array.isArray(rows) && rows.length ? 'member' : '';
}

/** The schedule came by and everything it could send is sent: when it stops, an Admin hears of it (199). Without the database's answer, the messages are out all the same. */
export async function noteSchedule(rest: (path: string, init?: RequestInit) => Promise<any>, who: string) {
  if (who === 'cron') await rest('rpc/os_schedule_ran', { method: 'POST', body: '{}' }).catch(() => {});
}

async function handle(req: Request): Promise<Response> {
  const cors = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  };
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });

  // @ts-ignore Deno global
  const env = (k: string): string | undefined => Deno.env.get(k);
  const who = await caller(req, env);
  if (!who) {
    return new Response(JSON.stringify({ error: 'Only someone signed in on the team (or the scheduled job) can send notifications.' }), {
      status: 401,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }
  const url = env('SUPABASE_URL')!;
  const key = env('SUPABASE_SERVICE_ROLE_KEY')!;
  const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  const rest = async (path: string, init: RequestInit = {}) => {
    const res = await fetch(`${url}/rest/v1/${path}`, { ...init, headers: { ...headers, ...(init.headers || {}) } });
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
    return res.status === 204 ? null : res.json();
  };

  const [[notif], [general], looks] = await Promise.all([
    rest('app_settings?key=eq.notifications&select=value'),
    rest('app_settings?key=eq.general&select=value'),
    rest('app_settings?key=eq.appearance&select=logo:value->>logoMail').catch(() => []),   // without an answer: the standard logo
  ]);
  const settings = { ...(notif?.value || {}), ownLogo: ownLogoUrl(url, looks?.[0]?.logo) };
  const teamName = general?.value?.teamName || 'Solar Gators';
  const flowUrl = env('FLOW_URL');
  const smtp = env('SMTP_USER') && env('SMTP_PASS');

  // `sent` counts all kinds; `teams` says how many of them were handed to Teams, `push` how many to a push service (missing before 189).
  const results: Results = { sent: 0, teams: 0, failed: 0, errors: [] };
  // One message at a time: if this run is cut off, only that one is in doubt. The rest wait for the next run.
  const stopAt = Date.now() + 90_000;
  const pushes = sendPushes(rest, settings, results, stopAt).catch((err) => { results.failed++; results.errors.push(`Push notifications: ${String(err?.message || err).slice(0, 200)}`); });
  for (let i = 0; i < 250 && Date.now() < stopAt; i++) {
    const rows: Row[] = await rest('rpc/claim_notifications', { method: 'POST', body: JSON.stringify({ p_limit: 1 }) });
    if (!rows.length) break;
    for (const row of rows) {
      let error = '';
      let unsure = false;
      try {
        const m = render(row, settings);
        const late = lateLine(row);
        if (late) m.late = late;
        if (row.channel === 'email' && smtp) await sendViaSmtp(env, row.email, m, teamName);
        else if (flowUrl) await sendViaFlow(flowUrl, flowPayload(row, m, teamName));
        else throw refused(row.channel === 'email' ? 'Email isn\'t set up: add SMTP_USER and SMTP_PASS (or FLOW_URL).' : 'Teams isn\'t set up: add FLOW_URL.');
      } catch (err) {
        error = (err instanceof Error ? err.message : String(err)) || 'It failed without saying why.';
        unsure = !surelyNotSent(err);
      }
      if (unsure) await rest('rpc/finish_notification_unsure', { method: 'POST', body: JSON.stringify({ p_id: row.id, p_error: error }) });
      else await rest('rpc/finish_notification', { method: 'POST', body: JSON.stringify({ p_id: row.id, p_ok: !error, p_error: error }) });
      if (error) {
        results.failed++;
        if (!results.errors.includes(error)) results.errors.push(error);
      } else {
        results.sent++;
        if (row.channel === 'teams') results.teams++;
      }
    }
  }
  await pushes;
  await noteSchedule(rest, who);
  return new Response(JSON.stringify(results), { headers: { ...cors, 'Content-Type': 'application/json' } });
}

// @ts-ignore Deno global (absent when the tests import this file in Node)
if (typeof Deno !== 'undefined') Deno.serve((req: Request) => handle(req).catch((err) =>
  new Response(JSON.stringify({ error: String(err?.message || err) }), {
    status: 500,
    headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' },
  })));

/** Supabase puts client_id in the token of an app the person connected; the website's own sign-in has none. Auth has already checked the token. */
function fromAi(token: string): boolean {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return !!JSON.parse(atob(part + '='.repeat((4 - (part.length % 4)) % 4))).client_id;
  } catch {
    return false;
  }
}
