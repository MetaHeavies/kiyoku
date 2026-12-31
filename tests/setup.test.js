import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { createServer } from '../src/server.js';
import { createFilesystemAdapter } from '../src/host/filesystem.js';

const appRoot = path.resolve(import.meta.dirname, '..');
async function app(t, { answer = 'ready', inbox, ...extra } = {}) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'kiyoku-setup-'))), home = path.join(root, 'home'); await mkdir(home);
  const mac = { answer, opened: 0 }; const saved = [];
  const runtime = createServer({
    appRoot, paths: { collections: root, home },
    loadConfig: () => ({ collection: 'test', inbox: inbox ?? path.join(home, 'Desktop', 'Inbox') }),
    saveSettings: (value) => saved.push(value),
    folderCheck: (place, { signal }) => (mac.answer === 'silent' ? new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('ended')))) : Promise.resolve(mac.answer)),
    openPrivacySettings: async () => { mac.opened++; }, recognise: async () => [], ...extra,
  });
  await runtime.ready;
  const server = runtime.app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await runtime.close(); server.closeAllConnections(); server.close(); await rm(root, { recursive: true, force: true }); });
  const post = async (url, body = {}) => { const res = await fetch(origin + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: res.status, body: await res.json() }; };
  const drop = async () => {
    const form = new FormData(); form.append('images', new Blob([await sharp({ create: { width: 40, height: 30, channels: 3, background: '#cc2211' } }).png().toBuffer()], { type: 'image/png' }), 'dropped.png');
    const res = await fetch(`${origin}/api/upload`, { method: 'POST', body: form }); return { status: res.status, body: await res.json() };
  };
  const state = async () => (await fetch(`${origin}/api/state`)).json();
  return { ...runtime, origin, mac, home, saved, post, drop, state };
}

test('an Inbox macOS guards is asked about before images go into it', { timeout: 20000 }, async (t) => {
  const f = await app(t, { answer: 'silent' });
  const waiting = await f.drop(); assert.equal(waiting.status, 409); assert.match(waiting.body.error, /macOS is asking/);
  f.access.forget(path.join(f.home, 'Desktop')); f.mac.answer = 'refused';
  assert.match((await f.drop()).body.error, /not letting Kiyoku use the Inbox/);
  f.mac.answer = 'ready'; assert.equal((await f.drop()).status, 200); assert.equal(f.store.images.length, 1);
});

test('an Inbox path may start with ~', { timeout: 20000 }, async (t) => {
  const f = await app(t, { inbox: '~/Pictures/Inbox' }); assert.equal((await f.drop()).status, 200);
  assert.equal(f.store.cache.sources[0].path, path.join(f.home, 'Pictures', 'Inbox'));
});

test('the reading switch saves on its own', { timeout: 20000 }, async (t) => {
  const f = await app(t);
  assert.equal((await f.post('/api/settings', { readOnMac: false })).status, 200);
  assert.equal(f.settings.snapshot().reading.on, false); assert.equal(f.saved.at(-1).reading.on, false);
  assert.equal((await f.post('/api/settings', { readOnMac: 'yes' })).status, 400);
});

test('the page learns what this computer can do, and can open System Settings', { timeout: 20000 }, async (t) => {
  const mac = await app(t); const { capabilities, reading } = await mac.state();
  assert.equal(capabilities.localVision, true); assert.equal(capabilities.folderPermission, true); assert.deepEqual(reading, { on: true, left: 0, failed: 0, problem: null });
  assert.equal((await mac.post('/api/sources/privacy')).status, 200); assert.equal(mac.mac.opened, 1);
  const other = await app(t, { folderCheck: null, recognise: null, openPrivacySettings: null });
  assert.equal((await other.state()).capabilities.localVision, false); assert.equal((await other.post('/api/sources/privacy')).status, 501);
});

test('images waiting for an answer do not hold up the rest of the start', { timeout: 20000 }, async (t) => {
  const f = await app(t, { answer: 'silent' }); const at = path.join(f.home, 'Desktop');
  f.store.transaction(() => {
    f.store.cache.sources = [{ id: 's', path: at, status: 'ready', excludedPaths: [] }];
    f.store.cache.images = Array.from({ length: 50 }, (_, i) => ({ id: `i${i}`, sourceId: 's', sourcePath: path.join(at, `${i}.png`), ownership: 'referenced' }));
    f.store._save('sources'); f.store._save('images');
  });
  const started = Date.now(); await f.assets.backfill(); assert.ok(Date.now() - started < 5000);
});

test('clearing the library leaves no images, collections or folders, and a folder can be added again', { timeout: 20000 }, async (t) => {
  const f = await app(t);
  const folder = path.join(f.home, 'Pictures'); await mkdir(folder);
  const original = path.join(folder, 'one.png');
  await sharp({ create: { width: 50, height: 30, channels: 3, background: '#2211cc' } }).png().toFile(original);
  const { body } = await f.post('/api/sources', { path: folder }); await f.sources.scan(body.source.id);
  await f.drop();
  await f.post('/api/collections', { name: 'Mood', imageIds: f.store.images.map((image) => image.id) });
  assert.equal(f.store.images.length, 2);
  assert.equal((await f.post('/api/clear')).status, 200);
  assert.deepEqual([f.store.images, f.store.collections, f.store.cache.sources.filter((source) => source.status !== 'removed')], [[], [], []]);
  assert.ok(existsSync(original));
  const again = await f.post('/api/sources', { path: folder }); assert.equal(again.status, 200);
  await f.sources.scan(again.body.source.id);
  assert.deepEqual(f.store.images.map((image) => image.originalName), ['one.png']);
});

test('after clearing, a dropped image does not bring the old Inbox back', { timeout: 20000 }, async (t) => {
  const f = await app(t);
  await f.drop(); await f.post('/api/clear');
  assert.equal((await f.drop()).status, 200);
  const inbox = f.store.cache.sources.find((source) => source.status !== 'removed'); await f.sources.scan(inbox.id);
  assert.deepEqual(f.store.images.map((image) => image.originalName), ['dropped 2.png']);
  // A name used before the clear is free again once its file has gone.
  await f.post('/api/clear');
  await rm(path.join(f.home, 'Desktop', 'Inbox', 'dropped.png'));
  assert.deepEqual((await f.drop()).body.errors, []);
  assert.deepEqual(f.store.images.map((image) => image.originalName), ['dropped.png']);
});

test('an image on another computer opens from there, and no copy stays', { timeout: 20000 }, async (t) => {
  let volumes; const real = createFilesystemAdapter();
  const f = await app(t, { filesystem: { ...real, get volumes() { return volumes; }, drives: async () => [{ path: path.join(volumes, 'Mini'), network: true }] } });
  volumes = path.join(path.dirname(f.home), 'Volumes'); const place = path.join(volumes, 'Mini', 'Archive'); await mkdir(place, { recursive: true });
  const bytes = await sharp({ create: { width: 90, height: 60, channels: 3, background: '#36c' } }).png().toBuffer(); await writeFile(path.join(place, 'far.png'), bytes);
  const source = await f.sources.add(place); await f.sources.scan(source.id); assert.equal(f.sources.get(source.id).network, true);
  const answer = await fetch(`${f.origin}/api/assets/${f.store.images[0].id}/original`);
  assert.deepEqual(Buffer.from(await answer.arrayBuffer()), bytes); assert.equal(answer.headers.get('cache-control'), 'no-store');
  assert.ok(!existsSync(path.join(f.store.root, 'near'))); assert.deepEqual(await readdir(path.join(f.store.root, '.staging')), []);
});
