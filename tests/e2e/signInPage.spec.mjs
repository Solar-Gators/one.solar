/**
 * An Admin changes the sign-in page: picture, title and links; signed-out people and the Alumni page see it; and it goes back to the standard one.
 * What the settings may hold, and who may change them, is in tests/signInPage.test.mjs.
 */
import { test, expect } from '@playwright/test';
import { watch, open, signUp, signOut, sql, pause } from './helpers.mjs';

/** A made-up photo with a name of its own: a blue field with an orange sun in the right third. */
const photo = (page) => page.evaluate(() => {
  const c = Object.assign(document.createElement('canvas'), { width: 2400, height: 1500 }), g = c.getContext('2d');
  g.fillStyle = '#2b6ea6'; g.fillRect(0, 0, 2400, 1000);
  g.fillStyle = '#3f7d4c'; g.fillRect(0, 1000, 2400, 500);
  g.fillStyle = '#f5a04c'; g.beginPath(); g.arc(1900, 500, 220, 0, 7); g.fill();
  return c.toDataURL('image/png').split(',')[1];
});
/** Pictures of the pages, only when SHOTS names a folder. tall: all of a long page at once. */
async function shot(page, name, { tall = false } = {}) {
  if (!process.env.SHOTS) return;
  if (tall) await page.setViewportSize({ width: 1280, height: 2300 });
  await pause(page, 300);
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
  if (tall) await page.setViewportSize({ width: 1280, height: 720 });
}
const shown = (page) => page.locator('.os-landing-photo img').evaluate((i) => ({ src: i.currentSrc.slice(0, 15), width: i.naturalWidth, at: getComputedStyle(i).objectPosition, alt: i.alt }));

