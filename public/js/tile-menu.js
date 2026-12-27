// A three-dot button on the image under the pointer or keyboard focus, and
// the card it opens. Tiles are buttons, which cannot hold another, so one
// shared button moves to sit after the current tile: next in Tab order, and
// scrolling with the grid.
(function () {
  'use strict';

  const grid = document.getElementById('grid');
  const button = document.getElementById('tile-menu-button');
  const card = document.getElementById('tile-menu');
  const markItem = card.querySelector('[data-action="mark"]');

  const outItem = card.querySelector('[data-action="rule-out"]');

  let currentId = null; // the image the button belongs to

  const imageOf = (id) => App.state.images.find((image) => image.id === id);
  const cardOpen = () => card.matches(':popover-open');
  // Never taken from under someone using it.
  const inUse = () => cardOpen() || button.matches(':focus-visible');
  const tileFocused = () => Boolean(currentId) && document.activeElement === Grid.tileHandle(currentId)?.el;

  function place() {
    const tile = Grid.tileHandle(currentId)?.rect();
    if (!tile) return;
    const origin = grid.getBoundingClientRect();
    button.style.left = `${tile.right - origin.left - button.offsetWidth - 8}px`;
    button.style.top = `${tile.top - origin.top + 8}px`;
    if (cardOpen()) Popovers.place(card);
  }
  function hide() { currentId = null; button.hidden = true; }
  function show(id) {
    const handle = Grid.tileHandle(id);
    if (Select.active || inUse() || !handle || handle.hidden) return;
    currentId = id;
    if (handle.el.nextElementSibling !== button) handle.el.after(button);
    button.setAttribute('aria-label', `More about ${imageOf(id)?.originalName ?? 'this image'}`);
    button.hidden = false;
    place();
  }

  // --- when it shows ---

  let pointer = null; // where a mouse or pen last was over the grid
  function pointAt(id) {
    if (!id || id === currentId || inUse()) return;
    hide();
    show(id);
  }
  grid.addEventListener('pointermove', (event) => {
    if (event.pointerType === 'touch') return;
    pointer = { x: event.clientX, y: event.clientY };
    pointAt(event.target.closest('.tile')?.dataset.id);
  });
  grid.addEventListener('pointerleave', () => { pointer = null; if (!inUse() && !tileFocused()) hide(); });
  grid.addEventListener('focusin', (event) => {
    if (event.target.matches('.tile:focus-visible')) show(event.target.dataset.id);
  });
  grid.addEventListener('focusout', (event) => {
    if (!grid.contains(event.relatedTarget) && !cardOpen() && !grid.matches(':hover')) hide();
  });
  grid.addEventListener('click', (event) => { if (event.target.closest('.tile')) hide(); });
  // Tab scrolls a tile into view, so its button stays; a hovered one goes, and
  // once the page is still the image now under the pointer gets its turn.
  let still = null;
  addEventListener('scroll', () => {
    // The card does not scroll, so it would end up beside other images.
    if (cardOpen()) {
      if (card.contains(document.activeElement)) Grid.tileHandle(currentId)?.el.focus({ preventScroll: true });
      Popovers.close(card);
      hide();
    } else if (!inUse() && !tileFocused()) hide();
    clearTimeout(still);
    still = setTimeout(() => {
      if (pointer && !document.querySelector('dialog[open]')) pointAt(document.elementFromPoint(pointer.x, pointer.y)?.closest('.tile')?.dataset.id);
    }, 120);
  }, { passive: true });
  addEventListener('selectmode', () => { Popovers.close(card); hide(); });

  // The grid moved: follow the image, or leave with it.
  let settle = null;
  grid.addEventListener('gridlayout', () => {
    if (!currentId) return;
    const handle = Grid.tileHandle(currentId);
    if (!handle || handle.hidden) { Popovers.close(card); hide(); return; }
    // Tiles glide for 240ms. Once they rest, keep the button only where it is
    // still wanted: a refresh often moves nothing at all.
    clearTimeout(settle);
    settle = setTimeout(() => {
      if (!currentId) return;
      if (inUse() || tileFocused() || button.matches(':hover') || Grid.tileHandle(currentId)?.el.matches(':hover')) place();
      else hide();
    }, 260);
  });

  // --- the card ---

  card.addEventListener('beforetoggle', (event) => {
    const image = imageOf(currentId);
    if (event.newState !== 'open' || !image) return;
    document.getElementById('tile-menu-name').textContent = image.originalName;
    document.getElementById('tile-menu-facts').textContent = [image.width && image.height ? `${image.width} × ${image.height}` : null, Detail.formatBytes(image.sizeBytes)].filter(Boolean).join(' · ');
    document.getElementById('tile-menu-folder').textContent = Detail.folderOf(image) ? `In ${Detail.folderOf(image)}` : 'Stored in the library';
    outItem.hidden = !Search.phrase();
    outItem.textContent = Search.outText();
    markItem.textContent = image.marked ? 'Unmark' : 'Mark for deletion';
  });

  async function mark(id, on) {
    try {
      await Api.setMarkedMany([id], on);
      App.applyMarked([id], on);
      Collections.toast(on ? 'Marked for deletion' : 'Unmarked', { label: 'Undo', run: () => mark(id, !on) });
    } catch (error) { Collections.toast(error.message); }
  }
  // The button hides once the card closes, so the picker opens from the same
  // corner of the image, and closing it returns focus to the image.
  const cornerOf = (tile) => ({
    getBoundingClientRect() {
      const { top, right } = tile.getBoundingClientRect();
      const size = 32; // as in .tile-menu-button
      return new DOMRect(right - 8 - size, top + 8, size, size);
    },
  });
  const ACTIONS = {
    // Focus the tile first: closing the image returns focus to it.
    open: (id, tile) => { tile.focus({ preventScroll: true }); Detail.open(id); },
    details: (id, tile) => { tile.focus({ preventScroll: true }); Current.set(id); Panels.show('end', { focus: true }); },
    collect: (id, tile) => { tile.focus({ preventScroll: true }); Collections.pick({ imageIds: [id], anchor: cornerOf(tile) }); },
    select: (id, tile) => { tile.focus({ preventScroll: true }); Select.setActive(true); Select.toggle(id); },
    'rule-out': (id) => Search.ruleOut([id]),
    mark: (id) => mark(id, !imageOf(id)?.marked),
  };
  card.addEventListener('click', (event) => {
    const action = event.target.closest('[data-action]')?.dataset.action;
    const id = currentId, tile = Grid.tileHandle(id)?.el;
    if (!action || !tile) return;
    Popovers.close(card);
    ACTIONS[action](id, tile);
  });
})();
