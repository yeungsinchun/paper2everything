"""PAPE-74 and the approved editing screens: wire shapes, not a service emulator."""

from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
from subprocess import check_output
import unittest

from jsonschema import Draft202012Validator, FormatChecker, ValidationError


ROOT = Path(__file__).resolve().parents[3]
SPEC = json.loads((ROOT / 'docs/notes-editing-v1.openapi.json').read_text(encoding='utf-8'))


def body_schema(message):
    if '$ref' in message:
        message = SPEC['components']['responses'][message['$ref'].rsplit('/', 1)[-1]]
    return message['content']['application/json']['schema']


class NotesEditingContract(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.edition = json.loads(check_output(['node', 'paper2notes/scripts/build-books.mjs', '--edition-manifest'], cwd=ROOT))
        cls.page = next(p for p in cls.edition['pages'] if p['route'].endswith('/distance-vs-displacement.html'))
        cls.more = next(p for p in cls.page['passages'] if p['kind'] == 'more')
        cls.definition = next(p for p in cls.page['passages'] if p['kind'] == 'definition')

    def validate(self, schema, value):
        Draft202012Validator({**schema, 'components': SPEC['components']}, format_checker=FormatChecker()).validate(value)

    def response(self, path, method, status=200):
        return body_schema(SPEC['paths'][path][method]['responses'][str(status)])

    def request(self, path):
        return body_schema(SPEC['paths'][path]['post']['requestBody'])

    def release_version(self, number, reason):
        return {'id': f'position-page-version-{number}', 'pageId': self.page['id'],
                'releaseId': f'position-release-{number}', 'publishedAt': f'2026-11-{number:02d}T08:00:00Z',
                'authorAlias': 'Project', 'reason': reason, 'state': 'published', 'current': number == 3,
                'containsWithheldChanges': False}

    def passage_revision(self, version, field, previous_id, summary, wording=None):
        snapshot = deepcopy(field)
        if wording:
            next(part for part in snapshot['parts'] if part['kind'] == 'text')['text'] = wording
        return {'id': f'{field["id"]}-v{version}', 'pageId': self.page['id'], 'passageId': field['id'],
                'parentId': previous_id, 'releaseId': f'position-release-{version}',
                'publishedAt': f'2026-11-{version:02d}T08:00:00Z', 'authorAlias': 'Project',
                'reason': summary, 'restoredFrom': None, 'state': 'published', 'snapshot': snapshot}

    def test_anonymous_page_version_lookup_and_comparison_across_edits(self):
        self.validate(self.response('/edition', 'get'), self.edition)
        first = self.release_version(1, 'Starting edition')
        last = self.release_version(3, 'Clarify the displacement definition')
        history_path = '/pages/{pageId}/history'
        history = self.response(history_path, 'get')
        self.validate(history, {'items': [last], 'nextCursor': 'after-position-version-3'})
        self.validate(history, {'items': [first], 'nextCursor': None})
        lookup_path = '/pages/{pageId}/versions/{pageVersionId}'
        self.validate(self.response(lookup_path, 'get'), first)
        figure_before = self.passage_revision(1, self.more, None, 'Starting edition')
        figure_after = self.passage_revision(2, self.more, figure_before['id'], 'Clarify the figure', 'The mouse begins at A')
        definition_before = self.passage_revision(1, self.definition, None, 'Starting edition')
        definition_after = self.passage_revision(3, self.definition, definition_before['id'], last['reason'],
                                                  'A vector has magnitude and direction.')
        self.validate(self.response('/passages/{passageId}/revisions/{revisionId}', 'get'), figure_after)
        path = '/pages/{pageId}/comparison'
        result = {'pageId': self.page['id'], 'first': first, 'second': last, 'omittedPassageIds': [], 'changes': [
            {'passageId': self.more['id'], 'before': figure_before, 'after': figure_after, 'canRestore': True},
            {'passageId': self.definition['id'], 'before': definition_before, 'after': definition_after, 'canRestore': True},
        ]}
        self.validate(self.response(path, 'get'), result)
        self.assertNotIn('security', SPEC['paths'][path]['get'])
        marker = {'id': last['id'], 'pageId': self.page['id'], 'state': 'suppressed',
                  'suppressedAt': '2026-11-04T08:00:00Z', 'reason': 'Withheld after moderation'}
        self.validate(self.response(lookup_path, 'get', 410), marker)
        self.validate(self.response(path, 'get', 410), marker)
        self.validate(history, {'items': [marker], 'nextCursor': None})
        withheld = {**last, 'containsWithheldChanges': True, 'reason': 'Some changes withheld.', 'authorAlias': None}
        partial = {**result, 'second': withheld, 'changes': [result['changes'][0]], 'omittedPassageIds': [self.definition['id']]}
        for schema, wrap in ((history, lambda v: {'items': [v], 'nextCursor': None}),
                             (self.response(lookup_path, 'get'), lambda v: v),
                             (self.response(path, 'get'), lambda v: {**partial, 'second': v})):
            self.validate(schema, wrap(withheld))
            for leak in ({'reason': last['reason']}, {'authorAlias': definition_after['authorAlias']}):
                with self.assertRaises(ValidationError):
                    self.validate(schema, wrap({**withheld, **leak}))
        passage_marker = {'id': definition_after['id'], 'passageId': self.definition['id'],
                          'state': 'suppressed', 'suppressedAt': marker['suppressedAt'], 'reason': marker['reason']}
        self.validate(self.response('/passages/{passageId}/revisions/{revisionId}', 'get', 410), passage_marker)
        with self.assertRaises(ValidationError):
            self.validate(self.response(path, 'get', 410), {**marker, 'changes': result['changes']})

    def test_same_actor_session_and_private_teacher_review(self):
        session = {'status': 'authenticated', 'actorKey': 'browser-actor-willow', 'publicAlias': 'Willow',
                   'roles': ['teacher'], 'contributorEligible': True, 'csrfToken': 'browser-csrf-before',
                   'expiresAt': '2026-11-03T08:00:00Z'}
        self.validate(self.response('/session', 'get'), session)
        self.validate(self.response('/session/google', 'post'), {**session, 'csrfToken': 'browser-csrf-after'})
        with self.assertRaises(ValidationError):
            self.validate(self.response('/session', 'get'), {'status': 'anonymous', 'actorKey': session['actorKey']})
        words = ['The mouse begins at A']
        edit = {'pageId': self.page['id'], 'passageId': self.more['id'], 'baseVersion': self.more['version'],
                'baseHash': self.more['baseHash'], 'words': words, 'reason': 'Clarify the starting point'}
        self.validate(self.request('/proposals'), edit)
        with self.assertRaises(ValidationError):
            self.validate(self.request('/proposals'), {**edit, 'lockedStructure': self.more['baseHash']})
        after = deepcopy(self.more)
        next(part for part in after['parts'] if part['kind'] == 'text')['text'] = words[0]
        proposal_digest = sha256(json.dumps(edit, sort_keys=True).encode()).hexdigest()
        item = {**edit, 'id': 'clarify-mouse-start', 'digest': proposal_digest, 'status': 'submitted',
                'createdAt': '2026-11-02T08:00:00Z', 'feedback': None, 'restoredFrom': None,
                'restoredFromPageVersionId': None, 'supersedes': None,
                'authorAlias': 'Teal Finch', 'isOwn': False, 'canDecide': True, 'before': self.more, 'after': after,
                'publishedPageVersionId': None}
        detail = self.response('/proposals/{proposalId}', 'get')
        self.validate(detail, item)
        self.validate(self.response('/proposals', 'get'), {'items': [item], 'nextCursor': None})
        self.validate(detail, {**item, 'restoredFrom': 'position-passage-revision-1',
                               'restoredFromPageVersionId': 'position-page-version-2'})
        for bad in ({**item, 'restoredFrom': 'position-passage-revision-1'},
                    {**item, 'restoredFromPageVersionId': 'position-page-version-2'}, {**item, 'isOwn': True}, {**item, 'before': None}, {**item, 'status': 'approved'},
                    {**item, 'publishedPageVersionId': 'position-page-version-3'}):
            with self.assertRaises(ValidationError):
                self.validate(detail, bad)
        decision = self.request('/proposals/{proposalId}/decisions')
        binding = {'proposalDigest': proposal_digest, 'baseVersion': edit['baseVersion'], 'baseHash': edit['baseHash']}
        self.validate(decision, {**binding, 'decision': 'approve'})
        self.validate(decision, {**binding, 'decision': 'return', 'reason': 'Name the starting point.'})
        with self.assertRaises(ValidationError):
            self.validate(decision, {**binding, 'decision': 'return'})
        with self.assertRaises(ValidationError):
            self.validate(decision, {**binding, 'decision': 'approve', 'proposalDigest': ''})
        self.validate(detail, {**item, 'status': 'published', 'canDecide': False, 'publishedPageVersionId': 'position-page-version-3'})
        with self.assertRaises(ValidationError):
            self.validate(detail, {**item, 'status': 'published', 'canDecide': False})

    def test_expiry_retains_status_but_discards_text(self):
        marker = {'id': 'clarify-mouse-start', 'pageId': self.page['id'], 'passageId': self.more['id'],
                  'expiredAt': '2026-12-02T08:00:00Z', 'status': 'expired', 'isOwn': True}
        for schema, wrap in ((self.response('/proposals/{proposalId}', 'get'), lambda v: v),
                             (self.response('/proposals', 'get'), lambda v: {'items': [v], 'nextCursor': None}),
                             (self.response('/proposals', 'post', 201), lambda v: v)):
            self.validate(schema, wrap(marker))
            for text in ({'words': ['The mouse begins at A']}, {'before': self.more}, {'after': self.more},
                         {'reason': 'Clarify the starting point'}, {'feedback': 'Name the starting point.'}):
                with self.assertRaises(ValidationError):
                    self.validate(schema, wrap({**marker, **text}))

    def test_read_only_restore_and_report_retry_contract(self):
        preview_path = '/passages/{passageId}/restore-preview'
        new_home = next(p for p in self.edition['pages'] if p['route'].endswith('/vector-example.html'))
        current = {**self.more, 'version': self.more['version'] + 1,
                   'previousLocations': [{'route': self.page['route'], 'anchor': self.more['anchor']}]}
        preview = {'pageId': self.page['id'], 'currentPageId': new_home['id'], 'pageVersionId': 'position-page-version-1',
                   'passageId': self.more['id'], 'current': current, 'original': self.more}
        self.assertEqual(set(SPEC['paths'][preview_path]), {'get'})
        schema = self.response(preview_path, 'get')
        self.validate(schema, preview)
        missing_page = {k: v for k, v in preview.items() if k != 'currentPageId'}
        with self.assertRaises(ValidationError):
            self.validate(schema, missing_page)
        with self.assertRaises(ValidationError):
            self.validate(schema, {**preview, 'proposalId': 'new-restore'})
        self.validate(self.response(preview_path, 'get', 409),
                      {'code': 'locked_structure_changed', 'message': 'This version cannot be restored.'})
        restore = self.request('/passages/{passageId}/restore')
        request = {'pageId': preview['pageId'], 'fromPageVersionId': preview['pageVersionId'],
                   'baseVersion': current['version'], 'baseHash': current['baseHash'], 'reason': 'Restore the first wording.'}
        self.validate(restore, request)
        with self.assertRaises(ValidationError):
            self.validate(restore, {**request, 'currentPageId': new_home['id']})
        self.validate(self.response('/reports', 'post', 409),
                      {'code': 'retry_key_reused', 'message': 'The retry key is already associated with another report.'})

    def test_live_release_manifest_and_receipt_share_all_artifact_fields(self):
        route = self.page['route']
        published = (ROOT / 'paper2notes/notes' / route.lstrip('/')).read_bytes()
        digest = sha256(json.dumps([[route, sha256(published).hexdigest()]], separators=(',', ':')).encode()).hexdigest()
        # The static links provide the actual pair of chapter destinations; this wire test does not build PDFs.
        chapter = route.lstrip('/').rsplit('/', 1)[0].replace('/', '-')
        pdf_stems = (f'/chapters/{chapter}.pdf', f'/chapters/{chapter}-with-key.pdf')
        self.assertTrue(all(stem.encode() in published for stem in pdf_stems))
        artifacts = dict(notes=digest, notesOnlyPdfs=sha256(pdf_stems[0].encode()).hexdigest(), withKeyPdfs=sha256(pdf_stems[1].encode()).hexdigest())
        shared = {'releaseId': 'position-release-3', 'operation': 'publish', 'sourceCommit': check_output(
            ['git', 'rev-parse', 'HEAD'], cwd=ROOT, text=True).strip(), 'previousReleaseId': 'position-release-2',
            'editionId': self.edition['editionId'], 'artifactDigests': artifacts}
        manifest = {'schema': 'paper2notes.live-release.v1', **shared}
        schema = {'$ref': '#/components/schemas/LiveReleaseManifest'}
        self.validate(schema, manifest)
        self.validate(self.request('/release/receipts'), {**shared, 'editIds': ['clarify-mouse-start']})
        with self.assertRaises(ValidationError):
            self.validate(schema, {**manifest, 'editIds': ['clarify-mouse-start']})
        with self.assertRaises(ValidationError):
            self.validate(self.request('/release/receipts'), {**shared, 'artifactDigests': {'notes': digest}, 'editIds': []})
        self.assertEqual(SPEC['paths']['/release/receipts']['post']['security'], [{'releaseIdentity': []}])


if __name__ == '__main__':
    unittest.main()
