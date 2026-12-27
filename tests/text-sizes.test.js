import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const css = await readFile(new URL('../public/css/styles.css', import.meta.url), 'utf8');

test('text has three sizes: headers, body and supporting', () => {
  assert.deepEqual([...css.matchAll(/^\s*(--text-[\w-]+):/gm)].map((found) => found[1]), ['--text-xs', '--text-sm', '--text-base']);
  // 1rem is 15px. The number while scrolling is a picture, not text.
  const loose = [...css.matchAll(/font-size: ([^;}]+)/g)].map((found) => found[1].trim()).filter((size) => !/^(var\(--text-(xs|sm|base)\)|inherit)$/.test(size));
  assert.deepEqual(loose, ['93.75%', 'clamp(8rem, 15vw, 16rem)']);
});
test('every hint in a field has the same shade', () => {
  assert.equal(css.match(/::placeholder/g).length, 1);
});
