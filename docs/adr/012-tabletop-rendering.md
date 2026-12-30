# ADR-012 - One match board for live play and replay

## Status

Accepted. This revises the rendering choice in [ADR-004](004-adopt-react-for-web-first-tabletop.md). Its separation of game authority and presentation still applies.

## Context

The board has to fit a seven-card hand, battlefield, current decision and the next resolution on a portrait phone. A desktop also has room to read cards without leaving play. Each surface must preserve object identity, including a card with several casting costs, a spell copy and an ability whose source already left the battlefield.

## Decision

Use one board in matches, puzzles, friend tables, replay and component stories. React owns the route, match lifetime, chrome and decisions. The renderer owns the table geometry, gestures and visual transitions within one mounted surface.

- Project the supplied snapshot into a scene. A live frame can include commands bound to that snapshot. Spectators and replays receive no commands. [ADR-006](006-family-owned-prompt-controls.md) still owns prompt drafts, cancellation and submission.
- Retain one semantic button for each visible piece. Its location follows the painted card. Keyboard focus, touch and pointer input address the same identity. WebGL paints battlefield faces and shadows. The scene positions shared DOM hand faces with CSS3DRenderer. HTML supplies the fallback when WebGL is unavailable. The inspection view and decision cards use shared full card faces.
- Use the store's presentation order. Visual effects may interpolate between frames. They cannot advance priority or answer prompts. A manual recap temporarily disables input. A new decision takes precedence.
- Bind resources to the mounted match. Release listeners, pending effects, card roots and GPU resources on teardown. Treat visibility changes and replay seeks as discontinuities.

In a multiplayer match, seat IDs address players and controller IDs assign permanents to lanes. The desktop table places each opponent above the shared combat line. Land piles, creature pieces, the stack, the hand, selection and inspection use the same renderer and commands at either table size. Keep eliminated seats mounted. On desktop, collapse their columns and list their names under the turn indicator. An effect can still refer to an eliminated player by name, but its arrow disappears with the player’s badge.

## Alternatives

Keeping both boards would require every new mechanic to ship two sets of interaction and accessibility behavior. A canvas-only board would also need independent implementations of focus, keyboard navigation and accessible names. A separate phone application would duplicate the lifecycle of a match and its saved state.

## Consequences

The product ships one interaction model. The renderer adds a graphics dependency and a texture budget. Tests exercise the actual controls, including card and action identities, then check the resulting game state. Layout and legibility still require visual checks at phone and desktop sizes. A fixture rendering a card in isolation cannot prove that the player can reach it in a match.
