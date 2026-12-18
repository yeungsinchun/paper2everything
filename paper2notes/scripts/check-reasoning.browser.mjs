// Quick checks should teach one step at a time without revealing an answer on
// a wrong attempt. Exercise a computation, an experiment and a retryable check.
const origin = await page.eval(() => location.origin);
await page.open(`${origin}/book2/ch01-position-and-displacement/distance-vs-displacement.html`);
const motion = await page.eval(() => {
  const question = document.getElementById('distance-vs-displacement--check-1');
  const solution = question.querySelector('.model');
  const reveal = question.querySelector('[data-reveal]');
  if (solution.checkVisibility()) throw Error('the model must start hidden');
  reveal.click();
  const step = () => [...solution.querySelectorAll('tbody tr')].filter(r => r.checkVisibility()).map(r => r.cells[0].innerText);
  const first = step();
  solution.querySelector('[data-next]').click();
  const second = step();
  solution.querySelector('[aria-pressed]').click();
  const all = step();
  const figure = document.querySelector(solution.querySelector('a').hash);
  if (String(first) !== 'Distance' || String(second) !== 'Displacement' ||
      all.join('/') !== 'Distance/Displacement/Average speed/Average velocity' ||
      !figure.querySelector('[data-readout="displacement"]')) throw Error('wrong quantities or figure');
  reveal.click();
  if (solution.checkVisibility()) throw Error('the model must close again');
  // The short answer must not open the worked solution or take away its control.
  question.querySelector('[data-choice="B"]').click();
  if (solution.checkVisibility() || !reveal.checkVisibility() || reveal.innerText !== 'Show working') {
    throw Error('keep the calculation separate from the checked answer');
  }
  reveal.click();
  if (!solution.checkVisibility()) throw Error('the original calculation must still open');
  question.querySelector('.mc-retry').click();
  if (solution.checkVisibility() || !reveal.checkVisibility() || reveal.innerText !== 'Show answer') {
    throw Error('retry must restore the original reveal');
  }
  return { first, second, all, figure: figure.id };
});
await page.open(`${origin}/book5/ch01-radiation-and-radioactivity/25-3.html`);
const absorbers = await page.eval(() => {
  const question = document.getElementById('identify-check-3');
  question.querySelector('[data-reveal]').click();
  const next = question.querySelector('[data-next]');
  next.click();
  const step = question.querySelector('tbody tr:not([hidden])');
  if (step.cells[0].innerText !== '5 mm aluminium' || !step.cells[1].innerText.includes('46') ||
      !step.cells[3].innerText.includes('β is emitted')) throw Error('missing count or conclusion');
  next.click();
  if (!question.querySelector('.note').checkVisibility() || !next.disabled) throw Error('missing final marking guidance');
  question.querySelector('[aria-pressed]').click();
  const rows = [...question.querySelectorAll('tbody tr')].filter(r => r.checkVisibility());
  if (rows.length !== 3) throw Error('compare all three absorbers');
  return rows.map(r => r.cells[0].innerText);
});
await page.open(`${origin}/book8/ch01-lighting/1-1.html`);
const efficiency = await page.eval(() => {
  const question = document.getElementById('end-use-efficiency-check-1');
  const explanation = question.querySelector('.explain');
  question.querySelector('[data-choice="A"]').click();
  if (explanation.checkVisibility()) throw Error('a retry exposed the answer');
  question.querySelector('[data-choice="B"]').click();
  if (!explanation.checkVisibility()) throw Error('the correct answer must explain the efficiency');
  explanation.querySelector('[data-next]').click();
  if (!explanation.innerText.includes('25% is the share that is wasted')) throw Error('wrong efficiency explanation');
  return explanation.querySelector('[data-step]:not([hidden])').innerText;
});
await page.open(`${origin}/book6/ch01-a-cosmic-journey/1-1.html`);
const order = await page.eval(() => {
  const question = document.getElementById('journey-check-order');
  // Answer first: the checked choice and reason replace the four choices, not an extra verdict row.
  const options = [...question.querySelectorAll('[data-choice]')];
  const prompt = question.offsetHeight;
  const visible = el => el.checkVisibility();
  options[0].click();
  if (!question.innerText.includes('Try another') || options.filter(visible).length !== 4 ||
      question.innerText.includes('Each item is part')) throw Error('a miss must leave a retry, not a solution');
  options[1].click();
  const solved = question.offsetHeight;
  if (options.filter(visible).length !== 1 || !visible(options[1]) || question.innerText.includes('Right.') ||
      !question.innerText.includes('Each item is part of the next') || solved >= prompt) {
    throw Error(`the Astronomy result should fold to B and its reason (${prompt} → ${solved})`);
  }
  const other = question.querySelector('.mc-others');
  const review = document.getElementById(other.getAttribute('aria-controls'));
  if (visible(review)) throw Error('the alternatives must start closed');
  other.click();
  const row = review.querySelector('[data-option="C"]').parentElement;
  if (!visible(row) || !row.innerText.includes(options[2].textContent) || !row.innerText.includes('inside the Earth')) {
    throw Error('mislabelled comparison');
  }
  const example = row.innerText;
  question.querySelector('.mc-figure').click();
  const chart = question.querySelector('svg use');
  if (visible(review) || !question.innerText.includes('solar system (10') || !visible(chart) || !chart.getBBox().height) {
    throw Error('the scale figure must replace the alternatives');
  }
  question.querySelector('.mc-retry').click();
  if (options.some(b => !visible(b) || b.disabled) || visible(question.querySelector('.explain')) ||
      document.activeElement !== options[0]) throw Error('Retry must restore all four choices and focus the first');
  options[1].click();
  if (visible(review) || question.innerText.includes('solar system (10')) throw Error('a retry reopened old details');
  // One misconception can explain two options. Keep both choices with their shared correction.
  const units = document.getElementById('units-check-order');
  units.querySelector('[data-choice="A"]').click();
  units.querySelector('.mc-others').click();
  const shared = units.querySelector('[data-option="C"]').parentElement;
  if (!shared.querySelector('[data-option="D"]') || !shared.innerText.includes('C and D forget that 1 AU')) {
    throw Error('joint reasoning must identify both options');
  }
  return { prompt, solved, example, shared: shared.innerText };
});
console.log(JSON.stringify({ motion, absorbers, efficiency, order }));
