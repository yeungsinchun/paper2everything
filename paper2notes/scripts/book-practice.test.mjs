import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { loadManifest } from './build/fetch-public-crops.mjs';
import { loadStore, loadedKeyStores } from './checks/quiz-store-audit.mjs';
import { BOOK_PRACTICE, CATEGORIES, SOURCE_NAMES, practiceRecords, recordsForBook, bankScope, publisherCatalog, chapterTitles, filterRecords, interleaveSources } from '../notes/js/book-practice-data.mjs';
import { loadPages, loadLayout, renderPage, notesDir, practiceImages } from './build-books.mjs';

const data = name => JSON.parse(readFileSync(new URL(`../notes/qb/data/${name}.json`, import.meta.url), 'utf8'));
const images = JSON.parse(readFileSync(`${notesDir}/js/practice-images.json`, 'utf8'));
const corpus = { index: data('qb_full_index'), mc: data('dse_mc'), lq: data('dse_lq'), images };
const records = practiceRecords(corpus);
const ids = (list, source) => list.filter(r => r.source === source).map(r => r.item.id);

test('every bank maps once, including split waves/optics and all four electives', () => {
  const banks = data('qb_banks').banks;
  for (const bank of banks) {
    const matches = Object.entries(BOOK_PRACTICE).filter(([, mapping]) => mapping.labels.includes(bank.book));
    assert.equal(matches.length, 1, bank.bank);
    const sample = corpus.index.items.find(item => item.bank === bank.bank);
    assert.equal(sample.id.slice(3, 5), `1${matches[0][0].slice(4)}`, bank.bank);
  }
  for (const item of corpus.index.items) {
    const [book] = Object.entries(BOOK_PRACTICE).find(([, mapping]) => mapping.labels.includes(item.book));
    assert.equal(item.id.slice(3, 5), `1${book.slice(4)}`, item.id);
  }
  assert.deepEqual(BOOK_PRACTICE.book3.labels, ['3A', '3B']);
  assert.deepEqual(Object.values(BOOK_PRACTICE).flatMap(book => book.sections).sort((a, b) => a - b), data('dse_sections').sections.map(section => section.number));
  assert.equal(ids(recordsForBook(records, 'book3'), 'qb').length, 705);
  const withheld = new Set(['PHY12031101', 'PHY12103109']);
  for (const [book, count] of Object.entries({ book6: 207, book7: 249, book8: 207, book9: 188 })) {
    const elective = recordsForBook(records, book);
    assert.equal(elective.length, count);
    assert.ok(elective.every(r => r.source === 'qb' && r.image && r.rows?.length && r.answerScan));
  }
  for (const item of corpus.index.items) {
    if (withheld.has(item.id)) {
      assert.equal(images.qb[item.id], undefined, item.id);
      continue;
    }
    assert.ok(images.qb[item.id] && images.qbRows[item.id]?.length && images.qbAnswers[item.id], item.id);
  }
  assert.equal(Object.keys(images.qb).length, 3845);
  assert.throws(() => recordsForBook(records, 'book10'), /Unknown/);
});

// Captain's ask, 2026-12: the bank's Publisher sets tab must not leave out any book's questions.
test('the bank lists every publisher question once, in its own book, with reviewed detail and withheld scans kept', () => {
  const electives = data('electives');
  const qb = publisherCatalog({ index: corpus.index, images, book5: data('qb_book5'), reviewed: electives.qb });
  const catalog = { dse: [...corpus.mc.items, ...corpus.lq.items, ...electives.dse], qb };
  assert.equal(new Set(qb.map(q => q.id)).size, 3847);
  assert.equal(catalog.dse.length, 1319);
  assert.deepEqual(qb.filter(q => !q.image).map(q => q.id).sort(), ['PHY12031101', 'PHY12103109']);
  assert.ok(qb.every(q => !q.image || q.rows.length), 'unmasked scan');
  for (const q of electives.qb) {
    const { routes, stem, answer, notices } = qb.find(row => row.id === q.id);
    assert.deepEqual({ routes, stem, answer, notices },
      { routes: q.routes, stem: q.stem, answer: q.answer, notices: q.notices }, q.id);
  }
  const totals = { book1: 410, book2: 873, book3: 705, book4: 762, book5: 246, book6: 207, book7: 249, book8: 207, book9: 188 };
  const { navigation, books } = loadLayout();
  for (const [book, mapping] of Object.entries(BOOK_PRACTICE)) {
    assert.equal(mapping.title, navigation.find(node => node.id === book).title);
    assert.equal(mapping.icon, books[book].icon);
    const scoped = bankScope(catalog, book);
    const expected = mapping.sections.length ? ids(recordsForBook(records, book), 'dse') :
      electives.dse.filter(q => q.section === { book6: 'A', book7: 'B', book8: 'C', book9: 'D' }[book]).map(q => q.id);
    assert.deepEqual(scoped.dse.map(q => q.id), expected, book);
    assert.equal(scoped.qb.length, totals[book], book);
    assert.ok(scoped.qb.every(q => q.id.startsWith(`PHY1${book.slice(4)}`)), book);
  }
});

