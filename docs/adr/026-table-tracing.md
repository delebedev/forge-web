# 026. Trace a playable board

Status: proposed

A host can keep playing while one guest's board stalls. Separate page counts cannot tell us
which seats saw the same interruption. Compare their observations for the lifetime of one game.
Use that same observer for solo matches and playable puzzles, not a second counter.

Derive a diagnostic reference from the random match ID. Use the first 16 bytes of SHA-256
over UTF-8 `forge-table:` followed by the exact match ID, in lower-case hex. A restored
game keeps its reference. Recover game can assign a new engine match ID while carrying
on the same deal; in that case the local save keeps the original match ID for tracing.
A rematch or retry has a fresh reference. Reloading
an embedded puzzle or shared position deals a new board rather than restoring a save,
so it is a new attempt. Each page makes a fresh reference for its participation and
numbers its own observations. After a host restore, the existing `play` packet optionally
carries the host's diagnostic `page_ref` so guests can name that attempt. It has no role in
admission or in play, and saves stay unchanged. Reporting
to `/api/table-trace` has a separate rate limit from game outcomes. Play never depends
on either endpoint.

This deliberately lets an operator associate seats within one game and look up a reported
match by deriving its reference from the original match ID. Treat the reference as pseudonymous. Keep it in short-lived
health logs only. It grants no access. Keep it out of player analytics, metric labels and
credentials. The trace contains no name, device ID, invite, game input or card identity.

Friends' tables are always traced. The `game_observations` share only limits
[board observations](../signals.md#table-tracing) for solo matches and puzzles,
and defaults to off.
Receipts can disappear offline, arrive late or be out of order. A recovered board says
nothing about an accepted move.
A delayed animation callback measures scheduling, not memory consumption or actual paint.
Continuous streams and per-action spans can wait until a specific question requires them.
