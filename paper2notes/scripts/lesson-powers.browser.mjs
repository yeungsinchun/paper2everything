const origin = await page.eval(() => location.origin);
const audit = await page.eval(async () => {
  const routes = await (await fetch('/js/path-manifest.json')).json();
  const lessons = routes.filter(({ kind }) => ['section', 'summary'].includes(kind));
  const counts = {};
  const failures = [];
  const parser = new DOMParser();
  const stripMath = text => text.replace(/\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]/g, '');
  const check = (route, text) => {
    if (/\^\s*[{(−+\-\w]/u.test(stripMath(text))) {
      failures.push(`${route}: ${text.trim().replace(/\s+/g, ' ').slice(0, 180)}`);
    }
  };
  await Promise.all(Array.from({ length: 8 }, async () => {
    while (lessons.length) {
      const { route } = lessons.shift();
      const book = route.split('/')[0];
      counts[book] = (counts[book] ?? 0) + 1;
      const response = await fetch(`/${route}`);
      const main = parser.parseFromString(await response.text(), 'text/html').querySelector('main');
      if (!response.ok || !main) {
        failures.push(`${route}: no lesson content (HTTP ${response.status})`);
        continue;
      }
      main.querySelectorAll('script, style, template').forEach(el => el.remove());
      const walker = main.ownerDocument.createTreeWalker(main, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) check(route, walker.currentNode.data);
      for (const node of main.querySelectorAll('[aria-label], [alt], [title], [data-summary]')) {
        for (const name of ['aria-label', 'alt', 'title', 'data-summary']) {
          const value = node.getAttribute(name);
          if (value) check(route, value);
        }
      }
    }
  }));
  if (Object.keys(counts).length !== 9) failures.push(`Books checked: ${Object.keys(counts).join(', ')}`);
  return { counts, failures };
});

await page.open(`${origin}/book9/ch01-vision-and-hearing/1-2.html#sound-level`);
await page.wait('#db-logI');
const defaultReadouts = await page.eval(() => {
  window.ladderTickLabels = new Set();
  const paint = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (label, ...args) {
    if (this.canvas.closest('#db-vis') && label.startsWith('10') && !label.includes(' ')) {
      window.ladderTickLabels.add(label);
    }
    paint.call(this, label, ...args);
  };
  document.querySelector('#db-logI').focus();
  return [...document.querySelectorAll('[data-out-for="db-vis"]')].map(node => node.innerText);
});
const states = [{ key: 'default', expected: ['I = 1.0 × 10⁻⁶ W m⁻²', 'L = 60 dB'], shown: defaultReadouts }];
for (const [key, expected] of [
  ['Home', ['I = 1.0 × 10⁻¹² W m⁻²', 'L = 0 dB']],
  ['End', ['I = 1.0 × 10² W m⁻²', 'L = 140 dB']],
]) {
  await page.press(key);
  const shown = await page.eval(() => [...document.querySelectorAll('[data-out-for="db-vis"]')].map(node => node.innerText));
  states.push({ key, expected, shown });
}
const ticks = await page.eval(() => [...window.ladderTickLabels]);
const expectedTicks = ['10⁻¹²', '10⁻¹⁰', '10⁻⁸', '10⁻⁶', '10⁻⁴', '10⁻²', '10⁰', '10²'];
if (JSON.stringify(ticks) !== JSON.stringify(expectedTicks)) audit.failures.push('Decibel ladder: wrong painted tick labels');
for (const { key, expected, shown } of states) {
  if (JSON.stringify(shown) !== JSON.stringify(expected)) audit.failures.push(`Decibel ladder: wrong readouts after ${key}`);
}

await page.open(`${origin}/book6/ch03-orbital-motions-under-gravity/3-1.html#period-and-orbit-size-check`);
await page.click('#period-and-orbit-size-check [data-choice="A"]');
const orbit = await page.eval(() => {
  const exponent = document.querySelector('#period-and-orbit-size-check .explain sup');
  return exponent && { text: exponent.innerText, visible: exponent.checkVisibility(), position: getComputedStyle(exponent).verticalAlign };
});
if (orbit?.text !== '3/2' || !orbit.visible || orbit.position !== 'super') {
  audit.failures.push('Orbital period: correct answer does not show 3/2 as a raised exponent');
}

await page.open(`${origin}/book6/ch01-a-cosmic-journey/1-1.html#journey-fig-ladder`);
const ladderName = await page.eval(() => {
  const ladder = document.querySelector('#journey-fig-ladder [role="img"]');
  return ladder && document.getElementById(ladder.getAttribute('aria-labelledby'))?.textContent;
});
if (!ladderName?.includes('10²⁵ m')) audit.failures.push('Cosmic ladder: the accessible title does not name the raised power');

console.log('SUMMARY', JSON.stringify({ ...audit, states, ticks, orbit, ladderName }));
if (audit.failures.length) console.log(`FAIL: ${audit.failures.length} lesson notation failures`);
