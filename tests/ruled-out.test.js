import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';

function library(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'kiyoku-out-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new Store(root, 'test');
  store.transaction(() => {
    store.cache.images = ['a', 'b'].map((id) => ({ id, revision: 1, availability: 'available', addedAt: `2026-01-0${id === 'a' ? 1 : 2}` }));
    store._save('images');
  });
  store.setLabels('a', ['Menswear', 'phone'], { kind: 'model', promptCompat: 'v1' });
  store.addTag('menswear', ['b']);
  return store;
}

test('a ruled out image loses the tag wherever it came from, and gets it back on undo', (t) => {
  const store = library(t);
  assert.deepEqual(store.ruleOut(' MENSWEAR ', ['a', 'b']), ['a', 'b']);
  assert.deepEqual([store.tagsOf('a'), store.tagsOf('b')], [['phone'], []]);
  assert.deepEqual(store.attributeVocabulary(), ['phone']);
  assert.deepEqual(store.generations.load().ruledOut, { a: ['menswear'], b: ['menswear'] }, 'it is on disk');
  assert.deepEqual(store.ruleOut('menswear', ['a']), [], 'once is enough');
  assert.equal(store.cache.labels.a.provenance.kind, 'model', 'the image stays open to later runs');
  assert.deepEqual(store.ruleOut('menswear', ['a', 'b'], false), ['a', 'b']);
  assert.deepEqual([store.tagsOf('a'), store.tagsOf('b')], [['Menswear', 'phone'], ['menswear']]);
  assert.deepEqual(store.cache.ruledOut, {});
});

test('a later run cannot bring the tag back, but a person can', (t) => {
  const store = library(t);
  store.ruleOut('menswear', ['a', 'b']);
  store.setLabels('a', ['menswear', 'desk'], { kind: 'model', promptCompat: 'v1' });
  assert.deepEqual(store.tagsOf('a'), ['desk']);
  store.setLabels('a', ['desk', 'menswear']);
  assert.deepEqual(store.tagsOf('a'), ['desk', 'menswear']);
  store.addTag('Menswear', ['b']);
  assert.deepEqual(store.tagsOf('b'), ['menswear']);
});

test('it goes and comes back with the image, and survives two entries becoming one', (t) => {
  const store = library(t);
  store.ruleOut('menswear', ['b']);
  const taken = store.removeImages(['b']); assert.equal(store.cache.ruledOut.b, undefined);
  store.restoreImages(taken); assert.deepEqual(store.cache.ruledOut.b, ['menswear']);
  store.transaction(() => { store.mergeImages('a', 'b'); });
  assert.deepEqual(store.cache.ruledOut.a, ['menswear']); assert.deepEqual(store.tagsOf('a'), ['phone']);
});

test('changing other tags by hand keeps what is ruled out, so undo still brings it back', (t) => {
  const store = library(t); store.addTag('sale', ['a']);
  store.ruleOut('menswear', ['a', 'b']); store.ruleOut('sale', ['a']);
  store.setLabels('a', ['phone', 'desk']); assert.deepEqual(store.tagsOf('a'), ['phone', 'desk']);
  store.setLabels('b', ['shoes']); assert.deepEqual(store.tagsOf('b'), ['shoes']);
  store.ruleOut('menswear', ['a', 'b'], false); store.ruleOut('sale', ['a'], false);
  assert.deepEqual(store.tagsOf('a').sort(), ['Menswear', 'desk', 'phone', 'sale']); assert.deepEqual(store.tagsOf('b').sort(), ['menswear', 'shoes']);
});

test('nothing to rule out changes nothing', (t) => {
  const store = library(t);
  for (const name of ['', '  ', 'x'.repeat(201), null]) assert.throws(() => store.ruleOut(name, ['a']), /1–200/);
  assert.deepEqual(store.cache.ruledOut, {});
});
