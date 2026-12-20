import type { PromptBinding } from '@engine/runtime/prompts/family'
import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import { computeArrows } from '@engine/state/arrow-view'
import { combatGroups } from '@engine/state/combat-view'
import type { PromptView } from '@engine/state/gre-prompt-types'
import type { CardView, LegalAction } from '@engine/state/gre-view-types'
import type { PresentationMotionKind } from '@engine/state/presentation-policy'
import { legalActionKey } from '@engine/state/gre-view-types'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { cx } from '@shared/react/cx'
import { discordLinkProps } from '@shared/community'
import { BoardConnectionDetails } from '@features/match/board/BoardConnectionDetails'
import { PromptDock, promptSurface, promptTitle } from '../../../prompts/PromptDock'
import { actionCostSuffix } from '../../action-label'
import { useHoldToInspect } from '../../hold-to-inspect'
import { ActionButton } from '../../ActionButton'
import { ArrowLayer } from '../../ArrowLayer'
import {
  BattlefieldCanvas,
  PHONE_BOARD_QUERY,
  UPRIGHT_PHONE_QUERY,
  type BattlefieldCanvasHandle,
} from './BattlefieldCanvas'
import { BoardSettings, useBoardView } from '../../BoardSettings'
import { GameLogDrawer } from '../../GameLogDrawer'
import {
  actionCardIds,
  attachmentsOf,
  lanesOf,
  manaOffersOf,
  pilesOf,
  promptCandidateIds,
  supportKindsOf,
  tappedManaCountOf,
  visibleStackOf,
  type Pile,
} from '../../board-derive'
import { boardPayPreview } from '../../pay-preview'
import type { BoardInteractions } from '../../board-interactions'
import { Card } from '../../../../../shared/cards/Card'
import { CardPreview } from '../../CardPreview'
import { TurnBanner } from '../../TurnBanner'
import { CombatSummary } from '../../CombatSummary'
import { HandFan } from '../../HandFan'
import { OpponentPlay, useOpponentPlay } from '../../OpponentPlay'
import { NonHandActionRail, nonHandActionEntries } from '../../NonHandActionRail'
import { OppHandFan } from '../../OppHandFan'
import { PhaseRail } from '../../PhaseRail'
import { PlayerPlate } from '../../PlayerPlate'
import { thinkingInputOf, useOpponentThinking } from '../../opponent-thinking'
import { FriendOpeningWait, useKeptHand, waitingForFriendOpening } from '../../FriendOpeningWait'
import { StackPanel, stackTargetNames } from '../../StackPanel'
import { ZoneMotionLayer } from '../../ZoneMotionLayer'
import type { ZoneViewerSource } from '../../types'
import { ZoneViewer } from '../../ZoneViewer'
import styles from './Board.module.css'
import '@shell/public-theme.css'

export type BoardProps = {
  board: BoardSnapshot
  interactive: boolean
  inputEnabled?: boolean
  replay?: boolean
  embedded: boolean
  interactions: BoardInteractions
  stops: Set<string>
  canRespond: boolean
  passing: boolean
  fullControl?: boolean
  onFullControl?: (enabled: boolean) => void
  onCancelYield?: () => void
  onToggleStop: (key: string) => void
  onPassPriority: () => void
  onResolveAll: () => void
  onEndTurn: () => void
  onLegalAction: (action: LegalAction) => void
  promptBinding?: PromptBinding | null
  hoveredCard: CardView | null
  onHover: (card: CardView | null) => void
  zoneViewer: { title: string; cards: CardView[] } | null
  onOpenZone: (title: string, source: ZoneViewerSource) => void
  onCloseZone: () => void
  dropZoneRef: (el: HTMLElement | null) => void
  onBackToPlay?: () => void
  playAgainDisabled?: boolean
  onPlayAgain?: () => void
  context?: { label: string; objective: string; turns?: number }
  backLabel?: string
  playAgainLabel?: string
  outcomeExtra?: ReactNode
  /** Replaces the result dialog's heading, detail and actions; it must hold the `match-outcome` heading. */
  outcomeContent?: ReactNode
  /** How long a win stays on the board before the result opens, once its motion has played. */
  winHoldMs?: number
  tableControls?: ReactNode
  bugReport?: { url: string; onOpen: () => void }
}

function supportGroupStyle(count: number, availableCqw: number): CSSProperties | undefined {
  if (count <= 3) {
    return undefined
  }
  const columns = Math.ceil(count / 2)
  return {
    '--support-card-max': `calc(${availableCqw / columns}cqw - 8px)`,
  } as CSSProperties
}

/**
 * Layout of the other-permanents group. It may fill the room a short land row (three piles or
 * fewer) leaves, up to 44cqw and never less than its fixed 28cqw share. Compact, its piles form
 * one two-row grid in kind order; only in that wider room, and when a column per kind costs at
 * most one extra column, each kind gets its own columns, the gaps between kinds taken out of the
 * room. Either way cards are no smaller than the old 28cqw flat grid gave.
 */
