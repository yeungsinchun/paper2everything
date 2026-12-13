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
export const SOURCE_NAMES = Object.freeze({ dse: 'DSE', qb: 'Publisher practice' });
export function paperName(year) {
  return year === 'pp' ? 'Practice paper' : year === 'sap' ? 'Sample paper' : year;
}
export function practiceRecords({ index, mc, lq, images }) {
  return [
    ...index.items.map(item => ({
      source: 'qb', item, image: images.qb[item.id], title: `Publisher chapter ${Number(item.chapter)}`,
    })),
    ...[...mc.items, ...lq.items].map(item => ({
      source: 'dse', item, image: images.dse[item.id], title: `${paperName(item.year)} · Q${item.question}`,
    })),
  ];
}
export function recordsForBook(records, book) {
  const mapping = BOOK_PRACTICE[book];
  if (!mapping) throw new Error(`Unknown practice book: ${book}`);
  return records.filter(({ source, item }) => source === 'qb'
    ? mapping.labels.includes(item.book)
    : item.sections.some(section => mapping.sections.includes(section)));
}
export function interleaveSources(records) {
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
function words(text) {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}
export function filterRecords(records, { source, topic, year, query = '' }) {
  const terms = words(query);
  if (!terms.length && query.trim()) return [];
  return records.filter(record => {
    const { item } = record;
    if (source && record.source !== source) return false;
    if (topic && (record.source !== 'dse' || !item.sections.includes(Number(topic)))) return false;
    if (year && (record.source !== 'dse' || item.year !== year)) return false;
    if (!terms.length) return true;
    const labels = [record.title, SOURCE_NAMES[record.source], CATEGORIES[item.type], ...(item.sectionNames ?? [])];
    const tokens = words(labels.join(' '));
    return terms.every(term => tokens.includes(term));
  });
}
