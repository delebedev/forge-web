# Forge Web design

Start with what the player needs to see and decide.

- **Match visual weight to the attention needed.** Keep routine status quiet. Make a choice easy to find. If play stops, explain what happened and how to continue.
- **Give one job one surface.** Use a panel when grouping or readability calls for it. Before adding a screen, dialog or variant, explain what the current surface cannot do.
- **Let the board show what happened.** Reserve visible announcements for changes that are easy to miss, such as the turn passing to another player. When a card moves onto the stack or battlefield, or combat lines show an attack or block, keep the spoken announcement without narrating the same action across the playmat.
- **Keep the layout steady as content changes.** Reserve space for changing details. A loading message should never move a target under the pointer.

Keep the battlefield in view while the player makes a decision. At a glance,
they should see both life totals, whose turn it is, the current phase and
what they can do next. Keep the primary action visible as choices scroll.

The timeline tells you when, the history tells you what, and the battlefield shows you why.
Give each interaction one natural home. The timeline belongs to the battlefield and stays there when the game ends.

Use warm charcoal for the interface, off-white for text and clay for actions.
Let the playmat and card art carry the color. Keep names and game state
readable when artwork is unavailable.

Preserve keyboard shortcuts and visible focus. A player should be able to
find essential information without hovering. Check a changed interaction
in a game as well as in any [Storybook examples](storybook.md) that cover it.

## Colors

Use the transparent [Forge mark](../client/public/forge.svg) in the product. Browser and installed app icons put the same mark on charcoal. After changing the mark, run `sh client/tools/generate-icons.sh` with ImageMagick to refresh the checked-in icons.

Use the lighter charcoal surface for forms, dialogs and previews. Off-white carries essential text; muted warm gray carries secondary labels. Translucent text-colored lines and fields define boundaries without enclosing every region. Error coral remains distinct from normal muted status text.

**The Action Accent Rule.** By default, use solid clay for the primary action and a lighter shade on hover. A thin clay line can show progress or the current position. Clay also marks active priority. On the battlefield, turquoise edges show available actions, with a thinner edge for mana. A heavier amber edge marks the player’s selection. Reserve off-white outlines for keyboard focus and soft yellow 2px rings (`--hand-playable-border`) for playable cards in hand.

The board starts on the Celestial playmat, a dark blue picture. Settings also offers other illustrated playmats and Classic, a quiet radial tonal gradient, so board text and cues must stay readable over each of them. Card faces, mana symbols, state colors and card backs keep their own semantics; the interface palette does not recolor them. Shared colors and typefaces live in [public-theme.css](../client/src/shell/public-theme.css) and apply to the root, `.public-theme` and `[data-board]`.

## Typography

| Surface | Typeface |
| --- | --- |
| Puzzle headings and board objective | Georgia with a serif fallback |
| Interface, card state and metadata | DM Sans with a sans-serif fallback |
| Card names, type lines, statistics and life totals | Libre Baskerville Bold |
| Card rules in the hand, inspection and stack | DM Sans Regular |

Use scale, weight and spacing to set the hierarchy.

- **Card titles.** Scale with card width. Shrink to 6px before using an ellipsis, leaving room for the mana cost. Deck piles and Add Cards use the same title face at up to 11px, including on covered cards.
- **Rules.** Hover, inspection and the stack share a 14px reading size. Keep artwork steady. In inspection, tighten dense rules to 13px or 12px, then scroll the text. Keep chapter numbers and loyalty costs beside their effects and clear of the card’s stats.

Use tabular numerals for changing values such as life totals and percentages. Desktop actions use 16px, body text 15px and captions 13px. Outcome headings expand with available space (32–48px). These compact game labels are contextual, not a default body size for new pages.

**The Card Art Rule.** Let card art carry richness. Use compact interface text for identity and state; inspect the full face for rules text.

## Layout

Desktop acceptance covers 1280×720, 1440×900, 1440×1080 and 1920×1080 or larger. Container dimensions drive card sizing. Phone portrait (390×844), a phone on its side (844×390) and an upright tablet (820×1180) have layouts of their own and are checked by screenshot (`bun run shots ... --viewports phone,landscape,tablet`, see `docs/storybook.md`); they have not had full acceptance.

