import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createServer } from '../src/server.js';
import { createSettings } from '../src/settings.js';

const appRoot = path.resolve(import.meta.dirname, '..');
async function app(t, extra = {}) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'kiyoku-plugin-')));
  const saved = [];
  const runtime = createServer({
    appRoot, paths: { collections: root, inbox: path.join(root, 'Inbox'), home: root },
    loadConfig: () => ({ collection: 'test' }), saveSettings: (value) => saved.push(value), ...extra,
  });
  await runtime.ready;
  const server = runtime.app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { await runtime.close(); server.closeAllConnections(); server.close(); await rm(root, { recursive: true, force: true }); });
  const post = (url, body = {}) => fetch(origin + url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { ...runtime, origin, post, saved };
}
// The smallest thing that keeps the contract.
const extra = { fields: ['shade'], saved: ['shade'], snapshot: () => ({ shade: 'set' }), prepare: (body, next) => { if (body.shade === 'bad') throw new Error('Bad shade.'); if (body.shade) next.shade = body.shade; return () => {}; } };
const plugin = (calls) => () => ({
  settings: extra, slots: {}, publicDir: path.join(appRoot, 'public'), parts: {}, busy: true,
  state: () => ({ extra: 'here' }), routes: (server, route) => server.get('/api/extra', route((req, res) => res.json({ ok: true }))),
  ready: () => calls.push('ready'), settingsChanged: () => calls.push('settings'), close: async () => calls.push('close'),
});

test('without a plug-in the library works and keeps earlier tags', async (t) => {
  const f = await app(t);
  f.store.transaction(() => { f.store.cache.images = [{ id: 'a', availability: 'offline' }]; f.store._save('images'); });
  f.store.setLabels('a', ['laptop'], { kind: 'model' });
  f.store.setDescription('a', { text: 'A laptop.', model: 'earlier' });
  const state = await (await fetch(`${f.origin}/api/state`)).json();
  assert.deepEqual(state.labels.a.values, ['laptop']); assert.equal(state.descriptions.a.text, 'A laptop.');
  assert.equal(state.capabilities.intelligence, false);
  for (const field of ['look', 'runs', 'intelligence', 'costUsd']) assert.ok(!(field in state), field);
});

test('without a plug-in, saving writes only core settings, so saved AI choices are left alone', async (t) => {
  const f = await app(t);
  assert.equal((await f.post('/api/settings', { readOnMac: false })).status, 200);
  assert.deepEqual(Object.keys(f.saved.at(-1)).filter((key) => f.saved.at(-1)[key] !== undefined), ['reading', 'agents', 'agentsLibrary']);
  assert.equal((await f.post('/api/settings', { apiKey: 'x' })).status, 400);
});

test('a plug-in adds state, routes and settings, and holds settings back while busy', async (t) => {
  const calls = [], f = await app(t, { ai: plugin(calls) });
  assert.deepEqual(calls, ['ready']);
  assert.equal((await (await fetch(`${f.origin}/api/state`)).json()).extra, 'here');
  assert.deepEqual(await (await fetch(`${f.origin}/api/extra`)).json(), { ok: true });
  assert.equal((await f.post('/api/settings', { readOnMac: false })).status, 200, 'the reading switch never waits');
  assert.equal((await f.post('/api/settings', { readOnMac: true, shade: 'x' })).status, 409);
  assert.deepEqual(calls, ['ready', 'settings']);
});

test('core and plug-in settings are checked together before anything is saved', () => {
  const written = [], config = {};
  const settings = createSettings({ saveSettings: (value) => written.push(value) }, config, extra);
  assert.throws(() => settings.update({ inbox: '/tmp/ok', shade: 'bad' }), /Bad shade/);
  assert.throws(() => settings.update({ inbox: 'relative', shade: 'fine' }));
  assert.equal(written.length, 0); assert.equal(config.inbox, undefined);
  assert.equal(settings.update({ inbox: '/tmp/ok', shade: 'fine' }).shade, 'set');
  assert.equal(written[0].inbox, '/tmp/ok'); assert.equal(written[0].shade, 'fine');
});
