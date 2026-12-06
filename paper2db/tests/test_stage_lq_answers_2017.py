"""Regression checks for restored 2017 Paper 1B staging answer records."""
from __future__ import annotations

import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STAGING = ROOT / "qb-web-ui-staging" / "dse-lq"
QUESTIONS = (3, 4, 6, 7, 8, 10)


def load(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


class TestStagedAnswers2017(unittest.TestCase):
    def test_verified_answers_match_manifest_and_section_indexes(self) -> None:
        manifest = load(STAGING / "manifest.json")
        index = load(STAGING / "index.json")
        manifest_items = {item["id"]: item for item in manifest["items"]}
        index_items = {item["id"]: item for item in index["items"]}
        section_dirs = {section["section"]: section["staging_dir"] for section in index["sections"]}

        for question in QUESTIONS:
            item_id = f"2017-q{question}"
            with self.subTest(item_id=item_id):
                item = index_items[item_id]
                self.assertEqual(item["year"], "2017")
                self.assertEqual(item["question"], question)
                self.assertEqual(item, manifest_items[item_id])
                self.assertEqual(item["answer_crop"], f"crops/{item_id}-ans.png")
                self.assertTrue(item["answer_exists"])
                self.assertFalse(item["missing_flags"]["answer"])
                self.assertEqual(item["has_missing"], any(item["missing_flags"].values()))
                self.assertNotIn(item_id, index["missing"]["answers"])

                answer = STAGING / item["answer_crop"]
                answer_bytes = answer.read_bytes()
                self.assertTrue(answer_bytes.startswith(b"\x89PNG\r\n\x1a\n"))
                self.assertTrue(item["all_sections"])
                for number in item["all_sections"]:
                    with self.subTest(section=number):
                        folder = STAGING / section_dirs[number]
                        section = load(folder / "index.json")
                        copies = [row for row in section["items"] if row["id"] == item_id]
                        self.assertEqual(copies, [item])
                        self.assertEqual((folder / answer.name).read_bytes(), answer_bytes)

    def test_index_answer_counts_match_items(self) -> None:
        index = load(STAGING / "index.json")
        missing = sorted(item["id"] for item in index["items"] if not item["answer_exists"])
        self.assertEqual(index["missing"]["answers"], missing)
        self.assertEqual(index["counts"]["answers_missing"], len(missing))
        self.assertEqual(index["counts"]["answers_exist"], len(index["items"]) - len(missing))


if __name__ == "__main__":
    unittest.main()
