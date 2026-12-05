"""Published 2025 Paper 1B Q3–Q12 answers match the source pages.

The ten files are the approved per-question copies of eight marking-scheme
pages. Q3 and Q4 share one page. Q7 and Q8 share another. The published WebP
must keep the source ink, including the printed Q12 denominator, and the
shipped warning must match whether an answer file exists.
"""
from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

from PIL import Image, ImageChops

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parent
NOTES = REPO / "paper2notes" / "notes" / "qb"
CROPS = NOTES / "crops" / "dse-lq"
sys.path.insert(0, str(ROOT / "scripts"))

from preprocess_lq_answers import render_page, stitch_vertical, trim_whitespace  # noqa: E402
import pymupdf as fitz  # noqa: E402

APPROVED = tuple(f"2025-q{number}" for number in range(3, 13))
SHARED_PAGES = (("2025-q3", "2025-q4"), ("2025-q7", "2025-q8"))
# Lossy WebP quality 82 stays within this channel delta of the source render.
MAX_CHANNEL_DELTA = 40


def load_items():
    return json.loads((NOTES / "data" / "dse_lq.json").read_text(encoding="utf-8"))["items"]


def published_answer(item_id: str) -> Path | None:
    for ext in ("webp", "png"):
        path = CROPS / f"{item_id}-ans.{ext}"
        if path.is_file():
            return path
    return None


def source_page(question: str) -> Image.Image:
    page_map = json.loads(
        (ROOT / "tests" / "reconstructed" / "lq" / "2025" / "ans_starts.json").read_text(
            encoding="utf-8"
        )
    )
    pages = page_map["questions"][question]
    if page_map["source_pdf"] != "2025ans.pdf" or len(pages) != 1:
        raise AssertionError(f"unexpected 2025 answer map for Q{question}: {pages}")
    with fitz.open(ROOT / "paper" / "ans" / "2025ans.pdf") as doc:
        if doc.page_count != 10:
            raise AssertionError(f"2025 answer PDF has {doc.page_count} pages, expected 10")
        rendered = render_page(doc[pages[0] - 1], 2.0)
    return trim_whitespace(stitch_vertical([rendered]))


class TestPublished2025Answers(unittest.TestCase):
    def test_approved_files_match_the_source_pages(self):
        for item_id in APPROVED:
            question = item_id.split("-q", 1)[1]
            with self.subTest(item=item_id):
                path = published_answer(item_id)
                self.assertIsNotNone(path, f"{item_id} has no published answer")
                self.assertEqual(path.suffix, ".webp")
                source = source_page(question)
                with Image.open(path) as image:
                    image.load()
                    self.assertEqual(image.format, "WEBP")
                    decoded = image.convert("RGB")
                self.assertEqual(decoded.size, source.size)
                delta = ImageChops.difference(source, decoded)
                peak = max(high for _low, high in delta.getextrema())
                self.assertLessEqual(peak, MAX_CHANNEL_DELTA)

    def test_shared_pages_stay_byte_identical_copies(self):
        for left, right in SHARED_PAGES:
            with self.subTest(pair=(left, right)):
                self.assertEqual(
                    (CROPS / f"{left}-ans.webp").read_bytes(),
                    (CROPS / f"{right}-ans.webp").read_bytes(),
                )

    def test_warning_matches_published_answer_file(self):
        for item in load_items():
            with self.subTest(item=item["id"]):
                missing = "missing_answer" in item["warnings"]
                self.assertEqual(missing, published_answer(item["id"]) is None)
                if item["id"] in APPROVED:
                    self.assertEqual(item["warnings"], [])

    def test_only_the_approved_2025_answers_were_added(self):
        published = {path.name for path in CROPS.glob("2025-*-ans.*")}
        self.assertEqual(
            published,
            {f"2025-q1-ans.webp", f"2025-q2-ans.webp"}
            | {f"{item_id}-ans.webp" for item_id in APPROVED},
        )


if __name__ == "__main__":
    unittest.main()
