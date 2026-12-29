// Drive the same short frame sequence even when a CI machine has no display clock.
(() => {
  const getContext = HTMLCanvasElement.prototype.getContext;
  const webgl = new WeakMap();
  HTMLCanvasElement.prototype.getContext = function (type, options) {
    if (!['webgl', 'webgl2', 'experimental-webgl'].includes(type)) return getContext.call(this, type, options);
    const context = getContext.call(this, type, { ...options, preserveDrawingBuffer: true });
    if (context) webgl.set(this, context);
    return context;
  };
  let tick = 0, frame = 0, seed = 1;
  const queued = new Map();
  Math.random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296);
  performance.now = () => tick;
  window.requestAnimationFrame = fn => { queued.set(++frame, fn); return frame; };
  window.cancelAnimationFrame = id => queued.delete(id);
  const advance = (ms = 16) => {
    tick += ms;
    const callbacks = Array.from(queued.values());
    queued.clear();
    for (const fn of callbacks) fn(tick);
  };

  // Inline presentation attributes: SVG in the PDF has no access to the website's theme.
  function vector(svg) {
    svg.pauseAnimations();
    const copy = svg.cloneNode(true);
    const nodes = [svg, ...svg.querySelectorAll('*')];
    const properties = ['fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-dasharray',
      'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stroke-opacity', 'opacity',
      'text-anchor', 'font-size', 'font-weight', 'dominant-baseline', 'visibility', 'display',
      'stop-color', 'stop-opacity', 'marker-start', 'marker-mid', 'marker-end'];
    for (const [i, item] of [copy, ...copy.querySelectorAll('*')].entries()) {
      const style = getComputedStyle(nodes[i]);
      item.removeAttribute('style');
      for (const name of properties) {
        const value = style.getPropertyValue(name).replace(/url\("[^#]*#([^"]+)"\)/g, 'url(#$1)');
        if (value) item.setAttribute(name, value);
      }
      if (item.matches('text,tspan')) item.setAttribute('font-family', 'Nunito, Libertinus Serif, New Computer Modern Math');
    }
    copy.querySelectorAll('animate,animateTransform,set,style,script').forEach(el => el.remove());
    const { width, height } = svg.viewBox.baseVal;
    copy.setAttribute('width', width || svg.clientWidth);
    copy.setAttribute('height', height || svg.clientHeight);
    return new XMLSerializer().serializeToString(copy);
  }

  function readWebGL(gl, id) {
    const { drawingBufferWidth: width, drawingBufferHeight: height } = gl;
    const attrs = gl.getContextAttributes();
    if (!attrs || !width || !height) throw Error(`No WebGL drawing buffer: ${id}`);
    const pixels = new Uint8Array(width * height * 4);
    const target = gl.READ_FRAMEBUFFER ?? gl.FRAMEBUFFER;
    const binding = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING ?? gl.FRAMEBUFFER_BINDING);
    gl.bindFramebuffer(target, null);
    // Chromium's canvas snapshot can return transparent pixels when its image copy fails.
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    gl.bindFramebuffer(target, binding);
    const error = gl.getError();
    if (error !== gl.NO_ERROR) throw Error(`WebGL readback error ${error}: ${id}`);
    return { rgba: pixels.toBase64(), width, height, premultiplied: attrs.premultipliedAlpha };
  }

  function raster(canvas) {
    const stage = canvas.closest('.visual');
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) throw Error(`Invisible canvas: ${stage.id}`);
    const labels = [];
    for (const el of stage.querySelectorAll('.hud-label')) {
      const box = el.getBoundingClientRect();
      const css = getComputedStyle(el);
      if (!box.width || !box.height || css.visibility === 'hidden' || !Number(css.opacity)) continue;
      labels.push([el.textContent.trim(), (box.x + box.width / 2 - rect.x) / rect.width,
        (box.y + box.height / 2 - rect.y) / rect.height]);
    }
    const context = webgl.get(canvas);
    if (context) return { ...readWebGL(context, stage.id), labels };
    return { png: canvas.toDataURL('image/png').split(',')[1], labels };
  }

  window.printStills = async () => {
    await document.fonts.ready;
    for (const el of document.querySelectorAll('main figure [hidden]')) {
      if (el.querySelector('svg,canvas')) el.hidden = false;
    }
    window.dispatchEvent(new Event('resize'));
    // Finish finite step-through figures, not just the opening point on a chart.
    for (const next of document.querySelectorAll('main .idea button[id$="-next"]')) {
      const host = next.closest('.idea');
      for (let i = 0; ; i++) {
        const prior = host.innerHTML;
        next.click();
        if (host.innerHTML === prior) break;
        if (i >= 63) throw Error(`Unbounded figure: ${next.id}`);
      }
    }
    advance();
    // Looping stages start with coincident particles. Sample after separation.
    advance(2300);
    window.dispatchEvent(new Event('beforeprint'));
    advance();
    return [...document.querySelectorAll('main figure [data-still]')]
      .map(el => el instanceof SVGSVGElement ? vector(el) : raster(el));
  };
})();
