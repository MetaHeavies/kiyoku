// What adding images looks like: the card at the top right, from the first
// image to the last attribute, and adding a folder that is watched already.
import { createServer } from '../src/server.js';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import sharp from 'sharp';

export async function checkActivity(browser) {
  const root = await mkdtemp(path.join(tmpdir(), 'kiyoku-activity-')), appRoot = path.resolve(import.meta.dirname, '..');
  const folder = path.join(root, 'Screenshots'), fresh = path.join(root, 'Fresh'); await mkdir(folder); await mkdir(fresh);
  const picture = (directory, name, hue) => sharp({ create: { width: 1400, height: 1000, channels: 3, background: `hsl(${hue}, 60%, 55%)` } }).png().toFile(path.join(directory, name));
  let chosen = folder;
  const fixture = createServer({ appRoot, paths: { collections: path.join(root, 'library'), inbox: path.join(root, 'Inbox'), home: path.join(root, 'home') }, loadConfig: () => ({ collection: 'test' }), saveSettings() {}, chooseFolder: async () => chosen, capabilities: {} });
  await fixture.ready;
  const server = fixture.app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }); page.setDefaultTimeout(10000);
  try {
    const errors = []; page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}`); await page.waitForFunction(() => window.App?.state.images);
    if (await page.locator('#welcome').evaluate((el) => el.open)) { await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('#welcome').open); }
    const card = page.locator('#activity'), says = (text) => card.getByText(text, { exact: true }).waitFor(), gone = () => card.waitFor({ state: 'hidden' });
    const seen = () => page.evaluate(() => { const list = window.seen = []; new MutationObserver(() => { const text = document.querySelector('.activity__line').textContent.replace(/\s+/g, ' ').trim(); if (text !== list.at(-1)) list.push(text); }).observe(document.querySelector('#activity'), { subtree: true, childList: true, characterData: true, attributes: true }); });
    const add = async () => { await page.locator('#add-toggle').click(); await page.locator('#add-folder').click(); };
    await gone(); assert.equal(await page.locator('.topbar #pipeline-status').count(), 0, 'nothing in the header');

    // An empty folder says it is watched, and that nothing is in it.
    await add(); await says('Watching Screenshots. No images in it yet.');
    const at = await card.boundingBox(), bar = await page.locator('.topbar').boundingBox();
    assert.ok(at.y >= bar.y + bar.height && at.y < bar.y + bar.height + 40 && at.x + at.width > 1240 && at.x + at.width <= 1280, JSON.stringify(at));
    // Adding it again is not an error.
    await add(); await says('Screenshots is already being watched. No images in it right now.');
    assert.equal(fixture.store.cache.sources.length, 1);

    // New images in it show up, counted, without being asked for.
    await seen(); await Promise.all(Array.from({ length: 8 }, (_, i) => picture(folder, `shot-${i}.png`, i * 40)));
    await fixture.sources.scan(fixture.store.cache.sources[0].id); await fixture.sources.scan(fixture.store.cache.sources[0].id);
    await page.waitForFunction(() => App.state.images.length === 8); await page.waitForFunction(() => /^8 images added$/.test(document.querySelector('#pipeline-status').textContent));
    assert.ok((await page.evaluate(() => window.seen)).some((text) => /^Adding images \d of \d$/.test(text)), JSON.stringify(await page.evaluate(() => window.seen)));
    await add(); await says('Screenshots is already being watched. New images show up by themselves.');

    // Attributes come in batches: one count, and the card stays between them.
    const tell = (type, payload) => fixture.events.broadcast(type, payload);
    tell('describe:phase', { total: 4, imageIds: [] }); await says('Adding attributes');
    tell('describe:done', { imageId: 'x', done: 4, total: 4 }); await says('4 of 4');
    tell('describe:complete', { described: 4, failed: 0 }); tell('pipeline:phase', { phase: 'idle' }); await says('Attributes added to 4 images');
    tell('describe:phase', { total: 4, imageIds: [] }); await says('4 of 8');
    assert.equal(await card.locator('progress').evaluate((el) => el.value / el.max), 0.5);
    tell('describe:done', { imageId: 'x', done: 4, total: 4 }); tell('describe:complete', { described: 4, failed: 0 }); tell('pipeline:phase', { phase: 'idle' }); await says('Attributes added to 8 images');
    // Then it leaves by itself, and the regular look at each folder is silent.
    await gone(); await seen(); await fixture.sources.scan(fixture.store.cache.sources[0].id); await page.waitForTimeout(400);
    assert.deepEqual(await page.evaluate(() => window.seen), []);

    // A problem stays until it is closed.
    tell('pipeline:error', { error: 'No credit left.' }); await says('Attributes stopped: No credit left.');
    await card.getByRole('button', { name: 'Close' }).click(); await gone();

    // Chosen images say so at once, and the card keeps clear of Details.
    await seen(); await page.locator('.tile').first().click(); await page.locator('#details-toggle').click(); await page.waitForTimeout(500);
    const files = await Promise.all([0, 1, 2].map(async (i) => ({ name: `new-${i}.png`, mimeType: 'image/png', buffer: await sharp({ create: { width: 900, height: 700, channels: 3, background: `hsl(${i * 90 + 20}, 30%, 40%)` } }).png().toBuffer() })));
    await page.locator('#file-input').setInputFiles(files); await says('3 images added');
    assert.ok((await page.evaluate(() => window.seen)).some((text) => /^Adding images 0 of 3$/.test(text)));
    const clear = await card.boundingBox(), panel = await page.locator('#detail-drawer').boundingBox(); assert.ok(clear.x + clear.width <= panel.x, 'beside Details, not under it');
    // A folder with images needs no more words than the count.
    await picture(fresh, 'one.png', 200); chosen = fresh; await add(); await page.waitForFunction(() => App.state.images.length === 12); await says('4 images added');
    assert.deepEqual(errors, []);
  } finally { await page.close(); await fixture.close(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); await rm(root, { recursive: true, force: true }); }
}
