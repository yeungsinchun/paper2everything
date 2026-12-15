"""Builders must use local crops that match the tracked inventory."""
from __future__ import annotations

import hashlib
import importlib.util
import io
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import pymupdf
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import build_book2_db as book2
import pointers

snapshot_path = ROOT.parent / "paper2notes" / "notes" / "_source" / "book1-dse" / "build_snapshot.py"
spec = importlib.util.spec_from_file_location("build_snapshot", snapshot_path)
assert spec and spec.loader
book1 = importlib.util.module_from_spec(spec)
spec.loader.exec_module(book1)


def png(color):
    out = io.BytesIO()
    Image.new("RGB", (250, 60), color).save(out, format="PNG")
    return out.getvalue()


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value), encoding="utf-8")


def write_crops(staging, catalog, paths):
    data = png("white")
    inventory = {}
    for rel in paths:
        path = staging / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        inventory[rel] = hashlib.sha256(data).hexdigest()
    write_json(catalog / "crop-sha256.json", inventory)
    return data, inventory


def mc_item(section, year=2020, question=1, deleted=False):
    return {"id": f"dse-mc-{year}-{question}", "year": year, "question": question, "sections": [section],
            "image": {"png": f"crops/{year}/q{question:02d}.png", "pngExists": True},
            "answer": {"option": "B", "deleted": deleted}}


def manifest_mc_asset(year, question, section):
    return {
        "path": f"paper2notes/notes/dse/mc/{section:02d}/{year}_q{question}.png",
        "category": "dse-mc-crop",
        "format": "png",
        "source_identity": {
            "bank": "dse-mc", "paper": "1A", "year": str(year), "question": question,
            "section": f"{section:02d}", "role": "question",
        },
    }


def lq_item(section):
    return {"id": "2020-q1", "year": "2020", "question": 1, "primary_section": section,
            "primary_folder": {1: "01_Temperature_and_Heat_Transfer", 5: "05_Motion"}[section],
            "all_sections": [section], "crop": "crops/2020-q1.png", "crop_exists": True,
            "answer_crop": "crops/2020-q1-ans.png", "answer_exists": True}


