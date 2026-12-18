import { BOOK_PRACTICE, CATEGORIES, SOURCE_NAMES, levelName, paperName, practiceRecords, recordsForBook, filterRecords, interleaveSources } from './book-practice-data.mjs';
import { element, button, filterChips, pager } from './book-practice-controls.mjs';

const root = document.querySelector('[data-practice-book]');
const notesURL = new URL('../', import.meta.url);
const byId = id => root.querySelector(`#practice-${id}`);
const pageSize = 20;
let records = [], type = '', imagesOnly = false, publisherImages = false;

async function load(path) {
  const response = await fetch(new URL(path, notesURL));
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}
function marking(answer) {
  if (answer?.deleted) return element('p', 'practice-meta', 'This question was deleted from marking.');
  const option = answer?.correctOption ?? answer?.derivedOption;
  if (!/^[A-D]$/.test(option)) return element('p', 'practice-unavailable', 'No approved key available.');
  const box = element('details', 'practice-answer');
  const label = answer.correctOption ? 'Correct option' : 'Derived option (not official)';
  box.append(element('summary', '', 'Check option'), element('p', '', `${label}: ${option}`));
  if (Number.isFinite(answer.percentage)) box.append(element('p', '', `Correct responses: ${answer.percentage}%`));
  return box;
}
// Book 5 predates the manifest's per-scan bounds. Its split headers and
// one reading question need exceptions to the common header sizes.
const publisherTopByWidth = { 1191: 60, 900: 46 };
const publisherTopById = { PHY15011131: 421, PHY15012108: 406, PHY15022109: 417, PHY15024101: 75 };
function publisherScan(img, rows) {
  const { naturalWidth: width, naturalHeight: height } = img;
  if (!Array.isArray(rows) || !rows.length || rows.some((row, i) =>
    !Number.isInteger(row) || row <= (rows[i - 1] ?? 0) || row > height || (i % 2 === 0 && row === height))) return null;
  const strips = [];
  for (let i = 0; i < rows.length; i += 2) strips.push([rows[i], (rows[i + 1] ?? height) - rows[i]]);
  const canvas = element('canvas');
  canvas.width = width;
  canvas.height = strips.reduce((sum, [, size]) => sum + size, 0);
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', img.alt);
  const context = canvas.getContext('2d');
  if (!context) return null;
  let y = 0;
  for (const [top, size] of strips) {
    context.drawImage(img, 0, top, width, size, 0, y, width, size);
    y += size;
  }
  return canvas;
}
function marks(item) {
  return item.marks ? `${item.marks} ${item.marks === 1 ? 'mark' : 'marks'}` : '';
}
function answerDetails(scan, alt) {
  const details = element('details', 'practice-answer');
  const img = element('img');
  img.alt = `${alt} · Answer`;
  img.loading = 'lazy';
  img.style.visibility = 'hidden';
  const unavailable = () => element('p', 'practice-unavailable', 'Answer image unavailable.');
  img.addEventListener('load', () => img.replaceWith(publisherScan(img, scan.rows) ?? unavailable()));
  img.addEventListener('error', () => img.replaceWith(unavailable()));
  details.append(element('summary', '', 'Check answer'), img);
  img.src = new URL(scan.path, notesURL).href;
  return details;
}
function card({ item, source, title, image, rows, answerScan }) {
  const article = element('article', 'practice-card');
  article.dataset.source = source;
  const head = element('div', 'practice-card-head');
  head.append(element('h3', '', title), element('span', 'practice-source', SOURCE_NAMES[source]));
  const topics = source === 'dse' ? item.sectionNames : [levelName(item.level)];
  article.append(head, element('p', 'practice-meta', [CATEGORIES[item.type], marks(item), ...topics].filter(Boolean).join(' · ')));
  const unavailable = () => element('p', 'practice-unavailable', 'Question image unavailable.');
  if (!image) {
    article.append(source === 'qb' && !publisherImages ? element('p', 'practice-index', 'Index only') : unavailable());
    return article;
  }
  const body = element('div', 'practice-images');
  const img = element('img');
  img.alt = `${title} · ${CATEGORIES[item.type]}`;
  img.loading = 'lazy';
  if (source === 'qb') {
    img.style.visibility = 'hidden';
    img.addEventListener('load', () => {
      const bounds = rows ?? (item.book === '5' ? [publisherTopById[item.id] ?? publisherTopByWidth[img.naturalWidth]] : []);
      const scan = publisherScan(img, bounds);
      if (scan) img.replaceWith(scan);
      else body.replaceWith(unavailable());
    });
  }
  img.addEventListener('error', () => body.replaceWith(unavailable()));
  body.append(img);
  if (source === 'dse' && item.type === 'mc') {
    const answer = marking(item.answer);
    answer.hidden = true;
    img.addEventListener('load', () => { answer.hidden = false; });
    body.append(answer);
  } else if (answerScan) {
    body.append(answerDetails(answerScan, img.alt));
  }
  img.src = new URL(image, notesURL).href;
  article.append(body);
  return article;
}

