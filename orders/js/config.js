/** The team's settings as every page gets them (ctx.config), and the few shared parts that keep one of their own. */
import { setNotificationsOn } from './api.js';
import { setLedgerSettings } from './ledger.js';
import { setGiftTypes } from './sponsorMeans.js';
import { setSeasonStart } from './financeMath.js';
import { useLimits } from '../../shared/limits.js';
import { STATUSES, EDITABLE_STATUSES, setCurrentSeason, setAppearance } from './ui.js';

/** config: the object the pages already hold, changed in place. */
export function takeSettings(config, settings) {
  Object.assign(config, {
    teamName: 'Solar Gators',
    season: '',
    requestIdPrefix: 'SG',
    allowedEmailDomains: [],
    subsystems: [],
    priorities: [],
    defaultPriority: '',
    ...settings.general,
    ...settings.form,
    statuses: STATUSES,
    editableStatuses: EDITABLE_STATUSES,
    lists: settings.lists || {}, // Admin → Orders → Lists, layout & Excel
    appearance: settings.appearance || {}, // Admin → one.solar → Logo & accent, Banner & messages; Orders → Statuses & colors
    layout: settings.layout || {}, // Admin → Request page
    exports: settings.exports || {}, // Admin → Orders → Lists, layout & Excel
    workflow: settings.workflow || {}, // Admin → Workflow (rules, budgets)
    notifications: settings.notifications || {}, // Admin → Notifications
    sponsors: settings.sponsors || {}, // Sponsors board: stages, kinds, income sheet
    limits: settings.limits || {}, // when a warning shows, changed in each app's settings (192)
    ledger: settings.ledger || {}, // Finances: purchasing steps, category notes (migration 025)
    homeScreen: settings.onesolar || {}, // Edit home screen: the cards' own names
    firstWeek: settings.first_week || {}, // Admin → Roles & permissions: each role's first week (firstWeek.js)
    accounts: settings.accounts || {}, // New season, last step: what is handed over outside one.solar
    aiSteps: settings.ai_steps || {}, // Admin → AI access: how to connect each AI (ai/guides.js)
  });
  setLedgerSettings(config.ledger);
  setGiftTypes(config.sponsors.gifts);
  if (settings.limits) useLimits(settings.limits);
  setCurrentSeason(config.season);
  setSeasonStart(config.season, config.seasonStarted);
  setNotificationsOn(config.notifications.enabled);
  setAppearance(config.appearance, { defaultPriority: config.defaultPriority });
  return config;
}
