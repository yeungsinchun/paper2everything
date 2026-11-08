// Run against a repository-root server at 127.0.0.1:8641:
// CHROME_DEVTOOLS_AXI_SESSION=<session> chrome-devtools-axi run < paper2notes/scripts/elective-practice.browser.mjs
// Set the viewport through chrome-devtools-axi before each run. Run at both required sizes.
// Keep the pre-change notes snapshot in .lavish/elective-practice/before/paper2notes/notes/.
const origin = 'http://127.0.0.1:8641';
const base = origin + '/paper2notes/notes/';
const assert = (condition, message) => { if (!condition) throw new Error(message); };
await page.open(base + 'index.html');
const manifest = await page.eval(async () => {
  const response = await fetch('../practice/electives.json');
  if (!response.ok) throw new Error('practice manifest unavailable');
  return response.json();
});
const results = [], failures = [];
for (const selection of manifest.pages) {
  try {
    await page.open(base + selection.route);
    await page.wait('#mc-quiz[data-quiz-ready="true"]');
    const state = await page.eval(async () => {
      await Promise.all([...document.querySelectorAll('.elective-practice img')].map(img => { img.loading = 'eager'; return img.decode(); }));
      return {
        width: innerWidth, height: innerHeight,
        overflow: document.documentElement.scrollWidth > innerWidth + 1,
        gap: document.querySelector('[data-practice-gap]')?.textContent || '',
        decks: [...document.querySelectorAll('.elective-practice')].map(deck => ({
          id: deck.id, title: deck.querySelector('h2').textContent,
          slides: [...deck.querySelectorAll('.quiz-slide')].map(slide => ({ id: slide.id, hidden: slide.hidden })),
          status: deck.querySelector('.quiz-status')?.textContent || '',
          choices: deck.querySelectorAll('[data-quiz-choice]').length,
          visible: [...deck.querySelectorAll('.quiz-slide')].filter(s => getComputedStyle(s).display !== 'none').length,
          note: deck.querySelector(':scope > p').textContent,
        }))
      };
    });
    const [mc, lq] = state.decks;
    assert(!state.overflow, 'horizontal overflow');
    assert(mc?.title === 'Multiple Choice', 'MC practice heading');
    assert(mc.slides.length === selection.mc.length && mc.visible === 1, 'MC counts or visibility');
    if (selection.lq.length) {
      assert(lq?.title === 'Long questions', 'LQ practice heading');
      assert(lq.slides.length === selection.lq.length && lq.choices === 0, 'LQ counts or unexpected MC answer buttons');
      assert(lq.visible === 1, 'LQ visibility');
      assert(!state.gap, 'unexpected source-gap statement beside an LQ deck');
    } else {
      assert(state.decks.length === 1, 'dead LQ practice surface');
      assert(state.gap.includes(selection.note), 'missing source-gap explanation');
    }
    const firstKey = manifest.items[selection.mc[0]].key;
    const wrong = firstKey === 'A' ? 'B' : 'A';
    await page.click(`#mc-quiz .quiz-slide.is-current [data-quiz-choice="${wrong}"]`);
    const wrongState = await page.eval(() => {
      const slide = document.querySelector('#mc-quiz .is-current');
      return { result: slide.dataset.quizResult, feedback: slide.querySelector('.quiz-pct').textContent, disabled: [...slide.querySelectorAll('button')].every(b => b.disabled) };
    });
    assert(wrongState.result === 'wrong' && wrongState.disabled && wrongState.feedback === `Not quite. It is ${firstKey}.`, 'wrong-answer grading');
    await page.click('#mc-quiz [data-quiz-next]');
    assert(await page.eval(() => document.querySelector('#mc-quiz .quiz-status').textContent) === '2 of 2', 'next slide');
    const secondKey = manifest.items[selection.mc[1]].key;
    await page.click(`#mc-quiz .quiz-slide.is-current [data-quiz-choice="${secondKey}"]`);
    assert(await page.eval(() => document.querySelector('#mc-quiz .is-current .quiz-pct').textContent) === 'Right.', 'correct-answer grading');
    await page.click('#mc-quiz [data-quiz-next]');
    assert(await page.eval(() => document.querySelector('#mc-quiz .is-current').dataset.quizResult) === 'wrong', 'answer state survives navigation');
    await page.click('#mc-quiz [data-quiz-prev]');
    assert(await page.eval(() => document.querySelector('#mc-quiz .quiz-status').textContent) === '2 of 2', 'previous slide wraps');
    if (selection.lq.length) {
      await page.click('#lq-quiz details summary');
      assert(await page.eval(() => document.querySelector('#lq-quiz details').open), 'answer disclosure opens');
      await page.click('#lq-quiz details summary');
      assert(!(await page.eval(() => document.querySelector('#lq-quiz details').open)), 'answer disclosure closes');
      await page.click('#lq-quiz [data-quiz-next]');
      assert(await page.eval(() => document.querySelector('#lq-quiz .quiz-status').textContent) === '1 of 1', 'single-question navigation');
    }
    await page.eval(() => {
      window.__practiceExport = { html: '', prints: 0 };
      window.open = () => ({ document: { images: [], open() {}, write(html) { window.__practiceExport.html = html; }, close() {} }, focus() {}, print() { window.__practiceExport.prints++; } });
    });
    await page.click('#mc-quiz [data-quiz-export]');
    const exported = await page.eval(() => ({ prints: window.__practiceExport.prints, papers: (window.__practiceExport.html.match(/class="paper"/g) || []).length, questionBank: window.__practiceExport.html.includes('question-bank question') }));
    assert(exported.prints === 1 && exported.papers === selection.mc.length + selection.lq.length, 'PDF export question count');
    assert(exported.questionBank, 'PDF export must identify question-bank questions');
    results.push({ route: selection.route, mc: mc.slides.length, lq: lq?.slides.length ?? 0, width: state.width, height: state.height });
    console.log('PASS', selection.route, JSON.stringify(results[results.length - 1]));
  } catch (error) { failures.push({ route: selection.route, error: String(error) }); console.log('FAIL', selection.route, String(error)); }
}

