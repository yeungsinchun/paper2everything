import { BOOK_PRACTICE, CATEGORIES, bankScope, chapterTitles, levelName, paperName, publisherCatalog } from '../../js/book-practice-data.mjs';
import { element, button, filterChips, pager, publisherScan, restorePosition } from '../../js/book-practice-controls.mjs';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const query = new URLSearchParams(location.search);
const book = Object.hasOwn(BOOK_PRACTICE, query.get('book')) ? query.get('book') : '';
// Keep even the largest elective (144 past-paper questions) together when scoped.
const pageSize = 150;
const selected = new Set();
const selectionKey = 'paper2notes:bank-selection';
let questionNotes;

async function fetchJSON(file) {
  const response = await fetch(`${file}.json`);
  if (!response.ok) throw new Error(`${file}: ${response.status}`);
  return response.json();
}

function setupScope() {
  const scope = $('qb-book');
  for (const id of Object.keys(BOOK_PRACTICE)) scope.add(new Option(`Book ${id.slice(4)}`, id));
  scope.value = book;
  const heading = document.querySelector('.browse-heading');
  if (book) {
    const { title, icon } = BOOK_PRACTICE[book];
    heading.dataset.book = book;
    heading.querySelector('.p2n-icon').dataset.ic = icon;
    $('qb-subject').textContent = `Book ${book.slice(4)} · ${title}`;
  }
  const from = book || query.get('from');
  if (Object.hasOwn(BOOK_PRACTICE, from)) {
    $('qb-practice').href = `${from}.html`;
    $('qb-practice').textContent = `Book ${from.slice(4)} practice →`;
    $('qb-practice').hidden = false;
  }
  scope.addEventListener('change', () => {
    const target = new URL(location.pathname, location.origin);
    if (scope.value) target.searchParams.set('book', scope.value);
    else if (book) target.searchParams.set('from', book);
    target.hash = $('qb').hidden ? 'dse' : 'qb';
    location.assign(target);
  });
  const tabs = document.querySelectorAll('.qb-tabs a');
  function showSource() {
    const target = $(location.hash.slice(1));
    const publisher = $('qb').contains(target) ||
      (!location.hash && query.has('qb-topic') && !query.has('dse-topic'));
    $('dse').hidden = publisher;
    $('qb').hidden = !publisher;
    for (const tab of tabs) {
      if (tab.hash === (publisher ? '#qb' : '#dse')) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    }
    $(publisher ? 'qb' : 'dse').querySelector('.qb-store-head').before($('selection-summary'));
  }
  // Source links target a hidden grid. The browser cannot restore that
  // fragment's reading position until showSource makes its rows visible.
  if (!history.state) history.replaceState({ bankBack: false }, '');
  document.addEventListener('click', event => {
    if (event.target.closest('a[href="#qb"], a[href="#dse"]')) {
      history.replaceState({ ...history.state, scroll: scrollY }, '');
    }
  }, true);
  window.addEventListener('hashchange', () => {
    showSource();
    if (!history.state) history.replaceState({ bankBack: true }, '');
    if (location.hash === '#qb' || location.hash === '#dse' || !location.hash) {
      window.scrollTo({ top: history.state.scroll || 0, behavior: 'instant' });
    }
  });
  showSource();
}

function updateSelection() {
  const ids = [...selected];
  const dse = ids.filter(id => id.startsWith('dse:')).length;
  $('sel-count').textContent = `${ids.length} selected`;
  $('sel-split').textContent = `DSE ${dse} · QB ${ids.length - dse}`;
  $('selection-summary').hidden = !ids.length;
  $('export-selection').textContent = 'Copy IDs';
  try {
    if (ids.length) sessionStorage.setItem(selectionKey, JSON.stringify(ids));
    else sessionStorage.removeItem(selectionKey);
  } catch { /* The in-memory set still works when tab storage is blocked. */ }
}

