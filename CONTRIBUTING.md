# Contributing to Forge Web

**Play a game.** Bring your favourite deck, invite some friends or try
something ridiculous against the AI. Tell us where the game gets in your way.

## Tell us what happened

A card that behaves incorrectly is worth a report. So is a confusing prompt
or a move that takes five clicks when it could take one.

[Open an issue](https://github.com/delebedev/forge-web/issues/new/choose)
and describe what you wanted to do, what the board offered and what happened
next. If you were playing with friends, tell us whose turn it was and what
each of you saw. A few sentences are enough to get started.

Keep player reports, production replays, logs and credentials private.
[Report security issues privately](SECURITY.md).

## Send a change

AI agents write code, run tests and review changes here. The maintainer
sets priorities and decides what lands. You’re welcome to contribute
with or without AI.

Small fixes can go straight to a pull request. For a larger idea, check
the open issues and tell us what you have in mind first. That gives us a
chance to compare notes before anyone spends a weekend building it.

The [ownership table](docs/architecture.md#ownership) shows where to start.
Use [Storybook](docs/local-iteration.md#storybook-only) for a component or
[run the full app](docs/local-iteration.md#select-and-start) to play a game.

## Try the change

Check UI changes on desktop. For a gameplay fix, play through the next
decision or the end of the match. A button can look right and still send
the wrong move. Pick the [smallest test that shows the problem](docs/adr/013-prove-claims-at-the-lowest-layer.md)
and use the [browser checks](docs/local-iteration.md#browser-checks) when
you need to see the interaction.

After committing, run `bun run ci:local` to list the [checks for your change](docs/ci.md#local-ci-lanes).
Run the suggested local lanes with `bun run ci:local -- <lane>...`.

## PR evidence

Describe the outcome for players or contributors. Use `Closes #123` for a
completed issue and `Refs #123` for work that covers part of it.

- Under **Tested**, list the Web commit and [local CI lanes](docs/ci.md#local-ci-lanes)
  you ran. If you changed the Leyline pin, include the revision you tested.
- Write one **Claim** per outcome or completed **Done when** item. Name the
  test, browser scenario or attachment that demonstrates it.
- For a bug fix, show the same check failing before and passing after, or
  explain why the comparison was unavailable.
- Under **Not verified**, note gaps and explain any skipped lanes.

<details>
<summary>Pictures and video for interface changes</summary>

Show a new page or a changed look, layout or behavior in captioned pictures.
Changed wording needs no picture, claim or test: the diff shows it. If it could
break the layout, such as a longer button label, add one picture of the result.
Still test code that chooses or fills in text.

- **Before and after:** one table per scenario, one row per viewport.
- **Something new:** one table with a column per state or viewport.
- **Motion or timing:** a short video. One picture needs no table.
- Set the size, so the table fits the page and a click opens the original:
  `<a href="URL"><img src="URL" alt="What it shows" width="400"></a>`, about 400
  wide for desktop and 200 for a phone.

```md
|         | Before                                                | After                                                 |
| ------- | ----------------------------------------------------- | ----------------------------------------------------- |
| Desktop | <a href="URL"><img src="URL" alt="…" width="400"></a> | <a href="URL"><img src="URL" alt="…" width="400"></a> |
| Phone   | <a href="URL"><img src="URL" alt="…" width="200"></a> | <a href="URL"><img src="URL" alt="…" width="200"></a> |
```

Use local test accounts and decks, and [hide card art](docs/local-iteration.md#hide-card-art)
before you take the picture, on every page and not only the board.

Check attachments for personal data, internal diagnostics and private hostnames.

</details>
