#!/usr/bin/env python3
"""Stage DSE MC crops (2012-2026 + pp + sap) to qb-web-ui-staging/dse-mc for /qb UI.

Reads:
  tests/reconstructed/mc/<year>/q*.png        (pipeline output, MC items 2012-2026 + pp + sap)
  metadata/mc/llm_classifications.json        (573 MC classifications)
  tests/sections/mc/answer_keys.json          (MC keys + percentages, with manual overrides)
  scripts/classify_mc_llm.py SECTIONS         (27-section map)

Writes:
  qb-web-ui-staging/dse-mc/
    crops/<year>/qNN.png          (optimized palette PNG, 256 colors)
    crops/<year>/qNN.webp         (WebP quality 85)
    index.json                    (all staged items, full metadata)
    sections.json                 (27 sections)
    stats.json                    (counts per year/section, missing data flags)
    manifest.json                 (file list and counts)
    README.md
  metadata/qb-catalog/dse-mc/index.json   (tracked copy of index.json)
  metadata/qb-catalog/crop-sha256.json    (tracked SHA-256 of every staged crop)

Image optimization:
  - PNG: convert RGB -> P (adaptive 256-color palette) + optimize => ~45% size
  - WebP: quality 85, method 6 => ~20% size of original PNG
  Total staged PNG+WebP ≈ 55-60% of original 82MB.
  The staging tree is local and gitignored; tracked metadata lives in
  metadata/qb-catalog/dse-mc/.

Full PDFs (paper/mc/*.pdf, tests/reconstructed/mc/combined.pdf,
tests/reconstructed/mc/<year>/combined.pdf) are NOT copied.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path
from collections import Counter, defaultdict

ROOT = Path(__file__).resolve().parents[1]
STAGING = ROOT / "qb-web-ui-staging" / "dse-mc"
CATALOG_INDEX = ROOT / "metadata" / "qb-catalog" / "dse-mc" / "index.json"
RECON_MC = ROOT / "tests" / "reconstructed" / "mc"
METADATA_MC = ROOT / "metadata" / "mc" / "llm_classifications.json"
ANSWER_KEYS = ROOT / "tests" / "sections" / "mc" / "answer_keys.json"
# Also fallback to older pipeline path if needed
ALT_ANSWER_KEYS = ROOT / "classified" / "mc" / "answer_keys.json"
# Hand-verified keys. extract_answer_keys.py lets these win over OCR, so they are
# the last word on an answer and the freshness check reads them directly.
ANSWER_OVERRIDES = ROOT / "scripts" / "answer_key_overrides.json"

# 2012-2026 plus the practice paper "pp" and the sample paper "sap". The sap
# anchors come from the tracked scripts/overrides_sap.json (all 36 questions).
# This is the private catalog, not the website publication allowlist.
YEARS = [str(y) for y in range(2012, 2027)] + ["pp", "sap"]

# Papers with no official marking scheme. Their catalog answer stays unavailable
# so the private derived options can never be published as graded keys.
NO_OFFICIAL_KEY_YEARS = {"sap"}


def source_pdf(year: str) -> str:
    """Source Paper 1A PDF path for a staged year label."""
    special = {"pp": "paper/mc/ppp1a.pdf", "sap": "paper/mc/sapp1a.pdf"}
    return special.get(year, f"paper/mc/{year}p1a.pdf")


# SECTIONS map from classify_mc_llm.py
sys.path.insert(0, str(ROOT / "scripts"))
from pointers import load_crop_inventory, record_crop_hashes  # noqa: E402

try:
    from classify_mc_llm import SECTIONS
    SECTION_MAP = {num: {"book": book, "section": sec, "title": title} for num, book, sec, title in SECTIONS}
except Exception:
    # fallback manual
    SECTION_MAP = {
        1: {"book": "01_Heat_and_Gases", "section": "01_Temperature_and_Heat_Transfer", "title": "Temperature and Heat Transfer"},
        2: {"book": "01_Heat_and_Gases", "section": "02_Heat_Capacity", "title": "Heat Capacity"},
        3: {"book": "01_Heat_and_Gases", "section": "03_Change_of_State", "title": "Change of State"},
        4: {"book": "01_Heat_and_Gases", "section": "04_Gas_Law_and_Kinetic_Theory", "title": "Gas Law and Kinetic Theory"},
        5: {"book": "02_Force_and_Motion", "section": "05_Motion", "title": "Motion"},
        6: {"book": "02_Force_and_Motion", "section": "06_Force", "title": "Force"},
        7: {"book": "02_Force_and_Motion", "section": "07_More_about_Forces", "title": "More about Forces"},
        8: {"book": "02_Force_and_Motion", "section": "08_Work_Energy_and_Power", "title": "Work, Energy and Power"},
        9: {"book": "02_Force_and_Motion", "section": "09_Momentum", "title": "Momentum"},
        10: {"book": "02_Force_and_Motion", "section": "10_Projectile_Motion", "title": "Projectile Motion"},
        11: {"book": "02_Force_and_Motion", "section": "11_Uniform_Circular_Motion", "title": "Uniform Circular Motion"},
        12: {"book": "02_Force_and_Motion", "section": "12_Gravitation", "title": "Gravitation"},
        13: {"book": "03A_Wave_Motion", "section": "13_Wave_Motion", "title": "Wave Motion"},
        14: {"book": "03A_Wave_Motion", "section": "14_Reflection_Refraction_and_Diffraction", "title": "Reflection, Refraction and Diffraction"},
        15: {"book": "03A_Wave_Motion", "section": "15_Interference_and_Stationary_Wave", "title": "Interference and Stationary Wave"},
        16: {"book": "03A_Wave_Motion", "section": "16_Light_and_Sound", "title": "Light and Sound"},
        17: {"book": "03B_Ray_Optics", "section": "17_Reflection_of_Light", "title": "Reflection of Light"},
        18: {"book": "03B_Ray_Optics", "section": "18_Refraction_of_Light", "title": "Refraction of Light"},
        19: {"book": "03B_Ray_Optics", "section": "19_Lenses", "title": "Lenses"},
        20: {"book": "04_Electricity_and_Magnetism", "section": "20_Electrostatics", "title": "Electrostatics"},
        21: {"book": "04_Electricity_and_Magnetism", "section": "21_Circuit_and_Power", "title": "Circuit and Power"},
        22: {"book": "04_Electricity_and_Magnetism", "section": "22_AC_and_Domestic_Electricity", "title": "AC and Domestic Electricity"},
        23: {"book": "04_Electricity_and_Magnetism", "section": "23_Electromagnetism", "title": "Electromagnetism"},
        24: {"book": "04_Electricity_and_Magnetism", "section": "24_Electromagnetic_Induction", "title": "Electromagnetic Induction"},
        25: {"book": "05_Radioactivity_and_Nuclear_Energy", "section": "25_Radiation_and_Radioactivity", "title": "Radiation and Radioactivity"},
        26: {"book": "05_Radioactivity_and_Nuclear_Energy", "section": "26_Rate_of_Decay_and_Uses_of_Radionuclides", "title": "Rate of Decay and Uses of Radionuclides"},
        27: {"book": "05_Radioactivity_and_Nuclear_Energy", "section": "27_Nuclear_Energy", "title": "Nuclear Energy"},
    }

def load_classifications():
    data = json.loads(METADATA_MC.read_text(encoding="utf-8"))
    # data is list of dicts with Year, Question, sections, reason, uncertain, PNG, StatementPreview
    return data

def load_answer_keys():
    path = ANSWER_KEYS if ANSWER_KEYS.is_file() else ALT_ANSWER_KEYS
    if not path.is_file():
        raise SystemExit(
            "Missing tests/sections/mc/answer_keys.json; run ./pipeline --only keys first."
        )
    raw = json.loads(path.read_text(encoding="utf-8"))
    # raw: {year: {q: {Correct Option, Correct percentage}}}
    out = {}
    for year, qs in raw.items():
        for q_str, payload in qs.items():
            out[(str(year), int(q_str))] = payload
    return out

def load_answer_overrides():
    """Hand-verified answers by (year, question); these beat OCR in the keys stage."""
    if not ANSWER_OVERRIDES.is_file():
        return {}
    raw = json.loads(ANSWER_OVERRIDES.read_text(encoding="utf-8"))
    return {
        (str(year), int(q_str)): payload
        for year, qs in raw.items()
        for q_str, payload in qs.items()
    }

def answer_record(key, year):
    key = key or {}
    if str(year) in NO_OFFICIAL_KEY_YEARS:
        # No marking scheme exists for this paper, so the store records no option.
        return {
            "option": None,
            "percentage": None,
            "deleted": bool(key.get("deleted")),
            "missing": True,
        }
    return {
        "option": key.get("Correct Option"),
        "percentage": key.get("Correct percentage"),
        "deleted": bool(key.get("deleted")),
        "missing": not bool(key.get("Correct Option")),
    }


def expected_answers(previous):
    """Answer keys merged with overrides and checked against catalogued facts."""
    merged = load_answer_keys()
    merged.update(load_answer_overrides())
    incomplete = []
    for item in previous:
        year = str(item["year"])
        if year in NO_OFFICIAL_KEY_YEARS:
            continue
        old = item["answer"]
        new = answer_record(merged.get((year, int(item["question"]))), year)
        if new["deleted"]:
            continue
        fields = []
        if (old["option"] or old["deleted"]) and new["option"] not in ("A", "B", "C", "D"):
            fields.append("option or deletion")
        if old["percentage"] is not None and new["percentage"] is None:
            fields.append("percentage")
        if fields:
            incomplete.append(f"{item['id']}: missing {', '.join(fields)}")
    if incomplete:
        raise SystemExit("Incomplete MC answer keys; regenerate the full keys file before staging.\n"
                         + "\n".join(incomplete))
    return merged


def verify_staged_answers_current(index_path, expected):
    """Report staged MC answers that a fresh keys run would not produce.

    Staging used to drift from the keys (dse-mc-2018-1 lost its `deleted` flag)
    because nothing compared the committed index with the keys. This compares
    content, not timestamps: mtimes say nothing about content and are equal on a
    fresh clone, so they cannot catch a stale stage.
    """
    if not index_path.is_file():
        print(f"verify: no staged index at {index_path}")
        return False
    drift = []
    staged = json.loads(index_path.read_text(encoding="utf-8"))
    for item in staged:
        key = (str(item["year"]), int(item["question"]))
        want_answer = answer_record(expected.get(key), key[0])
        if item["answer"] != want_answer:
            drift.append((item["id"], item["answer"], want_answer))
    for item_id, got, want_answer in drift:
        print(f"  STALE {item_id}: staged {got} -> fresh keys {want_answer}")
    print(f"verify: {len(drift)} of {len(staged)} staged answers differ from a fresh keys run")
    if drift:
        print(
            "  re-run ./pipeline --only keys --force --yes then "
            "python3 scripts/stage_dse_mc.py"
        )
    return not drift

def write_catalog(items, written, previous):
    """Write tracked MC records using the crop inventory, not local availability."""
    previous = {it["id"]: it for it in previous}
    inventory = load_crop_inventory()
    regenerated = set(written)
    catalog = []
    for item in items:
        old = previous.get(item["id"])
        image = dict(item["image"])
        for fmt in ("png", "webp"):
            image[f"{fmt}Exists"] = f"dse-mc/{image[fmt]}" in inventory
        if STAGING / image["png"] not in regenerated:
            dimensions = old["image"] if old and image["pngExists"] else {}
            image.update(width=dimensions.get("width"), height=dimensions.get("height"))
        warnings = [w for w in item["warnings"] if w != "missing_crop"]
        if not (image["pngExists"] and image["webpExists"]):
            warnings.append("missing_crop")
        catalog.append({**item, "image": image, "warnings": warnings})
    CATALOG_INDEX.write_text(json.dumps(catalog, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {CATALOG_INDEX} with {len(catalog)} items")


def optimize_images():
    from PIL import Image
    staged_crops = STAGING / "crops"
    staged_crops.mkdir(parents=True, exist_ok=True)
    total_orig = 0
    total_png = 0
    total_webp = 0
    count = 0
    written = []
    for year in YEARS:
        src_dir = RECON_MC / year
        if not src_dir.is_dir():
            print(f"WARN: missing reconstructed dir for {year}: {src_dir}")
            continue
        dst_dir = staged_crops / year
        dst_dir.mkdir(parents=True, exist_ok=True)
        # Question counts: 36 for 2012-2013, pp and sap; 33 for 2014-2026.
        pngs = sorted(src_dir.glob("q*.png"))
        for src in pngs:
            # parse q number
            try:
                qnum = int(src.stem[1:])
            except:
                continue
            dst_png = dst_dir / f"q{qnum:02d}.png"
            dst_webp = dst_dir / f"q{qnum:02d}.webp"
            orig_size = src.stat().st_size
            total_orig += orig_size
            # Open and optimize
            im = Image.open(src)
            # Ensure RGB before palette conversion
            if im.mode not in ("RGB", "RGBA"):
                im = im.convert("RGB")
            # PNG: adaptive palette 256 colors, optimize
            # For RGB, convert to P
            im_p = im.convert("P", palette=Image.ADAPTIVE, colors=256)
            im_p.save(dst_png, optimize=True)
            total_png += dst_png.stat().st_size
            # WebP
            im.save(dst_webp, "WEBP", quality=85, method=6)
            total_webp += dst_webp.stat().st_size
            written.extend([dst_png, dst_webp])
            count += 1
            im.close()
            im_p.close()
    print(f"Optimized {count} images:")
    print(f"  original PNG total: {total_orig/1024/1024:.1f} MB")
    print(f"  optimized palette PNG total: {total_png/1024/1024:.1f} MB ({total_png/total_orig if total_orig else 0:.0%} of original)")
    print(f"  WebP total: {total_webp/1024/1024:.1f} MB ({total_webp/total_orig if total_orig else 0:.0%} of original)")
    print(f"  combined staged: {(total_png+total_webp)/1024/1024:.1f} MB")
    return count, total_orig, total_png, total_webp, written

def build_metadata(count, total_orig, total_png, total_webp, written, answer_keys, previous):
    classifications = load_classifications()
    # filter to YEARS
    filtered = [e for e in classifications if str(e["Year"]) in YEARS]
    # sort by year then question
    filtered.sort(key=lambda e: (str(e["Year"]).zfill(4), int(e["Question"])))
    items = []
    missing_answer = 0
    missing_pct = 0
    uncertain = 0
    section_counts = Counter()
    year_counts = Counter()
    for entry in filtered:
        year = str(entry["Year"])
        q = int(entry["Question"])
        year_counts[year] += 1
        for sec in entry.get("sections", []):
            section_counts[sec] += 1
        if entry.get("uncertain"):
            uncertain += 1
        answer = answer_record(answer_keys.get((year, q)), year)
        if answer["missing"]:
            missing_answer += 1
        if answer["percentage"] is None and not answer["deleted"]:
            missing_pct += 1
        # build item
        sections = entry.get("sections", [])
        section_infos = []
        for sec in sections:
            info = SECTION_MAP.get(sec, {"book": "unknown", "section": f"{sec:02d}_Unknown", "title": "Unknown"})
            section_infos.append({"num": sec, **info})
        # image paths
        png_path = f"crops/{year}/q{q:02d}.png"
        webp_path = f"crops/{year}/q{q:02d}.webp"
        # check existence
        png_exists = (STAGING / png_path).is_file()
        webp_exists = (STAGING / webp_path).is_file()
        # get image dimensions if exists
        width = height = None
        if png_exists:
            try:
                from PIL import Image
                with Image.open(STAGING / png_path) as im:
                    width, height = im.size
            except:
                pass
        item = {
            "id": f"dse-mc-{year}-{q}",
            "year": int(year) if year.isdigit() else year,
            "question": q,
            "paper": "1A",
            "type": "mc",
            "marks": 1,
            "sections": sections,
            "sectionDetails": section_infos,
            "reason": entry.get("reason", ""),
            "statementPreview": entry.get("StatementPreview", ""),
            "image": {
                "png": png_path,
                "webp": webp_path,
                "pngExists": png_exists,
                "webpExists": webp_exists,
                "width": width,
                "height": height,
            },
            "answer": answer,
            "classification": {
                "uncertain": bool(entry.get("uncertain")),
                "source": "metadata/mc/llm_classifications.json",
            },
            "sourcePdf": source_pdf(year),
            "warnings": []
        }
        # warnings
        if not png_exists or not webp_exists:
            item["warnings"].append("missing_crop")
        if answer["missing"]:
            item["warnings"].append("missing_answer")
        if answer["percentage"] is None and not answer["deleted"]:
            item["warnings"].append("missing_percentage")
        if entry.get("uncertain"):
            item["warnings"].append("uncertain_classification")
        items.append(item)

    # Write index.json
    (STAGING / "index.json").write_text(json.dumps(items, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {STAGING/'index.json'} with {len(items)} items")
    write_catalog(items, written, previous)

    # sections.json
    sections_list = []
    for num in sorted(SECTION_MAP):
        info = SECTION_MAP[num]
        sections_list.append({"num": num, "book": info["book"], "section": info["section"], "title": info["title"], "count": section_counts.get(num, 0)})
    (STAGING / "sections.json").write_text(json.dumps(sections_list, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    # stats.json
    stats = {
        "totalItems": len(items),
        "years": sorted(YEARS),
        "yearCounts": dict(year_counts),
        "sectionCounts": dict(section_counts),
        "missingAnswer": missing_answer,
        "missingPercentage": missing_pct,
        "uncertain": uncertain,
        "imageStats": {
            "count": count,
            "originalMB": round(total_orig/1024/1024, 2),
            "optimizedPngMB": round(total_png/1024/1024, 2),
            "webpMB": round(total_webp/1024/1024, 2),
            "combinedMB": round((total_png+total_webp)/1024/1024, 2),
        },
        "pipeline": {
            "stages": ["mc-anchors", "mc-split", "keys"],
            "source": "paper/mc/*p1a.pdf + paper/ans/*ans.pdf",
            "classifications": "metadata/mc/llm_classifications.json (573 MC total; sap staged via overrides_sap.json)",
        },
        "warningsSummary": {
            "missingAnswer": missing_answer,
            "missingPercentage": missing_pct,
            "uncertain": uncertain,
        }
    }
    (STAGING / "stats.json").write_text(json.dumps(stats, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    # manifest.json
    manifest = {
        "generatedAt": __import__("datetime").datetime.utcnow().isoformat() + "Z",
        "years": YEARS,
        "totalItems": len(items),
        "files": {
            "images": {
                "png": len(list((STAGING/"crops").rglob("*.png"))),
                "webp": len(list((STAGING/"crops").rglob("*.webp"))),
            },
            "metadata": ["index.json", "sections.json", "stats.json", "manifest.json", "README.md"],
            "pdfExcluded": True,
        },
        "imageStats": stats["imageStats"],
        "counts": {
            "perYear": dict(year_counts),
            "perSection": dict(section_counts),
        }
    }
    (STAGING / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote stats and manifest")

    # README
    readme = f"""# DSE MC Staged Crops (2012-2026 + pp + sap)

