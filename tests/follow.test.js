import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, realpath, rename, rm, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { lab, picture } from './helpers/moved.js';
import { createWhereNow } from '../src/host/where-now.js';

const limit = { timeout: 20000 };
const moves = (f) => f.said.filter(([type]) => type === 'missing:moved').map(([, data]) => data);
// Moves a file on the same disk, where macOS keeps its number.
const shift = async (f, from, to) => { const { ino } = await stat(from); await rename(from, to); f.mac.now.set(String(ino), to.replace(/^\/private/, '')); };

test('macOS says where a file is after it was moved and renamed', { skip: process.platform !== 'darwin' }, async (t) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'kiyoku-where-'))); t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'a.png'); await writeFile(file, 'x'); const { dev, ino } = await stat(file); await rename(file, path.join(root, 'ü b.png'));
  const [place, nowhere] = await createWhereNow()([{ dev, ino }, { dev, ino: 999999999999 }]);
  assert.equal((await realpath(place)).normalize('NFC'), path.join(root, 'ü b.png')); assert.equal(nowhere, null);
  assert.equal(createWhereNow({ platform: 'linux' }), null);
});

test('a file moved and renamed on the same disk is found by its number, without opening it', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), b = await f.folder('New'); await f.put(a, 'one.png'); await f.put(a, 'stays.png', 2);
  const source = await f.watch(a), { id } = f.image('one.png'); f.store.addTag('desk', [id]);
  await shift(f, path.join(a, 'one.png'), path.join(b, 'two.png')); await f.settle(source); assert.equal(f.follower.looking(), true); f.mac.opened.length = 0;
  await f.follower.pass();
  const image = f.image('two.png'); assert.equal(image.id, id); assert.equal(image.availability, 'available'); assert.ok(!image.missing); assert.deepEqual(f.store.tagsOf(id), ['desk']);
  assert.deepEqual(f.mac.opened, []); assert.deepEqual(moves(f), [{ count: 1, place: 'New' }]); assert.equal(f.follower.looking(), false);
  const home = f.sources.get(image.sourceId); assert.deepEqual([home.path, home.only, home.ask], [b, 'known', true]);
  // Whether there is more in there, so nobody is asked about nothing.
  await f.sources.scan(home.id); assert.equal(home.others, 0); await f.put(b, 'more.png', 9); await f.sources.scan(home.id); assert.equal(home.others, 1); assert.equal(f.store.images.length, 2);
});

test('a number that now belongs to another file, and a file in the Trash, are not moves', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), b = await f.folder('B'), trash = await f.folder('.Trash');
  await f.put(a, 'one.png', 1); await f.put(a, 'two.png', 2); const source = await f.watch(a);
  const { ino } = await stat(path.join(a, 'one.png')); await unlink(path.join(a, 'one.png')); f.mac.now.set(String(ino), await f.put(b, 'other.png', 7));
  await shift(f, path.join(a, 'two.png'), path.join(trash, 'two.png')); await f.settle(source); await f.follower.pass();
  assert.ok(f.store.images.every((image) => image.missing)); assert.deepEqual(moves(f), []); assert.equal(f.follower.looking(), false, 'now it can be asked');
});

test('a file that was copied to a drive and then set aside to be deleted is followed to the drive', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), aside = await f.folder('Ready to Delete', '2026-12-29'); await f.put(a, 'one.png'); const source = await f.watch(a);
  await f.plug('T7', false); const copy = path.join(await f.folder('Volumes', 'T7', 'Images', '2026-12'), 'one.png'); await copyFile(path.join(a, 'one.png'), copy);
  await shift(f, path.join(a, 'one.png'), path.join(aside, 'one.png')); f.mac.index.set((await stat(copy)).size, [path.join(aside, 'one.png'), copy]);
  await f.settle(source); await f.follower.pass();
  assert.equal(f.at(f.image('one.png')), 'Volumes/T7/Images/2026-12/one.png');
});

test('a file that went into iCloud Drive has moved, though its folder is in the Library', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), cloud = await f.folder('home', 'Library', 'Mobile Documents', 'com~apple~CloudDocs', 'Refs'); await f.put(a, 'one.png'); const source = await f.watch(a);
  await shift(f, path.join(a, 'one.png'), path.join(cloud, 'one.png')); await f.settle(source); await f.follower.pass();
  assert.ok(!f.image('one.png').missing);
});

test('a copy elsewhere is found through the index by what is in it, not by its size alone', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), b = await f.folder('B'), file = await f.put(a, 'one.png'), { size } = await stat(file); const source = await f.watch(a);
  const wrong = path.join(b, 'a.png'), right = path.join(b, 'z.png'); await writeFile(wrong, Buffer.alloc(size)); await f.move(file, right);
  f.mac.index.set(size, [wrong, right, path.join(b, 'gone.png')]); await f.settle(source); await f.follower.pass();
  assert.equal(f.store.images.length, 1); assert.equal(f.store.images[0].sourcePath, right);
});

