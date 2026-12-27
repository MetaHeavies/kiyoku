import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { createServer } from '../src/server.js';

const folder = (t) => { const root = mkdtempSync(path.join(tmpdir(), 'kiyoku-notes-')); t.after(() => rmSync(root, { recursive: true, force: true })); return root; };
const fill = (store) => store.transaction(() => {
  store.cache.images = ['a', 'b'].map((id, i) => ({ id, revision: 1, availability: 'available', originalName: `${id}.png`, filename: `${id}.png`, ownership: 'referenced', sourcePath: `/pics/${id}.png`, addedAt: `2026-01-0${i + 1}` }));
  store._save('images');
});
function library(t) { const root = folder(t), store = new Store(root, 'test'); fill(store); return Object.assign(store, { at: root }); }
const texts = (store, id = 'a') => store.notesOf(id).map((note) => note.text);

test('notes keep their order, their place and their words, also after a restart', (t) => {
  const store = library(t);
  const first = store.addNote('a', { x: 0.25, y: 0.75, text: '  Love this\nfabric  ' }); store.addNote('a', { x: 2, y: -1, text: 'corner' });
  assert.deepEqual([first.x, first.y, first.text], [0.25, 0.75, 'Love this\nfabric']);
  assert.deepEqual(store.notesOf('a').map(({ x, y }) => [x, y]), [[0.25, 0.75], [1, 0]], 'never outside the image');
  assert.ok(store.notesOf('a')[0].createdAt < store.notesOf('a')[1].createdAt, 'even within one moment');
  assert.deepEqual(new Store(store.at, 'test').notesOf('a'), store.notesOf('a')); assert.deepEqual(store.notesOf('b'), []);
});

test('changing a note changes only what is given, and makes a new list', (t) => {
  const store = library(t), { id } = store.addNote('a', { x: 0.1, y: 0.2, text: 'one' }), list = store.notesOf('a');
  store.changeNote('a', id, { x: 0.5 }); assert.notEqual(store.notesOf('a'), list, 'or a kept search would miss it');
  store.changeNote('a', id, { text: 'two' });
  const [note] = store.notesOf('a'); assert.deepEqual([note.x, note.y, note.text], [0.5, 0.2, 'two']);
  assert.throws(() => store.changeNote('a', 'gone', { text: 'x' }), { status: 404 }); assert.throws(() => store.changeNote('b', id, { text: 'x' }), { status: 404 });
});

test('a deleted note comes back under its old number, once', (t) => {
  const store = library(t); for (const text of ['one', 'two', 'three']) store.addNote('a', { x: 0.5, y: 0.5, text });
  const gone = store.removeNote('a', store.notesOf('a')[1].id); assert.deepEqual(texts(store), ['one', 'three']);
  store.addNote('a', { x: 0.5, y: 0.5, text: 'four' });
  store.restoreNote('a', gone); store.restoreNote('a', gone); assert.deepEqual(texts(store), ['one', 'two', 'three', 'four']);
  for (const { id } of store.notesOf('a')) store.removeNote('a', id); assert.deepEqual(store.cache.notes, {}, 'nothing is left behind');
});

test('what is not a note is refused, and so is one too many', (t) => {
  const store = library(t);
  for (const text of ['', '  \n', null, 5, 'x'.repeat(1001)]) assert.throws(() => store.addNote('a', { x: 0.5, y: 0.5, text }), { status: 422 });
  for (const x of [NaN, null, '0.5', undefined]) assert.throws(() => store.addNote('a', { x, y: 0.5, text: 'x' }), { status: 422 });
  assert.throws(() => store.restoreNote('a', { id: 'x', x: 0.5, y: 0.5, text: 'x', createdAt: 'yesterday' }), { status: 422 });
  assert.deepEqual(store.cache.notes, {});
  store.transaction(() => { for (let i = 0; i < 100; i++) store.addNote('a', { x: 0.5, y: 0.5, text: 'x'.repeat(1000) }); });
  assert.throws(() => store.addNote('a', { x: 0.5, y: 0.5, text: 'x' }), /100 notes/);
});

