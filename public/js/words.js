// Word families: a general word also finds more specific ones, so "computer"
// finds a laptop. One way only: "laptop" does not find a monitor. Nothing is
// saved; the families only widen a search. To extend, add to the lists.
// Exposes window.Words.
(function () {
  'use strict';

  const COMPUTER = ['laptop', 'macbook', 'imac', 'desktop', 'monitor', 'pc'];
  const PHONE = ['iphone', 'smartphone', 'mobile'];
  const FAMILIES = {
    computer: COMPUTER,
    phone: PHONE,
    device: ['computer', ...COMPUTER, 'phone', ...PHONE, 'tablet', 'ipad'],
    person: ['people', 'man', 'woman', 'child', 'boy', 'girl'],
    picture: ['photo', 'illustration', 'painting', 'drawing'],
  };
  const SAME = { people: 'person' };
  const PLURALS = { men: 'man', women: 'woman', children: 'child' };

  const canonical = (word) => (Object.hasOwn(SAME, word) ? SAME[word] : word);
  const membersOf = (word) => (Object.hasOwn(FAMILIES, canonical(word)) ? FAMILIES[canonical(word)] : []);

  // The word as written, then what it could be the plural of: "boxes" may be
  // "boxe" or "box", and only the real one will match anything.
  function forms(word) {
    if (Object.hasOwn(PLURALS, word)) return [word, PLURALS[word]];
    if (word.length < 4 || !word.endsWith('s') || /(ss|us|is)$/.test(word)) return [word];
    const singular = [word.slice(0, -1)];
    if (word.endsWith('ies')) singular.push(`${word.slice(0, -3)}y`);
    else if (/(s|x|z|ch|sh)es$/.test(word)) singular.push(word.slice(0, -2));
    return [word, ...singular];
  }

  // Every spelling a word may have in a text: itself, its singulars and its
  // plurals. "gray" and "grey" are one word.
  const SPELLINGS = { gray: 'grey', grey: 'gray' };
  function variants(word) {
    const all = [...forms(word), ...(Object.hasOwn(SPELLINGS, word) ? [SPELLINGS[word]] : [])];
    const plurals = all.flatMap((form) => [`${form}s`, `${form}es`, ...(form.endsWith('y') ? [`${form.slice(0, -1)}ies`] : [])]);
    for (const [plural, singular] of Object.entries(PLURALS)) if (all.includes(singular)) plurals.push(plural);
    return [...new Set([...all, ...plurals])];
  }

  // An attribute matches when it is the word itself or, for a family, when
  // one of its words is a member: "macbook pro" is a computer.
  function matches(name, attributes) {
    const word = canonical(name);
    const members = membersOf(word);
    return attributes.some((attribute) => attribute === word || attribute === name
      || (members.length > 0 && attribute.split(' ').some((part) => forms(part).some((form) => members.includes(form)))));
  }

  window.Words = { matches, membersOf, canonical, forms, variants };
})();
