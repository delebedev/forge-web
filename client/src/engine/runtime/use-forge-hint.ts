import { useRef, useEffectEvent, useEffect, useLayoutEffect, useState } from 'react'
import type { GreStore } from './gre-store'
import type { BoardSnapshot } from './snapshot'
import type { Moment } from './practice'
import { afterReply, type Line } from './followed-choice'
import { bindAdvice, canSuggest } from './forge-choice'

export type { GuidePoint, GuideStep } from './forge-choice'

const spells = ['targets', 'castingOptions', 'payCosts', 'numericInput']

export type HintContext = {
  ask: () => Promise<unknown>
  board: BoardSnapshot
  store: GreStore
  original?: Moment
  enabled?: boolean
}

export function useForgeHint({ ask, store, board, original, enabled = true }: HintContext) {
  const scope = [store.sessionGeneration, board.viewerSeatId, board.currentMatchId].join(':')
  const [current, setLine] = useState<Line>()
  const line = current?.scope === scope ? current : undefined
  const [answer, setAnswer] = useState<{ key: string; scope: string; proposal: unknown }>()
  const decision = store.decisionHorizon
  const prompt = board.prompt
  const kind = decision?.kind
  const key = decision?.promptKey
  const combat = kind === 'attackers' || kind === 'blockers'
  const source = prompt?.source
  const payment = kind === 'payCosts' || (prompt?.kind === 'selectN' && prompt.payingCost)
  const spell =
    payment ||
    (prompt?.kind === 'selectN' && prompt.selectNCandidates.some((c) => !c.staticChoice)) ||
    (!!kind && spells.includes(kind))
  const active =
    enabled &&
    board.connected &&
    !board.gameOver &&
    !board.presentation?.lagging &&
    !prompt?.waiting
  const eligible =
    active &&
    decision &&
    (kind === 'actions'
      ? board.legalActions.some(canSuggest)
      : !!kind && kind === prompt?.kind && (combat || spell))
  const continuing = !!(
    line &&
    line.turn === board.turnNumber &&
    (combat
      ? kind === line.kind && line.interaction === prompt?.interactionKey
      : line.advance &&
        kind &&
        spell &&
        (!source ||
          ((!line.sourceId || source.instanceId === line.sourceId) &&
            (!line.source || line.source === source.name))))
  )
  const open = !!(eligible && line && (key === line.key || continuing))
  const frozen =
    combat && continuing && !!line && answer?.scope === scope && answer.key === line.key
  const requestKey = frozen ? line.key : key
  const ready = answer?.scope === scope && answer.key === requestKey
  const context = kind === 'actions' ? board.legalActions : prompt
  const value = ready ? answer.proposal : undefined
  const advice =
    open && requestKey && context
      ? bindAdvice(value, requestKey, board.viewerSeatId, context)
      : undefined
  const { move, cast, plan, step } = advice ?? {}
  const spellName = cast ? move?.cardName : undefined
  const deviation = !!(frozen && key !== line.key && (!plan || plan.differs) && active)
  useLayoutEffect(() => {
    if (!line) {
      return
    }
    if (
      deviation ||
      board.gameOver ||
      (board.actionNotice && board.actionNotice !== line.notice) ||
      (active && key && key !== line.key && !open)
    ) {
      setLine(undefined)
    } else if (spellName && line.source !== spellName) {
      setLine({ ...line, source: spellName })
    } else if (open && continuing && !combat && key && line.key !== key && kind) {
      setLine({
        scope,
        key,
        kind,
        turn: line.turn,
        notice: board.actionNotice,
        source: source?.name ?? line.source,
        sourceId: source?.instanceId ?? line.sourceId,
      })
    }
  }, [
    scope,
    open,
    key,
    kind,
    line,
    continuing,
    combat,
    source,
    active,
    deviation,
    board.gameOver,
    board.actionNotice,
    spellName,
  ])

  // Keep the last visible binding while submission temporarily gates the board.
  const shown = useRef<NonNullable<typeof advice>['follows']>(undefined)
  const follows = advice?.follows
  useLayoutEffect(() => {
    if (open || !line) {
      shown.current = follows
    }
  }, [open, line, follows])
  useLayoutEffect(() => {
    if (!line || combat) {
      return
    }
    return store.watchChoices((input) => {
      const matched = !!shown.current?.(input)
      setLine((previous) => afterReply(previous, input, matched))
    })
  }, [line, store, combat])
  const consult = useEffectEvent(ask)
  useEffect(() => {
    if (!open || !requestKey || ready) {
      return
    }
    let cancelled = false
    const finish = (proposal: unknown) => {
      if (!cancelled) {
        setAnswer({ scope, key: requestKey, proposal })
      }
    }
    void consult().then(finish, () => finish(null))
    return () => {
      cancelled = true
    }
  }, [open, requestKey, scope, ready])
  const card =
    move &&
    [...board.hand, ...(board.commandZone ?? []), ...(board.inspectableCards ?? [])].find(
      (c) => c.instanceId === move.instanceId,
    )
  const same = move && original?.grpId === move.grpId && original.kind === (cast ? 'Cast' : 'Play')
  const label = payment
    ? 'Payment'
    : advice?.fallback
      ? 'Default choice'
      : kind === 'targets' && step?.detail
        ? step.detail
        : 'Forge suggests'
  function toggle() {
    if (!decision) {
      return
    }
    setLine(
      open
        ? undefined
        : {
            scope,
            key: decision.promptKey,
            kind: decision.kind,
            turn: board.turnNumber,
            interaction: prompt?.interactionKey,
            notice: board.actionNotice,
            source: source?.name,
            sourceId: source?.instanceId,
          },
    )
  }

  const details = plan
    ? plan.picks.map((p) => p.title)
    : step?.detail && kind !== 'targets'
      ? [step.detail]
      : []
  const arrows =
    plan?.picks ??
    (step && (step.to || (step.from && !board.hand.some((c) => c.instanceId === step.from?.id)))
      ? [step]
      : [])
  const controls = { eligible: !!eligible, open, toggle }
  if (!open || deviation) {
    return { ...controls, hint: undefined }
  }
  if (!ready) {
    return { ...controls, hint: 'Forge is thinking…' }
  }
  if (!advice) {
    return { ...controls, hint: 'No suggestion for this choice.' }
  }
  if (advice.kind === 'pass') {
    return { ...controls, hint: 'Forge has no play to suggest right now.' }
  }
  const hint = {
    label,
    title: plan?.title ?? step?.title ?? (cast ? 'Cast ' : 'Play ') + move?.cardName,
    artwork: card?.artwork,
    arrows,
    details,
    modes: step?.modes,
    highlight: move?.instanceId ?? (step?.from && !step.to ? step.from.id : undefined),
    differs: plan?.differs,
    matched: plan?.matched,
    original:
      move && original
        ? same
          ? 'You chose this card too.'
          : 'Original play · ' + original.action
        : undefined,
  }
  return { ...controls, hint }
}
