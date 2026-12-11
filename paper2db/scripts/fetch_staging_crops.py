#!/usr/bin/env python3
"""Fetch only selected catalogued staging crops from the private derived bucket.

This command never updates the catalog, publishes website assets, or overwrites
local crops. Pass staging-relative paths or quoted glob patterns.
"""
from __future__ import annotations

import argparse
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from fnmatch import fnmatchcase
import hashlib
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from pointers import STAGING_ROOT, load_crop_inventory

BUCKET = "p2e-derived-152505675251"
KEY_PREFIX = "v1/sha256/"


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def select_crops(inventory: dict[str, str], patterns: list[str]) -> dict[str, str]:
    selected = {}
    for pattern in patterns:
        matches = {name: sha for name, sha in inventory.items() if fnmatchcase(name, pattern)}
        if not matches:
            raise ValueError(f"No catalogued crops match {pattern!r}")
        selected.update(matches)
    for name, sha in selected.items():
        path = PurePosixPath(name)
        if (path.is_absolute() or ".." in path.parts or "\\" in name
                or path.as_posix() != name or len(path.parts) < 3
                or path.parts[0] not in {"qb", "dse-mc", "dse-lq"}
                or path.suffix not in {".png", ".webp"}
                or not isinstance(sha, str) or not re.fullmatch(r"[0-9a-f]{64}", sha)):
            raise ValueError(f"Invalid catalog crop entry: {name!r}")
    return selected


def local_path(root: Path, name: str) -> Path:
    path = root
    # The staging cache must not redirect a verified private asset elsewhere.
    if path.is_symlink():
        raise ValueError(f"Refusing symlink: {path}")
    for part in PurePosixPath(name).parts:
        path = path / part
        if path.is_symlink():
            raise ValueError(f"Refusing symlink: {path}")
    return path


def cloud_bytes(sha: str, token: str) -> bytes:
    url = f"https://storage.googleapis.com/download/storage/v1/b/{BUCKET}/o/v1%2Fsha256%2F{sha}?alt=media"
    for attempt in range(4):
        try:
            request = Request(url, headers={"Authorization": f"Bearer {token}"})
            with urlopen(request, timeout=60) as response:
                return response.read()
        except HTTPError as exc:
            if exc.code not in {408, 429, 500, 502, 503, 504} or attempt == 3:
                raise
        except (URLError, TimeoutError):
            if attempt == 3:
                raise
        time.sleep(2 ** attempt)
    raise AssertionError("unreachable")


def write_new(path: Path, data: bytes) -> None:
    """Publish a complete verified file without replacing any existing path."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        temp_path = Path(temp.name)
        try:
            temp.write(data)
            temp.close()
            os.link(temp_path, path)
        finally:
            temp_path.unlink(missing_ok=True)


def fetch_crops(
    inventory: dict[str, str], patterns: list[str], root: Path,
    *, source_dir: Path | None = None,
) -> tuple[int, int]:
    selected = select_crops(inventory, patterns)
    missing: dict[str, list[str]] = defaultdict(list)
    # Check every selected destination before fetching. Never discard locally
    # modified data or treat an unverified file as an available crop.
    for name, sha in selected.items():
        target = local_path(root, name)
        if target.exists():
            if not target.is_file() or digest(target.read_bytes()) != sha:
                raise ValueError(f"Local crop differs from catalog; preserve and review {target}")
        else:
            missing[sha].append(name)
    if not missing:
        return len(selected), 0
    token = None if source_dir is not None else subprocess.check_output(
        ["gcloud", "auth", "print-access-token"], text=True,
    ).strip()

    def fetch_one(entry: tuple[str, list[str]]) -> int:
        sha, names = entry
        data = ((source_dir / KEY_PREFIX / sha).read_bytes() if source_dir is not None
                else cloud_bytes(sha, token))
        if digest(data) != sha:
            raise ValueError(f"SHA-256 mismatch for {KEY_PREFIX}{sha}; no file written")
        for name in names:
            write_new(local_path(root, name), data)
        return len(names)

    with ThreadPoolExecutor(max_workers=8) as executor:
        fetched = sum(executor.map(fetch_one, missing.items()))
    return len(selected), fetched


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("patterns", nargs="+", help="staging-relative paths or quoted glob patterns")
    parser.add_argument("--source-dir", type=Path, help="offline mirror containing v1/sha256/<hash>")
    args = parser.parse_args()
    try:
        selected, fetched = fetch_crops(
            load_crop_inventory(), args.patterns, STAGING_ROOT, source_dir=args.source_dir,
        )
    except (ValueError, OSError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f"{exc}\n")
    print(f"Verified {selected} staging paths ({fetched} materialized).")


if __name__ == "__main__":
    main()
