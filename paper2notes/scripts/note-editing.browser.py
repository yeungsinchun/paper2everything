"""Exercise the approved editing screens in real notes with a test-only service adapter."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
from threading import Thread
import unittest

from playwright.sync_api import expect, sync_playwright

NOTES = Path(__file__).resolve().parents[1] / 'notes'
FIXTURE = Path(__file__).with_name('note-editing.fixture.js').read_text()
SIZES = [(1280, 800), (390, 844)]
BOOK2 = '/book2/ch01-position-and-displacement/distance-vs-displacement.html'


class QuietNotes(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


def book_examples():
    for number in range(1, 10):
        chapter = next((NOTES / f'book{number}').glob('ch01-*'))
        lesson = next(p for p in sorted(chapter.glob('*.html')) if p.name not in ('summary.html', 'index.html'))
        if number == 2:
            lesson = NOTES / BOOK2[1:]
        for route in (lesson, chapter / 'summary.html'):
            yield '/' + route.relative_to(NOTES).as_posix()


class EditingScreens(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = ThreadingHTTPServer(('127.0.0.1', 0), partial(QuietNotes, directory=str(NOTES)))
        cls.addClassCleanup(cls.server.server_close)
        thread = Thread(target=cls.server.serve_forever, daemon=True)
        thread.start()
        cls.addClassCleanup(thread.join)
        cls.addClassCleanup(cls.server.shutdown)
        cls.origin = f'http://127.0.0.1:{cls.server.server_port}'
        cls.driver = sync_playwright().start()
        cls.addClassCleanup(cls.driver.stop)
        cls.browser = cls.driver.chromium.launch(executable_path=os.getenv('NOTES_TEST_CHROMIUM') or None,
                                                args=['--use-mock-keychain'])
        cls.addClassCleanup(cls.browser.close)

    def open(self, width, height, route, script=True):
        p = self.browser.new_page(viewport={'width': width, 'height': height}, has_touch=True,
                                  is_mobile=width == 390, java_script_enabled=script, reduced_motion='reduce')
        p.route('https://**', lambda request: request.abort())
        p.goto(self.origin + route, wait_until='domcontentloaded')
        self.addCleanup(p.close)
        return p

    def mount(self, p, role='author', more=False, eligible=True):
        return p.evaluate(FIXTURE, {'role': role, 'more': more, 'eligible': eligible})

    def workspace(self, p):
        return p.get_by_role('region', name='Note editing workspace')

    def sign_in(self, p):
        p.get_by_role('button', name='Test sign-in', exact=True).click()
        expect(p.get_by_role('button', name='Teal Finch account', exact=True)).to_be_visible()

    def test_every_book_preserves_static_reading_and_uses_the_same_tools(self):
        for width, height in SIZES:
            for route in book_examples():
                with self.subTest(width=width, route=route):
                    p = self.open(width, height, route)
                    main = p.locator('main')
                    downloads = main.locator('.chapter-downloads a')
                    original = [a.get_attribute('href') for a in downloads.all()]
                    original_ids = main.locator('[id]').evaluate_all('(nodes) => nodes.map(n => n.id)')
                    navigation = p.get_by_role('navigation', name='Site navigation').inner_html()
                    self.assertEqual(p.evaluate('innerWidth'), width)
                    self.assertEqual(len(original), 2)
                    expect(p.get_by_role('heading', level=1)).to_be_visible()
                    expect(p.get_by_role('group', name='Note tools')).to_have_count(0)
                    self.assertFalse(p.evaluate('performance.getEntriesByType("resource").some(r => r.name.includes("note-editing"))'))
                    self.mount(p)
                    toolbar = p.get_by_role('group', name='Note tools')
                    account = toolbar.get_by_role('button', name='Sign in', exact=True)
                    account.press('Enter')
                    expect(p.get_by_role('dialog', name='Sign in', exact=True)).to_be_visible()
                    p.keyboard.press('Escape')
                    expect(account).to_be_focused()
                    history = toolbar.get_by_role('button', name='History', exact=True)
                    history.tap()
                    work = self.workspace(p)
                    expect(work.get_by_role('heading', name='Edit history')).to_be_visible()
                    expect(work.get_by_text('First tracked edition.')).to_be_visible()
                    work.get_by_role('button', name='Lesson', exact=True).tap()
                    expect(history).to_be_focused()
                    self.assertGreaterEqual(history.bounding_box()['height'], 44)
                    self.assertEqual([a.get_attribute('href') for a in downloads.all()], original)
                    self.assertEqual(p.get_by_role('navigation', name='Site navigation').inner_html(), navigation)
                    self.assertEqual(main.locator('[id]').evaluate_all('(nodes) => nodes.map(n => n.id)'), original_ids)
                    print(f'{width}×{height} {route}: keyboard sign-in cancels to trigger; touch history returns; two PDFs and anchors unchanged', flush=True)
                    p.close()
            static = self.open(width, height, BOOK2 + '#distance-vs-displacement--def-1', script=False)
            expect(static.locator('#distance-vs-displacement--def-1')).to_contain_text('Whole path length')
            expect(static.get_by_role('group', name='Note tools')).to_have_count(0)

    def test_author_conflict_release_and_public_restore(self):
        for width, height in SIZES:
            with self.subTest(width=width):
                p = self.open(width, height, BOOK2)
                data = self.mount(p, more=True)
                toolbar = p.get_by_role('group', name='Note tools')
                work = self.workspace(p)
                p.evaluate('noteFixture.target("path")')
                self.sign_in(p)
                expect(work.get_by_role('heading', name='Edit Path explanation')).to_be_visible()
                self.assertEqual(p.evaluate('noteFixture.current.anchor'), {
                    'pageId': 'book2', 'passageId': 'path', 'anchor': 'distance-path-explanation',
                })
                expect(work.get_by_text('500 m', exact=True)).to_be_visible()
                expect(work.get_by_role('textbox')).to_have_count(3)
                work.get_by_role('button', name='Cancel', exact=True).click()
                expect(p.locator('#distance-path-explanation')).to_be_visible()
                expect(p.locator('#distance-path-explanation')).to_be_focused()

                exercise = p.locator('#distance-vs-displacement--check-1')
                exercise.get_by_role('button').first.click()
                unchanged_quiz = exercise.inner_html()
                toolbar.get_by_role('button', name='Edit', exact=True).tap()
                work.get_by_role('button', name=data['title'], exact=True).click()
                work.get_by_role('button', name='Preview', exact=True).click()
                expect(work.get_by_text('Add a short public summary.')).to_be_visible()
                proposed = 'Distance counts the whole path. <img src=x onerror=alert(1)>'
                work.get_by_role('textbox', name='Passage', exact=True).fill(proposed)
                work.get_by_role('textbox', name='Edit summary', exact=True).fill('Explain how the two legs add up.')
                expect(work.get_by_text('After publication', exact=False)).to_contain_text('Teal Finch')
                work.get_by_role('button', name='Preview', exact=True).click()
                expect(work.get_by_role('heading', name='Preview edit')).to_be_visible()
                expect(work.locator('.ne-words').last).to_contain_text(proposed)
                expect(work.locator('img')).to_have_count(0)
                p.evaluate('noteFixture.current.next = "offline"')
                work.get_by_role('button', name='Send edit', exact=True).click()
                expect(work.get_by_text('Could not confirm submission.', exact=False)).to_be_visible()
                p.evaluate('noteFixture.current.next = "session-expired"')
                work.get_by_role('button', name='Send edit', exact=True).click()
                expect(toolbar.get_by_role('button', name='Sign in', exact=True)).to_be_focused()
                expect(work).not_to_be_visible()
                toolbar.get_by_role('button', name='Edit', exact=True).click()
                self.sign_in(p)
                expect(work.get_by_role('textbox', name='Passage', exact=True)).to_have_value(proposed)
                work.get_by_role('button', name='Preview', exact=True).click()
                p.evaluate('noteFixture.current.next = "conflict"')
                work.get_by_role('button', name='Send edit', exact=True).click()
                expect(work.get_by_role('heading', name='A newer edit appeared')).to_be_visible()
                expect(work.get_by_role('button', name='Send edit')).to_have_count(0)
                self.assertEqual(p.evaluate('new Set(noteFixture.current.submitted.map(s => s.retryKey)).size'), 1)
                work.get_by_role('button', name='Resolve edit').click()
                expect(work.get_by_role('textbox', name='Passage', exact=True)).to_have_value(proposed)
                expect(work.get_by_text('Distance counts the full length of both legs.')).to_be_visible()
                work.get_by_role('textbox', name='Passage', exact=True).fill('Distance counts the entire path, including both legs.')
                work.get_by_role('button', name='Preview', exact=True).click()
                work.get_by_role('button', name='Send edit', exact=True).click()
                expect(work.get_by_role('heading', name='Waiting for a teacher')).to_be_visible()
                last = p.evaluate('noteFixture.current.submitted.at(-1)')
                self.assertEqual(last['baseVersion'], 'recent')
                self.assertEqual(last['changes'], [{'id': 'prose', 'text': 'Distance counts the entire path, including both legs.'}])
                self.assertEqual(exercise.inner_html(), unchanged_quiz)
                expect(p.locator('#' + data['anchor'])).to_contain_text(data['publishedText'])

                p.evaluate('noteFixture.returnEdit()')
                p.get_by_role('button', name='View edit: Distance').click()
                expect(work.get_by_text('Teacher feedback: Name the two legs separately.')).to_be_visible()
                work.get_by_role('button', name='Revise edit', exact=True).click()
                expect(work.get_by_role('textbox', name='Passage', exact=True)).to_have_value('Distance counts the entire path, including both legs.')
                work.get_by_role('button', name='Cancel', exact=True).click()
                p.get_by_role('button', name='Discard', exact=True).click()
                p.evaluate('noteFixture.approveEdit()')
                expect(p.get_by_text('Awaiting publication', exact=True)).to_be_visible()
                toolbar.get_by_role('button', name='History', exact=True).tap()
                expect(work.get_by_role('button', name='Compare Version 3')).to_have_count(0)
                p.evaluate('noteFixture.releasedEdit()')
                p.get_by_role('button', name='View history: Distance').click()
                expect(work.get_by_role('button', name='Compare Version 3')).to_be_visible()
                toolbar.get_by_role('button', name='Teal Finch account', exact=True).click()
                p.get_by_role('button', name='Sign out', exact=True).click()
                toolbar.get_by_role('button', name='History', exact=True).tap()
                expect(work.get_by_role('button', name='Compare Version 3')).to_be_visible()
                expect(p.get_by_text('Name the two legs separately.', exact=False)).to_have_count(0)
                expect(work.get_by_text('Private draft should not appear')).to_have_count(0)
                expect(work.get_by_text('private@example.test', exact=False)).to_have_count(0)
                expect(work.get_by_text('Current', exact=True)).to_have_count(1)
                work.get_by_label('Compare Version 3 with').select_option('first')
                restore = work.get_by_role('button', name='Restore Version 1', exact=True)
                expect(restore).to_be_visible()
                cols = work.locator('.ne-diff-part')
                earlier, later = [c.bounding_box() for c in cols.all()]
                if width == 390:
                    self.assertGreater(later['y'], earlier['y'])
                else:
                    self.assertGreater(later['x'], earlier['x'])
                work.get_by_role('button', name='Inline changes', exact=True).click()
                expect(work.locator('.ne-diff-part')).to_have_count(1)
                restore.click()
                self.sign_in(p)
                expect(work.get_by_role('textbox', name='Passage', exact=True)).to_have_value('Distance is the length of the path travelled.')
                self.assertEqual(p.evaluate('noteFixture.current.submitted.length'), 4)
                expect(p.locator('#' + data['anchor'])).to_contain_text(data['publishedText'])
                print(f'{width}×{height} Book 2: exact More return, protected formula, unchanged quiz, escaped preview, retry and reconciliation, released-only history and reviewed restore', flush=True)
                p.close()

    def test_independent_teacher_and_blocked_account(self):
        for width, height in SIZES:
            with self.subTest(width=width):
                p = self.open(width, height, BOOK2)
                self.mount(p, role='teacher')
                work = self.workspace(p)
                teacher_alert = p.get_by_role('button', name='Review edits', exact=True)
                teacher_alert.press('Enter')
                expect(work.get_by_text('Do not review your own proposal.')).to_have_count(0)
                work.get_by_role('button', name='Review edit: Distance').click()
                work.get_by_role('button', name='Request changes', exact=True).click()
                work.get_by_role('button', name='Send feedback', exact=True).click()
                expect(work.get_by_text('Tell the author what to change.')).to_be_visible()
                work.get_by_role('textbox', name='Private feedback for the author').fill('Name the two legs separately.')
                work.get_by_role('button', name='Send feedback', exact=True).click()
                expect(work.get_by_role('heading', name='Changes requested')).to_be_visible()
                decision = p.evaluate('noteFixture.current.decisions[0]')
                self.assertEqual(decision, {'id': 'proposed-clarification', 'revision': 'proposal-revision',
                                            'action': 'return', 'feedback': 'Name the two legs separately.'})
                p.reload(wait_until='domcontentloaded')
                self.mount(p, role='teacher')
                teacher_alert.tap()
                work.get_by_role('button', name='Review edit: Distance').click()
                work.get_by_role('button', name='Approve', exact=True).click()
                expect(work.get_by_role('heading', name='Awaiting publication')).to_be_visible()
                p.get_by_role('group', name='Note tools').get_by_role('button', name='History', exact=True).tap()
                expect(work.get_by_role('button', name='Compare Version 2')).to_be_visible()
                expect(work.get_by_role('button', name='Compare Version 3')).to_have_count(0)
                p.reload(wait_until='domcontentloaded')
                self.mount(p, eligible=False)
                p.get_by_role('button', name='Edit', exact=True).click()
                p.keyboard.press('Escape')
                p.evaluate('noteFixture.current.provider(noteFixture.person)')
                expect(p.get_by_role('button', name='Teal Finch account')).to_have_count(0)
                p.get_by_role('button', name='Edit', exact=True).click()
                self.sign_in(p)
                expect(p.get_by_role('button', name='Edit', exact=True)).to_have_count(0)
                p.evaluate('noteFixture.current.next = "history-offline"')
                p.get_by_role('button', name='History', exact=True).tap()
                expect(work.get_by_text('History is temporarily unavailable.')).to_be_visible()
                p.evaluate('noteFixture.current.next = "empty-history"')
                work.get_by_role('button', name='Retry', exact=True).click()
                expect(work.get_by_text('There are no published versions yet.')).to_be_visible()
                print(f'{width}×{height} Book 2: own proposal hidden from review, private feedback, approval not public, late sign-in ignored, blocked account can read history', flush=True)
                p.close()


if __name__ == '__main__':
    unittest.main()
