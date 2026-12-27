import { checkDetailMotion } from './detail-motion-check.mjs';
import { checkSelectMode } from './select-mode-check.mjs';
import { checkCardPicker, checkCardScroll, checkCountContrast, checkDrawer, checkMenuPlacement, checkFiltersRefresh, checkPlurals, checkFilters, checkSearchTools, checkBarSystem, checkSteadyPage, checkSettingsPanel, checkTileMenu, checkWords } from './interface-check.mjs';
import { spawn } from 'node:child_process';
import { checkMotion } from './motion-check.mjs';
import { chromium } from '@playwright/test';
import { createServer } from '../src/server.js';
import { mkdtemp, readFile, rm, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import sharp from 'sharp';
const appRoot = path.resolve(import.meta.dirname, '..');
// The panels, dragging and messages have a library of their own, so they are
// checked at the same time as everything here. A small computer draws too few
// frames for that: with LIBRARY_APART set, library-check.mjs is run by itself.
const beside = process.env.LIBRARY_APART ? null : spawn(process.execPath, [path.join(import.meta.dirname, 'library-check.mjs')], { stdio: 'inherit' });
const besideDone = beside ? new Promise((resolve) => beside.once('exit', (code) => resolve(code))) : 0;
const root = await mkdtemp(path.join(tmpdir(), 'kiyoku-browser-'));
const fixture = createServer({ appRoot, paths: { collections: root, inbox: path.join(root, 'Inbox'), home: path.join(root, 'home') }, loadConfig: () => ({ collection: 'test' }), saveSettings() {}, capabilities: {} });
await fixture.ready;
const folder = path.join(root, 'source'); await mkdir(folder);
await mkdir(path.join(root, 'home', 'Pictures'), { recursive: true }); await sharp({ create: { width: 500, height: 400, channels: 3, background: '#335599' } }).png().toFile(path.join(root, 'home', 'Pictures', 'holiday.png'));
for (let i = 0; i < 8; i++) await sharp({ create: { width: 900 + i * 90, height: 750 + (i % 3) * 360, channels: 3, background: `hsl(${i * 40}, 60%, 55%)` } }).png().toFile(path.join(folder, `image-${i}.png`));
const source = await fixture.sources.add(folder); await fixture.sources.scan(source.id); await fixture.sources.pause(source.id, true);
const server = fixture.app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}) });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }); page.setDefaultTimeout(10000); const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`); await page.waitForFunction(() => window.App?.state.images.length === 8);
  await checkMenuPlacement(page);
  assert.equal(await page.locator('link[href^="https://"]').count(), 0, 'offline fonts');
  // Without a native chooser, Add a folder opens Library settings, where a
  // path can be typed. The folder already added is listed with its count.
  await page.locator('#add-toggle').click(); await page.locator('#add-folder').click();
  await page.waitForFunction(() => document.querySelector('#settings-dialog').open && !document.querySelector('#panel-library').hidden);
  assert.equal(await page.locator('#tab-library').getAttribute('aria-selected'), 'true');
  await page.waitForFunction(() => /8 images · Not watching/.test(document.querySelector('#folder-list').textContent));
  assert.ok(await page.locator('#folder-choose').isHidden());
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-settings-library.png') });
  await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('#settings-dialog').open);
  await checkDetailMotion(page);
  await checkDrawer(page);
  await page.locator('.tile').first().dblclick({ force: true });
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowLeft');
  assert.ok(await page.locator('#detail-overlay').evaluate((el) => el.open));
  assert.equal(await page.locator('.detail--flying').count(), 0);
  const firstTitle = await page.locator('#detail-name').textContent(); await page.keyboard.press('ArrowRight'); assert.notEqual(await page.locator('#detail-name').textContent(), firstTitle);
  assert.ok(await page.locator('#detail-drawer').evaluate((el) => el.inert));
  await page.locator('#detail-info-toggle').click();
  for (let i = 0; i < 20; i++) { await page.keyboard.press('Tab'); assert.ok(await page.locator('#detail-overlay').evaluate((el) => el.contains(document.activeElement))); }
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('#detail-overlay').open);
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains('tile')), true);
  // Tags and descriptions made by the full app work here too.
  for (const { id } of fixture.store.images) { fixture.store.setLabels(id, ['tests'], { kind: 'model' }); fixture.store.setDescription(id, { text: 'A test image.', model: 'test-model' }); }
  await page.evaluate(() => App.refresh());
  assert.equal(await page.locator('[id^="look-"], #tab-intelligence, #tab-usage').count(), 0, 'no AI controls');
  // An attribute added in Details
  // is saved at once, suggested from the library, and searchable.
  assert.deepEqual(await page.evaluate(() => Object.values(App.state.labels).map((entry) => [entry.values.join(), entry.provenance.kind])), Array(8).fill(['tests', 'model']));
  await page.locator('.tile').first().dblclick(); await page.waitForFunction(() => document.querySelector('#detail-overlay').open);
  if (await page.locator('#detail-info-toggle').getAttribute('aria-expanded') !== 'true') await page.locator('#detail-info-toggle').click();
  assert.equal(await page.locator('#detail-attributes .detail__tag-name').first().textContent(), 'tests');
  assert.deepEqual(await page.locator('.detail__facts dd').evaluateAll((all) => all.map((el) => Boolean(el.textContent))), [true, true, true, true, true]);
  assert.match(await page.locator('#detail-size').textContent(), /^\d+ × \d+ · \d/);
  // Every label is only a label: no buttons beside one, no mode to switch on.
  assert.equal(await page.locator('#detail-drawer .panel__section h3 ~ button.btn:visible, #detail-edit-toggle, #detail-save').count(), 0);
  const tags = (list) => page.locator(`#detail-${list} .detail__tag-name`), shown = (el) => el.evaluate((one) => Number(getComputedStyle(one).opacity));
  const plus = page.getByRole('button', { name: 'Add an attribute', exact: true }), field = page.locator('#detail-new-attribute');
  assert.ok(await field.isHidden());
  await plus.click(); assert.ok(await field.evaluate((el) => el === document.activeElement)); assert.ok(await plus.isHidden());
  await page.keyboard.type('Personal'); await page.keyboard.press('Enter'); await tags('attributes').getByText('personal', { exact: true }).waitFor();
  assert.deepEqual(await tags('attributes').allTextContents(), ['tests', 'personal']);
  // The field stays for another. Leaving it, or Escape, adds nothing and
  // closes only the field.
  assert.ok(await field.evaluate((el) => el === document.activeElement && el.value === ''));
  await page.keyboard.type('half'); await page.keyboard.press('Escape'); assert.ok(await field.isHidden());
  assert.ok(await plus.evaluate((el) => el === document.activeElement)); assert.ok(await page.locator('#detail-overlay').evaluate((el) => el.open));
  await plus.click(); assert.equal(await field.inputValue(), ''); await page.keyboard.type('half'); await page.locator('#detail-title').click(); await field.waitFor({ state: 'hidden' });
  assert.deepEqual(await tags('attributes').allTextContents(), ['tests', 'personal']);
  // A tag shows its X under the pointer or the keyboard, and stays the same size.
  const tag = page.locator('#detail-attributes .detail__tag').first(), cross = tag.getByRole('button', { name: 'Remove tests', exact: true });
  await page.locator('#detail-title').hover(); await page.waitForTimeout(200); assert.equal(await shown(cross), 0);
  const size = await tag.boundingBox(); await tag.hover(); await page.waitForTimeout(200); assert.equal(await shown(cross), 1); assert.deepEqual(await tag.boundingBox(), size);
  await page.locator('#detail-title').hover(); await plus.focus(); await page.keyboard.press('Shift+Tab'); await page.evaluate(() => App.refresh()); await page.waitForTimeout(200); assert.equal(await shown(page.getByRole('button', { name: 'Remove personal', exact: true })), 1);
  await tag.hover(); await cross.click(); await page.locator('.toast__text').getByText('Removed tests', { exact: true }).waitFor();
  assert.deepEqual(await tags('attributes').allTextContents(), ['personal']); assert.equal(await page.locator('#detail-attribute-options option[value="tests"]').count(), 1);
  // Undo puts it back where it was.
  await page.locator('.toast[data-front="true"] .toast__action').click(); await page.waitForFunction(() => document.querySelectorAll('#detail-attributes .detail__tag').length === 2);
  assert.deepEqual(await tags('attributes').allTextContents(), ['tests', 'personal']);
  await tag.hover(); await cross.click(); await page.waitForFunction(() => document.querySelectorAll('#detail-attributes .detail__tag').length === 1);
  // Colours are the squares from Filters, as tall as a tag, named but not written.
  const squares = await page.evaluate(() => { const box = (el) => { const r = el.getBoundingClientRect(); return [Math.round(r.width), Math.round(r.height)]; };
    document.querySelector('#filters-menu').showPopover(); const filter = box(document.querySelector('#colour-swatches .swatch')); document.querySelector('#filters-menu').hidePopover();
    return { filter, tag: box(document.querySelector('#detail-attributes .detail__tag'))[1], own: [...document.querySelectorAll('#detail-colours .swatch')].map((el) => ({ box: box(el), title: el.title, name: el.textContent })) }; });
  assert.ok(squares.own.length); assert.deepEqual(squares.filter, [squares.tag, squares.tag]);
  assert.ok(squares.own.every((one) => one.box.join() === squares.filter.join() && one.title && one.name === one.title), JSON.stringify(squares));
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-details.png') });
  // Collections are the rows of the library: a name, its number, and an X in
  // the number's place. The last row asks which, and a new name makes one.
  const into = page.locator('#detail-drawer').getByRole('button', { name: 'Add to collection', exact: true });
  await into.click(); await page.waitForFunction(() => document.querySelector('#collect-picker').matches(':popover-open'));
  await page.keyboard.type('Moodboard'); await page.keyboard.press('Enter');
  await page.locator('.toast__text').getByText('Saved to Moodboard', { exact: true }).waitFor();
  assert.deepEqual(await page.locator('#detail-collections .panel__name').allTextContents(), ['Moodboard']);
  assert.equal(await page.locator('#detail-collections-label').locator('..').getByText('Moodboard').count(), 1, 'its name appears once');
  const board = page.locator('#detail-collections > li');
  const rows = await page.evaluate(() => ['#detail-collections .panel__row', '#library-collections .panel__row', '#detail-collection-add', '#scope-new'].map((one) => { const css = getComputedStyle(document.querySelector(one)); return [css.minHeight, css.fontSize, css.paddingLeft, css.borderRadius].join(); }));
  assert.equal(new Set(rows).size, 1, rows.join(' | ')); assert.equal(await board.locator('.panel__count').textContent(), '1');
  await page.mouse.move(2, 2); assert.equal(await shown(board.locator('.panel__more')), 0);
  await board.hover(); await board.getByRole('button', { name: 'Remove from Moodboard' }).click(); await page.locator('.toast__text').getByText('Removed from Moodboard', { exact: true }).waitFor(); assert.equal(await board.count(), 0);
  await page.locator('.toast[data-front="true"] .toast__action').click(); await board.waitFor();
  // Pressing a row goes to that collection, out of the opened image.
  const image = await page.evaluate(() => App.state.collections.find((one) => one.name === 'Moodboard').imageIds[0]);
  await board.locator('.panel__row').click(); await page.waitForFunction(() => document.querySelector('#detail-overlay').hidden && App.visibleIds().length === 1); assert.deepEqual(await page.evaluate(() => App.visibleIds()), [image]);
  await page.evaluate(() => App.setScope(null));
  await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('#detail-overlay').open);
  await page.locator('#search-input').fill('personal'); await page.waitForFunction(() => App.visibleIds().length === 1).catch(async (error) => { console.log(await page.evaluate(() => ({ labels: App.state.labels, visible: App.visibleIds(), search: document.querySelector('#search-input').value })), errors); throw error; });
  await page.locator('#search-input').fill(''); await page.waitForFunction(() => App.visibleIds().length === 8);
  // Every word counts, wherever it is found: a tag and a file name here.
  await page.locator('#search-input').fill('personal image'); await page.keyboard.press('Enter'); await page.waitForFunction(() => App.visibleIds().length === 1);
  assert.equal(await page.locator('#filters-live').textContent(), 'Searching for personal image. No filters. 1 image.');
  await page.keyboard.press('Escape'); await page.waitForFunction(() => App.visibleIds().length === 8);
  await checkWords(page);
  await checkFilters(page);
  await checkSearchTools(page);
  await checkSteadyPage(chromium, page.url(), process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {});
  await checkBarSystem(page);
  await checkSettingsPanel(page);
  await checkMotion(page);
  await checkTileMenu(page);
  await checkPlurals(page);
  await checkFiltersRefresh(page);
  await checkCountContrast(page);
  await checkCardPicker(page);
  await checkCardScroll(page);
  // Select mode: Add to collection files the selection, reports what was
  // already there, and the library then shows the collection.
  const savedId = await page.evaluate(() => App.state.collections[0].imageIds[0]);
  await page.locator('#scope-toggle').click(); await page.locator('#select-toggle').click();
  const pick = await page.evaluate(() => App.visibleIds().slice(0, 3));
  for (const id of pick) await page.locator(`.tile[data-id="${id}"]`).click();
  await page.locator('#select-actions [data-action="collect"]').click(); await page.waitForFunction(() => document.querySelector('#collect-picker').matches(':popover-open'));
  await page.keyboard.type('mood'); await page.keyboard.press('Enter');
  const expected = pick.includes(savedId) ? 'Added 2 images to Moodboard (1 already there)' : 'Added 3 images to Moodboard';
  await page.locator('.toast__text').getByText(expected, { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('.toast'))), false, 'a message never takes focus');
  await page.locator('[data-action="done"]').click();
  await page.locator('#library-panel').getByRole('button', { name: /^Moodboard/ }).click();
  await page.waitForFunction((n) => App.visibleIds().length === n, new Set([...pick, savedId]).size);
  assert.equal(await page.locator('#scope-label').textContent(), 'Moodboard');
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-collection.png') });
  await page.evaluate(() => App.setScope(null)); await page.waitForFunction(() => App.visibleIds().length === 8);
  // Dropped or added images are copied into the Inbox folder and indexed.
  const png = await sharp({ create: { width: 640, height: 480, channels: 3, background: '#cc8833' } }).png().toBuffer();
  await page.locator('#file-input').setInputFiles({ name: 'dropped.png', mimeType: 'image/png', buffer: png });
  await page.waitForFunction(() => App.state.images.length === 9);
  assert.ok(fixture.store.cache.sources.some((entry) => entry.name === 'Inbox'));
  // Export lists every image with its attributes.
  const csv = await page.evaluate(() => fetch('/api/export?format=csv').then((res) => res.text()));
  assert.equal(csv.trim().split('\n').length, 10); assert.match(csv.split('\n')[0], /^id,name,path,/);
  await page.emulateMedia({ reducedMotion: 'reduce' }); await page.locator('.tile').first().dblclick(); assert.equal(await page.locator('.detail--flying').count(), 0); await page.keyboard.press('Escape');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('.tile').first().dispatchEvent('dblclick', { detail: 2 }); await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('#detail-overlay').open);
  await checkSelectMode(page, fixture.store);
  const touch = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); const mobile = await touch.newPage(); mobile.on('pageerror', (error) => errors.push(error.message));
  await mobile.goto(`http://127.0.0.1:${server.address().port}`); await mobile.waitForFunction(() => window.App?.state.images.length === 9);
  assert.ok(await mobile.locator('#tile-menu-button').isHidden(), 'no hover button on touch');
  // The bar wraps: search takes its own line and nothing runs off screen.
  assert.ok(await mobile.locator('#topbar').evaluate((el) => [...el.querySelectorAll('button, input, select')].filter((c) => c.getClientRects().length).every((c) => c.getBoundingClientRect().right <= innerWidth + 1)));
  assert.equal(await mobile.evaluate(() => new Set(['scope-toggle', 'add-toggle', 'settings-open', 'details-toggle'].map((id) => { const r = document.getElementById(id).getBoundingClientRect(); return Math.round(r.top + r.height / 2); })).size), 1, 'the buttons share one line');
  assert.ok(await mobile.locator('#scope-toggle').evaluate((el) => el.scrollWidth <= el.clientWidth), 'the library button is not cut short');
  await mobile.locator('#search-input').fill('image'); await mobile.locator('#search-input').fill('');
  await mobile.screenshot({ path: path.join(tmpdir(), 'kiyoku-mobile-search.png') });
  await mobile.locator('#filters-toggle').tap(); await mobile.locator('#filters-menu').waitFor();
  assert.ok(await mobile.locator('#filters-menu').evaluate((el) => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && el.scrollWidth <= el.clientWidth; }), 'the filters fit a phone');
  await mobile.screenshot({ path: path.join(tmpdir(), 'kiyoku-mobile-filters.png') }); await mobile.keyboard.press('Escape');
  await mobile.screenshot({ path: path.join(tmpdir(), 'kiyoku-mobile.png') });
  await mobile.locator('.tile').first().tap(); await mobile.locator('#detail-info-toggle').tap();
  assert.ok(await mobile.locator('#detail-attribute-add').isVisible()); assert.ok(await mobile.locator('.detail').evaluate((el) => el.getBoundingClientRect().right <= innerWidth));
  await mobile.waitForFunction(() => document.querySelector('#detail-drawer').getAnimations().length === 0);
  const sheet = await mobile.locator('#detail-drawer').boundingBox();
  assert.ok(sheet.height <= 844 * .7 + 1 && Math.round(sheet.y + sheet.height) === 844, 'Details is a sheet from the bottom');
  await mobile.screenshot({ path: path.join(tmpdir(), 'kiyoku-detail-mobile.png') });
  await mobile.locator('#detail-drawer-close').tap();
  await mobile.getByRole('button', { name: 'Close image', exact: true }).tap();
  await mobile.waitForFunction(() => !document.querySelector('#detail-overlay').open && [...document.querySelectorAll('.tile__body')].every((el) => !el.style.translate));
  // The welcome walkthrough, replayed from Settings → About: three steps,
  // the usual folders offered with one press.
  await page.locator('#settings-open').click(); await page.locator('#tab-about').click(); await page.locator('#welcome-replay').click();
  await page.waitForFunction(() => document.querySelector('#welcome').open);
  assert.equal(await page.evaluate(() => document.activeElement.id), 'welcome-step-0', 'focus starts on the step heading');
  assert.equal(await page.locator('.welcome__progress [aria-current="step"]').textContent(), 'Step 1 of 3: Welcome');
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-welcome-1.png') });
  await page.locator('#welcome-next').click();
  await page.getByRole('button', { name: 'Add Pictures', exact: true }).click();
  await page.waitForFunction(() => App.state.images.length === 10);
  await page.waitForFunction(() => /^Added/.test(document.querySelector('#welcome-suggestions [data-path]').textContent));
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-welcome-2.png') });
  await page.locator('#welcome-next').click();
  assert.equal(await page.locator('#welcome-next').textContent(), 'Start browsing');
  assert.ok(await page.locator('#welcome-skip').isHidden());
  assert.equal(await page.locator('#welcome-key-form').count(), 0);
  await page.screenshot({ path: path.join(tmpdir(), 'kiyoku-welcome-3.png') });
  await page.locator('#welcome-back').click(); assert.equal(await page.evaluate(() => document.activeElement.id), 'welcome-step-1');
  await page.locator('#welcome-next').click(); await page.locator('#welcome-next').click();
  await page.waitForFunction(() => !document.querySelector('#welcome').open);
  assert.equal((await page.evaluate(() => fetch('/api/state').then((res) => res.json()))).onboarded, true);
  assert.deepEqual(errors, []); assert.equal(await besideDone, 0, 'the library checks passed'); console.log('Browser checks passed: welcome walkthrough, add folder → Library settings, Details attributes and Save/Undo, search by every word, filters, Add to collection and scope, Inbox upload, export, rapid arrows/close, focus containment, reduced motion, select mode/mark/marked view, mobile bar and Details.');
  if (process.env.KEEP_BROWSER_ARTIFACTS) console.log(`Artifacts: ${root}`);
} finally { beside?.kill(); await browser.close(); await fixture.close(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); if (!process.env.KEEP_BROWSER_ARTIFACTS) await rm(root, { recursive: true, force: true }); }
