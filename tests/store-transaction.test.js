import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';

// Characterisation tests for transaction rollback, written BEFORE changing how
// the snapshot is taken. Rollback is the reason the whole cache was cloned on
// every write; these pin the behaviour that must survive making it cheaper.
function store(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'kiyoku-tx-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const s = new Store(root, 'test');
  s.transaction(() => { s.cache.labels = { seed: { values: ['a'] } }; s._save('labels'); });
  return s;
}

test('a committed transaction persists, in memory and on disk', (t) => {
  const s = store(t);
  s.transaction(() => { s.cache.labels.added = { values: ['x'] }; s._save('labels'); });
  assert.deepEqual(s.cache.labels.added.values, ['x']);
  assert.deepEqual(s.generations.load().labels.added.values, ['x'], 'and it survives a reload');
});

test('a throwing transaction leaves no trace of its mutations', (t) => {
  const s = store(t);
  assert.throws(() => s.transaction(() => {
    s.cache.labels.ghost = { values: ['should vanish'] };
    s.cache.labels.seed.values.push('mutated nested');
    s._save('labels');
    throw new Error('boom');
  }), /boom/);

  assert.equal(s.cache.labels.ghost, undefined, 'the added key is gone');
  assert.deepEqual(s.cache.labels.seed.values, ['a'], 'the nested mutation is undone');
  assert.deepEqual(s.generations.load().labels.seed.values, ['a'], 'disk was never touched');
});

test('rollback restores across several documents at once', (t) => {
  const s = store(t);
  s.transaction(() => { s.cache.meta = { costUsd: 1 }; s._save('meta'); });
  assert.throws(() => s.transaction(() => {
    s.cache.meta.costUsd = 999;
    s.cache.labels.seed.values = ['clobbered'];
    s._save('meta'); s._save('labels');
    throw new Error('boom');
  }), /boom/);
  assert.equal(s.cache.meta.costUsd, 1);
  assert.deepEqual(s.cache.labels.seed.values, ['a']);
});

test('a nested transaction commits once, with the outer one', (t) => {
  const s = store(t);
  let commits = 0;
  const real = s.generations.commit.bind(s.generations);
  s.generations.commit = (state, keys) => { commits++; return real(state, keys); };
  s.transaction(() => {
    s.transaction(() => { s.cache.labels.one = { values: ['1'] }; s._save('labels'); });
    s.transaction(() => { s.cache.labels.two = { values: ['2'] }; s._save('labels'); });
  });
  assert.equal(commits, 1, 'nested work shares the outer commit');
  assert.ok(s.cache.labels.one && s.cache.labels.two);
});

test('a throw inside a nested transaction rolls back the whole outer one', (t) => {
  const s = store(t);
  assert.throws(() => s.transaction(() => {
    s.transaction(() => { s.cache.labels.partial = { values: ['p'] }; s._save('labels'); });
    throw new Error('outer boom');
  }), /outer boom/);
  assert.equal(s.cache.labels.partial, undefined, 'the inner write is rolled back too');
  assert.equal(s.generations.load().labels.partial, undefined);
});

test('transactions must be synchronous', (t) => {
  const s = store(t);
  assert.throws(() => s.transaction(() => Promise.resolve()), /synchronous/);
});
