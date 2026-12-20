import { viewFor } from '@engine/testing/prompt-test-harness'
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { SelectionPromptView } from '@engine/state/gre-prompt-types'
import type { SelectionControls } from '@engine/runtime/prompts/family'
import { createFixture } from '../catalogue/fixture-builder'
import { SelectionPrompt } from './SelectionPrompt'
import { buttons, describedMarkers } from './prompt-renderer-test-helpers'
import { promptHarness, bindingFor } from '@engine/testing/prompt-test-harness'
const controls: SelectionControls = {
  toggle: () => true,
  submit: async () => true,
  cancel: async () => true,
}
test('only abortable SelectN prompts show action cancellation', () => {
  const abortable = renderToStaticMarkup(
    <SelectionPrompt
      cards={[]}
      view={{
        interactionKey: 20,
        kind: 'selectN',
        message: 'PayCostsReq',
        canSubmit: false,
        canCancel: true,
        selectNCandidates: [],
      }}
      controls={controls}
    />,
  )
  const required = renderToStaticMarkup(
    <SelectionPrompt
      cards={[]}
      view={{
        interactionKey: 21,
        kind: 'selectN',
        message: 'SelectNReq',
        canSubmit: false,
        canCancel: false,
        selectNCandidates: [],
      }}
      controls={controls}
    />,
  )

  expect(abortable).toContain('>Cancel</button>')
  expect(required).not.toContain('>Cancel</button>')
})

test('a selection with an automatic action shows it only when it is offered', () => {
  const view: SelectionPromptView = {
    interactionKey: 22,
    kind: 'selectN',
    message: 'Order your triggered abilities',
    canSubmit: false,
    selectNCandidates: [],
  }
  const offered = renderToStaticMarkup(
    <SelectionPrompt
      cards={[]}
      view={{ ...view, automaticAction: 'Let the game order them' }}
      controls={{ ...controls, automatic: async () => true }}
    />,
  )
  const plain = renderToStaticMarkup(<SelectionPrompt cards={[]} view={view} controls={controls} />)

  expect(offered).toContain('>Let the game order them</button>')
  expect(plain).not.toContain('Let the game order them')
})

test('weighted selections expose each candidate contribution', () => {
  const prompt: SelectionPromptView = {
    interactionKey: 13,
    kind: 'selectN',
    message: 'PayCostsReq',
    minSelect: 2,
    maxSelect: 2_147_483_647,
    canSubmit: true,
    selectNCandidates: [
      {
        interactionKey: 13,
        instanceId: 108,
        grpId: 208,
        name: 'Coral Merfolk',
        zoneType: 3,
        selected: true,
        staticChoice: false,
        weight: 2,
      },
      {
        interactionKey: 13,
        instanceId: 109,
        grpId: 208,
        name: 'Coral Merfolk',
        zoneType: 3,
        selected: false,
        staticChoice: false,
        weight: 1,
      },
    ],
  }

  const html = renderToStaticMarkup(
    <SelectionPrompt cards={[]} view={prompt as SelectionPromptView} controls={controls} />,
  )

  expect(html).toContain('Coral Merfolk · 2 toward total')
  expect(html).toContain('Coral Merfolk · 1 toward total')
})

test('same-named choices mark the token copy and leave the original unmarked', () => {
  const { card: makeCard } = createFixture()
  const original = makeCard('Arabella, Abandoned Doll')
  const copy = { ...makeCard('Arabella, Abandoned Doll'), objectType: 2, copy: true }
  const candidate = (id: number) => ({
    interactionKey: 40,
    instanceId: id,
    grpId: original.grpId,
    name: 'Arabella, Abandoned Doll',
    zoneType: 3,
    selected: false,
    staticChoice: false,
  })
  const html = renderToStaticMarkup(
    <SelectionPrompt
      view={{
        interactionKey: 40,
        kind: 'selectN',
        message: 'Choose a legendary permanent to keep',
        selectNCandidates: [candidate(original.instanceId), candidate(copy.instanceId)],
      }}
      cards={[original, copy]}
      controls={controls}
    />,
  )
  const [originalButton, copyButton] = html.split('<button').slice(1)
  expect(originalButton).not.toContain('Token')
  expect(originalButton).not.toContain('Copy')
  expect(copyButton).toContain('Token copy')
  expect(describedMarkers(html)).toEqual(['Token copy'])
  expect(copyButton).toContain('aria-describedby')
  expect(originalButton).not.toContain('aria-describedby')
})

