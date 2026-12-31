import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { IMAGE_EXTENSIONS, inside } from './assets.js';
import { ValidationError } from './errors.js';
import { FOUND, prefer } from './sources.js';
import { crowd } from './crowd.js';
import { passedOver } from './rules.js';
import { MAX_COLOUR, MIN_SPREAD, colourDistance, hamming } from './duplicates.js';

const PLACE = ['sourceId', 'sourcePath', 'sourceSignature', 'fileKey', 'originalName', 'availability', 'missing', 'missingSince', 'missingAsked'];
const DETAILS = ['labels', 'added', 'descriptions', 'readings', 'ruledOut', 'notes'];
// Wider than for near-duplicates, since a person checks every pair.
const CLOSE = 10;
const DISCONNECTED = 'The drive disconnected. Nothing was changed.';
const STOPPED = Symbol('stopped');

// Finds the files of missing images in a folder someone points to, and
// reconnects them. Looking changes nothing, and reconnecting can be undone.
export function createMissing({ store, assets, sources, broadcast = () => {} }) {
  const { fs } = sources;
  let job = null; // the look that is running: { stopped, stop, done, aside }
  let report = null; // what the last look found
  let last = null; // how to undo the last reconnection
  let previews = null; // pictures of lookalikes, until the next look

  const lost = () => store.images.filter((image) => image.missing && image.ownership === 'referenced');
  // The ones Kiyoku may look for by itself.
  const astray = () => lost().filter((image) => !image.missingKept);
  const live = (source) => source.status !== 'removed';
  const connected = async (place) => !sources.away(place, await sources.drives(place));
  async function forget() { report = null; if (previews) await rm(previews, { recursive: true, force: true }); previews = null; }

  // One look at a time. Stopping one leaves everything as it was. One that
  // nobody asked for, `aside`, says nothing and makes way for one by hand.
  async function look(work, aside = false) {
    while (job?.aside && !aside) { job.stop(); await job?.done.catch(() => {}); }
    if (job) throw Object.assign(new Error('Kiyoku is already looking for files.'), { status: 409 });
    let stop; const stopped = new Promise((resolve, reject) => { stop = () => { current.stopped = true; reject(STOPPED); }; });
    stopped.catch(() => {});
    const current = { stopped: false, stop: () => stop(), said: 0, aside };
    current.check = () => { if (current.stopped) throw STOPPED; };
    current.orStop = (promise) => Promise.race([promise, stopped]);
    current.say = (progress) => { if (!aside && Date.now() - current.said > 200) { current.said = Date.now(); broadcast('missing:progress', progress); } };
    job = current;
    current.done = (async () => {
      try { return await work(current); }
      catch (error) { if (error === STOPPED) return { cancelled: true }; throw error; }
      finally { job = null; }
    })();
    return current.done;
  }

  // Likely places come first: files with a missing image's name, then folders
  // called what the old ones were ("Screenshots"), then what those were in
  // ("Desktop"), then the rest. Files with other names wait until last.
  function byLikelihood(wanted) {
    const names = new Set(), folders = new Set(), around = new Set();
    for (const { sourcePath } of wanted) {
      const [name, folder, ...rest] = path.relative(fs.homeDirectory, sourcePath).normalize('NFC').toLowerCase().split('/').reverse();
      names.add(name); if (folder) folders.add(folder); for (const part of rest) around.add(part);
    }
    const piles = [[], [], [], [], []];
    return {
      get length() { return piles.reduce((sum, pile) => sum + pile.length, 0); },
      get folders() { return piles.some((pile) => pile.some((entry) => entry.folder)); },
      pop() { return piles.find((pile) => pile.length)?.pop(); },
      clear() { for (const pile of piles) pile.length = 0; },
      push(entry, near = false) {
        const name = path.basename(entry.file ?? entry.folder).normalize('NFC').toLowerCase();
        const rank = entry.file ? (names.has(name) ? 0 : 4) : near || folders.has(name) ? 1 : around.has(name) ? 2 : 3;
        piles[rank].push({ ...entry, near: rank === 1 });
      },
    };
  }
  // The images under a folder. Once every missing one is settled there is no
  // reason to open more folders, and the answer says it is not the whole list.
  async function filesIn(directory, run, wanted, known) {
    const files = [], own = assets.canonicalRoot ?? store.root, need = new Map(); let folders = 0, found = 0, partial = false;
    for (const image of wanted) { const key = stampOf(image); need.set(key, (need.get(key) ?? 0) + 1); }
    const left = byLikelihood(wanted); left.push({ folder: directory });
    // Out of time, it goes on with the files it has.
    const enough = () => { if ((run.late || found === wanted.length) && left.folders) { partial = true; left.clear(); } };
    await run.orStop(crowd(left, async ({ folder, file, near }) => {
      run.check();
      if (file) {
        const info = await fs.stat(file).catch(() => null);
        if (info) {
          const entry = seen(file, info), key = stamp(file, entry.size, entry.signature); files.push(entry);
          if (need.get(key) && !known.has(file)) { need.set(key, need.get(key) - 1); found++; }
        }
      } else {
        let entries;
        try { entries = await fs.readdir(folder, { withFileTypes: true }); }
        catch (error) { if (folder === directory) throw await connected(directory) ? error : new Error(DISCONNECTED); return; }
        folders++;
        for (const entry of entries) {
          const place = path.join(folder, entry.name);
          if (entry.isSymbolicLink() || inside(own, place)) continue;
          if (entry.isDirectory()) { if (!passedOver(place)) left.push({ folder: place }, near); }
          else if (entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) left.push({ file: place });
        }
      }
      enough();
      run.say({ looked: files.length, folders, found, wanted: wanted.length });
    }));
    return { files: files.sort((a, b) => (a.file < b.file ? -1 : 1)), partial };
  }
  // A copy that was never opened keeps its name, its exact size and the moment
  // it was last changed. All three together settle it without reading the file.
  const stamp = (file, size, signature) => `${path.basename(file).normalize('NFC')}|${size}|${Math.floor(Number(signature?.split(':').at(-1)) / 1000)}`;
  const stampOf = (image) => stamp(image.sourcePath, image.sizeBytes, image.sourceSignature);
  const seen = (file, info) => ({ file, size: info.size, signature: `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}`, fileKey: `${info.dev}:${info.ino}` });
  const listed = () => new Map(store.images.filter((image) => store.cache.sources.some((source) => source.id === image.sourceId && live(source))).map((image) => [image.sourcePath, image]));

  // The missing images whose files are in a folder.
  async function matchesIn(directory, run) {
    const known = listed(), wanted = lost(), { files, partial } = await filesIn(directory, run, wanted, known);
    const sizes = new Set(wanted.map((image) => image.sizeBytes)), byHash = new Map(), stamps = new Map();
    for (const image of wanted) { const key = stampOf(image); stamps.set(key, stamps.has(key) && stamps.get(key) !== image.hash ? null : image.hash); }
    const alike = files.filter(({ size }) => sizes.has(size)), hashes = new Map(), unsure = [];
    for (const entry of alike) {
      const own = known.get(entry.file), hash = own?.availability === 'available' ? own.hash : stamps.get(stamp(entry.file, entry.size, entry.signature));
      if (hash) hashes.set(entry, hash); else unsure.push(entry);
    }
    const total = unsure.length; let compared = 0;
    await run.orStop(crowd(unsure, async (entry) => {
      run.check(); if (run.late) return;
      hashes.set(entry, await sources.hash(entry.file).catch(() => null));
      run.say({ compared: ++compared, total });
    }, 4));
    for (const entry of alike) { const hash = hashes.get(entry); if (hash) byHash.set(hash, [...(byHash.get(hash) ?? []), entry]); }
    run.check();
    if (!await connected(directory)) throw new Error(DISCONNECTED);
    const matches = [], pools = new Map();
    for (const image of wanted.sort((a, b) => a.addedAt.localeCompare(b.addedAt))) {
      const all = byHash.get(image.hash); if (!all) continue;
      const pool = pools.get(image.hash) ?? [...all]; pools.set(image.hash, pool);
      // More missing copies than files: the last ones share a file, and so an entry.
      const order = prefer(image), [entry] = (pool.length ? pool : all).toSorted((a, b) => order(a.file, b.file));
      if (pool.length) pool.splice(pool.indexOf(entry), 1);
      matches.push({ imageId: image.id, ...entry });
    }
    const used = new Set(matches.map((match) => match.file));
    const others = files.filter((entry) => !used.has(entry.file) && !known.has(entry.file));
    return { matches: matches.map((match) => ({ ...match, directory })), others, partial, missing: wanted.length };
  }
  async function find(value) {
    const directory = await sources.folderAt(value);
    return look(async (run) => {
      await forget();
      if (await run.orStop(assets.access.ask(directory)) === 'refused') throw new ValidationError('macOS is not letting Kiyoku read this folder. Allow it in System Settings, then try again.');
      const { matches, others, partial, missing } = await matchesIn(directory, run);
      report = { directory, matches, others, pairs: [], homeId: null };
      return { path: directory, name: path.basename(directory), found: matches.length, missing, others: partial ? 0 : others.length };
    });
  }
  // The same without anyone asking, with what it found in the time it had.
  // Null when someone is looking by hand, who goes first.
  async function lookIn(directory, ms) {
    if (job) return null;
    const looking = look(async (run) => {
      if (await run.orStop(assets.access.soon(directory, directory, ms)) !== 'ready') return [];
      return (await matchesIn(directory, run)).matches;
    }, true);
    const mine = job, late = setTimeout(() => { mine.late = true; }, ms);
    try { const found = await looking; return Array.isArray(found) ? found : null; } finally { clearTimeout(late); }
  }

  // The folder in the library that a found file belongs to. Without one, the
  // folder it was found through joins, for these images only unless `all`.
  function homeOf({ file, directory, ask = false }, all = false) {
    const [home] = store.cache.sources.filter((source) => live(source) && inside(source.path, file)).sort((a, b) => b.path.length - a.path.length);
    if (home) { home.excludedPaths = (home.excludedPaths ?? []).filter((entry) => entry !== file); return { home }; }
    const made = { id: randomUUID(), path: directory, name: path.basename(directory), paused: false, status: 'ready', excludedPaths: [], errors: [], createdAt: new Date().toISOString(), ...(all ? {} : { only: 'known' }), ...(ask ? { ask: true } : {}) };
    store.cache.sources.push(made);
    return { home: made, made: made.id };
  }
  const current = () => { if (!report) throw new ValidationError('Look for the files first.'); return report; };

  // Gives images their files again. Answers how to undo that, and which
  // folders joined for it.
  async function apply(matches, all = false, merge = true) {
    const still = [], homes = []; let count = 0;
    for (const directory of new Set(matches.map((match) => match.directory))) if (!await connected(directory)) throw new Error(DISCONNECTED);
    for (const match of matches) { const info = await fs.stat(match.file).catch(() => null); if (info && seen(match.file, info).signature === match.signature) still.push(match); }
    const undo = { places: new Map(), joined: new Map(), collections: [], homeId: null };
    const remember = (image) => { if (!undo.places.has(image.id)) undo.places.set(image.id, structuredClone(image)); };
    const joins = (image) => { remember(image); undo.joined.set(image.id, structuredClone(Object.fromEntries(DETAILS.map((key) => [key, store.cache[key][image.id]])))); };
    undo.collections = structuredClone(store.collections);
    store.transaction(() => {
      const files = listed();
      for (const match of still) {
        const { imageId, file, signature, fileKey } = match, image = store.images.find((entry) => entry.id === imageId);
        if (!image?.missing) continue;
        const other = files.get(file);
        if (other && other.id !== imageId) {
          if (!merge) continue;
          joins(image); joins(other);
          files.set(file, store.mergeImages(imageId, other.id));
        } else {
          remember(image);
          const { home, made } = homeOf(match, all); if (made) homes.push(made);
          Object.assign(image, FOUND, { sourceId: home.id, sourcePath: file, sourceSignature: signature, fileKey, originalName: path.basename(file), availability: 'available' });
          files.set(file, image);
        }
        count++;
      }
      store._save('images'); store._save('sources');
    });
    return { count, homes, undo };
  }

  async function reconnect({ all = false } = {}) {
    current(); if (job && !job.aside) throw Object.assign(new Error('Kiyoku is still looking.'), { status: 409 });
    let count = 0;
    await assets.exclusive(async () => {
      const done = await apply(current().matches, all); count = done.count;
      if (!await connected(report.directory)) throw new Error(DISCONNECTED);
      report.homeId ??= done.homes[0] ?? null;
      last = { ...done.undo, homeId: report.homeId };
      report.matches = [];
    });
    broadcast('library:changed'); broadcast('sources:changed');
    const home = report.homeId ?? (all ? store.cache.sources.find((source) => live(source) && source.path === report.directory)?.id : null);
    if (home && all) await sources.includeAll(home); else if (home) sources.scan(home).catch(() => {});
    return { reconnected: count, left: lost().length };
  }
  // What Kiyoku found by itself. There is nothing to undo: the files are there,
  // and two images never become one without someone asking.
  async function take(matches) {
    if (job) return { reconnected: 0 };
    const { count, homes } = await assets.exclusive(() => apply(matches, false, false));
    if (!count) return { reconnected: 0 };
    last = null; broadcast('library:changed'); broadcast('sources:changed');
    for (const id of homes) sources.scan(id).catch(() => {});
    return { reconnected: count };
  }

  async function undo() {
    if (!last) throw new ValidationError('There is nothing to undo.');
    const { places, joined, collections, homeId } = last; last = null;
    if (homeId) { await sources.pause(homeId, true); await sources.running.get(homeId); }
    await assets.exclusive(async () => store.transaction(() => {
      for (const [id, before] of places) {
        const image = store.images.find((entry) => entry.id === id);
        if (image && !joined.has(id)) for (const key of PLACE) image[key] = before[key];
      }
      store.cache.images = [...store.images.filter((image) => !joined.has(image.id)), ...[...joined.keys()].map((id) => places.get(id))];
      // Notes are someone's own words, so what was written, changed or deleted
      // since then stays that way.
      const lately = new Map([...joined.keys()].flatMap((id) => store.notesOf(id).map((note) => [note.id, { id, note }])));
      for (const details of joined.values()) details.notes = details.notes?.flatMap(({ id }) => { const now = lately.get(id); lately.delete(id); return now ? [now.note] : []; });
      for (const { id, note } of lately.values()) joined.get(id).notes = [...(joined.get(id).notes ?? []), note];
      for (const details of joined.values()) if (!details.notes?.length) details.notes = undefined;
      for (const [id, details] of joined) for (const key of DETAILS) { if (details[key] === undefined) delete store.cache[key][id]; else store.cache[key][id] = details[key]; }
      for (const collection of store.collections) {
        const before = collections.find((entry) => entry.id === collection.id)?.imageIds ?? [], now = collection.imageIds;
        collection.imageIds = [...before.filter((id) => joined.has(id) || now.includes(id)), ...now.filter((id) => !joined.has(id) && !before.includes(id))];
      }
      for (const image of store.images) if (places.has(image.id) && image.missing) image.missingKept = true;
      for (const key of ['images', 'collections', ...DETAILS]) store._save(key);
    }));
    if (homeId) await sources.remove(homeId);
    await forget();
    broadcast('library:changed'); broadcast('sources:changed');
  }

  // Files that look like a missing image without being the same file: ones that
  // were converted, or saved smaller. Every file has to be opened for this.
  function lookalikes() {
    current();
    return look(async (run) => {
      const known = listed(), images = lost().filter((image) => image.localAnalysis?.hash?.d && image.localAnalysis.hash.sd >= MIN_SPREAD);
      const files = images.length ? report.others.filter((entry) => !known.has(entry.file) && entry.size <= assets.maxBytes) : [];
      if (previews) await rm(previews, { recursive: true, force: true });
      previews = await mkdtemp(path.join(assets.stage, 'look-'));
      const close = []; let next = 0, looked = 0;
      const worker = async () => {
        while (next < files.length) {
          run.check();
          const n = next++, entry = files[n], preview = path.join(previews, `${n}.webp`);
          const made = await assets.host.images.derive(entry.file, preview).catch(() => null);
          run.say({ looked: ++looked, total: files.length });
          if (!made?.hash?.d || made.hash.sd < MIN_SPREAD) continue;
          const { width, height } = made.metadata;
          for (const image of images) {
            const { hash } = image.localAnalysis, bits = hamming(hash.d, made.hash.d), a = image.width / image.height, b = width / height;
            if (bits <= CLOSE && Math.max(a, b) / Math.min(a, b) <= 1.05 && (!hash.c || colourDistance(hash.c, made.hash.c) <= MAX_COLOUR)) close.push({ bits, pair: { imageId: image.id, file: entry.file, name: path.basename(entry.file), width, height, size: entry.size, preview } });
          }
        }
      };
      await Promise.all([worker(), worker()]);
      run.check();
      if (!await connected(report.directory)) throw new Error(DISCONNECTED);
      const taken = new Set(); report.pairs = [];
      for (const { pair } of close.sort((a, b) => a.bits - b.bits)) {
        if (taken.has(pair.imageId) || taken.has(pair.file)) continue;
        taken.add(pair.imageId).add(pair.file); report.pairs.push(pair);
      }
      return { pairs: report.pairs.map(({ preview, ...pair }) => pair) };
    });
  }
  const pairOf = (imageId) => { const pair = report?.pairs.find((entry) => entry.imageId === imageId); if (!pair) throw Object.assign(new Error('Unknown lookalike.'), { status: 404 }); return pair; };
  async function accept(imageId) {
    const { file } = pairOf(imageId); let home;
    // Its own file turned up while the pair was on screen.
    if (!store.images.find((image) => image.id === imageId)?.missing) { report.pairs = report.pairs.filter((pair) => pair.imageId !== imageId); return { left: lost().length }; }
    if (!await connected(file)) throw new Error(DISCONNECTED);
    store.transaction(() => { const joined = homeOf({ file, directory: report.directory }); home = joined.home; report.homeId ??= joined.made ?? null; store._save('sources'); });
    await assets.ingest(file, { source: home, existingId: imageId });
    report.pairs = report.pairs.filter((pair) => pair.imageId !== imageId);
    broadcast('sources:changed');
    return { left: lost().length };
  }

  const unasked = () => store.images.filter((image) => image.missing && !image.missingAsked);
  function asked() {
    const images = unasked(); if (!images.length) return;
    store.transaction(() => { for (const image of images) image.missingAsked = true; store._save('images'); });
  }
  return {
    find, lookIn, take, astray, reconnect, undo, lookalikes, accept, asked, unasked: () => unasked().length,
    preview: (imageId) => pairOf(imageId).preview,
    remove: () => assets.takeOut(store.images.filter((image) => image.missing).map((image) => image.id)),
    cancel() { if (!job?.aside) job?.stop(); },
    async close() { job?.stop(); await job?.done.catch(() => {}); await forget(); },
  };
}
