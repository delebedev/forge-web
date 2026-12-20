import type { CardView } from '@engine/state/gre-view-types'
import type { BoardClick, BoardInteractions } from './board-interactions'

export const READ_ONLY_INTERACTIONS: BoardInteractions = {
  drag: null,
  declaredAttackers: new Set<number>(),
  blockAssignments: [],
  notice: null,
  boardCardState: (_card: CardView): BoardClick => ({
    selectable: false,
    selected: false,
    disabled: false,
  }),
  startHandDrag: () => false,
  moveDrag: () => {},
  endDrag: () => {},
}
