// Near-duplicate detection.
//
// A perceptual hash of the thumbnail (src/host/image-worker.js) catches
// re-exports, crops, recompressions and resizes: images that look the same.
// It costs no model call. Matching is O(n^2) in comparisons, but each is a few
// machine operations, so a whole library takes milliseconds.

const POPCOUNT = Array.from({ length: 256 }, (_, i) => {
  let n = 0, v = i;
  while (v) { n += v & 1; v >>= 1; }
  return n;
});

// Hamming distance between two equal-length hex strings, byte at a time.
export function hamming(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return Infinity;
  let total = 0;
  for (let i = 0; i < a.length; i += 2) {
    const x = parseInt(a.slice(i, i + 2), 16);
    const y = parseInt(b.slice(i, i + 2), 16);
    if (Number.isNaN(x) || Number.isNaN(y)) return Infinity;
    total += POPCOUNT[x ^ y];
  }
  return total;
}

// Clustering uses COMPLETE linkage: every member must be within the threshold
// of every other member. Single linkage (connected components) looks natural
// here and is wrong — it chains A~B~C~...~Z into one group where A and Z are
// nothing alike. On a real library that produced a 36-image "duplicate" set
// whose widest internal distance was 23 bits against a threshold of 6.
function cluster(items, close) {
  const taken = new Set();
  const groups = [];
  for (let i = 0; i < items.length; i++) {
    if (taken.has(i)) continue;
    const members = [i];
    for (let j = i + 1; j < items.length; j++) {
      if (taken.has(j)) continue;
      if (members.every((k) => close(k, j))) members.push(j);
    }
    if (members.length > 1) { members.forEach((k) => taken.add(k)); groups.push(members); }
  }
  return groups;
}

// Mean absolute difference, 0 to 255, between two 8x8 colour grids stored
// as hex (see `c` in src/host/image-worker.js).
export function colourDistance(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length || !a.length) return Infinity;
  let total = 0;
  for (let i = 0; i < a.length; i += 2) total += Math.abs(parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16));
  return total / (a.length / 2);
}

// `items` are { id, hash: {a, d, sd, c}, ratio }. A hash match is only a
// candidate: the same shot also has the same colours (`maxColour`) and close
// to the same shape (`maxRatio`, the wider aspect ratio over the narrower).
// Either check is skipped for an item that lacks the data.
// `maxDistance` is in bits of the 56-bit dHash; 0 is identical, ~6 is a safe
// near-duplicate, beyond ~12 unrelated images start matching.
// Below this luma spread the fingerprint is noise, not signal.
export const MIN_SPREAD = 8;
export const MAX_COLOUR = 20;
export const MAX_RATIO = 1.5;

export function findDuplicates(items, { maxDistance = 6, minSpread = MIN_SPREAD, maxColour = MAX_COLOUR, maxRatio = MAX_RATIO } = {}) {
  const usable = items.filter((item) => item.hash?.d && (item.hash.sd === undefined || item.hash.sd >= minSpread));
  const score = (i, j) => hamming(usable[i].hash.d, usable[j].hash.d);
  const sameColours = (i, j) => !usable[i].hash.c || !usable[j].hash.c || colourDistance(usable[i].hash.c, usable[j].hash.c) <= maxColour;
  const sameShape = (i, j) => !usable[i].ratio || !usable[j].ratio || Math.max(usable[i].ratio, usable[j].ratio) / Math.min(usable[i].ratio, usable[j].ratio) <= maxRatio;
  const groups = cluster(usable, (i, j) => score(i, j) <= maxDistance && sameColours(i, j) && sameShape(i, j));
  return {
    mode: 'pixels',
    considered: usable.length,
    skipped: items.length - usable.length,
    clusters: groups.map((members) => {
      const scores = [];
      for (let x = 0; x < members.length; x++) for (let y = x + 1; y < members.length; y++) scores.push(score(members[x], members[y]));
      // Tightest and widest link. With complete linkage the widest is still
      // inside the threshold, which is the point: it is checkable.
      return { ids: members.map((k) => usable[k].id), score: Math.min(...scores), worst: Math.max(...scores) };
    }).sort((x, y) => x.score - y.score),
  };
}

// The page asks again after every change to the library, and comparing every
// pair takes a noticeable moment, so an answer is kept until the images differ.
export function rememberDuplicates() {
  let asked = null, answer = null;
  return (items, options = {}) => {
    const question = JSON.stringify([items, options]);
    if (question !== asked) { answer = findDuplicates(items, options); asked = question; }
    return answer;
  };
}
