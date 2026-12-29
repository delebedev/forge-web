# Match

Board leaves (`CardPreview.tsx`, `SeatMarkers.tsx` and tabletop controls)
receive data via props. Only containers (`GrePlay.tsx`, view-level
components) read stores through the `useSyncExternalStore` seam
(`engine/runtime/hooks.ts`, feature-local hook modules, and
`priority-runtime.ts`). Keeps leaves testable without mocking
and out of the subscription graph.
