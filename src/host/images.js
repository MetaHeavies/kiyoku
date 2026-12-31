import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// The process boundary bounds native decoder lifetime. A future ImageIO host
// implements the same derive() contract without touching the library engine.
export function createImageAdapter({ timeoutMs = 30000, concurrency = 2, maxPixels = 100_000_000 } = {}) {
  let active = 0;
  const waiting = [];
  // `analyze` fingerprints an existing thumbnail without decoding the original
  // or writing anything — the cheap path for backfilling hashes.
  function analyze(file) { return run({ analyze: file, maxPixels }); }

  async function derive(input, output) {
    return run({ input, output, maxPixels });
  }

  // A smaller JPEG of any image, without its camera details.
  const copy = (input, output) => run({ copy: input, output, maxPixels });

  // The whole picture as a JPEG, for what cannot be shown as it is.
  const view = (input, output) => run({ view: input, output, maxPixels });

  async function run(payload) {
    if (active >= concurrency) await new Promise((resolve) => waiting.push(resolve));
    else active++;
    try {
      return await new Promise((resolve, reject) => {
        const child = fork(fileURLToPath(new URL('./image-worker.js', import.meta.url)), [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
        let settled = false;
        const finish = (error, value) => {
          if (settled) return;
          settled = true; clearTimeout(timer); child.kill('SIGKILL');
          if (error) reject(error); else resolve(value);
        };
        const timer = setTimeout(() => finish(new Error('Image decode timed out.')), timeoutMs);
        // In watch mode Node reports each import over this channel too. Only a
        // message carrying a result or an error is the worker's answer.
        child.on('message', (message) => {
          if (message?.error) finish(new Error(message.error));
          else if (message?.result) finish(null, message.result);
        });
        child.on('error', (error) => finish(error));
        child.on('exit', () => { if (!settled) finish(new Error('Image decoder exited without a result.')); });
        child.send(payload);
      });
    } finally { const next = waiting.shift(); if (next) next(); else active--; }
  }
  return { derive, analyze, copy, view, version: 'sharp-library-v1' };
}
