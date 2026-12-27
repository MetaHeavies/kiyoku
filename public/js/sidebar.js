// The library, in the panel on the left: everything, what is marked, and the
// collections. Choosing a row narrows the grid to it. A collection is made,
// renamed and deleted here, and images are dropped on it (see tray.js).
// Exposes window.Sidebar.
(function () {
  'use strict';

  const viewsEl = document.getElementById('library-views');
  const listEl = document.getElementById('library-collections');
  const panel = document.getElementById('library-panel');
  const newRow = document.getElementById('scope-new');

  const menu = document.getElementById('collection-menu');
  const DOTS = '<svg class="icon" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="3" cy="8" r="1.3"/><circle cx="8" cy="8" r="1.3"/><circle cx="13" cy="8" r="1.3"/></svg>';
  const menuOpen = () => menu.matches(':popover-open');

  let menuId = null; // the row the menu is about
  let lit = null; // the collection that just took something in
  let drawn = '';     // what the rows show, to leave them be while it is the same
  let editing = null; // { id, input, busy, done } while a name is being typed

  const byName = () => [...App.state.collections].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }));
  const rowFor = (id) => [...panel.querySelectorAll('[data-scope]')].find((row) => row.dataset.scope === id);
  const dotsFor = (id) => [...panel.querySelectorAll('[data-more]')].find((dots) => dots.dataset.more === id);
  const make = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });

  // --- the rows ---

  // A name and a number, and what takes the number's place under the pointer.
  // Details shows the collections of an image as these same rows.
  function line({ name, count, more }) {
    const li = document.createElement('li'), row = make('button', 'panel__row');
    row.type = 'button';
    row.append(make('span', 'panel__name', name), make('span', 'panel__count', count.toLocaleString()));
    li.append(row);
    if (!more) return { li, row };
    const button = Object.assign(make('button', 'panel__more'), { type: 'button', innerHTML: more.icon });
    button.setAttribute('aria-label', more.label);
    li.append(button);
    return { li, row, button };
  }
  function item({ id, name, count, menu: kind }) {
    // Marked and missing images have a menu while there are any.
    const has = kind && (count || kind === 'collection');
    const { li, row, button } = line({ name, count, more: has && { icon: DOTS, label: `More for ${name}` } });
    row.dataset.scope = id ?? '';
    if (App.scope() === id) row.setAttribute('aria-current', 'true');
    if (id && id === lit) row.classList.add('panel__row--over');
    if (button) { button.dataset.more = id; button.setAttribute('aria-haspopup', 'true'); }
    return li;
  }
  function render() {
    // Never from under someone typing a name or using the menu.
    if (editing || menuOpen()) return;
    // The same rows stay, and only the chosen one changes. Replaced between
    // two clicks, a row would never get its double click.
    const rows = [App.views(), byName().map((entry) => ({ id: entry.id, name: entry.name, count: entry.imageIds.length, menu: 'collection' }))];
    const now = JSON.stringify([rows, lit]);
    if (now === drawn) {
      for (const row of panel.querySelectorAll('.panel__row[data-scope]')) {
        if ((row.dataset.scope || null) === App.scope()) row.setAttribute('aria-current', 'true');
        else row.removeAttribute('aria-current');
      }
      return;
    }
    drawn = now;
    const { scope: held, more: heldMore } = panel.contains(document.activeElement) ? document.activeElement.dataset : {};
    viewsEl.replaceChildren(...rows[0].map(item));
    listEl.replaceChildren(...rows[1].map(item));
    if (held !== undefined) rowFor(held)?.focus({ preventScroll: true });
    if (heldMore !== undefined) (dotsFor(heldMore) ?? rowFor(heldMore))?.focus({ preventScroll: true });
  }

  async function removeCollection(collection) {
    if (!confirm(`Delete the collection “${collection.name}”? Its images stay in your library.`)) return;
    try {
      await Api.deleteCollection(collection.id);
      if (App.scope() === collection.id) App.setScope(null);
      await App.refresh();
    } catch (error) { Collections.toast(error.message); }
  }
  const markedIds = () => App.state.images.filter((image) => image.marked).map((image) => image.id);
  async function unmark(ids) {
    const set = async (on) => { await Api.setMarkedMany(ids, on); App.applyMarked(ids, on); };
    await set(false);
    Collections.toast(`${ids.length.toLocaleString()} image${ids.length === 1 ? '' : 's'} unmarked`, { label: 'Undo', run: () => set(true).catch((error) => Collections.toast(error.message)) });
  }

  panel.addEventListener('click', (event) => {
    const row = event.target.closest('[data-scope]');
    if (!row) return;
    App.setScope(row.dataset.scope || null);
    Panels.tuck('start');
  });

  // A double click on a collection types over its name, as Rename does.
  panel.addEventListener('dblclick', (event) => {
    const id = event.target.closest('.panel__row[data-scope]')?.dataset.scope;
    if (App.state.collections.some((entry) => entry.id === id)) edit(id);
  });

  // A name that does not fit shows whole on hover.
  document.addEventListener('pointerover', (event) => {
    const row = event.target.closest?.('.panel__row'), name = row?.querySelector('.panel__name');
    if (name) row.title = name.scrollWidth > name.clientWidth ? name.textContent : '';
  });

  // --- the menu of one row ---

  // Pressing the button again closes its menu. By the time the click arrives
  // the press has already dismissed it, so what counts is how it was before.
  let pressedOpen = false;
  panel.addEventListener('pointerdown', (event) => {
    const dots = event.target.closest('[data-more]');
    pressedOpen = Boolean(dots) && menuOpen() && menuId === dots.dataset.more;
  }, true);
  panel.addEventListener('click', (event) => {
    const dots = event.target.closest('[data-more]');
    if (!dots) return;
    const again = pressedOpen;
    pressedOpen = false;
    if (again) { Popovers.close(menu); return; }
    menuId = dots.dataset.more;
    const kind = App.views().find((view) => view.id === menuId)?.menu ?? 'collection';
    for (const choice of menu.querySelectorAll('[data-for]')) choice.hidden = choice.dataset.for !== kind;
    const collection = App.state.collections.find((entry) => entry.id === menuId), similar = menu.querySelector('[data-action="similar"]');
    if (!collection?.imageIds.length) similar.hidden = true; // nothing to be like
    menu.querySelector('[data-action="brief"]').textContent = collection?.brief ? 'Edit brief' : 'Add brief';
    menu.setAttribute('aria-label', rowFor(menuId)?.querySelector('.panel__name').textContent ?? 'Collection');
    Popovers.open(menu, dots);
  });
  menu.addEventListener('click', (event) => {
    const action = event.target.closest('[data-action]')?.dataset.action;
    const collection = App.state.collections.find((entry) => entry.id === menuId);
    if (!action) return;
    Popovers.close(menu);
    const run = {
      similar: () => collection && Similar.find(collection),
      rename: () => collection && edit(collection.id), brief: () => collection && Brief.open(collection, rowFor), delete: () => collection && removeCollection(collection),
      unmark: () => unmark(markedIds()), 'take-out': () => { const ids = markedIds(); return App.takeOut(() => Api.removeImages(ids)); },
      find: () => Missing.find(), drop: () => Missing.remove(),
    }[action];
    Promise.resolve(run()).catch((error) => Collections.toast(error.message));
  });
  // Anything that changed while it was open shows once it has closed.
  menu.addEventListener('toggle', (event) => { if (event.newState === 'closed') render(); });

  // --- a new one ---

  function freeName() {
    const taken = new Set(App.state.collections.map((entry) => entry.name.toLowerCase()));
    let name = 'New collection';
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `New collection ${n}`;
    return name;
  }
  // Made at once, as a new folder is, with its name ready to type over.
  async function create(imageIds) {
    const { collection } = await Api.createCollection(freeName(), imageIds);
    // In the list at once; the refresh catches up behind it.
    if (!App.state.collections.some((entry) => entry.id === collection.id)) App.state.collections.push(collection);
    const undo = async () => {
      try { await Api.deleteCollection(collection.id); await App.refresh(); } catch (error) { Collections.toast(error.message); }
    };
    Collections.toast('Collection created', { label: 'Undo', run: undo });
    const named = edit(collection.id);
    App.refresh().catch(() => {});
    await named;
  }
  // One that already has its name: images dropped together (see gather.js).
  // Gives back its row, lit, for them to go into.
  async function add(name, imageIds) {
    const { collection } = await Api.createCollection(name, imageIds);
    if (!App.state.collections.some((entry) => entry.id === collection.id)) App.state.collections.push(collection);
    render();
    const row = rowFor(collection.id);
    row?.scrollIntoView({ block: 'nearest' });
    row?.focus({ preventScroll: true });
    light(collection.id);
    App.refresh().catch(() => {});
    return row;
  }
  // A row that took something in stays lit until it has arrived.
  function light(id) {
    lit = id;
    rowFor(id)?.classList.add('panel__row--over');
    setTimeout(() => { if (lit !== id) return; lit = null; rowFor(id)?.classList.remove('panel__row--over'); }, 700);
  }
  newRow.addEventListener('click', (event) => {
    if (event.detail > 1) return; // a double-click makes one, not two
    create().catch((error) => Collections.toast(error.message));
  });

  // --- naming, in the row itself ---

  // Resolves once the name is settled, whichever way.
  function edit(id) {
    finish();
    render();
    const collection = App.state.collections.find((entry) => entry.id === id), row = rowFor(id);
    if (!row) return Promise.resolve();
    const input = Object.assign(make('input', 'panel__row panel__rename'), { value: collection.name, maxLength: 200, autocomplete: 'off' });
    input.setAttribute('aria-label', 'Collection name');
    return new Promise((done) => {
      editing = { id, input, busy: false, done };
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') { event.preventDefault(); commit({ again: true }); }
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish({ focus: true }); }
      });
      input.addEventListener('blur', () => { if (document.hasFocus()) commit(); });
      row.replaceWith(input);
      drawn = ''; // so the row comes back
      input.scrollIntoView({ block: 'nearest' });
      input.focus({ preventScroll: true });
      input.select();
    });
  }
  function finish({ focus = false } = {}) {
    if (!editing) return;
    const { id, done } = editing;
    editing = null;
    render();
    if (focus) rowFor(id)?.focus({ preventScroll: true });
    done();
  }
  // From Enter a refused name can be typed again; leaving the field gives up on it.
  async function commit({ again = false } = {}) {
    const mine = editing;
    if (!mine || mine.busy) return;
    const collection = App.state.collections.find((entry) => entry.id === mine.id), name = mine.input.value.trim();
    if (collection && name && name !== collection.name) {
      mine.busy = true;
      try {
        await Api.renameCollection(mine.id, name);
        const now = App.state.collections.find((entry) => entry.id === mine.id);
        if (now) now.name = name;
        App.refresh().catch(() => {});
      } catch (error) {
        mine.busy = false;
        Collections.toast(error.message);
        if (again && editing === mine) { mine.input.select(); return; }
      }
    }
    if (editing === mine) finish({ focus: again });
  }

  addEventListener('app:rendered', render);
  window.Sidebar = { create, add, light, freeName, line, byName };
})();