test('notes go and come back with their image, and two entries for one file keep both', (t) => {
  const store = library(t); store.addNote('b', { x: 0.1, y: 0.1, text: 'early' }); store.addNote('a', { x: 0.2, y: 0.2, text: 'late' });
  store.cache.notes.b[0].createdAt = '2026-01-01T00:00:00.000Z';
  const taken = store.removeImages(['b']); assert.deepEqual(store.notesOf('b'), []); store.restoreImages(taken); assert.deepEqual(texts(store, 'b'), ['early']);
  store.transaction(() => store.mergeImages('a', 'b')); assert.deepEqual(texts(store), ['early', 'late']); assert.deepEqual(Object.keys(store.cache.notes), ['a']);
});

test('the page can add, change, delete and put back a note, and export them', async (t) => {
  const root = folder(t);
  const app = createServer({ appRoot: path.resolve(import.meta.dirname, '..'), paths: { collections: root, inbox: path.join(root, 'Inbox'), home: root }, loadConfig: () => ({ collection: 'test' }), saveSettings() {}, capabilities: {} });
  await app.ready; fill(app.store);
  const server = app.app.listen(0, '127.0.0.1'); await new Promise((done) => server.once('listening', done));
  t.after(async () => { await app.close(); server.closeAllConnections(); await new Promise((done) => server.close(done)); });
  const at = `http://127.0.0.1:${server.address().port}`;
  const post = async (url, body = {}) => { const res = await fetch(at + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: res.status, ...await res.json() }; };
  const { note } = await post('/api/images/a/notes', { x: 0.5, y: 0.5, text: 'Say "hi", <b>you</b>' });
  assert.equal((await post(`/api/images/a/notes/${note.id}`, { x: 0.6 })).note.x, 0.6);
  assert.deepEqual((await (await fetch(`${at}/api/state`)).json()).notes.a.map(({ x, text }) => [x, text]), [[0.6, 'Say "hi", <b>you</b>']]);
  assert.match(await (await fetch(`${at}/api/export?format=csv`)).text(), /,notes\n[^]*"Say ""hi"", <b>you<\/b>"/);
  assert.deepEqual((await (await fetch(`${at}/api/export?format=json`)).json()).images[0].notes, [{ x: 0.6, y: 0.5, text: 'Say "hi", <b>you</b>' }]);
  // A spreadsheet runs a cell that starts like a formula, and words in an image can. The CSV makes it plain text.
  app.store.addNote('b', { x: 0.5, y: 0.5, text: '=HYPERLINK("http://x.test")' });
  assert.match(await (await fetch(`${at}/api/export?format=csv`)).text(), /,"'=HYPERLINK\(""http/);
  assert.match(await (await fetch(`${at}/api/export?format=json`)).text(), /"=HYPERLINK/, 'JSON keeps it as it is');
  const gone = await post(`/api/images/a/notes/${note.id}/delete`); assert.deepEqual(app.store.notesOf('a'), []);
  await post(`/api/images/a/notes/${note.id}/restore`, { note: gone.note }); assert.equal(app.store.notesOf('a')[0].id, note.id);
  assert.equal((await post('/api/images/nobody/notes', { x: 0.5, y: 0.5, text: 'x' })).status, 404);
  assert.equal((await post('/api/images/a/notes', { x: 0.5, y: 0.5, text: '' })).status, 422);
});

test('nothing that talks to a model reads notes', { skip: !existsSync(path.resolve(import.meta.dirname, '../ai')) }, () => {
  const ai = path.resolve(import.meta.dirname, '../ai');
  for (const name of readdirSync(ai, { recursive: true }).filter((file) => /\.(js|mjs|html)$/.test(file) && !/^(tests|scripts)/.test(file)))
    assert.doesNotMatch(readFileSync(path.join(ai, name), 'utf8'), /notesOf|\.notes\b|\bNotes\./, name);
});
