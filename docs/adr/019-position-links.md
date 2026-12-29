# 019. Open an authored position from a link

Status: proposed

## Context

A small card interaction should be playable without publishing a challenge, creating a
room or saving a game on a server. The author knows the opening board. A player may
already have a game in progress in another tab.

## Decision

Open `/play/position#v1.<payload>` in a fresh tab. The CLI prints the URL to stdout.

```sh
bun tools/position-link.ts client/public/challenges/all-in-v1.pzl
cat example.pzl | bun tools/position-link.ts - http://127.0.0.1:5173
```

The payload is unpadded base64url of gzip of UTF-8 Forge state lines. Only the lines
after `[state]` travel. Strip comments and blank lines. Reject unsupported fields on
both ends. V1 starts a human first main phase against one AI.

- Require `ActivePlayer=Human`, `ActivePhase=Main1`, `HumanLife` and `AILife` (1 to 999).
- Optionally set `HumanLandsPlayed` to 0 or 1.
- Supply at least one card. Prefix `Hand`, `Battlefield`, `Library`, `Graveyard` or
  `Exile` with `Human` or `AI`. Use each field once, with keys in any case.
  Separate names with semicolons, repeat names for copies and append `|Tapped`
  for a tapped card. For example, `humanbattlefield=Forest;Forest|Tapped`.

Include libraries for play beyond the opening turn. The CLI checks syntax. Open the
link to check the current engine's card support and first decision before sharing.

Bound the encoded payload to 8,192 characters and stop inflating at 16 KiB. Allow
at most 100 cards. The browser supplies the puzzle wrapper, fixed seed and identity.
Arbitrary puzzle scripts, launch options, objectives, solutions and author text have
no place in the link. The worker validates the cards with the engine before starting play. Forge owns legality.
Use the current engine. Change the version when the wire format changes.

The position uses the standard board. Reset or reload starts at the opening.
Keep it outside challenge progress, match persistence, replay uploads and tracking.
No in-app entry point. Anyone with the link can read or change it. The fragment
stays out of the HTTP request but may remain in history and copied messages.
Use public card positions only.

## Consequences

A hosted ID would shorten links but requires storage and a retention policy.
Encryption with a key in the same link would still let every recipient read it.
A snapshot would preserve more state at the cost of engine compatibility. This
format reconstructs an opening only. It inherits Forge's puzzle rules, including
a win goal with a 99-turn ceiling. A future scored puzzle needs its own decision.
