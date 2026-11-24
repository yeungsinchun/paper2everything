Authored concept checks use a prompt, an optional figure, and large tappable options. Wrong answers wobble in amber and let the student retry. Right answers show an explanation and XP.

```jsx
<QuickCheck prompt="Which arrow is the displacement?"
  options={[{ label: "A" }, { label: "B" }, { label: "C" }]}
  answer={1} why="Start → end, straight line." xp={10} />
<QuickCheck kind="tf" prompt="Distance can be negative." answer={1} why="Distance is a scalar ≥ 0." />
```

- Follow the [content guidance](../../readme.md#content-fundamentals). Keep interface feedback brief without cutting the question or its teaching prose.
- Authored concept checks explain why each wrong option is wrong.
- XP: 10 first try, −4 per retry, min 2.
- Existing DSE MC decks can reuse the layout with a scan and A–D options. Keep their feedback without requiring explanations for each wrong option.
