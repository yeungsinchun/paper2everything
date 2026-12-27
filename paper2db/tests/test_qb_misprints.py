"""Publisher scans stay readable: nothing printed over or dropped, no catalog tags.

Source: PHY11023109's question scan showed the previous answer printed over it,
and catalog tags across the top. The check of all nine books then found the same
split-table fault dropping PHY15013104's tag and six of PHY18023106's ten marks.
Line positions below are measured on the damaged and repaired pages of the first
source; the words are neutral stand-ins.
"""
from __future__ import annotations

import hashlib
import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock
from xml.sax.saxutils import escape

import pymupdf
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import pointers  # noqa: E402
import qb_convert  # noqa: E402
import qb_items  # noqa: E402

PREVIOUS, ITEM = "PHY11023108", "PHY11023109"
TAGS = "<lvl=dif><part=core><type=lq><mark=10><bk=1><ch=02><content>"
WORDML = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
RED, BLACK = (1, 0, 0), (0, 0, 0)

# (x, baseline, size, text)
PREVIOUS_ANSWER = [
    (107.3, 277.6, 11, "end of the earlier step."),
    (82.9, 292.3, 11, "(iii)"),
    (107.3, 292.3, 11, "The earlier answer part three."),
    (82.8, 306.9, 11, "The earlier answer part four."),
    (56.0, 349.8, 10, "-- ans end --"),
]
OVERPRINTED = PREVIOUS_ANSWER + [
    (51.2, 298.1, 11, f"<code={ITEM}>"),
    (51.2, 310.7, 11, TAGS),
    (76.9, 324.3, 12, "A designer plans a room beside the house."),
    (76.9, 305.4, 12, "On a bright day the room is warmer."),
]
OWN_PAGE = [
    (51.2, 81.8, 11, f"<code={ITEM}>"),
    (51.2, 94.5, 11, TAGS),
    (76.9, 108.0, 12, "A designer plans a room beside the house."),
    (76.9, 123.1, 12, "It has two gaps in the wall."),
]


# The item's own page once its answer is printed too, and the ways a split table drops part of it.
ANSWER = [
    (56.0, 142.0, 10, "-- ans --"),
    (82.8, 156.0, 11, "The gaps let air move."),
    (520.0, 156.0, 11, "1A"),
    (82.8, 170.0, 11, "The warm air rises."),
    (520.0, 170.0, 11, "1M"),
    (56.0, 184.0, 10, "-- ans end --"),
]
COMPLETE = OWN_PAGE + ANSWER
WITHOUT_TAG = [line for line in COMPLETE if ITEM not in line[3]]
WITHOUT_LAST_MARK = [line for line in COMPLETE if line[3] not in ("The warm air rises.", "1M")]


def write_pdf(path: Path, *pages: list[tuple]) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    with pymupdf.open() as doc:
        for lines in pages:
            page = doc.new_page(width=595, height=842)
            for x, baseline, size, text, *color in lines:
                page.insert_text((x, baseline), text, fontsize=size, fontname="tiro", color=color[0] if color else BLACK)
        doc.save(path)
    return path


def paragraph(*runs: str, properties: str = "") -> str:
    return f"<w:p>{properties}" + "".join(f'<w:r><w:t xml:space="preserve">{escape(run)}</w:t></w:r>' for run in runs) + "</w:p>"


