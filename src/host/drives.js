import { execFile } from 'node:child_process';

// Which drives and shared folders are connected, from the system's own list.
// Reading the list never touches a drive, so one that has gone cannot hold
// the app up, as opening a folder on it can.
export function parseMounts(text) {
  return text.split('\n').flatMap((line) => {
    const [, place, options] = line.match(/^.*? on (\/.*) \(([^()]*)\)$/) ?? [];
    return place ? [{ path: place, network: !options.split(', ').includes('local') }] : [];
  });
}

// Null where the list cannot be had: then every place counts as connected.
export function createDriveList({ platform = process.platform, execute = execFile } = {}) {
  if (platform !== 'darwin') return async () => null;
  return () => new Promise((resolve) => {
    execute('/sbin/mount', { timeout: 5000 }, (error, out) => resolve(error ? null : parseMounts(out)));
  });
}