test('static choices do not inspect an unrelated card with the same numeric id', () => {
  const { card: makeCard } = createFixture()
  const card = makeCard('Lightning Bolt')
  const candidate = {
    interactionKey: 1,
    instanceId: card.instanceId,
    grpId: 0,
    name: 'White',
    zoneType: 0,
    selected: false,
    staticChoice: true,
  }
  const html = renderToStaticMarkup(
    <SelectionPrompt
      view={{
        interactionKey: 1,
        kind: 'selectN',
        message: 'Choose a color',
        selectNCandidates: [candidate],
      }}
      cards={[card]}
      controls={controls}
    />,
  )
  expect(html).toContain(`data-choice-id="${card.instanceId}"`)
  expect(html).not.toContain('data-instance-id')
  expect(html).not.toContain('<img')
})

test('only long all-static named lists offer a filter without changing selection constraints', () => {
  const candidate = {
    interactionKey: 31,
    instanceId: 17,
    grpId: 0,
    name: 'Elf',
    zoneType: 0,
    selected: true,
    staticChoice: true,
    weight: 2,
  }
  const view: SelectionPromptView = {
    interactionKey: 31,
    kind: 'selectN',
    message: 'PayCostsReq',
    minSelect: 2,
    maxSelect: 3,
    canSubmit: false,
    selectNCandidates: [candidate],
  }
  const render = (candidates = view.selectNCandidates, waiting = false, bound = controls) =>
    renderToStaticMarkup(
      <SelectionPrompt
        view={{ ...view, selectNCandidates: candidates, waiting }}
        cards={[]}
        controls={bound}
      />,
    )
  // A filter pays for itself only once the list is longer than a glance (more than eight).
  const long = Array.from({ length: 9 }, (_, index) => ({
    ...candidate,
    instanceId: 17 + index,
    name: `Elf ${index}`,
  }))
  expect(render(long)).toContain('Filter choices')
  expect(render(long.slice(0, 8))).not.toContain('Filter choices')
  const html = render()
  expect(html).toContain('data-choice-id="17"')
  expect(html).toContain('aria-pressed="true"')
  expect(html).toContain('Elf · 2 toward total')
  expect(html).toContain('disabled="">Submit selection')
  expect(render([])).not.toContain('Filter choices')
  expect(render([...long, { ...candidate, instanceId: 99, staticChoice: false }])).not.toContain(
    'Filter choices',
  )
  expect(render([...long.slice(1), { ...candidate, name: ' ' }])).not.toContain('Filter choices')
  expect(render([candidate], true)).toContain('disabled="">Submit selection')
})

test('real bound selection gestures project drafts and keep read-only and waiting controls inert', () => {
  const host = promptHarness()
  host.owner.applyFamilyRequest({
    type: 36,
    msgId: 7,
    gameStateId: 8,
    allowCancel: 2,
    payCostsReq: {
      effectCostReq: { effectCostType: 1, costSelection: { ids: [101], minSel: 1, maxSel: 1 } },
    },
  })
  const render = () => {
    const bound = bindingFor(host.owner, 'selectN')
    return SelectionPrompt({ view: bound.view, controls: bound.controls, cards: [] })
  }
  let rendered = buttons(render())
  expect(rendered[1]!.props.disabled).toBe(true)
  rendered[0]!.props.onClick()
  expect(viewFor(host.owner, 'selectN').selectNCandidates?.[0]?.selected).toBe(true)
  rendered = buttons(render())
  expect(rendered[1]!.props.disabled).toBe(false)
  rendered[2]!.props.onClick()
  expect(host.sent).toEqual([{ type: 'CancelActionReq_097b', payload: { gameStateId: 8 } }])
  expect(buttons(render()).every((button) => button.props.disabled)).toBe(true)
  host.owner.rejectPromptResponse()
  const bound = bindingFor(host.owner, 'selectN')
  expect(bound.view.selectNCandidates[0]!.selected).toBe(true)
  expect(
    buttons(SelectionPrompt({ view: bound.view, controls: null, cards: [] })).every(
      (button) => button.props.disabled,
    ),
  ).toBe(true)
})

