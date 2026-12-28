/**
 * The Content-Security-Policy every one.solar page carries (S-6), as a <meta> tag. It limits what an
 * injected script could do: run code from anywhere but here and jsDelivr, or send data anywhere but our
 * Supabase project.
 *
 *   node tools/csp.mjs          # write the tag into every app page (after changing the policy or the URL)
 *   node tools/csp.mjs --check  # fail if a page's tag is missing or out of date (tests/site.test.mjs runs it)
 *
 * Why each part is there:
 *   script-src  'unsafe-inline'     Solar Evals and the CE Scope Map are single pages with inline scripts.
 *               'wasm-unsafe-eval'  the local fake backend (PGlite) is WebAssembly; never used on the live site.
 *               cdn.jsdelivr.net    supabase-js and ExcelJS, at exact versions.
 *   style-src   'unsafe-inline'     style="" attributes and inline <style> blocks are everywhere.
 *   img-src     https:              logos and attachment previews can be links to other sites.
 *   connect-src the Supabase project (database, sign-in, storage, Edge Functions), https and wss. PLM Vault and Workbench: also api.weather.gov.
 *   frame-src   only UF's SharePoint: Workbench shows SharePoint's own preview of a file (embedview / embed.aspx).
 * GatorWire has its own, stricter policy (gatorwireCsp below), written by npm run gatorwire.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = new URL('../', import.meta.url);
export const PAGES = ['index.html', 'account/index.html', 'connect-ai/index.html', 'help/index.html', 'inbox/index.html', 'people/index.html', 'sign-in/index.html', 'orders/index.html', 'finances/index.html', 'sponsors/index.html', 'admin/index.html', 'inventory/index.html', 'projects/index.html', 'events/index.html', 'vault/index.html', 'evals/index.html', 'scope-map/index.html'];

export function supabaseUrl() {
  const src = readFileSync(new URL('shared/config.js', ROOT), 'utf8');
  return src.match(/SUPABASE_URL\s*=\s*'([^']+)'/)[1];
}

export function cspFor(url = supabaseUrl(), more = '') {
  const host = new URL(url).host;
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://cdn.jsdelivr.net",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    `connect-src 'self' https://${host} wss://${host}${more}`,
    "worker-src 'self' blob:",
    "frame-src https://uflorida.sharepoint.com",   // SharePoint's own embedded previews (Workbench Files), laptops only
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

export const cspMeta = (url, more) => `<meta http-equiv="Content-Security-Policy" content="${cspFor(url, more)}">`;
/** PLM Vault and Workbench may read the weather for the sky around the 3D car (National Weather Service, public). */
const moreFor = (html) => (/<title>(PLM Vault|Workbench)/.test(html) ? ' https://api.weather.gov' : '');
const TAG = /[ \t]*<meta http-equiv="Content-Security-Policy"[^>]*>\r?\n/;

/** The page with the tag in place: replaced if there, otherwise right after <meta charset>. */
export function withCsp(html, url) {
  // Keeps the line's own ending (a Windows checkout has CRLF), so --check only flags a real change.
  if (TAG.test(html)) return html.replace(TAG, (m) => `${m.match(/^[ \t]*/)[0]}${cspMeta(url, moreFor(html))}${m.endsWith('\r\n') ? '\r\n' : '\n'}`);
  return html.replace(/([ \t]*)(<meta charset="utf-8">)(\r?\n)/i, (_, indent, charset, nl) => `${indent}${charset}${nl}${indent}${cspMeta(url, moreFor(html))}${nl}`);
}

/**
 * GatorWire's policy. It opens project files other people made, so no inline code runs except its own script, named by
 * its SHA-256 (code hidden in a drawing can't match). It talks to our Supabase project (the team's wiring) and frames
 * Draw.io (Edit drawing). jsDelivr is allowed only for supabase-js and what it loads (it's in orders/js/supabase.js): after
 * upgrading supabase-js, open GatorWire signed in and look in the console for a script this refuses.
 */
export function gatorwireCsp(html) {
  const inline = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/g)];
  if (inline.length !== 1) throw new Error(`gatorwire/index.html has ${inline.length} inline module scripts; expected 1`);
  // Browsers read CRLF as LF, and a Windows checkout has CRLF.
  const hash = createHash('sha256').update(inline[0][1].replace(/\r\n?/g, '\n')).digest('base64');
  const host = new URL(supabaseUrl()).host;
  const cdn = ['@supabase/', 'tslib@2.8.1/', 'iceberg-js@0.8.1/'].map((p) => `https://cdn.jsdelivr.net/npm/${p}`).join(' ');
  return [
    "default-src 'self'",
    `script-src 'self' 'sha256-${hash}' ${cdn}`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "img-src 'self' data: blob: https:",   // a drawing can link to pictures
    `connect-src 'self' https://${host} wss://${host}`,
    'frame-src https://embed.diagrams.net',
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join('; ');
}

export const gatorwireCspMeta = (html) => `<meta http-equiv="Content-Security-Policy" content="${gatorwireCsp(html)}" />`;

export function withGatorwireCsp(html) {
  const tag = gatorwireCspMeta(html);
  if (TAG.test(html)) return html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, tag);
  return html.replace(/([ \t]*)(<meta charset="utf-8" ?\/?>)(\r?\n)/i, (_, indent, charset, nl) => `${indent}${charset}${nl}${indent}${tag}${nl}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const stale = [];
  for (const page of PAGES) {
    const file = new URL(page, ROOT);
    const html = readFileSync(file, 'utf8');
    const next = withCsp(html);
    if (next === html) continue;
    if (check) stale.push(page);
    else writeFileSync(file, next);
  }
  if (check && stale.length) {
    console.error(`Content-Security-Policy missing or out of date in: ${stale.join(', ')}. Run: node tools/csp.mjs`);
    process.exit(1);
  }
  if (!check) console.log('Content-Security-Policy written to', PAGES.length, 'pages.');
}
