// First run and free recognition, in a real browser with stand-ins for macOS.
// Runs beside the other browser checks on a library of its own.
import { chromium } from '@playwright/test';
import { createServer } from '../src/server.js';
import { mkdtemp, rm, mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import sharp from 'sharp';

const appRoot = path.resolve(import.meta.dirname, '..');
const root = await realpath(await mkdtemp(path.join(tmpdir(), 'kiyoku-setup-browser-')));
const home = path.join(root, 'home'), desktop = path.join(home, 'Desktop'), downloads = path.join(home, 'Downloads');
await mkdir(desktop, { recursive: true }); await mkdir(downloads);
const paint = (folder, name, hue) => sharp({ create: { width: 900, height: 700, channels: 3, background: `hsl(${hue}, 60%, 55%)` } }).png().toFile(path.join(folder, name));
await Promise.all([paint(desktop, 'one.png', 10), paint(desktop, 'two.png', 120), paint(downloads, 'three.png', 240)]);

const mac = { asked: [], answers: new Map(), settings: 0, hold: null };
const folderCheck = (place, { signal }) => new Promise((resolve, reject) => {
  mac.asked.push(place); mac.answers.set(place, resolve); signal.addEventListener('abort', () => reject(new Error('ended')), { once: true });
});
const answer = async (page, place, value) => { while (!mac.answers.has(place)) await page.waitForTimeout(20); const reply = mac.answers.get(place); mac.answers.delete(place); reply(value); };
// One is an invoice in a screenshot; two shows a person; three has nothing.
const recognise = async (items) => {
  if (mac.hold) await mac.hold;
  return items.map(({ id, original }) => ({ id, text: original.endsWith('one.png') ? 'Zanzibar invoice\nTotal 42' : '', tags: original.endsWith('one.png') ? ['screenshot'] : original.endsWith('two.png') ? ['person'] : [] }));
};
const fixture = createServer({ 
  appRoot, paths: { collections: root, inbox: path.join(root, 'Inbox'), home },
  loadConfig: () => ({ collection: 'test' }),
  saveSettings() {},
  folderCheck, recognise, openPrivacySettings: async () => { mac.settings++; },
});
await fixture.ready;

// The welcome tour carries on while macOS waits for an answer.
async function checkFolders(page) {
  await page.locator('#welcome').waitFor(); await page.locator('#welcome-next').click();
  assert.match(await page.locator('#welcome-macos').textContent(), /You can carry on here/);
  const row = (name) => page.locator('#welcome-suggestions li').filter({ has: page.locator('strong', { hasText: new RegExp(`^${name}$`) }) });
  await row('Desktop').getByRole('button').click();
  await row('Desktop').getByText('Awaiting permission').waitFor();
  await row('Downloads').getByRole('button').click();
  assert.equal((await page.request.get('/api/state')).status(), 200, 'the app still answers');
  await answer(page, desktop, 'refused');
  await row('Desktop').getByText('Folder access denied by macOS').waitFor();
  await answer(page, downloads, 'ready'); await row('Downloads').getByText('Added · 1').waitFor();
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-welcome-refused.png') });
  await page.setViewportSize({ width: 390, height: 800 });
  assert.ok(await page.evaluate(() => { const list = document.querySelector('#welcome-suggestions'); return list.scrollWidth <= list.clientWidth && document.querySelector('#welcome').scrollWidth <= document.querySelector('#welcome').clientWidth; }), 'a refused folder fits a phone');
  await page.setViewportSize({ width: 1280, height: 900 });
  await row('Desktop').getByRole('button', { name: 'Open System Settings' }).click();
  while (!mac.settings) await page.waitForTimeout(20);
  let release; mac.hold = new Promise((resolve) => { release = resolve; });
  await row('Desktop').getByRole('button', { name: 'Try again with Desktop' }).click(); await answer(page, desktop, 'ready');
  await row('Desktop').getByText('Added · 2').waitFor();
  await page.locator('#welcome-next').click(); await page.getByText('Already working, for free').waitFor();
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-welcome-free.png') });
  await page.locator('#welcome-next').click(); await page.locator('#welcome').waitFor({ state: 'hidden' });
  // A search says what is left to read, and stops saying it.
  await page.locator('#search-input').fill('zebra'); await page.getByText(/^Still reading \d images?, so more may turn up\.$/).waitFor();
  release(); mac.hold = null; await page.locator('#reading-left').waitFor({ state: 'hidden' }); await page.locator('#search-input').fill('');
}

async function checkSearch(page) {
  const box = page.locator('#search-input');
  await page.waitForFunction(() => App.state.images.length === 3 && App.allAttributes().length === 2);
  await box.fill('zanzi'); await page.waitForFunction(() => App.visibleIds().length === 1);
  const id = await page.evaluate(() => App.visibleIds()[0]);
  // A description that has the word comes before text that has it.
  assert.ok(await page.evaluate((first) => {
    const other = App.state.images.find((image) => image.id !== first).id; App.state.descriptions[other] = { text: 'A zanzibar beach' };
    const [best] = App.visibleIds(); delete App.state.descriptions[other]; return best === other;
  }, id));
  await box.fill('person'); await page.waitForFunction(() => App.visibleIds().length === 1);
  await box.press('Escape'); await page.waitForFunction(() => App.visibleIds().length === 3);

  await page.evaluate((one) => Detail.open(one), id);
  await page.locator('#detail-info-toggle').click(); await page.locator('#detail-text-section summary').waitFor();
  assert.ok(await page.locator('#detail-text').isHidden(), 'closed until asked for');
  // It folds open and shut through the heights between, and shut leaves nothing
  // behind. Slowed down, so a computer that draws few frames sees them too.
  const slow = await page.addStyleTag({ content: 'details::details-content { transition-duration: 1.5s !important; }' });
  const fold = () => page.evaluate(async () => {
    const section = document.getElementById('detail-text-section'), heights = [section.offsetHeight], began = performance.now();
    section.querySelector('summary').click();
    while (performance.now() - began < 2200) { await new Promise(requestAnimationFrame); heights.push(section.offsetHeight); }
    return heights;
  });
  const opening = await fold(), closing = await fold(), between = (heights) => heights.filter((h) => h > opening[0] && h < closing[0]).length;
  await slow.evaluate((el) => el.remove());
  assert.ok(between(opening) > 2 && between(closing) > 2, `the text slides open and shut: ${between(opening)} and ${between(closing)} heights between`);
  assert.equal(closing.at(-1), opening[0], 'shut is as short as it began');
  await page.locator('#detail-text-section summary').focus(); await page.keyboard.press('Enter'); await page.locator('#detail-text').waitFor();
  assert.match(await page.locator('#detail-text').innerText(), /Zanzibar invoice\nTotal 42/);
  await page.keyboard.press('Tab'); assert.equal(await page.evaluate(() => document.activeElement.id), 'detail-text', 'long text scrolls by keyboard');
  await page.evaluate(async () => { getSelection().selectAllChildren(document.querySelector('#detail-text')); await App.refresh(); });
  assert.match(await page.evaluate(() => getSelection().toString()), /Zanzibar/, 'a refresh keeps the selection');
  await page.locator('#detail-text-copy').click(); await page.getByText('Copied.', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'Zanzibar invoice\nTotal 42');
  await page.waitForTimeout(300); await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-detail-text.png') });
  // Taking the Mac's tag off is not an edit of the image's own tags.
  await page.locator('#detail-attributes .detail__tag').first().hover(); await page.getByRole('button', { name: 'Remove screenshot' }).click();
  await page.waitForFunction((one) => !App.attributesOf(one).length, id);
  assert.equal(fixture.store.cache.labels[id], undefined);
  await page.keyboard.press('Escape'); if (await page.locator('#detail-overlay').isVisible()) await page.keyboard.press('Escape');
  await page.locator('#detail-overlay').waitFor({ state: 'hidden' });
}

async function checkSettings(page) {
  await page.evaluate(() => Settings.open('library')); const toggle = page.locator('#read-toggle'); await toggle.waitFor();
  await page.getByText('All images processed').waitFor();
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-settings-mac.png') });
  // What happened is said beside the form it happened in, not below the next block.
  await page.locator('#inbox-form').evaluate((form) => form.requestSubmit()); await page.getByText('Inbox location updated.').waitFor();
  const { gap, above } = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    return { gap: box('#library-message').top - box('#inbox-form').bottom, above: parseFloat(getComputedStyle(document.querySelector('#mac-reading > h3')).marginTop) };
  });
  assert.ok(gap >= 0 && gap < 40, `the message is ${gap}px from the form`); assert.ok(above > 0, 'a later heading has room above it');
  await toggle.focus(); await page.keyboard.press('Space'); await page.getByText('Off. Existing results are retained.').waitFor();
  assert.equal(fixture.settings.snapshot().reading.on, false);
  await toggle.click(); await page.getByText('All images processed').waitFor();
  // Settings says the same about a folder as the welcome tour does.
  await page.locator('#tab-library').click(); const library = page.locator('#settings-dialog, dialog[open]').first();
  fixture.access.forget(desktop); fixture.sources.scan(fixture.store.cache.sources.find((source) => source.path === desktop).id);
  await library.getByText(/Awaiting permission/).waitFor(); await answer(page, desktop, 'refused');
  await library.getByText(/Folder access denied by macOS/).waitFor();
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-settings-refused.png') });
  assert.equal(await library.locator('.settings-list__item h4').first().evaluate((name) => getComputedStyle(name).fontWeight), '500');
  const allow = library.getByRole('button', { name: /^Open System Settings/ }); await allow.focus(); await page.evaluate(() => App.refresh());
  assert.match(await page.evaluate(() => document.activeElement.getAttribute('aria-label') ?? ''), /^Open System Settings for Desktop/, 'progress keeps the focus');
  assert.match(await page.locator('#read-status').textContent(), /^Complete · Some folders require access$/);
  const opened = mac.settings; await library.getByRole('button', { name: /^Open System Settings/ }).click();
  while (mac.settings === opened) await page.waitForTimeout(20);
  await library.getByRole('button', { name: /^Try again/ }).click(); await answer(page, desktop, 'ready');
  await library.getByText(/Folder access denied/).waitFor({ state: 'hidden' });
  await page.keyboard.press('Escape');
}

const server = fixture.app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}) });
try {
  const baseURL = `http://127.0.0.1:${server.address().port}`;
  const context = await browser.newContext({ baseURL, viewport: { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage(); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await checkFolders(page);
  await checkSearch(page);
  await checkSettings(page);
  const { images } = await (await page.request.get('/api/export?format=json')).json();
  assert.ok(images.some((image) => image.text.includes('Zanzibar')));
  assert.deepEqual(errors, []);
  console.log('Setup checks passed.');
} finally {
  await browser.close(); await fixture.close(); server.closeAllConnections(); server.close(); await rm(root, { recursive: true, force: true });
}