function group(entries) {
  const article = element('article', 'practice-card practice-group');
  article.dataset.source = 'qb';
  const details = element('details');
  const summary = element('summary');
  const label = element('span');
  label.append(element('strong', '', entries[0].title), element('span', 'practice-meta',
    `${SOURCE_NAMES.qb} · ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`));
  summary.append(label, element('span', 'practice-expand', 'See entries'), element('span', 'practice-collapse', 'Hide entries'));
  const list = element('ol', 'practice-entries');
  const controls = element('div', 'browse-pager');
  function show(page) {
    list.start = page * pageSize + 1;
    list.replaceChildren(...entries.slice(list.start - 1, list.start - 1 + pageSize).map(({ item }) => {
      const row = element('li');
      const entry = element('div');
      entry.append(element('span', '', CATEGORIES[item.type]), element('span', 'practice-meta', `${levelName(item.level)} · ${marks(item)}`));
      row.append(entry);
      return row;
    }));
    pager(controls, page, Math.ceil(entries.length / pageSize), next => {
      show(next);
      summary.focus();
      summary.scrollIntoView({ block: 'start' });
    });
  }
  show(0);
  details.append(summary, list, controls);
  article.append(details);
  return article;
}

function render(matches) {
  const list = byId('results');
  const count = byId('count');
  const pages = byId('pages');
  const images = matches.filter(r => r.image).length;
  pages.replaceChildren();
  if (!matches.length) {
    count.textContent = '0 matches';
    const empty = element('div', 'practice-empty', 'No questions match these filters.');
    empty.append(button('Reset filters', () => clear()));
    list.replaceChildren(empty);
    return;
  }
  if (!publisherImages && matches.every(r => r.source === 'qb')) {
    const groups = new Map();
    for (const record of matches) {
      const key = record.item.bank;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(record);
    }
    count.textContent = `${matches.length} ${matches.length === 1 ? 'entry' : 'entries'} · ${groups.size} ${groups.size === 1 ? 'chapter' : 'chapters'} · Index only`;
    list.replaceChildren(...Array.from(groups.values(), group));
    return;
  }
  function show(page) {
    const start = page * pageSize;
    const cards = matches.slice(start, start + pageSize).map(card);
    list.replaceChildren(...cards);
    const shown = page ? `${start + 1}–${start + cards.length}` : cards.length;
    count.textContent = `Showing ${shown} of ${matches.length} · Catalog images: ${images}`;
    pager(pages, page, Math.ceil(matches.length / pageSize), next => {
      show(next);
      list.focus();
      list.scrollIntoView({ block: 'start' });
    });
  }
  show(0);
}

function clear(key) {
  if (!key || key === 'type') type = '';
  if (!key || key === 'images') imagesOnly = false;
  for (const field of ['source', 'topic', 'year', 'search']) {
    if (!key || key === field || (key === 'source' && field !== 'search')) byId(field).value = '';
  }
  update();
  byId('toggle').focus();
}

