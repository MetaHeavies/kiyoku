import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, mkdir, readFile, readdir, realpath, rename, rm, unlink, utimes } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { Store } from '../src/store.js';
import { AssetRepository } from '../src/assets.js';
import { Sources } from '../src/sources.js';
import { createMissing } from '../src/missing.js';
import { createImageAdapter } from '../src/host/images.js';
import { createFilesystemAdapter } from '../src/host/filesystem.js';
import { parseMounts } from '../src/host/drives.js';

const limit = { timeout: 20000 };
// A picture with enough detail to have a fingerprint; `seed` makes it its own.
function picture(seed, width = 320, height = 240) {
  const bars = Array.from({ length: 12 }, (_, i) => `<rect x="${(i % 4) * 80}" y="${Math.floor(i / 4) * 80}" width="80" height="80" fill="hsl(${(seed * 67 + i * i * 41) % 360},70%,${20 + ((seed * 13 + i * 29) % 60)}%)"/>`).join('');
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 240" width="${width}" height="${height}">${bars}</svg>`)).png().toBuffer();
}

async function lab(t) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'kiyoku-missing-')));
  const volumes = path.join(root, 'Volumes'); await mkdir(volumes);
  const mac = { drives: [], opened: [], beforeRead: null };
  const real = createFilesystemAdapter();
  const filesystem = {
    ...real, volumes, drives: async () => mac.drives.map(({ name, network = true }) => ({ path: path.join(volumes, name), network })),
    open: (file, ...rest) => { mac.opened.push(file); return real.open(file, ...rest); },
    readdir: async (directory, ...rest) => { await mac.beforeRead?.(directory); return real.readdir(directory, ...rest); },
  };
  const said = [];
  const events = { broadcast: (type, data) => said.push([type, data]) };
  const store = new Store(root, 'library');
  const assets = new AssetRepository(store, { filesystem, images: createImageAdapter({ timeoutMs: 8000 }) }, events);
  await assets.ready();
  const sources = new Sources(store, assets, { ...events, intervalMs: 3600000, recheckMs: 3600000 });
  await sources.ready();
  const missing = createMissing({ store, assets, sources, ...events });
  t.after(async () => { await missing.close(); await sources.close(); await assets.tail; await rm(root, { recursive: true, force: true }); });
  const folder = async (...names) => { const place = path.join(root, ...names); await mkdir(place, { recursive: true }); return place; };
  const put = async (place, name, seed = 1) => { const file = path.join(place, name); await sharp(await picture(seed)).png().toFile(file); return file; };
  const watch = async (place) => { const source = await sources.add(place); await sources.scan(source.id); return source; };
  // Two looks: the second is what settles that a file has really gone.
  const settle = async (source) => { await sources.scan(source.id); await sources.scan(source.id); };
  const move = async (from, to) => { await copyFile(from, to); await unlink(from); };
  const plug = async (name, network = true) => { mac.drives.push({ name, network }); return folder('Volumes', name); };
  const unplug = (name) => { mac.drives = mac.drives.filter((drive) => drive.name !== name); };
  const at = (image) => path.relative(root, image.sourcePath);
  const image = (name) => store.images.find((entry) => entry.originalName === name);
  return { root, volumes, mac, said, store, assets, sources, missing, folder, put, watch, settle, move, plug, unplug, at, image };
}

test('macOS\'s list of drives is read, network ones told apart', () => {
  const text = `/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)
//someone@mini._smb._tcp.local/Archive on /Volumes/Archive (smbfs, nodev, nosuid, mounted by someone)
/dev/disk5s1 on /Volumes/My (odd) on drive (exfat, local, nodev, nosuid, noowners)
mini:/share on /Volumes/share (nfs, nodev)`;
  assert.deepEqual(parseMounts(text), [
    { path: '/', network: false }, { path: '/Volumes/Archive', network: true },
    { path: '/Volumes/My (odd) on drive', network: false }, { path: '/Volumes/share', network: true },
  ]);
});

