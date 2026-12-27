import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import express from 'express';
import sharp from 'sharp';
import { createServer } from '../src/server.js';
import { offer } from '../src/mcp.js';

async function start(t) {
  const root = await mkdtemp(path.join(tmpdir(), 'kiyoku-mcp-')), folder = path.join(root, 'pictures'); await mkdir(folder);
  await sharp({ create: { width: 90, height: 60, channels: 3, background: '#a33' } }).png().toFile(path.join(folder, 'red.png'));
  const app = createServer({ appRoot: path.resolve(import.meta.dirname, '..'), paths: { collections: root, inbox: path.join(root, 'Inbox'), home: root }, loadConfig: () => ({ collection: 'test', agents: true }), saveSettings() {}, capabilities: {} }); await app.ready;
  const source = await app.sources.add(folder); await app.sources.scan(source.id); await app.sources.pause(source.id, true);
  const server = app.app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => { server.closeAllConnections(); server.close(); await app.close(); await rm(root, { recursive: true, force: true }); });
  const [{ id }] = app.store.images; app.store.addToCollection(app.store.createCollection('Mood').id, [id]);
  return { port: server.address().port, id };
}
const ask = async (port, method, params, headers = {}) => {
  const reply = await fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const body = await reply.text(); return { status: reply.status, ...JSON.parse(body.match(/^data: (.*)$/m)?.[1] ?? (body || '{}')) };
};
const call = (port, name, args = {}) => ask(port, 'tools/call', { name, arguments: args });

test('an agent finds four tools that only read and one that creates, and can use them', async (t) => {
  const { port, id } = await start(t), { result } = await ask(port, 'tools/list');
  assert.deepEqual(result.tools.map((tool) => [tool.name, tool.annotations.readOnlyHint]), [['list_collections', true], ['open_collection', true], ['view_image', true], ['search_library', true], ['create_collection', false]]);
  assert.ok(result.tools.every((tool) => tool.annotations.destructiveHint === false));
  assert.match((await call(port, 'list_collections')).result.content[0].text, /Mood/);
  assert.match((await call(port, 'open_collection', { name: 'mood' })).result.content[0].text, new RegExp(id));
  const [text, image] = (await call(port, 'view_image', { id })).result.content;
  assert.match(text.text, /red\.png/); assert.equal(image.mimeType, 'image/jpeg'); assert.equal((await sharp(Buffer.from(image.data, 'base64')).metadata()).width, 90);
});

test('searching and creating wait for their own switch, then work', async (t) => {
  const { port, id } = await start(t), images = [id];
  for (const reply of [await call(port, 'search_library', { query: 'red' }), await call(port, 'create_collection', { name: 'Reds', images })]) { assert.equal(reply.result.isError, true); assert.match(reply.result.content[0].text, /switched off/); }
  const set = (body) => fetch(`http://127.0.0.1:${port}/api/settings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await set({ agentsLibrary: true })).status, 200);
  assert.match((await call(port, 'search_library', { query: 'red' })).result.content[0].text, new RegExp(id));
  assert.equal((await call(port, 'search_library', { after: 'last year' })).result.isError, true);
  assert.ok(!(await call(port, 'create_collection', { name: 'Reds', images })).result.isError);
  assert.match((await call(port, 'list_collections')).result.content[0].text, /Reds \(1 image\)/);
});

test('an older agent is answered in its own version', async (t) => {
  const { port } = await start(t);
  assert.equal((await ask(port, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).result.protocolVersion, '2025-06-18');
});

test('web pages and other names for this computer are kept out', async (t) => {
  const { port } = await start(t);
  for (const headers of [{ origin: 'https://example.com' }, { 'sec-fetch-site': 'cross-site' }]) assert.equal((await ask(port, 'tools/list', {}, headers)).status, 403);
  const status = await new Promise((resolve, reject) => http.request({ port, host: '127.0.0.1', path: '/mcp', method: 'POST', headers: { host: 'example.com', 'content-type': 'application/json' } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject).end('{}'));
  assert.equal(status, 403);
  assert.equal((await fetch(`http://127.0.0.1:${port}/mcp`)).status, 405);
});

test('switched off, the next request is refused, and a wrong request stops nothing', async (t) => {
  const { port } = await start(t);
  for (const from of [0, 'x', 1.5]) assert.equal((await call(port, 'open_collection', { name: 'Mood', from })).result.isError, true);
  const set = (agents) => fetch(`http://127.0.0.1:${port}/api/settings`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ agents }) });
  assert.equal((await set(false)).status, 200);
  const { result } = await call(port, 'list_collections'); assert.equal(result.isError, true); assert.ok(!/Mood/.test(result.content[0].text));
  await set(true); assert.ok(!(await call(port, 'list_collections')).result.isError);
});

test('something going wrong tells an agent nothing about this computer', async (t) => {
  const app = express(); app.use(express.json()); app.all('/mcp', offer({ listCollections: async () => { throw new Error("ENOENT, mkdtemp '/Users/someone/secret'"); } }, '1'));
  const server = app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve)); t.after(() => server.close());
  const { result } = await call(server.address().port, 'list_collections'); assert.equal(result.isError, true); assert.ok(!/ENOENT|someone/.test(result.content[0].text));
});

test('an agent that keeps listening is answered at once, and leaving frees its place', async (t) => {
  const { port } = await start(t);
  const meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };
  const listen = async (n) => {
    const stop = new AbortController(), late = setTimeout(() => stop.abort(), 3000);
    const reply = await fetch(`http://127.0.0.1:${port}/mcp`, { method: 'POST', signal: stop.signal, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2026-07-28', 'mcp-method': 'subscriptions/listen' }, body: JSON.stringify({ jsonrpc: '2.0', id: n, method: 'subscriptions/listen', params: { notifications: { toolsListChanged: true }, _meta: meta } }) });
    const first = new TextDecoder().decode((await reply.body.getReader().read()).value); clearTimeout(late); stop.abort();
    return { status: reply.status, type: reply.headers.get('content-type'), first };
  };
  for (let round = 0; round < 22; round++) for (const { status, type, first } of await Promise.all(Array.from({ length: 50 }, (_, i) => listen(round * 50 + i + 1)))) { assert.equal(status, 200, first); assert.match(type, /event-stream/); assert.ok(!/limit/i.test(first), first); }
});
