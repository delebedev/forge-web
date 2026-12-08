# Browser-local engine

The signed-in product can run the pinned Forge engine in one Web Worker through
the existing React game board. The engine has two runtimes: `cheerpj`, where
CheerpJ 4.3 supplies a Java 17 runtime, and `wasm`, the same engine compiled
ahead of time to WasmGC. Both workers speak one message protocol, so everything
above the worker is shared. See [Engine runtimes](#engine-runtimes).
Browser-local gameplay needs no server match slot, gameplay API request, or
WebSocket; the product shell, release assets, and card art still load over HTTP.

The build contains the complete Forge card-script catalog, tokens and editions.
Decks arrive as Forge decklists with main and sideboard entries. The catalog is
installed once per worker and card definitions are loaded on demand. A worker
serves at most five game starts; the next start, or the first start after a
runtime failure, replaces it so repeated games do not accumulate indefinitely.
A start whose deck is rejected does not count.

## Integrated alpha release

`bun run release:build` writes schema-2 `dist/browser-engine/release.json`.
It maps each logical file to a content-addressed URL and generates the exact
same-origin startup set from the worker metadata, classpath, and selected
catalog files. The lobby and worker consume that one manifest. Every file is
checked for size and SHA-256 before use.

`runtimes` names each runtime's worker script and startup set:
`{ "cheerpj": { "worker": "web/engine-worker.js", "startupAssets": [...] },
"wasm": { "worker": "web/engine-wasm-worker.js", "startupAssets": [...],
"module": "wasm/engine-wasm.wasm.gz", "loader": "wasm/engine-wasm-runtime.js" } }`. The
build writes the `wasm` entry only when the module and its loader script exist
(`browser-engine/build/wasm/` or `FORGE_WEB_WASM_ENGINE_DIR`). `release:build`
passes `--require-wasm`, which ships only `browser-engine/build/wasm/` and fails
when `FORGE_WEB_WASM_ENGINE_DIR` names another directory; that variable is for
`browser:assets` alone.
The field is additive within schema 2. The top-level `startupAssets` stays the
CheerpJ set, so a tab from the previous deployment ignores `runtimes` and keeps
working; a manifest without `runtimes` is read as CheerpJ only. A malformed or
unknown entry is ignored. `wasm` is optional.

On supported browsers, the signed-in play lobby downloads the selected
runtime's startup set at bounded concurrency. Save-Data suppresses automatic warmup. Failures remain non-fatal and Play retries through ordinary
HTTP caching. Hosted CheerpJ files stay lazy.
Reloading or leaving a game ends it.

All play runs in the browser engine; there is no server engine to fall back to.
A Wasm start falls back to CheerpJ in the same page; see below.
Unsupported browsers and failed engine startups show a retryable error. Roll
back by atomically restoring the preceding application root.

Current desktop Chrome is the qualification target. Edge remains best-effort
until its full qualification matrix has been run.

## Engine runtimes

Wasm runs for a share of desktop browsers fixed when the frontend is built, and
CheerpJ for the rest and as Wasm's fallback (`EngineRuntimePolicy` in
`src/engine/worker/browser-runtime.ts`). `VITE_ENGINE_WASM_SHARE` is an integer
from 0 to 100; unset means 100, so development and CI builds run Wasm wherever
it is supported. Any other value fails the build. A published release takes its
share from the publish workflow (`docs/ci.md`).

Unforced, a new worker runs Wasm only when all of these hold, in this order;
the first that fails names the CheerpJ `reason` in telemetry:

1. the manifest has a `wasm` entry (`no-entry`);
2. Wasm has not fallen back in this page session (`fallback`);
3. the browser validates a probe module using WasmGC and exnref exception
   handling (`try_table`) (`unsupported`);
4. the browser is on a desktop (`mobile`): phones and tablets run CheerpJ at any
   share, since Wasm has not been checked there. `navigator.userAgentData.mobile`,
   an Android, iPhone, iPad or iPod user agent, or more than one touch point
   with a Macintosh user agent (iPadOS) or a coarse primary pointer (an Android
   tablet asking for desktop sites) marks a phone or tablet. A touch laptop
   keeps a fine primary pointer and stays a desktop;
5. the browser's bucket is below the share (`holdback`). The bucket is an
   integer from 0 to 99 drawn once with `crypto.getRandomValues` and kept in the
   `forgeweb:engine-rollout-bucket` `localStorage` key, so a browser does not
   switch runtimes between visits and lowering the share from 30 to 10 keeps
   buckets 0 to 9 on Wasm. Share 100 draws no bucket and share 0 admits nobody;
   without storage the browser runs CheerpJ.

