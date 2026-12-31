# CI and publication

`tools/ci/ci_scope.py` picks what a pull request runs from the files it changes:

| scope | changed files                                                   | runs                                                                            |
| ----- | --------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| docs  | only Markdown that no build, test or release step reads         | relative links and anchors (`tools/ci/docs-links.mjs`), CI gate                 |
| web   | also styles, stories, frontend unit tests, some release tooling | that, script checks, UI (including transport), frontend distribution, Storybook |
| full  | anything else, unknown paths included                           | everything                                                                      |

Main and manual dispatches run in full, with one exception: a push to main that changes only
such Markdown takes the docs scope when the newest Web CI run of the commit before it ended green. If that run
failed, was cancelled or has not finished, main runs in full. A manual dispatch builds the engine and
runs Wasm parity fresh by default. On branches other than main, a newer push cancels the run
before it. A running main run finishes; only the newest later run waits behind
it, and it replaces any run already waiting.

After a squash or native stack merge, main can reuse a successful internal PR run when its
`ci-proof` artifact names the same Git tree and all regular gates.
For a merged native stack, lookup prefers its final PR after verifying the stack
is closed and its tip shares the associated PR’s exact merge commit and repository.
Tree identity includes tracked build configuration and submodule pins. It is
read from the tested checkout, including GitHub's temporary PR merge commit.
Different content, partial coverage, missing or expired proof, and lookup or
download errors cause a full main run. The main CI gate records the source run
when proof is reused. SHA-bearing release builds are still produced from main.

