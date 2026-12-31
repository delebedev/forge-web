# 024 - Keep a copy of the engine beside a saved match

Accepted, off by default

A saved match is its starting setup and every input since. A reload replays
all of them, so it takes longer the longer the match is: 11 seconds for a
duel of 20 inputs on a Mac mini, about a minute late in a Commander game.

## Decision

Once a turn, while the player thinks, copy the whole running engine and
store it beside the save. A resume loads the copy into a new worker of the
same release and replays only the inputs sent since.

- **Copy the module's heap.** [HeapImage](../../browser-engine/src/wasmShim/java/forge/web/wasm/shim/HeapImage.java)
  copies every Java object that changed since the engine started. A match
  waiting in the middle of a spell is a suspended thread, which TeaVM keeps in
  ordinary objects, so any decision can be copied. The code is written at
  build time from the module's own list of types and statics. A new field
  in Forge or Leyline is covered without a change here, and a kind of field
  the generator does not know fails the build.
- **The inputs stay the save.** The copy is a faster way to the same place.
  A copy from another release, changed bytes, inputs that do not match the
  save, a load that fails or takes a minute, and a board, decision or random
  position other than the saved one all lead to the full replay in a new
  worker. After a resume that failed, the next one skips the copy.
- **Refuse what cannot be copied.** An object that belongs to the browser
  has no bytes. Such a copy is refused, the match goes on, and the next
  decision is tried.
- **One copy per saved match,** replaced each turn and deleted with the
  match. If the browser has no room, the copy goes and the inputs stay.

## Alternatives

- **A save format in Forge.** Every rule object would need code to write and
  rebuild it, and a forgotten field would change a game silently. It could
  outlive a release, which a copy cannot.
- **A save only between steps,** when no spell is resolving. It needs less
  of the engine's state, but many turns have no such moment, and Forge would
  need a way to start its turn loop from the middle.
- **Go back to the copy and drop the later inputs.** A reload would then undo
  moves after the player saw what they led to.

## Consequences

A release makes earlier copies useless; the inputs still resume the match.
Starting an engine that can be copied takes about 0.4 seconds and 0.2 GB
more, and a copy stops the engine for about half a second. Measure both
on phones before turning this on there. Tables with friends are not saved on
the device today, so they get no copy.
