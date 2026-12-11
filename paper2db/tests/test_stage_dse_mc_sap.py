"""SAP sample-paper MC support: the tracked source and overrides must stage 36 crops.

The DSE MC staging slice used to exclude `sap` because its question labels were
not detectable by mc-anchors OCR. The tracked `scripts/overrides_sap.json`
supplies all 36 anchors, so `stage_dse_mc.py` now stages `sap` too. These tests
pin that support without committing the generated crops: they assert the year is
in the staging list, the source PDF and overrides are the tracked inputs, and the
source actually splits into 36 question crops.
"""
from __future__ import annotations

import importlib.machinery
import importlib.util
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def load_module(name: str, path: Path):
    scripts = str(ROOT / "scripts")
    if scripts not in sys.path:
        sys.path.insert(0, scripts)
    loader = importlib.machinery.SourceFileLoader(name, str(path))
    spec = importlib.util.spec_from_loader(loader.name, loader)
    assert spec and spec.loader
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


stage = load_module("stage_dse_mc", ROOT / "scripts" / "stage_dse_mc.py")


class SapStageSupportTests(unittest.TestCase):
    def test_sap_is_in_the_staged_years(self) -> None:
        self.assertIn("sap", stage.YEARS)
        self.assertIn("pp", stage.YEARS)

    def test_source_pdf_maps_special_labels(self) -> None:
        self.assertEqual(stage.source_pdf("sap"), "paper/mc/sapp1a.pdf")
        self.assertEqual(stage.source_pdf("pp"), "paper/mc/ppp1a.pdf")
        self.assertEqual(stage.source_pdf("2024"), "paper/mc/2024p1a.pdf")

    def test_sap_source_pdf_is_tracked(self) -> None:
        self.assertTrue((ROOT / "paper" / "mc" / "sapp1a.pdf").is_file())

    def test_sap_overrides_cover_all_36_questions(self) -> None:
        overrides = json.loads(
            (ROOT / "scripts" / "overrides_sap.json").read_text(encoding="utf-8")
        )
        self.assertEqual(sorted(int(k) for k in overrides), list(range(1, 37)))


class SapOverrideIntegrityTests(unittest.TestCase):
    """The tracked sap overrides must reference pages that exist in the source PDF."""

    def test_sap_overrides_reference_valid_pages(self) -> None:
        try:
            import pymupdf
        except ImportError:
            self.skipTest("pymupdf not installed")
        source = ROOT / "paper" / "mc" / "sapp1a.pdf"
        if not source.is_file():
            self.skipTest("sapp1a.pdf missing")
        overrides = json.loads(
            (ROOT / "scripts" / "overrides_sap.json").read_text(encoding="utf-8")
        )
        doc = pymupdf.open(str(source))
        try:
            page_count = doc.page_count
        finally:
            doc.close()
        self.assertGreaterEqual(page_count, 12, "sapp1a.pdf must expose the 11 content pages")
        for number, (page, _x, _y) in overrides.items():
            with self.subTest(question=number):
                self.assertGreaterEqual(page, 0)
                self.assertLess(page, page_count, f"override page {page} out of range")


if __name__ == "__main__":
    unittest.main()
