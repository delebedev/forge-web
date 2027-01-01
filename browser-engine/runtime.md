# Worker and release reference

Start with the [browser engine overview](README.md) for the path from the board
to Forge and back. This page describes startup, the two JavaScript boundaries,
and where to look when a worker stalls or fails.

## Release manifest

`bun run browser:assets` writes schema 2
`client/public/browser-engine/release.json`. It maps logical file names to
same-origin, content-addressed URLs. `runtimes.wasm` names the worker
(`web/engine-wasm-worker.js`), the module (`wasm/engine-wasm.wasm.br`), its
TeaVM loader (`wasm/engine-wasm-runtime.js`), and the startup assets. The
top-level `startupAssets` lists the same set. The card index used by the deck
UI loads separately. See the [release builder](tools/build-browser-release.mjs).

`releaseId` identifies the engine: it hashes the manifest without its commits, so
releases with the same engine files share it. `frontendCommit`, `leylineCommit` and
`forgeCommit` say what a release was built from. Analytics and replays carry the id as
`engine_build` or `engineBuild`, and the web release as `frontend_build` or `frontendBuild`.

The same manifest is at `browser-engine/releases/<releaseId>.json`. Hosting keeps it beside the hashed files of
earlier builds, so an engine can be found by its id after a newer one went live.

The [object builder](tools/browser-release-objects.mjs) Brotli-encodes the
module, image map, indexes, and catalog archive. Both the outer catalog ZIP and
its inner `cardsfolder.zip` use stored entries so Brotli can compress repeated
text across card scripts. A Brotli entry's `bytes` and `sha256` describe its
stored file. `contentBytes` and `contentSha256` describe its decoded body.

