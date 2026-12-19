---
name: Forge Web
description: A desktop tabletop with warm charcoal surfaces, card art and restrained clay actions.
colors:
  primary: "#eb947c"
  primary-hover: "#f5ad96"
  neutral-bg: "#1b1a19"
  neutral-surface: "#292725"
  neutral-text: "#efeee8"
  neutral-muted: "#b0ada7"
  neutral-line: "#efeee82b"
  neutral-field: "#efeee808"
  error: "#ffb4a6"
typography:
  body:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "15px"
    lineHeight: 1.6
  title:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "24px"
    fontWeight: 500
    lineHeight: 1.15
    letterSpacing: "-.035em"
  card-name:
    fontFamily: "Libre Baskerville, Georgia, serif"
    fontSize: "17px"
    fontWeight: 700
    lineHeight: 1.15
  card-type:
    fontFamily: "Libre Baskerville, Georgia, serif"
    fontSize: "13px"
    fontWeight: 700
    lineHeight: 1.05
  card-stat:
    fontFamily: "Libre Baskerville, Georgia, serif"
    fontSize: "21px"
    fontWeight: 700
    lineHeight: 1.1
  card-rules:
    fontFamily: "Roboto Condensed, Arial Narrow, sans-serif"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: 1.3
  life:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "38px"
    fontWeight: 500
    lineHeight: 1
    letterSpacing: "-.04em"
  action:
    fontFamily: "DM Sans, sans-serif"
    fontSize: "14px"
    fontWeight: 600
    lineHeight: 1.4
rounded:
  control: "3px"
  surface: "4px"
  card: "5px"
spacing:
  tight: "8px"
  control: "12px"
  row: "16px"
  surface: "24px"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.neutral-bg}"
    typography: "{typography.action}"
    rounded: "{rounded.surface}"
    padding: "12px 22px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  choice:
    backgroundColor: "transparent"
    textColor: "{colors.neutral-text}"
    rounded: "{rounded.control}"
    padding: "12px"
  input:
    backgroundColor: "{colors.neutral-field}"
    textColor: "{colors.neutral-text}"
    rounded: "{rounded.surface}"
    padding: "13px 14px"
---

# Design System: Forge Web

## Overview

**Creative North Star: "The spatial tabletop"**

A spatial tabletop in warm charcoal. Card art supplies most of the color; off-white text and clay actions organize attention. The interface uses DM Sans throughout, open battlefield space and compact controls. Shared shell colors follow the same theme.

This records the implemented desktop system. PRODUCT.md owns product truth; .impeccable/gameplay.md owns the gameplay brief. The former green-and-gold, serif card-room direction is superseded.

**Key Characteristics:**

- Facing creature rows with supporting permanents behind them.
- An adaptive hand at the lower edge, the seats' plates on a left rail and the stack, docked decisions and pass controls on a right rail.
- Card choices shown as the cards themselves, in a tray over the table.
- Visible state and exact choices, with hover and keyboard focus for deeper inspection.

## Colors

Primary clay marks an available commitment, active priority and combat links. Its lighter hover state adds feedback without changing the surface. Playable cards in hand use a 2px soft yellow ring (`--hand-playable-border`) to distinguish availability from clay actions and red card frames. Neutral charcoal is the canvas; the lighter neutral surface supports forms, dialogs and previews. Off-white carries essential text; muted warm gray carries secondary labels. Translucent text-colored lines and fields define boundaries without enclosing every region. Error coral remains distinct from normal muted status text.

**The Action Accent Rule.** Use clay for commitments, priority, combat and legal-action cues outside the hand. Use soft yellow for playable hand-card rings. Use off-white boundaries and explicit selection marks to distinguish selection from availability.

The board uses a quiet radial tonal gradient. Card faces, mana symbols, state colors and card backs keep their own semantics; the interface palette does not recolor them. Shared tokens live in `src/shell/public-theme.css` and apply to the root, `.public-theme` and `[data-board]`.

## Typography

