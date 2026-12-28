/**
 * Words people read that differ from what the database keeps: old names of permissions, Space roles and a request status.
 * The kept names stay (records, rules and older versions use them); every page shows these.
 */
const PERMISSIONS = {
  'projects.view': ['See Workbench', 'Open Workbench: the team\'s Spaces, your work, boards, timelines and dashboards. What you can change in a Space depends on your role in that Space.'],
  'projects.create': ['Create Spaces', 'Start a new Space (you become its admin), and save Space templates.'],
  'projects.manage': ['Manage all Spaces', 'Everything in every Space, including private ones: settings, workflows, members, templates and car cycles.'],
  'workflow.edit': ['Approval rules & budgets', 'Who has to approve a request, and the budgets.'],
  'finances.edit': ['Edit finances', 'Add and change purchases, budgets and funding.'],
  'sgaa.edit': ['Edit the Alumni page', 'Write what the team needs and how alumni can help, choose the people alumni can contact, and post updates and events.'],
  'sgaa.messages': ['See alumni messages', 'Read every message alumni sent to the team\'s contacts (each contact always sees the ones sent to them).'],
  'sgaa.alumni': ['Approve alumni', 'See who asked to join as an alum, and approve or decline them.'],
};
/** What the database still calls them, in its messages: 'needs "See projects"'. */
const OLD = {
  'See projects': 'See Workbench', 'Create projects': 'Create Spaces', 'Manage all projects': 'Manage all Spaces',
  'Workflow, budgets & notifications': 'Approval rules & budgets', 'Edit the alumni hub': 'Edit the Alumni page',
};

/** A row of the permissions table, in the words people read. */
export const shownPermission = (p) => {
  const [label, description] = PERMISSIONS[p.key] || [];
  return { ...p, ...(label && { label }), ...(description && 'description' in p && { description }) };
};
/** A message from the database, in the words of the pages: a permission in quotes, an item's SKU. */
export const shownMessage = (message) => String(message ?? '').replace(/"([^"]+)"/g, (m, name) => (OLD[name] ? `"${OLD[name]}"` : m)).replace(/\b(an? )?SKU\b/g, (m, a) => (a ? 'a code' : 'code'));

const SPACE_ROLES = { 'Project Administrator': 'Space admin', 'Project Manager': 'Space manager' };
export const shownSpaceRole = (name) => SPACE_ROLES[name] || name;

/** A request's status, unless an Admin gave it another name (Admin → Statuses & colors). */
export const shownStatus = (status) => (status === 'Changes Requested' ? 'Changes requested' : status);
