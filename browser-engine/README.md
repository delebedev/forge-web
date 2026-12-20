# Browser engine

This directory builds the pinned Forge engine, with Leyline's protocol layer, for
the browser: a WasmGC module compiled with TeaVM that the page runs in one Web
Worker, the card catalog and its indexes, and the release manifest. The page's
side (worker host, recycling, recovery) is `client/src/engine/worker/`; where it sits in
the data flow is [`docs/architecture.md`](../docs/architecture.md). There is one
runtime; a browser without WasmGC and exnref exception handling (`try_table`) is
told to update before Play starts (`browserPreflight` in
`client/src/engine/worker/browser-support.ts`).

Browser-local gameplay needs no server match slot, gameplay API request, or
WebSocket; the product shell, release assets, and card art still load over HTTP.
The build contains the complete Forge card-script catalog, tokens and editions.
Decks arrive as Forge decklists with main and sideboard entries. The catalog is
installed once per worker and card definitions are loaded on demand. A worker
serves at most five game starts; the next start, or the first start after a
runtime failure, replaces it, so repeated games do not accumulate. A start
whose deck is rejected does not count. Current desktop Chrome is the
qualification target; Edge is best-effort.

## Release manifest

`bun run browser:assets` writes schema-2 `client/public/browser-engine/release.json`, which
`release:build` ships. It maps each logical file to a content-addressed URL and
lists the same-origin startup set: the worker, the Wasm module and its loader,
and the selected catalog files. The lobby and worker read only this manifest,
and every file is checked for size and SHA-256 before use.

`runtimes.wasm` names the worker script and startup set:
`{ "wasm": { "worker": "web/engine-wasm-worker.js", "startupAssets": [...],
"module": "wasm/engine-wasm.wasm.br", "loader": "wasm/engine-wasm-runtime.js" } }`;
the top-level `startupAssets` is the same set. The module and its loader come
from `browser-engine/build/wasm/`, as the same build compiled them, and the
build fails without them. A manifest without a `wasm` entry fails the start
with a retryable error.

On supported browsers the signed-in play lobby downloads the startup set at
bounded concurrency. Save-Data suppresses this warmup; its failures are
non-fatal and Play retries through ordinary HTTP caching.

The release ships every gzip file the build writes (the module, the image map
and the catalog's indexes) brotli-encoded instead, as `.br` at quality 11 with a
16 MB window (`browser-engine/tools/browser-release-objects.mjs`), and points the
catalog manifest's entries at them. The catalog archive and its inner
`cardsfolder.zip` are written with stored entries and ship the same way as
`catalog.zip.br`: one brotli stream over the stored archive is about a quarter
the size of per-entry deflate. A `.br` entry's `bytes` and `sha256`
describe the stored file, `contentBytes` and `contentSha256` the content.

Each asset is written twice: at its object URL, which the site serves, and at
`browser-engine/<path>`, where the publishers verify it before cutover.
`tools/release/check-release-assets.mjs` applies that verification to the
build in CI and before publishing.

Hosting: revalidate HTML and `release.json`; serve `/browser-engine/objects/` as
public, long-lived, immutable content, and `.wasm` as `application/wasm`. Serve
a `.br` object as stored, with `Content-Encoding: br`, `Vary: Accept-Encoding`
and its content's type (`docs/examples/nginx.conf`; Vite does the same in development
and preview), so the browser decodes it before the page or worker sees it. Keep
the objects of the current and the previous manifest, so stale tabs work
through one deployment. Roll back by atomically restoring the preceding
application root.

## Wasm worker contract

The Wasm worker is a classic Web Worker script at `web/engine-wasm-worker.js`,
compiled from `client/src/engine/worker/wasm-worker/engine-worker.ts` and what it
imports (`browser-engine/tools/browser-worker-source.mjs`). Its commands, with each
one's message, module export and answer, are the table in
`client/src/engine/worker/engine-commands.ts`, which the page's `BrowserEngine` is
typed from:

