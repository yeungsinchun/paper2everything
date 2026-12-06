import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const escape = value => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));
const kinds = ['mc', 'lq'];
const headings = { mc: 'Multiple Choice', lq: 'Long questions' };
const slot = '<!-- elective-practice -->';

export function loadElectivePractice(dir) {
  const manifest = JSON.parse(readFileSync(join(dir, 'electives.json'), 'utf8'));
  const { atomicTopics, atomic, schemes } = JSON.parse(readFileSync(join(dir, 'atomic-world.json'), 'utf8'));
  if (manifest.schema !== 'paper2notes.elective-practice.v1') throw new Error('Unknown elective practice schema');
  const byRoute = new Map();
  const routesById = new Map(Object.keys(manifest.items).map(id => [id, []]));
  for (const selection of manifest.pages) {
    const { route, note } = selection;
    if (byRoute.has(route)) throw new Error(`${route}: duplicate elective practice selection`);
    const record = { note, qb: { mc: [], lq: [] }, atomic: { mc: [], lq: [] } };
    byRoute.set(route, record);
    for (const kind of kinds) {
      if (new Set(selection[kind]).size !== selection[kind].length) throw new Error(`${route}: duplicate ${kind} question`);
      for (const id of selection[kind]) {
        const item = manifest.items[id];
        if (!item || item.type !== kind || !item.bank.startsWith(`QB_E${Number(route[4]) - 5}`)) {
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
    for (const route of routes) {
      if (!manifest.qbTopics[route.split('/').slice(0, 2).join('/')]) throw new Error(`${route}: missing QB topic label`);
    }
    return { id, type: item.type, marks: item.marks, routes, stem: item.images.stem.published,
      ...(item.images.answer && { answer: item.images.answer.published }),
      ...(item.notices && { notices: item.notices }),
      ...(item.supplement && { supplement: { path: item.supplement.path } }),
    };
  });
  for (const item of atomic) {
    for (const route of item.routes) {
      const selection = byRoute.get(route);
      if (!selection) throw new Error(`${route}: no elective lesson for ${item.id}`);
      selection.atomic[item.type].push({ ...item, scheme: schemes[item.year] });
    }
  }
  const catalog = { schema: 'paper2notes.elective-catalog.v1', qbTopics: manifest.qbTopics, qb, atomicTopics, atomic, schemes };
  return { byRoute, catalog };
}

function atomicScan(crop, caption, root) {
  const href = escape(root + crop.path);
  return `<figure class="dse-paper">
          <figcaption>${escape(caption)}</figcaption>
          <a href="${href}" target="_blank" rel="noopener"><img src="${href}" alt="${escape(caption)}" width="${crop.width}" height="${crop.height}" loading="lazy"></a>
        </figure>`;
}

function atomicSlide(item, root, current) {
  const id = `atomic-world-${item.id}`;
  const label = `HKDSE Physics · ${item.year} Paper 2 · Section B · ${item.label}`;
  const key = item.type === 'mc' && item.scheme?.mcKeys[item.number - 1];
  const stems = item.crops.map((crop, index) => atomicScan(crop, label + (index ? ' (continued)' : ''), root));
  const answer = item.type === 'lq' && item.scheme ? `
        <details class="worked" id="${id}-answer">
          <summary>Show marking scheme</summary>
          <div class="worked-body">${atomicScan(item.scheme.crop, `${item.year} Section B marking scheme`, root)}</div>
        </details>` : '';
  const gap = item.scheme ? '' : '<p>No marking scheme is available here for this paper.</p>';
  const notice = item.note ? `<p data-practice-notice>${escape(item.note)}</p>\n        ` : '';
  return `      <article ${slideState(current)} id="${escape(id)}" data-practice-source="hkdse"${key ? ` data-quiz-answer="${escape(key)}"` : ''}>
        ${notice}${stems.join('\n        ')}${answer}${gap ? `\n        ${gap}` : ''}
      </article>`;
}

function slideState(current) {
  return current ? 'class="quiz-slide is-current"' : 'class="quiz-slide" hidden';
}

function qbScan(path, caption, root, openLabel, lazy) {
  const href = escape(root + path);
  return `<figure class="dse-paper"><figcaption>${escape(caption)}</figcaption><a href="${href}" target="_blank" rel="noopener"${openLabel ? ` aria-label="${escape(openLabel)}"` : ''}><img src="${href}" alt="${escape(caption)}"${lazy ? ' loading="lazy"' : ''}></a></figure>`;
}

function qbSlide(item, root, index, topic) {
  const { id, type, marks, key, images, notices, incomplete, supplement, sources } = item;
  const number = index + 1, slideId = `qb-${type}-${id}`;
  const caption = `Question bank · ${type.toUpperCase()} ${number} · ${marks} marks`;
  const notice = notices?.stem ? `\n        <p data-practice-notice>${escape(notices.stem)}</p>` : '';
  const answer = type === 'lq' ? `
        <details class="worked" id="${escape(slideId)}-answer">
          <summary>Show answer</summary>
          <div class="worked-body">${qbScan(images.answer.published, `Marking scheme for long question ${number}`, root, 'Open marking scheme at full size', true)}</div>${notices?.answer ? `\n          <p>${escape(notices.answer)}</p>` : ''}${supplement ? `\n          ${qbScan(supplement.path, supplement.caption, root, '', true)}` : ''}
        </details>` : '';
  const provenance = sources.map(source => `${source.file}, page ${source.pages.join(', ')}`).join('; ');
  return `      <!-- Source: ${escape(id)}; ${escape(provenance)}. Mapping: ${escape(topic)}. -->
      <article ${slideState(index === 0)} id="${escape(slideId)}"${incomplete ? ' data-practice-incomplete' : ''}${type === 'mc' ? ` data-quiz-answer="${escape(key)}"` : ''}>${notice}
        ${qbScan(images.stem.published, caption, root, `Open question ${number} at full size`, false)}${answer}
      </article>`;
}

function deck(kind, topic, selection, root, exportSheet) {
  const qb = selection.qb[kind], atomic = selection.atomic[kind];
  const heading = headings[kind];
  if (!qb.length && !atomic.length) {
    if (!selection.note) throw new Error(`${topic}: missing ${kind} source-gap note`);
    return `<p class="tip" data-practice-gap><span class="tag">${heading}</span>${escape(selection.note)}</p>`;
  }
  const label = kind === 'mc' ? 'multiple-choice' : 'long-question';
  const intro = [qb.length ? `${qb.length} ${label} item${qb.length === 1 ? '' : 's'} from the question bank.` : '',
    atomic.length ? `${atomic.length} from HKDSE Physics Paper 2, Section B.` : '',
    kind === 'lq' && selection.note ? selection.note : '',
  ].filter(Boolean);
  if (!atomic.length && !(kind === 'lq' && selection.note)) intro.push('These are not DSE past-paper questions.');
  const slides = [...qb.map((item, i) => qbSlide(item, root, i, topic)), ...atomic.map((item, i) => atomicSlide(item, root, !qb.length && i === 0))];
  return `<section class="section-dse lo-quiz elective-practice" id="${kind}-quiz" aria-labelledby="${kind}-quiz-heading" data-quiz="${kind}" data-quiz-topic="${escape(topic)}"${exportSheet ? ' data-quiz-scan-export' : ''}>
    <header><span class="sec-num">${kind.toUpperCase()}</span><h2 id="${kind}-quiz-heading">${heading}</h2></header>
    <p>${escape(intro.join(' '))}</p>
    <div class="quiz-slides">
${slides.join('\n')}
    </div>
    <div class="quiz-nav"><button type="button" data-quiz-prev>Prev</button><p class="quiz-status" aria-live="polite"></p><button type="button" data-quiz-next>Next</button></div>
  </section>`;
}

export function renderElectivePractice(content, page, root, byRoute) {
  const selection = byRoute.get(page.route);
  const elective = /^book[6-9]\//.test(page.route) && page.type === 'section';
  const parts = content.split(slot);
  if (!elective && !selection && parts.length === 1) return content;
  if (!elective || !selection || parts.length !== 2) throw new Error(`${page.route}: expected one reviewed elective practice selection and slot`);
  const topic = page.title.replace(/^\d+\.\d+\s+/, '').replace(/ · Book \d+$/, '');
  const mcAvailable = selection.qb.mc.length || selection.atomic.mc.length;
  const rendered = [deck('mc', topic, selection, root, Boolean(mcAvailable)), deck('lq', topic, selection, root, !mcAvailable)];
  return parts.join(rendered.join('\n\n  '));
}
