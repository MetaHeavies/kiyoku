import path from 'node:path';

// One picture is one image in the library, however many folders hold it. The
// image is at one of its files; the others are its copies, remembered by place
// so that they are not read again at every look. When the image's own file goes
// or its drive is away, a copy takes over with everything said about the image.
const OUT = ['offline', 'gone', 'refused', 'removed'];
const numberless = (signature) => signature?.split(':').slice(2).join(':'); // size and time, without the drive's and the file's number

export function createCopies(store) {
  const sourceOf = (id) => store.cache.sources.find((source) => source.id === id);
  const live = (id) => (sourceOf(id)?.status ?? 'removed') !== 'removed';
  const reachable = (id) => !OUT.includes(sourceOf(id)?.status ?? 'removed');
  const save = () => { store._save('images'); store._save('copies'); };
  const byHash = (fits) => Map.groupBy(Object.entries(store.cache.copies).filter(([, copy]) => fits(copy.sourceId)), ([, copy]) => copy.hash);

  function note(file, { sourceId, hash, signature }) { store.cache.copies[file] = { sourceId, hash, signature }; store._save('copies'); }
  // The place an image leaves is a copy from then on, unless its file has gone.
  function leave(image) {
    if (image.ownership === 'referenced' && !image.missing && !image.missingSince && live(image.sourceId)) note(image.sourcePath, { sourceId: image.sourceId, hash: image.hash, signature: image.sourceSignature });
  }
  // The image this unchanged file is a copy of.
  function imageAt(file, signature) {
    const copy = store.cache.copies[file];
    return copy && numberless(copy.signature) === numberless(signature) ? store.findByHash(copy.hash) ?? null : null;
  }
  function takeOver(image, file, { sourceId, signature }) {
    leave(image);
    delete store.cache.copies[file];
    const [dev, ino] = signature.split(':');
    Object.assign(image, { sourceId, sourcePath: file, sourceSignature: signature, fileKey: `${dev}:${ino}`, originalName: path.basename(file), availability: reachable(sourceId) ? 'available' : 'unavailable', missing: undefined, missingSince: undefined, missingAsked: undefined, missingKept: undefined });
    save();
  }
  // Copies step in for these images, best place first. Says which had none.
  function standIn(images, order, fits = reachable) {
    if (!images.length) return;
    const all = byHash(fits);
    for (const image of images) {
      const [best] = (all.get(image.hash) ?? []).toSorted(([a], [b]) => order(image)(a, b));
      if (best) takeOver(image, ...best);
    }
  }
  // Two entries for one picture become one. The older keeps its place if its
  // file is there. It is marked for deletion only if both were.
  function merge(a, b) {
    const [older, newer] = a.addedAt <= b.addedAt ? [a, b] : [b, a], there = (image) => image.availability === 'available';
    const [live, other] = there(newer) && !there(older) ? [newer, older] : [older, newer], marked = Boolean(older.marked && newer.marked);
    const { missing, missingSince, missingAsked } = live;
    leave(other);
    const kept = store.mergeImages(other.id, live.id);
    Object.assign(kept, { marked, ...(missing || missingSince ? { missing, missingSince, missingAsked } : {}) });
    save();
    return kept;
  }
  // Libraries from before could hold a picture more than once. An image whose
  // reconnection was undone was kept apart by hand, so it stays apart.
  function tidy() {
    const same = Map.groupBy(store.images.filter((image) => image.hash && !image.missingKept), (image) => image.hash);
    return store.transaction(() => {
      let merged = 0;
      for (const images of same.values()) if (images.length > 1) { images.reduce(merge); merged += images.length - 1; }
      return merged;
    });
  }
  // After a full look at a folder: what is no longer there is no copy.
  function prune(sourceId, there) {
    const own = new Set(store.images.map((image) => image.sourcePath)); let changed = false;
    for (const [file, copy] of Object.entries(store.cache.copies)) if (copy.sourceId === sourceId && (own.has(file) || !there(file))) { delete store.cache.copies[file]; changed = true; }
    if (changed) store._save('copies');
  }
  const of = (sourceId) => Object.entries(store.cache.copies).filter(([, copy]) => copy.sourceId === sourceId).map(([file]) => file);
  // Where else these images are: [source, file].
  function elsewhere(images) {
    const all = byHash(live);
    return images.flatMap((image) => (all.get(image.hash) ?? []).map(([file, { sourceId }]) => [sourceOf(sourceId), file]));
  }
  function move(sourceId, moved) {
    store.cache.copies = Object.fromEntries(Object.entries(store.cache.copies).map(([file, copy]) => [copy.sourceId === sourceId ? moved(file) : file, copy]));
    store._save('copies');
  }
  // A folder leaves the library: its images stay where another folder has them.
  function release(sourceId, order) {
    for (const file of of(sourceId)) delete store.cache.copies[file];
    standIn(store.images.filter((image) => image.sourceId === sourceId), order, live);
    for (const file of of(sourceId)) delete store.cache.copies[file];
    store._save('copies');
  }
  function clear() { store.cache.copies = {}; store._save('copies'); }
  return { note, leave, imageAt, takeOver, standIn, merge, tidy, prune, of, elsewhere, move, release, clear };
}
