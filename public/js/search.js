// Search: what is typed, the filters chosen beside it, and which images fit
// both. How well one image fits the words is worked out in match.js.
// Exposes window.Search.
(function () {
  'use strict';

  const selectedColors = new Set();
  const libraryFilters = {};
  let duplicateIds = null;
  let searchQuery = '';
  // What a plug-in found for a phrase, added after the images that match it by
  // themselves: { phrase, scores: Map of image id to probability }.
  let looked = null;

  const searchInput = document.getElementById('search-input');
  const phrase = () => searchQuery.trim().replace(/\s+/g, ' ');

  // By the longest side, so a tall screenshot counts like a wide one.
  function sizeOf({ width, height }) {
    const side = Math.max(width, height);
    return side < 1500 ? 'small' : side < 3000 ? 'medium' : 'large';
  }
  function matchesMetadata(image) {
    const f = libraryFilters; const date = image.metadata?.modifiedAt?.slice(0, 10) ?? image.addedAt.slice(0, 10);
    const shape = image.width === image.height ? 'square' : image.width > image.height ? 'landscape' : 'portrait';
    return (!duplicateIds || duplicateIds.has(image.id)) && (!f.format || image.metadata?.format === f.format) && (!f.orientation || shape === f.orientation) && (!f.source || (f.source === 'owned' ? image.ownership !== 'referenced' : image.sourceId === f.source)) && (!f.availability || image.availability === f.availability) && (!f.size || sizeOf(image) === f.size) && (!f.after || date >= f.after) && (!f.before || date <= f.before);
  }
  function setLibraryFilters(values) {
    for (const key of Object.keys(libraryFilters)) delete libraryFilters[key];
    for (const [key, value] of Object.entries(values)) if (value !== '' && value != null) libraryFilters[key] = value;
    duplicateIds = null; App.applyFilters();
  }
  // Exact duplicates found in Settings → Data show as a temporary filter.
  function showDuplicates(ids) {
    duplicateIds = ids?.length ? new Set(ids) : null;
    App.applyFilters();
  }

  const COLOR_ORDER = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'light', 'grey', 'dark'];
  const COLOR_SWATCH = {
    red: '#d0453e', orange: '#df8a3a', yellow: '#d4b83c', green: '#55a15c',
    teal: '#3f9f9a', blue: '#4a7bd4', purple: '#8a5cd0', pink: '#cf62a5',
    light: '#eaeaea', grey: '#9a9a9a', dark: '#141414',
  };
  // An image's colours are every family that covers enough of it, measured
  // from the pixels on the server. Older records carry a single family.
  function familiesOf(imageId) {
    const c = App.state.colors[imageId];
    return c?.families ?? (c?.family ? [c.family] : []);
  }
  // The pale ones, where a white mark would not show.
  const PALE = new Set(['light', 'yellow']);
  function paintSwatch(el, family) {
    el.classList.add('swatch');
    el.classList.toggle('swatch--pale', PALE.has(family));
    el.classList.toggle('swatch--black', family === 'dark');
    el.style.setProperty('--swatch', COLOR_SWATCH[family]);
  }
  const COLOUR_WORDS = { light: 'white', dark: 'black' };
  function coloursOf(imageId) {
    return familiesOf(imageId).map((family) => ({ family, name: COLOUR_WORDS[family] ?? family }));
  }

  function matchesColors(img) {
    if (selectedColors.size === 0) return true;
    return familiesOf(img.id).some((family) => selectedColors.has(family));
  }

  // --- which images fit ---

  // Splitting long text on every key press adds up, so each is split once.
  const textWords = new WeakMap();
  function wordsInImage(id) {
    const reading = App.state.readings?.[id];
    if (!reading) return [];
    if (!textWords.has(reading)) textWords.set(reading, [...new Set(Match.wordsIn(reading.text))]);
    return textWords.get(reading);
  }
  // Folders below the one that was added say something about an image. The
  // ones above it are the same for all, and would match every one.
  function ownPath(img) {
    const folder = (App.state.sources ?? []).find((source) => source.id === img.sourceId)?.path;
    return folder && img.sourcePath?.startsWith(folder) ? img.sourcePath.slice(folder.length) : '';
  }
  // What is known about an image, split into words, kept until any of it changes.
  const known = new Map(); // image id -> { from, fields }
  function fieldsOf(img) {
    const { state } = App, id = img.id;
    const from = [img, state.labels?.[id], state.added?.[id], state.ruledOut?.[id], state.readings?.[id], state.colors[id], state.descriptions[id], state.notes?.[id], state.sources];
    const kept = known.get(id);
    if (kept?.from.every((part, i) => part === from[i])) return kept.fields;
    const fields = readFields(img);
    fields.tagged = Match.tagsOf(fields);
    known.set(id, { from, fields });
    return fields;
  }
  const readFields = (img) => ({
    own: App.attributesOf(img.id), colours: coloursOf(img.id).map((colour) => colour.name),
    // Notes count like a description: below a tag, above the text in the image.
    described: Match.wordsIn([App.state.descriptions[img.id]?.text ?? '', ...App.notesOf(img.id).map((note) => note.text)].join(' ')), written: wordsInImage(img.id),
    other: Match.wordsIn(`${img.originalName} ${ownPath(img)} ${img.metadata?.format ?? ''} ${img.metadata?.modifiedAt?.slice(0, 10) ?? ''}`),
  });
  // Read ahead while nothing else is going on, so the first key press is quick.
  const whenIdle = window.requestIdleCallback ?? ((run) => setTimeout(() => run({ timeRemaining: () => 4 }), 50));
  let reading = 0;
  addEventListener('library:state', () => {
    const { images } = App.state, me = ++reading;
    let next = 0;
    whenIdle(function some(left) {
      while (me === reading && next < images.length && left.timeRemaining() > 2) fieldsOf(images[next++]);
      if (me !== reading) return;
      if (next < images.length) whenIdle(some); else knownWords();
    });
  });
  let tagWords = null;
  function knownWords() {
    const list = App.allAttributes();
    if (tagWords?.list !== list) tagWords = { list, words: new Set([...list.flatMap(({ name }) => Match.wordsIn(name)), ...COLOR_ORDER.map((family) => COLOUR_WORDS[family] ?? family)]) };
    return tagWords.words;
  }
  // One change of the words asks for the same scores several times over.
  let scored = null; // { query, words, scores: Map of an image's fields to its score }
  function scoreOf(img, wanted) {
    const words = knownWords(), fields = fieldsOf(img);
    if (scored?.query !== searchQuery || scored.words !== words) scored = { query: searchQuery, words, scores: new Map() };
    if (!scored.scores.has(fields)) scored.scores.set(fields, Match.score(fields, wanted));
    return scored.scores.get(fields);
  }

  // The images among these that have every word or, with none, the closest:
  // those with the most of the words. Then the ones a plug-in found. `scores` puts
  // them in order. `rest` is what a plug-in could still look through.
  function find(all) {
    const wanted = Match.terms(searchQuery, knownWords());
    if (!wanted.length) return { images: all, scores: null, rest: [], closest: false };
    // Someone said these are not what the words mean.
    const words = phrase().toLowerCase(), images = all.filter((img) => !App.state.ruledOut?.[img.id]?.includes(words));
    const scores = new Map(images.map((img) => [img.id, scoreOf(img, wanted)]));
    const matched = (img) => scores.get(img.id).matched;
    const full = images.filter((img) => matched(img) === wanted.length), rest = images.filter((img) => matched(img) < wanted.length);
    const seen = looked?.phrase === phrase() ? rest.filter((img) => looked.scores.has(img.id)) : [];
    for (const img of seen) scores.set(img.id, { matched: 0, score: looked.scores.get(img.id) });
    if (full.length) return { images: [...full, ...seen], scores, rest, closest: false };
    const most = Math.max(0, ...images.map(matched));
    const closest = most ? images.filter((img) => matched(img) === most) : [];
    return { images: [...closest, ...seen], scores, rest, closest: closest.length > 0, seen: seen.length };
  }
  // Best first; the order given breaks ties. In another order than by relevance
  // it is kept, but what a plug-in found still comes last.
  function rank(images, { scores }, { best = true } = {}) {
    if (!scores) return images;
    return [...images].sort((a, b) => scores.get(b.id).matched - scores.get(a.id).matched || (best ? scores.get(b.id).score - scores.get(a.id).score : 0));
  }
  // What the filters leave of the open collection, before any words.
  function inView({ anyColour = false } = {}) {
    const scope = App.scopeSet();
    return App.state.images.filter((img) => (!scope || scope.has(img.id)) && matchesMetadata(img) && (anyColour || matchesColors(img)));
  }

  // --- the filters menu: colour and file details ---

  const filtersMenu = document.getElementById('filters-menu');
  const swatchesEl = document.getElementById('colour-swatches');
  const metadataForm = document.getElementById('metadata-form');
  // Redraw a list of buttons without dropping the focus of someone in it.
  function redraw(list, items) {
    const { family } = list.contains(document.activeElement) ? document.activeElement.dataset : {};
    list.replaceChildren(...items);
    if (family === undefined) return;
    (list.querySelector(`[data-family="${family}"]`) ?? filtersMenu.querySelector('select')).focus({ preventScroll: true });
  }
  function renderColours({ opening = false } = {}) {
    if (!opening && !filtersMenu.matches(':popover-open')) return;
    const base = find(inView({ anyColour: true })).images;
    const counts = {};
    for (const img of base) for (const family of familiesOf(img.id)) counts[family] = (counts[family] ?? 0) + 1;
    // Every colour keeps its place, so the squares never shift around. The name
    // is there for screen readers and on hover.
    redraw(swatchesEl, COLOR_ORDER.map((family) => {
      const name = COLOUR_WORDS[family] ?? family, count = counts[family] ?? 0, selected = selectedColors.has(family);
      const swatch = document.createElement('button');
      swatch.type = 'button'; paintSwatch(swatch, family); swatch.dataset.family = family; swatch.title = name;
      swatch.setAttribute('aria-label', `${name}, ${count.toLocaleString()} image${count === 1 ? '' : 's'}`);
      swatch.setAttribute('aria-pressed', String(selected));
      return swatch;
    }));
  }
  swatchesEl.addEventListener('click', (event) => {
    const swatch = event.target.closest('[data-family]');
    if (!swatch) return;
    const family = swatch.dataset.family;
    if (selectedColors.has(family)) selectedColors.delete(family);
    else { selectedColors.clear(); selectedColors.add(family); }
    App.applyFilters();
    swatchesEl.querySelector(`[data-family="${family}"]`)?.focus();
  });
  // Drawn as it opens, before it is placed, and kept up to date while open.
  filtersMenu.addEventListener('beforetoggle', (event) => { if (event.newState === 'open') renderColours({ opening: true }); });
  function renderMetadataForm() {
    const folder = metadataForm.elements.source;
    const current = libraryFilters.source ?? '';
    folder.replaceChildren(new Option('All folders', ''), ...(App.state.sources ?? []).filter((source) => source.status !== 'removed').map((source) => new Option(source.name, source.id)));
    folder.value = current;
    // Whoever is typing a value keeps it.
    for (const element of metadataForm.elements) {
      const value = libraryFilters[element.name] ?? '';
      if (element.type === 'radio') element.checked = element.value === value;
      else if (element.name && element !== folder && element !== document.activeElement) element.value = value;
    }
  }
  metadataForm.addEventListener('change', () => setLibraryFilters({ ...Object.fromEntries(new FormData(metadataForm)), orientation: libraryFilters.orientation }));
  metadataForm.addEventListener('submit', (event) => event.preventDefault());

  // --- shape, in the search box itself ---

  const shapesEl = document.getElementById('shapes');
  function renderShapes() {
    for (const button of shapesEl.children) button.setAttribute('aria-pressed', String(button.dataset.shape === libraryFilters.orientation));
  }
  shapesEl.addEventListener('click', (event) => {
    const shape = event.target.closest('[data-shape]')?.dataset.shape;
    if (!shape) return;
    if (libraryFilters.orientation === shape) delete libraryFilters.orientation;
    else libraryFilters.orientation = shape;
    App.applyFilters();
  });

  // --- the chosen filters, as chips in the search box ---

  const tokensEl = document.getElementById('search-tokens');
  const liveEl = document.getElementById('filters-live');
  // Every active filter, whichever control set it, oldest first.
  const idOf = (f) => [f.kind, f.family ?? f.key ?? ''].join(':');
  let order = [];
  function currentFilters() {
    const now = [
      ...[...selectedColors].map((family) => ({ kind: 'colour', family })),
      ...Object.entries(libraryFilters).map(([key, value]) => ({ kind: 'file', key, value })),
      ...(duplicateIds ? [{ kind: 'duplicates' }] : []),
    ];
    const known = order.map(idOf);
    order = [...known.map((id) => now.find((f) => idOf(f) === id)).filter(Boolean), ...now.filter((f) => !known.includes(idOf(f)))];
    return order;
  }
  // Shape shows on its own buttons, so it needs no chip.
  const chipFilters = () => currentFilters().filter((f) => f.key !== 'orientation');
  const FILE_LABELS = {
    format: (value) => (value === 'webp' ? 'WebP' : value.toUpperCase()),
    orientation: (value) => value[0].toUpperCase() + value.slice(1),
    source: (value) => App.state.sources?.find((source) => source.id === value)?.name ?? 'Folder',
    size: (value) => value[0].toUpperCase() + value.slice(1),
    after: (value) => `After ${value}`,
    before: (value) => `Before ${value}`,
  };
  function filterLabel(f) {
    if (f.kind === 'colour') return COLOUR_WORDS[f.family] ?? f.family;
    if (f.kind === 'duplicates') return 'Exact duplicates';
    return FILE_LABELS[f.key]?.(f.value) ?? String(f.value);
  }
  const plural = (count) => `${count.toLocaleString()} image${count === 1 ? '' : 's'}`;
  function announce() {
    const words = phrase();
    liveEl.textContent = [words && `Searching for ${words}`, currentFilters().map(filterLabel).join(', ') || 'No filters', plural(App.visibleIds().length), !noteEl.hidden && noteEl.textContent.replace(/\.$/, '')].filter(Boolean).join('. ') + '.';
  }
  function drop(f) {
    if (f.kind === 'colour') selectedColors.delete(f.family);
    else if (f.kind === 'duplicates') duplicateIds = null;
    else delete libraryFilters[f.key];
  }
  function removeFilter(f) { drop(f); App.applyFilters(); }
  // Which ends of the tags have more to scroll to.
  function markEnds() {
    const rest = tokensEl.scrollWidth - tokensEl.clientWidth - tokensEl.scrollLeft;
    tokensEl.toggleAttribute('data-before', tokensEl.scrollLeft > 1);
    tokensEl.toggleAttribute('data-after', rest > 1);
  }
  tokensEl.addEventListener('scroll', markEnds, { passive: true });
  new ResizeObserver(markEnds).observe(tokensEl);
  function renderTokens() {
    const filters = chipFilters();
    tokensEl.replaceChildren(...filters.map((f) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'chip chip--token';
      button.textContent = filterLabel(f);
      button.insertAdjacentHTML('beforeend', '<svg class="chip__x" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>');
      button.setAttribute('aria-label', `Remove ${filterLabel(f)}`);
      button.addEventListener('click', () => { removeFilter(f); searchInput.focus(); });
      item.append(button);
      return item;
    }));
    tokensEl.hidden = filters.length === 0;
    tokensEl.scrollLeft = tokensEl.scrollWidth; // the newest stays in view
    markEnds();
  }

  // --- typing ---

  const countEl = document.getElementById('search-count');
  const noteEl = document.getElementById('search-note');
  const endEl = document.getElementById('results-end');
  const endTitle = document.getElementById('results-end-title');
  const readingEl = document.getElementById('reading-left');

  // What the page says about the results: how many, whether they are only the
  // closest, and what comes after the last one.
  function renderResults() {
    const words = phrase(), { images, rest, closest, seen } = find(inView());
    const none = !images.length && App.state.images.length > 0;
    // A plug-in fills in what it did or could do. A review shows only the
    // images it is about, with nothing after them.
    const { offers = false, found = false, summary = false, seenNote = '', title = '' } = window.Look?.render({ phrase: words, rest: rest.map((img) => img.id) }) ?? {};
    const reviewing = window.Similar?.reviewing() ?? window.Look?.reviewing();
    countEl.hidden = !words;
    countEl.textContent = words ? plural((reviewing ?? images).length) : '';
    noteEl.hidden = !closest || Boolean(reviewing);
    noteEl.textContent = `No image matches every word. These are the closest${seen ? seenNote : ''}.`;
    const { left = 0 } = App.state.reading ?? {};
    readingEl.hidden = !words || !left;
    readingEl.textContent = left ? `Still reading ${plural(left)}, so more may turn up.` : '';
    endTitle.textContent = summary ? title : !none ? 'Find more matches' : !words ? (currentFilters().length ? 'No images match these filters' : 'No images here') : `Nothing matches “${words}”${currentFilters().length ? ' with these filters' : ''}`;
    endEl.hidden = Boolean(reviewing) || !none && !offers && !found && readingEl.hidden;
    endTitle.hidden = !none && !summary;
  }

  let searchTimer = null, announceTimer = null;
  function search({ now = false } = {}) {
    clearTimeout(searchTimer); clearTimeout(announceTimer);
    const run = () => {
      searchQuery = searchInput.value;
      window.Similar?.leave();
      App.renderSort(); renderColours(); renderResults();
      Grid.setVisible(App.visibleIds(), { immediate: true });
      dispatchEvent(new Event('search:changed'));
    };
    if (now) run(); else searchTimer = setTimeout(run, 80);
    // Read out once the typing stops.
    if (now) announce(); else announceTimer = setTimeout(announce, 800);
  }
  searchInput.addEventListener('input', () => search());
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') search({ now: true });
    // Backspace in an empty box takes off the last filter, but not when held
    // down to clear the words.
    else if (e.key === 'Backspace' && !e.repeat && searchInput.value === '' && chipFilters().length) { e.preventDefault(); removeFilter(chipFilters().at(-1)); }
    else if (e.key === 'Escape') {
      e.stopPropagation();
      searchInput.value = ''; search({ now: true });
      searchInput.blur();
    }
  });
  document.getElementById('search-query').addEventListener('click', (e) => {
    if (!e.target.closest('button, .query__tools')) searchInput.focus();
  });
  // "/" anywhere focuses search.
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !e.target.closest?.('input, textarea, select, [contenteditable]') && !document.querySelector('dialog[open]')) {
      e.preventDefault();
      searchInput.focus();
    }
  });

  function render() {
    renderColours();
    renderMetadataForm();
    renderShapes();
    renderTokens();
    renderResults();
  }

  // --- images that do not belong ---

  const outText = (words = phrase()) => `Remove from “${words}”`;
  // Takes images out of the results for these words, and their tag with it.
  async function ruleOut(ids, words = phrase()) {
    const at = App.visibleIds().indexOf(ids[0]);
    try {
      const { changed } = await Api.ruleOut(words, ids);
      await App.refresh();
      // The next image takes the place of the one that went.
      const left = App.visibleIds();
      Grid.tileHandle(left[Math.min(Math.max(at, 0), left.length - 1)])?.el.focus({ preventScroll: true });
      Collections.toast(`${ids.length === 1 ? 'Removed' : `${plural(ids.length)} removed`} from “${words}”`, { label: 'Undo', run: async () => {
        try { await Api.ruleOut(words, changed, false); await App.refresh(); } catch (error) { Collections.toast(error.message); }
      } });
      return true;
    } catch (error) { Collections.toast(error.message); return false; }
  }

  // --- what a plug-in found ---

  function setLooked(found) { looked = found; }
  function setPhrase(words) { searchInput.value = words; searchQuery = words; }

  window.Search = { find, inView, rank, colours: () => selectedColors, coloursOf, paintSwatch, showDuplicates, render, renderResults, announce, phrase, setPhrase, setLooked, outText, ruleOut };
})();
