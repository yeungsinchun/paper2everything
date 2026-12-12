import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { manifestPathSet } from './build/fetch-public-crops.mjs';
import { BOOK_PRACTICE, CATEGORIES, practiceRecords, recordsForBook, filterRecords, questionImages, answerImages, assetURL } from '../notes/js/book-practice-data.mjs';
import { loadPages, loadLayout, renderPage, notesDir } from './build-books.mjs';

const data = name => JSON.parse(readFileSync(new URL(`../notes/qb/data/${name}.json`, import.meta.url), 'utf8'));
const corpus = { index: data('qb_full_index'), full: data('qb_book5'), mc: data('dse_mc'), lq: data('dse_lq'), deployed: data('qb_deployed') };
const records = practiceRecords(corpus);
const store = new URL('../notes/qb/', import.meta.url);

test('every bank maps once, including split waves/optics and all four electives', () => {
  const banks = data('qb_banks').banks;
  for (const bank of banks) {
    const matches = Object.entries(BOOK_PRACTICE).filter(([, mapping]) => mapping.labels.includes(bank.book));
    assert.equal(matches.length, 1, bank.bank);
    const sample = corpus.index.items.find(item => item.bank === bank.bank);
    // The stable publisher ID encodes the notes book, independently of its book label.
    assert.equal(sample.id.slice(3, 5), `1${matches[0][0].slice(4)}`, bank.bank);
  }
  for (const item of corpus.index.items) {
    const [book] = Object.entries(BOOK_PRACTICE).find(([, mapping]) => mapping.labels.includes(item.book));
    assert.equal(item.id.slice(3, 5), `1${book.slice(4)}`, item.id);
  }
  assert.deepEqual(BOOK_PRACTICE.book3.labels, ['3A', '3B']);
  assert.deepEqual(Object.values(BOOK_PRACTICE).flatMap(book => book.sections).sort((a, b) => a - b), data('dse_sections').sections.map(section => section.number));
  assert.equal(recordsForBook(records, 'book3').filter(r => r.source === 'qb').length, 705);
  assert.equal(recordsForBook(records, 'book6').filter(r => r.source === 'qb').length, 207);
  assert.equal(recordsForBook(records, 'book7').filter(r => r.source === 'qb').length, 249);
  assert.equal(recordsForBook(records, 'book8').filter(r => r.source === 'qb').length, 207);
  assert.equal(recordsForBook(records, 'book9').filter(r => r.source === 'qb').length, 188);
  assert.throws(() => recordsForBook(records, 'book10'), /Unknown/);
});

test('records retain source identity and untouched full questions, answers and images', () => {
  assert.equal(records.length, corpus.index.items.length + corpus.mc.items.length + corpus.lq.items.length);
  assert.equal(new Set(records.map(record => record.key)).size, records.length);
  for (const item of corpus.full.items) {
    const record = records.find(record => record.key === `qb:${item.id}`);
    assert.strictEqual(record.item, item);
    assert.strictEqual(record.item.answer, item.answer);
    assert.strictEqual(record.item.images, item.images);
  }
  for (const item of [...corpus.mc.items, ...corpus.lq.items]) {
    assert.strictEqual(records.find(record => record.key === `dse:${item.id}`).item, item);
  }
});

test('DSE secondary topic listings reach every relevant book without duplicating a question', () => {
  const record = { source: 'dse', key: 'dse:test', item: { sections: [12, 25], book: '02_Force_and_Motion' } };
  assert.deepEqual(recordsForBook([record], 'book2'), [record]);
  assert.deepEqual(recordsForBook([record], 'book5'), [record]);
  assert.deepEqual(recordsForBook([record], 'book4'), []);
  for (const book of Object.keys(BOOK_PRACTICE)) {
    const found = recordsForBook(records, book);
    assert.equal(new Set(found.map(r => r.key)).size, found.length, book);
    if (found.some(r => r.source === 'dse')) assert.deepEqual(found.slice(0, 2).map(r => r.source), ['dse', 'qb']);
  }
});

