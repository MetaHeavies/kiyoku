import path from 'node:path';
import { IMAGE_EXTENSIONS, inside } from './assets.js';
import { prefer, signature, unchanged } from './sources.js';
import { crowd } from './crowd.js';
import { passedOver } from './rules.js';

// Files that moved are looked for by Kiyoku itself, the quickest way first:
// by their number on the disk, then in the Mac's index, then on the drives
// that are plugged in. Only what none of that finds is asked about.
const MINUTE = 60000, PATIENCE = 10000;
// These are in the Library folder, but hold people's own files.
const CLOUD = ['Library/Mobile Documents', 'Library/CloudStorage'];

export function createFollower({ store, sources, missing, host = {}, broadcast = () => {}, waits = [2 * MINUTE, 10 * MINUTE, 30 * MINUTE], everyMs = MINUTE }) {
  const { fs, access } = sources, home = host.paths?.home ?? fs.homeDirectory;
  const tried = new Set();    // image ids that had their turn
  const searched = new Map(); // drive -> the images it was looked through for
  let timers = [], running = null, waiting = false, closed = false, known = null;
  let answers = new Map();    // what macOS said about each place, for one pass

  // The Trash, caches and the like: a file in there has not been moved.
  function hidden(file) {
    const from = CLOUD.map((name) => file.indexOf(`/${name}/`) + name.length + 1).find((end, i) => end > CLOUD[i].length + 1);
    const parts = path.dirname(file).split(path.sep).filter(Boolean), start = from ? file.slice(0, from).split(path.sep).filter(Boolean).length : 0;
    return parts.some((_, i) => i >= start && passedOver(`/${parts.slice(0, i + 1).join('/')}`));
  }
  // An unanswered question from macOS holds nothing up: the next pass sees.
  function allowed(place) {
    const folder = path.dirname(place), key = access.placeOf(place, folder);
    if (!answers.has(key)) answers.set(key, access.soon(place, folder, PATIENCE).then((answer) => answer === 'ready', () => false));
    return answers.get(key);
  }
  const own = () => sources.assets.canonicalRoot ?? store.root;
  // The file at a place, if it is this image. With the number it had before,
  // its size and time settle that; anything else is compared by content.
  async function same(image, place, numbered) {
    if (hidden(place) || !await allowed(place)) return null;
    // macOS can name a place in two ways, and the library knows only one.
    const file = await fs.realpath(place).catch(() => null); if (!file || inside(own(), file)) return null;
    const info = await fs.stat(file).catch(() => null);
    if (!info?.isFile() || info.size !== image.sizeBytes) return null;
    const now = signature(info);
    if (!(numbered && unchanged(image.sourceSignature, now, false)) && await sources.hash(file).catch(() => null) !== image.hash) return null;
    return { imageId: image.id, file, signature: now, fileKey: `${info.dev}:${info.ino}` };
  }
  // The number of the disk an image was on. It changes each time a drive
  // connects, so it is read now, from the nearest folder that is still there.
  async function deviceOf(image) {
    for (let place = path.dirname(image.sourcePath); place !== path.dirname(place); place = path.dirname(place)) {
      const info = await fs.stat(place).catch(() => null); if (info) return info.dev;
    }
    return null;
  }
  async function byNumber(images) {
    if (!host.whereNow) return [];
    const refs = [], found = [];
    for (const image of images) { const ino = image.sourceSignature?.split(':')[1], dev = ino && await deviceOf(image); if (dev) refs.push({ image, dev, ino }); }
    const places = refs.length ? await host.whereNow(refs.map(({ dev, ino }) => ({ dev, ino }))).catch(() => []) : [];
    await crowd(refs.map(({ image }, i) => ({ image, place: places[i] })), async ({ image, place }) => { const match = place && !closed && await same(image, place, true); if (match) found.push(match); }, 4);
    return found;
  }
  async function byIndex(images) {
    if (!host.index) return [];
    const files = await host.index.sized([...new Set(images.map((image) => image.sizeBytes))]).catch(() => []), sizes = new Map(), found = [];
    // Each image its own file, and none that another image has.
    const used = new Set(store.images.filter((image) => !image.missing).map((image) => image.sourcePath));
    for (const file of files) {
      if (!IMAGE_EXTENSIONS.has(path.extname(file).toLowerCase()) || hidden(file)) continue;
      const info = await fs.stat(file).catch(() => null);
      if (info?.isFile()) sizes.set(info.size, [...(sizes.get(info.size) ?? []), file]);
    }
    for (const image of images) for (const file of (sizes.get(image.sizeBytes) ?? []).toSorted(prefer(image))) {
      if (closed) return found;
      if (used.has(file)) continue;
      const match = await same(image, file, false); if (match) { used.add(file); found.push(match); break; }
    }
    return found;
  }

  // The folders to watch for these files: the smallest that hold them, but
  // never a whole drive, the home folder or all of Documents for a few files.
  const usual = ['Desktop', 'Downloads', 'Pictures'].map((name) => path.join(home, name));
  const wide = (place) => ['/', path.dirname(home), fs.volumes, home, path.join(home, 'Documents')].includes(place) || path.dirname(place) === fs.volumes;
  function folders(files) {
    let common = path.dirname(files[0]);
    while (!files.every((file) => inside(common, file))) common = path.dirname(common);
    if (!wide(common)) return [common];
    const parts = Map.groupBy(files, (file) => { const [first, ...rest] = path.relative(common, file).split(path.sep); return rest.length ? first : ''; });
    return [...parts].flatMap(([first, group]) => (first ? folders(group) : [common]));
  }
  // One name for where they went, when there is one.
  function placeOf(files, places) {
    const drives = new Set(files.map((file) => sources.driveOf(file)));
    if (drives.size === 1 && !drives.has(null)) return path.basename([...drives][0]);
    return places.length === 1 ? path.basename(places[0]) : null;
  }
  // Whether a folder holds images beside the ones a source knows. Then it is
  // not that folder in a new place, but one that its files were put in.
  async function holdsMore(source, place) {
    const known = new Set([...store.images.filter((image) => image.sourceId === source.id).map((image) => image.sourcePath), ...sources.copies.of(source.id), ...(source.excludedPaths ?? [])].map((file) => path.relative(source.path, file).normalize('NFC')));
    const left = [place]; let more = false;
    await crowd(left, async (folder) => {
      for (const entry of await fs.readdir(folder, { withFileTypes: true }).catch(() => [])) {
        const file = path.join(folder, entry.name);
        if (entry.isDirectory()) { if (!passedOver(file)) left.push(file); }
        else if (entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()) && !known.has(path.relative(place, file).normalize('NFC'))) more = true;
      }
      if (more || closed) left.length = 0;
    });
    return more;
  }
  // A folder that moved as a whole stays the folder it was.
  async function wholeFolders(matches) {
    const seen = new Map(); // source -> places it turned out not to be
    for (const { imageId, file } of matches) {
      const image = store.images.find((entry) => entry.id === imageId), source = image?.missing && sources.get(image.sourceId);
      if (!source || source.status !== 'gone') continue;
      const rest = path.relative(source.path, image.sourcePath);
      if (!file.endsWith(`${path.sep}${rest}`)) continue;
      const place = file.slice(0, -rest.length - 1);
      const places = seen.get(source.id) ?? new Set(); seen.set(source.id, places);
      if (places.has(place) || places.size >= 5) continue;
      places.add(place);
      if (wide(place) || usual.includes(place) || store.cache.sources.some((entry) => entry.path === place && entry.status !== 'removed') || !await sources.sameFolder(source, place) || await holdsMore(source, place)) continue;
      const before = missing.astray().filter((entry) => entry.sourceId === source.id);
      sources.unsaid.add(source.id);
      try { await sources.relocate(source.id, place, { name: path.basename(place) }); await sources.scan(source.id); } finally { sources.unsaid.delete(source.id); }
      const count = before.filter((entry) => !store.images.find((now) => now.id === entry.id)?.missing).length;
      if (count) broadcast('missing:moved', { count, place: placeOf([file], [place]) });
    }
  }
  async function take(matches) {
    if (!matches.length || closed) return;
    await wholeFolders(matches);
    const lost = new Set(missing.astray().map((image) => image.id)), left = matches.filter((match) => lost.has(match.imageId));
    if (!left.length || closed) return;
    const files = left.map((match) => match.file), places = folders(files).toSorted((a, b) => b.length - a.length);
    const { reconnected } = await missing.take(left.map((match) => { const directory = places.find((place) => inside(place, match.file)); return { ...match, directory, ask: !wide(directory) }; }));
    if (reconnected) broadcast('missing:moved', { count: reconnected, place: placeOf(files, places) });
  }
  async function byDrives() {
    for (const drive of await fs.drives?.() ?? []) {
      const images = missing.astray(), before = searched.get(drive.path);
      if (closed || drive.network || path.dirname(drive.path) !== fs.volumes || images.every((image) => before?.has(image.id))) continue;
      const found = await missing.lookIn(drive.path, 2 * MINUTE).catch(() => []);
      if (!found) continue; // someone is looking by hand
      searched.set(drive.path, new Set(images.map((image) => image.id)));
      await take(found);
    }
  }

  function pass() {
    if (running) return running;
    const looked = missing.astray().map((image) => image.id);
    answers = new Map();
    running = (async () => {
      for (const way of [byNumber, byIndex]) { const images = missing.astray(); if (images.length && !closed) await take(await way(images)); }
      if (missing.astray().length && !closed) await byDrives();
    })().catch(() => {}).finally(() => {
      running = null; for (const id of looked) tried.add(id);
      if (closed) return;
      // The page waits for this before it asks where the files went.
      if (waiting) { waiting = false; broadcast('library:changed'); }
      nudge();
    });
    return running;
  }
  // Called after every change. Only images that had no turn yet start a look;
  // the index can take a while to learn of a file, so there are a few more.
  function nudge() {
    if (closed || running) return;
    const lost = missing.astray(), ids = new Set(lost.map((image) => image.id));
    for (const id of tried) if (!ids.has(id)) tried.delete(id);
    if (lost.every((image) => tried.has(image.id))) return;
    waiting = true; pass();
    for (const timer of timers) clearTimeout(timer);
    timers = waits.map((ms) => { const timer = setTimeout(pass, ms); timer.unref?.(); return timer; });
  }
  // A drive that has just connected may hold what was missing before.
  async function tick() {
    if (closed || !missing.astray().length) { known = null; return; }
    const now = new Set((await fs.drives?.() ?? []).map((drive) => drive.path)), fresh = known && [...now].some((place) => !known.has(place));
    for (const place of searched.keys()) if (!now.has(place)) searched.delete(place);
    known = now; if (fresh) await pass();
  }
  const interval = setInterval(() => { tick().catch(() => {}); }, everyMs); interval.unref?.();
  return {
    nudge, pass, tick,
    looking: () => missing.astray().some((image) => !tried.has(image.id)),
    async close() { closed = true; clearInterval(interval); for (const timer of timers) clearTimeout(timer); await running; },
  };
}