test('a file is called missing only after a second look, and comes back quietly known', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'); const file = await f.put(a, 'one.png');
  const source = await f.watch(a); f.store.addTag('keep', [f.store.images[0].id]);
  await rename(file, path.join(f.root, 'one.png'));
  await f.sources.scan(source.id);
  assert.equal(f.store.images[0].availability, 'unavailable'); assert.ok(!f.store.images[0].missing, 'one look is not enough');
  await f.sources.scan(source.id); assert.equal(f.store.images[0].missing, true); assert.ok(f.store.images[0].missingSince);
  await rename(path.join(f.root, 'one.png'), file); await f.sources.scan(source.id);
  assert.equal(f.store.images[0].availability, 'available'); assert.ok(!f.store.images[0].missing); assert.ok(!f.store.images[0].missingSince);
  assert.deepEqual(f.said.filter(([type]) => type === 'missing:reconnected').map(([, data]) => data.count), [1]);
});

test('a drive that is away is not connected, and nothing on it is missing', limit, async (t) => {
  const f = await lab(t); const drive = await f.plug('Archive'); await f.put(drive, 'one.png'); await f.put(drive, 'two.png', 2);
  const source = await f.watch(drive);
  f.unplug('Archive'); await rename(drive, path.join(f.root, 'away')); await mkdir(drive); // the empty mount folder stays
  await f.settle(source);
  assert.equal(f.sources.get(source.id).status, 'offline');
  assert.deepEqual(f.store.images.map((image) => [image.availability, Boolean(image.missing)]), [['unavailable', false], ['unavailable', false]]);
  // Back again: known at once, without reading every image in full.
  await rm(drive, { recursive: true }); await rename(path.join(f.root, 'away'), drive); await f.plug('Archive'); f.mac.opened = [];
  await f.sources.scan(source.id);
  assert.equal(f.sources.get(source.id).status, 'ready'); assert.ok(f.store.images.every((image) => image.availability === 'available'));
  assert.deepEqual(f.mac.opened, []);
  assert.equal(f.said.filter(([type]) => type === 'missing:reconnected').length, 0, 'nothing is said');
});

test('a drive that goes during a scan changes nothing but its own state', limit, async (t) => {
  const f = await lab(t); const drive = await f.plug('Archive'); await f.put(drive, 'one.png'); const source = await f.watch(drive);
  const file = path.join(drive, 'one.png'); await rename(file, path.join(f.root, 'kept.png'));
  f.mac.beforeRead = () => f.unplug('Archive');
  await f.sources.scan(source.id);
  assert.equal(f.sources.get(source.id).status, 'offline'); assert.ok(!f.store.images[0].missingSince);
});

test('a copy elsewhere does not take over an image whose drive is away', limit, async (t) => {
  const f = await lab(t); const drive = await f.plug('Archive'); await f.put(drive, 'one.png'); const source = await f.watch(drive);
  const id = f.store.images[0].id; const local = await f.folder('Local'); await copyFile(path.join(drive, 'one.png'), path.join(local, 'copy.png'));
  f.unplug('Archive'); await rename(drive, path.join(f.root, 'away')); await f.settle(source); await f.watch(local);
  assert.equal(f.store.images.length, 2); assert.equal(f.at(f.store.images.find((image) => image.id === id)), 'Volumes/Archive/one.png');
});

test('a folder that has moved is not found, and its images are missing', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'); await f.put(a, 'one.png'); const source = await f.watch(a);
  await rename(a, path.join(f.root, 'B')); await f.settle(source);
  assert.equal(f.sources.get(source.id).status, 'gone'); assert.equal(f.store.images[0].missing, true);
});

test('images in a subfolder that cannot be read are not missing', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'), sub = await f.folder('A', 'private'); await f.put(sub, 'one.png'); const source = await f.watch(a);
  f.mac.beforeRead = (directory) => { if (directory === sub) throw Object.assign(new Error('no'), { code: 'EACCES' }); };
  await f.settle(source);
  assert.equal(f.store.images[0].availability, 'unavailable'); assert.ok(!f.store.images[0].missing);
});

