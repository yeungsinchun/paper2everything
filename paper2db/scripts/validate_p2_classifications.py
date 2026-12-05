#!/usr/bin/env python3
"""Validate tracked HKDSE Paper 2 (E01-E04 / Sections A-D / Books 6-9) metadata.

Checks the schema tags and identity keys, 576-question coverage across
2012-2026 + Sample, bidirectional context links, Book 6-9 layout route
existence, placement and uncertainty invariants, marking-scheme boundaries,
crop hash/dimension shapes, index rollups, and privacy/storage boundaries (no
local paths, external URLs, or invented cloud bucket URIs).
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_P2_DIR = REPO_ROOT / "paper2db" / "metadata" / "p2"
DEFAULT_LAYOUT_PAGES = REPO_ROOT / "paper2notes" / "layout" / "pages"

EXPECTED_YEARS = [str(y) for y in range(2012, 2027)] + ["Sample"]
EXPECTED_ELECTIVES = {
    "E01": ("A", 6, "book6"),
    "E02": ("B", 7, "book7"),
    "E03": ("C", 8, "book8"),
    "E04": ("D", 9, "book9"),
}
VALID_PLACEMENTS = {"single-topic", "boundary", "uncertain", "cross-topic", "unclassified"}
HEX64_RE = re.compile(r"^[0-9a-f]{64}$")
QB_ID_RE = re.compile(r"^PHY\d+")

FORBIDDEN_STRING_PATTERNS = [
    (re.compile(r"/Users/|/home/|[A-Za-z]:\\"), "local filesystem path"),
    (re.compile(r"CloudDocs|iCloud|tutorial-materials|private-crop-recovery|firstmate", re.I), "private local source reference"),
    (re.compile(r"https?://|raw\.githubusercontent\.com", re.I), "external URL"),
    (re.compile(r"gs://|storage\.googleapis\.com", re.I), "unapproved cloud storage URI"),
    (re.compile(r"\.(pdf|png|webp|jpg|jpeg)\b", re.I), "binary asset path reference"),
]


def _check_privacy(obj: Any, path: str, errors: list[str]) -> None:
    if isinstance(obj, dict):
        for k, v in obj.items():
            _check_privacy(v, f"{path}.{k}", errors)
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            _check_privacy(v, f"{path}[{i}]", errors)
    elif isinstance(obj, str):
        for pat, desc in FORBIDDEN_STRING_PATTERNS:
            if pat.search(obj):
                errors.append(f"{path}: forbidden {desc} in {obj!r}")


def _validate_crop(crop: Any, label: str, errors: list[str], *, require_part: int | None = None) -> None:
    if not isinstance(crop, dict):
        errors.append(f"{label}: crop must be an object")
        return
    if require_part is not None and crop.get("part") != require_part:
        errors.append(f"{label}: expected part={require_part}, got {crop.get('part')!r}")
    sha = crop.get("image_rgb_sha256")
    if not isinstance(sha, str) or not HEX64_RE.fullmatch(sha):
        errors.append(f"{label}: invalid image_rgb_sha256 {sha!r}")
    for dim in ("width", "height"):
        val = crop.get(dim)
        if not isinstance(val, int) or isinstance(val, bool) or val <= 0:
            errors.append(f"{label}: {dim} must be a positive integer, got {val!r}")
    bounds = crop.get("bounds")
    if (
        not isinstance(bounds, list)
        or len(bounds) != 4
        or not all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in bounds)
        or bounds[0] >= bounds[2]
        or bounds[1] >= bounds[3]
    ):
        errors.append(f"{label}: invalid bounds {bounds!r}")


def validate_elective_doc(
    doc: dict[str, Any],
    *,
    layout_pages_dir: Path = DEFAULT_LAYOUT_PAGES,
) -> tuple[list[str], dict[str, Any]]:
    errors: list[str] = []
    if not isinstance(doc, dict):
        return [f"document must be an object, got {type(doc).__name__}"], {}
    if doc.get("schema") != "paper2db.p2-elective-classification.v1":
        errors.append(f"unexpected schema: {doc.get('schema')!r}")
    elective = doc.get("elective")
    if not isinstance(elective, str) or elective not in EXPECTED_ELECTIVES:
        errors.append(f"unknown elective: {elective!r}")
        return errors, {}

    exp_section, exp_book, exp_slug = EXPECTED_ELECTIVES[elective]
    if doc.get("section") != exp_section:
        errors.append(f"{elective}: section={doc.get('section')!r}, expected {exp_section!r}")
    if doc.get("book") != exp_book:
        errors.append(f"{elective}: book={doc.get('book')!r}, expected {exp_book!r}")
    if doc.get("book_slug") != exp_slug:
        errors.append(f"{elective}: book_slug={doc.get('book_slug')!r}, expected {exp_slug!r}")
    if doc.get("paper") != 2 or doc.get("lang") != "en":
        errors.append(f"{elective}: paper/lang must be 2/'en', got {doc.get('paper')!r}/{doc.get('lang')!r}")

    src_sha = doc.get("source_review_pdf_sha256")
    if not isinstance(src_sha, str) or not HEX64_RE.fullmatch(src_sha):
        errors.append(f"{elective}: invalid source_review_pdf_sha256 {src_sha!r}")

    _check_privacy(doc, elective, errors)

    # Topics
    topics = doc.get("topics")
    if not isinstance(topics, list) or not topics:
        errors.append(f"{elective}: topics must be a non-empty list")
        return errors, {}
    topic_by_id: dict[str, dict[str, Any]] = {}
    for t in topics:
        if not isinstance(t, dict):
            errors.append(f"{elective}: topic must be an object, got {type(t).__name__}")
            continue
        tid = t.get("id")
        if not isinstance(tid, str) or not tid:
            errors.append(f"{elective}: topic missing id")
            continue
        if tid in topic_by_id:
            errors.append(f"{elective}: duplicate topic id {tid}")
        topic_by_id[tid] = t
        routes = t.get("routes", [])
        if not isinstance(routes, list):
            errors.append(f"{elective}.{tid}: routes must be a list")
            continue
        for route in routes:
            if not isinstance(route, str) or not route.startswith(f"{exp_slug}/") or not route.endswith(".html"):
                errors.append(f"{elective}.{tid}: invalid route {route!r} for {exp_slug}")
            elif not (layout_pages_dir / route).is_file():
                errors.append(f"{elective}.{tid}: route does not exist under layout/pages: {route}")
        chapter = t.get("chapter")
        if not routes:
            if chapter is not None:
                errors.append(f"{elective}.{tid}: topic with no routes must have chapter null")
        elif isinstance(routes[0], str):
            if not isinstance(chapter, str) or not chapter:
                errors.append(f"{elective}.{tid}: topic with routes must record its chapter")
            elif chapter != routes[0].rsplit("/", 1)[0]:
                errors.append(f"{elective}.{tid}: chapter {chapter!r} does not match route {routes[0]!r}")

    # Marking schemes
    ms = doc.get("marking_schemes", {})
    if not isinstance(ms, dict):
        errors.append(f"{elective}: marking_schemes must be an object")
        ms = {}
    verified_years = ms.get("verified_years", [])
    missing_years = ms.get("missing_years", [])
    if not isinstance(verified_years, list):
        errors.append(f"{elective}: marking_schemes.verified_years must be a list")
        verified_years = []
    if not isinstance(missing_years, list):
        errors.append(f"{elective}: marking_schemes.missing_years must be a list")
        missing_years = []
    if not all(isinstance(y, str) for y in verified_years) or not all(isinstance(y, str) for y in missing_years):
        errors.append(f"{elective}: marking_schemes year values must be strings")
        verified_years = [y for y in verified_years if isinstance(y, str)]
        missing_years = [y for y in missing_years if isinstance(y, str)]
    if set(verified_years) & set(missing_years):
        errors.append(f"{elective}: overlapping verified_years and missing_years")
    if set(verified_years) | set(missing_years) != set(EXPECTED_YEARS):
        errors.append(f"{elective}: marking_schemes years do not partition expected 16 years")

    schemes = doc.get("schemes", [])
    if not isinstance(schemes, list):
        errors.append(f"{elective}: schemes must be a list")
        schemes = []
    scheme_years = []
    scheme_by_year: dict[str, dict[str, Any]] = {}
    seen_scheme_ids: set[Any] = set()
    for s in schemes:
        if not isinstance(s, dict):
            errors.append(f"{elective}: scheme must be an object, got {type(s).__name__}")
            continue
        sid = s.get("id", "<missing>")
        if not isinstance(sid, str) or not sid:
            errors.append(f"{elective}: scheme missing id")
        else:
            if sid in seen_scheme_ids:
                errors.append(f"{elective}: duplicate scheme id {sid!r}")
            seen_scheme_ids.add(sid)
        if (
            s.get("role") != "answer"
            or s.get("paper") != 2
            or s.get("section") != exp_section
            or s.get("elective") != elective
            or s.get("book") != exp_book
        ):
            errors.append(f"{elective}.scheme.{sid}: identity key mismatch")
        if s.get("source_sha256") is not None and not HEX64_RE.fullmatch(str(s["source_sha256"])):
            errors.append(f"{elective}.scheme.{sid}: invalid source_sha256")
        _validate_crop(s.get("crop"), f"{elective}.scheme.{sid}", errors)
        scheme_year = s.get("year")
        scheme_years.append(scheme_year)
        if isinstance(scheme_year, str):
            scheme_by_year[scheme_year] = s
    if sorted(scheme_years, key=str) != sorted(verified_years, key=str):
        errors.append(f"{elective}: scheme entries {scheme_years} do not match verified_years {verified_years}")

    # Contexts
    contexts = doc.get("contexts", [])
    if not isinstance(contexts, list):
        errors.append(f"{elective}: contexts must be a list")
        contexts = []
    ctx_by_id: dict[str, dict[str, Any]] = {}
    for c in contexts:
        if not isinstance(c, dict):
            errors.append(f"{elective}: context must be an object, got {type(c).__name__}")
            continue
        cid = c.get("id")
        if not isinstance(cid, str) or not cid:
            errors.append(f"{elective}: context missing id")
            continue
        if cid in ctx_by_id:
            errors.append(f"{elective}: duplicate context id {cid}")
        ctx_by_id[cid] = c
        if (
            c.get("role") != "context"
            or c.get("paper") != 2
            or c.get("section") != exp_section
            or c.get("elective") != elective
            or c.get("book") != exp_book
        ):
            errors.append(f"{elective}.context.{cid}: identity key mismatch")
        if not isinstance(c.get("linked_questions"), list):
            errors.append(f"{elective}.context.{cid}: linked_questions must be a list")
        _validate_crop(c.get("crop"), f"{elective}.context.{cid}", errors)

    # Questions
    questions = doc.get("questions")
    if not isinstance(questions, list):
        errors.append(f"{elective}: questions must be a list")
        return errors, {}

    seen_ids: set[str] = set()
    seen_canonical: set[str] = set()
    seen_numbers: set[tuple[str, int]] = set()
    year_kind_counts: Counter[tuple[str, str]] = Counter()
    topic_mc: Counter[str] = Counter()
    topic_lq: Counter[str] = Counter()
    question_crop_parts = 0
    cross_count = 0
    uncertain_count = 0
    unclass_count = 0
    q_by_id: dict[str, dict[str, Any]] = {}

    for q in questions:
        if not isinstance(q, dict):
            errors.append(f"{elective}: question must be an object, got {type(q).__name__}")
            continue
        qid = q.get("id")
        cid = q.get("canonical_id")
        year = q.get("year")
        qtype = q.get("type")
        label = q.get("label")
        if not isinstance(qid, str) or not qid:
            errors.append(f"{elective}: question missing id")
            continue
        if QB_ID_RE.match(qid):
            errors.append(f"{elective}.{qid}: publisher QB identifier forbidden in Paper 2 DSE metadata")
        if qid in seen_ids:
            errors.append(f"{elective}: duplicate question id {qid}")
        seen_ids.add(qid)
        q_by_id[qid] = q

        id_prefix = f"{year}-{exp_section}-"
        canonical_prefix = f"{year}-P2-{exp_section}."
        if not isinstance(cid, str) or not cid:
            errors.append(f"{elective}.{qid}: invalid canonical_id {cid!r}")
        else:
            if cid in seen_canonical:
                errors.append(f"{elective}: duplicate canonical_id {cid}")
            seen_canonical.add(cid)
            if not cid.startswith(canonical_prefix):
                errors.append(
                    f"{elective}.{qid}: canonical_id {cid!r} does not start with {canonical_prefix!r}"
                )
            elif isinstance(label, str):
                canonical_tail = cid[len(canonical_prefix):]
                section_index = ord(exp_section) - ord("A") + 1
                if qtype == "mc":
                    if canonical_tail != label:
                        errors.append(f"{elective}.{qid}: canonical_id does not match label {label!r}")
                elif qtype == "lq":
                    if canonical_tail not in ("LQ", label):
                        errors.append(f"{elective}.{qid}: canonical_id does not match LQ or label {label!r}")
                    elif canonical_tail == "LQ":
                        if label != f"Q.{section_index}":
                            errors.append(
                                f"{elective}.{qid}: LQ label {label!r} does not match section {exp_section!r}"
                            )
                    elif label != f"{exp_section}9":
                        errors.append(
                            f"{elective}.{qid}: LQ label {label!r} does not match section {exp_section!r}"
                        )

        if not isinstance(label, str) or not label:
            errors.append(f"{elective}.{qid}: invalid label {label!r}")
        if not qid.startswith(id_prefix):
            errors.append(f"{elective}.{qid}: id does not start with {id_prefix!r}")
        elif qtype == "mc" and not qid.startswith(f"{id_prefix}MC-"):
            errors.append(f"{elective}.{qid}: MC id is missing its MC marker")
        elif qtype == "lq" and not qid.startswith(f"{id_prefix}LQ"):
            errors.append(f"{elective}.{qid}: LQ id is missing its LQ marker")
        elif qtype == "mc" and isinstance(label, str) and qid != f"{id_prefix}MC-{label}":
            errors.append(f"{elective}.{qid}: id does not match label {label!r}")

        if year not in EXPECTED_YEARS:
            errors.append(f"{elective}.{qid}: unexpected year {year!r}")
        if qtype not in ("mc", "lq"):
            errors.append(f"{elective}.{qid}: unexpected type {qtype!r}")
        if (
            q.get("paper") != 2
            or q.get("lang") != "en"
            or q.get("section") != exp_section
            or q.get("elective") != elective
            or q.get("book") != exp_book
            or q.get("role") != "question"
        ):
            errors.append(f"{elective}.{qid}: identity key mismatch")

        year_kind_counts[(str(year), str(qtype))] += 1

        number = q.get("number")
        if not isinstance(number, int) or isinstance(number, bool):
            errors.append(f"{elective}.{qid}: invalid question number {number!r}")
        else:
            if qtype == "mc" and not 1 <= number <= 8:
                errors.append(f"{elective}.{qid}: MC number {number} outside 1-8")
            elif qtype == "lq" and number != 9:
                errors.append(f"{elective}.{qid}: LQ number {number} is not 9")
            if qtype == "mc" and isinstance(label, str):
                label_tail = re.search(r"(\d+)$", label)
                if not label_tail or number != int(label_tail.group(1)):
                    errors.append(f"{elective}.{qid}: MC number {number} does not match label {label!r}")
            year_number = (str(year), number)
            if year_number in seen_numbers:
                errors.append(f"{elective}.{qid}: duplicate number {number} in {year}")
            seen_numbers.add(year_number)

        tid = q.get("topic")
        topic_routes: list[str] = []
        if not isinstance(tid, str) or tid not in topic_by_id:
            errors.append(f"{elective}.{qid}: unknown topic {tid!r}")
        else:
            tmeta = topic_by_id[tid]
            topic_routes = tmeta.get("routes", [])
            if qtype == "mc":
                topic_mc[tid] += 1
            elif qtype == "lq":
                topic_lq[tid] += 1

        placement = q.get("placement")
        if not isinstance(placement, str) or placement not in VALID_PLACEMENTS:
            errors.append(f"{elective}.{qid}: invalid placement {placement!r}")
        else:
            if placement == "cross-topic":
                cross_count += 1
                if topic_routes:
                    errors.append(f"{elective}.{qid}: cross-topic question should not pin lesson routes")
                if not q.get("note"):
                    errors.append(f"{elective}.{qid}: cross-topic question must carry a note")
            elif placement in ("boundary", "uncertain"):
                uncertain_count += 1
                if not q.get("note"):
                    errors.append(f"{elective}.{qid}: {placement} question must carry a note")
            elif placement == "unclassified":
                unclass_count += 1
                if topic_routes:
                    errors.append(f"{elective}.{qid}: unclassified question should not pin lesson routes")
                if not q.get("note"):
                    errors.append(f"{elective}.{qid}: unclassified question must carry a note")
            elif tid in topic_by_id and not topic_routes:
                errors.append(f"{elective}.{qid}: {placement} question topic {tid!r} has no lesson route")

        related_topics = q.get("related_topics", [])
        if not isinstance(related_topics, list):
            errors.append(f"{elective}.{qid}: related_topics must be a list")
            related_topics = []
        for rel in related_topics:
            if not isinstance(rel, str) or rel not in topic_by_id:
                errors.append(f"{elective}.{qid}: unknown related topic {rel!r}")

        scheme_id = q.get("scheme_id")
        expected_scheme = scheme_by_year.get(str(year)) if qtype == "lq" else None
        expected_scheme_id = expected_scheme.get("id") if expected_scheme else None
        if scheme_id != expected_scheme_id:
            errors.append(f"{elective}.{qid}: scheme_id {scheme_id!r} != {expected_scheme_id!r}")
        if q.get("scheme_available") != (scheme_id is not None):
            errors.append(f"{elective}.{qid}: scheme_available={q.get('scheme_available')!r} disagrees with scheme_id")

        context_ids = q.get("context_ids", [])
        if not isinstance(context_ids, list):
            errors.append(f"{elective}.{qid}: context_ids must be a list")
            context_ids = []
        for ctx_id in context_ids:
            if not isinstance(ctx_id, str) or ctx_id not in ctx_by_id:
                errors.append(f"{elective}.{qid}: references unknown context {ctx_id!r}")
            elif isinstance(ctx_by_id[ctx_id].get("linked_questions"), list) and qid not in ctx_by_id[ctx_id]["linked_questions"]:
                errors.append(f"{elective}.{qid}: context {ctx_id!r} missing back-link")

        crops = q.get("crops")
        if not isinstance(crops, list) or not crops:
            errors.append(f"{elective}.{qid}: must have at least one crop part")
        else:
            question_crop_parts += len(crops)
            for idx, crop in enumerate(crops, start=1):
                _validate_crop(crop, f"{elective}.{qid}.crops[{idx-1}]", errors, require_part=idx)

    # Check every context's linked_questions points to an existing question carrying that context_id
    for cid, ctx in ctx_by_id.items():
        linked = ctx.get("linked_questions", [])
        if not isinstance(linked, list):
            linked = []
        if not linked:
            errors.append(f"{elective}.context.{cid}: linked_questions is empty")
        for qid in linked:
            if not isinstance(qid, str) or qid not in q_by_id:
                errors.append(f"{elective}.context.{cid}: linked question {qid!r} does not exist")
            elif cid not in q_by_id[qid].get("context_ids", []):
                errors.append(f"{elective}.context.{cid}: question {qid!r} missing context_ids entry {cid!r}")
            elif q_by_id[qid].get("year") != ctx.get("year"):
                errors.append(
                    f"{elective}.context.{cid}: linked question {qid!r} year "
                    f"{q_by_id[qid].get('year')!r} != context year {ctx.get('year')!r}"
                )

    # Coverage check: 8 MC + 1 LQ per year/Sample
    for y in EXPECTED_YEARS:
        if year_kind_counts[(y, "mc")] != 8:
            errors.append(f"{elective}.{y}: expected 8 MC, got {year_kind_counts[(y, 'mc')]}")
        if year_kind_counts[(y, "lq")] != 1:
            errors.append(f"{elective}.{y}: expected 1 LQ, got {year_kind_counts[(y, 'lq')]}")

    # Topic count check
    for t in topics:
        if not isinstance(t, dict):
            continue
        tid = t.get("id")
        if not isinstance(tid, str) or not tid:
            continue
        actual_mc = topic_mc.get(tid, 0)
        actual_lq = topic_lq.get(tid, 0)
        if t.get("mc") != actual_mc or t.get("lq") != actual_lq:
            errors.append(
                f"{elective}.{tid}: recorded counts ({t.get('mc')} MC, {t.get('lq')} LQ) "
                f"!= actual ({actual_mc} MC, {actual_lq} LQ)"
            )

    summary = {
        "questions": len(questions),
        "mc": sum(1 for q in questions if isinstance(q, dict) and q.get("type") == "mc"),
        "lq": sum(1 for q in questions if isinstance(q, dict) and q.get("type") == "lq"),
        "question_crop_parts": question_crop_parts,
        "context_crops": len(contexts),
        "scheme_crops": len(schemes),
        "total_verified_crops": question_crop_parts + len(contexts) + len(schemes),
        "cross_topic": cross_count,
        "uncertain_or_boundary": uncertain_count,
        "unclassified": unclass_count,
        "question_ids": seen_ids,
        "canonical_ids": seen_canonical,
    }
    return errors, summary


def validate_p2_directory(
    p2_dir: Path = DEFAULT_P2_DIR,
    *,
    layout_pages_dir: Path = DEFAULT_LAYOUT_PAGES,
) -> list[str]:
    errors: list[str] = []
    index_path = p2_dir / "index.json"
    if not index_path.is_file():
        return [f"missing index file: {index_path}"]

    index = json.loads(index_path.read_text(encoding="utf-8"))
    if not isinstance(index, dict):
        return [f"index must be an object, got {type(index).__name__}"]
    if index.get("schema") != "paper2db.p2-classification-index.v1":
        errors.append(f"index: unexpected schema {index.get('schema')!r}")
    if index.get("paper") != 2 or index.get("lang") != "en":
        errors.append("index: paper/lang must be 2/'en'")
    if index.get("years") != EXPECTED_YEARS:
        errors.append("index: years list does not match 2012-2026 + Sample")
    asset_delivery = index.get("asset_delivery", {})
    if not isinstance(asset_delivery, dict):
        errors.append("index: asset_delivery must be an object")
        asset_delivery = {}
    if asset_delivery.get("status") != "parked-pending-cloud-contract":
        errors.append("index: asset_delivery.status must be 'parked-pending-cloud-contract'")

    _check_privacy(index, "index", errors)

    entries = index.get("electives", [])
    if not isinstance(entries, list):
        errors.append("index: electives must be a list")
        entries = []
    if len(entries) != 4:
        errors.append(f"index: expected 4 electives, got {len(entries)}")

    seen_electives: set[str] = set()
    global_qids: set[str] = set()
    global_cids: set[str] = set()
    agg = Counter()

    for entry in entries:
        if not isinstance(entry, dict):
            errors.append(f"index: elective entry must be an object, got {type(entry).__name__}")
            continue
        el = entry.get("elective")
        seen_electives.add(str(el))
        fpath = p2_dir / str(entry.get("file", ""))
        if not fpath.is_file():
            errors.append(f"index.{el}: missing elective file {fpath}")
            continue
        doc = json.loads(fpath.read_text(encoding="utf-8"))
        sub_errors, summary = validate_elective_doc(doc, layout_pages_dir=layout_pages_dir)
        errors.extend(sub_errors)
        if not summary:
            continue

        for field in ("elective", "section", "book", "book_slug", "title"):
            if entry.get(field) != doc.get(field):
                errors.append(f"index.{el}: {field}={entry.get(field)!r} != file {doc.get(field)!r}")
        entry_ms = entry.get("marking_schemes", {})
        if not isinstance(entry_ms, dict):
            errors.append(f"index.{el}: marking_schemes must be an object")
            entry_ms = {}
        doc_ms = doc.get("marking_schemes", {})
        if not isinstance(doc_ms, dict):
            errors.append(f"index.{el}: file marking_schemes must be an object")
            doc_ms = {}
        for field in ("status", "verified_years", "missing_years"):
            entry_value = entry_ms.get(field)
            doc_value = doc_ms.get(field)
            if entry_value != doc_value:
                errors.append(f"index.{el}: marking_schemes.{field}={entry_value!r} != file {doc_value!r}")
        if doc.get("asset_delivery_status") != asset_delivery.get("status"):
            errors.append(
                f"index.{el}: asset_delivery_status={doc.get('asset_delivery_status')!r} "
                f"!= index.asset_delivery.status {asset_delivery.get('status')!r}"
            )

        # Check index entry counts match file
        expected_counts = {k: v for k, v in summary.items() if k not in ("question_ids", "canonical_ids")}
        if entry.get("counts") != expected_counts:
            errors.append(f"index.{el}: counts mismatch: index={entry.get('counts')} != computed={expected_counts}")

        overlap_q = global_qids & summary["question_ids"]
        overlap_c = global_cids & summary["canonical_ids"]
        if overlap_q:
            errors.append(f"index.{el}: duplicate question IDs across electives: {sorted(overlap_q)[:5]}")
        if overlap_c:
            errors.append(f"index.{el}: duplicate canonical IDs across electives: {sorted(overlap_c)[:5]}")
        global_qids |= summary["question_ids"]
        global_cids |= summary["canonical_ids"]

        for k, v in expected_counts.items():
            agg[k] += v

    if seen_electives != set(EXPECTED_ELECTIVES.keys()):
        errors.append(f"index: electives {sorted(seen_electives)} != {sorted(EXPECTED_ELECTIVES.keys())}")

    expected_totals = {"electives": len(entries), **dict(agg)}
    if index.get("totals") != expected_totals:
        errors.append(f"index: totals mismatch: index={index.get('totals')} != computed={expected_totals}")

    if agg["questions"] != 576 or agg["mc"] != 512 or agg["lq"] != 64:
        errors.append(f"index: expected 576 questions (512 MC, 64 LQ), got {agg['questions']} ({agg['mc']} MC, {agg['lq']} LQ)")

    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Validate Paper 2 E01-E04 classification metadata.")
    parser.add_argument("--dir", type=Path, default=DEFAULT_P2_DIR, help="Path to paper2db/metadata/p2 directory")
    parser.add_argument(
        "--layout-pages",
        type=Path,
        default=DEFAULT_LAYOUT_PAGES,
        help="Path to paper2notes/layout/pages directory for route verification",
    )
    args = parser.parse_args(argv)
    errors = validate_p2_directory(args.dir, layout_pages_dir=args.layout_pages)
    if errors:
        for err in errors:
            print(f"ERROR: {err}", file=sys.stderr)
        print(f"validate_p2_classifications: FAILED ({len(errors)} error(s))", file=sys.stderr)
        return 1
    index = json.loads((args.dir / "index.json").read_text(encoding="utf-8"))
    t = index["totals"]
    print(
        f"validate_p2_classifications: OK "
        f"({t['electives']} electives, {t['questions']} questions [{t['mc']} MC, {t['lq']} LQ], "
        f"{t['total_verified_crops']} verified crop hashes, {t['cross_topic']} cross-topic, "
        f"{t['uncertain_or_boundary']} uncertain/boundary, {t['unclassified']} unclassified)"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
