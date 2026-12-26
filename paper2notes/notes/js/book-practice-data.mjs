// Publisher labels, Paper 1 sections and Paper 2 electives are separate identities.
export const BOOK_PRACTICE = Object.freeze({
  book1: { title: 'Heat and Gases', icon: 'thermometer', labels: ['1'], sections: [1, 2, 3, 4] },
  book2: { title: 'Force and Motion', icon: 'rocket', labels: ['2'], sections: [5, 6, 7, 8, 9, 10, 11, 12] },
  book3: { title: 'Wave Motion', icon: 'audio-waveform', labels: ['3A', '3B'], sections: [13, 14, 15, 16, 17, 18, 19] },
  book4: { title: 'Electricity and Magnetism', icon: 'zap', labels: ['4'], sections: [20, 21, 22, 23, 24] },
  book5: { title: 'Radioactivity and Nuclear Energy', icon: 'radiation', labels: ['5'], sections: [25, 26, 27] },
  book6: { title: 'Astronomy and Space Science', icon: 'telescope', labels: ['E1'], sections: [], elective: 'E01' },
  book7: { title: 'Atomic World', icon: 'atom', labels: ['E2'], sections: [], elective: 'E02' },
  book8: { title: 'Energy and Use of Energy', icon: 'battery-charging', labels: ['E3'], sections: [], elective: 'E03' },
  book9: { title: 'Medical Physics', icon: 'target', labels: ['E4'], sections: [], elective: 'E04' },
});

// Publisher chapters do not follow the lesson numbers: e.g. optics comes first
// in 3A, and E101 spans both the scale and the models of the universe.
export const chapterTitles = {
  QB_101: 'Temperature and thermometers', QB_102: 'Heat transfer and internal energy',
  QB_103: 'Heat capacity', QB_104: 'Changes of state', QB_105: 'Gases and kinetic theory',
  QB_201: 'Distance and displacement', QB_202: 'Velocity and acceleration',
  QB_203: 'Forces and inertia', QB_204: 'Newton’s laws of motion',
  QB_205: 'Moments and equilibrium', QB_206: 'Work, energy and power',
  QB_207: 'Momentum and collisions', QB_208: 'Projectile motion',
  QB_209: 'Circular motion', QB_210: 'Gravitation',
  QB_3A01: 'Reflection and mirrors', QB_3A02: 'Refraction of light', QB_3A03: 'Lenses',
  QB_3B04: 'Wave motion', QB_3B05: 'Interference and stationary waves',
  QB_3B06: 'Diffraction and light interference', QB_3B07: 'Sound waves',
  QB_401: 'Electrostatics', QB_402: 'Current, voltage and resistance',
  QB_403: 'Series and parallel circuits', QB_404: 'Power and domestic electricity',
  QB_405: 'Magnetic fields and electromagnets', QB_406: 'Magnetic forces and motors',
  QB_407: 'Electromagnetic induction', QB_408: 'Transformers and power transmission',
  QB_501: 'Radiation and radioactivity', QB_502: 'Decay and half-life', QB_503: 'Nuclear energy',
  QB_E101: 'Cosmic scales and models', QB_E102: 'Orbital motion', QB_E103: 'Starlight and stellar distances',
  QB_E201: 'The photoelectric effect', QB_E202: 'Atomic models and spectra', QB_E203: 'Microscopy and nanotechnology',
  QB_E301: 'Cooking and air conditioning', QB_E302: 'Lighting', QB_E303: 'Buildings and transport', QB_E304: 'Energy sources',
  QB_E401: 'Vision and endoscopy', QB_E402: 'Hearing and ultrasound', QB_E403: 'Medical imaging and radiation',
};
export const levelName = level => ({ easy: 'Easy', avg: 'Average', dif: 'Hard' })[level];

// The full index owns publisher identity. Book 5 text and reviewed elective scans only add detail.
export function publisherCatalog({ index, images, book5, reviewed }) {
  const extra = new Map([...book5.items, ...reviewed].map(item => [item.id, item]));
  return index.items.map(item => ({
    ...extra.get(item.id), ...item, image: images.qb[item.id], rows: images.qbRows[item.id],
  }));
}

export function bankScope(catalog, book) {
  const { sections, elective, labels } = BOOK_PRACTICE[book];
  return {
    dse: catalog.dse.filter(item => elective ? item.elective === elective : item.sections?.some(s => sections.includes(s))),
    qb: catalog.qb.filter(item => labels.includes(item.book)),
  };
}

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
      source: 'qb', item, image: images.qb[item.id], rows: images.qbRows?.[item.id],
      answerScan: images.qbAnswers?.[item.id], title: chapterTitles[item.bank],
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
export function filterRecords(records, { source, topic, year, query = '', imagesOnly = false }) {
  const terms = words(query);
  if (!terms.length && query.trim()) return [];
  return records.filter(record => {
    const { item } = record;
    if (imagesOnly && !record.image) return false;
    if (source && record.source !== source) return false;
    if (topic && (record.source !== 'dse' || !item.sections.includes(Number(topic)))) return false;
    if (year && (record.source !== 'dse' || item.year !== year)) return false;
    if (!terms.length) return true;
    const labels = [record.title, SOURCE_NAMES[record.source], CATEGORIES[item.type], ...(item.sectionNames ?? [])];
    if (record.source === 'qb') labels.push(`Chapter ${Number(item.chapter)}`);
    const tokens = words(labels.join(' '));
    return terms.every(term => tokens.includes(term));
  });
}
