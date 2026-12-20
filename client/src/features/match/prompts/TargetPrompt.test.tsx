import { createFixture } from '../catalogue/fixture-builder'
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { TargetPromptView } from '@engine/state/gre-prompt-types'
import { bindingFor, encodedPromptHarness } from '@engine/testing/prompt-test-harness'
import { TargetPrompt } from './TargetPrompt'
import { buttons, describedMarkers } from './prompt-renderer-test-helpers'

const view: TargetPromptView = {
  interactionKey: 1,
  kind: 'targets',
  message: 'SelectTargetsReq',
  candidates: [],
  canSubmit: true,
}

test('target prompts render cancellation only when server policy permits it', () => {
  const render = (canCancel: boolean, waiting = false) =>
    renderToStaticMarkup(
      <TargetPrompt view={{ ...view, canCancel, waiting }} cards={[]} controls={null} />,
    )
  expect(render(true)).toContain('>Cancel</button>')
  expect(render(false)).not.toContain('>Cancel</button>')
  expect(render(true, true)).toMatch(/disabled=""[^>]*>Cancel<\/button>/)
})

test('target renderer invokes real bound choices and disables waiting or read-only controls', async () => {
  const h = encodedPromptHarness()
  h.owner.applyFamilyRequest({
    type: 34,
    msgId: 4,
    gameStateId: 6,
    selectTargetsReq: {
      targets: [
        {
          targetIdx: 1,
          minTargets: 1,
          maxTargets: 1,
          selectedTargets: 0,
          targets: [{ targetInstanceId: 101, legalAction: 1 }],
        },
      ],
    },
  })
  const bound = bindingFor(h.owner, 'targets')
  const choices = buttons(TargetPrompt({ view: bound.view, controls: bound.controls, cards: [] }))
  const choice = choices.find((button) => button.props['data-instance-id'] === 101)!
  expect(choice.props.disabled).toBe(false)
  choice.props.onClick()
  await Bun.sleep(0)
  expect(h.sent).toHaveLength(1)
  const waiting = bindingFor(h.owner, 'targets')
  expect(
    buttons(TargetPrompt({ view: waiting.view, controls: waiting.controls, cards: [] })).every(
      (button) => button.props.disabled,
    ),
  ).toBe(true)
  expect(
    buttons(TargetPrompt({ view: bound.view, controls: null, cards: [] })).every(
      (button) => button.props.disabled,
    ),
  ).toBe(true)
})

test('read-only card rows remain focusable with no executable handler', () => {
  const { card: makeCard } = createFixture()
  const card = makeCard('Lightning Bolt')
  const h = encodedPromptHarness()
  h.owner.applyFamilyRequest({
    type: 34,
    selectTargetsReq: {
      targets: [
        {
          targetIdx: 1,
          minTargets: 0,
          maxTargets: 1,
          targets: [{ targetInstanceId: card.instanceId, legalAction: 1 }],
        },
      ],
    },
  })
  const bound = bindingFor(h.owner, 'targets')
  const rows = buttons(TargetPrompt({ view: bound.view, controls: null, cards: [card] }))
  const row = rows.find((button) => button.props['data-instance-id'] === card.instanceId)!
  expect(row.props.disabled).toBe(false)
  expect(row.props['aria-disabled']).toBe(true)
  expect(row.props.onClick).toBeUndefined()
  expect(rows.at(-1)!.props.disabled).toBe(true)
  expect(h.sent).toEqual([])
})

test('target rows mark a token copy and never give a player an object marker', () => {
  const { card: makeCard } = createFixture()
  const original = makeCard('Isamaru, Hound of Konda')
  const copy = { ...makeCard('Isamaru, Hound of Konda'), objectType: 2, copy: true }
  // A token whose instance id equals the opponent's seat id.
  const seatClash = { ...makeCard('Goblin'), instanceId: 2, objectType: 2 }
  const target = (targetInstanceId: number, name: string, isPlayer = false) => ({
    targetInstanceId,
    targetIdx: 1,
    legalAction: 1,
    name,
    grpId: 0,
    selected: false,
    ...(isPlayer ? { isPlayer } : {}),
  })
  const html = renderToStaticMarkup(
    <TargetPrompt
      view={{
        ...view,
        candidates: [
          target(original.instanceId, original.name),
          target(copy.instanceId, copy.name),
          target(2, 'Opponent', true),
        ],
      }}
      cards={[original, copy, seatClash]}
      controls={null}
    />,
  )
  const [originalRow, copyRow, playerRow] = html.split('<button').slice(1)
  expect(describedMarkers(originalRow!)).toEqual([])
  expect(describedMarkers(html)).toEqual(['Token copy'])
  expect(copyRow).toContain('aria-describedby')
  expect(playerRow).not.toContain('Token')
  expect(playerRow).not.toContain('aria-describedby')
})
