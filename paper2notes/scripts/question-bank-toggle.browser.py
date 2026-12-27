"""Question bank rows open and close from anywhere on their header.

Reader request, 2026-12: rows must look expandable before any hover or press, without
"Open" or "Close" text, in both sources of all nine books, on phones and desktops.
Serve notes/ and set NOTES_URL to its address. Scans are blocked, so none need fetching.
"""
from io import BytesIO
import os
import re
import unittest

from PIL import Image
from playwright.sync_api import expect, sync_playwright


NOTES = os.environ.get('NOTES_URL', 'http://127.0.0.1:8000/').rstrip('/')
SCOPES = ['', *(f'?book=book{n}' for n in range(1, 10))]
WORDS = re.compile(r'\b(open|close)\b', re.I)


def direction(chevron):
    """Which way the painted chevron points: its open end spans more than its tip."""
    image = Image.open(BytesIO(chevron.screenshot())).convert('L')
    ink = image.point(lambda value: 255 if value < 160 else 0)
    box = ink.getbbox()
    if not box:
        return 'missing'
    left, top, right, bottom = box
    spans = []
    for row in (top + 1, bottom - 2):
        edge = ink.crop((left, row, right, row + 1)).getbbox()
        spans.append(edge[2] - edge[0])
    return 'down' if spans[0] > spans[1] else 'up'


class QuestionBankToggle(unittest.TestCase):
    def check_rows(self, page, press):
        grid = page.locator('.qb-store:not([hidden]) .qb-grid')
        row = grid.locator('.qb-card').first
        head = row.locator('.qb-card-head')
        toggle = head.locator('button')
        chevron = head.locator('.qb-chevron')
        scans = row.locator('.qb-scans')
        select = head.get_by_role('checkbox')
        expect(row).to_be_visible()
        row.scroll_into_view_if_needed()

        def expect_open(value):
            expect(toggle).to_have_attribute('aria-expanded', str(value).lower())
            expect(scans).to_be_visible(visible=value)
            self.assertNotRegex(head.inner_text(), WORDS)
            expect(toggle).not_to_have_accessible_name(WORDS)

        self.assertNotRegex(grid.inner_text(), WORDS)
        expect(toggle).to_have_count(1)
        expect_open(False)
        self.assertEqual(direction(chevron), 'down')

        def centre(part):
            box = head.locator(part).bounding_box()
            return box['x'] + box['width'] / 2, box['y'] + box['height'] / 2

        def corner():
            box = head.bounding_box()
            return box['x'] + 5, box['y'] + box['height'] - 5

        # Every spot must act, so each press takes the row to the other state.
        spots = [centre('.qb-card-id'), centre('.qb-topic'), centre('.qb-card-chips'), centre('.qb-chevron'), corner(), centre('.qb-chevron')]
        for spot, value in zip(spots, [True, False] * 3):
            press(*spot)
            expect_open(value)
        press(*centre('.qb-topic'))
        self.assertEqual(direction(chevron), 'up')
        press(*centre('.qb-topic'))

        press(*centre('.qb-pick'))
        expect(select).to_be_checked()
        expect_open(False)
        press(*centre('.qb-topic'))
        expect(select).to_be_checked()
        expect_open(True)
        press(*centre('.qb-pick'))
        expect(select).not_to_be_checked()
        expect_open(True)
        press(*centre('.qb-topic'))
        expect_open(False)

        toggle.focus()
        for key, value in [('Enter', True), ('Space', False), ('Enter', True), ('Escape', False)]:
            page.keyboard.press(key)
            expect_open(value)
            expect(toggle).to_be_focused()
        page.keyboard.press('Tab')
        expect(select).to_be_focused()

    def check_bank(self, width, height):
        phone = width < 760
        with sync_playwright() as driver:
            browser = driver.chromium.launch(args=['--use-mock-keychain'])
            page = browser.new_page(viewport={'width': width, 'height': height}, has_touch=phone,
                                    is_mobile=phone, reduced_motion='reduce')
            page.route(re.compile(r'^https://|\.(png|webp)$'), lambda route: route.abort())
            press = page.touchscreen.tap if phone else page.mouse.click
            for scope in SCOPES:
                page.goto(f'{NOTES}/qb/index.html{scope}#dse')
                page.locator('#qb-status[hidden]').wait_for(state='attached')
                for source in ['dse', 'qb']:
                    with self.subTest(width=width, scope=scope or 'all books', source=source):
                        page.evaluate('source => { location.hash = source; }', source)
                        expect(page.locator(f'#{source}')).to_be_visible()
                        self.check_rows(page, press)
            browser.close()

    def test_phone(self):
        self.check_bank(390, 844)

    def test_desktop(self):
        self.check_bank(1280, 800)

    def test_cues_and_paging(self):
        with sync_playwright() as driver:
            browser = driver.chromium.launch(args=['--use-mock-keychain'])
            page = browser.new_page(viewport={'width': 1280, 'height': 800}, reduced_motion='reduce')
            page.route('https://**', lambda route: route.abort())
            page.goto(f'{NOTES}/qb/index.html#qb')
            page.locator('#qb-status[hidden]').wait_for(state='attached')
            # Paging moves keyboard focus to the new page's first control, its first row's toggle.
            page.locator('#qb .browse-pager button').last.press('Enter')
            row = page.locator('#qb-grid .qb-card').first
            toggle = row.locator('.qb-card-head').get_by_role('button')
            expect(toggle).to_be_focused()
            box = row.bounding_box()
            around = {'x': box['x'] - 8, 'y': box['y'] - 8, 'width': box['width'] + 16, 'height': box['height'] + 16}
            focused = page.screenshot(clip=around)
            toggle.blur()
            page.mouse.move(1, 1)
            resting = page.screenshot(clip=around)
            self.assertNotEqual(focused, resting, 'keyboard focus leaves no mark')
            page.mouse.move(box['x'] + box['width'] / 2, box['y'] + box['height'] / 2)
            self.assertNotEqual(page.screenshot(clip=around), resting, 'hovering leaves no mark')
            browser.close()


if __name__ == '__main__':
    unittest.main()
