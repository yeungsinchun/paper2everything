import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadManifest, paper2Delivery } from './build/fetch-public-crops.mjs';

const project = fileURLToPath(new URL('../', import.meta.url));
const metadata = join(project, existsSync(join(project, 'paper2db')) ? '.' : '..', 'paper2db/metadata/p2');
const warnings = {
  '2023-B-MC-2.1': 'The bottom edge of option D is clipped in this scan.',
  '2015-B-LQ-structured': 'INCOMPLETE QUESTION: The n = 1 energy level is missing from the diagram in part (d)(iii). Do not attempt that part from this scan.',
};

const escape = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));
const kinds = ['mc', 'lq'];
const headings = { mc: 'Multiple Choice', lq: 'Long questions' };
const slot = '<!-- elective-practice -->';

// The build copies the entire public directory, not just the files used by a lesson.
// Check both the published bytes and the absence of other practice material.
export function verifyPublisherImages(items, notes = join(project, 'notes')) {
  const prefix = 'practice/electives/crops';
  const expected = new Map();
  function include(name, path, hash) {
    if (path !== `${prefix}/${name}.webp` || !hash) throw new Error(`Invalid publisher image: ${name}`);
    expected.set(path, hash);
  }
  for (const [id, item] of Object.entries(items)) {
    if (!/^PHY\d{8}$/.test(id) || !kinds.includes(item.type)) throw new Error(`Invalid publisher question: ${id}`);
    const { stem, answer } = item.images;
    include(id, stem.published, stem.sha256);
    if (item.type === 'lq') {
      include(`${id}.ans`, answer?.published, answer?.sha256);
      if (item.supplement) include(`${id}-supplement`, item.supplement.path, item.supplement.sha256);
    } else if (answer || item.supplement || !/^[A-D]$/.test(item.key)) {
      throw new Error(`${id}: expected only a publisher MC key`);
    }
  }
  if (Object.keys(items).length !== 120 || expected.size !== 159) throw new Error('Unexpected elective publisher inventory');
  function check(dir) {
    for (const entry of readdirSync(join(notes, dir), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) { check(path); continue; }
      if (!entry.isFile() || !expected.has(path) ||
          createHash('sha256').update(readFileSync(join(notes, path))).digest('hex') !== expected.get(path)) {
        throw new Error(`Unapproved elective image: ${path}`);
      }
      expected.delete(path);
    }
  }
  check('practice/electives');
  if (expected.size) throw new Error(`Missing elective image: ${expected.keys().next().value}`);
}

