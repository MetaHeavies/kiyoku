// Letting agents read collections: the switch in Settings, and writing what a
// collection is for. In a real browser, with a small library of its own.
import { chromium } from '@playwright/test';
import { createServer } from '../src/server.js';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import sharp from 'sharp';

const appRoot = path.resolve(import.meta.dirname, '..');
const root = await mkdtemp(path.join(tmpdir(), 'kiyoku-agents-browser-'));
const fixture = createServer({ appRoot, paths: { collections: root, inbox: path.join(root, 'Inbox'), home: path.join(root, 'home') }, loadConfig: () => ({ collection: 'test' }), saveSettings() {}, capabilities: {} });
await fixture.ready;
const folder = path.join(root, 'source'); await mkdir(folder);
await Promise.all([10, 120].map((hue) => sharp({ create: { width: 900, height: 700, channels: 3, background: `hsl(${hue}, 60%, 55%)` } }).png().toFile(path.join(folder, `${hue}.png`))));
const source = await fixture.sources.add(folder); await fixture.sources.scan(source.id); await fixture.sources.pause(source.id, true);
const { store } = fixture, { id } = store.createCollection('Mood');
store.addToCollection(id, [store.images[0].id]);
for (let i = 1; i < 30; i++) store.createCollection(`Set ${i}`);
const server = fixture.app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
const url = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}) });
const ask = async (name = 'list_collections', args = {}) => (await (await fetch(`${url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).text());

async function checkSwitch(page) {
  const toggle = page.locator('#agents-toggle'), address = page.locator('#agents-address');
  const open = async () => { await page.locator('#settings-open').click(); await page.locator('#tab-library').click(); };
  await open(); assert.equal(await toggle.isChecked(), false); assert.ok(await address.isHidden()); assert.match(await ask(), /switched off/);
  await toggle.focus(); await page.keyboard.press('Space'); await address.waitFor(); assert.equal(await address.inputValue(), `${url}/mcp`); assert.match(await ask(), /Mood/);
  await address.scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-agents-settings.png') });
  const library = page.locator('#agents-library-toggle'); assert.equal(await library.isChecked(), false, 'the whole library stays closed'); assert.match(await ask('search_library', { query: 'png' }), /switched off/);
  await library.focus(); await page.keyboard.press('Space'); await page.waitForFunction(() => Settings.snapshot().agentsLibrary); const found = [...(await ask('search_library', { query: 'png' })).matchAll(/id: ([\w-]+)/g)].map((m) => m[1]); assert.equal(found.length, 2);
  await page.locator('#agents-address').scrollIntoViewIfNeeded(); await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-agents-library.png') });
  assert.match(await ask('create_collection', { name: 'Made by an agent', images: found }), /2 images/); await page.locator('#library-collections [data-scope]', { hasText: 'Made by an agent' }).waitFor({ state: 'attached' });
  store.deleteCollection(store.collections.find(({ name }) => name === 'Made by an agent').id); await page.evaluate(() => App.refresh());
  await library.click(); await page.waitForFunction(() => !Settings.snapshot().agentsLibrary); assert.match(await ask('search_library', { query: 'png' }), /switched off/);
  await page.locator('#agents-copy').click(); await page.locator('#agents-status', { hasText: 'Copied.' }).waitFor();
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `${url}/mcp`);
  await page.reload(); await page.waitForFunction(() => window.App?.state.images.length === 2); await open(); await address.waitFor(); assert.equal(await toggle.isChecked(), true);
  await toggle.click(); await address.waitFor({ state: 'hidden' }); assert.match(await ask(), /switched off/);
  await page.route('**/api/settings', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()));
  await toggle.click(); await page.waitForFunction(() => document.querySelector('#agents-status').textContent); assert.equal(await toggle.isChecked(), false, 'a switch that was not saved goes back');
  await page.unroute('**/api/settings'); await page.locator('#settings-close').click();
}

async function checkBrief(page) {
  const card = page.locator('#brief-card'), field = page.locator('#brief-field'), row = page.locator(`#library-panel [data-scope="${id}"]`), item = page.locator('#collection-menu [data-action="brief"]');
  const brief = () => store.collections.find((one) => one.id === id).brief;
  const open = async (label) => { await row.hover(); await page.locator(`[data-more="${id}"]`).click(); assert.equal(await item.textContent(), label); await item.click(); await card.waitFor(); assert.ok(await field.evaluate((el) => el === document.activeElement)); };
  const beside = page.locator('#grid');
  if (await page.locator('#scope-toggle').getAttribute('aria-expanded') !== 'true') await page.locator('#scope-toggle').click();

  await open('Add brief'); await page.mouse.click(900, 600); await card.waitFor({ state: 'hidden' }); assert.equal(brief(), undefined, 'nothing written, nothing kept');
  await open('Add brief'); await field.pressSequentially('Calm.'); await page.keyboard.press('Shift+Enter'); await field.pressSequentially('<b>For the board</b>'); await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-brief.png') });
  await page.mouse.click(900, 600); assert.ok(await card.isVisible(), 'words that are not saved stay'); assert.equal(brief(), undefined, 'and elsewhere never saves');
  assert.equal(await page.evaluate(() => Brief.unsaved()), true);
  await page.evaluate(() => App.refresh()); assert.equal(await field.inputValue(), 'Calm.\n<b>For the board</b>');
  await page.route('**/brief', (route) => route.abort()); await field.focus(); await page.keyboard.press('Enter');
  await page.locator('#brief-problem', { hasText: 'couldn’t be saved' }).waitFor(); assert.equal(await field.inputValue(), 'Calm.\n<b>For the board</b>');
  await page.unroute('**/brief'); await page.keyboard.press('Enter'); await card.waitFor({ state: 'hidden' }); assert.equal(brief(), 'Calm.\n<b>For the board</b>');
  assert.ok(await row.evaluate((el) => el === document.activeElement), 'back on its row');

  await open('Edit brief'); assert.equal(await field.inputValue(), 'Calm.\n<b>For the board</b>'); await field.fill('Other'); await page.keyboard.press('Escape'); await card.waitFor({ state: 'hidden' });
  assert.equal(brief(), 'Calm.\n<b>For the board</b>', 'Escape keeps what there was'); assert.equal(await page.locator('#scope-toggle').getAttribute('aria-expanded'), 'true', 'and the panel');
  await open('Edit brief'); await field.fill('Other'); await page.locator('#brief-cancel').click(); await card.waitFor({ state: 'hidden' }); assert.equal(brief(), 'Calm.\n<b>For the board</b>');
  await open('Edit brief'); await field.fill(''); await page.locator('#brief-card [type="submit"]').click(); await card.waitFor({ state: 'hidden' }); assert.equal(brief(), undefined, 'emptied, it goes');

  // Words not saved yet are still there after Settings, also when the page was drawn again meanwhile.
  await open('Add brief'); await field.fill('Half a thought'); await page.locator('#settings-open').click(); await page.locator('#tab-library').click(); await page.locator('#agents-toggle').click(); await page.evaluate(() => App.refresh());
  assert.equal(await card.evaluate((el) => Boolean(el.closest('dialog'))), false, 'it stays in the page'); await page.locator('#settings-close').click(); await page.waitForTimeout(300);
  assert.ok((await card.boundingBox()).height > 0); assert.equal(await field.inputValue(), 'Half a thought');
  // What is being saved can't be typed over.
  await page.route('**/brief', async (route) => { await page.waitForTimeout(400); await route.continue(); }); await field.focus(); await page.keyboard.press('Enter'); await page.keyboard.type(' more'); assert.equal(await field.inputValue(), 'Half a thought');
  await card.waitFor({ state: 'hidden' }); await page.unroute('**/brief'); assert.equal(brief(), 'Half a thought');
  // A collection deleted elsewhere: written words stay where they are, an untouched card goes.
  const gone = store.createCollection('Aaa').id; await page.evaluate(() => App.refresh()); const its = page.locator(`#library-panel [data-scope="${gone}"]`); await its.hover(); await page.locator(`[data-more="${gone}"]`).click(); await item.click();
  store.deleteCollection(gone); await page.evaluate(() => App.refresh()); await card.waitFor({ state: 'hidden' });

  // The last row, in a low window: the whole card stays in view, also with much text.
  await page.setViewportSize({ width: 900, height: 520 }); const last = page.locator('#library-collections [data-scope]').last(); await last.scrollIntoViewIfNeeded(); await last.hover();
  await page.locator('#library-collections [data-more]').last().click(); await item.click(); await field.fill('Many words. '.repeat(80)); await page.waitForTimeout(250);
  const box = await card.boundingBox(); assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= 900 && box.y + box.height <= 520, `in view: ${JSON.stringify(box)}`);
  await page.keyboard.press('Escape'); await card.waitFor({ state: 'hidden' }); assert.ok(await beside.isVisible());
}

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(url); await page.waitForFunction(() => window.App?.state.images.length === 2);
  if (await page.locator('#welcome').evaluate((el) => el.open)) { await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('#welcome').open); }
  await checkSwitch(page);
  await checkBrief(page);
  assert.deepEqual(errors, []); console.log('Agent checks passed: the switch, its address, and briefs.');
} finally { await browser.close(); await fixture.close(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); await rm(root, { recursive: true, force: true }); }
