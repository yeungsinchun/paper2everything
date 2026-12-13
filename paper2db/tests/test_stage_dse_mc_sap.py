"""SAP sample-paper MC support: the declared source and tracked overrides must stage 36 crops.

The DSE MC staging slice used to exclude `sap` because its question labels were
not detectable by mc-anchors OCR. The tracked `scripts/overrides_sap.json`
supplies all 36 anchors, so `stage_dse_mc.py` now stages `sap` too. These tests
pin that support without committing the generated crops: they assert the source
PDF is a declared private original and the overrides are tracked, the override
pages are within the source PDF, and - as an executable behavior test - that the
source actually splits into 36 question crops which the staging optimization
turns into 36 PNG + 36 WebP images.
"""
from __future__ import annotations

import hashlib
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
original_restore = load_module(
    "fetch_private_originals", ROOT / "scripts" / "fetch_private_originals.py"
)


class SapStageSupportTests(unittest.TestCase):
    def test_source_pdf_maps_special_labels(self) -> None:
        self.assertEqual(stage.source_pdf("sap"), "paper/mc/sapp1a.pdf")
        self.assertEqual(stage.source_pdf("pp"), "paper/mc/ppp1a.pdf")
        self.assertEqual(stage.source_pdf("2024"), "paper/mc/2024p1a.pdf")

    def test_sap_source_pdf_is_a_declared_private_original(self) -> None:
        manifest = original_restore.load_manifest(original_restore.DEFAULT_MANIFEST)
        self.assertEqual(original_restore.validate_manifest(manifest), [])
        rel_path = f"paper2db/{stage.source_pdf('sap')}"
        [entry] = original_restore.select_entries(manifest, [rel_path])
        self.assertEqual(entry["path"], rel_path)
        self.assertEqual(entry["group"], "exam-mc-pdf")
        self.assertGreater(int(entry["gcs_generation"]), 0)
        self.assertRegex(entry["sha256"], r"^[0-9a-f]{64}$")

    def test_sap_overrides_cover_all_36_questions(self) -> None:
        overrides = json.loads(
            (ROOT / "scripts" / "overrides_sap.json").read_text(encoding="utf-8")
        )
        self.assertEqual(sorted(int(k) for k in overrides), list(range(1, 37)))

    def test_catalogued_sap_repairs_are_private(self) -> None:
        catalog = ROOT / "metadata" / "qb-catalog"
        index = json.loads((catalog / "dse-mc/index.json").read_text(encoding="utf-8"))
        inventory = json.loads((catalog / "crop-sha256.json").read_text(encoding="utf-8"))
        manifest = json.loads((ROOT.parent / "paper2notes/assets/public-crops.manifest.json").read_text(encoding="utf-8"))
        approved_hashes = {asset["sha256"] for asset in manifest["assets"]}
        records = {row["question"]: row for row in index if row["year"] == "sap"}
        self.assertEqual(set(records), set(range(1, 37)))
        for number in range(1, 37):
            with self.subTest(question=number):
                image = records[number]["image"]
                for fmt in ("png", "webp"):
                    self.assertTrue(image[f"{fmt}Exists"])
                    self.assertNotIn(inventory[f"dse-mc/{image[fmt]}"], approved_hashes)
        public_sap = {asset["source_identity"]["question"] for asset in manifest["assets"]
                      if asset["source_identity"].get("year") == "sap"}
        self.assertEqual(public_sap, {34, 35, 36})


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

            import pointers
            from extract_answer_keys import load_derived_keys

            catalog = Path(tmp) / "catalog"
            index = catalog / "dse-mc" / "index.json"
            index.parent.mkdir(parents=True)
            index.write_text("[]", encoding="utf-8")
            inventory = catalog / "crop-sha256.json"
            inventory.write_text("{}", encoding="utf-8")
            keys = Path(tmp) / "keys.json"
            keys.write_text(json.dumps({"sap": load_derived_keys()["sap"]}), encoding="utf-8")
            output = staging / "dse-mc"
            with (
                mock.patch.object(stage, "RECON_MC", recon),
                mock.patch.object(stage, "STAGING", output),
                mock.patch.object(stage, "CATALOG_INDEX", index),
                mock.patch.object(stage, "ANSWER_KEYS", keys),
                mock.patch.object(pointers, "CATALOG", catalog),
                mock.patch.object(pointers, "STAGING_ROOT", staging),
                mock.patch.object(sys, "argv", ["stage_dse_mc.py"]),
            ):
                stage.main()
            crops = output / "crops" / "sap"
            expected = {f"q{i:02d}.{fmt}" for i in range(1, 37) for fmt in ("png", "webp")}
            self.assertEqual({p.name for p in crops.iterdir()}, expected)
            hashes = json.loads(inventory.read_text(encoding="utf-8"))
            self.assertEqual(hashes, {
                f"dse-mc/crops/sap/{name}": hashlib.sha256((crops / name).read_bytes()).hexdigest()
                for name in expected
            })
            records = [r for r in json.loads(index.read_text(encoding="utf-8")) if r["year"] == "sap"]
            self.assertEqual({r["question"] for r in records}, set(range(1, 37)))
            for record in records:
                self.assertEqual(record["sourcePdf"], "paper/mc/sapp1a.pdf")
                self.assertTrue(record["image"]["pngExists"])
                self.assertTrue(record["image"]["webpExists"])
                self.assertNotIn("missing_crop", record["warnings"])
                self.assertEqual(
                    record["answer"],
                    {"option": None, "percentage": None, "deleted": False, "missing": True},
                )
                self.assertIn("missing_answer", record["warnings"])


if __name__ == "__main__":
    unittest.main()
