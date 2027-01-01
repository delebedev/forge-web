# Storybook catalogue

Storybook is operational and is the default server-free iteration surface for
Forge Web gameplay UI.
Run it with `bun run storybook`, or build the static catalogue with:

```sh
bun run build-storybook
```

For remote feedback, use Tailscale Serve with a dedicated HTTPS port pointing
at the loopback Storybook server. Keep it tailnet-only and supervise the server
for the feedback session. Set the exact hostname through the same
`VITE_ALLOWED_HOSTS` variable as the product preview:

```sh
VITE_ALLOWED_HOSTS=<tailnet-host> STORYBOOK_PUBLIC_PORT=6010 bun run storybook -- --host 127.0.0.1 --port 16010 --exact-port --ci
tailscale serve --bg --https=6010 http://127.0.0.1:16010
```

Use distinct local and HTTPS ports so Storybook's port check does not conflict
with Tailscale. `STORYBOOK_PUBLIC_PORT` routes hot reload through HTTPS.

Verify the manager, preview iframe, font assets and hot-reload WebSocket through
the HTTPS URL before sharing it. Do not remove a checkout while its supervisor
still points to it. The machine-specific supervisor lives outside the repository.

Stories render production components with authored, typed inputs. Select Desktop,
iPhone landscape PWA or iPad landscape PWA in the viewport toolbar. Phone portrait,
phone landscape, a shorter phone browser and tablet portrait are also available.
Use the Card art toolbar to [hide card art](local-iteration.md#hide-card-art) before
sharing screenshots.

## Gameplay device comparison

Start Storybook, then take the eight-row contact sheet with one command.

```sh
bun run shots --gameplay
```

It opens the existing opening hand, crowded duel, four-seat game, stack, attackers,
targeting, payment and inspection stories. Each row checks its own visible state
and keeps any open decision or inspection. A failed state check exits nonzero and
is marked on the sheet. Open `test-results/story-shots/current/gameplay.jpg` for the
sheet or `index.html` for the same rows with links to the full-size PNGs.

Pass an exact board story ID to compare a new case without adding it to the eight defaults.
The sheet checks that the board is visible after the story finishes. For a more specific
check on a new case, pass a visible selector with `--at`. Curated rows keep their own checks.

```sh
bun run shots --gameplay decisions--blockers --art
bun run shots --gameplay decisions--blockers --viewports boundary
```

`boundary` compares 919 × 590, 920 × 590 and 920 × 589. Only the middle
viewport has room for the wide table. These are plain browser windows.

Select a row by name or story ID and a device by profile. The default columns are
`desktop` (1440 × 900), `iphone` (874 × 402) and `ipad` (1180 × 820).

```sh
bun run shots --gameplay inspection --viewports iphone --device-view debug --device-cutout right
bun run shots --gameplay four-seats --viewports ipad --tablet-offset zero --label ipad-control
```

The two PWA presets opt into simulation in Storybook. The Device view toolbar
switches between **Realistic** hardware masks, **Debug** with the reported safe
rectangle outlined, and **Unobstructed**, which hides the masks while keeping the
reported geometry. Phone cutout moves the physical mask to either side. Storybook's
Rotate button swaps dimensions and disables the landscape simulation. The phone
reports 62 px on both sides and 20 px at the bottom. Those insets are larger than
the physical cutout and home indicator. The tablet models a 24 px status-bar blur,
a 24 px reported top inset and a 796 px board beginning 24 px down the 820 px
screen. The zero-offset control starts the 820 px board at the top while retaining
the reported top inset and blur. These values are representative simulation inputs.

A mouse or trackpad in the Storybook manager still has its host pointer and hover
capabilities. Shots and focused browser checks use a Chromium context with the
profile’s touch capabilities and user agent. The preview models installation
through the Home Screen flag and supplies CSS metrics in its story content. The
`display-mode` media query and JavaScript viewport metrics still describe the
browser context.
Use hardware to check Safari or WebKit behavior, system gestures, actual viewport
and safe-area reports, browser-chrome transitions and cold launches from a Home
Screen icon.

Run just the profile checks against a running preview.

```sh
STORYBOOK_URL=http://127.0.0.1:6006 bun x playwright test -c e2e/storybook/storybook.config.ts screens.spec.ts -g 'Storybook .* profile'
```

## Authoring stories

Prefer configuration over duplication: use bounded args and Controls for
variants of the same layout or interaction contract, and modes for
variants that must also render in CI. Add a story only for a distinct contract
that an existing story cannot express clearly. Prefer an ordinary state and
one deliberate stress case. Keep protocol fields, callbacks, and raw snapshots
out of Controls. Storybook Actions reports fixture callbacks; those
callbacks may demonstrate a supplied choice but never invent legality or a game
outcome.

A page test of a prompt feeds the live board what the engine sent, not an authored
fixture: see [Saved engine messages](saved-engine-messages.md).

Co-locate a story with the feature it exercises. Keep shared fixtures small,
typed, deterministic, and local to the catalogue. Update the relevant story in
the same change as its component. Consolidate superseded variants and leave
test-only cases in focused tests when they add no useful visual example.

Assert settled content, layout, focus and accessible state without fixed sleeps.
Test motion decisions at their source. If browser playback itself matters,
observe it before the action or drive its clock instead of sampling mid-flight.

## Run a focused check against a running preview

Start `bun run storybook`, then use the URL it prints. The runner reuses that
server, so edits need no static build. Select `screens.spec.ts` for checks that
need browser actions across reloads or resizes. This skips catalogue discovery.

```sh
STORYBOOK_URL=http://127.0.0.1:6006 bun x playwright test -c e2e/storybook/storybook.config.ts screens.spec.ts -g 'unfinished guest'
```

To try it by hand, open **Decks → Saved deck → Unfinished** in a fresh tab.
Click **Accept validation** at 42 cards. Play stays disabled. Choose **Add cards**
then **Fill with lands**. Wait for **saved**: Play still waits for the next
**Accept validation**. Reload the tab to reopen the saved 60 cards with a fresh
check pending. The story uses its own tab storage, not the player's decks.

To check a story and its modes, select `stories.spec.ts -g '<story-id>'` instead.
Set `STORYBOOK_URL` for this command only, not in your shell profile. Leave it
unset for local CI lanes and the built checks below. GitHub CI always uses the build.

## Storybook in CI

The required `Storybook` job builds the whole catalogue. Chromium runs stories
with `play` functions, stories marked `tags: ['check-render']` and the focused
reload and resize checks in `screens.spec.ts`. Keep static examples for design
review. They still build and can be run against the live preview, but a render
error in an unselected example won't fail CI.

Storybook indexes direct `play` functions as `play-fn`. For a factory, a spread
or a layout example with `parameters.modes`, put `check-render` on the story
or its meta if the whole group needs it. A browser check loads the composed
definitions of unselected stories without mounting them and fails if any has a
play function or modes. When introduced, the index alone found 174 of 211 stories
and missed 18 with plays or modes. With explicit tags, 195 got individual tests
instead of 211. Two of the remaining 16 still run through the focused checks.

Selected stories render at 1440 by 900 with card art hidden, once with default globals and once per mode. A story
fails when its render or `play` function throws, its `play` reports a failure, it makes a product
(`/api/`) request other than the account store's sign-in check, or the page raises an uncaught
error. Run it locally after a build:

```sh
bun run build-storybook
bun x playwright test -c e2e/storybook/storybook.config.ts
```

A story's default render and every mode share one 30-second Playwright test
timeout, so keep each `play` function short: in loops over many elements,
collect failures and assert once instead of awaiting an instrumented assertion
per element. Only default args render, so a `play` branch that runs only under a
non-default arg is not checked in CI.

Modes are a story's `parameters.modes`: named sets of globals, an optional
`viewport` (1440 by 900 when omitted) and an optional
`prefersReducedMotion: 'reduce'`. The default render already covers the
default args at desktop size, so a mode names only a variant. Layout families and
text fit also cover hand and thumbnail sizes. Midgame also renders phone
portrait and landscape views; mechanic help covers single, dense and repeated
configurations. Casting, selection, and X payment modes cover their distinct
interaction branches. Modes do not add entries to the sidebar. The Motion
group checks ordinary and reduced-motion playback.

There are no pixel baselines: CI catches a story that breaks, not one that
looks different. Judge visual changes in Storybook or with screenshots attached
to the pull request.

## Screenshot loop

`bun run shots` screenshots stories from a running Storybook at named viewports
(`desktop`, `laptop`, `phone`, `landscape`, `phone-browser`, `iphone`, `ipad`,
`tablet` for portrait, or a desktop size such as `1280x800`).
Capture a baseline before changing a layout, then compare at the same sizes:

```sh
export STORYBOOK_URL=http://127.0.0.1:6006
bun run shots board decisions --viewports desktop,phone --art --label before
# ...change...
bun run shots board decisions --viewports desktop,phone --art --label after --compare before --sheet
```

Arguments are story ids or id prefixes. Output lands in
`test-results/story-shots/<label>/`: one PNG per story and viewport, an
`index.html`, and with `--sheet` a few `sheet-<n>.jpg` contact sheets that put
each shot beside its baseline, changed shots first and unchanged ones dimmed. A
sheet is sized to be read as one image, by a person or an agent. Each shot is
taken after the story's `play` function ends, with dialogs closed and the
pointer moved away. A state that shows only briefly, such as a turn banner, is
taken with `--at <selector>` instead: the shot fires once that element is
visible and its entrance has settled; a story that never shows it is shot as it
stands and the miss is kept with its errors. Errors a story raises (a failing `play`, an uncaught error)
are printed and kept in `errors.json`; missing card art is not reported.
`--globals` and `--args` take Storybook's `key:value;key:value` form.

Phone `play` failures here are CI failures only if a story declares that mode
and the failure also occurs with CI's args and globals.

Keep component interaction checks in story `play` functions and engine-backed
product journeys in Playwright. Each check has one owner; the built-catalogue
render is a smoke over the same stories, not a separate suite.

## Navigation

- **Gameplay**: whole-board scenarios, legal actions, decisions, objects, motion,
  replay, and session state. Attachments and emblems share the Objects group.
- **Cards**: isolated card rendering and mechanic help.
- **Shared UI**: buttons, fields, and modals used outside gameplay.

Keep the sidebar ordered from the ordinary board through focused interactions,
then isolated components. Use explicit meta IDs to preserve story links and
browser-test references when display titles or groups change. New stories belong
under one of these roots; add a subgroup only when it identifies a distinct
surface worth finding independently.

## Card catalogue

`Cards / Rendering` keeps six distinct checks:

| Story            | Question                                                         | Control                            |
| ---------------- | ---------------------------------------------------------------- | ---------------------------------- |
| Ordinary types   | Frame materials, colors, stats, and token treatment              | Size                               |
| Layout families  | Each structural recipe, including linked faces                   | Size                               |
| Dynamic states   | Current stats, progression, gained keywords, and hidden identity | Size                               |
| Gameplay chrome  | Playable and selected highlights in the production wrapper       | Fixed production variants          |
| Production sizes | Compare the five size roles side by side                         | Specimen: short, dense, mana-heavy |
| Text fit         | Rules inset, density, title fitting, and six-pip costs           | Size                               |

Use the shared production size roles rather than adding another size-specific
story. Typography uses the chosen production fonts; font auditions are temporary
experiments. Ordinary examples cover visible frame differences, not every rules
keyword that uses the same layout. Mechanic help has a Starter decks story with faces
from the nine Commander decks, a Panel story for varying the density of reminders and a
Loyalty story that checks the remaining uses, activation icon and loyalty counters
fit together on a battlefield tile.

Storybook proves rendering and local interaction only. [ADR 013](adr/013-prove-claims-at-the-lowest-layer.md)
names the layer that proves game behavior.
