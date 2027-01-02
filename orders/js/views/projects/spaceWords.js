/**
 * The line under a Space's name. What somebody wrote there always shows, with its links. The sentence a Space gets when it is made
 * (pmx_ensure_space) is there on a person's first visit to that Space and not after; it stays until they go somewhere else.
 */
const READY = /^The .+ subsystem's Space(?: \(.+\))?\. Its (?:epics|projects) hold the work; people in the subsystem can add to it\.$/;
export const isReadyMade = (text) => READY.test(String(text || '').trim());

let here = '';   // the Space this is the first visit to: its address
if (typeof window !== 'undefined') addEventListener('hashchange', () => { if (here && !`${location.hash}/`.replace('?', '/').startsWith(`${here}/`)) here = ''; });

/** The line to show, '' for none. kept: where it says which Spaces this person has seen (localStorage). */
export function spaceLine(me, project, kept = localStorage) {
  const line = String(project.description || '').split('\n')[0];
  if (!isReadyMade(line)) return line;
  const at = `#/projects/p/${project.key}`, key = `onesolar:pm-met:${me}`;
  if (here === at) return line;
  try {
    const met = JSON.parse(kept.getItem(key) || '[]');
    if (met.includes(project.id)) return '';
    kept.setItem(key, JSON.stringify([...met, project.id]));
  } catch { return ''; /* a private window can't remember it, so it would show every time */ }
  here = at;
  return line;
}
