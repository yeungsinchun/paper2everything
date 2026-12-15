// Run against a repository-root server at 127.0.0.1:18641:
// CHROME_DEVTOOLS_AXI_SESSION=<session> chrome-devtools-axi run < paper2notes/scripts/elective-practice.browser.mjs
// Set the viewport through chrome-devtools-axi before each run. Run at both required sizes.
// Keep the pre-change notes snapshot in .lavish/elective-practice/before/paper2notes/notes/.
const origin = 'http://127.0.0.1:18641';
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
  if (!response.ok) throw new Error('Elective catalog unavailable');
  return response.json();
});
const chapters = [...new Set(manifest.pages.map(p => p.route.slice(0, p.route.lastIndexOf('/'))))].sort();
const results = [], failures = [];
for (const selection of manifest.pages) {
  const dse = catalog.dse.filter(it => it.routes.includes(selection.route));
  const mcCount = selection.mc.length + dse.filter(it => it.type === 'mc').length;
  const lqCount = selection.lq.length + dse.filter(it => it.type === 'lq').length;
  try {
    await page.open(base + selection.route);
    for (const kind of ['mc', 'lq']) await page.wait(`#${kind}-quiz[data-quiz-ready="true"]`);
    const state = await page.eval(async () => {
      const visible = element => Boolean(element?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && element.getClientRects().length);
      await Promise.all([...document.querySelectorAll('.elective-practice img')].map(img => { img.loading = 'eager'; return img.decode(); }));
      const decks = [...document.querySelectorAll('.elective-practice')].map(deck => {
        const count = deck.querySelectorAll('.quiz-slide').length;
        const current = () => deck.querySelector('.quiz-slide.is-current');
        const caption = deck.querySelector('.quiz-paper-id');
        const container = deck.querySelector('.quiz-slides');
        const previous = deck.querySelector('[data-quiz-prev]');
        const next = deck.querySelector('[data-quiz-next]');
        previous.click();
        const wrapped = current().id;
        next.click();
        const slides = [];
        for (let i = 0; i < count; i++) {
          const slide = current();
          const bounds = container.getBoundingClientRect(), label = caption.getBoundingClientRect();
          if (!visible(caption) || label.left < bounds.left || label.right > bounds.right ||
              label.top < bounds.top || label.bottom > bounds.bottom || caption.scrollWidth > caption.clientWidth + 1) {
            throw new Error(`${slide.id}: clipped scan caption`);
          }
          const notice = slide.querySelector('[data-practice-notice]');
          const schemeGap = slide.querySelector('[data-practice-scheme-gap]');
          const controls = [...slide.querySelectorAll('[data-quiz-choice]')];
          const key = slide.dataset.quizAnswer;
          const choice = i % 2 === 0 && key ? (key === 'A' ? 'B' : 'A') : key || 'A';
          controls.find(b => b.dataset.quizChoice === choice)?.click();
          const feedback = slide.querySelector('.quiz-pct');
          const details = slide.querySelector('details.worked');
          const answerNotice = details?.querySelector('[data-practice-answer-notice]');
          if (details) details.querySelector('summary').click();
          const answerOpened = details ? details.open && [...details.querySelectorAll('img')].every(img => visible(img) && img.naturalWidth > 0) : false;
          const answerWarning = answerNotice ? { text: answerNotice.textContent, visible: visible(answerNotice) } : null;
          if (details) details.querySelector('summary').click();
          slides.push({ id: slide.id, source: slide.dataset.practiceSource || 'qb', status: deck.querySelector('.quiz-status').textContent,
            visible: [...deck.querySelectorAll('.quiz-slide')].filter(visible).length,
            guidance: [...deck.querySelectorAll('[data-practice-guidance]')].filter(visible).map(p => p.textContent),
            notice: notice ? { text: notice.textContent, visible: visible(notice) } : null,
            schemeGap: schemeGap ? { text: schemeGap.textContent, visible: visible(schemeGap) } : null,
            answerWarning, answerOpened, answerClosed: !details?.open, hasAnswer: Boolean(details),
            controls: controls.length, choice, result: slide.dataset.quizResult ?? null,
            disabled: controls.length === 4 && controls.every(b => b.disabled),
            feedback: feedback?.textContent || '', feedbackVisible: visible(feedback) });
          next.click();
        }
        return { kind: deck.dataset.quiz, title: deck.querySelector('h2').textContent, slides, wrapped,
          returned: current().id, saved: current().dataset.quizResult ?? null };
      });
      return { width: innerWidth, height: innerHeight, overflow: document.documentElement.scrollWidth > innerWidth + 1, decks };
    });
    assert(!state.overflow, 'horizontal overflow');
    const headings = { mc: 'Multiple Choice', lq: 'Long questions' };
    assert(state.decks.length === 2, 'practice deck count');
    for (const kind of ['mc', 'lq']) {
      const expected = [
        ...selection[kind].map(id => ({ ...manifest.items[id], id: `qb-${kind}-${id}`, source: 'qb' })),
        ...dse.filter(it => it.type === kind).map(it => ({ ...it, id: `paper2-${it.id}`, source: 'hkdse' })),
      ];
      const deck = state.decks.find(d => d.kind === kind);
      assert(expected.length > 0 && deck?.title === headings[kind] && deck.slides.length === expected.length, `${kind}: deck heading or count`);
      assert(deck.wrapped === expected.at(-1).id && deck.returned === expected[0].id && deck.saved === deck.slides[0].result, `${kind}: wrap and answer state`);
      for (const [i, item] of expected.entries()) {
        const slide = deck.slides[i];
        assert(slide.id === item.id && slide.source === item.source && slide.status === `${i + 1} of ${expected.length}` && slide.visible === 1, `${item.id}: navigation`);
        const guidance = kind === 'lq' && item.source === 'qb' && selection.note;
        assert(slide.guidance.length === (guidance ? 1 : 0) && (!guidance || slide.guidance[0] === guidance), `${item.id}: publisher guidance`);
        const notice = item.notices?.stem || item.note;
        if (notice) assert(slide.notice?.visible && slide.notice.text === notice, `${item.id}: hidden question notice`);
        const missingScheme = item.source === 'hkdse' && !item.key;
        assert(Boolean(slide.schemeGap) === missingScheme, `${item.id}: scheme gap`);
        if (missingScheme) assert(slide.schemeGap.visible && slide.schemeGap.text.includes('No marking scheme'), `${item.id}: hidden scheme gap`);
        if (kind === 'mc' && !item.incomplete) {
          const result = item.key ? (slide.choice === item.key ? 'right' : 'wrong') : null;
          const feedback = result === 'right' ? 'Right.' : result === 'wrong' ? `Not quite. It is ${item.key}.` : 'Answer key not available for this paper.';
          assert(slide.controls === 4 && slide.result === result && slide.disabled === Boolean(item.key) && slide.feedbackVisible && slide.feedback === feedback, `${item.id}: grading`);
        } else {
          assert(slide.controls === 0 && !slide.result, `${item.id}: unexpected MC grading`);
        }
        const hasAnswer = kind === 'lq' && item.source === 'qb';
        assert(slide.hasAnswer === hasAnswer && (!hasAnswer || (slide.answerOpened && slide.answerClosed)), `${item.id}: answer disclosure`);
        if (item.notices?.answer) assert(slide.answerWarning?.visible && slide.answerWarning.text === item.notices.answer, `${item.id}: hidden answer notice`);
      }
    }
    assert(await page.eval(() => document.querySelectorAll('.elective-practice [data-quiz-export]').length) === 1, 'question-sheet export availability');
    await page.eval(() => {
      window.__practiceExport = { html: '', prints: 0 };
      window.open = () => ({ document: { images: [], open() {}, write(html) { window.__practiceExport.html = html; }, close() {} }, focus() {}, print() { window.__practiceExport.prints++; } });
    });
    await page.click('#mc-quiz [data-quiz-export]');
    const exported = await page.eval(() => {
      const sheet = new DOMParser().parseFromString(window.__practiceExport.html, 'text/html');
      return { prints: window.__practiceExport.prints, papers: sheet.querySelectorAll('.paper').length, captions: [...sheet.querySelectorAll('.paper h2')].map(h => h.textContent),
        notices: [...sheet.querySelectorAll('.paper p')].map(p => ({ src: p.parentElement.querySelector('img').getAttribute('src'), text: p.textContent })) };
    });
    const parts = dse.reduce((count, it) => count + it.crops.length, 0);
    assert(exported.prints === 1 && exported.papers === selection.mc.length + selection.lq.length + parts, 'PDF export must include every question page');
    assert(exported.captions.filter(title => title.includes('Question bank')).length === selection.mc.length + selection.lq.length, 'PDF export must identify question-bank questions');
    assert(exported.captions.filter(title => title.includes('HKDSE Physics')).length === parts, 'PDF export must identify past-paper questions');
    for (const item of dse.filter(it => it.note)) {
      assert(exported.notices.some(n => n.src.endsWith(`/${item.crops[0].path}`) && n.text === item.note), `PDF export missing notice for ${item.id}`);
    }
    for (const id of [...selection.mc, ...selection.lq]) {
      const item = manifest.items[id];
      if (item.notices?.stem) assert(exported.notices.some(n => n.src.endsWith(`/${item.images.stem.published}`) && n.text === item.notices.stem), `PDF export missing notice for ${id}`);
    }
    results.push({ route: selection.route, mc: mcCount, lq: lqCount, width: state.width, height: state.height });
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
  await page.open(base + 'qb/index.html?dse-topic=E02#dse');
  await page.wait('#dse-grid .qb-card');
  assert(await page.eval(() => document.getElementById('dse-topic').value) === 'E02', 'Paper 2 URL filter');
  const bank = await page.eval(async () => {
    const select = (id, value) => {
      const field = document.getElementById(id);
      field.value = value;
      field.dispatchEvent(new Event('change'));
    };
    const visible = el => Boolean(el?.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && el.getClientRects().length);
    function openRow(card) {
      const open = card.querySelector('.qb-open');
      const scans = card.querySelector('.qb-scans');
      if (!visible(open) || visible(scans)) throw new Error('Expected a compact elective row');
      open.click();
      if (!visible(scans) || open.getAttribute('aria-expanded') !== 'true') throw new Error('Expected visible elective scans');
    }
    const lessonLink = link => [link.getAttribute('href').slice(3), link.textContent];
    const dseNotes = [], images = new Set();
    const search = document.getElementById('dse-search');
    let dseMC = 0, dseLQ = 0;
    for (const code of ['E01','E02','E03','E04']) {
      select('dse-topic', code);
      for (const kind of ['mc','lq']) {
        select('dse-type', kind);
        const shown = [...document.querySelectorAll('#dse-grid .qb-card')];
        if (shown.length !== (kind === 'mc' ? 128 : 16)) throw new Error(`Wrong ${code} ${kind} count`);
        if (kind === 'mc') dseMC += shown.length; else dseLQ += shown.length;
        shown.forEach(openRow);
        await Promise.all(shown.flatMap(card => [...card.querySelectorAll('img')]).map(async img => {
          img.loading = 'eager'; await img.decode();
          if (img.closest('a')?.href !== img.src || !img.naturalWidth) throw new Error(img.src);
          images.add(img.src);
        }));
      }
      select('dse-type', '');
      for (const card of document.querySelectorAll('#dse-grid .qb-card')) {
        openRow(card);
        const note = card.querySelector('.qb-card-note');
        const answer = card.querySelector('.qb-tag--ok');
        dseNotes.push({
          id: card.querySelector('input[data-id]').dataset.id.slice(4),
          lessons: [...card.querySelectorAll('.qb-card-note a[href^="../book"]')].map(lessonLink),
          schemes: [...card.querySelectorAll('.qb-card-note a:not([href^="../book"])')].map(a => a.getAttribute('href').slice(3)),
          answer: answer?.textContent, answerVisible: visible(answer),
          text: note?.textContent || '', visible: visible(note),
        });
      }
      const number = Number(code.slice(1));
      search.value = `2012 Q.${number}`;
      search.dispatchEvent(new Event('input'));
      const matches = document.querySelectorAll('#dse-grid .qb-card-id');
      if (matches.length !== 1 || matches[0].textContent !== `2012 · Q.${number}`) throw new Error(`${code}: displayed question search`);
      search.value = '';
      search.dispatchEvent(new Event('input'));
    }
    if (images.size !== 589) throw new Error(`Expected 589 distinct parts, got ${images.size}`);
    const dseAll = dseNotes.length;
    select('dse-type', 'mc');
    const first = document.querySelector('#dse-grid .qb-card');
    if (!visible(first)) throw new Error('Filtered question card is hidden');
    openRow(first);
    const crop = document.querySelector('#dse-grid .qb-fig img');
    crop.loading = 'eager';
    await crop.decode();
    const fullSize = crop.closest('a')?.href === crop.src;
    document.querySelector('#dse-grid input[data-id]').click();
    select('dse-type', 'lq');
    const schemeWorks = dseNotes.every(card => card.schemes.length === 0);
    await new Promise(resolve => {
      window.addEventListener('hashchange', resolve, { once: true });
      document.querySelector('.qb-tabs a[href="#qb"]').click();
    });
    const qbTopics = [], lessonLinks = new Set();
    let qbSelected = false;
    for (const option of document.querySelectorAll('#qb-topic option')) {
      if (!/^book[6-9]\//.test(option.value)) continue;
      select('qb-topic', option.value);
      const filters = {};
      for (const kind of ['', 'mc', 'lq']) {
        select('qb-type', kind);
        filters[kind || 'all'] = [...document.querySelectorAll('#qb-grid .qb-card')].map(card => {
          openRow(card);
          const note = card.querySelector('.qb-card-note');
          const pick = card.querySelector('input[data-id]');
          const links = [...card.querySelectorAll('.qb-card-note a[href^="../book"]')];
          for (const link of links) lessonLinks.add(link.href);
          if (!qbSelected) { pick.click(); qbSelected = true; }
          return { id: pick.dataset.id.slice(3), lessons: links.map(lessonLink), text: note?.textContent || '', visible: visible(note) };
        });
      }
      qbTopics.push({ topic: option.value, filters });
    }
    const lessonWorks = (await Promise.all([...lessonLinks].map(async href => (await fetch(href)).ok))).every(Boolean);
    const counts = document.querySelector('#sel-split').textContent;
    const overflow = document.documentElement.scrollWidth > innerWidth + 1;
    document.getElementById('clear-selection').click();
    return { dseAll, dseMC, dseLQ, fullSize, schemeWorks, lessonWorks, dseNotes, qbTopics, counts, overflow };
  });
  assert(bank.dseAll === 576 && bank.dseMC === 512 && bank.dseLQ === 64, 'Paper 2 filter counts');
  const checkLessons = (card, item) => {
    const expected = item.routes.map(route => [route, catalog.lessonLabels[route]]);
    assert(card && JSON.stringify(card.lessons) === JSON.stringify(expected), `QB lesson links differ for ${item.id}`);
  };
  for (const item of catalog.dse) {
    const card = bank.dseNotes.find(n => n.id === item.id);
    checkLessons(card, item);
    if (item.note) assert(card.visible && card.text.includes(item.note), `QB card missing visible notice for ${item.id}`);
    assert(card.answer === item.key && card.answerVisible === Boolean(item.key), `Unexpected or hidden bank key for ${item.id}`);
    if (!item.key) assert(card.visible && card.text.includes('No marking scheme available here.'), `QB card missing visible scheme gap for ${item.id}`);
  }
  const reviewedQb = Object.entries(manifest.items).map(([id, item]) => ({ id, ...item,
    routes: manifest.pages.filter(p => p[item.type].includes(id)).map(p => p.route) }));
  assert(JSON.stringify(bank.qbTopics.map(t => t.topic).sort()) === JSON.stringify(chapters), 'elective question-bank topics');
  for (const { topic, filters } of bank.qbTopics) {
    const reviewed = reviewedQb.filter(it => it.routes.some(route => route.startsWith(`${topic}/`)));
    for (const kind of ['all', 'mc', 'lq']) {
      const expected = reviewed.filter(it => kind === 'all' || it.type === kind);
      const cards = filters[kind];
      assert(JSON.stringify(cards.map(c => c.id).sort()) === JSON.stringify(expected.map(it => it.id).sort()), `${topic}: ${kind} question-bank filter`);
      for (const item of expected) {
        const card = cards.find(c => c.id === item.id);
        checkLessons(card, item);
        if (item.notices) assert(card.visible && Object.values(item.notices).every(note => card.text.includes(note)), `QB card missing visible notice for ${item.id}`);
      }
    }
  }
  assert(bank.fullSize && bank.schemeWorks && bank.lessonWorks, 'question bank links');
  assert(!bank.overflow && bank.counts === 'DSE 1 · QB 1', 'question bank layout or source selection');
  console.log('BANK', JSON.stringify({ dseAll: bank.dseAll, dseMC: bank.dseMC, dseLQ: bank.dseLQ,
    qbTopics: bank.qbTopics.length, qbItems: reviewedQb.length, counts: bank.counts }));
} catch (error) { failures.push({ route: 'Question bank', error: String(error) }); }
for (const chapter of chapters) {
  try {
    const chapterUrl = base + chapter + '/index.html';
    await page.open(chapterUrl);
    const links = await page.eval(() => [...document.querySelectorAll('main a[href*="?dse-topic="]')].map(a => a.href));
    assert(links.length === 2 && links[0].endsWith('#dse') && links[1].endsWith('#qb'), 'chapter practice links');
    assert(links[0].split('#')[0] === links[1].split('#')[0], 'chapter links disagree');
    for (const [index, link] of links.entries()) {
      if (index) await page.open(chapterUrl);
      await page.open(link);
      await page.wait('#qb-grid .qb-card');
      const actual = await page.eval(async () => {
        await document.fonts.ready;
        const heading = document.querySelector('.qb-store:target h2').getBoundingClientRect();
        const bar = document.getElementById('selection-summary').getBoundingClientRect();
        if (heading.top < bar.bottom || heading.bottom > innerHeight) throw new Error(`${location.hash}: heading outside visible area`);
        return ['dse', 'qb'].map(store => ({
          topic: document.getElementById(`${store}-topic`).value,
          ids: [...document.querySelectorAll(`#${store}-grid input[data-id]`)].map(input => input.dataset.id).sort(),
        }));
      });
      for (const [i, store] of ['dse', 'qb'].entries()) {
        const ids = catalog[store].filter(q => q.routes.some(route => route.startsWith(chapter + '/')))
          .map(q => `${store}:${q.id}`).sort();
        assert(actual[i].topic === chapter && JSON.stringify(actual[i].ids) === JSON.stringify(ids), `${store} chapter filter`);
      }
    }
    console.log('CHAPTER', chapter);
  } catch (error) { failures.push({ route: chapter, error: String(error) }); }
}
// The AXI bridge discards console output on an uncaught error. Preserve every result.
// The driver must require SUMMARY.failures to be empty, not just a zero CLI exit code.
console.log('SUMMARY', JSON.stringify({ pages: results.length, mc: results.reduce((n,r) => n+r.mc, 0), lq: results.reduce((n,r) => n+r.lq, 0), failures }));