DM Sans is both display and body type, with a sans-serif fallback. Google Fonts supplies weights 400–700. Interface hierarchy uses scale, weight and spacing rather than a separate display face. Composed card faces use locally bundled Libre Baskerville Bold for names, type lines and statistics, and Roboto Condensed Medium for rules and chapter prose. DM Sans carries card state and metadata. Card lettering stays local to the face rather than changing interface typography. Names, types and statistics scale with card width up to their documented sizes. Names shrink to fit the space left by the mana cost, down to 6px; only smaller available space uses an ellipsis. Short rules blocks center vertically within the available text area. Rules scale with card width up to 14px. Dense rules fit down to about 79% of that size with tighter leading and a 4px thumbnail floor, remaining scrollable when the small face cannot contain them. The 98px landing face is a thumbnail for inspection, not a prose reading surface.

Body text uses the frontmatter body role. Decision headings use title; life totals use life with tabular numerals. Stack names and action labels are compact (13–14px). Secondary game labels are smaller (10–13px). Outcome headings expand with available space (32–48px). These compact game labels are contextual, not a default body size for new pages.

**The Card Art Rule.** Let card art carry richness. Use compact interface text for identity and state; inspect the full face for rules text.

## Layout

Desktop acceptance covers 1280×720, 1440×900, 1440×1080 and 1920×1080 or larger. Container dimensions drive card sizing. Phone portrait (390×844), a phone on its side (844×390) and an upright tablet (820×1180) have layouts of their own and are checked by screenshot (`bun run shots ... --viewports phone,landscape,tablet`, see `docs/storybook.md`); they have not had full acceptance.

- Battlefield: opposing creature rows face across a thin midline inside a centered stage capped at 1180px. Each side has a rear support row, with land piles on the left and other permanents on the right. Those other permanents order by kind, left to right: planeswalkers and battles, enchantments, artifacts, other, then tokens, each kind keeping arrival order; a pile sits in its top card's kind. A wider gap sets kinds apart in a single row, and in a two-row grid when the land row is short (three piles or fewer): the group may then use the room the lands leave, and each kind gets its own columns unless that would cost more than one extra column. Otherwise, and on a narrow lane (tablet, phone), the kinds keep their order in one grid without the gaps, so cards never shrink for the grouping. Attachments sit behind their host. Creature width adapts to lane count with an 84px minimum; denser rows scroll horizontally with keyboard access. Identical permanents share one pile with a count in every lane; a card with an offered action other than a mana ability, one in combat or in the current prompt, an attachment host and a stack arrow's end keep their own tile, and choosing one in a prompt reveals it in its row. A pile's top card still offers its mana ability, and copies with different mana offers never share a pile. A pile of mana sources the player is told to tap carries the hint on its top card, with the “Tap for mana” tag below the pile count so both stay readable. Dense support groups become two-row grids and reduce the board's card scale.
- Seats: opponent life and public-zone counts sit at upper left, the near seat at lower left. Turn/phase and connection controls occupy the upper right. The opponent hand sits along the upper edge; the near hand fans from the lower edge.
- Hand: card width and overlap respond to available width and hand count. A hand never runs off screen: on a phone it shrinks to span the screen edge to edge, and cards shrunk below half size stand on the lower edge with a flatter arc instead of sinking under it. On boards wider than 1100px a bounded neighboring lane stays reserved for outside-hand offers even when empty, so priority changes do not recenter the hand; at 1100px and narrower the hand takes that room and the lane appears only while it holds offers. Hover or focus raises a card above neighbors. Keep each card individually inspectable and actionable; this is adaptive overlap, not a fixed seven-card layout or a guarantee for every possible hand size.
- Frame: the board reserves a left rail (244px, 204px under 1100px) and a right rail (320px, 280px) whether or not they are in use, so casting a spell or opening a decision never moves the battlefield. The battlefield, hand and phase track centre between the rails.
  - Upright tablets (601–900px wide, taller than 500px) are too narrow for rails: the plates float over the table's corners, the right column is reserved only while a stack, combat or docked decision uses it, and the hand sits between the plate and the pass controls.
  - A phone on its side (500px tall or less, wider than 600px) keeps compact rails (164px and 236px) so plates and controls never cover permanents; the lanes fit the height through the same pan-and-zoom canvas as the upright phone, the opponent's hand peeks from the top edge at a smaller size, the match page stays clear of a notch beside it and the home indicator under it, the hand shows its top edge, and a tray stays left of the right rail with smaller faces.
