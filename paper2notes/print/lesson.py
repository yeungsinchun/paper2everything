"""Read the lesson before JavaScript, without using visibility as a content filter."""

from bs4 import BeautifulSoup, Comment, Tag
import re


# Decks can also contain .worked and .model. Remove their roots before extracting checks.
EXCLUDE = ('#quiz, [data-quiz], .quiz, .section-dse, .lo-quiz, .elective-practice, '
           '.page-tools, .p2n-page-tools, .chapter-downloads, '
           'nav, .next, .pager, .idea-jump, .p2n-qicon, script, style')


def text(tag):
    if not tag:
        return ''
    value = ' '.join(tag.get_text(' ', strip=True).split())
    value = re.sub(r' +(?=[,.;:?!]|\\\(\{\}[_^])', '', value)
    # A still has no controls. Preserve the observation after an interaction cue.
    value = re.sub(r'Step through [^.]*with the button[^.]*\.', '', value)
    value = re.sub(r'(?:Drag|Move) (?:a|the) slider(?: to [^.;]*)?[:;] (\w)',
                   lambda m: m[1].upper(), value)
    return value.replace('Step through:', 'Stages:').strip()


def has(tag, name):
    return name in tag.get('class', [])


def remove(root, selectors):
    for el in root.select(selectors):
        if el.parent:
            el.decompose()


def block(kind, tag, **fields):
    return {'kind': kind, 'id': tag.get('id', ''), **fields}


def table(tag):
    rows = []
    for row in tag.select('tr'):
        rows.append([dict(text=text(c), cols=int(c.get('colspan', 1)), rows=int(c.get('rowspan', 1)),
                          strong=c.name == 'th') for c in row.find_all(['th', 'td'], recursive=False)])
    if not rows or not rows[0]:
        raise ValueError(f'Empty table: {tag.get("id")}')
    return block('table', tag, rows=rows, caption=text(tag.caption), header=bool(tag.thead or tag.tr.th))


def comparison(tag):
    cards = tag.select('.p2n-compare-card')
    rows = [['', *[text(c.h3) for c in cards]]]
    for pair in zip(*(c.select('.p2n-compare-row') for c in cards), strict=True):
        if len({text(x.b) for x in pair}) != 1:
            raise ValueError('Mismatched comparison labels')
        rows.append([text(pair[0].b), *[text(x.span) for x in pair]])
    return block('table', tag, caption='', header=True, rows=[
        [dict(text=s, cols=1, rows=1, strong=i == 0) for i, s in enumerate(row)] for row in rows])


def terms(tag):
    entries = []
    for el in tag.select('dt,dd'):
        if el.name == 'dt':
            entries.append([text(el)])
        elif el.ul:
            entries[-1].append(' · '.join(map(text, el.select('li'))))
        else:
            entries[-1].append(text(el))
    if not entries or any(len(row) < 2 for row in entries):
        raise ValueError(f'Incomplete definition list: {tag.get("id")}')
    return entries


def math_labels(tag):
    return [el for el in tag.select('.hud-label') if '\\' in text(el)]


def figure(tag):
    images = [art['data-print-art'] for art in tag.select('canvas, svg')]
    caption = tag.find('figcaption')
    label = ''
    if caption and caption.b and caption.contents[0] == caption.b:
        label = text(caption.b.extract())
    description = text(caption.extract()) if caption else ''
    more = []
    # Keep math labels as real equations. Numbered locators match the stills.
    labels = math_labels(tag)
    if labels:
        more.append('   ·   '.join(f'({i}) {text(el)}' for i, el in enumerate(labels, 1)))
    for detail in tag.select('details'):
        if detail.summary and text(detail.summary) == 'More':
            detail.summary.decompose()
        more.append(text(detail.extract()))
    extras = [table(t.extract()) for t in tag.select('table')]
    # A control's initial value need not match the still. Keep explanatory prose,
    # including alternate states and equations, outside the controls themselves.
    remove(tag, 'canvas, svg, .hud-label, button, input, .p2n-readouts, .readouts, .seg, '
                '.ctl-row, .ctrl, .coil-control, .stage-controls, .sim-controls, .row, .sr-status')
    if text(tag):
        more.insert(0, text(tag))
    if not images and not description and not more and not extras:
        raise ValueError(f'Empty figure: {tag.get("id")}')
    return block('figure', tag, images=images, label=label, caption=description, notes=more, extras=extras)


