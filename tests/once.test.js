import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readdir, realpath, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { lab, picture } from './helpers/moved.js';
import { createServer } from '../src/server.js';

const limit = { timeout: 20000 };
const names = (f) => f.store.images.map((image) => image.originalName).sort();
const finished = (f, id) => f.said.filter(([type, data]) => type === 'sources:adding' && data.id === id && data.finished).at(-1)?.[1];

test('a second copy never becomes a second image, in the same folder or in another', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), b = await f.folder('B'), one = await f.put(a, 'one.png');
  await copyFile(one, path.join(a, 'one copy.png')); await copyFile(one, path.join(b, 'other name.png')); await f.put(b, 'two.png', 2);
  const first = await f.watch(a); assert.equal(f.store.images.length, 1); assert.equal(finished(f, first.id).already, 1);
  const kept = f.store.images[0].sourcePath, second = await f.watch(b);
  assert.equal(f.store.images.length, 2); assert.equal(f.store.images[0].sourcePath, kept, 'the image stays where it was');
  assert.equal(finished(f, second.id).already, 1);
  // Known from then on, so the regular look does not open it again.
  f.mac.opened.length = 0; await f.sources.scan(first.id); await f.sources.scan(second.id);
  assert.deepEqual(f.mac.opened, []); assert.equal(f.store.images.length, 2);
});

test('when the file of an image goes, its copy takes over with everything that was said about it', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), b = await f.folder('B'), one = await f.put(a, 'one.png'); await f.put(a, 'stays.png', 2); await copyFile(one, path.join(b, 'copy.png'));
  const source = await f.watch(a), { id } = f.image('one.png'); f.store.addTag('desk', [id]); await f.watch(b);
  await unlink(one); await f.settle(source);
  assert.equal(f.store.images.length, 2); const image = f.store.images.find((entry) => entry.id === id);
  assert.equal(f.at(image), 'B/copy.png'); assert.equal(image.availability, 'available'); assert.ok(!image.missing); assert.deepEqual(f.store.tagsOf(id), ['desk']);
});

test('while a drive is away, a copy that is there stands in', limit, async (t) => {
  const f = await lab(t), far = await f.plug('Archive'), near = await f.folder('Near'), one = await f.put(far, 'one.png'); await f.put(far, 'two.png', 2);
  const away = await f.watch(far), { id } = f.image('one.png'); f.store.addTag('desk', [id]);
  f.unplug('Archive'); await f.sources.scan(away.id); assert.equal(f.image('one.png').availability, 'unavailable');
  await copyFile(one, path.join(near, 'one.png')); const home = await f.watch(near);
  assert.equal(f.store.images.length, 2); let image = f.store.images.find((entry) => entry.id === id);
  assert.equal(f.at(image), 'Near/one.png'); assert.equal(image.availability, 'available'); assert.deepEqual(f.store.tagsOf(id), ['desk']);
  // The drive comes back: still one image. The folder goes: the drive has it.
  f.mac.drives.push({ name: 'Archive', network: true }); await f.sources.scan(away.id); assert.equal(f.store.images.length, 2);
  await f.sources.remove(home.id); image = f.store.images.find((entry) => entry.id === id);
  assert.equal(f.store.images.length, 2); assert.equal(f.at(image), 'Volumes/Archive/one.png'); assert.deepEqual(f.store.tagsOf(id), ['desk']);
});

test('taking an image out leaves its copies out as well, and undo brings back one', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), b = await f.folder('B'); await copyFile(await f.put(a, 'one.png'), path.join(b, 'copy.png'));
  const one = await f.watch(a), two = await f.watch(b), { undo } = await f.assets.takeOut([f.image('one.png').id]);
  await f.sources.scan(one.id); await f.sources.scan(two.id); assert.equal(f.store.images.length, 0);
  await f.assets.putBack(undo); await f.sources.scan(one.id); await f.sources.scan(two.id);
  assert.deepEqual(names(f), ['one.png']);
});

test('a copy that is changed is an image of its own, and one changed into another image is not', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), b = await f.folder('B'), copy = path.join(b, 'copy.png'); await copyFile(await f.put(a, 'one.png'), copy);
  await f.watch(a); const source = await f.watch(b); assert.equal(f.store.images.length, 1);
  await writeFile(copy, await picture(5)); await f.sources.scan(source.id); assert.equal(f.store.images.length, 2);
  f.store.addTag('desk', [f.image('copy.png').id]);
  await copyFile(path.join(a, 'one.png'), copy); await f.sources.scan(source.id);
  assert.equal(f.store.images.length, 1); assert.deepEqual(f.store.tagsOf(f.store.images[0].id), ['desk']);
});

test('entries from before become one at the start, with the tags and collections of both', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), b = await f.folder('B'); await f.put(a, 'one.png'); const second = await f.put(b, 'two.png', 2); await f.watch(a); const other = await f.watch(b);
  const [one, two] = ['one.png', 'two.png'].map((name) => f.image(name)); f.store.addTag('desk', [one.id]); f.store.addTag('lamp', [two.id]); f.store.setMarked(two.id, true);
  await copyFile(path.join(a, 'one.png'), second); two.hash = one.hash; two.sizeBytes = one.sizeBytes; f.store._save('images');
  await f.sources.ready(); await f.sources.running.get(other.id); assert.equal(f.store.images.length, 1);
  assert.deepEqual(f.store.tagsOf(f.store.images[0].id).sort(), ['desk', 'lamp']); assert.ok(!f.store.images[0].marked, 'one was to be kept, so it is');
  await f.sources.scan(other.id); assert.equal(f.store.images.length, 1);
});

test('a chosen or dropped file that is in the library already is not added or saved again', limit, async (t) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'kiyoku-once-'))), folder = path.join(root, 'Refs'), away = path.join(root, 'Away'); await mkdir(folder); await mkdir(away);
  await writeFile(path.join(folder, 'one.png'), await picture(1)); await writeFile(path.join(away, 'same.png'), await picture(1));
  const app = createServer({ appRoot: path.resolve(import.meta.dirname, '..'), paths: { collections: root, inbox: path.join(root, 'Inbox'), home: root }, loadConfig: () => ({ collection: 'test' }) });
  const server = app.app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => { await app.close(); server.closeAllConnections(); server.close(); await rm(root, { recursive: true, force: true }); });
  await app.ready; const source = await app.sources.add(folder); await app.sources.scan(source.id);
  assert.deepEqual(await app.sources.addFiles([path.join(away, 'same.png')]), { added: 0, already: 1, errors: [] }); assert.equal(app.store.cache.sources.length, 1);
  const body = new FormData(); body.append('images', new Blob([await picture(1)]), 'dropped.png'); body.append('images', new Blob([await picture(3)]), 'new.png'); body.append('images', new Blob([await picture(3)]), 'new again.png');
  const answer = await (await fetch(`http://127.0.0.1:${server.address().port}/api/upload`, { method: 'POST', body })).json();
  assert.deepEqual([answer.added.length, answer.already, answer.errors], [1, 2, []]); assert.equal(app.store.images.length, 2);
  assert.deepEqual(await readdir(path.join(root, 'Inbox')), ['new.png']);
});
