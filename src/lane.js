// The way to a drive on another computer. Two things at once are as fast as it
// gets, the newest is what someone is looking at now, and what nobody waits
// for any more is not started. Nothing that passes here is kept.
export function createLane({ atOnce = 2 } = {}) {
  const waiting = []; let busy = 0, idle = [];
  function next() {
    while (busy < atOnce && waiting.length) { busy++; waiting.pop()().finally(() => { busy--; next(); }); }
    if (!busy) for (const resolve of idle.splice(0)) resolve();
  }
  const run = (work, wanted = () => true) => new Promise((resolve, reject) => {
    waiting.push(async () => { if (!wanted()) { resolve(null); return; } try { resolve(await work()); } catch (error) { reject(error); } });
    next();
  });
  // Work that can wait, waits until nothing is being opened.
  const quiet = () => (busy ? new Promise((resolve) => idle.push(resolve)) : Promise.resolve());
  return { run, quiet };
}
