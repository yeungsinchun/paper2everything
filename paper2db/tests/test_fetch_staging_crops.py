"""Selective private crop materialization, with no cloud credentials needed."""
from __future__ import annotations

import hashlib
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import fetch_staging_crops as fetcher


class FetchStagingCropsTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.staging = root / "qb-web-ui-staging"
        self.outside = root / "outside"
        self.outside.mkdir()
        self.data = b"known crop bytes"
        self.sha = hashlib.sha256(self.data).hexdigest()
        self.a = "dse-lq/crops/2012-q1.png"
        self.b = "dse-lq/sections/01_Temperature/2012-q1.png"
        self.c = "qb/crops/PHY11011101.png"
        self.inventory = {self.a: self.sha, self.b: self.sha, self.c: "f" * 64}
        auth = mock.patch.object(fetcher.subprocess, "check_output", return_value="test-token\n")
        download = mock.patch.object(fetcher, "cloud_bytes", return_value=self.data)
        self.auth = auth.start()
        self.download = download.start()
        self.addCleanup(auth.stop)
        self.addCleanup(download.stop)

    def fetch(self, *patterns: str) -> tuple[int, int]:
        return fetcher.fetch_crops(self.inventory, list(patterns), self.staging)

    def assert_no_download(self) -> None:
        self.auth.assert_not_called()
        self.download.assert_not_called()

    def test_only_selected_paths_are_written_and_reused(self) -> None:
        self.assertEqual(self.fetch("dse-lq/*"), (2, 2))
        self.assertEqual((self.staging / self.a).read_bytes(), self.data)
        self.assertEqual((self.staging / self.b).read_bytes(), self.data)
        self.assertFalse((self.staging / self.c).exists())
        self.assertEqual(self.fetch("dse-lq/*"), (2, 0))
        self.auth.assert_called_once_with(["gcloud", "auth", "print-access-token"], text=True)
        self.download.assert_called_once_with(self.sha, "test-token")

    def test_corrupt_bytes_are_rejected_before_writing(self) -> None:
        self.download.return_value = b"corrupt"
        with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
            self.fetch(self.a)
        self.assertFalse((self.staging / self.a).exists())
        self.download.assert_called_once_with(self.sha, "test-token")

    def test_modified_local_file_is_never_overwritten(self) -> None:
        local = self.staging / self.b
        local.parent.mkdir(parents=True)
        local.write_bytes(b"local changes")
        with self.assertRaisesRegex(ValueError, "Local crop differs"):
            self.fetch("dse-lq/*")
        self.assertEqual(local.read_bytes(), b"local changes")
        self.assertFalse((self.staging / self.a).exists())
        self.assert_no_download()

    def test_unknown_paths_are_rejected_before_fetch(self) -> None:
        with self.assertRaisesRegex(ValueError, "No catalogued crops match"):
            self.fetch(self.a, "not-in-catalog.png")
        self.assertFalse(self.staging.exists())
        self.assert_no_download()

    def test_invalid_catalog_path_cannot_escape_staging(self) -> None:
        name = "qb/../../outside.png"
        self.inventory[name] = self.sha
        with self.assertRaisesRegex(ValueError, "Invalid catalog crop entry"):
            self.fetch(name)
        self.assertFalse(self.staging.exists())
        self.assert_no_download()

    def test_symlink_destination_is_rejected(self) -> None:
        self.staging.mkdir()
        (self.staging / "dse-lq").symlink_to(self.outside, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "Refusing symlink"):
            self.fetch(self.a)
        self.assertFalse((self.outside / "crops").exists())
        self.assert_no_download()

    def test_cli_fetches_selected_path_from_gcs(self) -> None:
        with (
            mock.patch.object(fetcher, "STAGING_ROOT", self.staging),
            mock.patch.object(fetcher, "load_crop_inventory", return_value=self.inventory),
            mock.patch.object(sys, "argv", ["fetch_staging_crops.py", self.a]),
        ):
            fetcher.main()
        self.assertEqual((self.staging / self.a).read_bytes(), self.data)
        self.assertFalse((self.staging / self.b).exists())
        self.download.assert_called_once_with(self.sha, "test-token")

    def test_cli_rejects_removed_mirror_option(self) -> None:
        with (
            mock.patch.object(fetcher, "STAGING_ROOT", self.staging),
            mock.patch.object(fetcher, "load_crop_inventory", return_value=self.inventory),
            mock.patch.object(sys, "argv", ["fetch_staging_crops.py", "--source-dir", str(self.outside), self.a]),
        ):
            with self.assertRaises(SystemExit) as exc:
                fetcher.main()
        self.assertEqual(exc.exception.code, 2)
        self.assertFalse(self.staging.exists())
        self.assert_no_download()


if __name__ == "__main__":
    unittest.main()