// Captain's ask, 2026-12: dropdown entries must not carry a book number in some books and not others.
test('chapter dropdown labels carry no book number and stay distinct', () => {
  const { qbTopics, filters } = data('electives');
  assert.deepEqual(Object.keys(chapterTitles).sort(), data('qb_banks').banks.map(b => b.bank).sort());
  const past = [...data('dse_sections').sections.map(s => s.name), ...Object.values(filters), ...Object.values(qbTopics)];
  for (const labels of [Object.values(chapterTitles), past]) {
    assert.equal(new Set(labels).size, labels.length);
    for (const label of labels) assert.doesNotMatch(label, /book\s*\d|\bch\.|QB_/i);
  }
});

test('the publisher index names each chapter by subject and keeps number search independent of lesson order', () => {
  const banks = data('qb_banks').banks;
  const publisher = records.filter(r => r.source === 'qb');
  for (const { bank } of banks) {
    const titles = new Set(publisher.filter(r => r.item.bank === bank).map(r => r.title));
    assert.equal(titles.size, 1, bank);
    const [title] = titles;
    assert.match(title, /^[A-Z]/, bank);
    assert.doesNotMatch(title, /chapter|publisher|QB_|PHY\d/i, bank);
    assert.ok(title.split(' ').length <= 5, title);
  }
  // The publisher splits Heat and orders optics and lighting differently from the notes.
  for (const [book, query, bank] of [
    ['book1', 'chapter 3 heat capacity', 'QB_103'], ['book3', 'chapter 3 lenses', 'QB_3A03'],
    ['book6', 'chapter 2 orbital', 'QB_E102'], ['book8', 'chapter 2 lighting', 'QB_E302'],
    ['book9', 'chapter 2 ultrasound', 'QB_E402'],
  ]) {
    const matches = filterRecords(recordsForBook(publisher, book), { query });
    assert.deepEqual(matches.map(r => r.item.id), corpus.index.items.filter(i => i.bank === bank).map(i => i.id), query);
  }
});

test('Stack image filtering uses approved paths, not catalog presence flags', () => {
  for (const book of Object.keys(BOOK_PRACTICE)) {
    const eligible = recordsForBook(records, book);
    const filtered = filterRecords(eligible, { imagesOnly: true });
    assert.deepEqual(filtered, eligible.filter(r => images[r.source][r.item.id]), book);
  }
});

test('the bank reserves correctOption for official keys and keeps 22 public deck options separate', () => {
  const store = loadStore();
  const decks = [...loadedKeyStores().values()];
  assert.equal(corpus.mc.items.filter(item => item.answer.derivedOption).length, 22);
  for (const item of corpus.mc.items) {
    const id = `dse-mc-${item.id}`;
    const answer = store.get(id)?.answer;
    const official = Number(item.year) >= 2012 && Number(item.year) <= 2025;
    const known = answer && !answer.missing && !answer.deleted;
    const expected = {
      correctOption: official && known ? answer.option : null,
      percentage: official && known ? answer.percentage : null,
      deleted: answer?.deleted ?? false,
    };
    if (!official && known && decks.some(keys => keys[id]?.option === answer.option)) {
      expected.derivedOption = answer.option;
    }
    assert.deepEqual(item.answer, expected, id);
    assert.equal(item.warnings.includes('missing_answer'), !expected.correctOption && !expected.deleted, id);
    assert.equal(item.warnings.includes('deleted_question'), !!answer?.deleted, id);
    assert.equal(item.warnings.includes('missing_percentage'), !answer?.deleted && item.answer.percentage == null, id);
  }
  assert.deepEqual(corpus.mc.items.find(item => item.id === '2021-5').answer, { correctOption: 'D', percentage: 35, deleted: false });
  for (const [id, derivedOption] of [['2026-1', 'A'], ['pp-1', 'C']]) {
    assert.deepEqual(corpus.mc.items.find(item => item.id === id).answer, {
      correctOption: null, derivedOption, percentage: null, deleted: false,
    });
  }
});

