// Works through a list several at a time, since a drive on the network spends
// most of its time answering. `work` may add to the list as it goes.
export const CROWD = 12;
export function crowd(list, work, size = CROWD) {
  return new Promise((resolve, reject) => {
    let busy = 0, failed = false;
    const next = () => {
      if (failed) return;
      if (!list.length && !busy) { resolve(); return; }
      while (busy < size && list.length) {
        busy++;
        Promise.resolve(list.pop()).then(work).then(() => { busy--; next(); }, (error) => { failed = true; reject(error); });
      }
    };
    next();
  });
}
