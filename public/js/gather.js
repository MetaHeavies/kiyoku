// What dropping an image looks like. Dropped on another image, the two gather
// into a stack right there, with a field for the name under it. It waits there
// for as long as it takes, and more images can be dropped on it; named, it goes
// into its row in the library. Only the tick or Enter saves it. Dropped on a row, the image goes
// into it from where it was let go.
//
// The browser takes its own picture of the dragged image away on the drop, so
// these are copies that carry on from the same spot. The tiles themselves stay
// where they are, unseen, and the grid never moves. Exposes window.Gather.
(function () {
  'use strict';

  const AWAY = 300; // ms, as in styles.css (.gather__card)
  const layer = document.getElementById('gather');
  const veil = document.getElementById('gather-veil');
  const form = document.getElementById('gather-form');
  const input = document.getElementById('gather-name');
  const problem = document.getElementById('gather-problem');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  let now = null; // { ids, cards, at (px down the image dropped on), free, make, busy, done } while a stack is being named

  const wait = (ms) => (calm.matches ? Promise.resolve() : new Promise((resolve) => setTimeout(resolve, ms)));
  const body = (id) => Grid.tileHandle(id)?.el.firstElementChild;
  const middle = (box) => ({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
  const clamp = (value, low, high) => Math.max(low, Math.min(value, high));

  // --- the copies ---

  function pose({ el, width, height }, { x, y, scale = 1, turn = 0, opacity = 1 }, { still = false } = {}) {
    if (still) el.style.transition = 'none';
    el.style.transform = `translate(${x - width / 2}px, ${y - height / 2}px) rotate(${turn}deg) scale(${scale})`;
    el.style.opacity = opacity;
    if (still) { el.getBoundingClientRect(); el.style.transition = ''; }
  }
  function copy(id, width, height) {
    const img = Grid.tileHandle(id).img;
    const el = Object.assign(document.createElement('img'), { className: 'gather__card', src: img.currentSrc || img.src, alt: '', draggable: false });
    el.style.width = `${width}px`; el.style.height = `${height}px`;
    layer.append(el);
    return { id, el, width, height };
  }
  // An image as large as fits in a box. A very tall one keeps enough width to
  // be seen, and shows its middle.
  function fit(id, width, height) {
    const { ratio } = Grid.tileHandle(id), wide = Math.max(Math.min(width, height * ratio), width * 0.6);
    return [wide, Math.min(wide / ratio, height)];
  }

  // --- a stack, over the image dropped on ---

  function place(options) {
    if (!now) return;
    const tile = Grid.tileHandle(now.ids[0]);
    if (!tile) return;
    const box = tile.el.getBoundingClientRect(), x = middle(box).x, y = box.top + now.at;
    // Fanned about the middle, the newest on top, and wider to take one in.
    const last = now.cards.length - 1, step = Math.min(1, 2 / last) * (now.open ? 2 : 1);
    now.cards.forEach((card, i) => { const side = (i - last / 2) * step; pose(card, { x: x + side * 16, y: y + side * 8, scale: 0.9, turn: side * 10 }, options); });
    // The name goes under it, or as near as the window allows.
    const width = clamp(box.width, 256, innerWidth - 16), top = document.getElementById('topbar').offsetHeight + 8;
    form.style.width = `${width}px`;
    form.style.left = `${clamp(x - width / 2, 8, innerWidth - width - 8)}px`;
    form.style.top = `${clamp(y + now.cards[0].height / 2 + 8, top, Math.max(top, innerHeight - form.offsetHeight - 8))}px`;
  }
  const follow = () => place({ still: true });

  // from: where the dragged image was let go, and how large it was there.
  // make(name) saves the collection and gives back its row, or throws why not.
  function stack(ids, { from, name, make }) {
    const [target, dragged] = ids, box = Grid.tileHandle(target).el.getBoundingClientRect();
    // Of an image nearly as tall as the window, the part by the pointer, with
    // room under it for the name.
    const height = Math.min(box.height, innerHeight * 0.55), bar = document.getElementById('topbar').offsetHeight;
    const y = clamp(from.y, bar + height / 2, innerHeight - height / 2 - 60), at = clamp(y - box.top, height / 2, box.height - height / 2);
    const cards = [copy(target, box.width, height), copy(dragged, ...fit(dragged, box.width, height))];
    if (box.height > height) cards[0].el.style.objectPosition = `50% ${(at - height / 2) / (box.height - height) * 100}%`;
    pose(cards[0], { x: middle(box).x, y: box.top + at, scale: 0.9, turn: -4 }, { still: true });
    pose(cards[1], { x: from.x, y: from.y, scale: from.width / cards[1].width }, { still: true });
    for (const id of ids) body(id).classList.add('tile__body--gathered');
    return new Promise((done) => {
      now = { ids: [...ids], cards, at, free: name, make, open: false, busy: false, done };
      document.body.classList.add('gathering');
      say('');
      input.value = name;
      form.hidden = false;
      veil.hidden = false;
      layer.dataset.landing = '';
      place();
      addEventListener('scroll', follow, { passive: true });
      addEventListener('resize', follow);
    });
  }
  // One more, let go on the stack.
  function add(id, from) {
    if (!now || now.busy || now.ids.includes(id)) return;
    const { width, height } = now.cards[0], card = copy(id, ...fit(id, width, height));
    pose(card, { x: from.x, y: from.y, scale: from.width / card.width }, { still: true });
    body(id).classList.add('tile__body--gathered');
    now.ids.push(id);
    now.cards.push(card);
    now.open = false;
    place();
  }
  function open(on) { if (now && now.open !== on) { now.open = on; place(); } }
  // A name nobody has touched is there to be typed over; one being typed is not.
  function focus() {
    if (document.activeElement === input) return;
    input.focus({ preventScroll: true });
    if (input.value === now.free) input.select();
  }
  function say(text) { problem.textContent = text; problem.hidden = !text; }

  // Shows the tiles again, in the places they never left.
  function restore(ids) {
    for (const id of ids) {
      const el = body(id);
      if (!el?.classList.contains('tile__body--gathered')) continue;
      el.classList.remove('tile__body--gathered');
      if (!calm.matches) el.animate([{ opacity: 0, scale: 0.96 }, { opacity: 1, scale: 1 }], { duration: 240, easing: 'cubic-bezier(0.23, 1, 0.32, 1)' });
    }
  }
  function close() {
    form.hidden = true;
    veil.hidden = true;
    document.body.classList.remove('gathering');
    delete layer.dataset.landing;
    removeEventListener('scroll', follow);
    removeEventListener('resize', follow);
  }

  async function keep() {
    const job = now;
    if (!job || job.busy) return;
    job.busy = true;
    let row;
    try { row = await job.make(input.value.trim() || job.free, job.ids); } catch (error) {
      job.busy = false;
      say(error.message);
      place();
      input.focus({ preventScroll: true });
      input.select();
      return;
    }
    close();
    now = null;
    await into(job.cards, row);
    restore(job.ids);
    job.done();
  }
  // Every image goes back to its place, and nothing is made.
  async function cancel() {
    const job = now;
    if (!job || job.busy) return;
    now = null;
    close();
    for (const card of job.cards) {
      const tile = Grid.tileHandle(card.id), box = tile?.el.getBoundingClientRect();
      if (box?.width) pose(card, { x: middle(box).x, y: card === job.cards[0] ? box.top + job.at : middle(box).y, scale: box.width / card.width });
      else card.el.style.opacity = 0;
    }
    await wait(AWAY);
    for (const card of job.cards) { body(card.id)?.classList.remove('tile__body--gathered'); card.el.remove(); }
    if (document.activeElement === document.body) Grid.tileHandle(job.ids.at(-1))?.el.focus({ preventScroll: true });
    job.done();
  }

  form.addEventListener('submit', (event) => { event.preventDefault(); keep(); });
  document.getElementById('gather-cancel').addEventListener('click', cancel);
  input.addEventListener('input', () => { if (!problem.hidden) { say(''); place(); } });
  document.addEventListener('keydown', (event) => {
    if (!now || event.key !== 'Escape' || document.querySelector('dialog[open], :popover-open:not([popover="manual"])')) return;
    event.preventDefault();
    event.stopPropagation();
    cancel();
  }, true);
  // While it waits, pressing an image or the page behind does nothing.
  const grid = document.getElementById('grid');
  for (const type of ['click', 'dblclick', 'contextmenu']) {
    document.addEventListener(type, (event) => {
      if (!now || form.contains(event.target)) return;
      const inGrid = grid.contains(event.target);
      if (inGrid) { event.preventDefault(); event.stopPropagation(); }
      if (inGrid || !event.target.closest('button, a, input, select, [popover], dialog')) focus();
    }, true);
  }
  // Looking at something without these images in it puts the stack away.
  addEventListener('app:rendered', () => {
    if (!now || now.busy) return;
    const showing = new Set(App.visibleIds());
    if (!now.ids.every((id) => showing.has(id))) cancel();
  });

  // --- into the library ---

  async function into(cards, row) {
    if (row) {
      const box = row.getBoundingClientRect(), { x, y } = middle(box);
      for (const card of cards) pose(card, { x, y, scale: Math.min(1, box.height / Math.max(card.width, card.height)), opacity: 0 });
      layer.dataset.leaving = '';
      await wait(AWAY);
      delete layer.dataset.leaving;
    }
    for (const card of cards) card.el.remove();
  }
  // One image, let go on a row.
  function drop(id, from, row) {
    if (calm.matches) return Promise.resolve();
    const card = copy(id, from.width, from.height);
    pose(card, { x: from.x, y: from.y }, { still: true });
    return into([card], row);
  }

  window.Gather = { stack, add, open, focus, drop, active: () => Boolean(now) };
})();
