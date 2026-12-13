#!/usr/bin/env python3
"""Safely restore hash- and generation-pinned private originals from GCS.

Restores tracked-manifest private source files (HKDSE original exam PDFs and
Book 5 authoring source PNGs) from gs://p2e-originals-152505675251 without
ever overwriting inconsistent local bytes, modifying cloud objects, or touching
the public website crop manifest.
"""
from __future__ import annotations

import argparse
import base64
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from fnmatch import fnmatchcase
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.parse import quote
from urllib.request import Request, urlopen

REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_MANIFEST = REPO_ROOT / "paper2db" / "metadata" / "private-originals.manifest.json"
MANIFEST_SCHEMA = "paper2everything.private-originals-manifest.v1"
EXPECTED_PROJECT = "paper2notes-site"
EXPECTED_BUCKET = "p2e-originals-152505675251"
EXPECTED_KEY_PREFIX = "v1/sha256/"
DEFAULT_DOWNLOAD_BASE = "https://storage.googleapis.com/download/storage/v1/b"

SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
MD5_B64_RE = re.compile(r"^[A-Za-z0-9+/]{22}==$")
GENERATION_RE = re.compile(r"^[1-9][0-9]*$")

GROUP_RULES: dict[str, tuple[tuple[str, ...], str]] = {
    "exam-ans-pdf": (("paper2db/paper/ans/",), ".pdf"),
    "exam-lq-pdf": (("paper2db/paper/lq/",), ".pdf"),
    "exam-mc-pdf": (("paper2db/paper/mc/",), ".pdf"),
    "exam-performance-pdf": (("paper2db/paper/performance/",), ".pdf"),
    "book5-source-png": (
        (
            "paper2notes/notes/_source/book5-ch01/images/",
            "paper2notes/notes/_source/book5-ch02/images/",
        ),
        ".png",
    ),
}


def sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def md5_b64(data: bytes) -> str:
    return base64.b64encode(hashlib.md5(data).digest()).decode("ascii")


def load_manifest(path: Path = DEFAULT_MANIFEST) -> dict:
    raw = path.read_text(encoding="utf-8")
    data = json.loads(raw)
    if not isinstance(data, dict):
        raise ValueError(f"Manifest root must be a JSON object: {path}")
    return data


def _is_allowed_entry_path(rel_path: object, group: object) -> bool:
    if not isinstance(rel_path, str) or not isinstance(group, str):
        return False
    rule = GROUP_RULES.get(group)
    if rule is None:
        return False
    prefixes, suffix = rule
    if "\\" in rel_path or "\x00" in rel_path or rel_path.startswith("/"):
        return False
    posix = PurePosixPath(rel_path)
    if posix.is_absolute() or ".." in posix.parts or posix.as_posix() != rel_path:
        return False
    for prefix in prefixes:
        if rel_path.startswith(prefix):
            rest = rel_path[len(prefix) :]
            return bool(rest) and "/" not in rest and rest.lower().endswith(suffix)
    return False


