"""Exercise the two Book 2 chapters formerly served by one past-paper link."""

import json
from pathlib import Path
import re
from shutil import copytree
from tempfile import TemporaryDirectory
import unittest

import pymupdf

from publish import publish


SITE = Path(__file__).resolve().parents[2] / 'notes'
FIRST = 'book2/ch01-position-and-displacement'
SECOND = 'book2/ch02-velocity-and-acceleration'


def read(path):
    with pymupdf.open(path) as doc:
        return ' '.join(' '.join(p.get_text().split()) for p in doc), sum(len(p.get_images()) for p in doc)


class ChapterEditions(unittest.TestCase):
    def test_field_guide(self):
        # The Field guide must keep closed figure explanations but put quick-check
        # solutions only at the end of the keyed edition, even after a lesson edit.
        with TemporaryDirectory() as scratch:
            root = Path(scratch).resolve()
            site, output, cache = root / 'notes', root / 'output', root / 'cache'
            for sub in ('css', 'js', 'vendor', 'book2/css', 'book2/js', FIRST, SECOND):
                copytree(SITE / sub, site / sub)
            manifest = site / 'js/path-manifest.json'
            routes = json.loads(manifest.read_text(encoding='utf-8'))
            keep = {'root', 'book2', FIRST, SECOND}
            manifest.write_text(json.dumps([
                r for r in routes if r['id'] in keep or r.get('parent') in (FIRST, SECOND)
            ]))
            self.assertEqual(publish(site, output, cache)['built'], 2)
            notes = output / (FIRST.replace('/', '-') + '.pdf')
            keyed = output / (notes.stem + '-with-key.pdf')
            plain, images = read(notes)
            full, key_images = read(keyed)
            self.assertEqual((images, key_images), (5, 5))
            lesson, key = full.split('ANSWER KEY / QUICK CHECKS')
            self.assertNotIn('ANSWER KEY', plain)
            for body in (plain, lesson):
                for phrase in ('Path length vs straight-line change.', 'the mouse starts at A', 'b starts where a ends',
                               'The area idea belongs to', 'Tip-to-tail is the same as parallelogram'):
                    self.assertIn(phrase, body)
                # Every printed chapter ends in its summary, like the website.
                self.assertIn('Traps that cost marks', body)
                self.assertNotIn('Distance is the path:', body)
                self.assertEqual(re.findall(r'\bQ(\d+)\b', body), ['1', '2', '3', '4'])
            # The static answer must compare the two measures, not flatten the
            # working into prose or carry browser navigation into the PDF.
            self.assertIn('Quantity Working', key)
            self.assertIn('Distance is the path:', key)
            self.assertIn('Divide the displacement by time:', key)
            self.assertNotIn('Step by step', key)
            self.assertNotIn('Quantity Working', plain)
            self.assertEqual(re.findall(r'\bQ(\d+) ([A-D])\b', key), [('1', 'B'), ('2', 'C'), ('3', 'B'), ('4', 'B')])
            second = output / (SECOND.replace('/', '-') + '.pdf')
            second_keyed = output / (second.stem + '-with-key.pdf')
            for file in (second, second_keyed):
                body = read(file)[0]
                self.assertEqual(body.count('Constant acceleration equations'), 1, file.name)
                # The lesson marks the symbol in this label; the mark must not print a space.
                self.assertIn('UAM equations (a constant)', body, file.name)
            other = second.read_bytes()
            self.assertNotEqual(other, notes.read_bytes())
            self.assertEqual(publish(site, output, cache)['reused'], 2)
            page = next(p for p in (site / FIRST).glob('*.html') if 'the mouse starts at A' in p.read_text(encoding='utf-8'))
            html = page.read_text(encoding='utf-8').replace('the mouse starts at A', 'the mouse begins at A')
            page.write_text(html, encoding='utf-8')
            self.assertEqual(publish(site, output, cache)['built'], 1)
            for file in (notes, keyed):
                self.assertIn('the mouse begins at A', read(file)[0])
            self.assertEqual(second.read_bytes(), other)