test('network folders are not looked at every minute, but are as soon as they connect', limit, async (t) => {
  const f = await lab(t); const drive = await f.plug('Archive'); await f.put(drive, 'one.png'); const source = await f.watch(drive);
  const local = await f.folder('Local'); await f.put(local, 'two.png', 2); const near = await f.watch(local);
  const looked = []; const scan = f.sources.scan.bind(f.sources); f.sources.scan = (id) => { looked.push(id); return scan(id); };
  await f.sources.tick(); assert.deepEqual(looked, [near.id]);
  looked.length = 0; f.unplug('Archive'); await f.sources.tick(); await Promise.allSettled(f.sources.running.values());
  assert.ok(looked.includes(source.id)); assert.equal(f.sources.get(source.id).status, 'offline');
  looked.length = 0; await f.plug('Archive'); await f.sources.tick(); await Promise.allSettled(f.sources.running.values());
  assert.ok(looked.includes(source.id)); assert.equal(f.sources.get(source.id).status, 'ready');
});

test('copied first, original deleted later: one entry with what both had', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'), b = await f.folder('B'); const file = await f.put(a, 'one.png'); const source = await f.watch(a);
  const id = f.store.images[0].id; const mood = f.store.createCollection('Mood'), trip = f.store.createCollection('Trip');
  f.store.setLabels(id, ['red'], { kind: 'human' }); f.store.addToCollection(mood.id, [id]);
  await copyFile(file, path.join(b, 'one.png')); await f.watch(b);
  const copy = f.store.images.find((image) => image.id !== id).id; f.store.setLabels(copy, ['blue'], { kind: 'human' }); f.store.addToCollection(trip.id, [copy]);
  assert.equal(f.store.images.length, 2, 'two live copies stay two');
  await unlink(file); await f.sources.scan(source.id); assert.equal(f.store.images.length, 2, 'not before it is certain');
  await f.sources.scan(source.id);
  assert.deepEqual(f.store.images.map((image) => [image.id, f.at(image), image.availability, Boolean(image.missing)]), [[id, 'B/one.png', 'available', false]]);
  assert.deepEqual(f.store.tagsOf(id).sort(), ['blue', 'red']);
  assert.deepEqual(f.store.collections.map((collection) => collection.imageIds), [[id], [id]]);
});

test('find reports first, reconnects only what is yours, and can be undone', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'), mini = await f.folder('Archive', '2024');
  for (let i = 0; i < 3; i++) await f.put(a, `i${i}.png`, i); const source = await f.watch(a);
  const ids = f.store.images.map((image) => image.id); f.store.addTag('keep', ids);
  await f.move(path.join(a, 'i0.png'), path.join(mini, 'i0.png')); await f.move(path.join(a, 'i1.png'), path.join(mini, 'renamed.png'));
  await unlink(path.join(a, 'i2.png')); await f.put(mini, 'stranger.png', 9); await f.settle(source);
  const before = JSON.stringify(f.store.images); f.mac.opened = [];
  const found = await f.missing.find(path.join(f.root, 'Archive'));
  assert.deepEqual([found.found, found.missing, found.others], [2, 3, 1]);
  assert.equal(JSON.stringify(f.store.images), before, 'looking changes nothing');
  const done = await f.missing.reconnect(); assert.equal(done.reconnected, 2);
  assert.deepEqual(f.store.images.map((image) => f.at(image)).sort(), ['A/i2.png', 'Archive/2024/i0.png', 'Archive/2024/renamed.png']);
  assert.deepEqual(f.store.images.map((image) => image.id).sort(), [...ids].sort()); assert.ok(ids.every((id) => f.store.tagsOf(id).includes('keep')));
  const added = f.store.cache.sources.at(-1); assert.equal(added.only, 'known');
  await f.sources.scan(added.id); assert.equal(f.store.images.length, 3, 'the stranger stays out');
  await f.missing.undo();
  assert.deepEqual(f.store.images.map((image) => f.at(image)).sort(), ['A/i0.png', 'A/i1.png', 'A/i2.png']);
  assert.equal(f.store.images.filter((image) => image.missing).length, 3); assert.equal(f.sources.get(added.id).status, 'removed');
});

test('the rest of the folder comes in when asked, at once or later', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'), b = await f.folder('B'); await f.put(a, 'one.png'); const source = await f.watch(a);
  await f.move(path.join(a, 'one.png'), path.join(b, 'one.png')); await f.put(b, 'other.png', 5); await f.settle(source);
  await f.missing.find(b); await f.missing.reconnect(); const added = f.store.cache.sources.at(-1); await f.sources.scan(added.id);
  assert.equal(f.store.images.length, 1);
  await f.sources.includeAll(added.id); await f.sources.scan(added.id); assert.deepEqual(f.store.images.map((image) => image.originalName).sort(), ['one.png', 'other.png']);
});

