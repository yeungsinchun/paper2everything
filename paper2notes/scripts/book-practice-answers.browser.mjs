const origin = await page.eval(() => location.origin);
await page.open(`${origin}/qb/`);
await page.wait('#dse-grid .qb-card');
const bank = await page.eval(() => {
  const type = document.querySelector('#dse-type');
  type.value = 'mc';
  type.dispatchEvent(new Event('change'));
  const search = document.querySelector('#dse-search');
  return ['2026', 'pp', '2012'].map(year => {
    search.value = `${year} Q1`;
    search.dispatchEvent(new Event('input'));
    const card = document.querySelector(`#dse-grid [data-item-id="${year}-1"]`);
    const chips = [...card.querySelectorAll('.qb-card-chips .qb-tag')].map(tag => tag.innerText);
    const expected = year === '2012' ? ['MC', 'C · 63%', '1 m'] : ['MC', '1 m'];
    if (chips.join('|') !== expected.join('|')) throw new Error(`${year} Q1 bank: ${chips}`);
    return { year, chips };
  });
});
await page.open(`${origin}/qb/book1.html`);
await page.wait('#practice-categories [data-type="mc"]');
const categories = await page.eval(async () => {
  document.querySelector('#practice-categories [data-type="mc"]').click();
  const paper = document.querySelector('#practice-year');
  const results = [];
  for (const [year, expected] of [
    ['2026', 'Derived option (not official): A'],
    ['pp', 'Derived option (not official): C'],
    ['2012', 'Correct option: C'],
  ]) {
    paper.value = year;
    paper.dispatchEvent(new Event('change'));
    const card = document.querySelector(`.practice-card img[src$="/${year}_q1.webp"]`).closest('article');
    card.scrollIntoView();
    // decode() may reject before the lazy image enters the viewport. Check
    // the same load that reveals the answer, including a cached completion.
    const image = card.querySelector('img');
    if (!image.complete) await new Promise((resolve, reject) => {
      image.addEventListener('load', resolve, { once: true });
      image.addEventListener('error', () => reject(Error(`Missing ${year} Q1 scan`)), { once: true });
    });
    await image.decode();
    card.querySelector('summary').click();
    const answer = card.querySelector('.practice-answer p');
    if (!answer.checkVisibility() || answer.innerText !== expected) throw new Error(`${year} Q1 category view: ${answer.innerText}`);
    results.push({ year, option: answer.innerText });
  }
  return { width: innerWidth, height: innerHeight, results };
});
console.log(JSON.stringify({ bank, categories }));
