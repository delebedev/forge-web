# The game board

The screen where you play: the table, the cards, the questions the game asks you, and the review afterwards.

It shows what the engine offers and never works out a legal move itself. What the board knows comes from [client/src/engine](../../engine/README.md). Setting up a game is in [game-setup](../game-setup), and the lobby of a private table in [table](../table).

**Start here:** [MatchRoute.tsx](MatchRoute.tsx) is the page, [GrePlay.tsx](GrePlay.tsx) connects it to the running game, and [Board.tsx](tabletop/Board.tsx) draws it. Before a component reads a store, see the [match rule](AGENTS.md).

- `tabletop` is the table itself: cards, movement, arrows, drags and taps.
- `board` is what surrounds it: turn phases, mana, game log, settings and sound. The enlarged card is here too.
- `prompts` draws the questions. Their instructions and allowed answers come from [the engine side](../../engine/runtime/prompts).
- `catalogue` has sample boards for Storybook and tests.
- `familiar` is the small visitor who brings a player a letter.
