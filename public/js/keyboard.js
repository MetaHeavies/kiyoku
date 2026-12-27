// The current image: the one a click selected, or the arrows reached. The grid
// marks it, Details follows it, Enter opens it and Escape lets go of it. In
// select mode Enter and Space choose it instead.
// Exposes window.Current.
(function () {
  'use strict';

  const grid = document.getElementById('grid');
  let current = null; // its imageId

  const overlayOpen = () => Boolean(document.querySelector('dialog[open]'));
  function typingIn(el) {
    return el.closest?.('input, textarea, select, [contenteditable]');
  }

  function set(id, { reveal = false } = {}) {
    const handle = id ? Grid.tileHandle(id) : null;
    if (id !== current) {
      Grid.tileHandle(current)?.el.removeAttribute('aria-current');
      current = handle ? id : null;
      handle?.el.setAttribute('aria-current', 'true');
    }
    Detail.show(id);
    if (reveal && handle && !handle.hidden) scrollTo(handle.el);
  }
  function scrollTo(el) {
    const lenis = window.AppScroll?.lenis;
    if (lenis) {
      const r = el.getBoundingClientRect();
      if (r.top < 80 || r.bottom > innerHeight - 80) {
        lenis.scrollTo(el, { offset: -(innerHeight - r.height) / 2, immediate: true });
      }
    } else {
      el.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    }
  }

  function visibleTiles() {
    const out = [];
    for (const id of App.visibleIds()) {
      const handle = Grid.tileHandle(id);
      if (!handle || handle.hidden) continue;
      const r = handle.rect();
      out.push({ id, cx: r.left + r.width / 2, cy: r.top + r.height / 2 });
    }
    return out;
  }

  // Nearest tile in a direction: primary distance along the axis, with a
  // heavy penalty for drifting off it, so Down means "down", not "down-ish".
  function move(dx, dy) {
    const tiles = visibleTiles();
    if (tiles.length === 0) return;
    const cur = tiles.find((t) => t.id === current);
    if (!cur) {
      // None yet: start at the top-left visible tile.
      const first = tiles.reduce((a, b) => (b.cy < a.cy - 4 || (Math.abs(b.cy - a.cy) <= 4 && b.cx < a.cx) ? b : a));
      set(first.id, { reveal: true });
      return;
    }
    let best = null;
    let bestScore = Infinity;
    for (const t of tiles) {
      if (t.id === cur.id) continue;
      const vx = t.cx - cur.cx;
      const vy = t.cy - cur.cy;
      const along = vx * dx + vy * dy;   // progress in the pressed direction
      if (along <= 1) continue;          // behind or level — not a candidate
      const off = Math.abs(vx * dy) + Math.abs(vy * dx); // drift off-axis
      const score = along + off * 3;
      if (score < bestScore) {
        bestScore = score;
        best = t;
      }
    }
    if (best) set(best.id, { reveal: true });
  }

  const MOVES = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };

  addEventListener('keydown', (e) => {
    if (overlayOpen() || (e.target.closest?.('button, a[href], summary, [tabindex="0"]') && !e.target.closest('.tile')) || typingIn(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (MOVES[e.key]) {
      e.preventDefault(); // arrows move the selection, not the page
      move(...MOVES[e.key]);
    } else if ((e.key === 'Enter' || (e.key === ' ' && window.Select?.active)) && current) {
      e.preventDefault();
      if (window.Select?.active) Select.toggle(current);
      else Detail.open(current, { immediate: true });
    } else if (e.key === 'Escape' && current) {
      set(null);
    }
  });

  // Tab reaching an image selects it too, so there is only ever one.
  grid.addEventListener('focusin', (event) => {
    const id = event.target.closest('.tile')?.dataset.id;
    if (id) set(id);
  });
  // Pressing the space between images lets go of the selection.
  document.querySelector('.stage').addEventListener('click', (event) => {
    if (!event.target.closest('button, a, input') && !window.Select?.active) set(null);
  });
  // An image that has left the grid is no longer selected.
  grid.addEventListener('gridlayout', () => {
    if (!current || overlayOpen()) return;
    const handle = Grid.tileHandle(current);
    if (!handle || handle.hidden) set(null);
  });

  window.Current = { set, get id() { return current; } };
})();