Otherwise it runs Wasm (`rollout`). The player is not told which runtime runs.

An internal override, not shown in the UI, forces either runtime:
`?engine-runtime=wasm|cheerpj` holds for the tab (`auto` clears it), and the
`forgeweb:engine-runtime` `localStorage` key holds for the device. A forced
runtime skips the capability check, the device rule and the share, on any
device, and never falls back (`reason` `forced`). A manifest without a
`wasm` entry still runs CheerpJ.

When Wasm fails before its worker answers `initialize` (the worker script does
not load, its manifest entry names a missing file, the module does not compile,
or the catalog does not install), the engine retries once on CheerpJ, and every
later worker in that page session is CheerpJ. The player sees the ordinary
startup status. A deck rejection is not a failure. A failure after Wasm started
keeps the usual failure and recovery flow; the second such failure in a page
session also switches later workers to CheerpJ, so one fault still recovers on
the runtime that ran the game and a repeated one stops costing games.
Telemetry is described in `docs/analytics.md`. Startup status copy names no
runtime, so the player reads the same text on either.

### Qualification

The engine journeys, the Browser Local checks and the benchmark run on any
browser and runtime through two environment variables:
`FORGE_WEB_ENGINE_BROWSER` (`chromium`, `firefox` or `webkit`) and
`FORGE_WEB_ENGINE_RUNTIME` (`cheerpj`, `wasm` or `auto`). A forced runtime is set
through the device override, and forcing Wasm without a `wasm` manifest entry
fails before any browser starts. For example,
`FORGE_WEB_ENGINE_BROWSER=firefox FORGE_WEB_ENGINE_RUNTIME=cheerpj bun run e2e engine`.
Without `FORGE_WEB_ENGINE_BROWSER` the journeys keep running in Chrome. The
same variable moves the Chromium suites (`auth`, `deck-import`, `forge-catalog`,
`gre`, `product`) to that browser.
`FORGE_WEB_ENGINE_DEVICE` (`iphone` or `ipad`; `engine:bench --device` for the
benchmark) plays the engine journeys with that device's viewport, touch and user agent; phones and tablets
choose CheerpJ, so pair it with `FORGE_WEB_ENGINE_RUNTIME=wasm` to try Wasm there.
Emulation proves layout and code paths, not a device's memory or speed.
A journey fails when its page started a worker of the other runtime than the
one expected: the forced runtime; CheerpJ under `FORGE_WEB_ENGINE_DEVICE`; or
Wasm when nothing is forced, the build's share is 100 and the release ships it. A Wasm start that falls back would
otherwise pass on CheerpJ. Journeys that choose their own runtime or provoke the
fallback carry the `@own-runtime` tag (`e2e/support/engine-runtime.ts`). Each
runtime's failure journeys force their runtime, so both keep that coverage
whatever the default is.
`docs/ci.md` describes the manual CI workflow and `docs/local-iteration.md` the
benchmark.

### Wasm worker contract

The Wasm worker is a classic Web Worker script at `web/engine-wasm-worker.js`
that speaks the protocol in `worker/engine-worker-common.js`:

- Commands arrive as `{ type, id, ...args }` and run one at a time in order.
  Each command first posts `command-start` `{ id, type, queueDurationMs }`, then
  exactly one `reply` `{ id, result }` or `{ id, error }`. `heartbeat`
  `{ nonce }`, `failure-diagnostic` and `warmup` bypass the queue.
- Lifecycle events, in order: `worker-online` `{ runtimeReady, runtimeVersion }`
  as soon as the script runs; during `initialize`, `initializing`,
  `release-ready` `{ releaseId }`, `runtime-ready` once the module is compiled
  and instantiated, `facade-ready`, `catalog-download-start`,
  `catalog-assets-ready`, then `initialized` with the catalog version that is
  also the reply's result. A failure before `runtime-ready` is reported as a
  module failure and after it as a catalog failure. `start` posts `started`
  with the launch result, or replies with `deckRejected` for an unplayable deck.
  Match traffic arrives as `frame` `{ matchId, payload }`, `closed`, and
  `match-error` for a failure outside a command.
- Files come only from the release manifest passed to `initialize`, each
  checked for size and SHA-256. The Wasm startup set lists the worker, the
  loader script, the module and every file needed before `initialized`. The
  module ships gzip-compressed: the worker checks the stored bytes, posts
  `module-progress` `{ loadedBytes, totalBytes }` while it downloads, inflates
  it with `DecompressionStream` into one buffer of the manifest's content size,
  and drops the compressed bytes before loading it, so it holds at most the
  compressed module and one uncompressed copy. The catalog files are handed to
  the module with `addFile` and removed after initialization, as CheerpJ does
  with its string files.
