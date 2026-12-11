"""Keep verified 2022–2024 Paper 1B answers visible in staging indexes."""
from __future__ import annotations

import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import pointers  # noqa: E402
import stage_lq_answer_patch as answer_patch  # noqa: E402
import stage_lq_qb_web_ui as lq_stage  # noqa: E402

CATALOG = ROOT / "metadata" / "qb-catalog"
STAGING = CATALOG / "dse-lq"
# These existing crops were checked against the original marking schemes.
# The page maps deliberately share whole pages for some question IDs.
VERIFIED = {
    "2022-q8": [9],
    "2022-q9": [10],
    "2022-q10": [10],
    "2023-q5": [8],
    "2023-q6": [9],
    "2024-q11": [4],
    "2024-q12": [5],
    "2024-q13": [5],
}


def load_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def lq_item(year: str, question: int, sections: list[int], reason: str = "") -> dict:
    return {
        "id": f"{year}-q{question}",
        "year": year,
        "question": question,
        "primary_section": sections[0],
        "all_sections": sections,
        "crop": f"crops/{year}-q{question}.png",
        "crop_exists": True,
        "answer_crop": None,
        "answer_exists": False,
        "candidate_performance": None,
        "has_candidate_performance": False,
        "missing_flags": {"crop": False, "answer": True, "candidate_performance": True},
        "has_missing": True,
        "reason": reason,
        "png": f"tests/reconstructed/lq/{year}/q{question}.png",
        "answer_png": f"output/lq/{year}/ans/q{question}.png",
    }


def lq_manifest(items: list[dict]) -> dict:
    return {
        "name": "qb-web-ui DSE LQ staging",
        "generated_at": "2026-01-01T00:00:00Z",
        "counts": {
            "total_questions": len(items),
            "answers_exist": sum(1 for item in items if item["answer_exists"]),
            "answers_missing": sum(1 for item in items if not item["answer_exists"]),
        },
        "missing": {"answers": [item["id"] for item in items if not item["answer_exists"]]},
        "sections": [
            {
                "section": num,
                "book": lq_stage.SECTION_BY_NUM[num][0],
                "folder": lq_stage.SECTION_BY_NUM[num][1],
                "name": lq_stage.SECTION_BY_NUM[num][2],
                "count": sum(num in item["all_sections"] for item in items),
                "staging_dir": f"sections/{num:02d}_{lq_stage.SECTION_BY_NUM[num][1]}",
            }
            for num in sorted({num for item in items for num in item["all_sections"]})
        ],
        "items": items,
    }


class TestStagedAnswers(unittest.TestCase):
    def test_verified_answers_are_indexed(self):
        manifest = load_json(STAGING / "manifest.json")
        index = load_json(STAGING / "index.json")
        sections = {s["section"]: s for s in manifest["sections"]}
        crop_hashes = load_json(CATALOG / "crop-sha256.json")
        for question_id, pages in VERIFIED.items():
            with self.subTest(question=question_id):
                year, question = question_id.split("-q")
                expected_crop = f"crops/{question_id}-ans.png"
                page_map = load_json(
                    ROOT / "tests" / "reconstructed" / "lq" / year / "ans_starts.json"
                )
                self.assertEqual(page_map["questions"][question], pages)
                manifest_item = self.get_item(manifest, question_id)
                self.assertTrue(manifest_item["all_sections"])
                section_dirs = [
                    STAGING / sections[num]["staging_dir"]
                    for num in manifest_item["all_sections"]
                ]
                for inventory in [manifest, index] + [
                    load_json(folder / "index.json") for folder in section_dirs
                ]:
                    item = self.get_item(inventory, question_id)
                    self.assertEqual(item["year"], year)
                    self.assertEqual(item["question"], int(question))
                    self.assertEqual(item["answer_crop"], expected_crop)
                    self.assertTrue(item["answer_exists"])
                    self.assertFalse(item["missing_flags"]["answer"])
                    self.assertEqual(item["has_missing"], any(item["missing_flags"].values()))
                    self.assertEqual(
                        item["answer_png"], f"tests/reconstructed/lq/{year}/ans/q{question}.png"
                    )
                crop = f"dse-lq/{expected_crop}"
                self.assertIn(crop, crop_hashes)
                for folder in section_dirs:
                    section_crop = (folder / Path(crop).name).relative_to(CATALOG).as_posix()
                    self.assertEqual(crop_hashes[section_crop], crop_hashes[crop])

    def test_staging_answer_totals_agree_with_items(self):
        for filename in ("manifest.json", "index.json"):
            with self.subTest(filename=filename):
                data = load_json(STAGING / filename)
                missing = sorted(i["id"] for i in data["items"] if not i["answer_exists"])
                self.assertEqual(data["missing"]["answers"], missing)
                self.assertEqual(data["counts"]["answers_missing"], len(missing))
                self.assertEqual(data["counts"]["answers_exist"], len(data["items"]) - len(missing))
                self.assertTrue(set(VERIFIED).isdisjoint(missing))

    def get_item(self, inventory, question_id):
        matches = [i for i in inventory["items"] if i["id"] == question_id]
        self.assertEqual(len(matches), 1)
        return matches[0]


