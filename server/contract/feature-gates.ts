// Every feature that a share of browsers gets first. See docs/feature-gates.md.
import { z } from 'zod'

export type Gate = {
  /** `game`: it changes how a game runs, so a game start asks once more whether it was stopped. */
  kind: 'page' | 'game'
  /** The last day it may be in the code (`2027-03-31`). Pull requests fail after it. */
  removeBy: string
}

export const GATES = {} as const satisfies Record<string, Gate>
export type GateName = keyof typeof GATES

/** `late`: the page had to draw before it knew the share. */
export const GATE_ANSWERS = ['on', 'off', 'late'] as const
export type GateAnswer = (typeof GATE_ANSWERS)[number]

/**
 * The gates a health message names. A tab can outlive a gate, so an unknown one is dropped here and
 * the message is kept.
 */
export const GateAnswersSchema = z
  .record(z.string(), z.unknown())
  .transform((sent) => {
    const known = Object.entries(sent).filter(
      (entry): entry is [string, GateAnswer] =>
        Object.hasOwn(GATES, entry[0]) && GATE_ANSWERS.some((answer) => answer === entry[1]),
    )
    return known.length ? Object.fromEntries(known) : undefined
  })
  .optional()
  .catch(undefined)
