// Colours by share of pixels. Averaging every pixel into one colour turns a
// black poster with a white photo into grey and an orange bag on a white page
// into "light". Instead each sampled pixel is named on its own, and an image's
// colours are the names that cover enough of it: a large area, or a smaller
// patch of strong colour. Pixels are sampled with nearest-neighbour so edges
// are not blended into greys that are not in the picture.
export const SAMPLE = 64;
export const FAMILIES = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'light', 'grey', 'dark'];
// The word a person searches for each family.
export const COLOUR_WORDS = { red: 'red', orange: 'orange', yellow: 'yellow', green: 'green', teal: 'teal', blue: 'blue', purple: 'purple', pink: 'pink', light: 'white', grey: 'grey', dark: 'black' };
const AREA = 0.15;
const ACCENT = 0.05;
const VIVID = 0.35;

function name(r, g, b) {
  const hi = Math.max(r, g, b), lo = Math.min(r, g, b), delta = hi - lo, l = (hi + lo) / 2;
  if (delta < 0.12) return { family: l > 0.8 ? 'light' : l < 0.22 ? 'dark' : 'grey', vivid: false };
  if (l < 0.12) return { family: 'dark', vivid: false };
  if (l > 0.94) return { family: 'light', vivid: false };
  const h = (hi === r ? (g - b) / delta + (g < b ? 6 : 0) : hi === g ? (b - r) / delta + 2 : (r - g) / delta + 4) * 60;
  const family = h < 15 || h >= 345 ? 'red' : h < 45 ? (l < 0.35 ? 'dark' : 'orange') : h < 70 ? 'yellow' : h < 160 ? 'green' : h < 195 ? 'teal' : h < 255 ? 'blue' : h < 290 ? 'purple' : 'pink';
  return { family, vivid: delta >= VIVID };
}

// `data` is raw RGB, three bytes per pixel. Returns every family with its share,
// largest first, and the ones that count as this image's colours.
export function colourShares(data) {
  const counts = new Map(), vivid = new Map();
  const pixels = data.length / 3;
  for (let i = 0; i < data.length; i += 3) {
    const named = name(data[i] / 255, data[i + 1] / 255, data[i + 2] / 255);
    counts.set(named.family, (counts.get(named.family) ?? 0) + 1);
    if (named.vivid) vivid.set(named.family, (vivid.get(named.family) ?? 0) + 1);
  }
  const shares = [...counts].map(([family, count]) => ({ family, share: Math.round((count / pixels) * 1000) / 1000, vivid: Math.round(((vivid.get(family) ?? 0) / pixels) * 1000) / 1000 }))
    .sort((a, b) => b.share - a.share);
  const families = shares.filter((entry) => entry.share >= AREA || entry.vivid >= ACCENT).map((entry) => entry.family);
  return { family: shares[0]?.family ?? null, families, shares };
}
