import { execFile } from 'node:child_process';
import path from 'node:path';
import { homedir } from 'node:os';

// The Mac's own search index (Spotlight). It knows where files are without a
// folder being opened, so asking it raises no question from macOS. It learns
// of a new file late, so it says where things are, never that they are gone.
const KINDS = ['public.jpeg', 'public.png', 'public.heic', 'public.heif', 'com.compuserve.gif', 'org.webmproject.webp'];
const either = (key, values) => values.map((value) => `${key} == ${typeof value === 'number' ? value : `"${value}"`}`).join(' || ');

export function createIndexSearch({ platform = process.platform, execute = execFile } = {}) {
  if (platform !== 'darwin') return null;
  // `places` keeps the question to some folders, `more` asks for another field.
  const ask = (query, places = [], more = []) => new Promise((resolve, reject) => {
    execute('/usr/bin/mdfind', ['-0', ...more, ...places.flatMap((place) => ['-onlyin', place]), query], { timeout: 30000, maxBuffer: 2 ** 29 }, (error, out) => (error ? reject(error) : resolve(out.split('\0').filter(Boolean))));
  });
  // One long question is slower than a few short ones beside each other.
  const each = async (questions, places) => (await Promise.all(questions.map((query) => ask(query, places)))).flat();
  const sizeOf = (line) => { const [, file, size] = line.match(/^(.*) {3}kMDItemFSSize = (\d+|\(null\))$/s) ?? [null, line]; return { file, size: Number(size) || null }; };
  return {
    // Time Machine's drives: the index has no images there and takes half a minute to say so.
    backups: () => new Promise((resolve) => {
      execute('/usr/bin/tmutil', ['destinationinfo'], { timeout: 5000 }, (error, out) => resolve(error ? [] : [...out.matchAll(/^Mount Point\s*: (.+)$/gm)].map(([, place]) => place)));
    }),
    images: async (places) => (await ask(either('kMDItemContentType', KINDS), places, ['-attr', 'kMDItemFSSize'])).map(sizeOf),
    // The first name goes alone: package.json has 50,000 answers on one Mac.
    named: (names, places) => each([either('kMDItemFSName', names.slice(0, 1)), either('kMDItemFSName', names.slice(1))], places),
    sized: (sizes) => each(Array.from({ length: Math.ceil(sizes.length / 200) }, (_, i) => either('kMDItemFSSize', sizes.slice(i * 200, (i + 1) * 200)))),
  };
}

// Where macOS saves screenshots, when that is not the Desktop.
export function createScreenshotFolder({ platform = process.platform, execute = execFile, home = homedir() } = {}) {
  if (platform !== 'darwin') return null;
  return () => new Promise((resolve) => {
    execute('/usr/bin/defaults', ['read', 'com.apple.screencapture', 'location'], { timeout: 5000 }, (error, out) => resolve(error || !out.trim() ? null : path.resolve(home, out.trim().replace(/^~\/?/, `${home}/`))));
  });
}
