"""Published 2025 Paper 1B Q3–Q12 answers match the source pages.

Discovery checks publication against the website manifest. Running this file
directly or having a local answer directory also requires all ten WebPs.
Q3 and Q4 share one page. Q7 and Q8 share another. The published WebP must
keep the source ink, including the printed Q12 denominator.
"""
from __future__ import annotations

import hashlib
import json
import sys
import unittest
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT.parent / "paper2notes"
NOTES = SITE / "notes" / "qb"
CROPS = NOTES / "crops" / "dse-lq"
CHECK_FILES = __name__ == "__main__" or CROPS.exists()
sys.path.insert(0, str(ROOT / "scripts"))

from preprocess_lq_answers import render_page, stitch_vertical, trim_whitespace  # noqa: E402
import pymupdf as fitz  # noqa: E402

APPROVED = tuple(f"2025-q{number}" for number in range(3, 13))
SHARED_PAGES = (("2025-q3", "2025-q4"), ("2025-q7", "2025-q8"))
# Lossy WebP quality 82 stays within this channel delta of the source render.
MAX_CHANNEL_DELTA = 40


def load_items():
    return json.loads((NOTES / "data" / "dse_lq.json").read_text(encoding="utf-8"))["items"]


def published_answers():
    manifest = json.loads((SITE / "assets/public-crops.manifest.json").read_text(encoding="utf-8"))
    answers = {}
    for asset in manifest["assets"]:
        path = Path(asset["notes_path"])
        if path.parent == Path("qb/crops/dse-lq") and path.name.endswith(("-ans.webp", "-ans.png")):
            answers[path.stem.removesuffix("-ans")] = asset
    return answers


def reviewed_answer_pages():
    return {
        starts.parent.name: json.loads(starts.read_text(encoding="utf-8"))
        for starts in (ROOT / "tests/reconstructed/lq").glob("*/ans_starts.json")
    }


def source_page(page: int) -> Image.Image:
    pdf_path = ROOT / "paper" / "ans" / "2025ans.pdf"
    if not pdf_path.is_file():
        raise unittest.SkipTest(
            "2025ans.pdf not restored locally; run "
            f"python3 {ROOT / 'scripts' / 'fetch_private_originals.py'} paper2db/paper/ans/2025ans.pdf"
        )
    with fitz.open(pdf_path) as doc:
        if doc.page_count != 10:
            raise AssertionError(f"2025 answer PDF has {doc.page_count} pages, expected 10")
        rendered = render_page(doc[page - 1], 2.0)
    return trim_whitespace(stitch_vertical([rendered]))


class TestPublished2025Answers(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.answers = published_answers()
        cls.reviewed = reviewed_answer_pages()

    def test_approved_answers_match_the_reviewed_pages(self):
        page_map = self.reviewed["2025"]
        self.assertEqual(page_map["source_pdf"], "2025ans.pdf")
        for item_id in APPROVED:
            question = item_id.split("-q", 1)[1]
            with self.subTest(item=item_id):
                asset = self.answers[item_id]
                self.assertEqual(asset["notes_path"], f"qb/crops/dse-lq/{item_id}-ans.webp")
                self.assertEqual(asset["category"], "qb-dse-lq-ans-crop")
                self.assertRegex(asset["sha256"], r"^[0-9a-f]{64}$")
                pages = page_map["questions"][question]
                self.assertEqual(len(pages), 1)
                self.assertIn(pages[0], page_map["section_b_pdf_pages"])
                if CHECK_FILES:
                    data = (CROPS / f"{item_id}-ans.webp").read_bytes()
                    self.assertEqual(len(data), asset["size"])
                    self.assertEqual(hashlib.sha256(data).hexdigest(), asset["sha256"])
                    source = source_page(pages[0])
                    with Image.open(BytesIO(data)) as image:
                        self.assertEqual(image.format, "WEBP")
                        decoded = image.convert("RGB")
                    self.assertEqual(decoded.size, source.size)
                    delta = ImageChops.difference(source, decoded)
                    peak = max(high for _low, high in delta.getextrema())
                    self.assertLessEqual(peak, MAX_CHANNEL_DELTA)

    def test_shared_pages_stay_byte_identical_copies(self):
        self.assertEqual(len({self.answers[item_id]["sha256"] for item_id in APPROVED}), 8)
        questions = self.reviewed["2025"]["questions"]
        for left, right in SHARED_PAGES:
            with self.subTest(pair=(left, right)):
                self.assertEqual(questions[left.split("-q")[1]], questions[right.split("-q")[1]])
                self.assertEqual(self.answers[left]["sha256"], self.answers[right]["sha256"])
                if CHECK_FILES:
                    self.assertEqual(
                        (CROPS / f"{left}-ans.webp").read_bytes(),
                        (CROPS / f"{right}-ans.webp").read_bytes(),
                    )

    def test_approved_records_report_a_published_answer(self):
        warnings = {item["id"]: item["warnings"] for item in load_items()}
        for item_id in APPROVED:
            with self.subTest(item=item_id):
                self.assertIn(item_id, warnings)
                self.assertNotIn("missing_answer", warnings[item_id])
                self.assertIn(item_id, self.answers)

    def test_every_record_reports_whether_an_answer_is_published(self):
        for item in load_items():
            with self.subTest(item=item["id"]):
                missing = "missing_answer" in item["warnings"]
                self.assertEqual(missing, item["id"] not in self.answers)

    def test_every_published_answer_belongs_to_a_reviewed_page(self):
        for item_id in self.answers:
            year, number = item_id.rsplit("-q", 1)
            with self.subTest(item=item_id):
                self.assertTrue(
                    self.reviewed[year]["questions"].get(number),
                    f"{item_id} has no reviewed marking-scheme page",
                )


if __name__ == "__main__":
    unittest.main()
