# Tabletop

- Use one visual language for each game concept. Share rendering and input code unless the decision needs a visible distinction. Blocking and targeting share an arrow. Lands and creatures share a battlefield frame.
- Show persistent changes on the affected object. Keep the source beside it and explain the effect on inspection. Preserve each controller and each legal action. Use engine relationships. Printed text never decides legality.
- Before designing or revising a familiar interaction, check how Arena handles the same decision. Use a screenshot for layout and a gameplay sequence for timing, selection and cancellation. Compare with the existing board, explain any deliberate departure and flag anything unverified.
- Reuse the match bindings and shared card components. Keep desktop and touch decisions equivalent. Check the interaction on a real deal in portrait and on desktop.
- A pile must let the player choose each legal member. A layout change during a gesture must never redirect it to a neighbour.
- Exercise the product board via `/dev/game` or `/dev/puzzle/<slug>`. Never start a second worker or run a second clock for live play.