test('only files of a matching size are opened, and a different file of the same name never matches', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'), b = await f.folder('B'); await f.put(a, 'one.png', 1); const source = await f.watch(a); await unlink(path.join(a, 'one.png')); await f.settle(source);
  await f.put(b, 'one.png', 4); for (let i = 5; i < 9; i++) await f.put(b, `x${i}.png`, i); f.mac.opened = [];
  const found = await f.missing.find(b); assert.equal(found.found, 0); assert.equal(found.others, 5);
  const size = f.store.images[0].sizeBytes, { stat } = await import('node:fs/promises');
  for (const file of f.mac.opened) assert.equal((await stat(file)).size, size);
});

test('an untouched copy is known by its name, size and date, without being opened', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'), b = await f.folder('B'); const source = await f.watch(a); const when = new Date('2026-03-04T05:06:07Z');
  for (const n of [1, 2]) { const file = await f.put(a, `${n}.png`, n); await utimes(file, when, when); } await f.sources.scan(source.id);
  await f.move(path.join(a, '1.png'), path.join(b, '1.png')); await utimes(path.join(b, '1.png'), when, when);
  await f.move(path.join(a, '2.png'), path.join(b, '2.png')); await f.settle(source); f.mac.opened = [];
  assert.equal((await f.missing.find(b)).found, 2);
  assert.deepEqual([...new Set(f.mac.opened)].map((file) => path.basename(file)), ['2.png'], 'only the one whose date changed is read');
});

test('hidden, code and app folders are passed over, and folders are looked in together', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'), b = await f.folder('B'); await f.put(a, 'one.png'); const source = await f.watch(a); await unlink(path.join(a, 'one.png')); await f.settle(source);
  for (const name of ['.cache', 'node_modules', 'Some.app']) await f.put(await f.folder('B', name), 'x.png', 3);
  await f.folder('B', 'Users', 'me', 'Library', 'Caches'); for (let i = 0; i < 8; i++) await f.folder('B', `f${i}`);
  const read = []; let now = 0, most = 0;
  f.mac.beforeRead = async (place) => { read.push(path.relative(b, place)); most = Math.max(most, ++now); await new Promise((resolve) => setTimeout(resolve, 20)); now--; };
  assert.equal((await f.missing.find(b)).others, 0); assert.ok(most >= 6, `${most} at once`);
  assert.deepEqual(read.sort(), ['', 'Users', 'Users/me', ...Array.from({ length: 8 }, (_, i) => `f${i}`)].sort());
});

test('a folder joined for its images is read only where they are', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'), deep = await f.folder('B', 'Archive', 'Images'), b = path.join(f.root, 'B'); await f.folder('B', 'Projects', 'old');
  await f.put(a, 'one.png'); const source = await f.watch(a); await f.move(path.join(a, 'one.png'), path.join(deep, 'one.png')); await f.settle(source);
  await f.missing.find(b); await f.missing.reconnect(); const home = f.store.cache.sources.at(-1); await f.sources.scan(home.id);
  const read = []; f.mac.beforeRead = (place) => { read.push(path.relative(b, place)); }; await f.sources.scan(home.id);
  assert.deepEqual(read, ['', 'Archive', 'Archive/Images']); assert.equal(f.store.images[0].availability, 'available');
});

test('likely folders come first, and the look ends once everything is found', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('Desktop', 'Shots'), b = path.join(f.root, 'B'), when = new Date('2026-03-04T05:06:07Z'); const source = await f.watch(a);
  for (const n of [1, 2]) { const file = await f.put(a, `${n}.png`, n); await utimes(file, when, when); } await f.sources.scan(source.id);
  const there = await f.folder('B', 'Mac', 'Desktop', 'Shots');
  for (const n of [1, 2]) { await f.move(path.join(a, `${n}.png`), path.join(there, `${n}.png`)); await utimes(path.join(there, `${n}.png`), when, when); }
  for (let i = 0; i < 40; i++) await f.put(await f.folder('B', 'Mac', 'Work', `w${i}`, 'deep'), 'x.png', 7);
  await f.settle(source); const read = []; f.mac.beforeRead = (place) => { read.push(path.relative(b, place)); };
  const found = await f.missing.find(b); assert.deepEqual([found.found, found.others], [2, 0]);
  assert.ok(read.indexOf('Mac/Desktop/Shots') < 6, read.join(' ')); assert.ok(read.length < 40, `${read.length} folders read`);
  assert.equal((await f.missing.reconnect()).left, 0);
});