def validate_manifest(manifest: dict) -> list[str]:
    errors: list[str] = []
    if manifest.get("schema") != MANIFEST_SCHEMA:
        errors.append(
            f"Unexpected schema {manifest.get('schema')!r} (expected {MANIFEST_SCHEMA!r})"
        )

    gcs = manifest.get("gcs")
    if not isinstance(gcs, dict):
        errors.append("Missing gcs metadata object")
        key_prefix = EXPECTED_KEY_PREFIX
    else:
        if gcs.get("project_id") != EXPECTED_PROJECT:
            errors.append(
                f"Unexpected gcs.project_id {gcs.get('project_id')!r} (expected {EXPECTED_PROJECT!r})"
            )
        if gcs.get("bucket") != EXPECTED_BUCKET:
            errors.append(
                f"Unexpected gcs.bucket {gcs.get('bucket')!r} (expected {EXPECTED_BUCKET!r})"
            )
        key_prefix = gcs.get("key_prefix")
        if key_prefix != EXPECTED_KEY_PREFIX:
            errors.append(
                f"Unexpected gcs.key_prefix {key_prefix!r} (expected {EXPECTED_KEY_PREFIX!r})"
            )
            key_prefix = EXPECTED_KEY_PREFIX

    files = manifest.get("files")
    if not isinstance(files, list) or not files:
        errors.append("Manifest files[] must be a non-empty list")
        return errors

    seen_paths: set[str] = set()
    unique_objects: dict[str, tuple[int, str, str]] = {}
    group_counts: dict[str, int] = defaultdict(int)
    total_bytes = 0
    prev_path = ""

    for idx, entry in enumerate(files):
        if not isinstance(entry, dict):
            errors.append(f"files[{idx}] is not an object")
            continue
        rel_path = entry.get("path")
        group = entry.get("group")
        if not _is_allowed_entry_path(rel_path, group):
            errors.append(
                f"files[{idx}] has invalid path/group pair: {rel_path!r} / {group!r}"
            )
            continue
        assert isinstance(rel_path, str) and isinstance(group, str)
        if rel_path in seen_paths:
            errors.append(f"Duplicate manifest path: {rel_path}")
        seen_paths.add(rel_path)
        if prev_path and rel_path < prev_path:
            errors.append(
                f"Manifest files[] is not deterministically sorted at {rel_path!r} (after {prev_path!r})"
            )
        prev_path = rel_path

        size = entry.get("size")
        sha = entry.get("sha256")
        md5 = entry.get("md5")
        gcs_key = entry.get("gcs_key")
        gen = entry.get("gcs_generation")

        if not isinstance(size, int) or isinstance(size, bool) or size <= 0:
            errors.append(f"files[{idx}] ({rel_path}) has invalid size: {size!r}")
        if not isinstance(sha, str) or not SHA256_RE.fullmatch(sha):
            errors.append(f"files[{idx}] ({rel_path}) has invalid sha256: {sha!r}")
        if not isinstance(md5, str) or not MD5_B64_RE.fullmatch(md5):
            errors.append(f"files[{idx}] ({rel_path}) has invalid md5: {md5!r}")
        if isinstance(sha, str) and gcs_key != f"{key_prefix}{sha}":
            errors.append(
                f"files[{idx}] ({rel_path}) gcs_key {gcs_key!r} != {key_prefix + sha!r}"
            )
        if not isinstance(gen, str) or not GENERATION_RE.fullmatch(gen):
            errors.append(
                f"files[{idx}] ({rel_path}) has invalid gcs_generation: {gen!r}"
            )

        if (
            isinstance(size, int)
            and not isinstance(size, bool)
            and size > 0
            and isinstance(sha, str)
            and isinstance(md5, str)
            and isinstance(gen, str)
        ):
            prev_obj = unique_objects.get(sha)
            cur_obj = (size, md5, gen)
            if prev_obj is not None and prev_obj != cur_obj:
                errors.append(f"Conflicting object metadata for sha256 {sha}")
            unique_objects[sha] = cur_obj
            total_bytes += size
        group_counts[group] += 1

    summary = manifest.get("summary")
    if not isinstance(summary, dict):
        errors.append("Missing summary object")
    else:
        if summary.get("total_paths") != len(files):
            errors.append(
                f"summary.total_paths ({summary.get('total_paths')}) != {len(files)}"
            )
        if summary.get("unique_objects") != len(unique_objects):
            errors.append(
                f"summary.unique_objects ({summary.get('unique_objects')}) != {len(unique_objects)}"
            )
        if summary.get("total_bytes") != total_bytes:
            errors.append(
                f"summary.total_bytes ({summary.get('total_bytes')}) != {total_bytes}"
            )
        declared_groups = summary.get("by_group")
        if declared_groups != dict(sorted(group_counts.items())):
            errors.append(
                f"summary.by_group ({declared_groups}) != {dict(sorted(group_counts.items()))}"
            )

    return errors


def select_entries(
    manifest: dict,
    patterns: list[str] | None = None,
    groups: list[str] | None = None,
) -> list[dict]:
    files: list[dict] = list(manifest["files"])
    if groups:
        unknown = sorted(set(groups) - set(GROUP_RULES))
        if unknown:
            raise ValueError(
                f"Unknown group(s): {', '.join(unknown)} (valid: {', '.join(sorted(GROUP_RULES))})"
            )
        wanted_groups = set(groups)
        files = [entry for entry in files if entry["group"] in wanted_groups]
    if not patterns:
        return files

    selected_by_path: dict[str, dict] = {}
    for pattern in patterns:
        matches = [entry for entry in files if fnmatchcase(entry["path"], pattern)]
        if not matches:
            raise ValueError(f"No manifest entries match {pattern!r}")
        for entry in matches:
            selected_by_path[entry["path"]] = entry
    return [selected_by_path[p] for p in sorted(selected_by_path)]


