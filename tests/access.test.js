import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { createAccess } from '../src/access.js';
import { createFolderCheck } from '../src/host/folder-check.js';
import { createImageAdapter } from '../src/host/images.js';
import { AssetRepository } from '../src/assets.js';
import { Sources } from '../src/sources.js';
import { Store } from '../src/store.js';

// macOS in miniature: a question for each folder, answered when the test says.
function person() {
  const questions = new Map(); const asked = [];
  const check = (place, { signal }) => new Promise((resolve, reject) => {
    asked.push(place); questions.set(place, resolve);
    signal.addEventListener('abort', () => reject(new Error('ended')), { once: true });
  });
  return { check, asked, answer: (place, value) => questions.get(place)(value) };
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

test('one question at a time, and one answer serves the whole place', async () => {
  const mac = person(); const access = createAccess({ check: mac.check, home: '/Users/me' });
  const first = access.ask('/Users/me/Desktop/Screenshots'), same = access.ask('/Users/me/Desktop');
  const second = access.ask('/Users/me/Downloads'); await tick();
  assert.deepEqual(mac.asked, ['/Users/me/Desktop'], 'the next waits its turn');
  mac.answer('/Users/me/Desktop', 'ready');
  assert.equal(await first, 'ready'); assert.equal(await same, 'ready'); await tick();
  assert.deepEqual(mac.asked, ['/Users/me/Desktop', '/Users/me/Downloads']);
  mac.answer('/Users/me/Downloads', 'refused'); assert.equal(await second, 'refused');
  assert.equal(await access.ask('/Users/me/Desktop/Other'), 'ready', 'an allowed place is not asked about again');
  assert.equal(mac.asked.length, 2);
});

test('places are the ones macOS guards, a drive, or the folder itself', () => {
  const { placeOf } = createAccess({ home: '/Users/me' });
  assert.equal(placeOf('/Users/me/Documents/a/b.png', '/Users/me'), '/Users/me/Documents');
  assert.equal(placeOf('/Users/me/Library/CloudStorage/Dropbox/x/a.png', '/Users/me'), '/Users/me/Library/CloudStorage/Dropbox', 'each cloud service is asked about on its own');
  assert.equal(placeOf('/Volumes/Photos/2024/a.png', '/Volumes/Photos/2024'), '/Volumes/Photos');
  assert.equal(placeOf('/Users/me/Desktopish/a.png', '/Users/me/Desktopish'), '/Users/me/Desktopish');
});

test('a folder macOS never asks about does not wait behind one it does', async () => {
  const mac = person(); const access = createAccess({ check: mac.check, home: '/Users/me' });
  access.ask('/Users/me/Desktop'); const photos = access.ask('/Users/me/Photos'); await tick();
  assert.deepEqual(mac.asked.sort(), ['/Users/me/Desktop', '/Users/me/Photos']);
  mac.answer('/Users/me/Photos', 'ready'); assert.equal(await photos, 'ready'); access.close();
});

test('a quick caller is told it is waiting, and closing ends every wait', async () => {
  const mac = person(); const access = createAccess({ check: mac.check, home: '/Users/me' });
  assert.equal(await access.soon('/Users/me/Desktop/a.png', '/Users/me/Desktop', 20), 'waiting');
  const waiting = access.ask('/Users/me/Desktop'), behind = access.ask('/Users/me/Documents');
  access.close();
  assert.equal(await waiting, 'stopped'); assert.equal(await behind, 'stopped');
});

test('the check opens the folder in a process of its own', async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'kiyoku-check-')); t.after(() => rm(root, { recursive: true, force: true }));
  const check = createFolderCheck({ platform: 'darwin' });
  assert.equal(await check(root), 'ready');
  assert.equal(await check(path.join(root, 'gone')), 'missing');
  const refused = createFolderCheck({ platform: 'darwin', execute: (file, args, options, done) => done(Object.assign(new Error(), { code: 2 })) });
  assert.equal(await refused(root), 'refused');
  assert.equal(createFolderCheck({ platform: 'linux' }), null);
});

