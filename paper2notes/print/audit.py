"""Read the exported pages, not just the input files or the compiler's exit code."""

import json
import re
import unicodedata

import pymupdf


KEY = re.compile(r'ANSWER KEY\s*/\s*QUICK CHECKS')


def compact(value):
    # PDF readers insert spaces around subscripts, rows and word boundaries.
    return re.sub(r'\W+', '', unicodedata.normalize('NFKC', value).casefold())


def prose(obj):
    if isinstance(obj, list):
        for item in obj:
            yield from prose(item)
    elif isinstance(obj, dict):
        for name, value in obj.items():
            if name in ('id', 'kind', 'section', 'images', 'alt', 'sizes', 'mode', 'subject', 'book', 'chapter'):
                continue
            if obj.get('kind') == 'chapter' and name in ('label', 'title'):
                continue
            yield from prose(value)
    elif isinstance(obj, str):
        yield from re.split(r'§\d+§', obj)


def require_text(data, body, file):
    for run in prose(data):
        words = compact(run)
        if len(words) > 1 and words not in body:
            raise ValueError(f'{file.name}: missing text: {run[:90]}')


def check_spacing(page, label):
    # A zero block gap lets a full-width caption touch the next line of prose.
    # Compare baselines, not font boxes (which include line leading); exclude
    # math, where closely stacked superscripts and fractions are intentional.
    spans = (s for b in page.get_text('dict', flags=0)['blocks'] for line in b['lines'] for s in line['spans']
             if 'Nunito' in s['font'] and s['size'] >= 8.9 and s['text'].strip())
    nearby = []
    for run in sorted(spans, key=lambda s: s['origin'][1]):
        left, baseline = run['origin']
        nearby = [s for s in nearby if baseline - s['origin'][1] < max(s['size'], run['size'])]
        for other in nearby:
            width = min(run['bbox'][2], other['bbox'][2]) - max(left, other['origin'][0])
            if width > 2.5:
                raise ValueError(f'{label}: crowded lines: {other["text"][:35]} / {run["text"][:35]}')
        nearby.append(run)


def read(file):
    pages = []
    with pymupdf.open(file) as pdf:
        for index, page in enumerate(pdf, 1):
            if (abs(page.rect.width - 595.28) > .1 or abs(page.rect.height - 841.89) > .1
                    or page.get_links() or page.first_widget or page.first_annot):
                raise ValueError(f'{file.name}:{index}: expected static A4')
            # Exclude running heads and folios when comparing editions.
            text = page.get_text(clip=pymupdf.Rect(0, 33, 596, 808), flags=0)
            if (not compact(text).removesuffix('spaceforworking') or re.search(
                    r'§|\\|�|Show answer|DSE practice|Save as PDF|Drag the slider|Replay', text)):
                raise ValueError(f'{file.name}:{index}: empty page, raw notation or website controls')
            for x, y, right, bottom, *rest in page.get_text('blocks', flags=0):
                if x < 27 or right > 568 or y < 3 or bottom > 838:
                    raise ValueError(f'{file.name}:{index}: overflow: {str(rest[0])[:50]}')
            check_spacing(page, f'{file.name}:{index}')
            pages.append(text)
    return pages


def verify(directory, name):
    lesson = json.loads((directory / 'lesson.json').read_text(encoding='utf-8'))
    answers = json.loads((directory / 'answers.json').read_text(encoding='utf-8'))
    plain, keyed = (directory / (name + suffix) for suffix in ('.pdf', '-with-key.pdf'))
    pages, extra = read(plain), read(keyed)
    body = compact(''.join(pages)).removesuffix('spaceforworking')
    before, key = KEY.split('\n'.join(extra))
    if not body or KEY.search('\n'.join(pages)) or compact(before).removesuffix('spaceforworking') != body:
        raise ValueError(f'{name}: different lessons or answer key in notes')
    require_text(lesson, body, plain)
    require_text(answers, compact(key), keyed)
    prompts = re.findall(r'^Q(\d+)\b', before, re.M)
    if prompts != [str(q['n']) for q in answers]:
        raise ValueError(f'{name}: question numbering {prompts} does not match the key')
    labels = []
    for q in answers:
        for i, solution in enumerate(q['solutions']):
            sub = chr(65 + i) if len(q['solutions']) > 1 else ''
            labels.append(f"Q{q['n']}{sub}" + solution['answer'])
    actual = [a + b for a, b in re.findall(r'^(Q\d+[A-Z]?)\b(?:[ \t]+(True|False|[A-Z])\b)?', key, re.M)]
    if actual != labels:
        raise ValueError(f'{name}: answer labels {actual} do not match {labels}')
    return len(pages), len(extra)
