import type { createTable } from './engine'
import type { Scene } from './projection'
import { type ById } from './dom'

type Press = { scene: Scene; selected: number | null; looking: boolean; blocked: boolean }

export function bindCommands(
  byId: ById,
  table: ReturnType<typeof createTable>,
  read: () => Press,
  select: (id: number, team?: number[]) => void,
  stopLooking: () => void,
  seat: (id: number) => void,
) {
  const confirmButton = byId('confirm')
  const stopsPassing = (button: HTMLElement, scene: Scene) =>
    button.id === 'end-turn' && scene.passing && ['priority', 'watch'].includes(scene.phase)
  // The same thumb position can mean Cancel, Confirm, then Pass in rapid
  // succession. A press belongs to the decision visible when it began.
  let pressedCommand: {
      button: HTMLElement
      scene: Scene
      selected: number | null
      looking: boolean
    } | null,
    lastCommand: { button: HTMLElement; key: string; at: number } | null
  const bound = new WeakSet<HTMLButtonElement>()
  function bind(button: HTMLButtonElement) {
    if (bound.has(button)) {
      return
    }
    bound.add(button)
    button.onpointerdown = () => {
      const { scene, selected, looking } = read()
      pressedCommand = { button, scene, selected, looking }
    }
    button.onpointercancel = () => {
      pressedCommand = null
    }
    button.onclick = (event) => {
      const { scene, selected, looking, blocked } = read()
      if (button.disabled || blocked || button.hidden) {
        return
      }
      // Stop passing stays the same action across intermediate stack frames.
      // A release after yielding ends must not start another yield.
      const stopping = stopsPassing(button, scene)
      if (
        event.detail &&
        (pressedCommand?.button !== button ||
          pressedCommand.scene.passing !== scene.passing ||
          (stopping
            ? !stopsPassing(button, pressedCommand.scene)
            : pressedCommand.scene.decisionKey !== scene.decisionKey) ||
          pressedCommand.selected !== selected ||
          pressedCommand.looking !== looking ||
          (lastCommand?.button === button &&
            lastCommand.key === scene.decisionKey &&
            performance.now() - lastCommand.at < 250))
      ) {
        return
      }
      pressedCommand = null
      lastCommand = { button, key: scene.decisionKey, at: performance.now() }
      if (button.dataset['playerSeat'] || button.id === 'player' || button.id === 'opponent') {
        return seat(
          Number(button.dataset['playerSeat']) ||
            (button.id === 'player' ? scene.viewerSeatId : scene.opponentSeatId),
        )
      }
      if (button.id === 'decline') {
        if (scene.phase === 'priority') {
          // Declining a free cast passes this one request, never the rest of the stack.
          return void (scene.freeCast.length ? table.pass() : table.passRest())
        }
        if (scene.phase === 'attack') {
          if (scene.canAttackAll && scene.multipleDefenders) {
            return select(scene.attackLead!, scene.attackable)
          }
          return void table.editAttack()
        }
        if (scene.phase === 'block') {
          return void table.clearBlocks()
        }
        if (scene.phase === 'target' || scene.phase === 'select') {
          return void table.cancel()
        }
      }
      if (button.id === 'end-turn') {
        return stopping ? table.cancelPass() : table.endTurn()
      }
      if (looking) {
        return stopLooking()
      }
      if (scene.busy) {
        return
      }
      if (button.id === 'mulligan') {
        if (scene.canMulligan) {
          void table.mulligan()
        }
        return
      }
      if (selected != null) {
        select(selected)
      } else if (scene.phase === 'optional') {
        void table.respond(button === confirmButton)
      } else if (scene.phase === 'mulligan') {
        void table.keep()
      } else if (['bottom', 'block', 'attack', 'select', 'damage'].includes(scene.phase)) {
        void table.submit()
      } else if (scene.phase === 'target') {
        if (scene.canSubmit) {
          void table.submit()
        } else {
          void table.cancel()
        }
      } else if (scene.phase === 'priority') {
        const [offer, other] = scene.freeCast
        if (offer && !other) {
          void table.play(offer.id, offer.key)
        } else {
          table.pass()
        }
      }
    }
  }
  for (const button of [
    confirmButton,
    byId('mulligan'),
    byId('decline'),
    byId('end-turn'),
    byId('player'),
    byId('opponent'),
  ]) {
    bind(button)
  }
  return () =>
    byId('game').querySelectorAll<HTMLButtonElement>('button[data-player-seat]').forEach(bind)
}