test('two missing copies are both looked for, and a small folder still counts its other images', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'), when = new Date('2026-03-04T05:06:07Z'); const source = await f.watch(a);
  const make = async (...at) => { const file = await f.put(await f.folder(...at), 'same.png', 1); await utimes(file, when, when); return file; };
  const gone = [await make('A', 'x'), await make('A', 'y')]; await f.sources.scan(source.id); assert.equal(f.store.images.length, 2);
  await make('B', 'x'); await make('B', 'z', 'far', 'away'); await f.put(await f.folder('B'), 'other.png', 5);
  for (const file of gone) await unlink(file); await f.settle(source);
  assert.equal((await f.missing.find(path.join(f.root, 'B'))).found, 2); await f.missing.reconnect();
  assert.deepEqual(f.store.images.map((image) => f.at(image)).sort(), ['B/x/same.png', 'B/z/far/away/same.png']);
});

test('the same name is preferred, then the shortest path', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'); const file = await f.put(a, 'one.png'); const source = await f.watch(a);
  const deep = await f.folder('B', 'very', 'deep'), b = path.join(f.root, 'B');
  await copyFile(file, path.join(b, 'zz.png')); await copyFile(file, path.join(deep, 'one.png')); await unlink(file); await f.settle(source);
  await f.missing.find(b); await f.missing.reconnect(); assert.equal(f.at(f.store.images[0]), 'B/very/deep/one.png');
  await f.missing.undo(); await unlink(path.join(deep, 'one.png')); await copyFile(path.join(b, 'zz.png'), path.join(deep, 'yy.png'));
  await f.missing.find(b); await f.missing.reconnect(); assert.equal(f.at(f.store.images[0]), 'B/zz.png');
});

test('two missing copies and one file become one image', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'), b = await f.folder('B'); const file = await f.put(a, 'one.png'); await copyFile(file, path.join(a, 'two.png')); const source = await f.watch(a);
  assert.equal(f.store.images.length, 2); await copyFile(file, path.join(b, 'one.png')); await unlink(file); await unlink(path.join(a, 'two.png')); await f.settle(source);
  const found = await f.missing.find(b); assert.equal(found.found, 2); await f.missing.reconnect();
  assert.deepEqual(f.store.images.map((image) => f.at(image)), ['B/one.png']);
  await f.missing.undo(); assert.equal(f.store.images.length, 2);
});

test('undo also gives each image back what it was ruled out of', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'), b = await f.folder('B'); const file = await f.put(a, 'one.png'); await copyFile(file, path.join(a, 'two.png')); const source = await f.watch(a);
  const [one, two] = f.store.images.map((image) => image.id); f.store.ruleOut('menswear', [two]);
  await copyFile(file, path.join(b, 'one.png')); await unlink(file); await unlink(path.join(a, 'two.png')); await f.settle(source);
  await f.missing.find(b); await f.missing.reconnect(); assert.equal(f.store.images.length, 1);
  await f.missing.undo(); assert.deepEqual([f.store.isRuledOut(one, 'menswear'), f.store.isRuledOut(two, 'menswear')], [false, true]);
});

test('notes follow a file that moved, and undo gives each image its own back', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'), b = await f.folder('B'); const file = await f.put(a, 'one.png'); await copyFile(file, path.join(a, 'two.png')); const source = await f.watch(a);
  const [one, two] = f.store.images.map((image) => image.id), texts = (id) => f.store.notesOf(id).map((note) => note.text);
  f.store.addNote(one, { x: 0.1, y: 0.2, text: 'first' }); f.store.addNote(two, { x: 0.3, y: 0.4, text: 'second' });
  await copyFile(file, path.join(b, 'one.png')); await unlink(file); await unlink(path.join(a, 'two.png')); await f.settle(source);
  await f.missing.find(b); await f.missing.reconnect(); assert.equal(f.store.images.length, 1); assert.deepEqual(texts(f.store.images[0].id).sort(), ['first', 'second']);
  await f.missing.undo(); assert.deepEqual([texts(one), texts(two)], [['first'], ['second']]);
});

