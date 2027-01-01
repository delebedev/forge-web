import {
  ActionType,
  AllowCancel,
  GREMessageType,
  GameObjectType,
  ManaColor,
} from '@engine/generated/gre'
import { bindingFor, decodeGre, encodedPromptHarness } from '@engine/testing/prompt-test-harness'
import { createFixture } from '../catalogue/fixture-builder'
import type { PromptBinding } from '@engine/runtime/prompts/family'
import { buttons } from '../prompts/prompt-renderer-test-helpers'
import { expect, test } from 'bun:test'
import type { ReactElement, ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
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
  expect(decline!.props.children).toBe('Don’t pay')
  expect(renderToStaticMarkup(pay!)).toContain('aria-label="Pay {4}"')
  expect(renderToStaticMarkup(pay!)).toContain('ms-cost ms-4')
  pay!.props.onClick()
  decline!.props.onClick()
  expect(calls).toEqual(['finish', 'decline'])
})

test('an unfunded attack still offers its only mana source and a way back', () => {
  const binding = {
    kind: 'payCosts',
    view: {
      kind: 'payCosts',
      interactionKey: 18,
      message: 'Pay attack cost',
      canCancel: true,
      canSubmit: false,
      attackCost: { remaining: '{2}' },
      payCostCandidates: [{ instanceId: 100, name: 'Tap Forest' }],
    },
    controls: { cancel: () => Promise.resolve(true) },
  } as unknown as Extract<PromptBinding, { kind: 'payCosts' }>
  const html = renderToStaticMarkup(<Amounts binding={binding} cards={[]} inspect={() => {}} />)
  expect(html).toContain('>Back to attackers</button>')
  expect(html).toContain('aria-label="Tap Forest"')
  expect(html).toContain('data-attack-payment="pay" aria-label="Pay {2}" disabled')
})

test('the tabletop count dialog names its controls by what the ability divides', () => {
  const binding = {
    kind: 'numericInput',
    view: {
      kind: 'numericInput',
      interactionKey: 18,
      message: 'Choose the number of +1/+1 counters',
      unit: '+1/+1 counters',
      numericValue: 2,
      numericMin: 0,
      numericMax: 4,
      numericStep: 1,
      decrementEnabled: true,
      incrementEnabled: true,
      canSubmit: true,
    },
    controls: { adjust: () => true, submit: () => Promise.resolve(true) },
  } as unknown as Extract<PromptBinding, { kind: 'numericInput' }>
  const html = renderToStaticMarkup(<Amounts binding={binding} cards={[]} inspect={() => {}} />)
  expect(html).toContain('aria-label="Increase +1/+1 counters"')
  expect(html).toContain('aria-label="+1/+1 counters is 2"')
  expect(html).toContain('>Choose 2</button>')
  expect(html).not.toContain(' X')
})

test('the printed X cost keeps the offered range and never borrows another card’s cost', () => {
  const { card } = createFixture(76)
  const blaze = card('Blaze', { mana: '{X}{R}' })
  const binding = {
    kind: 'numericInput',
    view: {
      kind: 'numericInput',
      interactionKey: 18,
      message: 'Choose X for Blaze',
      source: { instanceId: blaze.instanceId, name: blaze.name },
      numericValue: 1,
      numericMin: 0,
      numericMax: 3,
      decrementEnabled: true,
      incrementEnabled: true,
      canSubmit: true,
      instruction: 'Choose X from 0 to 3.',
    },
    controls: null,
  } as const
  const draw = (
    source: typeof blaze,
    zone: 'hand' | 'stack' | 'battlefield',
    id = source.instanceId,
  ) => {
    const view = { ...binding.view, source: { instanceId: id, name: source.name } }
    const hand = zone === 'hand' ? [source] : []
    const stack = zone === 'stack' ? [source] : []
    const battlefield = zone === 'battlefield' ? [source] : []
    return renderToStaticMarkup(
      <Amounts
        binding={{ ...binding, view }}
        cards={[...battlefield, ...hand, ...stack]}
        battlefield={battlefield}
        inspect={() => {}}
      />,
    )
  }
  for (const zone of ['hand', 'stack'] as const) {
    const html = draw(blaze, zone)
    expect(html).toMatch(/Printed cost .*aria-label="X".*aria-label="R".*Choose X from 0 to 3\./)
  }
  const sentry = card('Chamber Sentry', { mana: '{X}' })
  expect(draw(sentry, 'battlefield')).not.toContain('Printed cost')
  expect(draw(sentry, 'battlefield')).toContain('Choose X from 0 to 3.')
  expect(draw({ ...blaze, objectType: GameObjectType.Ability }, 'stack')).not.toContain(
    'Printed cost',
  )
  expect(draw(card('Fireball', { mana: '{X}{R}' }), 'hand', blaze.instanceId)).not.toContain(
    'Printed cost',
  )
})

