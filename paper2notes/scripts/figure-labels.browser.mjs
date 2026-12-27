// Bug, 2026-12: in Book 8 Fig. 4.8 the field arrow ran through "n-type" and "p-type".
// In every book, no line, arrow or other label may cross the words of a figure label, at
// laptop or phone width. SVG figures are measured from their painted geometry; the scenes
// whose labels once covered each other, an equation or the frame edge are stepped through
// more than one run in every state of their controls.
const result = await page.eval(async () => {
  const WIDTHS = [1280, 390];
  const SCENES = {
    '/book1/ch01-temperature-and-heat-transfer/1-1.html': ['fixed-points-fig-celsius'],
    '/book1/ch02-heat-capacity/2-3.html': ['mixing-vis'],
    '/book2/ch01-position-and-displacement/distance-vs-displacement.html': ['distance-vs-displacement--fig-1'],
    '/book2/ch01-position-and-displacement/scalars-vectors.html': ['scalars-vectors--fig-2'],
    '/book2/ch09-circular-motion/centripetal-force.html': ['centripetal-force--fig-1'],
    '/book3/ch01-wave-motion/13-3.html': ['terms-vis'],
    '/book5/ch01-radiation-and-radioactivity/25-1.html': ['radiation-fig-1', 'knockout-fig-1'],
    '/book5/ch01-radiation-and-radioactivity/25-2.html': ['decay-anim-fig-1'],
    '/book5/ch01-radiation-and-radioactivity/25-3.html': ['current-fig-1', 'tracks-fig-1', 'badge-fig-1', 'range-fig-1', 'fields-fig-1', 'fields-fig-2', 'gm-fig-1'],
    '/book5/ch03-nuclear-energy/27-1.html': ['fission-fig-1', 'fusion-fig-1'],
    '/book6/ch01-a-cosmic-journey/1-1.html': ['units-fig-light-time'],
  };
  const RUN_MS = 6000, STEP_MS = 150;
  // Figures whose labels were crossed only after a reader moved a slider or pressed a button.
  const CONTROLS = {
    '/book3/ch06-refraction-of-light/18-4.html': 'more-phenomena-and-applications-diagram',
    '/book4/ch06-magnetic-force-and-dc-motor/summary.html': 'coil-angle-fig',
    '/book7/ch01-photoelectric-effect/1-1.html': 'photocell-fig-1',
  };
  document.body.replaceChildren();
  const pause = ms => new Promise(done => setTimeout(done, ms));
  const words = text => text.replace(/\s+/g, ' ').trim();
  const routes = [];
  const walk = value => {
    if (value && typeof value === 'object') Object.values(value).forEach(walk);
    else if (/^\/?book\d\/.*\.html$/.test(value)) routes.push(value.replace(/^\/?/, '/'));
  };
  walk(await (await fetch('/js/path-manifest.json')).json());
  const failures = [], labels = {};

  const open = async (source, width, css) => {
    const frame = document.createElement('iframe');
    frame.style.cssText = `border:0;left:0;top:0;width:${width}px;height:844px;${css}`;
    Object.assign(frame, source);
    await new Promise(done => { frame.onload = done; document.body.append(frame); });
    const doc = frame.contentDocument;
    doc.querySelectorAll('details').forEach(d => { d.open = true; });
    await doc.fonts.ready;
    return { frame, doc, style: element => frame.contentWindow.getComputedStyle(element) };
  };
  const shown = (element, style) => {
    for (let node = element; node?.nodeType === 1; node = node.parentElement) {
      const css = style(node);
      if (css.display === 'none' || css.visibility === 'hidden' || parseFloat(css.opacity) === 0) return false;
    }
    return true;
  };
  const inked = value => value && value !== 'none' && value !== 'transparent' && !/rgba\(.*, 0\)$/.test(value);
  const place = (m, x, y) => [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f];

  // One box per glyph: a text element's own box includes empty space above and below the letters.
  const pen = document.createElement('canvas').getContext('2d');
  const glyphs = (text, css) => {
    const m = text.getScreenCTM(), chars = text.textContent, boxes = [];
    pen.font = `${css.fontStyle} ${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
    for (let i = 0; i < text.getNumberOfChars(); i++) {
      if (!chars[i]?.trim()) continue;
      const cell = text.getExtentOfChar(i), base = text.getStartPositionOfChar(i).y, ink = pen.measureText(chars[i]);
      const top = base - ink.actualBoundingBoxAscent, bottom = base + ink.actualBoundingBoxDescent;
      const corners = [[cell.x, top], [cell.x + cell.width, top], [cell.x, bottom], [cell.x + cell.width, bottom]].map(p => place(m, ...p));
      const xs = corners.map(p => p[0]), ys = corners.map(p => p[1]);
      boxes.push({ l: Math.min(...xs), r: Math.max(...xs), t: Math.min(...ys), b: Math.max(...ys) });
    }
    return boxes;
  };
  const samples = (shape, map, scale) => {
    const length = shape.getTotalLength(), steps = Math.min(4000, Math.ceil(length * scale / 0.75));
    return Array.from({ length: length ? steps + 1 : 0 }, (_, i) => {
      const p = shape.getPointAtLength(length * i / steps);
      return map(p.x, p.y);
    });
  };
  // Arrowheads are markers, which have no geometry of their own on the page.
  const heads = (shape, css) => ['start', 'end'].flatMap(end => {
    const id = css.getPropertyValue(`marker-${end}`).match(/#([^")]+)/)?.[1];
    const marker = id && shape.ownerDocument.getElementById(id), length = shape.getTotalLength();
    if (!marker || !length) return [];
    const tip = shape.getPointAtLength(end === 'end' ? length : 0);
    const near = shape.getPointAtLength(end === 'end' ? length - 0.5 : 0.5);
    let turn = Math.atan2(tip.y - near.y, tip.x - near.x);
    if (end === 'start' && marker.getAttribute('orient') !== 'auto-start-reverse') turn += Math.PI;
    const view = marker.viewBox.baseVal;
    const unit = marker.getAttribute('markerUnits') === 'userSpaceOnUse' ? 1 : parseFloat(css.strokeWidth);
    const scale = unit * (view?.width ? marker.markerWidth.baseVal.value / view.width : 1);
    const refX = marker.refX.baseVal.value, refY = marker.refY.baseVal.value, m = shape.getScreenCTM();
    return [...marker.querySelectorAll('path,polygon,polyline,circle')].flatMap(part => samples(part, (x, y) => {
      const dx = (x - refX) * scale, dy = (y - refY) * scale;
      return place(m, tip.x + dx * Math.cos(turn) - dy * Math.sin(turn), tip.y + dx * Math.sin(turn) + dy * Math.cos(turn));
    }, 4));
  });

  const measureSvg = (route, width, doc, style) => {
    const book = route.split('/')[1];
    for (const svg of doc.querySelectorAll('main svg')) {
      const figure = `${route}#${svg.closest('figure[id]')?.id || svg.closest('[id]')?.id} at ${width}`;
      const all = [...svg.querySelectorAll('*')];
      const texts = all.filter(e => e.tagName === 'text' && words(e.textContent) && shown(e, style))
        .map(e => {
          const css = style(e), halo = css.paintOrder.startsWith('stroke') && inked(css.stroke) && parseFloat(css.strokeWidth) >= 3;
          return { at: all.indexOf(e), name: words(e.textContent), boxes: glyphs(e, css), halo };
        });
      labels[book] = (labels[book] ?? 0) + texts.length;
      texts.forEach((a, i) => texts.slice(i + 1).forEach(b => {
        if (a.boxes.some(p => b.boxes.some(q => p.l - q.r < 0.5 && q.l - p.r < 0.5 && p.t - q.b < 0.5 && q.t - p.b < 0.5))) {
          failures.push(`${figure}: "${a.name}" touches "${b.name}"`);
        }
      }));
      for (const [at, shape] of all.entries()) {
        if (!/^(path|line|polyline|polygon|circle|ellipse|rect)$/.test(shape.tagName)) continue;
        if (shape.closest('defs,marker,clipPath,mask,pattern,symbol') || !shown(shape, style)) continue;
        const css = style(shape), stroked = inked(css.stroke) && parseFloat(css.strokeWidth) > 0;
        if (!stroked && !(inked(css.fill) && parseFloat(css.fillOpacity) > 0)) continue;
        const m = shape.getScreenCTM(), scale = Math.hypot(m.a, m.b);
        const half = stroked ? parseFloat(css.strokeWidth) * scale / 2 : 0;
        const box = shape.getBoundingClientRect(), reach = half + 40;
        const nearby = texts.filter(t => t.boxes.some(b => b.r > box.left - reach && b.l < box.right + reach && b.b > box.top - reach && b.t < box.bottom + reach));
        if (!nearby.length) continue;
        const line = samples(shape, (x, y) => place(m, x, y), scale), tips = heads(shape, css);
        for (const text of nearby) {
          const hits = (points, pad) => points.filter(([x, y]) => text.boxes.some(b => x > b.l - pad + 0.3 && x < b.r + pad - 0.3 && y > b.t - pad + 0.3 && y < b.b + pad - 0.3)).length;
          if (hits(line, half) < 2 && hits(tips, 0) < 2) continue;
          // A halo painted over the line, or an opaque plate between the two, keeps it off the words.
          if (text.halo && text.at > at) continue;
          const plated = all.slice(at + 1, Math.max(at + 1, text.at)).some(plate => {
            if (!/^(path|polygon|circle|ellipse|rect)$/.test(plate.tagName) || plate.closest('defs')) return false;
            const fill = style(plate), r = plate.getBoundingClientRect();
            return inked(fill.fill) && parseFloat(fill.fillOpacity) >= 0.95 &&
              text.boxes.every(b => r.left <= b.l + 1 && r.right >= b.r - 1 && r.top <= b.t + 1 && r.bottom >= b.b - 1);
          });
          if (!plated) failures.push(`${figure}: ${shape.tagName} ${(shape.getAttribute('d') || '').slice(0, 40)} crosses "${text.name}"`);
        }
      }
    }
  };
  // One load serves both widths: loading each page twice passes the bridge's one-minute limit.
  const measurePage = async route => {
    const { frame, doc, style } = await open({ src: route }, WIDTHS[0], 'position:absolute;left:-9999px');
    for (const width of WIDTHS) {
      frame.style.width = `${width}px`;
      await pause(80);
      measureSvg(route, width, doc, style);
      const figure = doc.getElementById(CONTROLS[route]);
      if (!figure) continue;
      const sliders = [...figure.querySelectorAll('input[type=range]')];
      for (let step = 0; sliders.length && step <= 12; step++) {
        for (const slider of sliders) {
          slider.value = +slider.min + (slider.max - slider.min) * step / 12;
          slider.dispatchEvent(new frame.contentWindow.Event('input', { bubbles: true }));
        }
        measureSvg(route, width, doc, style);
      }
      for (const button of figure.querySelectorAll('button')) {
        button.click();
        await pause(40);
        measureSvg(route, width, doc, style);
      }
    }
    frame.remove();
  };

  // Replaces the page's clock before its scripts run, so each reading falls at the same moment
  // of the motion however busy the computer is.
  const CLOCK = `<script>(() => {
    let now = 0, id = 0, queue = [];
    performance.now = () => now;
    window.requestAnimationFrame = run => { queue.push([++id, run]); return id; };
    window.cancelAnimationFrame = old => { queue = queue.filter(([n]) => n !== old); };
    window.advance = ms => { for (const end = now + ms; now < end;) { now += 50; const due = queue; queue = []; due.forEach(([, run]) => run(now)); } };
  })()<\/script>`;
  const measureScene = async (route, id, width) => {
    const page = new DOMParser().parseFromString(await (await fetch(route)).text(), 'text/html');
    page.querySelectorAll('[data-scene]').forEach(scene => { if (!scene.closest(`#${id}`) && !scene.querySelector(`#${id}`)) scene.remove(); });
    page.head.insertAdjacentHTML('afterbegin', `<base href="${route}">${CLOCK}`);
    // Kept on screen, since a scene stops drawing when it is out of view.
    const { frame, doc, style } = await open({ srcdoc: `<!doctype html>${page.documentElement.outerHTML}` }, width, 'position:fixed;transform-origin:0 0;transform:scale(.05)');
    frame.style.height = `${doc.documentElement.scrollHeight}px`;
    await pause(300);
    const figure = doc.getElementById(id), seen = new Set();
    let most = 0;
    const boxOf = node => { const range = doc.createRange(); range.selectNodeContents(node); return range.getBoundingClientRect(); };
    const covers = (p, q) => Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 3;
    const read = state => {
      const at = `${route}#${id} at ${width}${state}`;
      const row = [...figure.querySelectorAll('.hud-label')].filter(e => e.offsetWidth && words(e.textContent) && style(e).visibility !== 'hidden')
        .map(e => ({ name: words(e.textContent), stage: e.offsetParent.getBoundingClientRect(), pill: e.getBoundingClientRect(), text: boxOf(e) }));
      const maths = [...figure.querySelectorAll('.eq .katex-html .base')].filter(e => e.offsetWidth).map(e => e.getBoundingClientRect());
      most = Math.max(most, row.length);
      row.forEach((a, i) => {
        // A pill hides what is under it, so it may reach the other's border but not its words.
        for (const b of row.slice(i + 1)) if (covers(a.pill, b.text) || covers(b.pill, a.text)) seen.add(`${at}: "${a.name}" covers "${b.name}"`);
        if (maths.some(box => covers(a.pill, box))) seen.add(`${at}: "${a.name}" covers the equation`);
        if (a.text.left < a.stage.left - 1 || a.text.right > a.stage.right + 1) seen.add(`${at}: "${a.name}" is cut by the frame`);
      });
    };
    const play = state => {
      for (let t = 0; t < RUN_MS; t += STEP_MS) { frame.contentWindow.advance(STEP_MS); read(state); }
    };
    play('');
    const group = figure.closest('section') ?? figure;
    for (const button of group.querySelectorAll('button')) {
      if (!button.offsetWidth || button.closest('.check')) continue;
      button.click();
      play(` after ${words(button.textContent)}`);
    }
    for (const slider of group.querySelectorAll('input[type=range]')) {
      const start = slider.value;
      for (let step = 0; step <= 8; step++) {
        slider.value = +slider.min + (slider.max - slider.min) * step / 8;
        slider.dispatchEvent(new frame.contentWindow.Event('input', { bubbles: true }));
        frame.contentWindow.advance(STEP_MS);
        read(` with ${slider.id || slider.name || 'slider'} ${slider.value}`);
      }
      slider.value = start;
      slider.dispatchEvent(new frame.contentWindow.Event('input', { bubbles: true }));
    }
    if (most < 1) seen.add(`${route}#${id} at ${width}: no labels to compare`);
    failures.push(...seen);
    frame.remove();
  };

  await Promise.all(Array.from({ length: 10 }, async () => { while (routes.length) await measurePage(routes.shift()); }));
  const scenes = Object.entries(SCENES).flatMap(([route, ids]) => ids.flatMap(id => WIDTHS.map(width => [route, id, width])));
  await Promise.all(Array.from({ length: 8 }, async () => { while (scenes.length) await measureScene(...scenes.shift()); }));
  if (Object.keys(labels).length !== 9) failures.push(`books reached: ${Object.keys(labels)}`);
  return { labels, failures: [...new Set(failures)] };
});
// The AXI bridge drops output on an uncaught error, so the summary carries the verdict.
console.log('SUMMARY', JSON.stringify(result));