test('records retain source identity and reach secondary topics without duplication', () => {
  assert.deepEqual(ids(records, 'qb'), corpus.index.items.map(item => item.id));
  assert.deepEqual(ids(records, 'dse'), [...corpus.mc.items, ...corpus.lq.items].map(item => item.id));
  const record = records.find(r => r.source === 'dse' && r.item.id === '2020-q2');
  assert.deepEqual(recordsForBook([record], 'book2'), [record]);
  assert.deepEqual(recordsForBook([record], 'book1'), [record]);
  assert.deepEqual(recordsForBook([record], 'book4'), []);
  for (const book of Object.keys(BOOK_PRACTICE)) {
    const found = recordsForBook(records, book);
    for (const source of ['qb', 'dse']) {
      const values = ids(found, source);
      assert.equal(new Set(values).size, values.length, book);
    }
  }
});

test('reviewed long questions appear in their correct books and topics, not Book 2 Motion', () => {
  const { sections, stats } = data('dse_sections');
  const motion = recordsForBook(records, 'book2');
  for (const [id, book, number] of [['2024-q9', 'book4', 20], ['pp-q4', 'book3', 13]]) {
    const section = sections.find(s => s.number === number);
    const inBook = recordsForBook(records, book);
    const record = inBook.find(r => r.source === 'dse' && r.item.id === id);
    assert.ok(record, `${id} belongs in ${book}`);
    assert.deepEqual(record.item.sections, [number]);
    assert.deepEqual(record.item.sectionNames, [section.name]);
    assert.equal(record.item.book, section.book);
    assert.ok(filterRecords(inBook, { topic: String(number), query: section.name }).includes(record));
    assert.ok(!motion.includes(record));
    assert.ok(!filterRecords(records, { topic: '5' }).includes(record));
  }
  for (const number of [5, 13, 20]) {
    const matches = filterRecords(records, { topic: String(number) });
    const counts = stats.find(s => s.number === number);
    assert.equal(counts.lqCount, matches.filter(r => r.item.type === 'lq').length);
    assert.equal(counts.total, matches.length);
  }
});

// The glass-house question after the revolving lamp showed “Question image unavailable” in Practice.
test('the book build rejects a missing approved publisher question or its crop rows', () => {
  const { assets, excluded_inventory } = loadManifest().manifest;
  const banks = data('qb_deployed').deployed.banks;
  const withheld = excluded_inventory.incomplete_qb_crops.items;
  for (const bank of banks) {
    const publisher = corpus.index.items.filter(item => item.bank === bank);
    const catalog = { publisher, withheld };
    const questions = assets.filter(({ source_identity: item }) => item.qb_bank === bank && item.role === 'question');
    assert.doesNotThrow(() => practiceImages(questions, banks, catalog), bank);
    for (const question of questions) {
      const id = new RegExp(question.source_identity.item_id);
      const others = questions.filter(asset => asset !== question);
      assert.throws(() => practiceImages(others, banks, catalog), id);
      for (const practice_rows of [undefined, []]) {
        const incomplete = [...others, { ...question, practice_rows }];
        assert.throws(() => practiceImages(incomplete, banks, catalog), id);
      }
    }
  }
});