def solution(tag, answer, correct=''):
    body = tag.select_one('.explain, .model')
    if not text(body):
        raise ValueError(f'Missing explanation: {tag["id"]}')
    grid = body.select_one(':scope > table')
    note = body.select_one(':scope > .note')
    comparison = table(grid.extract()) if grid else None
    aside = text(note.extract()) if note else ''
    steps = []
    for el in body.find_all(recursive=False):
        if has(el, 'reason-steps'):
            steps.extend(map(text, el.select(':scope > [data-step]')))
        elif el.name == 'ol':
            steps.extend(map(text, el.find_all('li', recursive=False)))
        else:
            steps.append(text(el))
    if ''.join(steps).replace(' ', '') != text(body).replace(' ', ''):
        raise ValueError(f'Unwrapped explanation: {tag["id"]}')
    if answer and steps:
        prefix = re.escape(answer) + r'\s*(?:[.:]|—)\s+'
        steps[0] = re.sub('^' + prefix, '', steps[0])
    return dict(id=tag['id'], answer=answer, correct=correct, steps=steps, comparison=comparison, note=aside)


class Chapter:
    def __init__(self, book, chapter):
        self.notes = dict(book=book['label'], subject=book['title'], title=chapter['title'],
                          chapter=chapter['label'], id=chapter['id'], sections=[])
        self.key = []
        self.art = {}
        self.source = []

    def add(self, page, html):
        route = page['route']
        if not route.startswith(self.notes['id'] + '/'):
            raise ValueError(f'Route outside chapter: {route}')
        # A comparison such as NS<NP. is not an HTML tag. Protect bare uppercase
        # operands before HTML parsing can swallow the rest of the sentence.
        doc = BeautifulSoup(re.sub(r'(?<=\w)<(?=[A-Z]+[.,;])', '&lt;', html), 'html.parser')
        main = doc.main
        remove(main, EXCLUDE)
        if main.select_one('.quiz-slide, .quiz-slides, [data-quiz-answer], .question-notes-control, img'):
            raise ValueError(f'Unexpected deck or image in {route}')
        for el in main.select('sup, sub'):
            op = '^' if el.name == 'sup' else '_'
            el.replace_with(r'\({}' + op + '{' + text(el) + r'}\)')
        for symbol in main.select('.tag .sym'):
            # text() puts a space between inline elements, which would print "α -decay".
            label = symbol.parent
            symbol.unwrap()
            label.smooth()
        art = []
        for i, el in enumerate(main.select('figure canvas, figure svg')):
            name = f'{len(self.source)}-{i}.' + ('png' if el.name == 'canvas' else 'svg')
            el['data-print-art'] = name
            art.append(dict(src=name, alt=el.get('aria-label', '') or text(el.title),
                            figure=el.find_parent('figure').get('id', '')))
        self.art[route] = art
        self.source.append(dict(route=route, figures=len(main.select('figure')), canvases=len(main.select('canvas')),
                                checks=len(main.select('.check')), solutions=len(main.select('.model, .explain')),
                                notes=len(main.select('details.fig-more')), examples=len(main.select('.worked'))))
        section = dict(id=page['id'], label=page['label'], title=text(main.h1), lead=text(main.select_one(':scope > .lede')),
                       kind=page['kind'], blocks=[])
        remove(main, ':scope > .kicker, :scope > h1, :scope > .lede')
        if page['kind'] == 'section' and route.startswith('book2/'):
            # The numbered section banner replaces the old in-chapter topic heading.
            remove(main, ':scope > .idea > header:first-child')
        for p in main.select(':scope > p'):
            if p.a and text(p) == text(p.a):
                p.decompose()
        self.notes['sections'].append(section)
        section['blocks'] = self.children(main)
        if not section['blocks'] or len(self.key) != sum(x['checks'] for x in self.source):
            raise ValueError(f'Incomplete lesson: {route}')

    def check(self, tag):
        kind = tag['data-check']
        n = len(self.key) + 1
        items, solutions, options = [], [], []
        if tag.h3 and text(tag.h3) == 'Quick check':
            tag.h3.decompose()
        if kind == 'tf':
            for item in tag.select('.tf-item'):
                answer = item['data-answer']
                if answer not in ('true', 'false'):
                    raise ValueError(f'Invalid truth value: {item["id"]}')
                solutions.append(solution(item, answer.title()))
                remove(item, 'button, .explain, .model, .feedback')
                prompt = re.sub(r'^\([a-z]\)\s*', '', text(item.extract()))
                items.append(dict(id=item['id'], prompt=prompt))
        elif kind in ('mc', 'sa'):
            answer = ''
            correct = ''
            if kind == 'mc':
                options = [[b['data-choice'], text(b)] for b in tag.select('.choices [data-choice]')]
                answer = tag['data-answer']
                correct = dict(options)[answer]
                if len(dict(options)) != len(options) or not correct:
                    raise ValueError(f'Invalid choices: {tag["id"]}')
            solutions.append(solution(tag, answer, correct))
        else:
            raise ValueError(f'Unknown check type: {kind}')
        if not solutions:
            raise ValueError(f'Missing solutions: {tag["id"]}')
        self.key.append(dict(n=n, id=tag['id'], section=self.notes['sections'][-1]['id'], solutions=solutions))
        remove(tag, '.feedback, .explain, .model, .choices, button[data-reveal]')
        prompt = self.children(tag)
        if not prompt and not items:
            raise ValueError(f'No prompt: {tag["id"]}')
        return block('check', tag, n=n, prompt=prompt, options=options, items=items, mode=kind)

    def children(self, tag):
        out = []
        for el in list(tag.children):
            if not isinstance(el, Tag):
                if not isinstance(el, Comment) and el.strip():
                    raise ValueError(f'Unwrapped text in {tag.name}: {el[:70]}')
                continue
            kind = el.name
            if has(el, 'idea'):
                out.append(block('idea', el, blocks=self.children(el)))
            elif has(el, 'check'):
                out.append(self.check(el))
            elif has(el, 'lo-block'):
                out.append(block('goals', el, label=text(el.select_one('.lo-stem')), items=list(map(text, el.select('li')))))
            elif kind == 'header':
                out.extend(self.children(el))
            elif kind in ('h2', 'h3'):
                num = el.select_one('.sec-num')
                number = text(num.extract()) if num else ''
                out.append(block('heading', el, number=number, title=text(el), minor=kind == 'h3'))
            elif kind == 'figure':
                out.append(figure(el))
            elif has(el, 'fig-pair'):
                out.append(block('pair', el, figures=[figure(f) for f in el.select('figure')], notes=[]))
            elif kind == 'table':
                out.append(table(el))
            elif has(el, 'p2n-compare'):
                out.append(comparison(el))
            elif kind == 'dl':
                out.append(block('terms', el, entries=terms(el)))
            elif has(el, 'p2n-formula'):
                out.append(block('formula', el, expression=text(el.p), entries=terms(el.dl)))
            elif has(el, 'eq'):
                out.append(block('formula', el, expression=text(el), entries=[]))
            elif has(el, 'worked'):
                out.append(block('example', el, title=text(el.summary), blocks=self.children(el.select_one('.worked-body'))))
            elif has(el, 'fig-more') and text(el.summary) == 'More':
                el.summary.decompose()
                if out and out[-1]['kind'] in ('pair', 'figure'):
                    out[-1]['notes'].append(text(el))
                else:
                    out.append(block('text', el, text=text(el)))
            elif kind == 'details':
                title = text(el.summary.extract())
                out.append(block('example', el, title=title, blocks=self.children(el)))
            elif kind in ('ol', 'ul') or has(el, 'steps-3'):
                out.append(block('list', el, numbered=kind == 'ol', items=list(map(text, el.find_all(recursive=False)))))
            elif any(has(el, c) for c in ('formula-sheet', 'formula-cards', 'trap-grid', 'compare-grid', 'table')):
                out.extend(self.children(el))
            elif has(el, 'row') and el.select_one('button, input'):
                continue
            elif any(has(el, c) for c in ('def', 'tip', 'trap', 'formula-card', 'compare-card')):
                title = el.select_one(':scope > .tag, :scope > h3')
                label = text(title.extract()) if title else ''
                if el.select_one('dl, .eq, table'):
                    out.append(block('example', el, title=label, blocks=self.children(el)))
                else:
                    out.append(block('panel', el, label=label, text=text(el)))
            elif kind in ('p', 'span') or has(el, 'legend'):
                if text(el):
                    out.append(block('text', el, text=text(el)))
            else:
                raise ValueError(f'{self.source[-1]["route"]}: unknown teaching block {str(el)[:120]}')
        return out
