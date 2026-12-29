# 021 - Bind Ask Forge to the player's current decision

Accepted

A player can ask for a suggestion during solo play or while trying another
line in [practice](018-solo-game-review.md). They can follow it, change
their mind, or close it without changing the game. The same board should
work if we change how we interpret advice or where we run the AI.

## Decision

Keep three responsibilities separate.

- The active match supplies an asynchronous consultation. Live play asks
  the original worker. Practice asks its own worker. Review has no pending
  decision to consult. The recorded play is optional context for the
  restored decision only. It never enters the consultation.
- [bindAdvice](../../client/src/engine/runtime/forge-choice.ts) checks the
  seat and prompt key, then matches the answer against the current offers.
  Names, images and selectable objects come from the board. An ambiguous
  match, unsupported choice or malformed plan gives no hint. An explicit
  default is labelled separately. A suggestion says what Forge would try.
  It makes no claim about the best play or what a human player could infer
  from hidden information.
- [useForgeHint](../../client/src/engine/runtime/use-forge-hint.ts) owns the
  open request and its lifetime. [ForgeHint](../../client/src/features/match/ForgeHint.tsx)
  renders the resulting text, card, highlights and arrows. Both boards use
  this path. Keep worker payloads, response matching and policy labels out
  of the component.

The [prompt families](006-family-owned-prompt-controls.md) still own input.
Advice observes the response sent through the normal controls. A cast can
lead to modes, a target and a payment. Ask again at the next supported
prompt only after a matching response. Selecting a target and confirming
targets are distinct messages. Preserve the last visible suggestion while
submission temporarily hides the offers. Discard a late answer when the
session, seat or request changes.

For combat, keep one declaration for the interaction. Each echo changes
which pairs remain. An empty plan explicitly proposes no creatures. A
missing plan permits only the individual step we can verify. When a player
deviates, clear the guide and leave their selections alone. They can ask
again from that position.

## Consequences

The guide has no command path, saved state, replay entries or server-side
match. Adding a prompt family requires offer matching and tests of the
response that continues the guide. A different advisor can replace the
consultation and binding without changing how the board draws hints.

Consulting the running worker avoids replaying a match for each question.
It can occupy the worker and shares engine state, including randomness.
The separate practice worker protects the original from practice actions.
It does not establish that consulting either worker leaves its future
unchanged. Before extending this to competitive play, establish isolation
and review what information the advisor can use. A disposable engine
reconstructed at the decision is one option with startup and memory costs.
