import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { createServer } from '../src/server.js';
import { Store } from '../src/store.js';

async function start(t) {
  const appRoot = path.resolve(import.meta.dirname, '..');
  const root = await mkdtemp(path.join(tmpdir(), 'kiyoku-collections-'));
  const fixture = createServer({ appRoot, paths: { collections: root, inbox: path.join(root, 'Inbox'), home: root }, loadConfig: () => ({ collection: 'test' }), saveSettings() {}, capabilities: {} });
  await fixture.ready;
  const server = fixture.app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => { server.closeAllConnections(); server.close(); await fixture.close(); await rm(root, { recursive: true, force: true }); });
  const post = (url, body) => fetch(`http://127.0.0.1:${server.address().port}${url}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const get = (url) => fetch(`http://127.0.0.1:${server.address().port}${url}`);
  return { store: fixture.store, post, get };
}

test('a collection is created with its images in one step', async (t) => {
  const { store, post } = await start(t);
  assert.equal((await post('/api/collections', { name: 'Mood', imageIds: ['nobody'] })).status, 404);
  assert.deepEqual(store.collections, [], 'nothing is left behind when an image is unknown');
  const { collection } = await (await post('/api/collections', { name: 'Mood' })).json();
  assert.deepEqual(collection.imageIds, []);
});

test('a collection cannot be renamed to a name another one has', async (t) => {
  const { store, post } = await start(t);
  const mood = store.createCollection('Mood');
  store.createCollection('Kitchen');
  const rename = (name) => post(`/api/collections/${mood.id}/rename`, { name });
  assert.equal((await rename('kitchen')).status, 422);
  assert.equal(mood.name, 'Mood');
  assert.equal((await rename('MOOD')).status, 200, 'changing only its capitals is fine');
  assert.equal(mood.name, 'MOOD');
});

test('similar images are suggested from what is known, and those turned down are not suggested again', async (t) => {
  const { store, post } = await start(t);
  const image = (id) => ({ id, originalName: `${id}.png`, addedAt: '2026-12-26T10:00:00Z', availability: 'available', thumbnail: { file: id }, revision: 1, stages: {} });
  store.transaction(() => {
    store.cache.images = ['b1', 'b2', 'b3', 'b4', 'x1', 'x2'].map(image); store._save('images');
    for (const id of ['b1', 'b2', 'b3', 'b4']) store.cache.added[id] = ['bagel', 'food'];
    for (const id of ['x1', 'x2']) store.cache.added[id] = ['laptop', 'screen'];
    store._save('added');
  });
  const bread = store.createCollection('Bread'); store.addToCollection(bread.id, ['b1', 'b2']);
  const similar = async () => (await (await post(`/api/collections/${bread.id}/similar`)).json()).images.map(([id]) => id);
  assert.deepEqual((await similar()).sort(), ['b3', 'b4']);
  assert.equal((await post(`/api/collections/${bread.id}/passed`, { imageIds: ['b3'], passed: true })).status, 200);
  assert.deepEqual(await similar(), ['b4']);
  await post(`/api/collections/${bread.id}/passed`, { imageIds: ['b3'], passed: false });
  assert.deepEqual((await similar()).sort(), ['b3', 'b4']);
  assert.equal((await post('/api/collections/nobody/similar')).status, 404);
  assert.deepEqual(store.collections[0].imageIds, ['b1', 'b2'], 'asking changes nothing');
});

test('a brief is kept through a rename and a restart, and an empty one goes', async (t) => {
  const { store, post } = await start(t), { id } = store.createCollection('Mood');
  assert.deepEqual(await (await post(`/api/collections/${id}/brief`, { brief: '  Calm,\nfor the board ' })).json(), { brief: 'Calm,\nfor the board' });
  store.renameCollection(id, 'Report');
  assert.equal(new Store(path.dirname(store.root), path.basename(store.root)).collections[0].brief, 'Calm,\nfor the board');
  for (const brief of [5, null, 'x'.repeat(1001)]) assert.equal((await post(`/api/collections/${id}/brief`, { brief })).status, 422);
  assert.equal((await post('/api/collections/none/brief', { brief: 'x' })).status, 404);
  await post(`/api/collections/${id}/brief`, { brief: ' ' }); assert.ok(!('brief' in store.collections[0]));
});

test('the JSON export lists collections with their briefs', async (t) => {
  const { store, get } = await start(t); store.setBrief(store.createCollection('Mood').id, 'Calm');
  assert.deepEqual((await (await get('/api/export?format=json')).json()).collections, [{ name: 'Mood', brief: 'Calm', images: [] }]);
});