- Decisions take one of three surfaces, chosen by `promptSurface()` in `PromptDock.tsx`:
  - **Tray**: a decision whose choices are cards, options or a number (selection, search, scry and other groupings, ordering, replacement, casting options, optional actions, X, naming a card). It lies centred over the battlefield on a dimmed table; card choices show as printed faces. "View table" lowers it to its heading so the board can be read, and "Back to choices" restores it.
  - **Dock**: a decision answered on the battlefield (targets, attackers, blockers, damage assignment, costs, distribution) stays in the right rail under the stack, and the midline states the ask (for example "Choose a target for Shock") where the answer is given. With a docked prompt, the top stack spell uses its compact name/art row instead of the large preview.
  - **Opening**: mulligan remains a centered opening-hand panel. Keep hand is the primary action; Mulligan is the quieter secondary, with its cost, read from the request, under the buttons. The London bottom step is headed by the number of cards to put on the bottom and labels its groups Keep and Bottom of library.
- Phone portrait (600px and narrower): the rails collapse and the battlefield lanes sit in a pan-and-zoom canvas (pinch, drag, double-tap or "Fit board" to reset). The cards take the room the board has, from 56px to 132px wide, and shrink only as it fills; past that the canvas fits the free space. A docked decision becomes a sheet over the hand, above the player plate, so the board it is answered on stays clear: the board brings the lanes the decision is answered on into view at up to full size, hides "Fit board" meanwhile, tightens the plates' zone buttons, and returns to fit when the decision closes. A puzzle heads the board with its way out and its objective, and its Report a bug and Discord links move into the Board options menu; a stack with nothing to decide is a one-row strip under the status bar, scrolling sideways; a tray becomes a bottom sheet. Stack entries and prompt bodies scroll separately.
- Puzzle end: a solved puzzle stays on the board for 1.2 seconds after its last motion (a tap shows the result sooner), so the winning damage and life total are seen; a missed one opens its result at once. The result speaks in puzzle terms: Solved or Not solved yet, how it ended, the tries it took and the daily streak, the bundled set as one dot per puzzle, and one primary action: the next unsolved puzzle by name after a solve, Retry after a miss. Progress stays on the device.
- Shell: the shared public header remains compact (64px). Existing landing/login continuity, deck setup, library and editor compositions retain their local ownership while inheriting shared theme tokens.

**The Visible Commitment Rule.** Scroll decision choices inside their body. Keep the decision heading and commitment footer outside that scrolling area.

`src/features/match/board/variants/classic/Board.module.css` owns board geometry. Component CSS Modules own cards, hands, stack, prompts, previews and drawers. Avoid another global board skin or broad descendant overrides.

## Elevation & Depth

Open space, tonal contrast and thin lines define the resting table. Card shadows and slight tap rotation distinguish physical objects. Previews, zone drawers and dialogs use soft shadows to rise above the table. Ordinary stack and docked prompt surfaces stay transparent; a tray rises over a dimmed table, and dialogs remain appropriate for outcomes and ambiguous action choices. Exact elevation and motion values are in `.impeccable/design.json`.

Motion follows presentation snapshots and protocol-derived moves. Card travel starts from the previous measured visible card position when available, with zone anchors as fallbacks. Missing endpoints produce no travel. Hidden moves use card backs. Battlefield controller changes move the visible card between its measured positions on each side. Draw, cast, resolution and zone changes have short semantic durations; tap, damage, counters, turn changes and signed life deltas add brief feedback. Presentation does not hold a pending decision or a full-state replacement. Reduced motion removes travel and life-delta effects, disables the related animations and uses no presentation dwell. Inspection remains available.

## Shapes

Controls use small corners; surfaces are softly squared and cards keep their own outline. The frontmatter records the recurring control, surface and card radii. A thin border or underline generally separates controls and lists. Card badges and mana symbols may be circular; this does not establish pill-shaped navigation as a global pattern.

