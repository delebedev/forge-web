import { expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { DistributionPromptView } from '@engine/state/gre-prompt-types'
import { DistributionPrompt } from './DistributionPrompt'
import { buttons, describedMarkers } from './prompt-renderer-test-helpers'
const view: DistributionPromptView = {
  ...{
    interactionKey: 2,
    kind: 'distribution',
    message: 'DistributionReq',
    minSelect: 3,
    maxSelect: 3,
    canSubmit: true,
    distributionCandidates: [
      { instanceId: 110, grpId: 210, name: 'Coral Merfolk', amount: 1, minAmount: 1 },
      { instanceId: 111, grpId: 211, name: 'Savannah Lions', amount: 2, minAmount: 1 },
    ],
  },
  canSubmit: true,
}
test('allocation renderer uses bound IDs and respects minima, total limits and submit readiness', () => {
  const calls: unknown[] = []
  const controls = {
    adjust: (id: number, delta: number) => {
      calls.push([id, delta])
      return true
    },
    submit: async () => {
      calls.push('submit')
      return true
    },
  }
  const named = (tree: ReactNode, name: string) =>
    buttons(tree).find((b) => (b.props['aria-label'] ?? b.props.children) === name)!
  const names = [
    'Remove 1 from Coral Merfolk',
    'Assign 1 to Coral Merfolk',
    'Remove 1 from Savannah Lions',
    'Assign 1 to Savannah Lions',
    'Submit distribution',
  ]
  const tree = DistributionPrompt({ view, controls })
  const states: Record<string, boolean> = {
    'Remove 1 from Coral Merfolk': true,
    'Assign 1 to Coral Merfolk': true,
    'Remove 1 from Savannah Lions': false,
    'Assign 1 to Savannah Lions': true,
    'Submit distribution': false,
  }
  for (const name of names) {
    expect(!!named(tree, name).props.disabled).toBe(states[name]!)
  }
  named(tree, 'Remove 1 from Savannah Lions').props.onClick()
  named(tree, 'Submit distribution').props.onClick()
  expect(calls).toEqual([[111, -1], 'submit'])
  const incomplete = DistributionPrompt({
    view: {
      ...view,
      canSubmit: false,
      distributionCandidates: view.distributionCandidates.map((c) => ({ ...c, amount: 1 })),
    },
    controls,
  })
  for (const name of names) {
    expect(!!named(incomplete, name).props.disabled).toBe(
      name.startsWith('Remove') || name === 'Submit distribution',
    )
  }
  for (const state of ['read-only', 'waiting'] as const) {
    const inert = DistributionPrompt({
      view: { ...view, waiting: state === 'waiting' },
      controls: state === 'read-only' ? null : controls,
    })
    for (const name of names) {
      expect(named(inert, name).props.disabled).toBe(true)
    }
  }
  const html = renderToStaticMarkup(tree)
  expect(html).toContain('Coral Merfolk')
  expect(html).toContain('Savannah Lions')
  expect(html).toContain('data-instance-id="111"')
  expect(html).toContain('data-grp-id="211"')
  expect(html).toContain('aria-label="2 assigned"')
})

test('same-named distribution rows mark the token copy on its row and controls', () => {
  const copy = {
    instanceId: 111,
    grpId: 210,
    name: 'Coral Merfolk',
    typeLine: '',
    manaCost: '',
    powerToughness: '',
    imageUrl: '',
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
    controllerSeatId: 1,
    objectType: 2,
    copy: true,
  }
  const html = renderToStaticMarkup(
    <DistributionPrompt
      view={{
        ...view,
        distributionCandidates: [
          { instanceId: 110, grpId: 210, name: 'Coral Merfolk', amount: 1, minAmount: 1 },
          { instanceId: 111, grpId: 210, name: 'Coral Merfolk', amount: 2, minAmount: 1 },
        ],
      }}
      controls={null}
      cards={[copy]}
    />,
  )
  const [original, copied] = html.split('data-instance-id=').slice(1)
  expect(original).not.toContain('Token copy')
  expect(copied).toContain('>Token copy</small>')
  expect(copied).toContain('aria-label="Assign 1 to Coral Merfolk"')
  expect(describedMarkers(copied!)).toEqual(['Token copy', 'Token copy'])
  expect(describedMarkers(original!)).toEqual([])
})

test('a player recipient never takes the marker of an object sharing its id', () => {
  const object = {
    instanceId: 2,
    grpId: 210,
    name: 'Coral Merfolk',
    typeLine: '',
    manaCost: '',
    powerToughness: '',
    imageUrl: '',
    tapped: false,
    attacking: false,
    playableLand: false,
    playableSpell: false,
    playableActivation: false,
    controllerSeatId: 1,
    objectType: 2,
    copy: true,
  }
  const html = renderToStaticMarkup(
    <DistributionPrompt
      view={{
        ...view,
        distributionCandidates: [
          { instanceId: 2, grpId: 0, name: 'Opponent', amount: 1, minAmount: 1, isPlayer: true },
        ],
      }}
      controls={null}
      cards={[object]}
    />,
  )
  expect(html).not.toContain('Token copy')
  expect(html).not.toContain('aria-describedby')
})
