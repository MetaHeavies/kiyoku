import { watch } from 'node:fs';
import { open, readdir, realpath, stat, lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { createDriveList } from './drives.js';

// Source access is host-owned. A desktop host can bracket these operations
// with security-scoped access and implement watching with native events.
// Library-owned persistence remains the repository's responsibility.
export function createFilesystemAdapter() {
  return { open, readdir, realpath, stat, lstat, watch, homeDirectory: homedir(), volumes: '/Volumes', drives: createDriveList() };
}
