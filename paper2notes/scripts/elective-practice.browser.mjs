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
const catalog = await page.eval(async () => {
  const response = await fetch('qb/data/electives.json');
  if (!response.ok) throw new Error('elective catalog unavailable');
  return response.json();
});
const results = [], failures = [];
for (const selection of manifest.pages) {
  const atomic = catalog.atomic.filter(it => it.routes.includes(selection.route));
  const mcCount = selection.mc.length + atomic.filter(it => it.type === 'mc').length;
  const lqCount = selection.lq.length + atomic.filter(it => it.type === 'lq').length;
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
    assert(mc.slides.length === mcCount && mc.visible === 1, 'MC counts or visibility');
    if (lqCount) {
      assert(lq?.title === 'Long questions', 'LQ practice heading');
      assert(lq.slides.length === lqCount && lq.choices === 0, 'LQ counts or unexpected MC answer buttons');
      assert(lq.visible === 1, 'LQ visibility');
      assert(!state.gap, 'unexpected source-gap statement beside an LQ deck');
    } else {
      assert(state.decks.length === 1, 'dead LQ practice surface');
      assert(state.gap.includes(selection.note), 'missing source-gap explanation');
    }
    const damaged = new Set(['PHY16011121', 'PHY16021122']);
    async function checkQb(id, wrong) {
      const key = manifest.items[id].key;
      const choice = wrong && key === 'A' ? 'B' : wrong ? 'A' : key;
      if (!damaged.has(id)) await page.click(`#mc-quiz .is-current [data-quiz-choice="${choice}"]`);
      const state = await page.eval(() => {
        const slide = document.querySelector('#mc-quiz .is-current');
        const controls = [...slide.querySelectorAll('[data-quiz-choice]')];
        return { id: slide.id, result: slide.dataset.quizResult, feedback: slide.querySelector('.quiz-pct')?.textContent,
          disabled: controls.length === 4 && controls.every(b => b.disabled), controls: controls.length,
          notice: slide.querySelector('[data-practice-notice]')?.textContent };
      });
      assert(state.id === `qb-mc-${id}`, 'question navigation');
      if (damaged.has(id)) {
        assert(!state.result && state.controls === 0 && state.notice.includes('Do not attempt this item.'), 'incomplete question cannot be graded');
      } else {
        assert(state.result === (wrong ? 'wrong' : 'right') && state.disabled && state.feedback === (wrong ? `Not quite. It is ${key}.` : 'Right.'), 'QB grading');
      }
      return state.result ?? null;
    }
    const firstResult = await checkQb(selection.mc[0], true);
    await page.click('#mc-quiz [data-quiz-next]');
    assert(await page.eval(() => document.querySelector('#mc-quiz .quiz-status').textContent) === `2 of ${mcCount}`, 'next slide');
    await checkQb(selection.mc[1], false);
    await page.click('#mc-quiz [data-quiz-prev]');
    assert(await page.eval(() => document.querySelector('#mc-quiz .is-current').dataset.quizResult ?? null) === firstResult, 'answer state survives navigation');
    await page.click('#mc-quiz [data-quiz-prev]');
    assert(await page.eval(() => document.querySelector('#mc-quiz .quiz-status').textContent) === `${mcCount} of ${mcCount}`, 'previous slide wraps');
    const firstDse = atomic.find(it => it.type === 'mc');
    if (firstDse) {
      for (let i = 0; i <= selection.mc.length; i++) await page.click('#mc-quiz [data-quiz-next]');
      assert(await page.eval(() => document.querySelector('#mc-quiz .is-current').dataset.practiceSource) === 'hkdse', 'past-paper source label');
      const key = catalog.schemes[firstDse.year]?.mcKeys[firstDse.number - 1];
      await page.click(`#mc-quiz .is-current [data-quiz-choice="${key || 'A'}"]`);
      assert(await page.eval(() => document.querySelector('#mc-quiz .is-current .quiz-pct').textContent) === (key ? 'Right.' : 'Answer key not available for this paper.'), 'official-key handling');
      const unkeyed = atomic.filter(it => it.type === 'mc').at(-1);
      if (!catalog.schemes[unkeyed.year]) {
        const feedback = await page.eval(() => {
          const deck = document.querySelector('#mc-quiz');
          for (let i = 0; i < deck.querySelectorAll('.quiz-slide').length; i++) {
            if (/atomic-world-(2026|Sample)-/.test(deck.querySelector('.is-current').id)) break;
            deck.querySelector('[data-quiz-next]').click();
          }
          deck.querySelector('.is-current [data-quiz-choice]').click();
          return deck.querySelector('.is-current .quiz-pct').textContent;
        });
        assert(feedback === 'Answer key not available for this paper.', 'unverified answer must not be graded');
      }
    }
    if (selection.lq.length) {
      await page.click('#lq-quiz details summary');
      assert(await page.eval(() => document.querySelector('#lq-quiz details').open), 'answer disclosure opens');
      await page.click('#lq-quiz details summary');
      assert(!(await page.eval(() => document.querySelector('#lq-quiz details').open)), 'answer disclosure closes');
      await page.click('#lq-quiz [data-quiz-next]');
      assert(await page.eval(() => document.querySelector('#lq-quiz .quiz-status').textContent) === `${lqCount > 1 ? 2 : 1} of ${lqCount}`, 'LQ navigation');
      const dse = atomic.find(it => it.type === 'lq');
      if (dse && catalog.schemes[dse.year]) {
        await page.click('#lq-quiz .is-current details summary');
        assert(await page.eval(() => document.querySelector('#lq-quiz .is-current details[open] img')?.naturalWidth > 0), 'Atomic World marking scheme opens');
      }
    }
    await page.eval(() => {
      window.__practiceExport = { html: '', prints: 0 };
      window.open = () => ({ document: { images: [], open() {}, write(html) { window.__practiceExport.html = html; }, close() {} }, focus() {}, print() { window.__practiceExport.prints++; } });
    });
    assert(await page.eval(() => document.querySelectorAll('.elective-practice [data-quiz-export]').length) === 1, 'one question-sheet export per lesson');
    await page.click('#mc-quiz [data-quiz-export]');
    const exported = await page.eval(() => {
      const sheet = new DOMParser().parseFromString(window.__practiceExport.html, 'text/html');
      return { prints: window.__practiceExport.prints, papers: sheet.querySelectorAll('.paper').length, captions: [...sheet.querySelectorAll('.paper h2')].map(h => h.textContent),
        notices: [...sheet.querySelectorAll('.paper p')].map(p => ({ src: p.parentElement.querySelector('img').getAttribute('src'), text: p.textContent })) };
    });
    const parts = atomic.reduce((count, it) => count + it.crops.length, 0);
    assert(exported.prints === 1 && exported.papers === selection.mc.length + selection.lq.length + parts, 'PDF export must include every question page');
    assert(exported.captions.some(title => title.includes('Question bank')), 'PDF export must identify question-bank questions');
    assert(exported.captions.filter(title => title.includes('HKDSE Physics')).length === parts, 'PDF export must identify past-paper questions');
    for (const item of atomic.filter(it => it.note)) {
      assert(exported.notices.some(n => n.src.endsWith(`/${item.crops[0].path}`) && n.text === item.note), `PDF export missing notice for ${item.id}`);
    }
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
try {
  await page.open(base + 'qb/index.html?dse-topic=atomic-all#dse');
  await page.wait('#dse-grid .qb-card');
  const bank = await page.eval(async () => {
    const select = (id, value) => {
      const field = document.getElementById(id);
      field.value = value;
      field.dispatchEvent(new Event('change'));
    };
    const cards = [...document.querySelectorAll('#dse-grid .qb-card')];
    const dseAll = cards.length;
    const dseNotes = cards.map(card => ({
      id: card.querySelector('input[data-id]').dataset.id.slice(4),
      routes: [...card.querySelectorAll('.qb-card-note a[href^="../book7/"]')].map(a => a.getAttribute('href').slice(3)),
      text: card.querySelector('.qb-card-note')?.textContent || '',
    }));
    select('dse-type', 'mc');
    const dseMC = document.querySelectorAll('#dse-grid .qb-card').length;
    const crop = document.querySelector('#dse-grid .qb-fig img');
    crop.loading = 'eager';
    await crop.decode();
    const fullSize = crop.closest('a')?.href === crop.src;
    document.querySelector('#dse-grid input[data-id]').click();
    select('dse-type', 'lq');
    const dseLQ = document.querySelectorAll('#dse-grid .qb-card').length;
    const schemeWorks = await Promise.all(['2012', '2019', '2020'].map(async year => {
      const link = document.querySelector(`#dse-grid .qb-card-note a[href$="${year}-scheme.webp"]`);
      return Boolean(link && (await fetch(link.href)).ok);
    })).then(results => results.every(Boolean));
    select('qb-topic', 'book7/ch01-photoelectric-effect');
    const qbAll = document.querySelectorAll('#qb-grid .qb-card').length;
    select('qb-type', 'lq');
    const qbLQ = document.querySelectorAll('#qb-grid .qb-card').length;
    const lesson = document.querySelector('#qb-grid .qb-card-note a[href$="1-1.html"]');
    const lessonWorks = lesson && (await fetch(lesson.href)).ok;
    document.querySelector('#qb-grid input[data-id]').click();
    return { dseAll, dseMC, dseLQ, qbAll, qbLQ, fullSize, schemeWorks, lessonWorks, dseNotes,
      counts: document.querySelector('#sel-split').textContent, overflow: document.documentElement.scrollWidth > innerWidth + 1 };
  });
  assert(bank.dseAll === 144 && bank.dseMC === 128 && bank.dseLQ === 16, 'Atomic World filters do not expose the approved questions');
  for (const item of catalog.atomic) {
    const card = bank.dseNotes.find(n => n.id === item.id);
    assert(card && JSON.stringify(card.routes) === JSON.stringify(item.routes), `QB lesson links differ for ${item.id}`);
    if (item.note) assert(card.text.includes(item.note), `QB card missing notice for ${item.id}`);
  }
  const photo = catalog.qb.filter(it => it.routes.some(r => r.startsWith('book7/ch01-photoelectric-effect/')));
  assert(bank.qbAll === photo.length && bank.qbLQ === photo.filter(it => it.type === 'lq').length, 'elective question-bank filters');
  assert(bank.fullSize && bank.schemeWorks && bank.lessonWorks, 'question bank links');
  assert(!bank.overflow && bank.counts === 'DSE 1 · QB 1', 'question bank layout or source selection');
  console.log('BANK', JSON.stringify(bank));
} catch (error) { failures.push({ route: 'Question bank', error: String(error) }); }
// The AXI bridge discards console output on an uncaught error. Preserve every result.
// The driver must require SUMMARY.failures to be empty, not just a zero CLI exit code.
console.log('SUMMARY', JSON.stringify({ pages: results.length, mc: results.reduce((n,r) => n+r.mc, 0), lq: results.reduce((n,r) => n+r.lq, 0), failures }));
