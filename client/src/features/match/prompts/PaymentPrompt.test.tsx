import { createFixture } from '../catalogue/fixture-builder'
import { bindingFor, encodedPromptHarness } from '@engine/testing/prompt-test-harness'
import { ActionType, ManaColor } from '@engine/generated/gre'
import { buttons, describedMarkers } from './prompt-renderer-test-helpers'
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { PaymentPrompt } from './PaymentPrompt'

test('GatherCounters renders bounded per-source amount controls', () => {
  const html = renderToStaticMarkup(
    <PaymentPrompt
      view={{
        interactionKey: 15,
        kind: 'payCosts',
        message: 'Remove counters',
        amountToGather: 2,
        canSubmit: false,
        canCancel: true,
        gatherCounterCandidates: [
          {
            interactionKey: 15,
            instanceId: 101,
            grpId: 201,
            name: 'Hopeful Initiate',
            minAmount: 0,
            maxAmount: 1,
            amount: 1,
          },
          {
            interactionKey: 15,
            instanceId: 102,
            grpId: 202,
            name: 'Backup Agent',
            minAmount: 0,
            maxAmount: 2,
            amount: 0,
          },
        ],
      }}
      controls={null}
    />,
  )

  expect(html).toContain('Remove one counter from Backup Agent')
  expect(html).toContain('Remove one fewer counter from Hopeful Initiate')
  expect(html).toContain('>Cancel</button>')
  expect(html).not.toContain('Done paying')
})

test('payment renderer invokes bound offers and keeps waiting and read-only controls disabled', async () => {
  const h = encodedPromptHarness()
  h.owner.applyFamilyRequest({
    type: 36,
    msgId: 1,
    gameStateId: 4,
    payCostsReq: {
      manaCost: [{ color: [ManaColor.Generic], count: 2 }],
      paymentActions: {
        actions: [
          { actionType: ActionType.MakePayment, instanceId: 101, abilityGrpId: 201 },
          { actionType: ActionType.ActivateMana, instanceId: 101, abilityGrpId: 202 },
        ],
      },
    },
  })
  const bound = bindingFor(h.owner, 'payCosts')
  const active = buttons(PaymentPrompt({ view: bound.view, controls: bound.controls }))
  const offers = active.filter((button) => button.props['data-instance-id'] === 101)
  expect(offers).toHaveLength(2)
  offers[1]!.props.onClick()
  await Bun.sleep(0)
  expect(h.sent).toHaveLength(1)
  const waiting = bindingFor(h.owner, 'payCosts')
  expect(
    buttons(PaymentPrompt({ view: waiting.view, controls: waiting.controls })).every(
      (button) => button.props.disabled,
    ),
  ).toBe(true)
  expect(
    buttons(PaymentPrompt({ view: bound.view, controls: null })).every(
      (button) => button.props.disabled,
    ),
  ).toBe(true)
})

test('casting payments distinguish an enchanted mana source from its plain copy', () => {
  const { card } = createFixture()
  const first = card('Forest')
  const second = card('Forest')
  const sprawl = {
    ...card('Utopia Sprawl'),
    attachedTo: { kind: 'permanent' as const, instanceId: first.instanceId },
  }
  const html = renderToStaticMarkup(
    <PaymentPrompt
      cards={[first, second, sprawl]}
      controls={null}
      view={{
        interactionKey: 1,
        kind: 'payCosts',
        message: 'Pay costs',
        canSubmit: true,
        payCostCandidates: [first, second].map((source, actionIndex) => ({
          interactionKey: 1,
          actionIndex,
          actionType: ActionType.ActivateMana,
          instanceId: source.instanceId,
          grpId: source.grpId,
          abilityGrpId: 123,
          name: 'Tap Forest',
        })),
      }}
    />,
  )
  expect(html).toContain('Tap Forest (Utopia Sprawl)')
  expect(html).toContain('>Tap Forest<')
})

test('bound payment finish does not require a selection-ready flag', () => {
  const html = renderToStaticMarkup(
    <PaymentPrompt
      view={{ kind: 'payCosts', interactionKey: 1, message: '', canSubmit: false }}
      controls={{
        pay: async () => true,
        finish: async () => true,
        adjust: () => false,
        submit: async () => false,
        cancel: async () => false,
        decline: async () => false,
      }}
    />,
  )
  expect(html.match(/<button[^>]*>Done paying<\/button>/)?.[0]).not.toContain('disabled')
})

test('counter sources mark a token copy beside its same-named original', () => {
  const { card: makeCard } = createFixture()
  const original = makeCard('Hopeful Initiate')
  const copy = { ...makeCard('Hopeful Initiate'), objectType: 2, copy: true }
  const candidate = (id: number) => ({
    interactionKey: 16,
    instanceId: id,
    grpId: original.grpId,
    name: 'Hopeful Initiate',
    minAmount: 0,
    maxAmount: 1,
    amount: 0,
  })
  const html = renderToStaticMarkup(
    <PaymentPrompt
      view={{
        interactionKey: 16,
        kind: 'payCosts',
        message: 'Remove counters',
        amountToGather: 1,
        canSubmit: false,
        gatherCounterCandidates: [candidate(original.instanceId), candidate(copy.instanceId)],
      }}
      controls={null}
      cards={[original, copy]}
    />,
  )
  const [first, second] = html.split('data-instance-id=').slice(1)
  expect(first).not.toContain('Token copy')
  expect(second).toContain('>Token copy</small>')
  expect(describedMarkers(second!)).toEqual(['Token copy', 'Token copy'])
  expect(describedMarkers(first!)).toEqual([])
})

test('an optional payment offers to pay its cost or decline', () => {
  const calls: string[] = []
  const element = (
    <PaymentPrompt
      view={{
        interactionKey: 17,
        kind: 'payCosts',
        message: 'Pay {4} for Kappa Cannoneer?',
        canSubmit: true,
        payCostCandidates: [],
        optional: { cost: '{4}', declineLabel: 'Don’t pay' },
      }}
      controls={
        {
          finish: () => (calls.push('finish'), Promise.resolve(true)),
          decline: () => (calls.push('decline'), Promise.resolve(true)),
        } as never
      }
    />
  )
  const html = renderToStaticMarkup(element)
  expect(html).toContain('data-optional-response="yes"')
  expect(html).toContain('data-optional-response="no"')
  expect(html).not.toContain('Done paying')
  const rendered = buttons(PaymentPrompt(element.props))
  rendered.find((button) => button.props.children === 'Pay {4}')!.props.onClick()
  rendered.find((button) => button.props.children === 'Don’t pay')!.props.onClick()
  expect(calls).toEqual(['finish', 'decline'])
})
