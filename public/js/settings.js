// Settings: a panel from the right, its sections in a row at the top. Each section saves on its own,
// so nothing waits on an unrelated field. A plug-in can add sections: they are
// drawn on `settings:render`.
// Exposes window.Settings.
(function () {
  'use strict';

  const dialog = document.getElementById('settings-dialog');
  const tabs = [...document.querySelectorAll('#settings-tabs [role="tab"]')];
  const $ = (id) => document.getElementById(id);
  const images = (n) => `${n.toLocaleString()} image${n === 1 ? '' : 's'}`;
  const money = (n) => `$${(n ?? 0).toFixed(n >= 10 ? 0 : 2)}`;
  let snapshot = null;

  // --- open, close, sections ---

  function select(tab, { focus = true } = {}) {
    for (const other of tabs) {
      const on = other === tab;
      other.setAttribute('aria-selected', String(on));
      other.tabIndex = on ? 0 : -1;
      $(other.getAttribute('aria-controls')).hidden = !on;
    }
    if (focus) tab.focus();
  }
  async function open(section = 'general') {
    if (!dialog.open) dialog.showModal();
    window.AppScroll?.lenis?.stop();
    select($(`tab-${section}`) ?? tabs[0]);
    await load();
  }
  $('settings-open').addEventListener('click', () => open());
  $('settings-close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { if (!document.querySelector('dialog[open]')) window.AppScroll?.lenis?.start(); $('settings-open').focus(); });
  // Pressing the page beside the panel closes it, as it does any menu. The
  // press has to start there too, so dragging over text never closes it.
  let outside = false;
  dialog.addEventListener('pointerdown', (event) => { outside = event.target === dialog; });
  dialog.addEventListener('click', (event) => { if (outside && event.target === dialog) dialog.close(); });
  // Arrow keys move between sections, as in any row of tabs.
  $('settings-tabs').addEventListener('click', (event) => { const tab = event.target.closest('[role="tab"]'); if (tab) select(tab); });
  $('settings-tabs').addEventListener('keydown', (event) => {
    const index = tabs.indexOf(document.activeElement);
    const next = { ArrowRight: index + 1, ArrowDown: index + 1, ArrowLeft: index - 1, ArrowUp: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined || index < 0) return;
    event.preventDefault();
    select(tabs[(next + tabs.length) % tabs.length]);
  });

  async function load() {
    snapshot = await Api.getSettings();
    render();
  }
  function say(id, text) { $(id).textContent = text; }
  async function attempt(id, work) {
    say(id, '');
    try { await work(); }
    catch (error) { say(id, error.message); }
  }

  function render() {
    if (!snapshot || !dialog.open) return;
    renderGeneral(); renderLibrary(); renderReading(); renderAgents(); renderAbout();
    dispatchEvent(new Event('settings:render'));
  }
  async function save(values) { snapshot = await Api.saveSettings(values); render(); return snapshot; }
  addEventListener('library:state', () => { if (dialog.open && snapshot) { renderLibrary(); renderReading(); } });

  // --- General ---

  function renderGeneral() {
    const chosen = localStorage.getItem('theme') ?? 'system';
    for (const input of dialog.querySelectorAll('input[name="theme"]')) input.checked = input.value === chosen;
  }
  dialog.addEventListener('change', (event) => {
    if (event.target.name !== 'theme') return;
    const value = event.target.value;
    if (value === 'system') localStorage.removeItem('theme'); else localStorage.setItem('theme', value);
    document.documentElement.dataset.theme = value === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : value;
  });

  // --- Library ---

  function renderLibrary() {
    const sources = (App.state.sources ?? []).filter((source) => source.status !== 'removed');
    const list = $('folder-list');
    App.rebuild(list, sources.map((source) => {
      const item = document.createElement('li');
      item.className = 'settings-list__item';
      const own = App.state.images.filter((image) => image.sourceId === source.id), count = own.length, lost = own.filter((image) => image.missing).length;
      const name = document.createElement('h4');
      name.textContent = source.name;
      const where = document.createElement('p');
      where.className = 'settings-help settings-list__path';
      where.textContent = source.path;
      const status = document.createElement('p');
      status.className = 'settings-help';
      status.textContent = `${images(count)} · ${source.paused ? 'Not watching' : App.folderProblem(source) || (source.status === 'scanning' ? 'Scanning…' : source.only ? 'Only your images' : 'Watching')}${lost ? ` · ${lost.toLocaleString()} missing` : ''}${source.errorCount ? ` · ${source.errorCount.toLocaleString()} unreadable` : ''}`;
      const actions = document.createElement('div');
      actions.className = 'settings-inline__row';
      const button = (label, run, describe) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'btn btn--small btn--ghost'; b.textContent = label;
        b.setAttribute('aria-label', `${describe} ${source.name}`);
        b.addEventListener('click', () => attempt('library-message', async () => { await run(); await App.refresh(); }));
        return b;
      };
      actions.append(
        button(source.paused ? 'Watch' : 'Stop watching', () => Api.post(`/api/sources/${source.id}/pause`, { paused: !source.paused }), source.paused ? 'Watch' : 'Stop watching'),
        ...(source.status === 'refused' ? [button('Open System Settings', () => Api.post('/api/sources/privacy'), 'Open System Settings for')] : []),
        button(source.status === 'refused' ? 'Try again' : 'Rescan', () => Api.post(`/api/sources/${source.id}/scan`), source.status === 'refused' ? 'Try again with' : 'Rescan'),
        ...(lost ? [button('Find files', async () => Missing.find(), 'Find files from')] : []),
        ...(source.only ? [button('Add all images', () => Api.post(`/api/sources/${source.id}/all`), 'Add all images from')] : []),
        button('Remove', async () => {
          const warning = lost ? ` ${lost === count ? (lost === 1 ? 'Its file is' : 'Their files are') : `The files of ${lost.toLocaleString()} are`} missing, so their tags and previews cannot be brought back.` : '';
          if (!confirm(`Remove “${source.name}” and its ${images(count)} from your library? Original files are unaffected.${warning}`)) return;
          await Api.post(`/api/sources/${source.id}/remove`);
        }, 'Remove'),
      );
      item.append(name, where, status, actions);
      return item;
    }));
    if (!sources.length) { const empty = document.createElement('li'); empty.className = 'settings-help'; empty.textContent = 'No folders added.'; list.append(empty); }
    $('folder-choose').hidden = !App.state.capabilities?.folderPicker;
    if (document.activeElement !== $('inbox-path')) $('inbox-path').value = snapshot.inbox ?? '';
  }
  $('folder-choose').addEventListener('click', () => attempt('library-message', async () => {
    const result = await Api.post('/api/sources/choose');
    if (!result.cancelled) { say('library-message', Activity.folder(result)); await App.refresh(); }
  }));
  $('folder-form').addEventListener('submit', (event) => {
    event.preventDefault();
    attempt('library-message', async () => {
      const result = await Api.post('/api/sources', { path: $('folder-path').value });
      $('folder-path').value = '';
      say('library-message', Activity.folder(result));
      await App.refresh();
    });
  });
  $('inbox-form').addEventListener('submit', (event) => {
    event.preventDefault();
    attempt('library-message', async () => { snapshot = await Api.saveSettings({ inbox: $('inbox-path').value.trim() }); say('library-message', 'Inbox location updated.'); });
  });

  // --- On this Mac ---

  // Reading on this Mac: free, so its switch saves at once.
  function renderReading() {
    if (!snapshot) return;
    $('mac-reading').hidden = !App.state.capabilities?.localVision;
    $('read-toggle').checked = snapshot.reading.on;
    const { on, left = 0, failed = 0, problem } = App.state.reading ?? {};
    const away = (App.state.sources ?? []).some((source) => ['waiting', 'refused'].includes(source.status));
    const done = away ? 'Complete · Some folders require access'
      : failed ? `Complete · ${images(failed)} could not be processed`
        : App.state.images.length ? 'All images processed' : 'No images to process';
    say('read-status', !on ? 'Off. Existing results are retained.' : problem ?? (left ? `Processing · ${images(left)} remaining` : done));
  }
  $('read-toggle').addEventListener('change', async () => {
    try { snapshot = await Api.saveSettings({ readOnMac: $('read-toggle').checked }); await App.refresh(); }
    catch (error) { renderReading(); say('read-status', error.message); }
  });

  // --- Agents ---

  // Off until switched on. The address is this app's own.
  function renderAgents() {
    $('agents-toggle').checked = snapshot.agents;
    $('agents-library-toggle').checked = snapshot.agentsLibrary;
    $('agents-on').hidden = !snapshot.agents;
    $('agents-address').value = `${location.origin}/mcp`;
  }
  for (const [id, field] of [['agents-toggle', 'agents'], ['agents-library-toggle', 'agentsLibrary']]) $(id).addEventListener('change', async () => {
    say('agents-status', '');
    try { snapshot = await Api.saveSettings({ [field]: $(id).checked }); } catch (error) { say('agents-status', error.message); }
    renderAgents();
  });
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); say('agents-status', 'Copied.'); }
    catch { say('agents-status', 'Could not copy. Select the text instead.'); }
  }
  $('agents-copy').addEventListener('click', () => copy($('agents-address').value));

  // --- Data ---

  $('find-duplicates').addEventListener('click', () => attempt('data-message', async () => {
    const { groups } = await Api.dedupe();
    if (!groups.length) { say('data-message', 'No exact duplicates found.'); return; }
    App.showDuplicates(groups.flat());
    dialog.close();
    Collections.toast(`${groups.length.toLocaleString()} group${groups.length === 1 ? '' : 's'} of exact duplicates`, { label: 'Show all images', run: () => App.showDuplicates(null) });
  }));
  $('clear-library').addEventListener('click', () => attempt('data-message', async () => {
    if (!confirm('Clear your library and stop watching all folders? Original files are unaffected.')) return;
    await Api.clearAll();
    location.reload();
  }));

  // --- About ---

  function renderAbout() {
    say('about-version', App.state.version ? `version ${App.state.version}` : '');
    say('about-data', App.state.library?.dataPath ? `Library location: ${App.state.library.dataPath}` : '');
  }

  window.Settings = { open, save, say, attempt, copy, images, money, snapshot: () => snapshot };
})();