test('read-only card rows remain focusable with no executable handler', () => {
  const { card: makeCard } = createFixture()
  const card = makeCard('Lightning Bolt')
  const h = promptHarness()
  h.owner.applyFamilyRequest({
    type: 22,
    selectNReq: { ids: [card.instanceId], minSel: 1, maxSel: 1 },
  })
  const bound = bindingFor(h.owner, 'selectN')
  const rows = buttons(SelectionPrompt({ view: bound.view, controls: null, cards: [card] }))
  const row = rows.find((button) => button.props['data-instance-id'] === card.instanceId)!
  expect(row.props.disabled).toBe(false)
  expect(row.props['aria-disabled']).toBe(true)
  expect(row.props.onClick).toBeUndefined()
  expect(rows.at(-1)!.props.disabled).toBe(true)
  expect(h.sent).toEqual([])
})

test('two triggers from one permanent are two choices that read differently (#224)', () => {
  const trigger = {
    interactionKey: 70,
    grpId: 900,
    zoneType: 27,
    selected: false,
    staticChoice: false,
  }
  const html = renderToStaticMarkup(
    <SelectionPrompt
      cards={[]}
      view={{
        interactionKey: 70,
        kind: 'selectN',
        message: 'Order your triggered abilities',
        canSubmit: false,
        selectNCandidates: [
          { ...trigger, instanceId: 320, name: 'Hero of Bladehold — Battle cry' },
          {
            ...trigger,
            instanceId: 321,
            name: 'Hero of Bladehold — Whenever this creature attacks, create two 1/1 Soldier tokens.',
          },
        ],
      }}
      controls={controls}
    />,
  )

  expect(html).toMatch(/data-choice-id="320"[^>]*>[\s\S]*?Battle cry/)
  expect(html).toMatch(/data-choice-id="321"[^>]*>[\s\S]*?create two 1\/1 Soldier tokens/)
})

test('the submit button reads Choose none only for an allowed empty answer (#179)', () => {
  const candidate = {
    interactionKey: 80,
    instanceId: 400,
    grpId: 0,
    zoneType: 0,
    name: 'White',
    staticChoice: true,
  }
  const submitLabel = (minSelect: number, selected: boolean) =>
    renderToStaticMarkup(
      <SelectionPrompt
        cards={[]}
        view={{
          interactionKey: 80,
          kind: 'selectN',
          message: 'Choose options',
          canSubmit: true,
          minSelect,
          selectNCandidates: [{ ...candidate, selected }],
        }}
        controls={controls}
      />,
    )

  expect(submitLabel(0, false)).toContain('>Choose none</button>')
  expect(submitLabel(0, true)).toContain('>Submit selection</button>')
  expect(submitLabel(1, true)).toContain('>Submit selection</button>')
  expect(submitLabel(1, true)).not.toContain('Choose none')
})

test("an optional zone search declines with Don't search (#179)", () => {
  const html = renderToStaticMarkup(
    <SelectionPrompt
      cards={[]}
      view={{
        interactionKey: 81,
        kind: 'selectN',
        message: 'Choose zones to search',
        canSubmit: true,
        minSelect: 0,
        declineLabel: "Don't search",
        selectNCandidates: [
          {
            interactionKey: 81,
            instanceId: 1,
            grpId: 0,
            zoneType: 0,
            name: 'Library',
            staticChoice: true,
            selected: false,
          },
        ],
      }}
      controls={controls}
    />,
  )
  expect(html).toContain('>Don&#x27;t search</button>')
})
