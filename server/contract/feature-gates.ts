// Every feature that a share of browsers gets first. See docs/feature-gates.md.
// The page's first script loads this file, so it stays a plain list and imports nothing.

export type Gate = {
  /** Who decides its share, stops it and takes it out: a GitHub name. */
  owner: string
  /** The last day it may be in the code (`2027-03-31`). Pull requests fail after it. */
  removeBy: string
  /** Samples diagnostics only. Never wait for it or attach it to product events. */
  background?: true
}

export const GATES = {
  /** A resume loads a copy of the engine (docs/adr/024-copy-the-engine-beside-a-save.md). */
  // The third name: open tabs still know the first two and hold their faults, so those shares stay 0 for good.
  match_copies_3: { owner: 'delebedev', removeBy: '2027-03-31' },
  game_observations: { owner: 'delebedev', removeBy: '2027-03-31', background: true },
} as const satisfies Record<string, Gate>
export type GateName = keyof typeof GATES

/** `late`: the page had to draw before it knew the share. */
export const GATE_ANSWERS = ['on', 'off', 'late'] as const
export type GateAnswer = (typeof GATE_ANSWERS)[number]
