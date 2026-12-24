# CI and publication

Web CI runs for every push to `main`. Main requires every regular gate. PRs select build scope and browser proof
breadth independently from their changed paths. A manual Web CI
dispatch always runs the full suite, and by default builds the engine and runs the Wasm parity
gate fresh (see "Engine cache").

Every pull request push runs the full set its scope selects: a full-scope pull request runs
the Wasm parity gate (nothing to play when the engine and the puzzles are unchanged) and the six runtime lanes (product, GRE, catalog and
engine journeys, about 11 minutes each at full breadth). A newer push cancels the run before it.
The runtime lanes run the changed specs and the representative cases on a pull request and
every case on `main`; the gate fails a run whose runtime lane failed or skipped. Light-scope
pull requests never build the runtime, so they run neither.

After a squash or native stack merge, main can reuse a successful internal PR run when its
`ci-proof` artifact names the same Git tree and all regular gates. Only full-breadth proof can be reused. Representative PR proof never bypasses
main regression checks.
For a merged native stack, lookup prefers its final PR after verifying the stack
is closed and its tip shares the associated PR’s exact merge commit and repository.
Tree identity includes tracked build configuration and submodule pins. It is
read from the tested checkout, including GitHub's temporary PR merge commit.
Different content, partial coverage, missing or expired proof, and lookup or
download errors cause a full main run. The main CI gate records the source run
when proof is reused. SHA-bearing release builds are still produced from main.

Publish Forge Web waits up to 45 minutes for successful main Web CI at its exact
commit, including the CI gate. Failed or cancelled CI blocks publication.
Publication builds with production configuration, uploads private source maps,
validates the new server distribution and packages the release. Source tests,
curated autoplay games, release-classifier tests and packaging tests belong
to Web CI.

After publishing and recording a release, Publish Forge Web plays the production smoke
(`e2e/production/production-smoke.spec.ts`) against https://forgeweb.app through its public
edge, as players reach it. In desktop Chromium it downloads the engine's startup objects from
the release manifest and checks each one with the loader's own rule (`bodyForm`): HTTP 200,
and a body that, after the browser's content decoding, is a form of the object the loader
accepts; a brotli object that arrives as its stored bytes names the missing
`Content-Encoding: br`. It then starts a guest game against
the AI with a ready-made 60-card deck, waits for the opening hand, keeps it and passes
priority once, and fails unless the board changes. Failures name their stage:
`[release objects]`, `[engine start]` or `[board]`. Only network failures are retried, once.
The smoke is its own job (the reusable `Production smoke` workflow, on the same Ubuntu
24.04 image as the CI browser jobs), so a failure turns the publish run red after the
deployed revisions are recorded; release notes then wait for a manual dispatch. The
smoke enters with `?traffic=smoke` and blocks the analytics host, browser error reports
and replay uploads, so it adds nothing to player metrics or replay storage.

Run it on demand with the `Production smoke` workflow (optional `release` input: the
commit the site must serve) or locally with `bun run production:smoke [--release <sha>]
[--url <origin>]`.

The production release classifier still compares the cumulative diff against
the live backend. Candidate-image preflight, backups, cutover and public health
verification remain deployment responsibilities. Their operating procedure is
owned by the deployment runbook.

Full-breadth Web CI runs all Bun unit tests, Python script tests, native Node
checks, server tests, browser-engine JVM tests,
SEO and distribution checks. Product and local gameplay journeys
run in parallel lanes. They cover login, deck import and editing, match setup,
challenges, catalog mechanics, priority and recovery. Login,
import, deck editing, setup, news and desktop challenge journeys share one
isolated product server and Vite instance. Each test gets a fresh browser
context; gameplay tests retire their local workers. Catalog checks retain their
catalog-only configuration.

Browser Local combines the validated browser runtime assets with the UI job's tested
frontend distribution for the bundled-puzzle play and next-challenge
journey and one bundled combat puzzle, on Wasm,
the only engine runtime. It then plays every bundled puzzle at 390x844
(`challenge:browser:check --plays`): each solution must end Solved and each
puzzle's tempting wrong line must not. The full `challenge:browser:check` sweep
(daily pick, loss and retry, load-error recovery) is a local helper.

