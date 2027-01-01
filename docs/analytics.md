# Product analytics contract

What belongs here and what goes to error reports, logs or health alerts instead:
[Where a signal goes](signals.md).

`/privacy` (`client/src/features/about/PrivacyPage.tsx`) tells players in plain words what
this page describes in detail, and what an account stores (`server/migrations`).

Product analytics is optional. Tracking failures do not interrupt auth,
deck editing or a match action. Local previews and development
routes remain excluded by the browser filter.

The tracker collects Core Web Vitals through Umami's `data-performance` opt-in.
The tracker URL carries the deployed Umami version as a cache-busting marker.
The analytics filter URL has a separate marker. The filter reports a pathname as the
production route pattern it matches in `client/src/app/routes.ts`, such as
`/decks/:deckId` or `/challenge/:challengeId`, and any other path as
`/not-found`. Performance payloads pass through the
same production-host filter and URL normalization as pageviews and custom
events. Operator smoke sessions do not emit performance payloads because Umami
3.3.1 does not persist their `tag` or `data` fields.

The Umami filter adds `display_mode` to pageviews and custom events. It records
`pwa` for standalone launches (including Apple's Home Screen mode and desktop
window controls overlay) and `browser` otherwise. Entering fullscreen during a
match keeps the launch value. `visit-start` gives document loads by
mode. A load can be a reload and does not count an installation.

