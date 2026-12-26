import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

const origin = process.argv[2] || 'http://127.0.0.1:8768';
const env = { ...process.env, CHROME_DEVTOOLS_AXI_SESSION: `question-notes-focus-${process.pid}` };
const command = (...args) => execFileSync('chrome-devtools-axi', args, { encoding: 'utf8', env });
process.on('exit', () => command('stop'));
function evaluate(body) {
  const result = command('eval', `async () => { ${body}; return 'FOCUS_CHECK_PASSED'; }`);
  assert.ok(result.includes('FOCUS_CHECK_PASSED'), result);
}

function escapeAndCheckFocus() {
  command('press', 'Escape');
  evaluate(`
    const host = window.focusTestHost;
    const toggle = host.querySelector('.question-notes-toggle');
    if (!host.querySelector('.question-notes').hidden || document.activeElement !== toggle || toggle.getAttribute('aria-expanded') !== 'false') {
      throw new Error('Escape did not close notes and restore toggle focus');
    }
  `);
}

for (const page of ['qb/', 'book5/ch03-nuclear-energy/27-1.html']) {
  command('open', `${origin}/paper2notes/notes/${page}`);
  command('resize', '390', '844');
  evaluate(`
    const wait = async predicate => {
      for (let i = 0; i < 200; i++) {
        if (predicate()) return;
        await new Promise(resolve => setTimeout(resolve, 25));
      }
      throw new Error('Timed out waiting for question notes');
    };
    window.focusTestWait = wait;
    if (${JSON.stringify(page)} === 'qb/') {
      await wait(() => document.querySelector('#dse-grid .question-notes-toggle'));
      const search = document.getElementById('dse-search');
      search.value = '2018';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      window.focusTestHost = document.querySelector('#dse-grid input[data-id="dse:2018-31"]').closest('.qb-card');
      window.focusTestHost.querySelector('.qb-open').click();
      const scan = window.focusTestHost.querySelector('.qb-fig img');
      if (!scan.checkVisibility()) throw new Error('Open did not reveal the mapped question');
      scan.scrollIntoView({ block: 'center', behavior: 'instant' });
      await scan.decode();
    } else {
      await wait(() => document.querySelector('#dse-mc-2018-31 .question-notes-toggle'));
      const slide = document.getElementById('dse-mc-2018-31');
      const deck = slide.closest('[data-quiz]');
      for (let i = 0; i < 30 && slide.hidden; i++) deck.querySelector('[data-quiz-next]').click();
      if (slide.hidden) throw new Error('Question is not visible');
      window.focusTestHost = slide;
    }
    await wait(() => window.focusTestHost?.querySelector('.question-notes-toggle')?.dataset.notesPlacement === 'mapped');
    await wait(() => document.querySelector('link[data-question-notes-style]')?.sheet);
    const host = window.focusTestHost;
    const toggle = host.querySelector('.question-notes-toggle');
    toggle.focus();
    toggle.scrollIntoView({ block: 'end', behavior: 'instant' });
    // The phone dock reserves the last strip of the viewport for navigation.
    const dock = document.querySelector('.nav-bar')?.getBoundingClientRect();
    const edge = innerHeight - parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom);
    if (!dock || edge > dock.top || Math.abs(toggle.getBoundingClientRect().bottom - edge) > 1) {
      throw new Error('Explain must reach the bottom of the reading area without hiding behind the dock');
    }
    toggle.click();
    const dismiss = host.querySelector('.question-notes-close');
    function checkVisibleFocus() {
      const rect = dismiss.getBoundingClientRect();
      if (document.activeElement !== dismiss || rect.top < 0 || rect.bottom > dock.top ||
          rect.left < 0 || rect.right > innerWidth ||
          document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) !== dismiss) {
        throw new Error('Opening notes did not visibly focus Close notes');
      }
    }
    checkVisibleFocus();
    await wait(() => host.querySelector('.question-notes').dataset.state === 'available');
    checkVisibleFocus();
  `);
  command('press', 'Shift+Tab');
  evaluate(`
    const toggle = window.focusTestHost.querySelector('.question-notes-toggle');
    if (document.activeElement !== toggle || toggle.getAttribute('aria-expanded') !== 'true') {
      throw new Error('Shift+Tab did not focus Hide notes');
    }
  `);
  escapeAndCheckFocus();
  console.log(`${page}: mobile Close notes stays visible and Shift+Tab then Escape restores focus`);
  command('resize', '1280', '800');
  for (const activation of ['Enter', 'Space', 'click', 'ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']) {
    evaluate(`
      const host = window.focusTestHost;
      host.querySelector('.question-notes-toggle').click();
      await window.focusTestWait(() => host.querySelector('.question-notes').dataset.state === 'available');
      const chip = host.querySelectorAll('.question-notes-chip')[1];
      if (!chip) throw new Error('Second passage chip is missing');
      chip.focus();
    `);
    if (activation === 'click') evaluate(`document.activeElement.click()`);
    else command('press', activation);
    evaluate(`
      const host = window.focusTestHost;
      const chips = host.querySelectorAll('.question-notes-chip');
      const expected = ${activation.startsWith('Arrow') ? 0 : 1};
      if (document.activeElement !== chips[expected] || chips[expected].getAttribute('aria-pressed') !== 'true') {
        throw new Error('Activation lost focus or selected the wrong passage');
      }
      if (host.querySelectorAll('.question-notes-passage').length !== 1) throw new Error('Expected one active passage');
    `);
    escapeAndCheckFocus();
    console.log(`${page}: ${activation} preserves focus through Escape`);
  }
}
