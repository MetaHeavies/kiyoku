import express from 'express';
import multer from 'multer';
import path from 'node:path';
import { mkdtempSync, readFileSync, constants } from 'node:fs';
import { stat, unlink, rm, mkdir, mkdtemp, readFile, realpath, copyFile } from 'node:fs/promises';
import { tmpdir, homedir } from 'node:os';
import { Store } from './store.js';
import { createEvents } from './events.js';
import { buildOf } from './build.js';
import { suggestions } from './similar.js';
import { rememberDuplicates } from './duplicates.js';
import { createSettings } from './settings.js';
import { createImageAdapter } from './host/images.js';
import { readWhole } from './host/filesystem.js';
import { AssetRepository } from './assets.js';
import { Sources } from './sources.js';
import { createMissing } from './missing.js';
import { createFinder } from './find-images.js';
import { createFollower } from './follow.js';
import { ValidationError } from './errors.js';
import { createAccess } from './access.js';
import { createReader } from './read.js';
import { createAgents } from './agents.js';
import { offer } from './mcp.js';
import { fillSlots } from './page.js';

const route = (fn) => (req, res, next) => Promise.resolve().then(() => fn(req, res)).catch(next);
export function createServer(host) {
  const config = host.loadConfig();
  const store = new Store(host.paths.collections, config.collection);
  const events = createEvents({ build: () => buildOf([path.join(host.appRoot, 'public'), ...(ai ? [ai.publicDir] : [])], JSON.stringify(ai?.slots ?? {})) });
  const access = createAccess({ check: host.folderCheck, home: host.paths.home });
  const images = host.images ?? createImageAdapter();
  const assets = new AssetRepository(store, { ...host, access, images }, events);
  const sources = new Sources(store, assets, events);
  const missing = createMissing({ store, assets, sources, broadcast: events.broadcast });
  const finder = createFinder({ store, sources, host, broadcast: events.broadcast });
  const follower = createFollower({ store, sources, missing, host, broadcast: events.broadcast });
  // Optional features live outside the core and arrive through the host.
  const ai = host.ai?.({ host, config, store, assets, events }) ?? null;
  const settings = createSettings(host, config, ai?.settings);
  const reader = createReader({ store, assets, events, recognise: host.recognise, on: () => settings.snapshot().reading.on });
  const agents = createAgents({ store, assets, images, on: () => settings.snapshot().agents, whole: () => settings.snapshot().agentsLibrary, create: (name, ids) => makeCollection(name.replace(/\s+/g, ' '), ids) });
  const { broadcast } = events;
  const folderSelections = new Set();
  const uploadDir = mkdtempSync(path.join(tmpdir(), 'kiyoku-upload-'));
  const upload = multer({ dest: uploadDir, limits: { fileSize: 100 * 1024 * 1024, files: 500, fields: 0, parts: 500 } });
  let maintenance;
  const ready = (async () => { await assets.ready(); await sources.ready(); maintenance = assets.backfill().then(() => assets.backfillHashes()); ai?.ready(); reader.nudge(); follower.nudge(); })();
  events.subscribe((type) => { if (['library:changed', 'sources:changed', 'image:added'].includes(type)) reader.nudge(); if (type === 'library:changed') follower.nudge(); });
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    if (!['localhost', '127.0.0.1', '[::1]'].includes(req.hostname)) return res.status(403).json({ error: 'Use the app through localhost.' });
    if ((req.get('origin') && req.get('origin') !== `${req.protocol}://${req.get('host')}`) || req.get('sec-fetch-site') === 'cross-site') return res.status(403).json({ error: 'Cross-origin requests are not allowed.' });
    if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '2mb' }));
  const pageFile = path.join(host.appRoot, 'public', 'index.html');
  app.get(['/', '/index.html'], (req, res) => res.set('Cache-Control', 'no-cache').type('html').send(fillSlots(readFileSync(pageFile, 'utf8'), ai?.slots)));
  app.use(express.static(path.join(host.appRoot, 'public'), { index: false }));
  if (ai) app.use('/ai', express.static(ai.publicDir));
  app.use('/vendor', express.static(path.join(host.appRoot, 'node_modules/animejs/dist/bundles')));
  app.use('/vendor', express.static(path.join(host.appRoot, 'node_modules/lenis/dist')));
  app.use((req, res, next) => ready.then(() => next(), next));
  const known = (id) => { const image = store.images.find((image) => image.id === id); if (!image) { const error = new Error('Unknown asset.'); error.status = 404; throw error; } return image; };
  const version = JSON.parse(readFileSync(path.join(host.appRoot, 'package.json'), 'utf8')).version;
  const capabilities = { ...host.capabilities, folderPicker: typeof host.chooseFolder === 'function', folderPermission: Boolean(host.folderCheck), localVision: Boolean(host.recognise), findImages: Boolean(host.index), sources: true, localLibrary: true, manualTags: true, metadata: true, color: true, intelligence: Boolean(ai) };
  // The page asks for this after every change, so what it never uses, such as
  // the hashes and how each part was made, stays here.
  const forPage = ({ localAnalysis, provenance, sourceSignature, fileKey, contentHistory, thumbnail, stages, metadata, ...image }) => ({
    ...image,
    ...(metadata && { metadata: { format: metadata.format, modifiedAt: metadata.modifiedAt } }),
    ...(stages?.attributes && { stages: { attributes: { status: stages.attributes.status } } }),
  });
  app.get('/api/state', (req, res) => res.json({
    images: store.images.map(forPage), descriptions: store.descriptions,
    labels: store.cache.labels, added: store.cache.added, ruledOut: store.cache.ruledOut, notes: store.cache.notes, sources: store.cache.sources, collections: store.collections, capabilities,
    colors: Object.fromEntries(store.images.filter((image) => image.localAnalysis?.color).map((image) => [image.id, image.localAnalysis.color])),
    library: { capabilities, sources: store.cache.sources, indexed: store.images.length, dataPath: store.root },
    version,
    // Kiyoku is still looking for files that moved, so it is too soon to ask.
    following: follower.looking(),
    readings: Object.fromEntries(Object.entries(store.cache.readings).filter(([, entry]) => entry.text || entry.tags.length).map(([id, { text, tags, off = [] }]) => [id, { text, tags: tags.filter((name) => !off.includes(name)) }])),
    reading: reader.snapshot(),
    ...ai?.state(),
  }));
  // Near-duplicate detection runs entirely on data already held: perceptual
  // hashes from thumbnails.
  const nearDuplicates = rememberDuplicates();
  app.get('/api/duplicates', route(async (req, res) => {
    const maxDistance = req.query.maxDistance === undefined ? undefined : Number(req.query.maxDistance);
    if (maxDistance !== undefined && (!Number.isFinite(maxDistance) || maxDistance < 0 || maxDistance > 56)) throw new ValidationError('maxDistance must be between 0 and 56.');
    const items = store.images.filter((image) => image.availability === 'available').map((image) => ({ id: image.id, hash: image.localAnalysis?.hash ?? null, ratio: image.width && image.height ? image.width / image.height : null }));
    res.json(nearDuplicates(items, maxDistance !== undefined ? { maxDistance } : {}));
  }));
  app.get('/api/events', events.sseHandler);
  // Browsers cannot all show a HEIC file, so it goes out as a JPEG that is
  // made for this answer and deleted before it is sent.
  async function asJpeg(file) {
    const folder = await mkdtemp(path.join(tmpdir(), 'kiyoku-view-')), output = path.join(folder, 'view.jpg');
    try { await images.view(file, output); return await readFile(output); } finally { await rm(folder, { recursive: true, force: true }); }
  }
  async function sendAsset(req, res, image, kind) {
    const original = kind === 'original', far = original && assets.isNetwork(image);
    const file = original ? await assets.openFile(image.id) : await assets.assetFile(image.id, kind);
    if (res.destroyed) return;
    if (!file) return res.status(404).end();
    const type = kind === 'thumbnail' && image.thumbnail ? 'webp' : image.metadata?.format === 'jpeg' ? 'jpg' : image.metadata?.format;
    const work = original && type === 'heic' ? () => asJpeg(file) : far ? () => readWhole(file) : null;
    if (work) {
      // Read whole and sent from memory, so nothing of it stays on this Mac.
      const bytes = await (far ? assets.lane.run(work, () => !res.destroyed) : work()).catch(() => null);
      if (res.destroyed) return;
      return bytes ? res.set('Cache-Control', 'no-store').type(type === 'heic' ? 'jpg' : type).send(bytes) : res.status(404).end();
    }
    try { await stat(file); } catch { return res.status(404).end(); }
    res.set('Cache-Control', 'private, no-cache');
    if (type) res.type(type);
    res.sendFile(file);
  }
  app.get('/api/assets/:id/:kind', route(async (req, res) => {
    if (!['thumbnail', 'original'].includes(req.params.kind)) return res.status(404).end();
    await sendAsset(req, res, known(req.params.id), req.params.kind);
  }));
  for (const [prefix, kind] of [['images', 'original'], ['thumbs', 'thumbnail']]) app.get(`/${prefix}/:file`, route(async (req, res) => {
    const image = store.images.find((image) => image.filename === req.params.file);
    if (!image) return res.status(404).end();
    await sendAsset(req, res, image, kind);
  }));
  app.get('/api/settings', (req, res) => res.json(settings.snapshot()));
  app.post('/api/settings', route((req, res) => {
    // The switches for reading on this Mac and for agents never have to wait.
    const onlySwitch = ['readOnMac', 'agents', 'agentsLibrary'].includes(Object.keys(req.body ?? {}).join());
    if (!onlySwitch && ai?.busy) return res.status(409).json({ error: 'Wait for processing to finish before changing settings.' });
    const result = settings.update(req.body); ai?.settingsChanged(); if (req.body.readOnMac !== undefined) reader.switched(); broadcast('settings:changed'); res.json(result);
  }));
  app.get('/api/sources', (req, res) => res.json({ sources: store.cache.sources }));
  // Where the images on this computer are. Nothing is opened to find out.
  app.get('/api/folders/found', route(async (req, res) => res.json(await finder.find())));
  // Several folders at once. An outer one goes first, so it holds the inner one's images.
  app.post('/api/sources/many', route(async (req, res) => {
    const { paths } = req.body;
    if (!Array.isArray(paths) || !paths.length || paths.length > 50 || paths.some((place) => typeof place !== 'string')) throw new ValidationError('Choose at least one folder.');
    let added = 0; const errors = [];
    for (const place of [...paths].sort((a, b) => a.length - b.length)) try { await sources.add(place); added++; } catch (error) { errors.push({ path: place, error: error.message }); }
    res.json({ added, errors });
  }));
  // The system's own window for choosing; `use` answers with the choice.
  const choosing = (use, options = {}) => route(async (req, res) => {
    if (!host.chooseFolder) return res.status(501).json({ error: 'There is no window for choosing on this computer.' });
    if (folderSelections.size) return res.status(409).json({ error: 'A window for choosing is already open. Choose something there, or cancel.' });
    const controller = new AbortController(); folderSelections.add(controller);
    const abort = () => { if (!res.writableEnded) controller.abort(); };
    res.once('close', abort);
    try {
      const selected = await host.chooseFolder({ ...options, signal: controller.signal });
      folderSelections.delete(controller); // closed, so another may open
      if (controller.signal.aborted) return;
      if (!selected) return res.json({ cancelled: true });
      res.json({ ...await use(selected), cancelled: false });
    } finally { res.off('close', abort); folderSelections.delete(controller); }
  });
  // Several folders, which are watched from then on, or single images. All of
  // them stay where they are.
  app.post('/api/add/folders', choosing(async (selected) => {
    const folders = [], errors = [];
    for (const place of [selected].flat().sort((a, b) => a.length - b.length)) {
      try { folders.push(await sources.addNow(place)); } catch (error) { errors.push({ name: path.basename(place), error: error.message }); }
    }
    return { folders, errors };
  }, { many: 'folders' }));
  app.post('/api/add/images', choosing(async (selected) => {
    const images = [selected].flat(); let already;
    const told = (done) => broadcast('sources:adding', { id: 'files', done, total: images.length });
    told(0);
    try { const result = await sources.addFiles(images, { told }); already = result.already; return result; }
    finally { broadcast('sources:adding', { id: 'files', finished: true, already }); }
  }, { many: 'images' }));
  app.post('/api/sources/choose', choosing((selected) => sources.addNow(selected)));
  // Images whose file has moved: look in a folder, then reconnect what is there.
  app.post('/api/missing/choose', choosing(async (selected) => ({ path: selected })));
  app.post('/api/missing/find', route(async (req, res) => res.json(await missing.find(req.body.path))));
  app.post('/api/missing/cancel', route((req, res) => { missing.cancel(); res.json({ ok: true }); }));
  app.post('/api/missing/reconnect', route(async (req, res) => res.json(await missing.reconnect({ all: req.body.all === true }))));
  app.post('/api/missing/undo', route(async (req, res) => { await missing.undo(); res.json({ ok: true }); }));
  app.post('/api/missing/lookalikes', route(async (req, res) => res.json(await missing.lookalikes())));
  app.post('/api/missing/lookalikes/:id/accept', route(async (req, res) => res.json(await missing.accept(req.params.id))));
  app.get('/api/missing/lookalikes/:id', route((req, res) => res.type('webp').sendFile(missing.preview(req.params.id))));
  app.post('/api/missing/asked', route((req, res) => { missing.asked(); res.json({ ok: true }); }));
  app.post('/api/missing/remove', route(async (req, res) => res.json(await missing.remove())));
  app.post('/api/sources', route(async (req, res) => res.json(await sources.addNow(req.body.path))));
  app.post('/api/sources/:id/pause', route(async (req, res) => { if (typeof req.body.paused !== 'boolean') throw new ValidationError('Paused must be a boolean.'); await sources.pause(req.params.id, req.body.paused); res.json({ source: sources.get(req.params.id) }); }));
  app.post('/api/sources/:id/scan', route(async (req, res) => {
    if (!sources.get(req.params.id)) throw new ValidationError('Unknown source.');
    sources.retry(req.params.id).catch(() => {}); res.status(202).json({ ok: true });
  }));
  app.post('/api/sources/:id/all', route(async (req, res) => { await sources.includeAll(req.params.id); res.json({ ok: true }); }));
  // The answer to whether the other images in a folder should come in too.
  app.post('/api/sources/:id/asked', route((req, res) => { if (!sources.get(req.params.id)) throw new ValidationError('Unknown source.'); sources.update(req.params.id, { ask: undefined }); res.json({ ok: true }); }));
  app.post('/api/sources/privacy', route(async (req, res) => {
    if (!host.openPrivacySettings) return res.status(501).json({ error: 'Not available on this computer.' });
    await host.openPrivacySettings(); res.json({ ok: true });
  }));
  app.post('/api/sources/:id/remove', route(async (req, res) => { await sources.remove(req.params.id); res.json({ ok: true }); }));
  // Dropped and uploaded images go to the Inbox: an ordinary folder source the
  // app creates, so every image in the library lives in a folder you can see.
  // Nothing is copied into the app itself.
  const inboxPath = () => (config.inbox ?? host.paths.inbox ?? path.join(host.paths.collections, 'Inbox')).replace(/^~(?=\/)/, host.paths.home ?? homedir());
  async function inboxSource() {
    // The Inbox may be somewhere macOS guards. It may not exist yet, so its
    // place is asked about only when it is one of those.
    const place = access.placeOf(inboxPath(), null);
    const answer = place ? await access.soon(place) : 'ready';
    if (answer !== 'ready' && answer !== 'missing') throw Object.assign(new Error(answer === 'refused' ? 'macOS is not letting Kiyoku use the Inbox folder. Allow it in System Settings, or choose another Inbox.' : 'macOS is asking whether Kiyoku can use the Inbox folder. Answer it, then add the images again.'), { status: 409 });
    await mkdir(inboxPath(), { recursive: true });
    const directory = await realpath(inboxPath());
    const known = store.cache.sources.filter((source) => source.path === directory);
    // Adding one image after the Inbox was removed must not bring back the rest.
    return known.find((source) => source.status !== 'removed') ?? sources.add(directory, { excludedPaths: [...(known.at(-1)?.excludedPaths ?? [])] });
  }
  // A dropped file never replaces one already there: "photo.png" becomes
  // "photo 2.png", and so on.
  async function placeInInbox(file, name, directory) {
    const parsed = path.parse(path.basename(name) || 'image');
    for (let n = 1; n < 1000; n++) {
      const destination = path.join(directory, `${parsed.name}${n > 1 ? ` ${n}` : ''}${parsed.ext}`);
      try { await copyFile(file, destination, constants.COPYFILE_EXCL); return destination; }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    throw new ValidationError(`Too many files named ${name} in the Inbox.`);
  }
  app.post('/api/upload', (req, res, next) => {
    if (Number(req.get('content-length')) > 1024 ** 3) return res.status(413).json({ error: 'An upload request must be at most 1 GiB.' });
    let bytes = 0;
    req.on('data', (chunk) => { bytes += chunk.length; if (bytes > 1024 ** 3) req.destroy(new Error('Upload request exceeds 1 GiB.')); });
    upload.array('images', 500)(req, res, next);
  }, route(async (req, res) => {
    const added = [], errors = []; let already = 0;
    try {
      if ((req.files ?? []).reduce((total, file) => total + file.size, 0) > 1024 ** 3) { const error = new Error('An upload request must be at most 1 GiB.'); error.status = 413; throw error; }
      const source = await inboxSource();
      for (const file of req.files ?? []) {
        try {
          // Looked up before it is saved, so the Inbox gets no second copy.
          if (store.findByHash(await sources.hash(file.path))?.availability === 'available') { already++; continue; }
          const destination = await placeInInbox(file.path, file.originalname, source.path);
          sources.welcome(source.id, destination);
          const result = await assets.ingest(destination, { source, originalName: path.basename(destination) });
          added.push(result.image);
        } catch (error) { errors.push({ name: file.originalname, error: error.message }); }
        finally { broadcast('sources:adding', { id: 'upload', done: added.length + errors.length + already, total: req.files.length }); }
      }
      broadcast('library:changed');
      res.json({ added, already, errors, inbox: source.path });
    } finally { broadcast('sources:adding', { id: 'upload', finished: true, already }); await Promise.all((req.files ?? []).map((file) => unlink(file.path).catch(() => {}))); }
  }));
  app.post('/api/images/:id/labels', route((req, res) => { const labels = store.setLabels(req.params.id, req.body.labels); broadcast('library:changed'); res.json({ labels }); }));
  app.post('/api/collections', route((req, res) => res.json({ collection: makeCollection(req.body.name, req.body.imageIds) })));
  function makeCollection(value, ids) {
    const name = collectionName(value), imageIds = ids ? imageList(ids) : [];
    if (store.collections.some((c) => c.name.toLowerCase() === name.toLowerCase())) throw new ValidationError(`You already have a collection called “${name}”.`);
    const collection = store.transaction(() => { const made = store.createCollection(name); if (imageIds.length) store.addToCollection(made.id, imageIds); return made; });
    broadcast('collections:changed');
    return collection;
  }
  const collectionName = (value) => { const name = String(value ?? '').trim(); if (!name || name.length > 200) throw new ValidationError('Use a collection name of 1–200 characters.'); return name; };
  const imageList = (ids) => { if (!Array.isArray(ids) || !ids.length || ids.length > 10000 || ids.some((id) => typeof id !== 'string')) throw new ValidationError('Send a nonempty list of image IDs.'); const unique = [...new Set(ids)]; unique.forEach(known); return unique; };
  app.post('/api/collections/:id/rename', route((req, res) => { const name = collectionName(req.body.name); if (store.collections.some((c) => c.id !== req.params.id && c.name.toLowerCase() === name.toLowerCase())) throw new ValidationError(`You already have a collection called “${name}”.`); store.renameCollection(req.params.id, name); broadcast('collections:changed'); res.json({ ok: true }); }));
  app.post('/api/collections/:id/brief', route((req, res) => { const brief = store.setBrief(req.params.id, req.body.brief); broadcast('collections:changed'); res.json({ brief }); }));
  // One tag on many images. The reply names the ones that were new, so an
  // undo takes back exactly those.
  app.post('/api/tags/add', route((req, res) => { const added = store.addTag(req.body.name, imageList(req.body.imageIds)); broadcast('library:changed'); res.json({ name: req.body.name.trim().replace(/\s+/g, ' ').toLowerCase(), added }); }));
  app.post('/api/tags/remove', route((req, res) => { store.removeTag(String(req.body.name ?? ''), imageList(req.body.imageIds)); broadcast('library:changed'); res.json({ ok: true }); }));
  // These images are not what a search means, or are after all.
  app.post('/api/searches/rule-out', route((req, res) => { const changed = store.ruleOut(req.body.name, imageList(req.body.imageIds), req.body.out !== false); broadcast('library:changed'); res.json({ changed }); }));
  // Notes on spots of an image. The image files are never changed.
  const noted = (change) => route((req, res) => { const { id } = known(req.params.id); const note = change(id, req.params.noteId, req.body); broadcast('library:changed'); res.json({ note }); });
  app.post('/api/images/:id/notes', noted((id, _, body) => store.addNote(id, body)));
  app.post('/api/images/:id/notes/:noteId', noted((id, noteId, body) => store.changeNote(id, noteId, body)));
  app.post('/api/images/:id/notes/:noteId/delete', noted((id, noteId) => store.removeNote(id, noteId)));
  app.post('/api/images/:id/notes/:noteId/restore', noted((id, noteId, body) => store.restoreNote(id, { ...body.note, id: noteId })));
  // Many images at once; the reply names the ones that were new, so an undo
  // takes back exactly those.
  app.post('/api/collections/:id/add', route((req, res) => { const added = store.addToCollection(req.params.id, imageList(req.body.imageIds)); broadcast('collections:changed'); res.json({ added }); }));
  app.post('/api/collections/:id/remove', route((req, res) => { const ids = imageList(req.body.imageIds); store.transaction(() => { for (const id of ids) store.setCollectionMembership(req.params.id, id, false); }); broadcast('collections:changed'); res.json({ ok: true }); }));
  // Images like the ones in a collection, from what is already known.
  app.post('/api/collections/:id/similar', route((req, res) => res.json({ images: suggestions(store, req.params.id) })));
  app.post('/api/collections/:id/passed', route((req, res) => { store.passForCollection(req.params.id, imageList(req.body.imageIds), req.body.passed === true); broadcast('collections:changed'); res.json({ ok: true }); }));
  app.post('/api/collections/:id/delete', route((req, res) => { store.deleteCollection(req.params.id); broadcast('collections:changed'); res.json({ ok: true }); }));
  app.post('/api/collections/:id/images', route((req, res) => { known(req.body.imageId); store.setCollectionMembership(req.params.id, req.body.imageId, Boolean(req.body.member)); broadcast('collections:changed'); res.json({ ok: true }); }));
  app.post('/api/images/:id/marked', route((req, res) => { known(req.params.id); store.setMarked(req.params.id, Boolean(req.body.marked)); broadcast('image:marked', { imageId: req.params.id, marked: Boolean(req.body.marked) }); res.json({ ok: true }); }));
  // Bulk form for grid select mode: every id is checked first, then all flags
  // land in one transaction, so a selection is marked wholly or not at all.
  app.post('/api/marked', route((req, res) => {
    const ids = req.body.imageIds;
    if (!Array.isArray(ids) || !ids.length || ids.length > 10000 || ids.some((id) => typeof id !== 'string')) throw new ValidationError('Send a nonempty list of asset IDs.');
    const unique = [...new Set(ids)]; unique.forEach(known);
    const marked = Boolean(req.body.marked);
    store.transaction(() => { for (const id of unique) store.setMarked(id, marked); });
    broadcast('images:marked', { imageIds: unique, marked }); res.json({ ok: true, count: unique.length });
  }));
  app.get('/api/marked', (req, res) => res.json({ marked: store.images.filter((image) => image.marked).map((image) => ({ id: image.id, originalName: image.originalName, hash: image.hash })) }));
  // Out of Kiyoku, not off the disk. The reply names the removal, for an undo.
  app.post('/api/images/remove', route(async (req, res) => res.json(await assets.takeOut(imageList(req.body.imageIds)))));
  app.post('/api/images/restore', route(async (req, res) => res.json({ restored: await assets.putBack(String(req.body.undo ?? '')) })));
  app.post('/api/clear', route(async (req, res) => {
    await sources.clear();
    res.json({ ok: true });
  }));
  // Everything you have added to your images, in a file you can keep.
  function exportRows() {
    const collectionsOf = (id) => store.collections.filter((c) => c.imageIds.includes(id)).map((c) => c.name);
    return store.images.map((image) => ({
      id: image.id, name: image.originalName, path: store.imagePath(image), width: image.width ?? null, height: image.height ?? null,
      format: image.metadata?.format ?? null, modified: image.metadata?.modifiedAt ?? null,
      description: store.descriptions[image.id]?.text ?? '', attributes: store.tagsOf(image.id), text: store.cache.readings[image.id]?.text ?? '',
      colours: image.localAnalysis?.color?.families ?? [], collections: collectionsOf(image.id), marked: Boolean(image.marked),
      notes: store.notesOf(image.id).map(({ x, y, text }) => ({ x, y, text })),
    }));
  }
  // A quote in front keeps a spreadsheet from running a cell as a formula: names
  // and words found in an image can start like one.
  const csvCell = (value) => {
    const said = Array.isArray(value) ? value.join('; ') : String(value ?? ''), text = /^[=+\-@\t\r]/.test(said) ? `'${said}` : said;
    return text !== said || /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  app.get('/api/export', route((req, res) => {
    const rows = exportRows();
    const stamp = new Date().toISOString().slice(0, 10);
    if (req.query.format === 'json') {
      res.set('Content-Disposition', `attachment; filename="kiyoku-${stamp}.json"`).json({ exportedAt: new Date().toISOString(), version, images: rows, collections: store.collections.map(({ name, brief = '', imageIds }) => ({ name, brief, images: imageIds })) });
      return;
    }
    const columns = ['id', 'name', 'path', 'width', 'height', 'format', 'modified', 'description', 'attributes', 'text', 'colours', 'collections', 'marked', 'notes'];
    const lines = [columns.join(','), ...rows.map((row) => columns.map((column) => csvCell(column === 'notes' ? row.notes.map((note) => note.text) : row[column])).join(','))];
    res.set('Content-Disposition', `attachment; filename="kiyoku-${stamp}.csv"`).type('text/csv').send(`${lines.join('\n')}\n`);
  }));
  app.post('/api/dedupe', route((req, res) => {
    // Exact duplicates share derived content; preserve per-location human data.
    const hashes = new Map();
    for (const image of store.images) if (image.hash) hashes.set(image.hash, [...(hashes.get(image.hash) ?? []), image.id]);
    res.json({ removed: 0, groups: [...hashes.values()].filter((ids) => ids.length > 1), message: 'Exact duplicates share thumbnails. Their source locations and human organization are retained.' });
  }));
  app.all('/mcp', route(offer(agents, version)));
  ai?.routes(app, route);
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error instanceof multer.MulterError ? 413 : error.status ?? (error.code === 'ENOENT' ? 404 : error.code === 'EACCES' ? 403 : 400);
    res.status(status).json({ error: error instanceof multer.MulterError ? 'Upload limit exceeded. Use at most 500 images, 100 MiB each.' : error.message, details: error.details });
  });
  async function close() { for (const controller of folderSelections) controller.abort(); assets.stopping = true; await ready; const following = follower.close(); await missing.close(); await sources.close(); await following; await maintenance; await reader.close(); await ai?.close(); await assets.tail; events.close(); await rm(uploadDir, { recursive: true, force: true }); }
  return { app, store, config, ready, assets, sources, missing, follower, reader, access, events, settings, agents, ai, close };
}