Generated from `paper2db` pipeline stages `mc-anchors` + `mc-split` + `keys`.

- **Years:** {', '.join(YEARS)} — {len(items)} MC items (36 for 2012-2013, pp and sap, 33 otherwise)
- **Full MC corpus:** 573 items (2012-2026+pp+sap) in `metadata/mc/llm_classifications.json`; the sap slice uses the tracked `scripts/overrides_sap.json` anchors
- **Images:** `crops/<year>/qNN.png` (optimized palette PNG, 256 colors, ~45% of original) + `qNN.webp` (WebP q85, ~20%)
  - Original pipeline PNG total: {total_orig/1024/1024:.1f} MB
  - Optimized palette PNG: {total_png/1024/1024:.1f} MB
  - WebP: {total_webp/1024/1024:.1f} MB
  - Combined staged: {(total_png+total_webp)/1024/1024:.1f} MB (both formats kept; WebP alone is ~{total_webp/1024/1024:.1f} MB)
- **Metadata:** `index.json` per-question (year, question, paper 1A, type MC, marks 1, sections + reason, statementPreview, answer option + percentage, image paths, warnings)
- **Sections:** `sections.json` 27 sections with counts; see `stats.json` for per-year/section breakdown
- **Answer keys:** from `tests/sections/mc/answer_keys.json` (OCR + manual overrides) plus unanimous entries merged from `metadata/derived_keys.json`; {', '.join(sorted(NO_OFFICIAL_KEY_YEARS))} records no option because no official marking scheme exists, and the private derived option stays unpublished; missing keys flagged as `warnings: ["missing_answer"]` and `missing_percentage`
- **PDFs excluded:** Full DSE PDFs (`paper/mc/*.pdf`, `tests/reconstructed/mc/combined.pdf`, per-year `combined.pdf`) are NOT staged. The entire staging tree is gitignored.

