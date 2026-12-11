"""End-to-end checks on the tracked question-bank data.

These read only tracked files (`metadata/qb`, `metadata/pointers`,
`metadata/qb-catalog` and the shipped `paper2notes/notes/qb` pages), so they run on
a fresh clone with no pipeline run, no DOCX corpus and no third-party package.
They pin the contract the QB harness promises: the staging index, the bank census
and the shipped pages load the same records, every crop the pages reference exists,
and every answer pointer resolves to a real item and a cataloged answer file.
"""
from __future__ import annotations

import copy
import hashlib
import json
import re
import sys
import tempfile
import unittest
import zipfile
from xml.sax.saxutils import escape
from collections import Counter
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
REPO = ROOT.parent
STAGING = ROOT / "metadata" / "qb-catalog"
NOTES = REPO / "paper2notes" / "notes" / "qb"
sys.path.insert(0, str(ROOT / "scripts"))

import pointers  # noqa: E402
import qb_items  # noqa: E402

SHIPPED_DATA = (
    "dse_mc.json",
    "dse_lq.json",
    "dse_sections.json",
    "qb_book5.json",
    "qb_503.json",
    "qb_banks.json",
    "qb_deployed.json",
    "qb_full_index.json",
    "qb_index.json",
    "qb_manifest.json",
)
# Shipped files that must reference at least one crop.
CROPPED_DATA = ("dse_mc.json", "dse_lq.json", "qb_book5.json", "qb_503.json")


