import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Generations } from './generations.js';

// A library stores referenced sources plus immutable JSON documents. One
// manifest publishes all changed concerns atomically.
//
// Libraries made by earlier versions also hold taxonomy, assignments,
// instructions and imports documents. Nothing reads them now; the manifest
// keeps pointing at them, so they stay on disk untouched.
const DEFAULTS = {
  images: [],
  descriptions: {},
  labels: {},
  added: {},
  readings: {},
  ruledOut: {},
  notes: {},
  collections: [],
  sources: [],
  copies: {},
  runs: [],
  cleanup: [],
  meta: { costUsd: 0 },
};

// What is kept beside each image, by its id.
const DETAILS = ['descriptions', 'labels', 'added', 'readings', 'ruledOut', 'notes'];
// Words as they are compared: single spaces, no capitals.
const plain = (name) => name.trim().replace(/\s+/g, ' ').toLowerCase();
const refuse = (message, status = 422) => { throw Object.assign(new Error(message), { status }); };
const MOST_NOTES = 100, LONGEST_NOTE = 1000;
// A place in an image, as a share of its width or height.
const share = (value) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : refuse('Say where in the image the note goes.'));
function noteText(value) {
  const text = typeof value === 'string' ? value.trim() : '';
  return text && text.length <= LONGEST_NOTE ? text : refuse(`Write a note of 1–${LONGEST_NOTE.toLocaleString('en')} characters.`);
}
const byAge = (a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0);
// The ids there are now, in the order they had. New ones follow.
function asBefore(order, now) {
  const all = new Set(now), before = new Set(order);
  return [...order.filter((id) => all.has(id)), ...[...all].filter((id) => !before.has(id))];
}

export class Store {
  // `collectionsRoot` comes from the host: the project directory for the web
  // build, Application Support for the desktop build. The store itself has
  // no opinion about where on disk it lives.
  constructor(collectionsRoot, collectionName, options = {}) {
    this.root = path.join(collectionsRoot, collectionName);
    this.imagesDir = path.join(this.root, 'images');
    this.stateDir = path.join(this.root, 'state');
    mkdirSync(this.imagesDir, { recursive: true });
    mkdirSync(this.stateDir, { recursive: true });
    this.generations = new Generations(this.stateDir, DEFAULTS, options);
    this.depth = 0;
    this.dirty = new Set();
    this.cache = this.generations.load();
    if (!this.generations.manifest) this.generations.commit(this.cache, Object.keys(DEFAULTS));
    // Each mutator is one publication unless it runs inside a transaction.
    for (const name of ['removeImages', 'restoreImages', 'setDescription', 'setLabels', 'setStage', 'setMarked',
      'createCollection', 'renameCollection', 'setBrief', 'deleteCollection', 'setCollectionMembership', 'addToCollection', 'passForCollection', 'addCost', 'addTag', 'removeTag', 'ruleOut', 'saveReadings', 'addNote', 'changeNote', 'removeNote', 'restoreNote']) {
      const method = this[name].bind(this);
      this[name] = (...args) => this.transaction(() => method(...args));
    }
  }

  transaction(fn) {
    if (this.depth) return fn();
    this.depth = 1;
    this.dirty = new Set();
    try {
      const result = fn();
      if (result?.then) throw new Error('Store transactions must be synchronous; stage I/O before publication.');
      if (this.dirty.size) this.generations.commit(this.cache, this.dirty);
      return result;
    } catch (error) {
      // Rollback reloads the last published generation. Outside a transaction
      // the cache always equals what is on disk, so this costs nothing until
      // something fails.
      this.cache = this.generations.load();
      throw error;
    } finally { this.depth = 0; this.dirty.clear(); }
  }

  _save(key) {
    if (this.depth) { this.dirty.add(key); return; }
    try { this.generations.commit(this.cache, [key]); }
    catch (error) { this.cache = this.generations.load(); throw error; }
  }

