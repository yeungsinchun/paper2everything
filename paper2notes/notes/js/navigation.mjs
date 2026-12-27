import { BOOK_PRACTICE } from './book-practice-data.mjs';
import { bankRoute, modes, setupSearch } from './navigation-search.mjs';
import { filterPanel } from './navigation-filters.mjs';

const paths = {
  close: 'M6 6l12 12M6 18 18 6', back: 'M20 12H4m7-7-7 7 7 7',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  search: 'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  filters: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 0-4 0 2 2 0 1 0 4 0m6 10a2 2 0 1 0-4 0 2 2 0 1 0 4 0',
  enter: 'M20 5v9H5m5 5-5-5 5-5', check: 'M5 12l4 4L19 6',
  next: 'M9 6l6 6-6 6', previous: 'M15 6l-6 6 6 6', up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6',
};
const icon = name => `<svg aria-hidden="true" class="nav-${name}" viewBox="0 0 24 24"><path d="${paths[name]}"/></svg>`;
const symbol = book => `<span class="nav-symbol" data-book="${book}"><span class="p2n-icon" data-ic="${BOOK_PRACTICE[book]?.icon || 'library'}"></span></span>`;
const escape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
const action = (id, name, glyph = id) => `<button type="button" data-nav="${id}" aria-label="${name}" title="${name}">${icon(glyph)}</button>`;
const title = (name, detail) => `<span><b>${escape(name)}</b>${detail ? `<small>${escape(detail)}</small>` : ''}</span>`;
const row = (href, name, detail, current, prefix = '') => `<a class="nav-row" href="${escape(href)}"${current ? ' aria-current="page"' : ''}>${prefix}${title(name, detail)}${icon(current ? 'check' : 'next')}</a>`;

