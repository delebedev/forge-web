# The recorded game on the landing page

The landing page plays turns 24 to 30 of a Commander game between four computer players: Cloud, Atraxa, Vivi
Ornitier and Hearthhull, from the decks in `content/decks/commander/`. Forge's AI played it from shuffled
decks and opening hands. It is not a player's game or a prepared position.

## Watch or embed

Open `/replay/cloud-atraxa-vivi-hearthhull-v1` or put that path in a same-origin iframe.
Give the table at least 920 by 680 pixels on desktop. It starts paused. Use the turn menu,
step a message at a time or change playback speed. Expand opens the current moment in a new tab.
The landing page alone runs automatically.

Append `#turn=26` to open a turn or use Copy link for the exact position, e.g. `#f=45`.
Frames count applied messages starting at one, including the handshake. A board review link
also accepts these fragments. A saved decision without a fragment opens at its last frame.
Only the bundled game has a public route. Keep its ID versioned whenever the game changes.

## Record a game

Build the browser engine first (`bun run browser:assets`). Then name two to four decks and a seed:

```sh
D=content/decks/commander
sed 's/^1 Psychic Paper.*/1 Bloodspore Thrinax/' "$D/Atraxa - Counter Growth.txt" > /tmp/atraxa.txt
bun run replay:record --deck "$D/Cloud - Equipment.txt" --deck /tmp/atraxa.txt \
  --deck "$D/Vivi - Spellslinger.txt" --deck "$D/Hearthhull - Land Sacrifice.txt" \
  --seed 409 --out game.greplay.json
```

It prints every turn with life, permanents, commanders, spells and attackers. The same decks, seed and engine
play the same game, so pick a stretch and record again with `--from 24 --to 30`. The file then starts with
the whole board at that turn. Load it at `/play/replay` in development to watch it.

Psychic Paper is swapped out because it renames a creature, and the board then shows the chosen name.

## Choose a stretch

- Every player has a board from the first frame, and is still in the game at the last one.
- There is combat, and a commander is cast.
- Three or more players: the board names each player by their commander, but in a game of two it names nobody.
- Every card has a picture; the command names those without one.
- The file stays under 1 MB.

## Replace the game

Save the file under a new name in `client/public/replays/`, name it in `curated-replays.ts` and delete the old
one. `curated-replays.test.ts` checks the boards, the pictures and the ending. The picture for small windows
is `client/src/features/replay/landing-board.webp`, a screenshot of a two-player recording at phone width.
