# Contributing to Forge Web

Help improve solo AI play, deck testing, puzzles, limited practice, accessibility,
and documentation. Independent tools and agents are welcome. The engine owns
game rules and legal actions; the browser presents them. Human-versus-human
matchmaking and shared agent coordination infrastructure are outside this scope.

Small fixes can arrive as pull requests. Discuss substantial changes in an
issue before building them. Maintainers choose scope, merges, and releases;
there is no promised response time or release cadence. Fixes use the normal review and test process.

## Start locally

Follow [local iteration](docs/local-iteration.md) for prerequisites, bootstrap,
the seeded development account, ports and the lighter Storybook path. Do not
change submodule pins as a side effect of setup.

Create a feature branch. Keep changes focused and run the tests that exercise
the behavior you changed. Frontend checks include `bun test path/to/file.test.ts`
and `bun run typecheck`; use the existing browser scenario for gameplay changes.
Describe the problem, the resulting behavior, and what you actually verified.
For UI changes, inspect the affected desktop flow; media follows
[PR evidence](#pr-evidence).

Read [AGENTS.md](AGENTS.md) for the code ownership and architecture routes.
Follow the existing module boundaries and controls rather than adding a parallel
framework. Do not include credentials, player reports, personal data, or local
state in source, screenshots, logs, issues, or PR attachments. `.env.local` is
ignored; `.env.example` contains local defaults only.

## PR evidence

Attach a useful desktop screenshot or short video when it shows a
player-visible result that the diff and CI cannot show. Use an authored local
scenario with synthetic account and deck data. Inspect the media before upload;
attach only media free of customer identifiers, credentials, private hostnames,
and internal diagnostics. Enable **Hide card art** before capturing game-board
media.

Present screenshots in a two-column table: a short description of the state and
visible result on the left, the screenshot on the right. Use **Before** and
**After** rows when comparison clarifies the change, with the same scenario and
viewport. Otherwise show only new states, one annotated row per screenshot.

Keep original customer submissions, production replays, and logs in the private
issue. A locally recreated report scenario that meets the checks above may
appear in both the private issue and the public PR. Attach media with
`gh pr create --attach` or `gh pr edit --attach`; an attachment is optional when
tests and the diff already explain the outcome.

## Feedback and security

Use GitHub issues for public bugs or ideas without private data. Feedback is
also welcome through [the contact page](https://forgeweb.app/about) or
[hello@forgeweb.app](mailto:hello@forgeweb.app), with no GitHub account required.
Local/fork copies route report links to their About page and do not forward
match or account identifiers to the production form.

Send vulnerabilities privately using [SECURITY.md](SECURITY.md).
