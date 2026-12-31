// The card at the top right, under Add: what the app is doing with the images,
// from the first one read to the last attribute, in one steady count. It stays
// a moment after the work is done, so a pause between two parts of it does not
// make it come and go. The regular look at each folder is not worth a word.
// Exposes window.Activity.
(function () {
  'use strict';

  const LINGER = 6000; // ms the last word stays; the next batch starts sooner

  const card = document.getElementById('activity');
  const textEl = document.getElementById('pipeline-status');
  const countEl = document.getElementById('activity-count');
  const bar = document.getElementById('activity-bar');
  const closeButton = document.getElementById('activity-close');

  const jobs = new Map(); // folder id or 'upload' -> { done, total }
  let added = new Set();  // the images that came in while the card is up
  let repeats = 0;        // those that turned out to be in the library already
  let tags = { before: 0, done: 0, total: 0, running: false };
  let work = null;        // something else that counts: { text, done, total }
  let word = '';          // what was last finished, until it leaves
  let problem = '';       // stays until closed
  let timer = null;

  const images = (n) => `${n.toLocaleString()} image${n === 1 ? '' : 's'}`;
  const sum = (key) => [...jobs.values()].reduce((total, job) => total + job[key], 0);

  function now() {
    const looking = window.Similar?.status() || window.Look?.status();
    if (looking) return { text: looking };
    if (jobs.size) return { text: 'Adding images', done: sum('done'), total: sum('total') };
    if (tags.running) return { text: 'Adding attributes', done: tags.before + tags.done, total: tags.before + tags.total };
    if (work) return work;
    if (problem) return { text: problem, close: true };
    return word ? { text: word } : null;
  }
  function render() {
    const shown = now();
    card.toggleAttribute('data-open', Boolean(shown));
    if (!shown) return; // it keeps its words while it fades
    const counted = Boolean(shown.total);
    // Read aloud when the words change, not at every image.
    if (textEl.textContent !== shown.text) textEl.textContent = shown.text;
    countEl.textContent = counted ? `${shown.done.toLocaleString()} of ${shown.total.toLocaleString()}` : '';
    bar.hidden = !counted;
    if (counted) Object.assign(bar, { max: shown.total, value: shown.done });
    closeButton.hidden = !shown.close;
  }
  function finish(text) {
    clearTimeout(timer);
    word = text;
    timer = setTimeout(() => {
      word = '';
      if (!jobs.size) { added = new Set(); repeats = 0; }
      if (!tags.running) tags = { before: 0, done: 0, total: 0, running: false };
      render();
    }, LINGER);
    render();
  }

  // --- adding ---

  const there = (n) => (n === 1 ? 'This image is already in your library' : 'These images are already in your library');
  // What came in, and what did not because it is there already.
  function outcome() {
    if (!repeats) return added.size ? `${images(added.size)} added` : '';
    if (added.size) return `${images(added.size)} added. ${repeats.toLocaleString()} ${repeats === 1 ? 'was' : 'were'} already in your library.`;
    return there(repeats);
  }
  function adding({ id, done, total, finished, already = 0 }) {
    if (!finished) { jobs.set(id, { done, total }); render(); return; }
    if (!jobs.delete(id)) return;
    repeats += already;
    if (jobs.size) render();
    else finish(outcome());
  }
  function arrived(imageId) { if (jobs.size) added.add(imageId); }
  // What could not be added, by name.
  function failed(errors) {
    if (errors.length) fail(errors.length === 1 ? `Could not add ${errors[0].name}: ${errors[0].error}` : `Could not add ${errors.slice(0, 3).map((entry) => entry.name).join(', ')}${errors.length > 3 ? ` and ${(errors.length - 3).toLocaleString()} more` : ''}`);
  }
  // Shown from the moment they are chosen: sending them takes a while too.
  async function upload(files) {
    adding({ id: 'upload', done: 0, total: files.length });
    try {
      const { errors = [], already } = await Api.uploadFiles(files);
      adding({ id: 'upload', finished: true, already });
      failed(errors);
    } catch (error) { adding({ id: 'upload', finished: true }); fail(error.message); }
  }
  // What to say about a folder that was just added, perhaps for the second time.
  function folder({ source, already, looked }) {
    const empty = looked && !source.discovered;
    if (already) return `${source.name} is already being watched. ${empty ? 'No images in it right now.' : 'New images show up by themselves.'}`;
    return empty ? `Watching ${source.name}. No images in it yet.` : `Watching ${source.name}`;
  }
  function foldersAdded(results) {
    if (results.length === 1) return folderAdded(results[0]);
    problem = '';
    if (results.length && !added.size && !repeats) finish(`Watching ${results.length} folders`);
  }
  function filesAdded({ added: fresh, already }) {
    problem = '';
    if (!fresh && already) finish(there(already));
  }
  function folderAdded(result) {
    problem = '';
    // With new images in it, their count says enough.
    if (result.already || !(added.size || repeats)) finish(folder(result));
  }

  // --- attributes ---

  // One count over every batch while the card is up.
  function tagging(total) {
    tags = { before: tags.before + tags.done, done: 0, total, running: true };
    problem = '';
    render();
  }
  function tagged(done, total) { Object.assign(tags, { done, total, running: true }); render(); }
  function rested() {
    if (!tags.running) return;
    tags.running = false;
    const all = tags.before + tags.done;
    finish(all ? `Attributes added to ${images(all)}` : '');
  }

  // For a plug-in, which says when it is over.
  function working(job) { if (work || job) { work = job; render(); } }

  function fail(text) { problem = text; render(); }
  closeButton.addEventListener('click', () => { problem = ''; render(); });

  // Once a month is often enough to hear that the limit is reached.
  function limit(waiting) {
    const month = new Date().toISOString().slice(0, 7);
    if (localStorage.getItem('limit-told') === month) return;
    localStorage.setItem('limit-told', month);
    fail(`${waiting ? images(waiting) : 'Some images'} will get attributes next month. This month’s limit is reached.`);
  }

  window.Activity = { render, adding, arrived, upload, folder, folderAdded, foldersAdded, filesAdded, failed, tagging, tagged, rested, working, fail, limit };
})();
