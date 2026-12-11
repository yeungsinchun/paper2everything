"""SAP sample-paper MC support: the tracked source and overrides must stage 36 crops.

The DSE MC staging slice used to exclude `sap` because its question labels were
not detectable by mc-anchors OCR. The tracked `scripts/overrides_sap.json`
supplies all 36 anchors, so `stage_dse_mc.py` now stages `sap` too. These tests
pin that support without committing the generated crops: they assert the year is
in the staging list, the source PDF and overrides are the tracked inputs, the
override pages are within the source PDF, and - as an executable behavior test -
that the source actually splits into 36 question crops which the staging
optimization turns into 36 PNG + 36 WebP images.
"""
from __future__ import annotations

import importlib.machinery
import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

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
        self.assertTrue((ROOT / stage.source_pdf("sap")).is_file())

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


class SapStagingBehaviorTests(unittest.TestCase):
    """Executable regression: source mapping -> crop generation -> crop staging."""

    def test_sap_source_splits_and_stages_36_crops(self) -> None:
        try:
            import pymupdf  # noqa: F401
        except ImportError:
            self.skipTest("pymupdf not installed")
        segment = ROOT / "segment.py"
        source = ROOT / stage.source_pdf("sap")
        if not (segment.is_file() and source.is_file()):
            self.skipTest("segment.py or sapp1a.pdf missing")

        with tempfile.TemporaryDirectory() as tmp:
            recon = Path(tmp) / "reconstructed"
            staging = Path(tmp) / "staging"
            result = subprocess.run(
                [
                    sys.executable,
                    str(segment),
                    str(source),
                    str(recon / "sap"),
                    "--type",
                    "mc",
                    "--step",
                    "all",
                    "--intermediate",
                    str(Path(tmp) / "intermediate"),
                    "--questions",
                    "36",
                    "--cover-pages",
                    "1",
                ],
                cwd=str(ROOT),
                capture_output=True,
                text=True,
            )
            self.assertEqual(result.returncode, 0, result.stderr[-2000:])
            self.assertEqual(len(list((recon / "sap").glob("q*.png"))), 36)

            staging.mkdir(parents=True, exist_ok=True)
            with (
                mock.patch.object(stage, "RECON_MC", recon),
                mock.patch.object(stage, "STAGING", staging),
            ):
                count, _orig, _png, _webp = stage.optimize_images()
            self.assertEqual(count, 36, "sap should stage exactly 36 crops")
            crops = staging / "crops" / "sap"
            self.assertEqual(len(list(crops.glob("q*.png"))), 36)
            self.assertEqual(len(list(crops.glob("q*.webp"))), 36)


if __name__ == "__main__":
    unittest.main()
