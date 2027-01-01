/** The small picture of an event category: the one the team chose (Events → Settings), else one that fits its name. No page (tests/eventsModules.test.mjs). */

/** What can be chosen: [the icon in shared/icons.js, its name, the category names that get it by themselves]. The AI has the same list (events_save_setup). */
export const EVENT_PICTURES = [
  ['events', 'Calendar'], ['people', 'People', /hall|meeting|social/i], ['wrench', 'Wrench', /work|build|shop/i], ['flask', 'Flask', /test|drive|race/i],
  ['wheel', 'Wheel'], ['flag', 'Flag'], ['speaker', 'Loudspeaker', /outreach|visit|recruit|tabling|fair/i], ['sun', 'Sun'], ['bolt', 'Lightning'], ['code', 'Code'], ['truck', 'Truck'],
  ['camera', 'Camera'], ['gift', 'Gift'], ['cash', 'Money'], ['sgaa', 'Graduation cap'], ['shield', 'Shield'], ['chart', 'Chart'], ['heart', 'Heart'],
];
const ORDER = ['flask', 'wrench', 'speaker', 'people'];   // a name that fits two gets the first of these
const fits = (name) => ORDER.find((k) => EVENT_PICTURES.find(([x]) => x === k)[2].test(name || '')) || 'events';

/** category: { name, icon } or nothing. A picture that isn't in the list (any more) is the same as none chosen. */
export const categoryPicture = (c) => (EVENT_PICTURES.some(([k]) => k === c?.icon) ? c.icon : fits(c?.name));
