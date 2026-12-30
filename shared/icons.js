/** The line icons every app shares. frame.js hands them on; pages that need only an icon can take it from here. */
import { APPS } from '../hub/apps.js';

/** Line icons (24×24, stroked): one per app and place, then what the shared parts (look.js) are drawn with. */
export const ICONS = {
  inbox: 'M4 13h4l2 3h4l2-3h4M4 13l2-8h12l2 8v6H4z',
  today: 'M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8z',
  mywork: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM8 12l3 3l5-6',
  people: 'M9 11a3.5 3.5 0 1 0 0-7a3.5 3.5 0 0 0 0 7zM3 20c0-3.3 2.7-6 6-6s6 2.7 6 6M16 4.5a3.5 3.5 0 0 1 0 6.5M18 14.5c1.8.8 3 2.6 3 4.5',
  orders: 'M4 8l8-4l8 4v8l-8 4l-8-4zM4 8l8 4l8-4M12 12v8',
  projects: 'M12 4l8 4l-8 4l-8-4zM4 12l8 4l8-4M4 16l8 4l8-4',
  inventory: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  finances: 'M12 3v18M16 7h-6a2.5 2.5 0 0 0 0 5h4a2.5 2.5 0 0 1 0 5H8',
  sponsors: 'M12 4l2.5 5l5.5.8l-4 3.9l1 5.5l-5-2.6l-5 2.6l1-5.5l-4-3.9l5.5-.8z',
  events: 'M5 6h14v14H5zM5 10h14M9 4v4M15 4v4',
  vault: 'M3 6h6l2 2h10v11H3zM3 11h18',
  evals: 'M8 4h8v3H8zM6 5.5H5V21h14V5.5h-1M9 12h6M9 16h4',
  sgaa: 'M3 9l9-4l9 4l-9 4zM7 11v4c2 2 8 2 10 0v-4',
  gatorwire: 'M4 7h6v10H4zM14 7h6v10h-6zM10 12h4',
  scope: 'M4 6h16M4 12h16M4 18h16M8 4v4M16 10v4M11 16v4',
  help: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5M12 17h.01',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  admin: 'M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1',
  search: 'M11 4a7 7 0 1 0 0 14a7 7 0 0 0 0-14zM20 20l-4-4',
  plus: 'M12 5v14M5 12h14',
  down: 'M6 9l6 6l6-6',
  bell: 'M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0',
  apps: 'M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z',
  me: 'M12 4a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM4 21c1.5-4 4.5-6 8-6s6.5 2 8 6',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  menu: 'M4 7h16M4 12h16M4 17h16',
  collapse: 'M4 4h16v16H4zM9 4v16M15 10l-2 2l2 2',
  // things
  check: 'M5 12.5l4.5 4.5L19 7.5',
  bug: 'M8 9a4 4 0 0 1 8 0v5a4 4 0 0 1-8 0zM8 11H4M20 11h-4M8 15H4.5M19.5 15H16M9 6L7 4M15 6l2-2M12 9v9',
  under: 'M6 4v10h10M13 11l3 3l-3 3',
  cross: 'M6 6l12 12M18 6L6 18',
  alert: 'M12 5v8M12 18h.01',
  clock: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 7v5l3.5 2',
  hourglass: 'M7 4h10M7 20h10M8 4c0 5 8 6 8 8s-8 3-8 8M16 4c0 5-8 6-8 8s8 3 8 8',
  stop: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM7 12h10',
  comment: 'M4 5h16v11H10l-4 4v-4H4z',
  up: 'M12 19V5M6 11l6-6l6 6',
  arrow: 'M5 12h14M13 6l6 6l-6 6',
  flag: 'M6 21V4h11l-2.5 4L17 12H6',
  target: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM12 12h.01',
  task: 'M5 5h14v14H5zM8.5 12l2.5 2.5l4.5-5',
  place: 'M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 7a2.6 2.6 0 1 0 0 5.2A2.6 2.6 0 0 0 12 7z',
  tack: 'M9 4h6l-1 6l3 3v2H7v-2l3-3zM12 15v6',
  file: 'M7 3h7l4 4v14H7zM14 3v4h4',
  screw: 'M7 3h10v4H7zM10 7v11l2 3l2-3V7M10 10.5l4 2M10 14.5l4 2',
  pencil: 'M4 20l1-4L16 5l3 3L8 19z',
  hand: 'M8 13V6a1.5 1.5 0 0 1 3 0v5V4.5a1.5 1.5 0 0 1 3 0V11V6a1.5 1.5 0 0 1 3 0v8c0 4-2 7-6 7c-3 0-4.5-1.5-7-6c-.8-1.5 1.2-2.5 2.2-1.2z',
  printer: 'M4 20h16M5 20V4h14v16M9 4v4h6V4M12 8v3M8 20v-5h8v5',
  flask: 'M9 4h6M10 4v6l-5 9h14l-5-9V4M7.5 15h9',
  send: 'M4 11l16-7l-6 16l-3-7zM11 13l9-9',
  truck: 'M3 6h11v10H3zM14 10h4l3 3v3h-7M7 16a2 2 0 1 0 0 4a2 2 0 0 0 0-4M17 16a2 2 0 1 0 0 4a2 2 0 0 0 0-4',
  shield: 'M12 3l7 3v5c0 5-3 8-7 10c-4-2-7-5-7-10V6z',
  cart: 'M4 5h2l2 10h9l2-7H7M9 19h.01M16 19h.01',
  mail: 'M4 6h16v12H4zM4 7.5l8 6l8-6',
  gift: 'M4 9h16v4H4zM6 13v7h12v-7M12 9v11M12 9c-3 0-5-1-4.5-3s3.5-1.5 4.5 3c1-4.5 4-5 4.5-3S15 9 12 9z',
  cash: 'M3 7h18v10H3zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5zM6 12h.01M18 12h.01',
  promise: 'M12 19c-5-3.5-8-6.4-8-10a4 4 0 0 1 8-1a4 4 0 0 1 8 1c0 3.6-3 6.5-8 10z',
  heart: 'M12 19c-5-3.5-8-6.4-8-10a4 4 0 0 1 8-1a4 4 0 0 1 8 1c0 3.6-3 6.5-8 10z',   // families and people who give (logos.js LOGO_ICONS)
  eye: 'M2.5 12c5-8 14-8 19 0c-5 8-14 8-19 0zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 0 0 0-5z',
  // subsystems (look.js SUBSYSTEM_ICONS)
  battery: 'M3 8h15v8H3zM18 11h3v2h-3M7 10v4M11 10v4',
  bolt: 'M13 3L5 14h6l-1 7l8-11h-6z',
  piggy: 'M4 12.5c0-3.6 3.4-6 7.5-6c1.3 0 2.5.2 3.6.7L18 5.5v3.3c.9.7 1.5 1.6 1.8 2.7h1.7v4h-2.2c-.5.8-1.2 1.5-2.1 2V20h-3v-1.5c-1.7.3-3.5.3-5 0V20h-3v-2.7c-1.4-1.2-2.2-2.9-2.2-4.8zM9.5 9.3c1.3-.4 2.7-.4 4 0M16 11.5h.01M4 12c-1.2 0-1.8-.8-1.8-1.8',
  sun: 'M12 8a4 4 0 1 0 0 8a4 4 0 0 0 0-8zM12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4',
  motor: 'M5 8h11v8H5zM16 11h4M8 8V5h5v3M7 16v3M14 16v3',
  chip: 'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4',
  code: 'M8 7l-5 5l5 5M16 7l5 5l-5 5M14 4l-4 16',
  antenna: 'M12 11v10M12 8a1.5 1.5 0 1 0 0 3a1.5 1.5 0 0 0 0-3zM8 13a5 5 0 0 1 0-7M16 13a5 5 0 0 0 0-7M5 16a9 9 0 0 1 0-13M19 16a9 9 0 0 0 0-13',
  route: 'M6 19a2 2 0 1 0 0-4a2 2 0 0 0 0 4zM18 9a2 2 0 1 0 0-4a2 2 0 0 0 0 4zM8 17h7a3 3 0 0 0 0-6H9a3 3 0 0 1 0-6h7',
  sliders: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  wing: 'M3 15c4-7 12-9 18-7c-3 6-10 9-18 7z',
  frame: 'M4 18L9 6h6l5 12zM9 6l6 12M15 6L9 18',
  wheel: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6zM12 3v6M12 15v6M3 12h6M15 12h6',
  spring: 'M7 4h10M7 8l10 2M17 10L7 13M7 13l10 2M7 20h10M17 15l-10 3',
  disc: 'M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18zM12 7a5 5 0 1 0 0 10a5 5 0 0 0 0-10zM12 12h.01',
  seat: 'M8 4v9h8M8 13l-1 7M16 13v7M8 16h8',
  wrench: 'M14.5 4a5 5 0 0 0-4.3 7.4L4 17.6L6.4 20l6.2-6.2A5 5 0 0 0 20 9.5l-3 1.5l-3-3l1.5-3z',
  gauge: 'M4 18a9 9 0 1 1 16 0M12 14l4-5M12 14h.01',
  chart: 'M4 4v16h16M8 16v-4M12 16V8M16 16v-6',
  camera: 'M4 7h4l1.5-2h5L16 7h4v12H4zM12 10a3 3 0 1 0 0 6a3 3 0 0 0 0-6z',
  speaker: 'M4 10v4h3l8 4V6l-8 4zM18 9c1.5 2 1.5 4 0 6',
};
export const icon = (name, size = 16) =>
  `<svg class="os-ico" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${ICONS[name] || ICONS.link}"></path></svg>`;