Publish Forge Web, started by hand, builds at once, beside main's Web CI. Before it sends anything to the server it waits up to
45 minutes for that CI to pass at its exact commit, including the CI gate. Failed or cancelled CI blocks publication.
A run that [starts by itself](#releases-that-start-by-themselves) waits for that CI before it builds.
Publication restores the browser engine `main` already built for the same inputs, or
compiles it when there is no verified entry ([Engine cache](#engine-cache)); the job summary
says which. It then builds with production configuration, uploads private source maps, and packages pages
and server in one archive.

## Releases

A release never stops the site, and one that does not work goes back by itself. `tools/release/publish.ts`
sends the archive to the server and answers its questions over one SSH connection:

1. **On a copy.** The server starts the new version on a copy of its data. The copy has no way out to the
   internet and is reachable only through that connection. The robot pastes a deck and plays a guest Commander game with it, then signs in
   with a code made for this copy, pastes a deck and finds it saved. If it fails twice, the release stops and players notice nothing.
2. **The switch.** The new pages replace the old ones in place. If the server program changed, the new one starts
   beside the old one and takes over when it answers; otherwise the server is not touched.
3. **On the live site.** The robot pastes the same deck and plays one guest Commander game at https://forgeweb.app. If it fails twice, or the
   run is cancelled or loses its connection, the server switches back to the previous version, and the run is red.
   A release that changed the database's schema stays, because the previous server would refuse to start on it: the run is red and says so.

Which files stay for open pages, and in what order to switch, is the same on any host: [Running the server](deployment.md#putting-a-new-build-live).

The server takes one release at a time (a run started by hand waits up to 30 minutes for a running one) and refuses a commit older than the live one, whatever GitHub starts, late or twice.

Only a release that stayed is recorded (`deployed-release`), gets release notes and is reported to error tracking, under the
name its browser errors carry: the date and short id of its commit, `2026-12-30 0f8e77f`. A red release whose database change keeps it live is not reported;
error tracking learns of it from its first browser error.

### Releases that start by themselves

The repository variable `FORGE_WEB_AUTO_RELEASE` decides:

| value         | what happens                                                                                         |
| ------------- | ---------------------------------------------------------------------------------------------------- |
| anything else | off, also when it is not set                                                                         |
| `dry`         | a rehearsal: everything up to the server's decision, which the run's summary shows. Sends no release |
| `on`          | releases                                                                                             |

Set it only when the server's release script knows these runs. A run started by hand publishes at any hour, whatever the variable says.

**Start.** Publish Forge Web also runs when `Engine cache` completes on `main`, and on a timer every two hours. The timer is a safety net for
a release that had to wait: GitHub may start it hours late, or not at all. A run releases the newest commit on `main`. It ends green, before
building anything, when players already have that commit, when only docs changed since the live commit (the docs scope
[above](#ci-and-publication)), when main's tests did not pass, or after a red release (`tools/ci/start-release.mjs`). Self-started runs go
one at a time.

**What may go out when.** After the build the server compares the engine's id and the server program and settings with what players have.
A release that changes the engine goes out only when players got the last new engine at least 6 hours ago, because a returning player downloads
each of them. Releases by hand count too. An undo does not: the clock stays where it was. If the server does not know when that was, the
release waits. One that changes only the server waits while a game of a draft pod is running (`draftGames` in `/api/health`), because a new
server ends those games; the server asks again right before the switch. Any other goes out at once. One that has to wait ends green, and its
summary says "Waits" and why. Nothing is queued: the next start, whatever starts it, releases the newest commit if it may go out then.

**After a red release** nothing starts by itself until a run started by hand is green. Red is any failed Publish Forge Web run,
also one that failed before it reached the server. A cancelled run and a rehearsal are never red. The server also holds self-started
releases after it took a release back, for any reason, until the next release by hand.

**The robot** is the production smoke (`e2e/production/production-smoke.spec.ts`). In desktop Chromium it
downloads the engine's startup objects from the release manifest and checks each one with the loader's own rule
(`bodyForm`): HTTP 200, and a body that, after the browser's content decoding, is a form of the object the loader
accepts; a brotli object that arrives as its stored bytes names the missing `Content-Encoding: br`. It checks that
the server answers `/api/health` through the site, because a guest's game runs without it. It then pastes
[`pasted-deck.txt`](../e2e/production/pasted-deck.txt), an Arena-style Commander list with an edition and number on
every line, and fails if the list is refused, a card is not found, or the deck is not Krenko and 99 cards. It starts a
guest game against the AI with that deck, checks that the game deals 99 cards with Krenko in the command zone, keeps
the opening hand and passes priority once, and fails unless the board changes. It does not compare the other 99 names.
A deck that the engine could not check counts as `[engine start]`. Failures name their stage:
`[release objects]`, `[server]`, `[deck paste]`, `[engine start]`, `[board]` or `[account]`. No robot game starts from
a ready-made deck, and card pictures are not checked. It enters with `?traffic=smoke` and blocks the analytics host, browser
error reports and replay uploads, so it adds nothing to player metrics or replay storage.

Run it on demand with the `Production smoke` workflow (optional `release` input: the
commit the site must serve) or locally with `bun run production:smoke [--release <sha>]
[--url <origin>]`.

## Replay memory test

`bun run test` runs the [replay lifecycle test](../client/src/engine/replay/browser-replay-lifecycle.test.ts)
once, in a separate Bun process with `BUN_JSC_useConcurrentJIT=false`. On Bun
1.3.11, concurrent compilation can keep extra collectors alive through native
roots. The exact cause is unresolved. Synchronous compilation keeps the JIT
enabled and the weak-reference assertions intact. Other tests and production
use Bun's defaults.

The main run saves its results in `test-results/unit/junit.xml` before the
isolated run writes `test-results/junit.xml`.

## Local CI lanes

`bun run ci:local` (`tools/ci/ci-local.mjs`) prints the lanes Web CI would run for a
pull request from this branch: the commits since the merge base with `origin/main`
(`--base <rev>` picks another base). It uses the same scope classifier as CI,
prints commands and rough costs, and notes uncommitted changes. It runs nothing.

`bun run ci:local -- <lane> [<lane>...]` runs those lanes' commands in order and stops at
the first failure; `--all` runs every selected lane. A lane the diff does not select still
runs when named. Naming a job that only CI can run, such as `report` or `gate`, rejects the
whole request with exit 2 before anything runs. `product`, `engine` and
`engine-messages` need the assets built by `browser-runtime` or
`bun run browser:assets`. Local runtime lanes use the server and frontend
sources; CI uses sealed distributions. Pick the lanes your change could break,
and report what ran and why anything was skipped.

## Engine cache

The engine build and the Wasm parity gate depend only on the engine's inputs, so Web CI keeps
their results in the Actions cache (`tools/ci/engine-cache.mjs`). A frontend or tooling
change that still runs the browser jobs, a re-run and the push after such a pull request
skip TeaVM, the catalog and, where it runs, the gate.

**Engine key** (`browser-engine-v1-<hash>`), every input of `browserAssets` before its release
step, read from the checkout after Java is set up (the TeaVM version comes with the version catalog):

| input                                                    | why                                                                                                     |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Leyline pin (`HEAD:leyline`), checked out at that commit | the engine, its harness, decks, puzzles, Gradle wrapper and Leyline's library versions                  |
| Forge pin (`leyline` `HEAD:forge`)                       | card scripts and resources for the catalog, the Forge jars                                              |
| `browser-engine/` (Git tree)                             | Gradle build, sources, licenses, versions. Excludes `tools/`, `src/wasmParity/`, `wasm-parity/`, `*.md` |
| `browser-engine/tools/build-browser-catalog.py`          | `browserCatalog`                                                                                        |
| `content/card-images.sqlite`                             | the catalog's card image map                                                                            |
| `content/draft-guides/` without its `*.md`               | the catalog's draft guides                                                                              |
| `tools/dev/bootstrap.mjs`                                | prepares the Forge jars the build resolves                                                              |
| JDK vendor and runtime version                           | the build JDK; TeaVM compiles JDK classes its class library lacks from it                               |
| Python version                                           | the catalog script's zip and gzip output                                                                |
| OS and architecture                                      | the runner                                                                                              |
| `ENGINE_BUILD` (the workflow's build command)            | Gradle properties such as `-PwasmOptimization` shape the module                                         |

A committed input that differs from `HEAD`, a Leyline checkout off its pin or a missing tool
fails the key step, and the job builds fresh.

The entry holds `browser-engine/build/wasm/engine-wasm.wasm.gz`, its loader,
`client/public/browser-engine/catalog/` and the release step's brotli encodings of them
(`browser-engine/build/release-brotli/`, kept by content), with a manifest of each file's size and SHA-256 and the key.
`.github/actions/engine-cache` computes the key, restores the entry and verifies it. It rejects an
entry whose key, files or hashes differ from the manifest. Without a verified entry it
deletes whatever was restored and the full build runs. On a verified hit the `Browser runtime`
job skips Gradle, the Forge preparation and the build, and runs only the release step
(`browser-engine/tools/build-browser-release.mjs`): the worker from this tree's sources and
`release.json` with this commit. A fresh build saves its entry after the upload.

**Parity keys**: the gate stores two passes, so a changed puzzle does not replay the games.

| key                                | the engine key plus                                                                                                                                                                                                                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<engine key>-parity-<hash>`       | `browser-engine/src/wasmParity/`, `browser-engine/wasm-parity/`, the replay scripts (`wasm-parity.ts`, `wasm-ai-replay.ts`, `wasm-engine-node.ts`), `client/src/engine/generated/messages.json`, `bun.lock` (protobufjs), the Node version, `PARITY_COMMAND`, `e2e/fixtures/` and `client/public/challenges/` |
| `<engine key>-parity-games-<hash>` | the same, but of the two puzzle directories only the puzzles `games.tsv` names                                                                                                                                                                                                                                |

The first key holds both puzzle directories whole because the gate starts every puzzle in them on the JVM
and on the module. With a pass under it the gate plays nothing. With a pass of the games alone it
plays only the puzzle starts and the answers that need no game (sealed pool, draft, canaries). Otherwise it
plays everything. The step summary names which. A failed gate stores nothing.

**The gate's engine**: the `Wasm parity` job plays the engine the run's `Browser runtime` job built or
restored, not a compile of its own. `engine-cache.mjs accept` first requires that the build's manifest
carries the engine key this job computed from its own checkout, and that the module and loader have the
recorded hashes; anything else fails the job. The compile is reproducible: the module a release compiles for
itself is byte-identical to the one Web CI built under the same key. Without a key (a `fresh-engine`
dispatch or a failed key step) the gate compiles its own module.

Always fresh: the nightly wide parity (its own workflow, no cache), a `workflow_dispatch`
of Web CI unless `fresh-engine` is unset, and any run whose key step failed. Pull requests,
`main` pushes and the Leyline pin's dispatch use the cache: the key covers the Leyline and Forge
pins, so a new pin misses and builds fresh, and only a rebuild on a newer Forge Web main with the
same pin reuses an entry.
Entries written by a pull request are visible only to that pull request; `main`'s are visible
to every branch.

A main push that reuses its pull request's proof, as after a Leyline pin merge, builds no engine
and so saves none. The `Engine cache` workflow (`.github/workflows/engine-cache.yml`) runs after
every Web CI run of a main push, computes both keys for current main and, for each one main has
no entry for, builds the engine or runs the gate on that engine and saves the result. It checks out main and
builds there: it never reads the triggering run's artifacts or a pull request's entries, so a
pull request cannot seed what main or a release uses.

**Publication** uses the same action and the same steps: on a verified hit it skips Gradle and the
Forge preparation and runs only the release step, otherwise it compiles with `ENGINE_BUILD`. It saves no
engine entry. It runs on `main`, and GitHub lets a run restore entries of its own branch and
the default branch only, so an entry a pull request saved is never a hit. A release started by hand or by the
timer waits for Web CI, not for the `Engine cache` workflow: it compiles when that one has not finished yet.

An entry is immutable: to drop a bad one, `gh cache delete <key>`.

## Nightly wide Wasm parity

`.github/workflows/wasm-parity-nightly.yml` runs `bun run engine:wasm-parity-wide` at
02:17 UTC every night and on `workflow_dispatch`. Each game plays on the JVM twice and in
the Wasm module, and the run sorts each into `pass`, `module` (the module disagrees with
both JVM runs) or `jvm-flaky`. The job fails on any `module` verdict.

The seed is the UTC day number since 1970, so each night draws a new matrix; a dispatch
can pass `seed` to replay one night. `wasm-parity-matrix.ts` rejects seeds above 214747,
because game seeds are `seed * 10000 + index` and the engine reads them as a Java int.

Sizes are the script's defaults (`--ai-vs-ai 20 --constructed 20 --puzzles 40`): 80 wide
games, plus 340 puzzle starts in the first run. The first run on the GitHub
runner took 29 minutes, 28 of them in the parity step, so nothing was cut; the job's
timeout is 60 minutes. Larger sizes are one line in the workflow.

The report (`wide.md`) goes to the job summary, and the report with its verdict files
uploads as the `wasm-parity-wide-<seed>` artifact, kept 14 days. The workflow is never a
required check and not a release gate: a red night is a lead to reproduce with its seed, not
a merge or release block. Publication waits for Web CI, including its fixed
Wasm parity gate. It then plays the release
before and after players get it ([Releases](#releases)).

Before shipping a change to the TeaVM version, its optimisation level (`-PwasmOptimization`)
or the Wasm runtime, dispatch the wide run on the branch and read its report. Those are the
changes where it has caught real divergences. This is guidance; CI does not enforce it.

## Leyline pin

The Leyline pin workflow (`.github/workflows/leyline-pin.yml`) checks Leyline
main when a dispatched Web CI run on the pin branch finishes its gate, on a
15-minute schedule that GitHub often skips, and on manual dispatch. When main's
`leyline` pin is behind it, the workflow
keeps one open pull request, `Pin Leyline main <sha>`, on `automation/leyline-pin`.
Each update rebuilds that branch as one commit on current main and lists the
Leyline pull requests in the range. The commit also regenerates the GRE
descriptor (`client/src/engine/generated/messages.json`) from that Leyline's upstream
proto and rename map. The same `bun run gre:proto` generator reads the granted
keyword names (`generated/granted-keywords.ts`) from its keyword table and the
prompt IDs and optional action meanings (`generated/prompt-catalog.ts`)
from `engine/prompts.json`. The `Server (Bun)` job runs
`bun run gre:proto:check` and fails when a committed generated file differs from
the pinned Leyline. A Forge Web main merge also rebuilds it, so
the pull request always tests current main. Polling needs no credential in Leyline.

Pushes by the job token leave the pull request's own Web CI waiting for
approval, so the workflow dispatches a full Web CI run on the branch instead.
The pull request's checks omit dispatched runs, so that run's gate job also
posts its result as a `CI gate` commit status on the head, which satisfies the
required check. Each pin run deletes the pull request's runs still waiting for approval
(`clearHeldRuns`), so none stays in the approval queue past the next pin run, at most about 15
minutes. While a run has not finished its gate, the next Leyline
commit waits instead of cancelling it. Once the gate and the test report finish,
the run's last job dispatches the pin workflow. Any pin run counts a dispatched
run as finished once its `CI gate` job has completed: a newer Leyline main or
Forge Web main rebuilds the branch and dispatches Web CI, whose start cancels
the rest of the superseded run; a current pin ends the chain without a new run.
A failed dispatch leaves the run green, and the schedule picks the pin up later.
After a squash
merge, main reuses that dispatched run's proof when the tree is unchanged.

The workflow rewrites the branch only while it holds the workflow's own single
commit. A coupled fix pushed onto the branch stops updates and leaves one
comment per Leyline commit; merge the pull request, or close it and delete the branch, to resume. The
workflow closes its own pull request once main already pins Leyline main, or
pins a Leyline commit that is not on Leyline main; the latter also warns until
main pins a Leyline main commit again. Closing the workflow's own pull request
is not a pause: the next poll reopens one from the same branch.

Release starts by merging the latest green pin pull request.

## Runtime browser proof

Every full run uses two fixed Chromium jobs:

| Job               | Command                           | Coverage                                                          |
| ----------------- | --------------------------------- | ----------------------------------------------------------------- |
| Runtime (product) | `bun run e2e product --workers=1` | Guest starter, account deck, Draft; four no-game bootstrap checks |
| Runtime (engine)  | `bun run e2e engine --workers=1`  | Match reload, worker crash recovery, two-person hand privacy      |

The [six scenarios and coverage trade-offs](adr/013-prove-claims-at-the-lowest-layer.md#six-real-browser-games-in-web-ci)
apply equally to PRs, main and dispatches. The bootstrap checks cover render
crash recovery, first paint and retry after failed JS and CSS preloads.
No changed-test selection, lane
weights, WebKit rerun or nightly browser journey. No GRE, catalog, Browser Local
or curated replay browser gates. [`e2e/suites.json`](../e2e/suites.json) defines
suite membership. Run `node --test tools/ci/ci-browser-selection.test.mjs` to
check the boundary without starting a browser.
Use [local browser checks](local-iteration.md#browser-checks) for manual runs,
including challenges and live telemetry.

One more job runs only when asked for and is no part of the gate: the
[engine copy test](local-iteration.md#engine-copies) in Chromium, Firefox and WebKit, on the engine and server that run built. Its log
has one line for each return.

```bash
gh workflow run web-ci.yml --ref <branch> -f fresh-engine=false -f match-copies=true
```

It does not run on `main`, where a failed run would stop the release of that commit.

The required `CI gate` waits for both jobs. They run in parallel, with
isolated suite state, and upload diagnostics as `test-results-runtime-product`
and `test-results-runtime-engine` (one day).

Reporting and the required gate use `!cancelled()` rather than job-level
`always()`. They remain eligible after test/build failure, so failed jobs still
fail the gate and publish available diagnostics. Ordinary cancellation stops
obsolete reporting instead of retaining the concurrency slot. The only
cancellation-resistant step is stopping build JVMs, bounded to one minute.
Cancelled runs do not produce a successful proof receipt. This follows
[GitHub's cancellation guidance](https://docs.github.com/en/actions/how-tos/troubleshoot-workflows).

## Build and test pyramid

UI validation and the three distribution builders use separate hosted runners.
`Frontend distribution` builds once, tests public pages against that Vite preview
and seals the same `dist` for both runtime jobs. This costs another runner setup
and can start journeys even if UI validation later fails. In [one run before the split](https://github.com/delebedev/forge-web/actions/runs/52018735543),
checks (123 s), driver (44 s) and transport (93 s) occupied 260 s of the
304 s UI job. They still gate CI, but no longer delay artifact delivery.
The server builder validates and packages the compiled Bun server and
cross-compiles the linux-arm64 release binary. It needs neither Java nor Forge,
so it checks out Leyline without its nested submodules.
The browser runtime builder prepares pinned Forge dependencies, then runs
`bun run browser:assets`, the command publication compiles the engine with; what it
builds, the Wasm module and its license check included, is in `browser-engine/README.md`. A separate
`Browser runtime checks` job runs the browser-engine Gradle checks at the same
time, so runtime lanes start as soon as the artifact is sealed. The `Wasm parity` job runs the
parity gate (`wasmParity`, see `browser-engine/README.md`) on Node 26 beside those lanes, on the sealed
engine, unless the engine cache holds a pass for the same inputs. The gate's negative control needs a
second module compile and stays a manual check. The required gate waits for all three jobs. Gradle and the engine build run on Java 21.
Gradle caches task outputs using its tracked input fingerprints. Every browser-engine class path,
tests included, leaves out the libraries the shipped engine never reaches. Configuration
caching is enabled.
CI uses the compiler inside the Gradle process and stops Gradle after assembly.
`.github/actions/gradle` restores Gradle caches in the three Java jobs, the Wasm parity
nightly and publication. Only Web CI on `main` writes them, so a pull request cannot
seed the cache that later runs read. The same action makes Gradle resolve Maven
Central artifacts from Google's Central mirror first: Central rate-limits runners
(HTTP 429), and Gradle fails on that error rather than trying the next repository.
Central and the Gradle Plugin Portal still serve what the mirror lacks. A failed
download becomes an error annotation naming the URL and status, since Gradle can
print it under an unrelated heading such as a configuration cache error.
Both Java jobs and publication restore the pinned Forge commit's Maven repository
from the Actions cache. A hit skips Maven, so Forge preparation does not depend on
Maven Central. A miss installs Forge with up to three attempts and saves the
repository when the job succeeds.
Bun installs enforce `bun.lock` and use no persistent cache.

Both runtime jobs wait for the frontend, server and browser runtime builds, not
for the engine JVM checks. They verify sealed server, frontend and browser
assets against the tested tree, Leyline pin, variant, producer run/attempt and
file hashes. Failed-job reruns can reuse artifacts from an earlier attempt
of the same run and tree. Runtime jobs launch the server binary directly;
they need no Java or nested Forge checkout.

| Required claim                                                                    | Proof layer                                                           |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Formatting, types, reducers, stores, prompt rules and bootstrap helpers           | UI checks                                                             |
| HTTP contracts, persistence and packaging                                         | Server tests and offline parity on the compiled server                |
| JVM engine adapter and shipped dependency graph                                   | Browser-engine JVM checks                                             |
| Story interactions, declared layout modes and focused screen checks               | [Storybook](storybook.md#storybook-in-ci)                             |
| Replacement prompts, match routes, start notices, page updates and course results | Vite-only `transport` suite; no engine or real login                  |
| Saved engine prompts still match the shape the UI tests consume                   | [Saved engine messages](saved-engine-messages.md) on the built engine |
| The Wasm module agrees with the JVM on games, pool, draft and canaries            | Wasm parity gate                                                      |

`build:ci` omits the TypeScript pass because `check` runs in parallel in the
required UI job. Normal `build` retains it for local and release callers. Java artifacts
are built for every full-scope revision; an uncertain path never bypasses checks.

Each substantial CI command emits duration, credential-free process-role RSS,
and cgroup memory/CPU/swap counters under `test-results/ci`. Managed browser
suites also emit per-test JSON and JUnit with suite-specific paths. Runner samples
measure the whole job container; counters are cumulative, so compare before/after
values and report queue/startup separately from execution using workflow metadata.

The Test report job publishes a run summary after the gate, including failed or
reused-proof runs, except in the docs scope. It shows reported outcomes by suite, job queue and occupancy
times, command durations, sampled memory versus limits, CPU consumption and
memory event deltas. Earlier successful producer attempts remain identified on
partial reruns. Retry delay is included in trigger-to-gate time and marked as
such. Gradle cached outcomes are labelled; they are not presented as newly
executed tests. Coverage and historical flake rates are outside this report.

Rollback workflow, suite boundaries and proof logic together. Keep the required
`CI gate` name.
Production publication still requires successful CI for the exact main SHA.