class TestCatalogCropBuilders(unittest.TestCase):
    def test_book1_verifies_mc_and_selected_lq_source_before_replacing_outputs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            staging = root / "staging"
            catalog = root / "catalog"
            dse = root / "dse"
            quiz_data = root / "quiz-data.js"
            quiz_data.write_text("window.P2N_QUIZ = {\n  paperLos: {},\n  quizKeys: {}\n};\n", encoding="utf-8")
            write_json(root / "decks.json", {"pages": {"1.1": {"lq": [{"id": "2020-1", "los": ["example"]}]}}})
            write_json(root / "public-crops.manifest.json", {"assets": [manifest_mc_asset(2020, 1, 1)]})
            write_json(catalog / "dse-mc" / "index.json", [mc_item(1)])
            write_json(catalog / "dse-lq" / "index.json", {"items": [lq_item(1)]})
            mc = "dse-mc/crops/2020/q01.png"
            central = "dse-lq/crops/2020-q1.png"
            section = "dse-lq/sections/01_01_Temperature_and_Heat_Transfer/2020-q1.png"
            data, inventory = write_crops(staging, catalog, (mc, central, section))
            inventory_path = catalog / "crop-sha256.json"
            lq_dir = dse / "lq" / "01"
            outputs = [lq_dir / name for name in ("2020-q1.png", "combined.pdf", "1.1.pdf")]
            previous = dse / "mc" / "01" / "previous.png"
            previous.parent.mkdir(parents=True)
            previous.write_bytes(data)
            with (
                mock.patch.object(book1, "HERE", root),
                mock.patch.object(book1, "STAGING", staging),
                mock.patch.object(book1, "CATALOG", catalog),
                mock.patch.object(book1, "PUBLIC_MANIFEST", root / "public-crops.manifest.json"),
                mock.patch.object(book1, "DSE", dse),
                mock.patch.object(book1, "QUIZ_DATA", quiz_data),
                mock.patch.object(pointers, "CATALOG", catalog),
            ):
                for rel in (mc, section, central):
                    with self.subTest(crop=rel):
                        if rel == central:
                            (staging / section).unlink()
                        (staging / rel).write_bytes(png("gray"))
                        with self.assertRaisesRegex(SystemExit, "Local crop differs from catalog"):
                            book1.main()
                        self.assertEqual(previous.read_bytes(), data)
                        (staging / rel).write_bytes(data)
                book1.main()
                identical_copy_outputs = [path.read_bytes() for path in outputs]
                self.assertFalse(previous.exists())
                self.assertEqual((dse / "mc" / "01" / "2020_q1.png").read_bytes(), data)

                distinct = png("black")
                inventory[section] = hashlib.sha256(distinct).hexdigest()
                write_json(inventory_path, inventory)
                with self.assertRaisesRegex(SystemExit, "Missing local staging crop: .*2020-q1.png"):
                    book1.main()
                self.assertEqual([path.read_bytes() for path in outputs], identical_copy_outputs)

                (staging / section).write_bytes(distinct)
                book1.main()
                section_outputs = [path.read_bytes() for path in outputs]
                for old, new in zip(identical_copy_outputs, section_outputs):
                    self.assertNotEqual(old, new)
                with Image.open(outputs[0]) as image:
                    self.assertEqual(image.convert("RGB").getpixel((0, 0)), (0, 0, 0))

                (staging / central).unlink()
                book1.main()
                self.assertEqual([path.read_bytes() for path in outputs], section_outputs)

                (staging / central).write_bytes(data)
                del inventory[section]
                write_json(inventory_path, inventory)
                book1.main()
                self.assertEqual([path.read_bytes() for path in outputs], identical_copy_outputs)

    def test_book1_publishes_only_manifest_approved_mc_identities(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            staging = root / "staging"
            catalog = root / "catalog"
            dse = root / "dse"
            quiz_data = root / "quiz-data.js"
            quiz_data.write_text("window.P2N_QUIZ = {\n  paperLos: {},\n  quizKeys: {}\n};\n", encoding="utf-8")
            katex_lo = r"define heat capacity as \( C = \dfrac{Q}{\Delta T} \)"
            write_json(root / "decks.json", {"pages": {"1.1": {"mc": [{"id": "2020-1", "los": [katex_lo]}]}}})
            write_json(root / "public-crops.manifest.json", {"assets": [manifest_mc_asset(2020, 1, 1)]})
            write_json(catalog / "dse-mc" / "index.json", [mc_item(1), mc_item(1, year="sap", question=1)])
            write_json(catalog / "dse-lq" / "index.json", {"items": []})
            approved = "dse-mc/crops/2020/q01.png"
            sap_crop = "dse-mc/crops/sap/q01.png"
            data, inventory = write_crops(staging, catalog, (approved,))
            with (
                mock.patch.object(book1, "HERE", root),
                mock.patch.object(book1, "STAGING", staging),
                mock.patch.object(book1, "CATALOG", catalog),
                mock.patch.object(book1, "PUBLIC_MANIFEST", root / "public-crops.manifest.json"),
                mock.patch.object(book1, "DSE", dse),
                mock.patch.object(book1, "QUIZ_DATA", quiz_data),
                mock.patch.object(pointers, "CATALOG", catalog),
            ):
                book1.main()
                self.assertEqual((dse / "mc" / "01" / "2020_q1.png").read_bytes(), data)
                self.assertEqual(list(dse.rglob("sap*")), [])
                with pymupdf.open(dse / "mc" / "01" / "combined.pdf") as pdf:
                    text = "\n".join(page.get_text() for page in pdf)
                self.assertIn("2020 Q1", text)
                self.assertNotIn("SAP", text)

                write_crops(staging, catalog, (approved, sap_crop))
                book1.main()
                self.assertEqual((dse / "mc" / "01" / "2020_q1.png").read_bytes(), data)
                self.assertEqual(list(dse.rglob("sap*")), [])
                with pymupdf.open(dse / "mc" / "01" / "combined.pdf") as pdf:
                    text = "\n".join(page.get_text() for page in pdf)
                self.assertNotIn("SAP", text)
                js = quiz_data.read_text(encoding="utf-8")
                self.assertEqual(
                    json.loads(re.search(r"^  paperLos: (.*),$", js, flags=re.M).group(1)),
                    {"dse-mc-2020-1": [katex_lo]},
                )
                self.assertEqual(
                    json.loads(re.search(r"^  quizKeys: (.*)$", js, flags=re.M).group(1)),
                    {"dse-mc-2020-1": {"option": "B"}},
                )

    def test_book1_targets_shared_quiz_data_file(self):
        self.assertEqual(book1.QUIZ_DATA, ROOT.parent / "paper2notes" / "notes" / "book1" / "js" / "quiz-data.js")
        self.assertTrue(book1.QUIZ_DATA.is_file())
        self.assertFalse((book1.QUIZ_DATA.parent / "checks.js").exists())
        text = book1.QUIZ_DATA.read_text(encoding="utf-8")
        self.assertEqual(len(re.findall(r"^  paperLos: .*,$", text, flags=re.M)), 1)
        self.assertEqual(len(re.findall(r"^  quizKeys: .*$", text, flags=re.M)), 1)

    def test_book1_deck_reference_diagnostics(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            staging = root / "staging"
            catalog = root / "catalog"
            dse = root / "dse"
            quiz_data = root / "quiz-data.js"
            quiz_data.write_text("window.P2N_QUIZ = {\n  paperLos: {},\n  quizKeys: {}\n};\n", encoding="utf-8")
            write_json(root / "public-crops.manifest.json", {"assets": [manifest_mc_asset(2020, 1, 1)]})
            write_json(catalog / "dse-mc" / "index.json", [mc_item(1), mc_item(1, year=2027, question=1)])
            write_json(catalog / "dse-lq" / "index.json", {"items": []})
            write_crops(staging, catalog, ("dse-mc/crops/2020/q01.png",))
            with (
                mock.patch.object(book1, "HERE", root),
                mock.patch.object(book1, "STAGING", staging),
                mock.patch.object(book1, "CATALOG", catalog),
                mock.patch.object(book1, "PUBLIC_MANIFEST", root / "public-crops.manifest.json"),
                mock.patch.object(book1, "DSE", dse),
                mock.patch.object(book1, "QUIZ_DATA", quiz_data),
                mock.patch.object(pointers, "CATALOG", catalog),
            ):
                write_json(root / "decks.json", {"pages": {"1.1": {"mc": [{"id": "2027-1", "los": ["example"]}]}}})
                with self.assertRaisesRegex(SystemExit, "not approved in .*2027-1"):
                    book1.main()
                self.assertFalse(dse.exists())

                write_json(root / "decks.json", {"pages": {"1.1": {"mc": [{"id": "2028-1", "los": ["example"]}]}}})
                with self.assertRaisesRegex(SystemExit, "missing from the catalog: 2028-1"):
                    book1.main()
                self.assertFalse(dse.exists())

    def test_book2_verifies_all_consumed_question_and_answer_crops(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            staging = root / "staging"
            catalog = root / "catalog"
            out = staging / "book2-db"
            write_json(catalog / "dse-mc" / "index.json", [mc_item(5)])
            write_json(catalog / "dse-lq" / "manifest.json", {"items": [lq_item(5)]})
            write_json(root / "metadata" / "lq" / "llm_classifications.json", {"2020-q1": {"sections": [5]}})
            qb_id = "PHY1201101"
            write_json(catalog / "qb" / "items" / "QB_201.json", {"items": [{
                "id": qb_id, "bank": "QB_201", "chapter": "01", "seq": 1, "type": "lq",
                "images": {"stem": [f"crops/{qb_id}.png"], "answer": [f"crops/{qb_id}.ans.png"]},
                "answer": {"status": "present"}, "stem": {"text": "Example"},
            }]})
            paths = (
                "dse-mc/crops/2020/q01.png", "dse-lq/crops/2020-q1.png",
                "dse-lq/crops/2020-q1-ans.png", f"qb/crops/{qb_id}.png", f"qb/crops/{qb_id}.ans.png",
            )
            data, inventory = write_crops(staging, catalog, paths)
            previous = out / "book2.json"
            write_json(previous, {"previous": True})
            with (
                mock.patch.object(book2, "ROOT", root),
                mock.patch.object(book2, "STAGING", staging),
                mock.patch.object(book2, "CATALOG", catalog),
                mock.patch.object(book2, "OUT", out),
                mock.patch.object(book2, "QB_BANKS", ["QB_201"]),
                mock.patch.object(book2, "EXPECTED_QB_ITEMS", 1),
                mock.patch.object(pointers, "CATALOG", catalog),
            ):
                for rel in paths:
                    with self.subTest(crop=rel):
                        (staging / rel).write_bytes(png("gray"))
                        with self.assertRaisesRegex(SystemExit, "Local crop differs from catalog"):
                            book2.main()
                        self.assertEqual(json.loads(previous.read_text()), {"previous": True})
                        (staging / rel).write_bytes(data)
                (staging / paths[0]).unlink()
                with self.assertRaisesRegex(SystemExit, "Missing local staging crop"):
                    book2.main()
                (staging / paths[0]).write_bytes(data)
                write_json(catalog / "crop-sha256.json", {k: v for k, v in inventory.items() if k != paths[0]})
                with self.assertRaisesRegex(SystemExit, "No catalog fingerprint"):
                    book2.main()
                self.assertEqual(json.loads(previous.read_text()), {"previous": True})
                write_json(catalog / "crop-sha256.json", inventory)
                self.assertEqual(book2.main(), 0)
            records = json.loads(previous.read_text())
            self.assertEqual({r["id"] for r in records}, {"dse-mc-2020-1", "dse-lq-2020-q1", qb_id})
            for record in records:
                self.assertTrue(record["crop"]["exists"])
                if record["kind"] == "lq":
                    self.assertTrue(record["answer_crop"]["exists"])


if __name__ == "__main__":
    unittest.main()
