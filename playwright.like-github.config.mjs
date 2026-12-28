/**
 * A practice run on your own computer that is more like GitHub: wider letters (its Linux fonts take more room), a slower
 * processor and no graphics card. Faults that otherwise show up only there often show up here.
 *
 *   npm run test:like-github -- phone projects     name the files you touched; all of them take over two hours
 *
 * It's an imitation: passing here doesn't replace the run on GitHub. tests/e2e/helpers.mjs (watch) does the letters and the
 * slowing down. PW_PORT=5210 uses another port, SLOW=4 slows down more (2 is the usual).
 */
import base from './playwright.config.mjs';

process.env.LIKE_GITHUB = '1';
const port = Number(process.env.PW_PORT) || 5198;

export default {
  ...base,
  timeout: 180_000,   // slower on purpose
  outputDir: 'test-results/like-github',
  use: {
    ...base.use,
    baseURL: `http://localhost:${port}`,
    launchOptions: { args: ['--disable-gpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] },
  },
  webServer: { ...base.webServer, command: `node tools/dev-server.mjs --fake --port=${port}`, url: `http://localhost:${port}/`, timeout: 60_000 },
};
