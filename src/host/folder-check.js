import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./open-folder.js', import.meta.url));

// Whether macOS lets the app read a folder: 'ready', 'refused' or 'missing'.
// Answers only once the person has, if macOS asks them. Null where nothing asks.
export function createFolderCheck({ platform = process.platform, execute = execFile } = {}) {
  if (platform !== 'darwin') return null;
  return (directory, { signal } = {}) => new Promise((resolve, reject) => {
    execute(process.execPath, [SCRIPT, directory], { signal, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '' } }, (error) => {
      if (signal?.aborted) return reject(error ?? new Error('Stopped.'));
      resolve(!error ? 'ready' : error.code === 2 ? 'refused' : 'missing');
    });
  });
}

export const openPrivacySettings = () => new Promise((resolve, reject) => {
  execFile('/usr/bin/open', ['x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders'], (error) => (error ? reject(error) : resolve()));
});