const PEOPLE = '🧑‍🤝‍🧑';   // a place in the menu, not a card on the home screen
/** What the home screen last showed (shared/app-switcher.js rememberApps): with the emoji an admin chose for an app. */
const chosen = (id) => { try { return JSON.parse(localStorage.getItem('onesolar:apps'))?.apps?.find((a) => a.id === id)?.icon; } catch { return ''; } };
/**
 * An app's emoji, the one on its home screen card: in the menu, beside page titles, in search, everywhere. app: its id, or its card
 * ({ id, icon }). '' for a link without one. Change it in Edit home screen, or in hub/apps.js.
 */
export const appEmoji = (app) => {
  const { id, icon: own } = typeof app === 'string' ? { id: app } : app;
  return own || chosen(id) || APPS.find((a) => a.id === id)?.icon || (id === 'people' ? PEOPLE : '');
};
/** The same as HTML, as large as the text it stands in (or .os-emoji's font-size there); a link without an emoji gets the link icon. The name goes beside it.
 * Drawn by the style sheet, so a heading's text (the breadcrumb, what is copied) is only its words. */
export const appIcon = (app) => {
  const it = appEmoji(app);
  return it ? `<span class="os-emoji" data-emoji="${String(it).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])}" aria-hidden="true"></span>` : icon('link');
};
/** The title of a page in the app's menu, with the app's emoji before it: <h1>${appTitle('events', 'My schedule')}</h1>. text: HTML. */
export const appTitle = (id, text) => `${appIcon(id)}<span>${text}</span>`;
