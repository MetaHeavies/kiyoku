import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';

// Plain browser scripts, run in the order the page loads them.
const window = {};
const context = vm.createContext({ window });
for (const file of ['words', 'match']) vm.runInContext(await readFile(new URL(`../public/js/${file}.js`, import.meta.url), 'utf8'), context);
const { Match } = window;

const image = (tags = [], { colours = [], described = '', written = '', other = '' } = {}) => ({
  own: tags, colours, described: Match.wordsIn(described), written: Match.wordsIn(written), other: Match.wordsIn(other),
});
const KNOWN = new Set(['logo', 'man', 'car', 'laptop', 'blue', 'grey', 'black', 'living', 'room']);
const finds = (query, img) => { const terms = Match.terms(query, KNOWN); return Match.score(img, terms).matched === terms.length; };
const score = (query, img) => Match.score(img, Match.terms(query, KNOWN)).score;

test('a word is found wherever it is, tags first', () => {
  const places = [image(['logo']), image([], { described: 'A logo on a wall' }), image([], { written: 'Logo' }), image([], { other: 'logo.png' })];
  for (const place of places) assert.ok(finds('logo', place));
  const scores = places.map((place) => score('logo', place));
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a));
  assert.equal(new Set(scores).size, 4);
});
test('every word has to be there', () => {
  const blueLogo = image(['logo'], { colours: ['blue'] });
  assert.ok(finds('blue logo', blueLogo));
  assert.ok(finds('Blue LOGO', blueLogo));
  assert.ok(!finds('blue logo car', blueLogo));
  assert.ok(!finds('blue logo', image(['logo'])));
});
test('a word that is a tag is matched whole, with its plural', () => {
  assert.ok(!finds('man', image(['manual'])));
  assert.ok(!finds('car', image([], { described: 'Three cards' })));
  assert.ok(finds('car', image([], { described: 'Two cars' })));
  assert.ok(finds('man', image([], { described: 'Two men' })));
  assert.ok(finds('logos', image(['logo'])));
});
test('any other word matches from its start, so results come while typing', () => {
  assert.ok(finds('lapt', image(['laptop'])));
  assert.ok(!finds('ptop', image(['laptop'])));
});
test('general words still find specific ones', () => {
  assert.ok(finds('computer', image(['macbook pro'])));
  assert.ok(finds('people', image(['woman'])));
  assert.ok(finds('person', image([], { described: 'A woman reading' })));
  assert.ok(!finds('laptop', image(['monitor'])));
});
test('small words do not count unless they are all there is', () => {
  assert.ok(finds('laptop on a car', image(['laptop', 'car'])));
  assert.equal(Match.terms('the', KNOWN).length, 1);
});
test('punctuation splits words the same way on both sides', () => {
  assert.ok(finds('image-7.png', image([], { other: 'image-7.png' })));
  assert.equal(Match.terms(' ?! ', KNOWN).length, 0);
});
test('accents do not get in the way, however the name was stored', () => {
  for (const name of ['caf\u00e9.png', 'cafe\u0301.png']) for (const typed of ['caf\u00e9', 'cafe\u0301', 'cafe']) assert.ok(finds(typed, image([], { other: name })), `${typed} in ${name}`);
});
test('gray and grey are one colour', () => {
  assert.ok(finds('gray', image([], { colours: ['grey'] })));
});
test('a tag of two words is found by both', () => {
  assert.ok(finds('living room', image(['living room'])));
});
