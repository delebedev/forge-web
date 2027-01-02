# Product HTTP contracts

`server/contract/wire-schemas.ts` is the single product HTTP contract. It holds
hand-authored Zod schemas for request and response bodies and exports their
TypeScript types with `z.infer`. The frontend imports it as
`@contract/wire-schemas`. Server routes parse request bodies with the `Input`
schemas and type their responses with the contract types, so a schema change
fails to compile against a route that disagrees. The parity suite checks the
running server over HTTP.

Private tables and pods keep their HTTP bodies alongside their socket messages
in `server/contract/table-wire.ts` and `server/contract/pod-wire.ts` respectively.
Both `POST /api/game-health` and `POST /api/table-trace` use
`server/contract/game-health.ts` and reject unknown fields. Only the latter accepts
`table.trace` and it accepts no other event. Each endpoint has its own rate limit.

`responseSchemas` maps each `METHOD /path` and status to its JSON body schema.
Empty and text responses have no entry. DTO schemas can also be used directly.

Frontend consumers decode with these schemas before applying view
transformations. `readJson(response, schema)` reads an unknown body and rejects
incompatible fields. Existing authentication, credentials, status checks and
feature error messages stay with their owners.

## Presence and numbers

The server emits defaults and explicit nulls. Response schemas therefore
require every emitted field, including nullable fields. Request schemas have an
`Input` suffix and mark fields the server defaults as optional, so input
optionality cannot weaken response validation.

Integer fields use the 32-bit range. JavaScript clients must use safe integers;
a value outside ±9,007,199,254,740,991 is rejected rather than rounded.

## Parity suite

`bun run server:parity` starts a product server by shell command and checks every
live route over HTTP only: status codes, headers, the session cookie, text and
JSON error bodies, and JSON bodies decoded through `responseSchemas`. Each test
file starts its own server on a fresh temporary state directory.

The default target is the server source, `bun server/main.ts`.
`FORGE_WEB_SERVER_DIST` runs a tested distribution through
`tools/ci/run-ci-server.sh`, as the CI server job does.
`FORGE_WEB_PARITY_SERVER_CMD` selects any other command. `startServer` in
`e2e/server-parity/server.ts` can stop and restart a server on the same state
directory.

The suite leaves out the whole-artifact replay upload, which has no browser caller.

Static browser-engine assets and downloaded replay bundles
have separate owners. Deck browser views and placeholder cards remain frontend
presentation values with their existing normalization and defaults.

## Browser replay delivery

`POST /api/browser-replays/:matchId/chunks` takes `X-Replay-After-Seq` and
acknowledges the exact committed sequence in a `200` text response. A gap is
`400`. A chunk that continues a match the server does not hold, usually because
it was archived, is `409`: the browser stops sending that match and reports no
error. `503` with `Retry-After` means that storage is busy or full, and the
browser sends the chunk again.

## Player letters

An operator can send a short plain-text letter to an account or to a browser, named by the random id it sends in
`X-Device-Id`. Every response is `no-store`. [ADR 023](adr/023-letters-to-an-account-or-a-browser.md) has the reasons.

- `PUT /api/operator/letters/{id}` takes `{ recipient, title, body, flavor, expiresAt? }`, where `recipient` is
  `{ playerId }` or `{ deviceId }`. It answers 201 for a new letter, 200 when the id was already sent and not read, whose
  text and expiry it replaces, 409 when it was read or belongs to another recipient, 404 for an unknown or guest player
  and 400 for a body it cannot read or an expiry in the past. The operator picks the id, so sending twice makes one
  letter. The server keeps no list of browsers, so any well-formed browser id is accepted.
- `GET` on the same path answers `{ id, recipient, createdAt, expiresAt, readAt, state }`, with `state` one of `waiting`,
  `read` and `expired`. `DELETE` withdraws the letter: 204, or 409 once read.
- `GET /api/letters` lists the unread, unexpired letters of whoever asks, oldest first: the account of the session and
  the browser of `X-Device-Id` together. Either may be missing. With neither the list is empty.
- `POST /api/letters/{id}/read` answers 204, also when the letter was read before or has expired since it was fetched, 404
  when it is not for this account or browser and 403 from another origin.

The last two answer 400 for a malformed browser id and 429 over 240 requests an hour from one address.

Operator routes take the bearer token of the replay export and answer 404 without it.

## Feature gates

The share of browsers, 0 to 100, that has each [gated feature](feature-gates.md). Every answer below is the whole list, such as
`{ "match_copies_3": 10 }`.

