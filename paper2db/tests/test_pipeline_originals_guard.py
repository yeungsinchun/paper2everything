"""Pipeline stages with absent private originals must point at the restore path."""
from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
PIPELINE = REPO / "paper2db" / "pipeline"

STAGE_GROUPS = {
    "mc-anchors": "exam-mc-pdf",
    "mc-split": "exam-mc-pdf",
    "lq-pages": "exam-lq-pdf",
    "lq-crops": "exam-lq-pdf",
    "lq-answers": "exam-ans-pdf",
    "keys": "exam-ans-pdf",
}


class PipelineOriginalsGuardTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.script = self.root / "pipeline"
        shutil.copyfile(PIPELINE, self.script)
        self.restore_script = self.root / "scripts" / "fetch_private_originals.py"
        self.restore_script.parent.mkdir()
        shutil.copyfile(REPO / "paper2db" / "scripts" / "fetch_private_originals.py", self.restore_script)

    def run_stage(self, stage: str, *args: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            [sys.executable, str(self.script), "--only", stage, *args],
            cwd=REPO,
            capture_output=True,
            text=True,
            check=False,
        )

    def test_missing_source_pdfs_fail_with_restore_hint(self) -> None:
        for stage, group in STAGE_GROUPS.items():
            with self.subTest(stage=stage):
                result = self.run_stage(stage)
                self.assertNotEqual(result.returncode, 0)
                self.assertIn("Missing source PDFs", result.stderr)
                self.assertIn(
                    f"python3 {self.restore_script} --group {group}",
                    result.stderr,
                )

    def test_year_filter_that_matches_no_paper_succeeds(self) -> None:
        for rel_path in (
            "paper/mc/2012p1a.pdf",
            "paper/lq/2012p1b.pdf",
            "paper/ans/2012ans.pdf",
        ):
            source = self.root / rel_path
            source.parent.mkdir(parents=True, exist_ok=True)
            source.write_bytes(b"%PDF-1.7 placeholder")
        for stage in ("mc-anchors", "lq-pages", "lq-answers"):
            with self.subTest(stage=stage):
                result = self.run_stage(stage, "--years", "1999")
                self.assertEqual(result.returncode, 0, result.stderr)


if __name__ == "__main__":
    unittest.main()
