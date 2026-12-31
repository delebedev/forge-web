# The website

Everything a player sees and clicks in Forge Web: the home page, decks, drafts, puzzles and the game board.

It doesn't know the rules of Magic. Forge does, built for the browser in [browser-engine](../browser-engine/README.md). Accounts and saved decks are on the [server](../server/README.md).

**Start here:** [routes.ts](src/app/routes.ts) says which address opens which page, and the [ownership table](../docs/architecture.md#ownership) shows where to change each part of the game. The game itself is in [features/match](src/features/match/README.md).

- `src/engine` is not the rules engine. It [connects the board to it](src/engine/README.md).
- `src/shell` is the frame around the pages: header, menus and the offer to resume a game.
- `public/challenges` has the public puzzles. Each file also sets its title, theme and place in the list.
- `tools` generates code for `src` and checks the built site.