test('publication flags from the compact index never fabricate public image paths', () => {
  const unavailable = records.find(r => r.source === 'qb' && r.item.book === '2' && r.item.has_crop);
  assert.ok(unavailable);
  assert.equal(unavailable.full, false);
  assert.deepEqual(questionImages(unavailable), []);
  assert.deepEqual(answerImages(unavailable), []);
  const missing = records.find(r => r.source === 'dse' && !r.published);
  assert.ok(missing);
  assert.deepEqual(questionImages(missing), []);
  assert.equal(records.filter(r => r.source === 'qb' && questionImages(r).length).length, 245);
  const published = manifestPathSet();
  for (const record of records) {
    for (const path of [...questionImages(record), ...answerImages(record)]) {
      const url = assetURL(path, store);
      assert.ok(url, path);
      assert.ok(published.has(`paper2notes/notes/qb/${path}`), `${record.key}: ${path}`);
    }
  }
  assert.equal(assetURL('https://evil.test/x.png', store), null);
  assert.equal(assetURL('crops/../../private.png', store), null);
  assert.equal(assetURL('crops/qb/item.webp', store), new URL('crops/qb/item.webp', store).href);
});

test('source, named category, DSE topic and year filters compose; text search stays exact', () => {
  const book = recordsForBook(records, 'book5');
  const result = filterRecords(book, { source: 'dse', type: 'mc', topic: '27', year: '2018' });
  assert.ok(result.length > 0);
  assert.ok(result.every(r => r.source === 'dse' && r.item.type === 'mc' && r.item.year === '2018' && r.item.sections.includes(27)));
  assert.ok(filterRecords(book, { query: 'PHY15013101' }).some(r => r.item.id === 'PHY15013101'));
  assert.equal(filterRecords(book, { query: 'PHY15013X01' }).length, 0);
  assert.equal(filterRecords(book, { query: 'radiactivity' }).length, 0);
  assert.ok(filterRecords(book, { query: 'radioactivity' }).length > 0);
  assert.equal(filterRecords(book, { query: 'no_such_question' }).length, 0);
  assert.equal(filterRecords(book, { source: 'qb', year: '2018' }).length, 0);
  assert.deepEqual(filterRecords(book), book);
  assert.ok(Object.values(CATEGORIES).every(name => !/QB/.test(name)));
});

test('both sources stay visible at the start of each mixed category, including long questions', () => {
  for (const book of Object.keys(BOOK_PRACTICE)) {
    const all = recordsForBook(records, book);
    for (const type of ['mc', 'lq']) {
      const category = filterRecords(all, { type });
      if (category.some(r => r.source === 'dse') && category.some(r => r.source === 'qb')) {
        assert.deepEqual(category.slice(0, 2).map(r => r.source), ['dse', 'qb'], `${book}: ${type}`);
      }
      assert.deepEqual(category.map(r => r.key).sort(), all.filter(r => r.item.type === type).map(r => r.key).sort());
    }
  }
});

test('production nginx serves browser modules with a JavaScript MIME type', () => {
  const nginx = readFileSync(new URL('../deploy/cloudrun/nginx.conf', import.meta.url), 'utf8');
  assert.match(nginx, /location ~ \\.mjs\$\s*\{\s*types \{ application\/javascript mjs; \}\s*try_files \$uri =404;/);
});

test('one shared practice source renders once in each overview, not inside lesson decks', () => {
  const pages = loadPages(), layout = loadLayout();
  for (const page of pages) {
    const rendered = renderPage(page, layout);
    const occurrences = (rendered.match(/id="practice"/g) ?? []).length;
    assert.equal(occurrences, page.type === 'overview' ? 1 : 0, page.route);
    if (page.type !== 'overview') {
      assert.doesNotMatch(rendered, /book-practice\.(?:mjs|css)|href="#practice"/);
      continue;
    }
    assert.match(rendered, /href="#practice">Practice by category/);
    assert.doesNotMatch(rendered, /practice-(?:selection|copy|clear|pick)/);
    const books = [...rendered.matchAll(/href="\.\.\/(book\d+)\/index.html#practice"( aria-current="page")?/g)];
    assert.deepEqual(books.map(match => match[1]), Object.keys(layout.books));
    assert.deepEqual(books.filter(match => match[2]).map(match => match[1]), [page.route.split('/')[0]]);
    assert.match(rendered, /aria-label="Books for practice"/);
    assert.match(rendered, /id="practice-source"/);
    assert.match(rendered, /id="practice-topic"/);
    assert.match(rendered, /id="practice-year"/);
    assert.match(rendered, /type="module" src="\.\.\/js\/book-practice.mjs"/);
    assert.ok(existsSync(`${notesDir}/${page.route}`));
  }
  assert.equal(pages.filter(page => page.type === 'overview').length, 9);
});
