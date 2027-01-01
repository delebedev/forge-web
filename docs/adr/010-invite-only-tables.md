# 010. A host browser runs every seat at an invite-only table

Status: accepted. Updated 31 December 2026. A new private table belongs to the host browser.
The original relay still serves older invitations and reserved draft duels.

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
player browses Play and Decks. The lobby owner decides readiness. A deal brings
a ready guest back to the board, even after a reconnect.

Keeping only the socket in a route component would start the host's disconnect
timer on each trip to Decks. Measure usage and performance as in solo play.
Keep invite and seat details out of analytics. Restrict error reports to script
locations, build metadata and fixed API diagnostics throughout the connected document, even on Decks,
since a lobby error may include a name or an invite. Automatic release updates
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

A table has up to four seats, one invite link and one host. For new tables the host browser
decides who sits where, keeps names, deck choices and readiness, and sends each player their
view after each change. The server forwards packets over one WebSocket per page. It assigns each new link a number
and stamps the sender on each message. The host binds each link to a seat. A guest can send only
to the host. Neither the public invite nor the number of a seat proves its ownership. See the
[wire contracts](../http-contract.md#private-tables-for-up-to-four-people).

At a Commander table, the host can deal with two to four occupied seats once every player is ready.
Empty seats remain open for the next game. The start carries the lobby view the host acted on. When
the host has a newer view, it shows the updated seats so the host can confirm the group. A page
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

### Forge Nearby

A prepared browser can start a table without reaching the server. Meet on the same local network.
The host chooses **Invite nearby** with an open seat. The guest chooses **Join nearby** in Play
with a friend and scans the host's code. The host scans the reply to admit that device. Both
scans exchange connection details only. The host checks the lobby still has space when the
connection opens, then admits the guest through the usual seat and deck checks. Use the
saved seat return flow for an existing game. New invitations cannot reclaim occupied seats.
If a guest disconnects in the lobby while offline, remove their seat and invite them again.
They can scan again on reload. Keep the old ticket until the host admits them with a new one.

Ordinary link invitations start on the server. In a host-owned lobby, **Allow Forge Nearby**
lets seated guests try a direct connection to the host. A guest chooses **Connect directly**.
Both see the network address disclosure before any attempt. Neither opening an invitation nor
loading a saved table starts WebRTC. The host allows attempts for the rest of this page's table,
including rematches. Reloading starts on the server again.

Each guest has one route. Keep the forwarding service for introductions and for players who cannot
reach each other on the local network. Use the browser's reliable, ordered data channel, without
external ICE servers. A direct guest closes its socket. The host keeps listening for new arrivals.
A server restart can reuse a connection number, so the host assigns each incoming connection a
fresh local number. Established direct channels keep their own numbers.

A switch needs both sides to drain their socket before the new channel carries game data.
[Connection handoff](../http-contract.md#nearby-connection-handoff) describes the order.
A failed attempt before the switch leaves the table on its existing route. A lost direct link
uses the guest's existing ticket to rejoin through the server and receive the current decision.
Do not resend pending moves. This design allows mixed tables and avoids sending two copies of a move.

During a game, two open boards can also recover a missing seat without reaching the service.
The host opens **Forge Nearby** in Board options or the connection notice and chooses the
missing player. The guest opens it in the notice and scans the host's code. The host scans
the reply. Each player opts in for this attempt, independently of the lobby setting.
The existing seat ticket authenticates the exchange. The host checks the seat is still away
before connecting it to the current game. A working connection needs no replacement.
Keep automatic retries running during the scan and stop the camera on dismissal or backgrounding.
A guest can scan only during the usual reconnect window. After 220 unsuccessful retries
(about 11 minutes if connections fail immediately) the guest leaves the board's recovery flow.
The host's local table stays available even when the forwarding listener exhausts its retries.
A guest can reopen the table to start a fresh recovery window.

The host takes the browser lock and opens the save before the forwarding listener answers.
A guest has one return shortcut for the last running game in this browser. It names the table,
browser alias, host, format, seat and game number. The shortcut needs a confirmed ticket and
never stands in for a table view. Returning through it still requires the host to send the
current state. When the friends service is unreachable, an unprepared browser can
only return to saved tables. A prepared browser can also create or join a nearby table.
An explicit denial from the service still disables the page. The browser needs the app and
engine files to open the page.

The host remains responsible for seats, the save and the game. A healthy direct pair can keep
playing through an outage. After a page closes, a player can return by scan if the browser
can load the app and engine. An ordinary link still needs the service to introduce a new guest.
A shared Wi-Fi name alone does not establish reachability. The network may isolate clients.

### Returning to the same game

The host keeps one table per browser profile. The private record in local storage holds the host
proof, seat assignments, decks and game number. The host holds a Web Lock while the table is open.
A guest keeps a random seat ticket in its own browser, scoped to the table and browser alias.
Reconnecting replaces the old link. Responses to earlier requests cannot cross to the replacement.
Losing a connection alone neither removes a seat nor starts a new deal.

The host commits each engine input to IndexedDB before sending it, including guest messages and
detachments. It records the deal, seed, AI timing, random positions and output checks for each
player. An [engine copy](024-copy-the-engine-beside-a-save.md) can shorten this work when available.
A refused or unusable copy leaves the journal intact. The host checks the game identity and the
engine build, rebuilds privately, and only then reconnects guests to their own boards. Their
opening handshake supplies an up-to-date view and the current decision.

A reload or **Resume table** from Play with Friends reopens the saved table. A failed rebuild
leaves it available for retry. Stopping the game discards the match and keeps the lobby. Explicitly
closing the table retires the save and ends the invitation. Storage eviction, clearing site data
or losing access to the original engine can prevent recovery. Other players must wait for this host.

## Alternatives

- An account requirement would allow cross-device recovery and per-account limits. A one-off game
  should take only a link. We accept same-browser recovery and bound creation by browser, IP address
  and total capacity.
- A server engine could preserve the match through host loss and remove trust in the host. It adds
  game compute, persistence, draining and capacity management to a service that currently needs
  none of them.
- Keeping lobby authority in the relay would simplify a return to an empty lobby, but a server
  timeout could end an otherwise intact table. Local saves cover the original concern about
  reloading the host. A single set of rules governs both lobby implementations.
- Lockstep workers would duplicate the download, deck information and computation, and need a desync
  and version negotiation protocol.
- Streaming the host's screen would expose the wrong hand and decision surface.
- A clock for absent players would end games of people who only lost their connection. The host
  decides instead.

## Consequences

Play with trusted friends. The host browser holds the full simulation, including all hands and
lists. A guest receives its own projection, public metadata and the names of decks. Checking a
pasted list sends it to the host. The forwarding service can read traffic. It keeps the active connections in memory and
stores no lobby or deck lists. Saved games on a shared browser profile are visible to the next user
of that profile. No ranked results are recorded. A new host registration and new guest links are
required after a server restart. Long outages may require the players to reopen their invitations.

### Older invitations and draft duels

These tables still use the relay-owned lobby. A host disconnect has a 60-second grace during a
game and ten minutes between ordinary games. A host reload loses a running game. Reserved draft
duels always have the shorter grace. The original route remains available so a release can let
active groups finish without moving their seats to a second owner.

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
