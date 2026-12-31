import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { createFinder, groupFolders } from '../src/find-images.js';
import { createFilesystemAdapter } from '../src/host/filesystem.js';
import { createIndexSearch, createScreenshotFolder } from '../src/host/index-search.js';
import { createServer } from '../src/server.js';

const home = '/Users/me', many = (folder, n, ext = 'png') => Array.from({ length: n }, (_, i) => `${folder}/${i}.${ext}`);
const usual = ['Desktop', 'Downloads', 'Pictures'].map((name) => ({ path: `${home}/${name}`, name }));
let bytes = 0; // every image its own size, so none is a copy of another
const files = (list) => list.map((file) => (typeof file === 'string' ? { file, size: ++bytes } : file));
const group = (images, extra = {}) => groupFolders({ images: files(images), projects: [], home, drives: ['/Volumes/T7'], usual, covered: [], ...extra }).folders.map(({ path, name, count, on }) => [path.replace(home, '~'), name, count, on]);
const notes = (images, extra = {}) => Object.fromEntries(groupFolders({ images: files(images), projects: [], home, drives: ['/Volumes/T7'], usual: [], covered: [], ...extra }).folders.map(({ name, drive, note }) => [drive ? `${drive}: ${name}` : name, note]));

test('this Mac comes first with the usual folders on, then each drive; the others are off', () => {
  assert.deepEqual(group([...many(`${home}/Desktop`, 3), ...many(`${home}/Documents/Refs/deep`, 25), ...many('/Volumes/T7/Archive/a', 40), ...many(`${home}/Scans`, 21), ...many(`${home}/Documents/Few`, 5)]), [
    ['~/Desktop', 'Desktop', 3, true], ['~/Downloads', 'Downloads', null, true], ['~/Pictures', 'Pictures', null, true],
    ['~/Documents/Refs', 'Documents / Refs', 25, false], ['~/Scans', 'Scans', 21, false], ['/Volumes/T7/Archive', 'Archive', 40, false],
  ]);
});
test('projects, packages, hidden folders, other files and other drives do not count', () => {
  const images = [...many(`${home}/Documents/app/src`, 30), ...many(`${home}/Documents/B/node_modules/x`, 30), ...many(`${home}/Documents/C/.cache`, 30), ...many(`${home}/Documents/D`, 30, 'psd'), ...many('/Volumes/Other/A', 30), ...many('/Library/A', 30)];
  assert.deepEqual(group(images, { projects: [`${home}/Documents/app`] }).filter((row) => row[2]), []);
});
test('a web page saved in Downloads or Documents does not make all of it a project', () => {
  const rows = group([...many(`${home}/Downloads`, 30), ...many(`${home}/Documents/Refs`, 30)], { projects: [`${home}/Downloads`, `${home}/Documents`] });
  assert.deepEqual(rows.filter((row) => row[2]), [['~/Downloads', 'Downloads', 30, true], ['~/Documents/Refs', 'Documents / Refs', 30, false]]);
});
test('what is in the library already is not offered again', () => {
  const images = [...many(`${home}/Pictures/Inbox`, 9), ...many(`${home}/Downloads/a`, 4), ...many(`${home}/Downloads/b`, 2)];
  assert.deepEqual(group(images, { covered: [`${home}/Pictures/Inbox`, `${home}/Downloads/a`, `${home}/Desktop`] }), [['~/Downloads', 'Downloads', 2, true]]);
});
test('loose images make their drive the suggestion, and the list stays short', () => {
  assert.deepEqual(group([...many('/Volumes/T7', 30), ...many('/Volumes/T7/A', 30)]).at(-1), ['/Volumes/T7', 'Whole drive', 60, false]);
  assert.equal(group(Array.from({ length: 12 }, (_, i) => many(`${home}/F${i}`, 20 + i)).flat()).filter((row) => !row[3]).length, 8);
});
test('a folder says when another one holds the same images, and only the smaller of the two', () => {
  const sized = (folder, from, to) => Array.from({ length: to - from }, (_, i) => ({ file: `${folder}/${from + i}.png`, size: 1000 + from + i }));
  const found = notes([...sized(`${home}/Documents/Clients`, 0, 30), ...sized(`${home}/Documents/Half`, 0, 40), ...sized(`${home}/Documents/New`, 500, 540), ...sized('/Volumes/T7/Archive/Clients', 0, 30), ...sized('/Volumes/T7/Archive/Dev', 100, 150)]);
  assert.deepEqual(found, { 'Documents / Clients': '100% also in T7 / Archive', 'Documents / Half': '75% also in T7 / Archive', 'Documents / New': '', 'T7: Archive': 'Dev, Clients' });
  // The same name with another size is another image.
  assert.equal(notes([...sized(`${home}/A`, 0, 30), ...sized(`${home}/B`, 0, 30).map((image) => ({ ...image, size: 5 }))]).A, '');
  assert.deepEqual(notes([...sized(`${home}/A`, 0, 30), ...sized(`${home}/B`, 0, 30)]), { A: '', B: '100% also in A' }, 'not each of the other');
});
test('a folder says how much of it is in the library already, and one that is wholly in it has nothing to add', () => {
  const sized = (folder, from, to) => Array.from({ length: to - from }, (_, i) => ({ file: `${folder}/${from + i}.png`, size: 1000 + from + i }));
  const have = new Set(Array.from({ length: 30 }, (_, i) => `${i}.png/${1000 + i}`));
  const look = (images, more = {}) => groupFolders({ images, projects: [], home, drives: ['/Volumes/T7'], usual, covered: [], have, ...more });
  const { folders, total } = look([...sized(`${home}/Desktop`, 0, 5), ...sized(`${home}/Downloads`, 28, 32), ...sized('/Volumes/T7/Images', 0, 30), ...sized('/Volumes/T7/Archive', 20, 80), ...sized(`${home}/Documents/Copy`, 40, 80), ...sized(`${home}/Documents/New`, 200, 220)]);
  assert.deepEqual(folders.filter((row) => row.count).map(({ name, note, have: owned, on }) => [name, note, owned, on]), [
    ['Desktop', '100% already in Kiyoku', true, false], ['Downloads', '50% already in Kiyoku', false, true],
    ['Documents / Copy', '100% also in T7 / Archive', false, false], ['Documents / New', '', false, false],
    ['Archive', '16% already in Kiyoku', false, false], ['Images', '100% already in Kiyoku', true, false],
  ]);
  // Every new image once: 30 to 79, and 200 to 219. Desktop and Images add none.
  assert.deepEqual(total, { images: 70, folders: 4 });
  // Nearly all is not all, and next to nothing is not worth a word.
  assert.equal(look(sized(`${home}/Scans`, 0, 300), { have: new Set(Array.from({ length: 299 }, (_, i) => `${i}.png/${1000 + i}`)) }).folders.at(-1).note, '99% already in Kiyoku');
  assert.equal(look(sized(`${home}/Scans`, 29, 129)).folders.at(-1).note, '');
});
test('a folder on a drive says what is in it, and one kept by month comes first', () => {
  const drive = '/Volumes/T7', list = [...many(`${drive}/Archive/Work`, 30), ...many(`${drive}/Archive/Old`, 40), ...many(`${drive}/Images/2026-01`, 20), ...many(`${drive}/Images/2026-11`, 9), ...many(`${drive}/Images`, 1)];
  assert.deepEqual(Object.entries(notes(list)), [['T7: Images', 'January to November 2026'], ['T7: Archive', 'Old, Work']]);
  assert.equal(notes([...many(`${drive}/D/2025-12`, 20), ...many(`${drive}/D/2026-02`, 20)])['T7: D'], 'December 2025 to February 2026');
  assert.equal(notes(many(`${drive}/D/2026-02`, 20))['T7: D'], 'February 2026');
});
test('images that wait to be deleted are not offered', () => {
  assert.deepEqual(group([...many(`${home}/Mover/Ready to Delete/a`, 30), ...many(`${home}/Desktop/_TO_DELETE`, 15), ...many(`${home}/Desktop`, 4)]).filter((row) => row[2]), [['~/Desktop', 'Desktop', 4, true]]);
});
test('the index is asked in small questions, and off a Mac there is none', async () => {
  const asked = []; const index = createIndexSearch({ platform: 'darwin', execute: (file, args, options, done) => { asked.push(args); done(null, args.includes('-attr') ? '/a b\n.png   kMDItemFSSize = 12\0/c.png   kMDItemFSSize = (null)\0' : '/c.png\0'); } });
  assert.deepEqual(await index.images(['/x', '/y']), [{ file: '/a b\n.png', size: 12 }, { file: '/c.png', size: null }]); assert.deepEqual(await index.sized([]), []);
  assert.deepEqual(asked[0].slice(0, -1), ['-0', '-attr', 'kMDItemFSSize', '-onlyin', '/x', '-onlyin', '/y']);
  await index.sized(Array.from({ length: 450 }, (_, i) => i + 1)); assert.equal(asked.length, 4);
  assert.equal(createIndexSearch({ platform: 'linux' }), null);
});
test('the backup drives of Time Machine are known by where they are', async () => {
  const at = (out, error = null) => createIndexSearch({ platform: 'darwin', execute: (file, args, options, done) => done(error, out) }).backups();
  assert.deepEqual(await at('Name          : Time Machine\nKind          : Local\nMount Point   : /Volumes/Time Machine\nID            : 1\n'), ['/Volumes/Time Machine']);
  assert.deepEqual(await at('', new Error('none')), []);
});
test('screenshots have their own folder only when macOS was told so', async () => {
  const at = (out, error = null) => createScreenshotFolder({ platform: 'darwin', home: '/Users/me', execute: (file, args, options, done) => done(error, out) })();
  assert.equal(await at('~/Shots\n'), '/Users/me/Shots'); assert.equal(await at('/Volumes/T7/Shots/\n'), '/Volumes/T7/Shots');
  assert.equal(await at('', new Error('not set')), null);
});

