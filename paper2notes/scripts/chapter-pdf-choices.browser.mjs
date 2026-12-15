// The PDF must reserve space for the book's answer letters, including Book 4's wider badges.
const result = await page.eval(async () => {
  const doc = document.querySelector('.p2n-pdf-preview-frame')?.contentDocument;
  const choices = doc?.querySelectorAll('.check .choices button[data-choice]');
  if (!choices?.length) throw new Error('Open a chapter PDF preview containing multiple-choice checks');
  await doc.fonts.ready;
  for (const button of choices) {
    const letter = doc.defaultView.getComputedStyle(button, '::before');
    const text = doc.createRange();
    text.selectNodeContents(button);
    const inset = text.getBoundingClientRect().left - button.getBoundingClientRect().left - button.clientLeft;
    const end = parseFloat(letter.left) + parseFloat(letter.width);
    if (!(inset > end)) {
      throw new Error(`${button.closest('.check').id} ${button.dataset.choice}: text starts at ${inset}px, letter ends at ${end}px`);
    }
  }
  return { chapter: doc.body.dataset.pdfChapter, width: innerWidth, choices: choices.length };
});
console.log(JSON.stringify(result));
