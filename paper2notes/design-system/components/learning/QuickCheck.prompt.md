Authored concept checks use a prompt, an optional figure, and large tappable options. Wrong answers wobble in amber and show “Not quite. Try another.” In the examples below, the explanation in `why` appears only after the student picks the correct answer.

```jsx
<QuickCheck prompt="A runner follows a curved path and finishes at a different point from the start. Which arrow shows the displacement?"
  options={[
    { label: "A: Along the curved path" },
    { label: "B: Straight from start to finish" },
    { label: "C: Straight from finish to start" },
  ]}
  answer={1}
  why="A follows the route, not the straight change in position. B points from start to finish. C reverses that direction."
  xp={10} />
<QuickCheck kind="tf" prompt="Distance can be negative." answer={1} why="Distance is a scalar ≥ 0." />
```

- Follow the [content guidance](../../readme.md#content-fundamentals). Keep interface feedback brief without cutting the question or its teaching prose.
- See the [vision](../../../../VISION.md#teach-what-the-question-tests) for what checks teach.
- XP: 10 first try, −4 per retry, min 2.
- Existing DSE MC decks can reuse the layout with a scan and A–D options.