function update() {
  const source = byId('source').value, year = byId('year').value, topic = byId('topic').value;
  const query = byId('search').value;
  byId('topic').disabled = byId('year').disabled = source === 'qb';
  byId('images').setAttribute('aria-pressed', String(imagesOnly));
  const available = filterRecords(records, { source, topic, year, query, imagesOnly });
  for (const tile of byId('categories').querySelectorAll('button')) {
    const category = tile.dataset.type;
    const items = category ? available.filter(record => record.item.type === category) : available;
    const images = items.filter(r => r.image).length;
    tile.querySelector('span').textContent = items.length.toLocaleString('en-US');
    const indexOnly = !publisherImages && items.every(r => r.source === 'qb');
    tile.querySelector('small').textContent = !items.length ? 'No matches' : indexOnly ? 'Index only' : `${images} with images`;
    tile.setAttribute('aria-pressed', String(category === type));
  }
  filterChips(byId('active'), {
    type: CATEGORIES[type], source: SOURCE_NAMES[source], topic: topic && byId('topic').selectedOptions[0].textContent,
    year: paperName(year), search: query.trim(), images: imagesOnly && 'With images',
  }, clear);
  render(interleaveSources(type ? available.filter(record => record.item.type === type) : available));
}
function options(select, items) {
  for (const [value, label] of items) {
    const option = element('option', '', label); option.value = value; select.append(option);
  }
}
function setupFilters(sections) {
  const mapping = BOOK_PRACTICE[root.dataset.practiceBook];
  options(byId('source'), Object.entries(SOURCE_NAMES));
  options(byId('topic'), sections.sections.filter(section => mapping.sections.includes(section.number))
    .map(section => [String(section.number), section.name]));
  const years = [...new Set(records.filter(record => record.source === 'dse').map(record => record.item.year))].sort();
  options(byId('year'), years.map(year => [year, paperName(year)]));
  for (const [value, label] of [['', 'All'], ...Object.entries(CATEGORIES)]) {
    if (value && !records.some(record => record.item.type === value)) continue;
    const tile = button('', () => { type = value; update(); }, 'practice-category');
    tile.dataset.type = value;
    tile.append(element('strong', '', label), element('span', 'p2n-num'), element('small'));
    byId('categories').append(tile);
  }
  const filters = byId('filters'), toggle = byId('toggle');
  function reveal(show) {
    filters.hidden = !show;
    toggle.setAttribute('aria-expanded', String(show));
    toggle.textContent = show ? 'Close filters' : 'Filters';
  }
  toggle.addEventListener('click', () => reveal(filters.hidden));
  filters.addEventListener('submit', event => event.preventDefault());
  filters.addEventListener('keydown', event => {
    if (event.key === 'Escape') { reveal(false); toggle.focus(); }
  });
  if (!years.length) {
    for (const field of ['source', 'topic', 'year']) byId(field).parentElement.hidden = true;
  } else if (new URLSearchParams(document.location.search).get('source') === 'qb') {
    byId('source').value = 'qb';
  }
  byId('images').hidden = !records.some(record => record.image);
  byId('images').addEventListener('click', () => { imagesOnly = !imagesOnly; update(); });
  byId('source').addEventListener('change', () => {
    if (byId('source').value !== 'dse') { byId('topic').value = ''; byId('year').value = ''; }
    update();
  });
  for (const field of ['topic', 'year']) byId(field).addEventListener('change', () => {
    if (byId(field).value) byId('source').value = 'dse';
    update();
  });
  byId('search').addEventListener('input', update);
}
async function init() {
  byId('status').textContent = 'Loading questions…';
  try {
    const book = root.dataset.practiceBook;
    const hasTopics = BOOK_PRACTICE[book].sections.length > 0;
    const [index, images, mc, lq, sections] = await Promise.all([
      load('qb/data/qb_full_index.json'), hasTopics ? load('js/practice-images.json') : { qb: {}, dse: {} },
      hasTopics ? load('qb/data/dse_mc.json') : { items: [] }, hasTopics ? load('qb/data/dse_lq.json') : { items: [] },
      hasTopics ? load('qb/data/dse_sections.json') : { sections: [] },
    ]);
    records = recordsForBook(practiceRecords({ index, images, mc, lq }), book);
    setupFilters(sections);
    const dseCount = records.filter(record => record.source === 'dse').length;
    publisherImages = records.some(record => record.source === 'qb' && record.image);
    const publisher = `${records.length - dseCount} publisher questions${publisherImages ? '' : ' (index only)'}`;
    byId('status').textContent = dseCount ? `${dseCount} DSE questions · ${publisher}` : publisher;
    byId('tools').hidden = false;
    update();
  } catch (error) {
    byId('status').textContent = 'Questions could not load. Reload this page to try again. Use the contents link to return to the notes.';
    console.error('Book practice:', error);
  }
}
if (root) init();
