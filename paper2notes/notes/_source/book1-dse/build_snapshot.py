#!/usr/bin/env python3
"""Build the published Book 1 DSE snapshot from paper2db catalog and local crops.

Inputs:
  paper2db/metadata/qb-catalog/dse-{mc,lq}/index.json (tracked metadata)
  paper2notes/assets/public-crops.manifest.json (MC identities this builder may publish)
  paper2db/qb-web-ui-staging/dse-mc/crops/<year>/qNN.png (local MC crops)
  paper2db/qb-web-ui-staging/dse-lq/sections/NN_*/YYYY-qN.png (local LQ crops)
  Fetch or regenerate local crops as described in paper2db/README.md
  (Local crop staging).
  paper2notes/notes/_source/book1-dse/decks.json  (which item sits on which page, and the
                                                  syllabus outcomes it tests)

Exits with the offending ids when a decks.json MC reference is missing from the
catalog or is not approved in the public manifest, before any crop check.

Outputs:
  paper2notes/notes/dse/mc/0N/<year>_q<N>.png, combined.pdf, N.k.pdf    (sections 1-4)
  paper2notes/notes/dse/lq/0N/<year>-q<N>.png, combined.pdf, N.k.pdf
  the paperLos and quizKeys lines of paper2notes/notes/book1/js/quiz-data.js

combined.pdf holds every manifest-approved item classified to the section (the
whole-chapter bank); N.k.pdf holds the items shown on page N.k. LQ pages are
scaled to 1400 px wide and palette-compressed so the snapshot stays small; they
remain readable at A4.

Run from anywhere:  python3 -I paper2notes/notes/_source/book1-dse/build_snapshot.py
Needs Pillow and PyMuPDF (both in paper2db/requirements.txt).
"""
import io
import json
import re
import sys
from pathlib import Path

import pymupdf
from PIL import Image

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
STAGING = REPO / "paper2db" / "qb-web-ui-staging"
CATALOG = REPO / "paper2db" / "metadata" / "qb-catalog"
PUBLIC_MANIFEST = REPO / "paper2notes" / "assets" / "public-crops.manifest.json"
NOTES = REPO / "paper2notes" / "notes"
DSE = NOTES / "dse"
QUIZ_DATA = NOTES / "book1" / "js" / "quiz-data.js"
SECTIONS = {1: "Temperature and Heat Transfer", 2: "Heat Capacity", 3: "Change of State", 4: "Gas Law and Kinetic Theory"}
LQ_WIDTH = 1400
A4 = pymupdf.paper_rect("a4")
MARGIN = 40

sys.path.insert(0, str(REPO / "paper2db" / "scripts"))
from pointers import PointerError, load_crop_inventory, require_verified_crop


def year_key(year):
    return (0, year) if year.isdigit() else (1, year)


def mc_name(year, q):
    return f"{year}_q{q}.png"


def lq_name(year, q):
    return f"{year}-q{q}.png"


def public_mc_identities():
    """(year, question) pairs the website manifest approves for Book 1's MC crops."""
    manifest = json.loads(PUBLIC_MANIFEST.read_text())
    return {
        (str(asset["source_identity"]["year"]), int(asset["source_identity"]["question"]))
        for asset in manifest["assets"]
        if asset.get("category") == "dse-mc-crop"
        and asset["source_identity"].get("role") == "question"
    }


def load():
    decks = json.loads((HERE / "decks.json").read_text())
    approved = public_mc_identities()
    catalog_mc = {
        f"{it['year']}-{it['question']}": it
        for it in json.loads((CATALOG / "dse-mc" / "index.json").read_text())
    }
    mc = {
        pid: it for pid, it in catalog_mc.items()
        if (str(it["year"]), int(it["question"])) in approved
    }
    referenced = [ref["id"] for deck in decks["pages"].values() for ref in deck.get("mc", [])]
    unknown = sorted({pid for pid in referenced if pid not in catalog_mc})
    if unknown:
        sys.exit(f"decks.json MC references missing from the catalog: {', '.join(unknown)}")
    unapproved = sorted({pid for pid in referenced if pid not in mc})
    if unapproved:
        sys.exit(f"decks.json MC references not approved in {PUBLIC_MANIFEST}: {', '.join(unapproved)}")
    lq_rows = json.loads((CATALOG / "dse-lq" / "index.json").read_text())
    lq_rows = lq_rows["items"] if isinstance(lq_rows, dict) else lq_rows
    lq = {it["id"].replace("-q", "-"): it for it in lq_rows}
    return decks, mc, lq


