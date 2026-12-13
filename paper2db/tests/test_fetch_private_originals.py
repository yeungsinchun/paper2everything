"""Offline tests for the private originals manifest and safe idempotent restorer."""
from __future__ import annotations

import base64
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "paper2db" / "scripts"))
import fetch_private_originals as fetcher  # noqa: E402


def make_entry(rel_path: str, group: str, data: bytes, generation: str = "1700000000000001") -> dict:
    sha = hashlib.sha256(data).hexdigest()
    md5 = base64.b64encode(hashlib.md5(data).digest()).decode("ascii")
    return {
        "path": rel_path,
        "group": group,
        "size": len(data),
        "sha256": sha,
        "md5": md5,
        "gcs_key": f"v1/sha256/{sha}",
        "gcs_generation": generation,
    }


def make_manifest(entries: list[dict]) -> dict:
    ordered = sorted(entries, key=lambda item: item["path"])
    by_group: dict[str, int] = {}
    unique = set()
    for item in ordered:
        by_group[item["group"]] = by_group.get(item["group"], 0) + 1
        unique.add(item["sha256"])
    return {
        "schema": fetcher.MANIFEST_SCHEMA,
        "gcs": {
            "project_id": fetcher.EXPECTED_PROJECT,
            "bucket": fetcher.EXPECTED_BUCKET,
            "key_prefix": fetcher.EXPECTED_KEY_PREFIX,
        },
        "summary": {
            "total_paths": len(ordered),
            "unique_objects": len(unique),
            "total_bytes": sum(item["size"] for item in ordered),
            "by_group": dict(sorted(by_group.items())),
        },
        "files": ordered,
    }


class LivePrivateOriginalsManifestTests(unittest.TestCase):
    def test_tracked_manifest_validates_exact_scope_and_isolation(self) -> None:
        manifest = fetcher.load_manifest(fetcher.DEFAULT_MANIFEST)
        self.assertEqual(fetcher.validate_manifest(manifest), [])
        self.assertEqual(manifest["gcs"]["bucket"], "p2e-originals-152505675251")
        self.assertEqual(manifest["summary"]["total_paths"], 117)
        self.assertEqual(manifest["summary"]["unique_objects"], 117)
        self.assertEqual(
            manifest["summary"]["by_group"],
            {
                "book5-source-png": 54,
                "exam-ans-pdf": 16,
                "exam-lq-pdf": 16,
                "exam-mc-pdf": 17,
                "exam-performance-pdf": 14,
            },
        )
        ch01 = [
            f for f in manifest["files"]
            if f["path"].startswith("paper2notes/notes/_source/book5-ch01/images/")
        ]
        ch02 = [
            f for f in manifest["files"]
            if f["path"].startswith("paper2notes/notes/_source/book5-ch02/images/")
        ]
        self.assertEqual(len(ch01), 28)
        self.assertEqual(len(ch02), 26)

        # Private originals must never appear in the public website crop manifest.
        public_manifest = json.loads(
            (REPO_ROOT / "paper2notes" / "assets" / "public-crops.manifest.json").read_text(
                encoding="utf-8"
            )
        )
        public_paths = {a["path"] for a in public_manifest.get("assets", [])}
        public_hashes = {a["sha256"] for a in public_manifest.get("assets", [])}
        public_hashes.update(
            it["encoded_sha256"]
            for it in public_manifest.get("planned_electives", {}).get("items", [])
            if it.get("encoded_sha256")
        )
        for entry in manifest["files"]:
            self.assertNotIn(entry["path"], public_paths)
            self.assertNotIn(entry["sha256"], public_hashes)


