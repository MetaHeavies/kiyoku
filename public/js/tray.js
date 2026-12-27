// Dragging images into collections. Drop one on a collection in the library to
// add it, or on another image and the two become a collection, named right
// there (see gather.js). If the library is away it comes out for the drag.
//
// This is the browser's own drag, so an image can still be dragged out to
// another app. Keyboard and touch have Add to collection.
(function () {
  'use strict';

  const EDGE = 56; // px from the top or bottom where the page scrolls
  const grid = document.getElementById('grid');
  const panel = document.getElementById('library-panel');
  const newRow = document.getElementById('scope-new');
  const gather = document.getElementById('gather');
  const lifted = document.getElementById('tray-lifted'); // what the pointer carries

  let drag = null; // { id, y, over, scrolls } while an image is being dragged

  function addTo(id, imageId) {
    const collection = App.state.collections.find((entry) => entry.id === id);
    return collection && Collections.add(collection, [imageId]);
  }

  // --- the drag ---

  // Where a drop would land: a collection, a new one, or another image. While
  // a stack waits for its name, images go to it instead.
  function targetAt(el) {
    if (gather.contains(el)) return gather;
    const row = el.closest?.('#library-collections [data-scope]');
    if (row) return row;
    if (Gather.active()) return null;
    if (newRow.contains(el)) return newRow;
    const tile = el.closest?.('.tile');
    return tile && grid.contains(tile) && tile.dataset.id !== drag.id ? tile : null;
  }
  function aim(target) {
    if (target === drag.over) return;
    drag.over?.classList.remove('tile--target', 'panel__row--over');
    if (drag.over === gather || target === gather) Gather.open(target === gather);
    if (target && target !== gather) target.classList.add(target.matches('.tile') ? 'tile--target' : 'panel__row--over');
    // A tall image turns and shrinks less, or its ends would swing out.
    if (target?.matches('.tile')) target.style.setProperty('--room', Math.min(1, 300 / target.offsetHeight));
    drag.over = target;
  }

  // Near the top or bottom edge the page scrolls, faster the closer it gets.
  // Over the library it holds still.
  function scroll() {
    if (!drag) return;
    const depth = drag.y < EDGE ? drag.y - EDGE : drag.y > innerHeight - EDGE ? drag.y - (innerHeight - EDGE) : 0;
    if (depth && drag.scrolls) {
      const step = Math.sign(depth) * Math.min(20, Math.abs(depth) / 2.5);
      const lenis = window.AppScroll?.lenis;
      if (lenis) lenis.scrollTo(scrollY + step, { immediate: true }); else scrollBy(0, step);
    }
    requestAnimationFrame(scroll);
  }

  grid.addEventListener('dragstart', (event) => {
    const tile = event.target.closest?.('.tile');
    if (!tile || Select.active || event.defaultPrevented) return;
    const img = tile.querySelector('.tile__img');
    lifted.src = img.currentSrc || img.src;
    event.dataTransfer.effectAllowed = 'copy';
    event.dataTransfer.setDragImage(lifted, lifted.offsetWidth / 2, lifted.offsetHeight / 2);
    drag = { id: tile.dataset.id, y: event.clientY, over: null, scrolls: true };
    // Changing the page while a drag begins can cancel it, so wait a moment.
    setTimeout(() => {
      if (!drag) return;
      tile.classList.add('tile--lifted');
      document.body.classList.add('dragging');
      Panels.visit('start');
      requestAnimationFrame(scroll);
    });
  });
  document.addEventListener('dragover', (event) => {
    if (!drag) return;
    drag.y = event.clientY;
    drag.scrolls = !event.target.closest?.('.panel');
    aim(targetAt(event.target));
    event.dataTransfer.dropEffect = drag.over ? 'copy' : 'none';
  });
  document.addEventListener('drop', (event) => {
    if (!drag) return;
    const { id } = drag, target = targetAt(event.target);
    if (!target) return;
    const from = { x: event.clientX, y: event.clientY, width: lifted.offsetWidth, height: lifted.offsetHeight };
    if (target === gather) { Gather.add(id, from); return; }
    if (target.matches('.tile')) {
      drag.work = Gather.stack([target.dataset.id, id], { from, name: Sidebar.freeName(), make: Sidebar.add });
      return;
    }
    Gather.drop(id, from, target);
    if (target === newRow) drag.work = Sidebar.create([id]);
    else { Sidebar.light(target.dataset.scope); drag.work = addTo(target.dataset.scope, id); }
  });
  document.addEventListener('dragend', async () => {
    if (!drag) return;
    aim(null);
    const { work } = drag;
    drag = null;
    grid.querySelector('.tile--lifted')?.classList.remove('tile--lifted');
    document.body.classList.remove('dragging');
    if (Gather.active()) Gather.focus(); // the browser took it to the image
    // A new collection is named before the library goes away again.
    try { await work; } catch (error) { Collections.toast(error.message); }
    if (!drag && !Gather.active()) Panels.tuck('start');
  });
})();
