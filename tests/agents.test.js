import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { createServer } from '../src/server.js';
import { createSettings } from '../src/settings.js';
import { createAgents } from '../src/agents.js';

const appRoot = path.resolve(import.meta.dirname, '..');


test('agents are kept out until switched on, and other settings leave it alone', () => {
  const saved = [], config = {}, settings = createSettings({ saveSettings: (next) => saved.push(next) }, config);
  assert.equal(settings.snapshot().agents, false);
  assert.throws(() => settings.update({ agents: 'yes' })); assert.equal(settings.snapshot().agents, false);
  assert.equal(settings.update({ agents: true }).agents, true); assert.equal(saved.at(-1).agents, true);
  settings.update({ readOnMac: false }); assert.equal(settings.snapshot().agents, true);
});

async function library(t, { on = true } = {}) {
  const root = await mkdtemp(path.join(tmpdir(), 'kiyoku-agents-')), folder = path.join(root, 'secret-place'); await mkdir(folder);
  const app = createServer({ appRoot, paths: { collections: root, inbox: path.join(root, 'Inbox'), home: root }, loadConfig: () => ({ collection: 'test', agents: on }), saveSettings() {}, capabilities: {} }); await app.ready;
  t.after(async () => { await app.close(); await rm(root, { recursive: true, force: true }); });
  await sharp({ create: { width: 3000, height: 2000, channels: 3, background: '#a33' } }).withExif({ IFD0: { Artist: 'Someone' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 30/1 0/1' } }).jpeg().toFile(path.join(folder, 'red.jpg'));
  await sharp({ create: { width: 500, height: 900, channels: 3, background: '#33a' } }).png().toFile(path.join(folder, 'blue.png'));
  const source = await app.sources.add(folder); await app.sources.scan(source.id); await app.sources.pause(source.id, true);
  const id = (name) => app.store.images.find((image) => image.originalName === name).id;
  const mood = app.store.createCollection('End of year report'); app.store.addToCollection(mood.id, [id('red.jpg')]); app.store.setBrief(mood.id, 'Calm, for the board');
  app.store.addNote(id('red.jpg'), { x: 0.6, y: 0.55, text: 'Love this fabric' });
  return { app, root, folder, id, mood, tools: app.agents };
}

test('a collection is found by its name, with its brief and every note in its place', async (t) => {
  const { app, tools } = await library(t);
  assert.match((await tools.listCollections()).text, /End of year report.*1 image.*\n.*Calm, for the board/);
  const { text } = await tools.openCollection({ name: '  end of YEAR report ' });
  for (const part of ['Calm, for the board', 'red.jpg', '3000 × 2000', 'Note 1, 60% from the left, 55% from the top: Love this fabric']) assert.ok(text.includes(part), part);
  app.store.setBrief(app.store.collections[0].id, 'Long. '.repeat(150));
  assert.ok((await tools.listCollections()).text.length < 700, 'the list shows the start of a long brief'); assert.ok((await tools.openCollection({ name: 'End of year report' })).text.includes('Long. '.repeat(149)));
  const lost = await tools.openCollection({ name: 'Nope' }); assert.ok(lost.failed); assert.match(lost.text, /End of year report/);
});

test('an image comes as a small copy without camera details', async (t) => {
  const { tools, id } = await library(t), { image, text } = await tools.viewImage({ id: id('red.jpg') }), about = await sharp(image).metadata();
  assert.deepEqual([about.format, about.width, about.height, about.exif], ['jpeg', 1600, 1067, undefined]); assert.match(text, /Love this fabric/);
});

test('an image outside every collection does not exist for an agent', async (t) => {
  const { tools, id } = await library(t);
  const [outside, nothing] = [await tools.viewImage({ id: id('blue.png') }), await tools.viewImage({ id: 'made-up' })];
  assert.ok(outside.failed && !outside.image); assert.equal(outside.text, nothing.text, 'and the answer does not give it away');
});

test('no answer tells where files are, and nothing is changed by asking', async (t) => {
  const { app, root, folder, tools, id } = await library(t), before = JSON.stringify(app.store.cache);
  const said = [await tools.listCollections(), await tools.openCollection({ name: 'End of year report' }), await tools.viewImage({ id: id('red.jpg') })].map(({ text }) => text).join('\n');
  for (const place of [root, folder, 'secret-place']) assert.ok(!said.includes(place), place); assert.equal(JSON.stringify(app.store.cache), before);
});

test('a missing file gives the preview that was kept, and says so', async (t) => {
  const { app, tools, id, folder } = await library(t); await rm(path.join(folder, 'red.jpg'));
  const { image, text } = await tools.viewImage({ id: id('red.jpg') }); assert.equal((await sharp(image).metadata()).width, 800); assert.match(text, /preview/i);
  assert.ok(app.store.images.length === 2);
});

test('while the switch is off nothing comes out', async (t) => {
  const { tools, id } = await library(t, { on: false });
  for (const answer of [await tools.listCollections(), await tools.openCollection({ name: 'End of year report' }), await tools.viewImage({ id: id('red.jpg') })]) { assert.ok(answer.failed && !answer.image); assert.match(answer.text, /switched off/); assert.ok(!/End of year|Calm|fabric/.test(answer.text)); }
});

// Many made-up images, so a store is enough.
test('a large collection comes in parts, without gaps or repeats, and long notes end a part early', async () => {
  const ids = Array.from({ length: 120 }, (_, i) => `i${i}`), notes = {};
  const store = { collections: [{ name: 'Big', imageIds: ids }], images: ids.map((id) => ({ id, originalName: `${id}.png`, width: 10, height: 10 })), descriptions: {}, tagsOf: () => [], notesOf: (id) => notes[id] ?? [] };
  const tools = createAgents({ store, on: () => true });
  const walk = async () => { const parts = []; let from = 1; while (from) { const { text } = await tools.openCollection({ name: 'Big', from }); parts.push([...text.matchAll(/^\d+\. .*id: (\w+)$/gm)].map((m) => m[1])); from = Number(text.match(/from: (\d+)/)?.[1] ?? 0); } return parts; };
  const parts = await walk(); assert.deepEqual(parts.map((part) => part.length), [50, 50, 20]); assert.deepEqual(parts.flat(), ids);
  for (const id of ids) notes[id] = Array.from({ length: 20 }, () => ({ x: 0, y: 0, text: 'x'.repeat(1000) }));
  const short = await walk(); assert.deepEqual(short.flat(), ids); assert.ok(short.length > 10);
  assert.match((await tools.openCollection({ name: 'Big', from: 500 })).text, /120 images/);
});

test('an animated image comes as its first picture, and a damaged file as the preview that was kept', async (t) => {
  const { app, tools, id, folder, mood } = await library(t);
  const frames = await sharp({ create: { width: 40, height: 60, channels: 3, background: '#3a3' } }).png().toBuffer();
  await sharp([frames, await sharp({ create: { width: 40, height: 60, channels: 3, background: '#a3a' } }).png().toBuffer()], { join: { animated: true } }).gif().toFile(path.join(folder, 'moving.gif'));
  const { store, sources } = app, source = store.cache.sources.find((one) => one.path.endsWith('secret-place'));
  await sources.pause(source.id, false); await sources.scan(source.id); await sources.pause(source.id, true);
  store.addToCollection(mood.id, [id('moving.gif')]);
  const about = await sharp((await tools.viewImage({ id: id('moving.gif') })).image).metadata();
  assert.deepEqual([about.format, about.width, about.height], ['jpeg', 40, 60]);
  await writeFile(path.join(folder, 'red.jpg'), 'not an image');
  const { image, text } = await tools.viewImage({ id: id('red.jpg') });
  assert.equal((await sharp(image).metadata()).width, 800); assert.match(text, /preview/i);
});

test('switched off or taken out while an image is being made, it does not come out', async () => {
  let on = true, meanwhile;
  const store = { collections: [{ name: 'Mood', imageIds: ['a'] }], images: [{ id: 'a', originalName: 'a.png' }], descriptions: {}, tagsOf: () => [], notesOf: () => [] };
  const tools = createAgents({ store, on: () => on, assets: { openFile: async () => 'a.png', assetFile: async () => null }, images: { copy: async (input, output) => { await writeFile(output, 'picture'); meanwhile(); } } });
  meanwhile = () => { on = false; }; let answer = await tools.viewImage({ id: 'a' }); assert.ok(answer.failed && !answer.image); assert.match(answer.text, /switched off/);
  on = true; meanwhile = () => { store.collections[0].imageIds = []; }; answer = await tools.viewImage({ id: 'a' }); assert.ok(answer.failed && !answer.image); assert.match(answer.text, /not in a collection/);
});

test('names that differ only in spaces or capitals each open their own', async () => {
  const store = { collections: ['Red  room', 'Red room', 'RED ROOM'].map((name, i) => ({ name, brief: `Number ${i}`, imageIds: [] })), images: [] };
  const tools = createAgents({ store, on: () => true });
  for (const [i, { name }] of store.collections.entries()) assert.match((await tools.openCollection({ name })).text, new RegExp(`Number ${i}`));
});

test('an image with as many and as long notes as there can be still gives an answer that can be read', async () => {
  const store = { collections: [{ name: 'Mood', imageIds: ['a'] }], images: [{ id: 'a', originalName: 'a.png' }], descriptions: {}, tagsOf: () => [], notesOf: () => Array.from({ length: 100 }, (_, i) => ({ x: 0, y: 0, text: `${i} `.padEnd(1000, 'x') })) };
  const tools = createAgents({ store, on: () => true, assets: { openFile: async () => null, assetFile: async () => null } });
  for (const { text } of [await tools.openCollection({ name: 'Mood' }), await tools.viewImage({ id: 'a' })]) { assert.ok(text.length < 50_000, `${text.length}`); assert.match(text, /Note 100, /); assert.match(text, /shortened/); }
});
