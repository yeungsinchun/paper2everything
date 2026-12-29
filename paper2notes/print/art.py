"""Resolve local stages at build time. No browser or script is embedded in a PDF."""

from base64 import b64decode
from contextlib import contextmanager
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit, unquote

from bs4 import BeautifulSoup
from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont, ImageOps
from playwright.sync_api import sync_playwright

from lesson import math_labels, remove

HERE = Path(__file__).resolve().parent
ORIGIN = 'https://notes.invalid/'


def canvas_on_paper(data):
    if 'rgba' in data:
        size = (data['width'], data['height'])
        mode = 'RGBa' if data['premultiplied'] else 'RGBA'
        # WebGL's first pixel row is the bottom of the image.
        rgba = Image.frombytes(mode, size, b64decode(data['rgba']), 'raw', mode, 0, -1).convert('RGBA')
    else:
        with Image.open(BytesIO(b64decode(data['png']))) as original:
            rgba = original.convert('RGBA')
    canvas = Image.new('RGB', rgba.size, 'white')
    canvas.paste(rgba, mask=rgba.getchannel('A'))
    return canvas


def label_canvas(data, target):
    canvas = canvas_on_paper(data)
    if max(high - low for low, high in canvas.getextrema()) < 16:
        raise ValueError(f'Blank canvas: {target.name}')
    # Single-pixel WebGL paths disappear when reduced to a third of an A4 page.
    if data['labels']:
        canvas = canvas.resize((canvas.width * 2, canvas.height * 2), Image.Resampling.LANCZOS)
        canvas = canvas.filter(ImageFilter.MinFilter(3)).point(lambda v: max(0, 255 - (255 - v) * 1.25))
    w, h = canvas.size
    margin = max(w, h) // 3
    image = ImageOps.expand(canvas, border=margin, fill='white')
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype(str(HERE / 'fonts/NotoSans-700.ttf'), max(13, round(min(w * .038, h * .06))))
    placed = []
    # The live labels are HTML siblings, not part of the canvas bitmap. Avoid
    # already placed labels and prefer the nearest patch of unmarked paper.
    for label, x, y in data['labels']:
        label = label.replace('→', ' to ').replace('≈', '~')
        if not label:
            continue
        cx, cy = margin + round(w * x), margin + round(h * y)
        def candidate(dx, dy):
            pos = (cx + round(dx * h * .035), cy + round(dy * h * .035))
            l, t, r, b = draw.textbbox(pos, label, font=font, anchor='mm')
            bounds = (l - 3, t - 2, r + 3, b + 2)
            overlap = sum(max(0, min(r, x2) - max(l, x1)) * max(0, min(b, y2) - max(t, y1))
                          for x1, y1, x2, y2 in placed)
            ink = sum(image.crop(bounds).convert('L').histogram()[:140])
            return overlap * 100 + ink + (dx * dx + dy * dy) * font.size / 2, pos, bounds
        _, pos, bounds = min(candidate(dx, dy) for dx in range(-3, 4) for dy in range(-3, 4))
        placed.append(bounds)
        draw.rectangle(bounds, fill='white')
        draw.text(pos, label, fill='#183440', font=font, anchor='mm')
    bounds = ImageChops.difference(image, Image.new('RGB', image.size, 'white')).getbbox()
    ImageOps.expand(image.crop(bounds), border=6, fill='white').save(target)


@contextmanager
def browser():
    with sync_playwright() as driver:
        instance = driver.chromium.launch(args=['--enable-unsafe-swiftshader', '--use-mock-keychain'])
        try:
            yield instance
        finally:
            instance.close()


def capture(instance, notes, route, images, directory):
    dependencies = set()

    def local(request):
        url = request.request.url
        path = (notes / unquote(urlsplit(url).path).lstrip('/')).resolve()
        if not url.startswith(ORIGIN) or not path.is_relative_to(notes) or not path.is_file():
            request.abort()
        elif path == notes / route:
            doc = BeautifulSoup(path.read_text(encoding='utf-8'), 'html.parser')
            remove(doc, '#quiz, [data-quiz], .section-dse, .lo-quiz, .elective-practice, '
                        'link[href^="https:"], script[src$="checks.js"], script[src$="quiz-data.js"], '
                        'script[src$="path-picker.js"]')
            # Mark only source art before KaTeX adds SVG fragments of its own.
            for graphic in doc.select('main figure canvas, main figure svg'):
                graphic['data-still'] = ''
            for figure in doc.select('main figure'):
                for i, label in enumerate(math_labels(figure), 1):
                    label.string = f'({i})'
            request.fulfill(body=str(doc), content_type='text/html; charset=utf-8')
        elif path.suffix in ('.js', '.css', '.woff2', '.woff', '.ttf', '.mjs'):
            dependencies.add(path.relative_to(notes).as_posix())
            request.fulfill(path=path)
        else:
            request.abort()

    page = instance.new_page(viewport={'width': 1050, 'height': 12000}, reduced_motion='reduce',
                             service_workers='block', device_scale_factor=1)
    errors = []
    try:
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.route('**/*', local)
        page.add_init_script(path=HERE / 'stills.js')
        page.goto(ORIGIN + route)
        data = page.evaluate('window.printStills()')
        if errors:
            raise ValueError(f'{route}: {errors}')
        for record, picture in zip(images, data, strict=True):
            target = directory / record['src']
            if target.suffix == '.png':
                try:
                    label_canvas(picture, target)
                except ValueError as error:
                    raise ValueError(f'{route}#{record["figure"]}: {error}') from error
            else:
                target.write_text(picture, encoding='utf-8')
    finally:
        page.close()
    return dependencies
