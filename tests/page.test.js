import test from 'node:test';
import assert from 'node:assert/strict';
import { fillSlots, readSlots } from '../src/page.js';

const page = '<main>\n  <!-- slot:end -->\n</main>\n<!-- slot:scripts -->\n';

test('slots are filled, and empty ones leave nothing behind', () => {
  assert.equal(fillSlots(page, { end: '<p>Hi</p>\n' }), '<main>\n<p>Hi</p>\n</main>\n');
  assert.equal(fillSlots(page), '<main>\n</main>\n');
});
test('prices and other dollar signs arrive as written', () => {
  assert.match(fillSlots(page, { end: 'a limit of $1, $& and $$\n' }), /a limit of \$1, \$& and \$\$/);
});
test('content for a slot the page does not have is an error', () => {
  assert.throws(() => fillSlots(page, { endd: 'x' }), /endd/);
});
test('one file holds several slots', () => {
  assert.deepEqual(readSlots('Notes.\n<!-- slot:end -->\n<p>A</p>\n<!-- slot:scripts -->\n<b>B</b>\n'), { end: '<p>A</p>\n', scripts: '<b>B</b>\n' });
});
