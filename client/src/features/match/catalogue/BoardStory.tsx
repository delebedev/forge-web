import type { PromptBinding } from '@engine/runtime/prompts/family'
import { useEffect, useState, type ReactNode } from 'react'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { LegalAction } from '@engine/state/gre-view-types'
import { Board } from '@features/match/tabletop/Board'
import {
  BOARD_VIEW_DEFAULTS,
  BOARD_WIDTHS,
  boardView,
  type BoardViewSnapshot,
} from '@features/match/board/board-view'
import { useBoardView } from '@features/match/board/BoardSettings'
import styles from './BoardStory.module.css'

export type BoardStoryProps = {
  board: BoardSnapshot
  interactive?: boolean
  replay?: boolean
  onLegalAction: (action: LegalAction) => void
  promptBinding?: PromptBinding | null
  fullControl?: boolean
  tableControls?: ReactNode
  /** The two ways to pass more than once, for a story that checks which the board uses. */
  onResolveAll?: () => void
  onEndTurn?: () => void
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
  fullControl,
  tableControls,
  onResolveAll = () => {},
  onEndTurn = () => {},
}: BoardStoryProps) {
  const view = useBoardView()
  const width = BOARD_WIDTHS[view.width].px

  useEffect(() => {
    const previous = boardView.snapshot()
    setBoardView(BOARD_VIEW_DEFAULTS)
    return () => setBoardView(previous)
  }, [])

  return (
    <main className={styles.canvas}>
      <div className={styles.frame} style={width ? { width } : undefined}>
        <Board
          board={board}
          interactive={interactive}
          replay={replay}
          commands={
            interactive && !replay
              ? {
                  binding: promptBinding ?? null,
                  play: onLegalAction,
                  pass: () => {},
                  resolveAll: onResolveAll,
                  endTurn: onEndTurn,
                }
              : undefined
          }
          stops={new Set<string>()}
          onToggleStop={() => {}}
          fullControl={fullControl}
          onFullControl={() => {}}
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