function setupSelection(catalog) {
  const valid = new Set(Object.entries(catalog).flatMap(([source, items]) => items.map(it => `${source}:${it.id}`)));
  function restore() {
    let ids;
    try { ids = JSON.parse(sessionStorage.getItem(selectionKey) || '[]'); }
    catch { return; }
    selected.clear();
    if (Array.isArray(ids)) for (const id of ids) if (valid.has(id)) selected.add(id);
    document.querySelectorAll('.qb-pick input').forEach(input => { input.checked = selected.has(input.dataset.id); });
    updateSelection();
  }
  restore();
  window.addEventListener('pageshow', event => { if (event.persisted) restore(); });
  $('clear-selection').addEventListener('click', () => {
    selected.clear();
    document.querySelectorAll('.qb-pick input').forEach(input => { input.checked = false; });
    updateSelection();
    document.querySelector('[data-nav=filters], .qb-store:not([hidden]) input[type="search"]').focus();
  });
  $('export-selection').addEventListener('click', async () => {
    const text = [...selected].join('\n');
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      $('export-selection').textContent = 'Copied';
      setTimeout(() => { $('export-selection').textContent = 'Copy IDs'; }, 1600);
    } catch { window.prompt('Copy IDs:', text); }
  });
}

function tag(text, kind = '') {
  return `<span class="qb-tag ${kind && `qb-tag--${kind}`}">${esc(text)}</span>`;
}
function figure(src, alt, crop) {
  if (!src) return '<div class="qb-fig-miss">Question image unavailable.</div>';
  const size = crop ? ` width="${esc(crop.width)}" height="${esc(crop.height)}"` : '';
  return `<div class="qb-fig"><a href="${esc(src)}" target="_blank" rel="noopener" aria-label="Open ${esc(alt)} at full size"><img src="${esc(src)}" alt="${esc(alt)}"${size} loading="lazy"></a></div>`;
}
function scanLink(path, text) {
  return `<a href="../${esc(path)}" target="_blank" rel="noopener">${text}</a>`;
}
function details(it, source, lessons) {
  if (!it.routes) {
    const image = source === 'qb' ? it.image && `../${it.image}` : it.hasCrop && it.image;
    return figure(image, `${it.id} question`);
  }
  const links = it.routes.map(route => `<a href="../${esc(route)}">${esc(lessons[route])}</a>`);
  const scans = it.elective ? it.crops.map(crop =>
    figure(`../${crop.path}`, `${crop.sourceId} ${crop.role} part ${crop.part}`, crop)).join('') : figure(`../${it.stem}`, `${it.id} question`);
  const notices = it.elective ? [esc(it.note), ...links, !it.key && 'No marking scheme available here.'] : [
    esc(it.notices?.stem), ...links, it.answer && scanLink(it.answer, 'Open marking scheme'),
    esc(it.notices?.answer),
  ];
  return `${scans}<div class="qb-card-note">${notices.filter(Boolean).join(' · ')}</div>`;
}

function row({ it, title, topic }, source, lessons) {
  const card = element('article', 'qb-card');
  const id = `${source}:${it.id}`;
  Object.assign(card.dataset, { corpus: source, itemId: it.id, kind: it.type });
  const chips = [tag(it.type.toUpperCase())];
  if (it.elective) chips.push(tag(`Paper 2 · ${it.section}`));
  if (it.crops?.length > 1) chips.push(tag(`${it.crops.length} scans`));
  if (it.level) chips.push(tag(levelName(it.level)));
  if (source === 'dse' && it.type === 'mc') {
    const key = it.elective ? it.key : it.answer.correctOption;
    const percentage = it.answer?.percentage;
    if (it.answer?.deleted) chips.push(tag('Deleted', 'sun'));
    else if (key) chips.push(tag(percentage != null ? `${key} · ${percentage}%` : key, 'ok'));
  }
  if (it.marks) chips.push(tag(`${it.marks} m`, 'sun'));
  card.innerHTML = `<div class="qb-card-head">
    <div class="qb-caption"><h3 class="qb-card-id"><button type="button" class="qb-open" aria-expanded="false" aria-controls="scan-${esc(id)}" aria-label="${esc([title, CATEGORIES[it.type], topic].join(', '))}">${esc(title)}</button></h3><span class="qb-topic">${esc(topic)}</span></div>
    <div class="qb-card-chips">${chips.join('')}</div>
    <label class="qb-pick"><input type="checkbox" data-id="${esc(id)}" aria-label="Select ${esc(it.id)}">Select</label>
    <span class="p2n-icon qb-chevron" data-ic="chevron-right" aria-hidden="true"></span>
  </div><div class="qb-scans" id="scan-${esc(id)}">${details(it, source, lessons)}</div>`;
  const input = card.querySelector('input');
  input.checked = selected.has(id);
  input.addEventListener('change', () => {
    if (input.checked) selected.add(id); else selected.delete(id);
    updateSelection();
  });
  const open = card.querySelector('.qb-open');
  function expand(value) {
    const dismiss = card.querySelector('.question-notes-close');
    if (!value && dismiss) {
      dismiss.click();
      open.focus();
    }
    open.setAttribute('aria-expanded', String(value));
  }
  open.addEventListener('click', () => expand(open.getAttribute('aria-expanded') !== 'true'));
  card.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || !card.contains(event.target) || open.getAttribute('aria-expanded') !== 'true') return;
    expand(false);
    open.focus();
  });
  // Reviewed elective scans are already cropped; every other publisher scan needs its tag lines cut.
  if (source === 'qb' && !it.routes && it.image) {
    const link = card.querySelector('.qb-fig a'), img = link.firstChild;
    link.removeAttribute('href');
    img.style.visibility = 'hidden';
    img.addEventListener('load', () => {
      const scan = publisherScan(img, it.rows);
      if (!scan) {
        link.parentElement.replaceWith(element('div', 'qb-fig-miss', 'Question image unavailable.'));
        return;
      }
      img.replaceWith(scan);
      scan.toBlob(blob => { link.href = URL.createObjectURL(blob); });
    });
  }
  card.addEventListener('error', event => {
    if (event.target.matches('.qb-fig img')) {
      event.target.closest('.qb-fig').replaceWith(element('div', 'qb-fig-miss', `Image unavailable: ${event.target.alt}.`));
    }
  }, true);
  return card;
}