test('Practice uses approved question and answer paths with matching source identities', () => {
  const { assets, excluded_inventory: excludedInventory } = loadManifest().manifest;
  const banks = data('qb_deployed').deployed.banks;
  assert.deepEqual(banks, data('qb_banks').banks.map(bank => bank.bank));
  const published = new Map(assets.map(asset => [asset.notes_path, asset]));
  const scan = url => published.get(url.split('?')[0]);
  assert.deepEqual(images, practiceImages(assets, banks));
  const withheld = new Set(excludedInventory.incomplete_qb_crops.items);
  assert.deepEqual([...withheld], ['PHY12031101', 'PHY12103109']);
  for (const { item, source, image, rows, answerScan } of records) {
    if (source === 'qb' && withheld.has(item.id)) {
      assert.equal(image, undefined, item.id);
      assert.equal(rows, undefined, item.id);
      assert.equal(answerScan, undefined, item.id);
      continue;
    }
    if (source === 'qb') {
      assert.ok(image && rows?.length && answerScan, item.id);
      const answer = scan(answerScan.path);
      assert.ok(answer, answerScan.path);
      assert.deepEqual(answer.source_identity, { bank: 'qb', qb_bank: item.bank, book: item.book, item_id: item.id, role: 'answer' });
      for (const bounds of [rows, answerScan.rows]) {
        assert.ok(bounds.length > 0 && bounds.every((row, i) => Number.isInteger(row) && row > 0 && row > (bounds[i - 1] ?? 0)), item.id);
      }
    } else {
      assert.equal(rows, undefined);
      assert.equal(answerScan, undefined);
    }
    if (source === 'qb' && !banks.includes(item.bank)) assert.equal(image, undefined);
    if (source === 'dse' && item.hasCrop) assert.equal(image, `qb/${item.image}`);
    if (!image) continue;
    const asset = scan(image);
    assert.equal(asset.path, `paper2notes/notes/${image.split('?')[0]}`);
    assert.ok(['png', 'webp'].includes(asset.format));
    const identity = asset.source_identity;
    assert.equal(identity.role, 'question');
    if (source === 'qb') {
      assert.equal(identity.item_id, item.id);
      assert.equal(identity.qb_bank, item.bank);
      assert.equal(identity.book, item.book);
      assert.deepEqual(asset.practice_rows, rows);
    } else {
      assert.equal(identity.paper, item.paper);
      assert.equal(identity.year, item.year);
      assert.equal(identity.question, item.question);
    }
  }
  for (const id of withheld) assert.equal(images.qb[id], undefined);
  assert.equal(images.dse['sap-1'], undefined);
  const sample = published.get(images.dse['sap-34']);
  for (const path of ['dse/mc/27/question.jpg', 'dse/mc/27/../../private.png', 'https://example.org/image.png']) {
    assert.deepEqual(practiceImages([{ ...sample, notes_path: path }], banks).dse, {});
  }
});

test('source, DSE topic and year filters compose; literal search uses public labels only', () => {
  const book = recordsForBook(records, 'book5');
  const result = filterRecords(book, { source: 'dse', topic: '27', year: '2018' });
  assert.ok(result.length > 0);
  assert.ok(result.every(r => r.source === 'dse' && r.item.year === '2018' && r.item.sections.includes(27)));
  assert.equal(filterRecords(book, { query: 'PHY15013101' }).length, 0);
  assert.equal(filterRecords(book, { query: 'sample paper' }).length, 3);
  assert.equal(filterRecords(book, { query: 'radiactivity' }).length, 0);
  assert.ok(filterRecords(book, { query: 'radioactivity' }).length > 0);
  assert.equal(filterRecords(book, { query: 'no_such_question' }).length, 0);
  assert.equal(filterRecords(book, { source: 'qb', year: '2018' }).length, 0);
  assert.deepEqual(filterRecords(book, {}), book);
  assert.ok(Object.values(CATEGORIES).every(name => !/QB/.test(name)));
});

test('practice search distinguishes chapter 1 from 10 and Q1 from Q10 through Q14', () => {
  const motion = recordsForBook(records, 'book2');
  const chapter = filterRecords(motion, { query: 'chapter 1' });
  assert.equal(chapter.length, 59);
  assert.ok(chapter.every(r => r.source === 'qb' && r.item.chapter === '01'));
  assert.equal(filterRecords(motion, { query: 'CHAPTER 10' }).length, 68);
  assert.deepEqual(filterRecords(motion, { year: '2012', query: 'Q1' }), []);
  for (let question = 10; question <= 14; question++) {
    const matches = filterRecords(motion, { year: '2012', query: `q${question}` });
    assert.ok(matches.length && matches.every(r => r.item.question === question));
  }
  const heat = recordsForBook(records, 'book1');
  assert.deepEqual(ids(filterRecords(heat, { year: '2012', query: 'Q1' }), 'dse'), ['2012-1', '2012-q1']);
});

