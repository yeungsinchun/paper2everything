/* Run on the served /paper2notes/notes/qb/ page, with the repository root served.
   chrome-devtools-axi eval 'async () => (await import("/paper2notes/scripts/question-notes.browser.mjs")).run()'
   Uses real published records. Only negative tests replace fetch responses in this page.
   No test reference enters the authored store. */
async function until(predicate, message = 'Timed out waiting for panel') {
  for (let i = 0; i < 200; i++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error(message);
}

async function waitForNotesAsset(frame, asset, fail) {
  if (fail) {
    const url = new URL(asset === 'module' ? '../notes/js/question-notes.mjs' : '../notes/css/question-notes.css', import.meta.url);
    await until(() => frame.contentWindow.performance.getEntriesByName(url.href).some(r => r.responseStatus === 503),
      `Expected ${asset} failure`);
  } else {
    await until(() => frame.contentDocument.querySelector('link[data-question-notes-style]')?.sheet, 'Missing notes styles');
  }
}

export async function checkLoading(asset, fail) {
  const frame = document.createElement('iframe');
  frame.src = new URL('../notes/qb/', import.meta.url);
  document.body.append(frame);
  const grids = [['dse', '2018 31', '2018-31'], ['qb', 'PHY15033101', 'PHY15033101']];
  const check = (ok, message) => { if (!ok) throw new Error(`${asset}: ${message}`); };
  try {
    await until(() => grids.every(([id]) => frame.contentDocument.querySelector(`#${id}-grid .qb-card`)),
      `Questions did not load while ${asset} was pending`);
    const doc = frame.contentDocument;
    const filter = (id, query) => {
      const search = doc.getElementById(`${id}-search`);
      search.value = query;
      search.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const current = grids.map(([id, query, item]) => {
      const grid = doc.getElementById(`${id}-grid`);
      const count = grid.querySelectorAll('.qb-card').length;
      filter(id, query);
      const pick = grid.querySelector(`input[data-id="${id}:${item}"]`);
      check(pick && grid.querySelectorAll('.qb-card').length < count, `${id} filter failed`);
      pick.click();
      return { grid, count, pick };
    });
    const selected = () => doc.getElementById('sel-count').textContent === '2 selected' &&
      current.every(({ pick }) => pick.isConnected && pick.checked);
    const controls = count => [...doc.querySelectorAll('.qb-card')].every(card =>
      card.querySelectorAll('.question-notes-toggle').length === count);
    check(selected(), 'Both selections must work before release');
    if (asset === 'module') check(controls(0), 'Controls appeared before the module loaded');
    else await until(() => controls(1), `Controls waited for ${asset}`);
    check((await fetch('/release')).ok, 'Expected optional requests were not pending');
    await until(() => doc.readyState === 'complete', 'Question bank did not finish loading');
    if (asset === 'math') check(Boolean(frame.contentWindow.renderNotesMath) === !fail, 'Unexpected math load result');
    else await waitForNotesAsset(frame, asset, fail);
    const expected = asset === 'module' && fail ? 0 : 1;
    if (expected) {
      await until(() => current.every(({ pick }) =>
        pick.closest('.qb-card').querySelector('.question-notes-toggle')?.dataset.notesPlacement === 'mapped'),
        'Current cards did not receive their mapped controls');
    }
    check(selected() && controls(expected), 'Loading changed selections or attached the wrong number of controls');
    for (const [id] of grids) filter(id, '');
    check(current.every(({ grid, count }) => grid.querySelectorAll('.qb-card').length === count), 'Filters did not restore both grids');
    check(controls(expected), 'Refiltered cards have the wrong number of controls');
    doc.getElementById('clear-selection').click();
    check(doc.getElementById('sel-count').textContent === '0 selected', 'Clearing selections failed');
  } finally {
    frame.remove();
  }
}

export async function checkChapterLoading(asset, fail, target) {
  const chapter = new URL('../notes/book6/ch04-starlight-messengers-from-the-stars/index.html', import.meta.url);
  const page = new DOMParser().parseFromString(await (await fetch(chapter)).text(), 'text/html');
  const link = page.querySelector(`main a[href*="?dse-topic="][href$="#${target}"]`);
  const frames = [[1280, 800], [390, 844]].map(([width, height]) => {
    const frame = document.createElement('iframe');
    Object.assign(frame, { width, height, src: new URL(link.getAttribute('href'), chapter).href });
    document.body.append(frame);
    return frame;
  });
  function headingPosition(frame) {
    const doc = frame.contentDocument;
    const heading = doc.querySelector('.qb-store:target h2').getBoundingClientRect();
    const bar = doc.getElementById('selection-summary').getBoundingClientRect();
    if (heading.top < bar.bottom || heading.bottom > frame.contentWindow.innerHeight) {
      throw new Error(`${frame.width}px: #${target} heading outside visible area at ${heading.top}`);
    }
    return heading.top + frame.contentWindow.scrollY;
  }
  try {
    for (const frame of frames) {
      await until(() => frame.contentDocument.querySelector('#qb-grid .qb-card'), 'Chapter filters waited for notes');
      const doc = frame.contentDocument;
      doc.documentElement.style.overflowAnchor = 'none';
      if (doc.querySelectorAll('#dse-grid .qb-card').length !== 78) throw new Error('Expected 78 past-paper cards');
      if (asset === 'style') await until(() => doc.querySelector('.question-notes-toggle'), 'Controls waited for styles');
      if (doc.querySelector('link[data-question-notes-style]')?.sheet ||
          (asset === 'module' && doc.querySelector('.question-notes-toggle'))) throw new Error(`${asset} was not delayed`);
    }
    const before = frames.map(headingPosition);
    if (!(await fetch('/release')).ok) throw new Error(`${asset} request was not pending`);
    for (const [i, frame] of frames.entries()) {
      const doc = frame.contentDocument;
      await waitForNotesAsset(frame, asset, fail);
      const expected = asset === 'module' && fail ? 0 : 78;
      if (doc.querySelectorAll('#dse-grid .question-notes-toggle').length !== expected) throw new Error('Unexpected past-paper controls');
      await doc.fonts.ready;
      if (Math.abs(headingPosition(frame) - before[i]) > 1) throw new Error(`${frame.width}px: #${target} moved after ${asset}`);
    }
  } finally {
    frames.forEach(frame => frame.remove());
  }
}

export async function run() {
  const notes = await import('../notes/js/question-notes.mjs');
  const passed = [];
  function check(condition, message) { if (!condition) throw new Error(message); passed.push(message); }
  function cardButtons(root) {
    const cards = [...root.querySelectorAll('.qb-card')];
    check(cards.length > 0 && cards.every(card => card.querySelectorAll('.question-notes-toggle').length === 1), 'Each current card has exactly one explanation button');
    return cards.map(card => card.querySelector('.question-notes-toggle'));
  }
  async function settled(panel) { await until(() => panel.dataset.state && panel.dataset.state !== 'loading'); }
  async function placed(button) { await until(() => button.dataset.notesPlacement && button.dataset.notesPlacement !== 'loading'); }
  const root = new URL('../notes/', import.meta.url);
  const nativeFetch = window.fetch;
  const index = await (await nativeFetch(new URL('question-notes/passages.json', root))).json();
  const currentUrl = location.href;
  const testHost = document.createElement('article');
  document.querySelector('main').append(testHost);
  const referenceText = 'A 😀 sentence. Next sentence.';
  const html = '<title>T &amp; T</title><main><section id="a"><p>A&nbsp;😀 sentence.</p><span class="tag">ignore</span><p>Next sentence.</p><script>ignore</script><div hidden>ignore</div><div class="section-dse">ignore</div></section></main>';
  check(notes.extractPassage(new DOMParser().parseFromString(html, 'text/html'), 'a') === referenceText, 'Browser entity, block, hidden and Unicode extraction');
  check(await notes.sha256(referenceText) === '35822ba7db18831af932f292a90e5392f2e14529281f0b07d3239766a5fe7840', 'Browser hash matches producer fixture');
  for (const html of ['<main><p id="a">A.</p><p id="a">B.</p></main>', '<p id="a">Outside.</p>', '<main hidden><p id="a">Hidden.</p></main>', '<main><p id="b">Missing.</p></main>']) {
    let rejected = false;
    try { notes.extractPassage(new DOMParser().parseFromString(html, 'text/html'), 'a'); } catch { rejected = true; }
    check(rejected, 'Browser rejects invalid anchor');
  }
  try {
    await until(() => document.querySelector('#qb-grid .question-notes-toggle') && document.querySelector('#dse-grid .question-notes-toggle'));
    const mappedSearch = document.getElementById('dse-search');
    mappedSearch.value = 'dse-mc-2018-31';
    mappedSearch.dispatchEvent(new Event('input'));
    const pageButtons = cardButtons(document);
    await Promise.all(pageButtons.map(placed));
    check(pageButtons.some(b => b.disabled && b.textContent === 'No notes linked yet' && b.title === 'No notes linked yet'), 'Unmapped cards stay disabled');
    check(pageButtons.some(b => !b.disabled && b.textContent === 'Explain with notes \u25BE'), 'Mapped cards can open notes');
    notes.attachQuestionNotes(testHost, { corpus: 'dse', itemId: 'dse-mc-2018-31' });
    notes.attachQuestionNotes(testHost, { corpus: 'dse', itemId: 'dse-mc-2018-31' });
    check(testHost.querySelectorAll('.question-notes-toggle').length === 1, 'Attach is idempotent');
    const button = testHost.querySelector('.question-notes-toggle');
    const panel = testHost.querySelector('.question-notes');
    await placed(button);
    check(!button.disabled && testHost.querySelector('.question-notes-count').textContent === '2 linked passages', 'Mapped card names its linked passages');
    button.click();
    await settled(panel);
    check(panel.dataset.state === 'available', 'Real DSE mapping resolves');
    check(panel.querySelectorAll('.question-notes-chip').length === 2 && panel.querySelectorAll('.question-notes-passage').length === 1, 'Chips keep one active passage');
    check(panel.querySelector('.question-notes-meta').textContent === 'Passage 1 of 2', 'Active passage position is named');
    check(panel.querySelectorAll('mark').length === 1, 'Only the active passage is highlighted');
    panel.querySelectorAll('.question-notes-chip')[1].click();
    check(panel.querySelector('.question-notes-chip[aria-pressed="true"]').textContent.startsWith('2') && panel.querySelectorAll('.question-notes-passage').length === 1 && panel.querySelectorAll('mark').length === 1, 'The second chip replaces the active passage');
    check(panel.querySelector('mark').textContent.includes('chain reaction'), 'The second chip shows its own reviewed sentence');
    panel.querySelectorAll('.question-notes-chip')[0].click();
    check(button.getAttribute('aria-expanded') === 'true' && button.getAttribute('aria-controls') === panel.id && panel.getAttribute('role') === 'region', 'Accessible state and region relationship');
    for (const link of panel.querySelectorAll('a')) {
      const target = new URL(link.href);
      const doc = new DOMParser().parseFromString(await (await nativeFetch(target)).text(), 'text/html');
      check(doc.querySelectorAll(`[id="${target.hash.slice(1)}"]`).length === 1 && link.target === '_blank', 'Original notes link targets a real unique anchor');
    }
    panel.querySelector('.question-notes-close').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    check(panel.hidden && document.activeElement === button && button.getAttribute('aria-expanded') === 'false', 'Escape closes and returns focus');
    check(button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })), 'Closed notes leave Escape unhandled');
    button.click(); await settled(panel); panel.querySelector('.question-notes-close').click();
    check(panel.hidden && document.activeElement === button, 'Close returns focus');

    // Negative index and source mutations exercise the real consumer on this served page.
    const original = structuredClone(index);
    const mapped = d => d.items.find(i => i.item_id === 'dse-mc-2018-31');
    function serveIndex(data) {
      window.fetch = (url, options) => String(url).endsWith('/question-notes/passages.json')
        ? Promise.resolve(new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } }))
        : nativeFetch(url, options);
    }
    const mutations = [
      ['stale', d => { mapped(d).passages.forEach(p => { p.text_sha256 = '0'.repeat(64); }); }],
      ['unsafe', d => { mapped(d).passages.forEach(p => { p.page = 'javascript:alert(1)'; }); }],
      ['unsafe', d => { mapped(d).passages.forEach(p => { p.highlights[0].end = 999999; }); }],
      ['unavailable', d => { d.items.push(structuredClone(mapped(d))); }]
    ];
    for (const [expected, mutate] of mutations) {
      const data = structuredClone(original); mutate(data);
      serveIndex(data);
      button.click(); await settled(panel);
      check(panel.dataset.state === expected && !panel.querySelector('mark') && !panel.querySelector('.question-notes-text'), `Reject ${expected} mapping without excerpt`);
      button.click();
    }
    const mixed = structuredClone(original);
    mapped(mixed).passages[0].tier = 'derived';
    serveIndex(mixed);
    button.click(); await settled(panel);
    const count = testHost.querySelector('.question-notes-count');
    check(count.textContent === '1 linked passage' && !panel.querySelector('.question-notes-chip') && panel.querySelector('mark').textContent.includes('chain reaction'), 'Only verified references count and appear');
    button.click();
    check(!count.hidden && count.textContent === '1 linked passage' && button.getAttribute('aria-describedby') === count.id, 'Closing keeps the refreshed count');
    const stale = structuredClone(original);
    mapped(stale).passages[1].text_sha256 = '0'.repeat(64);
    serveIndex(stale);
    button.click(); await settled(panel);
    check(count.textContent === '2 linked passages' && panel.dataset.state === 'available' && panel.querySelectorAll('mark').length === 1 && panel.querySelectorAll('.question-notes-chip').length === 2, 'A stale verified reference keeps its position');
    panel.querySelectorAll('.question-notes-chip')[1].click();
    check(panel.querySelector('.question-notes-warning').textContent === 'Passage 2 could not be verified.' && !panel.querySelector('mark'), 'A rejected passage keeps its position without an excerpt');
    button.click();
    for (const source of ['<main><p>No anchor.</p></main>', '<main><p id="fission-def-1">Changed.</p><p id="chain-def-1">Changed.</p></main>']) {
      window.fetch = (url, options) => String(url).endsWith('/27-1.html') ? Promise.resolve(new Response(source, { headers: { 'Content-Type': 'text/html' } })) : nativeFetch(url, options);
      button.click(); await settled(panel);
      check(panel.querySelector('.question-notes-warning').textContent === 'Passage 1 could not be verified.' && !panel.querySelector('mark'), 'Missing or stale anchors show a verification warning');
      button.click();
    }
    // HTMLParser and browser repair malformed paragraphs differently. Never show saved text on disagreement.
    const malformed = structuredClone(original);
    mapped(malformed).passages.forEach(p => {
      p.text = 'First. Second. Tail.';
      p.highlights = [{ start: 0, end: 6, quote: 'First.' }];
    });
    const malformedHash = await notes.sha256('First. Second. Tail.');
    mapped(malformed).passages.forEach(p => { p.text_sha256 = malformedHash; });
    window.fetch = (url, options) => String(url).endsWith('/question-notes/passages.json')
      ? Promise.resolve(new Response(JSON.stringify(malformed), { headers: { 'Content-Type': 'application/json' } }))
      : String(url).endsWith('/27-1.html')
        ? Promise.resolve(new Response('<main><p id="fission-def-1">First.<div>Second.</div>Tail.</p><p id="chain-def-1">First.<div>Second.</div>Tail.</p></main>', { headers: { 'Content-Type': 'text/html' } }))
        : nativeFetch(url, options);
    button.click(); await settled(panel);
    check(panel.dataset.state === 'stale' && !panel.querySelector('mark'), 'Malformed source repair differences fail closed');
    button.click();

    const literal = 'A note says <img src=x onerror=window.__questionNotesInjected=1> is text.';
    const withMath = literal + String.raw` Inline \(x\), display \[y\] and $$z$$ cost $1.20.`;
    const escaped = withMath.replaceAll('<', '&lt;').replaceAll('>', '&gt;');
    const literalData = structuredClone(original);
    const literalHash = await notes.sha256(withMath);
    mapped(literalData).passages.forEach(p => {
      p.text = withMath; p.text_sha256 = literalHash;
      p.highlights = [{ start: 0, end: literal.length, quote: literal }];
    });
    window.fetch = (url, options) => String(url).endsWith('/question-notes/passages.json')
      ? Promise.resolve(new Response(JSON.stringify(literalData), { headers: { 'Content-Type': 'application/json' } }))
      : String(url).endsWith('/27-1.html')
        ? Promise.resolve(new Response(`<main><p id="fission-def-1">${escaped}</p><p id="chain-def-1">${escaped}</p></main>`, { headers: { 'Content-Type': 'text/html' } }))
        : nativeFetch(url, options);
    button.click(); await settled(panel);
    check(panel.dataset.state === 'available' && panel.querySelector('mark').textContent === literal && !panel.querySelector('img') && !window.__questionNotesInjected, 'Excerpt renders as text, never injected HTML');
    for (const index of [1, 0]) {
      panel.querySelectorAll('.question-notes-chip')[index].click();
      check(panel.querySelectorAll('.katex').length === 3 && panel.querySelectorAll('.katex-display').length === 2 && panel.textContent.includes('$1.20'), 'Active passage typesets chapter math and keeps prices literal');
    }
    button.click();
    const retry = 'Notes could not load. Close notes and try again.';
    for (const response of [
      () => Promise.reject(new TypeError('Network unavailable')),
      () => Promise.resolve(new Response('', { status: 503 })),
      () => Promise.resolve(new Response('wrong format', { headers: { 'Content-Type': 'text/plain' } }))
    ]) {
      window.fetch = response;
      button.click(); await settled(panel);
      check(panel.dataset.state === 'unavailable' && panel.innerText.includes(retry) && !panel.querySelector('mark'), 'Index failure shows retry guidance');
      button.click();
      window.fetch = (url, options) => String(url).endsWith('/27-1.html') ? response() : nativeFetch(url, options);
      button.click(); await settled(panel);
      check(panel.dataset.state === 'unavailable' && panel.innerText.includes(retry) && !panel.querySelector('mark'), 'Chapter failure shows retry guidance');
      panel.querySelectorAll('.question-notes-chip')[1].click();
      check(panel.innerText.includes(retry) && !panel.querySelector('mark'), 'Switching unavailable passages keeps retry guidance');
      button.click();
    }
    window.fetch = nativeFetch;
    button.click(); await settled(panel);
    check(panel.dataset.state === 'available' && panel.querySelector('mark') && !panel.innerText.includes(retry), 'Reopening after recovery shows the verified passage');
    button.click();
    let release;
    window.fetch = () => new Promise(resolve => { release = resolve; });
    button.click(); button.click();
    release(new Response(JSON.stringify(original), { headers: { 'Content-Type': 'application/json' } }));
    await new Promise(resolve => setTimeout(resolve, 50));
    check(panel.hidden && !panel.textContent, 'Late response cannot reopen a closed panel');
    window.fetch = nativeFetch;

    for (const [searchId, value, hasNotes] of [['qb-search', 'PHY15033101', true], ['dse-search', '2018 31', true], ['dse-search', '2020-16', false]]) {
      const search = document.getElementById(searchId);
      const switchSource = search.closest('.qb-store').hidden;
      if (switchSource) {
        const changed = new Promise(resolve => window.addEventListener('hashchange', resolve, { once: true }));
        document.querySelector(`.qb-tabs a[href="#${search.closest('.qb-store').id}"]`).click();
        await changed;
      }
      const sourceURL = location.href;
      search.value = value; search.dispatchEvent(new Event('input', { bubbles: true }));
      const grid = document.getElementById(searchId.replace('search', 'grid'));
      const [button] = cardButtons(grid);
      const panel = grid.querySelector('.question-notes');
      check(!button.checkVisibility(), 'Compact rows keep notes behind Open');
      grid.querySelector('.qb-open').click();
      await placed(button);
      check(button.checkVisibility(), 'Opening a row exposes its explanation control');
      if (!hasNotes) {
        check(button.disabled && button.textContent === 'No notes linked yet' && button.title === 'No notes linked yet' && panel.hidden && !panel.querySelector('mark'), `Actual ${searchId} ${value} stays disabled when unmapped`);
      } else {
        button.click(); await settled(panel);
        check(panel.dataset.state === 'available' && panel.querySelectorAll('mark').length > 0, `Actual ${searchId} ${value} interface shows the active notes passage`);
        button.click();
      }
      const checkbox = grid.querySelector('input[type="checkbox"]'); checkbox.click();
      check(checkbox.checked && document.querySelector('#sel-count').textContent === '1 selected', 'Question selection remains operable');
      checkbox.click();
      check(location.href === sourceURL, 'Reading a row leaves the source URL intact');
      if (switchSource) {
        const changed = new Promise(resolve => window.addEventListener('hashchange', resolve, { once: true }));
        history.back();
        await changed;
      }
    }
    async function renderCard(corpus) {
      const search = document.getElementById(`${corpus}-search`);
      search.value = corpus === 'dse' ? '2018 31' : 'PHY15033101';
      search.dispatchEvent(new Event('input', { bubbles: true }));
      const card = document.querySelector(`#${corpus}-grid .qb-card`);
      card.querySelector('.qb-open').click();
      await placed(card.querySelector('.question-notes-toggle'));
      return card;
    }
    function disabled(card) {
      const toggle = card.querySelector('.question-notes-toggle');
      const count = card.querySelector('.question-notes-count');
      return toggle.disabled && toggle.textContent === notes.UNMAPPED_LABEL && toggle.title === notes.UNMAPPED_LABEL &&
        toggle.getAttribute('aria-expanded') === 'false' && !toggle.hasAttribute('aria-describedby') &&
        count.hidden && !count.textContent && card.querySelector('.question-notes').hidden;
    }
    for (const options of [{ corpus: 'qb', itemId: 'sample' }, { corpus: 'dse', itemId: 'placeholder', kind: 'mc' }, { corpus: 'dse', itemId: '' }]) {
      const card = document.createElement('article');
      testHost.append(card);
      notes.attachQuestionNotes(card, options);
      card.querySelector('.question-notes-toggle').click();
      check(disabled(card), `${options.corpus}: unsupported identity stays disabled`);
    }
    for (const action of ['Hide', 'Close', 'Escape']) {
      serveIndex(original);
      const card = await renderCard('dse');
      const toggle = card.querySelector('.question-notes-toggle');
      const region = card.querySelector('.question-notes');
      check(!toggle.disabled, `${action}: the initial mapping enables Explain`);
      const removed = structuredClone(original);
      if (action === 'Hide') removed.items = [];
      else mapped(removed).passages.forEach(p => { p.tier = action === 'Close' ? 'derived' : 'inferred'; });
      serveIndex(removed);
      toggle.click(); await settled(region);
      check(region.dataset.state === 'missing' && !region.querySelector('mark') && card.querySelector('.question-notes-count').hidden, `${action}: missing mapping clears the count and excerpt`);
      const dismiss = region.querySelector('.question-notes-close');
      if (action === 'Hide') toggle.click();
      else if (action === 'Close') dismiss.click();
      else dismiss.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      check(disabled(card) && document.activeElement === toggle.parentElement, `${action}: removed mapping leaves focus at the disabled control`);
      check(disabled(await renderCard('dse')), `${action}: filtering cannot restore the obsolete mapping`);
    }
    for (const corpus of ['dse', 'qb']) {
      serveIndex(original);
      const card = await renderCard(corpus);
      let finishOld;
      window.fetch = () => new Promise(resolve => { finishOld = resolve; });
      const older = renderCard(corpus === 'dse' ? 'qb' : 'dse');
      serveIndex({ ...original, items: [] });
      const toggle = card.querySelector('.question-notes-toggle');
      toggle.click();
      await settled(card.querySelector('.question-notes'));
      toggle.click();
      check(disabled(card), `${corpus}: opening detects removal while another filter is pending`);
      const newer = renderCard(corpus);
      finishOld(new Response(JSON.stringify(original), { headers: { 'Content-Type': 'application/json' } }));
      await older;
      check(disabled(await newer), `${corpus}: the earlier response cannot enable a newly filtered card`);
    }
    check(location.href === currentUrl, 'Reader remains on the same question screen');
    return { passed: passed.length, checks: passed };
  } finally {
    window.fetch = nativeFetch;
    testHost.remove();
  }
}
