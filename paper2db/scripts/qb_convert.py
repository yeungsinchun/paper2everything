#!/usr/bin/env python3
"""qb-pdf: convert every QB DOCX to PDF via LibreOffice.

Inputs:  qb/**/*.docx  (canonical: paper2db/qb or $P2DB_QB_ROOT — see find_qb_root)
         plus 6 PDF-only sources that have no DOCX twin.
Outputs: qb-pdf/<bank>/<stem>.pdf
         qb-pdf/convert-log.json  (sha256, page count, timing, converter)

Converter: LibreOffice soffice --headless with a per-task -env:UserInstallation
profile.  Before conversion, Symbol-font glyphs (<w:sym w:font="Symbol">, and
PUA U+F0xx characters in runs whose Latin font is Symbol) are rewritten to their
Unicode equivalents in a temporary copy of the DOCX, because LibreOffice
otherwise renders them as PUA bullets instead of alpha/beta/gamma.

LibreOffice can also misprint an answer table that splits across pages: the next
item lands on top of it, or loses its tag, or rows of the answer disappear.  Such
an item is converted again with a page break before its <code=...> paragraph, in
the temporary copy only.

The --qb-root flag or $P2DB_QB_ROOT env var lets the caller point at the canonical QB tree outside the worktree.
By default it probes $P2DB_QB_ROOT, then qb/ in-tree.
"""
from __future__ import annotations

import argparse
import hashlib
import html
import json
import re
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from qb_banks import load_banks  # noqa: E402
from qb_items import CANDIDATE_QB_ROOTS, MARK_CODE_RE, find_qb_root, normalize_symbol_xml, parse_docx  # noqa: E402

DEFAULT_OUT = ROOT / "qb-pdf"

# 6 PDFs that have no DOCX twin -- ingested as-is.
PDF_ONLY_STEMS = {
    "QB_201/2_ch01_MC_e",
    "QB_202/2_ch02_MC_e",
    "QB_203/2_ch03_MC_e",
    "QB_206/2_ch06_MC_e",
    "QB_208/2_ch08_MC_e",
    "QB_208/2_ch08_MC_e_blank",
}
# F01 corpus-agnostic: load expected DOCX count from banks.json if present
BANKS_JSON = ROOT / "metadata" / "qb" / "banks.json"


def _expected_real_docx() -> int:
    data = load_banks()
    if data is not None:
        return int(data["total_docx"])
    return 169


EXPECTED_REAL_DOCX = _expected_real_docx()

def docx_symbol_glyphs(docx: Path) -> list[str]:
    with zipfile.ZipFile(str(docx)) as z:
        return [glyph for name in z.namelist() if name.startswith("word/") and name.endswith(".xml")
                for glyph in normalize_symbol_xml(z.read(name).decode())[1]]


def write_normalized_docx(src: Path, dest: Path) -> int:
    """Copy src to dest with Symbol glyphs mapped to Unicode; return glyph count."""
    count = 0
    with zipfile.ZipFile(str(src)) as zin, zipfile.ZipFile(str(dest), "w", zipfile.ZIP_DEFLATED) as zout:
        for info in zin.infolist():
            data = zin.read(info.filename)
            # Normalize every XML part that may contain w:sym or Symbol-font runs
            # (headers, footers, footnotes, etc. all can contain Symbol glyphs)
            if info.filename.endswith(".xml") and (b"w:sym" in data or b"w:t" in data):
                try:
                    xml, glyphs = normalize_symbol_xml(data.decode())
                    if glyphs:
                        data = xml.encode()
                        count += len(glyphs)
                except Exception:
                    pass
            zout.writestr(info, data)
    return count


def start_items_on_new_page(docx: Path, codes: list[str]) -> None:
    """Rewrite docx in place with a page break before each item's code paragraph."""
    with zipfile.ZipFile(docx) as source:
        parts = [(info, source.read(info.filename)) for info in source.infolist()]
    xml = next(data for info, data in parts if info.filename == "word/document.xml").decode()
    waiting = set(codes)

    def add_break(match: re.Match) -> str:
        # Word splits a tag across runs, so no single w:t holds the whole code.
        text = html.unescape("".join(re.findall(r"<w:t(?: [^>]*)?>([^<]*)</w:t>", match[0])))
        code = next((code for code in waiting if f"<code={code}>" in text), None)
        if code is None:
            return match[0]
        waiting.remove(code)
        start, body = match[1], match[2]
        if not body.startswith("<w:pPr>"):
            return f"{start}<w:pPr><w:pageBreakBefore/></w:pPr>{body}"
        # The schema orders pageBreakBefore after these three properties.
        lead = re.match(r"<w:pPr>(?:<w:(?:pStyle|keepNext|keepLines)\b[^>]*/>)*", body)[0]
        return f"{start}{lead}<w:pageBreakBefore/>{body[len(lead):]}"

    xml = re.sub(r"(<w:p(?: [^>]*)?>)((?:(?!<w:p[ >]).)*?</w:p>)", add_break, xml, flags=re.S)
    if waiting:
        raise ValueError(f"no code paragraph for {', '.join(sorted(waiting))} in {docx.name}")
    with zipfile.ZipFile(docx, "w", zipfile.ZIP_DEFLATED) as target:
        for info, data in parts:
            target.writestr(info, xml.encode() if info.filename == "word/document.xml" else data)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def pdf_page_count(pdf: Path) -> int:
    try:
        import pymupdf  # type: ignore

        doc = pymupdf.open(str(pdf))
        n = len(doc)
        doc.close()
        return n
    except Exception:
        return -1


