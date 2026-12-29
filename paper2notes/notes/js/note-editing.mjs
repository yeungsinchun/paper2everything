import {
  account, passageIndex, snapshot, checkDraft, proposal, compatibleFields, privateRecord,
  reviewDecision, confirmsSubmission, confirmsDecision, publicHistory, retainHistoryEntry, publicComparison, versionKey, versionTarget,
  sameVersionScope, diffWords, SUMMARY_LIMIT, FEEDBACK_LIMIT,
} from './note-editing-state.mjs';

const buttons = {
  edit: 'M15 5l4 4M4 16l-1 5 5-1L21 7a2 2 0 0 0 0-3l-1-1a2 2 0 0 0-3 0Z',
  history: 'M3 12a9 9 0 1 0 2.6-6.4L3 8M3 3v5h5M12 7v5l3 2',
  person: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  bell: 'M6 8a6 6 0 1 1 12 0c0 7 3 7 3 9H3c0-2 3-2 3-9M10 21h4',
};
const required = ['mountGoogle', 'signOut', 'passage', 'submit', 'privateStatus', 'decide', 'history', 'compare', 'restorePreview'];
const statusLabel = {
  waiting: 'Waiting for a teacher', returned: 'Changes requested', approved: 'Awaiting publication',
  stale: 'Based on an older version', 'publication-failed': 'Publication delayed', published: 'Edit published',
};
const sameFields = (old, latest) => compatibleFields(old, latest) && old.parts.every((part, i) =>
  part.kind === 'prose' || part.text === latest.parts[i].text);

