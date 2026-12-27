import path from 'node:path';

// Settings belong to this local server. `extra` is a plug-in's own settings:
//
//   fields               the names it accepts
//   saved                the ones that are written to the settings file
//   snapshot()           what the page may see
//   prepare(body, next)  checks its fields and adds them to `next`, changing
//                        nothing yet; may return a function to run once saved
const FIELDS = ['inbox', 'readOnMac', 'agents', 'agentsLibrary'];

export function createSettings(host, config, extra = null) {
  const reading = () => ({ on: config.reading?.on ?? true });
  const snapshot = () => ({ reading: reading(), inbox: config.inbox ?? host.paths?.inbox ?? null, agents: config.agents === true, agentsLibrary: config.agentsLibrary === true, ...extra?.snapshot() });

  // Every field is checked before anything is written, so a bad value
  // leaves all settings as they were.
  function update(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('Invalid settings.');
    const allowed = [...FIELDS, ...(extra?.fields ?? [])];
    if (Object.keys(body).some((field) => !allowed.includes(field))) throw new Error('Unknown settings field.');
    const next = { reading: reading(), inbox: config.inbox, agents: config.agents === true, agentsLibrary: config.agentsLibrary === true };
    if (body.readOnMac !== undefined) {
      if (typeof body.readOnMac !== 'boolean') throw new Error('Invalid readOnMac value.');
      next.reading.on = body.readOnMac;
    }
    for (const field of ['agents', 'agentsLibrary']) {
      if (body[field] === undefined) continue;
      if (typeof body[field] !== 'boolean') throw new Error(`Invalid ${field} value.`);
      next[field] = body[field];
    }
    if (body.inbox !== undefined) {
      if (typeof body.inbox !== 'string' || !(path.isAbsolute(body.inbox) || body.inbox.startsWith('~/'))) throw new Error('Enter the full path to your Inbox folder.');
      next.inbox = body.inbox;
    }
    const commit = extra?.prepare(body, next);
    // Persist first; a failed write leaves the running settings unchanged.
    if ([...FIELDS, ...(extra?.saved ?? [])].some((field) => body[field] !== undefined)) host.saveSettings(next);
    commit?.();
    Object.assign(config, next);
    return snapshot();
  }

  return { snapshot, update };
}
