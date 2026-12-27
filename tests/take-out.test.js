import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readFile, access } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { Store } from '../src/store.js';
import { AssetRepository } from '../src/assets.js';
import { Sources } from '../src/sources.js';
import { createImageAdapter } from '../src/host/images.js';

const exists = (file) => access(file).then(() => true, () => false);

async function fixture(t, count = 3) {
  const root = await mkdtemp(path.join(tmpdir(), 'kiyoku-takeout-'));
  const store = new Store(root, 'library');
  const assets = new AssetRepository(store, { images: createImageAdapter({ timeoutMs: 5000 }) });
  await assets.ready();
  const sources = new Sources(store, assets, { intervalMs: 3600000 });
  await sources.ready();
  t.after(async () => { await sources.close(); await assets.tail; await rm(root, { recursive: true, force: true }); });
  const folder = path.join(root, 'source'); await mkdir(folder);
  for (let n = 0; n < count; n++) await sharp({ create: { width: 80 + n, height: 60, channels: 3, background: ['#cc2211', '#22cc11', '#1122cc'][n] } }).png().toFile(path.join(folder, `${n}.png`));
  const source = await sources.add(folder); await sources.scan(source.id);
  const ids = [0, 1, 2].slice(0, count).map((n) => store.images.find((image) => image.originalName === `${n}.png`).id);
  return { store, assets, sources, source, ids };
}
const whole = (store) => structuredClone({ images: store.images, labels: store.cache.labels, added: store.cache.added, readings: store.cache.readings, descriptions: store.cache.descriptions, collections: store.collections, sources: store.cache.sources, removed: store.cache.meta.removedAssets ?? [] });

test('images taken out come back whole: marks, tags, their place in collections, previews', { timeout: 20000 }, async (t) => {
  const { store, assets, sources, source, ids } = await fixture(t);
  const [a, b, c] = ids;
  store.setLabels(a, ['chair']); store.addTag('red', [a, b]); store.setMarked(a, true); store.setMarked(b, true);
  store.createCollection('Mood'); store.addToCollection(store.collections[0].id, [a, c, b]);
  const before = whole(store), preview = await assets.assetFile(a, 'thumbnail'), original = store.images.find((image) => image.id === a).sourcePath;

  const { removed, undo } = await assets.takeOut([a, b]);
  assert.equal(removed, 2); assert.deepEqual(store.images.map((image) => image.id), [c]);
  assert.deepEqual(store.collections[0].imageIds, [c]);
  assert.ok(await exists(original), 'the original stays'); assert.ok(await exists(preview), 'the preview waits');
  await sources.scan(source.id); assert.equal(store.images.length, 1, 'not added again');

  assert.equal(await assets.putBack(undo), 2);
  const after = whole(store);
  for (const key of ['images', 'labels', 'added', 'readings', 'descriptions', 'removed']) assert.deepEqual(after[key], before[key], key);
  assert.deepEqual(after.collections[0].imageIds, [a, c, b], 'in the same place');
  assert.deepEqual(after.sources[0].excludedPaths, before.sources[0].excludedPaths);
  assert.ok((await readFile(await assets.assetFile(a, 'thumbnail'))).length);
  await sources.scan(source.id); assert.equal(store.images.length, 3, 'and only once');
  await assert.rejects(assets.putBack(undo), /can no longer be undone/, 'once is enough');
});
test('what changed in between is kept', { timeout: 20000 }, async (t) => {
  const { store, assets, ids: [a, b, c] } = await fixture(t);
  store.createCollection('Mood'); store.createCollection('Gone');
  const [mood, gone] = store.collections.map((entry) => entry.id);
  store.addToCollection(mood, [a, b]); store.addToCollection(gone, [a]);
  const { undo } = await assets.takeOut([a]);
  store.setCollectionMembership(mood, b, false); store.addToCollection(mood, [c]); store.deleteCollection(gone);
  await assets.putBack(undo);
  assert.deepEqual(store.collections.map((entry) => entry.imageIds), [[a, c]]);
});
test('only the last removal can be undone, and the previews of the others go', { timeout: 20000 }, async (t) => {
  const { store, assets, sources, source, ids: [a, b, c] } = await fixture(t);
  const previews = await Promise.all([a, b, c].map((id) => assets.assetFile(id, 'thumbnail')));
  const first = await assets.takeOut([a]), second = await assets.takeOut([b]);
  assert.equal(await exists(previews[0]), false); assert.equal(await exists(previews[1]), true);
  await assert.rejects(assets.putBack(first.undo), /can no longer be undone/);
  assert.equal(await assets.putBack(second.undo), 1); assert.equal(store.images.length, 2);
  // Taking the whole folder out ends it as well.
  const third = await assets.takeOut([b]); await sources.remove(source.id);
  await assert.rejects(assets.putBack(third.undo), /can no longer be undone/);
  assert.equal(store.images.length, 0); assert.equal(await exists(previews[1]), false); assert.equal(await exists(previews[2]), false);
});
test('a restart ends the undo and tidies up', { timeout: 20000 }, async (t) => {
  const { store, assets, ids: [a] } = await fixture(t);
  const preview = await assets.assetFile(a, 'thumbnail');
  const { undo } = await assets.takeOut([a]);
  const again = new AssetRepository(store, assets.host); await again.ready();
  assert.equal(await exists(preview), false); assert.equal(store.cache.cleanup.length, 0);
  await assert.rejects(again.putBack(undo), /can no longer be undone/);
});
