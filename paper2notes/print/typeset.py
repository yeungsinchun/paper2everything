"""Only Pandoc's math output becomes Typst source. Prose stays in JSON."""

import json
from pathlib import Path
import re
import shutil
import subprocess

from PIL import Image
import pypandoc

HERE = Path(__file__).resolve().parent
FORMULA = re.compile(r'\\\((.*?)\\\)|\\\[(.*?)\\\]', re.S)


def math_library(expressions):
    if not expressions:
        return []
    # Pandoc's JSON reader avoids treating TeX punctuation as Markdown.
    command = [pypandoc.get_pandoc_path(), '--sandbox', '--wrap=none']
    version = json.loads(subprocess.check_output([*command, '-f', 'markdown', '-t', 'json'], input=b''))
    for source in expressions:
        tex = re.sub(r'\{\\rm\s+([^{}]+)\}', r'{\\mathrm{\1}}', source)
        tex = tex.replace(r'\!', '').replace(r'\;', ' ')
        version['blocks'].append({'t': 'Para', 'c': [{'t': 'Math', 'c': [{'t': 'InlineMath'}, tex]}]})
    result = subprocess.run([*command, '-f', 'json', '-t', 'typst', '--fail-if-warnings'],
                            input=json.dumps(version), capture_output=True, text=True)
    if result.returncode or result.stderr:
        raise ValueError(f'Unsupported lesson math: {result.stderr}')
    items = result.stdout.strip().split('\n\n')
    for i, (source, math) in enumerate(zip(expressions, items, strict=True)):
        if not re.fullmatch(r'\$(?:[^$\\]|\\.)+\$', math, re.S) or '#' in math.replace('#h(2em)', ''):
            raise ValueError(f'Unexpected math conversion: {source} → {math}')
        items[i] = re.sub(r'\bangle\.([lr])\b', r'chevron.\1', math)
    return items


def prepare(notes, key, folder):
    equations = {}

    def replace(match):
        expr = (match[1] or match[2]).strip()
        return f'§{equations.setdefault(expr, len(equations))}§'

    def encode(value):
        if isinstance(value, dict):
            return {k: encode(v) for k, v in value.items()}
        if isinstance(value, list):
            return list(map(encode, value))
        if not isinstance(value, str):
            return value
        if '§' in value:
            raise ValueError('Reserved equation marker in lesson')
        marked = FORMULA.sub(replace, value)
        if '\\' in marked:
            raise ValueError(f'Unconverted TeX: {marked}')
        return marked

    lesson = encode(notes)
    split = len(equations)
    answers = encode(key)
    symbols = math_library(equations)
    for file, data, items in [('lesson', lesson, symbols[:split]), ('answers', answers, symbols[split:])]:
        (folder / f'{file}.json').write_text(json.dumps(data, ensure_ascii=False), encoding='utf-8')
        code = '#let symbols = (\n' + ''.join(f'  [{s}],\n' for s in items) + ')\n'
        (folder / f'{file}.typ').write_text(code, encoding='utf-8')
    return len(equations)


def compose(chapter, folder, name):
    chapter.notes['alt'] = {el['src']: el['alt'] for items in chapter.art.values() for el in items}
    # Portrait diagrams and dense charts need more room than a thumbnail.
    sizes = {}
    for src in chapter.notes['alt']:
        if src.endswith('.svg'):
            svg = (folder / src).read_text(encoding='utf-8')
            width, height = (float(re.search(rf'\b{axis}="([.\d]+)"', svg)[1]) for axis in ('width', 'height'))
            fonts = re.findall(r'<text [^>]*?font-size="([.\d]+)px', svg)
            sizes[src] = dict(ratio=width / height, min_width=min(520, width * 7.5 / min(map(float, fonts), default=18)))
        else:
            with Image.open(folder / src) as image:
                if image.width / image.height > 3:
                    sizes[src] = dict(ratio=image.width / image.height, min_width=465)
    chapter.notes['sizes'] = sizes
    count = prepare(chapter.notes, chapter.key, folder)
    shutil.copyfile(HERE / 'field-guide.typ', folder / 'field-guide.typ')
    for edition in ('notes', 'with-key'):
        target = name + ('-with-key' if edition == 'with-key' else '') + '.pdf'
        result = subprocess.run([
            'typst', 'compile', '--pdf-standard', '2.0', '--creation-timestamp', '0', '-j', '1',
            '--ignore-system-fonts', '--font-path', str(HERE / 'fonts'), '--diagnostic-format', 'short',
            '--input', f'edition={edition}', '--deps', 'inputs.json', 'field-guide.typ', target,
        ], cwd=folder, text=True, capture_output=True)
        if result.returncode or result.stderr:
            raise ValueError(f'{target}: {result.stderr}')
        deps = json.loads((folder / 'inputs.json').read_text(encoding='utf-8'))['inputs']
        if edition == 'notes' and any(Path(file).stem == 'answers' for file in deps):
            raise ValueError(f'{target} read a solution file')
        consumed = {Path(file).name for file in deps}
        missing = chapter.notes['alt'].keys() - consumed
        if missing:
            raise ValueError(f'{target} omitted diagrams: {missing}')
    return count