test('a drive that is plugged in is looked through, one on another computer is not', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'); await f.put(a, 'one.png'); await f.put(a, 'two.png', 2); await f.put(a, 'stays.png', 3); const source = await f.watch(a);
  const t7 = await f.plug('T7', false), mini = await f.plug('Mini'); await f.folder('Volumes', 'T7', 'Archive'); await f.folder('Volumes', 'Mini', 'Archive');
  await f.move(path.join(a, 'one.png'), path.join(t7, 'Archive', 'one.png')); await f.move(path.join(a, 'two.png'), path.join(mini, 'Archive', 'two.png'));
  await f.settle(source); const read = []; f.mac.beforeRead = (place) => { read.push(place); }; await f.follower.pass();
  assert.equal(f.at(f.image('one.png')), 'Volumes/T7/Archive/one.png'); assert.deepEqual(moves(f), [{ count: 1, place: 'T7' }]);
  assert.ok(f.image('two.png').missing); assert.ok(!read.some((place) => place.startsWith(mini)));
  // Not looked through again for the same image.
  read.length = 0; await f.follower.pass(); assert.ok(!read.includes(t7));
});

test('a drive that connects later is looked through then', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'); await f.put(a, 'one.png'); const source = await f.watch(a); const place = await f.folder('Volumes', 'T7', 'Archive');
  await f.move(path.join(a, 'one.png'), path.join(place, 'one.png')); await f.settle(source); await f.follower.pass(); await f.follower.tick(); assert.ok(f.image('one.png').missing);
  await f.plug('T7', false); await f.follower.tick(); assert.ok(!f.image('one.png').missing);
});

test('files that went to several places get a folder each, never a whole drive or the home folder', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'); for (const n of [1, 2, 3, 4]) await f.put(a, `${n}.png`, n);
  const known = await f.folder('Known'); const source = await f.watch(a); await f.watch(known);
  const t7 = await f.plug('T7', false), x = await f.folder('Volumes', 'T7', 'A', 'x'), y = await f.folder('Volumes', 'T7', 'B', 'y'), home = await f.folder('home');
  await f.move(path.join(a, '1.png'), path.join(x, '1.png')); await f.move(path.join(a, '2.png'), path.join(y, '2.png'));
  await shift(f, path.join(a, '3.png'), path.join(home, '3.png')); await shift(f, path.join(a, '4.png'), path.join(known, '4.png'));
  await f.settle(source); await f.follower.pass();
  assert.ok(f.store.images.every((image) => !image.missing), 'all are back');
  const made = f.store.cache.sources.filter((entry) => entry.only).map((entry) => [path.relative(f.root, entry.path), Boolean(entry.ask)]).sort();
  assert.deepEqual(made, [['Volumes/T7/A/x', true], ['Volumes/T7/B/y', true], ['home', false]], 'and nobody is asked to add all of the home folder');
  assert.ok(!f.store.cache.sources.some((entry) => entry.path === t7));
});

test('a folder that moved as a whole stays the folder it was', limit, async (t) => {
  const f = await lab(t), a = await f.folder('Shots'), b = await f.folder('Later'); await f.put(await f.folder('Shots', 'May'), 'one.png'); await f.put(a, 'two.png', 2);
  const source = await f.watch(a), { ino } = await stat(path.join(a, 'May', 'one.png')); const now = path.join(b, 'Shots 2026'); await rename(a, now); f.mac.now.set(String(ino), path.join(now, 'May', 'one.png'));
  await f.settle(source); assert.equal(f.sources.get(source.id).status, 'gone'); await f.follower.pass();
  assert.equal(f.store.cache.sources.length, 1); assert.deepEqual([f.sources.get(source.id).path, f.sources.get(source.id).only], [now, undefined]);
  assert.ok(f.store.images.every((image) => image.availability === 'available' && !image.missing)); assert.deepEqual(moves(f), [{ count: 2, place: 'Shots 2026' }]);
  assert.ok(!f.said.some(([type]) => type === 'missing:reconnected'), 'said once');
  await f.put(now, 'new.png', 5); await f.sources.scan(source.id); assert.ok(f.image('new.png'), 'it is still watched');
});

