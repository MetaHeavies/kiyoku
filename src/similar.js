// Which images are most like a collection, from what is already known about
// them: their attributes, description and colours. It costs nothing and sends
// nothing. A word that few images share says more than one that most have.

const EXAMPLES = 4;
const SUGGESTED = 24;

// Every image as a set of weighted terms of length one, so that comparing two
// is adding up what they share.
function weigh(ids, termsOf) {
  const terms = new Map(ids.map((id) => [id, termsOf(id)])), used = new Map();
  for (const own of terms.values()) for (const term of own.keys()) used.set(term, (used.get(term) ?? 0) + 1);
  for (const [id, own] of terms) {
    const weighed = [...own].map(([term, weight]) => [term, weight * Math.log((ids.length + 1) / used.get(term))]);
    const length = Math.hypot(...weighed.map(([, weight]) => weight)) || 1;
    terms.set(id, new Map(weighed.map(([term, weight]) => [term, weight / length])));
  }
  return terms;
}
function compare(ids, members, termsOf) {
  const terms = weigh(ids, termsOf), wanted = new Set(members), own = ids.filter((id) => wanted.has(id));
  const sum = new Map();
  for (const id of own) for (const [term, weight] of terms.get(id)) sum.set(term, (sum.get(term) ?? 0) + weight);
  const shared = (id) => { let total = 0; for (const [term, weight] of terms.get(id)) total += weight * (sum.get(term) ?? 0); return total; };
  // How much a member is like the others: all of it, less being like itself.
  const like = new Map(own.map((id) => {
    let self = 0; for (const weight of terms.get(id).values()) self += weight * weight;
    return [id, own.length > 1 ? (shared(id) - self) / (own.length - 1) : 0];
  }));
  return { own, wanted, like, score: (id) => shared(id) / own.length };
}

// The closest images, best first, and how close a member usually is.
export function closest({ ids, members, skip = [], termsOf, limit = 60 }) {
  const { own, wanted, like, score } = compare(ids, members, termsOf);
  if (!own.length) return { images: [], usual: 0 };
  const left = new Set(skip);
  const images = ids.filter((id) => !wanted.has(id) && !left.has(id)).map((id) => [id, score(id)])
    .filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1]).slice(0, limit);
  return { images, usual: [...like.values()].sort((a, b) => a - b)[Math.floor((own.length - 1) / 2)] };
}

// A few images to stand for the collection: spread over the typical ones, so
// they show its range without the odd one out.
export function examplesOf({ ids, members, termsOf }) {
  const { own, like } = compare(ids, members, termsOf);
  const order = [...own].sort((a, b) => like.get(b) - like.get(a));
  if (order.length <= EXAMPLES) return order;
  const typical = order.slice(0, Math.max(EXAMPLES, Math.ceil(order.length * 0.75)));
  return Array.from({ length: EXAMPLES }, (_, i) => typical[Math.round((i * (typical.length - 1)) / (EXAMPLES - 1))]);
}

// The same, for a collection in the library. Images that are marked for
// deletion or whose file is missing are not suggested.
export function similarIn(store, collectionId) {
  const collection = store.collections.find((entry) => entry.id === collectionId);
  if (!collection) throw Object.assign(new Error('Unknown collection.'), { status: 404 });
  const members = new Set(collection.imageIds);
  const images = store.images.filter((image) => members.has(image.id) || (image.availability === 'available' && !image.marked));
  const byId = new Map(images.map((image) => [image.id, image]));
  const termsOf = (id) => {
    const words = store.descriptions[id]?.text?.toLowerCase().match(/\p{L}{4,}/gu) ?? [];
    return new Map([...words.map((word) => [`word ${word}`, 1]), ...(byId.get(id).localAnalysis?.color?.families ?? []).map((family) => [`colour ${family}`, 1]), ...store.tagsOf(id).map((name) => [`tag ${name}`, 2])]);
  };
  const about = { ids: [...byId.keys()], members: collection.imageIds, termsOf };
  return { collection, closest: (options) => closest({ ...about, skip: collection.passed, ...options }), examples: (usable) => examplesOf({ ...about, members: about.members.filter(usable) }) };
}

// With only words to go by, what is at least half as close as the collection's
// own images usually are to each other. A person looks through them.
export function suggestions(store, collectionId) {
  const { images, usual } = similarIn(store, collectionId).closest({ limit: SUGGESTED });
  return images.filter(([, score]) => score >= usual / 2);
}
