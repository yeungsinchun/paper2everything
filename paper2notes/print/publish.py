"""Publish two independently compiled, checked PDFs per chapter of the built site."""

import argparse
from contextlib import ExitStack
from hashlib import sha256
from importlib.metadata import version
import json
from pathlib import Path
import platform
import re
import shutil
import subprocess
from tempfile import TemporaryDirectory

from bs4 import BeautifulSoup

from art import browser, capture
from audit import verify
from lesson import Chapter, text
from typeset import compose

HERE = Path(__file__).resolve().parent


def digest(path):
    return sha256(path.read_bytes()).hexdigest()


def toolchain():
    compiler = subprocess.check_output(['typst', '--version'], text=True).strip()
    if compiler.split()[1] != '0.14.0':
        raise ValueError(f'Expected Typst 0.14.0, got {compiler}')
    tools = [compiler, platform.system(), platform.machine(), platform.python_version()]
    for pin in (HERE / 'requirements.txt').read_text().splitlines():
        package, release = pin.split('==')
        if version(package) != release:
            raise ValueError(f'Install the pinned publisher dependency {pin}')
        tools.append(pin)
    files = [*HERE.glob('*.py'), *HERE.glob('*.typ'), *HERE.glob('*.js'), *HERE.glob('fonts/*')]
    return tools + [(p.name, digest(p)) for p in sorted(files)]


def chapters(notes):
    nodes = json.loads((notes / 'js/path-manifest.json').read_text(encoding='utf-8'))
    by_id = {node['id']: node for node in nodes}
    if len(by_id) != len(nodes):
        raise ValueError('Duplicate route ID')
    for chapter in nodes:
        if chapter['kind'] != 'chapter':
            continue
        if not re.fullmatch(r'book\d+/ch\d+-[a-z0-9-]+', chapter['id']):
            raise ValueError(f'Invalid chapter ID: {chapter["id"]}')
        book = by_id[chapter['parent']]
        pages = [node for node in nodes if node['parent'] == chapter['id']]
        if book['id'] == 'book2' and pages:
            # Standalone quiz pages contain the same deck that print omitted in the complete lessons.
            pages = [page for page in pages if page['route'].rsplit('/', 1)[-1] != 'quiz.html']
            if not pages:
                raise ValueError(f'No printable sections: {chapter["id"]}')
        yield book, chapter, pages or [chapter]


def read_lesson(notes, page):
    path = (notes / page['route']).resolve()
    if not path.is_relative_to(notes) or path.suffix != '.html':
        raise ValueError(f'Invalid lesson route: {page["route"]}')
    # The deployment footer changes every release, even for an unchanged lesson.
    return re.sub(r'<footer class="deploy-commit-footer".*?</footer>', '', path.read_text(encoding='utf-8'), flags=re.S)


def signature(notes, content, dependencies):
    h = sha256(json.dumps(content, sort_keys=True).encode())
    for ref in dependencies:
        path = (notes / ref).resolve()
        if not path.is_relative_to(notes) or not path.is_file():
            return None
        h.update(ref.encode())
        h.update(digest(path).encode())
    return h.hexdigest()


def cached(cache, files, notes, content):
    index = cache / 'index.json'
    if index.is_file():
        state = json.loads(index.read_text(encoding='utf-8'))
        stamp = signature(notes, content, state['dependencies'])
        if stamp and stamp == state['signature'] and all(
            (cache / f).is_file() and digest(cache / f) == state['hashes'].get(f) for f in files
        ):
            return state
    return None


def publish(notes, output, cache):
    tools = toolchain()
    output.mkdir(parents=True, exist_ok=True)
    counts = dict(built=0, reused=0, pages=0, lessons=0, checks=0, solutions=0, diagrams=0)
    with ExitStack() as stack:
        instance = None
        for book, chapter, pages in chapters(notes):
            name = chapter['id'].replace('/', '-')
            files = (name + '.pdf', name + '-with-key.pdf')
            sources = [read_lesson(notes, page) for page in pages]
            lead = ''
            if book['id'] == 'book2' and pages != [chapter]:
                contents = BeautifulSoup(read_lesson(notes, chapter), 'html.parser')
                lead = text(contents.select_one('main > .contents-intro'))
            content = (tools, book, chapter, pages, sources, lead)
            store = cache / name
            state = cached(store, files, notes, content)
            if state:
                counts['reused'] += 1
            else:
                item = Chapter(book, chapter)
                if lead:
                    item.notes['chapter_lead'] = lead
                for page, html in zip(pages, sources, strict=True):
                    item.add(page, html)
                dependencies = set()
                with TemporaryDirectory(prefix='chapter-') as scratch:
                    folder = Path(scratch)
                    for route, images in item.art.items():
                        if images:
                            if instance is None:
                                instance = stack.enter_context(browser())
                            dependencies.update(capture(instance, notes, route, images, folder))
                    compose(item, folder, name)
                    sizes = verify(folder, name)
                    stats = dict(pages=sum(sizes), lessons=len(pages), checks=len(item.key),
                                 solutions=sum(len(q['solutions']) for q in item.key), diagrams=len(item.notes['alt']))
                    state = dict(dependencies=sorted(dependencies), stats=stats,
                                 signature=signature(notes, content, sorted(dependencies)),
                                 hashes={file: digest(folder / file) for file in files})
                    store.mkdir(parents=True, exist_ok=True)
                    for file in files:
                        shutil.copyfile(folder / file, store / file)
                    (store / 'index.json').write_text(json.dumps(state, sort_keys=True), encoding='utf-8')
                    print(f'Built {name}: {sizes[0]} pages, {sizes[1]} with key', flush=True)
                counts['built'] += 1
            for key, count in state['stats'].items():
                counts[key] += count
            for file in files:
                target = output / file
                if not target.is_file() or digest(target) != state['hashes'][file]:
                    staging = target.with_suffix('.tmp')
                    shutil.copyfile(store / file, staging)
                    staging.replace(target)
    if not counts['lessons']:
        raise ValueError('Empty chapter manifest')
    return counts


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--notes', type=Path, default=HERE.parent / 'notes')
    parser.add_argument('--output', type=Path)
    parser.add_argument('--cache', type=Path, default=HERE / '.cache')
    args = parser.parse_args()
    print(json.dumps(publish(args.notes.resolve(), args.output or args.notes / 'chapters', args.cache)))
