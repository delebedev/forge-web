# Wasm shims

Classes the WasmGC module needs because TeaVM 0.17.1's Java class library lacks
them or behaves differently from the JDK in a way a game can observe. They are
compiled only into the module; the JVM and CheerpJ builds never see them.
The rule for every replacement is the JDK's observable behavior, above all
iteration order, because a different order changes which card the AI picks and
therefore every later frame. The parity gate (`bun run engine:wasm-parity`)
proves it: the module must replay the JVM's games frame for frame.

## Transformer and reflection

| Class | Reason |
|---|---|
| `forge.web.wasm.shim.ShimTransformer` | TeaVM resource transformer. It replaces class-library classes listed under *Replaced* below. It also redirects JDK calls TeaVM lacks to `Shim` and retypes `ConcurrentHashMap.KeySetView` as `Set`. It patches `TRandom.nextInt(int)` and `TArrays.sort(Object[])` to the JDK algorithms, and makes `Fiber` grow its stacks without `Arrays.copyOf`. It reads every `Character.UnicodeBlock` constant as null and turns `UnicodeBlock.equals` into `Object.equals`. Finally, it works around a TeaVM vtable bug for `KeywordInstance.getTitle`. |
| `forge.web.wasm.shim.ForgeReflection` | Reflection list. Forge creates effects, AI logic, triggers, replacements and keywords by constructor reflection. Guava's EventBus finds `@Subscribe` methods by reflection. Leyline uses a dynamic proxy for `IGuiGame` and reads keyword ability ids from public fields. Named members read or called by reflection are kept too: `StaticData`'s print-sheet fields (sealed and draft), `GameState.applyGameOnThread` (puzzle start) and the copilot snapshot's fields and methods. A member missing here fails at run time, not at compile time. `-PwasmReflectionExclude` leaves a class out for the parity gate's negative control. |
| `Shim` | Static stand-ins for JDK methods TeaVM lacks or implements incompletely, which the transformer redirects to it: `Runtime.maxMemory`, `File.toPath`, `Files.readString`, `System.getenv`, `Collections.emptyNavigableMap` (a mutable `TreeMap`), `Spliterators.emptySpliterator`, `ConcurrentHashMap.newKeySet`, `Package.getImplementationVersion` (always null), `Class.isAnonymousClass` (judged from the class name), `Method.invoke` (wraps an exception the invoked method throws in `InvocationTargetException`, as the JDK does; TeaVM lets it escape, so Guava's EventBus let a subscriber's exception end the game), `Thread.yield` and Forge's `AITimeoutTracker.check` (both return to the event loop once the module has held it for 100 ms by the monotonic clock, through a zero-length sleep, which always goes through a timer; TeaVM's yield switches only on every 30th call and by `Date.now()`; `stallNextAiCheck` makes the next AI check sleep once, for the parity gate's `late-ai` row), `Thread.getName` (`Thread-<id>` for a thread created without a name, as on the JDK, where TeaVM answers null), both `Character.UnicodeBlock.of` overloads, `Thread.stop`, which does nothing because futures run inline, and `Thread.join(long)`, which sleeps until the thread ends or the time passes, so that the other threads run meanwhile: Leyline's shutdown joins the game loop it has just told to stop. |
| `openjdk/JdkSort`, `TimSort`, `ComparableTimSort` | The JDK's TimSort, because TeaVM's merge sort orders elements under contract-breaking comparators differently. The two sorts are OpenJDK sources under GPLv2 with the Classpath Exception; see `openjdk/NOTICE.md`. |
| `RandomTemplate` | Source of the JDK's `Random.nextInt(int)` body; TeaVM's inherited algorithm draws different numbers from the same seed. |
| `FiberGrow` | `Arrays.copyOf` for `Fiber`. Once `copyOf` can suspend, `Fiber.push` recurses into itself. |

## Replaced class-library classes

