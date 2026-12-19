"""PDF hover must not enlarge the visible button or show two edition labels."""
from io import BytesIO
from pathlib import Path
import unittest

from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright


NOTES = Path(__file__).resolve().parents[1] / 'notes'


def footprint(pair):
    # Include the pale teal backing as well as the glyphs, but not the neutral
    # tooltip shadow. A box measurement alone misses paint inside the hit area.
    image = Image.open(BytesIO(pair.screenshot())).convert('RGB')
    red, green, _ = image.split()
    teal = ImageChops.subtract(green, red).point(lambda contrast: 255 if contrast > 8 else 0)
    return teal.getbbox()


class PdfHover(unittest.TestCase):
    def test_edition_controls(self):
        with sync_playwright() as driver:
            browser = driver.chromium.launch(args=['--use-mock-keychain'])
            for width, height in [(1280, 800), (390, 844)]:
                page = browser.new_page(viewport={'width': width, 'height': height})
                page.route('https://**', lambda request: request.abort())
                for route in ['book1/index.html', 'book4/ch01-electrostatics/index.html',
                              'book4/ch01-electrostatics/20-1.html', 'book4/ch01-electrostatics/summary.html']:
                    with self.subTest(width=width, route=route):
                        page.mouse.move(1, 1)
                        page.goto((NOTES / route).as_uri())
                        page.evaluate('document.fonts.ready')
                        pair = page.locator('.chapter-downloads').first
                        tips = page.locator('.pdf-tip:visible')
                        self.assertEqual(tips.count(), 0)
                        bounds = footprint(pair)
                        self.assertIsNotNone(bounds)
                        for index, label in enumerate(['Notes only', 'With answer key']):
                            pair.locator('svg').nth(index).hover()
                            self.assertEqual(tips.all_inner_texts(), [label])
                            self.assertEqual(footprint(pair), bounds, label)
                        page.mouse.move(1, 1)
                        self.assertEqual(tips.count(), 0)
                        self.assertEqual(footprint(pair), bounds)
                        if route == 'book1/index.html':
                            # Tab from the chapter link, then point at another chapter without clicking.
                            page.locator('.p2n-cc-wrap .p2n-cc').first.focus()
                            page.keyboard.press('Tab')
                            self.assertEqual(tips.all_inner_texts(), ['Notes only'])
                            page.locator('.chapter-downloads a').nth(3).hover()
                            self.assertEqual(tips.all_inner_texts(), ['With answer key'])
                            self.assertTrue(pair.locator('a').first.evaluate('a => a.matches(":focus-visible")'))
                page.close()
            browser.close()


if __name__ == '__main__':
    unittest.main()
