import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

// The file is a plain browser script, so run it against a bare window.
const window = {};
vm.runInNewContext(await readFile(new URL('../public/js/words.js', import.meta.url), 'utf8'), { window });
const { Words } = window;

test('a general word finds specific ones, one way only', () => {
  assert.ok(Words.matches('computer', ['mockup', 'laptop']));
  assert.ok(Words.matches('computer', ['computer']), 'the exact word still matches');
  assert.ok(!Words.matches('laptop', ['monitor']));
  assert.ok(!Words.matches('laptop', ['computer']));
  for (const word of ['computer', 'phone', 'laptop', 'iphone', 'tablet', 'ipad']) assert.ok(Words.matches('device', [word]), word);
});
test('a member counts as a whole word inside a phrase', () => {
  assert.ok(Words.matches('computer', ['macbook pro']));
  assert.ok(Words.matches('picture', ['oil painting']));
  assert.ok(!Words.matches('phone', ['headphones']));
});
test('ordinary attributes match exactly', () => {
  assert.ok(Words.matches('woman', ['woman']));
  assert.ok(!Words.matches('man', ['woman']));
  assert.ok(!Words.matches('oil', ['oil painting']));
});
test('people and person are the same family', () => {
  assert.equal(Words.canonical('people'), 'person');
  assert.equal(Words.canonical('laptop'), 'laptop');
  assert.ok(Words.matches('person', ['people']));
  assert.ok(Words.matches('people', ['girl']));
});
test('plural and singular find each other', () => {
  assert.deepEqual([...Words.forms('computers')], ['computers', 'computer']);
  for (const [typed, one] of [['laptops', 'laptop'], ['men', 'man'], ['children', 'child'], ['boxes', 'box'], ['bodies', 'body']]) assert.ok(Words.forms(typed).includes(one), typed);
  for (const word of ['glass', 'bus', 'iris', 'gas', 'laptop']) assert.deepEqual([...Words.forms(word)], [word]);
  assert.ok(Words.matches('person', ['women']));
  assert.ok(Words.matches('computer', ['two laptops']));
  assert.ok(!Words.matches('phone', ['headphones']));
});
