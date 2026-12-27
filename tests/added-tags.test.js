import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';

const prompt = { compat: 'v1' };
function library(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'kiyoku-tags-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new Store(root, 'test');
  store.transaction(() => {
    store.cache.images = ['a', 'b'].map((id) => ({ id, revision: 1, availability: 'available' }));
    store._save('images');
  });
  store.setLabels('a', ['mockup', 'laptop'], { kind: 'model', promptCompat: 'v1' });
  return store;
}

test('an added tag sits beside the list and reports who was new', (t) => {
  const store = library(t);
  assert.deepEqual(store.addTag('stone block', ['a', 'b']), ['a', 'b']);
  assert.deepEqual(store.addTag('stone block', ['a']), []);
  assert.deepEqual(store.addTag('laptop', ['a', 'b']), ['b'], 'a already has it from the model');
  assert.deepEqual(store.tagsOf('a'), ['mockup', 'laptop', 'stone block']);
  assert.deepEqual(store.generations.load().added.a, ['stone block'], 'it is on disk');
  assert.ok(store.attributeVocabulary().includes('stone block'), 'the model is offered the word');
});

test('an untagged image is still tagged by the model, and the added tag survives', (t) => {
  const store = library(t);
  store.addTag('stone block', ['b']);
  assert.deepEqual(store.imagesNeedingAttributes(prompt).map((image) => image.id), ['b']);
  store.setLabels('b', ['photo'], { kind: 'model', promptCompat: 'v1' });
  assert.deepEqual(store.tagsOf('b'), ['photo', 'stone block']);
});

test('undo, an edit by hand and removing the image all take the tag away', (t) => {
  const store = library(t);
  store.addTag('stone block', ['a', 'b']);
  store.removeTag('stone block', ['b']);
  assert.deepEqual(store.tagsOf('b'), []);
  store.setLabels('a', ['mockup']);
  assert.deepEqual(store.tagsOf('a'), ['mockup'], 'the edited list is the whole list');
  store.addTag('desk', ['b']);
  store.removeImages(['b']);
  assert.equal(store.cache.added.b, undefined);
});

test('a bad tag name changes nothing', (t) => {
  const store = library(t);
  for (const name of ['', '   ', 'x'.repeat(101), null]) assert.throws(() => store.addTag(name, ['a']), /1–100/);
  assert.deepEqual(store.cache.added, {});
});

test('taking back only an added tag in Details leaves the image to the model', (t) => {
  const store = library(t);
  store.addTag('stone block', ['a', 'b']);
  store.setLabels('b', []);
  assert.deepEqual(store.tagsOf('b'), []);
  assert.deepEqual(store.imagesNeedingAttributes(prompt).map((image) => image.id), ['b']);
  store.setLabels('a', ['mockup', 'laptop']);
  assert.deepEqual(store.tagsOf('a'), ['mockup', 'laptop']);
  assert.equal(store.cache.labels.a.provenance.kind, 'model', 'the model’s own list was not edited');
  store.setLabels('b', ['by hand']);
  assert.equal(store.cache.labels.b.provenance.kind, 'human');
});
