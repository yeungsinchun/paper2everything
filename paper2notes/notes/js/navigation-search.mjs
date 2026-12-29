import { BOOK_PRACTICE, bankScope, chapterTitles } from './book-practice-data.mjs';

export const modes = { notes: 'Notes', practice: 'Practice', dse: 'Past papers', qb: 'Publisher sets' };
export const bankRoute = (book, source, params = {}) => {
  const query = new URLSearchParams(params);
  if (book) query.set('book', book);
  return `qb/index.html${query.size ? '?' + query : ''}#${source}`;
};

export function noteDestinations(index) {
  const results = [];
  for (const node of index.nodes) {
    if (!node.parent) continue;
    const [, book, chapter] = index.chainOf(node.id);
    const name = node.kind === 'summary' ? node.label : node.title;
    const detail = [book.label, chapter && node.label, chapter && node !== chapter && chapter.title].filter(Boolean).join(' · ');
    results.push({ book: book.id, name, detail, route: node.route, terms: index.searchText(node), kind: node.kind });
    if (node.kind === 'book') {
      results.push({ book: book.id, name: modes.practice, detail: `${book.label} · ${name}`, route: `qb/${book.id}.html` });
    }
  }
  return results;
}

export function questionDestinations(catalog, filters) {
  const results = [];
  for (const book of Object.keys(BOOK_PRACTICE)) {
    const label = `Book ${book.slice(4)}`;
    const { qb, dse } = bankScope(catalog, book);
    for (const bank of new Set(qb.map(item => item.bank))) {
      results.push({ book, name: chapterTitles[bank], detail: `${label} · ${modes.qb}`,
        route: bankRoute(book, 'qb', { 'qb-topic': bank }) });
    }
    for (const [source, items] of Object.entries({ qb, dse })) {
      for (const item of items) {
        const name = source === 'qb' ? item.id : item.elective ? `${item.year} ${item.section} ${item.label}` : `${item.year.toUpperCase()} Q${item.question}`;
        const topic = source === 'qb' ? chapterTitles[item.bank] : item.elective ? filters[item.topic] : item.sectionNames.join(' + ');
        results.push({ book, name, detail: `${label} · ${topic} · ${item.type.toUpperCase()}`, terms: `${source}:${item.id} ${item.canonical_id || ''}`,
          kind: 'question', route: bankRoute(book, source, { item: item.id }) });
      }
    }
  }
  return results;
}

async function loadQuestions() {
  const [qb, mc, lq, electives] = await Promise.all(['qb_full_index', 'dse_mc', 'dse_lq', 'electives'].map(async name => {
    const response = await fetch(new URL(`../qb/data/${name}.json`, import.meta.url));
    if (!response.ok) throw new Error(`${name}: ${response.status}`);
    return response.json();
  }));
  return questionDestinations({ qb: qb.items, dse: [...mc.items, ...lq.items, ...electives.dse] }, electives.filters);
}

export function suggest(destinations, scope, value) {
  const query = value.trim().toLowerCase().replace(/\bb(\d)\b/g, 'book $1');
  const terms = query.split(/\s+/);
  const rank = entry => {
    const name = entry.name.toLowerCase();
    return name === query ? 0 : name.startsWith(query) ? 1 : name.includes(query) ? 2 : 3;
  };
  return destinations.filter(item => {
    if (scope && item.book !== scope) return false;
    if (!query) return item.kind === 'book' || (scope && item.kind === 'chapter');
    const text = `${item.name} ${item.detail} ${item.terms || ''}`.toLowerCase();
    return terms.every(term => text.includes(term));
  }).sort((a, b) => rank(a) - rank(b) || (a.kind === 'question') - (b.kind === 'question')).slice(0, 32);
}

