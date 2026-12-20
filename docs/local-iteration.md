# Local iteration

Start a fresh product server from the selected worktree at the beginning of an
iteration session. Keep backend and Vite running across agent turns while the
player gives feedback. Stop them when the session is finished. Keep the
worktree-local database and decks between sessions.

## Select and start

For changes spanning Forge Web and Leyline, use the
[coupled fix workflow](#coupled-leyline-fixes).

Use `git worktree list` and the PR head branch to identify the checkout. Read
that checkout's `AGENTS.md`, not another branch's copy. Run commands from its root. The Vite app lives in `client/` and builds to
`dist/` at the repository root.

### Prerequisites

Git, Node.js 24, Bun 1.3+, JDK 21, Maven 3.9+, Python 3, and
[just](https://just.systems/). The product server needs only Bun. JDK 21 builds
Leyline and the browser engine. macOS and Linux are the current development
targets.

### Bootstrap

```bash
git clone https://github.com/delebedev/forge-web.git
cd forge-web
bun run bootstrap
cp .env.example .env.local
```

Bootstrap resolves the pinned HTTPS submodules and build dependencies without
requiring sibling repositories. Existing sibling clones are optional download
caches; production credentials are not required. `.env.example` holds local
fixed-login and state defaults. Do not use these fixed-login settings on a
reachable deployment. Keep `.env.local` and your state directory out of Git.

Browser execution is the only gameplay host. Unsupported browsers show an error and retry. Run `bun run browser:assets`
once per worktree, and again after changing the engine or catalog, to serve the
browser release from Vite.

### Start

The backend serves product APIs and card image lookups; it serves no card data and runs
no games. `bun run server` runs
`server/main.ts` from source; `bun run server:build` compiles the binary that releases ship.
Start these in durable terminals or a process supervisor:

```bash
set -a
. ./.env.local
set +a
export LEYLINE_WEB_AUTH_SECRET="$(openssl rand -hex 32)"
bun run server
```

```bash
bun run dev --host 127.0.0.1 --port 5173 --strictPort
bun run dev:seed
```

Seed once the server is ready, then open the URL printed by Vite. The seeded
development account is `player@example.test` with code `123456`. A relative
`LEYLINE_PATHS_STATE` resolves against the server's working directory, which is
the repository root for `bun run server`.

### Storybook only

UI work that needs neither the server nor an engine build can start Storybook:

```bash
bun install --frozen-lockfile
bun run storybook
```

Choose a Shared UI or Gameplay story. Storybook uses authored scenarios; it does
not prove engine behavior.

Keep the auth secret stable across backend restarts in the same session.
The browser runs games without engine animation sleeps and owns presentation timing.
Additional-cost choices use Forge descriptions in GRE text parameters.
Native prompt ids remain a browser compatibility fallback.

## Coupled Leyline fixes

Use one Forge Web worktree and a feature branch inside its `leyline/` submodule.
Bootstrap before creating that branch; bootstrap restores the committed pin.
Follow each repository's instructions and install the Leyline purity hooks for
the submodule clone before editing. Implement and test both changes together.
Push the Leyline branch before committing its SHA as the Forge Web pin, then
open both PRs so review and CI can run concurrently.

Land Leyline with a regular merge commit (`gh pr merge --merge`) for this
workflow; it preserves the pinned SHA. This requires merge commits enabled in
Leyline's repository settings. After fetching Leyline `origin/main`, verify the
pin contains the final reviewed changes and is reachable from `origin/main`
before landing Forge Web. Rebase or review fixes that change the Leyline SHA
require a pin update and affected checks. Keep the shared checkout until both
PRs have landed. No tag is needed.

When repository settings permit only squash merges, land Leyline first and pin
the resulting commit from `origin/main`. Verify its tree matches the reviewed
and tested candidate, then run the affected Web checks on that final pin. Do not
publish an intermediate local merge SHA or change repository merge settings to
preserve it.

## Engine journeys in other browsers

`bun run e2e engine` plays the engine journeys in Chrome. `FORGE_WEB_ENGINE_BROWSER`
(`chromium`, `firefox` or `webkit`) runs them, and the Chromium suites (`auth`,
`deck-import`, `forge-catalog`, `gre`, `product`), in another browser:
`FORGE_WEB_ENGINE_BROWSER=firefox bun run e2e engine`. `FORGE_WEB_ENGINE_DEVICE`
(`iphone` or `ipad` in WebKit, `android` in Chromium) plays the engine journeys with
that device's viewport, touch and user agent. Emulation proves layout and code
paths, not a device's memory or speed. CI runs the engine journeys in Chromium
only (`docs/ci.md`).

`node tools/dev/limited-timing.mjs --runs 3` times a full FDN draft, its bot decks
and a sealed pool on cold workers in desktop Chrome after `bun run browser:assets`.

## Engine benchmark

`bun run engine:bench --browser chromium --runs 3 --output bench.json`
plays the same seeded Constructed mirror match from the lobby to its result,
once per run, with the copilot choosing every decision. It needs the engine
assets (`bun run browser:assets`) and starts its own product server and Vite.
`--browser` is `chromium`,
`firefox` or `webkit`, `--device` emulates a device as above, and `--seed` changes the game.

Each run uses a fresh browser profile and reports:

- cold start: Start game to a playable board in that fresh profile;
- warm start: the same in a second tab of the profile after the game, with the
  browser cache filled;
- game time, outcome, and a fingerprint of turns, last game state id, GRE frames
  and decisions; equal fingerprints show the runs played the same game;
- the engine worker's JavaScript heap, sampled every second for the peak and
  read again after a forced collection (Chromium only; other browsers report
  none), plus the engine's own heap figure.

The table prints at the end and the JSON goes to `--output`. One unmeasured
match first warms the dev server's module transforms, so the first run's cold
start is comparable with the others.

## Player counters

Player counter totals use persistent Counter annotations and their seat identity. Transient additions and removals remain game events rather than displayed totals. The player plate shows named positive totals near life, including Poison and Energy. Emblem inspection remains available with card art hidden.

The plate also shows a player's Ascend or Storied count against its threshold
until they gain the city's blessing or the enduring story; the gained
designation then stays beside emblems for the rest of the game. The desktop
`Ascend count` GRE check plays the pinned Ascend puzzle through both stages.

## Game log

Open **Game log** from the table controls to inspect recent casts, land plays,
supported zone transitions, damage, and life changes. Entries show the latest
events first and retain up to 100 events for the current match. Hidden card
identities remain unnamed. Reconnecting preserves history while a new match
clears it.

The authored burn scenario exercises the Browser flow:
`bun run gre -- -g 'game log explains'`.
Set `PRIORITY_DEMO_VIDEO=1` to produce a desktop proof clip with card art hidden.

## Gameplay reel

`bun run reel` records real games on the browser engine at a human pace: thirteen
scenes (opening hand, land and creature, target, scry, modes, search, card
choice, X, optional action, attack and damage, blockers, the stack, the outcome)
at desktop (1440 by 900) and phone (390 by 844, touch) sizes. Use it to see a
board or prompt change in play, and record two checkouts to compare them:

```sh
bun run reel --label before                                   # this checkout
bun run reel --worktree ../forge-web--my-branch --label after # another checkout
```

Output lands in `test-results/demo-reel/<label>/`: one mp4 per viewport, a clip
per scene under `scenes/`, and a `manifest.json` that marks a scene `blocked`
when a control or the scene's result never showed, with the reason.
`--viewports` and `--scenes` narrow a run; the script's header lists every flag
and how the filmed checkout gets its engine assets. The scenes live in `e2e/demo/reel.spec.ts`. Clips hide
card art by default, so they can be attached to a pull request; `--show-art`
films the art for a local look. A reel is a way to look, not a check: nothing in
CI depends on it.

## Remote browser feedback

A Tailscale proxy may keep the same URL between sessions. Its upstream must
point to this session's frontend. Vite forwards product API requests to the backend.
Gameplay stays in the browser worker. Add the exact hostname to `VITE_ALLOWED_HOSTS`.
Use tailnet-only Serve, not Funnel.

Before handing over, verify frontend, proxied API, and a live GRE interaction
through the shared URL. Report the worktree, revision, URL, and dev login.
An HTTP 502 with working Tailscale usually means the local upstream stopped.

## Feedback loop

- Frontend edits hot reload. Backend edits require a restart of product APIs. Browser games stay in their workers.
- Sign in as the provisioned account. Refresh the deck library after seeding.
- Reload the page after a catalog change or backend restart.
- Board options → Hide card art uses the same artwork suppression as Storybook and persists per browser. It keeps card names, rules, mechanics and geometry visible for screenshots.
- Board sizing persists per browser. Reset uses the current frontend defaults.
- Connection details beside the cog exposes traffic, errors, and logs.
- Verify pointer hit targets with actual pointer clicks. Accessibility actions
  can activate controls even when an invisible overlay intercepts mouse input.
- Use focused tests while iterating, then the checks under Completion in
  [AGENTS.md](../AGENTS.md#completion) at the merge boundary.

Every Playwright suite that starts its own servers (the managed suites, the
storybook render and the curated replays) takes free ports from the OS on each
local run, so worktrees can run suites at the same time and a server left by a
killed run never blocks the next one. CI keeps the fixed ports in
`playwright.config.ts`. To pin a port locally, set
`FORGE_WEB_PLAYWRIGHT_FRONTEND_PORT`, `FORGE_WEB_PLAYWRIGHT_BACKEND_PORT`,
`FORGE_WEB_PLAYWRIGHT_PREVIEW_PORT` (the product suite's built frontend) or
`FORGE_WEB_PLAYWRIGHT_REPORTING_PORT` (its error-report recorder); values are
validated before startup and listeners use strict ports. Each run starts its own
servers and state directory.

Gameplay proof specs can import `test`, `recordDemos`, and `readyForVideo` from
`e2e/support/demo-test.ts`. Set `PRIORITY_DEMO_VIDEO=1`, then add the page to
`readyForVideo` only after Hide card art is enabled and the scenario is ready.
The fixture attaches an MP4 using the existing screenshot-frame recorder.

The GRE fixture (`e2e/support/gre-test.ts`) and the engine core spec serve every card
image as an 8x8 grey stub (`e2e/support/card-art.ts`), so tests never wait on the card art
CDN. Screenshots and videos from those specs show grey squares where art would be; take a
proof that needs real art from the running app instead.

There is no unified `dev up` / `dev down` command yet.

## Board state fixes

Run `bun run storybook` and open **Gameplay / Objects / Attachments** for attachments and
counter badges. Its bounded stage control folds authored GRE messages through
the production accumulator and projection. Use the other focused gameplay
stories for layout and prompt iteration without a backend; the curation rules
and static verification commands live in [storybook.md](storybook.md).

Update the relevant story fixture when pinning another useful visual state.
Verify the matching live interaction before treating a story as proof of game
behavior. Keep actual power/toughness engine-authoritative: counter badges
explain the totals and must never add to them again.

## Commander casting

Commanders remain beside the hand while in the command zone, marked `CMD`,
even without mana or during the opponent turn. The rail uses command-zone
objects and Commander designations for visibility, and exact legal actions for
casting. It follows the new object identity after a commander returns. The
opponent's commanders show as tiles beside their plate. Both carry the
commander tax as `+N`, read from the Commander designation's `CostIncrease`.

The Vite dev server serves fixtures from `leyline/data/puzzles/`.
Development frontend builds show the Challenges navigation. Validate starts a local
browser engine on first use and reports validation issues. Play launches the authored
text on the standard local board. Generation and engine trials are not product APIs.

After signing in locally, open `/dev/puzzle/commander-return-self-bolt`. Cast
Lightning Bolt at Arabella, accept the command-zone return, and click her card
in the rail to recast. The fixture starts with one commander cast, so recasting
spends four mana including tax. This uses the pinned engine's existing puzzle.

Run both the puzzle lifecycle and a normal Commander opening with:

```bash
bun run gre -- -g 'commander returns after self-bolt|Commander match offers'
```

The browser checks click the visible rail cards and save screenshots in the
Playwright output directory.

For empty opponent priority stops, use `/dev/puzzle/priority-cycling-unpayable`
and `/dev/puzzle/priority-cycling-payable`. With no mana, Shark Typhoon's cycling
must not interrupt the opponent turn. With two Islands, it must offer a response
at upkeep. `opponent cycling priority` browser checks compare the web settings
with the engine's native defaults and retain the decoded engine emissions.

## Library reordering and optional shuffle

Optional shuffles after library reordering show **Shuffle the library?** with
Accept and Decline. Decline retains the chosen order; accepting leaves the
shuffle to the engine before resolution continues. The seeded Ponder branches
exercise actual pointer choices, draw identity, card conservation and continued
play with `bun run gre -- e2e/match/gre-optional-shuffle.spec.ts`.

## Top-library casting

Cards with a legal library action appear beside the hand with a `TOP` source
label. Click the card to submit its exact supplied action. Inspection through
Library remains available while the engine permits it.

The Citadel check casts Grizzly Bears for two life, advances to Forest, then
removes the Citadel and verifies that library actions and inspection disappear.
Run it in Browser execution with:

```bash
bun run gre -- -g 'Citadel exposes'
```

Set `PRIORITY_DEMO_VIDEO=1` to retain desktop video with Hide card art enabled.

## Hand inspection and adjusted costs

Cards exposed by hand-inspection effects appear in the opponent hand fan and
can be inspected in the existing card viewer. Concealed cards retain their
slots. Removing the permission closes stale inspection surfaces and conceals
the identities. The authored Telepathy scenario checks this lifecycle, delayed
images, continued play and a new-match reset in Browser execution.

The gameplay cost scenarios cover zero and two multikicker payments, K’rrik
life payment for Flashback with cancellation and retry, and Strong Back equip
reduction with all lands tapped. Run the focused desktop flows with:

```bash
bun run gre -- -g 'known opponent hand is inspectable|Multikicker accepts|Krrik flashback|Strong Back permits'
```

Set `PRIORITY_DEMO_VIDEO=1` to retain clips with Hide card art enabled.

Granted artifact affinity is covered by `bun run gre -- e2e/match/gre-affinity-cost.spec.ts`.
The authored pair checks the offered cost and actual mana consumed by another
artifact creature with Mycosynth Golem, plus unavailable and fully payable
no-Golem controls. Every branch continues through a visible land play.

## Card names

Mandatory card-name decisions expose a labelled text field and **Name card**.
Empty input cannot submit. Forge validates the exact named face and re-prompts
for unknown or disallowed names without a default selection. The `card-name`
acceptance suite exercises a finite Demonic Consultation library through found
and absent names, followed by a land play. This string-input envelope is a Web
compatibility route; native-client presentation has not been verified.

## Combat damage choices

After blockers are declared, the board keeps the confirmed attacker/blocker links
and a named combat summary visible through combat responses. These are public
assignments, not the defender's unsubmitted choices. Sacrificing an attacker
removes its links without changing the remaining combat or priority rules.
The authored `gre-combat-assignments` browser check covers inspection, a legal
pre-damage sacrifice and continued play after combat.

Damage may be split freely among multiple blocking creatures, including zero on
one blocker. The draft must assign the attacker's entire damage total. Creature
rows show lethal thresholds, not unconditional minimum assignments. Assigning
trample damage to the defender still requires lethal damage on every blocker,
including the reduced lethal threshold from deathtouch.

## Phasing

Open `/dev/puzzle/phasing-kaito-cycle`, cast Kaito Shizuki, then pass through the
opponent turn. Kaito remains in place as a subdued card labeled Phased out, with his name and
loyalty visible. Hover and keyboard focus still inspect him, but gameplay actions
are unavailable. At the next upkeep he returns to normal with the same identity
and loyalty. His -2 ability can then create a Ninja.
The desktop `Kaito phases out` GRE check exercises this cycle; set
`PRIORITY_DEMO_VIDEO=1` to retain a video with Hide card art enabled.