- Backgrounds can reach the screen edges. Keep the entire tap target inside the safe area. Apply each inset once at the surface edge, adding it to the usual control height so the row keeps its size.
- The two battlefields face each other across the center. Lands group from the left. Creatures, planeswalkers and other permanents use the same frame language. Attachments sit behind the affected permanent and retain their own hit targets.
- The desktop table reserves side space for inspection on the left and the stack on the right. On smaller screens use a compact stack, tap or hold for inspection and keep the current action within thumb reach.
- Keep emblems, pending abilities and marked temporary permanents beside their controller’s piles as compact markers. Hover or focus to read the effect, and click for detail. Its trigger goes on the stack separately. A waiting ability follows its public object's lifetime. It can outlast its source or a turn boundary.
- On desktop, show recent plays in the stack column while it is free. Expand them in place to read by turn. In solo review, History replaces the Game log menu item while recent plays are visible. Keep Game log in Game menu on compact layouts and when the stack or combat takes the column. Replay and Full control stay in Game menu. Keep the control to return from replay outside the inactive board.
- A hand fans from the center. Playable cards get an edge highlight without moving out of the arc. On desktop, hovering raises the printed card upright over its original slot. The adjacent slots stay put. Keyboard focus keeps the inspection column and its scrollable help available. Available cards from other zones keep a gap to the right of the hand, at hand scale. Mark their origin. A hand card or commander shows the engine’s single price for it, highlighted when it differs from the printed cost. While the engine gives no single price, a commander keeps its printed cost and a “+2” tax mark. The accessible description and inspection always name the tax.
- Answer questions about visible objects directly on the board. A choice that requires comparison, a hidden zone, or several valid meanings for the same tap gets a separate decision surface. Keep the commit action reachable as its contents scroll. The opening hand has its own layer. Viewing the board and returning to a choice retains the draft.
- At a friend table, show who is choosing an opening hand, whether the player has kept, and elapsed waiting time. Opening actions offered together stay in one checklist.
- At a private table, call people by the names they gave and computer players by their commander. Name whose turn it is and who is away. Say “An opponent is thinking” unless only one other player is left: the board does not know who has to act. A player who is out keeps the board until the game ends, and the result names the winner.
- Game end: keep the last position in view. Set the result over a shaded edge of the battlefield with the next actions in a footer. Name the winner at a table. Use a short finish line or final totals only when the board supports them. Give wins a brief skippable pause, then bring in the title, explanation and actions. Other results appear promptly. Skip the entrance for reduced motion and on return from review.
- Puzzle end: use the same result layout, keeping the board menu available. Hold a win for 1.2 seconds after its last motion, or until a tap. Show Solved with the solution, first-solve tries and any multi-day streak. Lead with the next puzzle and keep Retry and Puzzles available. A miss shows Not solved yet immediately with Retry and Puzzles. Keep the objective visible and progress on the device.
- Shell: the shared public header remains compact (64px). Existing landing/login continuity, deck setup, library and editor compositions retain their local ownership while inheriting shared theme tokens.

**The Action Button Rule.** Give a decision at most one visually dominant action. When play continues automatically, leave the action area empty unless the player can do something such as stop passing. Keep turn ownership with the phases on desktop. Use the same off-white interface type for both players at handoff. Next shows the step the engine names in a small caption. On desktop, other destinations stay in the accessible description. Clay marks the main action and red commits attackers. Compact layouts also show captions on passes and combat choices, use red for blocks and damage, and use off-white for passing. With attackers chosen the caption says “To blockers”, because the engine cannot know of blocks before the attack is declared. “No attacks”, “End turn” and the step before the draw or cleanup step have no caption. A second choice is outlined. “Pass turn” is quiet text below.

**The Visible Commitment Rule.** Scroll decision choices inside their body. Keep the decision heading and commitment footer outside that scrolling area.

[Tabletop](adr/012-tabletop-rendering.md) owns the match layout. Keep surface styles scoped to the board and shared controls in their CSS Modules. Board geometry, projection and input must agree on each visible instance.

## Waiting and transitions

Use [LoadingStatus](../client/src/shared/ui/LoadingStatus.tsx) when the whole task is waiting.
Keep it inside the area being prepared, so a replay can load while the player signs in.
For a local change like checking a deck, show the status beside the affected control.

- Take the player straight to the destination. After Start game, show the selected playmat. Reveal the table when there is a hand, decision or position to see. Leave unknown life totals and turn labels off the screen.
- Let short waits pass quietly. For longer waits, center the task label and a thin progress bar directly on the playmat. Use “Starting game”, “Opening puzzle” or “Resuming game”. Reserve room below the bar for changing details so the label and Cancel, when offered, stay put.
- Show a percentage only for work with a known total. “Loading rules · 58%” describes just that step. When the total is unknown, use the same bar to indicate activity. Keep it still with reduced motion.
- Name the player you’re waiting for when the game identifies them. If the player needs to intervene, make the next action clear.

## Screens outside the game

When navigation already names the page, use the first row for actions and choices.

A deck looks and works the same wherever it is opened.

