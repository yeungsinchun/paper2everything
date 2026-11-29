#!/usr/bin/env python3
"""Check the F.1 maths catalog and all 20 linked PDFs over HTTP."""

import argparse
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


@dataclass
class Cell:
    tag: str
    scope: str | None
    text: str = ""
    links: list[tuple[str, str | None]] = field(default_factory=list)

    def heading(self):
        return self.tag, self.scope, " ".join(self.text.split())


class Catalog(Links):
    def __init__(self):
        super().__init__()
        self.in_table = False
        self.rows = []
        self.row = None
        self.cell = None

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
            label = None if attrs.get("aria-labelledby") else attrs.get("aria-label")
            self.cell.links.append((attrs["href"], label))

    def handle_endtag(self, tag):
        if tag == "table":
            self.in_table = False
        if tag in ("tr", "table"):
            self.row = None
        if tag in ("th", "td", "tr", "table"):
            self.cell = None

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.text += data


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
    columns = ("Question paper", "Marking scheme")
    if len(catalog.rows) != 11:
        raise ValueError(f"{url}: expected a header and 10 set rows")
    header, *rows = catalog.rows
    if [cell.heading() for cell in header] != [("th", "col", name) for name in ("Set", *columns)]:
        raise ValueError(f"{url}: expected Set, Question paper, and Marking scheme columns")

    expected = Counter()
    for number, cells in enumerate(rows, start=1):
        if len(cells) != 3 or cells[0].heading() != ("th", "row", str(number)):
            raise ValueError(f"{url}: expected a row for Set {number} with two PDF columns")
        for cell, column in zip(cells[1:], columns):
            kind = column.lower().replace(" ", "-")
            pdf = urljoin(url, f"pdf/mock{number}-{kind}.pdf")
            label = f"Open PDF: Set {number} {column.lower()}"
            links = [(urljoin(page_url, href), name) for href, name in cell.links]
            if cell.tag != "td" or links != [(pdf, label)]:
                raise ValueError(f"{url}: expected Set {number} / {column} to link to {pdf} as {label!r}")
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
