import path from 'node:path';
import { IMAGE_EXTENSIONS, inside } from './assets.js';
import { passedOver, PROJECT_FILES } from './rules.js';

const FEWEST = 20; // a folder with less is not worth a line
const MOST = 8;    // of the folders that are off to begin with, for each place
const WORTH = 10;  // percent; less in common is not worth a word
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/;

// The same name and size is the same image here; without a size it is only itself.
const keyOf = (file, size) => (size ? `${path.basename(file)}/${size}` : file);
// Rounded down, so 100% is only ever all of it.
const percent = (part, whole) => (whole ? Math.floor((part / whole) * 100) : 0);

// What a folder on a drive holds: the months it covers, or its largest folders.
function contents(parts) {
  const names = [...parts].filter(([name]) => name).sort((a, b) => b[1] - a[1]).map(([name]) => name), months = names.filter((name) => MONTH.test(name)).sort();
  if (!months.length || months.length < names.length) return names.slice(0, 4).join(', ');
  const [from, to] = [months[0], months.at(-1)].map((month) => { const [, year, number] = month.match(MONTH); return { year, name: new Intl.DateTimeFormat('en', { month: 'long' }).format(new Date(2000, number - 1)) }; });
  if (months[0] === months.at(-1)) return `${to.name} ${to.year}`;
  return `${from.name}${from.year === to.year ? '' : ` ${from.year}`} to ${to.name} ${to.year}`;
}

// From the paths of all images to a short list of folders. The usual ones are
// on; the others can be work or old archives, so the person decides. `have` is
// what the library holds already, and `total` counts every new image once.
export function groupFolders({ images, projects, home, drives, usual, covered, have = new Set() }) {
  const project = new Set(projects), memo = new Map(), documents = path.join(home, 'Documents');
  // One saved web page does not make all of Downloads a website.
  const whole = new Set([documents, ...usual.map((folder) => folder.path)]);
  const top = (file) => (inside(home, file) ? home : drives.find((drive) => inside(drive, file)));
  const out = (folder, root) => {
    if (folder === root || whole.has(folder)) return false;
    if (!memo.has(folder)) memo.set(folder, project.has(folder) || passedOver(folder) || out(path.dirname(folder), root));
    return memo.get(folder);
  };
  const seen = new Map(usual.map((folder) => [folder.path, { all: 0, fresh: 0, files: new Set() }])), others = new Map();
  for (const { file, size } of images) {
    const root = top(file);
    if (!root || !IMAGE_EXTENSIONS.has(path.extname(file).toLowerCase()) || out(path.dirname(file), root)) continue;
    const known = covered.some((place) => inside(place, file));
    const place = usual.filter((folder) => inside(folder.path, file)).sort((a, b) => a.path.length - b.path.length)[0];
    if (place) { const count = seen.get(place.path); count.all++; if (!known) { count.fresh++; count.files.add(keyOf(file, size)); } continue; }
    if (known) continue;
    const base = inside(documents, file) ? documents : root, [first, ...rest] = path.relative(base, file).split(path.sep);
    const folder = rest.length ? path.join(base, first) : base;
    const entry = others.get(folder) ?? { count: 0, files: new Set(), parts: new Map() }; others.set(folder, entry);
    const within = path.relative(folder, file).split(path.sep), part = within.length > 1 ? within[0] : '';
    entry.count++; entry.files.add(keyOf(file, size)); entry.parts.set(part, (entry.parts.get(part) ?? 0) + 1);
  }
  // Many loose images on a drive or in Documents: then all of it is meant.
  for (const base of [documents, ...drives]) if ((others.get(base)?.count ?? 0) >= FEWEST) {
    const all = others.get(base);
    for (const [folder, entry] of others) if (folder !== base && inside(base, folder)) {
      all.count += entry.count; all.parts.set(path.relative(base, folder), entry.count); for (const file of entry.files) all.files.add(file);
      others.delete(folder);
    }
  }
  const driveOf = (folder) => drives.find((entry) => inside(entry, folder)) ?? null;
  const nameOf = (folder) => (folder === driveOf(folder) ? 'Whole drive' : folder !== documents && inside(documents, folder) ? `Documents / ${path.basename(folder)}` : path.basename(folder));
  const monthly = ({ parts }) => [...parts.keys()].some((name) => MONTH.test(name)) && [...parts.keys()].every((name) => !name || MONTH.test(name));
  const shown = [null, ...drives].flatMap((drive) => [...others]
    .filter(([folder, { count }]) => count >= FEWEST && folder !== home && driveOf(folder) === drive)
    .sort(([, a], [, b]) => b.count - a.count).slice(0, MOST)
    .sort(([, a], [, b]) => monthly(b) - monthly(a))); // the one that is kept up to date
  // Only the smaller of two says it: "all of this is also in that one".
  function copies([folder, { files }], at) {
    let best = null;
    for (const [i, [other, entry]] of shown.entries()) {
      if (other === folder || entry.files.size < files.size || (entry.files.size === files.size && i > at)) continue;
      let same = 0; for (const file of files) if (entry.files.has(file)) same++;
      // Equally many in two: the largest says the most.
      if (same && (!best || same > best.same || (same === best.same && entry.files.size > best.size))) best = { same, other, size: entry.files.size };
    }
    const share = best ? percent(best.same, files.size) : 0;
    return share >= WORTH ? `${share}% also in ${whereIs(best.other)}` : '';
  }
  const label = (folder) => (driveOf(folder) ? path.basename(driveOf(folder)) : null);
  // With its drive, as the list can have two folders of one name.
  const whereIs = (folder) => [label(folder), folder === driveOf(folder) ? null : nameOf(folder)].filter(Boolean).join(' / ');
  const owned = (files) => { let count = 0; for (const file of files) if (have.has(file)) count++; return percent(count, files.size); };
  const already = (share) => (share >= WORTH ? `${share}% already in Kiyoku` : '');
  const fresh = new Set(); let places = 0;
  for (const { files } of [...seen.values(), ...shown.map(([, entry]) => entry)]) {
    let some = false; for (const file of files) if (!have.has(file)) { fresh.add(file); some = true; }
    if (some) places++;
  }
  const folders = [
    // No answer for a folder can also mean macOS keeps it from the index.
    ...usual.filter(({ path: place }) => !covered.some((entry) => inside(entry, place)) && (seen.get(place).fresh || !seen.get(place).all)).map((folder) => {
      const { fresh: count, files } = seen.get(folder.path), share = owned(files);
      return { ...folder, drive: label(folder.path), note: already(share), count: count || null, have: share === 100, on: share < 100 };
    }),
    ...shown.map((row, i) => {
      const [folder, { files, parts, count }] = row, share = owned(files);
      const note = [already(share), share < 100 && copies(row, i)].filter(Boolean).join(' · ') || (driveOf(folder) ? contents(parts) : '');
      return { path: folder, name: nameOf(folder), drive: label(folder), note, count, have: share === 100, on: false };
    }),
  ];
  return { folders, total: { images: fresh.size, folders: places } };
}

