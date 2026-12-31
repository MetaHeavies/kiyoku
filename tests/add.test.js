import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { lab, picture } from './helpers/moved.js';
import { createServer } from '../src/server.js';

const limit = { timeout: 20000 };

test('chosen files stay where they are, without the rest of their folder', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), one = await f.put(a, 'one.png', 1), two = await f.put(a, 'two.png', 2); await f.put(a, 'three.png', 3);
  assert.deepEqual(await f.sources.addFiles([one, two]), { added: 2, already: 0, errors: [] });
  assert.deepEqual(f.store.images.map((image) => image.sourcePath).sort(), [one, two]); assert.ok(f.store.images.every((image) => image.ownership === 'referenced'));
  const [source] = f.store.cache.sources; assert.deepEqual([source.path, source.only], [a, 'known']);
  await f.sources.scan(source.id); assert.equal(f.store.images.length, 2);
  // Chosen again, and one more from the same folder.
  assert.deepEqual(await f.sources.addFiles([one, path.join(a, 'three.png')]), { added: 1, already: 1, errors: [] });
  assert.equal(f.store.cache.sources.length, 1); assert.equal(f.store.images.length, 3);
});

test('a chosen file in a folder that is watched belongs to that folder', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), deep = await f.folder('A', 'Deep'), one = await f.put(deep, 'one.png'); const source = await f.watch(a);
  assert.deepEqual(await f.sources.addFiles([one]), { added: 0, already: 1, errors: [] });
  // Taken out of the library before, and wanted back.
  await f.assets.remove([f.image('one.png').id]); assert.equal(f.store.images.length, 0);
  assert.equal((await f.sources.addFiles([one])).added, 1);
  assert.equal(f.image('one.png').sourceId, source.id); assert.equal(f.store.cache.sources.length, 1);
});

test('a chosen file that was missing gets its image back', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), b = await f.folder('B'); await f.put(a, 'one.png'); await f.put(a, 'stays.png', 2); const source = await f.watch(a), { id } = f.image('one.png'); f.store.addTag('desk', [id]);
  await f.move(path.join(a, 'one.png'), path.join(b, 'new.png')); await f.settle(source);
  await f.sources.addFiles([path.join(b, 'new.png')]);
  assert.equal(f.store.images.length, 2); assert.equal(f.store.images.find((image) => image.id === id).sourcePath, path.join(b, 'new.png')); assert.deepEqual(f.store.tagsOf(id), ['desk']);
});

test('a file that is no image, or gone, is named and the rest are added', limit, async (t) => {
  const f = await lab(t), a = await f.folder('A'), one = await f.put(a, 'one.png'), text = path.join(a, 'notes.txt'); await writeFile(text, 'x');
  const { added, errors } = await f.sources.addFiles([text, path.join(a, 'gone.png'), one]);
  assert.equal(added, 1); assert.deepEqual(errors.map((entry) => entry.name), ['notes.txt', 'gone.png']);
});

test('folders are watched, single images are not, and nothing is copied', limit, async (t) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'kiyoku-add-'))), place = (name) => path.join(root, 'home', name);
  for (const [i, name] of ['Refs', 'More', 'Loose'].entries()) { await mkdir(place(name), { recursive: true }); await writeFile(path.join(place(name), `${name}.png`), await picture(i + 1)); }
  await writeFile(path.join(place('Loose'), 'other.png'), await picture(9));
  let chosen = [place('Refs'), place('More'), '/no/such/place']; const asked = [];
  const app = createServer({ appRoot: path.resolve(import.meta.dirname, '..'), paths: { collections: root, inbox: path.join(root, 'Inbox'), home: path.join(root, 'home') }, loadConfig: () => ({ collection: 'test' }), saveSettings() {}, chooseFolder: async ({ many }) => { asked.push(many); return chosen; } });
  await app.ready; const server = app.app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => { await app.close(); server.closeAllConnections(); server.close(); await rm(root, { recursive: true, force: true }); });
  const add = async (what) => (await fetch(`http://127.0.0.1:${server.address().port}/api/add/${what}`, { method: 'POST' })).json();
  const { folders, errors } = await add('folders');
  assert.deepEqual(folders.map((entry) => [entry.source.name, entry.source.only]).sort(), [['More', undefined], ['Refs', undefined]]); assert.deepEqual(errors.map((entry) => entry.name), ['place']);
  chosen = [path.join(place('Loose'), 'Loose.png')];
  assert.deepEqual(await add('images'), { added: 1, already: 0, errors: [], cancelled: false });
  assert.deepEqual(app.store.images.map((image) => image.originalName).sort(), ['Loose.png', 'More.png', 'Refs.png']); await assert.rejects(stat(path.join(root, 'Inbox')));
  chosen = null; assert.deepEqual(await add('images'), { cancelled: true }); assert.deepEqual(asked, ['folders', 'images', 'images']);
});
