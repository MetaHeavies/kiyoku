import test from 'node:test';
import assert from 'node:assert/strict';
import { createLane } from '../src/lane.js';

const soon = () => new Promise((resolve) => setTimeout(resolve, 5));
test('the newest goes first, what nobody waits for is not started, and other work waits', async () => {
  const lane = createLane({ atOnce: 1 }), done = []; let release;
  const first = lane.run(() => new Promise((resolve) => { release = () => { done.push('a'); resolve('a'); }; }));
  const rest = [lane.run(async () => { done.push('b'); }), lane.run(async () => { done.push('c'); }, () => false), lane.run(async () => { done.push('d'); })];
  let calm = false; lane.quiet().then(() => { calm = true; }); await soon(); assert.equal(calm, false);
  release(); assert.equal(await first, 'a'); assert.equal((await Promise.all(rest))[1], null);
  assert.deepEqual(done, ['a', 'd', 'b']); await soon(); assert.equal(calm, true);
});
test('work that fails does not block the lane', async () => {
  const lane = createLane({ atOnce: 1 });
  await assert.rejects(lane.run(async () => { throw new Error('gone'); }), /gone/);
  assert.equal(await lane.run(async () => 'next'), 'next');
});