def overprinted_items(pdf: Path) -> list[str]:
    """Codes whose <code=...> line shares its row with other text."""
    import pymupdf  # type: ignore

    codes: list[str] = []
    with pymupdf.open(str(pdf)) as doc:
        for page in doc:
            lines = [
                (pymupdf.Rect(line["bbox"]), "".join(span["text"] for span in line["spans"]))
                for block in page.get_text("dict")["blocks"]
                for line in block.get("lines", [])
            ]
            for tag, text in lines:
                found = re.search(r"<code=(\w+)>", text)
                if found and any(
                    other.strip() and rect != tag
                    and min(tag.x1, rect.x1) > max(tag.x0, rect.x0)
                    # Neighbouring lines touch by a point or two in a clean layout.
                    and min(tag.y1, rect.y1) - max(tag.y0, rect.y0) > tag.height / 3
                    for rect, other in lines
                ):
                    codes.append(found[1])
    return codes


def misprinted_items(pdf: Path, docx: Path) -> list[str]:
    """Codes printed over other text, printed without their tag, or short of answer marks."""
    import pymupdf  # type: ignore

    with pymupdf.open(str(pdf)) as doc:
        parts = re.split(r"<code=(\w+)>", "\n".join(page.get_text() for page in doc))
    printed = dict(zip(parts[1::2], parts[2::2]))
    # Only the marks column is counted: a word can be split by its layout, a mark cannot.
    lost = [
        item["_code"] for item in parse_docx(docx, docx.parent)
        if item["_code"] not in printed
        or len(MARK_CODE_RE.findall(printed[item["_code"]])) < sum(len(row["code"].split()) for row in item["_marking"])
    ]
    return list(dict.fromkeys(overprinted_items(pdf) + lost))


def soffice_version() -> str:
    try:
        r = subprocess.run(["soffice", "--version"], capture_output=True, text=True, timeout=10)
    except Exception:
        return ""
    return r.stdout.strip() if r.returncode == 0 else ""


def convert_with_libreoffice(docx: Path, pdf: Path, tmp_profile: Path) -> tuple[bool, str]:
    cmd = [
        "soffice",
        "--headless",
        "--nologo",
        "--nolockcheck",
        f"-env:UserInstallation={tmp_profile.resolve().as_uri()}",
        "--convert-to",
        "pdf",
        "--outdir",
        str(pdf.parent),
        str(docx),
    ]
    try:
        import pymupdf

        # Without a CJK fallback LibreOffice can put Chinese in the PDF text
        # layer but draw spaces. Keep the font local to this worker's profile.
        fonts = tmp_profile / "user" / "fonts"
        fonts.mkdir(parents=True, exist_ok=True)
        (fonts / "DroidSansFallback.ttf").write_bytes(pymupdf.Font("china-t").buffer)
        pdf.unlink(missing_ok=True)
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
        # soffice names output <stem>.pdf in outdir
        expected = pdf.parent / (docx.stem + ".pdf")
        if expected.exists() and expected != pdf:
            expected.rename(pdf)
        ok = r.returncode == 0 and pdf.exists() and pdf.stat().st_size > 1000
        log = r.stdout[-500:] + r.stderr[-500:]
        if ok:
            return True, f"libreoffice: converted ({r.returncode})"
        pdf.unlink(missing_ok=True)
        return False, f"libreoffice: rc={r.returncode} log={log[:400]}"
    except subprocess.TimeoutExpired:
        pdf.unlink(missing_ok=True)
        return False, "libreoffice: timeout"
    except FileNotFoundError:
        pdf.unlink(missing_ok=True)
        return False, "libreoffice: soffice not found"
    except Exception as e:
        pdf.unlink(missing_ok=True)
        return False, f"libreoffice: {e}"


