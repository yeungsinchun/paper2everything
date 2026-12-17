// Quick checks should teach one step at a time without revealing an answer on
// a wrong attempt. Exercise a computation, an experiment and a retryable check.
const origin = await page.eval(() => location.origin);
await page.open(`${origin}/book2/ch01-position-and-displacement/index.html`);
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
  question.querySelector('[data-choice="B"]').click();
  const comparison = question.querySelector('.explain');
  comparison.querySelector('[data-next]').click();
  const row = comparison.querySelector('tbody tr:not([hidden])');
  if (row.cells[0].innerText !== 'C' || !row.cells[1].innerText.includes('inside the Earth')) throw Error('mislabelled comparison');
  // One misconception can explain two options. Keep both labels in the heading.
  const units = document.getElementById('units-check-order');
  units.querySelector('[data-choice="A"]').click();
  const shared = units.querySelector('tbody tr:last-child');
  if (shared.cells[0].innerText !== 'C and D' || !shared.cells[1].innerText.startsWith('forget that 1 AU')) {
    throw Error('joint reasoning must identify both options');
  }
  return [row.innerText, shared.innerText];
});
console.log(JSON.stringify({ motion, absorbers, efficiency, order }));
