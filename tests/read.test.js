import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import path from 'node:path';
import { Store } from '../src/store.js';
import { createReader } from '../src/read.js';
import { createRecogniser, toReading } from '../src/host/recogniser.js';

function setup(t, { count = 5, answer = ({ id }) => ({ id, text: `text ${id}`, tags: [] }), batch = 2 } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'kiyoku-read-'));
  const store = new Store(root, 'test'); const f = { store, on: true, seen: [], missing: new Set() };
  store.transaction(() => {
    store.cache.sources = [{ id: 's', status: 'ready' }];
    store.cache.images = Array.from({ length: count }, (_, i) => ({ id: `i${i}`, revision: 1, availability: 'available', sourceId: 's', thumbnail: {}, addedAt: `2026-01-0${i + 1}` }));
    store._save('images'); store._save('sources');
  });
  const assets = { assetFile: async (id, kind) => (f.missing.has(id) && kind !== 'thumbnail' ? null : `/${kind ?? 'original'}/${id}`) };
  f.recognise = async (items) => { f.seen.push(items.map((item) => item.id)); return items.map(answer).filter(Boolean); };
  f.open = () => createReader({ store, assets, batch, settleMs: 0, on: () => f.on, events: { broadcast() {} }, recognise: (...args) => f.recognise(...args) });
  f.reader = f.open();
  f.read = async (reader = f.reader) => { reader.nudge(); await new Promise((resolve) => setTimeout(resolve, 5)); while (reader.busy) await new Promise((resolve) => setTimeout(resolve, 2)); };
  t.after(async () => { await f.reader.close(); rmSync(root, { recursive: true, force: true }); });
  return f;
}

test('newest first, once each, and again only when the file changes', async (t) => {
  const f = setup(t); assert.equal(f.reader.snapshot().left, 5); await f.read();
  assert.deepEqual(f.seen, [['i4', 'i3'], ['i2', 'i1'], ['i0']]); assert.equal(f.reader.snapshot().left, 0);
  await f.read(); assert.equal(f.seen.length, 3);
  f.store.images[1].revision = 2; await f.read(); assert.deepEqual(f.seen.at(-1), ['i1']);
});

test('one bad image is skipped, and tried once more at the next start only', async (t) => {
  const f = setup(t, { answer: ({ id }) => (id === 'i2' ? { id, error: 'no' } : { id, text: '', tags: [] }) }); await f.read();
  assert.equal(Object.keys(f.store.cache.readings).length, 5); await f.read(); assert.equal(f.seen.length, 3);
  for (const more of [1, 0]) { const again = f.open(); const before = f.seen.length; await f.read(again); assert.equal(f.seen.length - before, more); await again.close(); }
});

test('a Mac that cannot read anything stops, says so, and blames no image', async (t) => {
  const f = setup(t, { count: 9, answer: ({ id }) => ({ id, error: 'no' }) }); await f.read();
  assert.match(f.reader.snapshot().problem, /Local image analysis failed/); assert.deepEqual(f.store.cache.readings, {});
  assert.ok(f.seen.flat().length <= 7, 'the last one is a try at its own preview'); const before = f.seen.length;
  await f.read(); assert.equal(f.seen.length, before);
  f.reader.switched(); assert.equal(f.reader.snapshot().problem, null, 'the switch tries again');
});

test('unreadable images never count as a broken Mac while it reads its own previews', async (t) => {
  // Five bad images come first, and only their previews can be read.
  const f = setup(t, { count: 9, batch: 4, answer: ({ id, original }) => (id >= 'i4' && original.startsWith('/original') ? { id, error: 'no' } : { id, text: 'ok', tags: [] }) });
  await f.read(); assert.deepEqual(f.reader.snapshot(), { on: true, left: 0, failed: 5, problem: null });
  assert.equal(f.store.cache.readings.i0.text, 'ok'); assert.equal(f.store.cache.readings.i8.text, '', 'the test on a preview is not kept');
  const again = f.open(); await f.read(again); assert.equal(again.snapshot().problem, null, 'nor at the next start'); await again.close();
});

test('a Mac that stops working partway is noticed, and those images are not blamed', async (t) => {
  let ok = true; const f = setup(t, { count: 14, answer: ({ id }) => (ok ? { id, text: 'ok', tags: [] } : { id, error: 'no' }) }); const real = f.recognise;
  f.recognise = async (items) => { ok = f.seen.length < 2; return real(items); }; await f.read();
  assert.match(f.reader.snapshot().problem, /Local image analysis failed/); assert.equal(Object.keys(f.store.cache.readings).length, 4);
});

test('images too small to hold text are not sent to be read', async (t) => {
  const f = setup(t); Object.assign(f.store.images[4], { width: 1, height: 1 }); Object.assign(f.store.images[3], { width: 3000, height: 4 });
  await f.read(); assert.ok(!f.seen.flat().includes('i4') && !f.seen.flat().includes('i3'));
  assert.deepEqual(f.reader.snapshot(), { on: true, left: 0, failed: 0, problem: null });
});

