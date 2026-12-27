// Grid select mode, iOS Photos style. D (or the Select button) toggles it.
// While on, a click or Enter/Space on a tile toggles it instead of opening the
// detail view. Pressing on a tile and dragging selects the run of tiles
// between the first one and the one under the pointer, in grid order, so a
// fast drag never skips any. Dragging from a selected tile deselects instead.
// The bulk bar acts on the selection: add it to a collection or mark it, and
// among the marked images, take it out. ACTIONS is the place to add more.
// Exposes window.Select.
(function () {
  'use strict';

  const grid = document.getElementById('grid');
  const toggleBtn = document.getElementById('select-toggle');
  const menuBtn = document.getElementById('scope-toggle');
  const bar = document.getElementById('select-bar');
  const countEl = document.getElementById('select-count');
  const live = document.getElementById('select-live');
  const actionsEl = document.getElementById('select-actions');
  const markBtn = document.getElementById('select-mark');
  const allBtn = document.getElementById('select-all');
  const outBtn = document.getElementById('select-rule-out');
  const tagBtn = document.getElementById('select-tag');

  let active = false;
  let selected = new Set();
  let reviewing = null; // { label, run, none } while looking through images that were found
  let drag = null; // { order, anchor, current, mode, before, x, y }

  function overlayOpen() {
    return Boolean(document.querySelector('dialog[open]'));
  }
  function typingIn(el) { return el.closest?.('input, textarea, select, [contenteditable]'); }

  // Only ids still in the library count; a removal can strand a selection.
  function liveIds() {
    const known = new Set(App.state.images.map((image) => image.id));
    return [...selected].filter((id) => known.has(id));
  }

  let announceTimer = null;
  function announce(text, { now = false } = {}) {
    clearTimeout(announceTimer);
    // Clearing first makes a repeated message ("3 selected" twice) speak again.
    const say = () => { live.textContent = ''; requestAnimationFrame(() => { live.textContent = text; }); };
    if (now) say(); else announceTimer = setTimeout(say, 250);
  }
  const countText = (n) => `${n} selected`;

  function renderBar() {
    const ids = liveIds(), n = ids.length, inMarked = App.showingMarked();
    countEl.textContent = countText(n);
    for (const button of actionsEl.querySelectorAll('[data-action]')) {
      if (['collect', 'remove', 'rule-out', 'mark', 'unmark'].includes(button.dataset.action)) button.disabled = n === 0;
    }
    // A review has one thing to do, so its button takes the place of the others.
    tagBtn.hidden = !reviewing;
    tagBtn.disabled = n === 0 && !reviewing?.none; // a review may take none for an answer
    tagBtn.textContent = reviewing?.label(n) ?? '';
    outBtn.hidden = Boolean(reviewing) || !Search.phrase();
    outBtn.textContent = Search.outText();
    markBtn.hidden = Boolean(reviewing);
    actionsEl.querySelector('[data-action="collect"]').hidden = Boolean(reviewing) || inMarked;
    actionsEl.querySelector('[data-action="remove"]').hidden = Boolean(reviewing) || !inMarked;
    actionsEl.querySelector('[data-action="done"]').textContent = reviewing ? 'Cancel' : 'Done';
    // One button marks, or takes the mark off when all of them have one.
    const marked = new Set(App.state.images.filter((image) => image.marked).map((image) => image.id));
    const off = inMarked || (n > 0 && ids.every((id) => marked.has(id)));
    markBtn.dataset.action = off ? 'unmark' : 'mark';
    markBtn.textContent = off ? 'Unmark' : 'Mark for deletion';
    bar.toggleAttribute('data-marked', inMarked);
    // Another selects everything, or lets go of it.
    const visible = App.visibleIds(), all = visible.length > 0 && visible.every((id) => selected.has(id));
    allBtn.dataset.action = all ? 'none' : 'all';
    allBtn.textContent = all ? 'Select none' : 'Select all';
  }

  function paint(ids) {
    Grid.setSelection(active ? selected : null, ids);
    renderBar();
  }

  function setActive(on) {
    if (on === active) return;
    if (on && overlayOpen()) return;
    active = on;
    if (!on) { selected = new Set(); drag = null; reviewing = null; }
    toggleBtn.setAttribute('aria-pressed', String(on));
    bar.hidden = !on;
    document.body.classList.toggle('selecting', on);
    paint();
    announce(on ? `Select mode on. Click or drag across images to select. ${countText(0)}.` : 'Select mode off.', { now: true });
    dispatchEvent(new Event('selectmode'));
  }

  // Look through these images, all chosen to begin with, and act on the ones
  // still chosen. Leaving select mode in any way ends it.
  function review(ids, offer) {
    setActive(true);
    if (!active) return false;
    reviewing = offer;
    selected = new Set(ids);
    paint();
    tagBtn.focus({ preventScroll: true });
    announce(`${countText(ids.length)}. Deselect any that do not match.`, { now: true });
    return true;
  }

  function toggle(id) {
    if (!active) return;
    if (selected.has(id)) selected.delete(id); else selected.add(id);
    paint([id]);
    announce(countText(liveIds().length));
  }

  function selectAll() {
    const ids = App.visibleIds();
    for (const id of ids) selected.add(id);
    paint(ids);
    announce(countText(liveIds().length), { now: true });
  }

  function clear() {
    const ids = [...selected];
    selected = new Set();
    paint(ids);
    announce(countText(0), { now: true });
  }

  async function mark(on) {
    const ids = liveIds();
    if (!ids.length) return;
    try {
      await Api.setMarkedMany(ids, on);
      App.applyMarked(ids, on);
      clear();
      announce(`${on ? 'Marked' : 'Unmarked'} ${ids.length} image${ids.length === 1 ? '' : 's'}${on ? ' for deletion' : ''}.`, { now: true });
    } catch (error) {
      announce(error.message, { now: true });
    }
  }

  // Bulk actions by name. Tagging or adding to a collection slot in here with
  // a button carrying the matching data-action.
  const ACTIONS = {
    collect: () => {
      const ids = liveIds();
      if (ids.length) Collections.pick({ imageIds: ids, anchor: actionsEl.querySelector('[data-action="collect"]'), onDone: () => clear() });
    },
    remove: () => App.takeOut(() => Api.removeImages(liveIds())).then(clear).catch((error) => announce(error.message, { now: true })),
    'rule-out': async () => { if (await Search.ruleOut(liveIds())) clear(); },
    mark: () => mark(true),
    unmark: () => mark(false),
    all: selectAll,
    none: clear,
    tag: () => reviewing?.run(liveIds()),
    done: () => { const wasReview = reviewing; setActive(false); if (!wasReview) menuBtn.focus(); },
  };
  actionsEl.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button || button.disabled) return;
    ACTIONS[button.dataset.action]?.();
  });
  toggleBtn.addEventListener('click', () => { Panels.tuck('start'); setActive(!active); });

  // Tile activation from the grid. Pointer presses are handled on pointerdown
  // (so a drag and a click share one code path); only keyboard activation,
  // which arrives as a click with detail 0, toggles here.
  function activate(id, { immediate = false } = {}) {
    if (immediate) toggle(id);
  }

  // --- press and drag ---

  function applyRange(index) {
    if (index === drag.current) return;
    drag.current = index;
    const lo = Math.min(drag.anchor, index), hi = Math.max(drag.anchor, index);
    const next = new Set(drag.before);
    for (let i = lo; i <= hi; i++) {
      if (drag.mode === 'add') next.add(drag.order[i]); else next.delete(drag.order[i]);
    }
    const changed = [];
    for (const id of drag.order) if (next.has(id) !== selected.has(id)) changed.push(id);
    selected = next;
    paint(changed);
  }

  function tileAt(x, y) {
    const el = document.elementFromPoint(x, y)?.closest('.tile');
    return el && grid.contains(el) ? el.dataset.id : null;
  }

  function track() {
    const id = tileAt(drag.x, drag.y);
    const index = id ? drag.order.indexOf(id) : -1;
    if (index >= 0) applyRange(index);
  }

  // Near the top or bottom edge the page scrolls under the pointer, faster the
  // closer it gets, and the hit test re-runs so new tiles join the run.
  const EDGE = 64;
  let scrollFrame = null;
  function autoScroll() {
    scrollFrame = null;
    if (!drag) return;
    const depth = drag.y < EDGE ? drag.y - EDGE : drag.y > innerHeight - EDGE ? drag.y - (innerHeight - EDGE) : 0;
    if (!depth) return;
    const step = Math.sign(depth) * Math.min(24, Math.abs(depth) / 2.5);
    const lenis = window.AppScroll?.lenis;
    if (lenis) lenis.scrollTo(scrollY + step, { immediate: true }); else scrollBy(0, step);
    track();
    scrollFrame = requestAnimationFrame(autoScroll);
  }

  grid.addEventListener('pointerdown', (event) => {
    if (!active || event.button !== 0 || !event.isPrimary) return;
    const id = event.target.closest('.tile')?.dataset.id;
    if (!id) return;
    event.preventDefault();
    const order = App.visibleIds();
    const anchor = order.indexOf(id);
    if (anchor < 0) return;
    drag = { order, anchor, current: -1, mode: selected.has(id) ? 'remove' : 'add', before: new Set(selected), x: event.clientX, y: event.clientY };
    applyRange(anchor);
  });
  addEventListener('pointermove', (event) => {
    if (!drag || !event.isPrimary) return;
    drag.x = event.clientX; drag.y = event.clientY;
    track();
    if (!scrollFrame) scrollFrame = requestAnimationFrame(autoScroll);
  });
  function endDrag() {
    if (!drag) return;
    drag = null;
    announce(countText(liveIds().length));
  }
  addEventListener('pointerup', endDrag);
  addEventListener('pointercancel', endDrag);
  // A thumbnail is draggable by default, which would steal the gesture.
  grid.addEventListener('dragstart', (event) => { if (active) event.preventDefault(); });

  // --- keys ---

  addEventListener('keydown', (event) => {
    if (overlayOpen() || typingIn(event.target)) return;
    if (event.key.toLowerCase() === 'd' && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
      event.preventDefault();
      setActive(!active);
    } else if (!active) {
      return;
    } else if (event.key === 'Escape' && !document.querySelector(':popover-open:not([popover="manual"])')) {
      setActive(false);
    } else if (event.key.toLowerCase() === 'a' && (event.metaKey || event.ctrlKey) && !event.altKey) {
      event.preventDefault();
      selectAll();
    }
  });

  // Another view or search changes what there is to select.
  for (const change of ['app:rendered', 'search:changed']) addEventListener(change, () => { if (active) renderBar(); });

  // With both panels open the bar can take two lines; messages stay above it.
  new ResizeObserver(() => { if (bar.offsetHeight) document.body.style.setProperty('--select-bar', `${bar.offsetHeight + 8}px`); }).observe(bar);

  window.Select = {
    get active() { return active; },
    has: (id) => selected.has(id),
    count: () => liveIds().length,
    ids: liveIds, activate, toggle, review, setActive, selectAll, clear,
  };
})();
