import test from 'node:test';
import assert from 'node:assert/strict';
import { hamming, findDuplicates, rememberDuplicates, colourDistance } from '../src/duplicates.js';

test('hamming counts differing bits and rejects mismatched inputs', () => {
  assert.equal(hamming('00', '00'), 0);
  assert.equal(hamming('00', 'ff'), 8);
  assert.equal(hamming('0f', '00'), 4);
  assert.equal(hamming('ffffffffffffff', '00000000000000'), 56);
  // Unequal lengths or non-hex must never read as "identical".
  assert.equal(hamming('00', '0000'), Infinity);
  assert.equal(hamming('zz', '00'), Infinity);
  assert.equal(hamming(null, '00'), Infinity);
});

const hash = (d) => ({ a: '0000000000000000', d });

test('near-identical hashes cluster, distant ones do not', () => {
  const items = [
    { id: 'a', hash: hash('00000000000000') },
    { id: 'b', hash: hash('00000000000001') },   // 1 bit away from a
    { id: 'c', hash: hash('ffffffffffffff') },   // 56 bits away
    { id: 'd', hash: hash('fffffffffffffe') },   // 1 bit away from c
  ];
  const result = findDuplicates(items, { maxDistance: 6 });
  assert.equal(result.considered, 4);
  assert.equal(result.clusters.length, 2);
  const sets = result.clusters.map((cluster) => cluster.ids.slice().sort().join(''));
  assert.ok(sets.includes('ab'));
  assert.ok(sets.includes('cd'));
  assert.equal(result.clusters[0].score, 1, 'the tightest link is reported');
});

test('a chain does NOT collapse: every member must be close to every member', () => {
  // a-b are 2 apart and b-c are 2 apart, but a-c are 4 apart. With a threshold
  // of 2, c does not belong with a. Single linkage would wrongly merge all
  // three, which on the real library produced a 36-image cluster whose widest
  // internal distance was 23 bits against a threshold of 6.
  const items = [
    { id: 'a', hash: hash('00000000000000') },
    { id: 'b', hash: hash('00000000000003') },
    { id: 'c', hash: hash('0000000000000f') },
  ];
  const result = findDuplicates(items, { maxDistance: 2 });
  assert.equal(result.clusters.length, 1);
  assert.deepEqual(result.clusters[0].ids.slice().sort(), ['a', 'b']);
  // Raising the threshold to cover a-c legitimately admits all three.
  const wider = findDuplicates(items, { maxDistance: 4 });
  assert.deepEqual(wider.clusters[0].ids.slice().sort(), ['a', 'b', 'c']);
  assert.equal(wider.clusters[0].worst, 4, 'the widest link stays inside the threshold');
});

test('a flat image is refused rather than matched against everything', () => {
  const flat = (d) => ({ a: '0', d, sd: 1.2 });     // almost no luma spread
  const items = [
    { id: 'flat1', hash: flat('00000000000000') },
    { id: 'flat2', hash: flat('00000000000000') },
    { id: 'real1', hash: { ...hash('00000000000000'), sd: 40 } },
    { id: 'real2', hash: { ...hash('00000000000001'), sd: 38 } },
  ];
  const result = findDuplicates(items, { maxDistance: 6 });
  assert.equal(result.skipped, 2, 'both flat images were excluded');
  assert.equal(result.clusters.length, 1);
  assert.deepEqual(result.clusters[0].ids.slice().sort(), ['real1', 'real2']);

  // Records predating the spread measurement must still be usable.
  const legacy = findDuplicates([{ id: 'x', hash: hash('00') }, { id: 'y', hash: hash('00') }], { maxDistance: 6 });
  assert.equal(legacy.considered, 2);
});

test('images without a hash are skipped, never silently matched', () => {
  const items = [
    { id: 'a', hash: hash('00000000000000') },
    { id: 'b', hash: null },
    { id: 'c', hash: { a: 'x', d: null } },
  ];
  const result = findDuplicates(items, { maxDistance: 6 });
  assert.equal(result.considered, 1);
  assert.equal(result.skipped, 2);
  assert.equal(result.clusters.length, 0);
});

test('an empty library yields no clusters rather than throwing', () => {
  const result = findDuplicates([], {});
  assert.deepEqual(result.clusters, []);
  assert.equal(result.considered, 0);
});

// A dark screenshot and a dark portrait can share every dHash bit; their
// colours and shapes cannot, so a hash match alone is only a candidate.
test('a hash match is confirmed against colours and shape', () => {
  const grid = (byte) => byte.repeat(192);
  assert.equal(colourDistance(grid('10'), grid('10')), 0);
  assert.equal(colourDistance(grid('00'), grid('ff')), 255);
  assert.equal(colourDistance(grid('00'), 'ff'), Infinity);
  const same = { a: '0', d: '00000000000000' };
  const items = [
    { id: 'shot', hash: { ...same, c: grid('20') }, ratio: 1.5 },
    { id: 'resave', hash: { ...same, c: grid('22') }, ratio: 1.5 },
    { id: 'portrait', hash: { ...same, c: grid('90') }, ratio: 1.5 },
    { id: 'banner', hash: { ...same, c: grid('20') }, ratio: 4 },
  ];
  const result = findDuplicates(items);
  assert.equal(result.clusters.length, 1);
  assert.deepEqual(result.clusters[0].ids.slice().sort(), ['resave', 'shot']);
  // Without the colour grid, as for a record not yet backfilled, the hash decides.
  const legacy = items.map(({ id, ratio }) => ({ id, hash: same, ratio }));
  assert.deepEqual(findDuplicates(legacy).clusters[0].ids.slice().sort(), ['portrait', 'resave', 'shot']);
});

test('the search runs again only when the images it looks at have changed', () => {
  const near = rememberDuplicates();
  const items = () => [{ id: 'a', hash: null, ratio: 1 }, { id: 'b', hash: null, ratio: 1 }];
  const first = near(items());
  assert.equal(near(items()), first, 'the same images give the answer already found');
  assert.notEqual(near([...items(), { id: 'c', hash: null, ratio: 2 }]), first);
  assert.notEqual(near(items(), { maxDistance: 3 }), near(items()));
});
