// The side panels, dragging into collections, and messages, in a browser with
// a small library of their own. browser-check.mjs runs this beside its own
// checks; it also runs alone.
import { checkPanels } from './panels-check.mjs';
import { checkSmooth } from './smooth-check.mjs';
import { checkTray } from './tray-check.mjs';
import { checkToaster } from './toaster-check.mjs';
import { checkRuleOut } from './rule-out-check.mjs';
import { checkNotes } from './notes-check.mjs';
import { checkActivity } from './activity-check.mjs';
import { chromium } from '@playwright/test';
import { createServer } from '../src/server.js';
import { mkdtemp, mkdir, rm, utimes } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
import sharp from 'sharp';

const appRoot = path.resolve(import.meta.dirname, '..');
const root = await mkdtemp(path.join(tmpdir(), 'kiyoku-library-'));
const fixture = createServer({ appRoot, paths: { collections: root, inbox: path.join(root, 'Inbox'), home: path.join(root, 'home') }, loadConfig: () => ({ collection: 'test' }), saveSettings() {}, capabilities: {} });
await fixture.ready;
const folder = path.join(root, 'source'); await mkdir(folder);
await Promise.all(Array.from({ length: 9 }, (_, i) => sharp({ create: { width: 900 + i * 90, height: 750 + (i % 3) * 360, channels: 3, background: `hsl(${i * 40}, 60%, 55%)` } }).png().toFile(path.join(folder, `image-${i}.png`))));
// Search reads dates too, so on the 31st an image called 3 would be all of them.
await Promise.all(Array.from({ length: 9 }, (_, i) => utimes(path.join(folder, `image-${i}.png`), new Date('2026-02-14'), new Date('2026-02-14'))));
const source = await fixture.sources.add(folder); await fixture.sources.scan(source.id); await fixture.sources.pause(source.id, true);
const server = fixture.app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}) });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } }); page.setDefaultTimeout(10000);
  const errors = []; page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(`http://127.0.0.1:${server.address().port}`); await page.waitForFunction(() => window.App?.state.images.length === 9);
  await page.evaluate(async () => { await Api.createCollection('Moodboard', [App.visibleIds()[0]]); await App.refresh(); });
  await checkPanels(page, fixture.store);
  await checkTray(page, fixture.store);
  await checkToaster(page);
  await checkRuleOut(page, fixture.store);
  await checkNotes(page, fixture.store);
  await checkSmooth(page);
  await checkActivity(browser);
  assert.deepEqual(errors, []); console.log('Library checks passed: side panels, dragging into collections, messages, adding images.');
} finally { await browser.close(); await fixture.close(); server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); await rm(root, { recursive: true, force: true }); }
