import { expect, it } from 'bun:test'
import { GreStore } from './gre-store'
import type { PromptView } from '@engine/state/gre-prompt-types'
import type { GreDecisionHorizon } from './gre-dispatch'

/** A store whose pending decision and prompt are set directly; the exit state only reads them. */
function store(horizon: Partial<GreDecisionHorizon> | null, prompt: Partial<PromptView> | null) {
  const instance = new GreStore()
  Object.defineProperties(instance, {
    decisionHorizon: { get: () => horizon },
    prompt: { get: () => prompt },
  })
  return instance.matchExitState()
}

it('names the prompt family facing the player, and nothing else about it', () => {
  expect(store({ kind: 'actions' }, null)).toMatchObject({
    waitingOn: 'player',
    prompt: 'priority',
  })
  expect(store({ kind: 'prompt' }, { kind: 'targets' })).toMatchObject({
    waitingOn: 'player',
    prompt: 'targets',
  })
  expect(store(null, null)).toMatchObject({ waitingOn: 'opponent', prompt: 'none' })
  expect(Object.keys(store({ kind: 'actions' }, null)).sort()).toEqual([
    'hadFirstAction',
    'idleMs',
    'prompt',
    'turn',
    'waitingOn',
  ])
})