test('improvise shows the current request’s outstanding generic and colored mana', async () => {
  const h = encodedPromptHarness()
  const artifact = {
    actionType: ActionType.MakePayment,
    instanceId: 101,
    grpId: 351,
  }
  for (const generic of [3, 2, 1]) {
    h.owner.applyFamilyRequest({
      type: GREMessageType.PayCostsReq,
      msgId: 20 - generic,
      gameStateId: 30 - generic,
      allowCancel: AllowCancel.Abort,
      payCostsReq: {
        manaCost: [
          { objectId: 110, color: [ManaColor.Blue], count: 1 },
          { objectId: 110, color: [ManaColor.Generic], count: generic },
        ],
        paymentActions: { actions: [artifact] },
      },
    })
    const binding = bindingFor(h.owner, 'payCosts')
    const html = renderToStaticMarkup(<Amounts binding={binding} cards={[]} inspect={() => {}} />)
    expect(html).toMatch(new RegExp(`aria-label="${generic}".*aria-label="U".*left to pay`))
    expect(await binding.controls.pay(binding.view.payCostCandidates![0]!)).toBe(true)
    expect(await decodeGre(h.sent.at(-1))).toMatchObject({
      respId: 20 - generic,
      gameStateId: 30 - generic,
      performActionResp: { actions: [artifact] },
    })
  }
})

test.each([false, true])(
  'payment options keep the exact enchanted Forest in either order (reversed=%s)',
  async (reverse) => {
    const h = encodedPromptHarness({ viewerSeatId: () => (reverse ? 2 : 1) })
    const { card } = createFixture()
    const blueForest = card('Forest', { id: 101, grpId: 201, type: 'Basic Land — Forest' })
    const redForest = card('Forest', { id: 102, grpId: 201, type: 'Basic Land — Forest' })
    const cards = [
      blueForest,
      redForest,
      ...(
        [
          ['Blue', blueForest],
          ['Red', redForest],
        ] as const
      ).map(([label, forest]) => ({
        ...card('Utopia Sprawl', { id: forest.instanceId + 20 }),
        attachedTo: { kind: 'permanent' as const, instanceId: forest.instanceId },
        chosenValues: [{ kind: 'color' as const, label }],
      })),
    ]
    h.tables.objects.set(102, { instanceId: 102, grpId: 201 })
    h.cardMeta.set(201, { grpId: 201, name: 'Forest' })
    const actions = (reverse ? [redForest, blueForest] : [blueForest, redForest]).map(
      ({ instanceId, grpId }) => ({
        actionType: ActionType.ActivateMana,
        instanceId,
        grpId,
        abilityGrpId: 7,
        manaPaymentOptions: [
          { mana: [{ manaId: instanceId + 200, color: ManaColor.Green, count: 1 }] },
        ],
      }),
    )
    const open = (msgId: number) =>
      h.owner.applyFamilyRequest({
        type: GREMessageType.PayCostsReq,
        msgId,
        gameStateId: msgId + 1,
        allowCancel: AllowCancel.Continue,
        payCostsReq: {
          manaCost: [{ objectId: 112, color: [ManaColor.Generic], count: 2 }],
          paymentActions: { actions },
        },
      })

    for (const [index, forest] of [blueForest, redForest].entries()) {
      const msgId = 40 + index
      open(msgId)
      const binding = bindingFor(h.owner, 'payCosts')
      const rendered = Amounts({ binding, cards, inspect: () => {} }) as ReactElement<{
        children: ReactNode
        actions: ReactNode
      }>
      const choices = buttons(rendered.props.children)
      expect(choices.map((row) => row.props['data-instance-id'])).toEqual(
        actions.map((a) => a.instanceId),
      )
      const row = choices.find((choice) => choice.props['data-instance-id'] === forest.instanceId)!
      expect(renderToStaticMarkup(row)).toContain(`Utopia Sprawl: ${index === 0 ? 'Blue' : 'Red'}`)
      expect(buttons(rendered.props.actions).map((button) => button.props['aria-label'])).toContain(
        'Pay {2}',
      )

      if (index > 0) {
        const stale = {
          ...binding.view.payCostCandidates![0]!,
          interactionKey: binding.view.interactionKey - 1,
        }
        expect(await binding.controls.pay(stale)).toBe(false)
        expect(h.sent).toHaveLength(index)
      }
      row.props.onClick()
      await Bun.sleep(0)
      expect(await decodeGre(h.sent.at(-1))).toMatchObject({
        respId: msgId,
        gameStateId: msgId + 1,
        performActionResp: {
          actions: [actions.find((action) => action.instanceId === forest.instanceId)!],
        },
      })
    }
  },
)
