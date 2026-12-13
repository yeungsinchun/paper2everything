import { BOOK_PRACTICE, CATEGORIES, SOURCE_NAMES, paperName, practiceRecords, recordsForBook, filterRecords, interleaveSources } from './book-practice-data.mjs';

const root = document.querySelector('[data-practice-book]');
const notesURL = new URL('../', import.meta.url);
const byId = id => root.querySelector(`#practice-${id}`);
const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
const pageSize = 20;
let records = [], matching = [], type = '';

async function load(path) {
  const response = await fetch(new URL(path, notesURL));
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}
function marking({ answer, year }) {
  if (answer?.deleted) return element('p', 'practice-meta', 'This question was deleted from marking.');
  if (!/^[A-D]$/.test(answer?.correctOption)) return element('p', 'practice-unavailable', 'No approved key available.');
  const box = element('details', 'practice-answer');
  const official = Number(year) >= 2012 && Number(year) <= 2025;
  const label = official ? 'Correct option' : 'Derived option (not official)';
  box.append(element('summary', '', 'Check option'), element('p', '', `${label}: ${answer.correctOption}`));
  if (Number.isFinite(answer.percentage)) box.append(element('p', '', `Correct responses: ${answer.percentage}%`));
  return box;
}
// First safe row in each published image size. Three headers span a page
// break, and one reading question has an extra symbol below the tags.
const publisherTopByWidth = { 1191: 60, 900: 46 };
const publisherTopById = { PHY15011131: 421, PHY15012108: 406, PHY15022109: 417, PHY15024101: 75 };
function publisherQuestion(img, id) {
  const top = publisherTopById[id] ?? publisherTopByWidth[img.naturalWidth];
  if (!top || top >= img.naturalHeight) return null;
  const canvas = element('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight - top;
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', img.alt);
  const context = canvas.getContext('2d');
  if (!context) return null;
  context.drawImage(img, 0, -top);
  return canvas;
}
function card({ item, source, title, image }) {
  const article = element('article', 'practice-card');
  article.dataset.source = source;
  const head = element('div', 'practice-card-head');
  head.append(element('h3', '', title), element('span', 'practice-source', SOURCE_NAMES[source]));
  const topics = source === 'dse' ? item.sectionNames : [item.level];
  const marks = item.marks ? `${item.marks} ${item.marks === 1 ? 'mark' : 'marks'}` : '';
  article.append(head, element('p', 'practice-meta', [CATEGORIES[item.type], marks, ...topics].filter(Boolean).join(' · ')));
  const unavailable = () => element('p', 'practice-unavailable', 'Question image unavailable.');
  if (!image) {
    article.append(unavailable());
    return article;
  }
  const body = element('div', 'practice-images');
  const img = element('img');
  img.alt = `${title} · ${CATEGORIES[item.type]}`;
  img.loading = 'lazy';
  if (source === 'qb') {
    img.style.visibility = 'hidden';
    img.addEventListener('load', () => img.replaceWith(publisherQuestion(img, item.id) ?? unavailable()));
  }
  img.addEventListener('error', () => body.replaceWith(unavailable()));
  img.src = new URL(image, notesURL).href;
  body.append(img);
  if (source === 'dse' && item.type === 'mc') body.append(marking(item));
  article.append(body);
  return article;
}
function showMore() {
  const list = byId('results');
  const shown = list.children.length;
  list.append(...matching.slice(shown, shown + pageSize).map(card));
  const images = matching.filter(record => record.image).length;
  byId('count').textContent = `Showing ${list.children.length} of ${matching.length} · Catalog images: ${images}`;
  byId('more').hidden = list.children.length >= matching.length;
}
function update() {
  const available = filterRecords(records, {
    source: byId('source').value, topic: byId('topic').value, year: byId('year').value, query: byId('search').value,
  });
  matching = interleaveSources(type ? available.filter(record => record.item.type === type) : available);
  const list = byId('results');
  list.replaceChildren();
  showMore();
  if (!matching.length) list.append(element('p', 'practice-empty', 'No questions match these filters. Try another category or reset the filters.'));
  for (const button of byId('categories').querySelectorAll('button')) {
    const category = button.dataset.type;
    const count = category ? available.filter(record => record.item.type === category).length : available.length;
    button.querySelector('span').textContent = `${count} ${count === 1 ? 'question' : 'questions'}`;
    button.setAttribute('aria-pressed', String(category === type));
  }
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
  for (const [value, label] of [['', 'All categories'], ...Object.entries(CATEGORIES)]) {
    if (value && !records.some(record => record.item.type === value)) continue;
    const button = element('button', 'practice-category');
    button.type = 'button'; button.dataset.type = value;
    button.append(element('strong', '', label), element('span'));
    button.addEventListener('click', () => { type = value; update(); });
    byId('categories').append(button);
  }
  byId('filters').addEventListener('submit', event => event.preventDefault());
  byId('filters').addEventListener('reset', () => {
    type = ''; // Form defaults apply after the reset event.
    requestAnimationFrame(() => { sourceFields(); update(); });
  });
  const sourceFields = () => {
    const textbook = byId('source').value === 'qb';
    byId('topic').disabled = textbook || mapping.sections.length === 0;
    byId('year').disabled = textbook || years.length === 0;
    if (textbook) { byId('topic').value = ''; byId('year').value = ''; }
  };
  if (!years.length) {
    for (const field of ['source', 'topic', 'year']) byId(field).parentElement.hidden = true;
  }
  byId('source').addEventListener('change', () => {
    if (!byId('source').value) { byId('topic').value = ''; byId('year').value = ''; }
    sourceFields(); update();
  });
  for (const field of ['topic', 'year']) byId(field).addEventListener('change', () => {
    if (byId(field).value) byId('source').value = 'dse';
    update();
  });
  byId('search').addEventListener('input', update);
  byId('more').addEventListener('click', showMore);
  sourceFields();
}
async function init() {
  byId('status').textContent = 'Loading questions…';
  try {
    const book = root.dataset.practiceBook;
    const hasTopics = BOOK_PRACTICE[book].sections.length > 0;
    const [index, images, mc, lq, sections] = await Promise.all([
      load('qb/data/qb_full_index.json'), load('js/practice-images.json'),
      hasTopics ? load('qb/data/dse_mc.json') : { items: [] }, hasTopics ? load('qb/data/dse_lq.json') : { items: [] },
      hasTopics ? load('qb/data/dse_sections.json') : { sections: [] },
    ]);
    records = recordsForBook(practiceRecords({ index, images, mc, lq }), book);
    setupFilters(sections);
    const dseCount = records.filter(record => record.source === 'dse').length;
    const indexOnly = !records.some(record => record.source === 'qb' && record.image);
    const publisher = `${records.length - dseCount} publisher questions${indexOnly ? ' (index only)' : ''}`;
    byId('status').textContent = dseCount ? `${dseCount} DSE questions · ${publisher}` : publisher;
    byId('filters').hidden = false;
    update();
  } catch (error) {
    byId('status').textContent = 'Questions could not load. Reload this page to try again. The chapter notes remain available above.';
    console.error('Book practice:', error);
  }
}
if (root) init();
