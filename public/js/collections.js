// Collections: saving images into hand-made sets.
//
//   Add to collection (Details, an image's menu, or select mode) opens a
//                    picker: recent collections first, a box that filters
//                    them, and Enter on a new name creates it.
//
// Every add or remove shows a toast with Undo, which takes back exactly the
// images that changed. Exposes window.Collections.
(function () {
  'use strict';

  const picker = document.getElementById('collect-picker');
  const form = document.getElementById('collect-form');
  const input = document.getElementById('collect-name');
  const list = document.getElementById('collect-list');

  let pending = null; // { imageIds, onDone }

  const byRecent = () => [...(App.state.collections ?? [])].sort((a, b) => (b.usedAt ?? b.createdAt).localeCompare(a.usedAt ?? a.createdAt));
  const toast = (text, action) => Toaster.message(text, action);
  const plural = (n) => `${n} image${n === 1 ? '' : 's'}`;

  // --- changes ---

  async function add(collection, imageIds, { quiet = false } = {}) {
    const { added } = await Api.addToCollection(collection.id, imageIds);
    await App.refresh();
    dispatchEvent(new Event('collections:changed'));
    if (!quiet) {
      const already = imageIds.length - added.length;
      const text = imageIds.length === 1
        ? (added.length ? `Saved to ${collection.name}` : `Already in ${collection.name}`)
        : `Added ${plural(added.length)} to ${collection.name}${already ? ` (${already} already there)` : ''}`;
      toast(text, added.length ? { label: 'Undo', run: () => remove(collection.id, added, { quiet: true }) } : null);
    }
    return added;
  }
  async function remove(collectionId, imageIds, { quiet = false } = {}) {
    await Api.removeFromCollection(collectionId, imageIds);
    await App.refresh();
    dispatchEvent(new Event('collections:changed'));
    const collection = App.state.collections.find((entry) => entry.id === collectionId);
    if (!quiet && collection) toast(`Removed ${imageIds.length === 1 ? 'from' : `${plural(imageIds.length)} from`} ${collection.name}`, { label: 'Undo', run: () => add(collection, imageIds, { quiet: true }) });
  }
  async function create(name) {
    const { collection } = await Api.createCollection(name);
    return collection;
  }

  // --- the picker ---

  function render() {
    const query = input.value.trim().toLowerCase();
    const collections = byRecent().filter((collection) => !query || collection.name.toLowerCase().includes(query));
    const items = collections.map((collection) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'popover__item popover__item--row';
      button.dataset.collection = collection.id;
      const all = pending?.imageIds.every((id) => collection.imageIds.includes(id));
      const name = document.createElement('span');
      name.textContent = collection.name;
      const meta = document.createElement('span');
      meta.className = 'muted';
      meta.textContent = all ? 'Added' : collection.imageIds.length.toLocaleString();
      button.append(name, meta);
      if (all) button.setAttribute('aria-description', 'already holds these images');
      item.append(button);
      return item;
    });
    const exact = byRecent().some((collection) => collection.name.toLowerCase() === query);
    if (query && !exact) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'popover__item popover__item--new';
      button.dataset.create = input.value.trim();
      button.textContent = `Create “${input.value.trim()}”`;
      item.append(button);
      items.push(item);
    }
    if (!items.length) {
      const empty = document.createElement('li');
      empty.className = 't-sm muted popover__empty';
      empty.textContent = 'Type a name to create your first collection.';
      items.push(empty);
    }
    list.replaceChildren(...items);
  }

  async function choose({ collectionId, name }) {
    const job = pending;
    if (!job) return;
    Popovers.close(picker);
    try {
      const collection = collectionId ? App.state.collections.find((entry) => entry.id === collectionId) : await create(name);
      await add(collection, job.imageIds);
      job.onDone?.(collection);
    } catch (error) { toast(error.message); }
  }

  function pick({ imageIds, anchor, onDone }) {
    pending = { imageIds, onDone };
    input.value = '';
    render();
    Popovers.open(picker, anchor);
  }

  input.addEventListener('input', render);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const first = list.querySelector('[data-collection], [data-create]');
    if (first) choose(first.dataset.collection ? { collectionId: first.dataset.collection } : { name: first.dataset.create });
  });
  list.addEventListener('click', (event) => {
    const button = event.target.closest('[data-collection], [data-create]');
    if (button) choose(button.dataset.collection ? { collectionId: button.dataset.collection } : { name: button.dataset.create });
  });
  // Down arrow moves from the box into the list, as in a combobox.
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); list.querySelector('button')?.focus(); }
  });
  list.addEventListener('keydown', (event) => {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const buttons = [...list.querySelectorAll('button')];
    const index = buttons.indexOf(document.activeElement);
    const next = event.key === 'ArrowDown' ? buttons[index + 1] : buttons[index - 1];
    (next ?? (event.key === 'ArrowUp' ? input : buttons.at(-1))).focus();
  });
  picker.addEventListener('toggle', (event) => { if (event.newState === 'closed') pending = null; });

  window.Collections = { pick, add, remove, toast };
})();