test('practice search matches whole words across labels and ignores case and separators', () => {
  const motion = recordsForBook(records, 'book2');
  const matches = filterRecords(motion, { query: '  DSE multiple WORK, energy  ' });
  assert.ok(matches.length && matches.every(r => r.source === 'dse' && r.item.type === 'mc' && r.item.sections.includes(8)));
  for (const query of ['publis', 'multipl', 'ener', '201', '???']) {
    assert.deepEqual(filterRecords(motion, { query }), [], query);
  }
  assert.deepEqual(filterRecords(motion, { query: '   ' }), motion);
});

test('every mixed category starts with both sources and keeps their original order', () => {
  for (const book of Object.keys(BOOK_PRACTICE)) {
    const all = recordsForBook(records, book);
    for (const type of ['', ...Object.keys(CATEGORIES)]) {
      const selected = all.filter(r => !type || r.item.type === type);
      const category = interleaveSources(selected);
      if (ids(category, 'dse').length && ids(category, 'qb').length) {
        assert.deepEqual(category.slice(0, 2).map(r => r.source), ['dse', 'qb'], `${book}: ${type}`);
      }
      for (const source of ['qb', 'dse']) assert.deepEqual(ids(category, source), ids(selected, source));
    }
  }
});

class Element extends EventTarget {
  children = [];
  dataset = {};
  style = {};
  value = '';
  textContent = '';
  constructor(tag) { super(); this.tag = tag; }
  append(...nodes) {
    for (const node of nodes) node.parentElement = this;
    this.children.push(...nodes);
  }
  replaceWith(node) { this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1, node); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  focus() { document.activeElement = this; }
  scrollIntoView() { this.scrolled = true; }
  get selectedOptions() { return this.children.filter(node => node.value === this.value); }
  setAttribute(name, value) { this[name] = value; }
  querySelectorAll(tag) { return this.children.filter(child => child.tag === tag); }
  querySelector(tag) { return this.querySelectorAll(tag)[0]; }
  get text() { return [this.textContent, ...this.children.map(child => child.text)].filter(Boolean).join(' '); }
}

function recordScanDrawing(t) {
  const create = document.createElement;
  t.mock.method(document, 'createElement', tag => {
    const node = create(tag);
    if (tag === 'canvas') {
      node.strips = [];
      node.getContext = () => ({
        drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh) {
          assert.deepEqual([sx, sw, dx, dw, dh], [0, img.naturalWidth, 0, img.naturalWidth, sh]);
          node.strips.push([sy, sy + sh, dy]);
        },
      });
    }
    return node;
  });
}

async function openBook(t, book) {
  const practice = readFileSync(`${notesDir}/qb/${book}.html`, 'utf8');
  const fields = Object.fromEntries([...practice.matchAll(/<(\w+) [^>]*id="practice-([\w-]+)"([^>]*)>/g)]
    .map(([, tag, id, attrs]) => [id, Object.assign(new Element(tag), { hidden: /\bhidden\b/.test(attrs) })]));
  const source = practice.match(/<select id="practice-source">([\s\S]*?)<\/select>/)[1];
  for (const [, value, textContent] of source.matchAll(/<option value="([^"]*)">([^<]*)<\/option>/g)) {
    fields.source.append(Object.assign(new Element('option'), { value, textContent }));
  }
  for (const field of ['source', 'topic', 'year']) fields[field].parentElement = new Element('div');
  const root = { dataset: { practiceBook: practice.match(/data-practice-book="([^"]+)"/)[1] }, querySelector: selector => fields[selector.slice('#practice-'.length)] };
  globalThis.document = { location: { search: '' }, querySelector: () => root, createElement: tag => new Element(tag) };
  t.after(() => { delete globalThis.document; });
  t.mock.method(globalThis, 'fetch', async url => ({ ok: true, json: () => JSON.parse(readFileSync(url, 'utf8')) }));
  await import(`../notes/js/book-practice.mjs?${encodeURIComponent(t.name)}`);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(fields.status.text, BOOK_PRACTICE[book].sections.length ? /DSE questions/ : /publisher questions/);
  const category = value => fields.categories.children.find(button => button.dataset.type === value).dispatchEvent(new Event('click'));
  const choose = (field, value) => { field.value = value; field.dispatchEvent(new Event('change')); };
  function pages(limit = Infinity) {
    const visible = [...fields.results.children];
    for (let i = 1; i < limit && fields.pages.children.length && !fields.pages.children.at(-1).disabled; i++) {
      fields.pages.children.at(-1).dispatchEvent(new Event('click'));
      assert.equal(document.activeElement, fields.results);
      visible.push(...fields.results.children);
    }
    return visible;
  }
  return { fields, category, choose, cards: fields.results, pages };
}

