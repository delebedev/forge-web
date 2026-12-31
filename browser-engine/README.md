# Running Forge in a browser

This directory builds Forge's Magic rules engine and AI to run in a
player's browser, inside a Web Worker. See [how the board connects](../docs/architecture.md#where-the-frames-come-from)
for solo games, private tables and replays.

Halfway through resolving a spell, Forge can stop and ask a player a
question. On the JVM, the game thread can block until the answer arrives.
In a Web Worker, blocking the event loop would also prevent the answer
from reaching the game.

[TeaVM](https://teavm.org/) compiles the Java and Kotlin bytecode of Forge
and Leyline into a WebAssembly module with garbage collection (WasmGC).
TeaVM schedules Java threads cooperatively, so one thread can wait for
a player while the worker handles messages from the board.

## Wasm module interface

The worker calls the module's [exported functions](runtime.md#worker-to-wasm).
A command returns a promise, but a game can send frames back at any time.
Consider Ponder, a spell that lets you reorder the top three cards of your
library and then decide whether to shuffle.

1. Forge asks for an ordering. Leyline translates that request into a
   Game Rules Engine (GRE) message. The [worker](../client/src/engine/worker/wasm-worker/engine-worker.ts)
   sends the binary frame to the page, where the [game store](../client/src/engine/runtime/gre-store.ts)
   updates the React board.
2. The player orders the cards. [BrowserEngine](../client/src/engine/worker/browser-engine.ts)
   sends the response to the worker. The module's [Java entry point](src/wasm/java/forge/web/wasm/WasmEngine.java)
   exposes the [Kotlin runtime](src/main/kotlin/forge/web/browser/runtime/BrowserRuntime.kt)
   that passes the response back to Leyline.
3. Forge resumes, asks whether to shuffle, then draws a card after the
   player answers.

The same worker validates decks and runs draft and sealed. At a
[private table](../docs/adr/010-invite-only-tables.md), the host's worker
runs every player. The server relays each guest's view of the game.

See the [worker and release reference](runtime.md) for startup, the card
catalog, the command queue and timeouts.

## Where the browser differs from the JVM

### Reflection can lose a constructor

Adding one call in Leyline once cut the number of AI policies Forge could
construct from 409 to 192. The module compiled, but when Forge tried to create
a policy by reflection it got `No default constructor`.

Forge selects policies from tables of Java classes. TeaVM's analysis can
miss the path from a table entry to a reflective call. A
[build plugin](src/wasmShim/java/forge/web/wasm/shim/ReflectedClasses.java)
now reads those tables from the bytecode and checks that each constructor
is available through reflection. A missing constructor fails the build
and names the class.

### A seed only controls the random stream

Forge's AI can choose a different move if it visits cards in a different
order or runs out of time at a different point in its search. The
[class library shims](src/wasmShim/README.md) align collection iteration
with the JDK. To rebuild an interrupted game, the engine records which
deadline check stopped the search and stops there again on replay.
The [AI replay test](tools/wasm-ai-replay.ts) runs the same game under two
clock speeds and checks that each game can be reconstructed on the other clock.

### The worker has to yield even when the board is quiet

A long AI search may produce no frames. The
[module](src/wasmShim/java/forge/web/wasm/shim/Shim.java) also yields to
the event loop at AI deadline checks so the worker can process messages.
Another stall happened after a player's move returned. The thread delivering
later AI updates stayed blocked after a Java monitor was released.
The [monitor test](src/main/java/forge/web/browser/runtime/MonitorCanary.java)
checks the handoff directly. The [late AI puzzle](wasm-parity/late-ai.pzl)
checks that the module still delivers those updates after a delay.

## How we check it

The [parity suite](parity.md) plays seeded games on the JVM and feeds the
same answers to the Wasm module in Node. The resulting GRE frames have to
match byte for byte. The suite also compares puzzle openings, a sealed
pool and a complete draft.

[Browser tests](../e2e/engine/) cover the rest of the trip from a click
to the next decision. They start games, interrupt the worker and reload
the page to exercise recovery.

## Build and run

Follow [local setup](../docs/local-iteration.md#select-and-start) to bootstrap
the pinned dependencies with JDK 21 and start the app. Run these commands from
the repository root.

| Command                                          | What it does                                                                                                                 |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `bun run browser:assets`                         | Builds the module, worker, card catalog, indexes, and release manifest under `client/public/browser-engine/`                 |
| `./leyline/gradlew -p browser-engine check`      | Runs the browser facade's JVM checks and `commanderCheck`, which uses Bun to compare the page's Commander rules with Forge's |
| `./leyline/gradlew -p browser-engine wasmParity` | Compares the Wasm module with the JVM reference using Node 26 from `PATH`                                                    |
| `bun run e2e engine --workers=1`                 | Runs the [engine journeys](../docs/local-iteration.md#browser-checks) in desktop Chrome by default                           |

The [Gradle build](build.gradle.kts) uses the pinned Leyline checkout.
The browser classpath excludes server and database libraries and Forge's
desktop persistence and download code. See [CI](../docs/ci.md#build-and-test-pyramid)
for how these checks run on pull requests.
