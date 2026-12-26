import { isLand } from '@features/match/board/board-derive'
import { CardPreview, CardPreviewFace } from '@features/match/board/CardPreview'
import { type TableFrame } from './session'
import { turnDecision } from './turns'
import type { Card } from './cards'
import '@shared/cards/mana.css'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'

import { controls } from './actions'
import { project, type Scene } from './projection'

export function drawFace(
  container: HTMLElement,
  card: Card,
  inspect?: { replay: boolean; hideCardArt: boolean; offers?: string[] },
): () => void {
  const root = createRoot(container)
  root.render(
    inspect
      ? createElement(CardPreview, { ...inspect, card: card.view })
      : createElement(CardPreviewFace, { body: card.face }),
  )
  // A table update can dispose a face during the parent React commit.
  return () => queueMicrotask(() => root.unmount())
}

export function mountInspection(
  container: HTMLElement,
  options: () => { replay: boolean; hideCardArt: boolean },
) {
  const root = createRoot(container)
  return {
    show(card: Card, offers: string[]) {
      root.render(
        createElement(CardPreview, { ...options(), offers, card: card.view, inline: true }),
      )
    },
    unmount: () => queueMicrotask(() => root.unmount()),
  }
}

export function createTable() {
  let frame: TableFrame
  let scene: Scene
  const { binding, ...actions } = controls(
    () => frame,
    () => scene,
  )
  const opening = new Map<number, number>()
  let mulligans = 0

  function update(next: TableFrame) {
    const { board, commands, onStopPassing } = next
    const prompt = board.prompt
    if (frame?.board.motionGeneration !== board.motionGeneration) {
      opening.clear()
      mulligans = 0
    }
    frame = next
    const decision = turnDecision(board, commands ? 'play' : next.replay ? 'replay' : 'watch')
    if (decision === 'mulligan' && prompt?.kind === 'mulligan') {
      opening.clear()
      const deal = [...board.hand].sort((a, b) => Number(isLand(b)) - Number(isLand(a)))
      deal.forEach((c, i) => opening.set(c.instanceId, i))
      mulligans = prompt.mulligans ?? 0
    }
    scene = project(
      { ...board, passing: !!onStopPassing },
      decision,
      board.outcome?.title ||
        board.actionNotice ||
        prompt?.instruction ||
        prompt?.message ||
        board.phaseName,
      mulligans,
      decision === 'select' && prompt?.kind === 'selectN' && prompt.canCancel && !board.actionNotice
        ? actions.paymentHint()
        : undefined,
      next.spectator || next.replay,
      next.friend,
      next.names,
    )
    scene.readOnly = !commands
    // Only rank the original deal. Subsequent draws stay in arrival order.
    if (opening.size) {
      const rank = (c: Card) => opening.get(c.id) ?? opening.size
      scene.hand.sort((a, b) => rank(a) - rank(b))
    }
    return scene
  }
  return {
    ...actions,
    update,
    keep() {
      const b = binding()
      if (b?.kind !== 'mulligan') {
        return
      }
      return b.controls?.keep()
    },
    respond(accept: boolean) {
      const b = binding()
      if (b?.kind !== 'optionalAction') {
        return
      }
      return b.controls?.respond(accept)
    },
    mulligan() {
      const b = binding()
      if (b?.kind !== 'mulligan') {
        return
      }
      return b.controls?.mulligan()
    },
    toggle(id: number) {
      const b = binding()
      if (b?.kind === 'selectN') {
        const candidate = b.view.selectNCandidates.find((c) => c.instanceId === id)
        if (candidate) {
          b.controls?.toggle(candidate)
        }
        return
      }
      if (b?.kind !== 'group' || b.view.mulliganBottom == null) {
        return
      }
      const bottom = b.view.mulliganBottom
      const keep = b.view.groupSpecs.find((g) => g.index !== bottom)
      const row = b.view.groupCandidates.find((c) => c.instanceId === id)
      if (!keep || !row) {
        return
      }
      return b.controls?.move(id, row.selectedGroup === bottom ? keep.index : bottom)
    },
    passRest() {
      if (!scene.busy && scene.canPass && !scene.passing) {
        if (scene.stack.length) {
          frame.commands?.resolveAll()
        } else {
          frame.commands?.endTurn()
        }
      }
    },
    endTurn() {
      if (!scene.busy && scene.canPass && !scene.passing) {
        frame.commands?.endTurn()
      }
    },
    cancelPass() {
      frame.onStopPassing?.()
    },
    editAttack() {
      const b = binding()
      if (b?.kind !== 'attackers') {
        return
      }
      const chosen = b.view.attackers.filter((a) => a.selected)
      if (chosen.length) {
        return b.controls?.choose(chosen)
      }
      if (!scene.canAttackAll || scene.multipleDefenders) {
        return
      }
      // The default recipient is unambiguous only for the opposing player in a duel.
      return scene.attackOptions.every((option) => option.to === 'opponent')
        ? b.controls?.all()
        : b.controls?.choose(b.view.attackers)
    },
    clearBlocks() {
      const b = binding()
      return b?.kind === 'blockers' ? b.controls?.clear() : undefined
    },
    attack(ids: number[], recipient: string) {
      const b = binding()
      if (b?.kind !== 'attackers') {
        return
      }
      const required = new Set(b.view.required?.map((r) => r.attackerInstanceId))
      const rows = ids.flatMap((id) => {
        const offers = b.view.attackers.filter((a) => a.attackerInstanceId === id)
        const row =
          offers.find((a) => a.damageRecipientKey === recipient) ??
          (ids.length > 1 && required.has(id) ? offers[0] : undefined)
        return row ? [row] : []
      })
      if (rows.length !== ids.length) {
        return
      }
      return b.controls?.choose(rows.length === 1 ? rows[0]! : rows)
    },
  }
}
