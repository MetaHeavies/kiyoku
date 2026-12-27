import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';

function fixture(t, options) {
  const root = mkdtempSync(path.join(tmpdir(), 'kiyoku-integrity-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new Store(root, 'test', options);
  const image = { id: 'img-1', filename: 'fixture.png', originalName: 'fixture.png', revision: 1, availability: 'available', ownership: 'owned', addedAt: new Date().toISOString(), stages: {} };
  store.transaction(() => { store.cache.images.push(image); store._save('images'); });
  return { store, root, image };
}

// One write that spans several documents: a run's description, attributes
// and stage land together or not at all, whatever point a crash hits.
test('publication failure injection recovers one coherent generation at every boundary', (t) => {
  for (const point of ['document:descriptions', 'document:labels', 'document:images', 'before-publish', 'after-publish']) {
    const { store, image, root } = fixture(t);
    store.generations.fault = (stage) => { if (stage === point) throw new Error('Injected crash'); };
    assert.throws(() => store.transaction(() => {
      store.setDescription(image.id, { text: 'A photo.', model: 'm', provider: 'p', promptVersion: '1', promptCompat: 1 });
      store.setLabels(image.id, ['photo'], { kind: 'model', model: 'm', promptCompat: 1 });
      store.setStage(image.id, 'attributes', { status: 'available' });
    }));
    const recovered = new Store(root, 'test');
    const published = point === 'after-publish';
    assert.equal(Boolean(recovered.descriptions[image.id]), published);
    assert.equal(Boolean(recovered.cache.labels[image.id]), published);
    assert.equal(recovered.images[0].stages.attributes?.status, published ? 'available' : undefined);
  }
});

test('a library from an earlier version opens with its old documents left in place', (t) => {
  const { root } = fixture(t);
  const store = new Store(root, 'test');
  store.transaction(() => { store.cache.taxonomy = { version: 3 }; store._save('taxonomy'); });
  const reopened = new Store(root, 'test');
  assert.equal(reopened.cache.taxonomy, undefined, 'nothing reads it');
  assert.ok(reopened.generations.manifest.files.taxonomy, 'but the manifest still points at it');
  reopened.setMarked('img-1', true);
  assert.ok(new Store(root, 'test').generations.manifest.files.taxonomy, 'and later commits keep it');
});

test('collections add many at once and report only the new members', (t) => {
  const { store, image } = fixture(t);
  const collection = store.createCollection('Moodboard');
  assert.deepEqual(store.addToCollection(collection.id, [image.id]), [image.id]);
  assert.deepEqual(store.addToCollection(collection.id, [image.id]), []);
  store.renameCollection(collection.id, 'Mood');
  assert.equal(store.collections[0].name, 'Mood');
  assert.throws(() => store.addToCollection('nope', [image.id]), /Unknown collection/);
  store.removeImages([image.id]);
  assert.deepEqual(store.collections[0].imageIds, []);
});

test('spend is tracked per calendar month for the monthly cap', (t) => {
  const { store } = fixture(t);
  store.addCost(0.25); store.addCost(0.05); store.addCost(null);
  assert.equal(Math.round(store.spentThisMonth() * 100), 30);
  assert.equal(store.meta.unpricedCalls, 1);
});
