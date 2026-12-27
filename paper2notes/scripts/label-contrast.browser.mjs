// Bug, 2026-12: in the Book 5 cloud chamber, α, β and γ were cream words on the white backing
// that every figure label gets from another sheet, so each looked like an empty pill.
// In every book, a moving figure's label must stand out from its backing, at laptop and phone width.
const result = await page.eval(async () => {
  const WIDTHS = [1280, 390];
  // WCAG 2.2 AA allows no text below 3:1. The quantity colours these labels use start at 3.7:1 on white.
  const MINIMUM = 3;
  const routes = [];
  const walk = value => {
    if (value && typeof value === 'object') Object.values(value).forEach(walk);
    else if (/^\/?book\d\/.*\.html$/.test(value)) routes.push(value.replace(/^\/?/, '/'));
  };
  walk(await (await fetch('/js/path-manifest.json')).json());
  document.body.replaceChildren();

  // The canvas turns any CSS colour notation into sRGB bytes.
  const pen = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const rgba = colour => {
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = colour;
    pen.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3]));
  const luminance = colour => {
    const [r, g, b] = colour.map(v => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [light, dark] = [luminance(a), luminance(b)].sort((p, q) => q - p);
    return (light + 0.05) / (dark + 0.05);
  };

  const labels = {}, failures = [];
  const measure = async route => {
    if (!(await (await fetch(route)).text()).includes('hud-label')) return;
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:absolute;left:-9999px;height:844px';
    frame.src = route;
    await new Promise(done => { frame.onload = done; document.body.append(frame); });
    const doc = frame.contentDocument, style = element => frame.contentWindow.getComputedStyle(element);
    for (const width of WIDTHS) {
      frame.style.width = `${width}px`;
      // Includes labels that wait for a button: a hidden element still has its colours.
      for (const label of doc.querySelectorAll('.hud-label')) {
        const figure = label.closest('.stage, .visual, figure'), scene = figure.querySelector('canvas') ?? figure;
        const under = over(rgba(style(scene).backgroundColor), [255, 255, 255]);
        const backing = over(rgba(style(label).backgroundColor), under);
        for (const words of [label, ...label.querySelectorAll('*')]) {
          const ratio = contrast(over(rgba(style(words).color), backing), backing);
          if (ratio >= MINIMUM) continue;
          const name = label.textContent.trim() || label.dataset.hud;
          failures.push(`${route}#${figure.closest('[id]')?.id} at ${width}: "${name}" is ${ratio.toFixed(2)}:1`);
        }
        const book = route.split('/')[1];
        labels[book] = (labels[book] ?? 0) + 1;
      }
    }
    frame.remove();
  };
  await Promise.all(Array.from({ length: 8 }, async () => { while (routes.length) await measure(routes.shift()); }));
  if (!Object.keys(labels).length) failures.push('no labels read');
  return { labels, failures: [...new Set(failures)] };
});
// The AXI bridge drops output on an uncaught error, so the summary carries the verdict.
console.log('SUMMARY', JSON.stringify(result));