test('a folder that goes away during a batch is not a failure, and reading resumes when it returns', async (t) => {
  const f = setup(t, { count: 9, batch: 9 }); const real = f.recognise;
  f.recognise = async (items) => { for (const { id } of items) f.missing.add(id); return items.map(({ id }) => ({ id, error: 'gone' })); };
  await f.read(); assert.equal(f.reader.snapshot().problem, null); assert.deepEqual(f.store.cache.readings, {});
  f.recognise = real; f.missing.clear(); await f.read(); assert.equal(Object.keys(f.store.cache.readings).length, 9);
});

test('a failed image is read again as soon as its file is replaced', async (t) => {
  let bad = true; const f = setup(t, { count: 2, answer: ({ id }) => (bad && id === 'i1' ? { id, error: 'no' } : { id, text: 'ok', tags: [] }) });
  await f.read(); bad = false; f.store.images[1].revision = 2; await f.read(); assert.equal(f.store.cache.readings.i1.text, 'ok');
});

test('images a stuck process never reached are asked about again', async (t) => {
  let first = true; const f = setup(t, { count: 4, batch: 4 }); const real = f.recognise;
  f.recognise = async (items) => { if (!first) return real(items); first = false; return [{ id: items[0].id, error: 'stuck' }]; };
  await f.read(); assert.deepEqual(f.seen, [['i2', 'i1', 'i0']]); assert.equal(f.store.cache.readings.i3.failed, 1);
});

test('missing originals and waiting folders are left for later', async (t) => {
  const f = setup(t); f.missing.add('i4'); await f.read();
  assert.equal(f.store.cache.readings.i4, undefined); assert.equal(f.reader.snapshot().left, 0, 'nothing is being read');
  f.store.cache.sources[0].status = 'waiting'; assert.equal(f.reader.snapshot().left, 0);
  f.store.cache.sources[0].status = 'ready'; f.missing.clear(); await f.read(); assert.equal(f.store.cache.readings.i4.text, 'text i4');
});

test('the switch stops it, keeps what was read and starts it again', async (t) => {
  const f = setup(t); const real = f.recognise;
  f.recognise = async (items) => { f.on = false; return real(items); }; await f.read();
  assert.equal(Object.keys(f.store.cache.readings).length, 2); assert.deepEqual(f.reader.snapshot(), { on: false, left: 0, failed: 0, problem: null });
  f.recognise = real; f.on = true; f.reader.switched(); await f.read(); assert.equal(Object.keys(f.store.cache.readings).length, 5);
});

test('a failed save stops it with a message about space', async (t) => {
  const f = setup(t); f.store.saveReadings = () => { throw new Error('ENOSPC'); }; await f.read();
  assert.match(f.reader.snapshot().problem, /space/); assert.equal(f.seen.length, 1);
  delete f.store.saveReadings; f.store.saveReadings = Store.prototype.saveReadings; await f.read(); assert.equal(f.reader.snapshot().problem, null, 'it tries again later');
});

test('thresholds, and a limit on text', () => {
  assert.deepEqual(toReading({ id: 'a', seen: { screenshot: 0.5, adult: 0.3 }, text: 'x'.repeat(9000) }), { id: 'a', tags: ['screenshot', 'person'], text: 'x'.repeat(4000) });
  assert.deepEqual(toReading({ id: 'a', seen: { screenshot: 0.49, people: 0.29 }, text: '' }).tags, []);
  assert.equal(createRecogniser({ platform: 'linux' }), null);
});

function fakeProcess(lines, { hang = false } = {}) {
  const child = new EventEmitter(); child.stdout = new PassThrough(); child.kill = () => child.stdout.end();
  for (const line of lines) child.stdout.write(`${JSON.stringify(line)}\n`);
  if (!hang) child.stdout.end();
  return child;
}
const items = ['a', 'b', 'c'].map((id) => ({ id, original: '', preview: '' }));
test('a stuck image is reported and the ones after it are left out', async () => {
  const recognise = createRecogniser({ platform: 'darwin', stuckMs: 30, run: () => fakeProcess([{ id: 'a', seen: {}, text: 'hi' }], { hang: true }) });
  const readings = await recognise(items);
  assert.deepEqual(readings.map(({ id, error }) => [id, Boolean(error)]), [['a', false], ['b', true]]);
});
test('nothing starts once stopped', async () => {
  let started = 0; const recognise = createRecogniser({ platform: 'darwin', run: () => { started++; return fakeProcess([]); } });
  assert.deepEqual(await recognise(items, { signal: AbortSignal.abort() }), []); assert.equal(started, 0);
});
test('stopping ends the process without blaming an image', async () => {
  const controller = new AbortController();
  const recognise = createRecogniser({ platform: 'darwin', run: () => fakeProcess([{ id: 'a', seen: {}, text: '' }], { hang: true }) });
  const pending = recognise(items, { signal: controller.signal }); setTimeout(() => controller.abort(), 20);
  assert.deepEqual((await pending).map(({ id }) => id), ['a']);
});
