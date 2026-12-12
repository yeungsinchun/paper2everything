import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const runtime = readFileSync(new URL('../notes/book2/js/figure-motion.js', import.meta.url), 'utf8');

// Drive one figure with a 1 s clock, real event dispatch, and optional viewport observation.
function scene({ reduced = false, observer = true, continuous = false } = {}) {
  const media = Object.assign(new EventTarget(), { matches: reduced });
  const button = Object.assign(new EventTarget(), { hidden: true });
  const attrs = new Map();
  const part = {
    dataset: { move: '100,0' },
    hasAttribute: name => name === 'data-move',
    setAttribute: (name, value) => attrs.set(name, value),
  };
  const stage = {
    dataset: { motion: continuous ? 'continuous' : 'clip', period: '1000' },
    querySelector: () => continuous ? null : button,
    querySelectorAll: () => [part],
  };
  const doc = Object.assign(new EventTarget(), { hidden: false, querySelectorAll: () => [stage] });
  let reportIntersection, nextId = 0;
  const frames = new Map();
  runInNewContext(runtime, {
    document: doc, matchMedia: () => media, getComputedStyle: () => ({ getPropertyValue: () => '1s' }),
    IntersectionObserver: observer ? class {
      constructor(report) { reportIntersection = report; }
      observe(element) { assert.equal(element, stage); }
    } : undefined,
    requestAnimationFrame: fn => { frames.set(++nextId, fn); return nextId; },
    cancelAnimationFrame: id => frames.delete(id),
    addEventListener() {},
  });
  return {
    button, frames,
    transform: () => attrs.get('transform'),
    intersect(ratio) { reportIntersection?.([{ intersectionRatio: ratio }]); },
    preference(value) { media.matches = value; media.dispatchEvent(new Event('change')); },
    tabHidden(value) { doc.hidden = value; doc.dispatchEvent(new Event('visibilitychange')); },
    replay() { button.dispatchEvent(new Event('click')); },
    frame(now) {
      const callbacks = [...frames.values()];
      frames.clear();
      for (const callback of callbacks) callback(now);
    },
  };
}

function expectClipToFinish(s) {
  assert.equal(s.frames.size, 1);
  assert.equal(s.button.hidden, true);
  s.frame(100); s.frame(600);
  assert.equal(s.transform(), 'translate(50 0)');
  s.frame(1100);
  assert.equal(s.transform(), 'translate(100 0)');
  assert.equal(s.frames.size, 0);
  assert.equal(s.button.hidden, false);
}

test('initial reduced motion settles; turning it off plays a visible clip exactly once', () => {
  const s = scene({ reduced: true });
  s.intersect(1);
  assert.equal(s.frames.size, 0);
  assert.equal(s.transform(), 'translate(100 0)');
  assert.equal(s.button.hidden, true);
  s.preference(false);
  expectClipToFinish(s);
  s.intersect(0); s.intersect(1);
  assert.equal(s.frames.size, 0);
});

test('enabling reduced motion stops a running clip; disabling offscreen waits for re-entry', () => {
  const s = scene();
  s.intersect(1); s.frame(100); s.frame(400);
  s.preference(true);
  assert.equal(s.frames.size, 0);
  assert.equal(s.transform(), 'translate(100 0)');
  assert.equal(s.button.hidden, true);
  s.intersect(0); s.preference(false);
  assert.equal(s.frames.size, 0);
  s.intersect(1);
  expectClipToFinish(s);
});

test('without IntersectionObserver the finite clip stays still until Replay, then settles again', () => {
  const s = scene({ observer: false });
  assert.equal(s.transform(), 'translate(100 0)');
  assert.equal(s.button.hidden, false);
  s.tabHidden(true); s.tabHidden(false);
  assert.equal(s.frames.size, 0);
  s.replay();
  expectClipToFinish(s);
  s.preference(true); s.preference(false);
  assert.equal(s.frames.size, 0);
  assert.equal(s.button.hidden, false);
  s.replay();
  expectClipToFinish(s);
});

test('continuous figures use a representative still when reduced or viewport observation is unavailable', () => {
  const s = scene({ continuous: true, reduced: true });
  s.intersect(1);
  assert.equal(s.transform(), 'translate(12.5 0)');
  s.preference(false); s.frame(100); s.frame(600);
  assert.equal(s.transform(), 'translate(50 0)');
  s.preference(true);
  assert.equal(s.frames.size, 0);
  assert.equal(s.transform(), 'translate(12.5 0)');
  const fallback = scene({ continuous: true, observer: false });
  fallback.preference(true); fallback.preference(false);
  fallback.tabHidden(true); fallback.tabHidden(false);
  assert.equal(fallback.frames.size, 0);
  assert.equal(fallback.transform(), 'translate(12.5 0)');
});