export function mountNoteEditing({ enabled = false, page: source, service, initialSession, root = globalThis.document } = {}) {
  // The static build calls nothing. Only a future verified integration may mount an adapter.
  if (enabled !== true || !root?.querySelector || !required.every(name => typeof service?.[name] === 'function')) return null;
  const main = root.querySelector('main:is(.p2n-page-frame--section, .p2n-page-frame--summary)');
  const title = main?.querySelector('h1');
  const page = passageIndex(source);
  if (!title || !page || main.querySelector('.p2n-note-editing')) return null;
  const doc = main.ownerDocument;
  const win = doc.defaultView;
  const ids = new Map();
  for (const node of main.querySelectorAll('[id]')) ids.set(node.id, ids.has(node.id) ? null : node);
  const targets = new Map();
  for (const [id, p] of page.passages) {
    const anchor = ids.get(p.anchor);
    const more = p.kind === 'more' && anchor?.matches('figure.fig') &&
      anchor.querySelectorAll(':scope > details.fig-more > p');
    const target = p.kind === 'more' ? (more?.length === 1 ? more[0] : null) : anchor;
    if (target) targets.set(id, target);
    else page.passages.delete(id);
  }

  const node = (tag, value, attrs = {}) => {
    const element = doc.createElement(tag);
    if (value != null) element.textContent = value;
    for (const [name, attr] of Object.entries(attrs)) element.setAttribute(name, attr);
    return element;
  };
  const icon = name => {
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    for (const [attr, value] of Object.entries({ viewBox: '0 0 24 24', width: '19', height: '19', 'aria-hidden': 'true' })) svg.setAttribute(attr, value);
    const path = doc.createElementNS(svg.namespaceURI, 'path');
    for (const [attr, value] of Object.entries({ d: buttons[name], fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) path.setAttribute(attr, value);
    svg.append(path);
    return svg;
  };
  const button = (label, run, { tone = '', glyph, name } = {}) => {
    const control = node('button', label, { type: 'button', class: `ne-button ${tone}` });
    if (glyph) control.prepend(icon(glyph));
    if (name) control.setAttribute('aria-label', name);
    control.addEventListener('click', () => { if (!writing) run(control); });
    return control;
  };
  const para = (text, className = '') => node('p', text, { class: className });
  const group = (className, ...children) => {
    const el = node('div', null, { class: className });
    el.append(...children);
    return el;
  };
  const styleURL = new URL('../css/note-editing.css', import.meta.url).href;
  if (![...doc.querySelectorAll('link[rel="stylesheet"]')].some(link => link.href === styleURL)) {
    doc.head.append(node('link', null, { rel: 'stylesheet', href: styleURL }));
  }
  const host = group('p2n-note-editing');
  const toolbar = group('ne-toolbar');
  toolbar.setAttribute('role', 'group');
  toolbar.setAttribute('aria-label', 'Note tools');
  const privateRow = group('ne-private');
  const eligibility = node('p', null, { class: 'ne-message', role: 'status' });
  const announcement = node('p', null, { class: 'ne-announcement', role: 'status' });
  const inline = node('section', null, { class: 'ne-workspace', hidden: '' });
  inline.setAttribute('aria-label', 'Note editing workspace');
  host.append(toolbar, eligibility, privateRow, announcement, inline);
  title.after(host);

  let session = account(initialSession);
  let own = [];
  let reviews = [];
  let privateUnavailable = false;
  let privateLoad;
  let refreshAfterWrite = false;
  let view;
  let modal;
  let origin;
  let closed = false;
  let writing = false;
  let accountButton;
  let guardingTab = false;
  const drafts = new Map();
  const currentDraft = () => session && drafts.get(session.actorKey);
  const dirty = d => !!d && (!!d.summary.trim() || d.base.parts.some(p => p.kind === 'prose' && d.values.get(p.id) !== p.text));
  const tell = message => { announcement.textContent = message; };
  const denied = () => { eligibility.textContent = 'This account can read history but cannot send edits.'; };
  const passageName = (id, previousLabel) => page.passages.get(id)?.label || previousLabel || 'Passage no longer editable';
  const retention = 'Abandoned or rejected text expires after 30 days.';
  const prepend = (target, details) => target.prepend(para(details, 'ne-note'));
  const isExpiry = error => error?.code === 'session-expired';

  function focus(el, preventScroll = true) {
    if (!el?.isConnected) return;
    if (el.tabIndex < 0 && !el.hasAttribute('tabindex')) {
      el.setAttribute('tabindex', '-1');
      el.addEventListener('blur', () => el.removeAttribute('tabindex'), { once: true });
    }
    el.focus({ preventScroll });
  }

  function reveal(id) {
    const target = targets.get(id);
    if (!target?.isConnected) return false;
    for (let parent = target; parent && parent !== main; parent = parent.parentElement) {
      if (parent.localName === 'details') parent.open = true;
    }
    focus(target);
    target.scrollIntoView({ block: 'nearest' });
    return true;
  }

  function remember(trigger) {
    if (!view && !origin) origin = { trigger, x: win.scrollX, y: win.scrollY };
  }

  function closePanel(passageId) {
    if (writing) return;
    view?.abort.abort();
    view = null;
    inline.hidden = true;
    inline.replaceChildren();
    const entry = origin;
    origin = null;
    if (passageId && reveal(passageId)) return;
    if (entry) {
      win.scrollTo({ left: entry.x, top: entry.y, behavior: 'instant' });
      focus(entry.trigger?.isConnected ? entry.trigger : toolbar.querySelector('.ne-edit') ?? accountButton);
    }
  }

  function panel(label, back = () => closePanel(), backLabel = 'Lesson') {
    view?.abort.abort();
    const abort = new AbortController();
    const heading = node('h2', label, { tabindex: '-1' });
    const body = group('ne-panel-body');
    const message = node('p', null, { class: 'ne-message', role: 'status' });
    const foot = group('ne-actions');
    inline.replaceChildren(button(backLabel, () => { if (!writing) back(); }), group('ne-panel', heading, message, body, foot));
    inline.hidden = false;
    const handle = { abort, body, message, foot, active: () => !closed && !abort.signal.aborted };
    view = handle;
    focus(heading);
    heading.scrollIntoView({ block: 'nearest' });
    return handle;
  }

  function showDialog(label, trigger, bodyFor) {
    modal?.finish();
    const dialog = node('dialog', null, { class: 'ne-dialog', 'aria-label': label });
    const title = node('h2', label);
    const abort = new AbortController();
    const handle = { dialog, abort, finish(restore = true) {
      if (modal !== handle) return;
      abort.abort();
      modal = null;
      dialog.close();
      dialog.remove();
      if (restore) focus(trigger?.isConnected ? trigger : accountButton);
    } };
    modal = handle;
    const body = bodyFor(handle);
    dialog.append(title, body);
    dialog.addEventListener('cancel', event => {
      event.preventDefault();
      if (!writing) handle.finish();
    });
    host.append(dialog);
    dialog.showModal();
    return handle;
  }

  function setSession(raw) {
    session = account(raw);
    privateLoad?.abort();
    own = [];
    reviews = [];
    privateUnavailable = false;
    eligibility.textContent = '';
    drawToolbar();
    void updatePrivate();
  }

  function signIn(trigger, intent, after) {
    if (session) { after?.(trigger); return; }
    const pass = page.passages.get(intent?.passageId);
    let google, message, retry;
    const box = showDialog(intent?.needsEdit ? 'Sign in to edit' : 'Sign in', trigger, handle => {
      handle.dialog.classList.add('ne-signin');
      google = group('ne-google');
      message = node('p', null, { class: 'ne-message', role: 'status' });
      retry = button('Try again', () => mount());
      retry.hidden = true;
      return group('ne-panel-body',
        para('Anyone can read the notes and history. Sign in to contribute.'),
        para('History shows your public alias, not your Google name or email.', 'ne-muted'),
        google, message, group('ne-actions', retry, button('Cancel', () => handle.finish())));
    });
    let attempt = 0;
    function mount() {
      const run = ++attempt;
      const active = () => !box.abort.signal.aborted && run === attempt;
      const failed = () => {
        if (!active()) return;
        message.textContent = 'Google sign-in is unavailable. Try again or keep reading.';
        retry.hidden = false;
      };
      retry.hidden = true;
      message.textContent = '';
      google.replaceChildren();
      const mountPoint = group('ne-google-mount');
      google.append(mountPoint);
      const signedIn = raw => {
        if (!active()) return;
        if (!account(raw)) { failed(); return; }
        box.finish(false);
        setSession(raw);
        tell('');
        if (intent?.needsEdit && !session.canEdit) {
          denied();
          focus(accountButton);
        } else if (after) after(accountButton);
        else if (!pass || !reveal(pass.id)) focus(accountButton);
      };
      const returnTo = { pageId: page.id, ...(pass ? { passageId: pass.id, anchor: pass.anchor } : {}) };
      Promise.resolve().then(() => service.mountGoogle(mountPoint, { returnTo, signal: box.abort.signal, signedIn, failed })).catch(failed);
    }
    mount();
  }

  function requireEditor(trigger, passageId, after) {
    if (!session) { signIn(trigger, { needsEdit: true, passageId }, after); return; }
    if (session.canEdit) after(trigger);
    else denied();
  }

  function expire(error, message = 'Sign in again to continue. Your unsent draft stays in this tab.') {
    if (!isExpiry(error)) return false;
    if (!view?.public) closePanel();
    setSession(null);
    tell(message);
    focus(accountButton);
    return true;
  }

  function openAccount(trigger) {
    if (writing) return;
    if (!session) return signIn(trigger);
    const stand = session;
    showDialog(stand.alias, trigger, box => {
      const d = currentDraft();
      const message = node('p', null, { role: 'status', class: 'ne-message' });
      const signout = button('Sign out', async () => {
        if (!beginWrite()) return;
        message.textContent = 'Signing out…';
        try {
          await service.signOut({ signal: box.abort.signal });
        } catch (error) {
          if (!isExpiry(error)) {
            message.textContent = 'Could not sign out. Try again.';
            endWrite();
            return;
          }
        }
        drafts.delete(stand.actorKey);
        box.finish(false);
        setSession(null);
        endWrite();
        closePanel();
        focus(accountButton);
        tell('Signed out.');
      }, { tone: dirty(d) ? '' : 'ne-primary' });
      const close = button('Close', () => box.finish());
      return group('ne-panel-body', para('This is your public name in History.'),
        ...(dirty(d) ? [para('Signing out discards unsent text from this tab.', 'ne-note')] : []),
        message, group('ne-actions', close, signout));
    });
  }

  function drawToolbar() {
    const canStart = page.passages.size && (!session || session.canEdit);
    accountButton = button(session?.alias ?? 'Sign in', openAccount, { glyph: 'person', tone: 'ne-account', name: session ? `${session.alias} account` : undefined });
    toolbar.replaceChildren(
      ...(canStart ? [button('Edit', startEdit, { tone: 'ne-edit', glyph: 'edit' })] : []),
      button('History', control => openHistory(control), { glyph: 'history' }), accountButton);
    drawPrivate();
  }

  function drawPrivate() {
    privateRow.replaceChildren();
    if (!session) return;
    const d = currentDraft();
    if (dirty(d) && session.canEdit) privateRow.append(group('ne-status-row', para('Unsent edit'), button('Resume', control => { remember(control); resume(d); })));
    for (const item of own) {
      const label = passageName(item.passageId, item.passageLabel);
      const action = item.released ? 'View history' : 'View edit';
      privateRow.append(group('ne-status-row', group('ne-status-copy', node('strong', label),
        para(item.summary), para(statusLabel[item.status], 'ne-muted')),
      button(action, control => {
        if (item.released) openHistory(control, versionTarget(item.released));
        else { remember(control); showProposal(item, false); }
      }, { name: `${action}: ${label}` })));
    }
    if (reviews.length) privateRow.append(group('ne-status-row', para(`${reviews.length} ${reviews.length === 1 ? 'edit' : 'edits'} to review`),
      button('Review edits', control => { remember(control); showQueue(); }, { glyph: 'bell' })));
    if (privateUnavailable) privateRow.append(group('ne-status-row', para('Private edits are unavailable.'), button('Retry', () => void updatePrivate())));
  }

  function beginWrite() {
    if (writing || closed) return false;
    writing = true;
    if (privateLoad) {
      privateLoad.abort();
      refreshAfterWrite = true;
    }
    for (const control of host.querySelectorAll('button')) control.disabled = true;
    for (const field of inline.querySelectorAll('input,textarea')) field.readOnly = true;
    guardTab();
    return true;
  }

  function endWrite() {
    if (!writing) return;
    writing = false;
    for (const control of host.querySelectorAll('button')) control.disabled = false;
    for (const field of inline.querySelectorAll('input,textarea')) field.readOnly = false;
    guardTab();
    if (refreshAfterWrite) {
      refreshAfterWrite = false;
      void updatePrivate();
    }
  }

  async function updatePrivate() {
    if (!session || closed) return;
    if (writing) { refreshAfterWrite = true; return; }
    const who = session;
    privateLoad?.abort();
    const request = new AbortController();
    privateLoad = request;
    try {
      const result = await service.privateStatus(page.id, { signal: request.signal });
      if (request.signal.aborted || session !== who) return;
      if (!Array.isArray(result?.mine) || !Array.isArray(result?.reviews)) throw new Error('Unexpected status');
      own = result.mine.map(privateRecord).filter(item => item?.isOwn);
      reviews = who.canReview ? result.reviews.map(privateRecord)
        .filter(item => item?.canDecide && item.status === 'waiting') : [];
      privateUnavailable = false;
    } catch (error) {
      if (request.signal.aborted || session !== who) return;
      if (expire(error)) return;
      own = [];
      reviews = [];
      privateUnavailable = true;
    } finally {
      if (privateLoad === request) privateLoad = null;
    }
    drawPrivate();
  }

  function startEdit(trigger) {
    if (writing) return;
    remember(trigger);
    requireEditor(trigger, null, () => {
      remember(trigger);
      const d = currentDraft();
      if (dirty(d)) resume(d);
      else choose();
    });
    if (!session) origin = null;
  }

  function choose() {
    const box = panel('Choose a passage');
    const choices = node('ul', null, { class: 'ne-choices' });
    for (const p of page.passages.values()) {
      const item = node('li');
      item.append(button(p.label, () => void loadDraft(p.id)));
      choices.append(item);
    }
    box.body.append(choices);
  }

  function newDraft(base, values = new Map(base.parts.filter(p => p.kind === 'prose').map(p => [p.id, p.text])), summary = '') {
    return { owner: session.actorKey, base, values, summary, previewed: false, retryKey: win.crypto.randomUUID(), conflict: null, revises: null, restore: null };
  }

  function putDraft(value) {
    drafts.set(value.owner, value);
    guardTab();
    drawPrivate();
    resume(value);
  }

  function protectDraft(trigger, destination) {
    const existing = currentDraft();
    if (!dirty(existing)) { destination(); return; }
    showDialog('Replace this draft?', trigger, box => group('ne-panel-body',
      para('This tab already has an unsent edit.'), group('ne-actions',
        button('Keep draft', () => box.finish(), { tone: 'ne-primary' }),
        button('Start new', () => { box.finish(); destination(); }))));
  }

  async function loadDraft(id, back = choose, superseded) {
    if (!session?.canEdit || !page.passages.has(id)) return;
    const box = panel('Opening passage', back, 'Back');
    const who = session;
    box.message.textContent = 'Loading…';
    try {
      const base = snapshot(await service.passage(id, { signal: box.abort.signal }), id);
      if (!box.active() || session !== who) return;
      if (!base) throw new Error('Unavailable passage');
      if (superseded) superseded.conflict = base;
      putDraft(superseded ?? newDraft(base));
    } catch (error) {
      if (!box.active()) return;
      if (expire(error)) return;
      box.message.textContent = 'This passage cannot be edited right now.';
      box.foot.append(button('Retry', () => void loadDraft(id, back, superseded), { tone: 'ne-primary' }));
    }
  }

  function editPassage(id, trigger = accountButton) {
    if (closed || writing || !page.passages.has(id)) return;
    remember(trigger);
    requireEditor(trigger, id, control => {
      remember(control);
      const d = currentDraft();
      if (d?.base.passageId === id) resume(d);
      else protectDraft(control, () => void loadDraft(id, () => closePanel()));
    });
    if (!session) origin = null;
  }

  function changeDraft(d) {
    d.previewed = false;
    d.retryKey = win.crypto.randomUUID();
    guardTab();
    drawPrivate();
  }

  function inputField(label, id, value, maxlength, onInput, multiline = false) {
    const error = node('p', null, { id: `${id}-error`, class: 'ne-field-error', role: 'alert' });
    const input = node(multiline ? 'textarea' : 'input', null, {
      id, maxlength, 'aria-describedby': error.id, autocomplete: 'off', ...(multiline ? { rows: '4' } : { type: 'text' }),
    });
    input.value = value;
    input.addEventListener('input', () => {
      input.removeAttribute('aria-invalid');
      error.textContent = '';
      onInput(input.value);
    });
    return { input, error, element: group('ne-field', node('label', label, { for: id }), input, error) };
  }

  function validate(fields, problems) {
    let first;
    for (const [id, message] of problems) {
      const field = fields.get(id);
      if (!field) continue;
      field.input.setAttribute('aria-invalid', 'true');
      field.error.textContent = message;
      first ??= field.input;
    }
    focus(first, false);
  }

  function cancelDraft(d, trigger) {
    const discard = () => {
      drafts.delete(d.owner);
      guardTab();
      drawPrivate();
      closePanel(d.base.passageId);
    };
    if (!dirty(d)) { discard(); return; }
    showDialog('Discard this draft?', trigger, box => group('ne-panel-body',
      para('This removes your unsent text from this tab.'), group('ne-actions',
        button('Keep draft', () => box.finish(), { tone: 'ne-primary' }),
        button('Discard', () => { box.finish(false); discard(); }))));
  }

  function resume(d) {
    if (!session?.canEdit || d.owner !== session.actorKey) return;
    if (d.conflict) { showConflict(d); return; }
    const p = page.passages.get(d.base.passageId);
    const box = panel(`Edit ${p.label}`, () => cancelDraft(d, inline.querySelector('button')));
    if (d.feedback) prepend(box.body, `Teacher feedback: ${d.feedback}`);
    if (d.reconciled) box.body.append(group('ne-note', node('strong', 'Latest published text'),
      para(passageText(d.base), 'ne-words'), para('Combine the changes below before you preview.')));
    const fields = new Map();
    const total = d.base.parts.filter(part => part.kind === 'prose').length;
    let next = 0;
    for (const part of d.base.parts) {
      if (part.kind === 'locked') {
        box.body.append(group('ne-locked', node('strong', 'Locked content'), para(part.text, 'ne-words')));
        continue;
      }
      next++;
      const field = inputField(total === 1 ? 'Passage' : `Text part ${next}`, `ne-text-${next}`, d.values.get(part.id), part.limit,
        value => { d.values.set(part.id, value); changeDraft(d); }, true);
      fields.set(part.id, field);
      box.body.append(field.element);
    }
    const summary = inputField('Edit summary', 'ne-summary', d.summary, SUMMARY_LIMIT, value => { d.summary = value; changeDraft(d); });
    fields.set(null, summary);
    box.body.append(summary.element, para(`After publication, anyone can see this edit, its summary and your public alias, ${session.alias}.`, 'ne-muted'),
      para(retention, 'ne-muted'));
    box.foot.append(button('Cancel', trigger => cancelDraft(d, trigger)), button('Preview', () => {
      const result = checkDraft(d.base, d.values, d.summary);
      if (result.problems.size) { validate(fields, result.problems); return; }
      d.previewed = true;
      preview(d);
    }, { tone: 'ne-primary' }));
  }

  function draftText(d, raw = false) {
    const changes = raw ? d.values : new Map(checkDraft(d.base, d.values, d.summary).changes.map(p => [p.id, p.text]));
    return { ...d.base, parts: d.base.parts.map(p => p.kind === 'prose' && changes.has(p.id) ? { ...p, text: changes.get(p.id) } : p) };
  }
  const passageText = value => value.parts.map(p => p.text).join('');

  function difference(box, left, right, from, to, mode = 'separate') {
    const fragments = diffWords(passageText(left), passageText(right));
    const side = (label, filter) => {
      const words = para('', 'ne-words');
      for (const [kind, segment] of fragments) {
        if (kind === 'same') words.append(doc.createTextNode(segment));
        else if (!filter || kind === filter) {
          if (filter == null) words.append(node('span', kind === 'del' ? 'Removed: ' : 'Added: ', { class: 'ne-announcement' }));
          words.append(node(kind, segment));
        }
      }
      return group('ne-diff-part', node('h4', label), words);
    };
    const diff = mode === 'inline'
      ? group('ne-diff ne-diff-inline', side(`${from} and ${to}`, null))
      : group('ne-diff', side(from, 'del'), side(to, 'ins'));
    box.replaceChildren(diff);
  }

  function comparison(left, right, from, to, toggle = false) {
    const content = group('ne-comparison-text');
    const wrapper = group('ne-comparison', content);
    difference(content, left, right, from, to);
    if (toggle) wrapper.prepend(button('Inline changes', control => {
      const inlineMode = control.getAttribute('aria-pressed') !== 'true';
      difference(content, left, right, from, to, inlineMode ? 'inline' : 'separate');
      control.setAttribute('aria-pressed', String(inlineMode));
    }, { tone: 'ne-edit' }));
    if (toggle) wrapper.querySelector('button').setAttribute('aria-pressed', 'false');
    return wrapper;
  }

  function preview(d) {
    const box = panel('Preview edit', () => resume(d), 'Draft');
    box.body.append(node('h3', page.passages.get(d.base.passageId).label), para(d.summary),
      comparison(d.base, draftText(d), 'Published', 'Proposed'),
      para('Only you and the reviewing teacher can see this until publication.', 'ne-muted'), para(retention, 'ne-muted'));
    box.foot.append(button('Keep editing', () => resume(d)));
    box.foot.append(button('Send edit', control => void sendDraft(d, box, control), { tone: 'ne-primary' }));
  }

  async function sendDraft(d, box, control) {
    const input = proposal(session, d);
    if (!input || !box.active() || !beginWrite()) return;
    const before = d.base;
    const after = draftText(d, true);
    box.message.textContent = 'Sending edit…';
    try {
      const result = await service.submit(input, { signal: box.abort.signal });
      if (!box.active()) return;
      if (result?.kind === 'conflict') {
        const latest = snapshot(result.latest, d.base.passageId);
        if (!latest || (latest.base === d.base.base && latest.version === d.base.version)) throw new Error('Invalid conflict');
        d.conflict = latest;
        d.previewed = false;
        showConflict(d);
      } else {
        const item = privateRecord(result?.proposal);
        if (result?.kind !== 'submitted' || !confirmsSubmission(item, page.id, input, before, after)) {
          throw new Error('Unconfirmed submission');
        }
        drafts.delete(d.owner);
        guardTab();
        own = [item, ...own.filter(entry => entry.id !== item.id && entry.id !== d.revises)];
        drawPrivate();
        showProposal(item, false);
        tell('Edit sent for teacher review.');
      }
    } catch (error) {
      if (!box.active()) return;
      endWrite();
      if (expire(error)) return;
      box.message.textContent = error?.code === 'not-eligible'
        ? 'You cannot send edits with this account. Your draft is still here.'
        : 'Could not confirm submission. Your draft is still here.';
      queueMicrotask(() => focus(control));
    } finally { endWrite(); }
  }

  function showConflict(d) {
    const latest = d.conflict;
    const box = panel('A newer edit appeared', () => closePanel(d.base.passageId));
    box.foot.append(button('Cancel', trigger => cancelDraft(d, trigger)));
    box.body.append(para('Your draft is intact. Compare it with the latest published text before sending.', 'ne-note'),
      comparison(latest, draftText(d, true), 'Latest version', 'Your draft'));
    if (!sameFields(d.base, latest)) {
      box.body.append(para('This passage’s locked content changed. Your draft cannot be sent against this version.', 'ne-muted'));
      return;
    }
    box.foot.append(button('Resolve edit', () => {
      for (const part of latest.parts) {
        if (part.kind !== 'prose') continue;
        const previous = d.base.parts.find(old => old.id === part.id);
        if (d.values.get(part.id) === previous.text) d.values.set(part.id, part.text);
      }
      d.base = latest;
      d.conflict = null;
      d.reconciled = true;
      changeDraft(d);
      resume(d);
    }, { tone: 'ne-primary' }));
  }

  function showQueue() {
    const box = panel('Edits to review');
    if (!reviews.length) box.body.append(para('No edits are waiting.'));
    box.foot.append(button('Refresh queue', async () => {
      await updatePrivate();
      if (box.active() && session?.canReview) showQueue();
    }));
    for (const item of reviews) box.body.append(group('ne-queue-entry', para(item.summary),
      button('Review edit', () => showProposal(item, true), { name: `Review edit: ${passageName(item.passageId, item.passageLabel)}` })));
  }

  function showProposal(item, reviewing) {
    if (!session || (reviewing ? !session.canReview || !item.independent : !item.isOwn)) return;
    const box = panel(reviewing && item.status === 'waiting' ? 'Review an edit' : statusLabel[item.status],
      reviewing ? showQueue : () => closePanel(item.passageId), reviewing ? 'Review queue' : 'Lesson');
    box.body.append(node('h3', passageName(item.passageId, item.passageLabel)), para(item.summary));
    if (item.alias) box.body.append(para(item.alias, 'ne-muted'));
    if (item.feedback) prepend(box.body, `Teacher feedback: ${item.feedback}`);
    if (item.before && item.after) box.body.append(comparison(item.before, item.after, 'Published', 'Proposed'));
    const state = {
      waiting: reviewing ? 'Approval sends the edit for publication. Feedback goes only to the author.' : 'Only you and the reviewing teacher can see this edit.',
      returned: 'The lesson has not changed.', approved: 'The lesson stays unchanged until publication.',
      stale: 'The published passage changed. This edit cannot be approved against the older wording.',
      'publication-failed': 'The edit has not appeared in the public lesson.', published: 'Publication is confirmed.',
    };
    box.body.append(para(state[item.status], 'ne-muted'));
    if (reviewing && reviewDecision(session, item, 'approve')) {
      box.foot.append(button('Request changes', () => feedbackForm(item)), button('Approve', control => void decide(item, 'approve', '', box, control), { tone: 'ne-primary' }));
    } else if (item.isOwn && (item.status === 'returned' || item.status === 'stale') && page.passages.has(item.passageId) &&
        item.before && item.after && session.canEdit && sameFields(item.before, item.after)) {
      box.foot.append(button('Revise edit', trigger => protectDraft(trigger, () => {
        const values = new Map(item.after.parts.filter(p => p.kind === 'prose').map(p => [p.id, p.text]));
        const d = newDraft(item.before, values, item.summary);
        d.revises = item.id;
        d.feedback = item.feedback;
        if (item.status === 'stale') void loadDraft(item.passageId, () => showProposal(item, false), d);
        else putDraft(d);
      }), { tone: 'ne-primary' }));
    }
  }

  function feedbackForm(item) {
    const box = panel('Request changes', () => showProposal(item, true), 'Review');
    const feedback = inputField('Private feedback for the author', 'ne-feedback', '', FEEDBACK_LIMIT, () => {}, true);
    box.body.append(para(item.summary), feedback.element);
    box.foot.append(button('Cancel', () => showProposal(item, true)), button('Send feedback', control => {
      if (!feedback.input.value.trim()) {
        validate(new Map([[null, feedback]]), new Map([[null, 'Tell the author what to change.']]));
        return;
      }
      void decide(item, 'return', feedback.input.value, box, control);
    }, { tone: 'ne-primary' }));
  }

  async function decide(item, action, feedback, box, control) {
    const input = reviewDecision(session, item, action, feedback);
    if (!input || !box.active() || !beginWrite()) return;
    box.message.textContent = 'Sending decision…';
    try {
      const result = await service.decide(input, { signal: box.abort.signal });
      if (!box.active()) return;
      const decided = privateRecord(result);
      if (!confirmsDecision(decided, item, input)) throw new Error('Unconfirmed review');
      reviews = reviews.filter(p => p.id !== item.id);
      drawPrivate();
      showProposal(decided, true);
    } catch (error) {
      if (!box.active()) return;
      endWrite();
      if (expire(error, 'Your session expired. Sign in again to review edits.')) return;
      box.message.textContent = 'Could not confirm this decision. Refresh the review queue before trying again.';
      queueMicrotask(() => focus(control));
    } finally { endWrite(); }
  }

  function versionURL(version) {
    const link = new URL(win.location.href);
    link.searchParams.set('note-version', version.id);
    if (version.passageId) link.searchParams.set('note-passage', version.passageId);
    else link.searchParams.delete('note-passage');
    return link.href;
  }

  async function openHistory(trigger, requested) {
    if (writing || closed) return;
    remember(trigger);
    const box = panel('Edit history');
    box.public = true;
    box.message.textContent = 'Loading history…';
    try {
      const versions = publicHistory(await service.history(page.id, { signal: box.abort.signal, requestedTarget: requested }));
      if (!box.active()) return;
      if (!versions) throw new Error('Invalid history');
      box.message.textContent = '';
      if (!versions.entries.length && !versions.nextCursor && !requested) {
        box.body.append(para('There are no published versions yet.'));
        return;
      }
      showHistory(box, versions, requested, trigger);
    } catch {
      if (!box.active()) return;
      box.message.textContent = 'History is temporarily unavailable.';
      box.foot.append(button('Retry', () => void openHistory(trigger, requested), { tone: 'ne-primary' }));
    }
  }

  function showHistory(box, versions, requested, trigger) {
    const rows = new Map(versions.entries.map(v => [versionKey(v), v]));
    let selectedKey = requested && versionKey(requested);
    let cursor = versions.nextCursor;
    const readCursors = new Set();
    let loading = false;
    let visible;
    let first;
    let second;
    const comparableWith = version => version ? visible.filter(v => v !== version && sameVersionScope(v, version)) : [];
    const list = node('ol', null, { class: 'ne-versions' });
    const pickButtons = new Map();
    const pagingStatus = node('p', null, { role: 'status', class: 'ne-message' });
    const older = button('Load older versions', loadOlder);
    const select = node('select', null, { id: 'ne-compare-version' });
    const compareLabel = node('label', null, { for: select.id });
    const compareMessage = node('p', null, { role: 'status', class: 'ne-message' });
    const compareBody = group('ne-comparisons');
    const picker = group('ne-history-controls', compareLabel, select);
    box.body.append(list, group('ne-version-meta', older, pagingStatus), picker, compareMessage, compareBody);

    function renderRows(secondKey) {
      const versions = [...rows.values()].sort((a, b) => Date.parse(b.when) - Date.parse(a.when) ||
        (versionKey(a) < versionKey(b) ? -1 : 1));
      visible = versions.filter(v => !v.withheld);
      first = selectedKey ? visible.find(v => versionKey(v) === selectedKey) : visible[0];
      if (first) selectedKey = versionKey(first);
      const candidates = comparableWith(first);
      second = candidates.find(v => versionKey(v) === secondKey) ?? candidates[0];
      if (selectedKey && !first) box.message.textContent = rows.get(selectedKey)?.withheld ? 'This version was withheld.' : 'This version is unavailable.';
      else if (first) box.message.textContent = '';
      list.replaceChildren();
      pickButtons.clear();
      for (const v of versions) {
        const date = node('time', new Date(v.when).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' }), { datetime: v.when });
        const name = v.withheld ? 'Version withheld' : v.label;
        const link = node('a', null, { href: versionURL(v), class: 'ne-permalink', 'aria-label': `${name}, ${date.textContent}` });
        link.append(date);
        link.addEventListener('click', event => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          win.history.replaceState(win.history.state, '', link.href);
          selectFirst(v);
        });
        const item = node('li');
        if (v.withheld) {
          item.className = 'ne-withheld';
          item.append(para('Version withheld'), link);
        } else {
          const pick = button(v.label, () => selectFirst(v), { name: `${comparableWith(v).length ? 'Compare' : 'View'} ${v.label}` });
          pickButtons.set(versionKey(v), pick);
          item.append(pick, group('ne-version-info', para(v.summary), group('ne-version-meta',
            ...(v.alias ? [node('span', v.alias)] : []), link, ...(v.current ? [node('strong', 'Current', { class: 'ne-badge' })] : []))));
        }
        list.append(item);
      }
      older.hidden = !cursor;
      updatePicker();
    }

    async function loadOlder() {
      if (!cursor || loading || !box.active()) return;
      loading = true;
      older.disabled = true;
      pagingStatus.textContent = 'Loading older versions…';
      try {
        const result = publicHistory(await service.history(page.id, { cursor, signal: box.abort.signal }));
        if (!box.active()) return;
        if (!result || result.nextCursor === cursor || readCursors.has(result.nextCursor)) throw new Error('Invalid history cursor');
        readCursors.add(cursor);
        cursor = result.nextCursor;
        for (const entry of result.entries) retainHistoryEntry(rows, entry);
        renderRows(second && versionKey(second));
        pagingStatus.textContent = result.entries.length ? 'Older versions loaded.' : 'No older versions were returned.';
        if (older.hidden) focus(pagingStatus, false);
      } catch {
        if (box.active()) pagingStatus.textContent = 'Could not load older versions. Try again.';
      } finally {
        loading = false;
        older.disabled = false;
      }
    }
    function selectFirst(version) {
      if (version === first) return;
      selectedKey = versionKey(version);
      first = version.withheld ? undefined : version;
      const candidates = comparableWith(first);
      if (!candidates.includes(second)) second = candidates[0];
      box.message.textContent = first ? '' : 'This version was withheld.';
      updatePicker();
    }
    function updatePicker() {
      for (const [id, control] of pickButtons) control.setAttribute('aria-pressed', String(!!first && id === versionKey(first)));
      const candidates = comparableWith(first);
      picker.hidden = candidates.length === 0;
      compareLabel.textContent = first ? `Compare ${first.label} with` : '';
      select.replaceChildren(...candidates.map(v => node('option', v.label, { value: versionKey(v) })));
      if (second) select.value = versionKey(second);
      void showComparison();
    }
    select.addEventListener('change', () => {
      const version = comparableWith(first).find(v => versionKey(v) === select.value);
      if (!version) return;
      second = version;
      void showComparison();
    });
    let request;
    box.abort.signal.addEventListener('abort', () => request?.abort(), { once: true });
    async function showComparison() {
      request?.abort();
      compareBody.replaceChildren();
      if (!first) { compareMessage.textContent = ''; return; }
      if (!second) {
        compareMessage.textContent = first.passageId ? 'No other released version of this passage is listed.' : 'No other released page version is listed.';
        return;
      }
      const running = new AbortController();
      request = running;
      const [earlier, later] = [first, second].sort((a, b) => Date.parse(a.when) - Date.parse(b.when));
      compareMessage.textContent = 'Loading comparison…';
      try {
        const result = await service.compare(page.id, earlier.id, later.id, { signal: running.signal, passageId: earlier.passageId });
        if (!box.active() || running.signal.aborted) return;
        const pair = publicComparison(result, earlier, later);
        if (!pair) throw new Error('Unavailable versions');
        compareMessage.textContent = pair.omitted ? 'Some passages are not available in both versions.'
          : pair.changes.length ? '' : 'These versions have no passage differences.';
        for (const change of pair.changes) {
          const part = group('ne-history-part', node('h3', passageName(change.passageId, change.passageLabel)),
            comparison(change.before, change.after, earlier.label, later.label, true));
          if (change.canRestore && !earlier.passageId && page.passages.has(change.passageId) && !earlier.current && (!session || session.canEdit)) {
            part.append(group('ne-version-meta', button(`Restore ${earlier.label}`, control => {
              requireEditor(control, change.passageId, accountControl => protectDraft(accountControl,
                () => void restoreVersion(earlier, change.passageId, trigger)));
            }), node('span', 'Starts a new reviewed edit.')));
          }
          if (typeof service.report === 'function') part.append(button('Report version', control => {
            const open = () => reportVersion(later, change.passageId,
              () => void openHistory(trigger, versionTarget(later.id, later.passageId)));
            if (session) open();
            else signIn(control, { passageId: change.passageId }, open);
          }));
          compareBody.append(part);
        }
      } catch {
        if (!box.active() || running.signal.aborted) return;
        compareMessage.textContent = 'This comparison is unavailable.';
        compareBody.append(button('Retry comparison', () => void showComparison()));
      }
    }
    renderRows();
  }

  async function restoreVersion(version, passage, trigger) {
    if (!session?.canEdit || version.withheld || version.current) return;
    const box = panel('Opening restored draft', () => void openHistory(trigger, versionTarget(version.id)), 'History');
    box.message.textContent = 'Loading passage…';
    try {
      const restored = await service.restorePreview(page.id, passage, version.id, { signal: box.abort.signal });
      if (!box.active()) return;
      const latest = snapshot(restored?.current, passage);
      const original = snapshot(restored?.original, passage);
      if (restored?.version !== version.id || restored?.state !== 'released' || !latest || !original || !sameFields(latest, original)) throw new Error('Unavailable restore');
      const values = new Map(original.parts.filter(p => p.kind === 'prose').map(p => [p.id, p.text]));
      if (!latest.parts.some(p => p.kind === 'prose' && p.text !== values.get(p.id))) {
        box.message.textContent = 'This version has the same wording as the current passage.';
        return;
      }
      const d = newDraft(latest, values, `Restore ${version.label}`);
      d.restore = { version: version.id, values: new Map(values) };
      putDraft(d);
    } catch (error) {
      if (!box.active()) return;
      if (expire(error)) return;
      box.message.textContent = 'This version cannot be restored right now.';
      box.foot.append(button('Retry', () => void restoreVersion(version, passage, trigger), { tone: 'ne-primary' }));
    }
  }

  function reportVersion(version, passageId, back) {
    if (!session || version.withheld) return;
    const box = panel('Report a version', back, 'History');
    const reason = inputField('Private reason', 'ne-report', '', FEEDBACK_LIMIT, () => {}, true);
    const target = versionTarget(version.id, version.passageId);
    box.body.append(node('h3', version.label), para('This report goes to moderators, not public history.'), reason.element);
    box.foot.append(button('Send report', async control => {
      const description = reason.input.value.trim();
      if (!description || description.length > FEEDBACK_LIMIT) {
        validate(new Map([[null, reason]]), new Map([[null, 'Explain what needs checking.']]));
        return;
      }
      if (!beginWrite()) return;
      box.message.textContent = 'Sending report…';
      try {
        const outcome = await service.report({ pageId: page.id, passageId, target, reason: description }, { signal: box.abort.signal });
        if (!box.active()) return;
        if (outcome?.kind !== 'received') throw new Error('Unconfirmed report');
        endWrite();
        back();
        tell('Report received.');
      } catch (error) {
        endWrite();
        if (!box.active() || expire(error)) return;
        box.message.textContent = 'Could not confirm this report. Try again.';
        focus(control);
      } finally { endWrite(); }
    }, { tone: 'ne-primary' }));
  }

  const escapeWorkspace = event => {
    if (event.key !== 'Escape' || modal || !view || writing || event.defaultPrevented) return;
    inline.querySelector('button')?.click();
    event.preventDefault();
  };
  const beforeUnload = event => {
    if (!writing && ![...drafts.values()].some(dirty)) return;
    event.preventDefault();
    event.returnValue = '';
  };
  function guardTab() {
    const needed = writing || [...drafts.values()].some(dirty);
    if (needed === guardingTab) return;
    if (needed) win.addEventListener('beforeunload', beforeUnload);
    else win.removeEventListener('beforeunload', beforeUnload);
    guardingTab = needed;
  }
  host.addEventListener('keydown', escapeWorkspace);
  drawToolbar();
  void updatePrivate();
  const params = new URL(win.location.href).searchParams;
  const requested = versionTarget(params.get('note-version'), params.get('note-passage'));
  if (requested) void openHistory(toolbar.querySelector('.ne-edit')?.nextElementSibling ?? toolbar.firstElementChild, requested);

  return Object.freeze({ editPassage, refreshPrivate: updatePrivate, destroy() {
    if (writing) return false;
    closed = true;
    privateLoad?.abort();
    view?.abort.abort();
    modal?.finish(false);
    drafts.clear();
    win.removeEventListener('beforeunload', beforeUnload);
    host.remove();
  } });
}
