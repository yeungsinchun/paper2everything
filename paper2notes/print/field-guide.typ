#import "lesson.typ" as lesson
#let guide = json("lesson.json")
#let keyed = sys.inputs.at("edition") == "with-key"
#let equations = lesson.symbols + if keyed { import "answers.typ" as key; key.symbols } else { () }
#let ink = rgb("103343")
#let teal = rgb("00695e")
#let rust = rgb("ab4123")
#let paper = rgb("e5f2ee")
#let slate = rgb("415b63")
#let faint = rgb("afc7c5")
#let bold(body, color: ink) = text(weight: 800, fill: color, body)
#let lab(t, color: teal, size: 8.3pt) = text(font: "JetBrains Mono", tracking: .34pt,
  size: size, weight: 700, fill: color, upper(t))
#let title(t, size, color: ink) = text(font: ("Fredoka", "Nunito", "Libertinus Serif"),
  size: size, weight: 600, fill: color, t)
#let rule(color: faint, weight: .55pt) = block(width: 100%, height: weight, fill: color, spacing: 0pt)[]
#let rich(t) = {
  let s = t.replace(regex("(\\d) (m|s)\\b"), m => m.captures.first() + "\u{00a0}" + m.captures.last())
  for (i, part) in s.split("§").enumerate() {
    if calc.even(i) { part } else { equations.at(int(part)) }
  }
}
#let footer = context [
  #rule()#v(4pt)#lab(guide.book + "   /   " + guide.chapter, color: slate)
  #h(6pt)#text(9pt, fill: slate, guide.title) #h(1fr)
  #lab(str(counter(page).get().first()) + "  /  " + str(counter(page).final().first()), color: ink)
]
#let header = [
  #lab("paper2notes     /     " + guide.subject, color: ink) #h(1fr)
  #lab(if keyed { "Notes  +  answer key" } else { "Notes only" }, color: slate)
  #v(5pt)#rule(color: teal, weight: 1.25pt)
]
#set document(title: guide.book + " · " + guide.chapter + " · " + guide.title
  + if keyed { " — With final key" } else { " — Notes only" }, author: "paper2notes", date: none)
#set text(font: ("Nunito", "Noto Sans", "Libertinus Serif", "New Computer Modern Math"), size: 10.2pt,
  weight: 600, fill: ink, lang: "en", region: "GB", hyphenate: false)
#set page(paper: "a4", margin: (x: 12mm, top: 15mm, bottom: 15mm),
  header: header, footer: footer, header-ascent: 26%, footer-descent: 27%)
#set par(leading: 5.55pt, spacing: 6pt)
#set block(spacing: 8pt)
#show heading: it => block(sticky: true, above: 13pt, below: 8pt, it.body)

#let goals(b) = block(width: 100%, fill: paper, inset: 8pt, below: 9pt)[
  #set text(size: 9.5pt)
  #set par(leading: 4.55pt)
  #lab(b.label) #v(5pt)
  #grid(columns: (1.13fr, 1fr), column-gutter: 15pt, row-gutter: 5pt,
    ..b.items.map(t => grid(columns: (auto, 1fr), column-gutter: 5pt, bold([•], color: teal), rich(t))))
]
#let subhead(b) = {
  if b.minor { block(sticky: true, below: 4pt, bold(rich(b.title), color: teal)) }
  else { heading(level: 2)[
    #grid(columns: (auto, auto, 1fr), align: horizon, column-gutter: 8pt,
      title(b.number, 15pt, color: rust), title(rich(b.title), 16pt), rule(color: teal, weight: 1pt))
  ] }
}
#let values(entries, narrow: false) = grid(columns: if narrow { 1 } else { 2 },
  column-gutter: 13pt, row-gutter: 6pt, ..entries.map(d => block(width: 100%, spacing: 1pt)[
    #set text(size: 9.75pt)
    #set par(leading: 4.65pt)
    #bold(rich(d.first()) + [:], color: teal) #rich(d.at(1))
    #for more in d.slice(2) { linebreak(); rich(more) }
  ]))
