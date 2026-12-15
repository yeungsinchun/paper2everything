import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import vm from 'node:vm';
import { auditAgainstStore, loadStore, quizKeys, REPO_ROOT } from './checks/quiz-store-audit.mjs';

const BOOK1_QUIZ_DATA = join(REPO_ROOT, 'paper2notes', 'notes', 'book1', 'js', 'quiz-data.js');
const SHARED_CHECKS = join(REPO_ROOT, 'paper2notes', 'notes', 'js', 'checks.js');
const OVERRIDES = join(REPO_ROOT, 'paper2db', 'scripts', 'answer_key_overrides.json');

function makeElement(tag, attrs = {}) {
  const classes = new Set((attrs.class || '').split(/\s+/).filter(Boolean));
  const el = {
    tagName: tag.toUpperCase(),
    id: attrs.id || '',
    attrs: { ...attrs },
    _listeners: new Map(),
    children: [],
    parentNode: null,
    hidden: Boolean(attrs.hidden),
    disabled: false,
    _text: '',
    get textContent() {
      return this.children.length ? this.children.map((c) => c.textContent).join('') : this._text;
    },
    set textContent(v) {
      this._text = String(v);
      this.children = [];
    },
    get className() {
      return [...classes].join(' ');
    },
    set className(v) {
      classes.clear();
      for (const name of String(v).split(/\s+/).filter(Boolean)) classes.add(name);
    },
    classList: {
      add(...names) { for (const n of names) classes.add(n); },
      remove(...names) { for (const n of names) classes.delete(n); },
      toggle(name, force) {
        const on = force === undefined ? !classes.has(name) : Boolean(force);
        if (on) classes.add(name); else classes.delete(name);
        return on;
      },
      contains(name) { return classes.has(name); },
    },
    getAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
    },
    setAttribute(name, value) {
      this.attrs[name] = String(value);
      if (name === 'id') this.id = String(value);
      if (name === 'class') this.className = String(value);
    },
    hasAttribute(name) {
      return Object.prototype.hasOwnProperty.call(this.attrs, name);
    },
    removeAttribute(name) {
      delete this.attrs[name];
    },
    appendChild(child) {
      child.parentNode = this;
      this.children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      child.parentNode = this;
      const i = ref ? this.children.indexOf(ref) : -1;
      if (i >= 0) this.children.splice(i, 0, child);
      else this.children.push(child);
      return child;
    },
    removeChild(child) {
      const i = this.children.indexOf(child);
      if (i >= 0) this.children.splice(i, 1);
      child.parentNode = null;
      return child;
    },
    get firstChild() {
      return this.children[0] || null;
    },
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    },
    dispatchEvent(ev) {
      let cur = this;
      while (cur) {
        for (const fn of (cur._listeners && cur._listeners.get(ev.type)) || []) fn(ev);
        cur = cur.parentNode;
      }
    },
    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    },
    closest(selector) {
      let cur = this;
      while (cur) {
        if (matches(cur, selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    },
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (matches(child, selector)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
  };
  return el;
}

function matches(el, selector) {
  if (!el || !el.tagName) return false;
  return selector.split(',').some((part) => {
    const s = part.trim();
    if (s.startsWith('.')) return el.classList.contains(s.slice(1));
    const attrEq = s.match(/^\[([a-zA-Z0-9_-]+)="([^"]*)"\]$/);
    if (attrEq) return el.getAttribute(attrEq[1]) === attrEq[2];
    const attrOnly = s.match(/^\[([a-zA-Z0-9_-]+)\]$/);
    if (attrOnly) return el.hasAttribute(attrOnly[1]);
    return el.tagName === s.toUpperCase();
  });
}

function bootQuizWithChecksBeforeData(slideId, captionText) {
  const root = makeElement('body');
  const deck = makeElement('section', { id: 'mc-quiz', 'data-quiz': 'mc' });
  const slidesBox = makeElement('div', { class: 'quiz-slides' });
  const slide = makeElement('article', { class: 'quiz-slide', id: slideId });
  const cap = makeElement('figcaption');
  cap.textContent = captionText;
  slide.appendChild(cap);
  slidesBox.appendChild(slide);
  deck.appendChild(slidesBox);
  root.appendChild(deck);

  const domReady = [];
  const doc = {
    readyState: 'loading',
    currentScript: { src: 'http://127.0.0.1:8000/js/checks.js' },
    querySelector: (sel) => root.querySelector(sel),
    querySelectorAll: (sel) => root.querySelectorAll(sel),
    createElement: (tag) => makeElement(tag),
    createTextNode: (text) => ({ textContent: String(text), children: [], parentNode: null }),
    addEventListener(type, fn) {
      if (type === 'DOMContentLoaded') domReady.push(fn);
    },
  };

  const sandbox = {
    window: null,
    document: doc,
    URL,
    console: { error() {} },
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);

  // Match Book 1's actual HTML script order: shared checks.js runs before book1/js/quiz-data.js.
  vm.runInContext(readFileSync(SHARED_CHECKS, 'utf8'), sandbox, { filename: 'checks.js' });
  vm.runInContext(readFileSync(BOOK1_QUIZ_DATA, 'utf8'), sandbox, { filename: 'quiz-data.js' });
  doc.readyState = 'interactive';
  for (const fn of domReady) fn();

  return { deck, slide };
}

// Intent: resolve the Book 1 quiz-store disagreements for 2013 Q1 and 2021 Q3 against the approved answer source.
test('Book 1 quiz-data.js agrees with the approved overrides and answer store for 2013 and 2021 keys', () => {
  const keys = quizKeys(readFileSync(BOOK1_QUIZ_DATA, 'utf8'));
  const store = loadStore();
  const overrides = JSON.parse(readFileSync(OVERRIDES, 'utf8'));

  for (const [id, year, q, option, pct] of [
    ['dse-mc-2013-1', '2013', '1', 'B', 54],
    ['dse-mc-2013-3', '2013', '3', 'C', 53],
    ['dse-mc-2021-3', '2021', '3', 'C', 53],
  ]) {
    assert.equal(overrides[year][q]['Correct Option'], option, `${id} override option`);
    assert.equal(overrides[year][q]['Correct percentage'], pct, `${id} override pct`);
    assert.equal(store.get(id).answer.option, option, `${id} store option`);
    assert.equal(store.get(id).answer.percentage, pct, `${id} store pct`);
    assert.deepEqual(keys[id], { option, pct }, `${id} Book 1 quiz-data.js`);
  }

  const audit = auditAgainstStore();
  assert.deepEqual(audit.problems, []);
});

// Intent: Book 1 pages load checks.js before quiz-data.js; students picking answers must receive the store's verdict.
test('checks.js grades Book 1 2013 Q1 (B, 54%) and 2021 Q3 (C, 53%) when quiz-data.js loads after checks.js', () => {
  for (const [slideId, caption, rightChoice, wrongChoice, pct] of [
    ['dse-mc-2013-1', '2013/1 MC', 'B', 'A', 54],
    ['dse-mc-2021-3', '2021/3 MC', 'C', 'A', 53],
  ]) {
    const rightRun = bootQuizWithChecksBeforeData(slideId, caption);
    const rightBtn = rightRun.slide.querySelector(`[data-quiz-choice="${rightChoice}"]`);
    rightBtn.dispatchEvent({ type: 'click', target: rightBtn, preventDefault() {} });
    assert.equal(rightRun.slide.getAttribute('data-quiz-result'), 'right', `${slideId} right pick`);
    assert.equal(rightRun.slide.querySelector('.quiz-pct').textContent, `Right. ${pct}% got it`);

    const wrongRun = bootQuizWithChecksBeforeData(slideId, caption);
    const wrongBtn = wrongRun.slide.querySelector(`[data-quiz-choice="${wrongChoice}"]`);
    wrongBtn.dispatchEvent({ type: 'click', target: wrongBtn, preventDefault() {} });
    assert.equal(wrongRun.slide.getAttribute('data-quiz-result'), 'wrong', `${slideId} wrong pick`);
    assert.equal(wrongRun.slide.querySelector('.quiz-pct').textContent, `Not quite. It is ${rightChoice}. ${pct}% got it`);
  }
});
