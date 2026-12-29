async ({ role, more, eligible }) => {
  const { mountNoteEditing } = await import('/js/note-editing.mjs');
  const main = document.querySelector('main');
  const definition = main.querySelector('.p2n-defs[id]');
  const target = definition ?? [...main.querySelectorAll('section.idea[id]')].find(idea => idea.querySelector('p, dd, li, td'));
  const heading = definition?.querySelector('dt') ?? target.querySelector('h2');
  const publishedText = (definition?.querySelector('dd') ?? target.querySelector('p, dd, li, td')).textContent;
  const title = heading.textContent.trim();
  const distance = { id: 'definition', anchor: target.id, label: title };
  const page = { id: location.pathname.split('/')[1], passages: [distance] };
  const fields = [{ id: 'prose', kind: 'prose', text: publishedText, limit: 1200 }];
  if (more) {
    const explanation = main.querySelector('.fig-more p');
    // This test-only anchor stands at the exact point the passage registry will supply.
    explanation.id = 'distance-path-explanation';
    page.passages.push({ id: 'path', anchor: explanation.id, label: 'Path explanation' });
  }
  const person = { actorKey: 'student', alias: 'Teal Finch', canEdit: eligible, canReview: false };
  const teacher = { actorKey: 'reviewer', alias: 'Willow Kite', canEdit: true, canReview: true };
  const locked = [{ id: 'prose', kind: 'prose', text: 'The two legs are each ', limit: 240 },
    { id: 'length', kind: 'locked', text: '500 m' },
    { id: 'last', kind: 'prose', text: ' and meet at a right angle.', limit: 240 }];
  const original = { passageId: distance.id, version: 'tracked', base: 'base-tracked', parts: fields };
  const earlier = { ...original, version: 'first', base: 'base-first', parts: [{ ...fields[0], text: 'Distance is the length of the path travelled.' }] };
  const recent = { ...original, version: 'recent', base: 'base-recent', parts: [{ ...fields[0], text: 'Distance counts the full length of both legs.' }] };
  const revision = (id, label, when, summary, current = false) => ({ id, label, when, summary, current, withheld: false, state: 'released', alias: 'paper2notes' });
  const versions = [revision('tracked', 'Version 2', '2026-12-20T06:00:00Z', 'Give both path lengths.', true),
    revision('first', 'Version 1', '2026-12-15T01:00:00Z', 'First tracked edition.')];
  const candidate = {
    id: 'proposed-clarification', revision: 'proposal-revision', passageId: distance.id, status: 'waiting', isOwn: false,
    summary: 'Explain how the two legs add up.', alias: person.alias,
    before: original, after: { ...original, parts: [{ ...fields[0], text: 'Distance includes both parts of the path, including each turn.' }] },
  };
  let mine = [];
  let inbox = [candidate, { ...candidate, id: 'own-proposal', isOwn: true, summary: 'Do not review your own proposal.' }];
  const current = { anchor: null, submitted: [], decisions: [], next: '', published: original, provider: null };
  const service = {
    mountGoogle(container, callbacks) {
      current.anchor = callbacks.returnTo;
      current.provider = callbacks.signedIn;
      const button = document.createElement('button');
      button.className = 'ne-button';
      button.textContent = 'Test sign-in';
      button.onclick = () => callbacks.signedIn(role === 'teacher' ? teacher : person);
      container.append(button);
    },
    async signOut() {},
    async passage(id) {
      if (id === 'path') return { passageId: id, version: 'tracked', base: 'path-tracked', parts: locked };
      return current.published;
    },
    async submit(input) {
      current.submitted.push(input);
      const next = current.next;
      current.next = '';
      if (next === 'conflict') { current.published = recent; return { kind: 'conflict', latest: recent }; }
      if (next) throw Object.assign(new Error('Private error details'), { code: next });
      const base = await service.passage(input.passageId);
      const replacements = new Map(input.changes.map(part => [part.id, part.text]));
      const proposal = { ...candidate, summary: input.summary, passageId: input.passageId, isOwn: true,
        before: base, after: { ...base, parts: base.parts.map(p => replacements.has(p.id) ? { ...p, text: replacements.get(p.id) } : p) } };
      mine = [proposal];
      return { kind: 'submitted', proposal };
    },
    async privateStatus() { return { mine, reviews: inbox }; },
    async decide(input) {
      current.decisions.push(input);
      const item = inbox.find(entry => entry.id === input.id);
      inbox = inbox.filter(entry => entry !== item);
      return { ...item, status: input.action === 'approve' ? 'approved' : 'returned', feedback: input.feedback };
    },
    async history() {
      if (current.next === 'history-offline') throw new Error('Unavailable');
      if (current.next === 'empty-history') return [];
      return [...versions, { ...versions[0], id: 'unreleased', state: 'approved', summary: 'Private draft should not appear' }];
    },
    async compare(id, first, second) {
      const edition = { first: earlier, tracked: original, recent };
      return { state: 'released', first, second, changes: [{ state: 'released', passageId: distance.id,
        before: edition[first], after: edition[second], canRestore: true }], email: 'private@example.test' };
    },
    async restore(id, passage, version) {
      return { version, state: 'released', current: current.published, original: earlier };
    },
    async report() { return { kind: 'received' }; },
  };
  const opts = { page, service, initialSession: role === 'teacher' ? teacher : undefined };
  const ui = mountNoteEditing({ ...opts, enabled: true });
  window.noteFixture = {
    target: id => ui.editPassage(id), current, person,
    returnEdit() { mine = mine.map(p => ({ ...p, status: 'returned', feedback: 'Name the two legs separately.' })); return ui.refreshPrivate(); },
    approveEdit() { mine = mine.map(p => ({ ...p, status: 'approved' })); return ui.refreshPrivate(); },
    releasedEdit() {
      versions[0].current = false;
      versions.unshift(revision('recent', 'Version 3', '2026-12-21T06:00:00Z', 'Explain the full path.', true));
      mine = mine.map(p => ({ ...p, status: 'published', released: 'recent' }));
      return ui.refreshPrivate();
    },
  };
  return { title, publishedText, anchor: distance.anchor };
}
