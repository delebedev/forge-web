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
