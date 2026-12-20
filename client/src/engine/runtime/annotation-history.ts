import type { AnnotationInfo } from '@engine/generated/gre'
import type { GameState, Step } from '@engine/state/gre-accumulator'
import { phaseLabel } from '@engine/state/gre-labels'

export type GreAnnotationEvidence = {
  seq: number
  gsId: number
  phase: string
  turn: number
  types: Array<number | string>
  details: Record<string, Array<boolean | number | string>>
}

function debugAnnotationDetails(annotation: AnnotationInfo): GreAnnotationEvidence['details'] {
  const result: GreAnnotationEvidence['details'] = {}
  for (const detail of annotation.details ?? []) {
    if (typeof detail.key !== 'string') {
      continue
    }
    result[detail.key] = [
      ...(detail.valueUint32 ?? []),
      ...(detail.valueInt32 ?? []),
      ...(detail.valueUint64 ?? []),
      ...(detail.valueInt64 ?? []),
      ...(detail.valueBool ?? []),
      ...(detail.valueString ?? []),
      ...(detail.valueFloat ?? []),
      ...(detail.valueDouble ?? []),
    ]
  }
  return result
}

function debugAnnotation(
  annotation: AnnotationInfo,
  seq: number,
  state: GameState,
): GreAnnotationEvidence {
  return {
    seq,
    gsId: state.gameStateId,
    phase: phaseLabel(state.turn.phase),
    turn: state.turn.turnNumber,
    types: annotation.type ?? [],
    details: debugAnnotationDetails(annotation),
  }
}

/** The debug bridge needs the whole match, including steps the board has evicted. */
export class AnnotationHistory {
  private entries: GreAnnotationEvidence[] = []

  record(step: Step, persistent: readonly AnnotationInfo[] = []): void {
    // Include only persistent rows published on this frame, not the accumulated table.
    for (const annotation of [...step.annotations, ...persistent]) {
      this.entries.push(debugAnnotation(annotation, step.seq, step.state))
    }
  }

  snapshot(): GreAnnotationEvidence[] {
    return [...this.entries]
  }

  reset(): void {
    this.entries = []
  }
}
