# 026. Trace a game across the table

Status: proposed

A host can keep playing while one guest's board stalls. Separate page counts cannot tell us
which seats saw the same interruption. Compare their observations for the lifetime of one game.

Derive a diagnostic reference from the random match ID already delivered to each seat. Use the
first 16 bytes of SHA-256 over UTF-8 `forge-table:` followed by the exact match ID, in lower-case
hex. A restored game keeps its reference. A rematch has a fresh one. Each page makes a fresh
reference for its participation and numbers its own observations. The game protocol
and saves stay unchanged. Reporting to `/api/table-trace` has a separate rate limit
from game outcomes. Play never depends on either endpoint.

This deliberately lets an operator associate seats within one game and look up a reported
match by deriving its reference. Treat the reference as pseudonymous. Keep it in short-lived
health logs only. It grants no access. Keep it out of player analytics, metric labels and
credentials. The trace contains no name, device ID, invite, game input or card identity.

Use sparse [table observations](../signals.md#table-tracing). They can disappear offline,
arrive late or be out of order. A recovered board says nothing about an accepted move.
A delayed animation callback measures scheduling, not memory consumption or actual paint.
Continuous streams and per-action spans can wait until a specific question requires them.
