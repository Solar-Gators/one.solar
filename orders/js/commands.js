/**
 * What Orders, Inventory, Projects, Events, Sponsors, Finances and Admin add to the Ctrl/⌘ + K palette
 * (shared/command-palette.js): things to start and pages to open (shared/commands-list.js), each only for people allowed to use it.
 * Settings aren't here: the palette finds those itself (shared/settings-list.js).
 * main.js calls registerAppCommands() whenever the page redraws, so signing in or a role change shows up.
 */
import { auth } from './auth.js';
import { appUrl } from '../../shared/onesolar.js';
import { registerCommands } from '../../shared/command-palette.js';
import { appCommands } from '../../shared/commands-list.js';

let unregister = null;

export function registerAppCommands() {
  unregister?.();
  if (!auth.signedIn || auth.isGuest) return void (unregister = null);
  const list = appCommands((p) => auth.can(p)).map((c) => ({ ...c, href: appUrl(c.href) }));
  unregister = registerCommands(list);
}
