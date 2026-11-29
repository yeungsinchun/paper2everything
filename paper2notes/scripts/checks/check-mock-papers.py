#!/usr/bin/env python3
"""Check the F.1 maths catalog and all 20 linked PDFs over HTTP."""

from __future__ import annotations

import argparse
import re
from collections import Counter
from dataclasses import dataclass, field
from html.parser import HTMLParser
from urllib.error import HTTPError
from urllib.parse import urljoin, urlsplit
from urllib.request import urlopen


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.hrefs = []

    def handle_starttag(self, tag, attrs):
        if tag == "a":
            href = dict(attrs).get("href")
            if href:
                self.hrefs.append(href)


DOCUMENT_KINDS = ("question-paper", "marking-scheme")
SET_NUMBER = re.compile(r"\bset[\W_]*([0-9]+)\b", re.IGNORECASE)


def document_kinds(text):
    words = re.sub(r"[\W_]+", " ", text.casefold())
    return {kind for kind in DOCUMENT_KINDS if re.search(rf"\b{kind.replace('-', ' ')}s?\b", words)}


@dataclass
class Link:
    href: str
    label: str | None
    text: str = ""


@dataclass
class Cell:
    tag: str
    scope: str | None
    text: str = ""
    links: list[Link] = field(default_factory=list)


class Catalog(Links):
    def __init__(self):
        super().__init__()
        self.in_table = False
        self.rows = []
        self.row = None
        self.cell = None
        self.link = None

    def handle_starttag(self, tag, attrs):
        super().handle_starttag(tag, attrs)
        attrs = dict(attrs)
        if tag == "table":
            if self.in_table:
                raise ValueError("Unexpected nested table in the mock catalog")
            self.in_table = attrs.get("id") == "first-test-sets"
        elif self.in_table and tag == "tr":
            self.row = []
            self.rows.append(self.row)
        elif self.row is not None and tag in ("th", "td"):
            if any(attrs.get(span, "1") != "1" for span in ("rowspan", "colspan")):
                raise ValueError("Unexpected merged cell in the mock catalog")
            self.cell = Cell(tag, attrs.get("scope"))
            self.row.append(self.cell)
        elif self.cell is not None and tag == "a" and attrs.get("href"):
            if (attrs.get("aria-labelledby") or "").strip():
                raise ValueError("Cannot check a catalog link named by aria-labelledby")
            self.link = Link(attrs["href"], attrs.get("aria-label"))
            self.cell.links.append(self.link)

    def handle_endtag(self, tag):
        if tag == "table":
            self.in_table = False
        if tag in ("tr", "table"):
            self.row = None
        if tag in ("th", "td", "tr", "table"):
            self.cell = None
        if tag in ("a", "th", "td", "tr", "table"):
            self.link = None

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.text += data
        if self.link is not None:
            self.link.text += data


def read_page(url, parser):
    with urlopen(url, timeout=15) as response:
        if response.status != 200 or response.headers.get_content_type() != "text/html":
            raise ValueError(f"{url}: expected an HTML page")
        parser.feed(response.read().decode("utf-8"))
        parser.close()
        return response.url


def check_catalog(url):
    catalog = Catalog()
    page_url = read_page(url, catalog)
    if len(catalog.rows) != 11:
        raise ValueError(f"{url}: expected a header and 10 set rows")
    header, *rows = catalog.rows
    columns = [document_kinds(cell.text) for cell in header]
    expected_columns = [set(), *({kind} for kind in DOCUMENT_KINDS)]
    if (len(columns) != len(expected_columns)
            or any(cell.tag != "th" or cell.scope not in (None, "col") for cell in header)
            or any(kinds not in columns for kinds in expected_columns)):
        raise ValueError(f"{url}: expected a set column and one column for each document type")
    set_column = columns.index(set())
    if not re.search(r"\bsets?\b", header[set_column].text, re.IGNORECASE):
        raise ValueError(f"{url}: expected a heading that identifies the set column")
    pdf_columns = {kind: columns.index({kind}) for kind in DOCUMENT_KINDS}

    remaining = set(range(1, 11))
    expected = Counter()
    for cells in rows:
        if len(cells) != 3:
            raise ValueError(f"{url}: expected one set label and two PDF cells in each row")
        cell = cells[set_column]
        heading = cell.text.strip()
        numbers = re.findall(r"[0-9]+", heading)
        if (cell.tag != "th" or cell.scope not in (None, "row") or len(numbers) != 1
                or (heading != numbers[0] and SET_NUMBER.findall(heading) != numbers)):
            raise ValueError(f"{url}: expected a set number in the row heading")
        number = int(numbers[0])
        if number not in remaining:
            raise ValueError(f"{url}: unexpected or repeated Set {number}")
        remaining.remove(number)

        for kind, column in pdf_columns.items():
            cell = cells[column]
            pdf = urljoin(url, f"pdf/mock{number}-{kind}.pdf")
            if cell.tag != "td" or len(cell.links) != 1 or urljoin(page_url, cell.links[0].href) != pdf:
                raise ValueError(f"{url}: expected Set {number} / {kind} to link to {pdf}")
            link = cell.links[0]
            name = (link.label or "").strip() or link.text.strip()
            named_kinds = document_kinds(name)
            named_sets = {int(value) for value in SET_NUMBER.findall(name)}
            if named_kinds != {kind} or named_sets != {number}:
                raise ValueError(f"{url}: invalid link name for Set {number} / {kind}: {name!r}")
            expected[pdf] += 1

    links = (urljoin(page_url, href) for href in catalog.hrefs)
    linked = Counter(link for link in links if urlsplit(link).path.endswith(".pdf"))
    if linked != expected:
        raise ValueError(f"{url}: unexpected or repeated PDFs {list((linked - expected).elements())}")
    return linked


def check_site(home):
    catalog = urljoin(home, "mock/f1/test1/")
    links = Links()
    page_url = read_page(home, links)
    if catalog not in (urljoin(page_url, href) for href in links.hrefs):
        raise ValueError(f"{home}: missing link to {catalog}")

    linked = check_catalog(catalog)
    for url in linked:
        with urlopen(url, timeout=15) as response:
            if (response.url != url or response.status != 200
                    or response.headers.get_content_type() != "application/pdf"):
                raise ValueError(f"{url}: expected a PDF served directly")
            body = response.read()
            if not body.startswith(b"%PDF-") or not body.rstrip().endswith(b"%%EOF"):
                raise ValueError(f"{url}: expected a complete PDF")
    print(f"check-mock-papers: verified the home link and all {len(linked)} PDFs")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site_url", help="Site base URL, such as http://127.0.0.1:8000/")
    args = parser.parse_args()
    try:
        check_site(args.site_url.rstrip("/") + "/")
    except HTTPError as error:
        parser.exit(1, f"check-mock-papers: {error.url}: {error}\n")
    except (OSError, ValueError) as error:
        parser.exit(1, f"check-mock-papers: {error}\n")
