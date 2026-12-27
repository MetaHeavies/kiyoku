// Native popovers ([popover]) handle Escape, light dismiss and focus return.
// What they do not do yet in every browser is sit next to the button that
// opened them, so this places each one under its invoker, kept on screen. A
// popover opened from code passes its anchor to Popovers.open. Modal dialogs
// keep Tab inside them.
// Exposes window.Popovers.
(function () {
  'use strict';

  const GAP = 6;
  const anchors = new WeakMap();

  const anchorOf = (popover) => anchors.get(popover) ?? document.querySelector(`[popovertarget="${popover.id}"]`);
  // In the top bar a menu grows out of its button, with no gap between them.
  // The round plus has no edge to join, so its menu sits just below.
  // An anchor can also be a bare position, which has nothing to join.
  const joins = (anchor) => Boolean(anchor?.closest?.('.topbar')) && !anchor.matches('.topbar__add');
  function place(popover, to) {
    if (to) anchors.set(popover, to);
    const anchor = anchorOf(popover);
    if (!anchor) return;
    const joined = joins(anchor), gap = joined ? 0 : GAP;
    const r = anchor.getBoundingClientRect();
    const width = popover.offsetWidth;
    const height = popover.offsetHeight;
    // Left edges line up; near the right edge, right edges line up instead.
    let left = r.left;
    if (left + width > innerWidth - 8 || anchor.closest?.('.query')) left = r.right - width;
    left = Math.max(8, Math.min(left, innerWidth - width - 8));
    const below = joined || r.bottom + gap + height <= innerHeight - 8 || r.top < height + gap + 8;
    popover.style.left = `${left}px`;
    popover.style.top = `${below ? r.bottom + gap : r.top - gap - height}px`;
    // It grows from the corner nearest its button.
    popover.style.transformOrigin = `${Math.abs(left - r.left) < 1 ? '0%' : '100%'} ${below ? '0%' : '100%'}`;
    if (!joined) return;
    popover.dataset.joined = Math.abs(left - r.left) < 1 ? 'left' : Math.abs(left + width - r.right) < 1 ? 'right' : 'middle';
  }

  document.addEventListener('toggle', (event) => {
    const popover = event.target;
    if (!(popover instanceof HTMLElement) || !popover.hasAttribute('popover')) return;
    if (event.newState === 'open') {
      place(popover);
      // A list of choices takes focus on its current one, the way a menu does.
      // A manual popover, such as the toast, never takes focus.
      if (popover.popover === 'manual') return;
      const focusTarget = popover.querySelector('[autofocus], input:checked, [aria-current="true"], button:not([hidden]), input, select, a[href]');
      if (!popover.contains(document.activeElement)) focusTarget?.focus();
    } else {
      // The button stays part of its menu until the menu has gone.
      const anchor = anchorOf(popover);
      anchors.delete(popover);
      Promise.allSettled(popover.getAnimations().map((run) => run.finished)).then(() => { if (!popover.matches(':popover-open')) anchor?.removeAttribute?.('data-open'); });
    }
  }, true);

  // Someone at the keyboard opens and closes these all day, so theirs do not
  // animate.
  let byKey = false;
  addEventListener('keydown', () => { byKey = true; }, true);
  addEventListener('pointerdown', () => { byKey = false; }, true);

  // The toggle event can arrive a frame after the popover shows, which paints
  // it in the corner first. This places it before that frame.
  document.addEventListener('beforetoggle', (event) => {
    const popover = event.target;
    if (popover.popover) {
      popover.toggleAttribute('data-instant', byKey);
      // Known before it shows, so its first frame already starts the right way.
      if (event.newState === 'open') { if (joins(anchorOf(popover))) popover.dataset.joined ??= 'middle'; else delete popover.dataset.joined; }
    }
    // Closed from the keyboard it goes at once; otherwise see the toggle above.
    if (popover.popover && (event.newState === 'open' || byKey)) anchorOf(popover)?.toggleAttribute?.('data-open', event.newState === 'open');
    if (event.newState === 'open' && event.target.popover) requestAnimationFrame(() => { if (event.target.matches(':popover-open')) place(event.target); });
  }, true);

  addEventListener('resize', () => { for (const popover of document.querySelectorAll('[popover]:popover-open')) place(popover); });

  // A modal dialog makes everything outside it inert, popovers included. So
  // a popover shown while one is open moves inside it, and back out after.
  function adopt(popover) {
    const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
    const host = dialog ?? document.body;
    if (popover.parentElement !== host) host.append(popover);
  }

  function open(popover, anchor) {
    if (anchor) anchors.set(popover, anchor);
    adopt(popover);
    if (popover.matches(':popover-open')) { place(popover); return; }
    popover.showPopover();
  }
  function close(popover) { if (popover.matches(':popover-open')) popover.hidePopover(); }

  // Native modal dialogs make the page behind inert. Keep Tab cycling among
  // the visible controls too, rather than letting focus leave for the
  // browser's own toolbar.
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
    if (!dialog || document.querySelector(':popover-open:not([popover="manual"])')) return;
    const controls = [...dialog.querySelectorAll('button, input, select, textarea, a[href], summary, [tabindex="0"]')].filter((el) => !el.disabled && !el.closest('[inert], [hidden]') && el.getClientRects().length);
    if (!controls.length) return;
    const first = controls[0], last = controls.at(-1);
    if (event.shiftKey && (document.activeElement === first || !controls.includes(document.activeElement))) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  });

  window.Popovers = { open, close, place, adopt };
})();
