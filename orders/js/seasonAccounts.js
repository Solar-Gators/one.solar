/**
 * New season, last step: the accounts outside one.solar that get a new owner. The team changes the list on that page: app_settings "accounts",
 * { list: [{ key, name, note }] } (190). Empty is standard. A tick is kept under the key, so a new name keeps it. aix_season_accounts has the same list.
 */
export const ACCOUNTS = [
  { key: 'supabase', name: 'Supabase', note: 'The database. At least 2 people' },
  { key: 'github', name: 'GitHub', note: 'The code. At least 2 people' },
  { key: 'email', name: 'Email flow', note: 'Add the new owner before the old UF account closes' },
  { key: 'gmail', name: 'Team Gmail', note: "In the team's password manager" },
];
export const accountsOf = (saved) => (saved?.list?.length ? saved.list : ACCOUNTS);

/** What was typed, as the settings: lines without a name are left out, and the standard list is kept as nothing. */
export function accountSettings(rows) {
  const list = rows.map((r) => ({ key: r.key, name: r.name.trim(), note: (r.note || '').trim() })).filter((r) => r.name);
  return JSON.stringify(list) === JSON.stringify(ACCOUNTS) ? {} : { list };
}
/** What is wrong with the list, or ''. The database has the same rules. */
export function accountsProblem(rows) {
  const names = rows.map((r) => r.name.trim().toLowerCase()).filter(Boolean);
  if (rows.some((r) => !r.name.trim() && (r.note || '').trim())) return 'Each account needs a name.';
  return !names.length ? 'The list needs at least one account.' : new Set(names).size < names.length ? 'Two accounts have the same name.' : '';
}