for (const [book, mapping] of Object.entries(BOOK_PRACTICE)) {
  test(`${book} offers source filters only for mixed practice`, async t => {
    const { fields, cards, choose } = await openBook(t, book);
    const source = fields.source;
    const shown = () => new Set(cards.children.map(card => card.dataset.source));
    assert.equal(Boolean(source.parentElement.hidden), !mapping.sections.length);
    if (!mapping.sections.length) {
      assert.deepEqual(shown(), new Set(['qb']));
      assert.doesNotMatch(fields.status.text, /index only/i);
      assert.ok(cards.children.every(card => card.children.at(-1).querySelector('img')));
      assert.ok(cards.children.every(card => card.children.at(-1).querySelector('details')?.querySelector('summary')?.textContent === 'Check answer'));
      return;
    }
    const choices = source.children.map(option => [option.value, option.textContent]);
    assert.deepEqual(choices, [['', 'All sources'], ...Object.entries(SOURCE_NAMES)]);
    for (const [value, label] of choices.slice(1)) {
      choose(source, value);
      assert.deepEqual(shown(), new Set([value]));
      assert.ok(cards.children.every(card => card.text.includes(label)));
    }
    choose(source, '');
    assert.deepEqual(shown(), new Set(['dse', 'qb']));
  });
}

test('published publisher banks open as image cards with answer scans and hide source text', async t => {
  const { fields, cards, choose } = await openBook(t, 'book1');
  choose(fields.source, 'qb');
  assert.doesNotMatch(fields.count.text, /Index only/);
  assert.equal(cards.children.length, 20);
  assert.ok(cards.children.every(card => card.dataset.source === 'qb'));
  assert.doesNotMatch(cards.text, /Index only|PHY\d|QB_/);
  const first = cards.children[0];
  const body = first.children.at(-1);
  assert.ok(body.querySelector('img').src.endsWith('/qb/crops/qb/PHY11011101.png'));
  const answer = body.querySelector('details');
  assert.equal(answer.querySelector('summary').textContent, 'Check answer');
});

test('Book 2 publisher practice shows approved question and answer scans', async t => {
  const { fields, cards, category, choose } = await openBook(t, 'book2');
  assert.doesNotMatch(fields.status.text, /index only/i);
  assert.equal(fields.categories.children.find(tile => tile.dataset.type === '').querySelector('small').textContent, '1066 with images');
  choose(fields.source, 'qb');
  category('sq');
  const short = fields.categories.children.find(tile => tile.dataset.type === 'sq');
  assert.equal(short.querySelector('small').text, '203 with images');
  assert.doesNotMatch(fields.count.text, /Index only/);
  const first = cards.children[0];
  assert.doesNotMatch(first.text, /Index only|PHY\d|QB_/);
  const body = first.children.at(-1);
  const answer = body.querySelector('details');
  assert.ok(answer, 'Check answer disclosure');
  assert.equal(answer.querySelector('summary').text, 'Check answer');
  recordScanDrawing(t);
  function assertScan(container, suffix, height, strips) {
    const img = container.querySelector('img');
    assert.ok(img.src.endsWith(`/${suffix}`));
    assert.equal(img.style.visibility, 'hidden');
    Object.assign(img, { naturalWidth: 1191, naturalHeight: height });
    img.dispatchEvent(new Event('load'));
    assert.deepEqual(container.querySelector('canvas').strips, strips);
  }
  assertScan(body, 'PHY12012101.png', 618, [[58, 618, 0]]);
  assertScan(answer, 'PHY12012101.ans.png', 1281, [[23, 1200, 0]]);
  fields.search.value = 'chapter 8';
  fields.search.dispatchEvent(new Event('input'));
  category('rq');
  const javelinAnswer = cards.children[0].children.at(-1).querySelector('details');
  assertScan(javelinAnswer, 'PHY12084001.ans.png', 2492, [[24, 584, 0], [944, 1183, 560]]);
  fields.search.value = 'chapter 3';
  fields.search.dispatchEvent(new Event('input'));
  category('mc');
  assert.match(fields.count.text, /Catalog images: 48/);
  const withheld = cards.children[0];
  assert.match(withheld.text, /Question image unavailable/);
  assert.doesNotMatch(withheld.text, /Check answer|PHY\d|QB_/);
});

