// The first run, in a real browser: Kiyoku says which folders hold images, the
// person chooses, the library fills. macOS and its index are stand-ins.
import { chromium } from '@playwright/test';
import { createServer } from '../src/server.js';
import { copyFile, mkdtemp, rm, mkdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import { statSync } from 'node:fs';
import sharp from 'sharp';

const appRoot = path.resolve(import.meta.dirname, '..');
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}) });

async function start(check, { index, answers = async () => 'ready', picker = true } = {}) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'kiyoku-found-'))), home = path.join(root, 'home'), files = [];
  let hue = 0;
  for (const [folder, count] of [['Desktop', 2], ['Downloads', 1], ['Documents/Refs', 24]]) {
    await mkdir(path.join(home, folder), { recursive: true });
    for (let i = 0; i < count; i++) { const file = path.join(home, folder, `${path.basename(folder)} ${i}.png`); files.push(file); await sharp({ create: { width: 60, height: 40, channels: 3, background: `hsl(${hue += 13}, 60%, 55%)` } }).png().toFile(file); }
  }
  const mac = { settings: 0, chosen: null, asked: [] };
  const fixture = createServer({ appRoot, paths: { collections: root, inbox: path.join(root, 'Inbox'), home }, loadConfig: () => ({ collection: 'test' }), saveSettings() {}, ...(picker ? { chooseFolder: async ({ many }) => { mac.asked.push(many); return mac.chosen; } } : {}), folderCheck: answers, openPrivacySettings: async () => { mac.settings++; }, index: index?.(files) ?? null });
  await fixture.ready;
  const server = fixture.app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
  const page = await browser.newPage({ baseURL: `http://127.0.0.1:${server.address().port}`, viewport: { width: 1280, height: 900 } }); page.setDefaultTimeout(15000);
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  try { await page.goto('/'); await check(page, { fixture, home, mac }); assert.deepEqual(errors, []); }
  finally { await page.close(); await fixture.close(); server.closeAllConnections(); server.close(); await rm(root, { recursive: true, force: true }); }
}
const focused = (page) => page.evaluate(() => document.activeElement.id);
const heading = (page, name) => page.getByRole('heading', { name, exact: true }).waitFor();
const buttons = (page) => page.locator('#found button:visible').allTextContents();
const add = (page) => page.locator('#found-add');
const option = (page, name, place = '#empty-options') => page.locator(place).getByRole('button', { name });
const options = (page, place) => page.locator(`${place} button:visible > span > span:first-child`).allTextContents();
const ALL = ['Find images automatically', 'Add folders', 'Add individual images'];
const shot = (page, name) => page.screenshot({ path: path.join(tmpdir(), `kiyoku-found-${name}.png`) });

