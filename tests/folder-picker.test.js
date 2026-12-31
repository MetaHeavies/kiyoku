import test from 'node:test';
import assert from 'node:assert/strict';
import { createFolderPicker } from '../src/host/folder-picker.js';

test('native folder selection returns paths verbatim, treats cancel normally and prevents overlapping panels', async () => {
  let finish;
  const picker = createFolderPicker({ platform: 'darwin', execute: async (file, args) => {
    assert.equal(file, '/usr/bin/osascript'); assert.deepEqual(args.slice(0,2), ['-l','JavaScript']);
    return new Promise((resolve) => { finish = resolve; });
  } });
  const pending = picker(); await assert.rejects(picker(), { status: 409 });
  const selected = '/Users/example/Photos with spaces & “quotes”';
  finish({ stdout: JSON.stringify({ path: selected }) }); assert.equal(await pending, selected);
  const cancelled = picker(); finish({ stdout: '{"path":null}' }); assert.equal(await cancelled, null);
});

test('native chooser abort and errors do not become source paths', async () => {
  const controller = new AbortController(); controller.abort();
  const picker = createFolderPicker({ platform: 'darwin', execute: async () => { throw new Error('native details'); } });
  assert.equal(await picker({ signal: controller.signal }), null);
  await assert.rejects(picker(), (error) => error.status === 503 && !error.message.includes('native details'));
  assert.equal(createFolderPicker({ platform: 'linux' }), null);
});

test('the same window can take several folders or images at once', async () => {
  const asked = [];
  let answer = { paths: ['/Users/example/a.png', '/Users/example/b.png'] };
  const picker = createFolderPicker({ platform: 'darwin', execute: async (file, args) => { asked.push(args.at(-1)); return { stdout: JSON.stringify(answer) }; } });
  assert.deepEqual(await picker({ many: 'images' }), answer.paths); assert.equal(asked[0], 'images');
  answer = { paths: null }; assert.equal(await picker({ many: 'images' }), null);
  answer = { paths: ['relative.png'] }; await assert.rejects(picker({ many: 'images' }), { status: 503 });
});
