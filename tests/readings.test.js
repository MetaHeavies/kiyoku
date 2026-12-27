import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';

const prompt = { compat: 'v1' };
function library(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'kiyoku-readings-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new Store(root, 'test');
  store.transaction(() => { store.cache.images = ['a', 'b'].map((id) => ({ id, revision: 1, availability: 'available' })); store._save('images'); });
  store.saveReadings([{ id: 'a', revision: 1, text: 'Invoice 42', tags: ['screenshot', 'person'] }]);
  return store;
}

test('what the Mac found shows only until the model or you give a list', (t) => {
  const store = library(t);
  assert.deepEqual(store.tagsOf('a'), ['screenshot', 'person']);
  store.addTag('invoice', ['a']);
  assert.deepEqual(store.tagsOf('a'), ['screenshot', 'person', 'invoice'], 'beside added tags');
  assert.deepEqual(store.imagesNeedingAttributes(prompt).map((image) => image.id), ['a', 'b'], 'still untagged to the model');
  assert.deepEqual(store.attributeVocabulary(), ['invoice'], 'the model is not offered the Mac’s words');
  store.setLabels('a', ['document'], { kind: 'model', promptCompat: 'v1' });
  assert.deepEqual(store.tagsOf('a'), ['document', 'invoice']);
  assert.equal(store.cache.readings.a.text, 'Invoice 42', 'the text stays');
});

test('a Mac tag taken off stays off, and the model can still tag the image', (t) => {
  const store = library(t);
  store.setLabels('a', ['screenshot']);
  assert.deepEqual(store.tagsOf('a'), ['screenshot']);
  assert.equal(store.cache.labels.a, undefined);
  store.transaction(() => { store.images[0].revision = 2; store._save('images'); });
  store.saveReadings([{ id: 'a', revision: 2, text: '', tags: ['screenshot', 'person'] }]);
  assert.deepEqual(store.tagsOf('a'), ['screenshot'], 'even when the file is read again');
});

test('adding a word by hand makes the list yours', (t) => {
  const store = library(t);
  store.setLabels('a', ['screenshot', 'person', 'receipt']);
  assert.equal(store.cache.labels.a.provenance.kind, 'human');
  assert.deepEqual(store.tagsOf('a'), ['screenshot', 'person', 'receipt']);
});

test('a tag you add is yours even if the Mac found it first', (t) => {
  const store = library(t);
  assert.deepEqual(store.addTag('person', ['a']), ['a']);
  store.setLabels('a', ['document'], { kind: 'model', promptCompat: 'v1' });
  assert.deepEqual(store.tagsOf('a'), ['document', 'person']);
});

test('old answers are dropped, failures are counted and removing an image removes its text', (t) => {
  const store = library(t);
  store.saveReadings([{ id: 'a', revision: 9, text: 'stale' }, { id: 'gone', revision: 1, text: 'x' }]);
  assert.equal(store.cache.readings.a.text, 'Invoice 42'); assert.equal(store.cache.readings.gone, undefined);
  store.saveReadings([{ id: 'b', revision: 1, failed: true }]); store.saveReadings([{ id: 'b', revision: 1, failed: true }]);
  assert.equal(store.cache.readings.b.failed, 2);
  store.removeImages(['a']);
  assert.equal(store.generations.load().readings.a, undefined);
});
