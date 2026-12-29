# Running the server

What the product server expects from whatever runs it, and what it does in return. Then what its
[pages, engine files and proxy](#pages-engine-files-and-proxy) need. The host, service manager and proxy are your choice.

## What one server needs

- **A state directory** (`LEYLINE_PATHS_STATE`) on a local disk that supports hard links. It outlives every
  release. Back it up: it holds `player.db` (accounts, decks, course records) and `replays/`,
  the recorded games not yet archived. `tables.json` is there only between a stop and the next start.
- **A log directory** (`LEYLINE_LOG_DIR`).
- **A proxy in front** that ends HTTPS. [The proxy](#the-proxy) says what it must do.

| Setting                                                                                  | Rule                                                                                                 |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `LEYLINE_WEB_AUTH_SECRET`                                                                | Required, at least 32 characters. Keep it: a change signs everybody out.                             |
| `LEYLINE_WEB_HOST`, `LEYLINE_WEB_PORT`                                                   | Default `127.0.0.1` and `8080`. Only the proxy may reach them.                                       |
| `LEYLINE_WEB_RESEND_API_KEY`, `LEYLINE_WEB_RESEND_FROM`                                  | Without the key no sign-in email is sent, and nothing reports that.                                  |
| `LEYLINE_WEB_FRIENDS_PREVIEW_ORIGIN`                                                     | The site's exact origin without a trailing slash. Empty turns off playing with friends.              |
| `FORGE_WEB_TRUST_PROXY_HEADERS`                                                          | `true` when the proxy replaces `X-Forwarded-For` with the caller's address. Rate limits count by it. |
| `SENTRY_RELEASE`                                                                         | The commit. Every response then carries it in `X-Backend-Release`.                                   |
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

Pages keep trying for two minutes. The connection of a table or pod closes with 1012, and a server that stops answers 503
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

## What survives

|                                                 | Planned restart                                            | Crash or kill |
| ----------------------------------------------- | ---------------------------------------------------------- | ------------- |
| Accounts, sessions, saved decks, course records | yes                                                        | yes           |
| Replay chunks the server confirmed              | yes                                                        | yes           |
| Solo games, which run in the page               | yes                                                        | yes           |
| Tables of friends and their games               | yes, if a server is back within two minutes                | no            |
| Draft pods: people, picks and decks             | yes, if a server is back within two minutes                | no            |
| Games of a draft pod                            | no, but their players are back in the pod with their decks | no            |
| Two-player rooms                                | no                                                         | no            |
| Rate limit counters                             | no                                                         | no            |

A machine restart is a planned restart if the service manager sends SIGTERM and waits, otherwise a crash.
The reasons are in [ADR 010](adr/010-invite-only-tables.md#consequences).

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

Engine files ending in `.br` are stored compressed. Send them as they are, with `Content-Encoding: br`,
`Vary: Accept-Encoding` and the type of what is inside: `application/wasm` for `.wasm.br`, `application/json` for
`.json.br`. Without the encoding header the engine does not start. Pages need no cross-origin isolation headers.

**Addresses.** Include the build's `seo-routes.conf` in the server block, or give another host the same rules: public pages
are served directly, links into the app get their HTML, aliases with `.html` or a trailing slash redirect, and an unknown address is a
404 with `404.html`. Do not answer every address with `/index.html`: a missing script would arrive as HTML.
To fill the [changelog](seo.md#changelog), also mount a directory with `changelog-entries.html` at `/usr/share/nginx/content`.

### Putting a new build live

A page that is open keeps the names of its own build and loads more of its files later. So the hashed files of earlier builds stay
beside the new ones. Remove one when the last build that has it stopped being live some days ago; the public site waits four. A page open for
longer has to be reloaded.

Add the new hashed files first; nobody asks for them yet. Then [replace the server](#replace-it), and serve the new HTML and
`release.json` in the same step that sends requests to it. The new server understands pages of the build before it, but an older
one may not know what new pages ask for. nginx can do both in one step: change its configuration and reload it.

Do not copy a build over the live folder. For a moment pages would name files that are not there.
Going back is the same switch to the older build. Keep the newer build's hashed files then too, for pages opened in between.

### The proxy

- **`/api/`** goes to the server, never to a file. Keep `Host`, with its port, and set `X-Forwarded-Proto`: the server compares both with the
  page's origin and refuses changes from another one. Over HTTPS, add `Secure` to cookies; the server does not. Allow bodies of 4 MB, the size of a replay chunk.
- **`/api/friends/socket/`** is a WebSocket: use HTTP/1.1, pass `Upgrade` and `Connection`, and let a quiet connection live for 90
  seconds. The address contains an invitation, so keep it out of logs.
- **The server's address.** nginx looks up the name in `proxy_pass` once, when it starts. Reload it after the server's address changed.
- **Health of the pages** is a page that loads, not `/api/health`. A guest's game runs in the browser, so pages are worth serving while the server
  is away.

### Checks

Play the new version before players get it, on a copy of the data that nobody else can reach, and once more on the live site.
`bun run production:smoke --url <origin> --release <commit>` plays on any host. [Releases](ci.md#releases) says what each of the two
checks covers and what happens when one fails.