## File types and counts

- PNG: {len(list((STAGING/'crops').rglob('*.png')))} files (optimized)
- WebP: {len(list((STAGING/'crops').rglob('*.webp')))} files
- JSON metadata: 4 files (`index.json`, `sections.json`, `stats.json`, `manifest.json`)
- Total items: {len(items)}

## Usage for private catalog consumers

- Do not infer website approval from this catalog or the local crops. The website has a separate approved manifest.
- Load `index.json` — each item's `image.webp` (preferred) or `image.png` names the cropped question image, when available.
- Filter by `sections` (topic) using `sections.json` titles; `stats.json` gives item counts per topic for UI badges
- Show `answer.option` + `answer.percentage` where present; surface `warnings` (missing_answer, missing_percentage, uncertain_classification, missing_crop) visibly for verification

## Reproduce

```bash
./pipeline --only mc-anchors,mc-split --years 2012 2013 ... 2026 pp sap --yes --force
./pipeline --only keys --force --yes
python3 scripts/stage_dse_mc.py
```

Intermediate anchors: `intermediate/mc/<year>/anchor.pdf` (blue dots, not staged)
"""
    (STAGING / "README.md").write_text(readme, encoding="utf-8")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--verify-only",
        action="store_true",
        help="check the tracked catalog answers against a fresh keys run; exit 1 on drift",
    )
    args = parser.parse_args()
    if not CATALOG_INDEX.is_file():
        raise SystemExit(f"Missing tracked MC catalog: {CATALOG_INDEX}")
    previous = json.loads(CATALOG_INDEX.read_text(encoding="utf-8"))
    answer_keys = expected_answers(previous)
    if args.verify_only:
        raise SystemExit(0 if verify_staged_answers_current(CATALOG_INDEX, answer_keys) else 1)
    STAGING.mkdir(parents=True, exist_ok=True)
    count, total_orig, total_png, total_webp, written = optimize_images()
    changed = record_crop_hashes(written)
    print(f"Recorded {changed} new crop fingerprints in the tracked catalog")
    build_metadata(count, total_orig, total_png, total_webp, written, answer_keys, previous)
    print(f"Done staging to {STAGING}")
    if not verify_staged_answers_current(STAGING / "index.json", answer_keys):
        raise SystemExit(1)

if __name__ == "__main__":
    main()
