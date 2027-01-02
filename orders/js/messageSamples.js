/**
 * Admin → Notifications → Edit message: what the preview shows. An example of its own for each kind of message, filled in by the same rules as the sender
 * (supabase/functions/send-notifications; tests/messageSamples.test.mjs compares the two). Everybody in the examples is made up.
 */
const REQUEST = { request_number: 'SG26-014', title: 'Steering hardware', requester: 'Sam Sample', first_name: 'Sam', total: '$123.45', vendor: 'McMaster-Carr', approver: 'Cleo Chief',
  comment: 'Looks good', ticket: 'PO-1234', where: 'In our office', received_by: 'Mel Member', status: 'Approved', rule: 'Battery orders' };
const event = (what, details) => ({ first_name: 'Sam', actor: 'Lee Lead', what, details });
const SAMPLES = {
  changes_requested: { ...REQUEST, comment: 'Please add a link for the bearings.' },
  rejected: { ...REQUEST, comment: 'We have these in the shop.' },
  cancelled: { ...REQUEST, comment: 'We found one in the shop.' },
  purchase_step: { ...REQUEST, step: 'Request sent' },
  items_changed: { ...REQUEST, approver: 'Tia Treasurer', changes: 'Bolts: 10, was 8\nWashers: added', comment: 'They come in packs of 10.' },
  sponsor_update: { ...event('moved from In talks to Committed', ''), sponsor: 'Sunny Metals', stage: 'Committed' },
  project_update: event('BAT-12: You have a new item', 'Lee Lead gave you "Weld the battery box". It is due Thu, Nov 12.'),
  eval_update: { ...event('your meeting is scheduled', 'Lee Lead scheduled your eval meeting for Thu, Nov 12, 4 PM.'), member: 'Sam Sample', semester: 'Fall 2026' },
  event_invite: event("You're invited: Battery workday 3", "you're invited to Battery workday 3 on Thu, Nov 12, 4 PM to 6 PM, in the shop."),
  event_reminder: event('In an hour: Battery workday 3', 'Battery workday 3 starts at 4 PM in the shop.'),
  event_schedule: event("You're on a shift: Shop desk", "you're on the shift Shop desk on Thu, Nov 12, 4 PM to 6 PM."),
  event_poll: event('When are you free? Battery workday 4', 'say when you are free for Battery workday 4. The poll closes Fri, Nov 13.'),
  event_date_late: event('Late: Team photo', '"Team photo" was due Thu, Nov 12. Mark it done once it is.'),
  sgaa_message: { ...event('Carbon fiber prepreg', 'Happy to help with layups.'), from_name: 'Al Alum', from_kind: 'an alum', need: 'Carbon fiber prepreg' },
  sgaa_joined: { first_name: 'Al' },
};
export const sampleOf = (key) => SAMPLES[key] || REQUEST;
/** The words a push notification of this kind may have: shorter than the email's. */
export const pushSampleOf = (key) => ({ ...sampleOf(key), title: 'Seat foam', requester: 'Ona Other', key: 'BAT-12', event: 'Battery workday 3', time: '10 AM', when: 'Thu, Nov 12, 4 PM to 6 PM', where: 'Shop',
  ...(key === 'event_date_late' && { what: 'Late: Team photo', when: 'It was due Thu, Nov 12.' }),
  ...(key === 'project_update' && { what: 'You have a new item' }) });

/** What goes out until somebody writes other words, for the kinds that have none in the settings. The sender's own list (FALLBACK). */
const GREETING = { subject: '{what}', body: 'Hi {first_name}, {details}' };
const STANDARD = { purchase_step: { subject: '{step}: {title}', body: '**It\'s now at "{step}" with purchasing.**' }, project_update: GREETING, event_invite: GREETING, event_reminder: GREETING, event_schedule: GREETING, event_poll: GREETING, event_date_late: GREETING,
  sgaa_joined: { subject: 'You\'re in: the Solar Gators Alumni page', body: 'Hi {first_name}, you can now message the team, sign up for events and find other alumni.' } };
export const messageText = (key, saved) => ({ ...STANDARD[key], ...saved });

/** The text with the example's words in it. A line whose words are all empty is left out; `known`: every {word} there is. */
export function fill(template, values, known = Object.keys(values)) {
  const has = (k) => k in values || known.includes(k);
  return String(template || '').split('\n').filter((line) => {
    const keys = [...line.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter(has);
    return !keys.length || keys.some((k) => values[k]);
  }).map((line) => line.replace(/\{(\w+)\}/g, (all, k) => (has(k) ? values[k] || '' : all))).join('\n').trim();
}

const YOURS = ['approved', 'changes_requested', 'rejected', 'cancelled', 'ordered', 'received', 'items_changed'];
/** The message's button. */
export const buttonOf = (key) => (key === 'sgaa_message' ? 'See your alumni messages' : key === 'sgaa_joined' ? 'Open the Alumni page' : key.startsWith('event_') ? 'Open in Events' : key === 'project_update' ? 'Open in Workbench' : key === 'eval_update' ? 'Open Solar Evals'
  : key === 'sponsor_update' ? 'Open on the Sponsors board' : YOURS.includes(key) ? 'See your request' : 'See the request');