- `engine-wasm-adapter.js` is the one place that knows the module's own
  interface (summarized in its header), and maps it onto the facade CheerpJ's
  `BrowserRuntime` exposes. After a module trap every later command fails with
  the same cause. `failure-diagnostic` calls the module's synchronous
  `failureDiagnostic()` outside the queue. The worker scripts share
  `engine-worker-common.js`; the release joins each worker's parts into one
  classic script (`scripts/build/browser-worker-source.mjs`).
- `start` carries the runtime's AI decision limit, `aiTimeoutSeconds` (15 for
  Wasm, absent for CheerpJ). Each time the engine cuts a decision off, the
  worker posts `ai-timeout` `{ decision, seconds, matchId }`, where `matchId` is
  the match `start` is launching, else the active one. The host counts only the
  expiries of its current attempt's match. A match started without a limit (CheerpJ)
  runs at Forge's default and reports no expiries (see "AI limit" under the module
  interface).
- Timeouts: `initialize` has the runtime's own deadline (`ENGINE_RUNTIMES` in
  `src/engine/worker/browser-runtime.ts`): 180 s for CheerpJ and, provisionally,
  60 s for Wasm, so a hung Wasm start falls back quickly. The Wasm figure will be
  tuned from measured start times. Every downloaded byte restarts the deadline,
  and Wasm downloads may stretch `initialize` to 540 s, CheerpJ's ceiling, so the
  60 s effectively counts from the end of the module download. Other commands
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
  than 10 s.
  `failure-diagnostic` must answer within 1 s or is recorded as timed out.

### Wasm module interface

The `wasm` runtime ships two files: `engine-wasm.wasm` (served as
`engine-wasm.wasm.gz`, so the worker decompresses it after the size and SHA-256
check) and `engine-wasm-runtime.js`, TeaVM's loader. The module is
`BrowserRuntime` compiled with TeaVM in strict mode; its exports mirror the
CheerpJ facade, so the worker's `dispatch` stays the same apart from loading.

Loading, once per worker:

```js
importScripts(runtimeUrl)                        // defines globalThis.TeaVM
const { exports: engine } = await TeaVM.wasmGC.load(moduleBytes) // Uint8Array; no URL fetch
engine.main([])                                  // starts the runtime; returns at once
engine.setListener((event, data) => { ... })     // both strings
```

Call `main` first. The listener may be set at any time before the first
command, because the engine emits events only while a command runs, so the
adapter's order is correct and the reverse would be too.

`load` rejects when the browser cannot compile the module (no WasmGC, exnref
or string builtins), which is a module failure before `runtime-ready`.

Files: `engine.addFile(path, bytes)` writes a file into the module's in-memory
file system and returns nothing. `bytes` is a string of one char per byte (0 to
255), not a `Uint8Array`: the module copies a string in one go through the JS
string builtins, but reads a typed array one element at a time, which took
3.6 s per 16 MB in Firefox. The adapter converts. `engine.removeFile(path)`
deletes one. The worker adds the catalog archive, the index and the card-name list
under `/str/`, as the CheerpJ worker does, and removes them after
`initialize`. The engine reads no other file and makes no network request.

