/* Inline teaching passages. Authored references live only in paper2db/metadata/pointers/notes.json. */
const ROOT = new URL('../', import.meta.url);
const PAGE = /^book[1-9][0-9]*\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.html$/;
const ANCHOR = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
const BLOCKS = new Set('address article aside blockquote br dd div dl dt figcaption figure footer h1 h2 h3 h4 h5 h6 header hr li main ol p section table tbody td th thead tr ul'.split(' '));
const SKIP = 'script,style,template,noscript,button,input,select,textarea,canvas,svg,nav,summary,[hidden],[aria-hidden="true"],[data-quiz],[data-check],.check,.section-dse,.lo-quiz,.quiz-slide,.tf-item,.tag,.hud-label,.visual,.question-notes';
let sequence = 0;

export const normalizeText = text => text.replace(/\s+/g, ' ').trim();
export const UNMAPPED_LABEL = 'No notes linked yet';
export const EXPLAIN_CLOSED = 'Explain with notes \u25BE';
export const EXPLAIN_OPEN = 'Hide notes \u25B4';
export const LOADING_LABEL = 'Checking linked notes\u2026';
export const LOAD_FAILURE = 'Notes could not load. Close notes and try again.';

export function linkedCountLabel(count) {
  return `${count} linked passage${count === 1 ? '' : 's'}`;
}