test('an Admin changes the picture and words of the sign-in page, and takes them back', async ({ page }) => {
  const problems = await watch(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, '/sign-in/', '#auth-form');
  await expect(page.locator('.os-landing-title')).toHaveText('The UF Solar Gators engineering hub');
  expect(await shown(page)).toMatchObject({ width: 1400, at: '45% 60%' });
  await shot(page, 'sign-in-standard');

  await signUp(page, { name: 'Ada Admin', email: 'ada@ufl.edu', password: 'practice-pass' }, ['member', 'admin']);
  await open(page, '/admin/#/admin/text', '#signin-title');
  // read from the page around it: the frame runs no scripts
  const inside = (sel) => page.locator('.si-frame iframe').evaluate((f, q) => [...f.contentDocument.querySelectorAll(q)].map((x) => (x.checkVisibility() ? x.textContent : 'hidden')), sel);
  await expect.poll(() => inside('.os-landing-title')).toEqual(['The UF Solar Gators engineering hub']);
  await expect(page.locator('[data-standard-of]:visible')).toHaveCount(0);   // nothing of its own yet
  for (const shade of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme: shade });
    await page.locator(`[data-shade="${shade}"]`).click();
    await shot(page, `settings-standard-${shade}`, { tall: true });
  }
  await page.emulateMedia({ colorScheme: 'light' });
  await page.locator('[data-shade="light"]').click();

  // what isn't a picture is refused; a picture is made smaller, and aimed
  await page.setInputFiles('#signin-file', { name: 'drawing.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') });
  await expect(page.locator('.si-note')).toContainText('isn\'t a PNG, JPG or WebP');
  await page.setInputFiles('#signin-file', { name: 'track.png', mimeType: 'image/png', buffer: Buffer.from(await photo(page), 'base64') });
  await expect.poll(() => page.locator('[data-photo]').evaluate((i) => i.naturalWidth)).toBe(1600);
  // dropped, and pasted
  const give = (how, side) => page.evaluate(async ([kind, px]) => {
    const c = Object.assign(document.createElement('canvas'), { width: px, height: px / 2 });
    c.getContext('2d').fillRect(0, 0, px, px / 2);
    const data = new DataTransfer();
    data.items.add(new File([await new Promise((ok) => c.toBlob(ok, 'image/png'))], 'given.png', { type: 'image/png' }));
    const on = { bubbles: true, cancelable: true };
    if (kind === 'paste') document.body.dispatchEvent(new ClipboardEvent('paste', { ...on, clipboardData: data }));
    else for (const t of ['dragover', 'drop']) document.querySelector('[data-drop]').dispatchEvent(new DragEvent(t, { ...on, dataTransfer: data }));
  }, [how, side]);
  const wide = () => page.locator('[data-photo]').evaluate((i) => i.naturalWidth);
  await give('drop', 900);
  await expect.poll(wide).toBe(900);
  await give('paste', 1000);
  await expect.poll(wide).toBe(1000);
  await page.setInputFiles('#signin-file', { name: 'track.png', mimeType: 'image/png', buffer: Buffer.from(await photo(page), 'base64') });
  await expect.poll(wide).toBe(1600);
  const box = await page.locator('[data-photo]').boundingBox();
  await page.locator('[data-photo]').click({ position: { x: box.width * 0.8, y: box.height * 0.3 } });
  await page.fill('#signin-alt', 'The sun over the track');
  await page.fill('#signin-title', 'Our <b>workshop</b>');
  await page.fill('#signin-text', 'Everything the team builds, in one place.');
  await page.locator('[data-link="2"] [data-do="-1"]').click();   // Alumni before the wiki
  await page.locator('[data-link-add]').click();
  await page.locator('[data-link="3"] [data-of="name"]').fill('Shop');
  await page.locator('[data-link="3"] [data-of="href"]').fill('javascript:alert(1)');
  await expect.poll(() => inside('.os-landing-title')).toEqual(['Our <b>workshop</b>']);
  expect((await inside('.os-landing-links a')).slice(0, 3)).toEqual(['Solar Gators website', 'Alumni', 'Team wiki']);
  await page.locator('#text-form [type="submit"]').click();
  await expect(page.locator('#text-errors')).toContainText('The address of "Shop"');
  await page.locator('[data-link="3"] [data-of="href"]').fill('example.org/shop');
  await page.locator('[data-screen="phone"]').click();
  await expect.poll(() => inside('.os-landing-photo')).toEqual(['hidden']);
  await shot(page, 'settings-phone-preview', { tall: true });
  await page.locator('[data-screen="laptop"]').click();
  for (const shade of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme: shade });
    await page.locator(`[data-shade="${shade}"]`).click();
    await shot(page, `settings-changed-${shade}`, { tall: true });
  }
  await page.locator('#text-form [type="submit"]').click();
  await expect(page.locator('.os-toast').last()).toContainText('saved');
  const kept = (await sql(page, `select value -> 'signIn' as s from app_settings where key = 'appearance'`))[0].s;
  expect(kept).toMatchObject({ alt: 'The sun over the track', x: 80, y: 30, links: [{ name: 'Solar Gators website' }, { name: 'Alumni' }, { name: 'Team wiki' }, { name: 'Shop', href: 'https://example.org/shop' }] });

  // signed out
  await signOut(page);
  await expect(page.locator('.os-landing-title')).toHaveText('Our <b>workshop</b>');
  await expect.poll(() => shown(page)).toMatchObject({ width: 1600, at: '80% 30%', alt: 'The sun over the track' });
  await expect(page.locator('.os-landing-links a').last()).toHaveAttribute('href', 'https://example.org/shop');
  await shot(page, 'sign-in-changed');
  await page.emulateMedia({ colorScheme: 'dark' });
  await shot(page, 'sign-in-changed-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 375, height: 667 });
  await expect(page.locator('.os-landing-photo')).toBeHidden();
  await expect(page.locator('#auth-form [type="submit"]')).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await shot(page, 'sign-in-changed-phone');
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, '/sgaa/', '.hero');
  await expect.poll(() => page.locator('.hero img').evaluate((i) => i.naturalWidth)).toBe(1600);
  await shot(page, 'alumni-changed');

  // the picture is gone: the standard one, and signing in works
  await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('fake-picture:')).forEach((k) => localStorage.setItem(k, 'data:image/jpeg;base64,AAAA')));
  await open(page, '/sign-in/', '#auth-form');
  await expect.poll(() => shown(page)).toMatchObject({ width: 1400, at: '45% 60%', alt: 'Flare, the Solar Gators\' solar car, on track' });
  await page.fill('#l-email', 'ada@ufl.edu');
  await page.fill('#l-pass', 'practice-pass');
  await page.locator('#auth-form [type="submit"]').click();
  await expect(page.locator('#auth-form')).toHaveCount(0);

  // and back to the standard ones: nothing is left in the settings
  await open(page, '/admin/#/admin/text', '#signin-title');
  for (const what of ['picture', 'title', 'text', 'links']) await page.locator(`[data-standard-of="${what}"]`).click();
  await page.locator('#text-form [type="submit"]').click();
  await expect(page.locator('.os-toast').last()).toContainText('saved');
  expect((await sql(page, `select value ? 'signIn' as s from app_settings where key = 'appearance'`))[0].s).toBe(false);
  // (the preview runs no scripts, Playwright's recorder tries one in every frame: with trace off there is none of these)
  expect(problems.filter((p) => !/Blocked script execution in 'about:srcdoc'/.test(p))).toEqual([]);
});

