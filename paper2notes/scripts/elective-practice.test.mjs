import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { loadLayout, renderPage, project, notesDir } from './build-books.mjs';
import { loadElectivePractice, verifyPublisherImages } from './render-elective-practice.mjs';
import { loadManifest, paper2Delivery, publisherDelivery, verifyMaterialized } from './build/fetch-public-crops.mjs';

const json = file => JSON.parse(readFileSync(file, 'utf8'));
const db = join(project, '../paper2db/metadata');
const metadata = join(db, 'p2');
const practice = join(project, 'practice');
const reviewed = json(join(practice, 'electives.json'));
const catalog = json(join(notesDir, 'qb/data/electives.json'));
const keys = json(join(practice, 'verified-mc-keys.json'));
const layout = loadLayout();
const { pages, navigation } = layout;
const books = json(join(metadata, 'index.json')).electives.map(e => json(join(metadata, e.file)));
const hash = data => createHash('sha256').update(data).digest('hex');
const delivery = loadManifest().manifest;
const publisher = publisherDelivery(delivery, reviewed.items);
const published = new Map(delivery.elective_publisher.map(a => [a.notes_path, a]));

test('all reviewed QB scans, keys and warnings retain their source and only their approved lessons', () => {
  const digests = json(join(db, 'qb-catalog/crop-sha256.json'));
  const sources = new Map();
  for (const bank of new Set(Object.values(reviewed.items).map(q => q.bank))) {
    for (const q of json(join(db, `qb-catalog/qb/items/${bank}.json`)).items) sources.set(q.id, q);
  }
  assert.equal(catalog.qb.length, 120);
  assert.deepEqual(catalog.qb.map(q => q.id).sort(), Object.keys(reviewed.items).sort());
  for (const q of catalog.qb) {
    const row = reviewed.items[q.id], source = sources.get(q.id);
    assert.deepEqual(q.routes, reviewed.pages.filter(p => p[q.type].includes(q.id)).map(p => p.route));
    assert.deepEqual(row.sources, source.sources);
    assert.equal(row.key, source.answer.key);
    assert.ok(!Object.hasOwn(q, 'key'), q.id);
    assert.equal(row.answerSource, source.answer.source);
    assert.equal(q.marks, source.marks);
    assert.equal(q.type, source.type);
    assert.deepEqual(q.notices, row.notices);
    for (const [kind, image] of Object.entries(row.images)) {
      const scan = published.get(image.published);
      assert.equal(q[kind], scan.replaces_sha256 ? `${image.published}?v=${image.sha256}` : image.published);
      assert.equal(image.source, `paper2db/qb-web-ui-staging/qb/${source.images[kind][0]}`);
      assert.equal(digests[`qb/${source.images[kind][0]}`], image.sourceSha256);
      assert.equal(scan.sha256, image.sha256);
    }
  }
});

test('publisher delivery matches the reviewed path, owner, role, size and SHA-256 inventory', () => {
  const header = 'repository_path\titem_id\trole\tbytes\tsha256\n';
  const rows = publisher.map(a => [a.path, a.id, a.role, a.size, a.sha256].join('\t') + '\n');
  assert.equal(hash(header + rows.join('')), 'c2c9a21e9122c0dcf740b811c3fe55c119bcd63476b2aec48b123672288f661b');
  const { manifest: wrongBucket } = loadManifest();
  wrongBucket.gcs.bucket = 'unapproved';
  assert.throws(() => publisherDelivery(wrongBucket, reviewed.items), /storage location/);
  for (const corrupt of [a => a.pop(), a => a[1] = a[0], a => a[0].notes_path = '../extra.webp',
    a => a[0].sha256 = 'a'.repeat(64), a => a[0].gcs_key = a[1].gcs_key, a => delete a[0].gcs_generation,
    a => a[0].gcs_generation = '0', a => a[0].size = 0, a => a[0].md5 = '']) {
    const { manifest } = loadManifest();
    corrupt(manifest.elective_publisher);
    assert.throws(() => publisherDelivery(manifest, reviewed.items), /publisher/);
  }
});

