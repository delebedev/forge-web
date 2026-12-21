import { renderToStaticMarkup } from 'react-dom/server'
import { createFixture } from '../catalogue/fixture-builder'
import { expect, test } from 'bun:test'
import { bindingFor, promptHarness } from '@engine/testing/prompt-test-harness'
import { BlockersPrompt } from './BlockersPrompt'
import { buttons, describedMarkers } from './prompt-renderer-test-helpers'

test('blocker renderer passes exact pair and gates waiting and read-only input', async () => {
  const h = promptHarness()
  h.owner.applyFamilyRequest({
    type: 28,
    msgId: 7,
    gameStateId: 8,
    declareBlockersReq: {
      blockers: [
        { blockerInstanceId: 101, attackerInstanceIds: [102], selectedAttackerInstanceIds: [] },
      ],
    },
  })
  const bound = bindingFor(h.owner, 'blockers')
  const choices = buttons(BlockersPrompt({ view: bound.view, controls: bound.controls, cards: [] }))
  expect(choices).toHaveLength(2)
  expect(choices.every((button) => !button.props.disabled)).toBe(true)
  choices[0]!.props.onClick()
  await Bun.sleep(0)
  expect(h.sent[0]).toMatchObject({
    type: 'DeclareBlockersResp_097b',
    payload: {
      declareBlockersResp: {
        selectedBlockers: [{ blockerInstanceId: 101, selectedAttackerInstanceIds: [102] }],
      },
    },
  })
  expect(
    buttons(
      BlockersPrompt({
        view: { ...bound.view, waiting: true },
        controls: bound.controls,
        cards: [],
      }),
    ).every((button) => button.props.disabled),
  ).toBe(true)
  expect(
    buttons(BlockersPrompt({ view: bound.view, controls: null, cards: [] })).every(
      (button) => button.props.disabled,
    ),
  ).toBe(true)
})

test('read-only card rows remain focusable with no executable handler', () => {
  const { card: makeCard } = createFixture()
  const card = makeCard('Lightning Bolt')
  const h = promptHarness()
  h.owner.applyFamilyRequest({
    type: 28,
    declareBlockersReq: {
      blockers: [
        {
          blockerInstanceId: 101,
          attackerInstanceIds: [card.instanceId],
          selectedAttackerInstanceIds: [],
        },
      ],
    },
  })
  const bound = bindingFor(h.owner, 'blockers')
  const rows = buttons(BlockersPrompt({ view: bound.view, controls: null, cards: [card] }))
  const row = rows.find((button) => button.props['data-instance-id'] === card.instanceId)!
  expect(row.props.disabled).toBe(false)
  expect(row.props['aria-disabled']).toBe(true)
  expect(row.props.onClick).toBeUndefined()
  expect(rows.at(-1)!.props.disabled).toBe(true)
  expect(h.sent).toEqual([])
})

test('blocker groups and attacker rows mark token copies and unlabelled tokens', () => {
  const { card: makeCard } = createFixture()
  const blocker = { ...makeCard('Isamaru, Hound of Konda'), objectType: 2, copy: true }
  const original = makeCard('Isamaru, Hound of Konda')
  const token = { ...makeCard('Goblin Guide'), objectType: 2 }
  const spirit = { ...makeCard('Spirit Token'), objectType: 2 }
  const h = promptHarness()
  h.owner.applyFamilyRequest({
    type: 28,
    declareBlockersReq: {
      blockers: [
        {
          blockerInstanceId: blocker.instanceId,
          attackerInstanceIds: [original.instanceId, token.instanceId, spirit.instanceId],
          selectedAttackerInstanceIds: [],
        },
      ],
    },
  })
  const bound = bindingFor(h.owner, 'blockers')
  const html = renderToStaticMarkup(
    <BlockersPrompt
      view={bound.view}
      controls={bound.controls}
      cards={[blocker, original, token, spirit]}
    />,
  )
  const [heading, ...rows] = html.split('<button')
  expect(heading).toContain('aria-label="Creature, Token copy blocking choices"')
  expect(heading).toContain('>Token copy</small></strong>')
  const row = (id: number) => rows.find((part) => part.includes(`data-instance-id="${id}"`))!
  expect(row(original.instanceId)).not.toContain('Token')
  expect(row(token.instanceId)).toContain('>Token<')
  expect(describedMarkers(row(token.instanceId))).toEqual(['Token'])
  expect(describedMarkers(row(original.instanceId))).toEqual([])
  expect(row(spirit.instanceId)).not.toContain('>Token<')
})

test('unpressing one of a blocker’s blocks sends the attackers it still blocks', async () => {
  const h = promptHarness()
  h.owner.applyFamilyRequest({
    type: 28,
    msgId: 9,
    gameStateId: 10,
    declareBlockersReq: {
      blockers: [
        {
          blockerInstanceId: 101,
          maxAttackers: 2,
          attackerInstanceIds: [],
          selectedAttackerInstanceIds: [102, 103],
        },
      ],
    },
  })
  const bound = bindingFor(h.owner, 'blockers')
  const choices = buttons(BlockersPrompt({ view: bound.view, controls: bound.controls, cards: [] }))
  expect(choices).toHaveLength(3)
  choices[1]!.props.onClick()
  await Bun.sleep(0)
  expect(h.sent[0]).toMatchObject({
    payload: {
      declareBlockersResp: {
        selectedBlockers: [{ blockerInstanceId: 101, selectedAttackerInstanceIds: [102] }],
      },
    },
  })
})