  // An image's attributes. A list set by hand has provenance "human" and is
  // never replaced by a run; a run's list records its model, prompt and the
  // file revision it looked at, which is how a later run finds stale lists.
  setLabels(imageId, labels, { kind = 'human', assetRevision, promptCompat, ...provenance } = {}) {
    if (!this.images.some((image) => image.id === imageId)) throw new Error('Unknown asset');
    if (!Array.isArray(labels) || labels.length > 100 || labels.some((name) => typeof name !== 'string' || !name.trim() || name.length > 100)) {
      const error = new Error('Use up to 100 nonempty attributes, each at most 100 characters.'); error.status = 422; throw error;
    }
    // Writing a word by hand is the last word on it.
    if (kind === 'human' && labels.some((name) => this.isRuledOut(imageId, name.trim()))) this._bringBack(imageId, labels.map(plain));
    const previous = this.cache.labels[imageId];
    // Taking back a tag that was added to many images, or that the Mac found,
    // is not an edit of the model's list: the image stays open to later runs.
    const own = previous?.values ?? [], extra = this.cache.added[imageId] ?? [], found = this.foundTags(imageId);
    const gone = this.tagsOf(imageId).filter((name) => !labels.includes(name));
    // Ruled out, so not in the list that was edited: kept, for Undo to bring back.
    const hidden = kind === 'human' ? [...own, ...extra].filter((name) => this.isRuledOut(imageId, name)) : [];
    if (kind === 'human' && (extra.length || found.length) && !gone.some((name) => own.includes(name)) && labels.every((name) => this.tagsOf(imageId).includes(name))) {
      const left = extra.filter((name) => labels.includes(name) || hidden.includes(name));
      if (left.length) this.cache.added[imageId] = left; else delete this.cache.added[imageId];
      this._save('added');
      if (gone.some((name) => found.includes(name))) {
        const reading = this.cache.readings[imageId];
        reading.off = [...new Set([...(reading.off ?? []), ...gone.filter((name) => found.includes(name))])];
        this._save('readings');
      }
      return previous ?? { values: [] };
    }
    this.cache.labels[imageId] = {
      values: [...new Set([...labels.map((name) => name.trim()), ...hidden])], provenance: { kind, ...provenance },
      ...(kind === 'human' ? {} : { assetRevision: assetRevision ?? this.images.find((image) => image.id === imageId)?.revision ?? 1, promptCompat }),
      revision: (previous?.revision ?? 0) + 1, updatedAt: new Date().toISOString(),
      history: [...(previous?.history ?? []), ...(previous ? [{ values: previous.values, updatedAt: previous.updatedAt }] : [])],
    };
    // Details edits the full list it shows, so that list replaces added tags.
    if (kind === 'human' && this.cache.added[imageId]) { delete this.cache.added[imageId]; this._save('added'); }
    this._save('labels');
    return this.cache.labels[imageId];
  }

  // Whether a person took this tag out of the image's list themselves.
  tookOff(imageId, name) {
    const own = this.cache.labels[imageId], has = (values) => values.some((value) => plain(value) === plain(name));
    return own?.provenance?.kind === 'human' && !has(own.values) && (own.history ?? []).some(({ values }) => has(values));
  }

  // Every attribute in use, most common first: the words a run offers the
  // model for reuse. What the Mac found is a guess, so it is left out.
  attributeVocabulary() {
    const counts = new Map();
    for (const id of new Set([...Object.keys(this.cache.labels), ...Object.keys(this.cache.added)])) for (const name of this.givenTags(id)) counts.set(name, (counts.get(name) ?? 0) + 1);
    return [...counts].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }

  // Tags added to many images at once are kept apart from the model's list, so
  // an image without one is still tagged and a later run never drops them.
  givenTags(imageId) {
    return [...new Set([...(this.cache.labels[imageId]?.values ?? []), ...(this.cache.added[imageId] ?? [])])].filter((name) => !this.isRuledOut(imageId, name));
  }
  // What the Mac found stands in only until there is a real list.
  foundTags(imageId) {
    const { tags = [], off = [] } = this.cache.labels[imageId] ? {} : this.cache.readings[imageId] ?? {};
    return tags.filter((name) => !off.includes(name) && !this.isRuledOut(imageId, name));
  }
  // Everything shown for an image. app.js puts the same list together.
  tagsOf(imageId) {
    return [...new Set([...this.foundTags(imageId), ...this.givenTags(imageId)])];
  }

  // What the Mac read in each image: { id, revision, text, tags }, or
  // { id, revision, failed: true }. One save for many images.
  saveReadings(readings) {
    for (const { id, revision, text = '', tags = [], failed } of readings) {
      const image = this.cache.images.find((entry) => entry.id === id);
      if (!image || (image.revision ?? 1) !== revision) continue; // removed or changed since
      const previous = this.cache.readings[id];
      this.cache.readings[id] = {
        revision, text, tags, ...(previous?.off ? { off: previous.off } : {}),
        ...(failed ? { failed: (previous?.revision === revision ? previous.failed ?? 0 : 0) + 1 } : {}),
      };
    }
    this._save('readings');
  }
  addTag(name, imageIds) {
    const tag = typeof name === 'string' ? plain(name) : '';
    if (!tag || tag.length > 100) { const error = new Error('Use a tag of 1–100 characters.'); error.status = 422; throw error; }
    for (const id of imageIds) this._bringBack(id, [tag]);
    const added = imageIds.filter((id) => !this.givenTags(id).includes(tag));
    for (const id of added) this.cache.added[id] = [...(this.cache.added[id] ?? []), tag];
    if (added.length) this._save('added');
    return added;
  }
  removeTag(name, imageIds) {
    for (const id of imageIds) {
      const left = (this.cache.added[id] ?? []).filter((tag) => tag !== name);
      if (left.length) this.cache.added[id] = left; else delete this.cache.added[id];
    }
    this._save('added');
  }

