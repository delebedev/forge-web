# Commander decks

Nine 100-card lists for duels and four-player tables. Each starts with one
commander and a 99-card main deck.

| Commander     | Game plan                                 | Source                                            |
| ------------- | ----------------------------------------- | ------------------------------------------------- |
| Atraxa        | Poison, +1/+1 counters and proliferate    | [Archidekt](https://archidekt.com/decks/2366675)  |
| Giada         | Cast Angels and make each one bigger      | [Archidekt](https://archidekt.com/decks/3370911)  |
| Teval         | Self-mill, land recursion and reanimation | [Archidekt](https://archidekt.com/decks/12492809) |
| Vivi          | Chain spells and cast Dragon's Approach   | [Archidekt](https://archidekt.com/decks/13041856) |
| Y'shtola      | Copy spells, drain life and draw cards    | [Archidekt](https://archidekt.com/decks/11453507) |
| Cloud         | Equip creatures and attack                | [Archidekt](https://archidekt.com/decks/11450866) |
| The Ur-Dragon | Build mana and cast Dragons               | [Archidekt](https://archidekt.com/decks/15791820) |
| Hearthhull    | Sacrifice lands and play them again       | [Archidekt](https://archidekt.com/decks/17037622) |
| Krenko        | Goblin tokens, haste and damage           | [Archidekt](https://archidekt.com/decks/7582532)  |

A four-player game seats the first three of these decks that the player is not using.
Krenko is last because its tokens flood the board, so it plays only when picked.

`sources.json` records the source dates and SHA-256 of each bundled list.
`adaptations.json` records the substitution in Y'shtola.

The client bundles these decks for everyone, so signup saves no copies. The
development seed script (`bun run dev:seed`) saves them to a local account and
skips names already in its library.
