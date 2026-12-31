# Build and verify the Wasm module

Use JDK 21 and put Node 26 on `PATH` before starting Gradle. Run these
commands from the repository root after [bootstrapping](../docs/local-iteration.md#bootstrap).
Invoke Gradle and Node directly to use the intended Node runtime. This
repository's Bun script runner can substitute Bun for Node.

| Command | Purpose |
| --- | --- |
| `./leyline/gradlew -p browser-engine wasmModule` | Compile the standalone module and its loader |
| `./leyline/gradlew -p browser-engine wasmParity` | Build the module and indexed catalog, play the JVM reference, and compare the Node replay |
| `./leyline/gradlew -p browser-engine wasmParity -PwasmModuleDir=<dir>` | The same against a module that is already built, as Web CI runs it |
| `./leyline/gradlew -p browser-engine wasmParity -PwasmParityGames=wasm-parity/no-games.tsv -x wasmAiReplay` | Play only the puzzle starts, after adding or changing a puzzle |
| `node browser-engine/tools/wasm-play.ts --ai-limit 600` | Play a single AI-vs-AI match through the Wasm exports with existing module and catalog assets |
| `node browser-engine/tools/wasm-parity-wide.ts --seed 2` | Compare a larger seeded matrix with a second JVM run as a control |

## What the gate compares

The [JVM runner](src/wasmParity/kotlin/forge/web/wasm/parity/WasmParity.kt)
plays the [fixed matrix](wasm-parity/games.tsv) through `BrowserRuntime`. It
journals the answers from Leyline's scripted seats and the frames the match
sends. The [Node runner](tools/wasm-parity.ts) gives the module those answers
when their prompts appear. Using the prompt as the checkpoint matters because
JVM threads can split a delivery that the module sends together. If the
replay stalls, look for the input the harness was waiting to send.

The comparator requires byte-identical GRE frames, including the guest stream
in a two-seat game. It uses Leyline's annotation normalization to print the
first useful difference. A raw byte mismatch still fails. A failed CI gate
uploads the inputs and outputs under `wasm-parity-recordings`.

The gate also compares frames through the first seat 1 prompt for puzzles
in `e2e/fixtures`, `client/public/challenges`, and `leyline/data/puzzles`.
It compares puzzle validation, a sealed pool, and a complete draft answer
for answer. The
[semantics canary](src/main/java/forge/web/browser/runtime/SemanticsCanary.java)
compares Java exceptions, regex replacement, list rotation, and accent folding for
card names and deck entry. The [monitor canary](src/main/java/forge/web/browser/runtime/MonitorCanary.java)
checks that a thread can acquire a released monitor while preserving a pending
interrupt, and that a future's timeout fires only when nothing completed it first.

### Timing and recovery fixtures

- Ordinary parity games give AI decisions a 600 s limit. Any timeout fails
  that game. The `ai-limit-grizzly-bears` mirror runs each runtime on its
  own with a 1 s limit and requires an expiry followed by 20 more frames.
- [Late AI](wasm-parity/late-ai.pzl) delays a Wasm decision by 16 s, past
  Leyline's 15 s priority wait. The frames must still match when the delivery
  thread sends the updates after `receive` has returned.
- [Crowded attack](wasm-parity/crowded-attack.pzl) has one expensive attack
  decision that emits no new frame while the AI searches. The 2 s bound
  exercises the yield at Forge's AI deadline checks. The matrix's optional
  sixth column sets this bound per game in milliseconds, with a 10 s default.
- The [AI replay check](tools/wasm-ai-replay.ts) plays one AI-vs-AI game to
  turn 20 under two clock speeds. The live runs must diverge and each replay
  must recover its original frames on the other clock with its recorded
  cuts. With already-built assets, run
  `node browser-engine/tools/wasm-ai-replay.ts --without-cuts` to check that
  omitting cuts fails.
- The [engine copy check](tools/wasm-copy.ts) plays two of the recorded games
  again, in one engine and moving to a new one between answers
  ([how](runtime.md#copying-the-engine)). All frames must be the same, the
  guest's included. It then moves a game whose AI keeps running out of time:
  given the recorded cuts, the new engine must repeat what the AI did after
  the copy, and `--without-cuts` must fail.

### Reproduce a failure

Copy the affected matrix row into a file and pass its absolute path as
`-PwasmParityGames=<file>`. Keep preceding rows when investigating a
failure that depends on earlier games in the same runtime. The Node runner
reports the longest time each game held the event loop.

For the reflection negative control, add
`-PwasmReflectionExclude=forge.game.GameState` to `wasmParity`. This puts
the modified module in `build/wasm-control`. Starting a puzzle should fail
because `applyGameOnThread` is unavailable to reflection. The compiler rejects
exclusions for constructors from Forge's checked tables and for EventBus
subscribers. Run this check by hand when the reflection list or gate changes.

## Wide parity

The [matrix generator](tools/wasm-parity-matrix.ts) draws Constructed
deck pairs for AI and scripted games and samples puzzles to play through.
A seed produces the same matrix for the same inputs. The runner repeats the JVM reference
to distinguish Wasm differences from JVM nondeterminism. The report at
`build/wasm-parity/wide.md` uses three verdicts.

| Verdict | Meaning |
| --- | --- |
| `pass` | Wasm matches the JVM reference |
| `module` | Wasm differs and the two JVM runs agree |
| `jvm-flaky` | Wasm differs and the JVM control differs or is missing |

A JVM game that cannot start or finish is listed in `jvm/skipped.tsv`. The
wide run fails for any `module` verdict. `--report-only` rebuilds the report
from existing results. Dispatch the [nightly workflow](../docs/ci.md#nightly-wide-wasm-parity)
on the branch for changes to TeaVM, the optimization level, or the Wasm
runtime. [Web CI](../docs/ci.md#build-and-test-pyramid) runs the fixed gate on
full-scope changes and can reuse a pass for the same engine inputs. Add any
new build input to the [engine cache key](../tools/ci/engine-cache.mjs).

## Compiler settings and licenses

[WasmCompile](src/wasmBuild/java/forge/web/wasm/compiler/WasmCompile.java) uses
the [pinned TeaVM version](gradle/libs.versions.toml) with WasmGC, strict Java
exception semantics, and cooperative threads. Compiler diagnostics fail the
build. `wasmModule` writes `engine-wasm.wasm`, a gzip copy, the loader,
and compiler reports to `build/wasm/`.

The default `FULL` optimization trades a larger download and longer compile
for faster gameplay. Use `-PwasmOptimization=SIMPLE` for a smaller debugging
build or `-PwasmNames=true` to retain Wasm function names. Changes at this
layer can alter actual gameplay. With TeaVM 0.17.1 at `ADVANCED` and `FULL`,
a `null == combat` comparison in one branch could cause a separate null
check to be optimized away. Forge's `CardProperty` then trapped while
checking whether a card was blocking. The
[shim transformer](src/wasmShim/java/forge/web/wasm/shim/ShimTransformer.java)
rewrites comparisons against the null literal to `ifnull` or `ifnonnull`.
The semantics canary has a regression check for this case. See the
[shim inventory](src/wasmShim/README.md) for the class-library changes and
reflection rules.

The `wasmLicenses` task traces compiled classes from the module's
`.classes.txt` report back to their libraries. Its
`build/wasm-licenses.tsv` report includes versions and class counts. Missing
or unused entries in [wasm-licenses.tsv](wasm-licenses.tsv) fail the build.
Update the root [NOTICE](../NOTICE) alongside inventory changes.
