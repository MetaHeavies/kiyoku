import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile, readdir, readFile, rename, realpath } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { Store } from '../src/store.js';
import { AssetRepository } from '../src/assets.js';
import { Sources } from '../src/sources.js';
import { createImageAdapter } from '../src/host/images.js';

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'kiyoku-assets-'));
  const store = new Store(root, 'library');
  const assets = new AssetRepository(store, { images: createImageAdapter({ timeoutMs: 5000 }) });
  await assets.ready();
  const sources = new Sources(store, assets, { intervalMs: 3600000 });
  await sources.ready();
  t.after(async () => { await sources.close(); await assets.tail; await rm(root, { recursive: true, force: true }); });
  const source = path.join(root, 'source'); await mkdir(source);
  const file = path.join(source, 'image.png');
  await sharp({ create: { width: 80, height: 60, channels: 3, background: '#cc2211' } }).png().toFile(file);
  return { root, store, assets, sources, source, file };
}
test('owned ingest validates before commit, deduplicates, cleans staging and deletes all asset URLs', { timeout: 15000 }, async (t) => {
  const { store, assets, file } = await fixture(t);
  const { image } = await assets.ingest(file);
  assert.equal(store.images.length, 1);
  assert.equal(image.metadata.width, 80);
  assert.equal(image.localAnalysis.color.family, 'red');
  assert.equal((await assets.ingest(file)).duplicate, true);
  assert.deepEqual(await readdir(assets.stage), []);
  const original = await assets.assetFile(image.id);
  const thumb = await assets.assetFile(image.id, 'thumbnail');
  await assets.remove([image.id]);
  assert.equal(await assets.assetFile(image.id), null);
  await assert.rejects(readFile(original)); await assert.rejects(readFile(thumb));
  assert.ok((await readFile(file)).length, 'external upload source is untouched');
});
test('a corrupt file is refused, limits are enforced, and failed publication leaves no record', { timeout: 15000 }, async (t) => {
  const { root, store, assets, file } = await fixture(t);
  const bad = path.join(root, 'bad.png'); await writeFile(bad, 'not an image');
  await assert.rejects(assets.ingest(bad));
  assert.equal(store.images.length, 0);
  assets.maxBytes = 5; await assert.rejects(assets.ingest(file)); assets.maxBytes = 100 * 1024 ** 2;
  store.generations.fault = (point) => { if (point === 'before-publish') throw new Error('Publication failure'); };
  await assert.rejects(assets.ingest(file));
  assert.equal(store.images.length, 0); assert.deepEqual(await readdir(store.imagesDir), []); assert.deepEqual(await readdir(assets.stage), []);
});
test('in-place indexing preserves originals, human tags, identity across changes/moves, and cached data offline', { timeout: 20000 }, async (t) => {
  const { store, assets, sources, source, file } = await fixture(t);
  const registration = await sources.add(source); await sources.scan(registration.id);
  assert.equal(store.images.length, 1);
  const id = store.images[0].id;
  assert.equal(store.images[0].ownership, 'referenced'); assert.deepEqual(await readdir(store.imagesDir), []);
  store.setLabels(id, ['Keep this']);
  await sharp({ create: { width: 70, height: 50, channels: 3, background: '#1122cc' } }).png().toFile(file);
  await sources.scan(registration.id);
  assert.equal(store.images[0].id, id); assert.equal(store.images[0].revision, 2);
  assert.deepEqual(store.cache.labels[id].values, ['Keep this']);
  const moved = path.join(source, 'renamed.png'); await rename(file, moved); await sources.scan(registration.id);
  assert.equal(store.images[0].id, id); assert.equal(store.images[0].sourcePath, await realpath(moved));
  const offline = source + '-offline'; await rename(source, offline); await sources.scan(registration.id);
  assert.equal(store.images[0].availability, 'unavailable'); assert.ok(await readFile(await assets.assetFile(id, 'thumbnail')));
  await rename(offline, source); await sources.scan(registration.id);
  assert.equal(store.images[0].availability, 'available');
  await sources.pause(registration.id, true); await assets.remove([id]);
  assert.ok((await readFile(moved)).length);
});
test('exact duplicate locations share content without losing independent human organization', { timeout: 15000 }, async (t) => {
  const { store, assets, sources, source, file } = await fixture(t);
  await writeFile(path.join(source, 'copy.png'), await readFile(file));
  const registration = await sources.add(source); await sources.scan(registration.id); await sources.pause(registration.id, true);
  assert.equal(store.images.length, 2);
  const [a, b] = store.images; store.setLabels(a.id, ['First']); store.setLabels(b.id, ['Second']);
  assert.equal(a.thumbnail.file, b.thumbnail.file);
  await assets.remove([a.id]);
  assert.deepEqual(store.cache.labels[b.id].values, ['Second']);
  assert.ok(await readFile(await assets.assetFile(b.id, 'thumbnail')));
});

