"""Tests for tracked HKDSE Paper 2 (E01-E04 / Books 6-9) classification metadata."""
from __future__ import annotations

import copy
import io
import json
import shutil
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

from scripts import validate_p2_classifications as p2val

REPO_ROOT = Path(__file__).resolve().parents[2]
P2_DIR = REPO_ROOT / "paper2db" / "metadata" / "p2"
LAYOUT_PAGES = REPO_ROOT / "paper2notes" / "layout" / "pages"


class TrackedP2MetadataTests(unittest.TestCase):
    def test_tracked_metadata_passes_validator(self) -> None:
        errors = p2val.validate_p2_directory(P2_DIR, layout_pages_dir=LAYOUT_PAGES)
        self.assertEqual(errors, [])

    def test_cli_succeeds_on_tracked_metadata(self) -> None:
        out = io.StringIO()
        err = io.StringIO()
        with redirect_stdout(out), redirect_stderr(err):
            rc = p2val.main(["--dir", str(P2_DIR), "--layout-pages", str(LAYOUT_PAGES)])
        self.assertEqual(rc, 0)
        self.assertIn("576 questions", out.getvalue())
        self.assertIn("603 verified crop hashes", out.getvalue())
        self.assertEqual(err.getvalue(), "")

    def test_exact_topic_counts_match_approved_reports(self) -> None:
        expected_topics = {
            "e01_astronomy.json": {
                "e01-scales-and-bodies": (11, 0),
                "e01-celestial-sphere": (7, 0),
                "e01-solar-system-models": (14, 0),
                "e01-orbital-motion": (19, 3),
                "e01-gravitational-energy": (12, 0),
                "e01-angular-size-parallax": (8, 0),
                "e01-brightness-magnitude": (13, 0),
                "e01-stellar-spectra": (11, 0),
                "e01-hr-diagram": (14, 2),
                "e01-doppler-binaries": (10, 0),
                "e01-galaxies-dark-matter": (5, 0),
                "e01-cross-topic": (4, 11),
            },
            "e02_atomic_world.json": {
                "atomic-photoelectric": (22, 5),
                "atomic-rutherford": (16, 0),
                "atomic-spectra": (20, 0),
                "atomic-bohr": (18, 8),
                "atomic-matter-waves": (11, 0),
                "atomic-microscopy": (22, 2),
                "atomic-nanomaterials": (16, 0),
                "atomic-cross-topic": (2, 1),
                "atomic-unclassified": (1, 0),
            },
            "e03_energy.json": {
                "e03-illuminance": (12, 0),
                "e03-lighting-tech": (8, 0),
                "e03-cooking-heating": (7, 0),
                "e03-air-conditioning": (14, 2),
                "e03-buildings-insulation": (24, 0),
                "e03-transportation-ev": (12, 1),
                "e03-solar-energy": (11, 3),
                "e03-wind-energy": (13, 0),
                "e03-hydroelectric": (5, 0),
                "e03-nuclear-energy": (15, 1),
                "e03-energy-sources": (2, 0),
                "e03-cross-topic": (5, 9),
            },
            "e04_medical_physics.json": {
                "e04-vision": (20, 1),
                "e04-hearing": (20, 2),
                "e04-ultrasound": (22, 3),
                "e04-endoscopy": (12, 1),
                "e04-xrays": (15, 0),
                "e04-ct": (5, 0),
                "e04-radionuclide": (21, 2),
                "e04-radiation-safety": (5, 0),
                "e04-cross-topic": (8, 7),
            },
        }
        for filename, expected in expected_topics.items():
            doc = json.loads((P2_DIR / filename).read_text(encoding="utf-8"))
            actual = {t["id"]: (t["mc"], t["lq"]) for t in doc["topics"]}
            self.assertEqual(actual, expected, msg=f"Topic count mismatch in {filename}")

    def test_preserves_special_cases_contexts_and_schemes(self) -> None:
        e01 = json.loads((P2_DIR / "e01_astronomy.json").read_text(encoding="utf-8"))
        e01_q = {q["id"]: q for q in e01["questions"]}
        self.assertEqual(len(e01["contexts"]), 4)
        self.assertEqual(e01_q["2014-A-MC-1.8"]["placement"], "boundary")
        self.assertEqual(e01_q["2014-A-MC-1.8"]["context_ids"], ["2014-A-context-414"])
        self.assertEqual(len(e01_q["2012-A-LQ-structured"]["crops"]), 2)
        self.assertEqual(len(e01_q["Sample-A-LQ-A9"]["crops"]), 2)
        self.assertEqual(sum(1 for q in e01["questions"] if q["note"]), 40)

        e02 = json.loads((P2_DIR / "e02_atomic_world.json").read_text(encoding="utf-8"))
        e02_q = {q["id"]: q for q in e02["questions"]}
        e02_t = {t["id"]: t for t in e02["topics"]}
        self.assertEqual(len(e02["schemes"]), 14)
        self.assertEqual(e02["marking_schemes"]["missing_years"], ["2026", "Sample"])
        self.assertEqual(e02_q["2018-B-MC-2.8"]["placement"], "unclassified")
        self.assertEqual(e02_t[e02_q["2018-B-MC-2.8"]["topic"]]["routes"], [])
        self.assertFalse(e02_q["2026-B-LQ-Q2"]["scheme_available"])
        self.assertEqual(e02_q["2026-B-LQ-Q2"]["scheme_id"], None)
        self.assertTrue(e02_q["2012-B-LQ-structured"]["scheme_available"])
        self.assertEqual(e02_q["2012-B-LQ-structured"]["scheme_id"], "2012-B-scheme")
        self.assertFalse(e02_q["2012-B-MC-2.1"]["scheme_available"])
        self.assertEqual(len(e02_q["2012-B-LQ-structured"]["crops"]), 2)

        e03 = json.loads((P2_DIR / "e03_energy.json").read_text(encoding="utf-8"))
        e03_q = {q["id"]: q for q in e03["questions"]}
        self.assertEqual(sum(1 for q in e03["questions"] if q["placement"] == "boundary"), 14)
        self.assertEqual(sum(1 for q in e03["questions"] if q["placement"] == "cross-topic"), 14)
        self.assertEqual(len(e03_q["2012-C-LQ-structured"]["crops"]), 2)
        self.assertEqual(len(e03_q["2015-C-LQ-structured"]["crops"]), 2)

        e04 = json.loads((P2_DIR / "e04_medical_physics.json").read_text(encoding="utf-8"))
        e04_q = {q["id"]: q for q in e04["questions"]}
        self.assertEqual(len(e04["contexts"]), 1)
        self.assertEqual(e04_q["Sample-D-MC-D4"]["context_ids"], ["Sample-D-context-94"])
        self.assertEqual(
            {q["id"] for q in e04["questions"] if q["placement"] == "uncertain"},
            {"2018-D-MC-4.8", "2019-D-MC-4.2"},
        )
        for qid in ("2016-D-LQ-structured", "2025-D-MC-4.5", "2026-D-MC-4.8", "2026-D-LQ-structured"):
            self.assertTrue(e04_q[qid]["note"], msg=f"Missing secondary-topic note on {qid}")
        self.assertEqual(len(e04_q["2012-D-LQ-structured"]["crops"]), 2)
        self.assertEqual(len(e04_q["2015-D-LQ-structured"]["crops"]), 2)
        self.assertEqual(len(e04_q["2018-D-LQ-structured"]["crops"]), 2)

    def test_no_overlap_with_paper1_or_qb_identifiers(self) -> None:
        index = json.loads((P2_DIR / "index.json").read_text(encoding="utf-8"))
        p2_ids = set()
        for entry in index["electives"]:
            doc = json.loads((P2_DIR / entry["file"]).read_text(encoding="utf-8"))
            for q in doc["questions"]:
                p2_ids.add(q["id"])
                self.assertNotRegex(q["id"], r"^PHY\d+")
        self.assertEqual(len(p2_ids), 576)

        p1_lq = json.loads((REPO_ROOT / "paper2db/metadata/lq/llm_classifications.json").read_text(encoding="utf-8"))
        self.assertTrue(p2_ids.isdisjoint(p1_lq.keys()))

    def test_all_assigned_questions_map_to_existing_book_routes(self) -> None:
        index = json.loads((P2_DIR / "index.json").read_text(encoding="utf-8"))
        for entry in index["electives"]:
            doc = json.loads((P2_DIR / entry["file"]).read_text(encoding="utf-8"))
            topics = {t["id"]: t for t in doc["topics"]}
            for q in doc["questions"]:
                routes = topics[q["topic"]]["routes"]
                if q["placement"] in ("cross-topic", "unclassified"):
                    self.assertEqual(routes, [], msg=f"{q['id']} topic {q['topic']} should not pin routes")
                else:
                    self.assertTrue(routes, msg=f"{q['id']} should map to at least one Book route")
                    for route in routes:
                        self.assertTrue((LAYOUT_PAGES / route).is_file(), msg=f"Missing route {route}")


