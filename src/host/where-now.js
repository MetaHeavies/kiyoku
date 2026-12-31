import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('./where-now.jxa', import.meta.url));
const AT_ONCE = 500;
export function createWhereNow({ platform = process.platform, execute = execFile } = {}) {
  if (platform !== 'darwin') return null;
  const ask = (refs) => new Promise((resolve, reject) => {
    execute('/usr/bin/osascript', ['-l', 'JavaScript', SCRIPT, JSON.stringify(refs.map(({ dev, ino }) => `/.vol/${dev}/${ino}`))], { timeout: 20000, maxBuffer: 2 ** 24 }, (error, out) => { try { if (error) throw error; resolve(JSON.parse(out)); } catch (cause) { reject(cause); } });
  });
  return async (refs) => { const places = []; for (let i = 0; i < refs.length; i += AT_ONCE) places.push(...await ask(refs.slice(i, i + AT_ONCE))); return places; };
}