  // Someone said that these images are not what a search means. The words stop
  // finding them and are no longer shown as a tag, but nothing is deleted, so
  // taking it back restores everything. Reports which images changed.
  ruleOut(name, imageIds, out = true) {
    const words = typeof name === 'string' ? plain(name) : '';
    if (!words || words.length > 200) { const error = new Error('Use a search of 1–200 characters.'); error.status = 422; throw error; }
    const changed = imageIds.filter((id) => this.isRuledOut(id, words) !== out);
    for (const id of changed) {
      if (out) this.cache.ruledOut[id] = [...(this.cache.ruledOut[id] ?? []), words];
      else this._bringBack(id, [words]);
    }
    if (changed.length) this._save('ruledOut');
    return changed;
  }
  isRuledOut(imageId, name) { return Boolean(this.cache.ruledOut[imageId]?.includes(plain(name))); }
  _bringBack(imageId, words) {
    const before = this.cache.ruledOut[imageId], left = before?.filter((name) => !words.includes(name));
    if (!before || left.length === before.length) return;
    if (left.length) this.cache.ruledOut[imageId] = left; else delete this.cache.ruledOut[imageId];
    this._save('ruledOut');
  }

  // Notes on spots of an image, oldest first: their place in the list is their
  // number. Every change makes a new list, so that whoever kept the old one
  // can tell.
  notesOf(imageId) { return this.cache.notes[imageId] ?? []; }
  addNote(imageId, { x, y, text }) {
    const notes = this.notesOf(imageId), last = notes.at(-1);
    if (notes.length >= MOST_NOTES) refuse(`An image can hold ${MOST_NOTES} notes.`);
    // Always later than the one before, or two in one moment could swap.
    const createdAt = new Date(Math.max(Date.now(), last ? Date.parse(last.createdAt) + 1 : 0)).toISOString();
    const note = { id: randomUUID(), x: share(x), y: share(y), text: noteText(text), createdAt, updatedAt: createdAt };
    this._setNotes(imageId, [...notes, note]);
    return note;
  }
  changeNote(imageId, noteId, { x, y, text }) {
    const before = this._note(imageId, noteId);
    const note = {
      ...before, ...(x !== undefined && { x: share(x) }), ...(y !== undefined && { y: share(y) }),
      ...(text !== undefined && { text: noteText(text) }), updatedAt: new Date().toISOString(),
    };
    this._setNotes(imageId, this.notesOf(imageId).map((entry) => (entry === before ? note : entry)));
    return note;
  }
  removeNote(imageId, noteId) {
    const note = this._note(imageId, noteId);
    this._setNotes(imageId, this.notesOf(imageId).filter((entry) => entry !== note));
    return note;
  }
  restoreNote(imageId, { id, x, y, text, createdAt }) {
    const there = this.notesOf(imageId).find((entry) => entry.id === id);
    if (there) return there;
    if (typeof id !== 'string' || !id || typeof createdAt !== 'string' || Number.isNaN(Date.parse(createdAt))) refuse('That note can’t be put back.');
    const note = { id, x: share(x), y: share(y), text: noteText(text), createdAt: new Date(createdAt).toISOString(), updatedAt: new Date().toISOString() };
    this._setNotes(imageId, [...this.notesOf(imageId), note].sort(byAge));
    return note;
  }
  _note(imageId, noteId) { return this.notesOf(imageId).find((note) => note.id === noteId) ?? refuse('That note is gone.', 404); }
  _setNotes(imageId, notes) {
    if (notes.length) this.cache.notes[imageId] = notes; else delete this.cache.notes[imageId];
    this._save('notes');
  }

  // Images an attributes run should look at: no list yet, or a run's list
  // made from an older copy of the file or an incompatible prompt. A list set
  // by hand is never replaced.
  imagesNeedingAttributes(prompt) {
    return this.cache.images.filter((img) => {
      const own = this.cache.labels[img.id];
      if (img.availability !== 'available') return false;
      if (!own) return true;
      return own.provenance?.kind !== 'human' && (own.assetRevision !== (img.revision ?? 1) || own.promptCompat !== prompt.compat);
    });
  }

