# 010. A host browser runs both seats at an invite-only table

Status: accepted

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

Neither player needs an account. Players can choose a starter, paste a list or
borrow a deck. An existing login also gives access to saved decks. The server
creates an expiring room and identifies each browser by a separate, random
session cookie scoped to the relay. It sends text events for seat occupancy and
expiry, and relays binary packets between the two browsers. Kind 0 carries
validated JSON for deck selection, catalog lookups and next-game choices. Kind 1
carries a big-endian 32-bit round number and the original GRE envelope. Only the
host resolves guest deck checks and catalog lookups. Its worker keeps a bounded
input journal in memory. Private matches do not enter solo recovery, published
replays or coaching.

The first other browser to open the link claims the invitation. Reopening it in
the same browser within ten minutes requests a fresh seat-two connection. The
old seat detaches before the new handshake. The guest rebuilds its board from a
full projection and outstanding decision, without replaying inputs. A finished
game's result and the host's next-game vote survive a guest reload. Changing
decks stays at the table. A rematch or swap requires matching votes and starts a
new match and seed.

## Alternatives

- An account requirement would allow cross-device recovery and per-account
  limits. A one-off game should take only a link. We accept same-browser
  recovery and bound creation by browser, IP address and total capacity.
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
The relay can read traffic and does not persist it. Its log line for each table
names each browser by a hash of its relay cookie, a signed-in player by account
id, and where the table ended: the host's close reason, or else the last
`loading`, `start`, `finished`, `vote` or `reset` control kind and kind 1 round
the relay passed on. No ranked results are recorded.
Host departure or a server restart ends the table. A disconnected guest may
return for ten minutes. After that the host can claim an informal win.

Set LEYLINE_WEB_FRIENDS_PREVIEW_ORIGIN to one exact frontend origin without
a trailing slash. The homepage and Play navigation offer Invite a friend there.
The availability check creates no session. Only opening the private game page
sets a browser cookie. An empty setting hides the entry and disables the relay.
Games have no public directory, spectator mode or matchmaking.