#let equation(b) = block(width: 100%, breakable: false, inset: 7pt, fill: paper, stroke: (left: 2pt + teal))[
  #let formula = text(fill: teal, size: if b.entries.len() > 0 { 14pt } else { 11pt }, rich(b.expression))
  #if b.entries.len() > 0 {
    set text(size: 9.5pt)
    grid(columns: (36%, 1fr), gutter: 5pt, align: horizon, formula,
      grid(columns: (auto, 1fr), column-gutter: 7pt, row-gutter: 5pt, align: horizon,
        ..b.entries.map(entry => (rich(entry.first()), rich(entry.last()))).flatten()))
  } else { formula }
]
#let comparison(b) = {
  let n = b.rows.first().map(c => c.cols).sum()
  let span = b.rows.flatten().any(c => c.rows > 1 or c.cols > 1)
  let widths = if n == 2 and b.rows.first().first().text == "Option" { (16%, 1fr) } else if n == 3 { (23%, 1fr, 1fr) } else if n == 2 { (36%, 1fr) } else { (1fr,) * n }
  let cells(row, head: false) = row.map(c => table.cell(colspan: c.cols, rowspan: c.rows,
    if head or c.strong { bold(rich(c.text), color: if head { teal } else { ink }) } else { rich(c.text) }))
  block(width: 100%, spacing: 6pt, breakable: b.rows.len() > 5 and not span)[
    #set text(size: if n > 4 { 9pt } else { 9.5pt })
    #set par(leading: 4pt)
    #if b.caption != "" { bold(rich(b.caption)); v(4pt) }
    #table(columns: widths, stroke: (x,y) => (bottom: .4pt + faint), fill: (x,y) => if y == 0 and b.header { paper },
      inset: (x: 4pt, y: 4pt), align: left + horizon,
      ..if b.header { (table.header(..cells(b.rows.first(), head: true)),) } else { () },
      ..b.rows.slice(if b.header { 1 } else { 0 }).map(row => cells(row)).flatten())
  ]
}
#let graphic(f, ht) = block(width: 100%, breakable: false, above: 0pt, below: 6pt)[
  #if f.images.len() > 0 {
    let cols = if f.images.len() == 3 { 3 } else { calc.min(f.images.len(), 2) }
    grid(columns: cols, gutter: 6pt, ..f.images.map(src => image(src, alt: guide.alt.at(src),
      width: 100%, height: ht, fit: "contain")))
    v(2pt)
  }
  #set text(size: 9pt, fill: slate)
  #set par(leading: 3.8pt)
  #if f.label != "" { bold(rich(f.label), color: teal); h(3pt) }#rich(f.caption)
]
#let panel(b) = block(width: 100%, inset: (left: 8pt, y: 3pt), stroke: (left: 1.4pt + teal))[
  #if b.label != "" { bold(rich(b.label), color: teal); h(5pt) }#rich(b.text)
]
#let illustrated(f, companion: none) = {
  let pair = f.kind == "pair"
  let multi = not pair and f.images.len() != 1
  let prose = [
    #for note in f.notes { rich(note); parbreak() }
    #if companion != none {
      if companion.kind == "terms" { v(3pt); values(companion.entries, narrow: true) }
      else if companion.kind == "table" { comparison(companion) }
      else if companion.kind == "panel" { panel(companion) }
      else { rich(companion.text) }
    }
  ]
  if pair {
    grid(columns: (50%, 1fr), column-gutter: 14pt, align: horizon,
      grid(columns: 2, column-gutter: 8pt, ..f.figures.map(pic => graphic(pic, 113pt))), prose)
  } else {
    let size = if not multi { guide.sizes.at(f.images.first(), default: none) }
    let full = size != none and size.min_width > 305
    let height = if size != none { calc.clamp(size.min_width / size.ratio, 82, 422) * 1pt }
    if not full and not multi and (f.notes.len() > 0 or companion != none) {
      let small = companion != none and companion.kind in ("terms", "table")
      let wide = size != none
      grid(columns: (if wide { 54% } else if small { 33% } else { 40% }, 1fr), column-gutter: 14pt,
        align: horizon, graphic(f, if wide { height } else if small { 133pt } else { 122pt }), prose)
    } else {
      graphic(f, if size != none { height } else if f.images.len() >= 3 { 106pt } else { 158pt })
      prose
    }
    for t in f.extras { comparison(t) }
  }
}
#let lines(items, numbered) = {
  set par(leading: 4.7pt)
  grid(columns: (auto, 1fr), column-gutter: 6pt, row-gutter: 4pt, ..items.enumerate().map(p => (
    bold(if numbered { str(p.first()+1) + "." } else { "•" }, color: teal), rich(p.last()))).flatten())
}
#let question(q, render) = block(width: 100%, breakable: false, spacing: 9pt)[
  #set text(size: 9.85pt)
  #set par(leading: 4.4pt)
  #grid(columns: (auto, 1fr), column-gutter: 8pt, align: top, bold([Q#q.n], color: rust), [
    #for p in q.prompt {
      if p.kind == "text" { bold(rich(p.text)); parbreak() }
      else { render((p,)) }
    }
    #if q.mode == "mc" {
      let long = q.options.any(o => o.last().len() > 65)
      grid(columns: if long { 1 } else { 2 }, column-gutter: 10pt, row-gutter: 5pt,
        ..q.options.map(o => grid(columns: (16pt, 1fr), bold(o.first()+".", color: teal), rich(o.last()))))
    } else if q.mode == "tf" {
      for (i,item) in q.items.enumerate() {
        let sub = if q.items.len() > 1 { numbering("(a)", i+1) } else { "" }
        grid(columns: (auto, 1fr, auto), column-gutter: 6pt, bold(sub, color: teal), rich(item.prompt),
          lab("True  /  False", color: slate))
      }
    } else { v(14pt); rule() }
  ])
]
#let render(blocks) = {
  let skip = false
  for (i,b) in blocks.enumerate() {
    if skip { skip = false; continue }
    let next = blocks.at(i+1, default: none)
    if b.kind == "idea" { render(b.blocks) }
    else if b.kind == "heading" { subhead(b) }
    else if b.kind == "goals" { goals(b) }
    else if b.kind == "figure" or b.kind == "pair" {
      let companion = none
      if b.kind == "figure" and b.images.len() == 1 and next != none and b.extras.len() == 0 {
        if (next.kind == "terms" and next.entries.len() <= 2) or (
          next.kind == "table" and next.rows.len() <= 4 and next.rows.first().len() <= 2
          and not b.images.first().ends-with(".svg")) or (
          b.notes.len() == 0 and next.kind in ("text", "panel") and next.text.len() < 430) {
          companion = next
          skip = true
        }
      }
      illustrated(b, companion: companion)
    }
    else if b.kind == "formula" { equation(b) }
    else if b.kind == "table" { comparison(b) }
    else if b.kind == "terms" { values(b.entries) }
    else if b.kind == "panel" { panel(b) }
    else if b.kind == "list" { lines(b.items, b.numbered) }
    else if b.kind == "text" { rich(b.text); parbreak() }
    else if b.kind == "example" {
      block(width: 100%, inset: 8pt, fill: rgb("f5f8f6"), stroke: (left: 1.4pt + rust))[
        #set text(size: 9.85pt)
        #block(sticky: true, below: 5pt, bold(rich(b.title), color: rust))
        #render(b.blocks)
      ]
    }
    else if b.kind == "check" { question(b, render) }
    else { panic("Unknown block: " + b.kind) }
  }
}
#let solution(q, a, i) = {
  let sub = if q.solutions.len() > 1 { numbering("a", i+1) } else { "" }
  let correct = if a.correct != "" and not a.steps.at(0, default: "").starts-with(a.correct) { a.correct } else { "" }
  let short = a.steps.len() == 1 and correct.len() + a.steps.first().len() < 86 and a.comparison == none
  block(width: 100%, breakable: false, spacing: 9pt, stroke: (top: .55pt + faint), inset: (top: 6pt))[
    #set text(size: 10.2pt)
    #set par(leading: 5.5pt)
    #grid(columns: (55pt, 1fr), column-gutter: 7pt, [
      #lab("Q" + str(q.n) + sub, size: 9pt, color: slate) #h(2pt) #bold(a.answer, color: rust)
    ], [
      #if correct != "" {
        bold(rich(correct), color: teal)
        if short { h(6pt) } else { v(4pt) }
      }
      #if a.steps.len() > 1 { lines(a.steps, true) } else if a.steps.len() == 1 { rich(a.steps.first()) }
      #if a.comparison != none { comparison(a.comparison) }
      #if a.note != "" { v(5pt); text(size: 9.5pt, fill: slate, rich(a.note)) }
    ])
  ]
}
#let key() = {
  block(width: 100%, sticky: true, stroke: (top: (paint: slate, dash: "dashed", thickness: .65pt)),
    inset: (top: 6pt), below: 9pt)[
    #lab("Answer key    /    Quick checks", color: rust, size: 9.8pt) #h(1fr)
    #text(size: 9pt, fill: slate)[Fold here to hide the answers]
  ]
  for q in json("answers.json") {
    for (i, a) in q.solutions.enumerate() { solution(q, a, i) }
  }
}
#let space(held: 0pt) = context {
  let bottom = locate(<end-of-lesson>).position().y
  let spare = 297mm - bottom - 15mm - held - 22pt
  let n = calc.floor((spare - 18pt) / 20pt)
  if n >= 2 and bottom > 22mm {
    block(width: 100%, above: 11pt, below: 7pt, lab("Space for working", color: slate))
    for _ in range(n) { v(18.7pt); rule() }
  }
}
#let num = guide.chapter.split(".").last()
#let opening = guide.sections.first()
#let chapter-lead = if opening.kind == "chapter" { opening.lead } else { guide.at("chapter_lead", default: "") }
#grid(columns: (auto, 1fr), gutter: 12pt, align: horizon,
  title(if num.len() == 1 { "0" + num } else { num }, 37pt, color: rust), [
    #title(rich(guide.title), 26pt)
    #if chapter-lead != "" { v(3pt); text(fill: slate, size: 10.7pt, rich(chapter-lead)) }
  ])
#for section in guide.sections {
  if section.kind != "chapter" {
    heading(level: 1)[#block(width: 100%, fill: teal, inset: (x: 7pt, y: 5pt))[
      #if not (section.kind == "summary" and lower(section.title).contains(lower(section.label))) {
        lab(section.label, color: white, size: 10pt); h(6pt)
      }#title(rich(section.title), 14pt, color: white)
    ]]
    if section.lead != "" { block(sticky: true, text(fill: slate, rich(section.lead))) }
  }
  render(section.blocks)
}
// Anchor before the space: a sticky key heading may move to the next page.
#metadata(none) <end-of-lesson>
#if keyed {
  context {
    let h = measure(block(width: 186mm, key())).height
    if h < 160mm { space(held: h + 9pt) }
  }
  key()
} else { space() }