function gestures(root, move) {
  let drag, suppress;
  root.addEventListener('pointerdown', event => {
    suppress = false;
    const target = event.target.closest('[data-drag]');
    if (!target || event.button || !event.isPrimary || event.target.closest('a,button') && !target.matches('a,button')) return;
    const axis = ['up', 'down'].includes(target.dataset.drag) ? 'Y' : 'X';
    drag = { target, axis, id: event.pointerId, start: event[`client${axis}`] };
    target.setPointerCapture(event.pointerId);
  });
  root.addEventListener('pointermove', event => {
    if (drag?.id !== event.pointerId || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const { axis, target, start } = drag;
    const distance = event[`client${axis}`] - start;
    const limit = axis === 'Y' ? 6 : 20;
    target.style.transform = `translate${axis}(${Math.max(-limit, Math.min(limit, distance / 3))}px)`;
  });
  function finish(event) {
    if (drag?.id !== event.pointerId) return;
    const { axis, target, start } = drag;
    drag = null;
    target.style.transform = '';
    const distance = event[`client${axis}`] - start;
    if (event.type !== 'pointerup' || Math.abs(distance) < 22) return;
    suppress = true;
    move(target.dataset.drag, Math.sign(distance));
  }
  root.addEventListener('pointerup', finish);
  root.addEventListener('lostpointercapture', finish);
  root.addEventListener('click', event => {
    if (!suppress || !event.detail) return;
    suppress = false;
    event.preventDefault();
    event.stopPropagation();
  }, true);
}

export function mountNavigation(picker, index, route) {
  const header = document.querySelector('.p2n-top');
  const mobile = matchMedia('(max-width: 760px)');
  const href = dest => picker.relativeHref(route, dest);
  const query = new URLSearchParams(location.search);
  const bank = route === 'qb/index.html';
  const practice = document.querySelector('[data-practice-book]');
  const current = index.byRoute.get(route);
  const books = index.childrenOf('root');
  const book = bank ? books.find(b => b.id === query.get('book')) : index.byId.get(practice?.dataset.practiceBook || route.split('/')[0]);
  const chapter = current && index.chainOf(current.id)[2];
  const mode = () => bank ? document.querySelector('.qb-tabs [aria-current]')?.hash.slice(1) || (location.hash === '#qb' ? 'qb' : 'dse') : practice ? 'practice' : 'notes';
  const bar = document.createElement('nav');
  bar.setAttribute('aria-label', 'Site navigation');
  bar.className = 'nav-bar';
  const library = href('index.html');
  const label = book ? `Book ${book.id.slice(4)}` : 'All books';
  const badge = symbol(book?.id || '');
  const context = chapter && current !== chapter ? `${label} · ${chapter.label}` : label;
  bar.innerHTML = `
    <a class="nav-brand" href="${library}" title="Book library">paper<i>2</i>notes</a>
    ${action('back', 'Back')}
    <button type="button" data-nav="books" aria-haspopup="dialog">${badge}${label}</button>
    <button type="button" data-nav="browse" aria-haspopup="dialog" aria-label="Browse books and chapters">
      ${badge}<span><b></b> <small>${context}</small></span>${icon('up')}${icon('down')}
    </button>
    <div class="nav-slot"><div class="nav-finder">
      <div class="nav-field">${icon('search')}<span><span class="nav-hint" aria-hidden="true"></span>
        <input type="text" role="combobox" aria-label="Search books, chapters and questions" placeholder="Book, topic or ID"
          autocomplete="off" spellcheck="false" aria-autocomplete="both" aria-expanded="false" aria-controls="nav-results">
      </span><kbd>${navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'} /</kbd></div>
      <div class="nav-popup" hidden>
        <div class="nav-heading"><button type="button" data-all-books>All books</button><select aria-label="Search scope"><option value="">Choose book</option></select>
          <button type="button" data-close aria-label="Close">${icon('close')}</button></div>
        <div class="nav-scroll" id="nav-results" role="listbox" aria-label="Destinations"></div><div role="status"></div>
      </div>
    </div></div>
    ${bank || practice ? action('filters', 'Filters') : ''}${action('search', 'Search')}`;
  const trigger = name => bar.querySelector(`[data-nav="${name}"]`);
  const dialog = document.createElement('dialog');
  dialog.className = 'nav-sheet';
  const finder = bar.querySelector('.nav-finder');
  const slot = finder.parentElement;
  const input = finder.querySelector('input');
  const browse = trigger('browse');
  const back = trigger('back');
  const filters = trigger('filters');
  let panel = '', opener, selected, branch;

  function update() {
    const name = current?.kind === 'section' ? `§ ${current.label}` : current?.kind === 'summary' ? 'Summary'
      : chapter ? chapter.label : modes[mode()];
    browse.querySelector('b').textContent = name;
    browse.setAttribute('aria-label', `${name} ${context} — Browse books and chapters`);
    if (mobile.matches) browse.dataset.drag = 'up';
    else delete browse.dataset.drag;
    back.hidden = !(history.length > 1 && (document.referrer.startsWith(new URL('../', import.meta.url).href) || history.state?.bankBack));
    if (filters) {
      filters.disabled = !document.querySelector(bank ? '#qb-status[hidden]' : '#practice-tools:not([hidden])');
      filters.classList.toggle('active', !!document.querySelector('.qb-store:not([hidden]) .browse-chips button, #practice-active button'));
    }
  }
  function close(restore = true) {
    if (!panel) return;
    const wasSearch = panel === 'search';
    panel = '';
    if (wasSearch) {
      if (restore && opener === input) input.focus({ preventScroll: true });
      search.clear();
      if (!slot.contains(finder)) slot.append(finder);
    }
    dialog.close();
    dialog.replaceChildren();
    if (restore && opener !== input) opener?.focus({ preventScroll: true });
  }
  function show(name, focus) {
    panel = name;
    dialog.dataset.panel = name;
    dialog.setAttribute('aria-label', name);
    if (!dialog.open) dialog.showModal();
    (focus || dialog.querySelector('button,a'))?.focus({ preventScroll: true });
  }
  const search = setupSearch({ finder, input, index, picker, href, icon, close: () => close(), open() {
    if (panel) close(false);
    opener = document.activeElement === document.body || dialog.contains(document.activeElement)
      ? (mobile.matches ? trigger('search') : input) : document.activeElement;
    panel = 'search';
    if (mobile.matches) {
      dialog.append(finder);
      show('search', input);
    }
  } });

  function destination(id, source) {
    if (source === 'notes') return href(index.byId.get(id || 'root').route);
    if (source === 'practice') return href(`qb/${id}.html`);
    if (bank && id === (book?.id || '')) return `#${source}`;
    return href(bankRoute(id, source, !id && book ? { from: book.id } : {}));
  }
  function sources(id) {
    return `<div class="nav-modes">${Object.entries(modes).map(([key, name]) => {
      if (key === 'practice' && !id) return '<button type="button" data-nav="practice">Practice</button>';
      return `<a href="${escape(destination(id, key))}"${mode() === key && id === (book?.id || '') ? ' class="active"' : ''}>${name}</a>`;
    }).join('')}</div>`;
  }
  function heading(name, prefix = '') {
    return `<div class="nav-heading"${mobile.matches ? ' data-drag="down"' : ''}>${prefix}<strong>${escape(name)}</strong>${action('close', 'Close')}</div>`;
  }
  function switchBook(source = mode(), showModes = false) {
    const all = source === 'practice' ? library : destination('', source);
    dialog.innerHTML = heading(source === 'practice' ? 'Practice by book' : 'Switch book') + `<div class="nav-scroll">
      ${showModes ? sources('') : ''}
      ${row(all, 'All books', '', !book && source === mode(), symbol(''))}
      ${books.map(b => row(destination(b.id, source), b.title, b.label, book === b, symbol(b.id))).join('')}
      ${bank && all !== library ? row(library, 'Book library') : ''}</div>`;
    show('books');
  }
  function sections() {
    return `<div class="nav-scroll nav-sections">${index.childrenOf(branch.id).map(node =>
      row(href(node.route), node.kind === 'summary' ? node.label : `${node.label} ${node.title}`, '', node === current)).join('')}</div>`;
  }
  function spinner(kind, node) {
    const name = title(node.title, node.label.replace('Ch.', 'Chapter '));
    const control = kind === 'book' ? `<button type="button" data-drag="book" data-nav="books">${name}</button>`
      : `<a href="${escape(href(node.route))}" data-drag="chapter" data-nav="map">${name}</a>`;
    return `<div class="nav-spinner">${action('previous-' + kind, 'Previous ' + kind, 'previous')}
      ${control}
      ${action('next-' + kind, 'Next ' + kind, 'next')}</div>`;
  }
  function outline(focus = 'close') {
    const home = `<a href="${library}" aria-label="Book library">${icon('grid')}</a>`;
    if (mobile.matches) {
      dialog.innerHTML = heading('Browse', home) + `<div class="nav-outline">${spinner('book', selected)}${spinner('chapter', branch)}${sections()}</div>` + sources(selected.id);
    } else {
      dialog.innerHTML = heading(selected.label, home) + `<div class="nav-scroll">${sources(selected.id)}
        <div class="nav-label">Chapters</div>${index.childrenOf(selected.id).map(node =>
          `<button type="button" class="nav-row" data-nav="chapter" data-id="${node.id}">${title(node.title, node.label.replace('Ch.', 'Chapter '))}${icon('next')}</button>`).join('')}</div>`;
    }
    show('browse', dialog.querySelector(`[data-nav="${focus}"]`));
  }
  function spin(kind, delta, focus) {
    const next = (items, node) => items[(items.indexOf(node) + delta + items.length) % items.length];
    if (kind === 'book') {
      selected = next(books, selected);
      branch = index.childrenOf(selected.id)[0];
    } else branch = next(index.childrenOf(selected.id), branch);
    outline(focus);
  }
  function activate(event) {
    const button = event.target.closest('[data-nav]');
    if (!button) return;
    const key = button.dataset.nav;
    if (bar.contains(button)) {
      if (panel) close(false);
      opener = button;
      selected = book || books.find(b => b.id === query.get('from')) || books[0];
      branch = chapter || index.childrenOf(selected.id)[0];
    }
    if (key === 'back') history.back();
    if (key === 'search') search.start();
    if (key === 'close') close();
    if (key === 'books') switchBook();
    if (key === 'practice') switchBook('practice');
    if (key === 'browse') {
      if (!book && !mobile.matches) switchBook(mode(), true);
      else outline();
    }
    if (key === 'chapter') {
      branch = index.byId.get(button.dataset.id);
      dialog.innerHTML = heading(branch.label.replace('Ch.', 'Chapter '), action('browse', 'Chapters', 'back')) +
        row(href(branch.route), branch.title, 'Chapter map', current === branch) + sections();
      show('sections');
    }
    if (key === 'filters') {
      dialog.innerHTML = heading('Filters');
      filterPanel(dialog, sources(book?.id || ''), mode(), close);
      show('filters');
    }
    if (key.includes('-')) spin(key.split('-')[1], key.startsWith('next') ? 1 : -1, key);
  }
  gestures(bar, (kind, delta) => { if (kind === 'up' && delta < 0) browse.click(); });
  gestures(dialog, (kind, delta) => {
    if (kind === 'down') { if (delta > 0) close(); }
    else spin(kind, -delta, kind === 'book' ? 'books' : 'map');
  });
  bar.addEventListener('click', activate);
  dialog.addEventListener('click', event => {
    if (event.target.closest('a[href]') && !event.metaKey && !event.ctrlKey) {
      // Dismiss after the native link's default action, including same-page source changes.
      queueMicrotask(() => close(false));
    } else if (event.target === dialog) {
      const { left, right, top, bottom } = dialog.getBoundingClientRect();
      if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) close();
    } else activate(event);
  });
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  document.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && panel) {
      event.preventDefault();
      close();
    } else if ((event.ctrlKey || event.metaKey) && !event.altKey && (event.key === '/' || event.code === 'Slash')) {
      event.preventDefault();
      search.start();
    }
  });
  function outside(event) {
    if (panel === 'search' && !dialog.open && !finder.contains(event.target)) close(false);
  }
  document.addEventListener('pointerdown', outside);
  document.addEventListener('focusin', outside);
  mobile.addEventListener('change', () => {
    const restore = panel === 'search';
    const value = input.value;
    const scope = finder.querySelector('select').value;
    if (panel !== 'filters') close(false);
    update();
    if (restore) {
      input.value = value;
      search.start(scope);
    }
  });
  window.addEventListener('pagehide', () => close(false));
  window.addEventListener('hashchange', () => { close(false); update(); });
  if (filters) {
    const observer = new MutationObserver(update);
    for (const node of document.querySelectorAll('.browse-chips,.qb-store,#qb-status,#practice-tools')) {
      observer.observe(node, { childList: true, attributeFilter: ['hidden'] });
    }
  }
  update();
  document.body.append(dialog);
  header.replaceChildren(bar);
  header.classList.add('has-navigation');
}
