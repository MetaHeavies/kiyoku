// App orchestration: state, SSE wiring, scope, sort, drops and uploads.
// What is searched and filtered lives in search.js.
// Exposes window.App.
(function () {
  'use strict';

  const state = {
    images: [],
    descriptions: {},
    labels: {},
    busy: null,
    collections: [],
    costUsd: 0,
  };

  let activeCollection = null; // collection id, MARKED, or null = whole library
  // A built-in lens over everything marked for deletion. It sits beside the
  // real collections but is derived from the images, never stored.
  const MARKED = '__marked';
  // Images whose file is not where it was. Also derived.
  const MISSING = '__missing';
  // Near-duplicates: sets of images that look the same shot, from the
  // thumbnails' perceptual hashes. Also derived, refetched with the state.
  const NEAR = '__near';
  let nearSets = [];
  const nearIndex = new Map(); // imageId -> its set
  // Dominant colours arrive from grid.js as tile images decode.
  state.colors = {};

  const emptyEl = document.getElementById('empty-state');
  const fileInput = document.getElementById('file-input');
  const dropzone = document.getElementById('dropzone');

  // --- rendering ---

  // The chosen sort survives a reload — coming back to a differently ordered
  // library reads as the grid rearranging itself for no reason.
  const SORT_MODES = ['similar', 'largest', 'date', 'name', 'color'];
  let sortMode = SORT_MODES.includes(localStorage.getItem('sort'))
    ? localStorage.getItem('sort')
    : null;

  // Nothing chosen yet: largest-first. Masonry settles cleanest when the big
  // shapes are placed before the small ones fill in around them.
  // Words or a colour ask a question, so the best answers lead until another
  // order is picked. That pick lasts as long as the question does.
  let askedSort = null;
  const asking = () => Boolean(Search.phrase()) || Search.colours().size > 0;
  function currentSort() {
    return asking() ? askedSort ?? 'match' : sortMode ?? 'largest';
  }

  // "Similar" puts images with the same first attribute, the kind of image,
  // side by side, so an image moves to its kind as its attributes arrive.
  function sortImages(images) {
    const best = currentSort() === 'match';
    const mode = best ? sortMode ?? 'largest' : currentSort();
    const arr = [...images];
    // By relevance, a chosen colour is the question: the purest, most colour-committed images lead, fading toward the ones
    // that merely lean that way. Ties break on hue so near-equal strengths
    // still walk the range smoothly rather than jittering.
    const chosen = Search.colours();
    if (best && chosen.size > 0) {
      const share = (img) => {
        const c = state.colors[img.id];
        return c?.shares ? Math.max(0, ...c.shares.filter((entry) => chosen.has(entry.family)).map((entry) => entry.share)) : (c?.strength ?? -1);
      };
      arr.sort((a, b) => share(b) - share(a) || (state.colors[a.id]?.h ?? 0) - (state.colors[b.id]?.h ?? 0));
      return arr;
    }
    if (mode === 'name') {
      arr.sort((a, b) => a.originalName.localeCompare(b.originalName));
    } else if (mode === 'largest') {
      // Pixel area, not file size: it is the shape on screen that reads as
      // "big", and a heavily compressed 4K photo is not a small image.
      const area = (img) => (img.width ?? 0) * (img.height ?? 0);
      arr.sort((a, b) => area(b) - area(a) || a.originalName.localeCompare(b.originalName));
    } else if (mode === 'date') {
      arr.sort((a, b) => b.addedAt.localeCompare(a.addedAt));
    } else if (mode === 'color') {
      // Rainbow: chromatic images by hue, then strongest first within the same
      // hue; neutrals at the end from light to dark. Unmeasured images last.
      const key = (img) => {
        const c = state.colors[img.id];
        if (!c) return [3, 0, 0];
        if (c.h < 0) return [2, 0, -(c.strength ?? 0)];
        return [1, c.h, -(c.strength ?? 0)];
      };
      arr.sort((a, b) => {
        const ka = key(a);
        const kb = key(b);
        return ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2];
      });
    } else if (mode === 'similar') {
      // Images sharing a leading attribute sit together, the most common
      // first. Filing puts what the image is first, so the grid bands into
      // screenshots, photos, mockups and so on.
      const counts = new Map();
      for (const img of arr) {
        const lead = attributesOf(img.id)[0];
        if (lead) counts.set(lead, (counts.get(lead) ?? 0) + 1);
      }
      const key = (img) => attributesOf(img.id)[0] ?? null;
      arr.sort((a, b) => {
        const ka = key(a);
        const kb = key(b);
        if (ka === kb) return 0;
        if (ka === null) return 1;
        if (kb === null) return -1;
        return counts.get(kb) - counts.get(ka) || ka.localeCompare(kb);
      });
    }
    return arr;
  }

  // Attributes: one flat list of words per image. A list the user edited is
  // stored as their labels and wins; otherwise the filed tags are read as
  // plain names, the old group first. Groups and categories never reach the UI.
  // An image's attributes: the list a run gave it, or the one set by
  // hand, and the tags added to many images at once. Until there is a list,
  // what this Mac found stands in for it.
  function attributesOf(imageId) {
    const list = state.labels?.[imageId]?.values ?? state.readings?.[imageId]?.tags ?? [];
    const out = state.ruledOut?.[imageId], all = [...new Set([...list, ...(state.added?.[imageId] ?? [])])];
    return out ? all.filter((name) => !out.includes(name.toLowerCase())) : all;
  }
  const textIn = (imageId) => state.readings?.[imageId]?.text ?? '';
  // Why a folder cannot be read yet, if it cannot.
  const folderProblem = (source) => ({ waiting: 'Awaiting permission', refused: 'Folder access denied by macOS', offline: 'Not connected', gone: 'Folder not found' })[source?.status] ?? '';
  // Rebuilds a list without losing the place of someone using the keyboard.
  function rebuild(list, items) {
    const held = list.contains(document.activeElement) ? document.activeElement.getAttribute('aria-label') : null;
    list.replaceChildren(...items);
    if (held) [...list.querySelectorAll('button')].find((button) => button.getAttribute('aria-label') === held)?.focus();
  }
  // Every attribute in use, most common first.
  // Counted again only when the library changed; every key press asks for it.
  let counted = null;
  function allAttributes() {
    const from = [state.labels, state.readings, state.added, state.ruledOut, state.images, state.images.length];
    if (counted?.from.every((part, i) => part === from[i])) return counted.list;
    const list = countAttributes();
    counted = { from, list };
    return list;
  }
  function countAttributes() {
    const counts = new Map();
    for (const img of state.images) for (const name of attributesOf(img.id)) counts.set(name, (counts.get(name) ?? 0) + 1);
    return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }
  // One readable sentence. Older descriptions are labelled sections; their
  // GIST line is the sentence.
  function descriptionOf(imageId) {
    const text = state.descriptions[imageId]?.text?.trim();
    if (!text) return '';
    const gist = text.split('\n').find((line) => line.startsWith('GIST:'));
    return gist ? gist.slice(5).trim() : text;
  }

  // Collection scope: a hard lens — outside the active collection nothing
  // exists, for filters and facet counts alike.
  function collectionSet() {
    if (!activeCollection) return null;
    if (activeCollection === MARKED) return new Set(state.images.filter((image) => image.marked).map((image) => image.id));
    if (activeCollection === MISSING) return new Set(state.images.filter((image) => image.missing).map((image) => image.id));
    if (activeCollection === NEAR) return new Set(nearIndex.keys());
    const c = state.collections.find((x) => x.id === activeCollection);
    return c ? new Set(c.imageIds) : null;
  }

  function visibleImageIds() {
    const reviewing = window.Similar?.reviewing() ?? window.Look?.reviewing();
    if (reviewing) return reviewing;
    const found = Search.find(Search.inView());
    const sorted = sortImages(found.images);
    // Each near-duplicate set stays together, closest sets first.
    if (activeCollection === NEAR) sorted.sort((a, b) => nearSets.indexOf(nearIndex.get(a.id)) - nearSets.indexOf(nearIndex.get(b.id)));
    return Search.rank(sorted, found, { best: currentSort() === 'match' }).map((img) => img.id);
  }

  function renderGrid() {
    Grid.setImages(state.images);
    Grid.setVisible(visibleImageIds());
    emptyEl.hidden = state.images.length > 0;
  }

  // --- scope: everything, one collection, or the images marked for deletion ---

  function scopeName() {
    if (activeCollection === MARKED) return 'Marked for deletion';
    if (activeCollection === MISSING) return 'Missing files';
    if (activeCollection === NEAR) return 'Near-duplicates';
    return state.collections.find((c) => c.id === activeCollection)?.name ?? 'All images';
  }
  function setScope(id) {
    activeCollection = id;
    applyFilters();
  }
  // The rows above the collections: Kiyoku's own, which fill themselves and
  // cannot be renamed or deleted. They are always there, even when empty, but
  // for Missing files, which shows only while something is wrong.
  const markedCount = () => state.images.filter((image) => image.marked).length;
  function views() {
    const rows = [
      { id: null, name: 'All images', count: state.images.length },
      { id: NEAR, name: 'Near-duplicates', count: nearIndex.size },
      { id: MARKED, name: 'Marked for deletion', count: markedCount(), menu: 'marked' },
    ];
    const missing = state.images.filter((image) => image.missing).length;
    if (missing || activeCollection === MISSING) rows.push({ id: MISSING, name: 'Missing files', count: missing, menu: 'missing' });
    return rows;
  }
  // The name in the Library button fades out when it does not fit, and then
  // the whole of it shows on hover.
  function fitName() {
    const label = document.getElementById('scope-label'), long = !label.hidden && label.scrollWidth > label.clientWidth;
    label.toggleAttribute('data-long', long);
    label.parentElement.title = long ? label.textContent : '';
  }
  new ResizeObserver(fitName).observe(document.getElementById('scope-label'));

  function renderScope() {
    // A deleted collection falls back to everything. The marked view stays,
    // even once nothing in it is marked, so unmarking never moves you.
    if (activeCollection && ![MARKED, MISSING, NEAR].includes(activeCollection) && !state.collections.some((c) => c.id === activeCollection)) activeCollection = null;
    const label = document.getElementById('scope-label');
    label.textContent = scopeName();
    label.hidden = !activeCollection; // Library alone means everything
    const scope = collectionSet();
    document.getElementById('scope-count').textContent = `(${(scope ? scope.size : state.images.length).toLocaleString()})`;
    fitName();
    dispatchEvent(new Event('app:rendered'));
  }

  // --- sort ---

  const SORT_LABELS = { match: 'Relevance', similar: 'Similar', largest: 'Largest', date: 'Newest', name: 'Name', color: 'Colour' };
  const sortBy = document.getElementById('sort-by');
  function renderSort() {
    if (!asking()) askedSort = null;
    const modes = [...(asking() ? ['match'] : []), ...SORT_MODES].filter((mode) => !(mode === 'similar' && !state.images.some((img) => attributesOf(img.id).length)));
    // Redrawn only when the choices change, so an open list is left alone.
    if ([...sortBy.options].map((option) => option.value).join() !== modes.join()) sortBy.replaceChildren(...modes.map((mode) => new Option(SORT_LABELS[mode], mode)));
    sortBy.value = currentSort();
  }
  sortBy.addEventListener('change', () => {
    if (asking()) askedSort = sortBy.value;
    else { sortMode = sortBy.value; localStorage.setItem('sort', sortMode); }
    Grid.setVisible(visibleImageIds());
  });

  function renderFilters() {
    renderScope();
    renderSort();
    Search.render();
  }
  function applyFilters() {
    window.Similar?.leave();
    renderFilters();
    Grid.setVisible(visibleImageIds());
    Search.announce();
  }

  function showMarked(on) {
    setScope(on ? MARKED : null);
  }

  // One place for a change of marks, whoever made it (detail panel, select
  // mode, another tab via the server). The marked view re-filters at once.
  function applyMarked(imageIds, marked) {
    const ids = new Set(imageIds);
    for (const image of state.images) if (ids.has(image.id)) image.marked = marked;
    for (const id of ids) Grid.setMarked(id, marked);
    renderMarks();
    renderScope();
    if (activeCollection === MARKED) { Search.renderResults(); Grid.setVisible(visibleImageIds()); }
  }

  // Takes images out of Kiyoku, straight away and with an undo. `request` asks
  // the server for it. The files themselves stay where they are.
  async function takeOut(request) {
    const { removed, undo } = await request();
    await refresh();
    Toaster.message(`${removed.toLocaleString()} image${removed === 1 ? '' : 's'} removed`, { label: 'Undo', run: async () => {
      try { await Api.restoreImages(undo); await refresh(); } catch (error) { Toaster.message(error.message); }
    } });
  }

  // Tiles show their marks, and a failed image keeps its red tile.
  function renderMarks() {
    for (const img of state.images) { Grid.setMarked(img.id, Boolean(img.marked)); Grid.setMissing(img.id, Boolean(img.missing)); Grid.setNotes(img.id, notesOf(img.id).length); }
    for (const img of state.images) if (img.stages?.attributes?.status === 'error') Grid.setTileState(img.id, 'error');
  }

  function renderAll() {
    // The filters first: a note above the grid moves where it starts.
    renderFilters();
    renderGrid();
    const auto = state.intelligence?.status;
    if (auto?.state === 'limit') Activity.limit(auto.waiting);
    renderMarks();
  }

  async function loadNear() {
    const { clusters = [] } = await Api.nearDuplicates().catch(() => ({}));
    nearSets = clusters.map((cluster) => cluster.ids);
    nearIndex.clear();
    for (const set of nearSets) for (const id of set) nearIndex.set(id, set);
  }
  // The other images in this image's near-duplicate set.
  const nearTo = (imageId) => (nearIndex.get(imageId) ?? []).filter((id) => id !== imageId);

  // Notes show at once when they change here. What set out from the server
  // before that would bring the old ones back.
  let notesChanged = 0;
  const notesOf = (imageId) => state.notes?.[imageId] ?? [];
  function setNotes(imageId, notes) {
    notesChanged++;
    state.notes = { ...state.notes, [imageId]: notes };
    Grid.setNotes(imageId, notes.length);
    dispatchEvent(new Event('notes:changed'));
  }

  async function refresh() {
    const before = notesChanged;
    const [next] = await Promise.all([Api.getState(), loadNear()]);
    if (before !== notesChanged) delete next.notes;
    Object.assign(state, next);
    renderAll();
    dispatchEvent(new Event('library:state'));
  }

  // --- uploads ---

  fileInput.addEventListener('change', async () => {
    if (fileInput.files.length > 0) {
      const files = [...fileInput.files];
      fileInput.value = '';
      await Activity.upload(files);
    }
  });

  // Only files from outside: an image dragged from this page also calls itself
  // a file, but it is in the library already.
  let ownDrag = false;
  document.addEventListener('dragstart', () => { ownDrag = true; });
  document.addEventListener('dragend', () => { ownDrag = false; });
  const bringsFiles = (e) => !ownDrag && e.dataTransfer.types.includes('Files');

  let dragDepth = 0;
  document.addEventListener('dragenter', (e) => {
    e.preventDefault();
    if (!bringsFiles(e)) return;
    dragDepth += 1;
    dropzone.hidden = false;
  });
  document.addEventListener('dragleave', (e) => {
    if (!bringsFiles(e)) return;
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropzone.hidden = true;
  });
  document.addEventListener('dragover', (e) => e.preventDefault());
  document.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    dropzone.hidden = true;
    if (!bringsFiles(e)) return;
    const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/'));
    if (files.length > 0) await Activity.upload(files);
  });

  // --- adding images ---

  // A folder: the native chooser where the host has one, otherwise Settings,
  // where a path can be typed.
  async function addFolder() {
    Popovers.close(document.getElementById('add-menu'));
    if (!state.capabilities?.folderPicker) { window.Settings?.open('library'); return; }
    try {
      const result = await Api.post('/api/sources/choose');
      if (!result.cancelled) { Activity.folderAdded(result); await refresh(); }
    } catch (error) { Activity.fail(error.message); }
  }
  document.getElementById('add-folder').addEventListener('click', addFolder);
  document.getElementById('add-images').addEventListener('click', () => { Popovers.close(document.getElementById('add-menu')); fileInput.click(); });
  document.getElementById('empty-add-folder').addEventListener('click', addFolder);

  // --- server events: the grid settles progressively, image by image ---

  // The page's files changed while this window was open, so it loads again.
  // Not from under someone typing: then it waits until they leave the field.
  let build = null;
  function newBuild(now) {
    build ??= now;
    if (build === now) return;
    if (window.Notes?.unsaved() || window.Brief?.unsaved()) { setTimeout(() => newBuild(now), 1000); return; }
    const field = document.activeElement;
    if (field?.matches('input, textarea') && field.value) field.addEventListener('blur', () => location.reload(), { once: true });
    else location.reload();
  }

  const events = Api.listen({
    build: newBuild,
    'sources:adding': (payload) => Activity.adding(payload),
    'image:added': ({ image }) => {
      Activity.arrived(image.id);
      if (!state.images.some((entry) => entry.id === image.id)) state.images.push(image);
      refreshSoon();
    },
    'describe:phase': ({ total, imageIds }) => {
      Activity.tagging(total);
      for (const id of imageIds ?? []) Grid.setTileState(id, 'queued');
    },
    'describe:start': ({ imageId }) => Grid.setTileState(imageId, 'describing'),
    'describe:done': (payload) => {
      const { imageId, done, total } = payload;
      Grid.setTileState(imageId, null);
      Grid.flash(imageId, 'rgba(232, 167, 12, 0.4)');
      Activity.tagged(done, total);
      refreshSoon();
      Detail.refreshIfOpen(imageId);
    },
    'describe:error': ({ imageId, error }) => {
      Grid.setTileState(imageId, 'error');
      const img = state.images.find((i) => i.id === imageId);
      if (img) img.describeError = error;
      renderMarks();
    },
    'describe:complete': () => { Activity.rested(); refreshSoon(); },
    'pipeline:phase': ({ phase }) => {
      state.busy = phase === 'idle' ? null : phase;
      if (phase === 'idle') { Activity.rested(); Grid.setConsidering(false); }
      dispatchEvent(new Event('classification-state'));
    },
    'state:cleared': () => location.reload(),
    'library:changed': () => refreshSoon(),
    'sources:changed': () => refreshSoon(),
    'runs:changed': () => refreshSoon(),
    'reading:changed': () => refreshSoon(),
    'collections:changed': () => refresh(),
    'settings:changed': () => refresh(),
    'image:marked': ({ imageId, marked }) => applyMarked([imageId], marked),
    'images:marked': ({ imageIds, marked }) => applyMarked(imageIds, marked),
    'pipeline:error': ({ error }) => {
      Grid.setConsidering(false);
      Activity.fail(`Attributes stopped: ${error}`);
    },
  });

  // After a dropped connection or a restart, catch up on what was missed.
  events.addEventListener('error', () => events.addEventListener('open', refreshSoon, { once: true }));

  // Debounced full-state refresh so bursts of per-image events do not
  // hammer the server.
  let refreshTimer = null;
  function refreshSoon() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(refresh, 800);
  }

  // --- boot ---

  // A press selects the image, which Details follows, and a second one opens
  // it. A finger opens it straight away. In select mode presses choose; see
  // select.js.
  Grid.init(document.getElementById('grid'), {
    click: (imageId, options) => {
      if (window.Select?.active) Select.activate(imageId, options);
      else if (options.touch) Detail.open(imageId);
      else Current.set(imageId);
    },
    open: (imageId) => { if (!window.Select?.active) Detail.open(imageId); },
  });
  // Colours trickle in as tile images decode — batch the re-renders.
  let colorTimer = null;
  function setColor(imageId, color) {
    state.colors[imageId] = color;
    clearTimeout(colorTimer);
    colorTimer = setTimeout(() => {
      renderFilters();
      if (currentSort() === 'color' || Search.colours().size > 0) {
        Grid.setVisible(visibleImageIds());
      }
    }, 250);
  }

  window.App = { state, events, refresh, visibleIds: visibleImageIds, scope: () => activeCollection, scopeSet: collectionSet, applyFilters, renderSort, setColor, applyMarked, takeOut, showMarked, setScope, views, markedCount, showingMarked: () => activeCollection === MARKED, showingMissing: () => activeCollection === MISSING, nearTo, attributesOf, allAttributes, textIn, notesOf, setNotes, folderProblem, rebuild, coloursOf: Search.coloursOf, showDuplicates: Search.showDuplicates, descriptionOf };
  // Only once every script is in: the panels and the rest draw themselves from
  // what this announces, and those still loading would miss it.
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => refresh(), { once: true }); else refresh();
})();
