// Bug, 2026-12: at 390px, Book 5 Chapter 2 tables ran up to 2007px wide and
// their headings sat over the wrong columns; in every book a third column ran
// past the screen. A reader must see each row with its values.
// Tables of four or more columns outside that chapter may still scroll in their frame.
const result = await page.eval(async () => {
  const chapter = '/book5/ch02-';
  const routes = [];
  const walk = value => {
    if (value && typeof value === 'object') Object.values(value).forEach(walk);
    else if (/^\/?book\d\/.+\.html$/.test(value)) routes.push(value.replace(/^\/?/, '/'));
  };
  walk(await (await fetch('/js/path-manifest.json')).json());

  const failures = [], checked = {}, scrolling = [];
  let inChapter = 0;
  const visit = async route => {
    const book = route.split('/')[1];
    const response = await fetch(route);
    if (!response.ok) { failures.push(`${route}: HTTP ${response.status}`); return; }
    if (!new DOMParser().parseFromString(await response.text(), 'text/html').querySelector('table.notes')) return;
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:absolute;left:-9999px;border:0;width:390px;height:844px';
    frame.src = route;
    await new Promise(done => { frame.onload = done; document.body.append(frame); });
    const page = frame.contentDocument;
    // A desktop window's scroll bar would take 15px that a phone gives the page.
    page.documentElement.style.scrollbarWidth = 'none';
    page.querySelectorAll('details').forEach(details => { details.open = true; });
    await page.fonts.ready;
    if (page.documentElement.scrollWidth > 390) failures.push(`${route}: page is ${page.documentElement.scrollWidth}px wide`);
    for (const table of page.querySelectorAll('table.notes')) {
      const name = `${route}#${table.id}`;
      const [head, ...rows] = table.rows;
      const edges = row => [...row.cells].map(cell => cell.getBoundingClientRect());
      const headings = edges(head);
      if (!table.clientWidth || !rows.length) { failures.push(`${name}: not measured`); continue; }
      checked[book] = (checked[book] ?? 0) + 1;
      if (route.startsWith(chapter)) inChapter++;
      const offset = Math.max(...rows.filter(row => row.cells.length === headings.length).flatMap(row =>
        edges(row).map((cell, i) => Math.abs(cell.left - headings[i].left))));
      if (offset > 1) failures.push(`${name}: headings are ${Math.round(offset)}px off their columns`);
      if (table.scrollWidth <= table.clientWidth) continue;
      const size = `${name}: ${table.scrollWidth}px in ${table.clientWidth}px`;
      if (headings.length <= 3 || route.startsWith(chapter)) failures.push(size);
      else scrolling.push(size);
    }
    frame.remove();
  };
  await Promise.all(Array.from({ length: 10 }, async () => { while (routes.length) await visit(routes.shift()); }));
  if (Object.keys(checked).length !== 9) failures.push(`books reached: ${Object.keys(checked)}`);
  if (!inChapter) failures.push('Book 5 Chapter 2 has no table');
  return { checked, scrolling, failures };
});
// The AXI bridge drops output on an uncaught error, so the summary carries the verdict.
console.log('SUMMARY', JSON.stringify(result));
