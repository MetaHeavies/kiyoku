import vm from 'node:vm';
import { readFileSync } from 'node:fs';

// Search outside the page, by the very rules the search box uses: the page's
// own scripts are read here, so the two can't drift apart. What each part of
// an image counts as follows public/js/search.js.
const window = {}, page = vm.createContext({ window });
for (const file of ['words', 'match']) vm.runInContext(readFileSync(new URL(`../public/js/${file}.js`, import.meta.url), 'utf8'), page);
const { Match } = window;

const COLOUR_WORDS = { light: 'white', dark: 'black' };
const COLOURS = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink', 'white', 'grey', 'black'];
export const dateOf = (image) => (image.metadata?.modifiedAt ?? image.addedAt ?? '').slice(0, 10);

function fieldsOf(store, image) {
  const { color } = image.localAnalysis ?? {}, folder = store.cache.sources.find((source) => source.id === image.sourceId)?.path;
  // Only the folders below the one that was added say something about an image.
  const own = folder && image.sourcePath?.startsWith(folder) ? image.sourcePath.slice(folder.length) : '';
  return {
    own: store.tagsOf(image.id), colours: (color?.families ?? (color?.family ? [color.family] : [])).map((family) => COLOUR_WORDS[family] ?? family),
    described: Match.wordsIn([store.descriptions[image.id]?.text ?? '', ...store.notesOf(image.id).map((note) => note.text)].join(' ')),
    written: Match.wordsIn(store.cache.readings[image.id]?.text),
    other: Match.wordsIn(`${image.originalName} ${own} ${image.metadata?.format ?? ''} ${dateOf(image)}`),
  };
}

// The images with every word, best first or, with none, the closest. Dates are
// days, both included. Without words, the newest come first.
export function search(store, { query = '', after, before }) {
  const inTime = store.images.filter((image) => (!after || dateOf(image) >= after) && (!before || dateOf(image) <= before));
  const phrase = query.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!Match.wordsIn(phrase).length) return { images: inTime.sort((a, b) => dateOf(b).localeCompare(dateOf(a))), closest: false };
  const known = new Set([...COLOURS, ...store.images.flatMap((image) => store.tagsOf(image.id)).flatMap(Match.wordsIn)]), wanted = Match.terms(phrase, known);
  // Someone said these are not what the words mean.
  const found = inTime.filter((image) => !store.cache.ruledOut[image.id]?.includes(phrase))
    .map((image) => ({ image, ...Match.score(fieldsOf(store, image), wanted) })).filter(({ matched }) => matched);
  const most = found.reduce((sofar, { matched }) => Math.max(sofar, matched), 0);
  return { images: found.filter(({ matched }) => matched === most).sort((a, b) => b.score - a.score).map(({ image }) => image), closest: most > 0 && most < wanted.length };
}
