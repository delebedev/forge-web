# CI and publication

Web CI runs for every push to `main`. Main requires every regular gate. PRs select build scope and browser proof
breadth independently from their changed paths. A manual Web CI
dispatch always runs the full suite.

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

The production release classifier still compares the cumulative diff against
the live backend. Candidate-image preflight, backups, cutover and public health
verification remain deployment responsibilities. Their operating procedure is
owned by the deployment runbook.

### Wasm share

A published release runs the engine on Wasm for a share of browsers, phones and
tablets included, and on CheerpJ for the rest (`browser-engine/README.md`
explains the selection).
The publish job sets `VITE_ENGINE_WASM_SHARE` from the repository variable
`FORGE_WEB_WASM_SHARE`, or 30 when the variable is unset. The **Check Wasm
share** step fails the run before any build unless the value is an integer from
0 to 100, and the frontend build rejects one too. The run summary shows the
share, and the `deployed-release` artifact's `deployment.json` records it as
`wasm_share`.

To change the share to N:

1. In the repository's **Settings → Secrets and variables → Actions →
   Variables**, set `FORGE_WEB_WASM_SHARE` to N (0 turns Wasm off for every
   unforced browser; delete the variable to return to 30).
2. Run **Publish Forge Web** on `main`. Publishing the commit that is already
   live is allowed: the job waits for that commit's green Web CI, rebuilds the
   whole release (`bun run release:build`, engine assets and frontend) with the
   new share and cuts over to it. When the live backend is that commit too, the
   classifier finds no changed paths and publishes a web release, which replaces
   only the static files.
3. Check the run summary's **Wasm share** line, then the
   `engine-runtime-selected` events (`docs/analytics.md`). A browser picks the
   new share up when it next loads the page; its bucket stays the same, so a
   lower share moves only the browsers above it to CheerpJ.

Full-breadth Web CI runs all Bun unit tests, Python script tests, native Node
checks, server tests, Java 17 browser-engine tests,
SEO and distribution checks. Product and local gameplay journeys
run in parallel lanes. They cover login, deck import and editing, match setup,
challenges, catalog mechanics, priority and recovery. Login,
import, deck editing, setup, news and desktop challenge journeys share one
isolated product server and Vite instance. Each test gets a fresh browser
context; gameplay tests retire their local workers. Catalog checks retain their
catalog-only configuration.

Browser Local combines the validated Java 17 assets with the UI job's tested
frontend distribution for the generated
saved-puzzle read/play/rating journey and one bundled combat puzzle, then runs
the same smoke again with CheerpJ, the fallback runtime, forced (`FORGE_WEB_ENGINE_RUNTIME=cheerpj`). The first pass forces Wasm, the build default: unforced, a Wasm start that fails falls back to CheerpJ without an error and the smoke would pass. The complete bundled challenge
sweep and the browser-engine specs under `e2e/engine/` are local helpers.

The Runtime journey lanes (product, catalog and GRE) force Wasm
(`FORGE_WEB_ENGINE_RUNTIME=wasm`) in every page they open, warm engines and
pages that clear storage included. A forced runtime never falls back, so a
green lane proves its journeys ran on Wasm; unforced, a failed Wasm start would
continue on CheerpJ and pass.

