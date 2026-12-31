// Images whose file has moved. Asks about it once, and finds the files again: choose
// a folder, see what is there, then reconnect. Nothing changes before that
// last press, and it can be undone.
// Exposes window.Missing.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const dialog = $('find-files'), title = $('find-title'), note = $('find-note'), message = $('find-message');
  const pathForm = $('find-path-form'), allRow = $('find-all-row'), pairEl = $('find-pair');
  const main = $('find-main'), second = $('find-second'), third = $('find-third');
  const number = (n) => n.toLocaleString();
  const images = (n) => `${number(n)} image${n === 1 ? '' : 's'}`;
  const missing = () => App.state.images.filter((image) => image.missing);

  let looking = false;
  let actions = [];
  let asking = false; // whether the window asks about files nobody looked for yet

  // Every step is a heading, at most a line under it, and what can be done.
  // The first action is the main one.
  function show({ heading, line = '', path = false, others = 0, pair = null, buttons = [] }) {
    asking = false;
    title.textContent = heading;
    note.textContent = line; note.hidden = !line;
    message.textContent = '';
    pathForm.hidden = !path;
    allRow.hidden = !others;
    $('find-all').checked = false;
    if (others) $('find-all-label').textContent = `Also add ${others === 1 ? 'the other image' : `the ${number(others)} other images`} in this folder`;
    pairEl.hidden = !pair;
    if (pair) {
      const image = App.state.images.find((entry) => entry.id === pair.imageId);
      $('find-old').src = `/api/assets/${pair.imageId}/thumbnail?r=${image?.revision ?? 1}`;
      $('find-new').src = `/api/missing/lookalikes/${pair.imageId}?n=${encodeURIComponent(pair.name)}`;
      $('find-old-name').textContent = image ? `${image.originalName} · ${image.width} × ${image.height}` : '';
      $('find-new-name').textContent = `${pair.name} · ${pair.width} × ${pair.height}`;
    }
    actions = buttons;
    [main, second, third].forEach((button, n) => {
      button.hidden = !buttons[n];
      if (buttons[n]) button.textContent = buttons[n].label;
    });
    if (dialog.open) title.focus({ preventScroll: true });
  }
  async function attempt(run) {
    for (const button of [main, second, third]) button.disabled = true;
    try { await run(); } catch (error) { message.textContent = error.message; }
    finally { for (const button of [main, second, third]) button.disabled = false; }
  }
  [main, second, third].forEach((button, n) => button.addEventListener('click', () => {
    // Cancel has to work while something else is still going on.
    if (actions[n]?.now) actions[n].run(); else attempt(actions[n].run);
  }));

  const elsewhere = { label: 'Look somewhere else', run: () => pickOrType() };
  const done = { label: 'Done', run: async () => dialog.close() };
  const cancel = { label: 'Cancel', now: true, run: () => { Api.post('/api/missing/cancel').catch(() => {}); } };

  function start() {
    const picker = App.state.capabilities?.folderPicker;
    show({
      heading: `Find ${images(missing().length)}`, line: 'Where did you move the files?', path: !picker,
      buttons: picker ? [{ label: 'Choose folder', run: choose }, { ...done, label: 'Not now' }] : [{ label: 'Look here', run: () => look($('find-path').value) }, { ...done, label: 'Not now' }],
    });
  }
  async function choose() {
    const { path, cancelled } = await Api.post('/api/missing/choose');
    if (!cancelled) await look(path);
  }
  async function pickOrType() { if (App.state.capabilities?.folderPicker) await choose(); else start(); }
  pathForm.addEventListener('submit', (event) => { event.preventDefault(); attempt(() => look($('find-path').value)); });

  // Shows progress while the server looks; the answer replaces it.
  async function wait(heading, request) {
    show({ heading, line: 'Starting', buttons: [cancel] });
    main.disabled = false;
    looking = true;
    try { return await request(); }
    catch (error) { start(); throw error; }
    finally { looking = false; }
  }
  App.events.addEventListener('missing:progress', (event) => {
    if (!looking) return;
    const { looked, folders, found, wanted, compared, total } = JSON.parse(event.data);
    note.textContent = compared ? `Comparing ${number(compared)} of ${number(total)}` : found ? `${number(found)} of ${number(wanted)} found` : folders ? `${images(looked)} in ${number(folders)} folder${folders === 1 ? '' : 's'}` : `${number(looked)} of ${number(total)}`;
  });

  async function look(path) {
    const name = path.replace(/\/+$/, '').split('/').pop();
    const found = await wait(`Looking in ${name}`, () => Api.post('/api/missing/find', { path }));
    if (found.cancelled) { start(); return; }
    if (!found.found) { rest(found.missing, found.others, `None found in ${found.name}`); return; }
    show({
      heading: found.found === found.missing ? `Found ${found.missing === 1 ? 'it' : `all ${number(found.missing)}`}` : `Found ${number(found.found)} of ${number(found.missing)}`,
      line: `In ${found.name}`, others: found.others,
      buttons: [{ label: `Reconnect ${number(found.found)}`, run: () => reconnect(found) }, elsewhere],
    });
  }
  async function reconnect({ others }) {
    const { reconnected, left } = await Api.post('/api/missing/reconnect', { all: $('find-all').checked });
    await App.refresh();
    if (left) rest(left, $('find-all').checked ? 0 : others); else finish();
    Toaster.message(`${images(reconnected)} reconnected`, { label: 'Undo', run: async () => {
      try { await Api.post('/api/missing/undo'); await App.refresh(); if (dialog.open) start(); } catch (error) { Toaster.message(error.message); }
    } });
  }
  // Nothing left to find, so nothing left to show in that view either.
  function finish() {
    dialog.close();
    if (App.showingMissing()) App.setScope(null);
  }
  // What is still missing, and what else can be tried.
  function rest(left, others, heading = `${number(left)} still missing`) {
    show({ heading, line: heading.endsWith('missing') ? '' : `${number(left)} still missing`, buttons: [elsewhere, ...(others ? [{ label: 'Find lookalikes', run: lookalikes }] : []), done] });
  }

  // Files that only look the same are shown one by one, old beside new.
  async function lookalikes() {
    const { pairs, cancelled } = await wait('Finding lookalikes', () => Api.post('/api/missing/lookalikes'));
    if (cancelled || !pairs.length) { rest(missing().length, 0, cancelled ? undefined : 'No lookalikes'); return; }
    const next = (n) => {
      const pair = pairs[n];
      if (!pair) { if (missing().length) rest(missing().length, 0); else finish(); return; }
      show({
        heading: 'Same image?', line: `${number(n + 1)} of ${number(pairs.length)}`, pair,
        buttons: [
          { label: 'Use this file', run: async () => { await Api.post(`/api/missing/lookalikes/${pair.imageId}/accept`); await App.refresh(); next(n + 1); } },
          { label: 'Skip', run: async () => next(n + 1) }, done,
        ],
      });
    };
    next(0);
  }

  function find() {
    if (dialog.open) return;
    start();
    dialog.showModal();
    title.focus({ preventScroll: true });
  }
  dialog.addEventListener('close', () => { if (looking) cancel.run(); answered(); });
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });

  async function remove() {
    const inView = App.showingMissing();
    await App.takeOut(() => Api.post('/api/missing/remove'));
    if (inView) App.setScope(null);
  }

  // --- asking, once ---

  // Closing the window, however it is done, is the answer: the same images are
  // not asked about again. A window that is already open goes first.
  const asked = new Set();
  const fresh = () => missing().filter((image) => !image.missingAsked && !asked.has(image.id));
  function ask() {
    const count = fresh().length;
    if (!count || App.state.following || document.querySelector('dialog[open]')) return;
    show({
      heading: count === 1 ? '1 image can’t find its file' : `${images(count)} can’t find their files`, line: `Did you move ${count === 1 ? 'it' : 'them'}?`,
      buttons: [{ label: 'Find files', run: pickOrType }, { ...done, label: 'Not now' }],
    });
    asking = true; dialog.showModal();
    title.focus({ preventScroll: true });
  }
  // Kiyoku found the files by itself, in a folder that is new to the library.
  // That folder came in for them only, and can bring in the rest.
  let offered = null;
  const settled = new Set(); // answered here, while the page still hears otherwise
  function whereOf({ name, path }) {
    const [, volumes, drive, ...rest] = path.split('/');
    return volumes === 'Volumes' && rest.length ? `${name} on ${drive}` : name;
  }
  function offer() {
    const source = (App.state.sources ?? []).find((entry) => entry.ask && entry.only && entry.others && entry.status === 'ready' && !settled.has(entry.id));
    if (!source || document.querySelector('dialog[open]')) return Boolean(source);
    offered = source.id;
    show({
      heading: `Also add the other images in ${whereOf(source)}?`,
      buttons: [{ label: 'Add', run: async () => { await Api.post(`/api/sources/${source.id}/all`); dialog.close(); } }, { ...done, label: 'Not now' }],
    });
    dialog.showModal(); title.focus({ preventScroll: true });
    return true;
  }
  const next = () => { if (!offer()) ask(); };
  function answered() {
    // Closing it is an answer too, so it is asked once.
    if (offered) { settled.add(offered); Api.post(`/api/sources/${offered}/asked`).catch(() => {}); offered = null; return; }
    const all = fresh(); if (!all.length) return;
    for (const image of all) asked.add(image.id);
    Api.post('/api/missing/asked').catch(() => {});
  }
  addEventListener('library:state', () => {
    for (const image of App.state.images) if (!image.missing) asked.delete(image.id);
    // The files turned up while it was asking.
    if (asking && dialog.open && !missing().length) dialog.close();
    next();
  });
  document.addEventListener('close', (event) => { if (event.target !== dialog) next(); }, true);
  App.events.addEventListener('missing:moved', (event) => {
    const { count, place } = JSON.parse(event.data);
    Toaster.message(place ? `${images(count)} moved to ${place}` : `${images(count)} moved`);
  });
  App.events.addEventListener('missing:reconnected', (event) => { Toaster.message(`${images(JSON.parse(event.data).count)} reconnected`); });

  $('detail-find').addEventListener('click', find);
  window.Missing = { find, remove };
})();
