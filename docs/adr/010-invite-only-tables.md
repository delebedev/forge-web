# 010. A host browser runs every seat at an invite-only table

Status: accepted. Extended in December 2026 from two players to tables of up to four with a lobby.

## Context

Friends want to play their own decks against each other: two at a constructed table, two to four at
a Commander table, with the computer in any seat nobody takes. Each person needs independent
opening hands, priority, combat, targeting, card choices and results in the existing desktop board.
Sending a second copy of the match to a peer would disclose private information and require the
simulations to agree on every random decision and every engine revision.

With more than two people the start has to be agreed on too. People arrive one at a time, pick
decks at their own pace and lose connections, so everybody needs to see who is there, who is ready
and what the table waits for.

## Decision

One host browser runs one Leyline match in its game worker. The host and every guest are separate
GRE clients. Each authenticates and connects as its own player. The runtime projects the game for
each viewer and owns prompts, response correlation and results. The host sees player one locally.
Each guest uses a RemoteMatchSource. The match identifier is independent of the seed.

The relay owns the lobby. A table has up to four seats, one invite link and one host. The relay
decides who sits where, keeps names, deck choices and readiness, and sends every person the whole
table after each change. The page draws that and keeps no copy of its own. The relay decides which
seat a connection holds: a guest's packet always reaches the host marked with the guest's real
seat, and a host's packet reaches only the seat it names. `server/contract/table-wire.ts` is the
contract.

Nobody needs an account. People choose a starter or paste a list; a login also gives access to
saved decks. The server identifies each browser by a separate, random session cookie scoped to the
relay. Deck lists go to the relay and the host's page only. The host's engine checks pasted lists
and answers card lookups. Its worker keeps a bounded input journal in memory. Private matches do not
enter solo recovery, published replays or coaching.

A person who drops keeps the seat, in the lobby and in a game. The game waits when it needs them,
without a clock, and everybody sees for whom. Opening the link again in the same browser takes the
seat back: the host detaches the old connection, and the guest rebuilds its board from a full
projection and the outstanding decision, without replaying inputs. The host can remove someone who
is away. Leaving for good, or being removed during a game, concedes for that player and the others
play on. Afterwards everybody is back in the lobby with their seats and decks.

A host whose connection drops has 60 seconds to return before the table closes. The game lives in
the host's page: a reload loses it, and the table goes back to the lobby.

## Alternatives

- An account requirement would allow cross-device recovery and per-account limits. A one-off game
  should take only a link. We accept same-browser recovery and bound creation by browser, IP address
  and total capacity.
- A server engine could preserve the match through host loss and remove trust in the host. It adds
  game compute, persistence, draining and capacity management to a service that currently needs
  none of them.
- A lobby in the host's page, like the two-player rooms had, needs no lobby state on the server. A
  host reload would lose it, and every guest would depend on the host's page for who sits where.
- Lockstep workers would duplicate the download, deck information and computation, and need a desync
  and version negotiation protocol.
- Streaming the host's screen would expose the wrong hand and decision surface.
- A clock for absent players would end games of people who only lost their connection. The host
  decides instead.

## Consequences

Play with trusted friends. The host browser holds the full simulation, including all hands and
lists. A guest receives its own projection, public metadata and the names of decks. Checking a
pasted list sends it to the host. The relay can read traffic and does not persist it. Its log names
browsers by a hash of their relay cookie and a signed-in player by account id, and never a code, a
name or a list. No ranked results are recorded. The host leaving for good ends the table.

A planned server restart only pauses a table, because the game itself is in the host's page. The
stopping server writes who sits where, with their decks, to `tables.json` in its state directory, and
the next one reads and deletes it. It is a file and not a table in the database, so that going back to
the previous release stays possible. Tables end when the server crashes or stays away for over two
minutes.

The next server may start before the old one stops, so that something always answers. A server writes
the file as the last thing it does with the state directory, also without tables: it says that the old
one is done. The next one looks for it for 60 seconds, adds its tables to those opened meanwhile, and
only then archives replays. It keeps looking after that, so a newer server that fails can give its
tables back. This works in both directions between releases that do it and know the same database
migrations. A release from before it reads the file only at its start, so there the newer one has to
stop first. A host who opens a second table on the new server during the change keeps both.

Two-player rooms, draft pods and the duels of a pod end with every restart.

Two-player rooms (`/api/friends/rooms`, `/play/friend#<code>`) stay for pages and links from before
tables had a lobby. They can go a release later.

Set LEYLINE_WEB_FRIENDS_PREVIEW_ORIGIN to one exact frontend origin without a trailing slash. The
homepage and the app menu offer Play with a friend. The availability check creates no session. Only
opening the private game page sets a browser cookie. An empty setting hides the entry and disables
the relay. Tables need a desktop browser. There is no public directory, spectator mode, chat or
matchmaking.
