"""The copyrighted corpus stays ignored while the retained catalog stays trackable."""
from __future__ import annotations

import subprocess
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]


def ignored(path: str) -> bool:
    result = subprocess.run(
        ["git", "check-ignore", "--no-index", "--quiet", path],
        cwd=REPO,
        check=False,
    )
    if result.returncode not in (0, 1):
        raise AssertionError(f"git check-ignore failed for {path}")
    return result.returncode == 0


class CorpusExclusionTests(unittest.TestCase):
    def test_nested_qb_corpus_and_pdfs_are_ignored(self) -> None:
        for path in (
            "paper2db/somebank/qb/QB_101/1_ch01_LQ_e.docx",
            "paper2db/somebank/qb-pdf/QB_101/1_ch01_LQ_e.pdf",
            "paper2db/qb/QB_101/1_ch01_LQ_e.docx",
        ):
            with self.subTest(path=path):
                self.assertTrue(ignored(path))


class RetainedCatalogTests(unittest.TestCase):
    def test_catalog_records_are_not_ignored(self) -> None:
        for path in (
            "paper2db/metadata/qb/banks.json",
            "paper2db/metadata/qb/source-manifest.json",
            "paper2db/metadata/qb-catalog/qb/index.json",
            "paper2db/metadata/qb-catalog/qb/manifest.json",
            "paper2db/metadata/qb-catalog/qb/items/QB_101.json",
            "paper2db/metadata/qb-catalog/dse-mc/index.json",
            "paper2db/metadata/qb-catalog/dse-lq/manifest.json",
            "paper2db/metadata/qb-catalog/crop-sha256.json",
        ):
            with self.subTest(path=path):
                self.assertFalse(ignored(path))

    def test_no_tracked_catalog_file_is_ignored(self) -> None:
        tracked = subprocess.run(
            ["git", "ls-files", "paper2db/metadata"],
            cwd=REPO,
            check=True,
            capture_output=True,
            text=True,
        ).stdout.split()
        self.assertTrue(tracked)
        for path in tracked:
            with self.subTest(path=path):
                self.assertFalse(ignored(path))

    def test_local_staging_stays_ignored(self) -> None:
        self.assertTrue(ignored("paper2db/qb-web-ui-staging/qb/crops/PHY11011101.png"))

    def test_non_json_files_in_the_catalog_directory_stay_ignored(self) -> None:
        for path in (
            "paper2db/metadata/qb-catalog/qb/1_ch01_LQ_e.docx",
            "paper2db/metadata/qb-catalog/qb/items/1_ch01_LQ_e.docx",
        ):
            with self.subTest(path=path):
                self.assertTrue(ignored(path))

    def test_private_originals_are_ignored_while_markdown_and_manifest_stay_tracked(self) -> None:
        for path in (
            "paper2db/paper/ans/2025ans.pdf",
            "paper2db/paper/lq/2025p1b.pdf",
            "paper2db/paper/mc/2025p1a.pdf",
            "paper2db/paper/performance/2025 performance.pdf",
            "paper2notes/notes/_source/book5-ch01/images/fig25-03-ionization-knockout.png",
            "paper2notes/notes/_source/book5-ch02/images/fig26-03-dice-graph.png",
        ):
            with self.subTest(ignored_path=path):
                self.assertTrue(ignored(path))
        for path in (
            "paper2db/paper/performance/2025 performance.md",
            "paper2db/metadata/private-originals.manifest.json",
            "paper2notes/notes/_source/book5-ch01/images/INDEX.md",
            "paper2notes/notes/_source/book5-ch02/images/INDEX.md",
        ):
            with self.subTest(tracked_path=path):
                self.assertFalse(ignored(path))


if __name__ == "__main__":
    unittest.main()