Commands. Each returns a `Promise<string>` and takes the CheerpJ method's
arguments in the same order: `initialize(archive, destination)`,
`initializeIndexed(archive, destination, index, sha256, lazy)`,
`initializeWithCardNames(archive, destination, index, sha256, lazy, cardNames)`,
`start(deck1, deck2, seed, matchId, gameType, puzzleId, puzzleText,
aiTimeoutSeconds)`, `receive(payload)`, `receiveSilently(payload)`,
`metadata(ids)`, `decklist(text, gameType, import)`, `validatePuzzle(text)`,
`draft(request)`, `draftComplete(request)`, `sealed(request)`, `advice()`,
`close()` and `memory()`. Only `start` has the extra argument:
`aiTimeoutSeconds`, a whole number, with 0 meaning Forge's default. No export
answers a JS boolean: `receive` and `receiveSilently` answer `"ok"` and `close`
answers `"closed"`, as `BrowserRuntime` does, and each answers `""` on failure. `start` also accepts
the game type `ai-vs-ai`, in which both seats are AI players and the connected
client only watches. The product does not offer it; the Node harness
(`bun run engine:wasm-play`) and the parity gate use it, and such a match sends no `result` and ends with its
`MatchCompleted` frame. `memory()` and `failureDiagnostic()` answer
`heapUsed`, `heapTotal` and `heapMax` as `null`: the JS engine owns the
module's heap and the module cannot measure it, so the host measures memory
itself. `loadedCards` is real. Results
and failures match CheerpJ: a failed command emits `error` with the stack
trace and resolves to `""`. A promise rejects only when the module itself
fails (a trap such as `RuntimeError`), and the worker treats that as a
runtime failure. Send one command at a time; the worker's queue already does.
`failureDiagnostic()` is synchronous and returns the snapshot JSON that the
CheerpJ runtime emits as `failure-diagnostic`. The worker calls it from the
`failure-diagnostic` handler, outside the queue. The module also exports a
synchronous `semanticsCanary()`, which only the parity gate calls (the worker
does not); it loads every card. The gate also calls `monitorCanary()`, a
promise of the monitor hand-off report, and `stallNextAiCheck(ms)`, which makes
the AI's next deadline check sleep that long, once.

Events go through the one listener, with the same names and data as CheerpJ's
`BrowserCallbacks.emit`: `resources-installed`, `card-database-ready`,
`catalog-ready`, `materialized-cards`, `frame` (JSON `[matchId, base64]`),
`replay-step`, `closed`, `result`, `match-error` and `error`. One is new:
`ai-timeout` (JSON `{ "decision": kind, "seconds": limit }`), once per
expired AI decision; see the AI limit below.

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

Bootstrap normally with `bun run bootstrap`, then install Java 17 alongside the
normal Java 21 toolchain. `bun run browser:assets` builds the catalog, the
pruned JVM distribution and the release manifest under `public/browser-engine/`.
This directory is a standalone Gradle build over the Leyline composite build;
run its tasks with `./leyline/gradlew -p browser-engine <task>`. JVM tests run
with `./leyline/gradlew -p browser-engine check -PruntimeJavaVersion=17`.

| Package                     | Owns                                                           |
| --------------------------- | -------------------------------------------------------------- |
| `forge.web.browser.runtime` | Worker facade, native callbacks, diagnostics and card metadata |
| `forge.web.browser.cards`   | Card projection, Web decklists and deck validation             |
| `forge.web.browser.limited` | Draft, sealed and print sheets                                 |
| `forge.web.browser.catalog` | Build-time catalog and card index generators                   |

`worker/` holds the Web Worker scripts and CheerpJ preload list that the release
puts into `web/`.

Revalidate HTML and `release.json`. Serve `/browser-engine/objects/` as public,
long-lived, immutable content. Retain objects from the current and immediately previous manifest so stale tabs
remain usable through one deployment. Serve `.wasm` as `application/wasm`.

Generated catalog and library files are ignored by Git. `browserPrune=true`
removes server and database dependencies, Forge persistence and download
helpers, and compile-time annotations from the browser distribution without
removing card rules.

### Wasm build

```sh
bun run engine:wasm                          # build/wasm/: module, gzip copy, loader
bun run engine:wasm-play -- --ai-limit 600   # one AI-vs-AI game through the exports, in Node
bun run engine:wasm-parity                   # the parity gate: the module must play as the JVM does
bun run engine:wasm-parity-wide -- --seed 2  # the wide run: seeded games from every deck and puzzle, local or nightly
```