def safe_local_path(repo_root: Path, rel_path: str) -> Path:
    root = repo_root.resolve()
    if repo_root.is_symlink():
        raise ValueError(f"Refusing symlink root: {repo_root}")
    current = root
    for part in PurePosixPath(rel_path).parts:
        current = current / part
        if current.is_symlink():
            raise ValueError(f"Refusing symlink path: {current}")
    resolved = current.resolve()
    try:
        resolved.relative_to(root)
    except ValueError as exc:
        raise ValueError(f"Refusing path escaping repo root: {rel_path}") from exc
    return current


def inspect_local_file(path: Path, entry: dict) -> str:
    if not path.exists():
        return "missing"
    if not path.is_file():
        raise ValueError(
            f"Local path is not a regular file; preserve and inspect {path}"
        )
    data = path.read_bytes()
    if (
        len(data) != entry["size"]
        or sha256_hex(data) != entry["sha256"]
        or md5_b64(data) != entry["md5"]
    ):
        raise ValueError(
            f"Local original differs from manifest; refusing to overwrite {path}"
        )
    return "verified"


def get_access_token() -> str:
    env_token = os.environ.get("GOOGLE_OAUTH_ACCESS_TOKEN", "").strip()
    if env_token:
        return env_token
    token = subprocess.check_output(
        ["gcloud", "auth", "print-access-token"], text=True
    ).strip()
    if not token:
        raise ValueError("gcloud auth print-access-token returned empty output")
    return token


def download_pinned(
    bucket: str,
    entry: dict,
    token: str,
    *,
    download_base: str = DEFAULT_DOWNLOAD_BASE,
    retries: int = 4,
) -> bytes:
    encoded_bucket = quote(bucket, safe="")
    encoded_key = quote(entry["gcs_key"], safe="")
    gen = entry["gcs_generation"]
    url = (
        f"{download_base.rstrip('/')}/{encoded_bucket}/o/{encoded_key}"
        f"?alt=media&generation={quote(gen, safe='')}"
    )
    last_exc: Exception | None = None
    for attempt in range(retries):
        try:
            req = Request(url, headers={"Authorization": f"Bearer {token}"})
            with urlopen(req, timeout=120) as resp:
                resp_gen = resp.headers.get("x-goog-generation")
                data = resp.read()
            if resp_gen and str(resp_gen) != str(gen):
                raise ValueError(
                    f"Generation mismatch for {entry['gcs_key']}: expected {gen}, got {resp_gen}"
                )
            if len(data) != entry["size"]:
                raise ValueError(
                    f"Size mismatch for {entry['gcs_key']}: expected {entry['size']}, got {len(data)}"
                )
            actual_sha = sha256_hex(data)
            if actual_sha != entry["sha256"]:
                raise ValueError(
                    f"SHA-256 mismatch for {entry['gcs_key']}: expected {entry['sha256']}, got {actual_sha}"
                )
            actual_md5 = md5_b64(data)
            if actual_md5 != entry["md5"]:
                raise ValueError(
                    f"MD5 mismatch for {entry['gcs_key']}: expected {entry['md5']}, got {actual_md5}"
                )
            return data
        except HTTPError as exc:
            last_exc = exc
            if exc.code not in {408, 429, 500, 502, 503, 504} or attempt == retries - 1:
                raise
        except (URLError, TimeoutError, OSError) as exc:
            last_exc = exc
            if attempt == retries - 1:
                raise
        time.sleep(2 ** attempt)
    assert last_exc is not None
    raise last_exc