## Components

### Actions and fields

Shared primary actions use clay with dark text, at least 48px high. The pass action is the one filled shape on the table: 58px, full width of the action dock, with the secondary pass controls as outlined buttons beneath it. Prompt choices are at least 44px high, with a subtle baseline and full boundary on hover/selection. Selected choices use a light outline, tinted surface and explicit state mark; disabled actions fade and do not accept submission. Inputs use the neutral field tint, a fine line, comfortable padding and visible labels. Keyboard focus on interactive controls uses an off-white outline (2px, offset 4px).

`src/shared/ui/Button.tsx` owns primary, secondary and danger button styles for public forms and deck management. Regular buttons have a 48px minimum height; compact deck controls have a 36px minimum. Gameplay actions and prompt choices keep their own components because their state and sizing come from the match interface.

`src/shared/ui/Field.tsx` owns native text, multiline and select controls for login, deck management and deck-import dialogs. Labels and context-specific sizing stay with each form. `src/shared/ui/Modal.tsx` owns shared dialog focus, dismissal and focus return; dialog contents keep their feature-local layout.

**The Engine Authority Rule.** Bind gestures and buttons to the exact supplied legal action or prompt candidate. Never infer legality from artwork, card names, visual state or a mana estimate.

Pointing at a hand card whose one offered play carries the engine's proposed automatic payment marks the permanents that payment taps: an off-white ring, a small lift (none under reduced motion) and a "Taps" tag in the top-right corner; on a pile the tag reads "2 tap" beside the ×N count, naming how many of the pile pay. Without a mouse, pressing or dragging the card shows the same marks for the play a drop submits; a still hold also opens the card's inspection, which can cover them on a phone, so dragging is the touch path. A card with several offers, or an offer without a proposed payment, shows no preview; the board never works out a payment itself.

Single-action cards can click or drag to submit that action. Cards with several legal actions open an explicit chooser. Board target selection mirrors the prompt's candidates; the inspectable list preserves exact target identity. Source-to-target links use a pale dashed stroke, combat assignments a clay solid stroke. Motion is visual feedback, not the authority for a command.

### Cards and inspection

Shared portrait widths live in `src/shared/cards/card-sizes.css`: 52px for the
non-hand action rail, 98px as a thumbnail sample, 132px as a hand sample,
160px for stack and public-zone cards, and 220px for default inspection and deck
hover cards. Hand widths remain adaptive (96–178px before overlap constraints);
stack width also fits board height. Board inspection retains its 154–238px
settings range. Battlefield tiles keep their landscape layout and adaptive lane
sizing. Dungeon diagram images have a separate inspection exception up to 360px.
Storybook uses these roles rather than separate 213px or 304px examples.


Battlefield cards are landscape art tiles with persistent names and power/toughness. Hand and preview cards show full faces when known. Counters, attachments, piles and tap state remain on the board. Hover and keyboard focus inspect card detail in a larger left-side preview; stack entries and matching target-list entries share this path. Missing art retains known name, type, cost and statistics where available. Never fabricate missing rules or hidden faces.

Life is a round medallion (68px, 48px on phones) beside the seat name: its ring turns clay on the active player's turn and gains a soft halo while that player has priority; the numeral stays put. Player counter totals sit near the life display, labelled by counter type and separated by player. Zero totals disappear. A non-empty mana pool sits next to the life medallion. Colored pips and quantities follow the engine pool, with source and any supplied persistence or spending restrictions available on hover and keyboard focus.

The phase track under the battlefield names whose turn it is at its head, fills the rule under phases already played and marks the current one with a clay dot. When the turn number goes up during play, a band across the battlefield between the rails says whose turn it is in large type ("Your turn" in clay, "Opponent’s turn" in text colour) with the turn number, fading out after 1.5 seconds. It never shows on first paint, in replay or spectating, or over a prompt in the decision tray, and never takes the pointer. Reduced motion drops the fade, not the band.

Emblems stack vertically as compact creator-image markers in the left margin, separated by owner. Hover, focus or click inspects the emblem effect without opening a zone drawer or inheriting creature characteristics or cast actions.

