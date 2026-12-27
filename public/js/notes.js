// Notes on spots of an image: the numbered dots over an opened image, the card
// with the words of one, adding, and the list in Details. detail.js says when
// an image has landed or leaves, and asks before it closes or steps on, since
// words that are not saved hold everything back. Only Enter or the tick saves.
// Exposes window.Notes.
(function () {
  'use strict';

  const MOST = 100;      // notes on one image; the server holds to it too
  const GAP = 8;         // px between a dot and its card
  const EDGE = 8;        // px the card keeps from the window's edge
  const STEP = 0.01;     // how far an arrow key moves a dot; five times with Shift
  const DRAG = 4;        // px before a press becomes a drag
  const SETTLE = 400;    // ms after the last arrow key before the place is saved
  const NEW = 'new';     // stands for the id of a note that is not saved yet

  const $ = (id) => document.getElementById(id);
  const overlay = $('detail-overlay'), drawer = $('detail-drawer'), layer = $('notes');
  const panel = overlay.querySelector('.detail'), image = overlay.querySelector('.detail__image-close');
  const addButton = $('note-add'), card = $('note-card'), read = $('note-read'), words = $('note-text');
  const form = $('note-form'), field = $('note-field'), problem = $('note-problem');
  const list = $('detail-notes');

  let shown = null;      // the image whose dots are on screen, once it has landed
  let adding = false;    // the next press on the image places a note
  let open = null;       // the card: { id, x, y, editing, saving }
  let wanted = null;     // { imageId, noteId } to open as soon as it can
  let listed = null;     // the image whose notes Details lists
  let drag = null;       // { id, dot, rect, dx, dy, x, y, moved }
  let dragged = false;   // the click that ends a drag opens nothing
  const dots = new Map();   // note id -> its dot
  const moving = new Map(); // note id -> { x, y, timer }, until its new place is saved

  const clamp = (value, low, high) => Math.min(Math.max(value, low), Math.max(low, high));
  const byAge = (a, b) => (a.createdAt < b.createdAt ? -1 : 1);
  const notes = () => App.notesOf(shown);
  const spotOf = (note) => moving.get(note.id) ?? note;
  // Open, and with no other window over it: that one has the keys to itself.
  const isOpen = () => overlay.matches(':modal') && !document.querySelector('dialog:modal:not(#detail-overlay)');
  const popover = () => document.querySelector(':popover-open:not([popover="manual"])');
  // Choosing a word while writing Japanese or Chinese. Safari only says so in the code.
  const composing = (event) => event.isComposing || event.keyCode === 229;
  // The browser's own words for a lost connection mean nothing to anyone.
  const reason = (error) => (error instanceof TypeError ? 'It couldn’t be saved. Try again.' : error.message);

  // --- dots ---

  function makeDot(id) {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'note-dot';
    dot.dataset.note = id;
    dot.setAttribute('aria-controls', card.id);
    return dot;
  }
  function put(dot, { x, y }) {
    dot.style.left = `${x * 100}%`;
    dot.style.top = `${y * 100}%`;
  }
  // Dots are kept and changed, never made again: one may have the keyboard, or
  // be under a finger, when the library is read again.
  function draw() {
    const all = shown ? [...notes()] : [];
    if (open?.id === NEW) all.push(open);
    const ids = new Set(all.map((note) => note.id));
    for (const [id, dot] of dots) if (!ids.has(id)) { dot.remove(); dots.delete(id); }
    let before = null;
    all.forEach((note, i) => {
      let dot = dots.get(note.id);
      if (!dot) {
        dots.set(note.id, dot = makeDot(note.id));
        if (before) before.after(dot); else layer.prepend(dot);
      }
      dot.textContent = i + 1;
      dot.setAttribute('aria-label', note.id === NEW ? `Note ${i + 1}, not saved` : `Note ${i + 1}: ${note.text}`);
      dot.setAttribute('aria-expanded', String(open?.id === note.id));
      put(dot, spotOf(note));
      before = dot;
    });
  }

  // --- the card ---

  // Beside its dot, on the side with room, and always inside the window.
  function place() {
    if (!open) return;
    const rect = Detail.place(), { x, y } = moving.get(open.id) ?? notes().find((note) => note.id === open.id) ?? open;
    const half = (dots.get(open.id)?.offsetWidth ?? 0) / 2, w = card.offsetWidth, h = card.offsetHeight;
    const right = innerWidth - (overlay.classList.contains('overlay--info') ? drawer.offsetWidth : 0) - EDGE;
    const cx = rect.left + x * rect.width, cy = rect.top + y * rect.height;
    let left = cx + half + GAP, top = cy - half;
    if (left + w > right) left = Math.min(cx - half - GAP, right) - w; // the dot itself may lie under Details
    if (left < EDGE) {
      left = clamp(cx - w / 2, EDGE, right - w);
      top = cy + half + GAP;
      if (top + h > innerHeight - EDGE) top = cy - half - GAP - h;
    }
    card.style.left = `${left - rect.left}px`;
    card.style.top = `${clamp(top, EDGE, innerHeight - EDGE - h) - rect.top}px`;
  }
  function say(text) {
    problem.hidden = !text;
    problem.textContent = text;
    place();
  }
  const textOf = (id) => notes().find((note) => note.id === id)?.text ?? '';
  function openCard(next) {
    open = next;
    const text = textOf(open.id);
    read.hidden = open.editing;
    form.hidden = !open.editing;
    words.textContent = text;
    field.value = text;
    card.hidden = false;
    draw();
    dots.get(open.id)?.after(card); // so Tab goes from the dot into its card
    say('');
    if (open.editing) { field.focus({ preventScroll: true }); field.setSelectionRange(text.length, text.length); }
  }
  // Whoever had the keyboard in the card gets it back on the dot.
  function closeCard({ focus = card.contains(document.activeElement) } = {}) {
    if (!open) return;
    const { id } = open;
    open = null;
    card.hidden = true;
    draw();
    if (focus) (dots.get(id) ?? panel).focus({ preventScroll: true });
  }
  function dirty() {
    if (!open?.editing) return false;
    const text = field.value.trim();
    return open.saving || Boolean(text && text !== textOf(open.id));
  }
  // True while there are words to save, and shows where they are.
  function holds() {
    if (!dirty()) return false;
    field.focus({ preventScroll: true });
    return true;
  }
  function show(id) {
    if (holds()) return false;
    closeCard({ focus: false });
    setAdding(false);
    const note = notes().find((entry) => entry.id === id);
    if (note) openCard({ id, x: note.x, y: note.y, editing: false });
    return Boolean(note);
  }

  // --- adding ---

  function setAdding(on) {
    adding = on;
    overlay.classList.toggle('overlay--adding', on);
    addButton.setAttribute('aria-pressed', String(on));
    image.setAttribute('aria-label', on ? 'Place a note' : 'Close image');
  }
  const full = () => {
    if (notes().length < MOST) return false;
    Collections.toast(`An image can hold ${MOST} notes`);
    return true;
  };
  function toggleAdding(byKey) {
    if (holds()) return;
    const on = !adding;
    closeCard({ focus: false });
    if (on && full()) return;
    setAdding(on);
    // With the keyboard on the image, Enter places the note.
    if (byKey) (on ? image : addButton).focus({ preventScroll: true });
  }
  function addAt(x, y) {
    closeCard({ focus: false });
    if (full()) return setAdding(false);
    openCard({ id: NEW, x: clamp(x, 0, 1), y: clamp(y, 0, 1), editing: true });
  }
  // The middle, or beside it when a note is there already.
  function addInMiddle() {
    let x = 0.5;
    const taken = () => notes().some((note) => { const at = spotOf(note); return Math.abs(at.x - x) < 0.02 && Math.abs(at.y - 0.5) < 0.02; });
    while (taken() && x < 0.96) x += 0.04;
    addAt(x, 0.5);
  }
  // A press on what closes the image. True when it was meant for the notes.
  function takes(event) {
    if (holds()) return true;
    if (event.target.closest('.detail__bar')) return false;
    if (adding) {
      if (shown && event.target.closest('.detail__image-close')) {
        const rect = Detail.place();
        if (event.detail === 0) addInMiddle(); else addAt((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
      }
      return true;
    }
    if (!open) return false;
    closeCard();
    return true;
  }

  // --- saving ---

  const swap = (imageId, note) => App.setNotes(imageId, App.notesOf(imageId).map((entry) => (entry.id === note.id ? note : entry)));
  async function save() {
    if (!open?.editing || open.saving) return;
    const mine = open, imageId = shown, isNew = mine.id === NEW, text = field.value.trim();
    if (!text && !isNew) return say('A note needs some words.');
    if (!text || text === textOf(mine.id)) return cancel();
    mine.saving = true;
    let note;
    try {
      ({ note } = await (isNew ? Api.addNote(imageId, { x: mine.x, y: mine.y, text }) : Api.changeNote(imageId, mine.id, { text })));
    } catch (error) {
      mine.saving = false;
      if (open !== mine) return Collections.toast(reason(error));
      say(reason(error));
      field.focus({ preventScroll: true });
      return;
    }
    const here = open === mine;
    if (here) {
      if (isNew) { const dot = dots.get(NEW); dots.delete(NEW); dots.set(note.id, dot); dot.dataset.note = note.id; }
      Object.assign(mine, { id: note.id, editing: false, saving: false });
    }
    if (!isNew) swap(imageId, note);
    else if (!App.notesOf(imageId).some((entry) => entry.id === note.id)) App.setNotes(imageId, [...App.notesOf(imageId), note]);
    if (here) { setAdding(false); closeCard({ focus: true }); }
  }
  // Back to what the note said, or without the new one.
  function cancel() {
    if (!open || open.saving) return;
    if (open.id === NEW) { closeCard(); setAdding(false); return; }
    openCard({ ...open, editing: false });
    words.focus({ preventScroll: true });
  }
  async function remove() {
    if (!open || open.busy) return;
    const mine = open, imageId = shown, at = notes().findIndex((note) => note.id === mine.id);
    // A move that is not saved yet belongs to what Undo brings back.
    const { timer, ...spot } = moving.get(mine.id) ?? {};
    clearTimeout(timer);
    mine.busy = true;
    let note;
    try { note = { ...(await Api.deleteNote(imageId, mine.id)).note, ...spot }; } catch (error) { mine.busy = false; settle(imageId, mine.id); Collections.toast(error instanceof TypeError ? 'The note couldn’t be deleted' : error.message); return; }
    moving.delete(note.id);
    if (open === mine) closeCard({ focus: false });
    App.setNotes(imageId, App.notesOf(imageId).filter((entry) => entry.id !== note.id));
    if (shown === imageId && !open) (dots.get((notes()[at] ?? notes().at(-1))?.id) ?? addButton).focus({ preventScroll: true });
    Collections.toast('Note deleted', { label: 'Undo', run: async () => {
      try {
        const { note: back } = await Api.restoreNote(imageId, note);
        App.setNotes(imageId, [...App.notesOf(imageId).filter((entry) => entry.id !== back.id), back].sort(byAge));
      } catch (error) { Collections.toast(error instanceof TypeError ? 'The note couldn’t be put back' : error.message); }
    } });
  }

  // --- moving ---

  function move(id, x, y) {
    const spot = { x: clamp(x, 0, 1), y: clamp(y, 0, 1) };
    if (id === NEW) Object.assign(open, spot);
    else { clearTimeout(moving.get(id)?.timer); moving.set(id, spot); }
    const dot = dots.get(id);
    if (dot) put(dot, spot);
    if (open?.id === id) place();
  }
  async function settle(imageId, id) {
    const spot = moving.get(id);
    if (!spot) return;
    let note = null;
    try { ({ note } = await Api.changeNote(imageId, id, { x: spot.x, y: spot.y })); } catch (error) { Collections.toast(error instanceof TypeError ? 'The note couldn’t be moved' : error.message); }
    if (moving.get(id) === spot) moving.delete(id); // or it has moved on since
    if (note) swap(imageId, note); else { draw(); place(); }
  }
  layer.addEventListener('pointerdown', (event) => {
    const dot = event.target.closest('.note-dot');
    if (!dot || event.button !== 0) return;
    const id = dot.dataset.note, rect = Detail.place(), at = id === NEW ? open : moving.get(id) ?? notes().find((note) => note.id === id);
    if (!at || open?.saving) return;
    drag = { id, dot, rect, x: event.clientX, y: event.clientY, dx: rect.left + at.x * rect.width - event.clientX, dy: rect.top + at.y * rect.height - event.clientY, moved: false };
    dot.setPointerCapture(event.pointerId);
  });
  // Or the browser drags the image underneath along instead.
  layer.addEventListener('mousedown', (event) => { if (event.target.closest('.note-dot')) event.preventDefault(); });
  layer.addEventListener('pointermove', (event) => {
    if (!drag || (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < DRAG)) return;
    const { rect } = drag;
    drag.moved = true;
    drag.dot.dataset.dragged = '';
    move(drag.id, (event.clientX + drag.dx - rect.left) / rect.width, (event.clientY + drag.dy - rect.top) / rect.height);
  });
  function drop(keep) {
    if (!drag) return;
    const { id, dot, moved } = drag;
    drag = null;
    delete dot.dataset.dragged;
    if (!moved || id === NEW) return;
    if (keep) settle(shown, id); else { moving.delete(id); draw(); place(); }
  }
  layer.addEventListener('pointerup', () => {
    dragged = Boolean(drag?.moved);
    if (dragged) setTimeout(() => { dragged = false; });
    drop(true);
  });
  layer.addEventListener('lostpointercapture', () => drop(false));
  layer.addEventListener('keydown', (event) => {
    const dot = event.target.closest('.note-dot'), way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!dot || !way || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    event.stopPropagation(); // elsewhere the arrows go to the next image
    const id = dot.dataset.note, at = id === NEW ? open : moving.get(id) ?? notes().find((note) => note.id === id);
    if (!at || open?.saving) return;
    const step = event.shiftKey ? STEP * 5 : STEP, imageId = shown;
    move(id, at.x + way[0] * step, at.y + way[1] * step);
    if (id !== NEW) moving.get(id).timer = setTimeout(() => settle(imageId, id), SETTLE);
  });

  // --- pressing and keys ---

  layer.addEventListener('click', (event) => {
    const dot = event.target.closest('.note-dot');
    if (!dot || dragged) return;
    const id = dot.dataset.note;
    if (open?.id === id) { if (id === NEW) field.focus({ preventScroll: true }); else if (!holds()) closeCard({ focus: true }); return; }
    if (show(id)) dot.focus({ preventScroll: true });
  });
  words.addEventListener('click', () => { if (!open.busy) openCard({ ...open, editing: true }); });
  $('note-delete').addEventListener('click', remove);
  $('note-cancel').addEventListener('click', cancel);
  addButton.addEventListener('click', (event) => toggleAdding(event.detail === 0));
  form.addEventListener('submit', (event) => { event.preventDefault(); save(); });
  field.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' || event.shiftKey || composing(event)) return;
    event.preventDefault();
    save();
  });
  field.addEventListener('input', () => say(''));
  document.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() !== 'n' || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
    if (!isOpen() || popover() || event.target.closest?.('input, textarea, select, [contenteditable]')) return;
    event.preventDefault();
    toggleAdding(true);
  });
  // Escape closes the card, then ends adding, and only then what is behind. It
  // listens first, since the browser would close the image. In Details, Escape
  // is for Details.
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || composing(event) || !isOpen() || popover() || !(open || adding)) return;
    if (overlay.classList.contains('overlay--info') && drawer.contains(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (open?.editing) cancel(); else if (open) closeCard({ focus: true }); else setAdding(false);
  }, true);
  addEventListener('resize', () => requestAnimationFrame(place));

  // --- the list in Details ---

  function drawList(imageId) {
    listed = imageId;
    const all = App.notesOf(imageId), drawn = JSON.stringify(all.map(({ id, text }) => [id, text]));
    list.hidden = !all.length;
    if (list.dataset.drawn === drawn) return; // a refresh must not take the focus
    list.dataset.drawn = drawn;
    list.replaceChildren(...all.map(({ id, text }, i) => {
      const item = document.createElement('li'), button = document.createElement('button'), number = document.createElement('span'), says = document.createElement('span');
      button.type = 'button';
      button.className = 'panel__row detail__note';
      button.dataset.note = id;
      number.className = 'detail__note-number';
      number.textContent = i + 1;
      says.className = 'detail__note-text';
      says.textContent = text;
      button.append(number, says);
      item.append(button);
      return item;
    }));
  }
  list.addEventListener('click', (event) => {
    const button = event.target.closest('[data-note]');
    if (!button) return;
    const noteId = button.dataset.note;
    if (isOpen() && shown === listed) { if (show(noteId)) words.focus({ preventScroll: true }); return; }
    wanted = { imageId: listed, noteId };
    if (!isOpen()) Detail.open(listed);
  });

  // Add note in Details: beside the grid the image opens first, and the next
  // press on it places the note.
  $('detail-note-add').addEventListener('click', (event) => {
    if (isOpen() && shown === listed) { if (!adding) toggleAdding(event.detail === 0); return; }
    wanted = { imageId: listed, add: true, byKey: event.detail === 0 };
    if (!isOpen()) Detail.open(listed);
  });

  // --- what the opened image is doing ---

  function landed(imageId) {
    shown = imageId;
    layer.toggleAttribute('data-shown', true);
    draw();
    const { imageId: on, noteId, add, byKey } = wanted ?? {};
    wanted = null;
    if (add) { if (on === imageId && !adding) toggleAdding(byKey); return; }
    if (on === imageId && show(noteId)) words.focus({ preventScroll: true });
  }
  function left() {
    drop(false);
    shown = wanted = null;
    layer.removeAttribute('data-shown');
    closeCard({ focus: false });
    setAdding(false);
    draw();
  }
  // The notes were changed here, or read again from the library.
  function sync() {
    if (listed) drawList(listed);
    if (!shown) return;
    if (open && open.id !== NEW && !textOf(open.id) && !dirty()) closeCard();
    if (open && !open.editing) words.textContent = textOf(open.id);
    draw();
    place();
  }
  addEventListener('library:state', sync);
  addEventListener('notes:changed', sync);

  window.Notes = { landed, left, holds, takes, place, list: drawList, unsaved: dirty };
})();