test('undoing a reconnect keeps what was written, changed or deleted in notes since', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'), b = await f.folder('B'); const file = await f.put(a, 'one.png'); await copyFile(file, path.join(a, 'two.png')); const source = await f.watch(a);
  const [one, two] = f.store.images.map((image) => image.id), texts = (id) => f.store.notesOf(id).map((note) => note.text), at = { x: 0.1, y: 0.2 };
  const first = f.store.addNote(one, { ...at, text: 'first' }), second = f.store.addNote(two, { ...at, text: 'second' });
  await copyFile(file, path.join(b, 'one.png')); await unlink(file); await unlink(path.join(a, 'two.png')); await f.settle(source);
  await f.missing.find(b); await f.missing.reconnect(); const kept = f.store.images[0].id, other = kept === one ? two : one;
  f.store.addNote(kept, { ...at, text: 'later' }); f.store.changeNote(kept, first.id, { text: 'first, changed' }); f.store.removeNote(kept, second.id);
  await f.missing.undo();
  assert.deepEqual([...texts(one), ...texts(two)].sort(), ['first, changed', 'later']); assert.ok(texts(kept).includes('later')); assert.ok(!texts(other).includes('later')); assert.ok(texts(one).includes('first, changed'));
});

test('looking inside, or around, a watched folder never lists a file twice', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'), outer = await f.folder('Outer'), inner = await f.folder('Outer', 'Inner');
  await f.put(a, 'one.png'); await f.put(inner, 'known.png', 3); const source = await f.watch(a), watched = await f.watch(inner);
  await f.move(path.join(a, 'one.png'), path.join(outer, 'one.png')); await f.settle(source);
  await f.missing.find(outer); await f.missing.reconnect({ all: true }); const added = f.store.cache.sources.at(-1);
  await f.sources.scan(added.id); await f.sources.scan(watched.id); await f.sources.scan(added.id);
  assert.deepEqual(f.store.images.map((image) => f.at(image)).sort(), ['Outer/Inner/known.png', 'Outer/one.png']);
});

test('a find can be stopped, and one that loses its drive changes nothing', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'); await f.put(a, 'one.png'); const source = await f.watch(a); const drive = await f.plug('Archive');
  await f.move(path.join(a, 'one.png'), path.join(drive, 'one.png')); await f.settle(source);
  f.mac.beforeRead = () => f.missing.cancel(); assert.equal((await f.missing.find(drive)).cancelled, true);
  await assert.rejects(f.missing.reconnect(), /Look for the files/);
  f.mac.beforeRead = () => f.unplug('Archive'); await assert.rejects(f.missing.find(drive), /disconnected/i);
  await assert.rejects(f.missing.reconnect(), /Look for the files/); assert.equal(f.store.images[0].missing, true);
});

test('a drive that comes back under another name is followed', limit, async (t) => {
  const f = await lab(t); const drive = await f.plug('Archive'); const photos = await f.folder('Volumes', 'Archive', 'photos');
  for (let i = 0; i < 3; i++) await f.put(photos, `i${i}.png`, i); const source = await f.watch(photos); const ids = f.store.images.map((image) => image.id);
  f.unplug('Archive'); await f.settle(source); await f.plug('Other'); await f.sources.scan(source.id); assert.equal(f.sources.get(source.id).status, 'offline', 'some other drive is left alone');
  await rm(path.join(f.volumes, 'Other'), { recursive: true }); f.unplug('Other');
  await rename(drive, path.join(f.volumes, 'Archive-1')); f.mac.drives.push({ name: 'Archive-1', network: true });
  await f.sources.scan(source.id);
  assert.equal(path.relative(f.root, f.sources.get(source.id).path), 'Volumes/Archive-1/photos'); assert.equal(f.sources.get(source.id).status, 'ready');
  assert.deepEqual(f.store.images.map((image) => image.id), ids); assert.ok(f.store.images.every((image) => image.availability === 'available' && f.at(image).startsWith('Volumes/Archive-1/')));
});