| Class | Reason |
|---|---|
| `THashMap`, `THashSet`, `TLinkedHashMap` | JDK hash spreading, table sizing and tree bins, so that iteration order matches the JVM. |
| `TConcurrentHashMap` | The same, for `ConcurrentHashMap` (deck and card pools iterate it). |
| `TThreadLocal`, `TInheritableThreadLocal` | A thread with no value of its own in an inheritable thread local takes the value most recently set on any thread. TeaVM cannot hook thread creation safely, so this stands in for inheriting from the creator. Forge seeds its random source in one just before the match thread starts, and TeaVM's version started every game thread unseeded. |
| `TCopyOnWriteArrayList` | One snapshot per iteration, and no `Iterator.remove`. TeaVM's `removeIf` used it and threw. |
| `TLinkedBlockingDeque` | Weakly consistent iterators, so that removing during iteration behaves as on the JDK. |
| `TObject` | A thread that meets a busy `synchronized` monitor gets it once it is released. TeaVM 0.17.1's WasmGC module never resumed such a thread, so Leyline's delivery thread, which waits for the session lock while a receive holds it, lost every game update made after that receive returned. The thread now queues a hand-off and sleeps until the releasing thread makes it the owner. The parity gate's monitor report and `late-ai` row cover it. |

## Added class-library classes

These are missing from TeaVM 0.17.1. The blocking ones wait on the object
monitor, which cooperative threads (TeaVM's async mode) turn into a yield.

| Class | Reason |
|---|---|
| `TCompletableFuture`, `TCompletionStage`, `TCompletionException` | Match results and the receive handshake. Dependents run on the completing thread. |
| `TExecutors`, `TExecutorService`, `TScheduledExecutorService`, `TScheduledFuture`, `TFuture`, `TFutureTask`, `TRunnableFuture`, `TThreadFactory`, `TRejectedExecutionException`, `TTimeoutException` | Forge's AI evaluation and Leyline's match threads. A pool thread is a cooperative thread, and a future runs inline at most once. |
| `TLinkedBlockingQueue`, `TBlockingDeque`, `TSemaphore`, `TCountDownLatch` | Hand-off between the engine thread and the receiving thread. |
| `TLock`, `TReentrantLock`, `TReadWriteLock`, `TReentrantReadWriteLock`, `TLockSupport` | Locks with owner tracking on one monitor (one thread runs at a time). |
| `TConcurrentLinkedQueue`, `TConcurrentLinkedDeque`, `TConcurrentSkipListMap`, `TCopyOnWriteArraySet` | Concurrent collections with the JDK's iteration order and snapshot iterators. |
| `TAtomicReferenceArray`, `TLongAdder` | Plain fields, since only one thread runs at a time. |
| `TStringJoiner`, `THexFormat` | Used by Leyline and Kotlin's standard library. |
| `TMessageDigest`, `TInvalidParameterException` | Only reached by the catalog-descriptor path, which the module never takes; it throws if called. |
| `TNormalizer` | Canonical decomposition for the Latin letters with diacritics (U+00C0–U+017F), which covers every accented character in card names, so that names typed without accents resolve as on the JVM. The parity gate's canary folds every such catalog name on both sides. |

## Library stand-ins

| Class | Reason |
|---|---|
| `org.slf4j.LoggerFactory` | slf4j finds providers through `ServiceLoader`. This one writes ERROR to standard error (`console.error`) and WARN to standard output (`console.log`); CheerpJ's logback writes every level to standard output. |
| `org.tinylog.Logger`, `Sink`, `TaggedLogger` | Forge logs through tinylog, whose configuration is loaded through reflection. |
| `io.sentry.Sentry`, `Breadcrumb`, `protocol.SentryId` | Forge's crash reporting, which does nothing in the browser. |
| `sun.misc.Unsafe` (`src/wasmUnsafe`) | An empty class, so that Guava's checks for `Unsafe` resolve and fall back to plain fields. |

The module also replaces two Forge classes (`src/wasm/java/forge`).
`forge.model.FModel` keeps only the accessors a browser match reaches.
`forge.util.Localizer` reads `en-US.properties` directly instead of through a
`URLClassLoader`.