export function createFinder({ store, sources, host, broadcast = () => {}, patience = 8000 }) {
  const { fs } = sources, home = host.paths.home ?? fs.homeDirectory;
  async function usualFolders() {
    const shots = await host.screenshotFolder?.(), places = ['Desktop', 'Downloads', 'Pictures'].map((name) => path.join(home, name));
    if (shots && !places.some((place) => inside(place, shots))) places.push(shots);
    const found = await Promise.all(places.map(async (place) => { try { const real = await fs.realpath(place); return (await fs.stat(real)).isDirectory() ? { path: real, name: path.basename(place) } : null; } catch { return null; } }));
    return found.filter(Boolean);
  }
  // The places to look, one after the other, so the person sees how far it is.
  // The user Library is left out: it holds what apps keep, never a folder of images.
  async function places(usual, drives) {
    const names = (await fs.readdir(home, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory() && entry.name !== 'Library' && !entry.name.startsWith('.')).map((entry) => entry.name);
    const first = usual.filter((folder) => path.dirname(folder.path) === home), own = new Set([...first.map((folder) => path.basename(folder.path)), 'Documents']);
    const rest = names.filter((name) => !own.has(name)).map((name) => path.join(home, name));
    return [
      ...first.map((folder) => ({ name: folder.name, in: [folder.path] })),
      ...(names.includes('Documents') ? [{ name: 'Documents', in: [path.join(home, 'Documents')] }] : []),
      ...(rest.length ? [{ name: 'Other folders', in: rest }] : []),
      ...drives.map((drive) => ({ name: path.basename(drive), in: [drive], drive: true })),
    ];
  }
  // A drive that is slow to answer does not hold up the rest.
  function answer(step) {
    const asked = Promise.all([host.index.images(step.in), host.index.named(PROJECT_FILES, step.in)]).catch(() => null);
    if (!step.drive) return asked;
    let timer; const late = new Promise((resolve) => { timer = setTimeout(resolve, patience, null); });
    return Promise.race([asked, late]).finally(() => clearTimeout(timer));
  }
  async function find() {
    const usual = await usualFolders();
    const covered = [store.root, ...store.cache.sources.filter((source) => source.status !== 'removed' && !source.only).map((source) => source.path)];
    const backups = await host.index?.backups?.() ?? [];
    const drives = (await fs.drives?.() ?? []).filter((drive) => !drive.network && path.dirname(drive.path) === fs.volumes && !backups.includes(drive.path)).map((drive) => drive.path);
    const steps = host.index ? await places(usual, drives) : [], images = [], projects = [], skipped = [];
    const have = new Set([
      ...store.images.map((image) => keyOf(image.sourcePath ?? image.originalName, image.sizeBytes)),
      ...Object.entries(store.cache.copies ?? {}).map(([file, copy]) => keyOf(file, copy.signature.split(':')[2])),
    ]);
    const grouped = () => groupFolders({ images, projects, home, drives, usual, covered, have });
    let answered = 0;
    for (const [done, step] of steps.entries()) {
      // Counted the way the list will be.
      const { total } = grouped();
      broadcast('folders:looking', { done, total: steps.length, found: total.images, folders: total.folders });
      const asked = await answer(step);
      if (!asked) { skipped.push(step.name); continue; }
      answered++; for (const image of asked[0]) images.push(image); for (const file of asked[1]) projects.push(path.dirname(file));
    }
    return { counted: answered > 0, skipped, ...grouped() };
  }
  let running = null; // two windows get one answer
  return { find: () => (running ??= find().finally(() => { running = null; })) };
}
