/**
 * Your AI: how to add one.solar's address in each of the big AI apps, in that app's own button names. They come from each
 * company's help page (docs/ai-access.md → "Connecting your AI" lists them, with the date). These menus change often: check
 * the page before changing a step here.
 */
import { esc } from '../../ui.js';

const b = (t) => `<strong>${t}</strong>`;
/** open: where that app adds one. steps: what to press there, up to when one.solar opens. use: how to ask it afterwards. */
export const GUIDES = [
  { key: 'chatgpt', name: 'ChatGPT', open: 'https://chatgpt.com/plugins',
    steps: [`On its Plugins page, press ${b('+')}, then ${b('Add custom MCP server')}.`, `Name it ${b('one.solar')} and paste the address under ${b('Connection')}.`,
      `Tick ${b('I understand and want to continue')}, then press ${b('Create as a plugin')}.`, 'Sign in when it asks.'],
    use: 'In a new chat, type @ and choose one.solar.',
    note: 'Add it in a browser, not in the phone app. If you don\'t see the button, your plan may not have it, or your work or school\'s ChatGPT admin has to allow it.' },
  { key: 'claude', name: 'Claude', open: 'https://claude.ai/customize/connectors',
    steps: [`On its Connectors page, press ${b('+ Add')}, then ${b('Add custom connector')}.`, `Paste the address and press ${b('Continue')}.`,
      `Name it ${b('one.solar')} and leave the sign-in choices as they are.`, `Press ${b('Add')}, then ${b('Connect')}.`],
    note: 'The free plan has room for one custom connector. On a Team or Enterprise plan, an Owner adds it first.' },
  { key: 'gemini', name: 'Gemini', open: 'https://gemini.google.com',
    steps: [`Open ${b('Settings')}, then ${b('Connected Apps')}. If it isn't there, look under ${b('Personal Intelligence')}.`, `Under Custom apps, press ${b('Add a custom app')}.`,
      'Paste the address, and sign in when it asks.'],
    note: 'Add it in a browser; it then works in the phone app too. Google asks that you are 18 or over, in the US, and have History turned on. A school account may not have it.' },
  { key: 'grok', name: 'Grok', open: 'https://grok.com/connectors',
    steps: [`On its Connectors page, press ${b('New Connector')}, then ${b('Custom')}.`, 'Paste the address, and sign in when it asks.'],
    note: 'On a Business or Enterprise plan, an admin adds it first.' },
  { key: 'perplexity', name: 'Perplexity', open: 'https://www.perplexity.ai/computer/plugins',
    steps: [`On its Plugins page, press ${b('Add custom')}, then ${b('Add MCP connector')}, then ${b('Remote')}.`, `Name it ${b('one.solar')} and paste the address under ${b('MCP server URL')}.`,
      `Under ${b('Advanced')}, set Authentication to ${b('OAuth')}. Tick the box and press ${b('Add as plugin')}.`, `On the page that opens, press ${b('Connect')}.`],
    note: 'If you don\'t see it, your plan may not have it, or your organization\'s admin has to allow it.' },
  { key: 'other', name: 'Another AI', open: '',
    steps: [`Look in its settings for ${b('Connectors')}, ${b('Plugins')}, ${b('Apps')} or ${b('Integrations')}.`, `Choose to add your own. It may be called ${b('custom')}, ${b('remote')} or ${b('MCP server')}.`,
      `Paste the address. If it asks how to sign in, choose ${b('OAuth')}. If it asks for a client ID, leave that empty.`],
    note: 'It has to be an app that takes an MCP address and lets you sign in. If it only takes an API key, it won\'t work.' },
];
const PICK = 'onesolar:ai-guide';   // the app this person looked at last, in this browser
const picked = () => { let k = ''; try { k = localStorage.getItem(PICK); } catch {} return GUIDES.find((g) => g.key === k) || GUIDES[0]; };

const guideHtml = (g) => `<ol class="ai-steps">${g.steps.map((s) => `<li>${s}</li>`).join('')}</ol>
  ${g.open ? `<p><a class="btn" href="${esc(g.open)}" target="_blank" rel="noopener noreferrer">Open ${esc(g.name)} ↗</a></p>` : ''}
  <p class="muted small">${esc(g.note)}</p>`;
const useHtml = (g) => `${g.use ? `${esc(g.use)} ` : ''}Ask: "Who am I on one.solar?" It should answer with your name.`;

/** The four steps, from copying the address to the first question. address: the HTML of its box. */
export function connectSteps(address) {
  const g = picked();
  return `<ol class="ai-do">
    <li><h3>Copy one.solar's address</h3>${address}</li>
    <li><h3>Add it to your AI</h3>
      <fieldset class="ai-pick"><legend>Which AI do you use?</legend>${GUIDES.map((x) => `<label><input type="radio" name="ai-guide" value="${x.key}"${x === g ? ' checked' : ''}><span>${esc(x.name)}</span></label>`).join('')}</fieldset>
      <div data-guide aria-live="polite">${guideHtml(g)}</div></li>
    <li><h3>Choose what it may do</h3><p>one.solar opens and shows which app is asking. Pick a level and press <strong>Allow</strong>. Read only is a good start.</p></li>
    <li><h3>Try it</h3><p data-guide-use>${useHtml(g)}</p></li></ol>`;
}
export function bindGuides(el) {
  el.querySelectorAll('[name="ai-guide"]').forEach((r) => r.addEventListener('change', () => {
    try { localStorage.setItem(PICK, r.value); } catch {}
    const g = GUIDES.find((x) => x.key === r.value);
    el.querySelector('[data-guide]').innerHTML = guideHtml(g);
    el.querySelector('[data-guide-use]').innerHTML = useHtml(g);
  }));
}