async function app(t, index) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'kiyoku-find-'))), place = path.join(root, 'home'), pictures = path.join(place, 'Pictures');
  await mkdir(pictures, { recursive: true }); await writeFile(path.join(pictures, 'broken.png'), 'x');
  const runtime = createServer({ appRoot: path.resolve(import.meta.dirname, '..'), paths: { collections: root, home: place }, loadConfig: () => ({ collection: 'test' }), saveSettings() {}, index: index(pictures) });
  await runtime.ready;
  const server = runtime.app.listen(0, '127.0.0.1'); await new Promise((resolve) => server.once('listening', resolve));
  t.after(async () => { await runtime.close(); server.closeAllConnections(); server.close(); await rm(root, { recursive: true, force: true }); });
  const request = async (url, body) => { const res = await fetch(`http://127.0.0.1:${server.address().port}${url}`, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: res.status, body: await res.json() }; };
  return { ...runtime, request, pictures };
}

test('the app says what it found and adds several folders at once', { timeout: 20000 }, async (t) => {
  const f = await app(t, (pictures) => ({ images: async (places) => (places[0] === pictures ? files([`${pictures}/a.png`, `${pictures}/b.jpg`]) : []), named: async () => [] }));
  assert.equal((await f.request('/api/state')).body.capabilities.findImages, true);
  assert.deepEqual((await f.request('/api/folders/found')).body, { counted: true, skipped: [], total: { images: 2, folders: 1 }, folders: [{ path: f.pictures, name: 'Pictures', drive: null, note: '', count: 2, have: false, on: true }] });
  const { body } = await f.request('/api/sources/many', { paths: [f.pictures, '/no/such/place'] });
  assert.deepEqual([body.added, body.errors.length, f.store.cache.sources.length], [1, 1, 1]);
  assert.deepEqual((await f.request('/api/folders/found')).body.folders, []);
  assert.equal((await f.request('/api/sources/many', { paths: [] })).status, 422);
});
test('without an answer from the index the usual folders come without a number', { timeout: 20000 }, async (t) => {
  const f = await app(t, () => ({ images: async () => { throw new Error('off'); }, named: async () => [] }));
  const { body } = await f.request('/api/folders/found');
  assert.equal(body.counted, false); assert.deepEqual(body.folders.map(({ name, count, on }) => [name, count, on]), [['Pictures', null, true]]);
});
test('the look goes place by place and says how far it is', { timeout: 10000 }, async () => {
  const said = [], asked = [], place = await realpath(await mkdtemp(path.join(tmpdir(), 'kiyoku-steps-')));
  for (const name of ['Desktop', 'Documents', 'Scans', '.hidden', 'Library']) await mkdir(path.join(place, name));
  const real = createFilesystemAdapter(), fs = { ...real, volumes: '/Volumes', drives: async () => [{ path: '/Volumes/T7', network: false }, { path: '/Volumes/Office', network: true }, { path: '/Volumes/Backup', network: false }, { path: '/Volumes/Slow', network: false }] };
  const finder = createFinder({ store: { root: '/none', images: [], cache: { sources: [] } }, sources: { fs }, patience: 60, broadcast: (type, data) => said.push([type, data]),
    host: { paths: { home: place }, index: { backups: async () => ['/Volumes/Backup'], images: async (places) => { if (places[0] === '/Volumes/Slow') return new Promise(() => {}); asked.push(places.map((entry) => path.relative(place, entry))); return files(many(places[0], 30)); }, named: async () => [] } } });
  const { counted, folders, skipped } = await finder.find(); assert.deepEqual(skipped, ['Slow']); await rm(place, { recursive: true });
  assert.ok(counted); assert.deepEqual(folders.map(({ name, drive }) => [name, drive]), [['Desktop', null], ['Documents', null], ['Scans', null], ['Whole drive', 'T7']]);
  assert.deepEqual(asked.slice(0, 3), [['Desktop'], ['Documents'], ['Scans']]); assert.equal(asked.length, 4);
  assert.deepEqual(said, [0, 1, 2, 3, 4].map((done) => ['folders:looking', { done, total: 5, found: done * 30, folders: done }]));
});

test('a copy under another name counts as already in Kiyoku', async () => {
  const home = '/Users/me', place = `${home}/Documents`, found = files(many(`${place}/Refs`, 30)).map(({ file }, i) => ({ file, size: 500 + i }));
  const store = { root: '/lib', images: [], cache: { sources: [], copies: Object.fromEntries(found.map(({ file, size }) => [`/Volumes/Away/${path.basename(file)}`, { signature: `1:2:${size}:3` }])) } };
  const fs = { readdir: async () => [{ name: 'Documents', isDirectory: () => true }] }, index = { images: async () => found, named: async () => [] };
  const { folders, total } = await createFinder({ store, sources: { fs }, host: { index, paths: { home } } }).find();
  assert.deepEqual(folders.map((folder) => [folder.note, folder.have]), [['100% already in Kiyoku', true]]); assert.equal(total.images, 0);
});