test('looking by hand goes first, and Kiyoku stays out of its way', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), b = await f.folder('B'), t7 = await f.plug('T7', false); await f.put(a, 'one.png'); const source = await f.watch(a); await f.move(path.join(a, 'one.png'), path.join(b, 'one.png')); await f.settle(source);
  let reached; const there = new Promise((resolve) => { reached = resolve; }); let open; const gate = new Promise((resolve) => { open = resolve; });
  f.mac.beforeRead = async (place) => { if (place === t7) { reached(); await gate; } };
  const pass = f.follower.pass(); await there; const found = await f.missing.find(b); assert.equal(found.found, 1); open(); await pass;
  assert.equal((await f.missing.reconnect()).reconnected, 1); assert.ok(!f.image('one.png').missing);
  // And the other way round: a look by hand that runs is not disturbed.
  await f.move(path.join(b, 'one.png'), path.join(a, 'one.png')); const home = f.store.cache.sources.at(-1); await f.settle(home);
});

test('Kiyoku leaves a look by hand alone', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), b = await f.folder('B'); await f.put(a, 'one.png'); const source = await f.watch(a); await shift(f, path.join(a, 'one.png'), path.join(b, 'one.png')); await f.settle(source);
  let open; const gate = new Promise((resolve) => { open = resolve; }); t.after(() => open());
  const begun = new Promise((resolve) => { f.mac.beforeRead = async (place) => { if (place === b) { resolve(); await gate; } }; });
  const hand = f.missing.find(b); await begun; await f.follower.pass(); assert.ok(f.image('one.png').missing); open(); assert.equal((await hand).found, 1);
  assert.equal((await f.missing.reconnect()).reconnected, 1);
});

test('when macOS says no or nothing answers, it ends quietly', limit, async (t) => {
  const f = await lab(t, { access: { ask: async (file) => (file.includes('/B') ? 'refused' : 'ready'), soon: async (file) => (file.includes('/B') ? 'refused' : 'ready'), forget() {}, close() {}, placeOf: (file) => file } });
  const a = await f.folder('A'), b = await f.folder('B'); await f.put(a, 'one.png'); const source = await f.watch(a); await shift(f, path.join(a, 'one.png'), path.join(b, 'one.png')); await f.settle(source);
  await f.follower.pass(); assert.ok(f.image('one.png').missing); assert.equal(f.follower.looking(), false);
});

// --- what must never happen while nobody is looking ---

test('files dropped loose into another folder do not bring all of that folder in', limit, async (t) => {
  const f = await lab(t), a = await f.folder('Shots'), b = await f.folder('Downloads'); for (const n of [1, 2]) await f.put(a, `${n}.png`, n);
  await f.put(b, 'other.png', 7); await f.put(await f.folder('Downloads', 'private'), 'p.png', 8); const source = await f.watch(a);
  for (const n of [1, 2]) await shift(f, path.join(a, `${n}.png`), path.join(b, `${n}.png`)); await rm(a, { recursive: true });
  await f.settle(source); await f.follower.pass(); await Promise.all(f.sources.running.values());
  assert.equal(f.store.images.length, 2); assert.ok(f.store.images.every((image) => !image.missing));
  const home = f.sources.get(f.store.images[0].sourceId); assert.deepEqual([home.path, home.only, home.ask], [b, 'known', true]);
});

test('of two copies that moved, one is the image and the other its copy', limit, async (t) => {
  const f = await lab(t), x = await f.put(await f.folder('A', 'x'), 'pic.png'), y = await f.put(await f.folder('A', 'y'), 'pic.png'), { size } = await stat(x);
  const source = await f.watch(path.join(f.root, 'A')), [{ id }] = f.store.images; assert.equal(f.store.images.length, 1); f.store.addTag('first', [id]);
  const to = [path.join(await f.folder('B', 'x'), 'pic.png'), path.join(await f.folder('B', 'y'), 'pic.png')]; await f.move(x, to[0]); await f.move(y, to[1]); f.mac.index.set(size, to);
  await f.settle(source); await f.follower.pass();
  assert.equal(f.store.images.length, 1); assert.ok(to.includes(f.store.images[0].sourcePath)); assert.equal(f.store.images[0].availability, 'available'); assert.deepEqual(f.store.tagsOf(id), ['first']);
});

test('a file another image already has is left to it, and the next one is tried', limit, async (t) => {
  const f = await lab(t), one = await f.put(await f.folder('A', 'x'), 'pic.png'), two = await f.put(await f.folder('A', 'y'), 'pic.png'), { size } = await stat(two);
  const source = await f.watch(path.join(f.root, 'A')); await f.again(Object.keys(f.store.cache.copies)[0]); const to = [path.join(await f.folder('B'), 'a.png'), path.join(await f.folder('C'), 'b.png')];
  await shift(f, one, to[0]); await f.move(two, to[1]); f.mac.index.set(size, to); // the first by its number, the second through the index
  await f.settle(source); await f.follower.pass(); assert.deepEqual(f.store.images.map((image) => image.sourcePath).sort(), to);
});