### Stack and decisions

The stack is a numbered list in resolution order, with ownership and a “Resolves next” label on the first entry. A spell can show its full face when space permits. Abilities stay text/source-thumbnail entries rather than impersonating spell cards; internal trigger-holder objects are omitted. Every displayed entry remains focusable for inspection.

The opponent's newest spell or ability also shows large in the middle of the table, under a one-line caption ("Opponent cast Opt", "Opponent's Llanowar Elves ability", "Opponent's copy of Opt", with its targets). The caption names only what the view records: never whether an ability was activated or triggered. It holds while it waits on the player's answer, and for 2.4 seconds when it resolves without one, so a play that passes at once is still seen. It never takes the pointer, hides while a card is inspected or a prompt is open, and gives way for good once the player starts pointing at a card while it shows (on touch, holds one to inspect it); a play that arrives under a pointer waits hidden until the pointer leaves; the stack rail keeps the full list. It never shows in replay or while spectating. On phone layouts only the caption shows; the stack rail carries the card.

Target prompts identify the source when supplied, show selected/required counts per target group and expose exact candidate names. A player a target prompt offers is an outlined row in the prompt and a ringed life total marked “Choose” on their plate; clicking a permanent the prompt does not offer leaves the prompt as it was and says why in its notice. Other decision kinds retain their own quantity, cost, order or availability information. A new interaction focuses the heading. When an empty answer is allowed and nothing is chosen, the submit button names the skip (“Don’t search”, “Continue with no mode”, otherwise “Choose none”). Multi-choice commitments and cancellation sit in the fixed prompt footer; options that commit immediately remain option buttons. Waiting and validity state govern submission. When nothing is offered to the player and no frame has arrived for a short quiet delay, the status line above the pass action says “Opponent is thinking”: the opponent is the only other player, so the wait is theirs. After several seconds it says “Opponent is still thinking”. It stays until the player has a decision or the match ends, and shows no countdown. The tapped-land count is distinct from floating mana in the player plates.

When the engine refuses to pay a cost automatically, the status line names the card and asks the player to tap the highlighted cards for mana, then choose the card again. Highlighted cards are exactly the battlefield permanents the engine offers a mana ability for: a solid clay outline and a “Tap for mana” tag (also the card’s accessible description), removed as each is tapped; once none is left the line says only to choose the card again. When mana abilities are offered only from another zone, such as a Spirit Guide in hand, nothing is highlighted and the line asks the player to use a card that makes mana, then choose the card again. When the engine offers no mana ability, the line says the card cannot be paid for right now and nothing is highlighted. The cost still owed is not shown: the client never subtracts mana itself.

### Public zones and replay

Public-zone inspection opens a right-side drawer with a persistent title/count/close row and a scrolling card grid. It occupies only part of the board. Hidden libraries and opponent hands do not become public merely because an inspection surface exists.

Replay reuses the board and names seats near/far. Known cards, zones, stack and recorded decisions remain inspectable with inert game handlers. Playback gets its own reserved footer (64px), with play/pause, stepping, scrub position and next-stack navigation. It does not borrow the live game's action dock. Keep transport clear of the hand; preserve transcript visibility boundaries. The replay route remains governed by existing feature flags.

## Do's and Don'ts

- Do keep both life totals, current turn/phase and required decisions visible at the supported desktop sizes.
- Do preserve the board/list relationship for exact targets and use keyboard focus as an inspection path.
- Do keep component geometry in its owning CSS Module and shared color/type tokens in public-theme.css.
- Do retain useful text and known metadata when artwork is missing.
- Don't reintroduce green-and-gold felt, heritage display serifs, glass or decorative glow as the interface theme.
- Don't label tapped lands as floating mana or infer a true mana pool.
- Don't expose hidden card faces or make replay/spectator inspection perform game actions.
- Don't describe mobile, portrait or unbounded card counts as verified by this desktop pass.

## Sound

Board audio follows a quiet tabletop palette with short card handling, restrained
impacts and sparse attention cues. Board options owns sound enablement and volume.
[Board sounds](docs/board-sounds.md) owns event choices, grouping and asset replacement.
