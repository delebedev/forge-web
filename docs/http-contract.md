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
The two-player rooms (`/api/friends/rooms`)
stay in `wire-schemas.ts`.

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

Static browser-engine assets, downloaded replay bundles and bundled puzzle text
have separate owners. Deck browser views and placeholder cards remain frontend
presentation values with their existing normalization and defaults.

## Browser replay delivery

`POST /api/browser-replays/:matchId/chunks` takes `X-Replay-After-Seq` and
acknowledges the exact committed sequence in a `200` text response. A gap is
`400`; `X-Replay-Prefix-Missing: 1` is present only when there is no journal
to continue. A gap in a retained journal does not carry the header.

After a missing-prefix response, the browser can resend its retained history
from sequence zero. It sends `X-Replay-Restart: <uuid>:more` on intermediate
chunks and `X-Replay-Restart: <uuid>:final` on the last one, reusing the UUID
and exact chunk on uncertain delivery. A restart cannot replace a retained
journal. An interrupted refill cannot be completed by an ordinary suffix:
both cases answer `409`. Normal appends need no restart header.

## Player letters

An operator can send a signed-in player a short plain-text letter. Every response is `no-store`.

- `PUT /api/operator/letters/{id}` takes `{ playerId, title, body, flavor }`. It answers 201 for a new letter, 200 when
  the id was already waiting, whose text it replaces, 409 when it was read or belongs to another player, 404 for an
  unknown or guest player and 400 for a body it cannot read. The operator picks the id, so sending twice makes one letter.
- `GET` on the same path tells when it was sent and read. `DELETE` withdraws it: 204, or 409 once read.
- `GET /api/letters` lists the player's unread letters, oldest first. It answers 401 signed out.
- `POST /api/letters/{id}/read` answers 204, also when the letter was read before, 404 when it is not the player's
  and 403 from another origin.

Operator routes take the bearer token of the replay export and answer 404 without it.

## Private tables

Home and Play check `GET /api/friends/availability` without credentials. It
returns `{ enabled: boolean }` without creating a session. On the origin set by `LEYLINE_WEB_FRIENDS_PREVIEW_ORIGIN`, both browsers first
request `GET /api/friends/status`. It issues or reuses a session cookie scoped
to `/api/friends` (HttpOnly, SameSite=Lax, Secure on HTTPS). Neither seat needs
an account. The host creates a two-player room with an empty `POST /api/friends/rooms`.
A missing browser cookie returns 401. A 201 response contains a random code and
`expiresAt` as Unix milliseconds. The server returns 409 if the host already
has a table, 429 for creation limits and 503 at capacity. An empty setting
keeps discovery false and leaves the session, room and socket routes unregistered.

`/api/friends/socket/<code>` upgrades the same-origin request using the table
cookie. Text events have the `FriendRelayEventSchema` shape: who is in the two
seats, and when the room expires. The server forwards only binary peer packets.
Kind 0 carries validated JSON for deck selection, catalog lookups and next-game
choices. Kind 1 carries a big-endian 32-bit round number and the original GRE
envelope. Only the host answers deck checks and catalog lookups.

The first other browser to open the link claims seat two. Opening it again in the
same browser within ten minutes asks for a fresh connection to that seat: the old
one detaches before the new handshake, and the guest rebuilds its board from a full
projection and the outstanding decision. After ten minutes the host can claim an
informal win. A finished game's result and the host's next-game vote survive a
guest reload. A rematch or a deck swap needs matching votes and starts a new match
and seed. Host departure or a server restart ends the room.

## Private tables for up to four people

These run beside the two-player rooms, on the same origin setting, cookie, creation and connection
limits. [`table-wire.ts`](../server/contract/table-wire.ts) has every shape and says what each command
needs. `server/table-lobby.ts` holds the rules of a table, `server/tables.ts` its connections.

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
- A table has no idle limit. It closes when its host has been away for 60 seconds, counted from its
  creation until the host first connects.
- A planned restart closes the connections with 1012, which pages treat as a lost connection. The table
  waits for them on the new server, 120 seconds for its host. If the server cannot save its tables, it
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
server stops or waits for another one, and 120 seconds for the host. A game in
progress closes with `restart`, and both players are back in their pod.
