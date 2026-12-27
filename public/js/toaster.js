// Messages at the foot of the page. The newest is in front and the ones before
// it wait behind, a little smaller; pointing at them fans them out. They leave
// by themselves, with a swipe down, or when told to.
//
// The movement is Sonner's (https://sonner.emilkowal.ski, MIT), written without
// React: the same distances, times and swipe. This file says where each message
// stands in the pile; styles.css turns that into position and scale.
// Exposes window.Toaster.
(function () {
  'use strict';

  const VISIBLE = 3;     // messages seen at once
  const GAP = 14;        // px between them, fanned out
  const LIFETIME = 4000; // ms a message stays
  const LEAVING = 200;   // ms it has to leave in
  const SWIPE = 45;      // px that dismiss it
  const FLICK = 0.11;    // px per ms that do too, however short

  const host = document.getElementById('toasts');
  const list = document.getElementById('toasts-list');
  const live = document.getElementById('toasts-live');

  let toasts = []; // newest first: { id, el, height, offset, left, since, timer, removed, onClose }
  let hovering = false, swiping = false, held = false;

  const find = (id) => toasts.find((toast) => toast.id === id && !toast.removed);
  const focused = () => toasts.find((toast) => toast.el.contains(document.activeElement));
  // Reaching a message behind the front one opens the pile, or it would be used unseen.
  const expanded = () => hovering || swiping || (Boolean(focused()) && focused() !== toasts[0]);

  // --- where each one stands ---

  function arrange() {
    const open = expanded(), front = toasts.find((toast) => !toast.removed) ?? toasts[0];
    let before = 0;
    toasts.forEach((toast, index) => {
      const { el } = toast;
      // One on its way out goes from where it was.
      if (!toast.removed) { toast.offset = before; before += toast.height + GAP; }
      el.dataset.front = index === 0;
      el.dataset.expanded = open;
      el.dataset.visible = index < VISIBLE;
      el.inert = index >= VISIBLE || toast.removed;
      el.style.setProperty('--index', index);
      el.style.setProperty('--offset', `${toast.offset}px`);
      el.style.setProperty('--height', `${toast.height}px`);
      el.style.setProperty('--front-height', `${front.height}px`);
      el.style.zIndex = toasts.length - index;
    });
    keepTime();
  }
  function measure(toast) {
    toast.el.style.height = 'auto';
    toast.height = toast.el.offsetHeight;
    toast.el.style.height = '';
  }

  // --- time ---

  // Nothing leaves while someone is reading, typing in, or reaching for it.
  function keepTime() {
    const wait = held || document.hidden || expanded() || Boolean(focused()?.el.querySelector('input:focus, :focus-visible'));
    for (const toast of toasts) {
      if (toast.removed || toast.left === Infinity) continue;
      if (wait && toast.timer) {
        clearTimeout(toast.timer);
        toast.timer = null;
        toast.left = Math.max(1000, toast.left - (performance.now() - toast.since));
      } else if (!wait && !toast.timer) {
        toast.since = performance.now();
        toast.timer = setTimeout(() => dismiss(toast.id), toast.left);
      }
    }
  }
  function hold(on) { held = on; keepTime(); }

  // --- coming and going ---

  // A message sits above everything, open dialogs included.
  function raise() {
    if (host.matches(':popover-open')) {
      if (host.contains(document.activeElement)) return;
      host.hidePopover();
    }
    Popovers.adopt(host);
    host.showPopover();
  }
  // Read out once, then cleared, so nobody reading the page meets it twice.
  let spoken = 0;
  function say(text) {
    clearTimeout(spoken);
    live.textContent = '';
    requestAnimationFrame(() => { live.textContent = text; });
    spoken = setTimeout(() => { live.textContent = ''; }, 1500);
  }

  // Shows an element as a message. The same id again brings that one back to
  // the front, with its time starting over.
  function show({ id = crypto.randomUUID(), content, text, duration = LIFETIME, onClose }) {
    let toast = find(id);
    if (toast) {
      clearTimeout(toast.timer);
      Object.assign(toast, { timer: null, left: duration });
      toasts = [toast, ...toasts.filter((other) => other !== toast)];
      raise();
    } else {
      const el = document.createElement('li');
      el.className = 'toast';
      el.append(...[content].flat());
      toast = { id, el, height: 0, offset: 0, left: duration, since: 0, timer: null, removed: false, onClose };
      toasts.unshift(toast);
      list.prepend(el);
      raise();
      measure(toast);
      swipe(toast);
      // It has to be drawn below the edge once to rise from there.
      el.getBoundingClientRect();
      getComputedStyle(el).transform;
      el.dataset.mounted = 'true';
    }
    arrange();
    if (text) say(text);
    return id;
  }
  function dismiss(id) {
    const toast = find(id);
    if (!toast) return;
    clearTimeout(toast.timer);
    toast.removed = true;
    toast.el.dataset.removed = 'true';
    arrange();
    toast.onClose?.();
    setTimeout(() => {
      toast.el.remove();
      toasts = toasts.filter((other) => other !== toast);
      if (!toasts.length) { hovering = false; if (host.matches(':popover-open')) host.hidePopover(); }
      arrange();
    }, LEAVING);
  }

  function clear() { for (const { id } of [...toasts]) dismiss(id); }

  // A line of text, with at most one thing to do about it.
  function message(text, action = null) {
    const id = crypto.randomUUID(), words = document.createElement('p');
    words.className = 'toast__text';
    words.textContent = text;
    const content = [words];
    if (action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'toast__action';
      button.textContent = action.label;
      button.addEventListener('click', () => { dismiss(id); action.run(); });
      content.push(button);
    }
    return show({ id, content, text, duration: action ? 8000 : LIFETIME });
  }

  // --- swiping ---

  function swipe(toast) {
    const { el } = toast;
    let from = null, amount = 0;
    el.addEventListener('pointerdown', (event) => {
      if (event.button || toast.removed || event.target.closest('button, input, a')) return;
      el.setPointerCapture(event.pointerId);
      from = { y: event.clientY, at: performance.now() };
      amount = 0;
      swiping = true;
      el.dataset.swiping = 'true';
      arrange();
    });
    el.addEventListener('pointermove', (event) => {
      if (!from) return;
      const moved = event.clientY - from.y;
      // Down follows the finger; up gives a little and resists.
      amount = moved > 0 ? moved : moved / (1.5 + Math.abs(moved) / 20);
      el.style.setProperty('--swipe', `${amount}px`);
    });
    const release = (event) => {
      if (!from) return;
      const speed = amount / (performance.now() - from.at);
      from = null;
      swiping = false;
      delete el.dataset.swiping;
      if (event.type === 'pointerup' && (amount >= SWIPE || (amount > 4 && speed > FLICK))) {
        el.dataset.swiped = 'true';
        dismiss(toast.id);
      } else {
        el.style.removeProperty('--swipe');
        arrange();
      }
    };
    el.addEventListener('pointerup', release);
    el.addEventListener('pointercancel', release);
  }

  // --- pointing and focus ---

  list.addEventListener('pointerover', () => { if (!hovering) { hovering = true; arrange(); } });
  list.addEventListener('pointerleave', () => { hovering = false; arrange(); });
  list.addEventListener('focusin', arrange);
  list.addEventListener('focusout', () => setTimeout(arrange));
  document.addEventListener('visibilitychange', keepTime);
  addEventListener('resize', () => { if (toasts.length) { toasts.forEach(measure); arrange(); } });

  window.Toaster = { show, dismiss, clear, message, hold };
})();
