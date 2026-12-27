// What a collection is for, written on a card beside its row. Only Enter or
// the tick saves; a click elsewhere never does, and never loses words either.
// Exposes window.Brief.
(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  const card = $('brief-card'), field = $('brief-field'), problem = $('brief-problem');
  let about = null; // { id, was, row, busy }

  const say = (text) => { problem.hidden = !text; problem.textContent = text; };
  const changed = () => field.value.trim() !== about.was;

  function open(collection, row) {
    if (about && changed()) { field.focus(); return; }
    close();
    about = { id: collection.id, was: collection.brief ?? '', row: () => row(collection.id) };
    field.value = about.was;
    say('');
    Popovers.open(card, about.row());
    field.focus({ preventScroll: true });
    field.setSelectionRange(field.value.length, field.value.length);
  }
  function close({ focus = false } = {}) {
    if (!about) return;
    const { row } = about;
    about = null;
    Popovers.close(card);
    if (focus) row()?.focus({ preventScroll: true });
  }
  async function save() {
    const mine = about;
    if (!mine || mine.busy) return;
    mine.busy = field.readOnly = true;
    try {
      const { brief } = await Api.setBrief(mine.id, field.value);
      const collection = App.state.collections.find((one) => one.id === mine.id);
      if (collection) { if (brief) collection.brief = brief; else delete collection.brief; }
      if (about === mine) close({ focus: true });
    } catch (error) { if (about === mine) say(error instanceof TypeError ? 'It couldn’t be saved. Try again.' : error.message); }
    finally { mine.busy = field.readOnly = false; }
  }

  // It grows with the words, and its row can be drawn again.
  function settle() {
    const row = about?.row();
    if (row) Popovers.place(card, row);
  }
  field.addEventListener('input', settle);
  addEventListener('app:rendered', () => {
    // Deleted elsewhere: with nothing written there is nothing to keep.
    if (about && !changed() && !App.state.collections.some((one) => one.id === about.id)) close(); else settle();
  });

  card.addEventListener('submit', (event) => { event.preventDefault(); save(); });
  $('brief-cancel').addEventListener('click', () => close({ focus: true }));
  card.addEventListener('keydown', (event) => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close({ focus: true }); }
    if (event.key === 'Enter' && !event.shiftKey && event.target === field) { event.preventDefault(); save(); }
  });
  document.addEventListener('pointerdown', (event) => { if (about && !card.contains(event.target) && !changed()) close(); }, true);

  window.Brief = { open, unsaved: () => Boolean(about) && changed() };
})();