function attachNotes(root) {
  if (!questionNotes) return;
  root.querySelectorAll('.qb-card').forEach(card => questionNotes.attachQuestionNotes(card, card.dataset));
}

function setupStore(source, items, topics, lessons) {
  const store = $(source), grid = $(`${source}-grid`);
  const search = $(`${source}-search`), topic = $(`${source}-topic`), type = $(`${source}-type`);
  const chapter = route => route.slice(0, route.lastIndexOf('/'));
  const rows = items.map(it => {
    const chapters = [...new Set(it.routes?.map(chapter))];
    const keys = source === 'qb' ? [it.bank, ...chapters] :
      it.elective ? [it.elective, it.topic, ...chapters] : it.sections.map(String);
    const title = source === 'qb' ? it.id : it.elective ? `${it.year} · ${it.label}` : `${it.year.toUpperCase()} Q${it.question}`;
    const label = source === 'qb' ? topics[it.bank] : it.elective ? topics[it.topic] : keys.map(key => topics[key]).join(' + ') || 'Unsorted';
    const text = [`${source}:${it.id}`, `${source}-${it.type}-${it.id}`, it.canonical_id, it.elective, it.placement,
      title, it.question ?? it.number, it.type, CATEGORIES[it.type],
      label, ...keys, ...keys.map(key => topics[key]), it.reason, it.note, it.statementPreview, it.performance,
      it.level, levelName(it.level), it.part, it.stem?.text, it.year && paperName(it.year)].join(' ').toLowerCase();
    return { it, keys, title, topic: label, text };
  });
  const totals = new Map();
  for (const { keys } of rows) for (const key of keys) totals.set(key, (totals.get(key) || 0) + 1);
  for (const [key, name] of Object.entries(topics)) {
    if (totals.has(key)) topic.add(new Option(`${name} (${totals.get(key)})`, key));
  }
  const kinds = new Set(items.map(it => it.type));
  for (const [value, name] of Object.entries(CATEGORIES)) if (kinds.has(value)) type.add(new Option(name, value));
  const requested = query.get(topic.id);
  if (totals.has(requested)) topic.value = requested;
  const requestedItem = items.find(item => item.id === query.get('item'));
  if (requestedItem) search.value = requestedItem.id;
  const prior = history.state?.[source];
  if (prior) {
    search.value = prior.search;
    topic.value = prior.topic;
    type.value = prior.type;
  }
  let currentPage = 0;
  window.addEventListener('pagehide', () => {
    const open = [...grid.querySelectorAll('.qb-card:has(.qb-open[aria-expanded=true])')].map(card => card.dataset.itemId);
    const state = { search: search.value, topic: topic.value, type: type.value, page: currentPage, open };
    history.replaceState({ ...history.state, [source]: state, scroll: scrollY }, '');
  });

  function clear(field) {
    for (const control of [search, topic, type]) if (!field || control.id === field) control.value = '';
    apply();
    (document.querySelector('[data-nav=filters]') || (field ? $(field) : search)).focus();
  }
  function apply() {
    const terms = search.value.trim().toLowerCase().split(/\s+/);
    const exact = search.value === requestedItem?.id;
    const matches = rows.filter(r => (!topic.value || r.keys.includes(topic.value)) &&
      (!type.value || r.it.type === type.value) && (exact ? r.it === requestedItem : terms.every(term => r.text.includes(term))));
    filterChips(store.querySelector('.browse-chips'), {
      [search.id]: search.value.trim(), [topic.id]: topics[topic.value], [type.id]: CATEGORIES[type.value],
    }, clear);
    store.querySelector('.qb-store-head').hidden = !search.value.trim() && !topic.value && !type.value;
    function render(page) {
      currentPage = page;
      const start = page * pageSize;
      const results = matches.slice(start, start + pageSize);
      $(`${source}-count`).textContent = `${matches.length.toLocaleString('en-US')} ${matches.length === 1 ? 'match' : 'matches'}`;
      grid.replaceChildren(...results.map(r => row(r, source, lessons)));
      if (!matches.length) {
        const empty = element('div', 'qb-empty', 'No matches. Try another search or filter.');
        empty.append(button('Reset filters', () => clear()));
        grid.append(empty);
      }
      attachNotes(grid);
      pager(store.querySelector('.browse-pager'), page, Math.ceil(matches.length / pageSize), next => {
        render(next);
        grid.querySelector('.qb-open').focus();
        grid.scrollIntoView({ block: 'start' });
      });
    }
    render(initial ? prior?.page || 0 : 0);
    if (initial) {
      const open = prior?.open || (exact ? [requestedItem.id] : []);
      for (const card of grid.children) if (open.includes(card.dataset.itemId)) card.querySelector('.qb-open').click();
    }
    initial = false;
  }
  let initial = true;
  search.addEventListener('input', apply);
  type.addEventListener('change', apply);
  topic.addEventListener('change', apply);
  apply();
}

