import '@shell/public-theme.css'
import type { PromptBinding } from '@engine/runtime/prompts/family'
import { useEffect, useState, type ReactNode } from 'react'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { LegalAction } from '@engine/state/gre-view-types'
import { Board, type BoardProps } from '@features/match/tabletop/Board'
import { boardView, BOARD_VIEW_DEFAULTS } from '@features/match/board/board-view'
import styles from './BoardStory.module.css'

export type BoardStoryProps = {
  board: BoardSnapshot
  interactive?: boolean
  replay?: boolean
  onLegalAction: (action: LegalAction) => void
  promptBinding?: PromptBinding | null
  fullControl?: boolean
  privateTable?: BoardProps['privateTable']
  puzzleResult?: BoardProps['puzzleResult']
  /** The two ways to pass more than once, for a story that checks which the board uses. */
  onResolveAll?: () => void
  onEndTurn?: () => void
  onPass?: () => void
  /** Given while the player is passing the whole turn. */
  onStopPassing?: () => void
  timeline?: BoardProps['timeline']
  visitor?: ReactNode
}

export function BoardStory({
  board,
  interactive = true,
  replay = false,
  onLegalAction,
  promptBinding,
  fullControl,
  privateTable,
  puzzleResult,
  onResolveAll = () => {},
  onEndTurn = () => {},
  onPass = () => {},
  onStopPassing,
  visitor,
  timeline,
}: BoardStoryProps) {
  const [defaults] = useState(
    () =>
      new Set([
        'self:main1',
        'self:main2',
        'opponent:end',
        ...['self', 'opponent'].flatMap((s) =>
          ['begincombat', 'declareattack', 'declareblock', 'firststrike'].map((k) => s + ':' + k),
        ),
      ]),
  )
  const [stops, setStops] = useState(defaults)
  const [control, setControl] = useState(fullControl)
  useEffect(() => {
    const previous = boardView.snapshot()
    boardView.setHideCardArt(BOARD_VIEW_DEFAULTS.hideCardArt)
    boardView.setPlaymat(BOARD_VIEW_DEFAULTS.playmat)
    return () => {
      boardView.setHideCardArt(previous.hideCardArt)
      boardView.setPlaymat(previous.playmat)
    }
  }, [])

  return (
    <main className={styles.canvas}>
      <div className={styles.frame}>
        <Board
          board={board}
          interactive={interactive}
          replay={replay}
          commands={
            interactive && !replay
              ? {
                  binding: promptBinding ?? null,
                  play: onLegalAction,
                  pass: onPass,
                  resolveAll: onResolveAll,
                  endTurn: onEndTurn,
                }
              : undefined
          }
          stops={stops}
          defaultStops={defaults}
          onResetStops={(scope) =>
            setStops(
              (prev) =>
                new Set([
                  ...Array.from(prev).filter((k) => !k.startsWith(scope + ':')),
                  ...Array.from(defaults).filter((k) => k.startsWith(scope + ':')),
                ]),
            )
          }
          onToggleStop={(key) =>
            setStops((prev) => {
              const next = new Set(prev)
              if (!next.delete(key)) {
                next.add(key)
              }
              return next
            })
          }
          onStopPassing={onStopPassing}
          fullControl={control}
          onFullControl={setControl}
          outcomeExtra={
            privateTable && (
              <button type="button" data-primary="">
                Back to the table
              </button>
            )
          }
          onBackToPlay={privateTable ? undefined : () => {}}
          onReportBug={() => {}}
          onPlayAgain={() => {}}
          privateTable={privateTable}
          puzzleResult={puzzleResult}
          visitor={visitor}
          timeline={timeline}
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
