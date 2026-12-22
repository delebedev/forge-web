import { createPortal } from 'react-dom'
import { damageRows } from '@features/match/prompts/DamagePrompt'
import { PromptDock } from '@features/match/prompts/PromptDock'
import { legalActionKey } from '@engine/state/gre-view-types'
import type { TableFrame } from './session'
import { Amounts } from './amounts'
import { Choices } from './choices'
import { CastSheet, type OfferMenu } from './casting'
import { card, type Card } from './cards'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { opposingZones } from './turns'
import { plays, type Scene, type Seat } from './projection'
export function controls(frame: () => TableFrame, current: () => Scene) {
  function binding() {
    const { board, commands } = frame()
    return commands?.binding?.view === board.prompt && !current().busy ? commands.binding : null
  }
  let panel: ReturnType<typeof createRoot> | undefined
  // Casting prompts for in-hand spells often omit the source. Retain only
  // the submitted offer's display context, never a binding or a payment plan.
  // The carried-amount prompt can arrive after the copy has left the
  // stack. Keep the order in which the player picked its new targets.
  let retarget:
    { id: number; generation?: number; name: string; targets: Map<number, string> } | undefined
  let cast: { id: number; cost?: string; payment?: string; generation?: number } | undefined
  return {
    binding,
    dispose() {
      const last = panel
      panel = undefined
      if (last) {
        queueMicrotask(() => last.unmount())
      }
    },
    // Draft labels are local to this match. Only the bound family owns answers.
    paymentHint: () =>
      cast && cast.generation === frame().board.motionGeneration ? cast?.payment : undefined,
    drawChoice(
      host: HTMLElement,
      assignment: HTMLElement,
      displayed: Scene,
      inert: boolean,
      inspect: (c: Card) => void,
      preview: (c?: Card) => void,
      menu?: OfferMenu,
    ) {
      const prompt = displayed.choice
      const active = !inert && displayed === current() && frame().commands
      if (active && displayed.phase === 'priority' && !displayed.busy) {
        cast = undefined
        retarget = undefined
      }
      assignment.hidden = !active || displayed.phase !== 'damage'
      if (!assignment.hidden) {
        const { board } = frame()
        const bound = binding()
        panel ??= createRoot(host)
        panel.render(
          board.prompt?.kind === 'assignDamage'
            ? createPortal(
                damageRows(board.prompt, bound?.kind === 'assignDamage' ? bound.controls : null, [
                  ...board.battlefield,
                  ...opposingZones(board, 'battlefield'),
                ]),
                assignment,
                String(board.prompt.interactionKey),
              )
            : null,
        )
        return
      }
      if (displayed.recordedPrompt && displayed === current() && !inert) {
        const { board } = frame()
        panel ??= createRoot(host)
        panel.render(
          createElement(PromptDock, {
            prompt: displayed.recordedPrompt,
            binding: null,
            onHover: (view) => preview(view ? card(view) : undefined),
            onInspect: (view) => inspect(card(view)),
            cards: [
              ...board.battlefield,
              ...opposingZones(board, 'battlefield'),
              ...board.hand,
              ...board.stack,
              ...board.graveyard,
              ...board.exile,
            ],
            inspectableCards: board.inspectableCards,
          }),
        )
        return
      }
      if (!active || (!prompt && !menu)) {
        panel?.render(null)
        return
      }
      panel ??= createRoot(host)
      if (menu && active) {
        panel.render(
          createElement(CastSheet, { key: 'offer/' + menu.card.id, source: menu.card, menu }),
        )
        return
      }
      if (!prompt) {
        return
      }

      const board = active ? frame().board : null
      const b = active ? binding() : null
      const live = b?.view.interactionKey === prompt.interactionKey ? b : null
      const cards = board
        ? [
            ...board.battlefield,
            ...opposingZones(board, 'battlefield'),
            ...board.hand,
            ...board.stack,
            ...board.graveyard,
            ...board.exile,
            ...opposingZones(board, 'graveyard'),
            ...opposingZones(board, 'exile'),
          ]
        : []
      if (
        board &&
        prompt.kind === 'castingOptions' &&
        !prompt.isVote &&
        prompt.castingOptions.length
      ) {
        const pending =
          cast && cast.generation === frame().board.motionGeneration ? cast : undefined
        // An ability's originating card can have changed zones before the
        // mode is chosen. Match the ability itself, even below another trigger.
        const mode = prompt.castingOptions.find((o) => o.modalOptions.length)
        const affected = prompt.modeSourceId
        const origin =
          mode && !prompt.source
            ? board.stack.find((c) =>
                affected ? c.instanceId === affected : c.grpId === mode.abilityGrpId,
              )?.sourceCard
            : undefined
        const id = prompt.source?.instanceId ?? origin?.instanceId ?? pending?.id
        const visible = [...displayed.hand, ...displayed.outside].find((c) => c.id === id)
        const revealed =
          origin ??
          (prompt.source &&
            [...cards, ...(board.inspectableCards ?? [])].find((c) => c.instanceId === id))
        const source = visible ?? (revealed && card(revealed))
        if (source) {
          const bound = live?.kind === 'castingOptions' ? live : null
          panel.render(
            createElement(CastSheet, {
              key: 'cast/' + prompt.interactionKey,
              source,
              notice: board.actionNotice ?? undefined,
              cast: {
                view: bound?.view ?? prompt,
                controls: bound?.controls ?? null,
                base: pending?.id === source.id ? pending.cost : undefined,
                note: (text: string) => {
                  if (pending && cast === pending) {
                    pending.payment = text
                  }
                },
              },
            }),
          )
          return
        }
      }
      if (
        live &&
        (live.kind === 'numericInput' || live.kind === 'distribution' || live.kind === 'payCosts')
      ) {
        panel.render(
          createElement(Amounts, {
            key: live.view.interactionKey,
            binding: live,
            cards,
            inspect,
            notice: board?.actionNotice ?? undefined,
          }),
        )
        return
      }
      if (
        board &&
        live &&
        (live.kind === 'search' ||
          live.kind === 'group' ||
          live.kind === 'order' ||
          live.kind === 'targets' ||
          live.kind === 'selectN')
      ) {
        panel.render(
          createElement(Choices, {
            key: live.view.interactionKey,
            binding: live,
            context: live.kind === 'group' ? live.view.context : undefined,
            cards: [...(board.inspectableCards ?? []), ...cards],
            inspect,
            source:
              live.kind === 'selectN' &&
              retarget &&
              retarget.generation === frame().board.motionGeneration &&
              live.view.selectNCandidates.every((c) => c.staticChoice && /^\d+$/.test(c.name))
                ? retarget.name + ' copy · ' + Array.from(retarget.targets.values()).join(' → ')
                : (displayed.source ??
                  (cast && cast.generation === frame().board.motionGeneration
                    ? ([...displayed.hand, ...displayed.outside].find((c) => c.id === cast?.id)
                        ?.name ?? cards.find((c) => c.instanceId === cast?.id)?.name)
                    : undefined)),
            notice: board.actionNotice ?? undefined,
          }),
        )
        return
      }
      panel.render(
        createElement(PromptDock, {
          prompt: live?.view ?? prompt,
          binding: live,
          onHover: (view) => preview(view ? card(view) : undefined),
          cards,
          inspectableCards: board?.inspectableCards,
          notice: board?.actionNotice,
        }),
      )
    },
    submit() {
      const b = binding()
      if (!b?.view.canSubmit) {
        return
      }
      if (b.kind === 'group' && b.view.mulliganBottom == null) {
        return
      }
      switch (b.kind) {
        case 'group':
        case 'assignDamage':
        case 'selectN':
        case 'targets':
        case 'attackers':
        case 'blockers':
          return b.controls?.submit()
        default:
          return
      }
    },
    play(id: number, key?: string) {
      const scene = current()
      if (!frame().commands || scene.phase !== 'priority' || scene.busy) {
        return
      }
      if (!scene.actions.some((a) => a.id === id && (!key || a.key === key))) {
        return
      }
      const offers = plays(frame().board).filter(
        (a) => a.instanceId === id && (!key || legalActionKey(a) === key),
      )
      if (offers.length !== 1) {
        return
      }
      const source = [...scene.hand, ...scene.outside].find((c) => c.id === id)
      cast = source
        ? { id, cost: offers[0]!.manaCost, generation: frame().board.motionGeneration }
        : undefined
      return frame().commands?.play(offers[0]!)
    },
    target(id: number | Seat, player = typeof id === 'string') {
      const b = binding()
      if (b?.kind !== 'targets') {
        return
      }
      const board = frame().board
      const instance =
        id === 'self' ? board.viewerSeatId : id === 'opponent' ? board.opponentSeatId : id
      const choices = b.view.candidates.filter(
        (c) => !!c.isPlayer === player && c.targetInstanceId === instance,
      )
      if (choices.length !== 1) {
        return
      }
      const target = choices[0]!
      const copy = board.stack.find((c) => c.copy)
      if (copy) {
        if (
          retarget?.id !== copy.instanceId ||
          retarget.generation !== frame().board.motionGeneration
        ) {
          retarget = {
            id: copy.instanceId,
            generation: frame().board.motionGeneration,
            name: copy.name,
            targets: new Map(),
          }
        }
        if (target.selected) {
          retarget.targets.delete(instance)
        } else {
          retarget.targets.set(instance, target.name)
        }
      }
      return b.controls?.choose(target)
    },
    cancel() {
      const b = binding()
      if ((b?.kind !== 'targets' && b?.kind !== 'selectN') || !b.view.canCancel) {
        return
      }
      return b.controls?.cancel()
    },
    choose(blockerId: number, attackerId: number) {
      const b = binding()
      if (b?.kind !== 'blockers') {
        return
      }
      const row = b.view.blockers.find((c) => c.blockerInstanceId === blockerId)
      if (!row) {
        return
      }
      return b.controls?.choose(row, attackerId)
    },
    pass() {
      if (!frame().commands || !current().canPass || current().busy) {
        return
      }
      return frame().commands?.pass()
    },
  }
}
