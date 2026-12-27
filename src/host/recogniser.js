import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

// Free recognition on a Mac: the text in an image, and whether it is a
// screenshot or shows a person. Runs in a process of its own, at low priority,
// and nothing leaves the computer. Thresholds were measured on a real library.
const SCREENSHOT = 0.5;
const PERSON = 0.3;
const MAX_TEXT = 4000;
const SCRIPT = fileURLToPath(new URL('./recognise.jxa', import.meta.url));
const start = (list) => spawn('/usr/bin/nice', ['-n', '10', '/usr/bin/osascript', '-l', 'JavaScript', SCRIPT, list], { stdio: ['ignore', 'pipe', 'ignore'] });

export function toReading({ id, seen, text, error }) {
  if (error || !seen) return { id, error: error || 'No answer.' };
  const tags = [];
  if ((seen.screenshot ?? 0) >= SCREENSHOT) tags.push('screenshot');
  if (Math.max(seen.people ?? 0, seen.adult ?? 0, seen.child ?? 0) >= PERSON) tags.push('person');
  return { id, tags, text: (text ?? '').slice(0, MAX_TEXT) };
}

// `items` are { id, original, preview } paths. Resolves with a reading for
// each image answered for. When one image takes too long the process ends:
// that image is reported as failed, and the ones after it are left out, to be
// asked about again.
export function createRecogniser({ platform = process.platform, run = start, stuckMs = 60000 } = {}) {
  if (platform !== 'darwin') return null;
  return (items, { signal } = {}) => new Promise((resolve) => {
    if (signal?.aborted) return resolve([]);
    const readings = [];
    const child = run(JSON.stringify(items));
    let timer;
    const end = () => child.kill('SIGKILL');
    const wait = (ms = stuckMs) => { clearTimeout(timer); timer = setTimeout(end, ms); };
    wait(stuckMs * 3); // the first image also waits for macOS to load its models
    signal?.addEventListener('abort', end, { once: true });
    const lines = createInterface({ input: child.stdout });
    lines.on('line', (line) => {
      wait();
      try { readings.push(toReading(JSON.parse(line))); } catch { /* not one of ours */ }
    });
    let broken = false;
    child.on('error', () => { broken = true; });
    const finish = () => {
      clearTimeout(timer); signal?.removeEventListener('abort', end);
      const next = items[readings.length];
      if (next && !signal?.aborted) readings.push({ id: next.id, error: broken ? 'Recognition could not start.' : 'Recognition stopped at this image.' });
      resolve(readings);
    };
    // Every line is in once the reader closes, whichever way the process ended.
    lines.on('close', finish);
  });
}
