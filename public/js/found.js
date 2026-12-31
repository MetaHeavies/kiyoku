// Adding images: let Kiyoku search the Mac for folders, add folders yourself, or
// add single images. A search adds nothing until its folders are chosen.
// Exposes window.Found.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const dialog = $('found'), title = $('found-title'), list = $('found-folders'), message = $('found-message'), add = $('found-add'), options = $('found-options'), done = $('found-done'), bar = $('found-bar');
  let folders = [], turn = 0;
  const chosen = () => folders.filter((folder) => folder.on);
  const make = (tag, className, text = '') => Object.assign(document.createElement(tag), { className, textContent: text });

  const button = () => { add.disabled = !chosen().length; };
  function row(folder) {
    // With nothing to add there is nothing to switch on.
    const label = make(folder.have ? 'div' : 'label', 'settings-switch'), name = make('span', 'find__folder', folder.name), input = document.createElement('input');
    name.title = folder.path;
    if (folder.note) name.append(make('span', 't-xs muted find__folder-note', folder.note));
    Object.assign(input, { type: 'checkbox', checked: folder.on }); input.dataset.folder = folders.indexOf(folder);
    label.append(name, make('span', 'muted find__count', folder.count?.toLocaleString() ?? ''), ...(folder.have ? [] : [input]));
    return label;
  }
  // The folders of one disk, under its name.
  function place(drive, i) {
    const section = make('section', 'find__place'), name = make('h3', 't-base find__place-name');
    name.id = `found-place-${i}`; section.setAttribute('aria-labelledby', name.id);
    name.append($(drive ? 'found-drive-icon' : 'found-mac-icon').content.cloneNode(true), drive ?? 'This Mac');
    if (drive) name.append(make('span', 'muted', 'External drive'));
    section.append(name, ...folders.filter((folder) => folder.drive === drive).map(row));
    return section;
  }
  const plural = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
  const can = (what) => Boolean(App.state.capabilities?.[what]);
  // Without the Mac's own window the images are sent to the Inbox instead.
  const stay = () => (can('folderPicker') ? 'Your images stay where they are.' : '');
  // One window, four steps: options, looking, folders to choose from, or nothing.
  function show(step, heading, note = '') {
    dialog.dataset.step = step; title.textContent = heading; message.textContent = '';
    $('found-note').textContent = note; $('found-note').hidden = !note;
    list.replaceChildren(...[...new Set(folders.map((folder) => folder.drive))].map(place));
    options.hidden = step !== 'options' && step !== 'nothing';
    options.querySelector('[data-add="find"]').hidden = step === 'nothing' || !can('findImages');
    $('found-progress').hidden = step !== 'looking'; add.hidden = step !== 'folders';
    done.textContent = step === 'looking' ? 'Stop search' : 'Cancel';
    button(); title.focus({ preventScroll: true });
  }
  function looking({ done: steps, total, found, folders: places }) {
    if (dialog.dataset.step !== 'looking') return;
    bar.max = total; bar.value = steps;
    $('found-count').textContent = `${plural(found, 'image')} found in ${plural(places, 'folder')}`;
  }
  function start() { turn++; folders = []; show('options', 'Add images to your library', stay()); }
  function open() { if (!dialog.open) { dialog.showModal(); start(); } }
  async function look() {
    if (!dialog.open) dialog.showModal();
    const mine = ++turn, SELECT = 'Select the folders you’d like to include in your library.';
    folders = []; show('looking', 'Searching for images…'); looking({ done: 0, total: 1, found: 0, folders: 0 });
    try {
      const found = await Api.get('/api/folders/found');
      if (mine !== turn || !dialog.open) return;
      folders = found.folders;
      const { images = 0, folders: places = 0 } = found.total ?? {};
      if (folders.some((folder) => !folder.have)) show('folders', 'Choose folders to add', images ? `We found ${plural(images, 'new image')} across ${plural(places, 'folder')}. ${SELECT}` : SELECT);
      else show('nothing', found.counted ? 'No new images found' : 'Kiyoku couldn’t search your Mac');
      if (found.counted && found.skipped.length) message.textContent = `Kiyoku couldn’t look in ${new Intl.ListFormat('en').format(found.skipped)}.`;
    } catch (error) { if (mine === turn && dialog.open) { show('nothing', 'Kiyoku couldn’t search your Mac'); message.textContent = error.message; } }
  }
  // The Mac's own window, where there is one. The options stay until something
  // is chosen in it. Elsewhere a folder's path is typed in Settings.
  const WAYS = {
    find: look,
    async folders() {
      if (!can('folderPicker')) { dialog.close(); window.Settings?.open('library'); return; }
      const { cancelled, folders: joined, errors } = await Api.post('/api/add/folders');
      if (cancelled) return;
      dialog.close(); Activity.foldersAdded(joined); Activity.failed(errors); await App.refresh();
    },
    async images() {
      if (!can('folderPicker')) { dialog.close(); $('file-input').click(); return; }
      const result = await Api.post('/api/add/images');
      if (result.cancelled) return;
      dialog.close(); Activity.filesAdded(result); Activity.failed(result.errors); await App.refresh();
    },
  };
  $('empty-options').append(...[...options.children].map((option) => option.cloneNode(true)));
  document.addEventListener('click', async (event) => {
    const way = event.target.closest('[data-add]')?.dataset.add;
    if (!way) return;
    message.textContent = '';
    try { await WAYS[way](); } catch (error) { if (dialog.open) message.textContent = error.message; else Activity.fail(error.message); }
  });
  $('add-open').addEventListener('click', open);
  list.addEventListener('change', (event) => { folders[event.target.dataset.folder].on = event.target.checked; button(); });
  add.addEventListener('click', async () => {
    add.disabled = true;
    try {
      const { errors } = await Api.post('/api/sources/many', { paths: chosen().map((folder) => folder.path) });
      dialog.close();
      if (errors.length) Activity.fail(errors[0].error);
      await App.refresh();
    } catch (error) { message.textContent = error.message; button(); }
  });
  done.addEventListener('click', () => { if (dialog.dataset.step === 'looking') start(); else dialog.close(); });
  dialog.addEventListener('close', () => { turn++; });
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });
  // An empty library also says what it is waiting for: macOS asks before it
  // opens some folders, and the answer can be no.
  const names = (sources) => new Intl.ListFormat('en').format(sources.map((source) => source.name));
  function empty() {
    const { sources = [], images } = App.state;
    const by = (status) => sources.filter((source) => source.status === status), waiting = by('waiting'), refused = by('refused');
    if (images.length) return;
    const stuck = !waiting.length && refused.length > 0;
    $('empty-note').textContent = waiting.length ? `macOS is asking about ${names(waiting)}. Choose Allow.` : stuck ? `macOS is not letting Kiyoku open ${names(refused)}.` : stay();
    $('empty-note').hidden = !$('empty-note').textContent;
    $('empty-options').querySelector('[data-add="find"]').hidden = !can('findImages') || waiting.length > 0 || stuck;
    $('empty-allow').hidden = !stuck;
  }
  $('empty-allow').addEventListener('click', () => Api.post('/api/sources/privacy').catch((error) => Activity.fail(error.message)));
  addEventListener('library:state', empty);
  window.Found = { open, looking };
})();