test('a file moved between sources keeps its record, and a live second copy stays separate', { timeout: 15000 }, async (t) => {
  const { root, store, sources, source, file } = await fixture(t);
  const other = path.join(root, 'other'); await mkdir(other);
  const first = await sources.add(source); await sources.scan(first.id);
  const second = await sources.add(other);
  const id = store.images[0].id; store.setLabels(id, ['Keep this']);
  const moved = path.join(other, 'moved.png'); await rename(file, moved);
  await sources.scan(second.id); await sources.scan(first.id);
  assert.equal(store.images.length, 1);
  assert.equal(store.images[0].id, id); assert.equal(store.images[0].sourceId, second.id);
  assert.equal(store.images[0].sourcePath, await realpath(moved)); assert.equal(store.images[0].availability, 'available');
  assert.deepEqual(store.cache.labels[id].values, ['Keep this']);
  await writeFile(path.join(source, 'copy.png'), await readFile(moved)); await sources.scan(first.id);
  assert.equal(store.images.length, 2, 'an identical file in another live location is its own image');
  await sources.pause(first.id, true); await sources.pause(second.id, true);
});
test('linking the folder that holds an imported original adopts the copy', { timeout: 15000 }, async (t) => {
  const { store, assets, sources, source, file } = await fixture(t);
  const { image } = await assets.ingest(file);
  store.setLabels(image.id, ['Keep this']);
  assert.equal(image.ownership, 'owned');
  const registration = await sources.add(source); await sources.scan(registration.id); await sources.pause(registration.id, true);
  assert.equal(store.images.length, 1);
  const [adopted] = store.images;
  assert.equal(adopted.id, image.id); assert.equal(adopted.ownership, 'referenced');
  assert.equal(adopted.sourcePath, await realpath(file));
  assert.deepEqual(store.cache.labels[image.id].values, ['Keep this']);
  assert.equal((await assets.assetFile(image.id)), await realpath(file), 'the library now serves the original');
});

test('removed source paths stay excluded after resumed watching and scan', async (t) => {
  const { store, assets, sources, source, file } = await fixture(t);
  const registration = await sources.add(source); await sources.scan(registration.id);
  const id = store.images[0].id; await assets.remove([id]); await sources.scan(registration.id);
  assert.equal(store.images.length, 0); assert.ok(await readFile(file));
  assert.ok(sources.get(registration.id).excludedPaths.length);
});

test('ingest and delete serialize and recover interrupted cleanup without resurrecting URLs', async (t) => {
  const { store, assets, file, root } = await fixture(t);
  const ingest = assets.ingest(file); const queuedDelete = assets.exclusive(async () => store.images.map((image) => image.id));
  const result = await ingest; assert.deepEqual(await queuedDelete, [result.image.id]);
  const originalCleanup = assets.cleanup.bind(assets); assets.cleanup = async () => {};
  await assets.remove([result.image.id]); assert.ok(store.cache.cleanup.length);
  const reopened = new Store(root, 'library'); const repository = new AssetRepository(reopened, assets.host); await repository.ready();
  assert.equal(reopened.cache.cleanup.length, 0); assert.equal(await repository.assetFile(result.image.id,'thumbnail'), null);
  assets.cleanup = originalCleanup;
});

test('pixel and decoder lifetime limits reject inputs before publication', async (t) => {
  const { store, assets, file } = await fixture(t);
  assets.host.images = createImageAdapter({ maxPixels: 100, timeoutMs: 5000 }); await assert.rejects(assets.ingest(file), /pixel/i);
  assets.host.images = createImageAdapter({ timeoutMs: 1 }); await assert.rejects(assets.ingest(file), /timed out/);
  assert.equal(store.images.length, 0); assert.deepEqual(await readdir(assets.stage), []);
});

test('source discovery excludes its own managed library and symlink escapes', async (t) => {
  const { root, assets, sources, store } = await fixture(t);
  await assert.rejects(sources.add(store.imagesDir), /outside the Kiyoku library directory/);
  const { symlink } = await import('node:fs/promises');
  await symlink(store.imagesDir, path.join(root, 'source', 'escape'));
  const registration = await sources.add(root); await sources.scan(registration.id); await sources.pause(registration.id, true);
  assert.equal(store.images.length, 1);
  assert.ok(store.images.every((image) => !image.sourcePath.includes('/library/')));
});
test('a decode ignores the messages Node sends in watch mode', { timeout: 15000 }, async (t) => {
  const { root, file } = await fixture(t);
  // node --watch sets this, and every forked child then reports its imports
  // over the same channel as the decode result.
  process.env.WATCH_REPORT_DEPENDENCIES = '1';
  t.after(() => { delete process.env.WATCH_REPORT_DEPENDENCIES; });
  const result = await createImageAdapter({ timeoutMs: 5000 }).derive(file, path.join(root, 'thumb.webp'));
  assert.equal(result?.metadata?.width, 80);
});

test('removing a folder takes its images out, and adding it again brings each back once', { timeout: 15000 }, async (t) => {
  const { root, store, assets, sources, source, file } = await fixture(t);
  const other = path.join(root, 'other'); await mkdir(other);
  await sharp({ create: { width: 90, height: 60, channels: 3, background: '#2211cc' } }).png().toFile(path.join(other, 'kept.png'));
  const gone = await sources.add(source), kept = await sources.add(other);
  await sources.scan(gone.id); await sources.scan(kept.id);
  const collection = store.createCollection('Mood');
  store.addToCollection(collection.id, store.images.map((image) => image.id));
  await sources.remove(gone.id);
  assert.deepEqual(store.images.map((image) => image.originalName), ['kept.png']);
  assert.deepEqual(store.collections[0].imageIds, [store.images[0].id]);
  assert.equal((await readdir(assets.thumbs)).length, 1);
  assert.ok(await readFile(file), 'the original is untouched');
  const again = await sources.add(source); await sources.scan(again.id);
  assert.deepEqual(store.images.map((image) => image.originalName).sort(), ['image.png', 'kept.png']);
});
