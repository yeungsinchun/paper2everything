"""The committed dse-mc staging must match a fresh keys run."""
from __future__ import annotations

import copy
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
                        "2018": {"1": {"Correct Option": "A", "Correct percentage": 80}},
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
                merged = stage.expected_answers([
                    item("dse-mc-2018-1", 2018, 1,
                         {"option": "A", "percentage": 80, "deleted": False, "missing": False}),
                ])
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
                self.assertFalse(stage.verify_staged_answers_current(
                    staging / "index.json", stage.expected_answers(staged)
                ))

    def test_sap_answers_stay_unavailable_against_derived_keys(self) -> None:
        staged = [
            item(
                "dse-mc-sap-1",
                "sap",
                1,
                {"option": None, "percentage": None, "deleted": False, "missing": True},
            )
        ]
        with tempfile.TemporaryDirectory() as tmp:
            staging = Path(tmp)
            index = staging / "index.json"
            index.write_text(json.dumps(staged), encoding="utf-8")
            keys = staging / "answer_keys.json"
            keys.write_text(
                json.dumps({"sap": {"1": {"Correct Option": "B", "Correct percentage": 80}}}),
                encoding="utf-8",
            )
            overrides = staging / "overrides.json"
            overrides.write_text("{}", encoding="utf-8")
            with (
                mock.patch.object(stage, "ANSWER_OVERRIDES", overrides),
                mock.patch.object(stage, "ANSWER_KEYS", keys),
                mock.patch.object(stage, "ALT_ANSWER_KEYS", staging / "missing.json"),
            ):
                expected = stage.expected_answers(staged)
                self.assertTrue(stage.verify_staged_answers_current(index, expected))
                staged[0]["answer"] = {"option": "B", "percentage": 80, "deleted": False, "missing": False}
                index.write_text(json.dumps(staged), encoding="utf-8")
                self.assertFalse(stage.verify_staged_answers_current(index, expected))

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
                prior.append({**item(f"dse-mc-2018-{q}", 2018, q,
                                     {"option": "A", "percentage": 60, "deleted": False, "missing": False}),
                              "image": image, "warnings": []})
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

    def test_incomplete_keys_cannot_replace_catalogued_answers(self) -> None:
        from PIL import Image
        import pointers

        ids = {"dse-mc-2015-1", "dse-mc-2015-2", "dse-mc-2016-29", "dse-mc-2018-1",
               "dse-mc-2026-1", "dse-mc-2026-17"}
        prior = [it for it in json.loads(stage.CATALOG_INDEX.read_text()) if it["id"] in ids]
        self.assertEqual({it["id"] for it in prior}, ids)
        complete = {}
        for it in prior:
            answer = it["answer"]
            if answer["option"] or answer["deleted"]:
                complete.setdefault(str(it["year"]), {})[str(it["question"])] = {
                    "Correct Option": answer["option"],
                    "Correct percentage": answer["percentage"],
                    "deleted": answer["deleted"],
                }
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            staging_root = root / "qb-web-ui-staging"
            staging = staging_root / "dse-mc"
            catalog = root / "qb-catalog"
            index = catalog / "index.json"
            inventory = catalog / "crop-sha256.json"
            recon = root / "recon"
            keys = root / "keys.json"
            alt_keys = root / "alt-keys.json"
            overrides = root / "overrides.json"
            classifications = root / "classifications.json"
            catalog.mkdir()
            index.write_text(json.dumps(prior))
            inventory.write_text(json.dumps({"dse-mc/crops/2015/q01.png": "a" * 64}))
            classifications.write_text(json.dumps([
                {"Year": it["year"], "Question": it["question"], "sections": it["sections"]}
                for it in prior
            ]))
            (recon / "2015").mkdir(parents=True)
            Image.new("RGB", (60, 30)).save(recon / "2015" / "q1.png")
            (staging / "crops" / "2015").mkdir(parents=True)
            (staging / "crops" / "2015" / "q01.png").write_bytes(b"old crop")
            (staging / "index.json").write_bytes(index.read_bytes())
            (staging / "stats.json").write_text('{"previous": true}')
            before_catalog = {path: path.read_bytes() for path in (index, inventory)}
            before_staging = {path: path.read_bytes() for path in staging.rglob("*") if path.is_file()}
            with (
                mock.patch.object(stage, "STAGING", staging),
                mock.patch.object(stage, "CATALOG_INDEX", index),
                mock.patch.object(stage, "RECON_MC", recon),
                mock.patch.object(stage, "METADATA_MC", classifications),
                mock.patch.object(stage, "ANSWER_KEYS", keys),
                mock.patch.object(stage, "ALT_ANSWER_KEYS", alt_keys),
                mock.patch.object(stage, "ANSWER_OVERRIDES", overrides),
                mock.patch.object(stage, "YEARS", sorted({str(it["year"]) for it in prior})),
                mock.patch.object(pointers, "CATALOG", catalog),
                mock.patch.object(pointers, "STAGING_ROOT", staging_root),
            ):
                for year, q, field in (
                    ("2015", None, None), ("2015", "1", None),
                    ("2015", "1", "Correct Option"), ("2015", "1", "Correct percentage"),
                    ("2016", "29", None), ("2026", "1", None),
                ):
                    partial = copy.deepcopy(complete)
                    if field:
                        del partial[year][q][field]
                    elif q:
                        del partial[year][q]
                    else:
                        del partial[year]
                    for path in (keys, alt_keys):
                        path.write_text(json.dumps(partial))
                        for args in ([], ["--verify-only"]):
                            with self.subTest(year=year, q=q, field=field, source=path.name, args=args):
                                with mock.patch.object(sys, "argv", ["stage_dse_mc.py", *args]):
                                    with self.assertRaisesRegex(SystemExit, "Incomplete MC answer keys") as exc:
                                        stage.main()
                                self.assertIn(f"dse-mc-{year}-{q or '1'}", str(exc.exception))
                                self.assertEqual({p: p.read_bytes() for p in before_catalog}, before_catalog)
                                self.assertEqual({p: p.read_bytes() for p in staging.rglob("*") if p.is_file()}, before_staging)
                        path.unlink()

                complete["2018"]["1"] = {"Correct Option": "A", "Correct percentage": 50}
                complete["2015"]["2"] = {"Correct Option": None, "Correct percentage": None, "deleted": True}
                alt_keys.write_text(json.dumps(complete))
                overrides.write_text(json.dumps({
                    "2015": {"1": {"Correct Option": "A", "Correct percentage": 0}},
                    "2018": {"1": {"Correct Option": None, "Correct percentage": None, "deleted": True}},
                }))
                with mock.patch.object(sys, "argv", ["stage_dse_mc.py"]):
                    stage.main()
                wanted = {it["id"]: it["answer"] for it in prior}
                wanted["dse-mc-2015-1"] = {"option": "A", "percentage": 0, "deleted": False, "missing": False}
                wanted["dse-mc-2015-2"] = {"option": None, "percentage": None, "deleted": True, "missing": True}
                for path in (index, staging / "index.json"):
                    records = json.loads(path.read_text())
                    self.assertEqual({it["id"]: it["answer"] for it in records}, wanted)
                    for it in records:
                        self.assertEqual("missing_answer" in it["warnings"], it["answer"]["missing"])
                        self.assertEqual("missing_percentage" in it["warnings"],
                                         it["answer"]["percentage"] is None and not it["answer"]["deleted"])
                stats = json.loads((staging / "stats.json").read_text())
                self.assertEqual(stats["missingAnswer"], 4)
                self.assertEqual(stats["missingPercentage"], 2)
                self.assertNotEqual(inventory.read_bytes(), before_catalog[inventory])
                with mock.patch.object(sys, "argv", ["stage_dse_mc.py", "--verify-only"]):
                    with self.assertRaises(SystemExit) as exc:
                        stage.main()
                self.assertEqual(exc.exception.code, 0)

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
                mock.patch.object(stage, "CATALOG_INDEX", index),
                mock.patch.object(sys, "argv", ["stage_dse_mc.py", "--verify-only"]),
            ):
                with self.assertRaisesRegex(SystemExit, "Missing tests/sections/mc/answer_keys.json"):
                    stage.main()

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
        with mock.patch.object(sys, "argv", ["stage_dse_mc.py", "--verify-only"]):
            with self.assertRaises(SystemExit) as exc:
                stage.main()
        self.assertEqual(exc.exception.code, 0, "cataloged dse-mc answers differ from a fresh keys run")


if __name__ == "__main__":
    unittest.main()