class ValidatorNegativeTests(unittest.TestCase):
    def setUp(self) -> None:
        self.e01 = json.loads((P2_DIR / "e01_astronomy.json").read_text(encoding="utf-8"))

    def test_rejects_tampered_crop_hash(self) -> None:
        doc = copy.deepcopy(self.e01)
        doc["questions"][0]["crops"][0]["image_rgb_sha256"] = "not-a-sha"
        errors, _ = p2val.validate_elective_doc(doc, layout_pages_dir=LAYOUT_PAGES)
        self.assertTrue(any("image_rgb_sha256" in e for e in errors))

    def test_rejects_missing_question(self) -> None:
        doc = copy.deepcopy(self.e01)
        doc["questions"].pop()
        errors, _ = p2val.validate_elective_doc(doc, layout_pages_dir=LAYOUT_PAGES)
        self.assertTrue(any("expected 1 LQ" in e or "expected 8 MC" in e for e in errors))

    def test_rejects_private_path_and_cloud_uri(self) -> None:
        doc = copy.deepcopy(self.e01)
        doc["questions"][0]["note"] = "/Users/example/private/2012p2.pdf"
        errors, _ = p2val.validate_elective_doc(doc, layout_pages_dir=LAYOUT_PAGES)
        self.assertTrue(any("local filesystem path" in e for e in errors))

        doc2 = copy.deepcopy(self.e01)
        doc2["questions"][0]["note"] = "gs://unapproved-bucket/v1/sha256/abc"
        errors2, _ = p2val.validate_elective_doc(doc2, layout_pages_dir=LAYOUT_PAGES)
        self.assertTrue(any("unapproved cloud storage URI" in e for e in errors2))

    def test_rejects_publisher_qb_identifier(self) -> None:
        doc = copy.deepcopy(self.e01)
        doc["questions"][0]["id"] = "PHY16011101"
        errors, _ = p2val.validate_elective_doc(doc, layout_pages_dir=LAYOUT_PAGES)
        self.assertTrue(any("publisher QB identifier" in e for e in errors))

    def test_rejects_question_number_out_of_range_or_duplicated(self) -> None:
        doc = copy.deepcopy(self.e01)
        doc["questions"][0]["number"] = 9
        errors, _ = p2val.validate_elective_doc(doc, layout_pages_dir=LAYOUT_PAGES)
        self.assertTrue(any("outside 1-8" in e for e in errors), msg=errors)

        doc = copy.deepcopy(self.e01)
        doc["questions"][1]["number"] = doc["questions"][0]["number"]
        errors, _ = p2val.validate_elective_doc(doc, layout_pages_dir=LAYOUT_PAGES)
        self.assertTrue(any("duplicate number" in e for e in errors), msg=errors)

    def test_rejects_swapped_question_number(self) -> None:
        doc = copy.deepcopy(self.e01)
        doc["questions"][0]["number"], doc["questions"][1]["number"] = 2, 1
        errors, _ = p2val.validate_elective_doc(doc, layout_pages_dir=LAYOUT_PAGES)
        self.assertTrue(any("does not match label" in e for e in errors), msg=errors)

    def test_rejects_question_id_label_and_canonical_drift(self) -> None:
        cases = [
            ("label", lambda q: q.__setitem__("label", "9.9"), "does not match label"),
            ("id", lambda q: q.__setitem__("id", "2012-A-MC-1.9"), "id does not match label"),
            ("canonical", lambda q: q.__setitem__("canonical_id", "2012-P2-A.X.1"), "canonical_id does not match label"),
            ("canonical_year", lambda q: q.__setitem__("canonical_id", "2013-P2-A.1.1"), "does not start with"),
            ("year", lambda q: q.__setitem__("id", "2013-A-MC-1.1"), "id does not start with"),
        ]
        for name, mutate, expected in cases:
            with self.subTest(name):
                doc = copy.deepcopy(self.e01)
                mutate(doc["questions"][0])
                errors, _ = p2val.validate_elective_doc(doc, layout_pages_dir=LAYOUT_PAGES)
                self.assertTrue(any(expected in e for e in errors), msg=errors)

    def test_rejects_lq_label_drift(self) -> None:
        doc = copy.deepcopy(self.e01)
        lq = next(q for q in doc["questions"] if q["id"] == "2012-A-LQ-structured")
        lq["label"] = "Q.9"
        errors, _ = p2val.validate_elective_doc(doc, layout_pages_dir=LAYOUT_PAGES)
        self.assertTrue(any("LQ label" in e for e in errors), msg=errors)

    def test_rejects_context_year_mismatch(self) -> None:
        doc = copy.deepcopy(self.e01)
        context = next(c for c in doc["contexts"] if c["year"] == "2014")
        question = next(q for q in doc["questions"] if q["id"] == "2012-A-MC-1.1")
        context["linked_questions"].append(question["id"])
        question["context_ids"].append(context["id"])
        errors, _ = p2val.validate_elective_doc(doc, layout_pages_dir=LAYOUT_PAGES)
        self.assertTrue(any("!= context year" in e for e in errors), msg=errors)

    def test_rejects_duplicate_scheme_id(self) -> None:
        e02 = json.loads((P2_DIR / "e02_atomic_world.json").read_text(encoding="utf-8"))
        doc = copy.deepcopy(e02)
        doc["schemes"][1]["id"] = doc["schemes"][0]["id"]
        errors, _ = p2val.validate_elective_doc(doc, layout_pages_dir=LAYOUT_PAGES)
        self.assertTrue(any("duplicate scheme id" in e for e in errors), msg=errors)

    def test_rejects_scheme_availability_without_answer_record(self) -> None:
        e02 = json.loads((P2_DIR / "e02_atomic_world.json").read_text(encoding="utf-8"))
        doc = copy.deepcopy(e02)
        mc = next(q for q in doc["questions"] if q["type"] == "mc" and q["year"] == "2012")
        mc["scheme_available"] = True
        errors, _ = p2val.validate_elective_doc(doc, layout_pages_dir=LAYOUT_PAGES)
        self.assertTrue(any("scheme_available" in e for e in errors), msg=errors)

        doc = copy.deepcopy(e02)
        lq = next(q for q in doc["questions"] if q["type"] == "lq" and q["year"] == "2012")
        lq["scheme_id"] = None
        lq["scheme_available"] = False
        errors, _ = p2val.validate_elective_doc(doc, layout_pages_dir=LAYOUT_PAGES)
        self.assertTrue(any("scheme_id" in e for e in errors), msg=errors)

    def test_rejects_broken_context_link(self) -> None:
        doc = copy.deepcopy(self.e01)
        doc["contexts"][0]["linked_questions"] = ["2012-A-MC-1.7"]
        errors, _ = p2val.validate_elective_doc(doc, layout_pages_dir=LAYOUT_PAGES)
        self.assertTrue(any("missing back-link" in e for e in errors))

    def test_rejects_nonexistent_route(self) -> None:
        doc = copy.deepcopy(self.e01)
        doc["topics"][0]["routes"] = ["book6/ch01-a-cosmic-journey/9-9.html"]
        errors, _ = p2val.validate_elective_doc(doc, layout_pages_dir=LAYOUT_PAGES)
        self.assertTrue(any("route does not exist" in e for e in errors))

    def test_reports_non_string_route_without_crashing(self) -> None:
        doc = copy.deepcopy(self.e01)
        doc["topics"][0]["routes"] = [5]
        errors, _ = p2val.validate_elective_doc(doc, layout_pages_dir=LAYOUT_PAGES)
        self.assertTrue(any("invalid route" in e for e in errors), msg=errors)

    def test_reports_malformed_records_without_crashing(self) -> None:
        cases = [
            ("non-string elective", lambda d: d.__setitem__("elective", {"bad": 1}), "unknown elective"),
            ("non-list topics", lambda d: d.__setitem__("topics", 5), "topics must be a non-empty list"),
            ("non-dict topic", lambda d: d["topics"].__setitem__(0, "bad"), "topic must be an object"),
            ("missing topic id", lambda d: d["topics"][0].pop("id"), "topic missing id"),
            ("non-list routes", lambda d: d["topics"][0].__setitem__("routes", 5), "routes must be a list"),
            ("non-dict marking_schemes", lambda d: d.__setitem__("marking_schemes", 5), "marking_schemes must be an object"),
            ("non-list verified_years", lambda d: d["marking_schemes"].__setitem__("verified_years", 5), "verified_years must be a list"),
            ("non-list schemes", lambda d: d.__setitem__("schemes", 5), "schemes must be a list"),
            ("non-dict scheme", lambda d: d.__setitem__("schemes", ["bad"]), "scheme must be an object"),
            ("non-dict context", lambda d: d["contexts"].__setitem__(0, 5), "context must be an object"),
            ("non-list linked_questions", lambda d: d["contexts"][0].__setitem__("linked_questions", 5), "linked_questions must be a list"),
            ("non-list questions", lambda d: d.__setitem__("questions", 5), "questions must be a list"),
            ("non-dict question", lambda d: d["questions"].__setitem__(0, 5), "question must be an object"),
            ("non-list related_topics", lambda d: d["questions"][0].__setitem__("related_topics", 5), "related_topics must be a list"),
            ("non-list context_ids", lambda d: d["questions"][0].__setitem__("context_ids", 5), "context_ids must be a list"),
            ("non-list crops", lambda d: d["questions"][0].__setitem__("crops", 5), "at least one crop part"),
            ("non-string placement", lambda d: d["questions"][0].__setitem__("placement", {"bad": 1}), "invalid placement"),
        ]
        for name, mutate, expected in cases:
            with self.subTest(name):
                doc = copy.deepcopy(self.e01)
                mutate(doc)
                errors, _ = p2val.validate_elective_doc(doc, layout_pages_dir=LAYOUT_PAGES)
                self.assertTrue(any(expected in e for e in errors), msg=errors)

    def test_cli_returns_nonzero_on_invalid_copy(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp) / "p2"
            shutil.copytree(P2_DIR, tmp_dir)
            idx_path = tmp_dir / "index.json"
            idx = json.loads(idx_path.read_text(encoding="utf-8"))
            idx["totals"]["questions"] = 999
            idx_path.write_text(json.dumps(idx), encoding="utf-8")

            err = io.StringIO()
            with redirect_stderr(err):
                rc = p2val.main(["--dir", str(tmp_dir), "--layout-pages", str(LAYOUT_PAGES)])
            self.assertEqual(rc, 1)
            self.assertIn("totals mismatch", err.getvalue())

    def test_reports_malformed_index_entries_without_crashing(self) -> None:
        cases = [
            ("elective entry", lambda idx: idx["electives"].__setitem__(0, "bad"), "elective entry must be an object"),
            ("asset delivery", lambda idx: idx.__setitem__("asset_delivery", "bad"), "asset_delivery must be an object"),
            ("elective marking_schemes", lambda idx: idx["electives"][0].__setitem__("marking_schemes", 5), "marking_schemes must be an object"),
            ("electives list", lambda idx: idx.__setitem__("electives", 5), "electives must be a list"),
        ]
        for name, mutate, expected in cases:
            with self.subTest(name), tempfile.TemporaryDirectory() as tmp:
                tmp_dir = Path(tmp) / "p2"
                shutil.copytree(P2_DIR, tmp_dir)
                idx_path = tmp_dir / "index.json"
                idx = json.loads(idx_path.read_text(encoding="utf-8"))
                mutate(idx)
                idx_path.write_text(json.dumps(idx), encoding="utf-8")

                errors = p2val.validate_p2_directory(tmp_dir, layout_pages_dir=LAYOUT_PAGES)
                self.assertTrue(any(expected in e for e in errors), msg=errors)

    def test_rejects_index_metadata_drift(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp) / "p2"
            shutil.copytree(P2_DIR, tmp_dir)
            idx_path = tmp_dir / "index.json"
            idx = json.loads(idx_path.read_text(encoding="utf-8"))
            entry = idx["electives"][0]
            entry["section"] = "B"
            entry["book"] = 7
            entry["book_slug"] = "book7"
            entry["title"] = "Wrong title"
            entry["marking_schemes"]["status"] = "partial"
            entry["marking_schemes"]["verified_years"] = ["2012"]
            idx_path.write_text(json.dumps(idx), encoding="utf-8")
            e01_path = tmp_dir / "e01_astronomy.json"
            doc = json.loads(e01_path.read_text(encoding="utf-8"))
            doc["asset_delivery_status"] = "live"
            e01_path.write_text(json.dumps(doc), encoding="utf-8")

            errors = p2val.validate_p2_directory(tmp_dir, layout_pages_dir=LAYOUT_PAGES)
            for field in ("section", "book", "book_slug", "title", "marking_schemes.status", "marking_schemes.verified_years"):
                self.assertTrue(
                    any(f"index.E01: {field}=" in e for e in errors),
                    msg=f"missing {field}: {errors}",
                )
            self.assertTrue(any("asset_delivery_status" in e for e in errors), msg=errors)


if __name__ == "__main__":
    unittest.main()
