// The two side panels: the library on the left, details on the right. They are
// one kind of thing and behave alike.
//
// Each sits beside the grid while the grid keeps enough room. As the window
// narrows the library gives way first, then details, and both come back when
// there is room. Asked for while there is none, a panel lies over the grid
// until it is dismissed. Both start closed; how each is left is remembered.
// The library's header is its button in the top bar; details has its own.
// Exposes window.Panels.
(function () {
  'use strict';

  const GRID = 480; // px the grid keeps before a panel gives way
  const body = document.body;
  const side = (name, panel, toggle, close) => ({
    name, panel: document.getElementById(panel), toggle: document.getElementById(toggle), close: close && document.getElementById(close),
    wanted: localStorage.getItem(`panel-${name}`) === 'open', // closed until asked for, then as last left
    room: false, over: false,
  });
  const start = side('start', 'library-panel', 'scope-toggle');
  const end = side('end', 'detail-drawer', 'details-toggle', 'detail-drawer-close');
  const sides = [start, end];
  const beside = (one) => one.wanted && one.room;
  const isOpen = (one) => one.over || beside(one);
  let lent = false; // details belongs to the opened image just now

  function measure() {
    const width = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--panel'));
    const free = document.documentElement.clientWidth - GRID;
    end.room = free >= width;
    start.room = free - (beside(end) ? width : 0) >= width;
    for (const one of sides) if (beside(one)) one.over = false;
  }
  function paint() {
    let moved = false;
    for (const one of sides) {
      const inline = beside(one), open = isOpen(one);
      moved ||= body.hasAttribute(`data-${one.name}`) !== inline;
      body.toggleAttribute(`data-${one.name}`, inline);
      one.toggle.setAttribute('aria-expanded', String(open));
      if (one === end && lent) continue;
      one.panel.toggleAttribute('data-over', one.over);
      setOpen(one.panel, open);
    }
    return moved;
  }
  function setOpen(panel, on) { panel.toggleAttribute('data-open', on); panel.inert = !on; }
  function update() {
    measure();
    // The grid follows in the same frame, keeping its place on the page.
    if (paint()) Grid.layout({ panel: true });
  }

  function show(one, { focus = false } = {}) {
    if (isOpen(one)) return;
    // Room is judged as if it were open already.
    const was = one.wanted;
    one.wanted = true;
    measure();
    if (one.room) localStorage.setItem(`panel-${one.name}`, 'open');
    else { one.wanted = was; for (const other of sides) other.over = other === one; }
    update();
    if (focus && one.over) (one.close ?? one.panel.querySelector('[aria-current]'))?.focus({ preventScroll: true });
  }
  function hide(one) {
    if (!isOpen(one)) return;
    const inside = one.panel.contains(document.activeElement);
    if (one.over) one.over = false;
    else { one.wanted = false; localStorage.setItem(`panel-${one.name}`, 'closed'); }
    if (inside) one.toggle.focus({ preventScroll: true });
    update();
  }
  // Lies over the grid for a moment, so nothing under the pointer moves.
  function visit(one) {
    if (isOpen(one)) return;
    for (const other of sides) other.over = other === one;
    update();
  }
  // Puts away a panel that is only visiting; one beside the grid stays.
  function tuck(one) { if (one.over) hide(one); }

  for (const one of sides) {
    one.toggle.addEventListener('click', () => (isOpen(one) ? hide(one) : show(one, { focus: true })));
    one.close?.addEventListener('click', () => { if (!(one === end && lent)) hide(one); });
  }
  addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.target.closest?.('.panel__rename, .detail__tag-form, #brief-card') || Gather.active() || document.querySelector('dialog[open], :popover-open:not([popover="manual"])')) return;
    const visiting = sides.find((one) => one.over);
    if (!visiting) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    hide(visiting);
  }, true);
  // Pressing beside the library puts it away. Details stays, to follow the
  // next image chosen.
  document.addEventListener('pointerdown', (event) => {
    if (!Gather.active() && !event.target.closest('.panel, .toaster, [popover], dialog') && !start.toggle.contains(event.target)) tuck(start);
  });
  addEventListener('resize', update);

  // An opened image shows the same details panel over itself, so the panel
  // moves in with it and back out again. Everything outside a modal dialog is
  // out of reach.
  function move(host) {
    host.append(end.panel);
    end.panel.getBoundingClientRect(); // drawn once in its new home, so it can slide from there
  }
  function lend(dialog) { if (!lent) { lent = true; move(dialog); end.panel.removeAttribute('data-over'); } }
  function takeBack() { if (lent) { move(body); lent = false; update(); } }

  // The panels start below the top bar, however many lines it takes.
  const bar = document.getElementById('topbar');
  new ResizeObserver(() => document.documentElement.style.setProperty('--bar', `${bar.offsetHeight}px`)).observe(bar);

  update();
  // The first time they are simply there.
  requestAnimationFrame(() => requestAnimationFrame(() => body.setAttribute('data-panels', '')));

  const named = (act) => (name, options) => act(name === 'start' ? start : end, options);
  window.Panels = { isOpen: named(isOpen), show: named(show), hide: named(hide), visit: named(visit), tuck: named(tuck), setOpen, lend, takeBack };
})();
