// Reads each image on this computer: the text in it, and whether it is a
// screenshot or shows a person. It starts by itself, newest image first, one
// small batch at a time, and only reads an image again if its file changes.
const BATCH = 24;
const TRIES = 2; // the second is at the next start
const DOUBT_AFTER = 5; // failures in a row
const PREVIEW = 800; // the longest side of a preview
const SMALLEST = 3; // Apple's recognition refuses anything thinner, in pixels
const BROKEN = 'Local image analysis failed. Other features are unaffected.';
const UNSAVED = 'Unable to save analysis results. Check your available disk space.';
const AWAY = new Set(['waiting', 'refused', 'offline', 'gone', 'removed']);
const key = ({ id, revision }) => `${id}:${revision ?? 1}`;
const tooSmall = ({ width = PREVIEW, height = PREVIEW }) => Math.min(width, height) * Math.min(1, PREVIEW / Math.max(width, height)) < SMALLEST;

export function createReader({ store, assets, events, recognise = null, on = () => true, batch = BATCH, settleMs = 1000 }) {
  const failedNow = new Set(); // not tried again until the next start
  let unopened = new Set(); // originals that could not be opened; the next nudge tries them
  let active = null, timer = null, stop = null, problem = null, closed = false;

  function pending() {
    const away = new Set(store.cache.sources.filter((source) => AWAY.has(source.status)).map((source) => source.id));
    return store.images.filter((image) => {
      if (image.availability !== 'available' || !image.thumbnail || away.has(image.sourceId) || failedNow.has(key(image)) || unopened.has(image.id)) return false;
      const reading = store.cache.readings[image.id];
      return !reading || reading.revision !== (image.revision ?? 1) || (reading.failed > 0 && reading.failed < TRIES);
    }).sort((a, b) => b.addedAt.localeCompare(a.addedAt));
  }

  async function run(signal) {
    let doubtful = []; // failures that may be the Mac's fault, not the image's
    const save = (readings) => {
      for (const entry of readings) if (entry.failed) failedNow.add(key(entry));
      try { if (readings.length) store.saveReadings(readings); } catch { problem = UNSAVED; }
    };
    while (!signal.aborted && on()) {
      const images = pending().filter((image) => !doubtful.some((entry) => entry.id === image.id)).slice(0, batch);
      if (!images.length) break;
      const items = [], keep = [];
      for (const image of images) {
        if (tooSmall(image)) { keep.push({ id: image.id, revision: image.revision ?? 1 }); continue; }
        const original = await assets.assetFile(image.id);
        if (original) items.push({ id: image.id, revision: image.revision ?? 1, original, preview: await assets.assetFile(image.id, 'thumbnail') });
        else unopened.add(image.id);
      }
      const results = items.length ? await recognise(items.map(({ id, original, preview }) => ({ id, original, preview })), { signal }) : [];
      const asked = new Map(items.map((item) => [item.id, item]));
      for (const { id, text, tags, error } of results) {
        const { revision } = asked.get(id);
        // A file or folder that has gone since is left for later instead.
        if (error && !await assets.assetFile(id)) { unopened.add(id); continue; }
        if (error) { doubtful.push({ id, revision, failed: true }); continue; }
        keep.push(...doubtful.splice(0), { id, revision, text, tags });
      }
      // Is it these images, or this Mac? Kiyoku made the preview itself, so a
      // Mac that can read that is fine.
      if (doubtful.length >= DOUBT_AFTER && !signal.aborted) {
        const { id } = doubtful.at(-1), preview = await assets.assetFile(id, 'thumbnail');
        const [answer] = await recognise([{ id, original: preview, preview }], { signal });
        if (answer && !answer.error) keep.push(...doubtful.splice(0));
        else if (!signal.aborted) { problem = BROKEN; doubtful = []; }
      }
      if (items.length && !results.length && !signal.aborted) problem = BROKEN;
      save(keep);
      events.broadcast('reading:changed');
      if (problem) return;
    }
    if (doubtful.length && !signal.aborted) {
      save(doubtful);
      events.broadcast('reading:changed');
    }
  }

  // Called whenever there may be something new to read. Settling first lets a
  // burst of new images count as one.
  function nudge() {
    if (!recognise || closed) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (problem === UNSAVED) problem = null; // there may be space again
      if (active || problem || !on()) return;
      unopened = new Set();
      if (!pending().length) return;
      const controller = new AbortController(); stop = () => controller.abort();
      active = run(controller.signal).catch(() => { problem = BROKEN; }).finally(() => { active = null; stop = null; events.broadcast('reading:changed'); });
    }, settleMs);
    timer.unref?.();
  }
  // The switch in Settings. Turning it on is also how to try again.
  function switched() { if (on()) { problem = null; nudge(); } else stop?.(); }
  function snapshot() {
    const left = recognise && on() && !problem ? pending().length : 0;
    // Images that could not be read, or whose files are away.
    const failed = unopened.size + store.images.filter((image) => {
      const reading = store.cache.readings[image.id];
      return reading?.failed && reading.revision === (image.revision ?? 1);
    }).length;
    return { on: on(), left, failed, problem };
  }
  async function close() { closed = true; clearTimeout(timer); stop?.(); await active; }

  return { nudge, switched, snapshot, close, get busy() { return Boolean(active); } };
}
