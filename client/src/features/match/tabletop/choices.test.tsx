import { createFixture } from '../catalogue/fixture-builder'
import { GameObjectType } from '@engine/generated/gre'
import { stackEntries } from './stack'
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { PromptBinding } from '@engine/runtime/prompts/family'
import type { SelectNCandidate } from '@engine/state/gre-view-types'
import { midgameBoard } from '../catalogue/fixtures'
import { Choices } from './choices'
import { drawControls } from './controls'
import { project } from './projection'

type SelectN = Extract<PromptBinding, { kind: 'selectN' }>

function learn(picked?: number): SelectN {
  const cards = [
    [101, 'Environmental Sciences', 'Take Lesson'],
    [102, 'Forest', 'Discard to draw'],
  ] as const
  return {
    kind: 'selectN',
    controls: null,
    view: {
      kind: 'selectN',
      interactionKey: 5,
      message: 'Take a Lesson, or discard a card to draw a card?',
      minSelect: 0,
      maxSelect: 1,
      canSubmit: true,
      declineLabel: 'Do neither',
      selectNCandidates: cards.map(([instanceId, name, outcome]): SelectNCandidate => ({
        interactionKey: 5,
        zoneType: 0,
        instanceId,
        grpId: instanceId,
        name,
        outcome,
        selected: instanceId === picked,
        staticChoice: false,
      })),
    },
  } as unknown as SelectN
}

test('the choice panel says what each Learn card does', () => {
  for (const [picked, submit] of [
    [undefined, 'Do neither'],
    [101, 'Take Lesson'],
    [102, 'Discard to draw'],
  ] as const) {
    const html = renderToStaticMarkup(
      <Choices binding={learn(picked)} cards={[]} inspect={() => {}} />,
    )
    expect(html).toContain('Environmental Sciences · Take Lesson')
    expect(html).toContain('Forest · Discard to draw')
    expect(html).toMatch(new RegExp(`>${submit}</button>`))
  }
})

test('a Learn card picked from the hand names the discard on the button', () => {
  const button = (picked?: number) => {
    const elements = new Map<string, Record<string, unknown>>()
    const byId = (id: string) => {
      const element = elements.get(id) ?? {
        dataset: {},
        classList: { toggle() {} },
        prepend() {},
        setAttribute() {},
        removeAttribute() {},
        toggleAttribute() {},
        querySelectorAll: () => [],
      }
      elements.set(id, element)
      return element
    }
    const board = { ...midgameBoard(), prompt: learn(picked).view }
    drawControls(byId as never, {
      scene: project(board, 'select', ''),
      selected: null,
      looking: false,
      viewingBoard: false,
      layout: 'table',
      front: false,
      find: () => {
        throw new Error('no card selected')
      },
    })
    return String(byId('confirm')['innerHTML'])
  }
  expect(button()).toContain('Do neither')
  expect(button(102)).toContain('Discard to draw')
})

test('a decision shows the requesting ability even when the same card has another trigger above it', () => {
  const { card } = createFixture(201)
  const parent = card('Wall of Runes')
  const trigger = (id: number, rulesText: string) => ({
    ...parent,
    instanceId: id,
    objectType: GameObjectType.Ability,
    rulesText,
    sourceCard: parent,
  })
  const stack = stackEntries([trigger(310, 'Draw two cards.'), trigger(311, 'Scry 1.')], 1)
  const binding = learn()
  binding.view.source = { instanceId: parent.instanceId, name: parent.name }
  binding.view.sourceAbilityId = 311
  const render = () =>
    renderToStaticMarkup(
      <Choices binding={binding} cards={[parent]} stack={stack} inspect={() => {}} />,
    )
  expect(render()).toContain('Inspect source Wall of Runes')
  expect(render()).toContain('Scry 1.')
  expect(render()).not.toContain('Draw two cards.')
  delete binding.view.source
  expect(render()).not.toContain('Inspect source')
})
