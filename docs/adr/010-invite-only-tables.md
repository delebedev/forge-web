# 010. A host browser runs both seats at an invite-only table

Status: accepted for private preview

## Context

Two people want to try their own decks against each other. Both need independent
opening hands, priority, combat, targeting, card choices and game outcomes in
the existing desktop board. Sending a second copy of the match to a peer would
disclose private information and require two simulations to agree on every
random decision and every engine revision.

## Decision

One host browser runs one two-human Leyline match in its game worker. The host
and guest are separate GRE clients. Each authenticates and connects as its own
seat. The runtime projects the game for each viewer and owns prompts, response
correlation and results. The host sees seat one locally. The guest uses a
RemoteMatchSource for seat two. The match identifier is independent of the seed.

The product server creates an expiring room and assigns each socket by signed-in
account. It sends text events for seat occupancy and expiry, and relays binary
packets between the two accounts. Kind 0 carries validated JSON for deck selection,
catalog lookups and next-game choices. Kind 1 carries a big-endian 32-bit round
number and the original GRE envelope. Only the host resolves guest deck checks
and catalog lookups. Its worker keeps a bounded input journal in memory. Private
matches do not enter solo recovery, published replays or coaching.

The first other account to join claims the invitation. Reopening it as that
account within ten minutes requests a fresh seat-two connection. The old seat
detaches before the new handshake. The guest rebuilds its board from a full
projection and outstanding decision, without replaying inputs. A finished game's
result and the host's next-game vote survive a guest reload. Changing decks
stays at the table. A rematch or swap requires matching votes and starts a new
match and seed.

## Alternatives

- A server engine could preserve the match through host loss and remove trust
  in the host. It adds game compute, persistence, draining and capacity management
  to a service that currently needs none of them.
- Lockstep workers would duplicate the download, deck information and computation,
  and need a desync and version negotiation protocol.
- Streaming the host's screen would expose the wrong hand and decision surface.

## Consequences

Play with trusted friends. The host browser holds the full simulation, including
both hands and lists. The guest receives its own projection, public metadata and
the name of any offered deck. Checking a pasted guest list sends it to the host.
The relay can read traffic and does not persist it. No ranked results are recorded.
Host departure or a server restart ends the table. A disconnected guest may
return for ten minutes. After that the host can claim an informal win.

An empty LEYLINE_WEB_FRIENDS_PREVIEW_ORIGIN keeps the relay off. For a private
preview set it to one exact frontend origin without a trailing slash and restrict
who can reach that frontend. All signed-in accounts on that origin are eligible.
The route is unlisted. Publishing a link, widening access, or adding a lobby is
a separate decision.