export function loadElectivePractice(dir, navigation, metadataDir = metadata) {
  const manifest = JSON.parse(readFileSync(join(dir, 'electives.json'), 'utf8'));
  const schemes = JSON.parse(readFileSync(join(dir, 'verified-mc-keys.json'), 'utf8'));
  const delivery = loadManifest(join(project, 'assets/public-crops.manifest.json')).manifest;
  const { books } = paper2Delivery(delivery, metadataDir);
  if (manifest.schema !== 'paper2notes.elective-practice.v1') throw new Error('Unknown elective practice schema');
  verifyPublisherImages(manifest.items);
  const years = Object.keys(schemes.E02 ?? {});
  if (Object.keys(schemes).length !== 1 || years.length !== 14 || years.some((year, i) => {
    const record = schemes.E02[year];
    return year !== String(2012 + i) || !record || Object.keys(record).length !== 1 ||
      typeof record.mcKeys !== 'string' || !/^[A-D]{8}$/.test(record.mcKeys);
  })) throw new Error('Only reviewed Section B MC keys for 2012–2025 may be published');
  const chapters = navigation.filter(node => node.kind === 'chapter' && /^book[6-9]$/.test(node.parent));
  const qbTopics = Object.fromEntries(chapters.map(({ id, parent, label, title }) =>
    [id, `Book ${parent.slice(4)} · ${label} ${title}`]));
  const lessonLabels = {};
  const byRoute = new Map();
  const routesById = new Map(Object.keys(manifest.items).map(id => [id, []]));
  for (const selection of manifest.pages) {
    const { route, note } = selection;
    const lesson = navigation.find(node => node.kind === 'section' && node.route === route);
    const chapter = chapters.find(node => node.id === lesson?.parent);
    if (!chapter) throw new Error(`${route}: no elective lesson in navigation`);
    if (byRoute.has(route)) throw new Error(`${route}: duplicate elective practice selection`);
    const book = chapter.parent.slice(4);
    lessonLabels[route] = `Book ${book} · §${lesson.label}`;
    const record = { title: lesson.title, note, qb: { mc: [], lq: [] }, dse: { mc: [], lq: [] } };
    byRoute.set(route, record);
    for (const kind of kinds) {
      if (new Set(selection[kind]).size !== selection[kind].length) throw new Error(`${route}: duplicate ${kind} question`);
      for (const id of selection[kind]) {
        const item = manifest.items[id];
        if (!item || item.type !== kind || !item.bank.startsWith(`QB_E${Number(book) - 5}`)) {
          throw new Error(`${route}: invalid ${kind} question ${id}`);
        }
        record.qb[kind].push({ id, ...item });
        routesById.get(id).push(route);
      }
    }
  }
  const qb = Object.entries(manifest.items).sort(([a], [b]) => a.localeCompare(b)).map(([id, item]) => {
    const routes = routesById.get(id);
    if (!routes.length) throw new Error(`${id}: no reviewed lesson placement`);
    return { id, type: item.type, marks: item.marks, routes, stem: item.images.stem.published,
      ...(item.images.answer && { answer: item.images.answer.published }),
      ...(item.notices && { notices: item.notices }),
      ...(item.supplement && { supplement: { path: item.supplement.path } }),
    };
  });
  const dse = [], filters = {};
  for (const { elective, title, topics, questions } of books) {
    const byTopic = new Map(topics.map(t => [t.id, t]));
    filters[elective] = title;
    for (const topic of topics) filters[topic.id] = `${title} · ${topic.label}`;
    for (const q of questions) {
      const { id, canonical_id, year, number, label, type, section, topic, placement, related_topics, crops } = q;
      // Multi-topic questions use only reviewed links. Unclassified questions stay in the bank.
      const links = placement === 'cross-topic' ? related_topics : [topic];
      const routes = [...new Set(links.flatMap(key => byTopic.get(key).routes))];
      const note = placement === 'unclassified' ? 'Unclassified. No verified lesson placement.' :
        [placement !== 'single-topic' && placement, warnings[id], q.note].filter(Boolean).join(' · ');
      const item = { id, canonical_id, elective, section, year, number, label, type, topic, placement, related_topics, routes, crops, note };
      const key = type === 'mc' && schemes[elective]?.[year]?.mcKeys[number - 1];
      if (key) item.key = key;
      dse.push(item);
      for (const route of routes) {
        const selection = byRoute.get(route);
        if (!selection || !route.startsWith(`book${q.book}/`)) throw new Error(`${route}: no matching lesson for ${id}`);
        selection.dse[type].push(item);
      }
    }
  }
  const catalog = { schema: 'paper2notes.elective-catalog.v2', qbTopics, lessonLabels, qb, filters, dse };
  return { byRoute, catalog };
}

function paperScan(crop, caption, root) {
  const href = escape(root + crop.path);
  return `<figure class="dse-paper">
          <figcaption>${escape(caption)}</figcaption>
          <a href="${href}" target="_blank" rel="noopener"><img src="${href}" alt="${escape(caption)}" width="${crop.width}" height="${crop.height}" loading="lazy"></a>
        </figure>`;
}

function paperSlide(item, root, current) {
  const id = `paper2-${item.id}`;
  const label = `HKDSE Physics · ${item.year} Paper 2 · Section ${item.section} · ${item.label}`;
  const { key } = item;
  const stems = item.crops.map(crop => paperScan(crop, label + (crop.role === 'context' ? ' (shared information)' : crop.part > 1 ? ' (continued)' : ''), root));
  const gap = key ? '' : '<p data-practice-scheme-gap>No marking scheme is available here for this question.</p>';
  const notice = item.note ? `<p data-practice-notice>${escape(item.note)}</p>\n        ` : '';
  return `      <article ${slideState(current)} id="${escape(id)}" data-practice-source="hkdse"${key ? ` data-quiz-answer="${escape(key)}"` : ''}>
        ${notice}${stems.join('\n        ')}${gap ? `\n        ${gap}` : ''}
      </article>`;
}

function slideState(current) {
  return current ? 'class="quiz-slide is-current"' : 'class="quiz-slide" hidden';
}

