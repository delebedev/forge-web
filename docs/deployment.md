# Running the server

What players keep when a new version goes live, what the product server expects from whatever runs it, and what its
[pages, engine files and proxy](#pages-engine-files-and-proxy) need. The host, service manager and proxy are your choice.

## What a release guarantees

This is what players of https://forgeweb.app can count on when a new version goes live, and what any host gets that follows this
page. Each line names the test that proves it. "Not tested" means that this repository has no test for it. No test kills a server, so the crash
column is what the code says.

| What a player has                                    | A release, or another planned restart                                                               | A crash or kill                             | Proof                                                                                                                 |
| ---------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| The site                                             | Always answers: the new version runs before the old one goes                                        | Pages answer, `/api` fails until it is back | Not tested                                                                                                            |
| Account, sign-in, saved decks, draft and sealed runs | Kept                                                                                                | Kept                                        | Not tested                                                                                                            |
| Recorded games the server confirmed                  | Kept                                                                                                | Kept                                        | [store.test.ts](../server/replays/store.test.ts)                                                                      |
| A solo game in an open page                          | Goes on. It runs in the page                                                                        | Goes on                                     | Not tested                                                                                                            |
| A solo game closed and opened again                  | [Tries the original engine](#a-saved-solo-game-and-a-new-engine) while the save is valid             | Goes on                                     | [resume.spec.ts](../e2e/engine/resume.spec.ts), with another engine live in between                                   |
| A solo draft with picks to make                      | Goes on, **but starts over once its page is reloaded onto a release that changed the card catalog** | Goes on                                     | [draft-store.test.ts](../client/src/features/limited/draft-store.test.ts)                                             |
| A friends' table and its game                        | Paused, then goes on, if a server is back within two minutes                                        | Ended                                       | [friends.spec.ts](../e2e/engine/friends.spec.ts), [Table restart tests](../server/multiplayer/tables/restart.test.ts) |
| A shared draft: people, picks and decks              | Paused, then goes on, if a server is back within two minutes                                        | Ended                                       | [Draft pod tests](../server/multiplayer/pods/relay.test.ts)                                                           |
| A game of a shared draft                             | **Ended**, if the server changed. Both players are back in the draft with their decks               | Ended                                       | [Draft pod tests](../server/multiplayer/pods/relay.test.ts)                                                           |
| Rate limit counters                                  | Start from zero, if the server changed                                                              | Start from zero                             | Not tested                                                                                                            |

A release that leaves the server program and its settings as they were does not touch the server: it pauses and ends nothing. A machine restart is planned
if the service manager sends SIGTERM and waits, otherwise it is a crash. Why tables end where they do is in
[ADR 010](adr/010-invite-only-tables.md#consequences).

### Open pages

An open page keeps working on the version it came from. Its files stay on the site for four days after that version was last live
(not tested here; [how a host does it](#putting-a-new-build-live)). A page open for longer has to be reloaded.

A page on an older version reloads itself, once for each version it was on, and only at these moments:

- when the player moves to another page of the site;
- before a game starts or a saved one resumes, and then goes on with that game;
- when a file it needs is gone.

It never reloads itself at a friends' table, or while it holds an unsaved deck change or an unsent report. A move to another page also never
reloads it while a game runs, or during a draft or a sealed opening. Starting another game does reload it: a solo draft left open then falls under
the draft line above. A page nobody touches does not reload. If something fails on an old page, it asks the player to reload.
Proof: [page-update.test.ts](../client/src/app/page-update.test.ts), [live-release.test.ts](../client/src/shared/release/live-release.test.ts) and
[page-update.spec.ts](../e2e/match/page-update.spec.ts). Not tested: friends at one table whose pages are of different versions.

### Host-owned tables and a new engine

A returning host requests the engine that began the game, using the same retained files as a solo
save. A different engine cannot resume the multi-seat journal. If the original is unavailable,
the host can retry or stop the game and keep the lobby. A rematch loads the current engine.

### A saved solo game and a new engine

A release that changes no engine file keeps the engine's id
([browser-release-objects.test.ts](../browser-engine/tools/browser-release-objects.test.ts)), and a saved game resumes as after any reload.

After an engine update, [the page requests the original engine](../client/src/engine/runtime/game-releases.ts)
on reload, on resume from the setup page, on retry after a crash and in Recover game. The player may have to
download it again. The game keeps that engine's bugs too. The next game starts on today's engine.

A [solo save](../client/src/engine/runtime/saved-match.ts) expires four days after its last update.
The host [keeps each engine file](#putting-a-new-build-live) for four days after the last build that used it
stopped being live. Playing on an older engine can therefore leave a valid save whose engine files are gone.

Card and ability IDs belong to one catalog build. Adding a card or ability can renumber unchanged definitions.
Saved answers and board checkpoints include those IDs, so [replay verification](../client/src/engine/worker/browser-match-recovery.ts)
can reject a game even when its rules are unchanged. Keep the original engine available and preserve the checks.
The same number can identify a different ability in the new catalog.

[Engine copies](adr/024-copy-the-engine-beside-a-save.md), when they are on, go with their engine: the game's own engine loads them, another never does.

If those files are gone, or that engine speaks another worker protocol than the page, the game **may not open again**:

- Eligible solo Constructed and Commander saves get [one try on a new engine](../client/src/engine/runtime/cross-build-resume.ts).
  Each replayed move restarts the one-minute timeout. The new engine replays the saved answers and must reach the same board, choice
  and random numbers. A game in which the computer had to cut a search short is not tried.
- Draft, sealed and puzzle games are refused. The run or the puzzle stays, and the game can be started again.
- A refused game is not deleted: the player reads "This version can’t open your saved game".

If the page cannot find out, for example without a connection, the game stays saved and is not tried on another engine.

Proof: [resume.spec.ts](../e2e/engine/resume.spec.ts) resumes a game after another engine went live;
[cross-build-resume.test.ts](../client/src/engine/runtime/cross-build-resume.test.ts) and
[browser-match-recovery.test.ts](../client/src/engine/worker/browser-match-recovery.test.ts) have the new engine's checks, with a stand-in engine.
A long game that was refused, and should perhaps not have been, is in [#877](https://github.com/delebedev/forge-web/issues/877).

### Undo

If the robot's game on the live site fails twice, the previous version comes back by itself. For players that is one more release, with
the limits above. [Releases](ci.md#releases) has the steps. Proof: [publish.test.ts](../tools/release/publish.test.ts) for the decision; the switch back is not tested here.

It does not happen after a release that changed the database's schema: the previous server refuses such a database.

**What the robot does not see.** It pastes one Commander list and plays one guest game with it in desktop Chromium. A list in another style,
wrong or missing pictures, or a fault only in Safari or Firefox, on phones, at friends' tables, in drafts or for signed-in players does not undo a release.
Somebody has to notice it.

### Known holes

- **Tables and drafts are lost if the new server dies in its first moments.** It deletes `tables.json` as it reads it, and until it stops it has the only copy.
  Stopped with SIGTERM it gives them back. Not tested.
- **They are also lost if the old server cannot write the file**, for example on a full disk ([Table restart tests](../server/multiplayer/tables/restart.test.ts)).
- **A release that raises `TABLE_VERSION` or `POD_VERSION`** ends the tables or drafts of pages opened before it. Both have always been 1.
- **A shared draft ends for everybody** if its host reloads onto an engine that deals other packs for the same picks
  ([pod-host.test.ts](../client/src/features/pod/pod-host.test.ts)).

### When releases go out

By themselves, after a change is merged and tested. A new engine goes out at the earliest 6 hours after the last one. A release that changes only the
server waits while it would end a game of a shared draft; one with a new engine does not, and can end such a game. New pages go out at once. What had
to wait leaves with the next merge that may go out, or on a timer, which may come hours late. [The exact
rule](ci.md#releases-that-start-by-themselves) also says what stops them. A release started by hand goes out at any hour.

## What one server needs

- **A state directory** (`LEYLINE_PATHS_STATE`) on a local disk that supports hard links. It outlives every
  release. Back it up: it holds `player.db` (accounts, decks, course records) and `replays/`,
  the recorded games not yet archived. `feature-gates.json` holds the shares of [feature gates](feature-gates.md). `tables.json` is there only between a stop and the next start.
  `loading-messages.json` holds the current [loading message feed](#publish-loading-messages).
  `puzzles.db` holds the [published catalog, private drafts and schedule](challenges.md#queue-an-authored-daily).
  The server creates it and imports the first 16 positions in one transaction before listening.
  It does not migrate `player.db`; older releases can run against the same state directory.
  `player-counts.db` holds today's [player count](signals.md#players) and needs no backup.
- **A log directory** (`LEYLINE_LOG_DIR`).
- **A proxy in front** that ends HTTPS. [The proxy](#the-proxy) says what it must do.

| Setting                                                                                  | Rule                                                                                                            |
| ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `LEYLINE_WEB_AUTH_SECRET`                                                                | Required, at least 32 characters. Keep it: a change signs everybody out.                                        |
| `LEYLINE_WEB_HOST`, `LEYLINE_WEB_PORT`                                                   | Default `127.0.0.1` and `8080`. Only the proxy may reach them.                                                  |
| `LEYLINE_WEB_RESEND_API_KEY`, `LEYLINE_WEB_RESEND_FROM`                                  | Without the key no sign-in email is sent, and only `sign-in.email-off` in the log says so.                      |
| `LEYLINE_WEB_FRIENDS_PREVIEW_ORIGIN`                                                     | The site's exact origin without a trailing slash. Empty turns off playing with friends.                         |
| `FORGE_WEB_TRUST_PROXY_HEADERS`                                                          | `true` when the proxy replaces `X-Forwarded-For` with the caller's address. Rate limits count by it.            |
| `SENTRY_RELEASE`                                                                         | The commit. Every response then carries it in `X-Backend-Release`.                                              |
| `LEYLINE_WEB_REPLAY_ARCHIVE_ENDPOINT`, `_BUCKET`, `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY` | All four or none. The key must read, list, write and delete. See [Replay archive](analytics.md#replay-archive). |

The server prints all `LEYLINE_*` settings at start, without the secrets. `server/platform/config.ts` lists them.

Never on a public server:

- `LEYLINE_WEB_LOGIN_CODE` and `LEYLINE_WEB_ALLOW_FIXED_LOGIN_CODE`: anybody could sign in as anybody.
- `LEYLINE_WEB_RATE_LIMIT_ENABLED=false`.
- `FORGE_WEB_TRUST_PROXY_HEADERS=true` when callers can reach the server directly or choose the forwarded address.

## Start

The server checks its settings, [migrates the database](database-migrations.md) and only then listens. It is
ready when `GET /api/health` answers 200. Check `X-Backend-Release` too, to know which server answered.

A wrong setting or a database it cannot use ends the process with an error before it listens. All
migrations of a start run in one transaction, so a failed start leaves the database as it was. Start one new
server at a time. Rehearse a release with migrations on a copy of the database.

## Stop

Send SIGTERM (or SIGINT) once and wait for exit code 0. This usually takes well under a second. A request that
stalls can hold it for more than ten, so allow 30 seconds before killing it.

The server finishes writing the replay chunks it accepted, saves the tables and draft pods of friends to `tables.json`, closes
their connections and finishes open requests. Killed before that, it loses what a crash loses.

Pages keep trying for eleven minutes, but a new server drops tables and pods saved more than two minutes ago. The connection of a table or pod closes with 1012, and a server that stops answers 503
to a new one, which pages also treat as a lost connection. The proxy must pass both on. Never
answer 200 or a page of your own for `/api` while no server runs.

## Replace it

**Stop, then start.** Works between any two releases that know the database. Until the new server
is ready, `/api` fails. Start it within two minutes, or the tables and pods end.

**Two servers for a moment.** Something always answers. Both use the same state directory and settings, and
different ports:

1. Start the new server and wait until it is ready.
2. Send new requests and connections to it. Connections to the old one may stay open.
3. Stop the old one, at most 60 seconds after the new one started.

Until the old server has stopped, for at most 60 seconds, the new one answers 503 to a connection for a table
or pod it does not know. It takes them over as soon as the old one has saved them. After the 60 seconds
it tells such a page that its table or pod is gone. Archiving replays also waits for the old server. A
server started alone waits the full 60 seconds too, unless it finds a `tables.json`, because it cannot tell
whether another one runs.

`tables.json` means that the tables, the pods and the accepted replay chunks are on disk. The old server may still finish
a request that writes to the database. Its exit is the end.

**Going back** is the same change with the older release as the new server. If the older one still runs, send
requests back to it and stop the newer one at once: it gives its tables and pods back. Three limits:

- A server refuses a database with migrations it does not know. Going back over a migration needs the backup.
- A release from before servers could overlap has to be started after the newer one has stopped.
- A release from before pods were saved ends them.

While two servers run, the older one also works on the migrated database. A migration that removes or
renames what it uses needs stop, then start.

## One server

Running more than one server for good is not supported. Tables, their connections and the rate limits
live in one process, and only one server may archive replays. The overlap above is safe because it is short and
the new server waits. Never have more than two servers on one state directory, or two that start at once.

## Pages, engine files and proxy

What a build needs from whatever serves it, on any host. The [nginx example](examples/nginx.conf) does it for one
server at `backend:8080`, with `dist/` mounted at `/usr/share/nginx/html`, except HTTPS: the proxy in front of it that ends HTTPS
also has to add `Secure` to cookies.

### Files

| Files                                                        | `Cache-Control`                       | Why                                                                          |
| ------------------------------------------------------------ | ------------------------------------- | ---------------------------------------------------------------------------- |
| `/assets/`                                                   | `public, max-age=31536000, immutable` | The name contains a hash of the content                                      |
| `/browser-engine/objects/`                                   | `public, max-age=31536000, immutable` | The same                                                                     |
| `/browser-engine/release.json` and everything else, HTML too | `no-cache`                            | The name stays and the content changes. A browser may keep it but asks first |
| `/api/`                                                      | `no-store`                            | Belongs to one player and one moment                                         |
| `/api/gates`                                                 | `no-cache`, from the server           | The same for everybody, and asked for at every page load                     |
| `/api/loading-messages`                                      | `public, max-age=60` at most, from the server | The same for everybody, with a shorter lifetime when a message is about to expire |

Engine files ending in `.br` are stored compressed. Send them as they are, with `Content-Encoding: br`,
`Vary: Accept-Encoding` and the type of what is inside: `application/wasm` for `.wasm.br`, `application/json` for
`.json.br`. Without the encoding header the engine does not start. Pages need no cross-origin isolation headers.

**Addresses.** Include the build's `seo-routes.conf` in the server block, or give another host the same rules: public pages
are served directly, links into the app get their HTML, aliases with `.html` or a trailing slash redirect, and an unknown address is a
404 with `404.html`. Do not answer every address with `/index.html`: a missing script would arrive as HTML.
To fill the [changelog](seo.md#changelog), also mount a directory with `changelog-entries.html` at `/usr/share/nginx/content`.

### Publish loading messages

Until the first PUT, the server serves [starter messages](../server/default-loading-messages.json). Copy that file to keep them when adding a message. After publishing, the state file takes precedence across releases, even when it contains `[]`.

Create `loading-messages.json` with an array of up to 100 entries. Keep the same lowercase `id` when editing a message. An ID can
contain letters, digits and hyphens, starts with a letter or digit, and is at most 48 characters. Use one line of plain text up to
100 characters. Each entry may set `when` to an array of `start`, `resume` or `friends`, and `format` to `constructed`, `commander`,
`draft`, `sealed` or `puzzle`. Friends’ tables use `constructed`, `commander` or `draft`. Their `draft` format covers all Limited tables,
including those with Sealed decks. The player must match every filter the entry sets. Omit a field to match any value.

| Optional filter | Values |
| --- | --- |
| `device` | `desktop`, `phone`, `tablet` |
| `os` | `android`, `ios`, `macos`, `windows`, `chromeos`, `linux` |
| `browser` | `edge`, `opera`, `firefox`, `chrome`, `safari` |
| `mode` | `browser`, `pwa` |

Browsers with an unknown value skip messages that specify that filter. `priority` defaults to `regular`.
`featured` goes before `regular`, and `notice` goes first and requires an `until` UTC timestamp. Any message can set `until`.

```json
[
  { "id": "come-back", "text": "Your last move is saved.", "when": ["resume"] },
  { "id": "commander-table", "text": "A Commander table fits four players.", "when": ["friends"], "format": "commander" },
  { "id": "draft-weekend", "text": "It's Draft Weekend.", "when": ["start"], "format": "draft", "priority": "notice", "until": "2027-07-18T20:00:00Z" }
]
```

Use the backend's operator address on loopback or through a private tunnel. Paste the value of
`LEYLINE_WEB_REPLAY_OPERATOR_TOKEN` at the `read` prompt. Replace `https://<site>` with the public site's origin.

```bash
read -rs TOKEN
curl --fail-with-body -sS -K <(printf 'header = "Authorization: Bearer %s"' "$TOKEN") \
  -X PUT -H 'Content-Type: application/json' --data-binary @loading-messages.json \
  'http://127.0.0.1:8080/api/operator/loading-messages'
unset TOKEN
curl -fsS 'https://<site>/api/loading-messages'
```

The PUT replaces the entire feed without a release. Publish `[]` to clear it. Open pages refresh when they return to the foreground
or every five minutes while visible. Configure the proxy to pass through the public feed's cache header.

### Putting a new build live

A page that is open keeps the names of its own build and loads more of its files later. So the hashed files of earlier builds, and
their engine lists in `/browser-engine/releases/`, stay beside the new ones. Remove one [four days](#open-pages) after the last build that has it stopped being live.

Add the new hashed files first; nobody asks for them yet. Then [replace the server](#replace-it), and serve the new HTML and
`release.json` in the same step that sends requests to it. The new server understands pages of the build before it, but an older
one may not know what new pages ask for. nginx can do both in one step: change its configuration and reload it.

Do not copy a build over the live folder. For a moment pages would name files that are not there.
Going back is the same switch to the older build. Keep the newer build's hashed files then too, for pages opened in between.

For puzzles, the generated edge routes redirect old `/challenges/<id>.pzl` requests to the same text at `/api/puzzles/<id>`.
Old tabs can keep playing those puzzles. The generated routes also use the selected `$forge_server`
for a short metadata include on `/challenge/<id>`; a backend failure leaves the generic static page available.
If this first API release is rolled back, the old pages serve their original 16 static
positions and the old server leaves `puzzles.db` alone. New tabs from the rolled-back version recover by reloading the old page;
later authored positions return when a server with the API goes live again. An open game still has its loaded position.

### The proxy

- **`/api/`** goes to the server, never to a file. Keep `Host`, with its port, and set `X-Forwarded-Proto`: the server compares both with the
  page's origin and refuses changes from another one. Over HTTPS, add `Secure` to cookies; the server does not. Allow bodies of 4 MB, the size of a replay chunk.
- **`/api/friends/socket/forward/`**, **`/api/friends/socket/table/`** and **`/api/friends/socket/pod/`** carry WebSockets.
  Use HTTP/1.1, pass `Upgrade` and `Connection`,
  and let a quiet connection live for 90 seconds. Keep the entire `/api/friends/socket/` prefix out of logs so invite codes stay private.
- **The server's address.** nginx looks up the name in `proxy_pass` once, when it starts. Reload it after the server's address changed.
- **Health of the pages** is a page that loads, not `/api/health`. A guest's game runs in the browser, so pages are worth serving while the server
  is away.

### Checks

Play the new version before players get it, on a copy of the data that nobody else can reach, and once more on the live site.
`bun run production:smoke --url <origin> --release <commit>` plays on any host. [Releases](ci.md#releases) says what each of the two
checks covers and what happens when one fails.