export function setupSearch({ finder, input, index, picker, href, icon, open, close }) {
  const label = finder.querySelector('.nav-hint');
  const popup = finder.querySelector('.nav-popup');
  const list = finder.querySelector('[role=listbox]');
  const status = finder.querySelector('[role=status]');
  const scope = finder.querySelector('select');
  const all = finder.querySelector('[data-all-books]');
  for (const node of index.childrenOf('root')) scope.add(new Option(`Book ${node.id.slice(4)}`, node.id));
  const destinations = noteDestinations(index);
  let matches = [], active = 0, loading, loaded = false;

  function highlight() {
    const entry = matches[active];
    const option = list.children[active];
    list.querySelector('[aria-selected=true]')?.setAttribute('aria-selected', 'false');
    if (option) {
      input.setAttribute('aria-activedescendant', option.id);
      option.setAttribute('aria-selected', 'true');
      const bounds = option.getBoundingClientRect();
      const viewport = list.getBoundingClientRect();
      if (bounds.top < viewport.top) list.scrollTop -= viewport.top - bounds.top;
      if (bounds.bottom > viewport.bottom) list.scrollTop += bounds.bottom - viewport.bottom;
    } else input.removeAttribute('aria-activedescendant');
    const value = input.value;
    label.textContent = value && entry?.name.toLowerCase().startsWith(value.toLowerCase())
      ? value + entry.name.slice(value.length) : '';
    if (label.scrollWidth > label.clientWidth) label.textContent = '';
  }

  function render(keepHighlight = false) {
    const selected = keepHighlight && active > 0 ? matches[active] : null;
    all.setAttribute('aria-pressed', String(!scope.value));
    scope.classList.toggle('active', Boolean(scope.value));
    matches = suggest(destinations, scope.value, input.value);
    active = Math.max(0, matches.indexOf(selected));
    list.scrollTop = 0;
    list.replaceChildren(...matches.map(({ name, detail, route }, i) => {
      const option = document.createElement('a');
      option.href = href(route);
      option.className = 'nav-row';
      option.id = `destination-${i}`;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', 'false');
      option.tabIndex = -1;
      option.innerHTML = `<span><b></b><small></small></span>${icon('enter')}`;
      option.querySelector('b').textContent = name;
      option.querySelector('small').textContent = detail;
      return option;
    }));
    status.textContent = matches.length ? '' : loading && !loaded ? 'Looking for questions…' : 'No matches. Try a shorter title.';
    highlight();
  }

  function start(scopeId = '') {
    if (!popup.hidden) { input.focus(); return; }
    scope.value = scopeId;
    popup.hidden = false;
    open();
    input.setAttribute('aria-expanded', 'true');
    render();
    input.focus({ preventScroll: true });
    if (!loading) {
      loading = loadQuestions().then(questions => {
        destinations.push(...questions);
        loaded = true;
        if (!popup.hidden && input.value) render(true);
      }).catch(() => {
        loading = null;
        status.textContent = 'Question search unavailable. Books and notes are still available.';
      });
    }
  }
  input.addEventListener('focus', () => { if (popup.hidden) start(); });
  input.addEventListener('click', () => start());
  input.addEventListener('input', () => { start(); render(); });
  all.addEventListener('click', () => { scope.value = ''; render(); input.focus(); });
  scope.addEventListener('change', () => { render(); input.focus(); });
  input.addEventListener('keydown', event => {
    if (event.isComposing || !matches.length) return;
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      active = picker.moveHighlight(active, matches.length, event.key === 'ArrowDown' ? 1 : -1, true).active;
      highlight();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      list.children[active].click();
    } else if ((event.key === 'Tab' && !event.shiftKey || event.key === 'ArrowRight') &&
        input.selectionStart === input.value.length && input.value && !event.altKey && !event.ctrlKey && !event.metaKey) {
      const entry = matches[active];
      if (entry.name === input.value) return;
      if (event.key === 'ArrowRight' && !label.textContent) return;
      event.preventDefault();
      if (entry.kind === 'book') {
        scope.value = entry.book;
        input.value = '';
      } else input.value = entry.name;
      render(true);
    }
  });
  finder.querySelector('[data-close]').addEventListener('click', close);
  return { start, clear() {
    popup.hidden = true;
    input.value = label.textContent = '';
    scope.value = '';
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
    list.replaceChildren();
    matches = [];
  } };
}
