// Overview design: the PDF action belongs in the top-right corner, never in an extra row.
const result = await page.eval(async () => {
  await document.fonts.ready;
  const cards = document.querySelectorAll('.p2n-cards > *');
  if (!cards.length) throw new Error('Open a book overview before running the chapter PDF check');
  for (const card of cards) {
    const link = card.querySelector('a.p2n-cc');
    const button = card.querySelector('button[data-chapter-pdf]');
    const icon = button?.querySelector('svg');
    if (!link || !icon || link.contains(button) || !button.getAttribute('aria-label')?.includes('PDF')) {
      throw new Error(`${card.innerText}: expected a separately named PDF button and chapter link`);
    }
    const tile = card.getBoundingClientRect();
    const action = button.getBoundingClientRect();
    const glyph = icon.getBoundingClientRect();
    const hit = parseFloat(getComputedStyle(card).getPropertyValue('--hit'));
    if (button.innerText.trim() || link.getBoundingClientRect().height !== tile.height) {
      throw new Error(`${link.pathname}: PDF action adds text or a row below the chapter`);
    }
    const text = link.querySelector('.p2n-cc-t').getBoundingClientRect();
    const arrow = link.querySelector('.p2n-cc-go').getBoundingClientRect();
    if (action.width < hit || action.height < hit || glyph.width === 0 || glyph.height === 0 ||
        glyph.top < tile.top || glyph.right > tile.right || glyph.bottom > tile.top + hit ||
        glyph.left < tile.right - hit || action.left < text.right || action.bottom > arrow.top) {
      throw new Error(`${link.pathname}: PDF target must fit the top-right corner without covering the text or arrow`);
    }
  }
  return { book: location.pathname, width: innerWidth, cards: cards.length };
});
console.log(JSON.stringify(result));
