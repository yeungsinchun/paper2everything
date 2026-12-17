// The paired-download design keeps the two icons together without adding a row
// or making a reader swipe sideways to get to a lesson topic.
const result = await page.eval(async () => {
  await document.fonts.ready;
  const fail = problem => { throw new Error(`${location.pathname}: ${problem}`); };
  const hit = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hit'));
  const cards = document.querySelectorAll('.p2n-cards > *');
  if (!cards.length) {
    const tools = document.querySelector('.chapter-downloads');
    const labels = [...document.querySelectorAll('.chapter-downloads a[download]')].map(a => a.innerText.trim());
    if (labels.length !== 2 || !labels.every(Boolean) ||
        tools.innerText.replace(/\s+/g, '') !== labels.join('').replace(/\s+/g, '')) {
      fail('show only the two edition choices');
    }
    const nav = document.querySelector('.idea-nav, .idea-chips');
    if (nav && matchMedia('(max-width: 620px)').matches) {
      if (nav.scrollWidth > nav.clientWidth) fail('topics require sideways scrolling');
      for (const a of nav.querySelectorAll('a')) {
        const box = a.getBoundingClientRect();
        if (box.left < 0 || box.right > innerWidth || box.height < hit || a.scrollWidth > a.clientWidth ||
            !document.getElementById(a.hash.slice(1))) fail(`unreachable topic: ${a.innerText}`);
      }
    }
    return { lesson: location.pathname, width: innerWidth, topics: nav?.children.length };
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
