"""Exercise the approved editing screens in real notes with a test-only service adapter."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
import re
from pathlib import Path
from threading import Thread
import unittest
from urllib.parse import urljoin, urlsplit

from playwright.sync_api import expect, sync_playwright

NOTES = Path(__file__).resolve().parents[1] / 'notes'
FIXTURE = Path(__file__).with_name('note-editing.fixture.js').read_text()
SIZES = [(1280, 800), (390, 844)]
BOOK2 = '/book2/ch01-position-and-displacement/distance-vs-displacement.html'
PDFS = Path(os.environ.get('NOTES_TEST_PDFS', NOTES / 'chapters'))


class QuietNotes(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        route = urlsplit(path).path
        if route.startswith('/chapters/'):
            return str(PDFS / Path(route).name)
        return super().translate_path(path)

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

    def mount(self, p, more=False, eligible=True, exact=False):
        return p.evaluate(FIXTURE, {'more': more, 'eligible': eligible, 'exact': exact})

    def workspace(self, p):
        return p.get_by_role('region', name='Note editing workspace')

    def pressed_history_contrast(self, control):
        def luminance(rgb):
            channels = [int(channel) / 255 for channel in re.findall(r'\d+', rgb)]
            linear = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in channels]
            return sum(c * weight for c, weight in zip(linear, (0.2126, 0.7152, 0.0722)))

        expect(control).to_have_attribute('aria-pressed', 'true')
        reading = control.evaluate('''control => {
            const { color, backgroundColor } = getComputedStyle(control);
            return { color, backgroundColor, hovered: control.matches(':hover') };
        }''')
        low, high = sorted(map(luminance, (reading['color'], reading['backgroundColor'])))
        return (high + 0.05) / (low + 0.05), reading

    def sign_in(self, p, alias='Teal Finch'):
        p.get_by_role('button', name='Test sign-in', exact=True).click()
        expect(p.get_by_role('button', name=f'{alias} account', exact=True)).to_be_visible()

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
    def test_no_script_reading_navigation_and_pdf_links(self):
        for width, height in SIZES:
            for index, route in enumerate(book_examples()):
                with self.subTest(width=width, route=route):
                    p = self.open(width, height, route, script=False)
                    anchor = p.locator('main [id]').first.get_attribute('id')
                    p.goto(p.url + '#' + anchor)
                    expect(p.locator(':target')).to_have_attribute('id', anchor)
                    expect(p.get_by_role('group', name='Note tools')).to_have_count(0)
                    downloads = p.locator('.chapter-downloads a')
                    self.assertEqual(downloads.count(), 2)
                    names = []
                    for link in downloads.all() if index % 2 == 0 else []:
                        filename = link.get_attribute('download')
                        target = urljoin(p.url, link.get_attribute('href'))
                        self.assertEqual(urlsplit(target).path, '/chapters/' + filename)
                        if PDFS.is_dir():
                            with p.expect_download() as response:
                                link.click()
                            download = response.value
                            self.assertEqual(download.url, target)
                            self.assertEqual(download.suggested_filename, filename)
                            with download.path().open('rb') as stream:
                                self.assertEqual(stream.read(5), b'%PDF-')
                        else:
                            with p.expect_response(target) as response:
                                link.click()
                            self.assertEqual(response.value.status, 404)
                        names.append(filename)
                    if names:
                        self.assertEqual(names[1], names[0].removesuffix('.pdf') + '-with-key.pdf')
                    home = p.get_by_role('link', name='All books', exact=True)
                    with p.expect_navigation(wait_until='domcontentloaded') as arrival:
                        home.click()
                    self.assertEqual(arrival.value.status, 200)
                    self.assertEqual(urlsplit(p.url).path, '/index.html')
                    pdf_check = 'both PDF controls are present'
                    if names:
                        pdf_check = 'downloaded both real PDFs' if PDFS.is_dir() else 'followed both PDF links (not built locally)'
                    print(f'{width}×{height} {route}: native #{anchor} and book navigation; {pdf_check}', flush=True)
                    p.close()

    def switch_actor(self, p, fixture_actor, alias):
        p.locator('.ne-account').click()
        p.get_by_role('button', name='Sign out', exact=True).click()
        p.evaluate(f'noteFixture.current.signInAs = noteFixture.{fixture_actor}')
        p.get_by_role('button', name='Sign in', exact=True).click()
        self.sign_in(p, alias)

    def test_author_conflict_release_and_public_restore(self):
        for width, height in SIZES:
            with self.subTest(width=width):
                p = self.open(width, height, BOOK2)
                data = self.mount(p, more=True)
                toolbar = p.get_by_role('group', name='Note tools')
                work = self.workspace(p)
                p.evaluate('noteFixture.target("passage-0019")')
                self.sign_in(p)
                expect(work.get_by_role('heading', name='Edit Path explanation')).to_be_visible()
                self.assertEqual(p.evaluate('noteFixture.current.anchor'), {
                    'pageId': 'page-0019', 'passageId': 'passage-0019', 'anchor': 'distance-vs-displacement--fig-1',
                })
                expect(work.get_by_role('textbox', name='Passage', exact=True)).to_have_value('Givens: the mouse starts at A')
                expect(work.get_by_text('Fixed surrounding content', exact=True)).to_be_visible()
                expect(work.get_by_text('500 m', exact=False)).to_have_count(0)
                expect(work.get_by_role('textbox')).to_have_count(2)
                work.get_by_role('button', name='Cancel', exact=True).click()
                explanation = p.locator('#distance-vs-displacement--fig-1 > details.fig-more > p')
                expect(explanation).to_be_visible()
                expect(explanation).to_be_focused()
                expect(explanation).to_contain_text('walks 500 m due east to B')

                exercise = p.locator('#distance-vs-displacement--check-1')
                exercise.get_by_role('button').first.click()
                unchanged_quiz = exercise.inner_html()
                toolbar.get_by_role('button', name='Edit', exact=True).tap()
                work.get_by_role('button', name=data['title'], exact=True).click()
                work.get_by_role('button', name='Preview', exact=True).click()
                expect(work.get_by_text('Add a short public summary.')).to_be_visible()
                invalid = 'Distance counts the whole path. <img src=x onerror=alert(1)>'
                passage = work.get_by_role('textbox', name='Passage', exact=True)
                passage.fill(invalid)
                work.get_by_role('textbox', name='Edit summary', exact=True).fill('Explain how the two legs add up.')
                expect(work.get_by_text('After publication', exact=False)).to_contain_text('Teal Finch')
                work.get_by_role('button', name='Preview', exact=True).click()
                expect(work.get_by_text('Remove angle brackets, backslashes and dollar signs.')).to_be_visible()
                expect(passage).to_have_value(invalid)
                expect(passage).to_be_focused()
                proposed = 'Distance counts the whole path travelled.'
                passage.fill(proposed)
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

                first = p.evaluate('noteFixture.current.submitted.at(-1)')
                self.assertNotIn('revises', first)
                self.switch_actor(p, 'teacher', 'Willow Kite')
                p.get_by_role('button', name='Review edits', exact=True).click()
                expect(work.get_by_text('Do not review your own proposal.')).to_have_count(0)
                expect(work.get_by_text('An unassigned proposal.')).to_have_count(0)
                work.get_by_role('button', name='Review edit: Distance').click()
                work.get_by_role('button', name='Request changes', exact=True).click()
                work.get_by_role('button', name='Send feedback', exact=True).click()
                expect(work.get_by_text('Tell the author what to change.')).to_be_visible()
                feedback = work.get_by_role('textbox', name='Private feedback for the author')
                feedback.fill('Name the two legs separately.')
                p.evaluate('''() => {
                  noteFixture.current.hold = 'decision';
                  noteFixture.current.next = 'wrong-decision-receipt';
                }''')
                work.get_by_role('button', name='Send feedback', exact=True).click()
                expect(feedback).to_have_attribute('readonly', '')
                feedback.press('End')
                p.keyboard.type(' Do not lose this.')
                expect(feedback).to_have_value('Name the two legs separately.')
                p.evaluate('noteFixture.releaseWrite()')
                expect(work.get_by_text('Could not confirm this decision.', exact=False)).to_be_visible()
                expect(feedback).to_be_editable()
                expect(feedback).to_have_value('Name the two legs separately.')
                work.get_by_role('button', name='Send feedback', exact=True).click()
                expect(work.get_by_role('heading', name='Changes requested')).to_be_visible()
                decision = p.evaluate('noteFixture.current.decisions[0]')
                self.assertEqual(decision['feedback'], 'Name the two legs separately.')
                self.switch_actor(p, 'person', 'Teal Finch')
                p.get_by_role('button', name='View edit: Distance').click()
                expect(work.get_by_text('Teacher feedback: Name the two legs separately.')).to_be_visible()
                work.get_by_role('button', name='Revise edit', exact=True).click()
                expect(work.get_by_role('textbox', name='Passage', exact=True)).to_have_value('Distance counts the entire path, including both legs.')
                work.get_by_role('textbox', name='Passage', exact=True).fill('Distance includes the east leg and the north leg.')
                work.get_by_role('textbox', name='Edit summary', exact=True).fill('Name both legs in the distance definition.')
                work.get_by_role('button', name='Preview', exact=True).click()
                expect(work.get_by_text('Abandoned or rejected text expires after 30 days.')).to_be_visible()
                work.get_by_role('button', name='Send edit', exact=True).click()
                expect(work.get_by_role('heading', name='Waiting for a teacher')).to_be_visible()
                self.assertEqual(p.evaluate('noteFixture.current.submitted.at(-1).revises'), decision['id'])
                self.switch_actor(p, 'teacher', 'Willow Kite')
                p.get_by_role('button', name='Review edits', exact=True).click()
                work.get_by_role('button', name='Review edit: Distance').click()
                expect(work.get_by_text('Distance includes the east leg and the north leg.')).to_be_visible()
                work.get_by_role('button', name='Approve', exact=True).click()
                expect(work.get_by_role('heading', name='Awaiting publication')).to_be_visible()
                self.assertNotEqual(p.evaluate('noteFixture.current.decisions.at(-1).id'), decision['id'])
                self.switch_actor(p, 'person', 'Teal Finch')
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
                self.assertEqual(p.evaluate('noteFixture.current.submitted.length'), 5)
                self.assertEqual(p.evaluate('noteFixture.current.restored.at(-1).version'), 'first')
                work.get_by_role('button', name='Cancel', exact=True).click()
                p.get_by_role('button', name='Discard', exact=True).click()
                self.assertEqual(p.evaluate('noteFixture.current.submitted.length'), 5)
                toolbar.get_by_role('button', name='History', exact=True).click()
                work.get_by_label('Compare Version 3 with').select_option('first')
                restore.click()
                work.get_by_role('button', name='Preview', exact=True).click()
                p.evaluate('noteFixture.current.next = "wrong-restore-source"')
                work.get_by_role('button', name='Send edit', exact=True).click()
                expect(work.get_by_text('Could not confirm submission.', exact=False)).to_be_visible()
                expect(work.get_by_role('heading', name='Preview edit')).to_be_visible()
                work.get_by_role('button', name='Send edit', exact=True).click()
                expect(work.get_by_role('heading', name='Waiting for a teacher')).to_be_visible()
                inputs = p.evaluate('noteFixture.current.submitted.slice(-2)')
                self.assertEqual([item['restores'] for item in inputs], ['first', 'first'])
                self.assertEqual(inputs[0]['retryKey'], inputs[1]['retryKey'])
                expect(p.locator('#' + data['anchor'])).to_contain_text(data['publishedText'])
                print(f'{width}×{height} Book 2: exact More return, protected formula, unchanged quiz, reserved prose retained, retry and reconciliation, released-only history and reviewed restore', flush=True)
                p.close()

    def test_blocked_account_and_unavailable_history(self):
        for width, height in SIZES:
            with self.subTest(width=width):
                p = self.open(width, height, BOOK2)
                work = self.workspace(p)
                self.mount(p, eligible=False)
                p.get_by_role('button', name='Edit', exact=True).click()
                p.keyboard.press('Escape')
                p.evaluate('noteFixture.current.provider(noteFixture.person)')
                expect(p.get_by_role('button', name='Teal Finch account')).to_have_count(0)
                p.get_by_role('button', name='Edit', exact=True).click()
                self.sign_in(p)
                expect(p.get_by_role('button', name='Edit', exact=True)).to_have_count(0)
                expect(p.get_by_text('This account can read history but cannot send edits.')).to_be_visible()
                p.evaluate('noteFixture.current.next = "history-offline"')
                p.get_by_role('button', name='History', exact=True).tap()
                expect(work.get_by_text('History is temporarily unavailable.')).to_be_visible()
                p.evaluate('noteFixture.current.next = "empty-history"')
                work.get_by_role('button', name='Retry', exact=True).click()
                expect(work.get_by_text('There are no published versions yet.')).to_be_visible()
                print(f'{width}×{height} Book 2: late sign-in ignored; visible eligibility notice; unavailable and empty history are distinct', flush=True)
                p.close()

    def test_expired_account_draft_and_unresolvable_conflict(self):
        for width, height in SIZES:
            with self.subTest(width=width):
                p = self.open(width, height, BOOK2)
                self.mount(p, exact=True)
                work = self.workspace(p)
                p.evaluate('noteFixture.target("passage-0019")')
                self.sign_in(p)
                text = 'Givens: the mouse begins at A'
                work.get_by_role('textbox', name='Passage', exact=True).fill(text)
                work.get_by_role('textbox', name='Edit summary').fill('Clarify the starting position.')
                work.get_by_role('button', name='Preview', exact=True).click()
                p.evaluate('noteFixture.current.next = "session-expired"')
                work.get_by_role('button', name='Send edit', exact=True).click()
                expect(p.get_by_role('button', name='Sign in', exact=True)).to_be_focused()
                p.evaluate('noteFixture.current.signInAs = noteFixture.alternate')
                p.get_by_role('button', name='Sign in', exact=True).click()
                self.sign_in(p, 'Auburn Lark')
                expect(p.get_by_role('button', name='Resume', exact=True)).to_have_count(0)
                self.switch_actor(p, 'person', 'Teal Finch')
                p.get_by_role('button', name='Resume', exact=True).click()
                expect(work.get_by_role('textbox', name='Passage', exact=True)).to_have_value(text)
                work.get_by_role('button', name='Preview', exact=True).click()
                p.evaluate('noteFixture.current.next = "locked-conflict"')
                work.get_by_role('button', name='Send edit', exact=True).click()
                expect(work.get_by_text('This passage’s locked content changed.', exact=False)).to_be_visible()
                expect(work.get_by_role('button', name='Resolve edit')).to_have_count(0)
                work.get_by_role('button', name='Cancel', exact=True).click()
                p.get_by_role('button', name='Keep draft', exact=True).click()
                expect(work.get_by_role('heading', name='A newer edit appeared')).to_be_visible()
                work.get_by_role('button', name='Cancel', exact=True).click()
                p.get_by_role('button', name='Discard', exact=True).click()
                expect(p.get_by_role('button', name='Resume', exact=True)).to_have_count(0)
                expect(p.locator('#distance-vs-displacement--fig-1 > details.fig-more > p')).to_be_focused()
                print(f'{width}×{height} Book 2: alternate sign-out preserves the expired author’s draft; a locked conflict can keep or discard it', flush=True)
                p.close()

    def test_page_and_passage_scopes_and_fresh_version_link(self):
        for width, height in SIZES:
            with self.subTest(width=width):
                p = self.open(width, height, BOOK2)
                self.mount(p, exact=True)
                work = self.workspace(p)
                p.get_by_role('button', name='History', exact=True).click()
                expect(work.get_by_role('heading', name='Earlier explanation')).to_be_visible()
                expect(work.get_by_text('Some passages are not available in both versions.')).to_be_visible()
                expect(work.get_by_role('heading', name='Displacement', exact=True)).to_be_visible()
                expect(work.get_by_role('button', name='Restore Version 1')).to_have_count(1)
                inline = work.locator('.ne-history-part').filter(has=p.get_by_role('heading', name='Displacement', exact=True)).get_by_role('button', name='Inline changes')
                inline.press('Enter')
                for label, control in [('Version 2', work.get_by_role('button', name='Compare Version 2')), ('Inline changes', inline)]:
                    for hovered in (False, True):
                        if hovered:
                            control.hover()
                        else:
                            p.mouse.move(0, 0)
                        contrast, reading = self.pressed_history_contrast(control)
                        print(f'{width}×{height} {label}: {reading}, {contrast:.2f}:1 contrast', flush=True)
                        self.assertEqual(reading['hovered'], hovered)
                        self.assertGreaterEqual(contrast, 4.5, 'Pressed history labels must remain readable')
                inline.press('Enter')
                withheld = work.locator('.ne-withheld')
                expect(withheld).to_have_text(re.compile('^Version withheld'))
                self.assertNotIn('Restricted', withheld.inner_html())
                expect(withheld.get_by_text('Current', exact=True)).to_have_count(0)
                work.get_by_role('button', name='Compare Definition 2').click()
                expect(work.get_by_label('Compare Definition 2 with').locator('option')).to_have_count(1)
                expect(work.get_by_label('Compare Definition 2 with')).to_have_value('passage-0020/definition-1')
                expect(work.get_by_role('heading', name='Displacement', exact=True)).to_be_visible()
                expect(work.get_by_role('button', name='Restore Definition 1')).to_have_count(0)
                self.assertEqual(p.evaluate('noteFixture.current.compared.at(-1)'), {
                    'first': 'definition-1', 'second': 'definition-2', 'passageId': 'passage-0020',
                })
                work.get_by_role('button', name='View Explanation 1').click()
                expect(work.get_by_text('No other released version of this passage is listed.')).to_be_visible()
                self.assertEqual(p.evaluate('noteFixture.current.compared.at(-1).first'), 'definition-1')
                work.get_by_role('button', name='Compare Version 2').click()
                newest = work.locator('.ne-versions li').filter(has=p.get_by_role('button', name='Compare Version 2'))
                expect(newest).to_contain_text('Give both path lengths.')
                expect(newest).to_contain_text('paper2notes')
                work.get_by_role('button', name='Load older versions', exact=True).click()
                expect(work.get_by_text('Older versions loaded.')).to_be_visible()
                expect(newest).to_contain_text('Some changes withheld.')
                expect(newest).not_to_contain_text('Give both path lengths.')
                expect(newest).not_to_contain_text('paper2notes')
                expect(newest.get_by_text('Current', exact=True)).to_be_visible()
                historical = work.locator('.ne-versions li').filter(has=p.get_by_role('button', name='Compare Version 1'))
                expect(historical).to_have_count(1)
                expect(historical.get_by_text('Current', exact=True)).to_have_count(0)
                expect(work.get_by_role('button', name='Restore Version 1')).to_be_visible()
                expect(work.get_by_role('button', name='Compare Version 2')).to_have_attribute('aria-pressed', 'true')
                expect(work.get_by_text('Clarify <vector> terminology.', exact=True)).to_be_visible()
                expect(work.locator('vector')).to_have_count(0)
                work.get_by_label('Compare Version 2 with').select_option('older')
                expect(work.get_by_role('heading', name='Earlier edition', exact=True).first).to_be_visible()
                withheld.get_by_role('link', name='Version withheld,', exact=False).click()
                expect(work.get_by_text('This version was withheld.')).to_be_visible()
                expect(work.get_by_role('combobox')).to_have_count(0)
                copied = work.get_by_role('link', name='Version 1,', exact=False).get_attribute('href')
                parsed = urlsplit(copied)
                fresh = self.open(width, height, parsed.path + '?' + parsed.query)
                self.mount(fresh, exact=True)
                expect(fresh.get_by_role('button', name='Sign in', exact=True)).to_be_visible()
                expect(self.workspace(fresh).get_by_role('button', name='Compare Version 1')).to_have_attribute('aria-pressed', 'true')
                fresh.goto(self.origin + BOOK2 + '?note-version=archived', wait_until='domcontentloaded')
                self.mount(fresh, exact=True)
                expect(self.workspace(fresh).get_by_role('button', name='Compare Archived edition')).to_have_attribute('aria-pressed', 'true')
                passage_link = urlsplit(work.get_by_role('link', name='Definition 2,', exact=False).get_attribute('href'))
                self.assertIn('note-passage=passage-0020', passage_link.query)
                fresh.goto(self.origin + passage_link.path + '?' + passage_link.query, wait_until='domcontentloaded')
                self.mount(fresh, exact=True)
                expect(self.workspace(fresh).get_by_role('button', name='Compare Definition 2')).to_have_attribute('aria-pressed', 'true')
                expect(self.workspace(fresh).get_by_label('Compare Definition 2 with')).to_have_value('passage-0020/definition-1')
                target = {'id': 'definition-2', 'kind': 'passage-revision', 'passageId': 'passage-0020'}
                self.assertEqual(fresh.evaluate('noteFixture.current.lookups[0].requestedTarget'), target)
                work.get_by_role('button', name='Compare Definition 2').click()
                work.get_by_role('button', name='Report version', exact=True).click()
                self.sign_in(p)
                expect(work.get_by_role('heading', name='Definition 2')).to_be_visible()
                work.get_by_role('textbox', name='Private reason').fill('Please check the definition’s wording.')
                work.get_by_role('button', name='Send report', exact=True).click()
                expect(work.get_by_role('button', name='Compare Definition 2')).to_have_attribute('aria-pressed', 'true')
                self.assertEqual(p.evaluate('noteFixture.current.reports.at(-1).target'), target)
                p.get_by_role('button', name='View edit: Earlier explanation').click()
                expect(work.get_by_role('heading', name='Based on an older version')).to_be_visible()
                expect(work.get_by_text('The published passage changed.', exact=False)).to_be_visible()
                expect(work.get_by_role('button', name='Revise edit')).to_have_count(0)
                p.evaluate('noteFixture.staleEdit()')
                p.get_by_role('button', name='View edit: Displacement').click()
                work.get_by_role('button', name='Revise edit', exact=True).click()
                expect(work.get_by_role('heading', name='A newer edit appeared')).to_be_visible()
                expect(work.get_by_text('A vector has magnitude and direction.', exact=True)).to_be_visible()
                expect(work.get_by_role('button', name='Send edit')).to_have_count(0)
                work.get_by_role('button', name='Resolve edit', exact=True).click()
                expect(work.get_by_role('textbox', name='Passage', exact=True)).to_have_value('A vector has a size and points in a direction.')
                work.get_by_role('button', name='Preview', exact=True).click()
                work.get_by_role('button', name='Send edit', exact=True).click()
                expect(work.get_by_role('heading', name='Waiting for a teacher')).to_be_visible()
                submitted = p.evaluate('noteFixture.current.submitted.at(-1)')
                self.assertEqual((submitted['revises'], submitted['baseVersion']), ('stale-definition-edit', 'recent'))
                print(f'{width}×{height} Book 2: scoped version links; paged redaction; stale edit reconciled against the current base', flush=True)
                fresh.close()
                p.close()

    def test_pending_receipt_keeps_workspace_and_defers_private_refresh(self):
        for width, height in SIZES:
            with self.subTest(width=width):
                p = self.open(width, height, BOOK2)
                self.mount(p, exact=True)
                work = self.workspace(p)
                p.evaluate('noteFixture.target("passage-0020")')
                self.sign_in(p)
                work.get_by_role('textbox', name='Passage', exact=True).fill('A vector has magnitude and direction.')
                work.get_by_role('textbox', name='Edit summary').fill('Clarify the vector definition.')
                work.get_by_role('button', name='Preview', exact=True).click()
                p.evaluate('noteFixture.current.next = "wrong-submit-receipt"')
                work.get_by_role('button', name='Send edit').click()
                expect(work.get_by_text('Could not confirm submission.', exact=False)).to_be_visible()
                expect(work.get_by_role('heading', name='Preview edit')).to_be_visible()
                expect(work.get_by_text('A vector has magnitude and direction.', exact=True)).to_be_visible()
                p.evaluate("""() => {
                  noteFixture.current.events.length = 0;
                  noteFixture.current.hold = 'private';
                  void noteFixture.refresh();
                  noteFixture.current.hold = 'submit';
                }""")
                work.get_by_role('button', name='Send edit').click()
                expect(work.get_by_text('Sending edit…')).to_be_visible()
                expect(p.get_by_role('button', name='Resume', exact=True)).to_be_disabled()
                expect(p.get_by_role('button', name='History', exact=True)).to_be_disabled()
                p.evaluate("""() => {
                  document.querySelector('.ne-private button').dispatchEvent(new MouseEvent('click'));
                  noteFixture.target('passage-0019');
                  void noteFixture.refresh();
                  noteFixture.releaseRead();
                }""")
                expect(work.get_by_role('heading', name='Preview edit')).to_be_visible()
                self.assertEqual(p.evaluate('noteFixture.current.events'), ['private:started', 'submit:started', 'private:aborted'])
                p.evaluate('noteFixture.releaseWrite()')
                expect(work.get_by_role('heading', name='Waiting for a teacher')).to_be_visible()
                self.assertEqual(p.evaluate('noteFixture.current.events'), [
                    'private:started', 'submit:started', 'private:aborted', 'submit:received', 'private:started', 'private:received',
                ])
                expect(p.locator('.ne-status-row').get_by_text('Clarify the vector definition.')).to_be_visible()
                self.assertEqual(p.evaluate('new Set(noteFixture.current.submitted.map(s => s.retryKey)).size'), 1)
                p.get_by_role('button', name='History', exact=True).click()
                work.get_by_role('button', name='Report version', exact=True).first.click()
                reason = work.get_by_role('textbox', name='Private reason')
                reason.fill('The diagram label may be ambiguous.')
                p.evaluate('''() => {
                  noteFixture.current.hold = 'report';
                  noteFixture.current.next = 'report-unavailable';
                }''')
                work.get_by_role('button', name='Send report', exact=True).click()
                expect(work.get_by_text('Sending report…')).to_be_visible()
                expect(work.get_by_role('button', name='History', exact=True)).to_be_disabled()
                p.keyboard.press('Escape')
                expect(work.get_by_role('heading', name='Report a version')).to_be_visible()
                expect(reason).to_have_attribute('readonly', '')
                p.evaluate('noteFixture.releaseWrite()')
                expect(work.get_by_text('Could not confirm this report. Try again.')).to_be_visible()
                expect(reason).to_be_editable()
                expect(reason).to_have_value('The diagram label may be ambiguous.')
                work.get_by_role('button', name='Send report', exact=True).click()
                expect(work.get_by_role('heading', name='Edit history')).to_be_visible()
                self.assertEqual(p.evaluate('noteFixture.current.reports.at(-1).target'), {'id': 'tracked', 'kind': 'page-version'})
                self.assertEqual(p.evaluate('noteFixture.current.events.at(-1)'), 'report:received')
                print(f'{width}×{height} Book 2: outstanding submission and report keep their observer; private refresh resumes after the receipt', flush=True)
                p.close()

    def test_phone_keyboard_inset_keeps_inputs_and_actions_reachable(self):
        p = self.open(390, 844, BOOK2)
        self.mount(p, exact=True)
        work = self.workspace(p)
        p.evaluate('noteFixture.target("passage-0019")')
        self.sign_in(p)
        passage = work.get_by_role('textbox', name='Passage', exact=True)
        p.set_viewport_size({'width': 390, 'height': 510})
        p.evaluate('document.fonts.ready.then(() => true)')
        passage.fill('Givens: the mouse begins its trip at A.')
        expect(passage).to_be_focused()
        for field in work.get_by_role('textbox').all():
            bounds = field.bounding_box()
            self.assertGreaterEqual(bounds['x'], 0)
            self.assertLessEqual(bounds['x'] + bounds['width'], 390)
        self.assertEqual(p.evaluate('document.documentElement.scrollWidth'), 390)
        passage.tap()
        expect(passage).to_be_in_viewport()
        p.keyboard.press('Tab')
        summary = work.get_by_role('textbox', name='Edit summary')
        expect(summary).to_be_focused()
        expect(summary).to_be_in_viewport()
        summary.fill('Identify point A as the starting point.')
        p.keyboard.press('Tab')
        cancel = work.get_by_role('button', name='Cancel', exact=True)
        expect(cancel).to_be_focused()
        expect(cancel).to_be_in_viewport()
        p.keyboard.press('Tab')
        preview = work.get_by_role('button', name='Preview', exact=True)
        expect(preview).to_be_focused()
        expect(preview).to_be_in_viewport()
        p.keyboard.press('Enter')
        expect(work.get_by_role('heading', name='Preview edit')).to_be_visible()
        expect(work.get_by_text('Givens: the mouse begins its trip at A.', exact=False)).to_be_visible()
        print('390×510 Book 2: controlled keyboard inset; passage, summary, cancel and preview reachable by tab', flush=True)


if __name__ == '__main__':
    unittest.main()
