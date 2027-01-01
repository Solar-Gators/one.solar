/**
 * Your AI: how to add one.solar's address in each of the big AI apps, in that app's own button names. They come from each
 * company's help page (docs/ai-access.md → "Connecting your AI" lists them, with the date). These menus change often, so an Admin
 * can rewrite a guide, add an AI or take one out on Admin → AI access: app_settings "ai_steps", { list: [a key from GUIDES, as it comes |
 * { key, name, open, steps, use, note }] } (190). Nothing there: GUIDES.
 */
import { esc } from '../../ui.js';

/** open: where that app adds one. steps: what to press there, up to when one.solar opens; **two stars** are a button's name. use: how to ask it afterwards. */
export const GUIDES = [
  { key: 'chatgpt', name: 'ChatGPT', open: 'https://chatgpt.com/plugins',
    steps: [`On its Plugins page, press **+**, then **Add custom MCP server**.`, `Name it **one.solar** and paste the address under **Connection**.`,
      `Tick **I understand and want to continue**, then press **Create as a plugin**.`, 'Sign in when it asks.'],
    use: 'In a new chat, type @ and choose one.solar.',
    note: 'Add it in a browser, not in the phone app. If you don\'t see the button, your plan may not have it, or your work or school\'s ChatGPT admin has to allow it.' },
  { key: 'claude', name: 'Claude', open: 'https://claude.ai/customize/connectors',
    steps: [`On its Connectors page, press **+ Add**, then **Add custom connector**.`, `Paste the address and press **Continue**.`,
      `Name it **one.solar** and leave the sign-in choices as they are.`, `Press **Add**, then **Connect**.`],
    note: 'The free plan has room for one custom connector. On a Team or Enterprise plan, an Owner adds it first.' },
  { key: 'gemini', name: 'Gemini', open: 'https://gemini.google.com',
    steps: [`Open **Settings**, then **Connected Apps**. If it isn't there, look under **Personal Intelligence**.`, `Under Custom apps, press **Add a custom app**.`,
      'Paste the address, and sign in when it asks.'],
    note: 'Add it in a browser; it then works in the phone app too. Google asks that you are 18 or over, in the US, and have History turned on. A school account may not have it.' },
  { key: 'grok', name: 'Grok', open: 'https://grok.com/connectors',
    steps: [`On its Connectors page, press **New Connector**, then **Custom**.`, 'Paste the address, and sign in when it asks.'],
    note: 'On a Business or Enterprise plan, an admin adds it first.' },
  { key: 'perplexity', name: 'Perplexity', open: 'https://www.perplexity.ai/computer/plugins',
    steps: [`On its Plugins page, press **Add custom**, then **Add MCP connector**, then **Remote**.`, `Name it **one.solar** and paste the address under **MCP server URL**.`,
      `Under **Advanced**, set Authentication to **OAuth**. Tick the box and press **Add as plugin**.`, `On the page that opens, press **Connect**.`],
    note: 'If you don\'t see it, your plan may not have it, or your organization\'s admin has to allow it.' },
  { key: 'other', name: 'Another AI', open: '',
    steps: [`Look in its settings for **Connectors**, **Plugins**, **Apps** or **Integrations**.`, `Choose to add your own. It may be called **custom**, **remote** or **MCP server**.`,
      `Paste the address. If it asks how to sign in, choose **OAuth**. If it asks for a client ID, leave that empty.`],
    note: 'It has to be an app that takes an MCP address and lets you sign in. If it only takes an API key, it won\'t work.' },
];
/** The guides people see now: what an Admin wrote, else as they come. steps: one a line. */
const asText = (g) => ({ use: '', ...g, steps: g.steps.join('\n') });
export const standardGuide = (key) => { const g = GUIDES.find((x) => x.key === key); return g && asText(g); };
export function guidesOf(saved) {
  const list = (Array.isArray(saved?.list) ? saved.list : []).map((g) => (typeof g === 'string' ? standardGuide(g) : g)).filter((g) => g?.key && g.name);
  return list.length ? list : GUIDES.map(asText);
}
/** The list as the settings: a guide that is as it comes is only its key, and the whole list as it comes is nothing. */
export function guideSettings(guides) {
  const FIELDS = ['name', 'open', 'steps', 'use', 'note'];
  const list = guides.map((g) => { const s = standardGuide(g.key); return s && FIELDS.every((f) => s[f] === g[f]) ? g.key : Object.fromEntries(['key', ...FIELDS].map((f) => [f, g[f] || ''])); });
  return JSON.stringify(list) === JSON.stringify(GUIDES.map((g) => g.key)) ? {} : { list };
}

const PICK = 'onesolar:ai-guide';   // the app this person looked at last, in this browser
const picked = (guides) => { let k = ''; try { k = localStorage.getItem(PICK); } catch {} return guides.find((g) => g.key === k) || guides[0]; };

const lineHtml = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
export const guideHtml = (g) => `<ol class="ai-steps">${g.steps.split('\n').filter((s) => s.trim()).map((s) => `<li>${lineHtml(s)}</li>`).join('')}</ol>
  ${/^https:\/\//i.test(g.open) ? `<p><a class="btn" href="${esc(g.open)}" target="_blank" rel="noopener noreferrer">Open ${esc(g.name)} ↗</a></p>` : ''}
  ${g.note ? `<p class="muted small">${esc(g.note)}</p>` : ''}`;
const useHtml = (g) => `${g.use ? `${esc(g.use)} ` : ''}Ask: "Who am I on one.solar?" It should answer with your name.`;

/** The four steps, from copying the address to the first question. address: the HTML of its box. guides: guidesOf(the settings). */
export function connectSteps(address, guides) {
  const g = picked(guides);
  return `<ol class="ai-do">
    <li><h3>Copy one.solar's address</h3>${address}</li>
    <li><h3>Add it to your AI</h3>
      <fieldset class="ai-pick"><legend>Which AI do you use?</legend>${guides.map((x) => `<label><input type="radio" name="ai-guide" value="${esc(x.key)}"${x === g ? ' checked' : ''}><span>${esc(x.name)}</span></label>`).join('')}</fieldset>
      <div data-guide aria-live="polite">${guideHtml(g)}</div></li>
    <li><h3>Choose what it may do</h3><p>one.solar opens and shows which app is asking. Pick a level and press <strong>Allow</strong>. Read only is a good start.</p></li>
    <li><h3>Try it</h3><p data-guide-use>${useHtml(g)}</p></li></ol>`;
}
export function bindGuides(el, guides) {
  el.querySelectorAll('[name="ai-guide"]').forEach((r) => r.addEventListener('change', () => {
    try { localStorage.setItem(PICK, r.value); } catch {}
    const g = guides.find((x) => x.key === r.value);
    el.querySelector('[data-guide]').innerHTML = guideHtml(g);
    el.querySelector('[data-guide-use]').innerHTML = useHtml(g);
  }));
}