Friends’ tables use the same product analytics, identity and Web Vitals as solo games,
including visits to Play and Decks while connected. Strip invites and seat credentials from
addresses. Count [each player’s own game](#games-at-a-table) independently. Browser errors
in a table document keep build metadata, static script locations with their source-map IDs,
and allowlisted API diagnostics. Error text and breadcrumbs stay in the browser. Table engine
crashes and frame failures handled by the game remain outside browser error reporting. A linked
position at `/play/position` stays outside these reports for the lifetime of its document.
Each table page leaves its own loss note. It is never a saved solo match or a
resume offer, and never contains an invite, a seat credential, a name, or error text.

A game at a table (`/play/table`, a draft pod's duel included) is stored once, by the host's page, where the whole
game runs. The file holds the seed, every deck and every person's answers, so it runs the game again, and `people`
lists the seats people played. It holds every hand, so only the operator routes read it. It has no
typed name. Guests upload nothing, and a failed upload neither stops the game nor sends an error report. Everyone's
board has the game's match id, so a bug report from the host or a guest leads to the file. The table log below has
no match id. A concession answers no prompt, so one made while the engine is working can land a few
messages earlier or later when the game is run again. Games at `/play/position` are not stored.

Umami's page views show visits to the table pages. Tables and joins are
counted only from the relay's server log. A table appears as a random id made
only for these lines. Its `host` is the first 12 hex digits of a SHA-256 of its
relay cookie, so returning browsers are countable. If signed in, the host's
account UUID appears as `hostAccount`. Lines never carry invite codes, socket
paths, browser session cookies, client addresses or game content.

Tables write one line each, `Table closed`, when they end:
`reason` (`host-closed`, `host-gone`, `shutdown` or `reservation-ended`), `format`, `stage` (lobby,
starting or playing), `games`, `guests`, `hostDevice`, `guestDevices`, `rejoins`,
`durationS`, `messages`, `bytes`, `open`, and the host's `host` and `hostAccount` as above. `pod` is true
for a table that a shared draft reserved for a game between two of its players.
`Table refused` follows only a rate limit or full capacity. `Table game started` and
`Table game ended` give the `game` number, for an ended one `how` (`won`, `draw`,
`computers`, `stopped`, `failed` for a start, `broke` for a game its engine could not
go on with, `host-reloaded` or the table's `reason`), and what a restart of the server
would interrupt at that moment: `open` tables, those `inGame`, and `connected` people. The two
device fields are on these lines too. A table that a planned restart pauses writes no line
of its own: `Tables saved` and `Tables restored` count them, and `Saved tables ignored`
says why a saved file was not used. The same things are never logged.

`hostDevice` is `phone`, `tablet` or `desktop`, and `guestDevices` lists the same for each guest, once
per seat taken, as in `phone,desktop`. The page sends the class when it connects, because only a page
can tell an iPad, which presents itself as a Mac, by its touch points. A screen under 600 points on its
short side is a phone. `unknown` is a page that did not say. The model, system and browser are never sent for this. `deviceClass` in
`client/src/engine/worker/browser-runtime.ts` decides.

A shared draft (a pod) writes one line, `Pod closed`, when it ends: `reason`
(`host-closed`, `host-gone`, `incompatible` for a draft its host's page could not
continue, or `shutdown`), the host's `host` as above (no account), `stage` (lobby,
drafting, building, or playing while one of its games runs; a pod whose games are
over reads `building`), `guests` (times somebody took a seat), `hostDevice` and
`guestDevices` as for a table, `peak` (most people seated at once, the host included), `computers` (seats drafted by the computer,
once the draft started), `picks` (cards picked by people), `games` (dealt between
two of its players), `durationS` and `open` pods. A pod that a planned restart
saves writes no line until it really ends, and keeps these numbers: `Pods saved`
and `Pods restored` count them. A pod saved by a server from before this line
counts its duration and games from the restart. No names, invite codes, sets,
cards, cookies or addresses are logged.

### Session replay

Off since 31 December 2026, heatmaps included. The page does not load Umami's recorder, Umami refuses
such uploads from pages opened before, and its replay and heatmap tables are empty. The code stays, behind
`SESSION_REPLAY` in `client/src/shared/observability/session-replay.ts`, which is the whole policy.
Its tests run with it on.

It is on only when that constant and the website's replay switch in Umami both are. `/privacy` does not
name it, so the page has to say what is kept and for how long first, and the operator needs a job that
deletes old rows. When on:

- **Where:** every visit, guests and signed-in players alike, once the page is idle. Previews,
  development routes, linked positions and operator smoke tabs never load it. The client takes no
  sample; Umami applies the website's own rate and longest duration.
- **Games:** nothing of a game is sent, whether solo, a puzzle, a challenge, a private table or a
  game's review. `GrePlay` marks when a game is open and the client drops every event from that time
  before it is sent. `rr-block` on the board spares the recorder the work of describing it. Playback of
  the page after a game can be incomplete for up to 30 seconds.
- **Invites:** the part of a table's address after `#` is cut from every upload.
- **Masking:** inputs are masked. Addresses, deck names, card lists, players' names and DOM attributes
  can show.

Match replay journals are separate product diagnostics. They contain one
player seat's match traffic and every message the people in the game sent to the engine.
Operator routes read the disk and archive; anyone with the bucket's key can read the archive.
Both limits, 512 MiB in total and 32 MiB per match, are server-configurable.

### Replay archive

With a bucket configured, the archive keeps every uploaded game for good
(`server/replays/archive.ts`). Without one, games stay on disk until deleted by an operator;
the size limit still refuses uploads that do not fit.
[Four settings](deployment.md#what-one-server-needs)
name it. Any S3-compatible bucket works.

- **When:** each minute, one at a time, games that ended and games silent for six hours,
  once an [older server](deployment.md#replace-it) has stopped.
- **Leaving the disk:** only once the archive confirms it holds the game. A chunk that
  arrives during the copy can keep the game on disk until the updated game is due again.
- **Who played:** the disk journal keeps the device and attempt IDs to check who may add to it.
  Without an archive, those IDs stay on disk until an operator deletes the game. The archived file
  and operator export omit both IDs and keep what runs the game again: seed, decks, inputs and engine build.
- **What:** `<yyyy>/<mm>/<dd>/<match>.jsonl.zst`, dated by the game's first upload. The first line is the header and status, the later lines
  are the uploaded chunks. After a game leaves the disk, a later chunk cannot continue it,
  but a resent start can make a new journal. A shorter copy never replaces a longer one.
- **Reading a game:** `GET /api/operator/replays/<match>` with the operator token looks on disk, then
  for the most complete file in the archive, under each day since its first game.
  `bun tools/dev/open-archived-replay.ts <file>` writes the `.greplay.json` the operator
  export would give.
- **Failures:** a failed upload leaves the journal on disk and is retried after other due games.
  `/api/health` reports `replayArchive`: due games still on disk (`pending`), games confirmed
  by the archive since startup (`archived`), and failed attempts since startup (`failures`).
- **Load:** a journal is parsed only when the archive already has a copy to compare with, and decompression and compression run off the
  main thread.
- **Deleting a game:** `DELETE /api/operator/replays/<match>` with the operator token removes it from disk
  and from the archive, and answers whether the disk had it (`stored`) and how many archived files went
  (`archived`). The archive keeps no link to a player, so a game is found only by an id from a report.
  A game continued with "Recover game" is stored twice, up to the failure and in full; each has its own id.
  A browser that still has the game open or saved can send a deleted game again.

Replay storage runs one operation at a time, with at most eight admitted requests waiting.
Beyond that it answers HTTP 503 with `Retry-After: 10`. A chunk that would exceed the
total limit gets 503 with `Retry-After: 60`: nothing is deleted to make room, so uploads
wait for the archive or an operator to remove a game. The browser keeps what it could not
send and tries again; the match is not affected.
A browser journal is append-only: each chunk is stored as one gzip member, so an
upload costs the chunk's size rather than the journal's. The journal's metadata
holds its header, merged status and committed length; it is the commit record,
and bytes past that length are discarded by the next append. Export merges the members into
ordinary JSON. The per-match limit applies to decoded JSON, while the total
counts stored bytes including metadata.
Maintenance runs at startup and hourly. It removes writes that never finished
and counts the bytes in use again. It keeps a journal whose
commit record it cannot read. The replay directory is exclusively server-owned.

Browser-local replay journals use the same viewer format but originate in the
player tab because no server match transport exists. The client retains a
20 MB complete prefix of game states and sends ordered chunks every ten seconds
during a match. Past that prefix it keeps recording the player's responses, up
to 2 MB more, and marks the journal truncated: with the journal's seed, decks and
format those responses re-run a long game to its end in a fresh engine, though
the viewer shows states only up to the prefix. Uploads need no account: each carries the browser's device id in
`X-Device-Id`, and a journal belongs to the device that started it. Admission limits each device, each client
address and the whole server, because a caller can mint device ids. The server
acknowledges sequence numbers and deduplicates retries.
A match that resumes after a reload, or recovers in the same tab, rebuilds by
replaying from its start, so its own numbering restarts. Its upload continues the
stored journal instead: the tab keeps where the server's journal ends (the
acknowledged prefix and any request in flight) in `localStorage`, and the rebuilt
match sends its resync and later play as the events after it. A retained prefix is
never rewritten. Play between the last acknowledged chunk and the reload is not
in that continuation; the resync's full game state follows it. When the game has
left the disk, the server refuses later chunks and the tab stops sending it, so the
archived copy ends there.
Uploads never gate game actions. A blocked upload, abruptly closed tab, or
truncated prefix leaves an incomplete replay; client-supplied events are not
proof that the engine accepted a submitted action. Public browser challenges
do not upload journals.

Per-match limits and invalid payload, ownership, or sequence rejections remain
permanent.

Historical server lifecycle rows remain stored unchanged. The product no longer
creates, completes or recovers server match outcomes during startup.

The authenticated player UUID is the stable opaque account identifier. Session
restore, login, guest creation, logout, and account replacement update the
analytics identity at the auth store boundary. Custom events also carry the UUID
as `account_id`. Browser and request-bound server error reports retain only the
account UUID as their user ID. Every custom event also carries `device_id`, a
random UUID the browser keeps in localStorage, so players without an account
can be counted and joined to their reports. Profile fields, email addresses and IP
addresses are never sent. Custom events carry no deck names either.

Every custom event carries `release`, `rollout`, `traffic`, and `device_id`, and the
browser and OS it came from: `browser_family` (`Chrome`, `Safari`, `Firefox`, `Edge`,
`Opera` or `unknown`), `browser_version` (major only), `os_family` (`Android`, `iOS`,
`macOS`, `Windows`, `ChromeOS`, `Linux` or `unknown`) and `os_version` (at most
major.minor). Browser error reports carry the same four tags. Both are parsed in
`client/src/shared/observability/browser-environment.ts`; the full user agent never
leaves the page. Match lifecycle
events carry `match_id`, a [statistics id](#which-game-an-event-is-about), and `deck_id` when a saved,
ready-made or pasted deck launched the match. Every pasted deck is
sent as `pasted`: its id is a hash of its cards, which would lead to the stored game with that deck.
Releases before this sent the hash, and before 26 December 2026 the deck's name.
Two-Headed Giant Commander matches carry `gameType=commander` and `format=commander-2hg`.
Filter `game-start`, `game-first-action` or `game-complete` on that format for solo and friends' games.
Solo `setup-action` uses the same format when a player chooses 2 vs 2 or presses Play for that format.
Solo Constructed `game-start` and `game-complete` also carry `opponent_deck_id`
when the computer uses a built-in deck. It is the public `precon:<name>` ID.
Saved and pasted opponent decks have no such field.
Deck events use IDs, formats, counts, and operation names rather than deck or
card names. Import rejection causes are the bounded categories in
`client/src/shared/cards/decklist-rejection.ts`; the error text, which quotes card names
and lines, stays in the browser. Each completed submission sends one outcome with its UI
`source`: `setup` (the Play deck picker), `decks` (the deck library) or `playtest` (the public
paste field). The table lobby's own deck import keeps its validation results in the browser.
`deck-paste` means it opened as a deck, and
carries `format`, the detected dialect the text
was written in, from the closed set in `client/src/shared/cards/decklist-dialect.ts`:
`forge`, `tagged`, `arena`, `x-count`, `mtgo` or `other`; `suggestionsAccepted` counts
the misspelled names fixed and `namesLeftOut` the names no card matched, which wait on the
deck screen. The names are never sent.
`reader` says who read the list: the `page` itself, for a plain list, or the `engine`. With
`engine`, `engine_reason` is the first thing the page left to it, from the closed set in
`client/src/shared/cards/plain-decklist.ts`: `size`, `layout`, `companion`, `no_cards`,
`unknown_name` or `shared_name`. The first release with a page reader also sent `blank_line`.
`duration_ms` runs from the submitted text to the open deck or the refusal, without the browser's
question about the clipboard.
A readable list whose commanders break a rule (an ineligible commander, more than one copy, an
illegal pair, cards outside their colors) opens too, and no `deck-import-rejected` is sent.
When the engine read it, its `deck-paste` carries `cause` and the `cause_<category>` counts of a
rejection. The page checks no rule, so a list it read never has them: only
`reader=engine` has causes. Deck size, a missing commander and copy limits are not reported either, so a
`deck-paste` without `cause` may still be a deck that cannot start. A pasted link is no failed
import: it sends `deck-link-pasted` with `link_host`, the deck site from the same file's closed set
(`archidekt`, `moxfield`, `mtggoldfish`, `tappedout`, `scryfall`, `deckstats`,
`aetherhub`, `mtgtop8`, `manabox` or `other`); the URL is never sent or fetched. The
popup can display the hostname for an unsupported site, but keeps it out of analytics
and masks the popup status text in session replay. Deck recovery excludes raw
unresolved rows and original spellings from it. Resolved catalog card names
still appear in the deck screen.
Releases before 31 December 2026 sent it as a `deck-import-rejected` with cause `link`, so their
refusals include links.
For a rejection, `format` uses the same dialect labels as `deck-paste`.
`row_resolution` (`none_resolved`, `some_resolved`, `all_resolved`) refers only to the
rows the checker explicitly reported on its first pass; an absent field means the checker
reported no row details, not that it recognized nothing. `unavailable_reason` distinguishes
a failed catalog load (`catalog_load_failed`), a failed checker request (`checker_failed`),
an invalid checker reply (`checker_invalid_reply`), and a browser that cannot run the engine
(`browser_unsupported`), whose player is told to update it instead of to try again. No exception message is included.

### Loading messages

Count `loading-message-shown` once per load after two continuous foreground seconds
at full opacity. Starting, resuming and waiting for friends use the same rule. A hidden
tab resets the timer. The event carries `message_id`, `priority`, `context` (start, resume
or friends) and `device_class`. Use the standard browser, OS and display mode fields.
An iPad requesting desktop sites matches `ios` messages and is counted as `macOS` with a non-desktop device class.
Count impressions separately from distinct players. A visible message cannot prove it was read.

### Games at a table

Every player's page, guests included, sends `game-start`, `game-first-action` and `game-complete` for its own
game, with `table_role` `host` or `guest`, and `turn-10`, whose `game-start` has the role. Count games without
`guest`: the host's stands for the game. Count players with both. Tables also send lifecycle
`page-exit`, `left`, and `lost` when the page loss can be established. Exclude events with
`table_role` from solo figures. Solo events still omit the field.

- `match_id` is made by each page alone, so the events of two players at one table share no id. No event says
  which table it was, who else played, or the stored game's id.
- For `game-start`, `table_size` comes only from the host. For lifecycle notes, each page
  sends it when it knows the number of players, including computers. No deck is sent.
- `game-complete` is sent once per player: at the end, or when that player is out while others play on.
- A guest's game counts at its first board. The browser remembers its latest seat, so a guest who rejoins,
  reloads or takes the seat back in another tab does not count another start. The new page
  has a lifecycle note even if it doesn't count another game.
- A host resuming a saved game also skips the game counts, but keeps a new page note. An old
  page's `lost` event does not say whether its table could be reopened.
- Only games on the older relay emit its `Table game started` log. The forwarder does not see game starts.
  Use the browser count across all tables. Never add the two.
- A first game at a table can create the browser's device id, so a later public visit there does not say `new_device`.

### Which game an event is about

`match_id` is made for statistics: `stats-` and the id of the game's first attempt. A reload, a resume,
"Recover game" and a lost page keep it, so the events of one game share it. The disk journal can be
matched to statistics by its attempt ID while it remains on disk. Archived games and operator exports
omit the attempt ID, and no event carries the game's seed.

Events that report a fault also carry `stored_match_id`, the id the game is stored and exported under:

- `browser-lifecycle` with stage `failed` or `auto-retry`;
- `game-resume` with outcome `failed` or `save-failed`, and `game-recovery` with outcome `failed`;
- `browser-lifecycle` with stage `left`, or `page-exit` with `via=pagehide`, when `waiting_on` is
  `engine` and `idle_ms` is at least 30,000: the player left a stuck engine.

Browser error reports and submitted bug reports carry the stored id as `match_id`. `bug-report-opened`
does not: opening the form is not a report yet, and [session replay](#session-replay), when on, leaves out the form,
whose address holds the id, and the connection details, which show it.

| Event                                                                                                     | Event-specific properties                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `login`                                                                                                   | `method` (`email-code`), `success`, optional bounded `reason`, `new_account` on success when the response says whether the login created the account                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `game-start`                                                                                              | `mode`, `gameType`, `match_id`, `table_size` for deck matches, `table_role` at a table, optional `format`, `deck_id`, `auto_retry`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `game-complete`                                                                                           | start fields, `result`, `durationSec`, `turn`; browser games also `hidden_ms`, `hidden`, the board weight fields (Board weight) and what engine copies did                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `game-first-action`                                                                                       | start fields, bounded numeric `actionType`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `turn-10`                                                                                                 | `attempt_id` and nothing else, also none of the fields every event has. Once per game, when it reaches turn 10                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `game-recovery`                                                                                           | `execution=browser`, opaque match/attempt IDs and browser context, bounded `outcome` (`started`, `succeeded`, `failed`, `cancelled`), terminal `duration_ms`, `replay_ms` on `succeeded` (the replay's share, once the engine ran), `reason` on a failed replay                                                                                                                                                                                                                                                                                                                                                                                                     |
| `copy-check`                                                                                              | browser context, `table_size`, `outcome` (`same`, `different`, `failed`, `skipped`), `part`, `reason`, `duration_ms`, `copy_bytes`, `inputs`; see engine copies below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `browser-lifecycle`                                                                                       | Browser context and bounded `stage`: `attempt`, `worker-online`, `initializing`, `runtime-ready`, `engine-ready`, `catalog-ready`, `match-started`, `board-ready`, `busy-wait`, `cancelled`, `left`, `retry`, `auto-retry`, `failed`, `lost`, `page-exit`, `page-freeze` or `page-resume`; stage fields below                                                                                                                                                                                                                                                                                                                                                       |
| `engine-unsupported`                                                                                      | `capability` (the first missing browser feature), `device_class`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `board-graphics`                                                                                          | bounded `case`: `unavailable` (no WebGL context; once per page), `lost` (a mid-game context loss), `restored` (the browser restored it and the 3D board draws again) or `fallback` (no restore within 3 seconds; the simple card layout takes over)                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `deck-paste`                                                                                              | `source`, `format`, `cardCount`, `inputLength`, `lineCount`, `reader` (`page` or `engine`), `engine_reason` when the engine read it, `duration_ms`, optional `suggestionsAccepted` and `namesLeftOut` counts, `cause` and `cause_<category>` counts when its commanders break a rule                                                                                                                                                                                                                                                                                                                                                                                |
| `deck-import-rejected`                                                                                    | `source`, `stage` (`parse`), `errorCount`, `inputLength`, `lineCount`, `duration_ms`, `cause` (the most frequent cause), one `cause_<category>` count per cause present, `format`, and optional `row_resolution`, `unavailable_reason`                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `deck-link-pasted`                                                                                        | `source`, `link_host`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `deck-search`                                                                                             | `queryLength`, bounded `outcome` (`network` when the card index cannot load), optional `resultCount`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `deck-saved`                                                                                              | `deck_id`, `operation`, `format`, `cardCount`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `deck-deleted`                                                                                            | `deck_id`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `bug-report-opened`                                                                                       | `report_id`, `source` (`header`, `sidebar`, or `board`), optional `match_id`, `deck_id`, `close_category`, numeric `close_code`, `connection_status`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `whats-new-opened`                                                                                        | `source` (`header` or `auto`), `latest_date` (ISO publication date or empty)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `whats-new-closed`                                                                                        | `source` (`header` or `auto`), `latest_date` from that opening                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `discord-click`                                                                                           | `placement` (`about`, `post-game`, `whats-new`, or `bug-report`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `play-without-account`                                                                                    | `source` (`login`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `game-resume`                                                                                             | `execution=browser`, opaque match/attempt IDs and browser context, bounded `outcome` (`offered`, `started`, `resumed`, `declined`, `failed`, `unfinished`, `save-failed`), `via` (`reload`, `offer` or `crash`), `turn`, `inputs`, `players`, `board_objects`, `reopened`, `page_died`, `age_ms`, `duration_ms` on `resumed` and `failed`, `replay_ms` on `resumed`, `reason` on `failed`, `unfinished` and `save-failed`, `step` and `inputs_done` on `failed` and `unfinished`, `error` (an error class name), `engine_copy` and `copy_reason` on `resumed` and `failed`, `device_class` (`desktop`, `tablet` or `phone`: an iPad's browser calls itself a Mac's) |
| `visit-start`                                                                                             | `new_device` (this load created the device id), `device_storage` (`persistent` or `memory` when localStorage is unavailable), `entry_path` (the landing route pattern, normalised like pageviews); `navigation` (`navigate`, `reload`, `back_forward`, `prerender`), `was_discarded`; once per document load                                                                                                                                                                                                                                                                                                                                                        |
| `setup-deck-selected`                                                                                     | `source` (`starter`, `saved` or `imported`), `format` (`commander` or `constructed`); the player's deck on `/play/game`, picked there or with Play in Decks, not sent again for the same saved or starter pick; every import sends                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `deck-import-opened`                                                                                      | `source` (`setup`, `decks` or `playtest`), `method` (`button`, `tile`, or `shortcut`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `challenge-opened`, `challenge-restart`, `challenge-first-action`, `challenge-solved`, `challenge-failed` | Bounded `challengeId`; first action includes numeric `actionType`, terminal events include `result`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

### Browser-local lifecycle

Browser-local lifecycle events use the ordinary `game-*` names with
`execution=browser`. The separate `browser-lifecycle` event carries opaque
`attempt_id` and `match_id`, `frontend_build`, `engine_build`, game type,
and format. Its bounded stages are `attempt`, `worker-online`, `initializing`,
`runtime-ready`, `engine-ready`, `catalog-ready`, `match-started`,
`board-ready`, `busy-wait`, `cancelled`, `left`, `retry`, `auto-retry`, `failed`, `lost`, `page-exit`, `page-freeze` and `page-resume`.
`runtime-ready` also carries `compile_ms`, how long the browser took to compile
and instantiate the verified engine module; the slow devices are its tail.
`busy-wait` carries `duration_ms`, the time from a long engine step's first busy
mark to its frame, while the marks kept the game's deadlines open (sent for 15 s
or more). Failures carry a
bounded reason, operation, failure kind, and last successful stage. A command
deadline also carries bounded command phase, queue duration, host-timer
lateness, and heartbeat state. These distinguish a command that failed to
dispatch from one that started and stopped progressing. A failed start also
carries `failed_stage` (`worker-load`, `manifest`, `module-compile` or
`catalog-init`); a command deadline carries `command_deadline` (`idle` when it
received nothing for its budget, `ceiling` when download progress had stretched
it to its limit), `downloaded_bytes`, the bytes the attempt received, and
`download_idle_ms`, how long before the failure the last of them arrived. A
start whose verified module the browser did not compile within 4 minutes fails
with kind `compile-timeout` at stage `module-verified`. Error
reports tag `command_deadline`, `downloaded_bytes` and `download_idle_ms`; their
initialization resources count the downloads fetched again (`retried`) and name
a `stall` among first-failure kinds. The failed file's `received` counts the bytes
from its last request, including zero before its first byte. The Better Stack
health outcome, not a new Umami event, carries `download_wait` on `game.ready`
or a start's `game.failed`: `slow` if the download asked the player to wait;
a start the download stopped says `no-data` if the request expired before any
bytes or `interrupted` if it expired after some bytes. A table guest downloads no engine files and sends no
such field. A launch that a browser
without the engine's features never starts ends its attempt with `failed` and
`reason=unsupported`, so it does not read as a player who left. A recovery whose replay cannot continue the saved match,
without an engine failure, fails with operation `recovery`, kind `replay-error`
and `recovery_reason`: `decision-differs` (the replayed decision is not the saved
one), `checkpoint-state-id-differs` (the sequence differs before the saved
answer), `reconnect-state-missing` (the final reconnect lacks ConnectResp or Full)
or `reconnect-state-id-differs` (the Full state is not the next state). These
sequence errors carry `recovery_phase` (`checkpoint` or `reconnect`),
`expected_state_id` and, when present, `actual_state_id`. A `decision-differs` found
at the saved decision carries `saved_request` on `game-resume` and `game-recovery`: `absent`
(the replay stood at a request of another type) or `changed` (the same type, other content),
and `request_type`, the request's type name such as `GroupReq`, never its content.
Other reasons include
`state-differs` (the replayed board is not the saved
one), `decision-request-missing` (the journal lacks the request the
last saved answer replied to), `replayed-match-closed`, `replayed-match-failed`
(the replayed match reported an error without an engine failure),
`journal-truncated`, `engine-changed` (the tab now runs another engine release),
`match-start-failed` (the fresh match did not start), `random-differs` (the
engine's random stream stood elsewhere when the replayed answer arrived, also
with the board the same), `ai-search-unrepeatable` (the replay reached an AI
search whose time limit the saved AI cuts do not record) or `replay-threw`
(another error while replaying). The
`game-recovery` `failed` event carries the same value as `reason`, and error
reports tag it as `failure_recovery_reason`.
A browser match is saved in IndexedDB as it is played (each input as it is sent,
and the request each answer replied to), so a page that went away can resume it
for four days. A reloaded match page checks the live release before reading the
save and can refresh once before resuming (`game-resume` `via=reload`);
any other page offers it once per match (`offered`), and the player resumes it
(`via=offer`) or lets it go (`declined`, followed by `browser-lifecycle` `left`).
The page that went away is still reported `lost`; a `game-resume` `resumed` for
the same attempt says it came back. `failed` carries `reason`: a replay reason
above, `not-saved` (a reloaded match page had a live match and found no save of it), `load-failed`,
`expired`, `replay-timeout` or `engine-failed`. `save-failed` means saving stopped
mid-match (`reason=save-failed`, `error`), after one retry on a new storage connection; the
committed prefix is kept. A page checks the live release before it sends `started` and
can reload once before trying. An offer taken on such a page has sent `offered` with `via=offer`; the reloaded match
page then sends `started` and the result with `via=reload` for the same attempt, so an offer
taken shows only by its attempt. A save with only the handshake is not offered or
counted as a resume attempt, but a reload can still reopen its opening decision.
An older page that cannot read the save does not report
it lost or record a resume failure. A match page reloaded after its match ended
sends no `game-resume`. One reloaded
before its match existed, while loading or after a failed start, starts the same setup as a new
attempt that begins with `retry` and `reason=reload`. That happens once per launch: when the page
goes away again before a match exists, the next load sends `retry-stopped` with `reason=reload` for
the attempt that did not start, starts nothing and tells the player the game could not start.
`retry-stopped` does not end an attempt: one the player reloaded has already sent `cancelled`, and
one whose page was killed has no other end.
`game-resume` events of a reopening carry the size of the match at its saved decision: `inputs`,
`turn`, `players` and `board_objects` (all players' permanents). `reopened` counts the
earlier reopenings of the same match in this browser. `page_died` means the page that held the
match went away without a `pagehide`, so the browser killed it or a crash did.
When a page goes away during a reopening, the next page load that reopens the match sends
`unfinished` for it, with `step` (`start`: starting the engine and match, `replay`, `save`),
`inputs_done` (moves replayed, up to a second old) and `reason`: `page-died`, or `page-left`
when the player closed or reloaded the page. `failed` carries the same `step` and `inputs_done`.
For a rebuild that ended (`resumed` or `failed`), `duration_ms` covers the whole attempt.
`inputs_done` and `inputs_total` count moves as shown during replay once the plan is known
(each handshake counts once, unlike `inputs`, which counts saved messages). `since_move_ms`
measures time since the last completed move, absent before the first. `hidden` says whether
the page was hidden at the end; `hidden_ms` counts time hidden during the attempt.
After two reopenings in a row that failed or whose page died, a reloaded match page does not try
again: it sends `failed` with `reason=retries-stopped`, keeps the save and shows the saved game
notice on the setup page, where the player can try again. A reopening that works starts the
count again; `page-left` does not count.
`resumed` and `failed` carry `replay_engine`, the engine the match was rebuilt on: `same` (no
release changed it), `earlier` (its own, which a later release replaced) or `new` (today's, although
the match began on another). `new` also carries `own_engine`, why its own could not run: `files-gone`
or `protocol-differs`. Neither is there when the page could not look the engines up. A match that meets
another engine is `earlier` or `new`: its refusals are `failed` with a `reason` about the replay.
Pages from before this field sent neither value.
They also carry `engine_copy` on a page that keeps [engine copies](adr/024-copy-the-engine-beside-a-save.md), except
with `replay_engine=new`. `used` means the match went on from its copy and replayed only the inputs after it. Every other value
means that all inputs were replayed, and why: `absent` (the save has none), `unreadable` (the browser's storage gave no answer),
`damaged`, `other-engine`, `inputs-differ` (it holds inputs that the save does not), `after-failure` (the resume before this one
failed, or a copy of this match went wrong before), `load-failed`, `replay-failed` (`copy_reason` has the `reason` the replay would have failed with) or `timeout`. In the
last three a second engine started, and `duration_ms` covers both. On `failed`, `used` means that the match stopped
after the copy was picked and before a replay without it could end. For the time to a playable board take `duration_ms` of `resumed`.
`copy_cut_short=true` means that the page or its engine died while a copy was being made, so the match gets no more copies.
`gate_match_copies_2` (`on`, `off` or `late`) is the [feature gate](feature-gates.md#what-we-record) of engine copies, on `game-resume` and
`game-first-action` while it is being rolled out: what the game was given as it started or resumed. `unfinished` brings the answer of the page that died.

A game whose engine was to be copied also says in `game-complete` how that went, since the page that ends it took the game over:
`copies` (taken), `copies_refused` and `copy_refusal` (how often the engine could not be copied where it stood, and its last reason),
`copy_ms` and `copy_longest_ms` (how long the engine stood still for copies, in total and at most), `copy_longest_turn` (the turn of the longest),
`copy_waits` and `copy_wait_ms` (copies during which the player sent something, and how long those messages waited in all), `device_class`, and `copies_ended` when the rest of the
game went without: `page-died` or `engine-stopped` (over a copy), `too-slow` (one stopped the engine for over 3 seconds), `not-kept` (the browser could not pack or store one), `save-needs-room`
(a move needed the room), `return-failed` (the match did not go on from its copy) or `earlier` (one of these on an earlier page).

After such a game was played to its end, `copy-check` says once what its last copy was worth. On a computer the page opens the copy
in a second engine, gives it the inputs that came later, and compares the end with the game's own. `outcome` is `same`, `different` with the `part` that
was (`random`, `board`, `turn`, `persistentAnnotations`, `gameOver` or `outcome`), `failed` or `skipped`. `inputs` counts the later inputs, `duration_ms`
the time with the second engine, `copy_bytes` the copy as stored. `skipped` has a `reason`: `next-game` (any other engine was asked for something), `hidden` or `page-left` (these stop it at once), `device` (not a computer),
`memory` (the browser reports less than 8 GB), `ai-cuts-unknown` (a rebuilt game does not know where the computer's time ran out) or `nothing-after` (no input came after the copy). `failed` means that nothing was compared: `timeout` (a minute), `input-timing` (a message that
answers nothing, such as a concession, came in the middle of a computer turn, and the ends then differ), `ai-search-unrepeatable`, the reason the copy could not be read, or the engine's
command and kind of fault. A game without a stored copy sends nothing.

Cross-build solo resume is enabled by default in production builds. It runs only with `replay_engine=new`.
`resumed` and `failed` can carry `cross_build=true`. An ordinary resume
has no such field. Older pages used `cross-build-unverified` for all of
these cases:

| Reason                                 | Check that refused the resume                                                    |
| -------------------------------------- | -------------------------------------------------------------------------------- |
| `cross-build-engine-unknown`           | The source or destination engine ID is unknown.                                  |
| `cross-build-ineligible`               | The match setup does not qualify for a trial.                                    |
| `cross-build-checkpoint-missing`       | The saved request or board checkpoint is missing or invalid.                     |
| `cross-build-rng-missing`              | The saved answer has no valid random-stream position.                            |
| `cross-build-ai-cuts-missing`          | The save has no AI cut schedule.                                                 |
| `cross-build-ai-cut-recorded`          | The schedule records an AI time cut.                                             |
| `cross-build-tail-unverified`          | The inputs after the checkpoint are not exactly one answer to its request.       |
| `cross-build-next-decision-unverified` | The replay could not verify its next decision after the saved answer and resync. |

`cross-build-already-tried` means this save did not get a new trial claim.
`cross-build-save-changed` means the original save changed or disappeared
before the destination could commit it (`save-changed` outside a trial).
`save-commit-failed` means storage could not commit a verified replay.
`running-elsewhere` means another tab is playing it. A successful saved resume
keeps the match ID, starts a new write attempt, and stores it separately from
the old page's writer. `game-resume` names the source attempt for the outcome;
lifecycle exits use the destination attempt. Replay uploads keep the match's
original upload identity when the save writer changes.
The trial does not send any checkpoint or input payload in analytics.
A failure also carries `exception`, the thrown class name only (the innermost Java
exception, or the JavaScript error name of a worker failure).
An engine crash (a Java exception, or a `RuntimeError`, `RangeError` or
`InternalError`) also carries `crash`, a name that stays the same for one cause across
matches and builds: the class and the first line of its message, with quoted text, addresses
and ids removed and every number written as `N`, or the first stack frame when there is no
message and the trace has one. It is at most 200 characters. It can hold engine words and a card's name, never
text the player typed.
The engine's AI decision limit (15 s) counts the decisions its engine
cut off at that limit in the current match: `game-complete` carries the count as
`ai_timeouts` for every browser game, and a failed match carries it as
`ai_timeouts` on `browser-lifecycle` and as an error-report tag when it is not
zero. A recovered match counts only the expiries after its replay; the failed
match's own `failed` event carries the earlier ones. A launch deck the
engine refuses ends the attempt with `failed`, `reason=deck-rejected` and
`operation=start`; it sends no failure report. A start in a tab left on an older release, or refused by
the live engine as an older page, ends the same way with `reason=stale-release` and reloads the tab
(an engine refusal adds `kind=stale-page`; a page still refused after that reload ends with
`failed`, `reason=runtime`, `kind=stale-page` and offers Reload page); the reloaded page starts the same
setup as a new attempt that begins with `retry` and `reason=release-reload`. The attempt
and startup stages also carry bounded `warmup` (`none`, `partial`, `complete`,
or `failed`), aggregate `warmup_bytes`, and `warmup_duration_ms`.
`warmup_bytes` are requested bytes, which are not transferred bytes when browser
HTTP-cache transfer sizes are unavailable. The attempt
identity joins the local game start to its browser attempt. Startup failures remain
local and explicit. Events never include a decklist or GRE payload, and never a card name or browser error
text except in an engine crash's `crash` name.

Earlier releases also sent `engine_runtime` on browser-local `game-*`,
`turn-milestone`, `browser-lifecycle` and `game-recovery` events, as an error
report tag and in replay journal context (`engineRuntime`), and sent
`engine-runtime-selected` as each engine worker started, with `engine_runtime`
and `device_class`. The browser runs one engine, WasmGC, so the property could
only say `wasm` (or `cheerpj` before Wasm reached every browser); all of it is
gone. Before that, releases also sent `reason` and `wasm_share`, and
`engine-runtime-fallback` when a Wasm start moved to the other runtime.

`engine-unsupported` is sent once per page when a browser that cannot run the
engine is told to update: on Play (`GameSetupRoute`), in a match view such as a
challenge link (`GrePlay`), or when Draft, Sealed or a deck check would start
the engine. `capability` names the first missing feature (`worker`, `wasm`,
`wasm-gc`, `wasm-cast` or `subtle-crypto`; `wasm-cast` is iOS 18.4 or 18.5,
whose WebKit fails the engine's casts and is told to update iOS); the browser and OS
fields every event carries give their versions. `device_class` (`desktopBrowser` in
`client/src/engine/worker/browser-runtime.ts`) is `mobile` for
`navigator.userAgentData.mobile`, an Android, iPhone, iPad or iPod user agent,
or more than one touch point with a Macintosh user agent (iPadOS) or a coarse
primary pointer (an Android tablet asking for desktop sites); otherwise
`desktop`, including a touch laptop, whose primary pointer is fine.

A failed start restarts once on a fresh worker and module before the player
sees the stopped panel. The loading detail says “Starting again with a fresh engine…” while the task heading stays in place.
A slow download keeps its request. A `ceiling` deadline, an `idle` deadline
before `runtime-ready`, or a download the worker could not finish or verify
goes straight to the panel, since a restart downloads again from zero.
Nor does a `compile-timeout`: a fresh worker in the same browser compiles the
module just as slowly. The first failure sends
`auto-retry` with the same failure fields as `failed`, not `failed`, and its own
error report. The restart keeps the attempt and match ids; every
`browser-lifecycle` event it sends, `board-ready` and `cancelled` included,
carries `auto_retry=1`, and its own failure gets a second error report tagged
`auto_retry=1`. The game it starts carries `auto_retry=1` too, on `game-start`
and the events that take its fields. So `failed` means the player saw the panel,
each attempt has one terminal event, and `match-started` with `auto_retry=1`
counts starts that succeeded only on the restart.

An engine that dies in a running solo game also gets one automatic retry: a fresh
worker replays the save through the player's last answer. The crash sends
`auto-retry` with `last_stage=match-started`, its own error report and
`game-resume` `started` with `via=crash`; `resumed` or `failed` gives the result
(neither follows when the player leaves first). The game carries on: `game-start`,
`game-first-action` and `turn-10` are not sent again, and `game-complete`
measures from the original start. The rebuilt game's `match-started` carries
`reason=crash`. A retry that fails sends `failed`, as the player then sees the
stopped panel. The next retry needs a new answer first, also after a reload, so a
second crash at the same answer sends `failed` directly. A stalled engine, an
answer that timed out, a failed download, a friends' table and a game that is not
saved get no retry.

`failed`, `auto-retry` and `game-complete` carry `hidden_ms`, the total time the
page was hidden since the attempt began (a recovery or Play again begins a new
one), and `hidden`, whether it is hidden as the event is sent. A deadline that fired
in a hidden or frozen tab then reads apart from a stall in a visible one.

A solo browser match that starts (`match-started`) writes a marker to localStorage
with its attempt and match ids, game type, builds and start time.
`game-complete`, `left`, `cancelled` and `failed` clear it, as do starting
another game and leaving the match view before the match starts; `pagehide` marks
it gone. A started match the player navigates away from in the app keeps running
(the lobby offers to return to it), so its marker stays. A page load that finds a marker no open
page holds sends `lost` with that match's ids, `pagehide` (whether the old page
fired it), `engine_build`, `age_ms` since the
match started, `same_build` (its engine build is the current release's; absent
when the release manifest cannot be read), and `cause`:
`discarded` (`document.wasDiscarded`) or `reload` (navigation type `reload`) when
the tab's saved match config names the same attempt, `restored` for that config
under any other navigation, and `closed` when the tab has no such config, so a
new tab or window: the tab that ran the match closed. A marker its page did not
mark gone (a discard, a crash, a killed mobile tab, or a match still running in
another tab) is reported only if no open tab claims it on a BroadcastChannel
within 1.5 s. A frozen tab cannot answer, so its match can read `closed` and
later end with its own terminal event under the same `match_id`.
Solo liveness uses no Web Lock: a held lock keeps Chrome from freezing a hidden tab.
A start interrupted before its board is ready ends with `cancelled` instead.

The marker also keeps a small last-known note. `lost` sends it when present,
including for a page killed without `pagehide`. It describes the **old** page,
not the page that loads or rebuilds the game. Markers from older builds still
report `lost` without note fields. This covers local games, non-private puzzles,
friends' table pages and shared draft-pod duels. Private linked positions do not
write or report these notes.

An owned table's host already holds a browser lock for the table. A subsequent
load can report an unclean host loss only when that lock is no longer held. A
reopened host can delay the report until a later load; the note doesn't acquire a
lock or affect reopening. For guests and relay-owned hosts, a silent page may be
frozen or still hold the seat. They get `page-exit` and `left`, and can later get
`lost` if the old page fired `pagehide` and no newer note still shows a live
page in the same role and match. A page that takes a seat back updates that
ordering. Silent guest and relay-host markers expire
without a loss event. A seat takeover clears the old page's note if that page
receives it, without treating the takeover as a loss. None of these notes write
`game.vanished` or affect solo recovery. Table `lost` events omit `cause` because
they cannot tell a reload, a discard or a different tab from the solo save.

Each attempt has its own localStorage entry, so writing a note can't restore
another tab's cleared match. The note is written at match start, immediately
on visibility changes and on `pagehide`, and at most once per second when the
turn, decision, wait, engine command or settled battlefield zoom changes.
Ordinary frames and pinch moves do not request writes.
`note_age_ms` is time from the last write to the next page's loss check, not
time to the kill, which the browser doesn't report.

`page-exit` is sent while the match is past `board-ready` and has not completed,
been left or failed, when its page closes (`via=pagehide`) or becomes hidden
(`via=hidden`). A phone can kill a backgrounded tab without `pagehide`, so hiding
is the last signal such a page sends. It carries `hidden_ms`, `hidden` and the
match-exit fields below. A page sends at most five `hidden` and one
`pagehide` per match; tab switching never uses up the `pagehide`. It is not terminal: the player can come back, a reload can recover the
match, and the next page load still reports it `lost`. The tracker sends with
`keepalive`, so the request outlives the page.

The note and `page-exit` share `turn`, `waiting_on`, `idle_ms` (once the board
is ready), and:

- `hidden`, `hidden_ms`: whether the old page was hidden and its total hidden
  time during the attempt, at the sample.
- `visibility_age_ms`: time since its last visibility change (or since tracking
  started), at the sample.
- `zoomed`: the last settled battlefield zoom was above 1×.
- `page_age_ms`: time since the document's navigation began, at the sample.
- `working_on`: the executing worker command known to the page: `send` (process
  a game message), `save-image`, `advice`, `metadata`, `memory`,
  `random-position`, `other` or `none` (no tracked command executing).
  It doesn't guess what the rules engine does inside a command. A guest has no
  local engine; `none` doesn't describe work on the host. The WasmGC heap is
  browser-managed; no engine memory size is measured or sent.

`left` after `board-ready`, and `page-exit`, carry the same match-exit fields, so
pressing Leave and closing the tab compare directly:

- `turn`, and `had_first_action` (the match sent its first non-pass action).
- `waiting_on`: `engine` when the last message the page sent (a settings change
  included) has no frames back yet,
  `player` when a decision or priority is with the player, and `opponent`
  otherwise, while another seat (including an AI) acts. On a guest's page,
  `engine` means the page is still waiting for frames from the host.
- `idle_ms`: time since the page last sent a message, a settings change included
  (or since `board-ready`),
  in whole seconds, capped at one hour.
- `prompt`: with `waiting_on=player`, the view kind of the prompt family
  ([ADR-006](adr/006-family-owned-prompt-controls.md)) facing the player:
  `mulligan`, `attackers`, `blockers`, `assignDamage`, `payCosts`, `targets`,
  `selectN`, `castingOptions`, `cardNameInput`, `numericInput`, `search`,
  `group`, `order`, `distribution`, `replacement`, `optionalAction`,
  `openingHand` or `unsupported`; `priority` for plain priority with no prompt; `none` when the
  player is not the one deciding. Never prompt text, card names or amounts.

A solo match whose last event is `page-exit` with nothing after it was abandoned:
`via=pagehide` means the tab closed or navigated away; `via=hidden` means the
page was backgrounded and never came back. A match that ends with neither and
no terminal event stopped without warning: a crash, a tab killed while visible,
or a blocked tracker. Closing a tab usually sends `hidden` and then `pagehide`.
For a table, `page-exit` is about one page, not the end of the game or seat.
A player can rejoin on a new page, which has its own statistics `match_id`.

## Solo review and practice

`game-review` carries the original `match_id`, which `game-start` shares and has the format for.
The usual analytics filter applies. No move, deck, card, journal, seed or
error text is attached. Practice creates no second game in match analytics.

- `available` counts eligible matches per mount, including compact layouts.
  It measures access, not visibility. `help` counts opening the original
  timeline hint. `final-board` counts dismissing the result to inspect the
  table, including Escape. Neither counts as opening a historical position.
- `open` records entry via `timeline`, `history`, `menu` or `result`.
  `phase` is `live` or `finished` at entry. `ready`, `empty` or `failed`
  describes loading. `navigate` counts the first change of position per open.
  `close` returns directly from review to the original game or result.
- `practice-start`, `practice-ready`, `practice-failed`, `practice-timeout` and
  `practice-cancelled` carry the target `turn` and `choice` (`selected` or `previous`). Each settled attempt emits one outcome with
  `duration_ms`. Failures include a bounded recovery `reason`. Closing the
  tab or losing telemetry can leave unmatched starts.
- `practice-played` counts the first sent decision response after restore,
  including passing. It does not imply a different move. `practice-stopped`
  reports an engine failure after a successful restore. `practice-back`
  returns to the recorded choice. `practice-close` exits directly to the
  original. Hovering and subsequent decisions emit no review events.

## Board weight

Browser matches report how large the battlefield grew, so heavy boards and what
happens to their games can be counted before one fails. Once the board is ready,
the page counts the battlefield it already holds after each batch of engine
frames: no extra engine call and no new event. `game-complete`, and `left`,
`page-exit` and `failed` once the board was ready, carry:

- `peak_permanents`: the most permanents on the battlefield at once, all seats.
- `peak_tokens`: the most of them that were tokens at once.
- `peak_own_permanents`, `peak_own_tokens`: the same for the permanents the
  player controls. Each count is its own maximum, so the four need not come from
  one moment; `peak_permanents - peak_own_permanents` only approximates the
  opponents' share.
- `max_wait_ms`: the longest time from a response the player sent (an action or
  a prompt answer; a settings change is none) to the next decision put to them,
  or to the game's end: the engine's work and the AI's turn, not the player's
  thinking time. A hidden tab can stretch it; `hidden_ms` says how long it was hidden.
- `slow_waits`: how many of those waits took 10 s or more.

`busy-wait` carries `permanents` and `tokens`, the battlefield as the long engine
step ended, so slow steps pair with the board they ran on. `page-exit` and the
`lost` note carry `permanents` (current) and `peak_permanents` from the board the
page already counted. A missing field is not zero.

Same-tab recovery starts a fresh attempt with `retry` and `reason=recovery`,
then reports the ordinary startup, match-started and board-ready stages.
Cancelling recovery reports `cancelled`; the failed attempt keeps its own terminal event.

Each browser launch has its own `attempt_id` and each game its own `match_id`.
Cancellation, startup failure, runtime failure and completion are separate outcomes. A match whose page goes away mid-game is
reported `lost` on the next page load of the same browser, so a page close the
player never returns from, a tracker block, or loss of connectivity can still
leave a launch without a terminal event. That is an unknown interruption, not a
known failure.

A prepared bug form has one UUID `report_id`, which may be reused while its
page context remains mounted. Primary opens send that value in the
`bug-report-opened` event, and every form URL carries it in hidden parameters
together with `device_id`, `account_id`, `match_id`, `deck_id`, `release`, `source`,
and `traffic` when available. Bounded connection-close context stays on the
analytics event. Form opening and submission are independent records; support
investigation treats the analytics join by `report_id` as authoritative.

## Entry split

From 2026-12-10, new desktop devices were split between the home page (`control`) and a deck box that played a pasted list directly (`deck-box`, sent as `entry_variant` on `visit-start`); neither arm differed significantly, and `control` was kept as the only entry.

## Landing or Play

`/` shows the landing only to a browser that has not yet picked a deck or started a game. A
returning player who opens `/` is moved to Play before anything is reported, so both the pageview
and `entry_path` on `visit-start` say `/play/game`. Landing visits have `entry_path = /`, and
direct Play visits `entry_path = /play/game`; opening Home and opening a
Play link look the same there. Before this change `/` also counted returning players.

## Event migration

The event names below are the contract for comparing dashboards across client
revisions. A removed event has no live caller, so its absence is not a
zero count.

| Historical event                    | Disposition                      | Current caller                                                                        | Product question                                                    |
| ----------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `deck-paste`                        | Keep                             | The paste box when a list opens as a deck                                             | Does pasted-deck import reach a usable deck?                        |
| `deck-import-rejected`              | New                              | The paste box when it refuses a list                                                  | Why does pasted-deck import fail?                                   |
| `deck-link-pasted`                  | New                              | The paste box when a link is pasted instead of a list                                 | Which deck sites do players want to import from?                    |
| `deck-box-ready-made`               | Remove                           | The deck box, removed with the entry split                                            | Do visitors without a deck list start a game from the box?          |
| `format-select`                     | Remove                           | Format remains on `game-start` and `deck-saved`                                       | Which formats produce saved decks and launched games?               |
| `game-start`                        | Keep                             | `GameAnalytics.gameStarted` after match creation                                      | Which player matches launch?                                        |
| `game-start-failed`                 | Remove                           | Browser failures use `browser-lifecycle` and diagnostic reports                       | Why does local startup fail?                                        |
| `engine-runtime-selected`           | Remove                           | One engine runtime; `engine-unsupported` keeps `device_class`                         | Which device class starts each worker?                              |
| `engine-unsupported`                | New                              | `GameSetupRoute`, `GrePlay` or an engine start when the browser cannot run the engine | How many players need a newer browser?                              |
| `game-complete`                     | Keep                             | `GameAnalytics.gameEnded` on terminal state                                           | Which player matches finish, and how?                               |
| `copy-check`                        | New                              | `checkLastCopy` after a copied game was played to its end                             | Does a copy of the engine carry its game on?                        |
| `game-concede`, `game-left`         | Remove                           | Local lifecycle reports explicit leave                                                | Where do players leave active matches?                              |
| `prompt-response`                   | Replace with `game-first-action` | `GameAnalytics.actionSent` after the first sent non-pass action                       | Does a player progress from connection to actual play?              |
| `turn-milestone`                    | Replace with `turn-10`           | `GameAnalytics.turnReached` at turn 10                                                | How many games get properly under way, and do those players return? |
| `login`                             | Keep                             | `LoginPage` after code verification                                                   | Does passwordless login succeed, and why does it fail?              |
| `challenge-opened`                  | Restore for browser links        | `BrowserChallenge` on opening a curated link                                          | Which challenge attempts open?                                      |
| `challenge-first-action`            | Restore for browser links        | `GameAnalytics.actionSent` after the first non-pass action                            | Which opened challenges reach interaction?                          |
| `challenge-stack-opened`            | Remove                           | The duplicate challenge action seam was removed                                       | Which challenge attempts exercise the stack interaction?            |
| `spectator-start`                   | Remove                           | The landing plays saved games                                                         | Historical live spectator launches                                  |
| `spectator-complete`                | Remove                           | The landing plays saved games                                                         | Historical live spectator outcomes                                  |
| `visit-start`                       | New                              | `main.ts` once per document load                                                      | How many visits come from new devices, and where do they land?      |
| `setup-deck-selected`               | New                              | `GameSetup` on a deck pick, Play in Decks                                             | Which deck sources do players start from?                           |
| `deck-import-opened`                | New                              | The Play and Decks import controls and the Playtest paste field                                     | How often is deck import opened, and from where?                    |
| `journey-attempt`, `journey-result` | Remove                           | Startup and readiness use `browser-lifecycle`                                         | Historical launch, reconnect and action-response timings            |
| `journey-disconnected`              | Remove                           | A browser match ends through `failed`, `left` or `game-complete`                      | Historical unexpected connection losses                             |

`game-first-action` excludes pass-priority actions, spectators, and puzzles.
`turn-10` excludes puzzles too, and a friends' table sends it for each player still in the game. Join it to
`game-start` by `attempt_id` for the game's `match_id`, deck, type, device and release; its smoke tag is the
event's `tag`. The browser remembers its latest game that reached turn 10, so a reload in that turn does not send
it again. Earlier releases sent `turn-milestone` with the start fields and `turn` 1, 5, 10 or 20 instead. A
missing turn 1, 5 or 20 after that says nothing about games: use `game-first-action`, or `turn` of
`game-complete`.
The in-page deduplication state of the other events resets after a full reload, so match-level
engagement analysis counts distinct `match_id` values rather than raw events.

## Journey health

Browser startup, readiness and recovery use `browser-lifecycle` and
`game-recovery`. No in-match latency or connection-loss event is sent: the
browser engine's match ends through `failed`, `left` or `game-complete`.

`Server-Timing: app;dur=<milliseconds>` measures HTTP route processing before
response transfer. `X-Backend-Release` identifies the backend independently of
the frontend release. Missing measurements and older releases are unavailable,
not zero.

Production operator checks enter with `?traffic=smoke`; this marks only that
tab's session storage and persists across navigation. The analytics filter removes query parameters from
pageview URLs and excludes untaggable Core Web Vitals from these smoke sessions.
The production smoke after each release ([CI](ci.md)) enters this way and also
blocks the analytics host, browser error reports and replay uploads, so its guest
game sends no events, reports or journals. Any other session entered this way
still sends browser error reports; each carries the tag `traffic: smoke`
(`production` otherwise), so counts of player errors can leave them out.

Browser engine failures attach a payload-free diagnostic snapshot to the error
report and match journal. A 32-entry command buffer stays in page
memory during play: enqueue/start/reply/error, command ID, operation, elapsed
worker-relative time and numeric input type/state/response IDs. The latest delivered output
keeps numeric type/state/message IDs and arrival time. No diagnostic events are
uploaded during healthy play, apart from the contained card fault below.

When the engine cannot list one card's spells or activated abilities, it leaves
that card's actions out and the game goes on. The page then sends one warning,
`Contained card fault`, tagged `failure_category: contained-fault`, the
card's printed name (`card`), which listing failed (`listing`), the Java exception
class (`exception_class`) and the match. The exception message is not sent. Each card
reports once per match, and these warnings have their own ten-report page budget, so
they never crowd out the diagnostics below.

The same warning with an `exception_class` ending in `UnansweredInputException` means that Forge
asked something no client can answer. `listing` is then the name of Forge's input. The engine
declined it for the player, or ended the game when declining was not possible.

Before retiring a failed worker, the host asks the worker for one engine snapshot, which it
reads from the module's synchronous `failureDiagnostic()` outside the serialized command
queue, and waits at most one second. It includes receive
elapsed time, explicit lock/action/horizon/coordinator/delivery phase markers,
time in the current phase and JVM heap totals. Thread introspection is not used
because the browser runtime cannot provide reliable stacks or thread states.
GRE payloads, card names and decks are excluded. An unanswered or unsupported snapshot is
explicitly marked timed-out or unavailable; it cannot postpone retirement
indefinitely. When an uncaught error stopped the worker, the snapshot also carries `crashStack`:
the frames the browser kept for it (the first 30 and the last 15), without the error's message or
URL paths. A phase marker is a failure-time scope observation, not a progress timeline or
proof that a particular wait caused the failure. Existing replay retention,
operator access and error-report budgets apply.

Terminal browser reports additionally identify the innermost Java exception and
its first stack frame, so different causes do not share a generic termination
fingerprint. Numeric card projection context (group ID, field and value) is
included when available. The worker's runtime loader version accompanies the browser
and OS tags every report carries and the existing engine/frontend build identities.
The full user agent and exception messages are not copied into these diagnostic
fields; only an engine crash's `crash` name keeps its normalized message. Version claims are the browser's advertised versions and the selected
loader channel, not independently verified runtime builds. Existing once-per-attempt
deduplication and the three-report page budget remain unchanged.

Caught frame failures retain their original exception and distinguish transport,
decoding and state application. Generic browser reports inherit the active
match, execution and known build identities at capture time; leaving the match
clears that scope. A frame-source error without an exception remains a message
rather than receiving a fabricated stack.

Unexpected API failures include only a generated route template, method when
known, status and validated backend release. Response decoding reports omit
response values and validation messages. Expected authentication and validation responses remain routine. These additional diagnostic
reports share a ten-report page budget and deduplicate owned exception objects.

Browser replay delivery reports only a match journal it gives up on, and only
when the last cause is one the product can fix: a collection, payload or
acknowledgement failure, or a server error or unexpected refusal. A failure a
later retry recovers and a loss to the network are not reported. A long-lived
tab counts each retired journal it drops or lets expire; that journal reports
only when its last attempt failed for one of the causes above. Each
cause reports once per page load, not once per match. Delivery never blocks
play. Later gameplay reports can include the latest upload state and
acknowledged sequence. Busy uploads are not failures; a successful retry clears
the failure state. Delivery acknowledgements establish
only the uploaded prefix, not a complete or reproducible game.

### Home Screen installation

`visit-start` and `game-start` carry `display_mode` and the OS. These events
follow an installation:

- `install-guide-open`: a player asked to install and got the written steps, always on iPhone and
  on Android when Chrome's install window is not available. It measures interest only.
- `install-prompt`: a player answered Chrome's install window on Android. `outcome` is `accepted`
  or `dismissed`. A window left unanswered sends nothing.
- `app-installed`: Chrome on Android installed the app. Safari reports no installation, and
  desktop Chrome's is not counted.

`source` says where the player asked: `menu`, `four-player-setup` or `after-game`. The last is the
one-time suggestion after leaving a playable puzzle, finishing a game or reaching turn 3. It waits for
a lobby without a save to resume. `app-installed` takes the last request on that page, or `browser`
when there was none and the player used Chrome's own menu. A Home Screen launch on iPhone can have
a different device ID from the Safari visit.
