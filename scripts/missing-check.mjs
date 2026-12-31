// Files that moved, in a real browser: being asked once, the Missing files row,
// finding, reconnecting, undo and lookalikes. It has a library of its own and
// runs beside the other browser checks.
import { chromium } from '@playwright/test';
import { createServer } from '../src/server.js';
import { copyFile, mkdtemp, mkdir, readFile, realpath, rename, rm, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import sharp from 'sharp';

const now = new Map(); // where macOS says a file with some number is
let following = null;  // holds that answer back
const appRoot = path.resolve(import.meta.dirname, '..');
const root = await realpath(await mkdtemp(path.join(tmpdir(), 'kiyoku-missing-browser-')));
const [pictures, archive, empty] = ['Pictures', 'Archive', 'Empty'].map((name) => path.join(root, name));
await Promise.all([pictures, archive, empty].map((place) => mkdir(place)));
const paint = (file, seed) => {
  const spots = Array.from({ length: 9 }, (_, i) => `<circle cx="${(i * 137 + seed * 53) % 800}" cy="${(i * 211 + seed * 97) % 600}" r="${60 + ((i * 37 + seed * 11) % 120)}" fill="hsl(${(seed * 50 + i * 38) % 360} 65% ${30 + ((i * 17) % 50)}%)"/>`).join('');
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${800 + seed * 20}" height="600"><rect width="100%" height="100%" fill="hsl(${seed * 50} 30% 80%)"/>${spots}</svg>`)).png().toFile(file);
};
await Promise.all([...Array.from({ length: 6 }, (_, i) => paint(path.join(pictures, `image-${i}.png`), i)), paint(path.join(archive, 'stranger.png'), 11)]);
let choice = archive;
const fixture = createServer({ appRoot, paths: { collections: root, inbox: path.join(root, 'Inbox'), home: path.join(root, 'home') }, loadConfig: () => ({ collection: 'test' }), saveSettings() {}, chooseFolder: async () => choice, whereNow: async (refs) => { await following; return refs.map(({ ino }) => now.get(String(ino)) ?? null); } });
await fixture.ready;
const { sources, store } = fixture;
const source = await sources.add(pictures); await sources.scan(source.id);
const settle = async () => { await sources.scan(source.id); await sources.scan(source.id); };
const server = fixture.app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}) });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  const shot = (name) => page.screenshot({ path: path.join(tmpdir(), `kiyoku-missing-${name}.png`) });
  const dialog = page.locator('#find-files'), heading = (text) => dialog.getByRole('heading', { name: text, exact: true }).waitFor();
  const press = (name) => dialog.getByRole('button', { name, exact: true }).click();
  const names = () => store.images.filter((image) => image.missing).map((image) => image.originalName).sort();
  await page.goto(`http://127.0.0.1:${server.address().port}`); await page.waitForFunction(() => window.App?.state.images.length === 6);
  assert.deepEqual(await page.evaluate(() => App.views().map((row) => row.name)), ['All images', 'Near-duplicates', 'Marked for deletion'], 'no Missing files row while nothing is missing');

  // Three move to the archive, one is converted, two stay.
  for (const n of [0, 1, 2]) { await copyFile(path.join(pictures, `image-${n}.png`), path.join(archive, `image-${n}.png`)); await unlink(path.join(pictures, `image-${n}.png`)); }
  await sharp(await readFile(path.join(pictures, 'image-3.png'))).resize(500).jpeg({ quality: 75 }).toFile(path.join(archive, 'converted.jpg')); await unlink(path.join(pictures, 'image-3.png'));
  await settle();
  await heading('4 images can’t find their files');
  assert.equal(await page.locator('.tile--missing').count(), 4); await page.waitForTimeout(400); await shot('ask');
  const faded = await page.locator('.tile--missing').first().evaluate((el) => getComputedStyle(el.querySelector('img')).opacity); assert.equal(faded, '0.25');
  await page.reload(); await heading('4 images can’t find their files'); await press('Not now'); await page.waitForTimeout(400); await shot('grid');
  await page.reload(); await page.waitForFunction(() => window.App?.state.images.length === 6); await page.waitForTimeout(500);
  assert.equal(await dialog.isVisible(), false, 'asked once');

  // The row in the Library panel, and Details.
  await page.evaluate(() => App.setScope('__missing')); await page.evaluate(() => { if (!document.querySelector('#library-panel').matches(':not([inert])')) document.querySelector('#scope-toggle, .topbar__scope').click(); });
  await page.locator('#library-views').locator('.panel__row', { hasText: 'Missing files' }).waitFor();
  assert.equal(await page.evaluate(() => App.visibleIds().length), 4);
  await page.evaluate(() => Current.set(App.visibleIds()[0])); assert.match(await page.locator('#detail-location').textContent(), /^File missing\. Last seen at /);
  await page.waitForTimeout(400); await shot('row');

  // Looking somewhere that has none, then in the archive.
  const dots = page.getByRole('button', { name: 'More for Missing files' }), act = async (name) => { await dots.focus(); await page.keyboard.press('Enter'); await page.locator('#collection-menu').getByRole('button', { name }).press('Enter'); };
  await act('Find files'); await heading('Find 4 images');
  assert.equal(await page.evaluate(() => document.activeElement.id), 'find-title'); await page.waitForTimeout(350); await shot('choose');
  choice = empty; await press('Choose folder'); await heading('None found in Empty');
  choice = archive; await press('Look somewhere else'); await heading('Found 3 of 4');
  assert.equal(names().length, 4, 'looking changes nothing'); await dialog.getByText('Also add the 2 other images in this folder').waitFor(); await shot('found');
  for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); assert.ok(await dialog.evaluate((el) => el.contains(document.activeElement))); }
  await press('Reconnect 3'); await heading('1 still missing'); assert.deepEqual(names(), ['image-3.png']);
  await page.getByText('3 images reconnected', { exact: true }).last().waitFor(); await page.waitForTimeout(400); await shot('left');
  const rows = await dialog.locator('.find__actions .btn:visible').evaluateAll((all) => new Set(all.map((el) => Math.round(el.getBoundingClientRect().top))).size); assert.equal(rows, 1, 'the buttons share a line');
  assert.ok(await dialog.evaluate((el) => { const box = el.getBoundingClientRect(); return Math.abs(box.top + box.bottom - innerHeight) < 2; }), 'centred');
  await page.getByRole('button', { name: 'Undo' }).first().click(); await heading('Find 4 images'); assert.equal(names().length, 4);

  // Again, and this time the converted one too.
  await press('Choose folder'); await heading('Found 3 of 4'); await press('Reconnect 3'); await heading('1 still missing');
  await press('Find lookalikes'); await heading('Same image?'); await page.waitForFunction(() => [...document.querySelectorAll('#find-pair img')].every((img) => img.complete && img.naturalWidth)); await shot('lookalike');
  await press('Use this file'); await dialog.waitFor({ state: 'hidden' });
  assert.deepEqual(names(), []); assert.equal(store.images.length, 6, 'the stranger was not added');
  await page.waitForFunction(() => !document.querySelector('.tile--missing')); assert.equal(await page.evaluate(() => App.scope()), null, 'not left in an empty view');

  // Settings says what the archive is for, and can bring in the rest.
  await page.evaluate(() => Settings.open('library')); await page.getByText(/4 images · Only your images/).waitFor(); await page.waitForTimeout(350); await shot('settings');
  await page.getByRole('button', { name: 'Add all images from Archive' }).click(); await page.waitForFunction(() => App.state.images.length === 7); await page.keyboard.press('Escape');

  // Deleted on purpose: taken out from the same row. The dialog also fits a phone.
  await unlink(path.join(pictures, 'image-5.png')); await settle(); await heading('1 image can’t find its file');
  await page.setViewportSize({ width: 390, height: 800 }); await page.waitForTimeout(350); await shot('phone');
  assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)); await press('Not now');
  await page.setViewportSize({ width: 1280, height: 900 });
  const gone = () => page.waitForFunction(() => App.state.images.length === 6 && App.views().every((row) => row.id !== '__missing'));
  await act('Remove from library'); await gone();
  await page.locator('.toast').filter({ hasText: '1 image removed' }).getByRole('button', { name: 'Undo' }).click(); await page.waitForFunction(() => App.state.images.length === 7);
  await act('Remove from library'); await gone();

  // Moved on this Mac: Kiyoku follows by itself, says so, and asks once about
  // the rest of that folder. It does not ask where the files went meanwhile.
  const shift = async (name, folder) => { const from = path.join(pictures, name), to = path.join(root, folder, name); await mkdir(path.dirname(to), { recursive: true }); const { ino } = await stat(from); await rename(from, to); now.set(String(ino), to); };
  await mkdir(path.join(root, 'New')); await paint(path.join(root, 'New', 'other.png'), 21); let release; following = new Promise((resolve) => { release = resolve; });
  await paint(path.join(pictures, 'later-1.png'), 31); await paint(path.join(pictures, 'later-2.png'), 32); await sources.scan(source.id); await page.waitForFunction(() => App.state.images.length === 8);
  await shift('later-1.png', 'New'); await settle(); await page.waitForFunction(() => App.state.following && document.querySelector('.tile--missing')); await page.waitForTimeout(300); assert.equal(await dialog.isVisible(), false, 'it is still looking'); release();
  await page.getByText('1 image moved to New', { exact: true }).last().waitFor(); await heading('Also add the other images in New?'); await page.waitForTimeout(350); await shot('also');
  await press('Not now'); await dialog.waitFor({ state: 'hidden' }); await page.reload(); await page.waitForFunction(() => window.App?.state.images.length === 8); await page.waitForTimeout(500); assert.equal(await dialog.isVisible(), false, 'asked once');
  await mkdir(path.join(root, 'Newer')); await paint(path.join(root, 'Newer', 'another.png'), 22); await shift('later-2.png', 'Newer'); await settle();
  await heading('Also add the other images in Newer?'); await press('Add'); await page.waitForFunction(() => App.state.images.length === 9); await dialog.waitFor({ state: 'hidden' });

  // A window left open while Kiyoku changed loads itself again, but not while
  // someone is typing in it.
  const old = () => page.evaluate(() => window.old === true);
  await page.evaluate(() => { window.old = true; }); await page.locator('#search-input').fill('harbour');
  fixture.events.broadcast('build', 'another'); await page.waitForTimeout(400); assert.ok(await old(), 'it waits for the typing');
  await Promise.all([page.waitForEvent('load'), page.locator('#search-input').blur()]);
  await page.waitForFunction(() => window.App?.state.images.length === 9); assert.equal(await old(), false);
  await page.evaluate(() => { window.old = true; }); await page.waitForTimeout(400); assert.ok(await old(), 'and only once');
  await Promise.all([page.waitForEvent('load'), fixture.events.broadcast('build', 'another')]); assert.equal(await old(), false);

  // The library panel is filled even when its script is the last to arrive.
  await page.route('**/js/sidebar.js', async (route) => { await new Promise((resolve) => setTimeout(resolve, 800)); await route.continue(); });
  await page.reload(); await page.waitForFunction(() => window.Sidebar && window.App.state.images.length === 9); await page.waitForTimeout(400);
  assert.equal(await page.locator('#library-views .panel__row').count(), 3, 'the panel has its rows');
  assert.deepEqual(errors, []);
  console.log('Missing file checks passed.');
} finally {
  await browser.close(); await fixture.close(); server.closeAllConnections(); server.close(); await rm(root, { recursive: true, force: true });
}
