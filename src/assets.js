import path from 'node:path';
import { constants, createReadStream } from 'node:fs';
import { mkdir, open, stat, lstat, realpath, rename, unlink, readdir, mkdtemp, rm } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { createFilesystemAdapter } from './host/filesystem.js';
import { ValidationError } from './errors.js';
import { createAccess } from './access.js';
import { createLane } from './lane.js';
import { createCopies } from './copies.js';

// Only macOS can read iPhone photos.
export const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', ...(process.platform === 'darwin' ? ['.heic', '.heif'] : [])]);
const signature = (value) => `${value.dev}:${value.ino}:${value.size}:${value.mtimeMs}`;
export const inside = (root, file) => { const relative = path.relative(root, file); return relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative); };

export class AssetRepository {
  constructor(store, host, { broadcast = () => {}, maxBytes = 100 * 1024 * 1024 } = {}) {
    this.store = store; this.host = host; this.broadcast = broadcast; this.maxBytes = maxBytes;
    this.fs = host.filesystem ?? createFilesystemAdapter();
    this.access = host.access ?? createAccess();
    this.tail = Promise.resolve();
    this.thumbs = path.join(store.root, 'thumbs');
    this.stage = path.join(store.root, '.staging');
    this.lane = createLane();
    this.copies = createCopies(store);
    this.held = null; // the last images taken out, while that can be undone
    this.folders = new Map(); // where each folder really is, until the next look
  }
  exclusive(fn) {
    const operation = this.tail.then(fn);
    this.tail = operation.catch(() => {});
    return operation;
  }
  async ready() {
    this.canonicalRoot = await realpath(this.store.root);
    await mkdir(this.thumbs, { recursive: true });
    await mkdir(this.stage, { recursive: true });
    await this.cleanup();
    // Staging is never published and contains no external source files.
    for (const name of await readdir(this.stage)) await rm(path.join(this.stage, name), { recursive: true, force: true });
    // Reconcile uncommitted owned bytes left by a crash before manifest publish.
    const owned = new Set(this.store.images.filter((image) => image.ownership !== 'referenced').map((image) => image.filename));
    const thumbs = new Set(this.store.images.map((image) => image.thumbnail?.file ?? image.filename));
    for (const [dir, live] of [[this.store.imagesDir, owned], [this.thumbs, thumbs]]) {
      for (const name of await readdir(dir)) if (!live.has(name)) await unlink(path.join(dir, name)).catch(() => {});
    }
  }
  // Hashes and colours by pixel share arrived after most libraries were
  // indexed. Analysing an existing thumbnail is cheap, so this fills them in
  // without re-ingesting.
  async backfillHashes({ batch = 24 } = {}) {
    if (!this.host.images?.analyze) return { hashed: 0, failed: 0 };
    // `sd` and the colour grid `c` arrived after the first hashes, and
    // `families` after the first colours, so records without any are re-derived.
    const pending = this.store.images.filter((image) => image.thumbnail && (image.localAnalysis?.hash?.sd === undefined || !image.localAnalysis?.hash?.c || !image.localAnalysis?.color?.families));
    let hashed = 0, failed = 0, updates = [];
    const flush = () => {
      if (!updates.length) return;
      this.store.transaction(() => {
        for (const [id, hash, colours] of updates) {
          const image = this.store.images.find((entry) => entry.id === id);
          if (image?.localAnalysis) image.localAnalysis = { ...image.localAnalysis, hash, ...(colours ? { color: { ...image.localAnalysis.color, ...colours }, provenance: { ...image.localAnalysis.provenance, algorithm: 'palette-v2' } } : {}) };
        }
        this.store._save('images');
      });
      updates = [];
    };
    for (const image of pending) {
      if (this.stopping) break;
      try {
        const file = await this.assetFile(image.id, 'thumbnail');
        if (!file) continue;
        const { hash, colours } = await this.host.images.analyze(file);
        if (hash) { updates.push([image.id, hash, colours]); hashed++; }
      } catch { failed++; }
      // One commit per batch, not per image: this is 500 fsyncs otherwise.
      if (updates.length >= batch) flush();
    }
    flush();
    if (hashed) this.broadcast('library:changed');
    return { hashed, failed };
  }
  async backfill() {
    // Legacy assets become locally useful without another run or re-import.
    const away = new Set(); // folders with no answer yet; the next start tries them
    for (const prior of [...this.store.images]) {
      if (this.stopping) return;
      const image = this.store.images.find((entry) => entry.id === prior.id);
      if (!image || (image.metadata && image.thumbnail && image.localAnalysis)) continue;
      const source = image.sourceId ? this.store.cache.sources.find((entry) => entry.id === image.sourceId) : null;
      if (image.ownership === 'referenced' && (!source || source.status === 'removed')) continue;
      if (away.has(source?.id)) continue;
      if (source && await this.access.soon(image.sourcePath, source.path) !== 'ready') { away.add(source.id); continue; }
      try { await this.ingest(this.store.imagePath(image), { existingId: image.id, source, originalName: image.originalName }); }
      catch (error) {
        this.store.setStage(image.id, 'metadata', { status: 'error', error: error.message, retryable: true });
        this.broadcast('library:changed');
      }
    }
  }
  async snapshot(file, directory) {
    const handle = await this.fs.open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const destination = path.join(directory, 'input');
    let output;
    try {
      const before = await handle.stat();
      if (!before.isFile() || before.size === 0 || before.size > this.maxBytes) throw new ValidationError('Image is empty or exceeds the 100 MiB file limit.');
      output = await open(destination, 'wx');
      const hash = createHash('sha256'); let bytes = 0;
      for await (const chunk of handle.createReadStream({ autoClose: false })) {
        bytes += chunk.length;
        if (bytes > before.size) throw new Error('File changed while reading. Rescan to retry.');
        hash.update(chunk);
        await output.writeFile(chunk);
      }
      await output.sync();
      const after = await this.fs.stat(file);
      if (signature(before) !== signature(after)) throw new Error('File changed while reading. Rescan to retry.');
      return { file: destination, hash: hash.digest('hex'), sizeBytes: before.size, sourceSignature: signature(before), fileKey: `${before.dev}:${before.ino}`, modifiedAt: before.mtime.toISOString() };
    } finally { await output?.close(); await handle.close(); }
  }
  async validateLocation(source, file) {
    const info = await this.fs.lstat(file);
    if (info.isSymbolicLink() || !info.isFile()) throw new ValidationError('Only regular files are indexed.');
    // Asked once per folder: on a network drive every step of it is a wait.
    const folder = path.dirname(file);
    if (!this.folders.has(folder)) this.folders.set(folder, await this.fs.realpath(folder));
    const canonical = path.join(this.folders.get(folder), path.basename(file));
    if (!inside(source.path, canonical)) throw new ValidationError('File is outside its approved source.');
    return canonical;
  }
  // The image another folder in the library already lists for this file.
  listedElsewhere(sourceId, file) {
    const image = this.store.images.find((entry) => entry.sourcePath === file && entry.sourceId !== sourceId);
    return image && this.store.cache.sources.some((source) => source.id === image.sourceId && source.status !== 'removed') ? image : null;
  }
  ingest(file, { originalName = path.basename(file), source = null, existingId = null } = {}) {
    return this.exclusive(async () => {
      if (source) {
        source = this.store.cache.sources.find((entry) => entry.id === source.id) ?? source;
        if (source.status === 'removed' || source.excludedPaths?.includes(file)) throw new ValidationError('This location was removed from the library.');
        file = await this.validateLocation(source, file);
        // An upload and a scan can both find a new file. Whoever is second
        // updates the image the first one added.
        existingId ??= this.store.images.find((image) => image.sourceId === source.id && image.sourcePath === file)?.id ?? null;
        const listed = existingId ? null : this.listedElsewhere(source.id, file);
        if (listed) return { image: listed, duplicate: true };
      }
      const workspace = await mkdtemp(path.join(this.stage, 'ingest-'));
      let originalDestination, thumbDestination;
      try {
        const snapshot = await this.snapshot(file, workspace);
        let previous = existingId ? this.store.images.find((image) => image.id === existingId) : null;
        // The library has this picture. If its own file is out of reach, or is
        // still a copy in the library's folder, this file takes its place.
        const twin = previous ? null : this.store.findByHash(snapshot.hash);
        if (twin) {
          if (twin.availability === 'available' && (!source || twin.ownership === 'referenced')) {
            if (source) this.copies.note(file, { sourceId: source.id, hash: snapshot.hash, signature: snapshot.sourceSignature });
            return { image: twin, duplicate: true };
          }
          previous = twin;
        }
        const thumbnail = path.join(workspace, 'thumb.webp');
        const derived = await this.host.images.derive(snapshot.file, thumbnail);
        if (source) {
          await this.validateLocation(source, file);
          if (signature(await this.fs.stat(file)) !== snapshot.sourceSignature) throw new Error('File changed during indexing. Rescan to retry.');
        }
        const id = previous?.id ?? randomUUID();
        const revision = previous ? (previous.revision ?? 1) + (previous.hash !== snapshot.hash ? 1 : 0) : 1;
        const ext = derived.metadata.format === 'jpeg' ? '.jpg' : `.${derived.metadata.format}`;
        const filename = previous && !source && previous.hash !== snapshot.hash ? `${id}-r${revision}${ext}` : previous?.filename ?? `${id}${ext}`;
        if (!source) {
          originalDestination = path.join(this.store.imagesDir, filename);
          await rename(snapshot.file, originalDestination);
        }
        thumbDestination = path.join(this.thumbs, `${snapshot.hash}.webp`);
        await rename(thumbnail, thumbDestination);
        this.store.generations.syncDirectory(this.thumbs);
        if (!source) this.store.generations.syncDirectory(this.store.imagesDir);
        const now = new Date().toISOString();
        const record = {
          ...previous, id, filename, originalName, hash: snapshot.hash, sizeBytes: snapshot.sizeBytes,
          addedAt: previous?.addedAt ?? now, revision, ownership: source ? 'referenced' : 'owned', availability: 'available',
          missing: undefined, missingSince: undefined, missingAsked: undefined,
          sourceId: source?.id ?? null, sourcePath: source ? file : null, sourceSignature: snapshot.sourceSignature, fileKey: snapshot.fileKey,
          provenance: previous?.provenance ?? { kind: source ? 'source-file' : 'upload', sourceId: source?.id ?? null, indexedAt: now },
          width: derived.metadata.width, height: derived.metadata.height,
          metadata: { ...derived.metadata, modifiedAt: snapshot.modifiedAt, extractedAt: now, revision, provenance: { kind: 'deterministic', extractor: this.host.images.version } },
          thumbnail: { file: `${snapshot.hash}.webp`, revision, status: 'available', provenance: { kind: 'derived', extractor: this.host.images.version } },
          localAnalysis: { color: derived.color, ...(derived.hash ? { hash: derived.hash } : {}), revision, provenance: { kind: 'deterministic', algorithm: 'palette-v2' } },
          stages: { ...previous?.stages, indexed: { status: 'available', updatedAt: now }, thumbnail: { status: 'available', revision }, metadata: { status: 'available', revision }, localAnalysis: { status: 'available', revision } },
          contentHistory: [...(previous?.contentHistory ?? []), ...(previous && previous.hash !== snapshot.hash ? [{ hash: previous.hash, revision: previous.revision, changedAt: now }] : [])],
        };
        let image = record;
        this.store.transaction(() => {
          if (twin) this.copies.leave(twin);
          if (previous) {
            this.store.cache.images = this.store.images.map((image) => image.id === id ? record : image);
            if (previous.hash !== snapshot.hash) {
              // A changed file keeps its old description until a run
              // replaces it; its attributes go stale by revision.
              const description = this.store.descriptions[id];
              if (description) { description.stale = true; this.store._save('descriptions'); }
            }
          } else this.store.cache.images.push(record);
          this.store._save('images');
          const oldThumb = previous?.thumbnail?.file ?? previous?.filename;
          if (oldThumb && oldThumb !== record.thumbnail.file) this.scheduleCleanup([path.join(this.thumbs, oldThumb)]);
          if (previous && previous.ownership !== 'referenced' && previous.filename !== filename) this.scheduleCleanup([this.store.imagePath(previous)]);
          // It was changed into a picture that the library has.
          const same = previous && this.store.images.find((entry) => entry.id !== id && entry.hash === record.hash && !entry.missingKept);
          if (same) image = this.copies.merge(record, same);
        });
        await this.cleanup();
        this.broadcast(previous ? 'library:changed' : 'image:added', previous ? {} : { image: record });
        return { image, duplicate: false };
      } catch (error) {
        // A post-publish failure may already have committed the new record.
        if (originalDestination && !this.store.images.some((image) => image.ownership === 'owned' && this.store.imagePath(image) === originalDestination)) await unlink(originalDestination).catch(() => {});
        if (thumbDestination && !this.store.images.some((image) => path.join(this.thumbs, image.thumbnail?.file ?? image.filename) === thumbDestination)) await unlink(thumbDestination).catch(() => {});
        throw error;
      } finally { await rm(workspace, { recursive: true, force: true }); }
    });
  }
  scheduleCleanup(files) {
    this.store.cache.cleanup.push(...files.map((file) => ({ file, createdAt: new Date().toISOString() })));
    this.store._save('cleanup');
  }
  async cleanup() {
    const remaining = [], held = new Set(this.held?.files);
    for (const entry of this.store.cache.cleanup) {
      if (held.has(entry.file) || !inside(this.store.root, entry.file)) { remaining.push(entry); continue; }
      if (this.store.images.some((image) => (image.ownership !== 'referenced' && this.store.imagePath(image) === entry.file) || path.join(this.thumbs, image.thumbnail?.file ?? image.filename) === entry.file)) continue;
      try { await unlink(entry.file); } catch (error) { if (error.code !== 'ENOENT') remaining.push({ ...entry, error: error.message }); }
    }
    if (JSON.stringify(remaining) !== JSON.stringify(this.store.cache.cleanup)) this.store.transaction(() => { this.store.cache.cleanup = remaining; this.store._save('cleanup'); });
  }
  remove(ids) { return this.removeWhere((image) => ids.includes(image.id)); }
  // Takes images out so that they can be put back. Their previews are kept
  // until the next removal, or until Kiyoku closes.
  async takeOut(ids) {
    const wanted = new Set(ids), undo = randomUUID();
    return { removed: await this.removeWhere((image) => wanted.has(image.id), { undo }), undo };
  }
  putBack(undo) {
    return this.exclusive(async () => {
      if (!this.held || this.held.undo !== undo) throw Object.assign(new Error('That can no longer be undone.'), { status: 409 });
      const { taken, excluded, tombstones, files } = this.held;
      this.store.transaction(() => {
        const { sources, meta } = this.store.cache;
        this.store.restoreImages(taken);
        for (const [id, file] of excluded) {
          const source = sources.find((entry) => entry.id === id);
          if (source) source.excludedPaths = source.excludedPaths.filter((entry) => entry !== file);
        }
        const gone = new Set(tombstones);
        meta.removedAssets = meta.removedAssets.filter((entry) => !gone.has(`${entry.image.id} ${entry.removedAt}`));
        this.store.cache.cleanup = this.store.cache.cleanup.filter((entry) => !files.includes(entry.file));
        this.copies.tidy(); // one may have come in again since
        for (const key of ['sources', 'meta', 'cleanup']) this.store._save(key);
      });
      this.held = null;
      this.broadcast('library:changed');
      return taken.images.length;
    });
  }
  // `alongside` changes the library in the same step, so neither happens alone.
  removeWhere(fits, { alongside = () => {}, undo = null } = {}) {
    return this.exclusive(async () => {
      const excluded = [], removedAt = new Date().toISOString();
      let held, images;
      this.store.transaction(() => {
        alongside();
        images = this.store.images.filter(fits);
        const files = images.flatMap((image) => [path.join(this.thumbs, image.thumbnail?.file ?? image.filename), ...(image.ownership === 'referenced' ? [] : [this.store.imagePath(image)])]);
        // Preserve human-authored history in tombstones after explicit removal.
        this.store.cache.meta.removedAssets ??= [];
        // Its copies too, or the next look would bring the image back.
        for (const [source, file] of [...images.map((image) => [this.store.cache.sources.find((entry) => entry.id === image.sourceId), image.sourcePath]), ...this.copies.elsewhere(images)]) {
          if (source) { source.excludedPaths ??= []; if (!source.excludedPaths.includes(file)) { source.excludedPaths.push(file); excluded.push([source.id, file]); } }
        }
        this.store._save('sources');
        for (const image of images) this.store.cache.meta.removedAssets.push({ image, labels: this.store.cache.labels[image.id], added: this.store.cache.added[image.id], notes: this.store.cache.notes[image.id], removedAt });
        const taken = this.store.removeImages(images.map((image) => image.id)); this.store._save('meta'); this.scheduleCleanup(files);
        if (undo) held = { undo, taken, excluded, files, tombstones: images.map((image) => `${image.id} ${removedAt}`) };
      });
      this.held = held ?? null;
      await this.cleanup(); this.broadcast('library:changed');
      return images.length;
    });
  }
  isNetwork(image) { const source = this.sourceOf(image); return Boolean(source?.network && source.status !== 'removed'); }
  sourceOf(image) { return image?.ownership === 'referenced' ? this.store.cache.sources.find((entry) => entry.id === image.sourceId) : null; }
  // Where the original is, to look at. It is never copied.
  async openFile(id) {
    const image = this.store.images.find((entry) => entry.id === id);
    if (!this.isNetwork(image)) return this.assetFile(id);
    const source = this.sourceOf(image);
    if (image.availability !== 'available' || ['offline', 'gone', 'refused'].includes(source.status)) return null;
    // The last look at the folder settled that this is a real place in it, and
    // over Wi-Fi every further question is a wait.
    if (!inside(source.path, image.sourcePath) || await this.access.soon(image.sourcePath, source.path, 20000) !== 'ready') return null;
    return image.sourcePath;
  }
  async assetFile(id, kind = 'original') {
    const image = this.store.images.find((entry) => entry.id === id);
    if (!image) return null;
    if (kind === 'thumbnail') return path.join(this.thumbs, image.thumbnail?.file ?? image.filename);
    if (image.availability !== 'available') return null;
    if (image.ownership === 'referenced') {
      const source = this.store.cache.sources.find((entry) => entry.id === image.sourceId);
      if (!source || ['offline', 'gone', 'refused', 'removed'].includes(source.status)) return null;
      if (await this.access.soon(image.sourcePath, source.path) !== 'ready') return null;
      try { return await this.validateLocation(source, image.sourcePath); } catch { return null; }
    }
    return this.store.imagePath(image);
  }
}