def load(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def strings(node):
    if isinstance(node, dict):
        for value in node.values():
            yield from strings(value)
    elif isinstance(node, list):
        for value in node:
            yield from strings(value)
    elif isinstance(node, str):
        yield node


class QbStagingTests(unittest.TestCase):
    """The catalog is the item universe the pointer store resolves against."""

    @classmethod
    def setUpClass(cls) -> None:
        cls.index = load(STAGING / "qb" / "items" / "index.json")
        cls.rows = cls.index["items"]
        cls.banks = load(ROOT / "metadata" / "qb" / "banks.json")["banks_detail"]

    def test_index_total_matches_its_rows(self) -> None:
        self.assertEqual(self.index["total"], len(self.rows))
        self.assertEqual(len({row["id"] for row in self.rows}), len(self.rows))

    def test_bank_census_agrees_with_the_staged_index(self) -> None:
        counts = Counter(row["bank"] for row in self.rows)
        for bank in self.banks:
            with self.subTest(bank=bank["id"]):
                self.assertEqual(counts[bank["id"]], bank["expected_items"])
        self.assertEqual(sum(counts.values()), load(ROOT / "metadata" / "qb" / "banks.json")["total_items"])

    def test_per_bank_records_are_the_index_rows(self) -> None:
        by_bank: dict[str, set[str]] = {}
        for path in sorted((STAGING / "qb" / "items").glob("QB_*.json")):
            payload = load(path)
            by_bank[path.stem] = {item["id"] for item in payload["items"]}
            self.assertEqual(payload["count"], len(payload["items"]))
        indexed: dict[str, set[str]] = {}
        for row in self.rows:
            indexed.setdefault(row["bank"], set()).add(row["id"])
        self.assertEqual(by_bank, indexed)

    def test_crop_inventory_is_well_formed(self) -> None:
        inventory = pointers.load_crop_inventory()
        for path, digest in inventory.items():
            with self.subTest(path=path):
                self.assertIn(path.split("/", 1)[0], {"qb", "dse-mc", "dse-lq"})
                self.assertNotIn("..", path.split("/"))
                self.assertTrue(path.endswith((".png", ".webp")))
                self.assertRegex(digest, r"^[0-9a-f]{64}$")

    def test_has_crop_flag_matches_the_staged_crops(self) -> None:
        inventory = pointers.load_crop_inventory()
        for row in self.rows:
            with self.subTest(item=row["id"]):
                self.assertEqual(row["has_crop"], f"qb/crops/{row['id']}.png" in inventory)

    def test_answer_crops_sit_beside_their_question_crop(self) -> None:
        inventory = pointers.load_crop_inventory()
        for path in inventory:
            if path.startswith("qb/crops/") and path.endswith(".ans.png"):
                with self.subTest(item=path):
                    self.assertIn(path.removesuffix(".ans.png") + ".png", inventory)

    def test_recovered_qb_pair_is_private(self) -> None:
        item = catalog_record("PHY15013104")
        inventory = pointers.load_crop_inventory()
        self.assertEqual(len(item["images"]["stem"]), 1)
        self.assertEqual(len(item["images"]["answer"]), 1)
        self.assertTrue(item["sources"][0]["pages"])
        self.assertNotIn("anchor not found", item["warnings"])
        approved = load(REPO / "paper2notes/assets/public-crops.manifest.json")["assets"]
        approved_hashes = {asset["sha256"] for asset in approved}
        for path in item["images"]["stem"] + item["images"]["answer"]:
            self.assertNotIn(inventory[f"qb/{path}"], approved_hashes)
        self.assertIn(item["id"], pointers.resolve_store("qb"))


def qb_record(
    code: str,
    *,
    stems: tuple[str, ...] = (),
    ocr: str = "",
    pages: tuple[int, ...] = (),
    bbox: list[float] | None = None,
    warnings: tuple[str, ...] = (),
    status: str = "present",
    key: str | None = None,
) -> dict:
    return {
        "id": code,
        "stem": {"ocr": ocr},
        "images": {"stem": list(stems), "answer": []},
        "sources": [
            {
                "file": f"{code}/1_ch01_LQ_e.docx",
                "sha256": "0" * 64,
                "pdf": f"qb-pdf/{code}/1_ch01_LQ_e.pdf",
                "pages": list(pages),
                "bbox_pt": bbox,
                "origin": "libreoffice",
            }
        ],
        "answer": {
            "status": status,
            "key": key,
            "worked": "",
            "marking": [],
            "source": None,
        },
        "warnings": list(warnings),
    }


def catalog_record(item_id: str) -> dict:
    for bank_file in sorted((STAGING / "qb" / "items").glob("QB_*.json")):
        for item in load(bank_file)["items"]:
            if item["id"] == item_id:
                return copy.deepcopy(item)
    raise AssertionError(f"{item_id} not in the tracked catalog")


def qb_index_row(code: str, *, has_crop: bool, status: str = "present") -> dict:
    return {"id": code, "has_crop": has_crop, "status": status}


def publish_to_catalog(
    tmp: Path,
    catalogued: list[dict],
    catalogued_rows: list[dict],
    fresh: list[dict],
    fresh_rows: list[dict],
    *,
    unstaged_crops: set[str],
    unstaged_ocr: set[str],
) -> tuple[list[dict], list[dict]]:
    catalog = tmp / "items"
    catalog.mkdir()
    (catalog / "QB_101.json").write_text(
        json.dumps({"bank": "QB_101", "items": catalogued}), encoding="utf-8"
    )
    (catalog / "index.json").write_text(
        json.dumps(
            {
                "generated_at": "old",
                "total": len(catalogued_rows),
                "tool_versions": {},
                "items": catalogued_rows,
            }
        ),
        encoding="utf-8",
    )
    fresh_bank = tmp / "QB_101.json"
    fresh_bank.write_text(
        json.dumps({"bank": "QB_101", "items": fresh}), encoding="utf-8"
    )
    payload = {
        "generated_at": "new",
        "total": len(fresh_rows),
        "tool_versions": {},
        "items": fresh_rows,
    }
    with mock.patch.object(qb_items, "CATALOG_ITEMS", catalog):
        qb_items.publish_catalog(
            [fresh_bank],
            payload,
            unstaged_crops=unstaged_crops,
            unstaged_ocr=unstaged_ocr,
        )
    return load(catalog / "QB_101.json")["items"], load(catalog / "index.json")["items"]


class QbCatalogPublishTests(unittest.TestCase):
    def test_partial_bank_publish_keeps_other_catalog_records(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            catalog = Path(tmp) / "items"
            catalog.mkdir()
            old_bank = {"bank": "QB_101", "count": 1, "items": [qb_record("PHY1110101")]}
            (catalog / "QB_101.json").write_text(json.dumps(old_bank), encoding="utf-8")
            (catalog / "index.json").write_text(
                json.dumps(
                    {
                        "generated_at": "old",
                        "total": 1,
                        "tool_versions": {},
                        "items": [{"id": "PHY1110101", "has_crop": True}],
                    }
                ),
                encoding="utf-8",
            )
            bank = Path(tmp) / "QB_102.json"
            new_bank = {"bank": "QB_102", "count": 1, "items": [qb_record("PHY1210101")]}
            bank.write_text(json.dumps(new_bank), encoding="utf-8")
            payload = {
                "generated_at": "new",
                "total": 1,
                "tool_versions": {},
                "items": [{"id": "PHY1210101", "has_crop": True}],
            }
            with mock.patch.object(qb_items, "CATALOG_ITEMS", catalog):
                qb_items.publish_catalog(
                    [bank], payload, unstaged_crops=set(), unstaged_ocr=set()
                )
            index = load(catalog / "index.json")
            self.assertEqual(load(catalog / "QB_101.json"), old_bank)
            self.assertEqual(load(catalog / "QB_102.json"), new_bank)
        self.assertEqual(index["total"], 2)
        self.assertEqual([entry["id"] for entry in index["items"]], ["PHY1110101", "PHY1210101"])
        self.assertEqual(index["generated_at"], "new")

    def test_partial_regeneration_preserves_missing_items_in_the_same_bank(self) -> None:
        # A missing or failed DOCX may leave only one item available for a bank.
        # The retained bank record and the retained index must describe the same IDs.
        original = load(STAGING / "qb" / "items" / "QB_101.json")
        prior_items = original["items"][:2]
        by_id = {
            row["id"]: row for row in load(STAGING / "qb" / "items" / "index.json")["items"]
        }
        prior_rows = [by_id[item["id"]] for item in prior_items]
        fresh = copy.deepcopy(prior_items[0])
        fresh["stem"]["ocr"] = "newly regenerated OCR"
        fresh["answer"]["status"] = "present"
        fresh_row = {**prior_rows[0], "status": "present"}
        with tempfile.TemporaryDirectory() as tmp:
            items, rows = publish_to_catalog(
                Path(tmp), prior_items, prior_rows, [fresh], [fresh_row],
                unstaged_crops=set(), unstaged_ocr=set(),
            )
            published_bank = load(Path(tmp) / "items" / "QB_101.json")
            published_index = load(Path(tmp) / "items" / "index.json")
        self.assertEqual({item["id"]: item for item in items}, {
            fresh["id"]: fresh, prior_items[1]["id"]: prior_items[1],
        })
        self.assertEqual({row["id"]: row for row in rows}, {
            fresh_row["id"]: fresh_row, prior_rows[1]["id"]: prior_rows[1],
        })
        self.assertEqual(published_bank["count"], 2)
        self.assertEqual(published_index["total"], 2)

    def test_publish_keeps_catalogued_crop_provenance_and_ocr_without_pdf(self) -> None:
        catalogued = qb_record(
            "PHY1110101",
            stems=("crops/PHY1110101.png",),
            ocr="catalogued ocr text",
            pages=(2,),
            bbox=[1.0, 2.0, 3.0, 4.0],
            warnings=("crop_multi_page",),
        )
        fresh = qb_record("PHY1110101", warnings=("equation_heavy",))
        with tempfile.TemporaryDirectory() as tmp:
            items, rows = publish_to_catalog(
                Path(tmp),
                [catalogued],
                [qb_index_row("PHY1110101", has_crop=True)],
                [fresh],
                [qb_index_row("PHY1110101", has_crop=False)],
                unstaged_crops={"PHY1110101"},
                unstaged_ocr={"PHY1110101"},
            )
        self.assertEqual(items[0]["images"], catalogued["images"])
        self.assertEqual(items[0]["stem"]["ocr"], "catalogued ocr text")
        self.assertEqual(items[0]["sources"][0]["pages"], [2])
        self.assertEqual(items[0]["sources"][0]["bbox_pt"], [1.0, 2.0, 3.0, 4.0])
        self.assertEqual(items[0]["warnings"], ["equation_heavy", "crop_multi_page"])
        self.assertEqual(rows[0]["has_crop"], True)

    def test_publish_restores_only_items_whose_inputs_were_absent(self) -> None:
        catalogued = [
            qb_record(
                "PHY1110101",
                stems=("crops/PHY1110101.png",),
                pages=(2,),
                bbox=[1.0, 2.0, 3.0, 4.0],
                warnings=("crop_multi_page",),
            ),
            qb_record(
                "PHY1210101",
                stems=("crops/PHY1210101.png",),
                pages=(4,),
                bbox=[5.0, 6.0, 7.0, 8.0],
                warnings=("crop_multi_page",),
            ),
        ]
        fresh = [
            qb_record("PHY1110101"),
            qb_record(
                "PHY1210101",
                stems=("crops/PHY1210101.png",),
                pages=(9,),
                bbox=[1.0, 1.0, 2.0, 2.0],
            ),
        ]
        fresh_rows = [
            qb_index_row("PHY1110101", has_crop=False),
            qb_index_row("PHY1210101", has_crop=True),
        ]
        with tempfile.TemporaryDirectory() as tmp:
            items, rows = publish_to_catalog(
                Path(tmp),
                catalogued,
                [
                    qb_index_row("PHY1110101", has_crop=True),
                    qb_index_row("PHY1210101", has_crop=True),
                ],
                fresh,
                fresh_rows,
                unstaged_crops={"PHY1110101"},
                unstaged_ocr={"PHY1110101"},
            )
        by_id = {item["id"]: item for item in items}
        self.assertEqual(by_id["PHY1110101"]["sources"][0]["pages"], [2])
        self.assertEqual(by_id["PHY1110101"]["warnings"], ["crop_multi_page"])
        self.assertEqual(by_id["PHY1210101"]["sources"][0]["pages"], [9])
        self.assertEqual(by_id["PHY1210101"]["sources"][0]["bbox_pt"], [1.0, 1.0, 2.0, 2.0])
        self.assertEqual(by_id["PHY1210101"]["warnings"], [])
        rows_by_id = {row["id"]: row for row in rows}
        self.assertEqual(rows_by_id["PHY1110101"]["has_crop"], True)
        self.assertEqual(rows_by_id["PHY1210101"]["has_crop"], True)

    def test_publish_keeps_pdf_only_answer_when_its_source_is_absent(self) -> None:
        catalogued = [
            qb_record("PHY1110101", status="from-pdf", key="C", warnings=("from_pdf_key",)),
            qb_record("PHY1210101", status="from-pdf", key="A", warnings=("from_pdf_key",)),
        ]
        fresh = [
            qb_record("PHY1110101", status="missing", warnings=("key_missing",)),
            qb_record("PHY1210101", status="present", key="B"),
        ]
        with tempfile.TemporaryDirectory() as tmp:
            items, rows = publish_to_catalog(
                Path(tmp),
                catalogued,
                [
                    qb_index_row("PHY1110101", has_crop=False, status="from-pdf"),
                    qb_index_row("PHY1210101", has_crop=False, status="from-pdf"),
                ],
                fresh,
                [
                    qb_index_row("PHY1110101", has_crop=False, status="missing"),
                    qb_index_row("PHY1210101", has_crop=False),
                ],
                unstaged_crops=set(),
                unstaged_ocr=set(),
            )
        by_id = {item["id"]: item for item in items}
        self.assertEqual(by_id["PHY1110101"]["answer"], catalogued[0]["answer"])
        self.assertEqual(by_id["PHY1110101"]["warnings"], ["from_pdf_key"])
        self.assertEqual(by_id["PHY1210101"]["answer"]["status"], "present")
        self.assertEqual(by_id["PHY1210101"]["answer"]["key"], "B")
        rows_by_id = {row["id"]: row for row in rows}
        self.assertEqual(rows_by_id["PHY1110101"]["status"], "from-pdf")
        self.assertEqual(rows_by_id["PHY1210101"]["status"], "present")

    def test_publish_keeps_only_crop_warnings_for_unstaged_crops(self) -> None:
        catalogued = qb_record(
            "PHY1110101",
            stems=("crops/PHY1110101.png",),
            pages=(2,),
            bbox=[1.0, 2.0, 3.0, 4.0],
            warnings=("crop_multi_page", "equation_heavy", "key_missing"),
        )
        fresh = qb_record("PHY1110101")
        with tempfile.TemporaryDirectory() as tmp:
            items, _ = publish_to_catalog(
                Path(tmp),
                [catalogued],
                [qb_index_row("PHY1110101", has_crop=True)],
                [fresh],
                [qb_index_row("PHY1110101", has_crop=False)],
                unstaged_crops={"PHY1110101"},
                unstaged_ocr={"PHY1110101"},
            )
        self.assertEqual(items[0]["warnings"], ["crop_multi_page"])

    def test_publish_uses_the_real_catalog_record_shape(self) -> None:
        index = load(STAGING / "qb" / "items" / "index.json")
        missing_id = next(row["id"] for row in index["items"] if row["status"] == "missing")
        catalogued = catalog_record(missing_id)
        self.assertNotIn("warnings", catalogued["answer"])
        catalogued["images"] = {"stem": [f"crops/{missing_id}.png"], "answer": []}
        catalogued["sources"][0]["pages"] = [3]
        catalogued["sources"][0]["bbox_pt"] = [1.0, 2.0, 3.0, 4.0]
        catalogued["warnings"] = ["crop_multi_page", "key_missing"]
        fresh = copy.deepcopy(catalogued)
        fresh["answer"] = {
            "status": "present",
            "key": "C",
            "worked": "",
            "marking": [],
            "source": "QB_101/1_ch01_MC_e.docx",
        }
        fresh["images"] = {"stem": [], "answer": []}
        fresh["sources"][0]["pages"] = []
        fresh["sources"][0]["bbox_pt"] = None
        fresh["warnings"] = []
        with tempfile.TemporaryDirectory() as tmp:
            items, rows = publish_to_catalog(
                Path(tmp),
                [catalogued],
                [qb_index_row(missing_id, has_crop=True, status="missing")],
                [fresh],
                [qb_index_row(missing_id, has_crop=False)],
                unstaged_crops={missing_id},
                unstaged_ocr={missing_id},
            )
        item = items[0]
        self.assertEqual(item["answer"], fresh["answer"])
        self.assertEqual(item["warnings"], ["crop_multi_page"])
        self.assertEqual(item["sources"][0]["pages"], [3])
        self.assertEqual(item["sources"][0]["bbox_pt"], [1.0, 2.0, 3.0, 4.0])
        self.assertEqual(item["images"]["stem"], [f"crops/{missing_id}.png"])
        self.assertEqual(rows[0]["has_crop"], True)
        self.assertEqual(rows[0]["status"], "present")

    def test_staged_run_without_a_crop_records_the_missing_crop(self) -> None:
        catalogued = qb_record(
            "PHY1110101",
            stems=("crops/PHY1110101.png",),
            ocr="catalogued ocr text",
            pages=(2,),
            bbox=[1.0, 2.0, 3.0, 4.0],
            warnings=("crop_multi_page",),
        )
        fresh = qb_record("PHY1110101", ocr="fresh ocr", warnings=("anchor not found",))
        with tempfile.TemporaryDirectory() as tmp:
            items, rows = publish_to_catalog(
                Path(tmp),
                [catalogued],
                [qb_index_row("PHY1110101", has_crop=True)],
                [fresh],
                [qb_index_row("PHY1110101", has_crop=False)],
                unstaged_crops=set(),
                unstaged_ocr=set(),
            )
        self.assertEqual(items[0]["images"]["stem"], [])
        self.assertEqual(items[0]["stem"]["ocr"], "fresh ocr")
        self.assertEqual(items[0]["sources"][0]["pages"], [])
        self.assertEqual(items[0]["sources"][0]["bbox_pt"], None)
        self.assertEqual(items[0]["warnings"], ["anchor not found"])
        self.assertEqual(rows[0]["has_crop"], False)

    def test_clear_staged_crops_keeps_crops_when_the_source_pdf_is_absent(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            crop_dir = Path(tmp)
            stem = crop_dir / "PHY1110101.png"
            answer = crop_dir / "PHY1110101.ans.png"
            stem.write_bytes(b"stem")
            answer.write_bytes(b"answer")
            removed: list[Path] = []
            qb_items.clear_staged_crops("PHY1110101", crop_dir, None, removed)
            self.assertEqual(removed, [])
            self.assertTrue(stem.is_file())
            self.assertTrue(answer.is_file())

            source = Path(tmp) / "pdf" / "1_ch01_LQ_e.pdf"
            source.parent.mkdir()
            source.write_bytes(b"pdf")
            qb_items.clear_staged_crops("PHY1110101", crop_dir, source, removed)
            self.assertEqual(removed, [stem, answer])
            self.assertFalse(stem.exists())
            self.assertFalse(answer.exists())

            # A fresh copy has no local crops yet, but still has their fingerprints.
            removed.clear()
            qb_items.clear_staged_crops("PHY1110101", crop_dir, source, removed)
            self.assertEqual(removed, [stem, answer])


class StagingModeTests(unittest.TestCase):
    def staging_paths(self, root: Path) -> tuple[Path, Path]:
        return root / "qb-web-ui-staging" / "qb" / "items", root / "qb-web-ui-staging" / "qb" / "crops"

    def test_both_staging_paths_accept_the_run(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            items, crops = self.staging_paths(root)
            with (
                mock.patch.object(qb_items, "STAGING_ROOT", root / "qb-web-ui-staging"),
                mock.patch.object(qb_items, "STAGING_ITEMS", items),
            ):
                self.assertTrue(qb_items.staging_mode(items, crops))

    def test_half_staging_paths_are_rejected(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            items, crops = self.staging_paths(root)
            local_items = root / "qb-pdf" / "items"
            local_crops = root / "qb-pdf" / "crops"
            with (
                mock.patch.object(qb_items, "STAGING_ROOT", root / "qb-web-ui-staging"),
                mock.patch.object(qb_items, "STAGING_ITEMS", items),
            ):
                with self.assertRaises(SystemExit):
                    qb_items.staging_mode(items, local_crops)
                with self.assertRaises(SystemExit):
                    qb_items.staging_mode(local_items, crops)
                with self.assertRaises(SystemExit):
                    qb_items.staging_mode(items, crops.with_name("preview"))
                self.assertFalse(qb_items.staging_mode(local_items, local_crops))

    def test_main_rejects_noncanonical_staging_options_before_writing(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            items, crops = self.staging_paths(root)
            local_items = root / "qb-pdf" / "items"
            local_crops = root / "qb-pdf" / "crops"
            with (
                mock.patch.object(qb_items, "STAGING_ROOT", root / "qb-web-ui-staging"),
                mock.patch.object(qb_items, "STAGING_ITEMS", items),
            ):
                for out, crop_dir in (
                    (items, local_crops), (local_items, crops),
                    (items, crops.with_name("preview")),
                    (items.with_name("preview-items"), crops),
                    (items.with_name("preview-items"), crops.with_name("preview")),
                ):
                    with self.subTest(out=out, crop_dir=crop_dir), mock.patch.object(
                        sys, "argv", ["qb_items.py", "--out", str(out), "--crop-dir", str(crop_dir)]
                    ):
                        with self.assertRaisesRegex(SystemExit, "Publish the tracked QB catalog only together"):
                            qb_items.main()
                    self.assertFalse(out.exists())
                    self.assertFalse(crop_dir.exists())

    def test_main_publishes_catalog_and_actual_crop_hashes_when_both_paths_match(self) -> None:
        import pymupdf

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            staging = root / "qb-web-ui-staging"
            items, crops = self.staging_paths(root)
            catalog = root / "metadata" / "qb-catalog"
            catalog_items = catalog / "qb" / "items"
            catalog_items.mkdir(parents=True)
            (catalog_items / "index.json").write_text(
                json.dumps({"generated_at": "old", "total": 0, "tool_versions": {}, "items": []}),
                encoding="utf-8",
            )
            (catalog / "crop-sha256.json").write_text("{}", encoding="utf-8")
            qb_root = root / "qb"
            pdf_root = root / "qb-pdf"
            code = "PHY1110101"
            bank = "QB_101"
            source = qb_root / bank / "1_ch01_MC_e.docx"
            source.parent.mkdir(parents=True)
            question = f"<code={code}><lvl=easy><part=core><type=mc><mark=1><bk=1><ch=01><content>"
            with zipfile.ZipFile(source, "w") as docx:
                text = escape(question + "A sample question. -- ans -- B -- ans end -- <end>")
                docx.writestr("word/document.xml", f'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:p><w:r><w:t>{text}</w:t></w:r></w:p></w:document>')
            pdf = pdf_root / bank / "1_ch01_MC_e.pdf"
            pdf.parent.mkdir(parents=True)
            with pymupdf.open() as doc:
                page = doc.new_page(width=320, height=240)
                page.insert_text((20, 25), f"<code={code}>")
                page.insert_text((20, 45), "A sample question.")
                page.insert_text((20, 90), "-- ans --")
                page.insert_text((20, 110), "B")
                doc.save(pdf)
            with (
                mock.patch.object(qb_items, "STAGING_ROOT", staging),
                mock.patch.object(qb_items, "STAGING_ITEMS", items),
                mock.patch.object(qb_items, "CATALOG_ITEMS", catalog_items),
                mock.patch.object(pointers, "CATALOG", catalog),
                mock.patch.object(pointers, "STAGING_ROOT", staging),
                mock.patch.object(qb_items, "tool_versions", return_value={}),
                mock.patch.object(qb_items, "load_source_manifest_info", return_value=None),
                mock.patch.object(
                    sys,
                    "argv",
                    [
                        "qb_items.py",
                        "--qb-root",
                        str(qb_root),
                        "--pdf-root",
                        str(pdf_root),
                        "--out",
                        str(items),
                        "--crop-dir",
                        str(crops),
                    ],
                ),
            ):
                qb_items.main()
            published = load(catalog_items / "index.json")
            self.assertEqual(published["total"], 1)
            self.assertEqual(published["items"][0]["id"], code)
            self.assertTrue(published["items"][0]["has_crop"])
            self.assertEqual(load(items / "index.json"), published)
            record = load(catalog_items / f"{bank}.json")["items"][0]
            self.assertEqual(record["images"], {"stem": [f"crops/{code}.png"], "answer": [f"crops/{code}.ans.png"]})
            expected = {f"qb/crops/{name}": hashlib.sha256((crops / name).read_bytes()).hexdigest()
                        for name in (f"{code}.png", f"{code}.ans.png")}
            self.assertEqual(load(catalog / "crop-sha256.json"), expected)


class AnswerPointerTests(unittest.TestCase):
    """Every resolved pointer names a real item and a real answer artifact."""

    def test_check_passes_on_the_tracked_stores(self) -> None:
        self.assertEqual(pointers.check(), [])

    def test_resolved_pointers_resolve_to_cataloged_answer_files(self) -> None:
        inventory = pointers.load_crop_inventory()
        for corpus in pointers.CORPORA:
            resolved = pointers.resolve_store(corpus)
            with self.subTest(corpus=corpus):
                self.assertTrue(resolved)
                for item_id, pointer in resolved.items():
                    target = pointer["target"]["path"]
                    if target.startswith(pointers.GENERATED_ROOTS):
                        continue
                    with self.subTest(item=item_id):
                        if target.startswith(f"{pointers.STAGING_REL}/"):
                            self.assertIn(target.removeprefix(f"{pointers.STAGING_REL}/"), inventory)
                        else:
                            self.assertTrue((ROOT / target).is_file())
                        self.assertEqual(pointers.validate_pointer(pointer, "p"), [])

    def test_every_staged_answer_crop_becomes_a_pointer(self) -> None:
        for corpus in pointers.CORPORA:
            with self.subTest(corpus=corpus):
                resolved = pointers.resolve_store(corpus)
                derived = {pointer["item_id"] for pointer in pointers.derived_pointers(corpus)}
                for item_id in derived:
                    self.assertIn(item_id, resolved)
                self.assertGreater(len(derived), 0)

    def test_coverage_reports_the_staged_items(self) -> None:
        for corpus in pointers.CORPORA:
            with self.subTest(corpus=corpus):
                items = pointers.load_items(corpus)
                report = pointers.coverage(items, pointers.resolve_store(corpus))
                self.assertEqual(report["all"]["total"], sum(1 for item in items if item["in_scope"]))
                self.assertGreater(report["all"]["covered"], 0)


class ShippedPageTests(unittest.TestCase):
    """The shipped QB pages load the same records with no missing file."""

    def test_index_fetches_resolve(self) -> None:
        html = (NOTES / "index.html").read_text(encoding="utf-8")
        markup = re.sub(r"<script\b[\s\S]*?</script>", "", html)
        targets = set(re.findall(r'fetchJSON\("([^"]+)"\)', markup))
        targets |= set(re.findall(r'(?:href|src)="([^"#:]+)"', markup))
        self.assertTrue(targets)
        for target in sorted(targets):
            if target.startswith(("http", "//", "data:")):
                continue
            with self.subTest(target=target):
                self.assertTrue((NOTES / target).exists(), f"{target} 404s from notes/qb/index.html")

    def test_every_shipped_crop_reference_exists(self) -> None:
        # The website manifest records approved build-time downloads. Newly
        # tracked published crops may still be on disk outside that manifest.
        manifest = REPO / "paper2notes" / "assets" / "public-crops.manifest.json"
        published = {asset["path"] for asset in load(manifest)["assets"]} if manifest.is_file() else set()
        for name in SHIPPED_DATA:
            path = NOTES / "data" / name
            with self.subTest(data=name):
                refs = [value for value in strings(load(path)) if value.endswith((".png", ".webp", ".jpg", ".svg"))]
                if name in CROPPED_DATA:
                    self.assertTrue(refs, f"{name} references no crops")
                for ref in refs:
                    crop = NOTES / ref
                    if not crop.is_file() and crop.relative_to(REPO).as_posix() not in published:
                        self.fail(f"{name} references {ref}, absent from disk and the approved website manifest")

    def test_shipped_qb_index_matches_the_staged_index(self) -> None:
        shipped = load(NOTES / "data" / "qb_full_index.json")
        staged = load(STAGING / "qb" / "items" / "index.json")
        self.assertEqual(shipped["total"], staged["total"])
        fields = ("id", "bank", "book", "chapter", "type", "level", "part", "marks", "status")
        self.assertEqual(
            [{key: row[key] for key in fields} for row in shipped["items"]],
            [{key: row[key] for key in fields} for row in staged["items"]],
        )
        # Private repairs do not change the shipped index's availability flags.
        for published, private in zip(shipped["items"], staged["items"]):
            with self.subTest(item=published["id"]):
                if published["has_crop"]:
                    self.assertTrue(private["has_crop"])

    def test_shipped_book5_items_match_the_staged_banks(self) -> None:
        shipped = load(NOTES / "data" / "qb_book5.json")["items"]
        staged = {
            row["id"]
            for row in load(STAGING / "qb" / "items" / "index.json")["items"]
            if str(row["book"]) == "5"
        }
        self.assertEqual({item["id"] for item in shipped}, staged)
        counts = Counter(item["bank"] for item in shipped)
        for bank in load(NOTES / "data" / "qb_banks.json")["banks"]:
            if str(bank["book"]) != "5":
                continue
            with self.subTest(bank=bank["bank"]):
                self.assertEqual(counts[bank["bank"]], bank["expectedItems"])

    def test_shipped_dse_records_match_the_staged_indexes(self) -> None:
        # The shipped page stores the raw id ("2012-1"); the harness item space
        # prefixes it with the paper ("dse-mc-2012-1"), as pointers.load_items does.
        staged = {item["id"]: item for item in pointers.load_items("dse")}
        pairs = (
            ("dse-mc-", load(NOTES / "data" / "dse_mc.json")["items"]),
            ("dse-lq-", load(NOTES / "data" / "dse_lq.json")["items"]),
        )
        for prefix, shipped in pairs:
            ids = {f"{prefix}{item['id']}" for item in shipped}
            staged_paper = {item_id for item_id in staged if item_id.startswith(prefix)}
            with self.subTest(records=len(shipped)):
                self.assertEqual(ids, staged_paper)
                for item in shipped:
                    if not item["hasCrop"]:
                        continue
                    private = staged[f"{prefix}{item['id']}"]
                    with self.subTest(item=private["id"]):
                        if prefix == "dse-mc-":
                            self.assertTrue(private["image"]["pngExists"] or private["image"]["webpExists"])
                        else:
                            self.assertTrue(private["crop_exists"])

    def test_shipped_records_without_crops_have_no_image(self) -> None:
        for name in ("dse_mc.json", "dse_lq.json"):
            for item in load(NOTES / "data" / name)["items"]:
                with self.subTest(item=item["id"]):
                    self.assertEqual(bool(item.get("image")), bool(item["hasCrop"]))


if __name__ == "__main__":
    unittest.main()