test('undoing a reconnection stays undone', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), b = await f.folder('B'), file = await f.put(a, 'one.png'), { size } = await stat(file); const source = await f.watch(a);
  await f.move(file, path.join(b, 'one.png')); await f.settle(source); await f.missing.find(b); await f.missing.reconnect(); f.mac.index.set(size, [path.join(b, 'one.png')]);
  await f.missing.undo(); await f.follower.pass(); assert.ok(f.store.images[0].missing); assert.equal(f.follower.looking(), false);
  await f.missing.find(b); assert.equal((await f.missing.reconnect()).reconnected, 1, 'by hand it still works');
});

test('a lookalike does not replace a file that was found meanwhile', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), b = await f.folder('B'), c = await f.folder('C'); await f.put(a, 'one.png'); const source = await f.watch(a), id = f.store.images[0].id;
  await writeFile(path.join(b, 'small.png'), await picture(1, 160, 120)); await shift(f, path.join(a, 'one.png'), path.join(c, 'one.png')); await f.settle(source);
  await f.missing.find(b); assert.equal((await f.missing.lookalikes()).pairs.length, 1); await f.follower.pass();
  assert.deepEqual(await f.missing.accept(id), { left: 0 }); assert.equal(f.store.images[0].sourcePath, path.join(c, 'one.png'));
});

test('a file in Kiyoku\'s own library folder is not a place it moved to', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), file = await f.put(a, 'one.png'), { size } = await stat(file); const source = await f.watch(a);
  const own = path.join(f.store.root, 'images', 'x.png'); await copyFile(file, own); await unlink(file); f.mac.index.set(size, [own]); await f.settle(source); await f.follower.pass();
  assert.ok(f.store.images[0].missing); assert.deepEqual(moves(f), []);
});

test('one question from macOS does not hold up the rest, and one folder is asked about once', limit, async (t) => {
  let asked = 0; const access = { ask: () => new Promise(() => {}), soon: async (file) => { if (file.includes('/Shut')) { asked++; return 'waiting'; } return 'ready'; }, forget() {}, close() {}, placeOf: (file) => (file.includes('/Shut') ? '/Shut' : file) };
  const f = await lab(t, { access: { ...access, ask: async () => 'ready' } }), a = await f.folder('A'), shut = await f.folder('Shut'), b = await f.folder('B');
  for (const n of [1, 2, 3, 4]) await f.put(a, `${n}.png`, n); const source = await f.watch(a);
  for (const n of [1, 2, 3]) await shift(f, path.join(a, `${n}.png`), path.join(shut, `${n}.png`)); await shift(f, path.join(a, '4.png'), path.join(b, '4.png'));
  await f.settle(source); await f.follower.pass(); assert.ok(!f.image('4.png').missing); assert.equal(f.store.images.filter((image) => image.missing).length, 3); assert.equal(asked, 1); assert.equal(f.follower.looking(), false);
});

test('a drive too large to finish still gives what was found on it', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'); for (const n of [1, 2]) await f.put(a, `${n}.png`, n); const source = await f.watch(a); const place = await f.plug('T7', false);
  await copyFile(path.join(a, '1.png'), path.join(place, '1.png')); const { mtime } = await stat(path.join(a, '1.png')); await utimes(path.join(place, '1.png'), mtime, mtime);
  await f.folder('Volumes', 'T7', 'deep', 'deeper'); for (const n of [1, 2]) await unlink(path.join(a, `${n}.png`)); await f.settle(source);
  f.mac.beforeRead = async (folder) => { if (folder.includes('deep')) await new Promise((resolve) => setTimeout(resolve, 300)); };
  const found = await f.missing.lookIn(place, 100); assert.deepEqual(found.map((match) => path.basename(match.file)), ['1.png']);
});

test('a folder around the library is not looked through again because Kiyoku saved something', limit, async (t) => {
  const f = await lab(t); let calls = []; f.sources.fs = { ...f.sources.fs, watch: (place, options, heard) => { calls.push([place, heard]); return { on() {}, close() {} }; } };
  const source = await f.sources.add(f.root); await f.sources.scan(source.id); const [[, heard]] = calls; let soon = 0; f.sources.soon = () => { soon++; };
  heard('change', path.relative(f.root, path.join(f.store.root, 'state', 'images.json'))); assert.equal(soon, 0); heard('change', 'new.png'); heard('change', null); assert.equal(soon, 2);
  calls = []; const b = await f.folder('B'); f.store.cache.sources.push({ id: 'k', path: b, name: 'B', status: 'ready', only: 'known' }); await f.sources.scan('k'); assert.deepEqual(calls, [], 'one that came in for known images is not watched at every moment');
});
