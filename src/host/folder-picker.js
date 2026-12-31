import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

// A native chooser is a host capability, not an upload. The selected source
// still passes through the same library validation and in-place indexing.
// Answers one folder, or a list with `many`, which is `folders` or `images`.
export function createFolderPicker({ platform = process.platform, execute = promisify(execFile) } = {}) {
  if (platform !== 'darwin') return null;
  let active = false;
  return async function chooseFolder({ signal, many = null } = {}) {
    if (active) { const error = new Error('A window for choosing is already open. Choose something there, or cancel.'); error.status = 409; throw error; }
    active = true;
    try {
      const { stdout } = await execute('/usr/bin/osascript', ['-l', 'JavaScript', fileURLToPath(new URL('./choose.jxa', import.meta.url)), many ?? 'folder'], { signal, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 });
      const result = JSON.parse(stdout), chosen = many ? result.paths : result.path;
      if (chosen !== null && ![chosen].flat().every((place) => typeof place === 'string' && place.startsWith('/'))) throw new Error('Invalid selection.');
      return chosen;
    } catch (cause) {
      if (signal?.aborted) return null;
      const error = new Error('The window for choosing could not open. Try again on the Mac running Kiyoku.', { cause });
      error.status = 503; throw error;
    } finally { active = false; }
  };
}
