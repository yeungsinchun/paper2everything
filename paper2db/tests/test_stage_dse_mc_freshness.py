"""The committed dse-mc staging must match a fresh keys run."""
from __future__ import annotations

import hashlib
import importlib.machinery
import importlib.util
import json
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


def item(item_id: str, year: int, question: int, answer: dict) -> dict:
    return {"id": item_id, "year": year, "question": question, "answer": answer}


class TestStagedAnswersFreshness(unittest.TestCase):
    def test_expected_answers_let_overrides_win(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            overrides = Path(tmp) / "overrides.json"
            overrides.write_text(
                json.dumps({"2018": {"1": {"Correct Option": None, "Correct percentage": None, "deleted": True}}}),
                encoding="utf-8",
            )
            keys = Path(tmp) / "answer_keys.json"
            keys.write_text(
                json.dumps(
                    {
                        "2018": {"1": {"Correct Option": None, "Correct percentage": None, "deleted": True}},
                        "2013": {"5": {"Correct Option": "C", "Correct percentage": None}},
                    }
                ),
                encoding="utf-8",
            )
            with (
                mock.patch.object(stage, "ANSWER_OVERRIDES", overrides),
                mock.patch.object(stage, "ANSWER_KEYS", keys),
                mock.patch.object(stage, "ALT_ANSWER_KEYS", Path(tmp) / "missing.json"),
            ):
                merged = stage.expected_answers()
        self.assertTrue(merged[("2018", 1)]["deleted"])
        # An item only OCR can answer still comes from the keys file.
        self.assertEqual(merged[("2013", 5)]["Correct Option"], "C")

    def test_drift_is_reported(self) -> None:
        staged = [
            item(
                "dse-mc-2018-1",
                2018,
                1,
                {"option": None, "percentage": None, "deleted": False, "missing": True},
            )
        ]
        with tempfile.TemporaryDirectory() as tmp:
            staging = Path(tmp)
            (staging / "index.json").write_text(json.dumps(staged), encoding="utf-8")
            keys = Path(tmp) / "answer_keys.json"
            keys.write_text(
                json.dumps(
                    {"2018": {"1": {"Correct Option": None, "Correct percentage": None, "deleted": True}}}
                ),
                encoding="utf-8",
            )
            overrides = Path(tmp) / "overrides.json"
            overrides.write_text("{}", encoding="utf-8")
            with (
                mock.patch.object(stage, "STAGING", staging),
                mock.patch.object(stage, "ANSWER_OVERRIDES", overrides),
                mock.patch.object(stage, "ANSWER_KEYS", keys),
                mock.patch.object(stage, "ALT_ANSWER_KEYS", Path(tmp) / "missing.json"),
            ):
                self.assertFalse(stage.verify_staged_answers_current())

    def test_keys_only_and_partial_crop_refresh_preserve_catalogued_images(self) -> None:
        from PIL import Image
        import pointers

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            staging_root = root / "qb-web-ui-staging"
            staging = staging_root / "dse-mc"
            catalog = root / "qb-catalog"
            index = catalog / "index.json"
            catalog.mkdir()
            recon = root / "recon"
            classifications = root / "classifications.json"
            keys = root / "keys.json"
            prior = []
            inventory = {}
            for q in range(1, 5):
                image = {"width": 1049, "height": 687}
                for fmt in ("png", "webp"):
                    rel = f"crops/2018/q{q:02d}.{fmt}"
                    image[fmt] = rel
                    image[f"{fmt}Exists"] = True
                    inventory[f"dse-mc/{rel}"] = "a" * 64
                prior.append({"id": f"dse-mc-2018-{q}", "image": image,
                              "answer": {"option": "A"}, "warnings": []})
            index.write_text(json.dumps(prior))
            inventory_path = catalog / "crop-sha256.json"
            inventory_path.write_text(json.dumps(inventory))
            classifications.write_text(json.dumps([
                {"Year": 2018, "Question": q, "sections": [5]} for q in range(1, 5)
            ]))
            keys.write_text(json.dumps({"2018": {
                str(q): {"Correct Option": "B", "Correct percentage": 40} for q in range(1, 5)
            }}))
            with (
                mock.patch.object(stage, "STAGING", staging),
                mock.patch.object(stage, "CATALOG_INDEX", index),
                mock.patch.object(stage, "RECON_MC", recon),
                mock.patch.object(stage, "METADATA_MC", classifications),
                mock.patch.object(stage, "ANSWER_KEYS", keys),
                mock.patch.object(stage, "ANSWER_OVERRIDES", root / "no-overrides.json"),
                mock.patch.object(stage, "YEARS", ["2018"]),
                mock.patch.object(pointers, "CATALOG", catalog),
                mock.patch.object(pointers, "STAGING_ROOT", staging_root),
                mock.patch.object(sys, "argv", ["stage_dse_mc.py"]),
            ):
                stage.main()
                refreshed = json.loads(index.read_text())
                self.assertEqual([it["image"] for it in refreshed], [it["image"] for it in prior])
                self.assertTrue(all(it["answer"]["option"] == "B" for it in refreshed))
                self.assertTrue(all("missing_crop" not in it["warnings"] for it in refreshed))
                self.assertEqual(json.loads(inventory_path.read_text()), inventory)

                local = staging / "crops" / "2018"
                local.mkdir(parents=True)
                Image.new("RGB", (20, 10)).save(local / "q02.png")
                Image.new("RGB", (20, 10)).save(local / "q03.webp")
                (recon / "2018").mkdir(parents=True)
                Image.new("RGB", (60, 30)).save(recon / "2018" / "q4.png")
                stage.main()
                refreshed = json.loads(index.read_text())
                self.assertEqual([it["image"] for it in refreshed[:3]], [it["image"] for it in prior[:3]])
                self.assertTrue(all("missing_crop" not in it["warnings"] for it in refreshed))
                self.assertEqual((refreshed[3]["image"]["width"], refreshed[3]["image"]["height"]), (60, 30))
                saved_hashes = json.loads(inventory_path.read_text())
                for fmt in ("png", "webp"):
                    rel = f"dse-mc/crops/2018/q04.{fmt}"
                    inventory[rel] = hashlib.sha256((staging_root / rel).read_bytes()).hexdigest()
                self.assertEqual(saved_hashes, inventory)

    def test_missing_answer_keys_fail_closed(self) -> None:
        staged = [
            item(
                "dse-mc-2018-1",
                2018,
                1,
                {"option": "A", "percentage": 40, "deleted": False, "missing": False},
            )
        ]
        with tempfile.TemporaryDirectory() as tmp:
            index = Path(tmp) / "index.json"
            index.write_text(json.dumps(staged), encoding="utf-8")
            with (
                mock.patch.object(stage, "ANSWER_KEYS", Path(tmp) / "missing.json"),
                mock.patch.object(stage, "ALT_ANSWER_KEYS", Path(tmp) / "missing-alt.json"),
                mock.patch.object(stage, "ANSWER_OVERRIDES", Path(tmp) / "missing-overrides.json"),
            ):
                self.assertFalse(stage.verify_staged_answers_current(index))

    def test_stage_refuses_to_write_without_answer_keys(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            staging = Path(tmp) / "dse-mc"
            with (
                mock.patch.object(stage, "STAGING", staging),
                mock.patch.object(stage, "ANSWER_KEYS", Path(tmp) / "missing.json"),
                mock.patch.object(stage, "ALT_ANSWER_KEYS", Path(tmp) / "missing-alt.json"),
                mock.patch.object(sys, "argv", ["stage_dse_mc.py"]),
            ):
                with self.assertRaises(SystemExit) as raised:
                    stage.main()
            self.assertTrue(raised.exception.code)
            self.assertFalse(staging.exists())

    def test_current_staging_has_no_drift(self) -> None:
        keys = stage.ANSWER_KEYS
        index = stage.CATALOG_INDEX
        self.assertTrue(index.is_file(), "tracked MC catalog missing")
        if not (keys.is_file() or stage.ALT_ANSWER_KEYS.is_file()):
            self.skipTest("generated bank not built; run ./pipeline --only keys first")
        self.assertTrue(
            stage.verify_staged_answers_current(index),
            "cataloged dse-mc answers differ from a fresh keys run",
        )


if __name__ == "__main__":
    unittest.main()