Keep the page still and let its content scroll, in one direction. Space is earned all the time: what is read now and then floats or opens on demand. Opening a tool leaves the content in view and at its height.

Use few card sizes, each with a job: small cards in a grid, one normal-size preview. Say a thing once, and remove a label, statistic or button that repeats what is on screen.

Take people straight to the result and settle problems there. Correct what is nearly certain, say what changed and make it one press to reverse. Ask only what the player alone knows.

Name where Back goes. It takes one step and returns to the same place with choices kept.

Design with real, untidy content and try it at tablet landscape before anything wider.

### Choosing from a collection

Give the same item the same face wherever it appears. A deck keeps its name and artwork from the collection to its seat at the table. Crop around the subject. At thumbnail size, show the art and set the name beside it so nobody has to read a tiny card.

Keep the decision in view while the choices scroll. In Play, the matchup and Start game stay put. When details expand, hold the heading still and grow down into the space available.

Let the object open its details. Give that target visible hover and keyboard focus, and use the accent for the action that changes the choice. When Change becomes Cancel in place, show Back only where the active seat is out of view.

Put an action where its result belongs. Import occupies the next spot in Your decks, including the first spot in an empty collection. Offer a toolbar shortcut when that spot scrolls away.

Lead with the answer a player needs to compare options. A bracket shows a minimum at a glance. Open it for the reasons, then inspect the cards behind each reason.

## Elevation & Depth

Open space, tonal contrast and thin lines define the resting table. Card shadows and slight tap rotation distinguish physical objects. Previews, zone drawers and dialogs use soft shadows to rise above the table. Desktop stack entries use card faces or filled rows. Docked prompts stay transparent. A tray rises over a dimmed table. Use dialogs for ambiguous action choices. Component styles define shadows. The [presentation policy](../client/src/engine/state/presentation-policy.ts) sets card travel times.

Motion follows the displayed snapshot and engine-reported moves.

- **Card travel.** Use visible card positions first and zone anchors when needed. Animate only when both endpoints are known. Use card backs for hidden moves.
- **Feedback.** Draw, cast, resolution and zone changes get short transitions. Tap, damage, counters and life changes get brief cues. Show die and coin results over their source and keep the result in the log.
- **Decision timing.** Keep input available during feedback. Full-state replacements skip presentation delays. Reduced motion removes travel and life-delta effects while preserving inspection.

## Shapes

Use small corner radii on controls and surfaces. Keep each card’s outline. Separate controls and list items with thin borders or underlines. Card badges and mana symbols can be circular.

## Components

### Actions and fields

Shared primary actions use clay with dark text, at least 48px high. Keep the current decision beside the primary action. Group the secondary actions with it and preserve space for the hand on short screens. Prompt choices are at least 44px high, with a subtle baseline and full boundary on hover/selection. Selected choices use a light outline, tinted surface and explicit state mark; disabled actions fade and do not accept submission. Inputs use the neutral field tint, a fine line, comfortable padding and visible labels. Keyboard focus on interactive controls uses an off-white outline (2px, offset 4px).

`client/src/shared/ui/Button.tsx` owns primary, secondary and danger button styles for public forms and deck management. Regular buttons have a 48px minimum height; compact deck controls have a 36px minimum. Gameplay actions and prompt choices keep their own components because their state and sizing come from the match interface.

`client/src/shared/ui/Field.tsx` owns native text, multiline and select controls for login, deck management and deck-import dialogs. Labels and context-specific sizing stay with each form. `client/src/shared/ui/Modal.tsx` owns shared dialog focus, dismissal and focus return. Use `ConfirmDialog` for a question with a short explanation, a cancel button and one action. The caller supplies the wording and decides when the action is available.

**The Engine Authority Rule.** Bind gestures and buttons to the exact supplied legal action or prompt candidate. Never infer legality from artwork, card names, visual state or a mana estimate.

Preview automatic payment only when the card has one offered play with an engine-supplied payment plan. Hover, press or drag to show the paying permanents. Give each source an off-white ring and a colored glow. A pile shows the number of cards that will tap at the lower left and its stack size at the upper right. On touch, drag to keep the preview in sight while inspection is closed.

Single plays and casts can submit directly on click or drag. An ability from hand opens the action chooser even when it is the only offer. Cards with several legal actions also open the chooser. Board target selection mirrors the prompt's candidates. The inspectable list preserves exact target identity. Confirmed targets use blue arrows and triggers use dotted amber links. Attacks and blocks use controller colors. Only the engine can confirm a move.

### Cards and inspection

**Show what changed on the card. Explain why beside it.** Use the same composed face in hand, in a choice and in inspection. A player should be able to read a change without losing the current decision.