async function init() {
  const [mc, lq, sections, book5, index, elective, images] = await Promise.all(
    ['data/dse_mc', 'data/dse_lq', 'data/dse_sections', 'data/qb_book5', 'data/qb_full_index', 'data/electives', '../js/practice-images'].map(fetchJSON));
  const catalog = {
    dse: [...mc.items, ...lq.items, ...elective.dse],
    qb: publisherCatalog({ index, images, book5, reviewed: elective.qb }),
  };
  const scoped = book ? bankScope(catalog, book) : catalog;
  const year = value => ({ pp: 9997, sap: 9998, Sample: 9999 })[value] ?? Number(value);
  scoped.dse.sort((a, b) => year(a.year) - year(b.year) || (a.question ?? a.number) - (b.question ?? b.number));
  scoped.qb.sort((a, b) => a.id.localeCompare(b.id));
  const dseTopics = Object.fromEntries(sections.sections.map(s => [s.number, s.name]));
  // Lesson chapters split differently from publisher chapters, so a lesson's reviewed set is
  // offered only when a chapter page links to it.
  const lesson = query.get('qb-topic');
  const lessonSet = Object.hasOwn(elective.qbTopics, lesson) ? { [lesson]: `${elective.qbTopics[lesson]} · lesson set` } : {};
  setupSelection(catalog);
  setupStore('dse', scoped.dse, { ...dseTopics, ...elective.filters, ...elective.qbTopics }, elective.lessonLabels);
  setupStore('qb', scoped.qb, { ...chapterTitles, ...lessonSet }, elective.lessonLabels);
  setupScope();
  $('qb-status').hidden = true;
  restorePosition(document.querySelector('.qb-store:not([hidden])'), history.state?.scroll);
}

init().catch(error => {
  $('qb-status').textContent = 'Questions could not load. Reload the page to try again.';
  console.error(error);
});
import('../../js/question-notes.mjs').then(module => {
  questionNotes = module;
  attachNotes(document);
}, () => {});

const mathStyle = document.createElement('link');
mathStyle.rel = 'stylesheet';
mathStyle.href = new URL('../../vendor/katex/katex.min.css', import.meta.url).href;
document.head.append(mathStyle);