test('adding a drive by its new name continues the folder it was', limit, async (t) => {
  const f = await lab(t); const drive = await f.plug('Archive'); await f.put(drive, 'one.png'); const source = await f.watch(drive);
  f.unplug('Archive'); await rename(drive, path.join(f.volumes, 'Photos')); f.mac.drives.push({ name: 'Photos', network: true });
  const again = await f.sources.add(path.join(f.volumes, 'Photos')); await f.sources.scan(again.id);
  assert.equal(again.id, source.id); assert.equal(f.store.images.length, 1); assert.equal(f.store.images[0].availability, 'available');
});

test('a converted image is offered as a lookalike and joins only when accepted', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'), b = await f.folder('B'); const file = await f.put(a, 'one.png', 1); const source = await f.watch(a); const id = f.store.images[0].id; f.store.addTag('keep', [id]);
  await sharp(await readFile(file)).resize(240).jpeg({ quality: 70 }).toFile(path.join(b, 'one.jpg')); await unlink(file); await f.put(b, 'stranger.png', 8); await f.settle(source);
  assert.equal((await f.missing.find(b)).found, 0);
  const { pairs } = await f.missing.lookalikes(); assert.deepEqual(pairs.map((pair) => [pair.imageId, pair.name]), [[id, 'one.jpg']]);
  assert.equal(f.store.images[0].missing, true, 'offered, not assumed');
  assert.equal(pairs[0].file, path.join(b, 'one.jpg')); assert.ok((await readFile(f.missing.preview(id))).length);
  await f.missing.accept(id);
  assert.deepEqual([f.store.images.length, f.at(f.store.images[0]), f.store.images[0].availability, Boolean(f.store.images[0].missing)], [1, 'B/one.jpg', 'available', false]);
  assert.deepEqual(f.store.tagsOf(id), ['keep']); assert.equal(f.store.cache.sources.at(-1).only, 'known');
});

test('missing images are announced once, and can be removed', limit, async (t) => {
  const f = await lab(t); const a = await f.folder('A'); const one = await f.put(a, 'one.png', 1); await f.put(a, 'two.png', 2); await f.put(a, 'three.png', 3); const source = await f.watch(a);
  await unlink(one); await f.settle(source); assert.equal(f.missing.unasked(), 1); f.missing.asked(); assert.equal(f.missing.unasked(), 0);
  await unlink(path.join(a, 'two.png')); await f.settle(source); assert.equal(f.missing.unasked(), 1);
  const { removed, undo } = await f.missing.remove(); assert.equal(removed, 2); assert.deepEqual(f.store.images.map((image) => image.originalName), ['three.png']);
  assert.equal(await f.assets.putBack(undo), 2); assert.equal(f.store.images.filter((image) => image.missing).length, 2, 'back, and still missing');
  await f.missing.remove(); await f.assets.takeOut([]); assert.equal((await readdir(f.assets.thumbs)).length, 1);
});

test('an image left alone while its drive was away is read again if it changed', limit, async (t) => {
  const f = await lab(t); const drive = await f.plug('Archive'); const file = await f.put(drive, 'one.png', 1); const source = await f.watch(drive); const { hash } = f.store.images[0];
  f.unplug('Archive'); await f.settle(source); await f.put(drive, 'one.png', 6); await utimes(file, new Date(), new Date(Date.now() + 5000)); await f.plug('Archive');
  await f.sources.scan(source.id); assert.notEqual(f.store.images[0].hash, hash); assert.equal(f.store.images[0].revision, 2);
});

test('the list of drives is asked for only when a folder is on one', limit, async (t) => {
  const f = await lab(t); let asked = 0; const list = f.sources.fs.drives; f.sources.fs.drives = () => { asked++; return list(); };
  const a = await f.folder('A'); await f.put(a, 'one.png'); await f.watch(a); await f.sources.tick(); await Promise.allSettled(f.sources.running.values()); assert.equal(asked, 0);
  const drive = await f.plug('Archive'); for (let i = 2; i < 8; i++) await f.put(drive, `i${i}.png`, i); await f.watch(drive);
  assert.ok(asked > 0 && asked < 6, `asked ${asked} times for six images`);
});