  setStage(imageId, task, result) {
    const image = this.images.find((entry) => entry.id === imageId);
    if (!image) return;
    image.stages ??= {};
    const previous = image.stages[task];
    image.stages[task] = { ...previous, ...result, attempts: (previous?.attempts ?? 0) + (result.status === 'running' ? 1 : 0), updatedAt: new Date().toISOString() };
    this._save('images');
  }

  // --- images ---

  get images() {
    return this.cache.images;
  }

  findByHash(hash) {
    return this.cache.images.find((image) => image.hash === hash);
  }

  imagePath(image) {
    return image.ownership === 'referenced' ? image.sourcePath : path.join(this.imagesDir, path.basename(image.filename));
  }

  // Removes image records and their derived state. Files are the caller's
  // job (the store does not know about thumbnails). Gives back what
  // restoreImages needs to undo it.
  removeImages(ids) {
    const gone = new Set(ids), { images, collections } = this.cache;
    const taken = {
      images: images.filter((image) => gone.has(image.id)), order: images.map((image) => image.id),
      details: DETAILS.map((key) => [key, [...gone].filter((id) => id in this.cache[key]).map((id) => [id, this.cache[key][id]])]),
      collections: collections.filter((entry) => entry.imageIds.some((id) => gone.has(id))).map(({ id, imageIds }) => ({ id, imageIds })),
    };
    this.cache.images = this.cache.images.filter((image) => !gone.has(image.id));
    for (const id of gone) for (const key of DETAILS) delete this.cache[key][id];
    for (const collection of this.cache.collections) collection.imageIds = collection.imageIds.filter((id) => !gone.has(id));
    for (const key of ['images', ...DETAILS, 'collections']) this._save(key);
    return taken;
  }

  // Puts removed images back where they were. Whatever else changed since
  // then stays: other images, and collections that were edited or deleted.
  restoreImages({ images, order, details, collections }) {
    const back = new Set(images.map((image) => image.id));
    const byId = new Map([...this.cache.images, ...images].map((image) => [image.id, image]));
    this.cache.images = asBefore(order, [...byId.keys()]).map((id) => byId.get(id));
    for (const [key, entries] of details) for (const [id, value] of entries) if (back.has(id)) this.cache[key][id] = value;
    for (const { id, imageIds } of collections) {
      const collection = this.cache.collections.find((entry) => entry.id === id);
      if (collection) collection.imageIds = asBefore(imageIds, [...collection.imageIds, ...imageIds.filter((entry) => back.has(entry))]);
    }
    for (const key of ['images', ...DETAILS, 'collections']) this._save(key);
  }

  // Two entries for one file become one: the older entry, at the place of the
  // file that exists, with the tags, collections and notes of both.
  mergeImages(goneId, liveId) {
    const [gone, live] = [goneId, liveId].map((id) => this.cache.images.find((image) => image.id === id));
    const [keep, drop] = gone.addedAt <= live.addedAt ? [gone, live] : [live, gone];
    const { labels, added, descriptions, readings, ruledOut, notes } = this.cache;
    const tags = [...new Set([...this.givenTags(keep.id), ...this.givenTags(drop.id)])];
    const revision = keep.revision ?? 1; // the content is the same, so what was found in one holds for the other
    const byHand = (id) => labels[id]?.provenance?.kind === 'human';
    if (labels[drop.id] && (!labels[keep.id] || (byHand(drop.id) && !byHand(keep.id)))) labels[keep.id] = { ...labels[drop.id], assetRevision: revision };
    const extra = tags.filter((tag) => !labels[keep.id]?.values.includes(tag));
    if (extra.length) added[keep.id] = extra; else delete added[keep.id];
    if (!descriptions[keep.id] && descriptions[drop.id]) descriptions[keep.id] = { ...descriptions[drop.id], assetRevision: revision };
    const out = [...new Set([...(ruledOut[keep.id] ?? []), ...(ruledOut[drop.id] ?? [])])];
    if (out.length) ruledOut[keep.id] = out;
    if (notes[drop.id]) notes[keep.id] = [...this.notesOf(keep.id), ...notes[drop.id]].sort(byAge);
    if (!readings[keep.id] && readings[drop.id]) readings[keep.id] = { ...readings[drop.id], revision };
    for (const collection of this.cache.collections) collection.imageIds = [...new Set(collection.imageIds.map((id) => (id === drop.id ? keep.id : id)))];
    const { sourceId, sourcePath, sourceSignature, fileKey, originalName, availability, ownership, marked } = live;
    Object.assign(keep, { sourceId, sourcePath, sourceSignature, fileKey, originalName, availability, ownership, marked });
    for (const key of ['missing', 'missingSince', 'missingAsked']) delete keep[key];
    this.removeImages([drop.id]);
    return keep;
  }

