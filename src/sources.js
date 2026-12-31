import { crowd } from './crowd.js';
import path from 'node:path';
import { createFilesystemAdapter } from './host/filesystem.js';
import { createHash, randomUUID } from 'node:crypto';
import { IMAGE_EXTENSIONS, inside } from './assets.js';
import { ValidationError } from './errors.js';
import { createAccess } from './access.js';
import { passedOver, isProject } from './rules.js';

export const signature = (info) => `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}`;
// A drive gets a new number each time it connects, so that part of a signature
// is not compared. `loose` leaves the file's own number out as well: some
// shared folders hand out new ones after reconnecting.
export const unchanged = (before, after, loose) => {
  const [, ino, ...rest] = before?.split(':') ?? [], [, now, ...current] = after.split(':');
  return rest.join() === current.join() && (loose || ino === now);
};
const GONE = ['ENOENT', 'ENOTDIR'];
// Of several files with an image's content: the same name, then the shortest path.
export const prefer = (image) => (a, b) => {
  const named = (file) => Number(path.basename(file) !== path.basename(image.sourcePath));
  return named(a) - named(b) || a.length - b.length || a.localeCompare(b);
};
// What an image no longer carries once its file is found. `missingKept` is one
// whose reconnection was undone: Kiyoku leaves it alone from then on.
export const FOUND = { missing: undefined, missingSince: undefined, missingAsked: undefined, missingKept: undefined };
export class Sources {
  constructor(store, assets, { broadcast = () => {}, intervalMs = 60000, recheckMs = 5000, networkMs = 15 * 60000 } = {}) {
    this.store = store; this.assets = assets; this.broadcast = broadcast; this.intervalMs = intervalMs; this.recheckMs = recheckMs; this.networkMs = networkMs;
    this.fs = assets.host.filesystem ?? createFilesystemAdapter();
    this.access = assets.access ?? createAccess();
    this.running = new Map(); this.watchers = new Map(); this.timers = new Map(); this.stops = new Map(); this.counting = new Map(); this.copies = assets.copies; this.unsaid = new Set(); this.closed = false;
  }
  async ready() {
    if (this.copies.tidy()) this.broadcast('library:changed');
    // Folders read before go first: they are the least likely to raise a
    // question, and one unanswered question holds up the folders behind it.
    const live = this.store.cache.sources.filter((source) => !source.paused && source.status !== 'removed');
    for (const source of live.sort((a, b) => Number(Boolean(b.lastScanAt)) - Number(Boolean(a.lastScanAt)))) this.scan(source.id).catch(() => {});
    this.interval = setInterval(() => { this.tick().catch(() => {}); }, this.intervalMs);
    this.interval.unref?.();
  }
  // The regular look. A folder on another computer is looked at as soon as it
  // connects, and then less often: over Wi-Fi every look is slow.
  async tick() {
    const drives = await this.drives();
    for (const source of this.store.cache.sources) {
      if (source.paused || source.status === 'removed') continue;
      const recent = source.network && source.status === 'ready' && Date.now() - Date.parse(source.lastScanAt) < this.networkMs;
      if (!recent || this.away(source.path, drives)) this.scan(source.id).catch(() => {});
    }
  }
  // --- drives ---
  // The connected drives, asked for only when a place that matters is on one.
  async drives(place) {
    const places = place ? [place] : this.store.cache.sources.filter((source) => source.status !== 'removed').map((source) => source.path);
    return places.some((entry) => this.driveOf(entry)) ? await this.fs.drives?.() ?? null : null;
  }
  driveOf(place) {
    const { volumes } = this.fs;
    if (!volumes || place === volumes || !inside(volumes, place)) return null;
    return path.join(volumes, path.relative(volumes, place).split(path.sep)[0]);
  }
  // Whether a place is on a drive that is not connected. macOS can leave an
  // empty folder where a drive was, so an empty folder proves nothing.
  away(place, drives) {
    const drive = this.driveOf(place);
    return Boolean(drives && drive && !drives.some((entry) => entry.path === drive));
  }
  onNetwork(place, drives) { return drives?.find((entry) => entry.path === this.driveOf(place))?.network ?? false; }
  // Whether a folder holds what a source that is away held: a few of its known
  // images must be there. Sizes come first, so no other drive is opened, or
  // asked about, unless it already looks right.
  async sameFolder(source, directory) {
    const known = this.store.images.filter((image) => image.sourceId === source.id && image.hash && inside(source.path, image.sourcePath));
    const some = known.some((image) => !image.missing) ? known.filter((image) => !image.missing) : known;
    const sample = some.filter((_, i) => i % Math.ceil(some.length / 5) === 0);
    const hits = [];
    for (const image of sample) {
      const file = path.join(directory, path.relative(source.path, image.sourcePath));
      try { if ((await this.fs.stat(file)).size === image.sizeBytes) hits.push([file, image.hash]); } catch { /* not there */ }
    }
    if (!hits.length || hits.length < sample.length * 0.6 || await this.access.ask(directory) !== 'ready') return false;
    for (const [file, hash] of hits.slice(0, 2)) if (await this.hash(file).catch(() => null) !== hash) return false;
    return true;
  }
  // A drive can come back under another name, such as Archive-1.
  async follow(source, drives) {
    const rest = path.relative(this.driveOf(source.path), source.path);
    for (const drive of drives) {
      if (path.dirname(drive.path) !== this.fs.volumes) continue;
      const directory = path.join(drive.path, rest);
      if (this.store.cache.sources.some((entry) => entry.path === directory && entry.status !== 'removed')) continue;
      if (await this.sameFolder(source, directory)) { await this.relocate(source.id, directory); return true; }
    }
    return false;
  }
  relocate(id, directory, values = {}) {
    this.watchers.get(id)?.close(); this.watchers.delete(id);
    return this.assets.exclusive(async () => this.store.transaction(() => {
      const source = this.get(id), from = source.path;
      const moved = (file) => (inside(from, file) ? path.join(directory, path.relative(from, file)) : file);
      for (const image of this.store.images) if (image.sourceId === id) image.sourcePath = moved(image.sourcePath);
      this.copies.move(id, moved);
      Object.assign(source, { path: directory, excludedPaths: (source.excludedPaths ?? []).map(moved), ...values });
      this.store._save('sources'); this.store._save('images');
    }));
  }
  get(id) { return this.store.cache.sources.find((source) => source.id === id); }
  update(id, values) {
    this.store.transaction(() => { const source = this.get(id); if (source) { Object.assign(source, values); this.store._save('sources'); } });
    this.broadcast('sources:changed');
  }
  // The real place a person named, if it can be a folder in the library.
  async folderAt(value) {
    if (typeof value !== 'string' || !value.trim()) throw new ValidationError('Enter a local folder path.');
    const expanded = value.trim().startsWith('~') ? path.join(this.fs.homeDirectory, value.trim().slice(1)) : value.trim();
    if (!path.isAbsolute(expanded)) throw new ValidationError('Enter the full folder path.');
    const directory = await this.fs.realpath(expanded);
    if (inside(this.assets.canonicalRoot ?? this.store.root, directory)) throw new ValidationError('Select a folder outside the Kiyoku library directory.');
    if (!(await this.fs.stat(directory)).isDirectory()) throw new ValidationError('Select a folder.');
    if (/\.(app|photoslibrary)$/i.test(directory)) throw new ValidationError('Apps and Photos libraries are not supported as folders.');
    return directory;
  }
  async add(value, { excludedPaths = [] } = {}) {
    const directory = await this.folderAt(value);
    // Added again, it is looked at again: watched if it was not, and whole if
    // only its missing images were wanted before.
    const same = this.store.cache.sources.find((source) => source.path === directory && source.status !== 'removed');
    if (same) {
      if (same.only) this.update(same.id, { only: undefined });
      if (same.paused) await this.pause(same.id, false);
      else this.retry(same.id).catch(() => {});
      return same;
    }
    // The same folder under a new name or on a renamed drive carries on as it was.
    const drives = await this.drives();
    for (const known of this.store.cache.sources.filter((source) => source.status !== 'removed' && (['offline', 'gone'].includes(source.status) || this.away(source.path, drives)))) {
      if (!await this.sameFolder(known, directory)) continue;
      await this.relocate(known.id, directory, { name: path.basename(directory), paused: false, only: undefined });
      this.scan(known.id).catch(() => {});
      return this.get(known.id);
    }
    const source = { id: randomUUID(), path: directory, name: path.basename(directory), paused: false, status: 'ready', excludedPaths, errors: [], createdAt: new Date().toISOString() };
    this.store.transaction(() => { this.store.cache.sources.push(source); this.store._save('sources'); });
    this.scan(source.id).catch(() => {});
    return source;
  }
  // Adds a folder for someone waiting to hear about it. A quick look is waited
  // for, so the answer can say what is in it.
  async addNow(value, ms = 1500) {
    const before = new Map(this.store.cache.sources.filter((source) => source.status !== 'removed').map((source) => [source.id, source.path]));
    const { id } = await this.add(value);
    const looked = await Promise.race([this.running.get(id)?.then(() => true, () => false) ?? true, new Promise((resolve) => setTimeout(resolve, ms, false))]);
    const source = this.get(id);
    return { source, already: before.get(id) === source.path, looked: looked && source.status === 'ready' };
  }
  // Chosen images stay where they are. One in a folder that is watched belongs
  // to it; for the others their folder joins, for its chosen images only.
  async addFiles(files, { told = () => {} } = {}) {
    const result = { added: 0, already: 0, errors: [] };
    for (const [i, value] of files.entries()) {
      try {
        if (!IMAGE_EXTENSIONS.has(path.extname(value).toLowerCase())) throw new ValidationError('It is not an image Kiyoku can read.');
        const answer = await this.access.soon(path.dirname(value));
        if (answer !== 'ready' && answer !== 'missing') throw new ValidationError(answer === 'refused' ? 'macOS is not letting Kiyoku read it. Allow it in System Settings.' : 'macOS is asking whether Kiyoku can read it. Answer, then add it again.');
        const directory = await this.folderAt(path.dirname(value)), file = path.join(directory, path.basename(value));
        const live = this.store.cache.sources.filter((source) => source.status !== 'removed');
        if (this.store.images.some((image) => image.sourcePath === file && !image.missing && live.some((source) => source.id === image.sourceId))) { result.already++; continue; }
        const info = await this.fs.stat(file), known = await this.adoptable({ file, signature: signature(info), fileKey: `${info.dev}:${info.ino}`, size: info.size });
        const [home] = live.filter((source) => (source.only ? source.path === directory : inside(source.path, file))).sort((a, b) => b.path.length - a.path.length);
        const source = home ?? { id: randomUUID(), path: directory, name: path.basename(directory), paused: false, status: 'ready', excludedPaths: [], errors: [], createdAt: new Date().toISOString(), only: 'known' };
        if (home) this.welcome(home.id, file);
        else this.store.transaction(() => { this.store.cache.sources.push(source); this.store._save('sources'); });
        // A folder that joined for nothing leaves again.
        const leave = () => { if (!home) this.store.transaction(() => { this.copies.prune(source.id, () => false); this.store.cache.sources = this.store.cache.sources.filter((entry) => entry.id !== source.id); this.store._save('sources'); }); };
        let done;
        try { done = await this.assets.ingest(file, { source, existingId: known?.id }); } catch (error) { leave(); throw error; }
        if (done.duplicate) { leave(); result.already++; continue; }
        result.added++;
      } catch (error) { result.errors.push({ name: path.basename(value), error: GONE.includes(error.code) ? 'It is no longer there.' : error.message }); }
      finally { told(i + 1); }
    }
    this.broadcast('library:changed'); this.broadcast('sources:changed');
    return result;
  }
  watchSource(source) {
    // One that joined for known images only gets the regular look: it can be as
    // wide as the home folder, where something is always being saved.
    if (this.watchers.has(source.id) || this.closed || source.only) return;
    try {
      const watcher = this.fs.watch(source.path, { recursive: true }, (event, name) => {
        // Kiyoku saving something in a folder around its library is not news.
        if (name && inside(this.assets.canonicalRoot ?? this.store.root, path.join(source.path, String(name)))) return;
        this.soon(source.id, 500);
      });
      watcher.on('error', () => { watcher.close(); this.watchers.delete(source.id); });
      watcher.unref?.(); this.watchers.set(source.id, watcher);
    } catch { /* periodic reconciliation remains authoritative */ }
  }
  soon(id, ms) {
    clearTimeout(this.timers.get(id));
    this.timers.set(id, setTimeout(() => this.scan(id).catch(() => {}), ms));
  }
  // A folder added only for its missing images can bring in the rest.
  async includeAll(id) {
    if (!this.get(id) || this.get(id).status === 'removed') throw new ValidationError('Unknown source.');
    this.update(id, { only: undefined });
    await this.running.get(id);
    this.scan(id).catch(() => {});
  }
  async pause(id, paused) {
    if (!this.get(id) || this.get(id).status === 'removed') throw new ValidationError('Unknown or disconnected source.');
    this.update(id, { paused, requiresActivation: false, status: paused ? 'paused' : 'ready' });
    if (paused) { this.watchers.get(id)?.close(); this.watchers.delete(id); this.stops.get(id)?.(); }
    else this.scan(id).catch(() => {});
  }
  // Takes a folder out of the library, and its images with it.
  async remove(id) {
    await this.pause(id, true);
    await this.running.get(id);
    await this.assets.removeWhere((image) => image.sourceId === id, { alongside: () => {
      this.copies.release(id, prefer);
      this.get(id).status = 'removed'; this.store._save('sources');
    } });
  }
  // A new file may take the name of one that was removed and has since gone.
  welcome(id, file) {
    const source = this.get(id);
    if (source?.excludedPaths?.includes(file)) this.update(id, { excludedPaths: source.excludedPaths.filter((entry) => entry !== file) });
  }
  // Starts over: no folders, images or collections.
  async clear() {
    for (const source of this.store.cache.sources.filter((entry) => entry.status !== 'removed')) await this.pause(source.id, true);
    await Promise.allSettled(this.running.values());
    await this.assets.removeWhere(() => true, { alongside: () => {
      for (const source of this.store.cache.sources) source.status = 'removed';
      this.store.cache.collections = [];
      this.copies.clear();
      this.store._save('sources'); this.store._save('collections');
    } });
  }
  // Asks for a folder and says so if the answer takes a moment. Pausing or
  // removing the folder ends the wait, not the question: others may need it.
  async allowed(source, directory) {
    const slow = setTimeout(() => this.update(source.id, { status: 'waiting' }), 400);
    const stopped = new Promise((resolve) => this.stops.set(source.id, () => resolve('stopped')));
    try { return await Promise.race([this.access.ask(directory, source.path), stopped]); }
    finally { clearTimeout(slow); this.stops.delete(source.id); }
  }
  // Asks macOS again about a folder it refused.
  retry(id) {
    const source = this.get(id);
    if (!source || source.status === 'removed') throw new ValidationError('Unknown source.');
    if (source.status === 'refused') this.access.forget(source.path);
    return this.scan(id);
  }
  scan(id) {
    if (this.running.has(id)) return this.running.get(id);
    const operation = this.scanOnce(id).finally(() => {
      this.running.delete(id);
      const already = this.counting.get(id);
      if (this.counting.delete(id)) this.broadcast('sources:adding', { id, finished: true, already });
    });
    this.running.set(id, operation); return operation;
  }
  // The folder itself cannot be read. Its images are missing only if the place
  // it was in can be, and the folder is not there.
  lost(id, status, message) {
    this.watchers.get(id)?.close(); this.watchers.delete(id);
    const images = this.store.images.filter((image) => image.sourceId === id);
    const settled = images.every((image) => image.availability === 'unavailable' && (status !== 'gone' || image.missing));
    if (this.get(id).status === status && settled) return;
    this.store.transaction(() => {
      Object.assign(this.get(id), { status, errors: [{ error: message }], lastScanAt: new Date().toISOString() });
      if (status === 'gone') this.miss(id, images);
      else for (const image of images) image.availability = 'unavailable';
      this.join(id, status !== 'gone');
      this.store._save('sources'); this.store._save('images');
    });
    this.broadcast('library:changed'); this.broadcast('sources:changed');
  }
  // A file is missing once two looks in a row do not find it: some apps save a
  // file by taking it away and putting it back.
  miss(id, images) {
    let first = false;
    for (const image of images) {
      image.availability = 'unavailable';
      if (image.missingSince) image.missing = true;
      else { image.missingSince = new Date().toISOString(); first = true; }
    }
    if (first && !this.closed) this.soon(id, this.recheckMs);
  }
  // Copied elsewhere first, and the original deleted later: the copy becomes
  // the image's file, and one entry keeps what both had. A copy also stands in
  // while a drive is `away`.
  join(id, away = false) {
    this.copies.standIn(this.store.images.filter((image) => image.sourceId === id && (image.missing || (away && image.availability === 'unavailable'))), prefer);
    for (const image of this.store.images.filter((entry) => entry.sourceId === id && entry.missing)) {
      const copies = this.store.images.filter((entry) => entry.hash === image.hash && entry.availability === 'available' && entry.ownership === 'referenced');
      const [file] = copies.map((entry) => entry.sourcePath).sort(prefer(image));
      if (file) this.store.mergeImages(image.id, copies.find((entry) => entry.sourcePath === file).id);
    }
  }
  async scanOnce(id) {
    let source = this.get(id);
    if (!source || source.paused || this.closed || source.status === 'removed') return;
    const AWAY = 'The drive is not connected.';
    let drives = await this.drives(source.path);
    if (this.away(source.path, drives) && !await this.follow(source, drives)) { if (!this.get(id)?.paused) this.lost(id, 'offline', AWAY); return; }
    source = this.get(id);
    if (source.paused || this.closed) return;
    this.update(id, { status: 'scanning', errors: [], network: this.onNetwork(source.path, drives) });
    const files = []; const errors = []; const inaccessible = [];
    this.assets.folders.clear();
    // A folder that joined for its missing images only is read where they are.
    const holds = source.only === 'known' ? [...this.store.images.filter((image) => image.sourceId === id).map((image) => image.sourcePath), ...this.copies.of(id)] : null;
    // Every folder that holds an image of this source already. The rules for
    // what is left out never take one of those away.
    const homes = new Set();
    for (const image of this.store.images) if (image.sourceId === id) for (let place = path.dirname(image.sourcePath); place.length >= source.path.length && !homes.has(place); place = path.dirname(place)) homes.add(place);
    let stopped = false;
    const visit = async (directory) => {
      let entries;
      const answer = await this.allowed(source, directory);
      if (answer === 'stopped') { stopped = true; return; }
      // Watching opens the folder on the main thread, so only after the answer.
      if (directory === source.path && answer === 'ready') this.watchSource(source);
      if (this.get(id)?.status === 'waiting') this.update(id, { status: 'scanning' });
      try {
        if (answer === 'refused') throw Object.assign(new Error('macOS is not letting Kiyoku read this folder.'), { code: 'EPERM' });
        entries = await this.fs.readdir(directory, { withFileTypes: true });
      } catch (error) { if (directory === source.path) throw error; inaccessible.push(directory); errors.push({ path: directory, error: error.message }); return; }
      if (directory !== source.path && !homes.has(directory) && isProject(entries.map((entry) => entry.name))) return;
      const folders = [], images = [];
      for (const entry of entries) {
        const file = path.join(directory, entry.name);
        if (inside(this.assets.canonicalRoot ?? this.store.root, file)) continue;
        if (entry.isSymbolicLink()) continue;
        if (entry.isDirectory()) { if ((homes.has(file) || !passedOver(file)) && (!holds || holds.some((place) => inside(file, place)))) folders.push(file); }
        else if (entry.isFile() && IMAGE_EXTENSIONS.has(path.extname(entry.name).toLowerCase()) && !source.excludedPaths?.includes(file)) images.push(file);
      }
      const found = new Map();
      await crowd([...images], async (file) => {
        if (source.network) await this.assets.lane.quiet(); // opening an image goes first
        if (this.closed || this.get(id)?.paused) return;
        try { const info = await this.fs.stat(file); found.set(file, { file, signature: signature(info), fileKey: `${info.dev}:${info.ino}`, size: info.size }); }
        catch (error) { inaccessible.push(file); errors.push({ path: file, error: error.message }); }
      });
      for (const file of images) if (found.has(file)) files.push(found.get(file));
      for (const folder of folders) { if (this.closed || this.get(id)?.paused || stopped) return; await visit(folder); }
    };
    try { await visit(source.path); }
    catch (error) {
      const refused = ['EPERM', 'EACCES'].includes(error.code);
      if (refused) this.access.forget(source.path);
      drives = await this.drives(source.path);
      const gone = GONE.includes(error.code) && !this.away(source.path, drives) && (drives || !this.driveOf(source.path));
      return this.lost(id, refused ? 'refused' : gone ? 'gone' : 'offline', error.message);
    }
    // An unfinished look says nothing about what is missing. The next one will.
    if (stopped || this.closed || this.get(id)?.paused) return;
    // Nor does a look that lost its drive on the way.
    if (this.away(source.path, await this.drives(source.path))) return this.lost(id, 'offline', AWAY);
    const paths = new Set(files.map((entry) => entry.file));
    const wereMissing = new Set(this.store.images.filter((image) => image.missing).map((image) => image.id));
    const familiar = new Map(); // seen before and not changed, so not read again
    // How many are new, so the page can count them in.
    const mine = this.store.images.filter((image) => image.sourceId === id);
    const known = new Set(mine.flatMap((image) => [image.sourcePath, image.fileKey]));
    const fresh = new Set(source.only === 'known' ? [] : files.filter((entry) => !known.has(entry.file) && !known.has(entry.fileKey) && !this.assets.listedElsewhere(id, entry.file) && !this.copies.imageAt(entry.file, entry.signature)).map((entry) => entry.file));
    const count = { done: 0, total: fresh.size };
    if (fresh.size) { this.counting.set(id, 0); this.broadcast('sources:adding', { id, ...count }); }
    let others = 0; // images a folder has beside the ones it joined for
    for (const entry of files) {
      if (this.closed || this.get(id)?.paused) return;
      if (this.get(id)?.excludedPaths?.includes(entry.file)) continue;
      let image = this.store.images.find((image) => image.sourceId === id && image.sourcePath === entry.file);
      if (!image) {
        // Folders can hold one another. Whichever listed a file first keeps it.
        if (this.assets.listedElsewhere(id, entry.file)) continue;
        // A copy of an image the library has. It steps in if that one is out of
        // reach, but not while its file may only be being saved.
        const same = this.copies.imageAt(entry.file, entry.signature);
        if (same) {
          if (same.availability !== 'available' && (same.missing || !same.missingSince)) this.store.transaction(() => this.copies.takeOver(same, entry.file, { sourceId: id, signature: entry.signature }));
          continue;
        }
        const moved = this.store.images.filter((image) => image.sourceId === id && !paths.has(image.sourcePath) && image.fileKey === entry.fileKey);
        if (moved.length === 1) image = moved[0];
        else if (!moved.length) image = await this.adoptable(entry);
      }
      if (!image && this.get(id)?.only === 'known') { others++; continue; }
      const available = image?.availability === 'available';
      if (image?.thumbnail && image.sourcePath === entry.file && (available || image.stages?.indexed?.status !== 'error') && unchanged(image.sourceSignature, entry.signature, !available)) {
        if (!available || image.sourceSignature !== entry.signature) familiar.set(image.id, entry);
        continue;
      }
      try {
        const { duplicate } = await this.assets.ingest(entry.file, { source: this.get(id), existingId: image?.id });
        if (duplicate && this.counting.has(id)) this.counting.set(id, this.counting.get(id) + 1);
      }
      catch (error) {
        if (this.away(source.path, await this.drives(source.path))) return this.lost(id, 'offline', AWAY);
        errors.push({ path: entry.file, error: error.message });
        if (image) this.store.transaction(() => {
          const current = this.store.images.find((value) => value.id === image.id);
          if (!current) return;
          if (current.sourceSignature !== entry.signature) { current.revision++; current.sourceSignature = entry.signature; }
          current.availability = 'unavailable'; current.stages.indexed = { status: 'error', error: error.message };
          if (this.store.descriptions[image.id]) { this.store.descriptions[image.id].stale = true; this.store._save('descriptions'); }
          this.store._save('images');
        });
      }
      if (fresh.has(entry.file)) { count.done++; this.broadcast('sources:adding', { id, ...count }); }
    }
    if (this.closed || this.get(id)?.paused) return;
    let back = 0;
    this.store.transaction(() => {
      const absent = [];
      for (const image of this.store.images.filter((image) => image.sourceId === id)) {
        const entry = familiar.get(image.id);
        if (entry?.file === image.sourcePath) Object.assign(image, { availability: 'available', sourceSignature: entry.signature, fileKey: entry.fileKey });
        if (paths.has(image.sourcePath)) { Object.assign(image, FOUND); if (wereMissing.has(image.id)) back++; }
        else if (inaccessible.some((place) => inside(place, image.sourcePath))) image.availability = 'unavailable';
        else absent.push(image);
      }
      this.copies.prune(id, (file) => paths.has(file) || inaccessible.some((place) => inside(place, file)));
      this.miss(id, absent); this.join(id);
      Object.assign(this.get(id), { status: 'ready', lastScanAt: new Date().toISOString(), discovered: files.length, others, errors: errors.slice(0, 100), errorCount: errors.length });
      this.store._save('images'); this.store._save('sources');
    });
    this.broadcast('library:changed'); this.broadcast('sources:changed');
    // Unless someone who knows more, such as where to, says it.
    if (back && !this.unsaid.has(id)) this.broadcast('missing:reconnected', { count: back });
  }
  // A file new to this location may be one the library already knows: moved
  // here from another source, or the original of an imported copy. Adopting
  // that record keeps its description, tags and collections. Only a record
  // whose own location is gone (or that is still a copy) can be adopted.
  async adoptable(entry) {
    const gone = async (image) => {
      if (image.ownership !== 'referenced') return true;
      // A place that cannot be reached is not a place whose files are gone.
      if (this.get(image.sourceId)?.status !== 'removed' && this.away(image.sourcePath, await this.drives(image.sourcePath))) return false;
      try { return !unchanged(image.sourceSignature, signature(await this.fs.stat(image.sourcePath)), false); } catch (error) { return GONE.includes(error.code); }
    };
    for (const image of this.store.images.filter((image) => image.ownership === 'referenced' && image.fileKey === entry.fileKey && image.sizeBytes === entry.size)) {
      if (await gone(image)) return image;
    }
    const sized = this.store.images.filter((image) => image.sizeBytes === entry.size);
    if (!sized.length) return null;
    let hash;
    try { hash = await this.hash(entry.file); } catch { return null; }
    for (const image of sized) if (image.hash === hash && await gone(image)) return image;
    return null;
  }
  async hash(file) {
    const handle = await this.fs.open(file, 'r');
    try {
      const digest = createHash('sha256');
      for await (const chunk of handle.createReadStream({ autoClose: false })) digest.update(chunk);
      return digest.digest('hex');
    } finally { await handle.close(); }
  }
  async close() {
    this.closed = true; clearInterval(this.interval); this.access.close(); for (const stop of this.stops.values()) stop();
    for (const watcher of this.watchers.values()) watcher.close();
    for (const timer of this.timers.values()) clearTimeout(timer);
    await Promise.allSettled(this.running.values());
  }
}
