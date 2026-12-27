import path from 'node:path';
import { homedir } from 'node:os';

// macOS asks the person before an app may read some folders, and until they
// answer, whoever opened the folder is stuck. So nothing here opens one: a
// check outside the app does, and everything that reads files asks this first.
// Places that may raise a question take turns, so questions do not pile up. An unanswered question never holds up the app.
const GUARDED = ['Desktop', 'Documents', 'Downloads'];
// Each service in here, such as Dropbox, is asked about on its own.
const CLOUD = ['Library/Mobile Documents', 'Library/CloudStorage'];
const holds = (folder, file) => file === folder || file.startsWith(folder + path.sep);

export function createAccess({ check = null, home = homedir() } = {}) {
  const ready = new Set();
  const asking = new Map(); // place -> { answer, stop }
  let line = Promise.resolve();
  let closed = false;

  // Permission covers a whole place, so one answer serves every folder in it.
  // Anywhere else, the folder that was added stands for what it holds.
  function placeOf(file, folder) {
    const guarded = GUARDED.map((name) => path.join(home, name)).find((place) => holds(place, file));
    if (guarded) return guarded;
    const cloud = CLOUD.map((name) => path.join(home, name)).find((place) => holds(place, file));
    if (cloud) return path.join(cloud, path.relative(cloud, file).split(path.sep)[0]);
    const [, volumes, drive] = file.split(path.sep);
    return volumes === 'Volumes' && drive ? path.join('/Volumes', drive) : folder;
  }

  // 'ready', 'refused', 'missing', or 'stopped' when forgotten or closed.
  function ask(file, folder = file) {
    const place = placeOf(file, folder);
    if (!check || ready.has(place)) return Promise.resolve('ready');
    if (closed) return Promise.resolve('stopped');
    if (asking.has(place)) return asking.get(place).answer;
    const controller = new AbortController();
    const { signal } = controller;
    const stopped = new Promise((resolve) => signal.addEventListener('abort', () => resolve('stopped'), { once: true }));
    const queued = placeOf(file, null) !== null;
    const turn = (queued ? line : Promise.resolve()).then(() => (signal.aborted ? 'stopped' : check(place, { signal }))).catch(() => 'stopped');
    if (queued) line = turn;
    const answer = Promise.race([turn, stopped]).then((result) => {
      if (asking.get(place)?.answer === answer) asking.delete(place);
      if (result === 'ready') ready.add(place);
      return result;
    });
    asking.set(place, { answer, stop: () => controller.abort() });
    return answer;
  }

  // For something that cannot wait long, such as a page opening an image.
  async function soon(file, folder, ms = 2000) {
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(resolve, ms, 'waiting'); });
    try { return await Promise.race([ask(file, folder), late]); } finally { clearTimeout(timer); }
  }

  // Forgets an answer, so the next read asks again.
  function forget(file, folder = file) {
    const place = placeOf(file, folder);
    ready.delete(place);
    asking.get(place)?.stop();
  }
  function close() { closed = true; for (const { stop } of asking.values()) stop(); }

  return { ask, soon, forget, close, placeOf };
}
