# Contributing to Forge Web

A good bug report starts with a position on the board. Which card did you
play? What did Forge offer, and what did you expect to happen next?
[Open an issue](https://github.com/delebedev/forge-web/issues/new/choose)
with the shortest way to reproduce it.

Small fixes can go straight to a pull request. Discuss larger changes in an
issue first. The project uses coding agents. If you bring your own, point it
at [AGENTS.md](AGENTS.md) for the code map and checks.

## Try the change

Use the [ownership table](docs/architecture.md#ownership) to find where a change belongs.

Use [Storybook](docs/local-iteration.md#storybook-only) to work on a component
or [run the full app](docs/local-iteration.md#select-and-start) to play a game.
Inspect UI changes on desktop. For a gameplay fix, play through the next
decision or the end of the match. A button can look right and still send
the wrong move. Choose the [lowest test layer that shows the fault](docs/adr/013-prove-claims-at-the-lowest-layer.md);
use the [local browser checks](docs/local-iteration.md#browser-checks) for claims
that need the browser.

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

Keep player reports, production replays, logs and credentials private.
Check attachments for personal data, internal diagnostics and private hostnames.
[Report security issues privately](SECURITY.md).