- Commands arrive as `{ type, id, ...args }` and run one at a time in order.
  Each command first posts `command-start` `{ id, type, queueDurationMs }`, then
  exactly one `reply` `{ id, result }` or `{ id, error }`. `heartbeat`
  `{ nonce }` and `failure-diagnostic` bypass the queue. Once `initialize` has
  installed the catalog, `metadata` sent while another command executes
  bypasses it too: it posts only its `reply`, so cards that appear during an AI
  turn are named before that turn's `send` resolves. A lookup still unanswered
  when that command ends gets its `command-start` then, and the next queued
  command waits for it. On an idle queue it runs as a queued command.
- `initialize` carries `protocol`, the page's message format (2: match
  messages as bytes). The worker refuses any other with a refresh error, so a
  page loaded before a release never misreads the new worker.
- Lifecycle events, in order: `worker-online` `{ runtimeReady, runtimeVersion }`
  as soon as the script runs; during `initialize`, `initializing`,
  `release-ready` `{ releaseId }`, `module-verified` once the module has
  arrived and passed its check, `module-compiling` `{ elapsedMs }` every 10 s
  while the browser compiles it, `runtime-ready` `{ compileMs }` once it is
  compiled and instantiated, `facade-ready`, `catalog-download-start`,
  `catalog-assets-ready`, then `initialized` with the catalog version that is
  also the reply's result. A failure before `runtime-ready` is reported as a
  module failure and after it as a catalog failure. `start` posts `started`
  with the launch result, or replies with `deckRejected` for an unplayable deck.
  Match traffic arrives as `frame` `{ matchId, payload }`, the payload a
  transferred `Uint8Array`, `closed`, and
  `match-error` for a failure outside a command.
- Files come only from the release manifest passed to `initialize`, each
  checked for size and SHA-256. The Wasm startup set lists the worker, the
  loader script, the module and every file needed before `initialized`. A
  `.br` file arrives decoded and is checked against the manifest's content size
  and hash; one that arrives still encoded fails, naming the missing
  `Content-Encoding: br`. The worker posts `module-progress`
  `{ loadedBytes, totalBytes }` in decoded bytes while the module downloads,
  and drops its reference to the module once it is loaded. The catalog files
  are handed to the module with `addFile` and removed after initialization.
- A download that fails on the network (the request, or its body mid-stream),
  receives no byte for 15 s (a stall: the worker aborts it), or answers 408,
  425, 429 or 5xx is fetched again after 1 s, then after 4 s, and the worker
  posts `asset-retry` `{ path, attempt, kind, status? }` each time. The third
  failure fails `initialize`; a third stall names it ("The game download
  stalled") and its `reply` carries `stalled: true`, so the host skips the
  automatic restart. Three stalls and their pauses take 50 s, inside the host's 60 s
  without download bytes. Other failures (404, size or hash) are not retried.
- Compiling and instantiating the verified module takes a few seconds, about
  20 s on a slow phone. A browser that compiles it with its optimizing tier
  only takes minutes: Firefox skips its fast tier where it judges tiering not
  worth it, for example on some phones, where the shipped module took about
  57 s on a fast desktop with that tier forced off. `initialize` passes
  `moduleCompileLimitMs` (4 minutes, `ENGINE_RUNTIME`); the worker uses the
  same value when a page from before the limit sends none. Each `module-compiling`
  restarts the host's 60 s deadline, past the download ceiling but never past
  the limit plus 15 s from `module-verified`, so a slow compile can finish
  while a worker that stops reporting still fails. The download ceiling and a
  recovery's 240 s budget do not count the compile's time. At the limit the worker
  fails `initialize` naming the browser as the cause; its `reply` carries
  `compileTimedOut: true`, which the host reports as failure kind
  `compile-timeout` and does not restart. The compile works from the verified
  buffer, not the response stream: streaming compilation would overlap it with
  the download, but would compile bytes before their hash is checked and could
  not survive the download's stall retries.
- `wasm-worker/engine-module.ts` is the one place that knows the module's own
  interface (summarized in its header). After a module trap every later
  command fails with the same cause. `failure-diagnostic` calls the module's
  synchronous `failureDiagnostic()` outside the queue.
- `start` carries the AI decision limit, `aiTimeoutSeconds` (15). Each time the
  engine cuts a decision off, the worker posts `ai-timeout`
  `{ decision, seconds, matchId }`, where `matchId` is the match `start` is
  launching, else the active one. The host counts only the expiries of its
  current attempt's match (see "AI limit" under the module interface).
- Timeouts: `initialize` has a 60 s deadline (`ENGINE_RUNTIME` in
  `client/src/engine/worker/browser-runtime.ts`). Every downloaded byte restarts it,
  and downloads may stretch `initialize` to 540 s, so the 60 s effectively
  counts from the end of the module download. A start that fails reports which
  deadline fired (`idle` or `ceiling`), the bytes it received and how long
  before the failure the last of them arrived (`downloadIdleMs`). Other commands
  have 60 s; `download-progress` events extend a command up to three times its
  budget, and each newer game
  state a `send` emits restarts its 60 s. Heartbeats go out every 10 s during a
  match and fail it after 60 s unanswered, and the board fails after 180 s
  without a new state while the player has nothing to do. Heartbeat replies
  need the worker's event loop, so the engine must yield to it at least every
  60 s, even when one AI decision takes 10 s or more. The Wasm module runs on
  the worker's own thread. It returns to its event loop once it has held it for
  100 ms, checked at each frame and each of the AI's deadline checks (see
  "Yielding" under the module interface); a stretch with neither still runs to
  its end, and a `failure-diagnostic` that arrives during it may be recorded as
  timed out. The parity gate fails a game that holds the event loop for more
  than 10 s. `failure-diagnostic` must answer within 1 s or is recorded as
  timed out.
