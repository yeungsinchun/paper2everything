#!/usr/bin/env python3
"""Check the F.1 maths catalog and all 20 linked PDFs over HTTP."""

import argparse
from collections import Counter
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


def read_links(url):
    with urlopen(url, timeout=15) as response:
        if response.status != 200 or response.headers.get_content_type() != "text/html":
            raise ValueError(f"{url}: expected an HTML page")
        links = Links()
        links.feed(response.read().decode("utf-8"))
        links.close()
        return [urljoin(response.url, href) for href in links.hrefs]


def check_site(home):
    catalog = urljoin(home, "mock/f1/test1/")
    if catalog not in read_links(home):
        raise ValueError(f"{home}: missing link to {catalog}")

    expected = Counter(
        urljoin(catalog, f"pdf/mock{number}-{kind}.pdf")
        for number in range(1, 11)
        for kind in ("question-paper", "marking-scheme")
    )
    linked = Counter(url for url in read_links(catalog) if urlsplit(url).path.endswith(".pdf"))
    if linked != expected:
        raise ValueError(f"{catalog}: missing {list((expected - linked).elements())}; "
                         f"unexpected or repeated {list((linked - expected).elements())}")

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