def convert_one(docx: Path, out_pdf: Path, qb_root: Path, tmp_base: Path) -> dict:
    start = time.time()
    rel = str(docx.relative_to(qb_root))
    out_pdf.parent.mkdir(parents=True, exist_ok=True)

    work = Path(tempfile.mkdtemp(prefix="lo-", dir=tmp_base))
    src = work / docx.name
    glyphs = write_normalized_docx(docx, src)
    ok, log_msg = convert_with_libreoffice(src, out_pdf, work / "profile")
    moved: list[str] = []
    while ok and (misprinted := misprinted_items(out_pdf, src)):
        still = [code for code in misprinted if code in moved]
        if still:
            # An unreadable PDF must not reach the crop stage.
            out_pdf.unlink()
            ok, log_msg = False, f"items still misprinted on their own page: {', '.join(still)}"
            break
        start_items_on_new_page(src, misprinted)
        moved += misprinted
        ok, log_msg = convert_with_libreoffice(src, out_pdf, work / "profile")
    shutil.rmtree(work, ignore_errors=True)

    return {
        "file": rel,
        "sha256": sha256_file(docx),
        "pdf": str(out_pdf.relative_to(ROOT)) if out_pdf.is_relative_to(ROOT) else str(out_pdf),
        "pages": pdf_page_count(out_pdf) if ok else -1,
        "symbol_glyphs_mapped": glyphs,
        "items_moved_to_new_page": moved,
        "elapsed_s": round(time.time() - start, 2),
        "converter": "libreoffice",
        "ok": ok,
        "log": log_msg[:800],
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qb-root", default=None, help="Path to qb/ folder (default: auto-detect)")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="Output qb-pdf dir")
    parser.add_argument("--workers", type=int, default=1, help="Parallel soffice workers (each gets its own profile)")
    parser.add_argument("--force", action="store_true", help="Reconvert even if PDF exists")
    parser.add_argument("--only-bank", default=None, help="Only convert this bank, e.g. QB_501")
    args = parser.parse_args()

    qb_root = find_qb_root(args.qb_root)
    if qb_root is None:
        raise SystemExit(
            "No qb/ found. Pass --qb-root /path/to/qb or set $P2DB_QB_ROOT  (tried: $P2DB_QB_ROOT, "
            + ", ".join(str(c) for c in CANDIDATE_QB_ROOTS) + ")"
        )
    out_root = Path(args.out)
    if not out_root.is_absolute():
        out_root = ROOT / out_root
    out_root.mkdir(parents=True, exist_ok=True)

    ver = soffice_version()
    if not ver:
        raise SystemExit("soffice not found. Install LibreOffice: brew install --cask libreoffice")
    print(f"Converter: libreoffice {ver}")

    all_docx = sorted(qb_root.rglob("*.docx"))
    real_docx = [p for p in all_docx if not p.name.startswith("~$")]
    if not args.only_bank and len(real_docx) != EXPECTED_REAL_DOCX:
        raise SystemExit(f"expected {EXPECTED_REAL_DOCX} real docx, found {len(real_docx)} in {qb_root}")
    if args.only_bank:
        real_docx = [p for p in real_docx if p.parent.name == args.only_bank]

    print(f"QB root: {qb_root}")
    print(f"Found {len(all_docx)} .docx ({len(real_docx)} real, {len(all_docx)-len(real_docx)} lock stubs)")

    # PDF-only sources: copy them through
    for stem in PDF_ONLY_STEMS:
        pdf_src = qb_root / (stem + ".pdf")
        if pdf_src.is_file():
            bank = pdf_src.parent.name
            dest = out_root / bank / (pdf_src.stem + ".pdf")
            if args.only_bank and bank != args.only_bank:
                continue
            if not dest.exists() or args.force:
                dest.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(pdf_src, dest)
                print(f"  copy PDF-only: {stem}.pdf -> {dest}")

    to_convert: list[tuple[Path, Path]] = []
    for docx in real_docx:
        dest = out_root / docx.parent.name / (docx.stem + ".pdf")
        if dest.exists() and not args.force and docx.stat().st_mtime <= dest.stat().st_mtime:
            continue
        to_convert.append((docx, dest))

    print(f"To convert: {len(to_convert)} (skipping {len(real_docx)-len(to_convert)} up-to-date)")
    if not to_convert:
        return

    tmp_base = Path(tempfile.mkdtemp(prefix="qb-convert-"))
    results: list[dict] = []
    failed: list[dict] = []
    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
        futs = {pool.submit(convert_one, docx, dest, qb_root, tmp_base): docx for docx, dest in to_convert}
        for fut in as_completed(futs):
            r = fut.result()
            results.append(r)
            docx = futs[fut]
            print(f"  {'OK' if r['ok'] else 'FAIL'} {docx.parent.name}/{docx.name} {r['pages']}p {r['elapsed_s']}s")
            if not r["ok"]:
                failed.append(r)
    shutil.rmtree(tmp_base, ignore_errors=True)

    log_path = out_root / "convert-log.json"
    if log_path.is_file() and not args.force:
        try:
            prev = json.loads(log_path.read_text())
            prev_by_file = {r["file"]: r for r in prev.get("results", []) if "file" in r}
            for r in results:
                prev_by_file[r["file"]] = r
            results = list(prev_by_file.values())
        except Exception:
            pass

    payload = {
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "qb_root": str(qb_root),
        "out": str(out_root),
        "converter": "libreoffice",
        "soffice_version": ver,
        "total_docx": len(all_docx),
        "real_docx": len(real_docx),
        "converted": len([r for r in results if r.get("ok")]),
        "failed": len(failed),
        "results": sorted(results, key=lambda r: r.get("file", "")),
    }
    log_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n")
    print(f"\nWrote {log_path}")
    print(f"  converted: {payload['converted']}/{len(real_docx)} real docx, {len(failed)} failed")

    if failed:
        for r in failed:
            print(f"  FAIL {r['file']}: {r['log'][:200]}")
        raise SystemExit(f"{len(failed)} conversions failed - see {log_path}")


if __name__ == "__main__":
    main()
