// Bug, 2026-12: the Book 8 Chapter 2 summary read "Q  H  is the biggest", with the
// subscript set apart from its symbol. Exam-trap titles in every book must read as one
// run of text at phone and laptop widths.
const result = await page.eval(async () => {
  const sample = 'Q<sub>H</sub> is the biggest';
  const routes = [];
  const walk = value => {
    if (value && typeof value === 'object') Object.values(value).forEach(walk);
    else if (/^\/?book\d\/ch[^/]+\/summary\.html$/.test(value)) routes.push(value.replace(/^\/?/, '/'));
  };
  walk(await (await fetch('/js/path-manifest.json')).json());

  // Each text node's first and last visible characters. KaTeX hides a MathML copy in the page.
  const pieces = title => {
    const found = [], nodes = title.ownerDocument.createTreeWalker(title, NodeFilter.SHOW_TEXT);
    while (nodes.nextNode()) {
      const node = nodes.currentNode, text = node.data;
      if (!text.trim() || node.parentElement.closest('.katex-mathml')) continue;
      const box = at => {
        const range = title.ownerDocument.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + 1);
        return range.getBoundingClientRect();
      };
      found.push({ first: box(text.search(/\S/)), last: box(text.trimEnd().length - 1), spaceBefore: /^\s/.test(text), spaceAfter: /\s$/.test(text) });
    }
    return found;
  };
  // A space is about 0.25em in the title font, and the reported gap was 0.5em on each side.
  const apart = title => {
    const em = parseFloat(title.ownerDocument.defaultView.getComputedStyle(title).fontSize);
    const all = pieces(title);
    return all.slice(1).flatMap((next, i) => {
      const previous = all[i], gap = next.first.left - previous.last.right;
      const spaced = previous.spaceAfter || next.spaceBefore;
      if (next.first.left < previous.last.left) return Math.abs(next.first.left - all[0].first.left) > 2 ? ['wraps away from the left edge'] : [];
      return gap > (spaced ? 0.4 * em : 1) ? [`${gap.toFixed(1)}px gap`] : [];
    });
  };

  const failures = [], titles = {}, pages = {};
  const visit = async (route, width) => {
    const book = route.split('/')[1], where = `${route} at ${width}px`;
    const frame = document.createElement('iframe');
    frame.style.cssText = `position:absolute;left:-9999px;width:${width}px;height:844px`;
    frame.src = route;
    await new Promise(done => { frame.onload = done; document.body.append(frame); });
    const page = frame.contentDocument, main = page.querySelector('main');
    if (!main) { failures.push(`${where}: no lesson`); frame.remove(); return; }
    await page.fonts.ready;
    pages[book] = (pages[book] ?? 0) + 1;
    titles[book] ??= 0;
    // Most summaries have no symbol in a title, so each one also gets the reported title.
    main.insertAdjacentHTML('beforeend', `<div class="trap-grid"><div class="trap"><h3 id="trap-sample">${sample}</h3></div></div>`);
    for (const title of page.querySelectorAll('.trap h3')) {
      if (title.id !== 'trap-sample') titles[book]++;
      const faults = apart(title);
      if (faults.length) failures.push(`${where}: ${title.id === 'trap-sample' ? 'sample' : title.innerText.replace(/\s+/g, ' ')}: ${faults.join(', ')}`);
    }
    frame.remove();
  };
  const visits = routes.flatMap(route => [1280, 390].map(width => [route, width]));
  await Promise.all(Array.from({ length: 10 }, async () => { while (visits.length) await visit(...visits.shift()); }));
  if (Object.keys(pages).length !== 9) failures.push(`books reached: ${Object.keys(pages)}`);
  return { pages, titles, failures: failures.sort() };
});
// The AXI bridge drops output on an uncaught error, so the summary carries the verdict.
console.log('SUMMARY', JSON.stringify(result));