function permanentGroupProps(
  permanents: Pile[],
  lands: Pile[],
): { className: string; style?: CSSProperties } {
  if (permanents.length <= 3) {
    return { className: styles.permanentGroup }
  }
  const wide = lands.length <= 3
  const room = wide
    ? `max(28cqw, min(44cqw, 100cqw - ${lands.length} * (var(--board-support-card-w) + 14px) - 12px))`
    : '28cqw'
  const kinds = supportKindsOf(permanents)
  const columns = kinds.reduce((sum, group) => sum + Math.ceil(group.piles.length / 2), 0)
  const flat = Math.ceil(permanents.length / 2)
  const kindColumns = wide && columns <= flat + 1
  return {
    className: cx(styles.permanentGroup, styles.supportCompact, kindColumns && styles.kindColumns),
    style: {
      '--support-columns': flat,
      '--support-card-max': `calc(${room} / ${flat} - 8px)`,
      ...(kindColumns && {
        '--support-kind-max': `calc((${room} - ${(kinds.length - 1) * 8}px) / ${columns} - 8px)`,
      }),
    } as CSSProperties,
  }
}

function selectedBattlefieldIds(prompt: PromptView | null | undefined): number[] {
  switch (prompt?.kind) {
    case 'targets':
      return prompt.candidates
        .filter((candidate) => candidate.selected)
        .map((c) => c.targetInstanceId)
    case 'attackers':
      return (prompt.attackers ?? []).filter((a) => a.selected).map((a) => a.attackerInstanceId)
    case 'blockers':
      return (prompt.blockers ?? []).flatMap((blocker) =>
        blocker.attackers.some((attacker) => attacker.selected)
          ? [
              blocker.blockerInstanceId,
              ...blocker.attackers.filter((a) => a.selected).map((a) => a.attackerInstanceId),
            ]
          : [],
      )
    default:
      return []
  }
}