/** Made-up logos: [width, height, what is drawn]. */
const mark = (w, h, ink, extra = '') => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${extra}<circle cx="${h / 2}" cy="${h / 2}" r="${h * 0.4}" fill="#f56e1e"/>${w > h ? `<rect x="${h * 1.1}" y="${h * 0.3}" width="${w - h * 1.3}" height="${h * 0.4}" fill="${ink}"/>` : `<rect x="${w * 0.4}" y="${h * 0.1}" width="${w * 0.2}" height="${h * 0.8}" fill="${ink}"/>`}</svg>`)}`;
const LOGOS = { wide: mark(1400, 100, '#0a2540'), square: mark(200, 200, '#0a2540'), light: mark(500, 120, '#ffffff') };

test('the sign-in page and its preview have the logo of Logo & accent, and the standard one when it is gone', async ({ page }) => {
  const problems = await watch(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await signUp(page, { name: 'Ada Admin', email: 'ada@ufl.edu', password: 'practice-pass' }, ['member', 'admin']);
  const keep = async (logo) => {   // (not helpers' sql(): that one waits until the sign-in page is left)
    await page.waitForFunction(() => typeof window.fakeSql === 'function');
    await page.evaluate((l) => window.fakeSql(`update app_settings set value = value || jsonb_build_object('logo', $1::text) where key = 'appearance'`, [l]), logo);
  };
  const brand = () => page.evaluate(() => {
    const doc = document.querySelector('.si-frame iframe')?.contentDocument || document;
    const [link, tile, img] = ['.os-landing-brand', '.os-landing-logo', '.os-landing-logo img'].map((s) => doc.querySelector(s));
    const [t, i] = [tile, img].map((x) => x.getBoundingClientRect());
    return { own: img.dataset.standard !== undefined, seen: getComputedStyle(link).visibility, white: getComputedStyle(tile).backgroundColor === 'rgb(255, 255, 255)',
      high: Math.round(t.height), fits: i.left >= t.left && i.right <= t.right && i.width <= 200, wide: Math.round(i.width) };
  });
  const should = { wide: { own: true, white: true, wide: 200 }, square: { own: true, white: true, wide: 24 }, light: { own: true, white: false, wide: 100 } };
  await sql(page, `insert into app_settings (key, value) values ('appearance', '{}') on conflict do nothing`);
  await keep(LOGOS.light);
  await open(page, '/admin/#/admin/text', '#signin-title');
  await expect.poll(brand).toMatchObject({ ...should.light, seen: 'visible' });
  await signOut(page);
  for (const [name, logo] of Object.entries(LOGOS)) {
    await keep(logo);
    await open(page, '/sign-in/', '#auth-form');
    await expect.poll(brand, name).toMatchObject({ ...should[name], seen: 'visible', high: 36, fits: true });
    await shot(page, `sign-in-logo-${name}`);
  }
  await page.setViewportSize({ width: 375, height: 667 });
  await keep(LOGOS.wide);
  await open(page, '/sign-in/', '#auth-form');
  await expect.poll(brand).toMatchObject({ ...should.wide, seen: 'visible', fits: true });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
  await shot(page, 'sign-in-logo-wide-phone');
  await keep('data:image/png;base64,AAAA');
  await open(page, '/sign-in/', '#auth-form');
  await expect.poll(brand).toMatchObject({ own: false, seen: 'visible', white: true });
  await expect.poll(() => page.locator('.os-landing-logo img').evaluate((i) => i.naturalWidth)).toBe(800);
  await page.fill('#l-email', 'ada@ufl.edu');
  await page.fill('#l-pass', 'practice-pass');
  await page.locator('#auth-form [type="submit"]').click();
  await expect(page.locator('#auth-form')).toHaveCount(0);
  expect(problems.filter((p) => !/Blocked script execution in 'about:srcdoc'/.test(p))).toEqual([]);
});