- `GET /api/gates` is public, reads no cookie and does no work beyond memory. It is `no-cache` with an `ETag`, so an unchanged list is
  a 304.
- `GET /api/operator/gates` is the same list for an operator.
- `PUT /api/operator/gates/{name}` takes `{ share }`, a whole number, and changes that gate alone. 400 for another value, or a name that is not
  small letters, digits and underscores, up to 40 and starting with a letter. A name this server's code does not have is taken.
- `DELETE` on the same path takes the gate out. It answers 200 also when there was none.

A server older than gates answers 404, which a page takes for an empty list.

## Loading messages

- `GET /api/loading-messages` is public and serves the same JSON array to every browser. It omits expired entries and uses
  `Cache-Control: public, max-age=60`, shortened to the next expiration. The browser fetches it in the background without
  credentials or a referrer. Load context and message selection stay on the page.
- `PUT /api/operator/loading-messages` takes the complete array and the same bearer token as replay export. It returns 204 after replacing
  the file in the server's state directory. An invalid array returns 400 and leaves the current file in place. A missing or invalid token
  returns 404. See the [publish command](deployment.md#publish-loading-messages).

Before the first publication, GET serves the bundled [starter messages](../server/default-loading-messages.json). Publishing `[]` keeps the feed empty across restarts. A browser with an unavailable feed skips the message and carries on opening the game.

## Authored puzzles

- `GET /api/puzzles` is anonymous. It returns `{ date, asOf, dailyId, puzzles }`.
  `date` is the current UTC date and `puzzles` contains the published
  catalog in practice order. `dailyId` names today's assignment, or a stable
  server-selected published puzzle for an unassigned day. `asOf` is the
  server time used for the selection and the browser's midnight refresh.
- `GET /api/puzzles/{id}` returns the original `.pzl` as `text/plain` for a
  published puzzle. Drafts, future puzzles and unknown IDs all answer an empty 404.
  Those misses and the daily catalog are `no-store`; successful fixture reads
  are cacheable for up to 60 seconds, never past the next UTC midnight.
- `GET /api/puzzles/{id}/preview` returns an escaped `text/html` head fragment
  for a published puzzle. It uses the same availability check as the fixture;
  all other IDs get an empty 404. All replies use `no-store`. The edge includes
  the fragment in the static challenge page or keeps the generic head.
- `PUT /api/operator/puzzles/{id}` takes `{ text, revision? }` and returns the
  resulting `{ revision }`. It validates the ID and fixture metadata, and
  creates or replaces a private draft. Identical authored writes are no-ops,
  even after publication. A changed published fixture or stale revision is 409;
  IDs of the pre-existing positions are reserved (400).
- `GET /api/operator/puzzles/queue` returns `{ date, revision, assignments }`.
  Assignments are `{ id, date }` in date order, including already published
  entries. Unscheduled drafts and pre-existing positions have no assignment.
- `PUT /api/operator/puzzles/queue` takes `{ revision, assignments }` and
  atomically replaces **only** future assignments. Omit a future entry to
  unschedule it; leave all dates through today out of the request. Such dates
  and their puzzle IDs are immutable (409); stale revisions also answer 409.
  Malformed requests, duplicate days or IDs and unknown or reserved IDs
  answer 400. An invalid edit leaves the prior state intact. Success returns
  the same representation as GET.

All operator answers are `no-store`. Operator routes use the replay export
bearer token and answer 404 without it. The revision changes whenever fixture
text or the schedule changes. Valid fixtures become public by UTC date on
read, not by a job or a release. See the [publishing command](challenges.md#queue-an-authored-daily).

## Friends' relay access

Home and Play check `GET /api/friends/availability` without credentials. It
returns `{ enabled: boolean }` without creating a session. Browsers opening a
table or a shared draft on the origin set by `LEYLINE_WEB_FRIENDS_PREVIEW_ORIGIN`
first request `GET /api/friends/status`. It issues or reuses a session cookie scoped
to `/api/friends` (HttpOnly, SameSite=Lax, Secure on HTTPS). No account is needed.
An empty setting keeps discovery false and leaves the session, creation and socket
routes unregistered. Tables and pods share the creation and connection limits.
If discovery or status fails at the network layer, times out or returns a server error,
a browser can still reopen its own saved table or the last game with a confirmed guest seat.
A browser with a complete offline download can also open a new host-owned table or scan an
in-person invitation. Shared draft pods and new link invitations still require the service.
A disabled response, client error or invalid response body does not grant this fallback.

## Private tables for up to four people

The [table contract](../server/contract/table-wire.ts) describes commands, seats, deals and game
packets. Both kinds of table apply the [same lobby rules](../server/contract/table-lobby.ts).
The invitation selects a single owner for the lifetime of the table.

### Host-owned table

A browser creates a table locally and keeps the host secret. Its 40-character hexadecimal invite
code is the first 20 bytes of SHA-256 over the secret's hex text. The invite stays in the URL fragment.
For an ordinary link, after the friends status request, each page opens `/api/friends/socket/forward/` on the same origin.
The [forwarding contract](../server/contract/forward-wire.ts) defines the registration and framing.

- The host sends `host` with the code and secret. Guests send `join` with the code alone. The service
  checks the host proof and acknowledges registration with `ready`. It keeps up to 64 hosts, one per
  browser session, and eight guest links per host to allow returning pages to overlap.
- A binary message starts with a four-byte, big-endian destination. The service replaces that number
  with the sender's connection number. Guests can only address the host (zero). The host learns the
  numbers in `joined` and `left` events. A number lasts for one connection and carries no seat rights.
- A leading zero in the remaining bytes identifies a JSON lobby message, 255 a Nearby control,
  and a seat number a table packet. The host binds the connection to a seat before routing private game packets.
- The service can read messages in transit. It keeps no decks, seat assignments or saves. A restart
  disconnects the links. The host registers again and guests reconnect with fresh connection numbers.

### First in-person invitation

A host with an open seat can introduce a guest without contacting the forwarding service.
The guest opens `/play/table#nearby` from Play with a friend. The host shows `FNO1` frames
containing a compressed JSON offer with the public table address and session description
(`table`, `sdp`). The guest shows `FNA1` frames with the compressed answer description.
Both use the same random invitation ID and the reconnect frame limits below. Only the host
accepts the answer, while that offer is active. Scan each other's screens in person.
These descriptions include local connection details and fingerprints. Unlike a saved seat,
a new guest has no shared credential to encrypt the codes.

After both scans, the guest sends a fresh ticket on the opened data channel. Never send
an existing seat ticket in response to a new offer. The host runs the normal lobby admission
checks. The guest keeps the usual table address in the URL fragment, never the descriptions.
A failed scan creates no seat. Rematches use the same connection.

### Nearby connection handoff

The host advertises `nearby: true` on the guest's lobby view only after opting in. A guest opts in
by sending a complete WebRTC offer. The host answers only a seated lobby connection. The server
forwards the descriptions as ordinary binary packets. Never log the descriptions or their candidates.

The first byte 255 introduces a UTF-8 JSON control. The socket carries `offer` and `answer` with
their SDP, `cancel` on failure, and a final `switch` in each direction once the channel opens.
After sending that marker, queue new outgoing data. After both sending and receiving the marker,
send `ack` over the direct channel. Only after both markers and the remote acknowledgement may
the queue drain on that channel. The two transports can deliver these controls in different orders.
The queue holds at most 2 MiB. The attempt times out after 15 seconds. On failure after a marker,
discard the queue and rejoin through the socket. An established channel can carry `end` with a table
close reason.

The data channel label is `forge-table`. Each packet up to 1 MiB uses ordered frames capped at the
smaller of 16 KiB and the negotiated limit. The header holds the total byte length and fragment offset
as two big-endian unsigned 32-bit integers. One-byte frames 1 and 2 are ping and pong. A partial
packet belongs to one channel only. A new channel never finishes another channel's packet.

#### Returning by camera

In a running host-owned game the two browsers can exchange descriptions without a socket.
The host offers and the guest answers. Each uses gzip on at most 60,000 UTF-8 bytes of SDP
and Web Crypto AES-GCM with the 32 ASCII bytes of the guest ticket and a fresh 12-byte IV.
Additional data is UTF-8 JSON of
`["forge-nearby-1", origin, tableCode, seatNumber, gameNumber, replyTo]`.
The offer uses null for `replyTo`. The answer uses the base64 IV of the offer.

Each QR carries `FN1.iv.count.index.chunk` with the base64 IV, decimal part count and
zero-based index, and up to 420 characters of the base64 ciphertext including its tag.
Collect up to 32 parts for a single IV and count, authenticate before decompressing and
limit decoded bytes as above. Never log codes. A live attempt lasts at most 90 seconds.

There is no socket queue to drain for a disconnected seat. Once the channel opens the host
rechecks ownership, assigns a fresh route and sends the normal table view and game projection.
Ordinary reconnection can still succeed while scanning. Closing a scan leaves that route alone.

### Relay-owned table

The [table relay](../server/multiplayer/tables/relay.ts) handles existing 32-character invitations
and reserved draft duels.

`POST /api/friends/tables` takes `{ format, name }` and answers 201 with `{ code }`. It answers 400
for a body it cannot read, 401 without the cookie, 403 from another origin, 429 over the creation
limits and 503 at 64 open tables or while the server stops. A browser hosts one table at a time: 409 carries the code of the
one it has.

`/api/friends/socket/table/<code>?v=1&page=<id>&as=<n>&game=<n>` accepts every connection that has the
cookie and is within the limits, then closes it with a `TABLE_CLOSE` code if it cannot stay, because
a page cannot read the status of a refused upgrade. Only a server that stops or waits for another one refuses it. Anything else that ends it is a lost connection.

- A person is the browser's cookie plus `as`. The browser that creates the table hosts it as `as=1`.
  A new person gets the lowest open seat and the name `Player <seat>` until the page sends `name`. A name
  somebody else has gets a number behind it.
- Each text message to a page is the whole table, except `deal`. That one follows the start, goes to the
  host's page only and is the only message with deck lists.
- Each command is answered with the table. One that does not fit the stage or the seat changes nothing.
  Commands sent on a connection that broke may be lost, so after a reconnect the host's page compares
  the table with its game and sends `started`, `finished` or `failed` again if the relay missed it.
- `failed` ends a game that cannot start, or one whose engine broke while people played. Everybody
  returns to the lobby, and the table stays open.
- `ready` needs a deck. Every return to the lobby, a failed start included, takes back the guests'
  `ready`.
- Somebody removed in the lobby can open the link again while a seat is open. Somebody who left or was
  removed during a game is refused with `started` until it ends.
- A computer is named after its deck, up to the first `-`. Computers and people share one set of names, so
  no two players at a table are called the same.
- The `draft` format opens a two-person Limited table. A `computer` command cannot fill either seat.
- A table has no idle limit. It closes when its host has been away for 60 seconds during a game, or for 10 minutes
  before and between games, when a host may leave the page to send the invite. A host who has never
  connected has 60 seconds from the table's creation. In a game reserved by a draft pod it is always 60 seconds.
- A planned restart closes the connections with 1012, which pages treat as a lost connection. The table
  waits for them on the new server, at least 120 seconds for its host. If the server cannot save its tables, it
  closes them with `restart`. `hostGraceMs` in the table state is the wait that applies. While it stops, it answers 503 to a new table and to every connection,
  because `gone` would end a table that is only paused.
- A new server may start while the old one still runs on the same state directory. Until the old one has
  stopped, for at most 60 seconds, the new one answers 503 to a connection for a code it does not know,
  for the same reason. [Running the server](deployment.md#replace-it) has the whole sequence.

When a table closes the server logs one line: a random id, the reason, the format, the stage, counts of
games, guests, reconnects, messages and bytes, the duration, a hash of the host's cookie and the host's
account id if signed in. A creation refused with 429 or 503 logs its status and reason. No line carries a code, name,
list, cookie or address.

## Shared draft pods

`POST /api/friends/pods` takes `{ name }` and returns `{ code }`. It has the same
responses and access checks as creating a table, with its own limit of 64 pods.
The same browser can host a pod and play at a table. The invite keeps the code
in its fragment.

`/api/friends/socket/pod/<code>?v=1&page=<id>` binds one seat per browser cookie.
The page uses the same ID for its pod and table connections. Either live
connection keeps the game host's page during a deal or game. The
[wire contract](../server/contract/pod-wire.ts) describes the text commands
and the whole state each person receives. Seats are zero-based. Unoccupied
positions become bots when the first host commit freezes the lineup.

Each connection can submit one choice for its current offer. The host sees the
pending choices and the last accepted checkpoint. A commit replaces that
checkpoint at the expected revision and consumes a prefix of pending choices.
Later arrivals remain pending. The seed, sets and seats are fixed. The engine and
catalog may change only if the last checkpoint has a `viewsDigest`, which the
[host compares first](adr/016-shared-draft.md#decision). Each player receives only their own offer, pool
and build alongside the public roster. The host receives the recovery data too.

After the draft, mutual challenges reserve a private Limited table and send its
code to the pair. Their seats and decks are ready before either browser joins.
A return names the table so a late message cannot end a later game.

A planned restart pauses a pod under the same rules as a table: 1012, 503 while a
server stops or waits for another one, and at least
120 seconds for the host. While it runs, a pod waits 10 minutes for its host before the draft and after it
while no pair plays, and 60 seconds during the draft or a game. A game in
progress closes with `restart`, and both players are back in their pod.
