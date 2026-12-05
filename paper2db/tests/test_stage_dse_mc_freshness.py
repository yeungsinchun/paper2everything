"""The committed dse-mc staging must match a fresh keys run."""
from __future__ import annotations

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

    def test_catalog_write_keeps_restaged_answers_and_untouched_image_facts(self) -> None:
        restaged = {
            "id": "dse-mc-2018-1",
            "image": {
                "png": "crops/2018/q01.png",
                "webp": "crops/2018/q01.webp",
                "pngExists": False,
                "webpExists": False,
                "width": None,
                "height": None,
            },
            "warnings": ["missing_crop"],
            "answer": {"option": "B", "percentage": 40, "deleted": False, "missing": False},
        }
        catalogued = {
            **restaged,
            "image": {
                "png": "crops/2018/q01.png",
                "webp": "crops/2018/q01.webp",
                "pngExists": True,
                "webpExists": True,
                "width": 1049,
                "height": 687,
            },
            "warnings": [],
            "answer": {"option": "A", "percentage": 55, "deleted": False, "missing": False},
        }
        with tempfile.TemporaryDirectory() as tmp:
            index = Path(tmp) / "index.json"
            index.write_text(json.dumps([catalogued]), encoding="utf-8")
            with mock.patch.object(stage, "CATALOG_INDEX", index):
                stage.write_catalog([restaged])
            written = json.loads(index.read_text(encoding="utf-8"))
        self.assertEqual(written[0]["answer"], restaged["answer"])
        self.assertEqual(written[0]["image"], catalogued["image"])
        self.assertEqual(written[0]["warnings"], [])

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