// The page has named places, <!-- slot:name -->, that a plug-in can fill.
// Without one they are removed.
export function fillSlots(page, slots = {}) {
  const found = new Set();
  // A function, because "$1" means something in a replacement string.
  const filled = page.replace(/^[ \t]*<!-- slot:([\w-]+) -->[ \t]*\n/gm, (_, name) => { found.add(name); return slots[name] ?? ''; });
  const lost = Object.keys(slots).filter((name) => !found.has(name));
  if (lost.length) throw new Error(`The page has no slot called ${lost.join(', ')}.`);
  return filled;
}

// One file, one block per slot, each under its own <!-- slot:name --> line.
export function readSlots(text) {
  const [, ...parts] = text.split(/^<!-- slot:([\w-]+) -->\n/m);
  return Object.fromEntries(parts.flatMap((part, i) => (i % 2 ? [] : [[part, parts[i + 1]]])));
}
