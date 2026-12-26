// Bug, 2026-12: Book 3 section 4.2 read "SOUND HAS F = 500 HZ AND Λ = 0.68 M".
// Worked-example titles in every book must show symbols and units as written.
// innerText is the text as painted, so it carries any capitals the styles add.
const result = await page.eval(async () => {
  const sample = 'Sound has f = 500 Hz and λ = 0.68 m.';
  const titles = '.worked h3, .worked > summary span';
  const flat = text => text.replace(/\s+/g, ' ').trim();
  const routes = [];
  const walk = value => {
    if (value && typeof value === 'object') Object.values(value).forEach(walk);
    else if (/^\/?book\d\/ch[^/]+\/(?!index)[^/]+\.html$/.test(value)) routes.push(value.replace(/^\/?/, '/'));
  };
  walk(await (await fetch('/js/path-manifest.json')).json());

  const failures = [], checked = {};
  const visit = async route => {
    const book = route.split('/')[1];
    const response = await fetch(route);
    if (!response.ok) { failures.push(`${route}: HTTP ${response.status}`); return; }
    const source = new DOMParser().parseFromString(await response.text(), 'text/html');
    // Some books have no such title yet, so one lesson in each also gets the sample.
    const first = !(book in checked);
    checked[book] ??= 0;
    if (!first && !source.querySelector(titles)) return;
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:absolute;left:-9999px;width:1280px;height:800px';
    frame.src = route;
    await new Promise(done => { frame.onload = done; document.body.append(frame); });
    const page = frame.contentDocument;
    if (first) {
      page.querySelector('main').insertAdjacentHTML('beforeend', `<div class="worked" id="case-sample"><h3>${sample}</h3></div>`);
      const shown = page.querySelector('#case-sample h3').innerText;
      if (shown !== sample) failures.push(`${book} sample: ${shown}`);
      page.getElementById('case-sample').remove();
    }
    for (const title of page.querySelectorAll(titles)) {
      checked[book]++;
      if (flat(title.innerText) !== flat(title.textContent)) failures.push(`${route}: ${title.innerText}`);
    }
    frame.remove();
  };
  await Promise.all(Array.from({ length: 10 }, async () => { while (routes.length) await visit(routes.shift()); }));
  if (Object.keys(checked).length !== 9) failures.push(`books reached: ${Object.keys(checked)}`);
  return { checked, failures };
});
// The AXI bridge drops output on an uncaught error, so the summary carries the verdict.
console.log('SUMMARY', JSON.stringify(result));