Engine qualification (`.github/workflows/engine-qualification.yml`) is a manual
workflow and never a required check. Dispatch it with a browser (Chromium,
Firefox or WebKit), an engine runtime (CheerpJ, Wasm or the build's choice) and
a lane: the `e2e/engine/` journeys, the Browser Local checks, or three
benchmark runs. It builds the engine assets itself and uploads the Playwright
output, logs and benchmark JSON. Locally the same lanes read
`FORGE_WEB_ENGINE_BROWSER` and `FORGE_WEB_ENGINE_RUNTIME`; the engine journeys also
read `FORGE_WEB_ENGINE_DEVICE`, and `engine:bench` takes `--device`. See
`browser-engine/README.md`.

Screenshot and video authoring, live telemetry delivery and additional device
viewports remain explicit local helpers. The live telemetry check sends real events to
external sinks. Worker recycling is covered by deterministic lifecycle tests. Full-game and
long-soak CI checks are absent; run exploratory gameplay when investigating a specific issue.
Draft runs in the product browser suite; Sealed remains
parked without an active browser journey.

## Leyline pin

The Leyline pin workflow (`.github/workflows/leyline-pin.yml`) checks Leyline
main when a dispatched Web CI run on the pin branch finishes its gate, on a
15-minute schedule that GitHub often skips, and on manual dispatch. When main's
`leyline` pin is behind it, the workflow
keeps one open pull request, `Pin Leyline main <sha>`, on `automation/leyline-pin`.
Each update rebuilds that branch as one commit on current main and lists the
Leyline pull requests in the range. The commit also regenerates the GRE
descriptor (`src/engine/generated/messages.json`) from that Leyline's upstream
proto and rename map, as `bun run gre:proto` does. The `Server (Bun)` job runs
`bun run gre:proto:check` and fails when the committed descriptor differs from
the pinned proto. A Forge Web main merge also rebuilds it, so
the pull request always tests current main. Polling needs no credential in Leyline.

Pushes by the job token leave the pull request's own Web CI waiting for
approval, so the workflow dispatches a full Web CI run on the branch instead.
The pull request's checks omit dispatched runs, so that run's gate job also
posts its result as a `CI gate` commit status on the head, which satisfies the
required check. The pull request still shows the unapproved run; leave it. While a run has not finished its gate, the next Leyline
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

`scripts/ci/ci_scope.py` decides from the changed paths which jobs run and the
breadth of each browser suite. Docs, styles, stories, unit tests, release-notes
tooling, CODEOWNERS and workflows other than Web CI run only the UI and
script checks. Any other change runs the source checks, the Bun server build and
the Java 17 browser build. Frontend source, browser-engine changes, listed specs
and Leyline pin updates run representative proof in every suite. Server changes
run the product suite in full and representative GRE and catalog proof. Main and
manual runs retain the complete product, catalog and GRE suites. Browser Local
still runs its generated and bundled startup/action smoke on both.

`e2e/suites.json` lists the specs of each CI suite. The Playwright suites, PR
spec selection and scope classification all read it.

`scripts/ci/ci-browser-selection.mjs` resolves the following authored test calls to
Playwright file/line selectors. Template calls select every generated case at
that location. Missing or ambiguous representatives and missing comparison
history expand the affected suite to full coverage.

| Claim                              | PR case                                                  | Main regression coverage                                                          |
| ---------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Real login and persisted session   | email code login persists after reload                   | all authentication cases                                                          |
| Deck import, editing and selection | deck library controls; playable deck import and launch   | full product suite, including Draft, challenges, curated watch and local recovery |
| Opening and action                 | first land                                               | all regular GRE cases                                                             |
| Combat and catalog identity        | attacker submission; Jungle Lion cast and combat damage  | full catalog and GRE combat cases                                                 |
| Recovery                           | Urborg and Takenuma survive priority and pay for a spell | complete recovery suite                                                           |
| Terminal outcome                   | lethal burn                                              | full outcome and retirement cases                                                 |
| Additional costs                   | every generated `additional cost:` case                  | complete life/kicker/offspring matrix                                             |
| Browser Local startup and action   | existing generated/bundled puzzle smoke                  | same required smoke                                                               |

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

Catalog journeys run in one job. Three product jobs and six GRE jobs use native
Playwright sharding with `--fully-parallel` to distribute individual selected
tests across runners. Native shards split by test count, not duration. The
counts keep every shard of a recent full run under about 13 minutes of tests.
Each product shard starts its own server and state directory. The curated replay
journeys run once, on the first product shard, with their own output directory
so they do not clear that shard's results. Each job retains `--workers=1`, so browser engines do not
compete within a runner. Product tests have isolated browser contexts and accounts and
do not require another case to run first.

GRE and catalog tests share one page per Playwright worker, so the booted Browser
engine serves every match on that worker. Before each test the fixture in
`e2e/support/gre-test.ts` resets the viewport, cookies, storage, routes and
listeners, and scopes `addInitScript` to the test that registered it. A warm start
returns to the setup route and starts the next match in place. A test that needs a
fresh page, such as one that patches browser APIs before the app loads, carries the
`@cold` tag. A failed test closes the shared page.

All ten runtime jobs verify the same sealed server, frontend and Browser assets.
Representative and changed-spec selection happens before sharding. A changed
spec still contributes every regular case. The required gate waits for the complete runtime matrix. Artifact
names include the unique lane, and unknown or inconsistent lane entries fail.
Each runtime job stops after two failed tests and remains failed. Other matrix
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
The browser runtime builder prepares pinned Forge dependencies, then builds
Leyline once for Java 17, compiles the Wasm module (`wasmModule`, about 2–4
minutes; it ends with the license inventory check `wasmLicenses`, see
`browser-engine/README.md`) and packages the Browser Local distribution; the release build fails
without `runtimes.wasm` (`--require-wasm`). A separate
`Browser runtime checks` job runs the browser-engine Gradle checks at the same
time, so runtime lanes start as soon as the artifact is sealed. After the checks,
that job runs the Wasm parity gate (`wasmParity`, see `browser-engine/README.md`)
on Node 26, against a module compiled from the same tree (usually from the
Gradle cache). The gate's negative control needs a second module compile and
stays a manual check. The required gate waits for both jobs. Gradle itself runs on Java 21.
Gradle caches task outputs using its tracked input fingerprints. Browser tests use the same
pruning setting as the shipped distribution. Configuration
caching is enabled.
CI uses the compiler inside the Gradle process and stops Gradle after assembly.
`gradle/actions/setup-gradle` restores Gradle caches in both Java jobs. Only
`main` writes them, so a pull request cannot seed the cache that later runs read.
Both Java jobs and publication restore the pinned Forge commit's Maven repository
from the Actions cache. A hit skips Maven, so Forge preparation does not depend on
Maven Central. A miss installs Forge with up to three attempts and saves the
repository when the job succeeds.
Bun installs enforce `bun.lock` and use no persistent cache.

After UI and builder success, hosted runners execute three product shards,
catalog, six GRE shards and Browser Local independently. Runtime jobs check out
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

Product browser tests wait for the Java 17 artifact but not for its JVM checks.
The source and builder jobs run independently; failed source checks prevent all
engine-backed browser work. Conservative path classification stays in place.

| Required claim                                                                           | Owner / proof layer                                      |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Formatting, lint, types, reducers, stores, prompt rules, bootstrap helpers               | UI deterministic checks                                  |
| HTTP contracts, persistence, product composition, packaging                              | Bun server tests, parity suite on the compiled binary    |
| Java 17 engine adapter and shipped dependency graph                                      | Java 17 tests with browser pruning                       |
| Authored replacement descriptor, pointer input and retirement                            | Vite-only transport integration; no engine or real login |
| Real login, deck library/import, Draft, lobby-to-game, curated watch and challenge entry | Product browser lane                                     |
| Real action, priority, combat, reconnect, terminal outcome and replay                    | GRE browser lane                                         |
| Catalog identity and representative mechanics                                            | Isolated catalog browser lane                            |
| Browser Local startup and one generated/bundled puzzle action, on CheerpJ and Wasm       | Browser Local smoke                                      |
| The Wasm module plays the JVM's games, sealed pool, draft and canary identically         | Wasm parity gate in the browser runtime checks           |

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