export function Board({
  board,
  interactive,
  inputEnabled = interactive && board.connected && !board.connectionClose && !board.gameOver,
  replay = false,
  embedded,
  interactions,
  stops,
  canRespond,
  passing,
  fullControl,
  onFullControl,
  onCancelYield,
  onToggleStop,
  onPassPriority,
  onResolveAll,
  onEndTurn,
  onLegalAction,
  promptBinding,
  hoveredCard,
  onHover: onHoverCard,
  zoneViewer,
  onOpenZone,
  onCloseZone,
  dropZoneRef,
  onBackToPlay,
  onPlayAgain,
  playAgainDisabled = false,
  context,
  backLabel = 'Back to Play',
  playAgainLabel = 'Play Again',
  outcomeExtra,
  outcomeContent,
  winHoldMs = 0,
  tableControls,
  bugReport,
}: BoardProps) {
  const { onHover, handlers: holdToInspect } = useHoldToInspect(onHoverCard)
  // A puzzle board, with its turn limit: it has its own phone header, and its help links sit in the options menu.
  const puzzle = Boolean(context?.turns)
  const [gameLogOpen, setGameLogOpen] = useState(false)
  const showPrompt = Boolean((inputEnabled || replay) && board.prompt)
  const surface = showPrompt && board.prompt ? promptSurface(board.prompt) : undefined
  // A docked decision is answered on the battlefield, so the table's midline states what is asked.
  const call = surface === 'dock' && board.prompt ? promptTitle(board.prompt) : undefined
  const outcome = board.outcome
  const outcomeDialogRef = useRef<HTMLDialogElement>(null)
  // A win is first seen on the board: the result waits for the last motion, then a short hold, or a tap.
  const [revealedOutcome, setRevealedOutcome] = useState<typeof outcome>(null)
  const holdingWin =
    outcome !== null &&
    outcome.viewerResult === 'win' &&
    winHoldMs > 0 &&
    revealedOutcome !== outcome
  const presentationLagging = board.presentation?.lagging ?? false
  // What won is what the held board points at: the opponent's life, their empty library, or the life the
  // player kept.
  const winHold = !holdingWin
    ? undefined
    : (board.opponent?.lifeTotal ?? 1) <= 0
      ? 'life'
      : board.opponent?.libraryCount === 0
        ? 'library'
        : 'survived'
  useEffect(() => {
    if (!holdingWin) {
      return
    }
    // A board that never catches up still gets its result.
    const timer = window.setTimeout(
      () => setRevealedOutcome(outcome),
      presentationLagging ? winHoldMs * 3 : winHoldMs,
    )
    return () => window.clearTimeout(timer)
  }, [holdingWin, outcome, presentationLagging, winHoldMs])
  const [actionCard, setActionCard] = useState<CardView | null>(null)
  const view = useBoardView()
  const motionRootRef = useRef<HTMLElement>(null)
  const previousSelection = useRef(new Set<number>())
  const canvasRef = useRef<BattlefieldCanvasHandle>(null)
  // Two overlays have no fixed size, and the battlefield keeps clear of both by measuring them: the phone's
  // decision sheet over the lower table, and the far plate an upright tablet floats over the upper corner.
  const decisionColumnRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const column = decisionColumnRef.current
    const root = motionRootRef.current
    const farPlate = root?.querySelector<HTMLElement>('[data-player="opponent"]')
    if (!column || !root || typeof ResizeObserver === 'undefined') {
      return
    }
    const measure = () => {
      root.style.setProperty('--decision-column-h', `${column.offsetHeight}px`)
      if (farPlate) {
        const bottom = farPlate.getBoundingClientRect().bottom - root.getBoundingClientRect().top
        root.style.setProperty('--far-plate-bottom', `${Math.round(bottom)}px`)
      }
    }
    // The plate grows with the panel-size setting through `scale`, which no observer reports: measure on it too.
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(column)
    if (farPlate) {
      observer.observe(farPlate)
    }
    return () => observer.disconnect()
  }, [view.playerPanelScale])
  const supportLinks = !replay && interactive && bugReport && (
    <>
      <a
        className={styles.reportBug}
        href={bugReport.url}
        onClick={bugReport.onOpen}
        target="_blank"
        rel="noopener noreferrer"
        title="Report a bug (opens in a new tab)"
      >
        Report a bug ↗
      </a>
      <a
        className={styles.reportBug}
        {...discordLinkProps('bug-report')}
        title="Community Discord (opens in a new tab)"
      >
        Discord ↗
      </a>
    </>
  )
  const revealCard = (card: Element) => {
    if (!canvasRef.current?.reveal(card)) {
      card.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }
  const visibleStack = visibleStackOf(board)
  const attachments = attachmentsOf([...board.battlefield, ...board.opponentBattlefield])
  const attachedIds = new Set([...attachments.values()].flat().map((card) => card.instanceId))
  // A pile hides which member an action belongs to, so a card with an offered action other than
  // a mana ability stands alone. Mana offers join the pile identity instead (`manaOffersOf`).
  const standAlone = new Set([
    ...attachments.keys(),
    ...promptCandidateIds(board.prompt),
    ...actionCardIds(board.legalActions),
    // A stack arrow must land on the one card it targets.
    ...board.targetArrows.flatMap((arrow) => [Number(arrow.from), Number(arrow.to)]),
  ])
  const manaOffers = manaOffersOf(board.legalActions)
  const self = lanesOf(board.battlefield.filter((card) => !attachedIds.has(card.instanceId)))
  const opponent = lanesOf(
    board.opponentBattlefield.filter((card) => !attachedIds.has(card.instanceId)),
  )
  const selfLands = pilesOf(self.lands, standAlone, manaOffers)
  const selfCreatures = pilesOf(self.creatures, standAlone, manaOffers)
  const selfPermanents = pilesOf(self.permanents, standAlone, manaOffers)
  const opponentLands = pilesOf(opponent.lands, standAlone, manaOffers)
  const opponentCreatures = pilesOf(opponent.creatures, standAlone, manaOffers)
  const opponentPermanents = pilesOf(opponent.permanents, standAlone, manaOffers)
  const tappedManaCount = tappedManaCountOf(board)
  const selectedTargets =
    board.prompt?.kind === 'targets' && board.prompt.source
      ? (board.prompt.candidates ?? [])
          .filter((candidate) => candidate.selected)
          .map((candidate) => ({
            id: `selection-${candidate.targetIdx}-${candidate.targetInstanceId}`,
            kind: 'targetSpec' as const,
            from: String(board.prompt!.source!.instanceId),
            to:
              candidate.targetInstanceId === board.viewerSeatId
                ? 'self'
                : candidate.targetInstanceId === board.opponentSeatId
                  ? 'opponent'
                  : String(candidate.targetInstanceId),
          }))
      : []
  const combat = combatGroups([...board.battlefield, ...board.opponentBattlefield])
  const arrows = [
    ...computeArrows(
      board.prompt?.kind,
      interactions.declaredAttackers,
      interactions.blockAssignments,
      combat,
    ),
    ...board.targetArrows,
    ...selectedTargets,
  ]
  const stackTargets = stackTargetNames(
    board.targetArrows,
    [
      ...board.battlefield,
      ...board.opponentBattlefield,
      ...board.stack,
      ...board.graveyard,
      ...board.opponentGraveyard,
      ...board.exile,
      ...board.opponentExile,
      ...board.hand,
    ],
    !interactive,
  )
  const opponentPlay = useOpponentPlay(
    board.stack,
    board.viewerSeatId,
    visibleStack.length > 0 && !board.prompt,
    hoveredCard != null,
  )
  const yourTurn = board.activeSeatId === board.viewerSeatId
  const nonHandEntries = nonHandActionEntries(board)
  const visibleCardIds = new Set(
    [...board.hand, ...board.battlefield].map((card) => card.instanceId),
  )
  const visibleActionKeys = new Set(
    inputEnabled
      ? [
          ...nonHandEntries.flatMap((entry) => entry.actions.map(legalActionKey)),
          ...board.legalActions
            .filter((action) => visibleCardIds.has(action.instanceId))
            .map(legalActionKey),
        ]
      : [],
  )
  const actionChoices = actionCard ? actionsForCard(board.legalActions, actionCard.instanceId) : []
  // Pointing at, pressing or dragging a card in hand lights what the engine's automatic payment taps.
  const payPreview = inputEnabled
    ? boardPayPreview(
        board.hand,
        board.legalActions,
        hoveredCard,
        interactions.drag?.action ?? null,
      )
    : new Set<number>()
  const motionFor = (instanceId: number): PresentationMotionKind | undefined =>
    board.presentation?.hints.find((hint) => hint.affectedIds.includes(instanceId))?.kind
  const turnMotion = board.presentation?.hints.some((hint) => hint.kind === 'turn')
  // Only a friend table has table controls: the other player is the viewer's friend.
  const friendTable = tableControls !== undefined
  const thinking = useOpponentThinking(thinkingInputOf(board, interactive && !replay), friendTable)
  const [openingBinding, keptHand] = useKeptHand(
    promptBinding ?? null,
    board.turnNumber,
    board.currentMatchId,
  )
  const friendOpening = friendTable && interactive && !replay && waitingForFriendOpening(board)
  const theirTurn = friendTable ? 'Your friend’s turn' : 'Opponent’s turn'
  const canEndMatch =
    interactive &&
    Boolean(board.currentMatchId) &&
    !board.gameOver &&
    board.currentGameType !== 'puzzle' &&
    (!board.connectionClose || board.connectionClose.category === 'transient')

  function offerCardActions(card: CardView): void {
    const actions = actionsForCard(board.legalActions, card.instanceId)
    if (actions.length === 1) {
      onLegalAction(actions[0]!)
    } else if (actions.length > 1) {
      setActionCard(card)
    }
  }

  function cardState(card: CardView) {
    if (!inputEnabled) {
      return {
        selectable: false,
        selected: false,
        disabled: true,
        actions: [] as LegalAction[],
        ariaLabel: undefined,
        onClick: undefined,
      }
    }
    const state = interactions.boardCardState(card, 'self', inputEnabled)
    if (state.selectable) {
      return { ...state, actions: [] as LegalAction[], ariaLabel: undefined }
    }
    const actions = actionsForCard(board.legalActions, card.instanceId)
    return {
      ...state,
      actions,
      ariaLabel:
        actions.length === 1
          ? actions[0]!.label
          : actions.length > 1
            ? `Choose an action for ${card.name}`
            : undefined,
      disabled: !inputEnabled || board.gameOver || (actions.length === 0 && !state.onClick),
      onClick: actions.length > 0 ? () => offerCardActions(card) : state.onClick,
    }
  }

  function renderPile(pile: Pile): React.ReactNode {
    const paying = pile.members.filter((member) => payPreview.has(member.instanceId)).length
    return renderPermanent(pile.card, pile.members.length, false, paying)
  }

  function renderPermanent(
    card: CardView,
    pileCount = 1,
    attachment = false,
    paying = payPreview.has(card.instanceId) ? 1 : 0,
  ): React.ReactNode {
    const own = card.controllerSeatId === board.viewerSeatId
    const state = own ? cardState(card) : interactions.boardCardState(card, 'opp', inputEnabled)
    const tile = (
      <Card
        card={card}
        pileCount={pileCount}
        attachment={attachment}
        variant={own ? 'board' : 'opponent'}
        compact={embedded}
        actionChrome={inputEnabled}
        manaHint={own && board.manaSourceHints?.includes(card.instanceId)}
        motion={motionFor(card.instanceId)}
        payPreview={paying}
        {...state}
        onHover={onHover}
      />
    )
    const children = attachments.get(card.instanceId)
    if (!children?.length) {
      return tile
    }
    return (
      <div
        className={styles.attachmentGroup}
        data-attachment-host={card.instanceId}
        role="group"
        aria-label={`Attachments on ${card.name}`}
      >
        {children.map((child) => (
          <div key={child.instanceId} className={styles.attachmentSlot}>
            {renderPermanent(child, 1, true)}
          </div>
        ))}
        <div className={styles.attachmentHost}>{tile}</div>
      </div>
    )
  }

  useEffect(() => {
    const dialog = outcomeDialogRef.current
    if (!outcome || !interactive || !dialog || holdingWin) {
      return
    }
    dialog.showModal()
    return () => {
      if (dialog.open) {
        dialog.close()
      }
    }
  }, [holdingWin, interactive, outcome])

  useEffect(() => {
    if (actionCard && actionChoices.length <= 1) {
      setActionCard(null)
    }
  }, [actionCard, actionChoices.length])

  useEffect(() => {
    const selected = selectedBattlefieldIds(board.prompt)
    const added = selected.find((id) => !previousSelection.current.has(id))
    previousSelection.current = new Set(selected)
    if (added == null) {
      return
    }
    const card = motionRootRef.current?.querySelector<HTMLElement>(
      `[data-zone="battlefield"] [data-instance-id="${added}"]`,
    )
    if (card && canvasRef.current?.reveal(card)) {
      return
    }
    const lane = card?.closest<HTMLElement>(`.${styles.lane}`)
    if (lane && !lane.classList.contains(styles.landLane)) {
      card?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }, [board.prompt])

  const promptDock = board.prompt && (
    <PromptDock
      prompt={board.prompt}
      binding={openingBinding}
      cards={[
        ...board.battlefield,
        ...board.opponentBattlefield,
        ...board.hand,
        ...board.stack,
        ...board.graveyard,
        ...board.exile,
      ]}
      inspectableCards={board.inspectableCards}
      onHover={onHover}
      notice={inputEnabled ? (interactions.notice ?? board.actionNotice) : null}
    />
  )

  return (
    <section
      ref={motionRootRef}
      className={cx(styles.arenaBoard, embedded && styles.embedded)}
      data-replay={replay}
      data-commander-game={board.commanderGame || undefined}
      data-decision={showPrompt ? board.prompt?.kind : undefined}
      data-decision-surface={surface}
      data-has-stack={!holdingWin && !view.hideStack && board.stack.length > 0}
      data-has-combat={!holdingWin && combat.length > 0}
      data-has-priority={inputEnabled && board.canPass}
      style={
        {
          '--board-card-scale': view.cardScale,
          '--board-hand-scale': view.handScale,
          '--board-hand-overlap': view.handOverlap,
          '--board-preview-scale': view.previewScale,
          '--board-player-panel-scale': view.playerPanelScale,
        } as CSSProperties
      }
      {...holdToInspect}
      aria-label="Battlefield"
      data-board="true"
      data-card-art={view.hideCardArt ? 'off' : 'on'}
      data-challenge={puzzle ? 'true' : undefined}
      data-turn={board.turnNumber}
      data-priority={board.prioritySeatId}
      data-stack={board.stackCount}
      data-presentation-seq={board.presentation?.seq}
      data-presentation-motion={turnMotion ? 'turn' : undefined}
      data-win-hold={winHold}
    >
      <ZoneMotionLayer
        key={board.motionGeneration}
        rootRef={motionRootRef}
        presentation={board.presentation}
        viewerSeatId={board.viewerSeatId}
      />
      {/* Only for someone who played the game. A spectator has no "victory", and
          the surface hosting the feed names the decks instead. */}
      {outcome && interactive && holdingWin && (
        <button
          className={styles.outcomeHold}
          type="button"
          aria-label="Show the result"
          onClick={() => setRevealedOutcome(outcome)}
        />
      )}
      {outcome && interactive && !holdingWin && (
        <div className={styles.outcomeScrim} data-outcome={outcome.viewerResult} aria-live="polite">
          <dialog
            ref={outcomeDialogRef}
            className={styles.outcomeBanner}
            onCancel={tableControls !== undefined ? (event) => event.preventDefault() : undefined}
            aria-labelledby="match-outcome"
            aria-describedby={tableControls !== undefined ? undefined : 'match-outcome-detail'}
          >
            {outcomeContent}
            {!outcomeContent && <h2 id="match-outcome">{outcome.title}</h2>}
            {!outcomeContent && tableControls === undefined && (
              <p id="match-outcome-detail">
                {context?.turns && outcome.viewerResult === 'loss'
                  ? 'You did not find the win. Try again.'
                  : outcome.detail}
              </p>
            )}
            {outcomeExtra}
            {!outcomeContent && onBackToPlay && onPlayAgain && (
              <div className={styles.outcomeActions}>
                <button
                  autoFocus
                  className={styles.outcomeSecondary}
                  type="button"
                  onClick={onBackToPlay}
                >
                  {backLabel}
                </button>
                <button
                  className={styles.outcomePrimary}
                  type="button"
                  disabled={playAgainDisabled}
                  onClick={onPlayAgain}
                >
                  {playAgainLabel}
                </button>
              </div>
            )}
            <a className={styles.outcomeCommunity} {...discordLinkProps('post-game')}>
              Questions or ideas? Join the Discord ↗
            </a>
          </dialog>
        </div>
      )}

      {/* Status cluster: the only chrome, floating in the free corner. */}
      <div className={styles.statusCluster}>
        {tableControls}
        {supportLinks && (
          // One box, which an upright puzzle board hides: there the links sit in the board options menu.
          <span className={styles.supportLinks}>{supportLinks}</span>
        )}
        {!replay && context && onPlayAgain && !board.gameOver && (
          <button className={styles.leaveMatch} type="button" onClick={onPlayAgain}>
            {playAgainLabel}
          </button>
        )}
        {!replay && onBackToPlay && (
          <button
            className={cx(styles.leaveMatch, styles.backTo)}
            type="button"
            onClick={onBackToPlay}
          >
            ←{' '}
            {context
              ? backLabel
              : canEndMatch
                ? 'End Match'
                : board.gameOver || board.connectionClose
                  ? backLabel
                  : 'Leave Match'}
          </button>
        )}
        {!replay && !board.connected && !board.gameOver && (
          <div className={styles.connectionChip} role="status">
            Disconnected
          </div>
        )}
        <BoardSettings links={puzzle ? supportLinks : undefined} />
        <button
          className={styles.leaveMatch}
          type="button"
          aria-expanded={gameLogOpen}
          onClick={() => setGameLogOpen((open) => !open)}
        >
          Game log
        </button>
        {!replay && interactive && <BoardConnectionDetails board={board} />}
      </div>

      {gameLogOpen && (
        <GameLogDrawer entries={board.gameLog ?? []} onClose={() => setGameLogOpen(false)} />
      )}

      {context && (
        <section className={styles.matchContext} aria-label="Puzzle objective">
          <strong>{context.label}</strong>
          <span>{context.objective}</span>
          {context.turns && board.turnNumber > 0 && !outcome && (
            <span className={styles.turnsLeft}>
              {Math.max(0, context.turns - board.turnNumber + 1)}{' '}
              {context.turns - board.turnNumber + 1 === 1 ? 'turn' : 'turns'} remaining
            </span>
          )}
        </section>
      )}

      <div className={styles.matchState} aria-label="Match status" role="status">
        <span>
          {board.turnNumber > 0
            ? `Turn ${board.turnNumber}`
            : board.prompt?.kind === 'mulligan'
              ? 'Opening hand'
              : friendOpening
                ? 'Opening hand'
                : 'Preparing game'}
        </span>
        <strong>
          {board.turnNumber === 0
            ? ''
            : interactive
              ? yourTurn
                ? 'Your turn'
                : theirTurn
              : yourTurn
                ? 'Near side'
                : 'Far side'}
        </strong>
        <span>
          {board.phaseName === '-' ? '' : board.phaseName.replace(/Main([12])/, 'Main $1')}
          {board.stepName && board.stepName !== '-' && board.stepName !== board.phaseName
            ? ` · ${board.stepName}`
            : ''}
        </span>
      </div>
      <PhaseRail
        seat={yourTurn ? 'self' : 'opponent'}
        friend={friendTable}
        taking={board.turnNumber > 0}
        phaseName={board.phaseName}
        stepName={board.stepName}
        stops={stops}
        interactive={inputEnabled}
        spectating={!interactive}
        onToggleStop={onToggleStop}
      />
      <PlayerPlate
        showLifeChange={board.turnNumber > 0}
        player={board.opponent}
        seat="opponent"
        label={interactive ? 'Opponent' : 'Far side'}
        active={board.turnNumber > 0 && !yourTurn}
        priority={
          board.connected &&
          board.opponentSeatId > 0 &&
          board.prioritySeatId === board.opponentSeatId &&
          // A pass offered to the viewer means the viewer is deciding for the controlled opponent.
          !board.canPass
        }
        libraryTop={board.opponentLibraryTop}
        graveyard={board.opponentGraveyard}
        exile={board.opponentExile}
        emblems={board.opponentEmblems}
        commanders={board.opponentCommandZone}
        dungeon={board.opponentDungeon}
        dungeonCard={board.opponentDungeonCard}
        hideCardArt={view.hideCardArt}
        onHover={onHover}
        target={playerTarget(board, board.opponentSeatId, inputEnabled)}
        waiting={board.prompt?.waiting}
        onTarget={
          promptBinding?.kind === 'targets' &&
          promptBinding.view === board.prompt &&
          promptBinding.controls
            ? (candidate) => void promptBinding.controls!.choose(candidate)
            : undefined
        }
        onOpenZone={onOpenZone}
      />
      <PlayerPlate
        showLifeChange={board.turnNumber > 0}
        player={board.viewer}
        seat="self"
        label={interactive ? 'You' : 'Near side'}
        active={yourTurn}
        priority={
          board.connected &&
          board.viewerSeatId > 0 &&
          (board.prioritySeatId === board.viewerSeatId || board.canPass)
        }
        libraryTop={board.libraryTop}
        resourceNote={
          tappedManaCount > 0
            ? `${tappedManaCount} tapped land${tappedManaCount === 1 ? '' : 's'}`
            : undefined
        }
        graveyard={board.graveyard}
        exile={board.exile}
        emblems={board.emblems}
        dungeon={board.dungeon}
        dungeonCard={board.dungeonCard}
        hideCardArt={view.hideCardArt}
        onHover={onHover}
        target={playerTarget(board, board.viewerSeatId, inputEnabled)}
        waiting={board.prompt?.waiting}
        onTarget={
          promptBinding?.kind === 'targets' &&
          promptBinding.view === board.prompt &&
          promptBinding.controls
            ? (candidate) => void promptBinding.controls!.choose(candidate)
            : undefined
        }
        onOpenZone={onOpenZone}
      />

      {/* A flattened mirror of the hidden zones, for browser automation. */}
      <div className={styles.automationSurface} aria-hidden="true">
        <div data-zone="graveyard" data-owner="self">
          {board.graveyard.map((card) => (
            <small key={card.instanceId} data-card={card.name}>
              {card.name}
            </small>
          ))}
        </div>
        <div data-zone="exile" data-owner="self">
          {board.exile.map((card) => (
            <small key={card.instanceId} data-card={card.name}>
              {card.name}
            </small>
          ))}
        </div>
        <div data-zone="sideboard" data-owner="self">
          {board.sideboard.map((card) => (
            <small key={card.instanceId} data-card={card.name}>
              {card.name}
            </small>
          ))}
        </div>
        <div data-zone="hand" data-owner="opponent">
          {board.opponentHand.map((card) => (
            <small key={card.instanceId} data-card={card.name}>
              {card.name}
            </small>
          ))}
        </div>
        <div data-zone="graveyard" data-owner="opponent">
          {board.opponentGraveyard.map((card) => (
            <small key={card.instanceId} data-card={card.name}>
              {card.name}
            </small>
          ))}
        </div>
        <div data-zone="exile" data-owner="opponent">
          {board.opponentExile.map((card) => (
            <small key={card.instanceId} data-card={card.name}>
              {card.name}
            </small>
          ))}
        </div>
      </div>

      {/*
        Actions without a visible card affordance stay available to browser
        automation. The non-hand rail removes its exact actions from this
        mirror so assistive technology sees one control for each command.
      */}
      {inputEnabled && (
        <div className={styles.actionMirror}>
          {board.legalActions
            .filter((action) => !visibleActionKeys.has(legalActionKey(action)))
            .map((action) => (
              <button
                key={legalActionKey(action)}
                tabIndex={-1}
                data-action-key={legalActionKey(action)}
                data-action-type={action.actionType}
                data-alternative-cost={action.hasAlternativeCost ? 'true' : 'false'}
                data-alternative-keyword={action.alternativeKeyword}
                data-ability-grp-id={action.abilityGrpId || undefined}
                data-source-zone={action.zoneType}
                onClick={() => onLegalAction(action)}
                disabled={board.gameOver}
              >
                {action.label}
                {actionCostSuffix(action) && <span> · {actionCostSuffix(action)}</span>}
              </button>
            ))}
        </div>
      )}

      {/* Pinned to the top edge, mirroring your own hand at the bottom, so the
          battlefield centres on the board rather than on the space the two
          fans leave behind. */}
      <div className={styles.oppHandShelf}>
        <OppHandFan
          count={board.opponent?.handCount ?? 0}
          known={board.opponentHand}
          onHover={onHover}
          onInspect={() => onOpenZone('Known opponent hand', 'opponentHand')}
        />
      </div>

      <section
        className={cx(styles.centerBoard, interactions.drag != null && styles.dragging)}
        aria-label="Battlefield lanes"
        ref={dropZoneRef}
      >
        <BattlefieldCanvas
          ref={canvasRef}
          query={puzzle ? UPRIGHT_PHONE_QUERY : PHONE_BOARD_QUERY}
          columns={Math.max(selfCreatures.length, opponentCreatures.length)}
          focus={holdingWin ? undefined : call}
          keepSize={
            !holdingWin && ((!view.hideStack && board.stack.length > 0) || combat.length > 0)
          }
        >
          <section
            className={cx(styles.lane, styles.landLane, styles.opponentLands)}
            aria-label="Opponent lands"
            data-zone="battlefield"
            data-owner="opponent"
          >
            <div
              className={cx(styles.landGroup, opponentLands.length > 3 && styles.supportCompact)}
              style={supportGroupStyle(opponentLands.length, 32)}
              data-piles={opponentLands.length}
            >
              {opponentLands.map((pile) => (
                <Fragment key={pile.card.instanceId}>{renderPile(pile)}</Fragment>
              ))}
            </div>
            <div
              role="group"
              {...permanentGroupProps(opponentPermanents, opponentLands)}
              data-piles={opponentPermanents.length}
              aria-label="Opponent other permanents"
            >
              {supportKindsOf(opponentPermanents).map((group) => (
                <div key={group.kind} className={styles.kindGroup} data-kind={group.kind}>
                  {group.piles.map((pile) => (
                    <Fragment key={pile.card.instanceId}>{renderPile(pile)}</Fragment>
                  ))}
                </div>
              ))}
            </div>
          </section>

          <section
            className={cx(styles.lane, styles.opponentCreatures)}
            style={creatureLaneStyle(opponentCreatures.length)}
            aria-label="Opponent creatures"
            onFocus={(event) => {
              if (event.target !== event.currentTarget) {
                revealCard(event.target)
              }
            }}
            tabIndex={opponentCreatures.length > 0 ? 0 : undefined}
            data-zone="battlefield"
            data-owner="opponent"
          >
            {opponentCreatures.map((pile) => (
              <Fragment key={pile.card.instanceId}>{renderPile(pile)}</Fragment>
            ))}
          </section>

          {/* The midline separates the two sides and, for a docked decision, states the ask. */}
          <div className={styles.phaseDivider} data-call={call}>
            <div className={styles.dividerLine} />
            <div className={styles.phaseOrb} aria-hidden="true">
              <strong data-phase={`${board.phaseName} ${board.stepName}`}>
                {board.phaseName} {board.stepName}
              </strong>
            </div>
          </div>

          <section
            className={styles.lane}
            style={creatureLaneStyle(selfCreatures.length)}
            aria-label="Your creatures"
            onFocus={(event) => {
              if (event.target !== event.currentTarget) {
                revealCard(event.target)
              }
            }}
            tabIndex={selfCreatures.length > 0 ? 0 : undefined}
            data-zone="battlefield"
            data-owner="self"
          >
            {selfCreatures.map((pile) => (
              <Fragment key={pile.card.instanceId}>{renderPile(pile)}</Fragment>
            ))}
          </section>

          <section
            className={cx(styles.lane, styles.landLane)}
            aria-label="Your lands"
            data-zone="battlefield"
            data-owner="self"
          >
            <div
              className={cx(styles.landGroup, selfLands.length > 3 && styles.supportCompact)}
              style={supportGroupStyle(selfLands.length, 32)}
              data-piles={selfLands.length}
            >
              {selfLands.map((pile) => (
                <Fragment key={pile.card.instanceId}>{renderPile(pile)}</Fragment>
              ))}
            </div>
            <div
              role="group"
              {...permanentGroupProps(selfPermanents, selfLands)}
              data-piles={selfPermanents.length}
              aria-label="Your other permanents"
            >
              {supportKindsOf(selfPermanents).map((group) => (
                <div key={group.kind} className={styles.kindGroup} data-kind={group.kind}>
                  {group.piles.map((pile) => (
                    <Fragment key={pile.card.instanceId}>{renderPile(pile)}</Fragment>
                  ))}
                </div>
              ))}
            </div>
          </section>
        </BattlefieldCanvas>
      </section>

      <div className={styles.handShelf}>
        <div className={styles.handGroup}>
          <HandFan
            cards={board.hand}
            actions={board.legalActions}
            interactive={inputEnabled}
            gameOver={board.gameOver}
            compact={embedded}
            actionChrome={inputEnabled}
            onCardAction={offerCardActions}
            onDragStart={(card, action, event) => {
              if (interactions.startHandDrag(card, action, event, inputEnabled)) {
                onHover(null)
              }
            }}
            onHover={onHover}
            motionFor={motionFor}
          />
          {inputEnabled && (
            <NonHandActionRail
              entries={nonHandEntries}
              disabled={board.gameOver}
              onAction={onLegalAction}
              onHover={onHover}
            />
          )}
        </div>
      </div>

      {inputEnabled && interactions.drag && (
        <div
          className={styles.dragGhost}
          style={{ left: interactions.drag.x, top: interactions.drag.y }}
        >
          <Card card={interactions.drag.card} variant="hand" />
        </div>
      )}

      {inputEnabled && actionCard && actionChoices.length > 1 && (
        <CardActionChooser
          cardName={actionCard.name}
          actions={actionChoices}
          onAction={(action) => {
            setActionCard(null)
            onLegalAction(action)
          }}
          onClose={() => setActionCard(null)}
        />
      )}

      <ArrowLayer arrows={arrows} />

      <div className={styles.decisionColumn} ref={decisionColumnRef}>
        {/* A held win shows the resting board: no strip from the combat or stack that just ended. */}
        {!holdingWin && <CombatSummary groups={combat} />}
        {!view.hideStack && !holdingWin && (
          <StackPanel
            cards={board.stack}
            compact={embedded}
            canRespond={inputEnabled && canRespond}
            viewerSeatId={board.viewerSeatId}
            replay={!interactive}
            onHover={onHover}
            motionFor={motionFor}
            targetsFor={(instanceId) => stackTargets.get(instanceId)}
            targeting={board.prompt?.kind === 'targets' ? board.prompt : undefined}
          />
        )}
        {showPrompt && board.prompt && surface !== 'tray' && promptDock}
      </div>

      {/* A tray lies over the table, clear of the stack, so its choices can be card faces. */}
      {showPrompt && board.prompt && surface === 'tray' && (
        <div className={styles.decisionTray}>{promptDock}</div>
      )}

      {interactive && !replay && surface !== 'tray' && !holdingWin && (
        <TurnBanner turnNumber={board.turnNumber} yours={yourTurn} theirs={theirTurn} />
      )}
      <CardPreview card={hoveredCard} hideCardArt={view.hideCardArt} replay={replay} />
      {interactive && !replay && !hoveredCard && !board.prompt && !view.hideStack && (
        <OpponentPlay
          card={opponentPlay}
          targets={opponentPlay ? stackTargets.get(opponentPlay.instanceId) : undefined}
        />
      )}
      {friendOpening && <FriendOpeningWait kept={keptHand} />}
      {interactive && !board.gameOver && !board.prompt && !friendOpening && (
        <div className={cx(styles.priorityStatus, thinking && styles.thinking)} role="status">
          {thinking && <span className={styles.thinkingMark} aria-hidden="true" />}
          {priorityStatusText(board, canRespond, thinking)}
        </div>
      )}

      {inputEnabled && !board.prompt && (
        <ActionButton
          canPass={board.canPass}
          interactive={inputEnabled}
          gameOver={board.gameOver}
          stackSize={visibleStack.length}
          canRespond={inputEnabled && canRespond}
          passing={passing}
          fullControl={fullControl}
          onFullControl={onFullControl}
          onCancelYield={onCancelYield}
          onPass={onPassPriority}
          onResolveAll={onResolveAll}
          onEndTurn={onEndTurn}
          notice={board.actionNotice}
        />
      )}

      {zoneViewer && <ZoneViewer zone={zoneViewer} onClose={onCloseZone} onHover={onHover} />}
    </section>
  )
}

export function CardActionChooser({
  cardName,
  actions,
  onAction,
  onClose,
}: {
  cardName: string
  actions: LegalAction[]
  onAction: (action: LegalAction) => void
  onClose: () => void
}) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const headingId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) {
      return
    }
    dialog.showModal()
    return () => {
      if (dialog.open) {
        dialog.close()
      }
    }
  }, [])

  return (
    <dialog
      ref={dialogRef}
      className={styles.actionChooser}
      aria-labelledby={headingId}
      onCancel={onClose}
    >
      <h2 id={headingId}>Choose an action for {cardName}</h2>
      <div>
        {actions.map((action, index) => (
          <button
            key={legalActionKey(action)}
            type="button"
            autoFocus={index === 0}
            data-action-key={legalActionKey(action)}
            data-action-type={action.actionType}
            data-alternative-cost={action.hasAlternativeCost ? 'true' : 'false'}
            data-alternative-keyword={action.alternativeKeyword}
            data-ability-grp-id={action.abilityGrpId || undefined}
            onClick={() => onAction(action)}
          >
            {action.label}
            {actionCostSuffix(action) && <span> · {actionCostSuffix(action)}</span>}
          </button>
        ))}
      </div>
      <button type="button" className={styles.actionChooserCancel} onClick={onClose}>
        Cancel
      </button>
    </dialog>
  )
}

function actionsForCard(actions: LegalAction[], instanceId: number): LegalAction[] {
  return actions.filter((action) => action.instanceId === instanceId)
}

/** The status line under the decision column; thinking replaces catch-up text once shown. */
function priorityStatusText(board: BoardSnapshot, canRespond: boolean, thinking: string | null) {
  if (!board.connected) {
    return 'Connection interrupted. Game actions are paused.'
  }
  if (thinking) {
    return thinking
  }
  if (board.presentation?.lagging) {
    return 'Catching up…'
  }
  if (!board.canPass) {
    return ''
  }
  return canRespond && board.stack.length > 0 ? 'You may respond' : 'Your priority'
}

function creatureLaneStyle(count: number): CSSProperties {
  return { '--lane-count': Math.max(count, 1) } as CSSProperties
}

export function playerTarget(board: BoardSnapshot, seatId: number, inputEnabled: boolean) {
  if (!inputEnabled || board.prompt?.kind !== 'targets') {
    return undefined
  }
  const candidates = (board.prompt.candidates ?? []).filter(
    (candidate) => candidate.targetInstanceId === seatId,
  )
  return candidates.length === 1 ? candidates[0] : undefined
}
