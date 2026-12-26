import { createFixture } from '../catalogue/fixture-builder'
import { expect, mock, test } from 'bun:test'
import { bindingFor, promptHarness, viewFor } from '@engine/testing/prompt-test-harness'
import { DamagePrompt } from './DamagePrompt'
import { buttons, describedMarkers } from './prompt-renderer-test-helpers'
import { renderToStaticMarkup } from 'react-dom/server'

test('damage buttons stop at the available total and lock during submission or read-only play', async () => {
  const h = promptHarness()
  h.owner.applyFamilyRequest({
    type: 30,
    msgId: 7,
    gameStateId: 8,
    assignDamageReq: {
      damageAssigners: [
        {
          instanceId: 101,
          totalDamage: 3,
          assignments: [{ instanceId: 102, minDamage: 0, assignedDamage: 0 }],
        },
      ],
    },
  })
  const b = bindingFor(h.owner, 'assignDamage')
  const choices = buttons(DamagePrompt({ view: b.view, controls: b.controls }))
  expect(choices).toHaveLength(3)
  expect(choices[0]!.props.disabled).toBe(true)
  expect(choices[2]!.props.disabled).toBe(true)
  choices[1]!.props.onClick()
  choices[1]!.props.onClick()
  choices[1]!.props.onClick()
  expect(viewFor(h.owner, 'assignDamage').damageAssigners?.[0]?.assignedTotal).toBe(3)
  const ready = bindingFor(h.owner, 'assignDamage')
  const current = buttons(DamagePrompt({ view: ready.view, controls: ready.controls }))
  expect(current[1]!.props.disabled).toBe(true)
  expect(current[2]!.props.disabled).toBe(false)
  current[2]!.props.onClick()
  await Bun.sleep(0)
  expect(h.sent[0]).toMatchObject({
    type: 'AssignDamageResp_097b',
    payload: {
      assignDamageResp: {
        assigners: [{ instanceId: 101, assignments: [{ instanceId: 102, assignedDamage: 3 }] }],
      },
    },
  })
  expect(
    buttons(
      DamagePrompt({ view: { ...ready.view, waiting: true }, controls: ready.controls }),
    ).every((button) => button.props.disabled),
  ).toBe(true)
  expect(
    buttons(DamagePrompt({ view: ready.view, controls: null })).every(
      (button) => button.props.disabled,
    ),
  ).toBe(true)
})

test('damage rows label lethal thresholds without claiming an unconditional minimum', () => {
  const h = promptHarness()
  h.tables.objects.set(103, { instanceId: 103, grpId: 203 })
  h.owner.applyFamilyRequest({
    type: 30,
    msgId: 7,
    gameStateId: 8,
    assignDamageReq: {
      damageAssigners: [
        {
          instanceId: 101,
          totalDamage: 2,
          assignments: [
            { instanceId: 102, minDamage: 2, assignedDamage: 1 },
            { instanceId: 103, minDamage: 2, assignedDamage: 1 },
          ],
        },
      ],
    },
  })
  const b = bindingFor(h.owner, 'assignDamage')
  const html = renderToStaticMarkup(<DamagePrompt view={b.view} controls={b.controls} />)
  expect(html.match(/lethal 2/g)).toHaveLength(2)
  expect(html).not.toContain('min 2')
  expect(buttons(DamagePrompt({ view: b.view, controls: b.controls })).at(-1)!.props.disabled).toBe(
    false,
  )
})

test('damage rows mark a token copy blocker beside its same-named original', () => {
  const { card: makeCard } = createFixture()
  const attacker = makeCard('Grizzly Bears')
  const original = makeCard('Isamaru, Hound of Konda')
  const copy = { ...makeCard('Isamaru, Hound of Konda'), objectType: 2, copy: true }
  const h = promptHarness()
  h.owner.applyFamilyRequest({
    type: 30,
    assignDamageReq: {
      damageAssigners: [
        {
          instanceId: attacker.instanceId,
          totalDamage: 2,
          assignments: [
            { instanceId: original.instanceId, minDamage: 2, assignedDamage: 0 },
            { instanceId: copy.instanceId, minDamage: 2, assignedDamage: 0 },
          ],
        },
      ],
    },
  })
  const b = bindingFor(h.owner, 'assignDamage')
  // The harness has no battlefield objects, so mark both recipients as creatures.
  const view = {
    ...b.view,
    damageAssigners: b.view.damageAssigners.map((assigner) => ({
      ...assigner,
      assignments: assigner.assignments.map((row) => ({ ...row, isDefender: false })),
    })),
  }
  const html = renderToStaticMarkup(
    <DamagePrompt view={view} controls={b.controls} cards={[attacker, original, copy]} />,
  )
  // Each row runs from its recipient id to the next one.
  const rows = html.split('data-damage-recipient-id=').slice(1)
  const row = (id: number) => rows.find((part) => part.startsWith(`"${id}"`))!
  expect(row(original.instanceId)).not.toContain('Token copy')
  expect(row(copy.instanceId)).toContain('>Token copy</small>')
  expect(describedMarkers(row(copy.instanceId))).toEqual(['Token copy', 'Token copy'])
  expect(describedMarkers(row(original.instanceId))).toEqual([])
})