class TestAnswerPatchPublishesCatalog(unittest.TestCase):
    def test_patched_answer_reaches_catalog_and_crop_inventory(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            staging = root / "qb-web-ui-staging" / "dse-lq"
            recon = root / "tests" / "reconstructed" / "lq"
            catalog = root / "metadata" / "qb-catalog"
            catalog_lq = catalog / "dse-lq"
            section_dir = catalog_lq / "sections" / "05_05_Motion"
            (recon / "2020" / "ans").mkdir(parents=True)
            (recon / "2020" / "ans" / "q1.png").write_bytes(b"source")
            patched_source = lq_item("2020", 1, [5, 6])
            untouched_catalogued = lq_item("2021", 1, [5], reason="catalog-only")
            catalog_lq.mkdir(parents=True)
            (catalog_lq / "manifest.json").write_text(
                json.dumps(lq_manifest([patched_source, untouched_catalogued])), encoding="utf-8"
            )
            (catalog_lq / "index.json").write_text(
                json.dumps(lq_manifest([patched_source, untouched_catalogued])), encoding="utf-8"
            )
            section_dir.mkdir(parents=True)
            (section_dir / "index.json").write_text(
                json.dumps({"section": 5, "count": 2, "items": [patched_source, untouched_catalogued]}),
                encoding="utf-8",
            )
            (catalog / "crop-sha256.json").write_text(
                json.dumps({"qb/crops/PHY1.png": "a" * 64}), encoding="utf-8"
            )

            def save(src, dest, label=""):
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(b"restaged crop")

            with (
                mock.patch.object(answer_patch, "STAGING", staging),
                mock.patch.object(answer_patch, "RECON_LQ", recon),
                mock.patch.object(answer_patch, "save_optimized", save),
                mock.patch.object(lq_stage, "CATALOG_LQ", catalog_lq),
                mock.patch.object(pointers, "CATALOG", catalog),
                mock.patch.object(pointers, "STAGING_ROOT", root / "qb-web-ui-staging"),
                mock.patch.object(sys, "argv", ["stage_lq_answer_patch.py", "--years", "2020"]),
            ):
                answer_patch.main()
            manifest = load_json(catalog_lq / "manifest.json")
            index = load_json(catalog_lq / "index.json")
            section_index = load_json(section_dir / "index.json")
            inventory = load_json(catalog / "crop-sha256.json")
            local = load_json(staging / "manifest.json")
            secondary = catalog_lq / "sections" / "06_06_Force" / "index.json"
            self.assertTrue(load_json(secondary)["items"][0]["answer_exists"])
            for folder in ("crops", "sections/05_05_Motion", "sections/06_06_Force"):
                rel = f"{folder}/2020-q1-ans.png"
                self.assertEqual((staging / rel).read_bytes(), b"restaged crop")
                self.assertEqual(inventory[f"dse-lq/{rel}"], hashlib.sha256(b"restaged crop").hexdigest())
        patched = {item["id"]: item for item in manifest["items"]}["2020-q1"]
        self.assertEqual(patched["answer_crop"], "crops/2020-q1-ans.png")
        self.assertTrue(patched["answer_exists"])
        self.assertFalse(patched["missing_flags"]["answer"])
        self.assertEqual(patched["answer_png"], "tests/reconstructed/lq/2020/ans/q1.png")
        self.assertEqual(manifest["counts"]["answers_exist"], 1)
        self.assertEqual(manifest["missing"]["answers"], ["2021-q1"])
        self.assertEqual(index["items"], manifest["items"])
        self.assertTrue({item["id"]: item for item in local["items"]}["2020-q1"]["answer_exists"])
        self.assertEqual(
            {item["id"]: item for item in section_index["items"]}["2020-q1"]["answer_exists"], True
        )
        self.assertEqual(
            {item["id"]: item for item in manifest["items"]}["2021-q1"]["reason"], "catalog-only"
        )
        self.assertEqual(
            inventory["dse-lq/crops/2020-q1-ans.png"],
            hashlib.sha256(b"restaged crop").hexdigest(),
        )
        self.assertIn("dse-lq/sections/05_05_Motion/2020-q1-ans.png", inventory)
        self.assertEqual(inventory["qb/crops/PHY1.png"], "a" * 64)

    def test_patch_keeps_catalogued_classification_and_candidate_performance(self):
        catalogued = lq_item("2020", 1, [5, 6], reason="catalogued")
        catalogued.update(
            {
                "candidate_performance": "Candidates handled (b) well.",
                "has_candidate_performance": True,
                "missing_flags": {"crop": False, "answer": True, "candidate_performance": False},
            }
        )
        local = lq_item("2020", 1, [5], reason="staged")
        local.update(candidate_performance="Old note", has_candidate_performance=True)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            staging = root / "qb-web-ui-staging" / "dse-lq"
            recon = root / "tests" / "reconstructed" / "lq"
            catalog = root / "metadata" / "qb-catalog"
            catalog_lq = catalog / "dse-lq"
            (staging / "crops").mkdir(parents=True)
            (staging / "sections" / "05_05_Motion").mkdir(parents=True)
            (recon / "2020" / "ans").mkdir(parents=True)
            (recon / "2020" / "ans" / "q1.png").write_bytes(b"source")
            (staging / "manifest.json").write_text(
                json.dumps(lq_manifest([local])), encoding="utf-8"
            )
            catalog_lq.mkdir(parents=True)
            (catalog_lq / "manifest.json").write_text(
                json.dumps(lq_manifest([catalogued])), encoding="utf-8"
            )
            (catalog_lq / "index.json").write_text(
                json.dumps(lq_manifest([catalogued])), encoding="utf-8"
            )
            (catalog / "crop-sha256.json").write_text("{}", encoding="utf-8")

            def save(src, dest, label=""):
                dest.parent.mkdir(parents=True, exist_ok=True)
                dest.write_bytes(b"restaged crop")

            with (
                mock.patch.object(answer_patch, "STAGING", staging),
                mock.patch.object(answer_patch, "RECON_LQ", recon),
                mock.patch.object(answer_patch, "save_optimized", save),
                mock.patch.object(lq_stage, "CATALOG_LQ", catalog_lq),
                mock.patch.object(pointers, "CATALOG", catalog),
                mock.patch.object(pointers, "STAGING_ROOT", root / "qb-web-ui-staging"),
                mock.patch.object(sys, "argv", ["stage_lq_answer_patch.py", "--years", "2020"]),
            ):
                answer_patch.main()
            manifest = load_json(catalog_lq / "manifest.json")
            section_index = load_json(
                catalog_lq / "sections" / "05_05_Motion" / "index.json"
            )
            secondary = load_json(catalog_lq / "sections" / "06_06_Force" / "index.json")
            local_manifest = load_json(staging / "manifest.json")
            index = load_json(catalog_lq / "index.json")
            self.assertTrue((staging / "sections" / "06_06_Force" / "2020-q1-ans.png").is_file())
        for inventory in (manifest, index, section_index, secondary, local_manifest):
            item = {entry["id"]: entry for entry in inventory["items"]}["2020-q1"]
            self.assertEqual(item["reason"], "catalogued")
            self.assertEqual(item["all_sections"], [5, 6])
            self.assertTrue(item["answer_exists"])
            self.assertEqual(item["candidate_performance"], "Candidates handled (b) well.")
            self.assertTrue(item["has_candidate_performance"])
            self.assertFalse(item["missing_flags"]["candidate_performance"])
            self.assertFalse(item["has_missing"])
        self.assertEqual(manifest["counts"]["candidate_performance_exist"], 1)
        self.assertEqual(manifest["missing"]["candidate_performance"], [])

    def test_no_op_patch_leaves_the_catalog_untouched(self):
        local = lq_item("2020", 1, [5], reason="local-stale")
        catalogued = lq_item("2020", 1, [5], reason="catalog-only")
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            staging = root / "qb-web-ui-staging" / "dse-lq"
            recon = root / "tests" / "reconstructed" / "lq"
            catalog = root / "metadata" / "qb-catalog"
            catalog_lq = catalog / "dse-lq"
            (staging / "crops").mkdir(parents=True)
            (staging / "sections" / "05_05_Motion").mkdir(parents=True)
            recon.mkdir(parents=True)
            (staging / "manifest.json").write_text(
                json.dumps(lq_manifest([local])), encoding="utf-8"
            )
            catalog_lq.mkdir(parents=True)
            (catalog_lq / "manifest.json").write_text(
                json.dumps(lq_manifest([catalogued])), encoding="utf-8"
            )
            (catalog / "crop-sha256.json").write_text("{}", encoding="utf-8")
            before = (catalog_lq / "manifest.json").read_bytes()
            with (
                mock.patch.object(answer_patch, "STAGING", staging),
                mock.patch.object(answer_patch, "RECON_LQ", recon),
                mock.patch.object(lq_stage, "CATALOG_LQ", catalog_lq),
                mock.patch.object(pointers, "CATALOG", catalog),
                mock.patch.object(pointers, "STAGING_ROOT", root / "qb-web-ui-staging"),
                mock.patch.object(sys, "argv", ["stage_lq_answer_patch.py", "--years", "2020"]),
            ):
                answer_patch.main()
            after = (catalog_lq / "manifest.json").read_bytes()
        self.assertEqual(after, before)

    def test_full_stage_without_local_crops_keeps_cataloged_records(self):
        catalogued = lq_item("2020", 1, [5])
        catalogued.update(
            {
                "answer_crop": "crops/2020-q1-ans.png",
                "answer_exists": True,
                "missing_flags": {"crop": False, "answer": False, "candidate_performance": True},
            }
        )
        local = lq_item("2020", 1, [5])
        local.update(
            {
                "crop": None,
                "crop_exists": False,
                "missing_flags": {"crop": True, "answer": True, "candidate_performance": True},
            }
        )
        with tempfile.TemporaryDirectory() as tmp:
            catalog_lq = Path(tmp) / "metadata" / "qb-catalog" / "dse-lq"
            catalog_lq.mkdir(parents=True)
            (catalog_lq / "manifest.json").write_text(
                json.dumps(lq_manifest([catalogued])), encoding="utf-8"
            )
            with mock.patch.object(lq_stage, "CATALOG_LQ", catalog_lq):
                lq_stage.publish_catalog(lq_manifest([local]))
            manifest = load_json(catalog_lq / "manifest.json")
            index = load_json(catalog_lq / "index.json")
            section_index = load_json(
                catalog_lq / "sections" / "05_05_Motion" / "index.json"
            )
        self.assertEqual(manifest["items"], [catalogued])
        self.assertEqual(index["items"], [catalogued])
        self.assertEqual(section_index["items"], [catalogued])
        self.assertEqual(manifest["counts"]["crops_exist"], 1)
        self.assertEqual(manifest["counts"]["answers_exist"], 1)

    def test_partial_restage_keeps_answers_and_candidate_performance(self):
        catalogued = lq_item("2020", 1, [5], reason="catalogued")
        catalogued.update(
            {
                "answer_crop": "crops/2020-q1-ans.png",
                "answer_exists": True,
                "answer_png": "tests/reconstructed/lq/2020/ans/q1.png",
                "candidate_performance": "Candidates handled (b) well.",
                "has_candidate_performance": True,
                "missing_flags": {
                    "crop": False,
                    "answer": False,
                    "candidate_performance": False,
                },
                "has_missing": False,
            }
        )
        local = lq_item("2020", 1, [5], reason="fresh")
        with tempfile.TemporaryDirectory() as tmp:
            catalog_lq = Path(tmp) / "metadata" / "qb-catalog" / "dse-lq"
            catalog_lq.mkdir(parents=True)
            (catalog_lq / "manifest.json").write_text(
                json.dumps(lq_manifest([catalogued])), encoding="utf-8"
            )
            with mock.patch.object(lq_stage, "CATALOG_LQ", catalog_lq):
                lq_stage.publish_catalog(lq_manifest([local]))
            manifest = load_json(catalog_lq / "manifest.json")
            index = load_json(catalog_lq / "index.json")
            section_index = load_json(
                catalog_lq / "sections" / "05_05_Motion" / "index.json"
            )
        for written in (manifest, index, section_index):
            restored = {item["id"]: item for item in written["items"]}["2020-q1"]
            self.assertEqual(restored["reason"], "fresh")
            self.assertEqual(restored["answer_crop"], "crops/2020-q1-ans.png")
            self.assertTrue(restored["answer_exists"])
            self.assertEqual(restored["answer_png"], "tests/reconstructed/lq/2020/ans/q1.png")
            self.assertEqual(restored["candidate_performance"], "Candidates handled (b) well.")
            self.assertTrue(restored["has_candidate_performance"])
            self.assertEqual(
                restored["missing_flags"],
                {"crop": False, "answer": False, "candidate_performance": False},
            )
            self.assertFalse(restored["has_missing"])
        self.assertEqual(manifest["counts"]["answers_exist"], 1)
        self.assertEqual(manifest["counts"]["candidate_performance_exist"], 1)
        self.assertEqual(manifest["missing"]["answers"], [])

    def test_lq_stage_keeps_unrebuilt_facts_and_replaces_every_regenerated_section_copy(self):
        catalogued = lq_item("2020", 1, [5, 6])
        catalogued.update(
            {
                "answer_crop": "crops/2020-q1-ans.png",
                "answer_exists": True,
                "answer_png": "tests/reconstructed/lq/2020/ans/q1.png",
                "candidate_performance": "Candidates handled (b) well.",
                "has_candidate_performance": True,
                "missing_flags": {
                    "crop": False,
                    "answer": False,
                    "candidate_performance": False,
                },
                "has_missing": False,
            }
        )
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            classified = root / "tests" / "sections" / "lq"
            recon = root / "tests" / "reconstructed" / "lq"
            catalog = root / "metadata" / "qb-catalog"
            catalog_lq = catalog / "dse-lq"
            staging = root / "qb-web-ui-staging" / "dse-lq"
            metadata_lq = root / "metadata" / "lq" / "llm_classifications.json"
            classified.mkdir(parents=True)
            (recon / "2020").mkdir(parents=True)
            (recon / "2020" / "q1.png").write_bytes(b"question crop")
            (classified / "classification.csv").write_text(
                "Year,Question,Primary,AllSections,Reason\n2020,1,5,5;6,Why\n",
                encoding="utf-8",
            )
            metadata_lq.parent.mkdir(parents=True)
            metadata_lq.write_text("{}", encoding="utf-8")
            catalog_lq.mkdir(parents=True)
            (catalog_lq / "manifest.json").write_text(
                json.dumps(lq_manifest([catalogued])), encoding="utf-8"
            )
            folders = ("crops", "sections/05_05_Motion", "sections/06_06_Force")
            existing = {}
            for folder in folders:
                for name in ("2020-q1.png", "2020-q1-ans.png"):
                    rel = f"{folder}/{name}"
                    path = staging / rel
                    path.parent.mkdir(parents=True, exist_ok=True)
                    path.write_bytes(b"old crop")
                    existing[f"dse-lq/{rel}"] = hashlib.sha256(b"old crop").hexdigest()
            (catalog / "crop-sha256.json").write_text(json.dumps(existing), encoding="utf-8")
            with (
                mock.patch.object(lq_stage, "CLASSIFIED_LQ", classified),
                mock.patch.object(lq_stage, "METADATA_LQ", metadata_lq),
                mock.patch.object(lq_stage, "RECON_LQ", recon),
                mock.patch.object(lq_stage, "STAGING", staging),
                mock.patch.object(lq_stage, "CATALOG_LQ", catalog_lq),
                mock.patch.object(pointers, "CATALOG", catalog),
                mock.patch.object(pointers, "STAGING_ROOT", root / "qb-web-ui-staging"),
            ):
                lq_stage.stage()
                manifest = load_json(catalog_lq / "manifest.json")
                inventory = load_json(catalog / "crop-sha256.json")
                for folder in folders:
                    stem = f"{folder}/2020-q1.png"
                    ans = f"{folder}/2020-q1-ans.png"
                    self.assertEqual((staging / stem).read_bytes(), b"question crop")
                    self.assertEqual(inventory[f"dse-lq/{stem}"], hashlib.sha256(b"question crop").hexdigest())
                    self.assertEqual((staging / ans).read_bytes(), b"old crop")
                    self.assertEqual(inventory[f"dse-lq/{ans}"], existing[f"dse-lq/{ans}"])
                (recon / "2020" / "ans").mkdir()
                (recon / "2020" / "ans" / "q1.png").write_bytes(b"new answer")
                lq_stage.stage()
                new_inventory = load_json(catalog / "crop-sha256.json")
                for folder in folders:
                    rel = f"{folder}/2020-q1-ans.png"
                    self.assertEqual((staging / rel).read_bytes(), b"new answer")
                    self.assertEqual(new_inventory[f"dse-lq/{rel}"], hashlib.sha256(b"new answer").hexdigest())
        item = {entry["id"]: entry for entry in manifest["items"]}["2020-q1"]
        self.assertTrue(item["crop_exists"])
        self.assertEqual(item["answer_crop"], "crops/2020-q1-ans.png")
        self.assertTrue(item["answer_exists"])
        self.assertEqual(item["answer_png"], "tests/reconstructed/lq/2020/ans/q1.png")
        self.assertEqual(item["candidate_performance"], "Candidates handled (b) well.")
        self.assertTrue(item["has_candidate_performance"])
        self.assertFalse(item["has_missing"])
        self.assertEqual(manifest["counts"]["answers_exist"], 1)
        self.assertEqual(manifest["counts"]["candidate_performance_exist"], 1)
        self.assertEqual(inventory["dse-lq/crops/2020-q1-ans.png"], existing["dse-lq/crops/2020-q1-ans.png"])
        self.assertIn("dse-lq/crops/2020-q1.png", inventory)


if __name__ == "__main__":
    unittest.main()
