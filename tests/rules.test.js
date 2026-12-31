import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { passedOver, isProject } from '../src/rules.js';
import { Store } from '../src/store.js';
import { AssetRepository } from '../src/assets.js';
import { Sources } from '../src/sources.js';
import { createImageAdapter } from '../src/host/images.js';

test('hidden folders, packages, caches and the user Library are passed over', () => {
  for (const place of ['/a/.git', '/a/node_modules', '/a/Photos.photoslibrary', '/a/Deck.key', '/a/Caches', '/Users/me/Library', '/Volumes/B/Backups.backupdb', '/Volumes/B/2026-12-30-101010.previous', '/Volumes/B/2026-12-30-101010.backup', '/a/_TO_DELETE', '/a/Ready to Delete', '/a/to be deleted', '/a/Trash']) assert.ok(passedOver(place), place);
  for (const place of ['/a/Pictures', '/a/build', '/a/vendor', '/Volumes/Library', '/a/Keynotes', '/a/Deleted scenes', '/a/How to delete a shadow', '/a/Trash Polka']) assert.ok(!passedOver(place), place);
});
test('a project is known by its files, and Git alone does not make one', () => {
  assert.ok(isProject(['a.png', 'package.json'])); assert.ok(isProject(['wp-content']));
  assert.ok(!isProject(['.git', 'a.png']));
});

test('a scan leaves projects out, but not what is already in the library or was chosen', { timeout: 20000 }, async (t) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'kiyoku-rules-')));
  const store = new Store(root, 'library'), assets = new AssetRepository(store, { images: createImageAdapter() });
  await assets.ready();
  const sources = new Sources(store, assets, { intervalMs: 3600000, recheckMs: 3600000 });
  t.after(async () => { await sources.close(); await assets.tail; await rm(root, { recursive: true, force: true }); });
  let height = 30; const put = async (...place) => { const file = path.join(root, ...place); await mkdir(path.dirname(file), { recursive: true }); await sharp({ create: { width: 40, height: height++, channels: 3, background: '#a33' } }).png().toFile(file); };
  await put('Work', 'mine.png'); await put('Work', 'old', 'was-here.png');
  const source = await sources.add(path.join(root, 'Work')); await sources.scan(source.id);
  assert.equal(store.images.length, 2);
  await writeFile(path.join(root, 'Work', 'old', 'package.json'), '{}');
  await put('Work', 'app', 'icon.png'); await writeFile(path.join(root, 'Work', 'app', 'package.json'), '{}');
  await put('Work', 'site', 'node_modules', 'x', 'junk.png');
  await sources.scan(source.id); await sources.scan(source.id);
  assert.deepEqual(store.images.map((image) => image.originalName).sort(), ['mine.png', 'was-here.png']);
  assert.ok(store.images.every((image) => image.availability === 'available' && !image.missing));
  const app = await sources.add(path.join(root, 'Work', 'app')); await sources.scan(app.id);
  assert.ok(store.images.some((image) => image.originalName === 'icon.png'), 'a project someone chooses is read');
});