The runtime lanes run the full [engine suite](../e2e/suites.json) in Chromium. It is a fixed list
of at most ten tests and five minutes ([ADR 013](adr/013-prove-claims-at-the-lowest-layer.md)),
which `tools/ci/engine-list.test.mjs` enforces. Wider cases carry the `@nightly` tag and run in the
[nightly engine journeys](#nightly-engine-journeys).
The first lane also checks that a [constructed match resumes after a reload](../e2e/engine/resume.spec.ts)
in WebKit at iPhone size. See [local iteration](local-iteration.md#engine-journeys-in-other-browsers)
to run the journeys in Firefox, WebKit or an emulated device.

Screenshot and video authoring, live telemetry delivery and additional device
viewports remain explicit local helpers. The live telemetry check sends real events to
external sinks. Worker recycling is covered by deterministic lifecycle tests. The Wasm
parity gate plays a fixed game matrix on `main` and on full-scope pull requests; the nightly wide Wasm parity run below is the only check that draws new
seeded games each night. There is no long-soak check. Run exploratory gameplay when
investigating a specific issue.
Draft runs in the product browser suite; Sealed remains
parked without an active browser journey.

The `Saved engine messages` job runs on every full-scope run, which includes each Leyline pin and
`browser-engine` change. On the engine the `Browser runtime` job built, it plays each saved prompt again
and fails when the engine's messages no longer have the saved shape
([Saved engine messages](saved-engine-messages.md)). No other job waits for it except the gate.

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
(`--base <rev>` picks another base). It reads the same selection as the `Classify changes`
job (`ci_scope.py --explain`) and the runtime lane plan (`ci-lanes.mjs`), so each
`journeys-N` lane lists the suites and cases its CI job would run. For each lane it prints
why it runs, its local commands and a rough cost, and notes uncommitted changes, which CI
does not see. It runs nothing.

`bun run ci:local -- <lane> [<lane>...]` runs those lanes' commands in order and stops at
the first failure; `--all` runs every selected lane. A lane the diff does not select still
runs when named. Naming a job that only CI can run, such as `report` or `gate`, rejects the
whole request with exit 2 before anything runs. `journeys-1` skips the WebKit resume its CI
job runs, and the plan says so. The
`journeys-N`, `engine-messages` and `browser-local` lanes need the browser assets the `browser-runtime` lane
(or `bun run browser:assets`) builds, and run the server and frontend from source where CI
uses the sealed builds. `ci-local.test.mjs` fails when a Web CI job has no lane, a lane's
scope differs from its job's condition, or a local command is not one its job runs.

Running every lane locally is slow (the engine build, the Wasm parity gate and six journey
lanes run one after another), so pick the lanes your change could break and say in the pull
request body which lanes ran and which were skipped, with why.

## Engine cache

The engine build and the Wasm parity gate depend only on the engine's inputs, so Web CI keeps
their results in the Actions cache (`tools/ci/engine-cache.mjs`). A frontend or tooling
change that still runs the browser jobs, a re-run and the push after such a pull request
skip TeaVM, the catalog and, where it runs, the gate.

**Engine key** (`browser-engine-v1-<hash>`), every input of `browserAssets` before its release
step, read from the checkout after Java is set up (the TeaVM version comes with the version catalog):

| input                                                    | why                                                                                                          |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Leyline pin (`HEAD:leyline`), checked out at that commit | the engine, its harness, decks, puzzles, Gradle wrapper and Leyline's library versions                       |
| Forge pin (`leyline` `HEAD:forge`)                       | card scripts and resources for the catalog, the Forge jars                                                   |
| `browser-engine/` (Git tree)                             | Gradle build, engine sources, licenses and versions. Excludes `tools/`, `src/wasmParity/` and `wasm-parity/` |
| `browser-engine/tools/build-browser-catalog.py`          | `browserCatalog`                                                                                             |
| `content/card-images.sqlite`                             | the catalog's card image map                                                                                 |
| `content/draft-guides/`                                 | the catalog's draft guides                                                                                   |
| `tools/dev/bootstrap.mjs`                                | prepares the Forge jars the build resolves                                                                   |
| JDK vendor and runtime version                           | the build JDK; TeaVM compiles JDK classes its class library lacks from it                                    |
| Python version                                           | the catalog script's zip and gzip output                                                                     |
| OS and architecture                                      | the runner                                                                                                   |
| `ENGINE_BUILD` (the workflow's build command)            | Gradle properties such as `-PwasmOptimization` shape the module                                              |

A committed input that differs from `HEAD`, a Leyline checkout off its pin or a missing tool
fails the key step, and the job builds fresh.

The entry holds `browser-engine/build/wasm/engine-wasm.wasm.gz`, its loader,
`client/public/browser-engine/catalog/` and the release step's brotli encodings of them
(`browser-engine/build/release-brotli/`, kept by content), with a manifest of each file's size and SHA-256 and the key.
`Verify restored engine` rejects an entry whose key, files or hashes differ from the manifest,
deletes what it restored and lets the full build run. On a verified hit the `Browser runtime`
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
pull request cannot seed what main or a release uses. A release waits for Web CI, not for this
workflow.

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
a merge or release block. Release gating is Web CI's Wasm parity gate and the Browser Local
smoke, which Publish Forge Web waits for; the production smoke in Publish Forge Web then
checks the live release after deployment. The nightly wide run is a signal read the next
morning.

Before shipping a change to the TeaVM version, its optimisation level (`-PwasmOptimization`)
or the Wasm runtime, dispatch the wide run on the branch and read its report. Those are the
changes where it has caught real divergences. This is guidance; CI does not enforce it.

## Nightly engine journeys

`.github/workflows/engine-nightly.yml` runs the engine suite's `@nightly` tests at 03:47 UTC every
night, on `workflow_dispatch`, when `main` takes a new Leyline pin or browser engine, and on a pull
request that changes an engine journey. They cover later turns, more seeds and formats of resume
and recovery, a stalled worker and a page frozen for over a minute.

It is never a required check. Read a red night the next morning: its traces are in the
`engine-nightly` artifact, kept 14 days. Run the set locally with
`FORGE_WEB_ENGINE_NIGHTLY=1 bun run e2e engine`.

## Leyline pin

The Leyline pin workflow (`.github/workflows/leyline-pin.yml`) checks Leyline
main when a dispatched Web CI run on the pin branch finishes its gate, on a
15-minute schedule that GitHub often skips, and on manual dispatch. When main's
`leyline` pin is behind it, the workflow
keeps one open pull request, `Pin Leyline main <sha>`, on `automation/leyline-pin`.
Each update rebuilds that branch as one commit on current main and lists the
Leyline pull requests in the range. The commit also regenerates the GRE
descriptor (`client/src/engine/generated/messages.json`) from that Leyline's upstream
proto and rename map, and the granted keyword names (`generated/granted-keywords.ts`)
from its keyword table, as `bun run gre:proto` does. The `Server (Bun)` job runs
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

## PR browser proof

`tools/ci/ci_scope.py` decides from the changed paths which jobs run and the
breadth of each browser suite; the breadth applies to the runtime lanes. Docs, styles, stories, unit tests, release-notes
tooling, CODEOWNERS and workflows other than Web CI run only the UI, Storybook and
script checks. Any other change runs the source checks, the Bun server build and
the browser runtime build. Frontend source, browser-engine changes, listed specs
and Leyline pin updates run representative proof in every suite. Server changes
run the product suite in full and representative GRE and catalog proof. Main and
manual runs retain the complete product, catalog and GRE suites. Browser Local
still runs its generated and bundled startup/action smoke and every bundled puzzle's
solution and wrong line on both.

`e2e/suites.json` lists the specs of each CI suite. The Playwright suites, PR
spec selection and scope classification all read it.

`tools/ci/ci-browser-selection.mjs` resolves the following authored test calls to
Playwright file/line selectors. Template calls select every generated case at
that location. Missing or ambiguous representatives and missing comparison
history expand the affected suite to full coverage.

| Claim                              | PR case                                                              | Main regression coverage                                                          |
| ---------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Real login and persisted session   | email code login persists after reload                               | all authentication cases                                                          |
| Public header on upright phones    | public header fits upright phones without wrapping a link            | same case in the full product suite                                               |
| Deck import, editing and selection | deck library controls; playable deck import and launch               | full product suite, including Draft, challenges, curated watch and local recovery |
| Opening and action                 | first land                                                           | all regular GRE cases                                                             |
| Combat and catalog identity        | attacker submission; Jungle Lion cast and combat damage              | full catalog and GRE combat cases                                                 |
| Recovery                           | Urborg and Takenuma survive priority and pay for a spell             | complete recovery suite                                                           |
| Terminal outcome                   | lethal burn                                                          | full outcome and retirement cases                                                 |
| Additional costs                   | every generated `additional cost:` case                              | complete life/kicker/offspring matrix                                             |
| Browser Local startup and action   | existing generated/bundled puzzle smoke; every bundled puzzle played | same required smoke and plays                                                     |

Every new or changed managed spec runs its entire regular suite file on PRs,
without a smoke tag. This includes generated test matrices. Shared test helpers, puzzle
fixtures, runtime/build configuration, workflow/selector changes and unknown
paths force full browser breadth. Specs missing from `e2e/suites.json` force full
breadth and fail the manifest check until they are listed.

The monolithic priority spec intentionally limits selectivity: a change anywhere
in it runs every regular priority case. This favors reliable inclusion over
hunk-based test inference. The UI and builder remain independent; a failed source
or build prerequisite prevents browser execution. Artifact verification, traces,
logs and the required `CI gate` remain required.

Broad sweeps move to main rather than disappearing. Publication still waits for
the full exact-main gate. This trades some premerge regression breadth for shorter
PR workloads; no measured latency saving is claimed before a current burst sample.

### Runtime scheduling and cancellation

Six `Runtime (journeys-N)` jobs share the full product, GRE, catalog and engine suites and the
curated replay journeys. A pull request whose product, GRE and catalog suites all run
representative cases takes two; the changes job chooses with `ci-lane-count.mjs`.

`tools/ci/ci-lanes.mjs` bins what this run executes, not the whole suites: each selected spec
file, at the measured seconds of its representative cases or of the whole file
(`tools/ci/journey-seconds.json`). Longest goes first, into the lightest lane that already runs
that suite while it stays within an even share, else into the lightest lane.
`gre-phone-layout.spec.ts` and `gre-priority.spec.ts` never share a lane: run together in one
browser, the match page has frozen in `gre-priority`. The cause is under investigation. The first lane
starts with the WebKit check's 130 seconds. A spec with no measurement counts 30 seconds. Every
lane's job computes the same plan from the same commit and runs its own part. `bun run ci:local`
prints each lane's expected seconds.

A representative pull request has about six minutes of tests, half of them the engine list, plus
WebKit's install. Its two lanes take about four minutes each and a minute of setup.

Refresh the seconds from one full run when the lanes drift apart. Download its
`test-results-runtime-*` artifacts (kept one day) and run
`node tools/ci/ci-lanes.mjs measure "Web CI run <id> (full breadth)" <timings.json>...` with every
lane's reports except `ci/webkit-resume/`.

Within a lane each suite runs in turn with its own server, state directory and output
directory; a failed suite does not stop the next, and the lane fails at the end. Engine
specs and the curated replays always run in full; product, GRE and catalog specs follow
their suite's breadth, and a suite with nothing selected in a lane is left out of it. Each
job retains `--workers=1`, so browser engines do not compete within a runner. Product tests
have isolated browser contexts and accounts and do not require another case to run first.

GRE and catalog tests share one page per Playwright worker, so the booted Browser
engine serves every match on that worker. Before each test the fixture in
`e2e/support/gre-test.ts` resets the viewport, cookies, storage, routes and
listeners, and scopes `addInitScript` to the test that registered it. A warm start
returns to the setup route and starts the next match in place. A test that needs a
fresh page, such as one that patches browser APIs before the app loads, carries the
`@cold` tag. A failed test closes the shared page.

All six runtime jobs verify the same sealed server, frontend and Browser assets.
Representative and changed-spec selection happens before a lane runs its own files. A changed
spec still contributes every regular case. The required gate waits for the complete runtime matrix. Artifact
names include the unique lane, and unknown or inconsistent lane entries fail.
Each suite in a runtime job stops after two failed tests, and the job remains failed. Other matrix
jobs continue, and successful runs execute every selected test.

Reporting and the required gate use `!cancelled()` rather than job-level
`always()`. They remain eligible after test/build failure, so failed jobs still
fail the gate and publish available diagnostics. Ordinary cancellation stops
obsolete reporting instead of retaining the concurrency slot. The only
cancellation-resistant step is stopping build JVMs, bounded to one minute.
Cancelled runs do not produce a successful proof receipt. This follows
[GitHub's cancellation guidance](https://docs.github.com/en/actions/how-tos/troubleshoot-workflows).

## Build and test pyramid

UI validation and the two runtime builders use separate `ubuntu-latest` hosted runners.
The server builder validates and packages the compiled Bun server and
cross-compiles the linux-arm64 release binary. It needs neither Java nor Forge,
so it checks out Leyline without its nested submodules.
The browser runtime builder prepares pinned Forge dependencies, then runs
`bun run browser:assets`, the command `release:build` runs for a published
release; what it builds, the Wasm module and its license check included, is in
`browser-engine/README.md`. A separate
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

After UI and builder success, hosted runners execute the six runtime lanes
and Browser Local independently. Runtime jobs check out
Leyline for its puzzles but not its nested Forge checkout, which the sealed
artifact replaces. Browser Local waits only for the browser runtime builder. Their distributions are sealed with the tested Git
tree, Leyline pin, artifact variant, producer run/attempt and every file's SHA-256.
Consumers
reject missing, stale, damaged or differently targeted artifacts. Failed-job
reruns may reuse successful artifacts from an earlier attempt of the same run
and tree; artifacts from another run or a future attempt are rejected. Tar archives
preserve launcher permissions. Product/GRE jobs launch the server binary directly
with isolated suite state, without Java, Gradle or Kotlin daemons.
The product built-page checks reuse the tested UI bundle instead of rebuilding.

Product browser tests wait for the browser runtime artifact but not for its JVM checks.
The source and builder jobs run independently; failed source checks prevent all
engine-backed browser work. Conservative path classification stays in place.

| Required claim                                                                                                                           | Owner / proof layer                                            |
| ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Formatting, lint, types, reducers, stores, prompt rules, bootstrap helpers                                                               | UI deterministic checks                                        |
| HTTP contracts, persistence, product composition, packaging                                                                              | Bun server tests, parity suite on the compiled binary          |
| JVM engine adapter and shipped dependency graph                                                                                          | browser-engine JVM tests on the pruned class path              |
| Every Storybook story renders, plays and builds, in each of its modes                                                                    | Storybook job ([storybook.md](storybook.md#storybook-in-ci))   |
| Replacement prompts, saved-match routes, and starts no engine answers: unsupported browser, cancel, failed download, private-table links | Vite-only transport integration; no engine or real login       |
| Real login, deck library/import, Draft, lobby-to-game, curated watch and challenge entry                                                 | Product suite in the runtime lanes                             |
| Real action, priority, combat, reconnect, terminal outcome and replay                                                                    | GRE suite in the runtime lanes                                 |
| Catalog identity and representative mechanics                                                                                            | Catalog suite in the runtime lanes, with its own configuration |
| Browser Local startup, one generated/bundled puzzle action, every bundled puzzle played                                                  | Browser Local smoke and plays                                  |
| Browser-engine start, failure, retry, resume and recovery on the real engine                                                             | Engine suite in the runtime lanes                              |
| The Wasm module plays the JVM's games, sealed pool, draft and canary identically                                                         | Wasm parity gate                                               |

Bounded lethal-burn and concession scenarios prove terminal outcomes and retired
controls. Normal deck launch, opening, first action and restart remain browser journeys.
Action-focused checks use authored starting positions instead of shuffled deck traversal.
The catalog combat case retains the opponent turn needed for summoning sickness.
Draft completes one real course, resumes its saved pool and launches a match;
reset and duplicate-click behavior use a small authored HTTP fixture in the UI lane.
The authored transport case retains every pointer/descriptor assertion with an
auth fixture instead of paying for a real account login. CI waits on observable state rather than presentation sleeps. No retries are added and distinct gameplay claims remain.

`build:ci` omits the duplicate TypeScript pass only within the UI job after
`check`. Normal `build` retains it for local and release callers. Java artifacts
are built for every full-scope revision; an uncertain path never bypasses checks.
Proof schema 3 records browser breadth and prevents partial or old graph receipts
from authorizing full main reuse.

Each substantial CI command emits duration, credential-free process-role RSS,
and cgroup memory/CPU/swap counters under `test-results/ci`. Managed browser
suites also emit per-test JSON and JUnit with suite-specific paths. Runner samples
measure the whole job container; counters are cumulative, so compare before/after
values and report queue/startup separately from execution using workflow metadata.

The Test report job publishes a run summary after the gate, including failed or
reused-proof runs. It shows reported outcomes by suite, job queue and occupancy
times, command durations, sampled memory versus limits, CPU consumption and
memory event deltas. Earlier successful producer attempts remain identified on
partial reruns. Retry delay is included in trigger-to-gate time and marked as
such. Gradle cached outcomes are labelled; they are not presented as newly
executed tests. Coverage and historical flake rates are outside this report.

Rollback workflow, selection and proof logic together. Keep the required
`CI gate` name.
Production publication still requires successful CI for the exact main SHA.
