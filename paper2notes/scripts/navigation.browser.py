"""Check the one-handed drawer and keyboard path against a served notes root."""
import json
import os
from pathlib import Path
import unittest
from playwright.sync_api import expect, sync_playwright


NOTES = os.environ.get('NOTES_URL', 'http://127.0.0.1:8000/').rstrip('/')


catalog = Path(__file__).resolve().parents[1] / 'notes/qb/data/qb_full_index.json'
chapter_size = sum(item['bank'] == 'QB_201' for item in json.loads(catalog.read_text())['items'])


class Navigation(unittest.TestCase):
    def test_choose_practice_without_a_book(self):
        """From the mixed bank, the library is one destination, not the current practice page."""
        with sync_playwright() as driver:
            browser = driver.chromium.launch(args=['--use-mock-keychain'])
            page = browser.new_page(viewport={'width': 390, 'height': 844}, has_touch=True, is_mobile=True)
            page.route('https://**', lambda route: route.abort())
            page.goto(f'{NOTES}/qb/index.html#qb')
            filters = page.get_by_role('navigation', name='Site navigation').get_by_role('button', name='Filters')
            filters.tap()
            sheet = page.get_by_role('dialog')
            sheet.get_by_role('button', name='Practice').tap()
            links = sheet.get_by_role('link').evaluate_all('links => links.map(link => link.href)')
            self.assertEqual(links.count(f'{NOTES}/index.html'), 1)
            expect(sheet.locator('[aria-current=page]')).to_have_count(0)
            sheet.get_by_role('link', name='Force and Motion').tap()
            page.wait_for_url(f'{NOTES}/qb/book2.html')
            filters.tap()
            images = sheet.get_by_role('checkbox', name='With images')
            expect(images).not_to_be_checked()
            images.check()
            sheet.get_by_role('button', name='Show results').tap()
            expect(page.get_by_role('button', name='Remove With images')).to_be_visible()
            browser.close()

    def test_bank_to_lesson_and_back(self):
        with sync_playwright() as driver:
            browser = driver.chromium.launch(args=['--use-mock-keychain'])
            for width, height in [(390, 844), (1280, 800)]:
                with self.subTest(width=width):
                    phone = width == 390
                    page = browser.new_page(viewport={'width': width, 'height': height}, has_touch=phone,
                                            is_mobile=phone, reduced_motion='reduce')
                    page.route('https://**', lambda route: route.abort())
                    bank = f'{NOTES}/qb/index.html?book=book2#qb'
                    page.goto(bank)
                    page.locator('#qb-status[hidden]').wait_for(state='attached')
                    cards = page.locator('#qb-grid .qb-card')
                    expect(cards.first).to_be_visible()
                    nav = page.get_by_role('navigation', name='Site navigation')
                    expect(nav).to_be_visible()
                    bar = nav.bounding_box()
                    self.assertEqual(bar['height'], 60)
                    self.assertEqual(bar['y'], height - 60 if phone else 0)
                    self.assertEqual(cards.first.bounding_box()['y'], 12 if phone else 76)
                    self.assertEqual(page.get_by_role('combobox').is_visible(), not phone)

                    browse = nav.get_by_role('button', name='Browse books and chapters')
                    sheet = page.get_by_role('dialog')
                    if phone:
                        # A finger can hit a nearby button even when the visible grip is dead.
                        # Start a precise pointer drag on each grip before trying the tap alternative.
                        def pull(edge, distance):
                            page.mouse.move(width / 2, edge + 7)
                            page.mouse.down()
                            page.mouse.move(width / 2, edge + 7 + distance, steps=5)
                            page.mouse.up()

                        pull(bar['y'], -95)
                        expect(sheet).to_be_visible()
                        pull(sheet.bounding_box()['y'], 95)
                        expect(sheet).to_be_hidden()
                        browse.tap()
                        sheet.get_by_role('button', name='Next book').tap()
                        sheet.get_by_role('button', name='Next chapter').tap()
                        expect(sheet.get_by_role('link', name='Summary')).to_have_attribute(
                            'href', '../book3/ch02-reflection-refraction-and-diffraction/summary.html')
                    else:
                        browse.click()
                        sheet.get_by_role('button', name='Position and displacement').click()
                        expect(sheet.get_by_role('link', name='Summary')).to_have_attribute(
                            'href', '../book2/ch01-position-and-displacement/summary.html')
                    page.keyboard.press('Escape')
                    expect(browse).to_be_focused()
                    cards.first.get_by_role('checkbox').check()
                    filters = nav.get_by_role('button', name='Filters')
                    filters.click()
                    sheet.get_by_role('radio', name='Distance and displacement').check()
                    sheet.get_by_role('button', name='Show results').click()
                    expect(filters).to_be_focused()
                    expect(cards).to_have_count(chapter_size)
                    page.evaluate('window.scrollTo(0, 350)')
                    page.keyboard.press('Control+/')
                    find = page.get_by_role('combobox', name='Search books, chapters and questions')
                    expect(find).to_be_focused()
                    find.fill('orb')
                    find.press('ArrowDown')
                    find.press('Tab')
                    expect(find).to_have_value('Orbital motions under gravity')
                    find.press('Enter')
                    page.wait_for_url(f'{NOTES}/book6/ch03-orbital-motions-under-gravity/index.html')
                    nav.get_by_role('button', name='Back', exact=True).click()
                    page.wait_for_url(bank)
                    page.locator('#qb-status[hidden]').wait_for(state='attached')
                    expect(cards).to_have_count(chapter_size)
                    expect(cards.first.get_by_role('checkbox')).to_be_checked()
                    self.assertEqual(page.evaluate('window.scrollY'), 350)
                    page.close()
            browser.close()


if __name__ == '__main__':
    unittest.main()
