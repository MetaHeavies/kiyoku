import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { createServer } from '../src/server.js';

test('an iPhone photo is previewed, opened and left alone', { skip: process.platform !== 'darwin', timeout: 30000 }, async (t) => {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'kiyoku-heic-'))), photos = path.join(root, 'Photos'); await mkdir(photos);
  const plain = path.join(root, 'plain.png'); await sharp({ create: { width: 900, height: 600, channels: 3, background: '#2a7' } }).png().toFile(plain);
  execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', plain, '--out', path.join(photos, 'IMG_1.HEIC')], { stdio: 'ignore' });
  const runtime = createServer({ appRoot: path.resolve(import.meta.dirname, '..'), paths: { collections: root, home: root }, loadConfig: () => ({ collection: 'test' }), saveSettings() {} });
  await runtime.ready;
  const server = runtime.app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => { await runtime.close(); server.closeAllConnections(); server.close(); await rm(root, { recursive: true, force: true }); });
  const source = await runtime.sources.add(photos); await runtime.sources.scan(source.id);
  const [image] = runtime.store.images;
  assert.deepEqual([image.metadata.format, image.width, image.height], ['heic', 900, 600]);
  const answer = await fetch(`http://127.0.0.1:${server.address().port}/api/assets/${image.id}/original`);
  assert.equal(answer.headers.get('content-type'), 'image/jpeg');
  assert.equal((await sharp(Buffer.from(await answer.arrayBuffer())).metadata()).width, 900);
  assert.deepEqual(await readdir(photos), ['IMG_1.HEIC']);
  // Dropped on the page, it goes into the Inbox as it is.
  await sharp({ create: { width: 900, height: 600, channels: 3, background: '#72a' } }).png().toFile(plain); execFileSync('/usr/bin/sips', ['-s', 'format', 'heic', plain, '--out', path.join(root, 'IMG_2.HEIC')], { stdio: 'ignore' });
  const form = new FormData(); form.append('images', new Blob([await readFile(path.join(root, 'IMG_2.HEIC'))]), 'IMG_2.HEIC');
  const dropped = await (await fetch(`http://127.0.0.1:${server.address().port}/api/upload`, { method: 'POST', body: form })).json();
  assert.equal(dropped.added.length, 1, JSON.stringify(dropped.errors)); assert.equal(runtime.store.images.find((entry) => entry.originalName === 'IMG_2.HEIC').metadata.format, 'heic');
});
