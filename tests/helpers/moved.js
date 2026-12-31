import { randomUUID } from 'node:crypto';
import { copyFile, stat, mkdtemp, mkdir, realpath, rm, unlink } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import sharp from 'sharp';
import { Store } from '../../src/store.js';
import { AssetRepository } from '../../src/assets.js';
import { Sources } from '../../src/sources.js';
import { createMissing } from '../../src/missing.js';
import { createFollower } from '../../src/follow.js';
import { createImageAdapter } from '../../src/host/images.js';
import { createFilesystemAdapter } from '../../src/host/filesystem.js';

// A library with real files, made-up drives and a stand-in for macOS.
// A picture with enough detail to have a fingerprint; `seed` makes it its own.
export function picture(seed, width = 320, height = 240) {
  const bars = Array.from({ length: 12 }, (_, i) => `<rect x="${(i % 4) * 80}" y="${Math.floor(i / 4) * 80}" width="80" height="80" fill="hsl(${(seed * 67 + i * i * 41) % 360},70%,${20 + ((seed * 13 + i * 29) % 60)}%)"/>`).join('');
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 240" width="${width}" height="${height}">${bars}</svg>`)).png().toBuffer();
}

export async function lab(t, { access } = {}) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'kiyoku-missing-')));
  const volumes = path.join(root, 'Volumes'); await mkdir(volumes);
  const mac = { drives: [], opened: [], beforeRead: null, now: new Map(), index: new Map() };
  const real = createFilesystemAdapter();
  const filesystem = {
    ...real, volumes, drives: async () => mac.drives.map(({ name, network = true }) => ({ path: path.join(volumes, name), network })),
    open: (file, ...rest) => { mac.opened.push(file); return real.open(file, ...rest); },
    readdir: async (directory, ...rest) => { await mac.beforeRead?.(directory); return real.readdir(directory, ...rest); },
  };
  const said = [];
  const events = { broadcast: (type, data) => said.push([type, data]) };
  const store = new Store(root, 'library');
  const assets = new AssetRepository(store, { filesystem, access, images: createImageAdapter({ timeoutMs: 8000 }) }, events);
  await assets.ready();
  const sources = new Sources(store, assets, { ...events, intervalMs: 3600000, recheckMs: 3600000 });
  await sources.ready();
  const missing = createMissing({ store, assets, sources, ...events });
  // `mac.now` says where a file with some number is now, `mac.index` which files have a size.
  const host = { paths: { home: path.join(root, 'home') }, whereNow: async (refs) => refs.map(({ ino }) => mac.now.get(String(ino)) ?? null), index: { sized: async (sizes) => sizes.flatMap((size) => mac.index.get(size) ?? []) } };
  const follower = createFollower({ store, sources, missing, host, ...events, waits: [], everyMs: 3600000 });
  t.after(async () => { await follower.close(); await missing.close(); await sources.close(); await assets.tail; await rm(root, { recursive: true, force: true }); });
  const folder = async (...names) => { const place = path.join(root, ...names); await mkdir(place, { recursive: true }); return place; };
  const put = async (place, name, seed = 1) => { const file = path.join(place, name); await sharp(await picture(seed)).png().toFile(file); return file; };
  const watch = async (place) => { const source = await sources.add(place); await sources.scan(source.id); return source; };
  // Two looks: the second is what settles that a file has really gone.
  const settle = async (source) => { await sources.scan(source.id); await sources.scan(source.id); };
  const move = async (from, to) => { await copyFile(from, to); await unlink(from); };
  const plug = async (name, network = true) => { mac.drives.push({ name, network }); return folder('Volumes', name); };
  const unplug = (name) => { mac.drives = mac.drives.filter((drive) => drive.name !== name); };
  const at = (image) => path.relative(root, image.sourcePath);
  const image = (name) => store.images.find((entry) => entry.originalName === name);
  // A second entry for a copy, as libraries from before the one-image rule have.
  const again = async (file) => {
    const { dev, ino, size, mtimeMs } = await stat(file), { sourceId, hash } = store.cache.copies[file], first = store.images.find((entry) => entry.hash === hash);
    const entry = { ...structuredClone(first), id: randomUUID(), sourceId, sourcePath: file, originalName: path.basename(file), sourceSignature: `${dev}:${ino}:${size}:${mtimeMs}`, fileKey: `${dev}:${ino}`, addedAt: new Date(Date.parse(first.addedAt) + 1).toISOString() };
    delete store.cache.copies[file]; store.images.push(entry); store._save('images'); store._save('copies');
    return entry;
  };
  return { again, root, volumes, mac, said, store, assets, sources, missing, follower, folder, put, watch, settle, move, plug, unplug, at, image };
}
