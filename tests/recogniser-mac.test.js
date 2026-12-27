import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { createRecogniser } from '../src/host/recogniser.js';

// The real recogniser, on a picture made here. GitHub's checks run on Linux.
test('macOS reads the words in a picture', { skip: process.platform !== 'darwin' && 'needs macOS', timeout: 240000 }, async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), 'kiyoku-vision-')); t.after(() => rm(root, { recursive: true, force: true }));
  const original = path.join(root, 'words.png'), preview = path.join(root, 'words.webp');
  await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="900" height="300"><rect width="900" height="300" fill="white"/><text x="60" y="170" font-family="Helvetica" font-size="90">Purple invoice</text></svg>')).png().toFile(original);
  await sharp(original).webp().toFile(preview);
  const [good, bad] = await createRecogniser()([{ id: 'a', original, preview }, { id: 'b', original: path.join(root, 'gone.png'), preview }]);
  assert.match(good.text, /purple invoice/i); assert.ok(Array.isArray(good.tags));
  assert.equal(bad.id, 'b'); assert.ok(bad.error);
});