let release; const held = new Promise((resolve) => { release = resolve; });
const whole = start(async (page, { home, fixture, mac }) => {
  await heading(page, 'Add images to your library'); await page.locator('#empty-note').getByText('Your images stay where they are.', { exact: true }).waitFor(); assert.deepEqual(await options(page, '#empty-options'), ALL);
  assert.equal(await page.locator('dialog[open]').count(), 0, 'nothing opens by itself');
  assert.ok(await page.locator('#empty-state').evaluate((el) => el.getBoundingClientRect().bottom < innerHeight * 0.7), 'at the top, not under an empty grid');
  await shot(page, 'empty');
  await option(page, ALL[0]).focus(); await page.keyboard.press('Enter');
  await heading(page, 'Searching for images…'); assert.equal(await focused(page), 'found-title');
  await page.waitForFunction(() => document.getElementById('found-bar').value === 2);
  assert.deepEqual(await page.evaluate(() => [document.getElementById('found-bar').value, document.getElementById('found-bar').max >= 3, document.getElementById('found-count').textContent]), [2, true, '3 images found in 2 folders']);
  assert.deepEqual(await buttons(page), ['Stop search']); await page.waitForTimeout(350); await shot(page, 'looking');
  // Stopping goes back to the options, and a late answer changes nothing.
  await page.getByRole('button', { name: 'Stop search', exact: true }).click(); await page.locator('#found-options').waitFor(); assert.deepEqual(await options(page, '#found'), ALL);
  await option(page, ALL[0], '#found').click();
  release(); await heading(page, 'Choose folders to add'); assert.equal(await page.locator('#found-note').textContent(), 'We found 27 new images across 3 folders. Select the folders you’d like to include in your library.'); assert.deepEqual(await buttons(page), ['Add selected folders', 'Cancel']);
  assert.deepEqual(await page.locator('#found-folders label').evaluateAll((rows) => rows.map((row) => [row.textContent, row.querySelector('input').checked])), [['Desktop2', true], ['Downloads1', true], ['Documents / Refs24', false]]);
  assert.deepEqual(await page.locator('#found-folders h3').allTextContents(), ['This Mac']);
  const box = await page.locator('#found').boundingBox(); assert.ok(Math.abs(box.y + box.height / 2 - 450) < 2 && Math.abs(box.x + box.width / 2 - 640) < 2, 'in the middle');
  assert.ok(await page.locator('#found').evaluate((el) => el.scrollWidth <= el.clientWidth && [...el.querySelectorAll('*')].every((child) => getComputedStyle(child).outlineColor !== 'rgb(0, 95, 204)')));
  await page.waitForTimeout(350); await shot(page, 'list');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await page.waitForTimeout(400); await shot(page, 'list-dark'); await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  const box3 = page.locator('#found-folders input'); for (let i = 0; i < 3; i++) await page.keyboard.press('Tab');
  await page.keyboard.press('Space'); assert.ok(await box3.nth(2).isChecked());
  for (let i = 0; i < 3; i++) await box3.nth(i).uncheck(); assert.ok(await add(page).isDisabled());
  await box3.nth(2).check(); await box3.nth(0).check();
  await add(page).focus(); await page.keyboard.press('Enter'); await page.locator('#found').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => App.state.images.length === 26); await page.locator('#empty-state').waitFor({ state: 'hidden' });
  assert.deepEqual(fixture.store.cache.sources.map((source) => source.path).sort(), [path.join(home, 'Desktop'), path.join(home, 'Documents', 'Refs')]);
  // From Add, only what is not in the library yet.
  await page.locator('#add-open').click(); await heading(page, 'Add images to your library'); assert.deepEqual(await options(page, '#found'), ALL); await page.waitForTimeout(350); await shot(page, 'start');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await page.waitForTimeout(400); await shot(page, 'start-dark'); await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
  await option(page, ALL[0], '#found').click();
  await heading(page, 'Choose folders to add'); assert.deepEqual(await page.locator('#found-folders label').allTextContents(), ['Downloads1']);
  await page.keyboard.press('Escape'); await page.locator('#found').waitFor({ state: 'hidden' });
  await fixture.sources.add(path.join(home, 'Downloads')); await page.waitForFunction(() => App.state.images.length === 27);
  await page.locator('#add-open').click(); await option(page, ALL[0], '#found').click(); await heading(page, 'No new images found'); assert.ok(await add(page).isHidden()); assert.deepEqual(await options(page, '#found'), ALL.slice(1));
  // Nothing chosen in the Mac's window: the options are still there. Then one image, where it is.
  await option(page, ALL[2], '#found').click(); while (!mac.asked.length) await page.waitForTimeout(20); await page.waitForTimeout(100); assert.ok(await page.locator('#found').isVisible());
  const loose = path.join(home, 'Loose.png'); await sharp({ create: { width: 60, height: 40, channels: 3, background: 'teal' } }).png().toFile(loose); mac.chosen = [loose];
  await option(page, ALL[2], '#found').click(); await page.locator('#found').waitFor({ state: 'hidden' }); await page.waitForFunction(() => App.state.images.length === 28);
  await page.locator('#activity').getByText(/images? added$/).waitFor(); assert.deepEqual(mac.asked, ['images', 'images']); assert.equal(fixture.store.images.find((image) => image.originalName === 'Loose.png').sourcePath, loose);
  await page.locator('#add-open').click(); await option(page, ALL[2], '#found').click(); await page.locator('#activity').getByText('This image is already in your library', { exact: true }).waitFor();
  // A folder with a copy under another name, and one new image.
  const more = path.join(home, 'More'); await mkdir(more); await copyFile(loose, path.join(more, 'copy.png')); await sharp({ create: { width: 60, height: 40, channels: 3, background: 'navy' } }).png().toFile(path.join(more, 'navy.png')); mac.chosen = [more];
  await page.locator('#activity').waitFor({ state: 'hidden' }); await page.locator('#add-open').click(); await option(page, ALL[1], '#found').click();
  await page.locator('#activity').getByText('1 image added. 1 was already in your library.', { exact: true }).waitFor(); assert.equal(await page.evaluate(() => App.state.images.length), 29);
}, { index: (files) => ({ images: async ([place]) => { if (place.endsWith('/Documents')) await held; return files.filter((file) => file.startsWith(`${place}/`)).map((file) => ({ file, size: statSync(file).size })); }, named: async () => [] }) });

