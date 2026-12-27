import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createNear } from '../src/near.js';

async function lab(t, options) {
  const root = await mkdtemp(path.join(tmpdir(), 'kiyoku-near-')); t.after(() => rm(root, { recursive: true, force: true }));
  const folder = path.join(root, 'near'), asked = [];
  const near = createNear(folder, options);
  const image = async (name, text = name) => { const file = path.join(root, `${name}.png`); await writeFile(file, text); return { hash: name, size: text.length, locate: async () => { asked.push(name); return file; } }; };
  return { near, folder, image, asked };
}

test('an opened image is kept, and opens again without its drive', async (t) => {
  const f = await lab(t), one = await f.image('one');
  const file = await f.near.open(one); assert.equal(await readFile(file, 'utf8'), 'one'); assert.equal(path.dirname(file), f.folder);
  assert.equal(await f.near.open({ ...one, locate: async () => null }), file); assert.deepEqual(f.asked, ['one']);
});

test('asked for twice at once, it is copied once', async (t) => {
  const f = await lab(t), one = await f.image('one');
  const files = await Promise.all([f.near.open(one), f.near.open(one)]); assert.equal(files[0], files[1]); assert.deepEqual(f.asked, ['one']);
});

test('the newest goes first, and what nobody waits for is not started', async (t) => {
  const f = await lab(t, { atOnce: 1 }); let release; const gate = new Promise((resolve) => { release = resolve; });
  const [a, b, c, d] = await Promise.all(['a', 'b', 'c', 'd'].map((name) => f.image(name)));
  const first = f.near.open({ ...a, locate: async () => { await gate; return a.locate(); } }); await new Promise((resolve) => setTimeout(resolve, 20));
  const rest = []; for (const entry of [b, { ...c, wanted: () => false }, d]) { rest.push(f.near.open(entry)); await new Promise((resolve) => setTimeout(resolve, 20)); }
  let calm = false; f.near.quiet().then(() => { calm = true; }); await new Promise((resolve) => setTimeout(resolve, 5)); assert.equal(calm, false);
  release(); await first; assert.equal((await Promise.all(rest))[1], null); assert.deepEqual(f.asked, ['a', 'd', 'b']);
  await new Promise((resolve) => setTimeout(resolve, 5)); assert.equal(calm, true);
});

test('the longest unused make room, and a removed image leaves nothing behind', async (t) => {
  const f = await lab(t, { limit: 10 });
  await f.near.open(await f.image('one', '12345')); const old = new Date(Date.now() - 60000); await utimes(path.join(f.folder, 'one'), old, old);
  await f.near.open(await f.image('two', '12345')); await f.near.open(await f.image('three', '12345'));
  assert.deepEqual((await readdir(f.folder)).sort(), ['three', 'two']);
  await f.near.keep(new Set(['two'])); assert.deepEqual(await readdir(f.folder), ['two']);
});

test('a file that changed is shown but not kept, and one that cannot be read is not', async (t) => {
  const f = await lab(t), one = await f.image('one');
  assert.match(await f.near.open({ ...one, size: 99 }), /one\.png$/); assert.deepEqual(await readdir(f.folder), []);
  assert.equal(await f.near.open({ hash: 'x', size: 3, locate: async () => '/nowhere/x.png' }), null); assert.deepEqual(await readdir(f.folder), []);
});

test('a link is not followed', async (t) => {
  const f = await lab(t), one = await f.image('one'), link = path.join(path.dirname(f.folder), 'link.png'); await symlink(await one.locate(), link);
  assert.equal(await f.near.open({ hash: 'link', size: 3, locate: async () => link }), null);
});
