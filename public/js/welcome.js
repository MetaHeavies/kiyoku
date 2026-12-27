// First run: three short steps. What Kiyoku is, which folders to include
// (the usual places offered with one press), and what you can search. It shows once, for a library with no folders; finishing or
// skipping records that on the server, and Settings → About replays it.
// Exposes window.Welcome.
(function () {
  'use strict';

  const dialog = document.getElementById('welcome');
  const $ = (id) => document.getElementById(id);
  const steps = [...dialog.querySelectorAll('.welcome__step')];
  const progress = [...dialog.querySelectorAll('.welcome__progress li')];
  const NEXT = ['Get started', 'Next', 'Start browsing'];
  let step = 0;

  function show(index) {
    step = index;
    steps.forEach((section, i) => { section.hidden = i !== index; });
    progress.forEach((item, i) => { if (i === index) item.setAttribute('aria-current', 'step'); else item.removeAttribute('aria-current'); item.classList.toggle('welcome__done', i < index); });
    $('welcome-back').hidden = index === 0;
    $('welcome-next').textContent = NEXT[index];
    $('welcome-skip').hidden = index === steps.length - 1;
    // Focus the new step's heading, so a screen reader starts reading there.
    $(`welcome-step-${index}`).focus();
    if (index === 1) renderFolders();
    if (index === 2) $('welcome-mac').hidden = !App.state.capabilities?.localVision;
    dispatchEvent(new CustomEvent('welcome:step', { detail: index }));
  }

  function open() {
    if (dialog.open) return;
    dialog.showModal();
    window.AppScroll?.lenis?.stop();
    show(0);
  }
  // Finishing, skipping and Escape all count as done: the empty library
  // still offers Add a folder, so nobody is left stuck.
  function finish() { if (dialog.open) dialog.close(); }
  dialog.addEventListener('close', () => {
    if (!document.querySelector('dialog[open]')) window.AppScroll?.lenis?.start();
    App.state.onboarded = true;
    Api.post('/api/onboarding/done').catch(() => { /* shown again next time, which is harmless */ });
  });
  $('welcome-next').addEventListener('click', () => (step < steps.length - 1 ? show(step + 1) : finish()));
  $('welcome-back').addEventListener('click', () => show(step - 1));
  $('welcome-skip').addEventListener('click', finish);
  $('welcome-replay').addEventListener('click', () => { document.getElementById('settings-dialog').close(); open(); });

  // --- folders ---

  let suggestions = [];
  async function renderFolders() {
    try { ({ folders: suggestions } = await Api.get('/api/folders/suggested')); }
    catch { suggestions = []; }
    const sources = (App.state.sources ?? []).filter((source) => source.status !== 'removed');
    const problemAt = (path) => App.folderProblem(sources.find((source) => source.path === path));
    const added = new Set(sources.map((source) => source.path));
    // The usual places first, then anything else already added.
    const rows = [
      ...suggestions.map((folder) => ({ ...folder, added: added.has(folder.path) })),
      ...sources.filter((source) => !suggestions.some((folder) => folder.path === source.path)).map((source) => ({ path: source.path, name: source.name, added: true })),
    ];
    App.rebuild($('welcome-suggestions'), rows.map((folder) => {
      const item = document.createElement('li');
      item.className = 'welcome__folder';
      const text = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = folder.name;
      const where = document.createElement('span');
      where.className = 't-xs muted welcome__path';
      where.textContent = folder.path;
      text.append(name, where);
      const problem = problemAt(folder.path);
      if (problem) {
        const why = document.createElement('span');
        why.className = 't-xs welcome__problem';
        why.textContent = problem;
        text.append(why);
      }
      const count = App.state.images.filter((image) => sources.find((source) => source.path === folder.path)?.id === image.sourceId).length;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `btn btn--small${folder.added ? ' btn--ghost' : ''}`;
      button.dataset.path = folder.path;
      button.setAttribute('aria-pressed', String(folder.added));
      button.textContent = folder.added ? `Added${count ? ` · ${count.toLocaleString()}` : ''}` : 'Add';
      button.setAttribute('aria-label', folder.added ? `${folder.name} added, ${count} images so far` : `Add ${folder.name}`);
      button.disabled = folder.added;
      item.append(text, button);
      const source = sources.find((entry) => entry.path === folder.path);
      if (source?.status === 'refused') {
        button.textContent = 'Try again'; button.disabled = false; button.dataset.retry = source.id;
        button.removeAttribute('aria-pressed'); button.setAttribute('aria-label', `Try again with ${folder.name}`);
        const allow = document.createElement('button');
        allow.type = 'button'; allow.className = 'btn btn--small btn--ghost'; allow.dataset.allow = '';
        allow.textContent = 'Open System Settings'; allow.setAttribute('aria-label', `Open System Settings for ${folder.name}`);
        item.append(allow);
      }
      return item;
    }));
    $('welcome-macos').hidden = !App.state.capabilities?.folderPermission;
    $('welcome-choose').hidden = !App.state.capabilities?.folderPicker;
    $('welcome-path-form').hidden = Boolean(App.state.capabilities?.folderPicker);
  }
  async function addFolder(work) {
    $('welcome-folders-status').textContent = '';
    try {
      const result = await work();
      if (result) $('welcome-folders-status').textContent = Activity.folder(result);
      await App.refresh();
      await renderFolders();
    } catch (error) { $('welcome-folders-status').textContent = error.message; }
  }
  $('welcome-suggestions').addEventListener('click', (event) => {
    if (event.target.closest('[data-allow]')) { Api.post('/api/sources/privacy').catch((error) => { $('welcome-folders-status').textContent = error.message; }); return; }
    const button = event.target.closest('[data-path]');
    if (!button || button.disabled) return;
    if (button.dataset.retry) { addFolder(async () => { await Api.post(`/api/sources/${button.dataset.retry}/scan`); return null; }); return; }
    const path = button.dataset.path;
    addFolder(() => Api.post('/api/sources', { path })).then(() => $('welcome-suggestions').querySelector(`[data-path="${CSS.escape(path)}"]`)?.focus());
  });
  $('welcome-choose').addEventListener('click', () => addFolder(async () => {
    const result = await Api.post('/api/sources/choose');
    return result.cancelled ? null : result;
  }));
  $('welcome-path-form').addEventListener('submit', (event) => {
    event.preventDefault();
    addFolder(async () => { const result = await Api.post('/api/sources', { path: $('welcome-path').value.trim() }); $('welcome-path').value = ''; return result; });
  });
  // Counts climb as folders are read.
  addEventListener('library:state', () => { if (dialog.open && step === 1) renderFolders(); });

  // On first load, a new library opens with the walkthrough.
  addEventListener('library:state', function first() {
    removeEventListener('library:state', first);
    if (App.state.onboarded === false) open();
  });

  window.Welcome = { open };
})();
