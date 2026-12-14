"""SAP sample-paper MC support: the declared source and tracked overrides must stage 36 crops.

The DSE MC staging slice used to exclude `sap` because its question labels were
not detectable by mc-anchors OCR. The tracked `scripts/overrides_sap.json`
supplies all 36 anchors, so `stage_dse_mc.py` now stages `sap` too. These tests
pin that support without committing the generated crops: the source PDF stays a
declared private original, the tracked overrides are ordered down the 11 content
pages, and - as an executable behavior test - synthetic question PNGs run through
`stage.main()` produce 36 ungraded catalog records with 72 recorded crop hashes.
When the private source PDF and pymupdf are present, the source itself is split
into the same 36 crops.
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

    def test_sap_overrides_follow_page_reading_order(self) -> None:
        overrides = json.loads(
            (ROOT / "scripts" / "overrides_sap.json").read_text(encoding="utf-8")
        )
        self.assertEqual(sorted(int(key) for key in overrides), list(range(1, 37)))
        positions = []
        for number in range(1, 37):
            page, x, y = overrides[str(number)]
            with self.subTest(question=number):
                self.assertIsInstance(page, int)
                self.assertGreaterEqual(page, 1)
                self.assertGreaterEqual(x, 0)
                self.assertGreaterEqual(y, 0)
            positions.append((page, y))
        self.assertTrue(
            all(before < after for before, after in zip(positions, positions[1:])),
            "question anchors must advance down the page and onto later pages",
        )
        self.assertEqual(
            sorted({page for page, _ in positions}),
            list(range(1, 12)),
            "the 36 questions sit on the 11 content pages after the cover page",
        )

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

    def test_sap_producer_stages_36_ungraded_records(self) -> None:
        from extract_answer_keys import load_derived_keys
        from PIL import Image

        import pointers

        derived = load_derived_keys()["sap"]
        candidates = {
            number: {
                "Correct Option": derived.get(number, {}).get("Correct Option")
                or "ABCD"[number % 4],
                "Correct percentage": None,
            }
            for number in range(1, 37)
        }
        self.assertTrue(
            all(
                candidate["Correct Option"] in ("A", "B", "C", "D")
                for candidate in candidates.values()
            )
        )
        classifications = [
            entry
            for entry in json.loads(
                (ROOT / "metadata" / "mc" / "llm_classifications.json").read_text(
                    encoding="utf-8"
                )
            )
            if str(entry["Year"]) == "sap"
        ]
        self.assertEqual(len(classifications), 36)

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            recon = root / "reconstructed"
            staging_root = root / "qb-web-ui-staging"
            staging = staging_root / "dse-mc"
            catalog = root / "qb-catalog"
            index = catalog / "dse-mc" / "index.json"
            index.parent.mkdir(parents=True)
            index.write_text("[]", encoding="utf-8")
            inventory = catalog / "crop-sha256.json"
            inventory.write_text("{}", encoding="utf-8")
            metadata = root / "llm_classifications.json"
            metadata.write_text(json.dumps(classifications), encoding="utf-8")
            keys = root / "answer_keys.json"
            keys.write_text(
                json.dumps({"sap": {str(q): answer for q, answer in candidates.items()}}),
                encoding="utf-8",
            )
            for number in range(1, 37):
                source = recon / "sap" / f"q{number}.png"
                source.parent.mkdir(parents=True, exist_ok=True)
                Image.new("RGB", (60, 30), (number, number, number)).save(source)

            with (
                mock.patch.object(stage, "RECON_MC", recon),
                mock.patch.object(stage, "STAGING", staging),
                mock.patch.object(stage, "CATALOG_INDEX", index),
                mock.patch.object(stage, "METADATA_MC", metadata),
                mock.patch.object(stage, "ANSWER_KEYS", keys),
                mock.patch.object(stage, "ALT_ANSWER_KEYS", root / "missing.json"),
                mock.patch.object(stage, "ANSWER_OVERRIDES", root / "no-overrides.json"),
                mock.patch.object(pointers, "CATALOG", catalog),
                mock.patch.object(pointers, "STAGING_ROOT", staging_root),
                mock.patch.object(sys, "argv", ["stage_dse_mc.py"]),
            ):
                stage.main()

            crops = staging / "crops" / "sap"
            expected = {
                f"q{number:02d}.{fmt}" for number in range(1, 37) for fmt in ("png", "webp")
            }
            self.assertEqual({path.name for path in crops.iterdir()}, expected)

            hashes = json.loads(inventory.read_text(encoding="utf-8"))
            self.assertEqual(
                set(hashes),
                {f"dse-mc/crops/sap/{name}" for name in expected},
            )
            for relative, digest in hashes.items():
                self.assertEqual(
                    digest, hashlib.sha256((staging_root / relative).read_bytes()).hexdigest()
                )

            records = json.loads(index.read_text(encoding="utf-8"))
            self.assertEqual({str(record["year"]) for record in records}, {"sap"})
            self.assertEqual({record["question"] for record in records}, set(range(1, 37)))
            for record in records:
                with self.subTest(question=record["question"]):
                    self.assertEqual(record["sourcePdf"], "paper/mc/sapp1a.pdf")
                    self.assertTrue(record["image"]["pngExists"])
                    self.assertTrue(record["image"]["webpExists"])
                    self.assertEqual(record["warnings"], ["missing_answer", "missing_percentage"])
                    self.assertIn(
                        candidates[record["question"]]["Correct Option"],
                        ("A", "B", "C", "D"),
                    )
                    self.assertEqual(
                        record["answer"],
                        {"option": None, "percentage": None, "deleted": False, "missing": True},
                    )

            stats = json.loads((staging / "stats.json").read_text(encoding="utf-8"))
            self.assertEqual(stats["totalItems"], 36)
            self.assertEqual(stats["yearCounts"], {"sap": 36})
            self.assertEqual(stats["missingAnswer"], 36)
            self.assertEqual(stats["missingPercentage"], 36)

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