- **At rest**, keep the artwork clear. Show combat-relevant abilities at the lower left, counters by kind and count on the right, and current power and remaining toughness at the lower right. Rotation shows a tapped permanent. A tap symbol on a ready mana creature means you can tap it for mana now.
- **On the face**, grey only abilities that were removed or explicitly prohibited. A tapped or summoning sick creature keeps its rules text unchanged. Show gained abilities, added types and changed numbers in blue. Put a remembered choice on the permanent that made it.
- **Beside the face**, name the visible source and what it changes. Use one compact, bordered note per source, aligned with the foot of the preview. Keep keyword help at the top. Let inspection show the full wording, current statistics, marked damage and related cards. Keep a link to an attachment or held card tied to that particular object.

Keep a temporary removal reminder on the affected permanent even when the pending rail groups identical reminders. Show both owner and controller when they differ. Use the exact source ability's text when the engine identifies it.

During an untap choice, draw a solid amber link to each affected permanent whose effect still carries that ability's target relationship. The color marks the effect still active at the choice. Blue arrows identify targets of spells and abilities on the stack.

Hover or keyboard focus opens the desktop preview. On touch, hold to read. Keep the preview anchored until dismissed, respect card art preferences and never commit a play by inspecting. Keep public emblems with their current holder.

Use [the engine's account of the change](architecture.md#gameplay-state-and-explanations). If only the result is known, show it. If the source is known but the affected line is ambiguous, name the source and leave the text intact. When an effect ends, its styling, explanation and links should disappear together.

Life is a round medallion (68px, 48px on phones) beside the seat name: its ring turns clay on the active player's turn and gains a soft halo while that player has priority; the numeral stays put. Player counter totals sit near the life display, labelled by counter type and separated by player. Zero totals disappear. A non-empty mana pool sits next to the life medallion. Colored pips and quantities follow the engine pool, with source and any supplied persistence or spending restrictions available on hover and keyboard focus.

### Stack and decisions

The next resolution comes first. A desktop stack entry identifies its source and controller. It shows the effect, chosen modes, cause, estimated damage and targets when available. Clamp the effect to the face and keep the full text in inspection. Keep the next action visible while the player reads.

At a wide table with room for illustrated entries, centre the fan vertically. Use the hand card’s proportions and typography for spells, abilities and decision sources. Switch to rows when targeting stack entries or when a fan would compress the cards. The arrow above the fan slides it aside to reveal the board, leaving a narrow edge visible. Keep resolution controls available. Restore the fan when the next entry changes or stack targeting begins.

When a dies trigger names a permanent that left the battlefield, its cause can point to the visible graveyard card. Follow the game's explicit successor or the direct identity change. The cause stays separate from the ability's source and disappears if the endpoint leaves view. A trigger that was already waiting keeps naming a permanent that leaves later.

Follow the engine's questions, not the printed text. One question for a single required target finishes on the click. A question with several targets keeps every choice editable until the player confirms. A spell that asks twice gets two answers in turn, even when its text reads as one sentence.

Keep a decision tied to its source. Compare casting costs and modes on equal-size versions of that card. Surface the distinguishing ability or cost. Group legal search results first and allow viewing ineligible cards when supplied. Preserve authoritative ordering when it matters, such as ordering a library or resolving a stack.

### Public zones and replay

On desktop, put the library, graveyard and exile beside the seat. A pile shows its count and only a visible top card. Hover or focus to inspect it. Click to browse that pile first and switch zones within the same seat. Draws and departing cards travel to or from the corresponding pile. Keep plays from other zones in the hand row so browsing never commits an action.

A card a permanent exiles for a time also lies under that permanent, drawn as an attachment, and travels there and back. Name it as "Exiled" in the permanent's preview. A face-down one shows only a card back. Held cards together widen the permanent's place by at most one card and do not shrink it. One that may be played stands in the hand row instead.

Open a seat's zones from its counts. Show only cards available in the current snapshot. A revealed opponent hand displays the known cards and the number concealed. A permission ending, a seek or leaving the match must retire stale inspection. Replay and spectator views permit reading without issuing gameplay commands.

## Board checks

Check a real opening deal, a cast, combat and an opponent response at desktop and phone widths. Include an installed viewport and a shorter browser viewport. Check keyboard focus, art disabled, reduced motion and play without WebGL. Verify the next legal decision after acting.

## Sound

Board audio follows a quiet tabletop palette with short card handling, restrained
impacts and sparse attention cues. Settings → Sound & board owns sound enablement and volume. Game menu → Turn stops edits repeating stops for each side. The phase track shows progress.
See [Board sounds](board-sounds.md) for event choices, grouping and asset replacement.
