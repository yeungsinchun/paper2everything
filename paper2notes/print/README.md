# Chapter PDFs

**Notes only** includes the lesson, worked examples and unmarked quick checks. **With answer key** adds solutions after the last question, below a fold line. The two downloads cover one chapter each. Practice decks, classified papers and question-bank exports stay separate.

## Local build

Run from the repository root. Use Python 3.12 or later in a virtual environment and put the [Typst 0.14.0 CLI](https://github.com/typst/typst/releases/tag/v0.14.0) on `PATH`. The Python packages include Pandoc. Install Chromium’s system libraries first on a minimal Linux host; the [deployment build](../deploy/cloudrun/Dockerfile) includes them.

```sh
python3 -m venv paper2notes/.venv
. paper2notes/.venv/bin/activate
python -m pip install -r paper2notes/print/requirements.txt
python -m playwright install --only-shell chromium
node paper2notes/scripts/build-books.mjs
python paper2notes/print/publish.py
python -m http.server --directory paper2notes/notes 8000
```

Open `/book2/`. On Chapter 1, the left page icon downloads the notes without solutions; the checked page on the right adds a final key. Each chapter has its own pair. The edition name appears beside the icon on hover or keyboard focus. No student-side print dialog, API key, question crops or language model is required.

## Inputs and outputs

- The [book compiler](../layout/README.md) generates the routes, download links and `notes/js/path-manifest.json`. Edit the layout sources, not generated HTML. The publisher follows manifest order: a chapter’s section pages, then its summary. For Book 2, the publisher keeps the introduction from the chapter contents page and follows the section order.
- `lesson.py` extracts instructional blocks and closed figure explanations from HTML before scripts run. It keeps each check’s ID with its solutions, including comparison cells, numbered reasoning and marking notes. It removes the practice decks before parsing examples and checks.
- `art.py` and `stills.js` load local assets in an isolated browser, freeze animated stages and prepare labelled canvas images and vector artwork. WebGL stills read the retained drawing buffer directly: Chromium’s canvas snapshot can return a transparent image if its copy fails. Canvas2D and SVG use their existing paths. `typeset.py` converts equations with Pandoc. Only the keyed compilation reads the solution files.
- `field-guide.typ` sets the shared A4 layout. Change the template here, not per book. `fonts/OFL.txt` covers the bundled print fonts.
- `publish.py` writes `notes/chapters/<book>-<chapter>.pdf` and `-with-key.pdf`. Its private `print/.cache/` stores the verified pairs and their dependency hashes. Do not commit either directory. A lesson edit rebuilds its pair; shared dependencies invalidate the chapters that load them. Publisher, font or template changes invalidate all pairs. Use `--cache` and `--output` to select empty directories for a clean comparison.

## Checks

```sh
node --test paper2notes/scripts/chapter-pdf.test.mjs
PYTHONPATH=paper2notes/print python -m unittest discover -s paper2notes/print/tests
node paper2notes/scripts/checks/ci-check.mjs
```

The first check resolves both links on every notes route. The Python suite builds two real chapters, reads the PDF text and figures and repeats the build after a single lesson edit. It also checks real WebGL buffers with a transparent canvas snapshot and confirms that a genuinely blank buffer still stops the build. The site check accepts planned editions on a clean checkout, but requires all linked files once `notes/chapters/` exists.

The publisher rejects unknown lesson blocks, unsupported math, missing diagrams, blank canvases and compiler diagnostics. `audit.py` reads the generated PDFs to check A4 bounds, prose, question order, final key labels and agreement between editions. These checks do not judge every diagram or equation visually. After layout changes, inspect both editions of Book 2 Chapter 1, the radiation summary in Book 5 and an elective with a tall diagram such as Book 6 Chapter 1.
