#!/usr/bin/env python3
"""Stage regenerated LQ answer crops into local qb-web-ui-staging/dse-lq without a full restage.

For each --years entry, copies tests/reconstructed/lq/<year>/ans/qN.png to
crops/<year>-qN-ans.png (and each section folder the question lives in), then
updates manifest.json: item.answer_crop / answer_exists / missing_flags,
counts.answers_exist/answers_missing and missing.answers. It also updates the
matching tracked metadata/qb-catalog/dse-lq/ records and the
metadata/qb-catalog/crop-sha256.json fingerprints.

Each staged crop is put through preprocess_lq_answers.upright_answer_crop(), so a
crop that reaches the local staging tree reads upright or the stage fails.

Usage: python3 scripts/stage_lq_answer_patch.py --years 2025
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
RECON_LQ = ROOT / "tests" / "reconstructed" / "lq"
STAGING = ROOT / "qb-web-ui-staging" / "dse-lq"
sys.path.insert(0, str(ROOT / "scripts"))

from preprocess_lq_answers import upright_answer_crop  # noqa: E402
from stage_lq_qb_web_ui import publish_catalog  # noqa: E402
from pointers import record_crop_hashes  # noqa: E402


def save_optimized(src: Path, dest: Path, label: str = "") -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(src) as im:
        upright_answer_crop(im.convert("RGB"), label or src.name).convert(
            "P", palette=Image.ADAPTIVE, colors=256
        ).save(dest, optimize=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--years", nargs="+", required=True)
    args = parser.parse_args()

    manifest_path = STAGING / "manifest.json"
    if not manifest_path.is_file():
        sys.exit(f"Missing local staging manifest {manifest_path}; run scripts/stage_lq_qb_web_ui.py first.")
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    sections_by_num = {s["section"]: s for s in manifest["sections"]}
    patched = 0
    patched_ids: set[str] = set()
    written: list[Path] = []
    for item in manifest["items"]:
        if item["year"] not in args.years:
            continue
        src = RECON_LQ / item["year"] / "ans" / f"q{item['question']}.png"
        if not src.is_file():
            continue
        name = f"{item['year']}-q{item['question']}-ans.png"
        save_optimized(src, STAGING / "crops" / name, name)
        written.append(STAGING / "crops" / name)
        for num in item["all_sections"]:
            folder = sections_by_num.get(num, {}).get("staging_dir")
            if folder and (STAGING / folder).is_dir():
                save_optimized(src, STAGING / folder / name, name)
                written.append(STAGING / folder / name)
        item["answer_crop"] = f"crops/{name}"
        item["answer_exists"] = True
        item["missing_flags"]["answer"] = False
        item["has_missing"] = any(item["missing_flags"].values())
        item["answer_png"] = f"tests/reconstructed/lq/{item['year']}/ans/q{item['question']}.png"
        patched += 1
        patched_ids.add(item["id"])

    items = manifest["items"]
    counts = manifest["counts"]
    counts["answers_exist"] = sum(1 for i in items if i["answer_exists"])
    counts["answers_missing"] = len(items) - counts["answers_exist"]
    manifest["missing"]["answers"] = sorted(i["id"] for i in items if not i["answer_exists"])
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    if patched_ids:
        publish_catalog(manifest, patched_ids)
    record_crop_hashes(written)
    print(f"patched {patched} items; answers_exist={counts['answers_exist']} missing={counts['answers_missing']}")


if __name__ == "__main__":
    main()