// Browsers keep a scan for seven days, and its rows arrive separately. Source: the repaired split-table scans
// would otherwise cut up the damaged copy a returning reader still holds.
test('a replaced publisher scan has a new address and every other scan keeps its own', () => {
  const addresses = [...Object.values(images.qb), ...Object.values(images.qbAnswers).map(answer => answer.path)];
  const replaced = loadManifest().manifest.assets
    .filter(asset => asset.category === 'qb-publisher-crop' && asset.replaces_sha256)
    .map(asset => `${asset.notes_path}?v=${asset.sha256}`);
  assert.deepEqual(addresses.filter(address => address.includes('?')).sort(), replaced.sort());
});

test('Book 2 shows the corrected DSE option and percentage', async t => {
  const motion = await openBook(t, 'book2');
  motion.category('mc');
  motion.choose(motion.fields.year, '2021');
  const force = motion.cards.children.find(card => card.text.startsWith('2021 · Q5 '));
  assert.match(force.text, /Correct option: D Correct responses: 35%/);
});

test('Book 2 identifies the catalog count when the only matching image fails', async t => {
  const { fields, cards, category } = await openBook(t, 'book2');
  category('mc');
  fields.search.value = '2021 Q5';
  fields.search.dispatchEvent(new Event('input'));
  assert.equal(cards.children.length, 1);
  cards.children[0].children.at(-1).querySelector('img').dispatchEvent(new Event('error'));
  assert.match(cards.text, /Question image unavailable/);
  assert.doesNotMatch(cards.text, /Correct option/);
  assert.equal(fields.count.text, 'Showing 1 of 1 · Catalog images: 1');
});

test('Book 1 distinguishes derived options, official keys, deleted questions and unavailable images', async t => {
  const heat = await openBook(t, 'book1');
  heat.category('mc');
  for (const [year, paper, option] of [['2026', '2026', 'A'], ['pp', 'Practice paper', 'C']]) {
    heat.choose(heat.fields.year, year);
    const first = heat.cards.children.find(card => card.text.startsWith(`${paper} · Q1 `));
    assert.ok(first.text.endsWith(`Derived option (not official): ${option}`));
    assert.doesNotMatch(first.text, /Correct option|%/);
  }
  heat.choose(heat.fields.year, '2012');
  assert.match(heat.cards.children.find(card => card.text.startsWith('2012 · Q1 ')).text, /Correct option: C Correct responses: 63%/);
  heat.choose(heat.fields.year, '2018');
  assert.match(heat.cards.children.find(card => card.text.startsWith('2018 · Q1 ')).text, /deleted from marking/);
  heat.choose(heat.fields.year, 'sap');
  assert.ok(heat.cards.children.every(card => card.text.endsWith('Question image unavailable.')));
});

test('Book 5 draws only the publisher question rows, including headers split across pages', async t => {
  const { fields, pages, choose } = await openBook(t, 'book5');
  choose(fields.source, 'qb');
  const cards = pages();
  recordScanDrawing(t);
  // Measured end of the header and first question row in the published WebPs.
  for (const [id, width, height, lastTag, firstQuestion] of [
    ['PHY15011101', 1191, 316, 57, 63], ['PHY15031101', 900, 305, 43, 47],
    ['PHY15011131', 1191, 760, 418, 424], ['PHY15012108', 1191, 873, 403, 409],
    ['PHY15022109', 1191, 566, 414, 419], ['PHY15024101', 1191, 744, 72, 92],
  ]) {
    const body = cards.map(card => card.children.at(-1)).find(node => node.querySelector('img')?.src.endsWith(images.qb[id]));
    const img = body.querySelector('img');
    assert.equal(img.style.visibility, 'hidden');
    Object.assign(img, { naturalWidth: width, naturalHeight: height });
    img.dispatchEvent(new Event('load'));
    assert.equal(body.querySelector('img'), undefined);
    const canvas = body.querySelector('canvas');
    assert.equal(canvas.width, width);
    assert.equal(canvas.strips.length, 1);
    const [[top, bottom, destination]] = canvas.strips;
    assert.ok(top > lastTag && top <= firstQuestion, id);
    assert.equal(bottom, height);
    assert.equal(destination, 0);
  }
});

