import { element } from './book-practice-controls.mjs';

// Work on a draft. Cancelling must not redraw questions, lose a selection or
// move the reader away from an open answer.
export function filterPanel(dialog, sources, mode, close) {
  const practice = mode === 'practice';
  const field = key => document.getElementById(`${mode}-${key}`);
  const form = element('form');
  form.innerHTML = `<div class="nav-scroll">${sources}</div>
    <div class="nav-actions"><button type="reset">Reset</button><button type="submit">Show results</button></div>`;
  const body = form.firstChild;
  function control(source, label) {
    const wrap = element('label', '', label);
    const input = source.cloneNode(true);
    input.removeAttribute('id');
    input.removeAttribute('aria-label');
    input.value = source.value;
    wrap.append(input);
    body.append(wrap);
    return input;
  }
  function topics(select, name) {
    const group = element('fieldset');
    group.append(element('legend', 'nav-label', name));
    for (const option of select.options) {
      const label = element('label', 'nav-row');
      const radio = element('input');
      radio.type = 'radio';
      radio.name = 'topic';
      radio.value = option.value;
      radio.checked = option.selected;
      label.append(radio, option.textContent);
      group.append(label);
    }
    body.append(group);
    return group;
  }
  const search = control(field('search'), practice ? 'Search labels' : mode === 'qb' ? 'Search publisher sets' : 'Search past papers');
  const type = practice ? element('select') : field('type');
  if (practice) {
    for (const tile of field('categories').children) {
      const option = new Option(tile.querySelector('strong').textContent, tile.dataset.type);
      option.selected = tile.getAttribute('aria-pressed') === 'true';
      type.add(option);
    }
  }
  const kind = control(type, 'Question type');
  let source, year, topic, images;
  if (practice) {
    if (!field('source').parentElement.hidden) {
      source = control(field('source'), 'Source');
      year = control(field('year'), 'DSE paper');
      topic = control(field('topic'), 'DSE topic');
      const sync = () => {
        topic.disabled = year.disabled = source.value === 'qb';
        if (source.value !== 'dse') topic.value = year.value = '';
      };
      source.onchange = sync;
      topic.onchange = year.onchange = event => { if (event.target.value) source.value = 'dse'; };
      sync();
    }
    const label = element('label', 'nav-row');
    images = element('input');
    images.type = 'checkbox';
    images.checked = field('images').getAttribute('aria-pressed') === 'true';
    label.append(images, field('images').textContent);
    body.append(label);
  } else topics(field('topic'), mode === 'qb' ? 'Publisher chapter' : 'Paper topic');

  form.onreset = event => {
    event.preventDefault();
    for (const input of form.querySelectorAll('select,input[type=search]')) {
      input.value = '';
      input.disabled = false;
    }
    if (practice) images.checked = false;
    else form.elements.topic.value = '';
    body.scrollTop = 0;
  };
  form.onsubmit = event => {
    event.preventDefault();
    field('search').value = search.value;
    if (practice) {
      if (source) {
        field('source').value = source.value;
        field('year').value = year.value;
        field('topic').value = topic.value;
      }
      field('filters').dispatchEvent(new CustomEvent('apply', { detail: { type: kind.value, imagesOnly: images.checked } }));
    } else {
      field('topic').value = form.elements.topic.value;
      field('type').value = kind.value;
      field('search').dispatchEvent(new Event('input'));
    }
    close();
    window.scrollTo({ top: 0, behavior: 'instant' });
  };
  dialog.append(form);
}