// The index does not answer: the usual folders are still there. macOS then
// keeps one of them closed, and the page says so.
const closed = start(async (page, { mac }) => {
  await option(page, ALL[0]).click(); await heading(page, 'Choose folders to add'); assert.equal(await page.locator('#found-note').textContent(), 'Select the folders you’d like to include in your library.');
  assert.deepEqual(await page.locator('#found-folders label').allTextContents(), ['Desktop', 'Downloads']);
  assert.ok(await add(page).isEnabled()); await add(page).click();
  await page.getByText('macOS is not letting Kiyoku open Desktop and Downloads.', { exact: true }).waitFor(); await shot(page, 'refused');
  assert.deepEqual(await options(page, '#empty-options'), ALL.slice(1));
  await page.getByRole('button', { name: 'Open System Settings', exact: true }).click(); while (!mac.settings) await page.waitForTimeout(20);
}, { index: () => ({ images: async () => { throw new Error('off'); }, named: async () => [] }), answers: async () => 'refused' });

// Two disks: each has its own heading, and a folder says what its name does not.
const disks = start(async (page) => {
  await page.route('**/api/folders/found', (route) => route.fulfill({ json: { counted: true, skipped: ['Old disk'], total: { images: 8300, folders: 7 }, folders: [
    ...[['Desktop', '', 20, true], ['Downloads', '', 30, true], ['Documents / Studio', '89% also in Library / Archive', 4200], ['Documents / Clients', '100% also in Library / Archive', 3900], ['Documents / Work', '', 1100], ['Documents / Notes', '', 61]].map(([name, note, count, on = false]) => ({ path: `/m/${name}`, drive: null, name, note, count, on })),
    ...[['Images', '100% already in Kiyoku', 90, true], ['Archive', '16% already in Kiyoku', 7000]].map(([name, note, count, have = false]) => ({ path: `/d/${name}`, drive: 'Library', name, note, count, have, on: false })),
  ] } }));
  await option(page, ALL[0]).click(); await heading(page, 'Choose folders to add');
  assert.deepEqual(await page.locator('#found-folders section').evaluateAll((all) => all.map((one) => [one.querySelector('h3').textContent, one.querySelectorAll('label').length])), [['This Mac', 6], ['LibraryExternal drive', 1]]);
  assert.equal(await page.locator('.find__folder-note').first().textContent(), '89% also in Library / Archive'); await page.getByText('Kiyoku couldn’t look in Old disk.', { exact: true }).waitFor();
  await page.getByRole('checkbox', { name: /^Archive/ }).check(); assert.equal(await page.getByRole('checkbox', { name: /^Images/ }).count(), 0, 'nothing to add, no switch'); assert.match(await page.locator('#found-note').textContent(), /^We found 8,300 new images across 7 folders\./);
  assert.ok(await page.locator('#found').evaluate((el) => el.scrollWidth <= el.clientWidth)); await page.waitForTimeout(350); await shot(page, 'disks');
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; }); await page.waitForTimeout(400); await shot(page, 'disks-dark');
}, { index: () => ({ images: async () => [], named: async () => [] }) });

// Without an index there is nothing to find, only folders and images to choose.
const plain = start(async (page, { home, mac }) => {
  await heading(page, 'Add images to your library'); assert.deepEqual(await options(page, '#empty-options'), ALL.slice(1));
  mac.chosen = [path.join(home, 'Documents', 'Refs'), path.join(home, 'Desktop')];
  await option(page, ALL[1]).click(); await page.waitForFunction(() => App.state.images.length === 26); assert.deepEqual(mac.asked, ['folders']);
});
// Without the Mac's window either, a path is typed, and images go to the Inbox: nothing says they stay.
const other = start(async (page) => {
  assert.ok(await page.locator('#empty-note').isHidden()); await page.locator('#add-open').click(); await page.locator('#found[open]').waitFor(); assert.ok(await page.locator('#found-note').isHidden());
  await option(page, ALL[1], '#found').click(); await page.locator('#settings-dialog[open]').waitFor(); await page.locator('#found').waitFor({ state: 'hidden' });
}, { picker: false });
try { await Promise.all([whole, closed, disks, plain, other]); console.log('Found checks passed.'); } finally { await browser.close(); }