function blockerQuestion() {
  const h = promptHarness()
  h.owner.applyFamilyRequest({
    type: 30,
    assignDamageReq: {
      damageAssigners: [
        {
          instanceId: 101,
          totalDamage: 7,
          canIgnoreBlockers: true,
          assignments: [
            { instanceId: 102, assignedDamage: 4 },
            { instanceId: 103, assignedDamage: 3 },
            { instanceId: 2, assignedDamage: 0 },
          ],
        },
      ],
    },
  })
  return h
}

test('the blocker question replaces the damage editor and Yes chooses to ignore blockers', () => {
  const h = blockerQuestion()
  const binding = bindingFor(h.owner, 'assignDamage')
  const ignoreBlockers = mock(async () => true)
  const b = { view: binding.view, controls: { ...binding.controls, ignoreBlockers } }
  const html = renderToStaticMarkup(<DamagePrompt view={b.view} controls={b.controls} />)
  expect(html).toContain('Assign damage as though')
  expect(html).toContain('data-instance-id="101"')
  expect(html).toContain('weren’t blocked?')
  expect(html).not.toContain('<img')
  expect(html).not.toContain('Assign damage</button>')
  const [yes, no] = buttons(DamagePrompt({ view: b.view, controls: b.controls }))
  expect([yes!.props.children, no!.props.children]).toEqual(['Yes', 'No'])
  yes!.props.onClick()
  expect(ignoreBlockers).toHaveBeenCalledTimes(1)
})

test('No opens the damage editor and focuses its first enabled control', () => {
  const h = blockerQuestion()
  const [, no] = buttons(DamagePrompt(bindingFor(h.owner, 'assignDamage')))
  no!.props.onClick()
  expect(h.sent).toHaveLength(0)
  const divided = bindingFor(h.owner, 'assignDamage')
  expect(divided.view.asksIgnoreBlockers).toBe(false)
  // No's button is gone; the division's first enabled control takes the focus.
  const focused: string[] = []
  const focusRef = findRef(DamagePrompt(divided))
  focusRef!({
    querySelector: (selector: string) => ({ focus: () => focused.push(selector) }),
  })
  expect(focused).toEqual(['button:not(:disabled)'])
  const submit = buttons(DamagePrompt(divided)).at(-1)!
  expect(submit.props.children).toBe('Assign damage')
  expect(submit.props.disabled).toBe(false)
})

test('an ordinary damage request does not ask', () => {
  const h = promptHarness()
  h.owner.applyFamilyRequest({
    type: 30,
    assignDamageReq: {
      damageAssigners: [
        { instanceId: 101, totalDamage: 2, assignments: [{ instanceId: 102, assignedDamage: 2 }] },
      ],
    },
  })
  const b = bindingFor(h.owner, 'assignDamage')
  expect(b.view.asksIgnoreBlockers).toBe(false)
  expect(renderToStaticMarkup(<DamagePrompt view={b.view} controls={b.controls} />)).not.toContain(
    'weren’t blocked',
  )
})

/** The first callback ref in a rendered tree. */
function findRef(node: unknown): ((element: unknown) => void) | null {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findRef(child)
      if (found) {
        return found
      }
    }
    return null
  }
  if (!node || typeof node !== 'object' || !('props' in node)) {
    return null
  }
  const props = (node as { props: { ref?: unknown; children?: unknown } }).props
  return typeof props.ref === 'function'
    ? (props.ref as (element: unknown) => void)
    : findRef(props.children)
}
