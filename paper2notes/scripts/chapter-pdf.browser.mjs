// The paired-download design keeps the two icons together without adding a row
// or making a reader swipe sideways to get to a lesson topic.
const result = await page.eval(async () => {
  await document.fonts.ready;
  const fail = problem => { throw new Error(`${location.pathname}: ${problem}`); };
  const hit = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hit'));
  // Book and section contents use one grid. The chapter PDF belongs to the
  // chapter as a whole, never to each individual section or summary.
  const grid = document.querySelector('main > .p2n-cards, main > .toc');
  if (grid) {
    const head = document.querySelector('main > .p2n-book-head');
    if (!head || !head.querySelector('h1') || !grid.querySelector('.p2n-cc')) fail('different contents layout');
    if (grid.id === 'chapter-sections') {
      const summary = grid.querySelector('a[href="summary.html"]');
      const requiresSummary = document.querySelector('.p2n-top')?.dataset.book !== 'book2';
      if (!head.querySelector('.chapter-downloads') || grid.querySelector('a[download]') ||
          (requiresSummary && !summary) || (summary && !grid.lastElementChild.contains(summary))) fail('chapter contents actions');
      if (matchMedia('(max-width: 719px)').matches) {
        const header = head.getBoundingClientRect();
        const title = head.querySelector('h1').getBoundingClientRect();
        const downloads = head.querySelector('.chapter-downloads').getBoundingClientRect();
        if (Math.abs(header.right - downloads.right) > 1 || downloads.top >= title.bottom ||
            downloads.left < title.right) fail('keep the chapter PDF pair at the upper right, beside the title');
      }
    }
    for (const label of grid.querySelectorAll('.p2n-cc-t .p2n-label')) {
      if (!/^Ch\.\d+\b/.test(label.textContent)) fail(`inconsistent chapter label: ${label.textContent}`);
    }
  }
  const cards = document.querySelectorAll('.p2n-cards > .p2n-cc-wrap');
  if (!cards.length) {
    const tools = document.querySelector('.chapter-downloads');
    const downloads = [...tools.querySelectorAll('a[download]')];
    if (downloads.length !== 2 || !downloads.every(a => a.getAttribute('aria-label')?.includes('PDF') &&
        a.getBoundingClientRect().height >= hit && a.getBoundingClientRect().width >= hit)) fail('two usable PDF targets');
    const nav = document.querySelector('.idea-nav, .idea-chips, .idea-jump');
    const topics = nav?.querySelectorAll('a') ?? [];
    if (matchMedia('(max-width: 620px)').matches) {
      // One-handed reading: neither the topic list nor a full-width PDF row
      // should come between the reader and the first paragraph.
      const bar = document.querySelector('.p2n-top');
      const book = bar.dataset.book.slice(4);
      if (tools.getBoundingClientRect().width > 4 * hit) fail('oversized edition row');
      if (!bar.innerText.includes(`Book ${book}`) || !bar.innerText.includes('Ch.') ||
          bar.scrollWidth > bar.clientWidth) fail('incomplete or overflowing reading path');
      if (topics.length) {
        const toggle = document.querySelector('.topic-toggle');
        const box = toggle?.getBoundingClientRect();
        if (!box || box.width < hit || box.height < hit || innerHeight - box.bottom > hit ||
            innerWidth - box.right > hit || nav.getClientRects().length) fail('missing bottom-right topic control');
        // The fixed control must stay out of the reading column as each line scrolls past it.
        const ideas = document.querySelectorAll('main section.idea');
        if ([...ideas].some(idea => idea.getBoundingClientRect().right > box.left)) fail('topic control covers the notes');
        toggle.click();
        await Promise.all(document.querySelector('#topic-options').getAnimations().map(effect => effect.finished));
        const links = [...document.querySelectorAll('.topic-wheel a')];
        if (links.length !== topics.length || toggle.getAttribute('aria-expanded') !== 'true') fail('missing topics');
        for (const [i, a] of links.entries()) {
          const r = a.getBoundingClientRect();
          if (a.hash !== topics[i].hash || !document.getElementById(a.hash.slice(1)) ||
              a.textContent.replace(/\s/g, '') !== topics[i].textContent.replace(/\s/g, '') ||
              r.left < 0 || r.right > innerWidth || r.height < hit || a.scrollWidth > a.clientWidth) {
            fail(`unreachable topic: ${a.innerText}`);
          }
        }
        toggle.click();
        if (toggle.getAttribute('aria-expanded') !== 'false' || links[0].getClientRects().length) fail('topics did not close');
      }
    }
    return { lesson: location.pathname, width: innerWidth, topics: topics.length };
  }
  // Practice shares the chapter grid, but the two downloads belong only to numbered chapters.
  const bank = grid.querySelector(':scope > a.p2n-cc:last-child');
  if (document.getElementById('practice') || bank?.querySelector('b')?.innerText !== 'Practice' ||
      bank.pathname === location.pathname || bank.getBoundingClientRect().height < hit ||
      Math.abs(bank.getBoundingClientRect().width - cards[0].getBoundingClientRect().width) > 1) {
    fail('expected a chapter-sized Practice link to the separate Question Bank');
  }
  for (const card of cards) {
    const link = card.querySelector('a.p2n-cc');
    const buttons = [...card.querySelectorAll('a[download]')];
    if (!link || buttons.length !== 2) fail(`${card.innerText}: expected two PDF actions`);
    const tile = card.getBoundingClientRect();
    if (link.getBoundingClientRect().height !== tile.height) fail(`${link.pathname}: extra row`);
    const [left, right] = buttons.map(button => button.getBoundingClientRect());
    if (left.top !== right.top || left.right > right.left || right.left - left.right > 4 ||
        tile.right - right.right > 8 || left.top - tile.top > 8) fail(`${link.pathname}: group icons horizontally at the top right`);
    // The buttons share the chapter number's line. Measure actual text runs, not
    // the label's full-width block, to catch a hit area covering a wrapped title.
    const ink = [link.querySelector('.p2n-cc-go').getBoundingClientRect()];
    const range = document.createRange();
    const text = document.createTreeWalker(link.querySelector('.p2n-cc-t'), NodeFilter.SHOW_TEXT);
    while (text.nextNode()) {
      range.selectNodeContents(text.currentNode);
      ink.push(...range.getClientRects());
    }
    for (const button of buttons) {
      const action = button.getBoundingClientRect();
      const icon = button.querySelector('svg')?.getBoundingClientRect();
      if (link.contains(button) || !button.getAttribute('aria-label')?.includes('PDF') || button.innerText.trim() ||
          !icon?.width || icon.width > hit / 2 || action.width < hit || action.height < hit ||
          action.top < tile.top || action.right > tile.right || action.bottom > tile.bottom ||
          ink.some(r => r.left < action.right && r.right > action.left && r.top < action.bottom && r.bottom > action.top)) {
        fail(`${link.pathname}: PDF action covers text or misses the touch target`);
      }
    }
  }
  return { book: location.pathname, width: innerWidth, cards: cards.length };
});
console.log(JSON.stringify(result));
