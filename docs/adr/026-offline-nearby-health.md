# 026. Keep a short queue of Nearby outcomes

Status: proposed

A table can play through a network outage. Dropping every report during the outage would
hide the sessions where we most need to know whether pairing and recovery worked.

Only the production page queues [Nearby health outcomes](../signals.md#nearby) when offline
or when a request cannot reach the server. Keep the newest 16 in local storage. A guest
can produce five reports getting to the first move (prepare, pair, seat, board, action),
five returning after a drop (drop, pair, seat, board, action) and two for a rematch.
Four more leave room for retries. This is an initial budget of about 4 KiB, not a measured
session length. Evict the oldest first. Discard records older than 24 hours on the next
queue operation. A device that never returns can retain the small queue until site data is cleared.

Try again on launch, on coming online or when the page becomes visible. Validate the
fixed fields on write, on read and at the server. Local expiry times stay on the device.
Send without cookies or referrer. No identifiers, codes, addresses, decks or game messages
go in the queue. Never queue ordinary analytics, replays or other health reports.

Delivery is best effort. A tab claims a batch before sending it, so a closed tab can lose
reports. A lost response can cause a duplicate. HTTP refusals are final. Accept approximate
counts and avoid background sync, stable identifiers and any work the game must wait for.
