import path from 'node:path';
import { constants } from 'node:fs';
import { mkdir, open as openFile, readdir, rename, stat, unlink, utimes, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

// Copies of images that live on another computer, kept on this Mac once they
// have been opened, so they open at once the next time. A copy is named by what
// is in it, so it can never be out of date. The longest unused go first.
// Every question to a network drive is a wait, so this asks only to open the
// file, how big it is, and for all of it at once. A link is not followed.
async function readWhole(file) {
  const input = await openFile(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await input.stat(); if (!info.isFile()) throw new Error('Not a file.');
    const bytes = Buffer.allocUnsafe(info.size); let at = 0;
    while (at < bytes.length) { const { bytesRead } = await input.read(bytes, at, bytes.length - at, at); if (!bytesRead) throw new Error('The file ended early.'); at += bytesRead; }
    return bytes;
  } finally { input.close().catch(() => {}); }
}
export function createNear(folder, { limit = 1024 ** 3, atOnce = 2 } = {}) {
  const coming = new Map(); // hash -> { answer, wanted }
  const waiting = []; // the newest is what someone is looking at now
  let busy = 0, idle = [];

  function next() {
    while (busy < atOnce && waiting.length) { busy++; waiting.pop()().finally(() => { busy--; next(); }); }
    if (!busy) for (const resolve of idle.splice(0)) resolve();
  }
  async function kept(hash) {
    const file = path.join(folder, hash), now = new Date();
    return utimes(file, now, now).then(() => file, () => null);
  }
  async function trim() {
    const files = [];
    for (const name of await readdir(folder)) { const info = await stat(path.join(folder, name)).catch(() => null); if (info) files.push({ file: path.join(folder, name), size: info.size, used: info.mtimeMs }); }
    let total = files.reduce((sum, { size }) => sum + size, 0);
    for (const { file, size } of files.sort((a, b) => a.used - b.used)) { if (total <= limit) break; await unlink(file).catch(() => {}); total -= size; }
  }
  async function bring({ hash, size, locate }) {
    const from = await locate(); if (!from) return null;
    if (size > limit) return from;
    await mkdir(folder, { recursive: true });
    const part = path.join(folder, `.${randomUUID()}`), file = path.join(folder, hash);
    try {
      const bytes = await readWhole(from);
      // Changed since it was last looked at: shown as it is, not kept.
      if (bytes.length !== size) return from;
      await writeFile(part, bytes); await rename(part, file);
    } catch { await unlink(part).catch(() => {}); return null; }
    await trim().catch(() => {});
    return file;
  }
  // `wanted` says whether anyone is still waiting. One that nobody waits for
  // any more is not started.
  async function open({ hash, size, locate, wanted = () => true }) {
    const file = await kept(hash); if (file) return file;
    const already = coming.get(hash);
    if (already) { already.wanted.push(wanted); return already.answer; }
    const entry = { wanted: [wanted] };
    entry.answer = new Promise((resolve) => {
      waiting.push(async () => {
        try { resolve(entry.wanted.some((still) => still()) ? await bring({ hash, size, locate }) : null); }
        catch { resolve(null); } finally { coming.delete(hash); }
      });
    });
    coming.set(hash, entry); next();
    return entry.answer;
  }
  // Work that can wait, waits until nothing is being opened.
  const quiet = () => (busy ? new Promise((resolve) => idle.push(resolve)) : Promise.resolve());
  async function keep(hashes) {
    for (const name of await readdir(folder).catch(() => [])) if (!hashes.has(name) && !(busy && name.startsWith('.'))) await unlink(path.join(folder, name)).catch(() => {});
  }
  return { open, quiet, keep };
}
