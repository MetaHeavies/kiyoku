// Opens one folder and leaves. macOS may ask someone about it first, and this
// small process waits for the answer so the app does not have to.
import { opendirSync } from 'node:fs';

try {
  const folder = opendirSync(process.argv[2]);
  folder.readSync();
  folder.closeSync();
} catch (error) {
  process.exitCode = ['EPERM', 'EACCES'].includes(error.code) ? 2 : 3;
}