test('Book 5 opens matching question images, preserves order on pagination and omits protected fallbacks', async t => {
  const { fields, cards, category, choose, pages } = await openBook(t, 'book5');
  const image = card => card.children.at(-1).querySelector('img');
  for (const [type, label] of Object.entries(CATEGORIES)) {
    const selected = recordsForBook(records, 'book5').filter(r => r.item.type === type);
    if (!selected.length) continue;
    category(type);
    const shown = pages(2);
    const expected = interleaveSources(selected).slice(0, 40);
    assert.deepEqual(shown.map(card => card.dataset.source), expected.map(r => r.source));
    assert.ok(shown.every(card => card.text.includes(label)));
    assert.deepEqual(shown.map(card => image(card)?.src), expected.map(r => r.image && new URL(`../notes/${r.image}`, import.meta.url).href));
    assert.ok(shown.some(card => image(card)));
    for (const card of shown) assert.doesNotMatch(card.text, /PHY\d+/);
  }
  choose(fields.source, 'qb');
  category('lq');
  const publisher = recordsForBook(records, 'book5').filter(r => r.source === 'qb' && r.item.type === 'lq');
  const missing = cards.children[ids(publisher, 'qb').indexOf('PHY15013104')];
  image(missing).dispatchEvent(new Event('error'));
  assert.match(missing.text, /Question image unavailable/);
  const original = data('qb_book5').items.find(item => item.id === 'PHY15013104');
  for (const protectedText of [original.id, original.stem.text, original.answer.worked]) {
    assert.ok(protectedText && !missing.text.includes(protectedText));
  }
  assert.deepEqual(missing.dataset, { source: 'qb' });
  assert.equal(image(missing), undefined);
  assert.ok(cards.children.some(card => image(card)));
  choose(fields.source, 'dse');
  category('mc');
  choose(fields.year, 'pp');
  assert.match(cards.text, /Practice paper · Q/);
  choose(fields.year, 'sap');
  assert.match(fields.count.text, /3 of 3 · Catalog images: 3/);
  assert.deepEqual(cards.children.map(card => image(card).src.split('/dse/')[1]), ['mc/27/sap_q34.png', 'mc/26/sap_q35.png', 'mc/25/sap_q36.png']);
  for (const card of cards.children) {
    assert.match(card.text, /Sample paper · Q\d+ DSE Multiple choice/);
    assert.match(card.text, /No approved key available/);
    assert.doesNotMatch(card.text, /past paper/i);
  }
});

// The Practice tile links to a separate bank instead of embedding its filters below the chapters.
test('each Practice tile opens that book’s category filters and offers every other book', () => {
  const layout = loadLayout();
  for (const page of loadPages()) {
    const rendered = renderPage(page, layout);
    assert.doesNotMatch(rendered, /id="practice"|book-practice\.(?:mjs|css)|href="#practice"/, page.route);
    if (page.type !== 'overview') continue;
    const book = page.route.split('/')[0];
    const tiles = [...rendered.matchAll(/<a class="p2n-cc" href="([^"]+)">([\s\S]*?)<\/a>/g)];
    const practice = tiles.filter(([, , body]) => body.includes('<b>Practice</b>'));
    assert.equal(practice.length, 1, page.route);
    const destination = new URL(practice[0][1], `https://notes.test/${page.route}`);
    assert.equal(destination.pathname, `/qb/${book}.html`);
    const bank = readFileSync(`${notesDir}${destination.pathname}`, 'utf8');
    assert.deepEqual([...bank.matchAll(/data-practice-book="([^"]+)"/g)].map(m => m[1]), [book]);
    assert.doesNotMatch(bank, /practice-(?:selection|copy|clear|pick)/);
    const books = [...bank.matchAll(/href="(book\d+)\.html"( aria-current="page")?/g)];
    assert.deepEqual(books.map(match => match[1]), Object.keys(layout.books));
    assert.deepEqual(books.filter(match => match[2]).map(match => match[1]), [book]);
    assert.match(bank, /aria-label="Books for practice"/);
    assert.match(bank, /id="practice-source"/);
    assert.match(bank, /id="practice-topic"/);
    assert.match(bank, /id="practice-year"/);
    assert.match(bank, /type="module" src="\.\.\/js\/book-practice.mjs"/);
    assert.ok(existsSync(`${notesDir}/${page.route}`));
  }
});