def write_new(path: Path, data: bytes) -> None:
    """Publish verified bytes atomically without replacing any existing path."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        temp_path = Path(temp.name)
        try:
            temp.write(data)
            temp.close()
            os.link(temp_path, path)
        finally:
            temp_path.unlink(missing_ok=True)


def verify_originals(
    manifest: dict,
    repo_root: Path,
    *,
    patterns: list[str] | None = None,
    groups: list[str] | None = None,
) -> tuple[int, list[str]]:
    errors = validate_manifest(manifest)
    if errors:
        return 0, errors
    selected = select_entries(manifest, patterns=patterns, groups=groups)
    verified = 0
    problems: list[str] = []
    for entry in selected:
        try:
            target = safe_local_path(repo_root, entry["path"])
            state = inspect_local_file(target, entry)
        except ValueError as exc:
            problems.append(str(exc))
            continue
        if state == "missing":
            problems.append(f"Missing local original: {entry['path']}")
        else:
            verified += 1
    return verified, problems


def restore_originals(
    manifest: dict,
    repo_root: Path,
    *,
    patterns: list[str] | None = None,
    groups: list[str] | None = None,
    download_base: str = DEFAULT_DOWNLOAD_BASE,
    concurrency: int = 4,
    retries: int = 4,
) -> tuple[int, int]:
    errors = validate_manifest(manifest)
    if errors:
        raise ValueError("Invalid manifest:\n  - " + "\n  - ".join(errors))

    selected = select_entries(manifest, patterns=patterns, groups=groups)
    missing_by_object: dict[tuple[str, str], list[tuple[dict, Path]]] = defaultdict(list)

    # Check every selected destination before authenticating or downloading so an
    # inconsistent local file stops immediately with zero cloud calls and zero writes.
    for entry in selected:
        target = safe_local_path(repo_root, entry["path"])
        state = inspect_local_file(target, entry)
        if state == "missing":
            key = (entry["sha256"], entry["gcs_generation"])
            missing_by_object[key].append((entry, target))

    if not missing_by_object:
        return len(selected), 0

    bucket = manifest["gcs"]["bucket"]
    token = get_access_token()

    def fetch_group(items: list[tuple[dict, Path]]) -> int:
        exemplar = items[0][0]
        data = download_pinned(
            bucket,
            exemplar,
            token,
            download_base=download_base,
            retries=retries,
        )
        for _entry, dest in items:
            write_new(dest, data)
        return len(items)

    workers = max(1, min(concurrency, len(missing_by_object)))
    with ThreadPoolExecutor(max_workers=workers) as executor:
        restored = sum(executor.map(fetch_group, missing_by_object.values()))
    return len(selected), restored


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "patterns",
        nargs="*",
        help="Optional repo-relative paths or glob patterns (default: all manifest entries)",
    )
    parser.add_argument(
        "--manifest",
        type=Path,
        default=DEFAULT_MANIFEST,
        help="Path to private originals manifest JSON",
    )
    parser.add_argument(
        "--repo-root",
        type=Path,
        default=REPO_ROOT,
        help="Repository root directory to restore into or verify",
    )
    parser.add_argument(
        "--group",
        action="append",
        dest="groups",
        default=None,
        help=f"Filter by group ({', '.join(sorted(GROUP_RULES))}); repeatable",
    )
    parser.add_argument(
        "--check-manifest",
        action="store_true",
        help="Validate manifest structure and totals offline without reading local originals",
    )
    parser.add_argument(
        "--verify-only",
        action="store_true",
        help="Verify selected local originals match manifest size, SHA-256, and MD5 offline",
    )
    parser.add_argument(
        "--concurrency",
        type=int,
        default=4,
        help="Parallel generation-pinned downloads (default: 4)",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    try:
        manifest = load_manifest(args.manifest)
        errors = validate_manifest(manifest)
        if errors:
            for err in errors:
                print(f"ERROR: {err}", file=sys.stderr)
            return 1
        if args.check_manifest:
            summary = manifest["summary"]
            print(
                f"private-originals manifest OK: {summary['total_paths']} paths "
                f"({summary['unique_objects']} unique objects, {summary['total_bytes']} bytes) "
                f"in gs://{manifest['gcs']['bucket']}"
            )
            return 0
        if args.verify_only:
            verified, problems = verify_originals(
                manifest,
                args.repo_root,
                patterns=args.patterns or None,
                groups=args.groups,
            )
            if problems:
                for problem in problems:
                    print(f"ERROR: {problem}", file=sys.stderr)
                return 1
            print(f"Verified {verified} private original path(s) on disk.")
            return 0
        selected, restored = restore_originals(
            manifest,
            args.repo_root,
            patterns=args.patterns or None,
            groups=args.groups,
            concurrency=args.concurrency,
        )
        print(
            f"Verified {selected} private original path(s) ({restored} restored from gs://{manifest['gcs']['bucket']})."
        )
        return 0
    except (ValueError, OSError, HTTPError, URLError, subprocess.CalledProcessError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
