// Book identities stay explicit: publisher labels are not notes route numbers.
// Cross-checks live in scripts/book-practice.test.mjs and layout/README.md.
export const BOOK_PRACTICE = Object.freeze({
  book1: { labels: ['1'], sections: [1, 2, 3, 4] },
  book2: { labels: ['2'], sections: [5, 6, 7, 8, 9, 10, 11, 12] },
  book3: { labels: ['3A', '3B'], sections: [13, 14, 15, 16, 17, 18, 19] },
  book4: { labels: ['4'], sections: [20, 21, 22, 23, 24] },
  book5: { labels: ['5'], sections: [25, 26, 27] },
  book6: { labels: ['E1'], sections: [] },
  book7: { labels: ['E2'], sections: [] },
  book8: { labels: ['E3'], sections: [] },
  book9: { labels: ['E4'], sections: [] },
});
export const CATEGORIES = Object.freeze({
  mc: 'Multiple choice', sq: 'Short questions', lq: 'Long questions', rq: 'Reading questions',
});
export const SOURCE_NAMES = Object.freeze({ dse: 'DSE past paper', qb: 'Publisher practice' });

// Keep the full record untouched. Never invent a stem or image from index flags.
export function practiceRecords({ index, full, mc, lq, deployed }) {
  const published = new Set(deployed.deployed.banks);
  const fullById = new Map(full.items.map(item => [item.id, item]));
  return [
    ...index.items.map(item => ({
      source: 'qb', key: `qb:${item.id}`, item: fullById.get(item.id) ?? item,
      full: fullById.has(item.id), published: published.has(item.bank),
    })),
    ...[...mc.items, ...lq.items].map(item => ({
      source: 'dse', key: `dse:${item.id}`, item, full: true, published: !!item.hasCrop,
    })),
  ];
}
export function recordsForBook(records, book) {
  const mapping = BOOK_PRACTICE[book];
  if (!mapping) throw new Error(`Unknown practice book: ${book}`);
  const matching = records.filter(({ source, item }) => source === 'qb'
    ? mapping.labels.includes(item.book)
    : (item.sections ?? []).some(section => mapping.sections.includes(section)));
  return interleaveSources(matching);
}
// Interleave after filtering too: the two catalogs order their categories differently.
function interleaveSources(records) {
  const dse = records.filter(record => record.source === 'dse');
  const publisher = records.filter(record => record.source === 'qb');
  if (!dse.length || !publisher.length) return records;
  const result = [];
  for (let i = 0; i < Math.max(dse.length, publisher.length); i++) {
    if (dse[i]) result.push(dse[i]);
    if (publisher[i]) result.push(publisher[i]);
  }
  return result;
}
export function filterRecords(records, { source = '', type = '', topic = '', year = '', query = '' } = {}) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matching = records.filter(record => {
    const { item } = record;
    if (source && record.source !== source) return false;
    if (type && item.type !== type) return false;
    if (topic && (record.source !== 'dse' || !item.sections.includes(Number(topic)))) return false;
    if (year && (record.source !== 'dse' || item.year !== year)) return false;
    if (!terms.length) return true;
    const text = [item.id, item.year, item.question, CATEGORIES[item.type], ...(item.sectionNames ?? []),
      item.stem?.text, item.statementPreview].filter(value => value != null).join(' ').toLowerCase();
    return terms.every(term => text.includes(term)); // Exact text only; fuzzy search is deferred.
  });
  return interleaveSources(matching);
}
export function questionImages(record) {
  const { source, item, full, published } = record;
  if (!published) return [];
  return source === 'dse' ? (item.image ? [item.image] : []) : (full ? item.images?.stem ?? [] : []);
}
export function answerImages(record) {
  return record.source === 'qb' && record.full && record.published ? record.item.images?.answer ?? [] : [];
}
// Resolve existing published paths relative to their original store, not a book.
export function assetURL(path, storeURL) {
  if (typeof path !== 'string' || !/^crops\/[\w./-]+\.(?:webp|png|jpg)$/.test(path) || path.split('/').includes('..')) return null;
  return new URL(path, storeURL).href;
}