  setMarked(imageId, marked) {
    const image = this.cache.images.find((entry) => entry.id === imageId);
    if (!image) return;
    image.marked = marked;
    this._save('images');
  }

  // --- descriptions ---

  get descriptions() {
    return this.cache.descriptions;
  }

  setDescription(imageId, { text, model, promptVersion, promptCompat, provider, assetRevision }) {
    this.cache.descriptions[imageId] = {
      text, model, provider, assetRevision: assetRevision ?? this.images.find((image) => image.id === imageId)?.revision ?? 1,
      provenance: { kind: 'model', provider, model, promptVersion },
      history: [...(this.cache.descriptions[imageId]?.history ?? []), ...(this.cache.descriptions[imageId] ? [{ ...this.cache.descriptions[imageId], history: undefined }] : [])],
      promptVersion,
      promptCompat,
      createdAt: new Date().toISOString(),
    };
    this._save('descriptions');
  }

  // --- collections: hand-made sets, a lens over the same images ---

  get collections() {
    return this.cache.collections;
  }

  _collection(id) {
    const collection = this.cache.collections.find((entry) => entry.id === id);
    if (!collection) { const error = new Error('Unknown collection.'); error.status = 404; throw error; }
    return collection;
  }

  createCollection(name) {
    const collection = { id: randomUUID().slice(0, 8), name, imageIds: [], createdAt: new Date().toISOString(), usedAt: new Date().toISOString() };
    this.cache.collections.push(collection);
    this._save('collections');
    return collection;
  }

  renameCollection(id, name) {
    this._collection(id).name = name;
    this._save('collections');
  }

  // What a collection is for, in the person's own words.
  setBrief(id, value) {
    const collection = this._collection(id);
    if (typeof value !== 'string' || value.trim().length > LONGEST_NOTE) refuse(`Write a brief of up to ${LONGEST_NOTE.toLocaleString('en')} characters.`);
    const brief = value.trim();
    if (brief) collection.brief = brief; else delete collection.brief;
    this._save('collections');
    return brief;
  }

  deleteCollection(id) {
    this.cache.collections = this.cache.collections.filter((entry) => entry.id !== id);
    this._save('collections');
  }

  setCollectionMembership(collectionId, imageId, member) {
    const collection = this._collection(collectionId);
    const has = collection.imageIds.includes(imageId);
    if (member && !has) collection.imageIds.push(imageId);
    if (!member && has) collection.imageIds = collection.imageIds.filter((id) => id !== imageId);
    if (member) collection.usedAt = new Date().toISOString();
    this._save('collections');
  }

  // Adds many at once and reports which were new, so an undo removes only
  // those and leaves images that were already there.
  addToCollection(collectionId, imageIds) {
    const collection = this._collection(collectionId);
    const added = imageIds.filter((id) => !collection.imageIds.includes(id));
    collection.imageIds.push(...added);
    collection.usedAt = new Date().toISOString();
    this._save('collections');
    return added;
  }

  // Images turned down as similar to this collection, so they are not
  // suggested for it again.
  passForCollection(collectionId, imageIds, passed) {
    const collection = this._collection(collectionId), before = collection.passed ?? [];
    collection.passed = passed ? [...new Set([...before, ...imageIds])] : before.filter((id) => !imageIds.includes(id));
    this._save('collections');
  }

  // --- meta ---

  get meta() {
    return this.cache.meta;
  }

  addCost(usd) {
    if (usd == null || !Number.isFinite(usd)) {
      this.cache.meta.unpricedCalls = (this.cache.meta.unpricedCalls ?? 0) + 1;
    } else {
      this.cache.meta.costUsd = (this.cache.meta.costUsd ?? 0) + usd;
      // Spend per calendar month, for the monthly cap.
      const month = new Date().toISOString().slice(0, 7);
      this.cache.meta.monthlyUsd ??= {};
      this.cache.meta.monthlyUsd[month] = (this.cache.meta.monthlyUsd[month] ?? 0) + usd;
    }
    this._save('meta');
  }

  spentThisMonth() {
    return this.cache.meta.monthlyUsd?.[new Date().toISOString().slice(0, 7)] ?? 0;
  }
}