async function reference(prefix) {
  await page.open(prefix + 'book1/ch01-temperature-and-heat-transfer/1-1.html');
  await page.wait('#mc-quiz[data-quiz-ready="true"]');
  const initial = await page.eval(async () => {
    await Promise.all([...document.querySelectorAll('[data-quiz] img')].map(img => img.decode()));
    return [...document.querySelectorAll('[data-quiz]')].map(d => ({ id: d.id, slides: [...d.querySelectorAll('.quiz-slide')].map(s => s.id), pdfs: [...d.querySelectorAll('[data-quiz-export]')].map(a => a.getAttribute('href')), status: d.querySelector('.quiz-status').textContent }));
  });
  await page.click('#mc-quiz .is-current [data-quiz-choice="A"]');
  const verdict = await page.eval(() => document.querySelector('#mc-quiz .is-current .quiz-pct').textContent);
  await page.click('#mc-quiz [data-quiz-next]');
  const next = await page.eval(() => document.querySelector('#mc-quiz .quiz-status').textContent);
  await page.click('#mc-quiz [data-quiz-prev]');
  const previous = await page.eval(() => document.querySelector('#mc-quiz .quiz-status').textContent);
  await page.click('#lq-quiz [data-quiz-next]');
  const lq = await page.eval(() => ({ status: document.querySelector('#lq-quiz .quiz-status').textContent, choices: document.querySelectorAll('#lq-quiz [data-quiz-choice]').length }));
  return { initial, verdict, next, previous, lq };
}
try {
  const before = await reference(origin + '/.lavish/elective-practice/before/paper2notes/notes/');
  const after = await reference(base);
  assert(JSON.stringify(before) === JSON.stringify(after), 'Book 1 reference behavior changed');
  console.log('REFERENCE', JSON.stringify({ before, after }));
} catch (error) { failures.push({ route: 'Book 1 reference', error: String(error) }); }
// The AXI bridge discards console output on an uncaught error. Preserve every result.
// The driver must require SUMMARY.failures to be empty, not just a zero CLI exit code.
console.log('SUMMARY', JSON.stringify({ pages: results.length, mc: results.reduce((n,r) => n+r.mc, 0), lq: results.reduce((n,r) => n+r.lq, 0), failures }));
