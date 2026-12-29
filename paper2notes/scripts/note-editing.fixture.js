async ({ role, more, eligible, exact }) => {
  const { mountNoteEditing } = await import('/js/note-editing.mjs');
  const main = document.querySelector('main');
  const definition = main.querySelector('.p2n-defs[id]');
  const target = definition ?? [...main.querySelectorAll('section.idea[id]')].find(idea => idea.querySelector('p, dd, li, td'));
  const heading = definition?.querySelector('dt') ?? target.querySelector('h2');
  const publishedText = (definition?.querySelector('dd') ?? target.querySelector('p, dd, li, td')).textContent;
  const title = heading.textContent.trim();
  const wireDefinitions = {
    id: 'passage-0020', anchor: 'distance-vs-displacement--def-1', kind: 'definition', version: 1,
    baseHash: '5ac5f77464197af27220d1c6d2b0bd00d60ee5902be95e106ad6c53b6e08a5ee',
    parts: [{ kind: 'text', text: 'Vector — magnitude and direction both matter.' }],
  };
  const wireMore = {
    id: 'passage-0019', anchor: 'distance-vs-displacement--fig-1', kind: 'more', version: 1,
    baseHash: '2b8c91ee234e0538e5f8fd75829159ee4cee08a237cd0e3e284755dede0729ab',
    parts: [{ kind: 'text', text: 'Givens: the mouse starts at A' }, { kind: 'omitted' }],
  };
  const distance = exact ? { ...wireDefinitions, label: 'Displacement' } : { id: 'definition', anchor: target.id, label: title };
  const path = { ...wireMore, label: 'Path explanation' };
  const page = { id: exact || more ? 'page-0019' : location.pathname.split('/')[1], passages: [distance] };
  if (more || exact) page.passages.push(path);
  const project = wire => ({ passageId: wire.id, version: String(wire.version), base: wire.baseHash,
    parts: wire.parts.map((p, i) => p.kind === 'text'
      ? { id: `part-${i}`, kind: 'prose', text: p.text, limit: 2000 }
      : { id: `part-${i}`, kind: 'locked', text: p.kind === 'omitted' ? 'Fixed surrounding content' : (p.text ?? p.tex) }) });
  const person = { actorKey: 'student', alias: 'Teal Finch', canEdit: eligible, canReview: false };
  const teacher = { actorKey: 'reviewer', alias: 'Willow Kite', canEdit: true, canReview: true };
  const alternate = { actorKey: 'alternate', alias: 'Auburn Lark', canEdit: true, canReview: false };
  const fields = exact ? project(wireDefinitions).parts : [{ id: 'prose', kind: 'prose', text: publishedText, limit: 1200 }];
  const original = exact ? project(wireDefinitions) : { passageId: distance.id, version: 'tracked', base: 'base-tracked', parts: fields };
  let pathBase = project(wireMore);
  const earlier = { ...original, version: 'first', base: 'base-first', parts: [{ ...fields[0], text: exact ? 'Vector — magnitude and direction.' : 'Distance is the length of the path travelled.' }] };
  const recent = { ...original, version: 'recent', base: 'base-recent', parts: [{ ...fields[0], text: exact ? 'A vector has magnitude and direction.' : 'Distance counts the full length of both legs.' }] };
  const revision = (id, label, when, summary, current = false) => ({ id, label, when, summary, current, withheld: false, state: 'released', alias: 'paper2notes' });
  const versions = [revision('tracked', 'Version 2', '2026-12-20T06:00:00Z', 'Give both path lengths.', true),
    revision('first', 'Version 1', '2026-12-15T01:00:00Z', 'First tracked edition.')];
  const candidate = {
    id: 'proposed-clarification', revision: 'proposal-revision', pageId: page.id, passageId: distance.id, status: 'waiting', isOwn: false,
    summary: 'Explain how the two legs add up.', alias: person.alias, canDecide: true,
    before: original, after: { ...original, parts: [{ ...fields[0], text: 'Distance includes both parts of the path, including each turn.' }] },
  };
  const ownTeacher = { ...candidate, id: 'own-proposal', isOwn: true, summary: 'Do not review your own proposal.' };
  const deniedTeacher = { ...candidate, id: 'unassigned-proposal', canDecide: false, summary: 'An unassigned proposal.' };
  const proposals = new Map();
  const saved = new Set();
  let receipt;
  let read;
  const current = { actor: role === 'teacher' ? teacher : null, signInAs: role === 'teacher' ? teacher : person,
    anchor: null, submitted: [], restored: [], compared: [], lookups: [], reports: [], decisions: [], events: [],
    next: '', published: original, provider: null };
  const waitForReceipt = async (operation, signal) => {
    current.events.push(`${operation}:started`);
    if (current.hold === operation) await new Promise(resolve => { receipt = resolve; });
    current.events.push(`${operation}:${signal.aborted ? 'aborted' : 'received'}`);
  };
  const forCaller = (item, actor) => ({ ...item, isOwn: actor.actorKey === item.owner,
    canDecide: actor.canReview && actor.actorKey !== item.owner && item.status === 'waiting' });
  const service = {
    mountGoogle(container, callbacks) {
      current.anchor = callbacks.returnTo;
      current.provider = callbacks.signedIn;
      const button = document.createElement('button');
      button.className = 'ne-button';
      button.textContent = 'Test sign-in';
      button.onclick = () => { current.actor = current.signInAs; callbacks.signedIn(current.actor); };
      container.append(button);
    },
    async signOut({ signal }) {
      await waitForReceipt('sign-out', signal);
      current.actor = null;
    },
    async passage(id) { return id === path.id ? pathBase : current.published; },
    async submit(input, { signal }) {
      current.submitted.push(input);
      await waitForReceipt('submit', signal);
      const next = current.next;
      current.next = '';
      if (next === 'conflict') { current.published = recent; return { kind: 'conflict', latest: recent }; }
      if (next === 'locked-conflict') {
        pathBase = { ...pathBase, version: '2', base: 'locked-update', parts: [...pathBase.parts,
          { id: 'locked-label', kind: 'locked', text: 'Fig 1.1' }] };
        return { kind: 'conflict', latest: pathBase };
      }
      if (next && !['wrong-submit-receipt', 'wrong-restore-source'].includes(next)) {
        throw Object.assign(new Error('Private error details'), { code: next });
      }
      const base = await service.passage(input.passageId);
      const replacements = new Map(input.changes.map(part => [part.id, part.text]));
      const n = proposals.size + 1;
      const proposal = { ...candidate, id: `proposal-${n}`, revision: `proposal-revision-${n}`, summary: input.summary,
        passageId: input.passageId, owner: current.actor.actorKey, revises: input.revises, restores: input.restores, before: base,
        after: { ...base, parts: base.parts.map(p => replacements.has(p.id) ? { ...p, text: replacements.get(p.id) } : p) } };
      if (next === 'wrong-submit-receipt') {
        const different = { ...proposal, after: { ...base, parts: base.parts.map(part =>
          part.kind === 'prose' ? { ...part, text: 'A vector points north.' } : part) } };
        return { kind: 'submitted', proposal: forCaller(different, current.actor) };
      }
      if (next === 'wrong-restore-source') return { kind: 'submitted', proposal: forCaller({ ...proposal, restores: 'another-edition' }, current.actor) };
      proposals.set(proposal.id, proposal);
      if (input.revises) saved.add(input.revises);
      return { kind: 'submitted', proposal: forCaller(proposal, current.actor) };
    },
    async privateStatus(pageId, { signal }) {
      const who = current.actor;
      current.events.push('private:started');
      if (current.hold === 'private') await new Promise(resolve => { read = resolve; });
      current.events.push(`private:${signal.aborted ? 'aborted' : 'received'}`);
      const items = [...proposals.values()].filter(item => !saved.has(item.id)).map(item => forCaller(item, who));
      if (exact && who.actorKey === person.actorKey) items.push({ ...candidate, id: 'earlier-explanation-edit', isOwn: true,
        status: 'stale', alias: null, passageId: 'retired-explanation', passageLabel: 'Earlier explanation',
        summary: 'Clarify the starting point.', before: { ...pathBase, passageId: 'retired-explanation' },
        after: { ...pathBase, passageId: 'retired-explanation' } });
      return { mine: items.filter(item => item.isOwn), reviews: [...items.filter(item => !item.isOwn), ownTeacher, deniedTeacher] };
    },
    async decide(input, { signal }) {
      current.decisions.push(input);
      await waitForReceipt('decision', signal);
      const item = proposals.get(input.id);
      const decided = { ...item, status: input.action === 'approve' ? 'approved' : 'returned', feedback: input.feedback };
      if (current.next === 'wrong-decision-receipt') {
        current.next = '';
        return forCaller({ ...decided, revision: 'different-proposal-digest' }, current.actor);
      }
      proposals.set(item.id, decided);
      return forCaller(decided, current.actor);
    },
    async history(pageId, { requestedTarget, cursor }) {
      current.lookups.push({ requestedTarget, cursor });
      if (current.next === 'history-offline') throw new Error('Unavailable');
      if (current.next === 'empty-history') return { entries: [], nextCursor: null };
      const list = [...versions, { ...versions[0], id: 'unreleased', state: 'approved', summary: 'Private draft should not appear' }];
      if (!exact) return { entries: list, nextCursor: null };
      if (cursor === 'before-launch') {
        return { entries: [{ ...revision('older', 'Earlier edition', '2026-12-05T06:00:00Z', 'Clarify <vector> terminology.'),
          alias: null }, { ...versions[0], current: false, containsWithheldChanges: true, alias: null, summary: 'Some changes withheld.' },
          { ...versions[1], current: true }], nextCursor: null };
      }
      const row = (id, label, passageId, when) => ({ ...revision(id, label, when, 'Clarify the passage.'), passageId });
      list.push(row('definition-1', 'Definition 1', distance.id, '2026-12-10T06:00:00Z'),
        row('definition-2', 'Definition 2', distance.id, '2026-12-11T06:00:00Z'),
        row('path-1', 'Explanation 1', path.id, '2026-12-09T06:00:00Z'),
        { ...revision('withheld', 'Restricted version label', '2026-12-22T06:00:00Z', 'Restricted summary', true),
          alias: 'Restricted alias', withheld: true });
      if (requestedTarget?.kind === 'page-version' && requestedTarget.id === 'archived') list.push(revision('archived', 'Archived edition', '2026-12-08T06:00:00Z', 'Available by its direct link.'));
      if (requestedTarget?.kind === 'passage-revision' && requestedTarget.passageId !== distance.id && requestedTarget.id === 'definition-2') {
        return { entries: [], nextCursor: null };
      }
      return { entries: list, nextCursor: 'before-launch' };
    },
    async compare(id, first, second, { passageId }) {
      current.compared.push({ first, second, passageId });
      const edition = { first: earlier, tracked: original, recent, archived: earlier, older: earlier, 'definition-1': earlier, 'definition-2': original };
      const changes = [{ state: 'released', passageId: distance.id, before: edition[first], after: edition[second], canRestore: true }];
      if (exact && !passageId) {
        const retired = { ...pathBase, passageId: 'retired-explanation' };
        changes.push({ state: 'released', passageId: retired.passageId, passageLabel: 'Earlier explanation',
          before: { ...retired, parts: [{ text: 'The mouse starts at A.' }] }, after: retired, canRestore: true });
      }
      return { state: 'released', first, second, passageId, changes, omitted: exact && !passageId, email: 'private@example.test' };
    },
    async restorePreview(id, passage, version) {
      current.restored.push({ id, passage, version });
      return { version, state: 'released', current: current.published, original: earlier };
    },
    async report(input, { signal }) {
      current.reports.push(input);
      await waitForReceipt('report', signal);
      if (current.next === 'report-unavailable') {
        current.next = '';
        throw new Error('Report unavailable');
      }
      return { kind: 'received' };
    },
  };
  const opts = { page, service, initialSession: current.actor };
  const ui = mountNoteEditing({ ...opts, enabled: true });
  window.noteFixture = {
    target: id => ui.editPassage(id), current, person, teacher, alternate,
    refresh: () => ui.refreshPrivate(), destroy: () => ui.destroy(),
    releaseRead() { read(); },
    releaseWrite() { current.hold = ''; receipt(); },
    staleEdit() {
      proposals.set('stale-definition-edit', { ...candidate, id: 'stale-definition-edit', owner: person.actorKey, status: 'stale',
        summary: 'Explain vector direction.', before: earlier, after: { ...earlier, parts: [{ ...earlier.parts[0],
          text: 'A vector has a size and points in a direction.' }] } });
      current.published = recent;
      return ui.refreshPrivate();
    },
    releasedEdit() {
      const item = [...proposals.values()].find(item => item.status === 'approved');
      if (!item) throw new Error('No approved edit to release');
      versions[0].current = false;
      versions.unshift(revision('recent', 'Version 3', '2026-12-21T06:00:00Z', 'Explain the full path.', true));
      proposals.set(item.id, { ...item, status: 'published', released: 'recent' });
      return ui.refreshPrivate();
    },
  };
  return { title, publishedText, anchor: distance.anchor };
}