function qbScan(path, caption, root, openLabel, lazy) {
  const href = escape(root + path);
  return `<figure class="dse-paper"><figcaption>${escape(caption)}</figcaption><a href="${href}" target="_blank" rel="noopener"${openLabel ? ` aria-label="${escape(openLabel)}"` : ''}><img src="${href}" alt="${escape(caption)}"${lazy ? ' loading="lazy"' : ''}></a></figure>`;
}

function qbSlide(item, root, index, guidance) {
  const { id, type, marks, key, images, notices, incomplete, supplement } = item;
  const number = index + 1, slideId = `qb-${type}-${id}`;
  const caption = `Question bank · ${type.toUpperCase()} ${number} · ${marks} marks`;
  const hint = guidance ? `\n        <p data-practice-guidance>${escape(guidance)}</p>` : '';
  const notice = notices?.stem ? `\n        <p data-practice-notice>${escape(notices.stem)}</p>` : '';
  const answer = type === 'lq' ? `
        <details class="worked" id="${escape(slideId)}-answer">
          <summary>Show answer</summary>
          <div class="worked-body">${qbScan(images.answer.published, `Marking scheme for long question ${number}`, root, 'Open marking scheme at full size', true)}</div>${notices?.answer ? `\n          <p data-practice-answer-notice>${escape(notices.answer)}</p>` : ''}${supplement ? `\n          ${qbScan(supplement.path, supplement.caption, root, '', true)}` : ''}
        </details>` : '';
  return `      <article ${slideState(index === 0)} id="${escape(slideId)}"${incomplete ? ' data-practice-incomplete' : ''}${type === 'mc' ? ` data-quiz-answer="${escape(key)}"` : ''}>${hint}${notice}
        ${qbScan(images.stem.published, caption, root, `Open question ${number} at full size`, false)}${answer}
      </article>`;
}

function deck(kind, selection, root) {
  const qb = selection.qb[kind], dse = selection.dse[kind];
  const heading = headings[kind];
  const guidance = kind === 'lq' && selection.note;
  const label = kind === 'mc' ? 'multiple-choice' : 'long-question';
  const intro = [qb.length ? `${qb.length} ${label} item${qb.length === 1 ? '' : 's'} from the question bank.` : '',
    dse.length ? `${dse.length} from HKDSE Physics Paper 2, Section ${dse[0].section}.` : '',
  ].filter(Boolean);
  if (!dse.length && !guidance) intro.push('These are not DSE past-paper questions.');
  const slides = [...qb.map((item, i) => qbSlide(item, root, i, guidance)), ...dse.map((item, i) => paperSlide(item, root, !qb.length && i === 0))];
  return `<section class="section-dse lo-quiz elective-practice" id="${kind}-quiz" aria-labelledby="${kind}-quiz-heading" data-quiz="${kind}" data-quiz-topic="${escape(selection.title)}"${kind === 'mc' ? ' data-quiz-scan-export' : ''}>
    <header><span class="sec-num">${kind.toUpperCase()}</span><h2 id="${kind}-quiz-heading">${heading}</h2></header>
    <p>${escape(intro.join(' '))}</p>
    <div class="quiz-slides">
${slides.join('\n')}
    </div>
    <div class="quiz-nav"><button type="button" data-quiz-prev>Prev</button><p class="quiz-status" aria-live="polite"></p><button type="button" data-quiz-next>Next</button></div>
  </section>`;
}

export function renderElectivePractice(content, page, root, byRoute) {
  if (page.type === 'map' && /^book[6-9]\//.test(page.route)) {
    const chapter = page.route.slice(0, -'/index.html'.length);
    const query = `?dse-topic=${chapter}&amp;qb-topic=${chapter}`;
    return `${content}\n    <p class="note"><a href="${root}qb/index.html${query}#dse">Paper 2 questions</a> · <a href="${root}qb/index.html${query}#qb">Question-bank sets</a></p>`;
  }
  const selection = byRoute.get(page.route);
  const elective = /^book[6-9]\//.test(page.route) && page.type === 'section';
  const parts = content.split(slot);
  if (!elective && !selection && parts.length === 1) return content;
  if (!elective || !selection || parts.length !== 2) throw new Error(`${page.route}: expected one reviewed elective practice selection and slot`);
  const rendered = kinds.map(kind => deck(kind, selection, root));
  return parts.join(rendered.join('\n\n  '));
}
