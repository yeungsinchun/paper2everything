// The overview uses the existing arrow gutter for the two touch targets, not a new row.
const result = await page.eval(async () => {
  await document.fonts.ready;
  const cards = document.querySelectorAll('.p2n-cards > *');
  if (!cards.length) throw new Error('Open a book overview before running the chapter PDF check');
  for (const card of cards) {
    const link = card.querySelector('a.p2n-cc');
    const buttons = [...card.querySelectorAll('a[download]')];
    if (!link || buttons.length !== 2) throw new Error(`${card.innerText}: expected two PDF actions`);
    const tile = card.getBoundingClientRect();
    const text = link.querySelector('.p2n-cc-t').getBoundingClientRect();
    const hit = parseFloat(getComputedStyle(card).getPropertyValue('--hit'));
    if (link.getBoundingClientRect().height !== tile.height) throw new Error(`${link.pathname}: extra row`);
    let previous = tile.top;
    for (const button of buttons) {
      const action = button.getBoundingClientRect();
      const icon = button.querySelector('svg')?.getBoundingClientRect();
      if (link.contains(button) || !button.getAttribute('aria-label')?.includes('PDF') || button.innerText.trim() ||
          !icon?.width || icon.width > hit / 2 || icon.left < tile.right - hit || action.left < text.right ||
          action.width < hit || action.height < hit || action.top < previous || action.bottom > tile.bottom ||
          action.right > tile.right || action.top > tile.top + hit + 12) {
        throw new Error(`${link.pathname}: PDF action must fit the corner without covering text or another action`);
      }
      previous = action.bottom;
    }
  }
  return { book: location.pathname, width: innerWidth, cards: cards.length };
});
console.log(JSON.stringify(result));
