/**
 * Try GatorWire's team wiring as different people, without signing in: asking for access, giving it, and editing.
 *
 *   npm run gatorwire:practice        → http://localhost:5232/gatorwire/
 *
 * It's the practice copy (npm run dev:fake) with a made-up Car 5 and a switch at the bottom left. Nothing here is real, and
 * the real database can't be reached (tools/dev-server.mjs). "Start over" on the switch makes everything new again.
 */
if (!process.argv.some((a) => a.startsWith('--port='))) process.argv.push('--port=5232');
process.argv.push('--fake');
globalThis.practiceMore = '<script type="module" src="/tools/gatorwire-practice-page.js"></script>\n';
await import('./dev-server.mjs');
console.log('GatorWire practice: open /gatorwire/ on that address.');