def lq_source(item, inventory):
    sec = item["primary_section"]
    name = f"{item['year']}-q{item['question']}.png"
    section = f"dse-lq/sections/{sec:02d}_{item['primary_folder']}/{name}"
    central = f"dse-lq/crops/{name}"
    if section not in inventory:
        return STAGING / central
    preferred = STAGING / section
    if not preferred.exists() and inventory.get(central) == inventory[section] and (STAGING / central).is_file():
        return STAGING / central
    return preferred


def compress_lq(src, dst):
    im = Image.open(src).convert("RGB")
    if im.width > LQ_WIDTH:
        im = im.resize((LQ_WIDTH, round(im.height * LQ_WIDTH / im.width)), Image.LANCZOS)
    im = im.quantize(colors=48, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
    dst.parent.mkdir(parents=True, exist_ok=True)
    im.save(dst, optimize=True)


def pdf_from_images(title, entries, out):
    """entries: [(label, PIL image)] stacked down A4 pages; tall images are sliced."""
    doc = pymupdf.open()
    page = None
    y = 0
    width = A4.width - 2 * MARGIN

    def new_page():
        nonlocal page, y
        page = doc.new_page(width=A4.width, height=A4.height)
        page.insert_text((MARGIN, MARGIN), title, fontsize=11, fontname="helv")
        y = MARGIN + 16

    new_page()
    for label, im in entries:
        im = im.convert("L")  # past-paper scans are black and white
        slice_h = round(im.width * 1.36)
        top = 0
        part = 0
        while top < im.height:
            piece = im.crop((0, top, im.width, min(im.height, top + slice_h)))
            h = piece.height * width / piece.width
            if y + 14 + h > A4.height - MARGIN:
                if y > MARGIN + 16:
                    new_page()
                if h > A4.height - MARGIN - y - 14:
                    h = A4.height - MARGIN - y - 14
            page.insert_text((MARGIN, y + 10), label + (f" (page {part + 1})" if im.height > slice_h else ""), fontsize=9, fontname="helv")
            buf = io.BytesIO()
            piece.save(buf, format="JPEG", quality=72)
            w = h * piece.width / piece.height
            page.insert_image(pymupdf.Rect(MARGIN, y + 14, MARGIN + w, y + 14 + h), stream=buf.getvalue())
            y += 14 + h + 12
            top += slice_h
            part += 1
    out.parent.mkdir(parents=True, exist_ok=True)
    doc.save(out, garbage=4, deflate=True, no_new_id=True)  # no random /ID: reruns are byte-identical


def require_local_crops(mc, lq):
    """Fail before removing published files if a required crop is missing or unverified."""
    sections = set(SECTIONS)
    paths = [STAGING / "dse-mc" / it["image"]["png"] for it in mc.values()
             if sections.intersection(it["sections"]) and not it["answer"].get("deleted")]
    inventory = load_crop_inventory()
    lq_sources = {it["id"]: lq_source(it, inventory) for it in lq.values()
                  if sections.intersection(it["all_sections"])}
    paths.extend(lq_sources.values())
    try:
        for path in paths:
            require_verified_crop(path, STAGING, inventory)
    except PointerError as exc:
        sys.exit(str(exc))
    return lq_sources


def main():
    decks, mc, lq = load()
    lq_sources = require_local_crops(mc, lq)
    keys = {}
    los = {}
    for sec in range(1, 5):
        for kind in ("mc", "lq"):
            d = DSE / kind / f"{sec:02d}"
            if d.exists():
                for f in d.iterdir():
                    f.unlink()

    # Whole-section banks: every manifest-approved item classified to the section.
    for sec in range(1, 5):
        mc_items = sorted((it for it in mc.values() if sec in it["sections"] and not it["answer"].get("deleted")),
                          key=lambda it: (year_key(str(it["year"])), it["question"]))
        entries = []
        for it in mc_items:
            src = STAGING / "dse-mc" / it["image"]["png"]
            dst = DSE / "mc" / f"{it['sections'][0]:02d}" / mc_name(it["year"], it["question"])
            dst.parent.mkdir(parents=True, exist_ok=True)
            dst.write_bytes(src.read_bytes())
            entries.append((f"{str(it['year']).upper()} Q{it['question']}", Image.open(src)))
        pdf_from_images(f"Book 1 section {sec} {SECTIONS[sec]}: DSE multiple choice", entries, DSE / "mc" / f"{sec:02d}" / "combined.pdf")

        lq_items = sorted((it for it in lq.values() if sec in it["all_sections"]),
                          key=lambda it: (year_key(str(it["year"])), it["question"]))
        entries = []
        for it in lq_items:
            dst = DSE / "lq" / f"{it['primary_section']:02d}" / lq_name(it["year"], it["question"])
            if not dst.exists():
                compress_lq(lq_sources[it["id"]], dst)
            entries.append((f"{str(it['year']).upper()} Q{it['question']}", Image.open(dst)))
        if entries:
            pdf_from_images(f"Book 1 section {sec} {SECTIONS[sec]}: DSE long questions", entries, DSE / "lq" / f"{sec:02d}" / "combined.pdf")

    # Per-page decks, keys and outcome labels.
    for page, deck in decks["pages"].items():
        sec = int(page.split(".")[0])
        for kind in ("mc", "lq"):
            entries = []
            for ref in deck.get(kind, []):
                pid = ref["id"]
                slide = f"dse-{kind}-{pid}"
                los[slide] = ref["los"]
                if kind == "mc":
                    it = mc[pid]
                    if it["answer"].get("option"):
                        keys[slide] = {"option": it["answer"]["option"]}
                        if it["answer"].get("percentage") is not None:
                            keys[slide]["pct"] = it["answer"]["percentage"]
                    path = DSE / "mc" / f"{it['sections'][0]:02d}" / mc_name(it["year"], it["question"])
                else:
                    it = lq[pid]
                    path = DSE / "lq" / f"{it['primary_section']:02d}" / lq_name(it["year"], it["question"])
                if not path.exists():
                    sys.exit(f"missing crop for {slide}: {path}")
                entries.append((f"{str(it['year']).upper()} Q{it['question']}", Image.open(path)))
            if entries:
                pdf_from_images(f"Book 1 section {page}: DSE {'multiple choice' if kind == 'mc' else 'long questions'}",
                                entries, DSE / kind / f"{sec:02d}" / f"{page}.pdf")

    js = QUIZ_DATA.read_text()
    # Callable replacements keep JSON backslashes (e.g. KaTeX delimiters) literal.
    js, n1 = re.subn(
        r"^  paperLos: .*,$",
        lambda _: "  paperLos: " + json.dumps(los, ensure_ascii=False, separators=(",", ":")) + ",",
        js,
        flags=re.M,
    )
    js, n2 = re.subn(
        r"^  quizKeys: .*$",
        lambda _: "  quizKeys: " + json.dumps(keys, separators=(",", ":")),
        js,
        flags=re.M,
    )
    if n1 != 1 or n2 != 1:
        sys.exit("quiz-data.js: paperLos / quizKeys lines not found exactly once")
    QUIZ_DATA.write_text(js)
    print(f"slides: {len(los)}  keyed MC: {len(keys)}")


if __name__ == "__main__":
    main()
