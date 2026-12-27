// Floating seen-images counter, bottom left. Counts the tiles that have
// entered the viewport at the current scroll position, so the number climbs
// as you scroll and its speed follows scroll speed for free — the target
// changes as fast as you scroll, and each retarget is a short tween.
//
// States: counting (opacity 1) -> idle after scrolling stops (0.2) ->
// hidden (0) when the cursor or a hovered tile would collide with it.
// pointer-events: none in CSS — it can never block a click.
(function () {
  'use strict';

  const { animate, utils } = anime;
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = motionQuery.matches;
  motionQuery.addEventListener('change', () => { reducedMotion = motionQuery.matches; utils.remove([shown, el]); retarget(); applyOpacity(); });

  const el = document.getElementById('scroll-count');
  const grid = document.getElementById('grid');
  if (!el || !grid) return;

  const IDLE = 0.2;
  const shown = { value: 0 }; // tween target holder
  let displayed = 0;
  let idleTimer = null;
  let collided = false;
  let overEnd = false; // the text after the last image needs the space
  let scrolling = false;

  // --- counting ---

  function seenCount() { return window.Grid?.seenCount() ?? 0; }

  function setText(n) {
    displayed = n;
    el.textContent = String(n);
  }

  function retarget() {
    const target = seenCount();
    if (target === Math.round(shown.value) && target === displayed) return;
    if (reducedMotion) {
      shown.value = target;
      setText(target);
      return;
    }
    utils.remove(shown); // never stack tweens on the same object
    animate(shown, {
      value: target,
      duration: 250,
      ease: 'outSine',
      onUpdate: () => setText(Math.round(shown.value)),
    });
  }

  // --- opacity states ---

  function fadeTo(opacity) {
    if (reducedMotion) {
      el.style.opacity = opacity;
      return;
    }
    utils.remove(el);
    animate(el, { opacity, duration: 250, ease: 'inOutSine' });
  }

  function applyOpacity() {
    fadeTo(collided || overEnd ? 0 : scrolling ? 1 : IDLE);
  }

  // --- scroll wiring (rAF-throttled; Lenis drives native scroll, so the
  // plain scroll event covers both smooth and reduced-motion paths) ---

  let ticking = false;
  function onScroll() {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        retarget(); checkEnd();
      });
    }
    if (!scrolling) {
      scrolling = true;
      applyOpacity();
    }
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      scrolling = false;
      applyOpacity();
    }, 400);
  }

  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', () => retarget(), { passive: true });

  // --- collision: hide when the cursor, or a tile under it, meets the number ---

  function intersects(a, b) {
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }

  const end = document.getElementById('results-end');
  // Measuring on every frame of a scroll is slow, so only once it is in sight.
  let endInSight = false;
  new IntersectionObserver(([entry]) => { endInSight = entry.isIntersecting; checkEnd(); }).observe(end);
  function checkEnd() {
    if (!endInSight && !overEnd) return;
    // Its words, not its box, which is as wide as the longest line allows.
    const box = el.getBoundingClientRect();
    const next = !end.hidden && [...end.children].some((child) => intersects(child.getBoundingClientRect(), box));
    if (next !== overEnd) { overEnd = next; applyOpacity(); }
  }

  let hoverTick = false;
  addEventListener('mousemove', (e) => {
    if (hoverTick) return;
    hoverTick = true;
    requestAnimationFrame(() => {
      hoverTick = false;
      const box = el.getBoundingClientRect();
      const cursorIn =
        e.clientX >= box.left - 16 && e.clientX <= box.right + 16 &&
        e.clientY >= box.top - 16 && e.clientY <= box.bottom + 16;
      const tile = e.target.closest?.('.tile');
      const tileIn = tile ? intersects(tile.getBoundingClientRect(), box) : false;
      const next = cursorIn || tileIn;
      if (next !== collided) {
        collided = next;
        applyOpacity();
      }
    });
  }, { passive: true });

  grid.addEventListener('gridlayout', () => { retarget(); checkEnd(); });

  // First paint
  el.style.opacity = IDLE;
  retarget();
})();
