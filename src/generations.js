import { mkdirSync, readFileSync, writeFileSync, renameSync, openSync, closeSync, fsyncSync, existsSync, readdirSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

// Immutable documents + one atomic manifest switch. Unchanged documents are
// shared between generations. The previous manifest remains recoverable.
export class Generations {
  constructor(dir, defaults, { fault = () => {} } = {}) {
    this.dir = dir;
    this.defaults = defaults;
    this.fault = fault;
    this.docs = path.join(dir, 'generations');
    mkdirSync(this.docs, { recursive: true });
    this.file = path.join(dir, 'manifest.json');
    this.previous = path.join(dir, 'manifest.previous.json');
    this.manifest = existsSync(this.file) ? JSON.parse(readFileSync(this.file, 'utf8')) : null;
  }
  load() {
    const state = {};
    for (const [key, fallback] of Object.entries(this.defaults)) {
      const file = this.manifest?.files[key];
      state[key] = file ? JSON.parse(readFileSync(path.join(this.docs, file), 'utf8')) : structuredClone(fallback);
    }
    return state;
  }
  writeDurable(file, text) {
    writeFileSync(file, text);
    const fd = openSync(file, 'r');
    try { fsyncSync(fd); } finally { closeSync(fd); }
  }
  syncDirectory(dir) {
    const fd = openSync(dir, 'r');
    try { fsyncSync(fd); } finally { closeSync(fd); }
  }
  commit(state, keys) {
    const generation = randomUUID();
    const next = { schemaVersion: 2, generation, createdAt: new Date().toISOString(), files: { ...this.manifest?.files } };
    let published = false;
    try {
      for (const key of keys) {
        const filename = `${generation}-${key}.json`;
        this.writeDurable(path.join(this.docs, filename), JSON.stringify(state[key]));
        next.files[key] = filename;
        this.fault(`document:${key}`);
      }
      this.syncDirectory(this.docs);
      if (this.manifest) {
        this.writeDurable(`${this.previous}.tmp`, JSON.stringify(this.manifest));
        renameSync(`${this.previous}.tmp`, this.previous);
      }
      this.writeDurable(`${this.file}.tmp`, JSON.stringify(next));
      this.fault('before-publish');
      renameSync(`${this.file}.tmp`, this.file);
      published = true;
      this.manifest = next;
      this.syncDirectory(this.dir);
      this.fault('after-publish');
    } catch (error) {
      error.committed = published;
      throw error;
    }
    this.collect();
    return next;
  }
  collect() {
    // Collection is optional housekeeping, never part of commit success.
    try {
      const prior = existsSync(this.previous) ? JSON.parse(readFileSync(this.previous, 'utf8')) : null;
      const keep = new Set([...Object.values(this.manifest?.files ?? {}), ...Object.values(prior?.files ?? {})]);
      for (const file of readdirSync(this.docs)) if (!keep.has(file)) unlinkSync(path.join(this.docs, file));
    } catch { /* retry on the next successful commit */ }
  }
}
