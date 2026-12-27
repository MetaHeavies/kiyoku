import test from 'node:test';
import assert from 'node:assert/strict';
import { closest, examplesOf, suggestions } from '../src/similar.js';

const words = { b1: 'bagel food', b2: 'bagel food sesame', b3: 'bagel food seed', c1: 'bagel food plate', c2: 'food plate', x1: 'laptop screen', x2: 'phone screen', x3: 'laptop desk', x4: 'phone hand' };
const termsOf = (id) => new Map(words[id].split(' ').map((word) => [word, 1]));
const ids = Object.keys(words);

test('the images most like the collection come first, without its own', () => {
  const { images } = closest({ ids, members: ['b1', 'b2', 'b3'], termsOf });
  assert.deepEqual(images.map(([id]) => id), ['c1', 'c2'], 'what shares nothing is left out');
  assert.ok(images[0][1] > images[1][1]);
});

test('images turned down before are left out, and there are never more than asked for', () => {
  assert.deepEqual(closest({ ids, members: ['b1', 'b2', 'b3'], skip: ['c1'], termsOf }).images.map(([id]) => id), ['c2']);
  assert.equal(closest({ ids, members: ['b1', 'b2', 'b3'], limit: 1, termsOf }).images.length, 1);
});

test('the usual score is how close a member is to the others', () => {
  const { images, usual } = closest({ ids, members: ['b1', 'b2', 'b3'], termsOf });
  assert.ok(images[0][1] >= usual * 0.8, 'another bagel is about as close');
  assert.ok(images[1][1] < usual, 'something that only shares a plate is not');
  assert.equal(closest({ ids, members: ['b1'], termsOf }).usual, 0, 'one image says nothing about what is usual');
});

test('a collection of nothing, or of images that are gone, has nothing like it', () => {
  assert.deepEqual(closest({ ids, members: [], termsOf }), { images: [], usual: 0 });
  assert.deepEqual(closest({ ids, members: ['gone'], termsOf }).images, []);
});

test('the examples are typical ones, always the same, and no more than four', () => {
  const members = ['b1', 'b2', 'b3', 'c1', 'c2', 'x1'];
  const examples = examplesOf({ ids, members, termsOf });
  assert.equal(examples.length, 4); assert.equal(new Set(examples).size, 4);
  assert.ok(!examples.includes('x1'), 'the odd one out is not an example');
  assert.deepEqual(examplesOf({ ids, members: [...members].reverse(), termsOf }), examples);
  assert.deepEqual(examplesOf({ ids, members: ['b1', 'b2'], termsOf }).sort(), ['b1', 'b2']);
});

test('what is far less alike than the collection itself, marked or missing is not suggested', () => {
  const tags = { a1: ['bagel', 'seed'], a2: ['bagel', 'seed'], near: ['bagel', 'seed'], far: ['seed', 'garden', 'spade', 'flower', 'tree', 'path'], marked: ['bagel', 'seed'], gone: ['bagel', 'seed'], other: ['laptop'] };
  const images = Object.keys(tags).map((id) => ({ id, availability: id === 'gone' ? 'missing' : 'available', marked: id === 'marked' }));
  const store = { images, descriptions: {}, collections: [{ id: 'c', imageIds: ['a1', 'a2'] }], tagsOf: (id) => tags[id] };
  assert.deepEqual(suggestions(store, 'c').map(([id]) => id), ['near']);
});
