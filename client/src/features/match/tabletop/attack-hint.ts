import type { Card } from './cards'
import type { Scene } from './projection'

// Which creature may attack is the engine's answer, and it comes with the
// declare-attackers request. Before it, say only what the board already
// shows: it is your first main phase and this creature is untapped and not
// summoning sick. A wrong guess costs a hint, never an illegal attack.
type Facts = Pick<Scene, 'phase' | 'myTurn' | 'phaseName' | 'readOnly' | 'stack' | 'blockers'>

export const mayAttack = (scene: Facts, card: Card) =>
  scene.phase === 'priority' &&
  scene.myTurn &&
  scene.phaseName === 'Main1' &&
  !scene.readOnly &&
  !scene.stack.length &&
  !card.tapped &&
  !card.sick &&
  !card.phasedOut &&
  scene.blockers.some((c) => c.id === card.id)
