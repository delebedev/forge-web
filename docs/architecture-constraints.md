# Frontend Architecture Constraints

Store/component layering rules for the current GRE-based frontend. See
`docs/architecture.md` for the data-flow diagram and `docs/frontend-routes.md`
for the route/store map.

## Constraints

### C1. File Budget: 500 LOC
A production file in `client/src/` or `server/` stays under 500 lines; split it when
approaching. No lint enforces this, and about a dozen files are already over it
(`gre-store.ts`, `gre-session.ts`, `browser-engine.ts` among them): a change does
not grow one of them, and puts what it adds in a new module.

### C2. One Writer per Signal
Each store field has exactly one module that writes to it. Multiple readers OK.
If two modules need to write the same state, it belongs in the module they both depend on.

### C3. Pending → Confirm → Broadcast
Engine frames own authoritative game state. Prompt choices are local drafts
owned by their family under `runtime/prompts/`. `GreDispatch` owns identity,
correlation, source guards, waiting, rejection, retirement, and publication.
Ordinary submission retires on delivery. Cancellation and bounded continuations
wait under that same owner. [ADR-006](adr/006-family-owned-prompt-controls.md)
owns the binding and composition rules.

### C4. The Runtime Owns Transport
Components never launch games or transport frames directly. `GreFrameSource` adapters
own browser-worker and read-only replay delivery. Components submit through store methods
or interaction-bound prompt controls; encoding and delivery remain centralized.
Serializable board snapshots contain no executable controls. Controls must bind
to the displayed prompt and revalidate current interaction identity and offered
choices before acting. React submits exact `LegalAction` values rather than
reconstructing legality from card fields or identifiers. Draft and sealed run as
`draft`, `draft-pod`, `draft-complete` and `sealed` worker commands; only the course document
travels over HTTP (`/api/course-records`).

### C5. Derived State Stays Compact
A computed value needing >3 lines → extract to a named function or a
store-computed property, not an inline expression in a component body.
Components: ≤10 derived bindings (`useMemo`/plain computed reads) at the top.

### C6. Types Mirror the Wire Shape
GRE messages: `wire/gre-proto.ts` decodes/encodes against the generated protobuf
descriptor (`generated/messages.json`) — new GRE fields need the descriptor
regenerated with `bun run gre:proto`, not hand-maintained types; CI fails a
descriptor that differs from the pinned Leyline proto. The same command writes
`generated/gre.ts`: enum constants (`ZoneType.Hand`) and message types are
generated, never hand-written, so a renamed pin value fails `tsc`. It also writes
`generated/granted-keywords.ts`, the ability ids Leyline grants keywords with. New code uses
them; a few hand-written enum numbers remain in `presentation-policy.ts`,
`target-spec.ts`, `game-log.ts`, `seat-state.ts` and the prompt families
pending migration, and gain no new ones. REST/DTO types are `z.infer` types of the
Zod schemas in `server/contract/wire-schemas.ts` (`@contract/wire-schemas`), the single product HTTP contract,
except private tables and draft pods, which keep their HTTP and socket messages together in
`server/contract/table-wire.ts` and `server/contract/pod-wire.ts`.
[HTTP contract authoring](http-contract.md) owns field presence, numbers and the
server parity suite. Bootstrap, Vite and type checks generate ignored
`*.module.css.d.ts` files beside their stylesheets. Run `bun run css:types` to
refresh them manually.

### C7. No Inline Constants
Counter colors, phase names, timeouts, breakpoints → named constants.

### C8. Leaf Components: Props, Not Store Reads
Board leaves (`CardPreview.tsx`, `SeatMarkers.tsx` and tabletop controls)
receive data via props. Only containers (`GrePlay.tsx`, view-level
components) read stores through the `useSyncExternalStore` seam
(`engine/runtime/hooks.ts`, feature-local hook modules, and
`client/src/features/match/priority-runtime.ts`). Keeps leaves testable without mocking
and out of the subscription graph.

### C9. Module Boundaries

Import across directories through `@app`, `@engine`, `@features`, `@shell`,
`@shared`, and `@contract` (the product HTTP contract under `server/contract/`);
use relative imports within one directory. Shared feature logic lives
in `shared/` or `engine/`.

The SEO plugin bundles page sources through the Vite config, which does not
resolve these aliases. Files it reaches, such as `app/seo.ts` and the pages it
renders, use relative imports; an alias there breaks `bun run build`.

UI code (`client/src/features`, `client/src/shared`, `client/src/app`, `client/src/shell`) reads the engine's
view surface (`gre-view-types`, `gre-prompt-types`, `@engine/generated/gre`,
`gre-labels`). It does not import `gre-tables`, `gre-legal-actions`,
`gre-candidates` or `gre-card-view` under `engine/state/`; that is enforced by
`no-restricted-imports` in `eslint.config.js`.

### C10. Every Mutation Publishes

Every observable GRE mutation publishes through the external-store boundary.
Add a publication contract test when exposing a new mutation family.

### C11. Unsupported Prompts Stay Visible

New routes document their supported interaction envelope. Keep unsupported
prompt state visible until the route implements it.

## Established Patterns

- **One Store ↔ One Frame Source** — `greStore` consumes the browser worker or a
  read-only replay. `draftStore`/`sealedStore` own limited course state.
- **Card ID as Identity** — selection sets are `number[]` of card/object IDs.
