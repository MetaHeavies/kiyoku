import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { buildOf } from '../src/build.js';
import { createEvents } from '../src/events.js';

test('the build stays the same until a page file changes', (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'kiyoku-build-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(path.join(folder, 'js'));
  writeFileSync(path.join(folder, 'js', 'a.js'), 'one');
  const first = buildOf([folder]);
  assert.equal(buildOf([folder]), first);
  writeFileSync(path.join(folder, 'js', 'a.js'), 'two');
  const second = buildOf([folder]);
  assert.notEqual(second, first);
  writeFileSync(path.join(folder, 'js', 'b.js'), '');
  assert.notEqual(buildOf([folder]), second);
});

test('every window is told the build as it connects', (t) => {
  let build = 'one';
  const events = createEvents({ build: () => build });
  const connect = () => {
    const req = new EventEmitter(), sent = [];
    events.sseHandler(req, { writeHead() {}, write: (text) => sent.push(text), end() {} });
    t.after(() => req.emit('close'));
    return sent.join('');
  };
  assert.match(connect(), /event: build\ndata: "one"\n\n/);
  build = 'two';
  assert.match(connect(), /event: build\ndata: "two"\n\n/);
});