- Busy marks: one resolution can run 15 to 60 s without a frame (a spell that
  makes 150 tokens). The module cannot yield inside it, but at most every 5 s it
  posts `busy` from probes at the start of `GameAction.changeZone`,
  `GameAction.checkStaticAbilities` and `ReplacementHandler.getReplacementList`
  (`src/wasmShim/README.md`). The page counts a mark as the pending
  heartbeat's answer and restarts the executing command's 60 s (not
  `initialize`'s) and the board's 180 s, until 300 s pass without a frame or
  reply; after that the marks stop counting, so an engine looping through a
  probe still fails on the ordinary deadlines. Marks spanning 15 s or more are
  reported, when the frame arrives, as `browser-lifecycle` stage `busy-wait`
  with the time from the first mark. The module build fails if a probe matches
  no method, so a Forge rename cannot drop one silently.
- A failed start, its one automatic restart and the recovery of a running game
  are the page's (`docs/architecture.md`, telemetry in `docs/analytics.md`).
  Before retiring a failed worker, the host asks for `failure-diagnostic`; the
  snapshot (receive phase and elapsed time, read without the match lock), or
  "unavailable" or "timed out" from a runtime that does not answer, travels
  only with a failure report and the replay journal.
- Worker recycling limits what accumulates between games; it is not a hard cap
  on the tab's memory.
- In a friends match, the host's worker runs both human seats and emits a separate GRE
  stream for each. The guest uses the seat 2 stream and loads no engine or catalog.
  The host keeps an ordered input journal for both seats in memory for the life of the match.
  The journal stops growing at its size limit while play continues.

## Wasm module interface

The `wasm` runtime ships two files: `engine-wasm.wasm` (served as
`engine-wasm.wasm.br` with `Content-Encoding: br`) and `engine-wasm-runtime.js`,
TeaVM's loader. The module is
`BrowserRuntime` compiled with TeaVM in strict mode; its exports mirror
`BrowserRuntime`'s facade methods.

Loading, once per worker:

```js
importScripts(runtimeUrl) // defines globalThis.TeaVM
const { exports: engine } = await TeaVM.wasmGC.load(moduleBytes) // Uint8Array; no URL fetch
engine.main([]) // starts the runtime; returns at once
engine.setListener((event, data) => { ... }, (matchId, seat, bytes) => { ... })
```

Call `main` first. The listeners may be set at any time before the first
command, because the engine emits events only while a command runs, so the
worker's order is correct and the reverse would be too.

`load` rejects when the browser cannot compile the module (no WasmGC, exnref
or string builtins), which is a module failure before `runtime-ready`.

Files: `engine.addFile(path, bytes)` writes a file into the module's in-memory
file system and returns nothing. `bytes` is an `Int8Array`, which the module
copies in bulk; any other typed array crosses one element at a time, which took
3.6 s per 16 MB in Firefox. `engine-module.ts` passes an `Int8Array` view of the
downloaded bytes. `engine.removeFile(path)`
deletes one. The worker adds the catalog archive, the index and the card-name list
under `/str/` and removes them after
`initialize`. The engine reads no other file and makes no network request.

Commands. Each returns a `Promise<string>` and takes the `BrowserRuntime`
method's arguments in the same order; `engine-commands.ts` lists them with the
arguments the worker passes. Worker protocol 3 carries the seat on frames and sends.
`initialize(archive, destination, index, sha256,
lazy, cardNames)` builds an index itself when its `index` or `cardNames` path
is empty. `receive` and `receiveSilently` take the client message as an
`Int8Array` (any other typed array is copied one element at a time). `receive` also takes the seat number.
`detachSeat(2)` detaches a guest so that a fresh bootstrap can reconnect to the same match. `aiTimeoutSeconds`
is a whole number, with 0 meaning Forge's default. No export
answers a JS boolean: `receive` answers where the match's random stream stood when
the message arrived (`"-1"` before the match seeds it), `receiveSilently` answers `"ok"` and `close`
answers `"closed"`, as `BrowserRuntime` does, and each answers `""` on failure.
A replay compares the position `receive` answers for the answer it rebuilds with the recorded one.
`start`'s last two arguments, `replayAiCuts` and `aiCuts` (comma-separated check numbers), replay a
recorded match's AI cuts: until `liveAiClock()`, the AI is cut exactly there and the clock is not read.
`liveAiClock()` hands the AI back to the clock and answers `"unrepeatable"` when the replay reached an AI
wait the cuts do not record, `"ok"` otherwise. `randomPosition()` answers the stream's position now.
`start` also accepts
a `humanVsHuman` flag for two-human Constructed and Commander matches and
the game type `ai-vs-ai`, in which both seats are AI players and the connected
client only watches. The product does not offer it; the Node harness
(`bun run engine:wasm-play`) and the parity gate use it, and such a match sends no `result` and ends with its
`MatchCompleted` frame. `memory()` and `failureDiagnostic()` answer
`heapUsed`, `heapTotal` and `heapMax` as `null`: the JS engine owns the
module's heap and the module cannot measure it, so the host measures memory
itself. `loadedCards` is real. Results
and failures match the JVM: a failed command emits `error` with the stack
trace and resolves to `""`. A promise rejects only when the module itself
fails (a trap such as `RuntimeError`), and the worker treats that as a
runtime failure. Send one command at a time; the worker's queue already does.
The exception is `metadata`, which the worker may call while a `receive` is
still pending. It reads the catalog, and may load cards into it lazily. That is
safe because TeaVM threads switch only where a call suspends, and those lazy
writes sit behind monitors a suspended `receive` does not hold. A change that
suspends inside them, or iterates those maps across a suspension, breaks this.
`failureDiagnostic()` is synchronous and returns the snapshot JSON the worker posts as `failure-diagnostic`. The worker calls it from the
`failure-diagnostic` handler, outside the queue. The module also exports a
synchronous `semanticsCanary()`, which only the parity gate calls (the worker
does not); it loads every card. The gate's AI replay check also calls `scaleAiClock(factor)`, which makes
the AI's clock run `factor` times as fast, as on a slower device. The gate also calls `monitorCanary()`, a
promise of the monitor hand-off report, and `stallNextAiCheck(ms)`, which makes
the AI's next deadline check sleep that long, once.

`setListener(events, frames)` takes two listeners, as `BrowserCallbacks` on the
JVM does. `frames(matchId, seat, bytes)` receives each frame as a fresh `Int8Array`;
`events(event, data)` receives the rest, both strings: `resources-installed`,
`card-database-ready`, `catalog-ready`, `materialized-cards`, `replay-step`, `closed`, `result`, `match-error` and `error`. Two are new:
`ai-timeout` (JSON `{ "decision": kind, "seconds": limit }`), once per
expired AI decision, see the AI limit below; `ai-cut` (the number of the AI check the clock cut off,
which a host saves and passes back to `start` to replay the match); and `busy` (empty), at most every
5 s while a long step runs, also in the middle of a command (Busy marks above).

Yielding. Every command runs on its own cooperative engine thread, and its
promise resolves in a later task. A thread returns to the event loop whenever
it waits: the game thread at each human prompt, the receiving thread while the
game thread works. A thread that works also returns to the event loop once the
module has held it for 100 ms (by the monotonic clock), checked at every
`frame` it emits and at every deadline check of Forge's AI, which the AI makes
between candidate evaluations. TeaVM's own `Thread.yield` is not enough: it
switches only on every 30th call and only when `Date.now()` is 100 ms past the
thread's last switch, and AI-vs-AI games were seen holding the event loop for
35 to 188 s. The shim redirects both calls (`src/wasmShim/README.md`).

AI limit. Forge keeps one deadline per AI decision and its AI checks the clock
against it at many points, returning what it has once the deadline passes. That
works the same in the module, although a future runs inline on the thread that
asks for its result: the timed wait never fires, but the AI cuts itself off.
`BrowserRuntime` registers Forge's expiry listener and emits `ai-timeout` for
each decision that reached its limit, for a match started with
`aiTimeoutSeconds` above 0. A stretch with no
deadline check (outside the AI, or in AI code that does not check) still runs to
its end.

## Build

Bootstrap normally with `bun run bootstrap`; Leyline and this build both use
Java 21. `bun run browser:assets` (Gradle's `browserAssets`) builds everything
the browser loads under `client/public/browser-engine/`: the catalog and its indexes,
the Wasm module, the worker and the release manifest. `release:build` and Web
CI run the same command.
This directory is a standalone Gradle build over the Leyline composite build;
run its tasks with `./leyline/gradlew -p browser-engine <task>`. JVM tests run
with `./leyline/gradlew -p browser-engine check`.

| Package                     | Owns                                                          |
| --------------------------- | ------------------------------------------------------------- |
| `forge.web.browser.runtime` | Worker facade, event callbacks, diagnostics and card metadata |
| `forge.web.browser.cards`   | Card projection, Web decklists and deck validation            |
| `forge.web.browser.limited` | Draft, sealed and print sheets                                |
| `forge.web.browser.catalog` | Build-time catalog and card index generators                  |

Generated catalog and module files are ignored by Git. Every class path of this
build, tests included, leaves out server and database dependencies, Forge
persistence and download helpers, and compile-time annotations
(`pruneForBrowser` in `build.gradle.kts`), without removing card rules. The JVM build of `BrowserRuntime` stays: the parity gate
records every game on it.

### Module build and parity gate

```sh
bun run engine:wasm                          # build/wasm/: module, gzip copy, loader
bun run engine:wasm-play -- --ai-limit 600   # one AI-vs-AI game through the exports, in Node
bun run engine:wasm-parity                   # the parity gate: the module must play as the JVM does
bun run engine:wasm-parity-wide -- --seed 2  # the wide run: seeded games from every deck and puzzle, local or nightly
```

The wide run widens the gate's games rather than its checks. Most module faults
so far were a class-library or compiled path that only some game reaches, so it
draws seeded AI-vs-AI and scripted-seat games over every deck, plus puzzles
played to the end (`browser-engine/tools/wasm-parity-matrix.ts`; the same seed writes
the same matrix), and runs the parity gate on them with
`-PwasmParityKeepGoing=true`, which skips a game the JVM itself cannot start or
finish (`jvm/skipped.tsv`). It also records the matrix on the JVM a second time
(`wasmParityControl`): a game whose two JVM recordings differ is the JVM's own
nondeterminism and proves nothing about the module. The report,
`build/wasm-parity/wide.md`, sorts each game, and the canary, monitor and
limited reports, into `pass`, `module` (the JVM
played it the same twice and the module did not) or `jvm-flaky`, and the run
fails on any `module` game; `--report-only` re-sorts the last run's verdicts
without playing. To replay one game alone, copy its row into a file
and pass `-PwasmParityGames=<file>` to the gate. It is not a per-PR check or a
release gate, but dispatch it before shipping a TeaVM, optimisation-level or Wasm
runtime change ([CI](../docs/ci.md#nightly-wide-wasm-parity)).

The parity gate plays every game of `wasm-parity/games.tsv` on the JVM
through `BrowserRuntime`, with Leyline's scripted seat answering seat 1 in
constructed games, and journals the messages it sends. Node then replays those
messages into the module, which must send the same frames byte for byte. The
replay sends an answer once the module has emitted the prompt it answers, not
after the journal's frame count, which counts the JVM's deliveries: its threads
can split one delivery the module sends as one frame. A stalled game names the
message it was waiting to send. Web CI uploads a failed gate's recordings as
the `wasm-parity-recordings` artifact. The
gate prints the first frame that still differs after Leyline's
`catalog-parity` normalization, around its first differing line; a game whose
frames differ only in what that normalization hides still fails. Both sides also generate one sealed pool and one whole draft,
which must match answer for answer, and a canary report (Java exceptions as
the module implements them, card names folded without accents, a decklist
typed without accents), which must match line for line, and a monitor report
(a thread blocked on a held `synchronized` monitor enters it once released, with
an interrupt it received meanwhile still pending), which must match too. The gate also starts every puzzle in `e2e/fixtures`, `client/public/challenges` and `leyline/data/puzzles`, the ones the browser journeys and the bundled challenges start, and plays each up to its first prompt for seat 1; those frames must match too. The AI limit is
600 s on both sides, far past any decision, and any `ai-timeout` fails the game.
`wasmParity` also runs the AI replay check (`bun run engine:wasm-ai-replay`,
`browser-engine/tools/wasm-ai-replay.ts`): one AI-vs-AI game is played to turn 20 on the AI's real clock and
on one running many times as fast, and the two must differ. Each recording is then replayed with its own
cuts on the other clock and must send the same frames. `--without-cuts`, a manual check outside the gate,
replays without them and must fail.
One `ai-limit` row instead plays an AI-vs-AI game at a 1 s limit on each side
on its own; each side must report an `ai-timeout` and play 20 more frames. A
`late-ai` row is a puzzle the JVM records as usual; the module replays it with
its first AI decision held 16 s, past Leyline's 15 s priority wait, so the AI
answers after the player's receive has returned and its updates reach the page
only from Leyline's delivery thread. The frames must still match. The
replay prints, per game, the longest time the module held the event loop
without yielding, and fails a game over 10 s, or over the limit in the row's
optional sixth column. `puzzle-crowded-attack` uses one to cover the yield at the
AI's deadline checks: its one long AI decision emits no frame, so without that
yield it holds the loop about 4 s, past its 2 s limit, and with it 0.1 to 0.4 s. `-PwasmParityGames=<file>` runs another
matrix. `-PwasmReflectionExclude=<class>` builds a module with one class left
out of the reflection list, into `build/wasm-control` (never the shipped
`build/wasm`); the gate must then fail, which is its negative control. Leave out `forge.game.GameState`, whose `applyGameOnThread` starts
every puzzle. A class from one of Forge's reflection tables, or an EventBus
subscriber, fails the build itself (`ReflectedClasses`), so it makes no gate control.
The module writes Leyline's slf4j warnings to `console.log` and its slf4j
errors to `console.error` (Forge's tinylog writes both to `console.log`); a warning on `console.error` fails the
game it arrived in.

Web CI's `Browser runtime checks` job runs the gate on every full-scope run
(`docs/ci.md`). The negative control needs a second compile
and is run by hand when the reflection list or the gate changes.

The gate builds and indexes the catalog itself and compiles the module. Web CI
reuses a stored pass, and the build's module and catalog, when none of their
inputs changed (`docs/ci.md`, "Engine cache"); a change to this build that
reads a new input adds it to `tools/ci/engine-cache.mjs`.

`wasmModule` compiles `forge.web.wasm.WasmEngine` (`src/wasm`) and everything
it reaches with TeaVM 0.17.1 from Maven Central into `build/wasm/`:
`engine-wasm.wasm`, `engine-wasm.wasm.gz` (which the release re-encodes) and
`engine-wasm-runtime.js`. The release build picks them up from there. The
build is strict, with cooperative threads, and any compiler diagnostic fails
it. `src/wasmShim/README.md` lists every class-library replacement with its
reason, as well as the transformer and the reflection list. Forge creates
classes by reflection from five tables: effects (`ApiType`), AI policies
(`SpellApiToAi`), triggers (`TriggerType`), replacements (`ReplacementType`) and
keywords (`Keyword`). The build reads each table's class literals, keeps every
class's constructor reachable by reflection whatever order Leyline's calls reach
them in, and fails naming any class whose constructor the module cannot reach
by reflection. It checks every EventBus subscriber the engine registers the
same way (`ReflectedClasses`), and prints what it kept
(`teavm: reflected classes kept: ...`). A named member read by reflection
(`StaticData`'s print sheets, `GameState.applyGameOnThread`, the copilot
snapshot's fields) is not checked: one missing fails at run time.

Every module build ends with `wasmLicenses`, the license inventory check.
`WasmCompile` lists the classes TeaVM compiled (`engine-wasm.wasm.classes.txt`),
the check traces each to the class-path entry that supplied it (or, for a JDK
class TeaVM's class library lacks, to the building JDK), and it fails
when a library has a class in the module but no row in `wasm-licenses.tsv`, or
a row names a library the module no longer holds. Its report,
`build/wasm-licenses.tsv`, adds versions and class counts. A Leyline pin or a
dependency bump that brings a new library into the module fails here until the
library has a row. The check reads only `wasm-licenses.tsv`; keeping the root
`NOTICE` in step with it is a manual step of the same change.

The optimization level is FULL: the engine runs in about 60% of SIMPLE's time
(the parity matrix replayed in Node: 126 s of play against 206 s). It costs
download size: 57.8 MB, 16.6 MB gzipped, against SIMPLE's 36.2 MB, 10.7 MB
gzipped, and about 2.5 minutes to compile against 1 (`-Xmx4g`, 4.5 GB peak
resident; it fits a 16 GB runner). `-PwasmOptimization=SIMPLE` builds the
smaller, slower module. At ADVANCED and FULL, TeaVM 0.17.1's nullness analysis
takes `null == x` (the null literal first) to mean `x` is never null anywhere
in the method, and drops `x == null` checks in other branches: Forge's
`CardProperty` then passed a null `Combat` to `isBlocking` and the module
trapped. `ShimTransformer.nullLiteralCompares` rewrites those comparisons to
`ifnull`/`ifnonnull`, which the analysis reads per branch; the canary's
`null-literal-first` line fails on a module built without it. The release has
no name section, which saves 18 MB raw and 3 MB gzipped; `-PwasmNames=true`
keeps function names for debugging.

The harness is checked on Node 26. Bun 1.3 cannot validate the module.

## Draft and sealed

The worker's `draft`, `draft-complete` and `sealed` commands exchange card names.
A draft keeps no session: each call replays `{set, seed, picks, catalogVersion}`
under a seeded Forge random generator, so a recycled or reloaded worker resumes
it with the same packs, bot picks and bot decks. The catalog carries draft
rankings for the offered sets. Boosters build each edition's print sheets on
demand instead of loading every card script.