The wide run widens the gate's games rather than its checks. Most module faults
so far were a class-library or compiled path that only some game reaches, so it
draws seeded AI-vs-AI and scripted-seat games over every deck, plus puzzles
played to the end (`scripts/engine/wasm-parity-matrix.ts`; the same seed writes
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
and pass `-PwasmParityGames=<file>` to the gate. It is not a per-PR check.

The parity gate plays every game of `wasm-parity/games.tsv` on the JVM
through `BrowserRuntime`, with Leyline's scripted seat answering seat 1 in
constructed games, and journals the messages it sends. Node then replays those
messages into the module, which must send the same frames byte for byte. The
gate prints the first frame that still differs after Leyline's
`catalog-parity` normalization, around its first differing line; a game whose
frames differ only in what that normalization hides still fails. Both sides also generate one sealed pool and one whole draft,
which must match answer for answer, and a canary report (Java exceptions as
the module implements them, card names folded without accents, a decklist
typed without accents), which must match line for line, and a monitor report
(a thread blocked on a held `synchronized` monitor enters it once released, with
an interrupt it received meanwhile still pending), which must match too. The gate also starts every puzzle in `e2e/fixtures`, `public/challenges` and `leyline/data/puzzles`, the ones the browser journeys and the bundled challenges start, and plays each up to its first prompt for seat 1; those frames must match too. `room-surgical-suite.pzl` is left out: the JVM orders its Room's two door casts differently from run to run. The AI limit is
600 s on both sides, far past any decision, and any `ai-timeout` fails the game.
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
every puzzle. Leaving out `forge.game.keyword.SimpleKeyword` is no control: the gate
still passed, so the module keeps that constructor by another route.
The module writes Leyline's slf4j warnings to `console.log` and its slf4j
errors to `console.error` (Forge's tinylog writes both to `console.log`); a warning on `console.error` fails the
game it arrived in (`puzzle-phyrexian-tower` logs one).

Web CI's `Browser runtime checks` job runs the gate on every full run
(`docs/ci.md`). The negative control needs a second compile
and is run by hand when the reflection list or the gate changes.

Run `bun run browser:assets` first for the catalog. `browser:assets` ships the
module when `build/wasm/` holds one and stays CheerpJ-only otherwise.
`release:build` and Web CI's browser runtime build compile the module and pass
`--require-wasm`, so a release without `runtimes.wasm` fails to build.

`wasmModule` compiles `forge.web.wasm.WasmEngine` (`src/wasm`) and everything
it reaches with TeaVM 0.17.1 from Maven Central into `build/wasm/`:
`engine-wasm.wasm`, `engine-wasm.wasm.gz` (what the release ships) and
`engine-wasm-runtime.js`. The release build picks them up from there. The
build is strict, with cooperative threads, and any compiler diagnostic fails
it. `src/wasmShim/README.md` lists every class-library replacement with its
reason, as well as the transformer and the reflection list. A class that Forge
creates by reflection and is missing from that list fails at run time, not at
compile time.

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

The optimization level is SIMPLE, because it keeps Java's exceptions: at FULL
a null receiver inside an inlined call traps (`RuntimeError: dereferencing a
null pointer`) instead of throwing a `NullPointerException` that Forge
catches. `-PwasmOptimization=FULL` builds it for measurement only.
SIMPLE: 35.4 MB, 10.5 MB gzipped, about 2–5 minutes on 3 cores with
`-Xmx4g`. The release has no name section, which saves 18 MB raw and 3 MB
gzipped; `-PwasmNames=true` keeps function names for debugging. FULL, measured on an earlier entry point over the same engine:
66.9 MB, 18.0 MB gzipped, about 10.5 minutes, 4.3 GB peak resident at
`-Xmx4g`. Both fit a 16 GB runner.

The harness is checked on Node 26. Bun 1.3 cannot validate the module.

## Draft and sealed

The worker's `draft`, `draft-complete` and `sealed` commands exchange card names.
A draft keeps no session: each call replays `{set, seed, picks, catalogVersion}`
under a seeded Forge random generator, so a recycled or reloaded worker resumes
it with the same packs, bot picks and bot decks. The catalog carries draft
rankings for the offered sets. Boosters build each edition's print sheets on
demand instead of loading every card script.

`node scripts/dev/limited-timing.mjs --runs 3` times a full FDN draft, its bot decks
and a sealed pool on cold workers in desktop Chrome after `bun run browser:assets`.

## Boundaries

The engine validates decklist size and sections, retires unresponsive workers,
and lets a player download a local diagnostic report after a failure.

Refreshing ends the current game. The engine has no saved-match recovery,
offline guarantee or multiplayer authority. Worker recycling limits accumulation
between games but is not a hard tab-memory cap. Only current desktop Chrome is
qualified.

CheerpJ is loaded from its hosted runtime and credited on the About page. Hosted
use and any self-hosted or offline distribution must comply with the vendor's
[licensing terms](https://cheerpj.com/docs/licensing).

## Failure diagnostics

The host retains bounded command correlation and the latest output IDs locally.
Terminal worker failures request a parked JVM diagnostic thread through a native promise outside the
command queue before retirement, with a one-second host deadline. It reads
explicit receive phase and elapsed time without acquiring the match lock, plus
receive elapsed time and JVM heap totals. The snapshot travels only with a
failure report and authenticated replay journal. An unresponsive runtime
preserves host context with an explicit unavailable/timed-out result. CheerpJ
thread inspection cannot provide reliable stacks or thread states, so the probe
uses the pinned runtime's phase markers. No polling or normal diagnostic logs
are added.