async function library(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'kiyoku-access-')); const mac = person();
  const store = new Store(root, 'library'); const { realpath } = await import('node:fs/promises');
  const home = await realpath(root); const access = createAccess({ check: mac.check, home });
  const assets = new AssetRepository(store, { images: createImageAdapter({ timeoutMs: 5000 }), access }); await assets.ready();
  const sources = new Sources(store, assets, { intervalMs: 3600000 }); await sources.ready();
  t.after(async () => { await sources.close(); await assets.tail; await rm(root, { recursive: true, force: true }); });
  const folder = async (name) => {
    const at = path.join(home, name); await mkdir(at, { recursive: true });
    await sharp({ create: { width: 40, height: 30, channels: 3, background: '#cc2211' } }).png().toFile(path.join(at, 'image.png')); return at;
  };
  const status = async (id, value) => { for (let i = 0; i < 200 && sources.get(id).status !== value; i++) await tick(); assert.equal(sources.get(id).status, value); };
  return { store, assets, sources, mac, home, folder, status };
}

test('an unanswered folder says it is waiting and is never watched or read', { timeout: 15000 }, async (t) => {
  const f = await library(t); const desktop = await f.folder('Desktop');
  const source = await f.sources.add(desktop); await f.status(source.id, 'waiting');
  assert.equal(f.sources.watchers.size, 0); assert.equal(f.store.images.length, 0);
  f.mac.answer(desktop, 'ready'); await f.sources.scan(source.id);
  assert.equal(f.store.images.length, 1); assert.equal(f.sources.watchers.size, 1); assert.equal(f.sources.get(source.id).status, 'ready');
});

test('a waiting folder keeps its images and can be removed without an answer', { timeout: 15000 }, async (t) => {
  const f = await library(t); const desktop = await f.folder('Desktop');
  const source = await f.sources.add(desktop); await tick(); f.mac.answer(desktop, 'ready'); await f.sources.scan(source.id);
  f.sources.access.forget(desktop); f.sources.scan(source.id); await f.status(source.id, 'waiting');
  assert.equal(f.store.images[0].availability, 'available');
  assert.equal(await f.assets.assetFile(f.store.images[0].id), null, 'opening it does not get stuck');
  await f.sources.remove(source.id); assert.equal(f.sources.get(source.id).status, 'removed');
});

test('a refused folder says so, and trying again asks again', { timeout: 15000 }, async (t) => {
  const f = await library(t); const desktop = await f.folder('Desktop');
  const source = await f.sources.add(desktop); await tick(); f.mac.answer(desktop, 'refused'); await f.status(source.id, 'refused');
  assert.equal(f.sources.watchers.size, 0);
  const again = f.sources.retry(source.id); await tick(); assert.equal(f.mac.asked.length, 2);
  f.mac.answer(desktop, 'ready'); await again; assert.equal(f.sources.get(source.id).status, 'ready'); assert.equal(f.store.images.length, 1);
});

test('a guarded folder inside another is asked about when a scan reaches it', { timeout: 15000 }, async (t) => {
  const f = await library(t); await f.folder('Pictures'); const documents = await f.folder('Documents/scans');
  // The library itself lives here too, and a scan leaves it out.
  const source = await f.sources.add(f.home); await tick(); f.mac.answer(f.home, 'ready');
  for (let i = 0; i < 100 && f.mac.asked.length < 2; i++) await tick();
  assert.deepEqual(f.mac.asked, [f.home, path.dirname(documents)]);
  f.mac.answer(path.dirname(documents), 'refused'); await f.sources.scan(source.id);
  assert.equal(f.store.images.length, 1); assert.equal(f.sources.get(source.id).status, 'ready'); assert.equal(f.sources.get(source.id).errorCount, 1);
});

test('a wait that is cut short never counts the images as missing', { timeout: 15000 }, async (t) => {
  const f = await library(t); const desktop = await f.folder('Desktop');
  const source = await f.sources.add(desktop); await tick(); f.mac.answer(desktop, 'ready'); await f.sources.scan(source.id);
  f.sources.access.forget(desktop); const scan = f.sources.scan(source.id); await tick();
  f.sources.access.forget(desktop); await scan;
  assert.equal(f.store.images[0].availability, 'available');
});

test('a file added by an upload and a scan at the same moment is one image', { timeout: 15000 }, async (t) => {
  const f = await library(t); const inbox = await f.folder('Inbox');
  const source = await f.sources.add(inbox); await tick(); f.mac.answer(inbox, 'ready'); await f.sources.scan(source.id);
  const file = path.join(inbox, 'dropped.png');
  await sharp({ create: { width: 50, height: 30, channels: 3, background: '#1122cc' } }).png().toFile(file);
  const [first, second] = await Promise.all([f.assets.ingest(file, { source }), f.assets.ingest(file, { source })]);
  assert.equal(first.image.id, second.image.id); assert.equal(f.store.images.length, 2);
});