class FetchPrivateOriginalsBehaviorTests(unittest.TestCase):
    def setUp(self) -> None:
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        self.repo = root / "repo"
        self.repo.mkdir()
        self.outside = root / "outside"
        self.outside.mkdir()

        self.pdf_bytes = b"%PDF-1.7 sample exam bytes"
        self.png_bytes = b"\x89PNG\r\n\x1a\n sample book5 diagram bytes"
        self.pdf_entry = make_entry(
            "paper2db/paper/ans/2025ans.pdf",
            "exam-ans-pdf",
            self.pdf_bytes,
            generation="1794824000000001",
        )
        self.png_entry = make_entry(
            "paper2notes/notes/_source/book5-ch01/images/fig25-03-ionization-knockout.png",
            "book5-source-png",
            self.png_bytes,
            generation="1797145800000002",
        )
        self.manifest = make_manifest([self.pdf_entry, self.png_entry])
        self.payloads = {
            self.pdf_entry["sha256"]: self.pdf_bytes,
            self.png_entry["sha256"]: self.png_bytes,
        }

        auth = mock.patch.object(fetcher, "get_access_token", return_value="test-token")
        self.auth = auth.start()
        self.addCleanup(auth.stop)

        def fake_download(bucket: str, entry: dict, token: str, **_kwargs) -> bytes:
            self.assertEqual(bucket, fetcher.EXPECTED_BUCKET)
            self.assertEqual(token, "test-token")
            return self.payloads[entry["sha256"]]

        dl = mock.patch.object(fetcher, "download_pinned", side_effect=fake_download)
        self.download_patcher = dl
        self.download = dl.start()
        self.addCleanup(dl.stop)

    def test_clean_restore_and_idempotent_rerun(self) -> None:
        selected, restored = fetcher.restore_originals(self.manifest, self.repo)
        self.assertEqual((selected, restored), (2, 2))
        self.assertEqual((self.repo / self.pdf_entry["path"]).read_bytes(), self.pdf_bytes)
        self.assertEqual((self.repo / self.png_entry["path"]).read_bytes(), self.png_bytes)
        self.assertEqual(self.auth.call_count, 1)
        self.assertEqual(self.download.call_count, 2)

        # Second run verifies on disk without touching cloud auth or network.
        selected2, restored2 = fetcher.restore_originals(self.manifest, self.repo)
        self.assertEqual((selected2, restored2), (2, 0))
        self.assertEqual(self.auth.call_count, 1)
        self.assertEqual(self.download.call_count, 2)

        verified, problems = fetcher.verify_originals(self.manifest, self.repo)
        self.assertEqual((verified, problems), (2, []))

    def test_inconsistent_local_bytes_refused_before_any_download(self) -> None:
        target = self.repo / self.pdf_entry["path"]
        target.parent.mkdir(parents=True)
        target.write_bytes(b"corrupted or modified local pdf")
        with self.assertRaisesRegex(ValueError, "refusing to overwrite"):
            fetcher.restore_originals(self.manifest, self.repo)
        self.assertEqual(target.read_bytes(), b"corrupted or modified local pdf")
        self.assertFalse((self.repo / self.png_entry["path"]).exists())
        self.auth.assert_not_called()
        self.download.assert_not_called()

    def test_symlink_destination_refused_before_any_download(self) -> None:
        (self.repo / "paper2db" / "paper").mkdir(parents=True)
        (self.repo / "paper2db" / "paper" / "ans").symlink_to(
            self.outside, target_is_directory=True
        )
        with self.assertRaisesRegex(ValueError, "Refusing symlink"):
            fetcher.restore_originals(self.manifest, self.repo)
        self.assertFalse((self.outside / "2025ans.pdf").exists())
        self.auth.assert_not_called()
        self.download.assert_not_called()

    def test_selective_restore_by_group_and_pattern(self) -> None:
        selected, restored = fetcher.restore_originals(
            self.manifest, self.repo, groups=["book5-source-png"]
        )
        self.assertEqual((selected, restored), (1, 1))
        self.assertTrue((self.repo / self.png_entry["path"]).is_file())
        self.assertFalse((self.repo / self.pdf_entry["path"]).exists())

        with self.assertRaisesRegex(ValueError, "No manifest entries match"):
            fetcher.restore_originals(self.manifest, self.repo, patterns=["paper2db/paper/mc/*.pdf"])

    def test_validate_manifest_rejects_forbidden_path_and_summary_drift(self) -> None:
        bad_entry = make_entry("paper2notes/notes/dse/mc/01/2012_q1.png", "book5-source-png", b"x")
        bad_manifest = make_manifest([bad_entry])
        errors = fetcher.validate_manifest(bad_manifest)
        self.assertTrue(any("invalid path/group pair" in err for err in errors))

        drifted = make_manifest([self.pdf_entry])
        drifted["summary"]["total_bytes"] += 1
        errors2 = fetcher.validate_manifest(drifted)
        self.assertTrue(any("summary.total_bytes" in err for err in errors2))

        uppercase = make_entry("paper2db/paper/ans/2012ANS.PDF", "exam-ans-pdf", b"x")
        errors3 = fetcher.validate_manifest(make_manifest([uppercase]))
        self.assertTrue(any("invalid path/group pair" in err for err in errors3))

    def test_staging_file_is_ignored_for_every_restored_original(self) -> None:
        real_link = os.link
        for entry, data in (
            (self.pdf_entry, self.pdf_bytes),
            (self.png_entry, self.png_bytes),
        ):
            with self.subTest(suffix=Path(entry["path"]).suffix):
                dest = self.repo / entry["path"]
                staged: list[Path] = []

                def recording_link(src, dst, *args, **kwargs):
                    staged.append(Path(src))
                    real_link(src, dst, *args, **kwargs)

                with mock.patch.object(fetcher.os, "link", side_effect=recording_link):
                    fetcher.write_new(dest, data)
                leftover = Path(entry["path"]).parent / staged[-1].name
                result = subprocess.run(
                    ["git", "check-ignore", "--no-index", "--quiet", str(leftover)],
                    cwd=REPO_ROOT,
                    check=False,
                )
                self.assertEqual(result.returncode, 0, f"{leftover} is not ignored")

    def test_download_pinned_verifies_generation_and_hash(self) -> None:
        self.download_patcher.stop()

        class FakeResp:
            def __init__(self, body: bytes, gen: str) -> None:
                self._body = body
                self.headers = {"x-goog-generation": gen}

            def read(self) -> bytes:
                return self._body

            def __enter__(self) -> "FakeResp":
                return self

            def __exit__(self, *_args) -> None:
                return None

        with mock.patch.object(
            fetcher, "urlopen", return_value=FakeResp(self.pdf_bytes, "999999999")
        ):
            with self.assertRaisesRegex(ValueError, "Generation mismatch"):
                fetcher.download_pinned(fetcher.EXPECTED_BUCKET, self.pdf_entry, "tok", retries=1)

        with mock.patch.object(
            fetcher, "urlopen", return_value=FakeResp(b"wrong bytes", self.pdf_entry["gcs_generation"])
        ):
            with self.assertRaisesRegex(ValueError, "Size mismatch"):
                fetcher.download_pinned(fetcher.EXPECTED_BUCKET, self.pdf_entry, "tok", retries=1)

        with mock.patch.object(
            fetcher,
            "urlopen",
            return_value=FakeResp(b"X" * len(self.pdf_bytes), self.pdf_entry["gcs_generation"]),
        ):
            with self.assertRaisesRegex(ValueError, "SHA-256 mismatch"):
                fetcher.download_pinned(fetcher.EXPECTED_BUCKET, self.pdf_entry, "tok", retries=1)

        with mock.patch.object(
            fetcher,
            "urlopen",
            return_value=FakeResp(self.pdf_bytes, self.pdf_entry["gcs_generation"]),
        ) as mocked_open:
            got = fetcher.download_pinned(fetcher.EXPECTED_BUCKET, self.pdf_entry, "tok", retries=1)
            self.assertEqual(got, self.pdf_bytes)
            req = mocked_open.call_args.args[0]
            self.assertIn(f"generation={self.pdf_entry['gcs_generation']}", req.full_url)
            self.assertEqual(req.get_header("Authorization"), "Bearer tok")


if __name__ == "__main__":
    unittest.main()