def write_docx(path: Path, *paragraphs: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w") as docx:
        docx.writestr("word/document.xml", f'<w:document xmlns:w="{WORDML}"><w:body>{"".join(paragraphs)}</w:body></w:document>')
    return path


def document_xml(path: Path) -> str:
    with zipfile.ZipFile(path) as docx:
        return docx.read("word/document.xml").decode()


STYLED = '<w:pPr><w:pStyle w:val="Code"/><w:spacing w:after="0"/></w:pPr>'
# Word stores this item's tag in three runs.
SOURCE = (
    paragraph("Earlier question."),
    paragraph("-- ans end --"),
    paragraph("<code=", ITEM, ">", properties=STYLED),
    paragraph(f"{TAGS}A designer plans a room beside the house. -- ans --"),
    paragraph("The gaps let air move. 1A"),
    paragraph("The warm air rises. 1M"),
    paragraph("-- ans end --"),
)
SOURCE_WITH_BREAK = (
    *SOURCE[:2],
    paragraph("<code=", ITEM, ">", properties=STYLED.replace("<w:spacing", "<w:pageBreakBefore/><w:spacing")),
    *SOURCE[3:],
)


class SplitTableTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.tmp = Path(folder.name).resolve()

    def convert(self, *layouts: list[list[tuple]]) -> tuple[dict, Path, list[str]]:
        """Run convert_one with LibreOffice standing in as a printer of these layouts."""
        docx = write_docx(self.tmp / "qb/QB_102/1_ch02_LQ_e.docx", *SOURCE)
        out = self.tmp / "pdf/1_ch02_LQ_e.pdf"
        seen: list[str] = []

        def print_next(source: Path, pdf: Path, _profile: Path) -> tuple[bool, str]:
            write_pdf(pdf, *layouts[len(seen)])
            seen.append(document_xml(source))
            return True, "converted"

        with mock.patch.object(qb_convert, "convert_with_libreoffice", print_next):
            return qb_convert.convert_one(docx, out, self.tmp / "qb", self.tmp), out, seen

    def test_each_way_a_split_table_damages_an_item_is_reported(self) -> None:
        docx = write_docx(self.tmp / "source.docx", *SOURCE)
        for name, page, expected in (
            ("printed over the previous answer", OVERPRINTED + ANSWER, [ITEM]),
            ("tag dropped", WITHOUT_TAG, [ITEM]),
            ("one of two marks dropped", WITHOUT_LAST_MARK, [ITEM]),
            ("complete", COMPLETE, []),
        ):
            with self.subTest(name):
                self.assertEqual(qb_convert.misprinted_items(write_pdf(self.tmp / "page.pdf", PREVIOUS_ANSWER, page), docx), expected)

    def test_a_damaged_item_is_converted_again_on_its_own_page(self) -> None:
        result, out, seen = self.convert([OVERPRINTED], [PREVIOUS_ANSWER, COMPLETE])
        body = '<w:document xmlns:w="%s"><w:body>%s</w:body></w:document>'
        self.assertEqual(seen, [body % (WORDML, "".join(SOURCE)), body % (WORDML, "".join(SOURCE_WITH_BREAK))])
        self.assertTrue(result["ok"])
        self.assertEqual(result["items_moved_to_new_page"], [ITEM])
        self.assertEqual(result["pages"], 2)
        self.assertTrue(out.is_file())

    def test_an_item_still_damaged_on_its_own_page_yields_no_pdf(self) -> None:
        result, out, seen = self.convert([OVERPRINTED], [PREVIOUS_ANSWER, WITHOUT_LAST_MARK])
        self.assertEqual(len(seen), 2)
        self.assertFalse(result["ok"])
        self.assertIn(ITEM, result["log"])
        self.assertFalse(out.exists())


class CleanCropTests(unittest.TestCase):
    def setUp(self) -> None:
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.tmp = Path(folder.name).resolve()

    def test_crops_hold_the_question_and_answer_without_catalog_tags(self) -> None:
        # Tags are red so any of their ink in a crop is countable.
        pdf = write_pdf(self.tmp / "item.pdf", [
            (51.2, 81.8, 11, f"<code={ITEM}>", RED),
            (51.2, 94.5, 11, TAGS, RED),
            (76.9, 108.0, 12, "A designer plans a room."),
            (56.0, 200.0, 10, "-- ans --", RED),
            (82.8, 214.0, 11, "The room traps energy."),
            (56.0, 260.0, 10, "-- ans end --", RED),
            (51.2, 272.0, 11, "<end>", RED),
            (51.2, 300.0, 11, "<code=PHY11023110>", RED),
        ])
        question, answer, _ = qb_items.build_crop(pdf, ITEM, self.tmp / "crops", "PHY11023110")
        for crop in (question, answer):
            with Image.open(crop) as image:
                colors = image.convert("RGB").getcolors(image.width * image.height)
            self.assertEqual(sum(n for n, (r, g, _) in colors if r > 200 and g < 100), 0, crop.name)
            self.assertGreater(sum(n for n, (r, _, _) in colors if r < 60), 200, crop.name)

    def test_rebuilding_one_item_leaves_the_rest_of_its_bank_alone(self) -> None:
        catalog = self.tmp / "metadata/qb-catalog"
        records = catalog / "qb/items"
        records.mkdir(parents=True)
        staging = self.tmp / "qb-web-ui-staging"
        neighbours = [{"id": code, "bank": "QB_102", "note": "reviewed"} for code in (PREVIOUS, "PHY11023110")]
        old = {"id": ITEM, "images": {"stem": [], "answer": []}, "stem": {"ocr": ""}, "answer": {"status": "present"}, "sources": [], "warnings": []}
        (records / "QB_102.json").write_text(json.dumps({"items": [neighbours[0], old, neighbours[1]]}))
        (records / "index.json").write_text(json.dumps({"items": [
            {"id": code, "bank": "QB_102", "has_crop": True, "status": "present"} for code in (PREVIOUS, ITEM, "PHY11023110")
        ]}))
        fingerprints = {f"qb/crops/{PREVIOUS}.png": "a" * 64, f"qb/crops/{ITEM}.png": "b" * 64}
        (catalog / "crop-sha256.json").write_text(json.dumps(fingerprints))
        write_docx(self.tmp / "qb/QB_102/1_ch02_LQ_e.docx", *(
            paragraph(f"<code={code}>{TAGS}Question. -- ans -- Answer. -- ans end -- <end>") for code in (PREVIOUS, ITEM)
        ))
        write_pdf(self.tmp / "qb-pdf/QB_102/1_ch02_LQ_e.pdf", PREVIOUS_ANSWER, OWN_PAGE)
        with (
            mock.patch.object(qb_items, "STAGING_ROOT", staging),
            mock.patch.object(qb_items, "STAGING_ITEMS", staging / "qb/items"),
            mock.patch.object(qb_items, "CATALOG_ITEMS", records),
            mock.patch.object(pointers, "CATALOG", catalog),
            mock.patch.object(pointers, "STAGING_ROOT", staging),
            mock.patch.object(qb_items, "tool_versions", return_value={}),
            mock.patch.object(qb_items, "load_source_manifest_info", return_value=None),
            mock.patch.object(sys, "argv", [
                "qb_items.py", "--only-item", ITEM, "--qb-root", str(self.tmp / "qb"), "--pdf-root", str(self.tmp / "qb-pdf"),
                "--out", str(staging / "qb/items"), "--crop-dir", str(staging / "qb/crops"),
            ]),
        ):
            qb_items.main()
        items = json.loads((records / "QB_102.json").read_text())["items"]
        self.assertEqual([item["id"] for item in items], [PREVIOUS, ITEM, "PHY11023110"])
        self.assertEqual([items[0], items[2]], neighbours)
        crop = staging / f"qb/crops/{ITEM}.png"
        self.assertEqual(json.loads((catalog / "crop-sha256.json").read_text()),
                         {**fingerprints, f"qb/crops/{ITEM}.png": hashlib.sha256(crop.read_bytes()).hexdigest()})


if __name__ == "__main__":
    unittest.main()
