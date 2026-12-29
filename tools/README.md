# Scripts for working on Forge Web

Commands that set up a checkout, choose and run its checks, and release the site. Nothing here is part of the game.

Scripts for one part of the project are with that part, in `client/tools`, `content/tools` and `browser-engine/tools`.

**Start here:** the `scripts` in [package.json](../package.json) name most of these commands. [Local iteration](../docs/local-iteration.md) explains the everyday ones.

- `dev` is for your own machine: setup, sample data, story screenshots and timings.
- `ci` decides [which checks a change needs](../docs/ci.md) and reuses engine builds.
- `release` builds a release, sends it to the server and writes its notes.
- `browser-driver` lets a program [play a game through the visible board](browser-driver/AGENTS.md).
- `lib` has helpers for scripts that start a browser.