test('the build rejects altered publisher images, extra files and unapproved answer data', () => {
  const dir = mkdtempSync(join(tmpdir(), 'elective-publication-'));
  try {
    const stem = publisher[0].notes_path;
    const fixture = [{ notes_path: stem, sha256: hash('sample') }];
    mkdirSync(join(dir, 'practice/electives/crops'), { recursive: true });
    assert.throws(() => verifyPublisherImages(fixture, dir), /Missing elective image/);
    writeFileSync(join(dir, stem), 'sample');
    verifyPublisherImages(fixture, dir);
    writeFileSync(join(dir, stem), 'different bytes');
    assert.throws(() => verifyPublisherImages(fixture, dir), /Unapproved elective image/);
    writeFileSync(join(dir, stem), 'sample');
    writeFileSync(join(dir, 'practice/electives/extra.webp'), 'not reviewed');
    assert.throws(() => verifyPublisherImages(fixture, dir), /extra\.webp/);
    cpSync(join(dir, stem), join(dir, 'dse/p2/E01/extra.png'));
    const { errors } = verifyMaterialized({ notesDir: dir });
    assert.ok(errors.includes('Unapproved Paper 2 asset: dse/p2/E01/extra.png'));
    assert.ok(errors.includes('Unapproved publisher asset: practice/electives/extra.webp'));
    assert.ok(errors.some(e => e.startsWith(`${stem}: size mismatch`)));
    assert.ok(errors.includes(`${publisher[1].notes_path}: missing`));
    cpSync(join(practice, 'electives.json'), join(dir, 'electives.json'));
    for (const invalid of [{ ...keys, E01: keys.E02 }, { E02: { ...keys.E02, 2026: keys.E02[2025] } },
      { E02: { ...keys.E02, 2025: { ...keys.E02[2025], path: 'private.png' } } }]) {
      writeFileSync(join(dir, 'verified-mc-keys.json'), JSON.stringify(invalid));
      assert.throws(() => loadElectivePractice(dir, navigation), /Only reviewed Section B/);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('one shared catalog covers all four papers, orders shared context before question parts and excludes private schemes', () => {
  assert.deepEqual(catalog, layout.electivePractice.catalog);
  assert.equal(new Set(catalog.dse.map(q => q.id)).size, 576);
  assert.equal(new Set(catalog.dse.map(q => q.canonical_id)).size, 576);
  const urls = new Set(catalog.dse.flatMap(q => q.crops.map(c => c.path)));
  assert.equal(urls.size, 589);
  assert.deepEqual(catalog.dse.filter(q => !q.routes.length).map(q => q.id), ['2018-B-MC-2.8']);
  assert.ok(!Object.hasOwn(catalog, 'schemes'));
  const approved = new Map(Object.entries(keys.E02).flatMap(([year, { mcKeys }]) =>
    [...mcKeys].map((key, i) => [`${year}-B-MC-2.${i + 1}`, key])));
  assert.equal(approved.size, 112);
  assert.deepEqual(new Map(catalog.dse.filter(q => Object.hasOwn(q, 'key')).map(q => [q.id, q.key])), approved);
  assert.doesNotMatch(JSON.stringify(catalog), /scheme\.webp|qb-web-ui-staging|\.docx|gcs_key/);
  for (const book of books) {
    const rows = catalog.dse.filter(q => q.elective === book.elective);
    assert.equal(rows.filter(q => q.type === 'mc').length, 128);
    assert.equal(rows.filter(q => q.type === 'lq').length, 16);
    for (const source of book.questions) {
      const q = rows.find(row => row.id === source.id);
      for (const key of ['type','elective','section','year','canonical_id','topic','placement','related_topics']) assert.deepEqual(q[key], source[key]);
      const routes = (source.placement === 'cross-topic' ? source.related_topics : [source.topic])
        .flatMap(topic => book.topics.find(t => t.id === topic).routes);
      assert.deepEqual(q.routes, [...new Set(routes)]);
      assert.deepEqual(q.crops.map(c => c.sourceId), [...source.context_ids, ...source.crops.map(() => q.id)]);
      assert.deepEqual(q.crops.filter(c => c.role === 'question').map(c => c.part), source.crops.map(c => c.part));
      if (source.placement !== 'single-topic') assert.ok(q.note, q.id);
    }
  }
  assert.match(catalog.dse.find(q => q.id === '2015-B-LQ-structured').note, /INCOMPLETE QUESTION/);
  const restored = catalog.dse.find(q => q.id === '2023-B-MC-2.1');
  assert.equal(restored.note, '');
  assert.deepEqual(restored.crops.map(c => [c.width, c.height]), [[1231, 353]]);
  const { manifest } = loadManifest();
  const scan = manifest.planned_electives.items.find(it => it.source_id === restored.id);
  assert.equal(scan.image_rgb_sha256, '655ed266172222e514cca34088620670ccffb8eb984a56d2ad8db9335dcf09f9');
  assert.equal(scan.encoded_sha256, '15c667f9a311f5c035b1642ba1f320a48d5e98e533a1a5cd2f93f7265bb0d5b9');
  const original = 'dse/p2/E02/2023-B-MC-2.1-1.png';
  const corrected = `${original}?v=${scan.encoded_sha256}`;
  assert.equal(restored.crops[0].path, corrected);
  assert.deepEqual([...urls].filter(url => url.includes('?')), [corrected]);
  const { assets } = paper2Delivery(manifest, metadata);
  assert.deepEqual(new Set(assets.map(a => a.notes_path)), new Set([...urls].map(url => url.split('?')[0])));
});

test('each lesson renders the complete ordered selection, scoped grading and no unapproved DSE answers', () => {
  assert.equal(reviewed.pages.length, 41);
  for (const selection of reviewed.pages) {
    const html = renderPage(pages.find(p => p.route === selection.route), layout);
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
    assert.equal(ids.length, new Set(ids).size, selection.route);
    for (const type of ['mc','lq']) {
      const deck = html.match(new RegExp(`<section[^>]*data-quiz="${type}"[^>]*>[\\s\\S]*?</section>`))?.[0];
      assert.ok(deck, `${selection.route}: missing ${type} deck`);
      assert.equal(deck.includes('data-quiz-scan-export'), type === 'mc', selection.route);
      const items = catalog.dse.filter(q => q.type === type && q.routes.includes(selection.route));
      const articles = [...deck.matchAll(/<article [^>]*id="([^"]+)"[^>]*>[\s\S]*?<\/article>/g)];
      assert.deepEqual(articles.map(m => m[1]), [...selection[type].map(id => `qb-${type}-${id}`), ...items.map(q => `paper2-${q.id}`)]);
      assert.equal(articles.filter(m => m[0].includes('quiz-slide is-current')).length, 1);
      if (selection.note) {
        const guided = articles.filter(m => m[0].includes(selection.note)).map(m => m[1]);
        assert.deepEqual(guided, type === 'lq' ? selection.lq.map(id => `qb-lq-${id}`) : [], selection.route);
        assert.equal(deck.split(selection.note).length - 1, guided.length, selection.route);
      }
      for (const id of selection[type]) {
        const row = reviewed.items[id], slide = articles.find(m => m[1] === `qb-${type}-${id}`)[0];
        assert.equal(slide.includes('data-practice-incomplete'), Boolean(row.incomplete));
        assert.equal(slide.includes('<details'), type === 'lq');
        if (type === 'mc') assert.ok(slide.includes(`data-quiz-answer="${row.key}"`));
      }
      for (const q of items) {
        const slide = articles.find(m => m[1] === `paper2-${q.id}`)[0];
        for (const ref of [/<img src="\.\.\/\.\.\/([^"]+)"/g, /<a href="\.\.\/\.\.\/([^"]+)"/g]) {
          assert.deepEqual([...slide.matchAll(ref)].map(m => m[1]), q.crops.map(c => c.path));
        }
        assert.equal(slide.match(/data-quiz-answer="([A-D])"/)?.[1], q.key, q.id);
        assert.equal(slide.includes('data-practice-scheme-gap'), !q.key, q.id);
        assert.doesNotMatch(slide, /<details/);
      }
    }
  }
  for (const map of pages.filter(p => p.type === 'map' && /^book[6-9]\//.test(p.route))) {
    const chapter = map.route.split('/').slice(0, 2).join('/');
    const html = renderPage(map, layout);
    assert.ok(html.includes(`?dse-topic=${chapter}&amp;qb-topic=${chapter}#dse`));
    assert.ok(html.includes(`?dse-topic=${chapter}&amp;qb-topic=${chapter}#qb`));
  }
});

test('bank filters follow all 14 elective chapters and navigation title edits', () => {
  const chapters = navigation.filter(n => n.kind === 'chapter' && /^book[6-9]$/.test(n.parent));
  assert.equal(chapters.length, 14);
  assert.deepEqual(Object.keys(catalog.qbTopics), chapters.map(n => n.id));
  for (const chapter of chapters) assert.equal(catalog.qbTopics[chapter.id], chapter.title);
  const first = chapters[0];
  const renamed = navigation.map(n => n === first ? { ...n, title: 'Changed chapter' } : n);
  const changed = loadElectivePractice(practice, renamed);
  assert.equal(changed.catalog.qbTopics[first.id], 'Changed chapter');
});

test('navigation controls bank link labels and both practice titles without changing lesson routes', () => {
  const { route } = reviewed.pages[0];
  const page = pages.find(p => p.route === route);
  const renamed = navigation.map(n => n.route === route ? { ...n, label: '1.7', title: 'Distance & scale' } : n);
  const electivePractice = loadElectivePractice(practice, renamed);
  assert.equal(electivePractice.catalog.lessonLabels[route], 'Book 6 · §1.7');
  for (const source of ['qb', 'dse']) {
    assert.deepEqual(electivePractice.catalog[source].map(q => q.routes), catalog[source].map(q => q.routes));
  }
  const html = renderPage(page, { ...layout, electivePractice });
  assert.deepEqual([...html.matchAll(/data-quiz-topic="([^"]+)"/g)].map(m => m[1]), ['Distance &amp; scale', 'Distance &amp; scale']);
});

test('a reviewed topic edit updates both surfaces without a second placement list', () => {
  const dir = mkdtempSync(join(tmpdir(), 'elective-routes-'));
  try {
    cpSync(metadata, dir, { recursive: true });
    const file = join(dir, 'e02_atomic_world.json'), book = json(file);
    const topic = book.topics.find(t => t.id === 'atomic-rutherford');
    const from = topic.routes[0], to = book.topics.find(t => t.id === 'atomic-spectra').routes[0];
    topic.routes = [to];
    writeFileSync(file, JSON.stringify(book));
    const changed = loadElectivePractice(practice, navigation, dir);
    const id = book.questions.find(q => q.topic === topic.id).id;
    assert.deepEqual(changed.catalog.dse.find(q => q.id === id).routes, [to]);
    assert.ok(!changed.byRoute.get(from).dse.mc.some(q => q.id === id));
    assert.ok(changed.byRoute.get(to).dse.mc.some(q => q.id === id));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('reject substituted pixels, schemes, missing parts or duplicate IDs before fetching', () => {
  for (const corrupt of [a => a[0].image_rgb_sha256 = 'a'.repeat(64), a => a[0].role = 'answer', a => a.pop(), a => a[0] = a[1]]) {
    const { manifest } = loadManifest();
    corrupt(manifest.planned_electives.items);
    assert.throws(() => paper2Delivery(manifest, metadata), /Paper 2/);
  }
});