export function passageChipLabel(raw, number) {
  const text = normalizeText(String(raw || ''));
  if (!text || text.length > 48 || /[.!?]$/.test(text)) return `Passage ${number}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function notesPlacement(record) {
  return record ? 'mapped' : 'unmapped';
}
export function canonicalId(corpus, id, kind) {
  if (typeof id !== 'string' || id !== id.trim()) return null;
  if (corpus === 'qb') return /^PHY[0-9]+$/.test(id) ? id : null;
  if (corpus !== 'dse') return null;
  if (/^dse-mc-(?:[0-9]{4}|pp|sap)-[0-9]+$/.test(id)) return id;
  const lq = id.match(/^dse-lq-((?:[0-9]{4}|pp|sap))-q?([0-9]+)$/);
  if (lq) return `dse-lq-${lq[1]}-q${lq[2]}`;
  if (kind === 'mc' && /^(?:[0-9]{4}|pp|sap)-[0-9]+$/.test(id)) return `dse-mc-${id}`;
  if (kind === 'lq' && /^(?:[0-9]{4}|pp|sap)-q[0-9]+$/.test(id)) return `dse-lq-${id}`;
  return null;
}

export function safeReference(p) {
  return p && typeof p.page === 'string' && p.page === p.page.trim() && PAGE.test(p.page) &&
    typeof p.anchor === 'string' && p.anchor === p.anchor.trim() && ANCHOR.test(p.anchor) &&
    typeof p.text_sha256 === 'string' && p.text_sha256.length === 64 && /^[0-9a-f]{64}$/.test(p.text_sha256) &&
    typeof p.source === 'string' && p.source.trim().length > 0 && p.source.length <= 2000;
}

export function validateRanges(text, highlights) {
  if (typeof text !== 'string' || !text || text.length > 12000 ||
      !Array.isArray(highlights) || !highlights.length || highlights.length > 32) return false;
  let previous = 0;
  return highlights.every(h => {
    if (!h || !Number.isSafeInteger(h.start) || !Number.isSafeInteger(h.end) || h.start < previous ||
        h.start < 0 || h.start >= h.end || h.end > text.length || typeof h.quote !== 'string') return false;
    const quote = text.slice(h.start, h.end);
    const before = text.slice(0, h.start).trimEnd();
    const after = text.slice(h.end);
    // Whole sentences only. These deliberately conservative boundaries reject ambiguous ranges.
    if (!quote || quote !== h.quote || quote !== quote.trim() ||
        (before && !/[.!?]$/.test(before)) || !/[.!?]$/.test(quote) || (after && !after.startsWith(' '))) return false;
    previous = h.end;
    return true;
  });
}

export function extractPassage(doc, anchor) {
  const matches = [...doc.querySelectorAll('[id]')].filter(el => el.id === anchor);
  if (matches.length !== 1) throw new Error('The original notes anchor is missing or duplicated.');
  const block = matches[0];
  if (!block.closest('main') || block.closest(SKIP)) throw new Error('The reference does not point to visible teaching notes.');
  function collect(node) {
    if (node.nodeType === 3) return node.nodeValue;
    if (node.nodeType !== 1 || node.matches(SKIP)) return '';
    const space = BLOCKS.has(node.localName) ? ' ' : '';
    return space + [...node.childNodes].map(collect).join('') + space;
  }
  const text = normalizeText(collect(block));
  if (!text || text.length > 12000) throw new Error('The notes passage is empty or too long.');
  return text;
}

export async function sha256(text) {
  const bytes = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map(n => n.toString(16).padStart(2, '0')).join('');
}

async function readResource(url, type, limit) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(url, { cache: 'no-store', redirect: 'error', signal: controller.signal });
    if (!response.ok) throw new Error('The notes service could not load this reference.');
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes(type)) throw new Error('The notes service returned an unexpected format.');
    if (Number(response.headers.get('content-length')) > limit) throw new Error('The notes response is too large.');
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); throw new Error('The notes response is too large.'); }
      chunks.push(value);
    }
    const buffer = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.byteLength; }
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer);
  } finally {
    clearTimeout(timer);
  }
}

export function findRecord(data, corpus, itemId) {
  if (!data || data.schema !== 'paper2notes.question-notes.v1' || !Array.isArray(data.items)) {
    throw new Error('The notes-reference index has an unsupported format.');
  }
  const matches = data.items.filter(i => i && i.corpus === corpus && i.item_id === itemId);
  if (!matches.length) return null;
  if (matches.length !== 1 || !Array.isArray(matches[0].passages) ||
      !matches[0].passages.length || matches[0].passages.length > 8) {
    throw new Error('This question has malformed or conflicting notes references.');
  }
  return matches[0];
}

async function resolvePassage(p, documents) {
  if (!safeReference(p)) return { status: 'unsafe', reason: 'This notes reference is unsafe or malformed.' };
  if (p.status !== 'available' || p.tier !== 'verified') {
    const reasons = {
      missing: 'The original notes passage is unavailable.',
      stale: 'The notes changed after this reference was checked.',
      unsafe: 'This notes reference failed its safety checks.',
      unverified: 'This teaching reference has not been verified.'
    };
    return { status: reasons[p.status] ? p.status : 'unverified', reason: reasons[p.status] || reasons.unverified };
  }
  if (!validateRanges(p.text, p.highlights) || normalizeText(p.text) !== p.text) {
    return { status: 'unsafe', reason: 'The saved sentence highlights are invalid.' };
  }
  try {
    const url = new URL(p.page, ROOT);
    if (!documents.has(url.href)) {
      documents.set(url.href, readResource(url, 'text/html', 2000000)
        .then(html => new DOMParser().parseFromString(html, 'text/html')));
    }
    const doc = await documents.get(url.href);
    const current = extractPassage(doc, p.anchor);
    if (current !== p.text || await sha256(current) !== p.text_sha256) {
      return { status: 'stale', reason: 'The notes changed after this reference was checked. No old excerpt is shown.' };
    }
    url.hash = p.anchor;
    const bold = [...doc.querySelectorAll('[id]')].filter(el => el.id === p.anchor)[0]?.querySelector('b, strong');
    return { ...p, title: doc.title || 'Notes', href: url.href, boldText: bold ? bold.textContent : '', status: 'available' };
  } catch (error) {
    return { status: 'unavailable', reason: error.name === 'AbortError' ? LOAD_FAILURE : error.message };
  }
}

const KATEX = {
  delimiters: [
    { left: '$$', right: '$$', display: true },
    { left: '\\[', right: '\\]', display: true },
    { left: '\\(', right: '\\)', display: false }
  ],
  throwOnError: false,
  ignoredTags: ['script', 'noscript', 'style', 'textarea', 'pre', 'code']
};

function element(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}

function renderActive(passage, number, total) {
  if (passage.status !== 'available') {
    const copy = total > 1 ? `Passage ${number} could not be verified.` : 'This notes reference could not be verified.';
    return element('p', 'question-notes-warning', copy);
  }
  const section = element('section', 'question-notes-passage');
  section.append(element('h4', '', passage.chip));
  const paragraph = element('p', 'question-notes-text');
  let cursor = 0;
  for (const range of passage.highlights) {
    paragraph.append(document.createTextNode(passage.text.slice(cursor, range.start)));
    paragraph.append(element('mark', '', passage.text.slice(range.start, range.end)));
    cursor = range.end;
  }
  paragraph.append(document.createTextNode(passage.text.slice(cursor)));
  if (window.renderMathInElement) window.renderMathInElement(paragraph, KATEX);
  const link = element('a', 'question-notes-original', 'Open full notes \u2197');
  link.href = passage.href;
  link.target = '_blank';
  link.rel = 'noopener';
  link.setAttribute('aria-label', 'Open full notes in a new tab');
  section.append(paragraph, link);
  return section;
}

function loadFailureCopy(error) {
  if (!error || error.name === 'AbortError' || error instanceof TypeError || error instanceof SyntaxError) return LOAD_FAILURE;
  if (/could not load|unexpected format|too large|timed out/i.test(error.message || '')) return LOAD_FAILURE;
  return error.message;
}

let placementIndex = null;
function placementIndexOnce() {
  if (!placementIndex) {
    placementIndex = readResource(new URL('question-notes/passages.json', ROOT), 'application/json', 5000000)
      .then(text => JSON.parse(text))
      .catch(error => { placementIndex = null; throw error; });
  }
  return placementIndex;
}

export function attachQuestionNotes(container, { corpus, itemId, kind } = {}) {
  if (!container || container.querySelector(':scope > .question-notes-control')) return;
  if (!document.querySelector('link[data-question-notes-style]')) {
    const css = element('link');
    css.rel = 'stylesheet';
    css.href = new URL('css/question-notes.css', ROOT).href;
    css.dataset.questionNotesStyle = '';
    document.head.append(css);
  }
  const canonical = canonicalId(corpus, itemId, kind);
  const identity = canonical || itemId || 'unknown question';
  const control = element('div', 'question-notes-control');
  const button = element('button', 'question-notes-toggle', LOADING_LABEL);
  button.type = 'button';
  button.disabled = true;
  button.dataset.notesPlacement = 'loading';
  button.setAttribute('aria-label', `Explain ${identity} with notes`);
  button.setAttribute('aria-expanded', 'false');
  const count = element('div', 'question-notes-count');
  count.hidden = true;
  count.id = `question-notes-count-${sequence + 1}`;
  const panel = element('div', 'question-notes');
  panel.hidden = true;
  panel.id = `question-notes-${++sequence}`;
  panel.setAttribute('role', 'region');
  panel.setAttribute('aria-label', `Notes explanation for ${identity}`);
  button.setAttribute('aria-controls', panel.id);
  control.append(button, count, panel);
  container.append(control);
  let revision = 0;

  function applyPlacement(kind, record) {
    button.dataset.notesPlacement = kind;
    if (kind === 'unmapped') {
      button.disabled = true;
      button.textContent = UNMAPPED_LABEL;
      button.title = UNMAPPED_LABEL;
      button.setAttribute('aria-label', UNMAPPED_LABEL);
      count.hidden = true;
      button.removeAttribute('aria-describedby');
      return;
    }
    button.disabled = false;
    button.removeAttribute('title');
    button.textContent = panel.hidden ? EXPLAIN_CLOSED : EXPLAIN_OPEN;
    button.setAttribute('aria-label', panel.hidden ? `Explain ${identity} with notes` : `Hide notes for ${identity}`);
    if (kind === 'mapped' && record) {
      count.hidden = false;
      count.textContent = linkedCountLabel(record.passages.length);
      button.setAttribute('aria-describedby', count.id);
    } else {
      count.hidden = true;
      button.removeAttribute('aria-describedby');
    }
  }
  function close() {
    revision += 1;
    panel.hidden = true;
    panel.replaceChildren();
    button.setAttribute('aria-expanded', 'false');
    if (button.dataset.notesPlacement === 'unmapped') {
      button.disabled = true;
      button.textContent = UNMAPPED_LABEL;
      button.setAttribute('aria-label', UNMAPPED_LABEL);
      return;
    }
    button.textContent = EXPLAIN_CLOSED;
    button.setAttribute('aria-label', `Explain ${identity} with notes`);
  }
  function showActive(content, passages, index) {
    const chips = element('div', 'question-notes-chips');
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', 'Linked passages');
    passages.forEach((passage, i) => {
      const chip = element('button', 'question-notes-chip', `${i + 1} \u00B7 ${passage.chip}`);
      chip.type = 'button';
      chip.setAttribute('aria-pressed', i === index ? 'true' : 'false');
      chip.addEventListener('click', () => {
        showActive(content, passages, i);
        content.querySelectorAll('.question-notes-chip')[i].focus();
      });
      chip.addEventListener('keydown', event => {
        const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
          : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
        if (!step) return;
        event.preventDefault();
        const next = (i + step + passages.length) % passages.length;
        showActive(content, passages, next);
        content.querySelectorAll('.question-notes-chip')[next].focus();
      });
      chips.append(chip);
    });
    const nodes = [];
    if (passages.length > 1) nodes.push(chips, element('p', 'question-notes-meta', `Passage ${index + 1} of ${passages.length}`));
    nodes.push(renderActive(passages[index], index + 1, passages.length));
    content.replaceChildren(...nodes);
  }
  if (canonical) {
    placementIndexOnce().then(data => {
      if (!container.isConnected) return;
      try {
        const record = findRecord(data, corpus, canonical);
        applyPlacement(notesPlacement(record), record);
      } catch {
        applyPlacement('unknown', null);
      }
    }).catch(() => {
      if (container.isConnected) applyPlacement('unknown', null);
    });
  } else applyPlacement('unknown', null);
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    if (!panel.hidden) { close(); button.focus(); return; }
    panel.hidden = false;
    panel.dataset.state = 'loading';
    button.setAttribute('aria-expanded', 'true');
    button.textContent = EXPLAIN_OPEN;
    button.setAttribute('aria-label', `Hide notes for ${identity}`);
    const current = ++revision;
    const head = element('div', 'question-notes-head');
    head.append(element('h3', '', 'Notes explanation'));
    const dismiss = element('button', 'question-notes-close', 'Close notes');
    dismiss.type = 'button';
    dismiss.addEventListener('click', () => { close(); button.focus(); });
    head.append(dismiss);
    const status = element('p', 'question-notes-status', LOADING_LABEL);
    status.setAttribute('role', 'status');
    const content = element('div', 'question-notes-content');
    panel.replaceChildren(head, status, content);
    dismiss.focus({ preventScroll: true });
    try {
      if (!canonical) throw new Error('This question has no supported source identity.');
      const data = JSON.parse(await readResource(new URL('question-notes/passages.json', ROOT), 'application/json', 5000000));
      if (current !== revision || !container.isConnected) return;
      const record = findRecord(data, corpus, canonical);
      if (!record) {
        status.textContent = UNMAPPED_LABEL;
        panel.dataset.state = 'missing';
        return;
      }
      const documents = new Map();
      const passages = await Promise.all(record.passages.map(p => resolvePassage(p, documents)));
      if (current !== revision || !container.isConnected) return;
      passages.forEach((passage, i) => { passage.chip = passageChipLabel(passage.boldText, i + 1); });
      const available = passages.filter(p => p.status === 'available');
      status.hidden = true;
      panel.dataset.state = available.length ? 'available' : passages[0].status;
      showActive(content, passages, 0);
    } catch (error) {
      if (current !== revision || !container.isConnected) return;
      panel.dataset.state = 'unavailable';
      status.hidden = false;
      status.textContent = loadFailureCopy(error);
    }
  });
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') { event.preventDefault(); close(); button.focus(); }
  });
}
