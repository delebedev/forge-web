import { useBoardInteractions } from '@features/match/board/board-interactions'
import type { PromptBinding } from '@engine/runtime/prompts/family'
import { useEffect, useState, type ReactNode } from 'react'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { CardView, LegalAction } from '@engine/state/gre-view-types'
import { Board } from '@features/match/board/variants/classic/Board'
import { READ_ONLY_INTERACTIONS } from '@features/match/board/read-only-interactions'
import {
  BOARD_VIEW_DEFAULTS,
  BOARD_WIDTHS,
  boardView,
  type BoardViewSnapshot,
} from '@features/match/board/board-view'
import { useBoardView } from '@features/match/board/BoardSettings'
import { currentZoneViewer, type ZoneViewerState } from '@features/match/board/types'
import styles from './BoardStory.module.css'

export type BoardStoryProps = {
  board: BoardSnapshot
  interactive?: boolean
  replay?: boolean
  onLegalAction: (action: LegalAction) => void
  promptBinding?: PromptBinding | null
  /** Hand cards drag as in a game; a drop submits nothing, since the story has no drop zone. */
  dragToPlay?: boolean
  /** A friend table's controls; their presence makes the board a friend table. */
  tableControls?: ReactNode
}

function setBoardView(view: BoardViewSnapshot): void {
  boardView.setWidth(view.width)
  boardView.setCardScale(view.cardScale)
  boardView.setHandScale(view.handScale)
  boardView.setHandOverlap(view.handOverlap)
  boardView.setPreviewScale(view.previewScale)
  boardView.setPlayerPanelScale(view.playerPanelScale)
  boardView.setHideStack(view.hideStack)
  boardView.setHideCardArt(view.hideCardArt)
}

export function BoardStory({
  board,
  interactive = true,
  replay = false,
  onLegalAction,
  promptBinding,
  dragToPlay = false,
  tableControls,
}: BoardStoryProps) {
  const view = useBoardView()
  const [hoveredCard, setHoveredCard] = useState<CardView | null>(null)
  const [zoneViewer, setZoneViewer] = useState<ZoneViewerState>(null)
  const width = BOARD_WIDTHS[view.width].px

  useEffect(() => {
    const previous = boardView.snapshot()
    setBoardView(BOARD_VIEW_DEFAULTS)
    return () => setBoardView(previous)
  }, [])

  const boardInteractions = useBoardInteractions(
    board.prompt,
    false,
    promptBinding ?? null,
    dragToPlay ? onLegalAction : null,
  )
  const interactions = {
    ...READ_ONLY_INTERACTIONS,
    boardCardState: boardInteractions.boardCardState,
    declaredAttackers: boardInteractions.declaredAttackers,
    blockAssignments: boardInteractions.blockAssignments,
    notice: boardInteractions.notice,
    ...(dragToPlay
      ? { drag: boardInteractions.drag, startHandDrag: boardInteractions.startHandDrag }
      : {}),
  }

  useEffect(() => {
    if (!dragToPlay) {
      return
    }
    const move = (event: PointerEvent) => boardInteractions.moveDrag(event)
    const end = (event: PointerEvent) => boardInteractions.endDrag(event, null)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
    }
  }, [dragToPlay, boardInteractions])

  return (
    <main className={styles.canvas}>
      <div className={styles.frame} style={width ? { width } : undefined}>
        <Board
          board={board}
          interactive={interactive}
          replay={replay}
          embedded={false}
          interactions={interactions}
          stops={new Set<string>()}
          canRespond={false}
          passing={false}
          onToggleStop={() => {}}
          onPassPriority={() => {}}
          onResolveAll={() => {}}
          onEndTurn={() => {}}
          onLegalAction={onLegalAction}
          promptBinding={promptBinding}
          hoveredCard={hoveredCard}
          onHover={setHoveredCard}
          zoneViewer={currentZoneViewer(zoneViewer, board)}
          onOpenZone={(title, source) =>
            setZoneViewer({ title, source, matchId: board.currentMatchId })
          }
          onCloseZone={() => setZoneViewer(null)}
          dropZoneRef={() => {}}
          onBackToPlay={() => {}}
          bugReport={{ url: '#report', onOpen: () => {} }}
          onPlayAgain={() => {}}
          tableControls={tableControls}
        />
      </div>
    </main>
  )
}

/** A story's own controls, in a corner over the board so the board keeps the whole viewport. */
export function FixtureControls({ children }: { children: ReactNode }) {
  return (
    <div className={styles.fixtureControls} data-corner="" aria-label="Fixture controls">
      {children}
    </div>
  )
}

export function MotionBoardStory({
  boards,
  onLegalAction,
}: {
  boards: BoardSnapshot[]
  onLegalAction: (action: LegalAction) => void
}) {
  const [stage, setStage] = useState(0)
  const [resetKey, setResetKey] = useState(0)

  function reset(): void {
    setStage(0)
    setResetKey((value) => value + 1)
  }

  return (
    <>
      <BoardStory key={resetKey} board={boards[stage]!} onLegalAction={onLegalAction} />
      <div className={styles.fixtureControls} aria-label="Fixture controls">
        <button
          type="button"
          onClick={() => setStage((value) => Math.min(boards.length - 1, value + 1))}
          disabled={stage === boards.length - 1}
        >
          Step
        </button>
        <span className={styles.stageLabel} data-motion-stage>
          {stage + 1} of {boards.length}
        </span>
        <button type="button" onClick={reset} disabled={stage === 0}>
          Reset
        </button>
      </div>
    </>
  )
}