[Release verification](../tools/release/check-release-assets.mjs) checks files
at their logical paths before publishing. Hosting uses their object URLs.
[Running the server](../docs/deployment.md#files) says how to serve them.

## What a player downloads, and when

The introduction page fetches no engine files. A browser that has picked a deck
or started a game skips it: [`/` opens game setup](../client/src/shared/home.ts),
so the first row below applies. A first game needs the whole startup set, about
18 MB compressed: 10 MB is the engine and the rest is card data.

| Moment                                                                                                            | What happens                                                                                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Game setup opens on a desktop or tablet                                                                           | A worker downloads up to three startup files at a time without starting Wasm. It holds verified bytes for the start because the HTTP cache may not keep a large file. Leaving setup keeps the worker briefly for the next screen.                                      |
| Game setup opens on a phone or with Save-Data on                                                                  | Nothing is downloaded ahead of time. The engine waits for one of the moments below                                                                                                                                                                                     |
| A deck list is pasted, or a player opens one of their own Constructed or Commander decks, even without editing it | The engine starts, on any device, to check the deck. A plain list opens without it; any other list opens once the engine has read it. The next match reuses it                                                                                                         |
| Game setup shows a Commander bracket, or a complete Commander deck is opened                                      | The engine starts, on any device, to work out the bracket. Setup shows brackets once the player picks or opens a deck, picks an opponent for a duel, or presses `Check bracket`. For four players it shows them at once where setup preloads. The next match reuses it |
| A draft or sealed pool starts                                                                                     | A separate worker starts and downloads what is not cached. The next match does not reuse it                                                                                                                                                                            |
| A game starts                                                                                                     | The engine takes over the preload worker if it has one for this release. It uses completed files and joins in-flight ones. Otherwise it starts a worker and downloads whatever is not cached.                                                                          |

Game setup is the only page that downloads ahead of time, and it never starts
the engine just to be ready. With the files cached, most of the wait for a first
game is starting the engine: loading the module and installing the card catalog.
More downloading ahead does not shorten that. A later match on the same worker
skips it. See [who gets the preload](../client/src/features/game-setup/warm-engine.ts)
and [browser release loading](../client/src/engine/worker/browser-release.ts).

File URLs contain a hash of the content, so a release makes players download only
the files that changed. A release of the web client alone changes none. Almost
every engine change replaces the module, about 10 MB. The card data usually
changes only with the Forge version.

## Worker startup

The [browser preflight](../client/src/engine/worker/browser-runtime.ts) checks
for WasmGC and exnref exception handling (`try_table`). TeaVM's loader can
still reject the full module if a feature it uses, such as string builtins,
is unavailable.

The page starts the classic worker from its object URL and passes the manifest
in `initialize`. The worker verifies release assets by size and SHA-256,
including a fetch of its script during initialization. Its loader runs from
the verified bytes. The worker gives TeaVM the verified, decoded module buffer
and releases its reference once the module loads. For Brotli assets, an
encoded body at this point indicates missing `Content-Encoding: br`.

After 15 seconds without bytes, the game says it is still downloading and keeps
the same request. New bytes clear the wait. Only 50 seconds without bytes abort
that request, before the host's 60-second idle deadline. A broken request or a
retryable HTTP status still gets a fresh request. If a complete body fails its
size or hash check, the worker fetches it once with `cache: 'reload'` and checks
it again.

Startup progresses through `worker-online`, `initializing`, `release-ready`,
`module-verified`, `runtime-ready`, `facade-ready`,
`catalog-download-start`, `catalog-assets-ready`, and `initialized`. Startup
failures before `runtime-ready` are in the module or its loading path. Later
initialization failures are in catalog setup. `initialized` and the
`initialize` reply carry the catalog version.

The worker writes the archive and available indexes to the module's in-memory
filesystem under `/str/`. It checks the catalog manifest's hashes against
the verified release entries. The module installs the catalog and the worker
removes the input files. Empty index paths tell the module to build the
indexes it needs. The engine has its files by then and runs gameplay with
no network access. See [catalog initialization](../client/src/engine/worker/wasm-worker/engine-worker.ts).

## Page to worker

[The command table](../client/src/engine/worker/engine-commands.ts) defines the
typed commands, export arguments, and reply decoding. Protocol 3 carries a seat
on each match frame and send. The worker rejects a different protocol before reading its commands:
the `initialize` reply carries `stalePage: true` and a reload message. Later workers keep both, so
the page reloads onto the live release and a page from before the flag shows the message.

- The page posts `{ type, id, ...args }`. Commands queue in order, with a
  `command-start` when each starts and a `reply` with its result or error.
  `heartbeat` and `failure-diagnostic` bypass the queue.
- Once the catalog is ready, `metadata` has its own lane. It posts `metadata-start`
  when a lookup actually begins. A held lookup does not delay the next gameplay
  command. `metadata-cancel` removes an expired lookup that has not started; a
  running lookup may answer later, and the page ignores its reply. The worker
  advertises this lane on `worker-online`. An actual Wasm trap still stops the match.
- `start` posts `started` on launch or replies with `deckRejected` when
  the deck fails validation. Match traffic arrives as `frame` messages
  carrying `{ matchId, seat, payload }`, with the payload transferred from
  the worker as a `Uint8Array`. `closed` and `match-error` can arrive
  separately from command replies.
- The page reuses a worker for up to five valid match starts and replaces it
  before the next start or after a runtime failure. The reason for five was not
  recorded, so measure memory over many matches before changing it. Deck
  rejection leaves the count unchanged. In a friends match the host's worker
  emits one stream per person. A guest receives only their own stream, without
  loading the catalog or module. The host's page stores a table's game once, with
  every person's inputs in order; see [analytics](../docs/analytics.md).

## Worker to Wasm

[The module adapter](../client/src/engine/worker/wasm-worker/engine-module.ts)
defines the loader and export types. In order, it runs the loader with
`importScripts`, calls `TeaVM.wasmGC.load(verifiedBytes)`, starts the
runtime with `main([])`, and registers the two callbacks with
`setListener(events, frames)`. Events carry two strings. The frame callback
gets the match id, seat, and a fresh `Int8Array`. Use `Int8Array` for file
writes and GRE messages sent into the module because TeaVM bulk-copies that
type. Other typed arrays cross element by element.

The worker also supplies `setPrintingLookup`. This synchronous callback checks
a canonical name, set and collector number against the release image map.
It returns a slot or -1. On match start only selected rows and their linked
faces are registered with Leyline. The worker uses the resulting metadata
to pair the visible face with its picture and credit. Each guest may look
up registered printings already present in that seat's frames, including
their linked faces. Reconnecting keeps this history until the match ends.
Ordinary catalog definitions remain public.

Command exports return promises of strings. A handled failure emits
`error` and resolves to `""`. A Wasm trap rejects the call and makes the
adapter fail subsequent commands with the same cause. Those replies carry
`trapped: true`.
`failureDiagnostic()` is synchronous and reads the receive phase and
elapsed time without taking the match lock. The module reports real
`loadedCards` and null Java heap metrics because the host runtime manages
the WasmGC heap.

Serialize command calls except for the worker's `metadata` path. TeaVM
switches between Java threads at suspension points. Metadata can materialize
cards behind catalog monitors that a suspended `receive` leaves free.
Suspending while holding those monitors or iterating the mutable catalog
across a suspension can break this arrangement.

`receive` returns the random stream's position at arrival. The page compares
it during recovery. In replay mode, `start` takes the recorded AI deadline
check numbers and uses those cuts in place of time limits. After replay,
`liveAiClock` switches back to the clock. It reports `unrepeatable` if the
AI read an unjournaled clock during replay. See
[match recovery](../client/src/engine/worker/browser-match-recovery.ts).

### Copying the engine

A worker started with `images: true` can hand its page a copy of the whole
engine and go on from one. [The decision](../docs/adr/024-copy-the-engine-beside-a-save.md)
says why; [the host side](../client/src/engine/worker/wasm-worker/heap-image.ts)
and [HeapImage](src/wasmShim/java/forge/web/wasm/shim/HeapImage.java) do the work.

- Around `initialize` the worker calls `holdClock` and `keepImageBase`, then
  tells the page `images-ready`. The worker of an earlier release never says
  so, and the page does not ask it for a copy. A
  copy holds only what changed since, nearly all the rest being the card
  catalog, and loads only into an engine that started exactly alike.
- `save-image` answers `{ image }`, or `{ refused }` with a reason. Send it
  while the engine waits for a player: a thread at work can hold a browser
  object, and an input sent then has no exact place in the replay.
- `load-image` takes the place of `start` in a worker that has run nothing
  else. `System.nanoTime` goes on from the copy and pending timers are set
  again. The engine sends nothing by itself, so the page handshakes for the
  board. A worker whose load failed cannot be used.
- A JavaScript object may be held by a static, never by a Java object: a copy
  that meets one is refused with the number of the field. The build writes
  `heap-image.tsv` beside the module to name it. That is why `WasmEngine`
  keeps its callbacks in statics.
- The [parity suite](parity.md) moves two games between engines and compares
  every frame ([wasm-copy.ts](tools/wasm-copy.ts)).

#### How the code for each class is made

TeaVM keeps field data at run time only for classes it sees reflected, too few
to copy an engine. So [HeapImageGenerator](src/wasmShim/java/forge/web/wasm/shim/HeapImageGenerator.java),
a TeaVM plugin, writes the code at build time. It runs in the module's
initializer, after TeaVM has made every type, static and function, and writes:

- a save, an allocate and a fill function for each class, and a number for
  each class in TeaVM's `ClassInfo`;
- a save and a fill for every static that can change;
- a table of every function a reference can name. A waiting thread holds such
  references; the worker turns them into table numbers and back.

A field or static of a kind it does not know fails the build with its name.
It skips TeaVM's own constant tables, such as locales and time zones, and the
linear memory, which holds only bytes on their way to or from JavaScript.

#### What the bytes are

`keepImageBase` numbers every object of the fresh engine in the order it finds
them, starting from the statics, and keeps a check value of each. A copy then has two streams:

- _types_: the class of each new object in the order found, with an array's length;
- _data_: the check value of the base, the statics, the base's objects that
  changed, and the fields of each new object. A reference is an object's number.

Loading makes every object from the first stream before it fills any from the
second, so cycles and shared objects need no care. While it saves, each object's
number sits in the field TeaVM uses for its lock or hash code. Nothing may lock,
hash or wait until that is put back. After a trap it may not be, so the page
retires a worker whose `save-image` ends in an error.

The base's check value covers data only. A release that changes nothing but code
has the same one, so the page compares release ids first.

#### When TeaVM is upgraded

The copy depends on how TeaVM lays things out, more than the rest of the shim does. Check:

- **It builds.** The generator stops on an unknown field kind, or if TeaVM's class
  list (`classInfoMap`, read by reflection) moved.
- **The object layout:** the lock or hash code in `Object`'s own field, and an
  array's data in the field after it. `TObject` of the [shim](src/wasmShim/README.md) shares this.
- **A waiting thread is still ordinary objects:** `Fiber`, with its holders for
  references, functions, array data and exceptions.
- **The loader's imports** that `heap-image.ts` replaces by name: `teavm`
  (`createWeakRef`, `deref`, `createStringWeakRef`, `stringDeref`), `teavmDate`
  (`currentTimeMillis`), `teavmAsync` (`offer`, `kill`), and the export
  `teavm.reportGarbageCollectedString`. A renamed one goes unnoticed until a copy is loaded.
- **`bun run engine:wasm-parity`**, whose copy check moves two games between
  engines, and then the [`match-copies` jobs](../docs/ci.md#runtime-browser-proof)
  in Chromium, Firefox and WebKit. Browsers differ in how they
  hand function references to JavaScript, which Node does not show.

## Timeouts and progress

The [worker](../client/src/engine/worker/wasm-worker/engine-worker.ts)
handles individual asset fetches. The
[page host](../client/src/engine/worker/browser-engine.ts) owns the start
and command budgets, automatic restart, and worker retirement.
[Runtime settings](../client/src/engine/worker/browser-runtime.ts) define the
initialization and AI budgets.

| Signal                  | Effect                                                                                                                                                                                                                                                                          |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Download bytes          | Reset the 60 s initialization idle timer. Download progress extends initialization up to 540 s, excluding module compilation.                                                                                                                                                   |
| Transient asset failure | Retry network failures and retryable HTTP statuses after 1 s, then 4 s. Report a wait after 15 s of silence; abort once after 50 s. Fetch a failed integrity check once more past the cache.                                                                                    |
| `module-compiling`      | Report every 10 s while compiling the verified module. Compile time has its own four-minute limit, with a 15 s host allowance. An exhausted compile budget or asset stall reports its cause and skips the automatic restart.                                                    |
| New game state          | Reset the active `send` command's 60 s deadline. The page sends a heartbeat every 10 s during play and fails after 60 s unanswered. The board can fail after 180 s with no progress while the player has nothing to do.                                                         |
| `busy`                  | A long synchronous resolution, such as creating many tokens, can emit these marks at most every 5 s from zone changes, static ability checks, and replacement scans. Marks count as heartbeats and extend command and board deadlines for up to 300 s without a frame or reply. |

Forge checks its own deadline as it searches and returns the best choice
it has when time expires. The browser gives a decision 15 s and receives
`ai-timeout` for the match when a check reaches that limit. The future that
runs the search executes inline in the module, so these checks enforce the
limit. The [yield shim](src/wasmShim/java/forge/web/wasm/shim/Shim.java)
checks the monotonic clock at frame emission and at AI deadline checks and
returns to the event loop after 100 ms at one of those points. Work between
checks can run longer. `busy` marks let a synchronous resolution report
progress without suspending inside it. The host reports stretches of
15 s or longer as `busy-wait` once a frame or reply arrives.

Before retiring a failed worker, the page allows one second for a
`failure-diagnostic` reply. A worker stuck in synchronous code can miss that
deadline. The snapshot or its unavailable status goes with the failure report
and replay journal. See [diagnostics and telemetry](../docs/analytics.md).

## A fault in one browser

When the engine fails in one browser and runs in the others:

1. Reproduce it in the closest version you can get. A pass in Playwright's
   WebKit, or in Safari on a Mac, does not clear an iPhone: iOS 18.4 and 18.5
   fail [WebAssembly casts](../client/src/engine/worker/browser-runtime.ts)
   that the same version on a Mac runs correctly.
2. Run the last engine that worked there and the first that failed. The good
   one must pass, or the setup is at fault.
3. Read the stack. The same functions repeating is recursion: fix it for every
   browser. A short stack with `RangeError: Maximum call stack size exceeded`
   points at how the browser compiled the function on top.
4. Change the shape of that function and run both engines again. `captureCard` in
   [SnapshotCapture](../leyline/engine/src/main/kotlin/leyline/game/snapshot/SnapshotCapture.kt)
   is split for this reason: Safari 18 failed to run it as one large function.

The shipped module has no function names; build with `-PwasmNames=true` to keep
them. A function's number in a stack counts the imported functions first and
belongs to that build only.
