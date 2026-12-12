import { BOOK_PRACTICE, CATEGORIES, SOURCE_NAMES, practiceRecords, recordsForBook, filterRecords, questionImages, answerImages, assetURL } from './book-practice-data.mjs';

const root = document.querySelector('[data-practice-book]');
const storeURL = new URL('../qb/', import.meta.url);
const byId = id => root.querySelector(`#practice-${id}`);
const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};
const pageSize = 20;
let records = [], type = '', shown = pageSize;

async function load(name) {
  const response = await fetch(new URL(`data/${name}.json`, storeURL));
  if (!response.ok) throw new Error(`${name}: ${response.status}`);
  return response.json();
}
function imageNodes(paths, label) {
  const box = element('div', 'practice-images');
  for (const path of paths) {
    const url = assetURL(path, storeURL);
    if (!url) continue;
    const image = element('img');
    image.src = url; image.alt = label; image.loading = 'lazy';
    image.addEventListener('error', () => image.replaceWith(element('p', 'practice-unavailable', 'This image is unavailable.')));
    box.append(image);
  }
  return box;
}
function answerNode(record) {
  const { item, source } = record;
  const box = element('details', 'practice-answer');
  box.append(element('summary', '', 'Answer and notes'));
  const content = element('div', 'practice-answer-body');
  const answer = item.answer;
  if (source === 'dse') {
    if (answer?.deleted) content.append(element('p', '', 'This question was deleted from marking.'));
    else if (answer?.correctOption) {
      content.append(element('p', '', `Answer: ${answer.correctOption}`));
      if (answer.percentage != null) content.append(element('p', '', `Correct responses: ${answer.percentage}%`));
    } else content.append(element('p', 'practice-unavailable', 'An answer is not published with this record.'));
    if (item.performance) content.append(element('p', 'practice-text', item.performance));
  } else {
    const images = answerImages(record);
    if (images.length) content.append(imageNodes(images, `${item.id} answer`));
    if (answer?.key) content.append(element('p', '', `Answer: ${answer.key}`));
    if (answer?.worked) content.append(element('p', 'practice-text', answer.worked));
    if (!images.length && !answer?.key && !answer?.worked) content.append(element('p', 'practice-unavailable', 'An answer is not published with this record.'));
  }
  box.append(content);
  return box;
}
function card(record) {
  const { item, source } = record;
  const article = element('article', 'practice-card');
  article.dataset.questionId = item.id;
  article.dataset.source = source;
  const head = element('div', 'practice-card-head');
  const title = source === 'dse' ? `${item.year.toUpperCase()} · Q${item.question}` : item.id;
  head.append(element('h3', '', title), element('span', 'practice-source', SOURCE_NAMES[source]));
  const topics = source === 'dse' ? item.sectionNames : [`Publisher chapter ${Number(item.chapter)}`, item.level];
  const marks = item.marks ? `${item.marks} ${item.marks === 1 ? 'mark' : 'marks'}` : '';
  article.append(head, element('p', 'practice-meta', [CATEGORIES[item.type], marks, ...topics].filter(Boolean).join(' · ')));
  const images = questionImages(record);
  if (images.length) article.append(imageNodes(images, `${title} question`));
  else {
    article.append(element('p', 'practice-unavailable', record.full ? 'Question image not published.' : 'Full question not published.'));
    const text = item.stem?.text || item.statementPreview;
    if (text) article.append(element('p', 'practice-text', text));
  }
  if (record.full) article.append(answerNode(record));
  return article;
}
function criteria() {
  return { source: byId('source').value, type, topic: byId('topic').value, year: byId('year').value, query: byId('search').value };
}
function updateCount(matching) {
  const images = matching.filter(record => questionImages(record).length).length;
  byId('count').textContent = `Showing ${Math.min(shown, matching.length)} of ${matching.length} · ${images} with images`;
  byId('more').hidden = shown >= matching.length;
}
function render() {
  const available = filterRecords(records, { ...criteria(), type: '' });
  const matching = type ? filterRecords(available, { type }) : available;
  updateCount(matching);
  const list = byId('results');
  list.replaceChildren(...matching.slice(0, shown).map(card));
  if (!matching.length) list.append(element('p', 'practice-empty', 'No questions match these filters. Try another category or reset the filters.'));
  for (const button of byId('categories').querySelectorAll('button')) {
    const category = button.dataset.type;
    const count = category ? available.filter(record => record.item.type === category).length : available.length;
    button.querySelector('span').textContent = `${count} ${count === 1 ? 'question' : 'questions'}`;
    button.setAttribute('aria-pressed', String(category === type));
  }
}
function update() { shown = pageSize; render(); }
function options(select, items) {
  for (const [value, label] of items) {
    const option = element('option', '', label); option.value = value; select.append(option);
  }
}
function setupFilters(sections) {
  const mapping = BOOK_PRACTICE[root.dataset.practiceBook];
  options(byId('topic'), sections.sections.filter(section => mapping.sections.includes(section.number))
    .map(section => [String(section.number), section.name]));
  const years = [...new Set(records.filter(record => record.source === 'dse').map(record => record.item.year))].sort();
  options(byId('year'), years.map(year => [year, year === 'pp' ? 'Practice paper' : year === 'sap' ? 'Sample paper' : year]));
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
  byId('more').addEventListener('click', () => {
    const matches = filterRecords(records, criteria());
    byId('results').append(...matches.slice(shown, shown + pageSize).map(card));
    shown += pageSize;
    updateCount(matches);
  });
  sourceFields();
}
async function init() {
  byId('status').textContent = 'Loading questions…';
  try {
    const book = root.dataset.practiceBook;
    const hasTopics = BOOK_PRACTICE[book].sections.length > 0;
    const [index, full, mc, lq, sections, deployed] = await Promise.all([
      load('qb_full_index'), book === 'book5' ? load('qb_book5') : { items: [] },
      hasTopics ? load('dse_mc') : { items: [] }, hasTopics ? load('dse_lq') : { items: [] },
      hasTopics ? load('dse_sections') : { sections: [] }, load('qb_deployed'),
    ]);
    records = recordsForBook(practiceRecords({ index, full, mc, lq, deployed }), book);
    setupFilters(sections);
    const dseCount = records.filter(record => record.source === 'dse').length;
    const topicCount = records.length - dseCount;
    const publisher = `${topicCount} publisher questions${full.items.length ? '' : ' (index only)'}`;
    byId('status').textContent = dseCount ? `${dseCount} DSE past-paper questions · ${publisher}` : publisher;
    byId('filters').hidden = false;
    render();
  } catch (error) {
    byId('status').textContent = 'Questions could not load. Reload this page to try again. The chapter notes remain available above.';
    console.error('Book practice:', error);
  }
}
if (root) init();
