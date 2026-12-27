// How well an image fits what is typed. Each word is looked for in the tags
// and colours, then the description, then the text in the image, then the file
// name and details, and scores by where it is found. Knows nothing of the page.
// Exposes window.Match.
(function () {
  'use strict';

  const SMALL = new Set(['a', 'an', 'and', 'at', 'by', 'for', 'from', 'in', 'is', 'of', 'on', 'or', 'the', 'to', 'with']);
  // Accents come off, so "cafe" finds "café" and a Mac's own way of storing
  // one in a file name makes no difference.
  const plain = (text) => String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase();
  const wordsIn = (text) => plain(text).split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

  // `known` holds the words used as tags or colours. Such a word is matched
  // whole, so "man" does not find a manual. Any other matches from its start,
  // so results come while it is still being typed.
  function terms(query, known) {
    const words = [...new Set(wordsIn(query))];
    const telling = words.filter((word) => !SMALL.has(word));
    return (telling.length ? telling : words).map((word) => {
      const { membersOf, forms, variants } = window.Words;
      const families = forms(word).filter((form) => membersOf(form).length);
      const spellings = new Set(variants(word));
      const whole = families.length > 0 || [...spellings].some((spelling) => known.has(spelling));
      return { word, spellings, families, members: new Set(families.flatMap(membersOf).flatMap(variants)), whole };
    });
  }

  function placeScore(image, tagged, term) {
    const fits = (word) => term.spellings.has(word) || (!term.whole && word.startsWith(term.word));
    if (tagged.some((word) => term.spellings.has(word))) return 3;
    if (tagged.some(fits) || term.families.some((family) => window.Words.matches(family, image.own))) return 2.5;
    if (image.described.some(fits)) return 2;
    if (image.described.some((word) => term.members.has(word))) return 1.5;
    if (image.written.some(fits)) return 1.25;
    return image.other.some(fits) ? 1 : 0;
  }
  const tagsOf = (image) => [...image.own.flatMap(wordsIn), ...image.colours];
  // An image is { own: tags, colours, described, written, other }, the last
  // three already split into words. `tagged`, from
  // tagsOf, saves working it out for every search.
  function score(image, wanted) {
    const tagged = image.tagged ?? tagsOf(image);
    let matched = 0, total = 0;
    for (const term of wanted) {
      const points = placeScore(image, tagged, term);
      if (points) { matched++; total += points; }
    }
    return { matched, score: total };
  }

  window.Match = { wordsIn, terms, score, tagsOf };
})();
