// Masonry grid with animated reflow. Tiles are absolutely positioned and
// moved with transforms so the grid can reorganise while images stream in.
// Exposes window.Grid.
(function () {
  'use strict';

  const { animate, utils } = anime;
  const motionQuery = matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = motionQuery.matches;
  motionQuery.addEventListener('change', () => { reducedMotion = motionQuery.matches; if (reducedMotion) { clearPulse(); layout({ immediate: true }); } });
  const GAP = 8; // grid rhythm
  // The page's own curves: movement on screen gets a punchy in-out, entrances a
  // crisp ease-out, and beside a panel it goes as the panel slides.
  const curve = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const EASE_MOVE = curve('--ease-in-out'), EASE_OUT = curve('--ease-out'), EASE_PANEL = curve('--ease-drawer');
  const COLUMN = 240; // px a column gets, with the panels away
  const COLUMN_MIN = 170; // px it may shrink to beside them before one is dropped

  let container = null;
  let onTileClick = null;
  let onTileOpen = null;
  const tiles = new Map();   // imageId -> {el, img, ratio, placed}
  let visibleIds = [];
  let relayoutTimer = null;

  function init(el, { click, open }) {
    container = el;
    onTileClick = click;
    onTileOpen = open;
    window.addEventListener('resize', scheduleLayout);
    window.addEventListener('scroll', () => { scrolled = scrollY; scrolledAt = performance.now(); sweep(); }, { passive: true });
  }

  // Only images near the window are awake; the others are not drawn or worked
  // out at all, so the size of the library does not matter. They wake well
  // before they can be seen, and whenever something asks for their element.
  const awake = new Set();
  let byTop = [], tallest = 0, sweptAt = 0;
  const reach = () => innerHeight * 2;
  function place(entry) {
    entry.stale = false;
    entry.el.style.width = `${entry.w}px`;
    entry.el.style.height = `${entry.h}px`;
    entry.el.style.transform = `translate(${entry.baseX}px, ${entry.baseY}px)`;
  }
  function wake(entry) {
    if (entry.awake || entry.out || !entry.placed) return;
    entry.awake = true;
    awake.add(entry);
    if (entry.stale) place(entry);
    entry.el.style.display = '';
  }
  function sleep(entry) {
    if (!entry.awake) return;
    entry.awake = false;
    awake.delete(entry);
    entry.glide?.cancel();
    entry.glide = null;
    entry.el.style.display = 'none';
  }
  // The one with the focus, or being dragged, has to stay.
  const mustStay = ({ el }) => el === document.activeElement || el.classList.contains('tile--lifted');
  function sweep() {
    if (Math.abs(scrolled - sweptAt) < innerHeight / 2) return;
    sweptAt = scrolled;
    const from = scrolled - gridDocumentTop - reach(), to = from + innerHeight + 2 * reach();
    for (const entry of awake) if ((entry.baseY + entry.h < from || entry.baseY > to) && !mustStay(entry)) sleep(entry);
    for (let i = firstBelow(from - tallest); i < byTop.length && byTop[i].baseY <= to; i++) if (byTop[i].baseY + byTop[i].h >= from) wake(byTop[i]);
  }
  function firstBelow(y) {
    let lo = 0, hi = byTop.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (byTop[mid].baseY < y) lo = mid + 1; else hi = mid; }
    return lo;
  }

  // Where the page is and when it last moved. Asking the page itself while
  // something on it has just changed makes it work out its layout on the spot.
  let scrolled = 0, scrolledAt = -Infinity;
  // Whether someone can watch this image: it is on screen and the page rests.
  function watched(entry) {
    const top = gridDocumentTop + entry.baseY - scrolled;
    return entry.placed && top < innerHeight && top + entry.h > 0 && performance.now() - scrolledAt > 150;
  }

  let gridDocumentTop = 0;
  let gridLeft = null; // where the grid began at the last layout
  const seenCount = () => firstBelow(scrolled + innerHeight - gridDocumentTop);
  // Where an image is, also while it sleeps.
  function tileRect(entry) {
    if (entry.awake) return entry.el.getBoundingClientRect();
    return new DOMRect(gridLeft + entry.baseX, gridDocumentTop + entry.baseY - scrollY, entry.w, entry.h);
  }

  // The origin tile becomes an empty socket rather than vanishing — the
  // clearest signal that the image was removed from the grid, not copied.
  //
  // Opacity only, deliberately. A scale here also moved the socket, and the
  // socket is the exact rectangle the panel flies home to — so restoring it
  // on close made the landing target drift outward while the panel was still
  // travelling toward it. Two things converging from opposite directions is
  // what read as a snap at the end.
  //
  // The Atlas profile has no socket: the panel is the tile in flight, so the
  // slot empties at once (a dim copy left behind reads as a second image once
  // the neighbours have scattered) and Detail refills it when the panel lands.
  function liftTile(imageId, on, { immediate = false } = {}) {
    const entry = tiles.get(imageId);
    if (!entry) return;
    const atlas = Motion.profile === 'atlas';
    const to = { opacity: on ? (atlas ? 0 : 0.22) : 1 };
    entry.lifted = true;
    utils.remove(entry.el, null, 'opacity');
    if (reducedMotion || immediate || (on && atlas)) return utils.set(entry.el, to);
    animate(entry.el, { ...to, duration: on ? 160 : 220, ease: 'outQuad' });
  }

  // A local pressure wave lives on tile bodies, leaving the masonry's outer
  // transforms and landing rectangles untouched. Read a bounded set once;
  // subsequent frames only write compositor translations.
  let pulse = [];
  let pulseClock = null;
  let scatter = null; // Atlas profile only; see beginScatter
  function clearPulse() {
    pulseClock?.pause();
    pulseClock = null;
    for (const item of pulse) {
      item.body.style.translate = '';
      item.body.style.opacity = '';
      item.body.style.willChange = '';
    }
    pulse = [];
    scatter = null;
  }
  function writePulse(item, value) {
    item.value = value;
    item.body.style.translate = `${item.dx * value}px ${item.dy * value}px`;
  }
  const outQuad = (t) => 1 - (1 - t) * (1 - t);

  // Atlas prototype: every on-screen neighbour is pushed straight away from
  // the opened tile and faded out, on the same fitted spring as the flight,
  // so the grid parts as one body. See Motion.atlas for the parameters.
  //
  // Each neighbour's offset is its own reach times one shared level (0 home,
  // 1 fully scattered), and all share one opacity. A reversal therefore only
  // has to hand that level's position and rate to the next spring, the way
  // the panel's flight carries its velocity, and every tile follows.
  function scatterNow() {
    if (!scatter.settle) return { level: 0, rate: 0, opacity: 1 };
    const { from, to, settle, clock, opacity } = scatter;
    const t = clock.time / 1000, a = Math.max(0, t - 0.001), b = t + 0.001;
    const slope = (settle.solve(b) - settle.solve(a)) / (b - a);
    return { level: from + (to - from) * settle.solve(t), rate: (to - from) * slope, opacity };
  }
  function runScatter(to, duration, fadeTo, done) {
    const { level, rate, opacity } = scatterNow();
    pulseClock?.pause();
    const span = to - level;
    // The spring runs in progress units over span, so the level's rate
    // becomes rate / span: negative when closing against an opening push.
    const settle = Motion.fitSpring(Motion.atlas.itemSpring, duration,
      Math.abs(span) > 1e-3 ? rate / span : 0);
    const clock = { time: 0 };
    Object.assign(scatter, { from: level, to, settle, clock, opacity });
    for (const item of pulse) item.body.style.willChange = 'translate, opacity';
    pulseClock = animate(clock, { time: settle.settlingDuration, duration: settle.settlingDuration, ease: 'linear', onUpdate: () => {
      const p = level + span * settle.solve(clock.time / 1000);
      scatter.opacity = opacity + (fadeTo - opacity) * outQuad(Math.min(clock.time / duration, 1));
      for (const item of pulse) {
        writePulse(item, item.reach * p);
        item.body.style.opacity = scatter.opacity;
      }
    }, onComplete: done });
  }
  function beginScatter(imageId) {
    const a = Motion.atlas;
    const origin = tileHandle(imageId);
    if (!origin || origin.hidden) return;
    const source = origin.rect(), bounds = container.getBoundingClientRect();
    const cx = source.left + source.width / 2, cy = source.top + source.height / 2;
    const onScreen = [];
    for (const [id, entry] of tiles) {
      if (id === imageId || !entry.placed || !entry.awake) continue;
      const top = bounds.top + entry.baseY;
      if (top > innerHeight || top + entry.h < 0) continue;
      onScreen.push(entry);
    }
    const scale = (tiles.get(imageId).w || a.referenceTile) / a.referenceTile;
    const density = a.densityThreshold > 0 && onScreen.length > a.densityThreshold
      ? a.densityThreshold / onScreen.length : 1;
    const push = a.scatterPush * scale * density, falloff = a.scatterFalloff * scale;
    pulse = onScreen.map((entry) => {
      const r = entry.el.getBoundingClientRect();
      const dx = r.left + r.width / 2 - cx, dy = r.top + r.height / 2 - cy;
      const distance = Math.hypot(dx, dy) || 1;
      const reach = push * Math.exp(-distance / falloff);
      // Under a pixel of travel reads as jitter: those tiles only fade.
      return { body: entry.el.firstElementChild, dx: dx / distance, dy: dy / distance,
        reach: reach < 1 ? 0 : reach, value: 0 };
    });
    scatter = { id: imageId };
    openScatter();
  }
  function openScatter() {
    runScatter(1, Motion.atlas.scatterDuration, 0, () => {
      pulseClock = null;
      for (const item of pulse) item.body.style.willChange = '';
    });
  }
  // Tiles come home from wherever they are, still moving as they were, so
  // closing mid-scatter overshoots outward a little before turning back.
  function releaseScatter() {
    runScatter(0, Motion.atlas.closeDuration, 1, clearPulse);
  }

  function beginPulse(imageId) {
    // Reopening the same image mid-close turns the scatter around in flight.
    if (Motion.profile === 'atlas' && !reducedMotion && scatter?.id === imageId) return openScatter();
    clearPulse();
    if (reducedMotion || !container) return;
    if (Motion.profile === 'atlas') return beginScatter(imageId);
    const origin = tileHandle(imageId);
    if (!origin || origin.hidden) return;
    const source = origin.rect(), bounds = container.getBoundingClientRect();
    const cx = source.left + source.width / 2, cy = source.top + source.height / 2;
    const radius = Math.min(680, Math.max(360, innerWidth * .65));
    const candidates = [];
    for (const [id, entry] of tiles) {
      if (id === imageId || !entry.placed || !entry.awake) continue;
      // Cached layout coordinates cull offscreen tiles without a DOM read.
      const top = bounds.top + entry.baseY;
      if (top > innerHeight || top + entry.h < 0) continue;
      const r = entry.el.getBoundingClientRect();
      const dx = r.left + r.width / 2 - cx, dy = r.top + r.height / 2 - cy;
      const distance = Math.hypot(dx, dy);
      if (distance < 1 || distance > radius) continue;
      candidates.push({ body: entry.el.firstElementChild, dx: dx / distance, dy: dy / distance,
        distance, fraction: distance / radius, value: 0 });
    }
    pulse = candidates.sort((a, b) => a.distance - b.distance).slice(0, 32);
    for (const item of pulse) item.body.style.willChange = 'translate';
    const clock = { time: 0 };
    pulseClock = animate(clock, { time: 420, duration: 420, ease: 'linear', onUpdate: () => {
      for (const item of pulse) {
        const t = Math.max(0, clock.time - item.fraction * 65);
        const weight = (1 - item.fraction) ** 1.5;
        // A short crest moves through the neighbours, then leaves a little
        // space around the lifted image. Distance controls both phase and force.
        const crest = Math.sin(Math.PI * Math.min(t / 230, 1)) ** 2;
        writePulse(item, weight * (5 * (1 - Math.exp(-t / 65)) + 13 * crest));
      }
    }, onComplete: () => {
      pulseClock = null;
      for (const item of pulse) item.body.style.willChange = '';
    } });
  }
  function releasePulse() {
    pulseClock?.pause();
    if (reducedMotion || !pulse.length) return clearPulse();
    if (Motion.profile === 'atlas') return releaseScatter();
    const settle = anime.spring({ stiffness: 520, damping: 34 });
    for (const item of pulse) {
      item.start = item.value;
      item.body.style.willChange = 'translate';
    }
    const clock = { time: 0 };
    pulseClock = animate(clock, { time: 560, duration: 560, ease: 'linear', onUpdate: () => {
      for (const item of pulse) {
        // Outer neighbours return first; the final tiny rebound gathers at
        // the image's socket. Reversing mid-pulse starts at the current offset.
        const t = Math.max(0, clock.time - (1 - item.fraction) * 45) / 1000;
        writePulse(item, item.start * (1 - settle.solve(t)));
      }
    }, onComplete: clearPulse });
  }

  function tileHandle(imageId) {
    const entry = tiles.get(imageId);
    if (!entry) return null;
    return {
      get el() { wake(entry); return entry.el; },
      img: entry.img,
      ratio: entry.ratio,
      hidden: entry.out || !entry.placed,
      rect: () => tileRect(entry),
    };
  }

  // Bring a tile on screen so the close flight has somewhere real to land.
  // Instant and unseen: the backdrop still covers the grid when this runs.
  function revealTile(imageId) {
    const entry = tiles.get(imageId);
    if (!entry || entry.out || !entry.placed) return false;
    wake(entry);
    const r = tileRect(entry);
    if (r.top >= 0 && r.top + r.height <= innerHeight) return true;
    entry.el.scrollIntoView({ block: 'center', behavior: 'instant' });
    return true;
  }

  function ensureTile(image) {
    if (tiles.has(image.id)) {
      const entry = tiles.get(image.id);
      const url = `/api/assets/${image.id}/thumbnail?r=${image.revision ?? 1}`;
      if (entry.revision !== image.revision) { entry.img.src = url; entry.ratio = image.width && image.height ? image.width / image.height : entry.ratio; entry.revision = image.revision; }
      return entry;
    }

    const el = document.createElement('button');
    el.className = 'tile';
    el.dataset.id = image.id;
    el.style.display = 'none'; // until it is placed and near
    el.setAttribute('aria-label', image.originalName);

    const img = document.createElement('img');
    img.className = 'tile__img';
    // Grid tiles load small server-side thumbnails eagerly — no lazy-load
    // pop-in, and the browser never has to juggle hundreds of full-res
    // decodes while scrolling. Full resolution lives in the detail view.
    img.src = `/thumbs/${image.filename}`;
    img.alt = image.originalName;
    img.decoding = 'async';
    img.loading = 'lazy';

    const scan = document.createElement('span');
    scan.className = 'tile__scan';
    scan.setAttribute('aria-hidden', 'true');

    const state = document.createElement('span');
    state.className = 'tile__state';
    state.setAttribute('aria-hidden', 'true');

    // The body is the scale target for hover magnification: it carries no
    // translate, so scaling it never interacts with the tile's position.
    const body = document.createElement('span');
    body.className = 'tile__body';
    body.append(img, scan, state);
    el.append(body);
    el.addEventListener('click', (event) => onTileClick?.(image.id, { immediate: event.detail === 0, touch: event.pointerType === 'touch' }));
    el.addEventListener('dblclick', () => onTileOpen?.(image.id));
    container.appendChild(el);

    // Aspect ratio comes from the stored record, not from waiting on the
    // decode. Every tile is laid out at its true shape on the first pass, so
    // the grid never rearranges itself as thumbnails arrive — that reshuffle
    // was the disruptive swap on load, not the ordering.
    const known = image.width && image.height ? image.width / image.height : null;
    const entry = { el, img, ratio: known ?? 4 / 3, placed: false, awake: false, out: false, revision: image.revision };
    tiles.set(image.id, entry);
    if (selection) paintSelection(image.id, entry);

    img.addEventListener('load', () => {
      img.classList.add('tile__img--loaded');
      // Each fade is a layer of its own, so only the ones that can be seen.
      if (!reducedMotion && watched(entry)) img.animate({ opacity: [0, 1] }, { duration: 240, easing: 'ease' });
      if (img.naturalWidth && img.naturalHeight) {
        const actual = img.naturalWidth / img.naturalHeight;
        // Only relayout if the record was missing or wrong enough to see.
        if (Math.abs(actual - entry.ratio) / entry.ratio > 0.01) {
          entry.ratio = actual;
          scheduleLayout();
        }
        if (!window.App?.state.colors[image.id]) window.App?.setColor?.(image.id, dominantColor(img));
      }
    });
    return entry;
  }

  // Dominant colour from a 24px downsample: saturation-weighted hue buckets;
  // images without enough chroma classify as light / grey / dark.
  //
  // Returns { family, h, l, chroma, cover, strength }. `strength` is what the
  // colour sort ranks by — see the note where it is computed.
  function dominantColor(img) {
    const size = 24;
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, size, size);
    const data = ctx.getImageData(0, 0, size, size).data;

    const buckets = new Array(12).fill(0);
    const hueSum = new Array(12).fill(0);
    const lightSum = new Array(12).fill(0);
    const chromaSum = new Array(12).fill(0);
    const counts = new Array(12).fill(0);
    let chromatic = 0;
    let total = 0;
    let sumL = 0;
    let sumC = 0;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      const l = (max + min) / 2;
      const d = max - min;
      total += 1;
      sumL += l;
      sumC += d;
      if (d < 0.08 || l < 0.06 || l > 0.96) continue;
      const sat = d / (1 - Math.abs(2 * l - 1));
      if (sat < 0.2) continue;
      let h;
      if (max === r) h = ((g - b) / d + 6) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      // Buckets are rotated 15° so red, which straddles 0°, lands whole in one
      // bucket. Unrotated it split its vote across buckets 0 and 11 and could
      // lose a red image to a single orange bucket.
      const k = Math.floor(((h + 15) % 360) / 30) % 12;
      // Bucket 0 wraps (345°–15°): carry its high hues negative so the mean of
      // 350 and 10 is 0, not 180.
      const hu = k === 0 && h > 180 ? h - 360 : h;
      buckets[k] += sat;
      hueSum[k] += hu * sat;
      lightSum[k] += l * sat;
      chromaSum[k] += d;
      counts[k] += 1;
      chromatic += 1;
    }

    const avgL = sumL / total;
    const avgC = sumC / total;
    if (chromatic / total < 0.06) {
      const family = avgL > 0.72 ? 'light' : avgL < 0.3 ? 'dark' : 'grey';
      // Neutrals rank by how committed they are to being that neutral: the
      // lightest lights, the darkest darks, the most colourless greys.
      const strength =
        family === 'light' ? avgL :
        family === 'dark' ? 1 - avgL :
        1 - Math.min(1, avgC * 4);
      return { family, h: -1, l: avgL, chroma: avgC, cover: 1 - chromatic / total, strength };
    }

    let k = 0;
    for (let i = 1; i < 12; i++) if (buckets[i] > buckets[k]) k = i;
    const h = ((hueSum[k] / buckets[k]) + 360) % 360;
    const l = lightSum[k] / buckets[k];
    const chroma = chromaSum[k] / counts[k];
    const cover = counts[k] / total;
    // Strength = colourfulness × how much of the frame carries it.
    // Chroma rather than HSL saturation: a near-black navy reads as fully
    // saturated in HSL while being visually almost colourless. Coverage
    // saturates at 60% of the frame — past that it is already "a blue image".
    const strength = chroma * (0.35 + 0.65 * Math.min(1, cover / 0.6));
    const family =
      h < 15 ? 'red' : h < 45 ? 'orange' : h < 70 ? 'yellow' : h < 165 ? 'green' :
      h < 200 ? 'teal' : h < 255 ? 'blue' : h < 295 ? 'purple' : h < 335 ? 'pink' : 'red';
    return { family, h, l, chroma, cover, strength };
  }

  function setImages(images) {
    const live = new Set(images.map((image) => image.id));
    for (const [id, entry] of tiles) {
      if (live.has(id)) continue;
      sleep(entry);
      utils.remove(entry.el);
      entry.el.remove();
      tiles.delete(id);
    }
    for (const image of images) ensureTile(image);
  }

  function setVisible(ids, options = {}) {
    visibleIds = ids;
    layout(options);
  }

  function setTileState(imageId, state) {
    const entry = tiles.get(imageId);
    if (!entry) return;
    entry.el.classList.remove(
      'tile--queued', 'tile--describing', 'tile--assigning', 'tile--tagged', 'tile--error'
    );
    if (state) entry.el.classList.add(`tile--${state}`);
  }

  // Taxonomy work belongs to the shared progress indicator, not every tile.
  function setConsidering(on) {
    container?.setAttribute('aria-busy', String(on));
  }

  function setMissing(imageId, on) {
    const el = tiles.get(imageId)?.el;
    if (!el || el.classList.contains('tile--missing') === on) return;
    el.classList.toggle('tile--missing', on);
    describe(el);
  }
  // What shows on an image besides the image, in words.
  function describe(el) {
    const count = Number(el.dataset.notes ?? 0);
    const says = [el.classList.contains('tile--missing') && 'File missing', count && `${count} note${count === 1 ? '' : 's'}`].filter(Boolean);
    if (says.length) el.setAttribute('aria-description', says.join('. ')); else el.removeAttribute('aria-description');
  }
  const NOTE = '<svg class="icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M13 9.5V3H3v10h6.5zM9.5 13V9.5H13"/></svg>';
  function setNotes(imageId, count) {
    const el = tiles.get(imageId)?.el;
    if (!el || Number(el.dataset.notes ?? 0) === count) return;
    el.querySelector('.tile__notes')?.remove();
    if (count) {
      const mark = document.createElement('span');
      mark.className = 'tile__notes';
      mark.setAttribute('aria-hidden', 'true');
      mark.innerHTML = NOTE;
      mark.append(count);
      el.firstElementChild.append(mark);
      el.dataset.notes = count;
    } else delete el.dataset.notes;
    describe(el);
  }
  function setMarked(imageId, on) {
    tiles.get(imageId)?.el.classList.toggle('tile--marked', on);
  }

  // Select mode: select.js owns the set, the grid only paints it. While a set
  // is present every tile is a toggle button, so aria-pressed carries its
  // state; outside select mode the attribute is removed again.
  let selection = null;
  function paintSelection(id, entry) {
    const on = Boolean(selection?.has(id));
    entry.el.classList.toggle('tile--selected', on);
    if (selection) entry.el.setAttribute('aria-pressed', String(on));
    else entry.el.removeAttribute('aria-pressed');
  }
  function setSelection(set, ids = null) {
    selection = set;
    container?.classList.toggle('grid--selecting', Boolean(set));
    for (const id of ids ?? tiles.keys()) {
      const entry = tiles.get(id);
      if (entry) paintSelection(id, entry);
    }
  }

  // Brief colour wash when an image finishes a pass — visible completion,
  // then gone.
  function flash(imageId, color = 'rgba(26, 127, 55, 0.45)') {
    const entry = tiles.get(imageId);
    if (!entry || reducedMotion || entry.baseY + entry.h < scrollY - gridDocumentTop || entry.baseY > scrollY + innerHeight - gridDocumentTop) return;
    const scan = entry.el.querySelector('.tile__scan');
    scan.style.background = color;
    animate(scan, {
      opacity: [0.85, 0],
      duration: 380,
      ease: 'outQuad',
      onComplete: () => { scan.style.background = ''; scan.style.opacity = ''; },
    });
  }

  function scheduleLayout() {
    clearTimeout(relayoutTimer);
    relayoutTimer = setTimeout(layout, 60);
  }

  // Far down the page, a change of width moves everything. This is the image to
  // keep in sight: the selected one if it shows, or else the first that does.
  function placeToKeep() {
    if (scrollY < 1) return null;
    const on = visibleIds.map((id) => tiles.get(id)).filter((entry) => entry?.placed)
      .map((entry) => ({ entry, top: gridDocumentTop + entry.baseY - scrollY }))
      .filter(({ entry, top }) => top + entry.h > 60 && top < innerHeight);
    return on.find(({ entry }) => entry.el.hasAttribute('aria-current')) ?? on.sort((a, b) => a.top - b.top).find(({ top }) => top >= 0) ?? on[0] ?? null;
  }

  // Every image on screen glides from where it is seen to where it belongs, in
  // one movement of position and size, whatever else changed: the grid's own
  // edge, the scroll, or both. With `panel` it keeps time with the side panel.
  function layout({ immediate = false, refit = false, panel = false } = {}) {
    const held = panel ? placeToKeep() : null;
    clearPulse();
    if (!container) return;
    const width = container.clientWidth;
    if (width === 0) return;

    // Tile width comes from the full-width column count; the number of
    // columns actually used scales with how many images are visible
    // (~one column per three images), so small sets cluster narrow and
    // central rather than spreading thin across the screen.
    // Beside a panel the columns stay, a little narrower, so opening one only
    // draws the images in; a column goes when they would get too small.
    const stage = getComputedStyle(container.parentElement);
    const whole = width + parseFloat(stage.getPropertyValue('--start')) + parseFloat(stage.getPropertyValue('--end'));
    const widthCols = Math.min(8, Math.max(2, Math.min(Math.floor(whole / COLUMN), Math.floor(width / COLUMN_MIN))));
    const colWidth = (width - GAP * (widthCols - 1)) / widthCols;
    const n = visibleIds.length;
    const cols = n <= 2 ? Math.max(1, n) : Math.max(2, Math.min(widthCols, Math.round(n / 3)));
    const colHeights = new Array(cols).fill(0);

    const visibleSet = new Set(visibleIds);
    const placements = [];

    // Fill left-to-right in reading order (shortest column, ties leftmost).
    // The centred-cluster effect comes from the reduced column count plus
    // the centring shift below — NOT from centre-out filling, which places
    // consecutive (often similar) images in mirrored positions.
    for (const id of visibleIds) {
      const entry = tiles.get(id);
      if (!entry) continue;
      const height = colWidth / entry.ratio;
      let col = 0;
      for (let c = 1; c < cols; c++) {
        if (colHeights[c] < colHeights[col] - 1) col = c;
      }
      placements.push({ entry, x: col * (colWidth + GAP), y: colHeights[col] });
      colHeights[col] += height + GAP;
    }

    // Centre the occupied cluster: horizontally always, vertically when the
    // whole set fits well inside the viewport.
    const blockWidth = cols * (colWidth + GAP) - GAP;
    const xShift = Math.max(0, (width - blockWidth) / 2);
    const contentHeight = Math.max(...colHeights, 0);
    const viewport = window.innerHeight - container.getBoundingClientRect().top - window.scrollY - 24;
    const yShift = contentHeight < viewport * 0.7 ? Math.max(0, (viewport - contentHeight) / 2) : 0;

    const gridRect = container.getBoundingClientRect();
    const oldScroll = scrolled = scrollY, near = (top, height) => top + height > 0 && top < innerHeight;
    gridDocumentTop = gridRect.top + oldScroll;
    // Where each image is seen now, even halfway through a glide. The grid's
    // edge may have moved already, which nobody has seen yet.
    const slid = gridLeft === null ? 0 : gridRect.left - gridLeft, still = immediate || reducedMotion;
    gridLeft = gridRect.left;
    const seen = new Map();
    if (!still) for (const { entry } of placements) {
      if (!entry.placed || !entry.awake) continue;
      const rect = entry.el.getBoundingClientRect();
      if (near(rect.top, rect.height) || near(gridRect.top + entry.baseY, entry.h)) seen.set(entry, { left: rect.left - slid, top: rect.top, width: rect.width });
    }
    // The page takes its new height and place first: the glide covers both.
    container.style.height = `${contentHeight + yShift}px`;
    const heldNow = held && placements.find(({ entry }) => entry === held.entry);
    if (heldNow) {
      const to = Math.max(0, gridDocumentTop + heldNow.y + yShift - held.top), lenis = window.AppScroll?.lenis;
      if (Math.abs(to - oldScroll) > 1) {
        lenis?.resize();
        if (lenis) lenis.scrollTo(to, { immediate: true, force: true }); else scrollTo(0, to);
      }
    }
    scrolled = scrollY;
    const gridTop = gridDocumentTop - scrolled, moved = Math.abs(slid) > 0.5 || Math.abs(scrolled - oldScroll) > 0.5;
    const timing = panel ? { duration: slid < 0 ? 200 : 280, easing: EASE_PANEL } : { duration: 240, easing: EASE_MOVE };
    for (const { entry, x: rawX, y: rawY } of placements) {
      const x = rawX + xShift, y = rawY + yShift;
      const height = colWidth / entry.ratio;
      const wasOut = entry.out;
      const changed = !entry.placed || entry.baseX !== x || entry.baseY !== y || entry.w !== colWidth || entry.h !== height;
      const from = seen.get(entry), nextVisible = near(gridTop + y, height);
      entry.baseX = x; entry.baseY = y; entry.w = colWidth; entry.h = height;
      if (wasOut) { entry.out = false; entry.el.inert = false; }
      entry.stale ||= changed;
      const isNew = !entry.placed;
      entry.placed = true;
      if (!from && !mustStay(entry) && (gridTop + y > innerHeight + reach() || gridTop + y + height < -reach())) { sleep(entry); continue; }
      const slept = !entry.awake;
      if (!slept && !changed && !immediate && !(moved && from)) continue;
      // Its real place is written once. A glide only shows it on its way there,
      // and is run by the browser, so no script can hold it up.
      entry.glide?.cancel();
      entry.glide = null;
      if (slept) wake(entry); else if (entry.stale) place(entry);
      if (entry.lifted) { utils.remove(entry.el); entry.el.style.opacity = ''; entry.lifted = false; }
      // Beside a panel an image also glides in from, or out past, the edge of
      // the window; otherwise only what is seen at both ends moves.
      const glides = from && (nextVisible ? panel || near(from.top, from.width / entry.ratio) : panel) && Math.abs(gridTop + y - from.top) < innerHeight * 1.5;
      if (!glides) {
        // Back from a filter, it fades in while the others move over.
        if (wasOut && !isNew && nextVisible && !still) entry.glide = entry.el.animate({ opacity: [0, 1] }, { duration: 180, easing: EASE_OUT });
      } else {
        const start = `translate(${from.left - gridRect.left}px, ${from.top - gridTop}px) scale(${from.width / colWidth})`;
        entry.glide = entry.el.animate({ transform: [start, `translate(${x}px, ${y}px) scale(1)`] }, timing);
      }
    }
    byTop = placements.map(({ entry }) => entry).sort((a, b) => a.baseY - b.baseY);
    tallest = byTop.reduce((most, entry) => Math.max(most, entry.h), 0);
    sweptAt = scrolled;
    // A filter immediately removes hidden items from focus and hit testing.
    for (const [id, entry] of tiles) {
      if (!visibleSet.has(id) && !entry.out) {
        sleep(entry);
        entry.out = true;
        entry.el.inert = true;
      }
    }

    // The page's own scroll bar can appear only now, and takes its width from us.
    if (container.clientWidth !== width && !refit) return layout({ immediate: true, refit: true });
    container.dispatchEvent(new Event('gridlayout'));
  }

  window.Grid = {
    init, setImages, setVisible, setTileState, setConsidering, setMarked, setMissing, setNotes, setSelection, flash, layout,
    // Detail-flight support: the grid owns tile transforms, so the reaction to
    // an image being pulled out of it lives here rather than in detail.js.
    tileHandle, revealTile, liftTile, seenCount, beginPulse, releasePulse, clearPulse,
  };
})();
