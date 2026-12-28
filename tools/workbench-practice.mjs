/**
 * Try Workbench by hand with a made-up team and its work, as a member, a lead, an Admin or a guest, without signing in.
 *
 *   npm run workbench:practice "C:\path\to\car.glb"     → http://localhost:5233/projects/
 *
 * The path is the 3D car for the first page. It's read from where it is and never copied here (the repository is public);
 * without one, the page shows the Spaces only. It's the practice copy (npm run dev:fake) with the people and work in
 * workbench-practice-page.js, and a switch at the top. Nothing in it is real, and the real database can't be reached
 * (tools/dev-server.mjs). "Start over" on the switch makes everything new again.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

const said = process.argv.slice(2).filter((a) => !/^--(port=|fake$)/.test(a)).map((a) => a.replace(/^--model=/, ''))[0] || process.env.npm_config_model;
const model = said && resolve(said);
if (model && !existsSync(model)) {
  console.error(`There is no file at ${model}. Check the path to the 3D car (a .glb file), or leave it out.`);
  process.exit(1);
}
if (!process.argv.some((a) => a.startsWith('--port='))) process.argv.push('--port=5233');
process.argv.push('--fake');
globalThis.practiceFiles = model ? { '/__practice/car.glb': model } : {};
globalThis.practiceMore = `<script type="module" src="/tools/workbench-practice-page.js"${model ? ' data-car="/__practice/car.glb"' : ''}></script>\n`;
await import('./dev-server.mjs');
console.log(`Workbench practice: open /projects/ on that address.${model ? '' : ' (No 3D car: give the path to its .glb file to see it.)'}`);
