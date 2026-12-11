"""Selective private crop materialization, with no cloud credentials needed."""
from __future__ import annotations

import hashlib
from pathlib import Path
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from fetch_staging_crops import fetch_crops, KEY_PREFIX


class FetchStagingCropsTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.staging = root / "qb-web-ui-staging"
        self.source = root / "mirror"
        self.data = b"known crop bytes"
        self.sha = hashlib.sha256(self.data).hexdigest()
        self.a = "dse-lq/crops/2012-q1.png"
        self.b = "dse-lq/sections/01_Temperature/2012-q1.png"
        self.c = "qb/crops/PHY11011101.png"
        self.inventory = {self.a: self.sha, self.b: self.sha, self.c: "f" * 64}
        self.obj = self.source / KEY_PREFIX / self.sha
        self.obj.parent.mkdir(parents=True)
        self.obj.write_bytes(self.data)

    def fetch(self, *patterns: str) -> tuple[int, int]:
        return fetch_crops(self.inventory, list(patterns), self.staging, source_dir=self.source)

    def test_only_selected_paths_are_written_and_reused(self) -> None:
        self.assertEqual(self.fetch("dse-lq/*"), (2, 2))
        self.assertEqual((self.staging / self.a).read_bytes(), self.data)
        self.assertEqual((self.staging / self.b).read_bytes(), self.data)
        self.assertFalse((self.staging / self.c).exists())
        self.obj.unlink()
        self.assertEqual(self.fetch("dse-lq/*"), (2, 0))

    def test_corrupt_bytes_are_rejected_before_writing(self) -> None:
        self.obj.write_bytes(b"corrupt")
        with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
            self.fetch(self.a)
        self.assertFalse((self.staging / self.a).exists())

    def test_modified_local_file_is_never_overwritten(self) -> None:
        local = self.staging / self.b
        local.parent.mkdir(parents=True)
        local.write_bytes(b"local changes")
        with self.assertRaisesRegex(ValueError, "Local crop differs"):
            self.fetch("dse-lq/*")
        self.assertEqual(local.read_bytes(), b"local changes")
        self.assertFalse((self.staging / self.a).exists())

    def test_unknown_paths_are_rejected_before_fetch(self) -> None:
        with self.assertRaisesRegex(ValueError, "No catalogued crops match"):
            self.fetch(self.a, "not-in-catalog.png")
        self.assertFalse(self.staging.exists())

    def test_invalid_catalog_path_cannot_escape_staging(self) -> None:
        name = "qb/../../outside.png"
        self.inventory[name] = self.sha
        with self.assertRaisesRegex(ValueError, "Invalid catalog crop entry"):
            self.fetch(name)
        self.assertFalse(self.staging.exists())

    def test_symlink_destination_is_rejected(self) -> None:
        self.staging.mkdir()
        (self.staging / "dse-lq").symlink_to(self.source, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "Refusing symlink"):
            self.fetch(self.a)
        self.assertFalse((self.source / "crops").exists())


if __name__ == "__main__":
    unittest.main()
