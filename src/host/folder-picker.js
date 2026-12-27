import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

// A native chooser is a host capability, not an upload. The selected source
// still passes through the same library validation and in-place indexing.
export function createFolderPicker({ platform = process.platform, execute = promisify(execFile) } = {}) {
  if (platform !== 'darwin') return null;
  let active = false;
  return async function chooseFolder({ signal } = {}) {
    if (active) { const error = new Error('A folder selection window is already open. Select a folder or cancel to continue.'); error.status = 409; throw error; }
    active = true;
    try {
      const { stdout } = await execute('/usr/bin/osascript', ['-l', 'JavaScript', fileURLToPath(new URL('./choose-folder.jxa', import.meta.url))], { signal, encoding: 'utf8', maxBuffer: 64 * 1024 });
      const result = JSON.parse(stdout);
      if (result.path !== null && (typeof result.path !== 'string' || !result.path.startsWith('/'))) throw new Error('Invalid folder selection.');
      return result.path;
    } catch (cause) {
      if (signal?.aborted) return null;
      const error = new Error('Unable to open the folder selection window. Try again on the Mac running Kiyoku.', { cause });
      error.status = 503; throw error;
    } finally { active = false; }
  };
}
