/* Execute on the served 27-1.html chapter page through chrome-devtools-axi. */
export async function run() {
  const passed = [];
  const check = (condition, name) => { if (!condition) throw new Error(name); passed.push(name); };
  const slide = document.getElementById('dse-mc-2018-31');
  for (let i = 0; i < 200 && slide.querySelector('.question-notes-toggle')?.dataset.notesPlacement !== 'mapped'; i++) await new Promise(r => setTimeout(r, 25));
  const button = slide.querySelector('.question-notes-toggle');
  check(button?.dataset.notesPlacement === 'mapped' && !button.disabled, 'Mapped chapter slide can open notes');
  const deck = slide.closest('[data-quiz]');
  for (let i = 0; i < 30 && slide.hidden; i++) deck.querySelector('[data-quiz-next]').click();
  check(!slide.hidden, 'Existing deck navigation selects the real DSE question');
  check(document.querySelectorAll('.quiz-slide').length === document.querySelectorAll('.quiz-slide .question-notes-toggle').length, 'Every chapter DSE slide has a button');
  button.click();
  const panel = slide.querySelector('.question-notes');
  for (let i = 0; i < 200 && panel.dataset.state === 'loading'; i++) await new Promise(r => setTimeout(r, 25));
  check(panel.dataset.state === 'available' && panel.querySelectorAll('.question-notes-passage').length === 1 && panel.querySelectorAll('.question-notes-chip').length === 2 && panel.querySelectorAll('mark').length === 1, 'Chapter panel shows one active passage and chips for the rest');
  slide.querySelector('[data-quiz-choice="D"]').click();
  check(slide.dataset.quizResult === 'right' && slide.querySelector('.quiz-pct').textContent.includes('Right.'), 'Explanation preserves answer grading');
  check([...slide.querySelectorAll('[data-quiz-choice]')].every(b => b.disabled), 'Existing answer lock still applies');
  check(!window.NotesQuiz.sectionPapersHtml().includes('Notes explanation'), 'Question export excludes the notes panel');
  panel.querySelector('.question-notes-close').click();
  check(panel.hidden && document.activeElement === button, 'Chapter Close restores focus');
  const indexBefore = deck.querySelector('.quiz-status').textContent;
  deck.querySelector('[data-quiz-next]').click();
  check(deck.querySelector('.quiz-status').textContent !== indexBefore, 'Next question still works');
  for (const id of ['fission-def-1', 'chain-def-1']) {
    location.hash = `#${id}`;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    const top = document.getElementById(id).getBoundingClientRect().top;
    const headerBottom = document.querySelector('header.p2n-top').getBoundingClientRect().bottom;
    check(top >= headerBottom && top < innerHeight, `Deep link shows ${id} below the sticky header`);
  }
  for (const id of ['fission', 'fusion-def-1', 'chain-check-1', slide.id]) {
    check(getComputedStyle(document.getElementById(id)).scrollMarginTop === '0px', `${id} keeps its original scroll margin`);
  }
  check(document.documentElement.scrollWidth <= innerWidth, 'Chapter has no horizontal overflow');
  return { passed: passed.length, checks: passed };
}

export function checkPrint() {
  if (!matchMedia('print').matches) throw new Error('Enable print media before checking visibility');
  const controls = document.querySelectorAll('.question-notes-control');
  if (!controls.length) throw new Error('No explanation controls to check');
  for (const control of controls) {
    if (getComputedStyle(control).display !== 'none' || control.querySelector('.question-notes-toggle').getClientRects().length) {
      throw new Error('Print shows an explanation control');
    }
  }
  return { hiddenControls: controls.length };
}
