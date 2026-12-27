// Images that may belong in a collection. They show in the main window, all
// chosen: a person lets go of the ones that do not fit and adds the rest. What
// was let go is not suggested for that collection again. Nothing is added or
// turned down until then. By itself this goes by attributes, descriptions and
// colours; a plug-in that can look at the images sets `judge`.
// Exposes window.Similar.
(function () {
  'use strict';

  let review = null; // { id, name, ids } while someone looks through them
  let finding = false;

  const images = (n) => `${n.toLocaleString()} image${n === 1 ? '' : 's'}`;
  const pass = (id, imageIds, passed) => Api.post(`/api/collections/${id}/passed`, { imageIds, passed });
  const closest = (id) => Api.post(`/api/collections/${id}/similar`);
  const judge = () => (window.Similar.judge?.ready() ? window.Similar.judge : null);

  // The ones still in the library, in the order they came, or null.
  function reviewing() {
    if (!review) return null;
    const known = new Set(App.state.images.map((image) => image.id));
    return review.ids.filter((id) => known.has(id));
  }
  function show() { Search.renderResults(); Grid.setVisible(App.visibleIds()); }

  // Null when the person decided against it.
  async function look(collection) {
    const by = judge();
    if (!by) return closest(collection.id);
    if (!await by.agreed()) return null;
    finding = true; Activity.render();
    try { return await by.compare(collection.id); }
    catch (error) {
      const found = await closest(collection.id);
      return { ...found, note: `${error.message} These are the closest by their attributes.` };
    } finally { finding = false; Activity.render(); }
  }
  async function find(collection) {
    if (finding) return;
    const found = await look(collection);
    if (!found) return;
    const ids = found.images.map(([id]) => id);
    if (!ids.length) { Collections.toast(`No similar images found for “${collection.name}”`); return; }
    if (document.querySelector('dialog[open]')) { Collections.toast(`${images(ids.length)} similar to “${collection.name}”`, { label: 'Show', run: () => start(collection, ids) }); return; }
    start(collection, ids, found.note);
  }
  function start(collection, ids, note) {
    Select.setActive(false);
    Toaster.clear(); // they would sit over the buttons
    review = { id: collection.id, name: collection.name, ids };
    const label = (n) => (n ? `Add ${images(n)} to “${collection.name}”` : 'None of these');
    if (!Select.review(ids, { label, run: finish, none: true })) { review = null; return; }
    show();
    AppScroll.toTop();
    if (note) Collections.toast(note);
  }

  async function finish(chosen) {
    const { id, name, ids } = review, collection = App.state.collections.find((entry) => entry.id === id);
    if (!collection) { leave(); return; }
    const left = ids.filter((one) => !chosen.includes(one));
    try {
      const added = chosen.length ? await Collections.add(collection, chosen, { quiet: true }) : [];
      if (left.length) await pass(id, left, true);
      leave();
      Collections.toast(chosen.length ? `Added ${images(added.length)} to ${name}` : `These won’t be suggested for ${name} again`, { label: 'Undo', run: async () => {
        try {
          if (left.length) await pass(id, left, false);
          if (added.length) await Collections.remove(id, added, { quiet: true });
        } catch (error) { Collections.toast(error.message); }
      } });
    } catch (error) { Collections.toast(error.message); }
  }

  // Searching, filtering or opening something else leaves them.
  function leave() { if (review) Select.setActive(false); }
  // However select mode ends, the suggestions go with it.
  addEventListener('selectmode', () => {
    if (!review || Select.active) return;
    review = null; show();
    if (document.activeElement === document.body) document.getElementById('scope-toggle').focus({ preventScroll: true });
  });

  window.Similar = { find, reviewing, leave, status: () => (finding ? 'Finding similar images' : ''), judge: null };
})();
