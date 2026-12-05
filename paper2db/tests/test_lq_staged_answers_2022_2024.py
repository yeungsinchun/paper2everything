"""Keep verified 2022–2024 Paper 1B answers visible in staging indexes."""
from __future__ import annotations

import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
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


if __name__ == "__main__":
    unittest.main()
