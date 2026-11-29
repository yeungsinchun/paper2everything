# F.1 maths mock papers

`f1/test1/` contains sets 1–10 of the first test. Each set has a question paper and a marking scheme in separate LaTeX folders.

The site links to both PDFs for each set at `/mock/f1/test1/`. It serves the tracked PDFs in [`paper2notes/notes/mock/f1/test1/pdf/`](../paper2notes/notes/mock/f1/test1/pdf/) without running LaTeX.

The initial copies come from `question-papers.zip` and `marking-schemes.zip` in the [original GitHub release](https://github.com/yeungsinchun/paper2everything/releases/tag/build-2224da779fa6c43b61e71dc50d2ff5b1dc1f4dfb). The release uses the same LaTeX sources as this directory.

## Build and check

Install `latexmk` and LuaLaTeX with the TeX Live fonts and LaTeX packages. To build one document without changing the source tree, run this from the repository root:

```sh
out=$(mktemp -d)
(cd paper2mock/f1/test1/1/question-paper && latexmk -lualatex -halt-on-error -interaction=nonstopmode -outdir="$out" main.tex)
printf '%s\n' "$out/main.pdf"
```

If a source changes, rebuild its document and replace the matching published PDF. Keep the same public filename.

To check the catalog and all 20 PDF links, serve [`paper2notes/notes/`](../paper2notes/notes/) locally and run the same check as the deploy workflow:

```sh
python3 -m http.server --directory paper2notes/notes 8000
# In a separate shell:
python3 paper2notes/scripts/checks/check-mock-papers.py http://localhost:8000/
```
