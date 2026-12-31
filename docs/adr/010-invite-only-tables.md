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

## Browsing from the lobby

The document opened by an ordinary invite owns the room until the player leaves,
the table ends or the document closes. The invite and seat stay in memory as the
player browses Play and Decks. The relay still decides readiness. A deal brings
a ready guest back to the board, even after a reconnect.

Keeping only the socket in a route component would start the host's disconnect
timer on each trip to Decks. Custom events and error reporting are decided once
per document, so the private document keeps them off, including on public paths.
This costs some usage data. Automatic release updates
wait until the player leaves. Separate activities such as daily puzzles open
in another tab so they can use their own board.

This does not restore an invite from a reloaded Decks page. [Private Limited
preparation](014-private-limited.md) shares the ordinary table's navigation.
Shared draft pods keep their own navigation.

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

At a Commander table, the host can deal with two to four occupied seats once every player is ready.
Empty seats remain open for the next game. The start carries the lobby view the host acted on. When
the relay has a newer view, it shows the updated seats so the host can confirm the group. A page
connected to an older relay continues to close empty seats before starting.

Nobody needs an account. People choose a starter or paste a list; a login also gives access to
saved decks. The server identifies each browser by a separate, random session cookie scoped to the
relay. Deck lists go to the relay and the host's page only. The host's engine checks pasted lists
and answers card lookups. The host's page stores the game for bug reports, without names; see
[analytics](../analytics.md). Private matches do not enter solo recovery, published replays or coaching.

A person who drops keeps the seat, in the lobby and in a game. The game waits when it needs them,
without a clock, and everybody sees for whom. Opening the link again in the same browser takes the
seat back: the host detaches the old connection, and the guest rebuilds its board from a full
projection and the outstanding decision, without replaying inputs. The host can remove someone who
is away. Leaving for good, or being removed during a game, concedes for that player and the others
play on. Afterwards everybody is back in the lobby with their seats and decks.

A host whose connection drops has 60 seconds to return before the table closes. Before and between
games it is 10 minutes, because a phone can drop the connection while its host sends the invite, and nobody
is kept from a game. The game lives in the host's page: a reload loses it, and the table goes back to the lobby.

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
pasted list sends it to the host. The relay can read traffic and persists only the file described
below. Its log names browsers by a hash of their relay cookie and a signed-in player by account id,
and never a code, a name or a list. No ranked results are recorded. The host leaving for good ends
the table.

A planned server restart only pauses a table, because the game itself is in the host's page. The
stopping server writes who sits where, with their decks, to `tables.json` in its state directory, and
the next one reads and deletes it. It is a file and not a table in the database, so that going back to
the previous release stays possible. Tables end when the server crashes or stays away for over two
minutes.

The next server may start before the old one stops, so that something always answers. The file is their
only signal, so a server writes it also without tables, once its replay chunks are on disk. The next one
adds the saved tables to those opened meanwhile. It keeps looking for a file afterwards, so a newer
server that fails can give its tables back. A host who opens a second table on the new server during
the change keeps both. [Running the server](../deployment.md#replace-it) has the order and the limits.

The file also holds the [draft pods](016-shared-draft.md). The games of a pod end with every restart.

Two-player rooms (`/api/friends/rooms`, `/play/friend#<code>`) ended at restart. They stayed briefly
for pages and links from before tables had a lobby, then were removed.

The [server's settings](../deployment.md#what-one-server-needs) name the one origin that may use the relay. The
homepage and the app menu offer Play with a friend. The availability check creates no session. Only
opening the private game page sets a browser cookie. An empty setting hides the entry and disables
the relay. There is no public directory, spectator mode, chat or matchmaking.

Any device may host or join, phones and tablets included. The game still runs in the host's page, and
a phone stops a page whose screen locks or that is left for another app. So the form that opens a table
or a draft tells a phone or tablet host that the connection may be unstable, and to keep the page open
and the screen on. It warns and never refuses.
