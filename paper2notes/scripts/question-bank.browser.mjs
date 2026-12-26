// The compact navigation hides totals, not questions. Count actual results across pages
// and check the approved scans and plain publisher chapter names in all nine books.
const origin = await page.eval(() => location.origin);
const books = {
  '': [1319, 3847, 46], book1: [89, 410, 5], book2: [205, 873, 10], book3: [187, 705, 7], book4: [200, 762, 8], book5: [64, 246, 3],
  book6: [144, 207, 3], book7: [144, 249, 3], book8: [144, 207, 4], book9: [144, 188, 3],
};
const withheld = ['PHY12031101', 'PHY12103109'];
const failures = [];
for (const [book, [dse, qb, chapters]] of Object.entries(books)) {
  await page.open(`${origin}/qb/index.html${book && `?book=${book}`}#qb`);
  await page.wait('#qb-status[hidden]');
  const got = await page.eval(async () => {
    const resting = document.body.innerText;
    const past = new Set();
    for (;;) {
      for (const card of document.querySelectorAll('#dse-grid .qb-card')) past.add(card.dataset.itemId);
      const next = document.querySelector('#dse .browse-pager button:last-child');
      if (!next || next.disabled) break;
      next.click();
    }
    const labels = source => [...document.querySelectorAll(`#${source}-topic option`)].slice(1).map(o => o.textContent);
    const ids = [], scans = [], missing = [], misfiled = [];
    const topic = document.getElementById('qb-topic');
    const shown = () => [...document.querySelectorAll('#qb-grid .qb-card')];
    for (;;) {
      for (const card of shown()) {
        ids.push(card.dataset.itemId);
        if (!card.querySelector('.qb-fig')) missing.push(card.dataset.itemId);
      }
      const next = document.querySelector('#qb .browse-pager button:last-child');
      if (!next || next.disabled) break;
      next.click();
    }
    for (const option of [...topic.options].slice(1)) {
      topic.value = option.value;
      topic.dispatchEvent(new Event('change'));
      const [name, total] = option.textContent.match(/^(.*) \((\d+)\)$/).slice(1);
      const matches = parseInt(document.getElementById('qb-count').textContent.replace(',', ''));
      if (matches !== Number(total) || shown().some(card => card.querySelector('.qb-topic').textContent !== name)) misfiled.push(option.textContent);
      const card = shown().find(c => c.querySelector('.qb-fig') && !c.querySelector('.qb-card-note'));
      if (!card) { scans.push(`${name}: no scan`); continue; }
      const img = card.querySelector('img');
      const crop = document.createElement('img');
      crop.src = img.src;
      img.loading = 'eager';
      card.querySelector('.qb-open').click();
      await crop.decode();
      for (let i = 0; i < 100 && !card.querySelector('.qb-fig a[href]'); i++) await new Promise(r => setTimeout(r, 50));
      const canvas = card.querySelector('canvas');
      if (!canvas?.checkVisibility() || !canvas.clientHeight || canvas.height >= crop.naturalHeight || !card.querySelector('.qb-fig a').href.startsWith('blob:')) scans.push(name);
    }
    return { dse: past.size, totals: /1,?319|3,?847|\d+ matches/.test(resting), ids, missing, scans, misfiled, labels: { qb: labels('qb'), dse: labels('dse') },
      active: document.querySelector('.qb-tabs [aria-current]').hash, scope: document.getElementById('qb-book').value,
      overflow: document.documentElement.scrollWidth > innerWidth + 1, width: innerWidth };
  });
  const bad = (condition, message) => { if (condition) failures.push(`${book || 'all books'}: ${message}`); };
  bad(got.dse !== dse, `${got.dse} past papers`);
  bad(got.totals, 'unfiltered source or match total displayed');
  bad(new Set(got.ids).size !== qb || got.ids.length !== qb, `${got.ids.length} publisher questions listed`);
  bad(book && got.ids.some(id => !id.startsWith(`PHY1${book.slice(4)}`)), 'question from another book');
  bad(got.labels.qb.length !== chapters, `${got.labels.qb.length} chapters`);
  bad([...got.labels.qb, ...got.labels.dse].some(label => /book\s*\d|\bch\.|QB_/i.test(label)), 'book number in a label');
  bad(got.missing.join() !== withheld.filter(id => !book || id.startsWith(`PHY1${book.slice(4)}`)).join(), `no scan: ${got.missing}`);
  bad(got.misfiled.length, `chapter filter: ${got.misfiled}`);
  bad(got.scans.length, `untrimmed or missing scans: ${got.scans}`);
  bad(got.active !== '#qb' || got.scope !== book, `opened ${got.active} for ${got.scope}`);
  bad(got.overflow, 'page overflows sideways');
  console.log('BANK', JSON.stringify({ book: book || 'all', width: got.width, dse: got.dse, qb: got.ids.length, unique: new Set(got.ids).size, chapters: got.labels.qb.length, noScan: got.missing }));
}
// The AXI bridge drops output on an uncaught error, so the summary carries the verdict.
console.log('SUMMARY', JSON.stringify({ failures }));
