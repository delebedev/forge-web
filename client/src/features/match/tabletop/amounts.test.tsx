import type { PromptBinding } from '@engine/runtime/prompts/family'
import { buttons } from '../prompts/prompt-renderer-test-helpers'
import { expect, test } from 'bun:test'
import type { ReactElement, ReactNode } from 'react'
import { Amounts } from './amounts'

test('an optional payment on the tabletop offers to pay its cost or decline', () => {
  const calls: string[] = []
  const binding = {
    kind: 'payCosts',
    view: {
      interactionKey: 17,
      kind: 'payCosts',
      message: 'Pay {4} for Kappa Cannoneer?',
      canSubmit: true,
      payCostCandidates: [],
      optional: { cost: '{4}', declineLabel: 'Don’t pay' },
    },
    controls: {
      finish: () => (calls.push('finish'), Promise.resolve(true)),
      submit: () => (calls.push('submit'), Promise.resolve(true)),
      decline: () => (calls.push('decline'), Promise.resolve(true)),
    },
  } as unknown as Extract<PromptBinding, { kind: 'payCosts' }>
  const decision = Amounts({ binding, cards: [], inspect: () => {} }) as ReactElement<{
    actions: ReactNode
  }>
  const [decline, pay] = buttons(decision.props.actions)
  expect([decline!.props.children, pay!.props.children]).toEqual(['Don’t pay', 'Pay {4}'])
  pay!.props.onClick()
  decline!.props.onClick()
  expect(calls).toEqual(['finish', 'decline'])
})
