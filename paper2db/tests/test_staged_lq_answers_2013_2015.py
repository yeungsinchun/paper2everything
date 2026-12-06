"""Regression checks for the eight reviewed Paper 1B answer links."""
from pathlib import Path
import json
import unittest

from PIL import Image

STAGING = Path(__file__).resolve().parents[1] / "qb-web-ui-staging" / "dse-lq"
REVIEWED_IDS = (
    "2013-q8", "2013-q9", "2013-q11", "2014-q7", "2014-q8",
    "2015-q7", "2015-q8", "2015-q10",
)


class TestStagedLQAnswers2013To2015(unittest.TestCase):
    def test_reviewed_answers_are_available_in_both_catalogs(self):
        for name in ("index.json", "manifest.json"):
            catalog = json.loads((STAGING / name).read_text(encoding="utf-8"))
            items = {item["id"]: item for item in catalog["items"]}
            sections = {section["section"]: section for section in catalog["sections"]}
            for item_id in REVIEWED_IDS:
                with self.subTest(catalog=name, item=item_id):
                    item = items[item_id]
                    year, question = item_id.split("-q")
                    filename = f"{item_id}-ans.png"
                    self.assertEqual(item["year"], year)
                    self.assertEqual(item["question"], int(question))
                    self.assertEqual(item["answer_crop"], f"crops/{filename}")
                    self.assertEqual(
                        item["answer_png"], f"tests/reconstructed/lq/{year}/ans/q{question}.png"
                    )
                    self.assertTrue(item["answer_exists"])
                    self.assertFalse(item["missing_flags"]["answer"])
                    self.assertEqual(item["has_missing"], any(item["missing_flags"].values()))
                    self.assertNotIn(item_id, catalog["missing"]["answers"])
                    crop = STAGING / item["answer_crop"]
                    with Image.open(crop) as image:
                        self.assertEqual(image.format, "PNG")
                        image.load()
                    for section_number in item["all_sections"]:
                        section_dir = STAGING / sections[section_number]["staging_dir"]
                        section_catalog = json.loads((section_dir / "index.json").read_text(encoding="utf-8"))
                        section_items = [entry for entry in section_catalog["items"] if entry["id"] == item_id]
                        self.assertEqual(len(section_items), 1)
                        section_item = section_items[0]
                        for field in ("answer_crop", "answer_png", "answer_exists", "missing_flags", "has_missing"):
                            self.assertEqual(section_item[field], item[field], f"Section {section_number}: {field}")
                        section_crop = section_dir / Path(section_item["answer_crop"]).name
                        self.assertEqual(section_crop.read_bytes(), crop.read_bytes())

    def test_catalog_answer_totals_follow_item_availability(self):
        for name in ("index.json", "manifest.json"):
            with self.subTest(catalog=name):
                catalog = json.loads((STAGING / name).read_text(encoding="utf-8"))
                missing = sorted(item["id"] for item in catalog["items"] if not item["answer_exists"])
                self.assertEqual(catalog["missing"]["answers"], missing)
                self.assertEqual(catalog["counts"]["answers_missing"], len(missing))
                self.assertEqual(
                    catalog["counts"]["answers_exist"], len(catalog["items"]) - len(missing)
                )


if __name__ == "__main__":
    unittest.main()
