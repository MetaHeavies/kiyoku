// Detail view: ~80% viewport, springs to centre with a visible overshoot.
// Shows the image, its description, attributes and collections.
// Exposes window.Detail.
(function () {
  'use strict';

  const { animate, utils, spring } = anime;
  const rmq = matchMedia('(prefers-reduced-motion: reduce)');
  const reduced = () => rmq.matches;
  // Roughly 1% overshoot: one soft settle, with a quicker return. Physical
  // parameters let an interrupted flight carry its velocity into the reversal.
  const OPEN_SPRING = { stiffness: 580, damping: 39.5 };
  const CLOSE_SPRING = { stiffness: 760, damping: 46.3 };
  const BACKDROP_IN = 240;
  const BACKDROP_OUT = 140;
  // The Atlas prototype shares one spring between open and close, fitted to a
  // fixed duration, and fades the backdrop in over the whole flight so the
  // neighbours can be seen scattering.
  const atlasMotion = Motion.profile === 'atlas';
  function flightEase(phase, velocity) {
    if (!atlasMotion) return spring({ ...(phase === 'open' ? OPEN_SPRING : CLOSE_SPRING), velocity });
    const a = Motion.atlas;
    return Motion.fitSpring(a.itemSpring, phase === 'open' ? a.openDuration : a.closeDuration, velocity);
  }
  const backdropIn = () => (atlasMotion ? Motion.atlas.openDuration : BACKDROP_IN);

  const overlay = document.getElementById('detail-overlay');
  const panel = overlay.querySelector('.detail');
  const scrim = overlay.querySelector('.overlay__scrim');
  const imgEl = document.getElementById('detail-img');
  const loEl = document.getElementById('detail-img-lo');
  const fitEl = document.getElementById('detail-img-fit');
  const coloursSection = document.getElementById('detail-colours-section');
  const coloursEl = document.getElementById('detail-colours');
  const descriptionEl = document.getElementById('detail-description');
  const attributesEl = document.getElementById('detail-attributes');
  const addButton = document.getElementById('detail-attribute-add');
  const addForm = document.getElementById('detail-add-attribute');
  const addInput = document.getElementById('detail-new-attribute');
  const optionsEl = document.getElementById('detail-attribute-options');
  const feedbackEl = document.getElementById('detail-feedback');
  const locationEl = document.getElementById('detail-location');
  const drawer = document.getElementById('detail-drawer');

  let currentId = null;
  let lastFocus = null;

  // Generation token. Open and close both bump it; every async continuation
  // checks it before touching the DOM. Without this, clicking a tile during a
  // close lets the stale onComplete hide the freshly-opened modal.
  let gen = 0;
  let flightDone = false;
  let hiReady = false;
  let originId = null;
  // Atlas profile: the closed image's tile, kept empty until the panel lands.
  let landingId = null;
  function refillLanding(except) {
    if (landingId && landingId !== except) Grid.liftTile(landingId, false, { immediate: true });
    landingId = null;
  }

  // Beside the grid, details follow the selected image. While one is open it
  // decides for itself.
  function show(imageId) {
    if (!overlay.hidden) return;
    if (imageId !== currentId) closeAdd();
    currentId = imageId;
    render();
  }

  function render() {
    const image = App.state.images.find((i) => i.id === currentId);
    drawer.toggleAttribute('data-empty', !image);
    if (!image) { currentId = null; return; }
    const description = App.descriptionOf(currentId);

    // Image sources are owned by open()/transitionTo(), not by render():
    // sizing must be settled before anything is visible, and render() runs on
    // every attribute edit and SSE update while the modal is already open.
    imgEl.alt = description || image.originalName;
    renderFacts();
    descriptionEl.textContent = description;
    document.getElementById('detail-description-section').hidden = !description;
    renderText();
    locationEl.hidden = !image.missing;
    locationEl.textContent = image.missing ? `File missing. Last seen at ${image.sourcePath}` : '';
    document.getElementById('detail-find').hidden = !image.missing;

    renderAttributes();
    renderColours();
    window.Notes?.list(currentId);
    renderMarkButton();
    renderCollections();
    renderNear();
  }

  // The text this Mac read in the image, closed until someone wants it.
  const textSection = document.getElementById('detail-text-section');
  let textFor = null;
  function renderText() {
    const text = App.textIn(currentId);
    textSection.hidden = !text;
    const box = document.getElementById('detail-text');
    if (box.textContent !== text) box.textContent = text; // or a refresh would drop the selection
    if (textFor !== currentId) { textSection.open = false; textFor = currentId; document.getElementById('detail-text-feedback').textContent = ''; }
  }
  document.getElementById('detail-text-copy').addEventListener('click', async () => {
    const said = document.getElementById('detail-text-feedback');
    try { await navigator.clipboard.writeText(App.textIn(currentId)); said.textContent = 'Copied.'; }
    catch { said.textContent = 'Could not copy. Select the text instead.'; }
  });

  // The same shot elsewhere in the library, side by side, with one press to
  // keep this image and mark the rest. Pressing a thumbnail shows that one.
  const nearSection = document.getElementById('detail-near-section');
  const nearEl = document.getElementById('detail-near');
  const keepBtn = document.getElementById('detail-keep');
  function renderNear() {
    const others = App.nearTo(currentId).map((id) => App.state.images.find((i) => i.id === id)).filter(Boolean);
    nearSection.hidden = !others.length;
    nearEl.replaceChildren(...others.map((image) => {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'detail__near-item';
      button.dataset.near = image.id;
      button.setAttribute('aria-label', `Show ${image.originalName}${image.marked ? ', marked for deletion' : ''}`);
      const thumb = document.createElement('img');
      thumb.src = `/thumbs/${image.filename}`;
      thumb.alt = '';
      thumb.width = 72;
      thumb.height = 72;
      button.append(thumb);
      if (image.marked) {
        const flag = document.createElement('span');
        flag.className = 'detail__near-flag t-xs';
        flag.textContent = 'Marked';
        button.append(flag);
      }
      item.append(button);
      return item;
    }));
    const unmarked = others.filter((image) => !image.marked).length;
    const self = App.state.images.find((i) => i.id === currentId);
    keepBtn.hidden = !unmarked && !self?.marked;
    keepBtn.textContent = unmarked ? `Keep this one, mark ${unmarked} other${unmarked === 1 ? '' : 's'}` : 'Keep this one';
  }
  nearEl.addEventListener('click', (event) => {
    const button = event.target.closest('[data-near]');
    if (!button) return;
    if (overlay.hidden) Current.set(button.dataset.near, { reveal: true }); else transitionTo(button.dataset.near);
  });
  keepBtn.addEventListener('click', async () => {
    const others = App.nearTo(currentId).filter((id) => !App.state.images.find((i) => i.id === id)?.marked);
    if (others.length) { await Api.setMarkedMany(others, true); App.applyMarked(others, true); }
    if (App.state.images.find((i) => i.id === currentId)?.marked) { await Api.setMarked(currentId, false); App.applyMarked([currentId], false); }
    render();
    if (others.length) Collections.toast(`Marked ${others.length} for deletion`);
  });

  // Measured from the pixels, so there is nothing to edit.
  function renderColours() {
    const colours = App.coloursOf(currentId);
    coloursSection.hidden = !colours.length;
    coloursEl.replaceChildren(...colours.map(({ family, name }) => {
      const item = document.createElement('li');
      Search.paintSwatch(item, family);
      item.title = name;
      const label = document.createElement('span');
      label.className = 'visually-hidden';
      label.textContent = name;
      item.append(label);
      return item;
    }));
  }

  // Attributes are tags: a name, and an X that shows under the pointer or the
  // keyboard. The plus after them adds one.
  const CROSS = '<svg class="icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
  function drawTags(list, tags) {
    // Drawn again only when they change: a refresh must not take the focus.
    const drawn = JSON.stringify(tags);
    if (list.dataset.drawn === drawn) return;
    list.dataset.drawn = drawn;
    for (const old of list.querySelectorAll('.detail__tag')) old.remove();
    list.prepend(...tags.map(({ key, name, remove }) => {
      const item = document.createElement('li');
      item.className = 'detail__tag';
      const label = document.createElement('span');
      label.className = 'detail__tag-name';
      label.textContent = name;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'detail__tag-remove';
      button.dataset.key = key;
      button.setAttribute('aria-label', remove);
      button.innerHTML = CROSS;
      item.append(label, button);
      return item;
    }));
  }
  // Removes the tag whose X was pressed, and keeps focus in the list.
  function onRemove(list, plus, remove) {
    list.addEventListener('click', async (event) => {
      const button = event.target.closest('.detail__tag-remove');
      if (!button) return;
      const index = [...list.querySelectorAll('.detail__tag-remove')].indexOf(button);
      try { await remove(button.dataset.key); } catch (error) { Collections.toast(error.message); return; }
      const left = list.querySelectorAll('.detail__tag-remove');
      (left[Math.min(index, left.length - 1)] ?? plus).focus();
    });
  }

  function renderAttributes() {
    const attributes = App.attributesOf(currentId);
    drawTags(attributesEl, attributes.map((name) => ({ key: name, name, remove: `Remove ${name}` })));
    // Suggestions: every attribute already in use, so the same thing keeps the same word.
    optionsEl.replaceChildren(...App.allAttributes().filter(({ name }) => !attributes.includes(name)).map(({ name }) => {
      const option = document.createElement('option');
      option.value = name;
      return option;
    }));
  }

  async function saveAttributes(imageId, labels) {
    await Api.post(`/api/images/${imageId}/labels`, { labels });
    await App.refresh();
    if (currentId) render();
  }

  onRemove(attributesEl, addButton, async (name) => {
    const imageId = currentId, before = App.attributesOf(imageId), at = before.indexOf(name);
    await saveAttributes(imageId, before.filter((value) => value !== name));
    const undo = async () => {
      const now = App.attributesOf(imageId);
      if (!now.includes(name)) await saveAttributes(imageId, now.toSpliced(at, 0, name));
    };
    Collections.toast(`Removed ${name}`, { label: 'Undo', run: () => undo().catch((error) => Collections.toast(error.message)) });
  });

  // The plus turns into a field, which stays for the next one. Only Enter
  // adds; Escape or pressing elsewhere puts the plus back.
  function closeAdd() {
    addForm.hidden = true;
    addButton.hidden = false;
    addInput.value = '';
    feedbackEl.textContent = '';
  }
  addButton.addEventListener('click', () => {
    addButton.hidden = true;
    addForm.hidden = false;
    addInput.focus();
  });
  addInput.addEventListener('blur', () => { if (document.hasFocus()) closeAdd(); });
  addInput.addEventListener('input', () => { feedbackEl.textContent = ''; });
  addInput.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    closeAdd();
    addButton.focus();
  });
  addForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const name = addInput.value.trim().replace(/\s+/g, ' ').toLowerCase();
    if (!name) return;
    const current = App.attributesOf(currentId);
    if (current.includes(name)) { feedbackEl.textContent = `Already has ${name}.`; return; }
    addInput.value = '';
    try { await saveAttributes(currentId, [...current, name]); } catch (error) { feedbackEl.textContent = error.message; }
  });

  // Frosted backdrop: the soloed image, cover-fit, downsampled then drawn
  // back up through a heavy blur with a zoom crop — a 2D-canvas take on the
  // fclty-v3 Dual Kawase effect (downsample → blur → upsample → zoom).
  const bgCanvas = document.getElementById('detail-bg');
  const BG_ZOOM = 1.3; // crops the blur's soft edges off-screen

  // Renders the frosted frame for `img` into any canvas at a quarter of the
  // window's size, which the blur hides and which opens far quicker — used directly on open, and into an offscreen buffer when
  // crossfading between images.
  function renderBackdropInto(canvas, img) {
    const w = (canvas.width = Math.max(2, Math.round(innerWidth / 4)));
    const h = (canvas.height = Math.max(2, Math.round(innerHeight / 4)));
    const ctx = canvas.getContext('2d');

    // Downsample first — a small intermediate acts as the blur's base pass.
    const base = document.createElement('canvas');
    const bw = (base.width = Math.max(2, Math.round(w / 2)));
    const bh = (base.height = Math.max(2, Math.round(h / 2)));
    const bctx = base.getContext('2d');
    const cover = Math.max(bw / img.naturalWidth, bh / img.naturalHeight);
    const cw = img.naturalWidth * cover;
    const ch = img.naturalHeight * cover;
    bctx.drawImage(img, (bw - cw) / 2, (bh - ch) / 2, cw, ch);

    // Upsample through a heavy blur, zoomed so clamped edges stay hidden.
    ctx.clearRect(0, 0, w, h);
    ctx.filter = `blur(${Math.round(w / 40)}px) brightness(0.72) saturate(1.15)`;
    const dw = w * BG_ZOOM;
    const dh = h * BG_ZOOM;
    ctx.drawImage(base, (w - dw) / 2, (h - dh) / 2, dw, dh);
    ctx.filter = 'none';
  }

  // The blur base is downsampled to half the canvas's width.
  // The grid tile's thumbnail is already decoded and on screen, so it can feed
  // that directly: zero network, zero decode, and it runs synchronously inside
  // open() so the frosted frame exists on the first rendered frame. This used
  // to construct a second Image() on the full-res original — up to 87
  // megapixels — per open, per arrow press, and per resize event.
  function backdropSource(imageId) {
    const timg = Grid.tileHandle(imageId)?.img;
    return timg?.complete && timg.naturalWidth ? timg : null;
  }

  function drawBackdrop(imageId) {
    const ready = backdropSource(imageId);
    if (ready) return renderBackdropInto(bgCanvas, ready);
    const image = App.state.images.find((i) => i.id === imageId);
    if (!image) return;
    const img = new Image();
    const me = gen;
    img.onload = () => { if (gen === me && currentId === imageId && !overlay.hidden) renderBackdropInto(bgCanvas, img); };
    img.src = `/thumbs/${image.filename}`;   // thumb, never the original
  }

  function formatBytes(n) {
    if (n == null) return null;
    if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  }

  // File size · dimensions · format · date added. Dimensions come from the
  // record when the server measured them at ingest, so they render instantly;
  // otherwise loadFullRes writes them back once the decode resolves.
  // The file's own facts, a row each. The whole place of the file shows on hover.
  function renderFacts() {
    const image = App.state.images.find((i) => i.id === currentId);
    if (!image) return;
    const say = (name, text) => { document.getElementById(`detail-${name}`).textContent = text || 'Unknown'; };
    say('name', image.originalName);
    say('size', [image.width && image.height ? `${image.width} × ${image.height}` : null, formatBytes(image.sizeBytes)].filter(Boolean).join(' · '));
    say('type', image.metadata?.format?.toUpperCase());
    say('added', new Date(image.addedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }));
    say('folder', folderOf(image) ?? 'Kiyoku');
    document.getElementById('detail-folder').title = image.ownership === 'referenced' ? image.sourcePath : '';
  }
  // The name of the folder an image is in, or null for one kept in the library.
  function folderOf(image) {
    return (image.ownership === 'referenced' && image.sourcePath?.split(/[\\/]/).at(-2)) || null;
  }

  // --- geometry contract ----------------------------------------------------
  // The modal shrink-wraps the image: its size is the image's natural size,
  // scaled down to fit the viewport. No letterboxing.
  //
  // The critical property is that this is computed from DATA, before anything
  // is on screen — never from a decoded <img>. Sizing after decode was the
  // original bug: the panel opened carrying the previous image's dimensions,
  // then animated width/height (layout properties) to the truth whenever the
  // full-res bytes happened to arrive.
  const narrow = () => innerWidth <= 768;

  function panelSize(nw, nh, native) {
    const maxW = innerWidth * (narrow() ? 0.94 : 0.86);
    const maxH = innerHeight * (narrow() ? 0.88 : 0.84);
    // `native` false means these dimensions are only an aspect-ratio proxy, so
    // the never-upscale clamp has nothing trustworthy to clamp against.
    const s = native
      ? Math.min(maxW / nw, maxH / nh, 1)
      : Math.min(maxW / nw, maxH / nh);
    return { w: Math.round(nw * s), h: Math.round(nh * s) };
  }

  function applyPanelSize(size) {
    // On the stage, for the image and the layer of notes over it.
    panel.parentElement.style.setProperty('--img-w', `${size.w}px`);
    panel.parentElement.style.setProperty('--img-h', `${size.h}px`);
  }

  // Where the panel will land, in viewport coordinates. Analytic — the panel
  // is centred by auto margins, so this needs no measurement and no reflow.
  function destRect(size) {
    return {
      left: (innerWidth - size.w) / 2,
      top: (innerHeight - size.h) / 2,
      width: size.w,
      height: size.h,
      cx: innerWidth / 2,
      cy: innerHeight / 2,
    };
  }

  // Best available true pixel dimensions, in descending order of confidence.
  function dimsFor(image) {
    if (image.width && image.height) {
      return { w: image.width, h: image.height, native: true };
    }
    const handle = Grid.tileHandle(image.id);
    const timg = handle?.img;
    if (timg?.naturalWidth) {
      // server.js generates thumbs with `sips -Z 800`, which never upscales.
      // So a thumb whose long edge is under 800 IS the original, and the
      // never-upscale clamp can be trusted.
      const native = Math.max(timg.naturalWidth, timg.naturalHeight) < 800;
      return { w: timg.naturalWidth, h: timg.naturalHeight, native };
    }
    const r = handle?.ratio ?? 4 / 3;   // thumbnail has not decoded yet
    return { w: r * 1000, h: 1000, native: false };
  }

  // Where the image is once it rests, for what lies over it.
  function place() {
    const d = dimsFor(App.state.images.find((i) => i.id === currentId));
    return destRect(panelSize(d.w, d.h, d.native));
  }
  const landed = () => window.Notes?.landed(currentId);

  // Re-fit on resize. Debounced to a frame: this used to run per resize event,
  // each one re-triggering a 280ms width/height transition, so dragging a
  // window edge left the panel chasing a target it never reached.
  let resizeRaf = 0;
  window.addEventListener('resize', () => {
    if (overlay.hidden || !currentId) return;
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      const image = App.state.images.find((i) => i.id === currentId);
      if (!image) return;
      if (closing) return close({ immediate: true });
      settleFlight();
      const d = dimsFor(image);
      applyPanelSize(panelSize(d.w, d.h, d.native));
      drawBackdrop(currentId);
      landed();
    });
  });

  // Over an opened image, Details is the same panel as beside the grid, lent to
  // the dialog (see panels.js). It never touches the image's geometry or a
  // flight in progress.
  const infoToggle = document.getElementById('detail-info-toggle');
  const drawerClose = document.getElementById('detail-drawer-close');
  const infoOpen = () => overlay.classList.contains('overlay--info');
  function setInfo(on, { focus = false } = {}) {
    overlay.classList.toggle('overlay--info', on);
    Panels.setOpen(drawer, on);
    infoToggle.setAttribute('aria-expanded', String(on));
    if (focus) (on ? drawerClose : infoToggle).focus({ preventScroll: true });
    window.Notes?.place();
  }
  infoToggle.addEventListener('click', () => { if (!window.Notes?.holds()) setInfo(!infoOpen(), { focus: true }); });
  drawerClose.addEventListener('click', () => { if (overlay.contains(drawer)) setInfo(false, { focus: true }); });
  // Escape closes the drawer before the image. This listens for the key, not
  // the dialog's cancel event: browsers let a page refuse cancel only once
  // without a click between, then close the dialog behind our back.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !infoOpen() || !overlay.matches(':modal') || document.querySelector(':popover-open:not([popover="manual"])')) return;
    e.preventDefault();
    setInfo(false, { focus: true });
  });

  // Left/right arrows step through the currently visible set — the same
  // filtered, sorted order as the grid — wrapping at the ends.
  function navigate(dir) {
    const ids = App.visibleIds();
    if (ids.length === 0) return;
    let i = ids.indexOf(currentId);
    if (i === -1) i = 0;
    transitionTo(ids[(i + dir + ids.length) % ids.length], dir);
  }

  function transitionTo(imageId) {
    const image = App.state.images.find((i) => i.id === imageId);
    if (!image || window.Notes?.holds()) return;
    const me = ++gen;
    window.Notes?.left();
    settleFlight();
    if (originId) Grid.liftTile(originId, false, { immediate: true });
    originId = null;
    currentId = imageId;
    closeAdd();
    const d = dimsFor(image);
    // Keyboard navigation commits the new image and geometry in this tick.
    panel.classList.add('detail--instant');
    applyPanelSize(panelSize(d.w, d.h, d.native));
    utils.remove(loEl);
    utils.set(loEl, { x: 0, opacity: 1 });
    hideHi();
    loEl.src = `/thumbs/${image.filename}`;
    render();
    drawBackdrop(imageId);
    landed();
    loadFullRes(image, me);
  }

  // Neighbours decode ahead of time so arrowing never waits on the network.
  // The Image objects are retained: dropping them warms the HTTP cache but
  // throws the decode away, which is most of the cost.
  // They wait for the image itself, and stop when it changes, so that a slow
  // drive is only ever asked for what is being looked at.
  let warm = []; // { id, drop, copy }
  function dropNeighbors() { for (const { drop } of warm) drop(); warm = []; }
  function preloadNeighbors() {
    const ids = App.visibleIds();
    const i = ids.indexOf(currentId);
    dropNeighbors();
    if (i === -1) return;
    for (const off of [1, -1]) {
      const image = App.state.images.find((x) => x.id === ids[(i + off + ids.length) % ids.length]);
      if (!image) continue;
      if (outgrows(image)) {
        const copy = copyOf(image);
        warm.push({ id: image.id, copy, drop: copy.drop });
        continue;
      }
      const img = new Image();
      img.decoding = 'async';
      img.src = `/images/${image.filename}`;
      img.decode?.().catch(() => {});
      warm.push({ id: image.id, drop: () => img.removeAttribute('src') });
    }
  }

  // An original can be twenty times larger than the screen, and showing one
  // hands all of it over at once, which holds up the page. So a larger one is
  // shown as a copy that just fills the screen, made in the background.
  const screenScale = ({ width, height }) => Math.min((screen.width * devicePixelRatio) / width, (screen.height * devicePixelRatio) / height);
  // These two can move, and a copy would not.
  const mayMove = (image) => ['gif', 'webp'].includes(image.metadata?.format?.toLowerCase()) || /\.(gif|webp)$/i.test(image.filename);
  const outgrows = (image) => Boolean(image.width && image.height && window.Worker && window.createImageBitmap) && screenScale(image) < 1 && !mayMove(image);
  function copyOf(image) {
    const worker = new Worker('/js/fit-worker.js');
    const bitmap = new Promise((resolve, reject) => {
      worker.onmessage = ({ data }) => { worker.terminate(); if (data.bitmap) resolve(data.bitmap); else reject(new Error(data.problem)); };
      worker.onerror = () => { worker.terminate(); reject(new Error('No copy.')); };
    });
    worker.postMessage({ url: `/images/${image.filename}`, width: Math.max(1, Math.floor(image.width * screenScale(image))) });
    // Stops at once, also halfway, so a slow drive is left alone.
    const drop = () => { worker.terminate(); bitmap.then((made) => made.close(), () => {}); };
    bitmap.catch(() => {}); // whoever shows it deals with that
    return { bitmap, drop };
  }
  let fit = null; // the copy being shown, or on its way
  function dropFit() {
    fit?.drop();
    fit = null;
    fitEl.getContext('bitmaprenderer').transferFromImageBitmap(null);
  }

  document.addEventListener('keydown', (e) => {
    if (overlay.hidden || !overlay.matches(':modal') || e.target.closest?.('input, textarea, select, [contenteditable]')) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); navigate(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); navigate(-1); }
  });

  // A single owner covers opening, return and interrupted transitions. The
  // browser runs it, so reading the image or drawing its details cannot hold
  // it up. The spring is written out beforehand, a step for every frame.
  let flight = null; // { stop() }
  let closing = false;
  let flightVelocity = null;
  const FRAME = 1000 / 60;
  const pose = (rect, w, h) => `translate(${rect.left + rect.width / 2 - innerWidth / 2}px, ${rect.top + rect.height / 2 - innerHeight / 2}px) scale(${rect.width / w}, ${rect.height / h})`;
  // From what shows now, so one that is turned round never blinks.
  function fade(els, to, duration, easing) {
    for (const el of els) {
      const from = getComputedStyle(el).opacity;
      for (const run of el.getAnimations()) run.cancel();
      el.style.opacity = to;
      el.animate({ opacity: [from, to] }, { duration, easing });
    }
  }
  // Stops where it is, and says how fast it was going.
  function stopFlight() {
    flight?.stop();
    flight = null;
    for (const el of [bgCanvas, scrim]) {
      if (!el.getAnimations().length) continue;
      el.style.opacity = getComputedStyle(el).opacity;
      for (const run of el.getAnimations()) run.cancel();
    }
  }
  function resetPose() {
    flightVelocity = null;
    panel.style.willChange = panel.style.transform = panel.style.opacity = '';
    panel.classList.remove('detail--flying');
  }
  function settleFlight() {
    stopFlight();
    Grid.clearPulse();
    resetPose();
    utils.set([bgCanvas, scrim], { opacity: 1 });
    flightDone = true;
    closing = false;
  }
  function fly(from, to, phase, done, velocity = flightVelocity) {
    const keys = ['left', 'top', 'width', 'height'];
    const delta = Object.fromEntries(keys.map((key) => [key, to[key] - from[key]]));
    const distanceSquared = keys.reduce((sum, key) => sum + delta[key] ** 2, 0);
    const initialVelocity = velocity && distanceSquared > 1
      ? keys.reduce((sum, key) => sum + velocity[key] * delta[key], 0) / distanceSquared : 0;
    const w = panel.offsetWidth, h = panel.offsetHeight;
    const settle = flightEase(phase, initialVelocity), duration = settle.settlingDuration;
    const at = (p) => pose(Object.fromEntries(keys.map((key) => [key, from[key] + delta[key] * p])), w, h);
    const steps = Math.max(2, Math.ceil(duration / FRAME));
    const transform = Array.from({ length: steps + 1 }, (_, i) => at(i === 0 ? 0 : i === steps ? 1 : settle.solve((duration * i) / steps / 1000)));
    panel.classList.add('detail--flying');
    panel.style.willChange = 'transform';
    panel.style.transform = at(1);
    const run = panel.animate({ transform }, { duration, easing: 'linear' });
    run.onfinish = () => { flight = null; done(); };
    flight = { stop() {
      const t = (run.currentTime ?? 0) / 1000, a = Math.max(0, t - 0.001), b = t + 0.001;
      const rate = (settle.solve(b) - settle.solve(a)) / (b - a);
      flightVelocity = Object.fromEntries(keys.map((key) => [key, delta[key] * rate]));
      panel.style.transform = getComputedStyle(panel).transform;
      run.onfinish = null;
      run.cancel();
    } };
  }

  // The full-res layer is revealed only at identity. Mid-flight the compositor
  // is scaling a raster, and swapping it there risks a hitch; on close it would
  // land as a downscaled full-res beside a crisp thumb and visibly pop.
  // `hiReady` is the layer to show: the image itself, or its copy.
  function maybeRevealHi() {
    if (!flightDone || !hiReady || hiReady.style.opacity === '1') return;
    if (reduced()) hiReady.style.opacity = 1; else fade([hiReady], 1, 180, 'linear');
  }
  function hideHi() {
    hiReady = null;
    for (const el of [imgEl, fitEl]) {
      for (const run of el.getAnimations()) run.cancel();
      el.style.opacity = 0;
    }
  }

  const loadingEl = document.getElementById('detail-loading');
  let slow;
  function loadFullRes(image, me) {
    clearTimeout(slow); loadingEl.textContent = '';
    slow = setTimeout(() => { loadingEl.textContent = 'Loading full size'; }, 600);
    dropFit();
    if (outgrows(image)) {
      const near = warm.find(({ id, copy }) => id === image.id && copy);
      warm = warm.filter((entry) => entry !== near);
      const mine = fit = near?.copy ?? copyOf(image);
      dropNeighbors();
      imgEl.removeAttribute('src');
      mine.bitmap.then((bitmap) => {
        if (gen !== me) return;
        fitEl.width = bitmap.width;
        fitEl.height = bitmap.height;
        fitEl.getContext('bitmaprenderer').transferFromImageBitmap(bitmap);
        // Unseen, but it is what a right click saves or copies.
        imgEl.src = `/images/${image.filename}`;
        arrived(image, fitEl);
      }, () => { if (gen === me) loadOriginal(image, me); });
      return;
    }
    loadOriginal(image, me);
  }
  function arrived(image, layer) {
    hiReady = layer;
    clearTimeout(slow);
    loadingEl.textContent = hiReady || image.missing ? '' : 'Full size isn’t available right now';
    maybeRevealHi();
    preloadNeighbors();
  }
  function loadOriginal(image, me) {
    imgEl.src = `/images/${image.filename}`;
    dropNeighbors(); // after, so one that is already here is used
    const done = () => {
      if (gen !== me) return;
      if (imgEl.naturalWidth) {
        // Self-healing: the true dimensions are now known, so the next open of
        // this image sizes exactly even without server-side metadata.
        image.width = imgEl.naturalWidth;
        image.height = imgEl.naturalHeight;
        renderFacts();
      }
      arrived(image, imgEl.naturalWidth > 0 ? imgEl : null);
    };
    if (imgEl.decode) imgEl.decode().then(done, done);
    else imgEl.addEventListener('load', done, { once: true });
  }

  function open(imageId, { immediate = false, info = false } = {}) {
    const image = App.state.images.find((i) => i.id === imageId);
    if (!image) return;
    if (!overlay.hidden && !closing) return transitionTo(imageId);
    const interrupted = closing ? panel.getBoundingClientRect() : null;
    const me = ++gen;
    stopFlight();
    const velocity = flightVelocity;
    resetPose();
    refillLanding(imageId);
    closing = false;
    currentId = imageId;
    closeAdd();
    if (!interrupted) lastFocus = document.activeElement;
    panel.classList.toggle('detail--instant', immediate || reduced());
    const d = dimsFor(image);
    const size = panelSize(d.w, d.h, d.native);
    applyPanelSize(size);
    const destination = destRect(size);
    const handle = Grid.tileHandle(imageId);
    const from = interrupted ?? (handle && !handle.hidden ? handle.rect() : null);
    const flyable = from && from.top < innerHeight - 8 && from.top + from.height > 8 &&
      from.left < innerWidth - 8 && from.left + from.width > 8 && !reduced() && !immediate;
    flightDone = !flyable;
    utils.remove(loEl);
    utils.set(loEl, { x: 0, opacity: 1 });
    hideHi();
    loEl.src = `/thumbs/${image.filename}`;
    render();
    drawBackdrop(imageId);
    overlay.hidden = false;
    overlay.classList.remove('overlay--returning');
    if (overlay.open && !overlay.matches(':modal')) overlay.close();
    if (!overlay.open) overlay.showModal();
    panel.focus({ preventScroll: true });
    Panels.lend(overlay);
    setInfo(info, { focus: info });
    window.AppScroll?.lenis?.stop();
    originId = imageId;
    Grid.liftTile(imageId, true, { immediate: !flyable });
    if (flyable) {
      if (!interrupted) utils.set([bgCanvas, scrim], { opacity: 0 });
      Grid.beginPulse(imageId);
      fade([bgCanvas, scrim], 1, backdropIn(), 'linear');
      fly(from, destination, 'open', () => {
        resetPose();
        flightDone = true;
        landed();
        maybeRevealHi();
      }, interrupted ? velocity : null);
    } else {
      settleFlight();
      landed();
    }
    loadFullRes(image, me);
  }

  // Words in a note that are not saved keep the image open, unless it is `gone`.
  function close({ immediate = false, gone = false } = {}) {
    if (overlay.hidden || (closing && !immediate && !reduced()) || (!gone && window.Notes?.holds())) return;
    window.Notes?.left();
    const from = panel.querySelector('.detail__image-close').getBoundingClientRect();
    const me = ++gen;
    stopFlight();
    closing = true;
    panel.classList.add('detail--instant');
    setInfo(false);
    Panels.takeBack();
    // The last image looked at is the one selected, and gets the focus.
    const last = currentId, tile = Grid.tileHandle(last);
    const finish = () => {
      if (gen !== me) return;
      overlay.close();
      overlay.classList.remove('overlay--returning');
      overlay.hidden = true;
      if (!document.querySelector('dialog[open]')) window.AppScroll?.lenis?.start();
      resetPose();
      refillLanding();
      closing = false;
      dropNeighbors();
      clearTimeout(slow); loadingEl.textContent = '';
      imgEl.removeAttribute('src');
      dropFit();
      Current.set(last);
      const back = tile && !tile.hidden && (lastFocus === document.body || lastFocus?.matches('.tile')) ? tile.el : lastFocus;
      if (back?.isConnected) back.focus({ preventScroll: true });
    };
    if (originId && atlasMotion && !immediate && !reduced()) landingId = originId;
    else if (originId) Grid.liftTile(originId, false, { immediate: immediate || reduced() });
    originId = null;
    hideHi();
    if (immediate || reduced()) { Grid.clearPulse(); return finish(); }
    // The spring's settle tail runs well past the visible landing. A modal
    // dialog would keep the grid inert all that time, so the return plays in a
    // non-modal one that lets clicks through; open() takes over mid-flight.
    overlay.close();
    overlay.show();
    overlay.classList.add('overlay--returning');
    const handle = Grid.tileHandle(currentId);
    const reachable = handle && !handle.hidden && Grid.revealTile(currentId);
    Grid.releasePulse();
    fade([bgCanvas, scrim], 0, BACKDROP_OUT, 'cubic-bezier(0.5, 1, 0.89, 1)');
    if (!reachable) {
      fade([panel], 0, 140, 'cubic-bezier(0.5, 1, 0.89, 1)');
      const [run] = panel.getAnimations();
      run.onfinish = () => { flight = null; finish(); };
      flight = { stop() { run.onfinish = null; run.cancel(); } };
      return;
    }
    // Read the current rendered rectangle before cancelling: reversing an
    // unfinished opening starts exactly where the user sees the image.
    fly(from, handle.rect(), 'close', finish);
  }

  overlay.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]') && !window.Notes?.takes(e)) close();
  });
  overlay.addEventListener('cancel', (e) => {
    e.preventDefault();
    close({ immediate: true });
  });
  rmq.addEventListener('change', () => {
    if (!reduced() || overlay.hidden) return;
    if (closing) close({ immediate: true });
    else { settleFlight(); landed(); maybeRevealHi(); }
  });

  // Every collection holding the image, as the rows of the library. Pressing
  // one goes there, its X takes the image out, and the last row asks which to add it to.
  const collectionsEl = document.getElementById('detail-collections');
  const collectButton = document.getElementById('detail-collection-add');
  function renderCollections() {
    const holding = Sidebar.byName().filter((collection) => collection.imageIds.includes(currentId));
    // Drawn again only when they change: a refresh must not take the focus.
    const drawn = JSON.stringify(holding.map(({ id, name, imageIds }) => [id, name, imageIds.length]));
    if (collectionsEl.dataset.drawn === drawn) return;
    collectionsEl.dataset.drawn = drawn;
    collectionsEl.replaceChildren(...holding.map(({ id, name, imageIds }) => {
      const { li, row, button } = Sidebar.line({ name, count: imageIds.length, more: { icon: CROSS, label: `Remove from ${name}` } });
      row.dataset.collection = id;
      button.dataset.remove = id;
      return li;
    }));
  }
  collectionsEl.addEventListener('click', async (event) => {
    const { collection, remove } = event.target.closest('button')?.dataset ?? {};
    if (collection) {
      close({ immediate: true });
      if (!overlay.hidden) return; // a note that is not saved yet keeps the image open
      App.setScope(collection);
    }
    if (!remove) return;
    const index = [...collectionsEl.children].findIndex((li) => li.contains(event.target));
    try { await Collections.remove(remove, [currentId]); } catch (error) { Collections.toast(error.message); return; }
    const left = collectionsEl.querySelectorAll('.panel__more');
    (left[Math.min(index, left.length - 1)] ?? collectButton).focus();
  });
  collectButton.addEventListener('click', () => Collections.pick({ imageIds: [currentId], anchor: collectButton }));
  addEventListener('collections:changed', () => { if (currentId) renderCollections(); });

  const markBtn = document.getElementById('detail-mark');
  function renderMarkButton() {
    const image = App.state.images.find((i) => i.id === currentId);
    markBtn.textContent = image?.marked ? 'Unmark' : 'Mark for deletion';
  }
  markBtn.addEventListener('click', async () => {
    const image = App.state.images.find((i) => i.id === currentId);
    if (!image) return;
    // Decide the new state before the request: the server's image:marked
    // broadcast can land before the POST resolves, and toggling after the
    // await would then flip it back, leaving the UI out of step with disk.
    const next = !image.marked;
    await Api.setMarked(image.id, next);
    App.applyMarked([image.id], next);
    renderMarkButton();
  });

  // Re-render when the open image gets new pipeline data.
  function refreshIfOpen(imageId) {
    if (imageId && imageId === currentId) render();
  }
  addEventListener('library:state', () => {
    if (!currentId) return;
    // Taken out of the library while it was open.
    if (!overlay.hidden && !App.state.images.some((i) => i.id === currentId)) close({ immediate: true, gone: true });
    render();
  });

  window.Detail = { open, show, close, place, refreshIfOpen, formatBytes, folderOf };
})();
