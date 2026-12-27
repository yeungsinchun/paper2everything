// Bug, 2026-12: Book 3 section 4.2 read "SOUND HAS F = 500 HZ AND Λ = 0.68 M",
// and a Book 5 tip read "FISSION VS Α-DECAY". Every book must show symbols and
// units as written in worked-example titles, and symbols as written in box labels.
// innerText is the text as painted, so it carries any capitals the styles add.
const result = await page.eval(async () => {
  const sample = 'Sound has f = 500 Hz and λ = 0.68 m.';
  const titles = '.worked h3, .worked > summary span';
  const labelSample = 'Key idea: <span class="sym">α</span>-decay at constant <span class="sym">a</span>';
  const labelShown = 'KEY IDEA: α-DECAY AT CONSTANT a';
  const reported = {
    '/book2/ch02-velocity-and-acceleration/uam.html': 'UAM EQUATIONS (a CONSTANT)',
    '/book5/ch02-rate-of-decay-and-uses-of-radionuclides/26-2.html': 'EXTENSION: TARGETED α THERAPY',
    '/book5/ch03-nuclear-energy/27-1.html': 'FISSION VS α-DECAY — EXAMPLE 27.1',
  };
  // A lone "a" can be the article, so an unmarked acceleration cannot be told apart here.
  const symbols = text => text.match(/(?<![\p{L}'’])[b-z](?!\p{L})|[α-ω]/gu)?.join(' ') ?? '';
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
    // Most books have no symbol in a title or label yet, so one lesson in each also gets the samples.
    const first = !(book in checked);
    const count = checked[book] ??= { titles: 0, labels: 0 };
    if (!first && !source.querySelector(`${titles}, .tag`)) return;
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:absolute;left:-9999px;width:1280px;height:800px';
    frame.src = route;
    await new Promise(done => { frame.onload = done; document.body.append(frame); });
    const page = frame.contentDocument;
    if (first) {
      page.querySelector('main').insertAdjacentHTML('beforeend', `<div id="case-sample"><div class="worked"><h3>${sample}</h3></div>
        ${['def', 'tip'].map(box => `<div class="${box}"><span class="tag">${labelSample}</span></div>`).join('')}</div>`);
      const box = page.getElementById('case-sample');
      const shown = box.querySelector('h3').innerText;
      if (shown !== sample) failures.push(`${book} sample: ${shown}`);
      for (const label of box.querySelectorAll('.tag')) {
        if (label.innerText !== labelShown) failures.push(`${book} ${label.parentElement.className} sample: ${label.innerText}`);
      }
      box.remove();
    }
    for (const title of page.querySelectorAll(titles)) {
      count.titles++;
      if (flat(title.innerText) !== flat(title.textContent)) failures.push(`${route}: ${title.innerText}`);
    }
    const labels = [...page.querySelectorAll('.tag')];
    for (const label of labels) {
      count.labels++;
      if (symbols(label.innerText) !== symbols(label.textContent)) failures.push(`${route}: ${label.innerText}`);
    }
    if (route in reported && !labels.some(label => flat(label.innerText) === reported[route])) {
      failures.push(`${route}: no label reads "${reported[route]}"`);
    }
    frame.remove();
  };
  await Promise.all(Array.from({ length: 10 }, async () => { while (routes.length) await visit(routes.shift()); }));
  if (Object.keys(checked).length !== 9) failures.push(`books reached: ${Object.keys(checked)}`);
  return { checked, failures };
});
// The AXI bridge drops output on an uncaught error, so the summary carries the verdict.
console.log('SUMMARY', JSON.stringify(result));
