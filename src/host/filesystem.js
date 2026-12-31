import { constants, watch } from 'node:fs';
import { open, readdir, realpath, stat, lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { createDriveList } from './drives.js';

// Every question to a network drive is a wait, so this asks only to open the
// file, how big it is, and for all of it at once. A link is not followed.
export async function readWhole(file) {
  const input = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await input.stat(); if (!info.isFile()) throw new Error('Not a file.');
    const bytes = Buffer.allocUnsafe(info.size); let at = 0;
    while (at < bytes.length) { const { bytesRead } = await input.read(bytes, at, bytes.length - at, at); if (!bytesRead) throw new Error('The file ended early.'); at += bytesRead; }
    return bytes;
  } finally { input.close().catch(() => {}); }
}

// Source access is host-owned. A desktop host can bracket these operations
// with security-scoped access and implement watching with native events.
// Library-owned persistence remains the repository's responsibility.
export function createFilesystemAdapter() {
  return { open, readdir, realpath, stat, lstat, watch, homeDirectory: homedir(), volumes: '/Volumes', drives: createDriveList() };
}
