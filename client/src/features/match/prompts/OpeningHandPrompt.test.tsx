import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { OpeningHandPromptView } from '@engine/state/gre-prompt-types'
import { OpeningHandPrompt } from './OpeningHandPrompt'
import { buttons } from './prompt-renderer-test-helpers'

const view: OpeningHandPromptView = {
  interactionKey: 12,
  kind: 'openingHand',
  message: 'Opening hand actions',
  canSubmit: true,
  openingHandActions: [
    {
      index: 0,
      instanceId: 101,
      grpId: 201,
      abilityGrpId: 901,
      name: 'Leyline Axe',
      abilityText: 'Begin the game with it on the battlefield.',
      selected: true,
    },
    {
      index: 1,
      instanceId: 102,
      grpId: 202,
      abilityGrpId: 902,
      name: 'Sphinx of Foresight',
      abilityText: 'Reveal this card from your opening hand.',
      selected: false,
    },
  ],
}

test('each action is a toggle showing its selection, and Done submits', () => {
  const calls: unknown[] = []
  const controls = {
    toggle: (index: number) => {
      calls.push(index)
      return true
    },
    submit: async () => {
      calls.push('done')
      return true
    },
  }
  const [axe, sphinx, done] = buttons(OpeningHandPrompt({ view, controls }))
  const pressed = (button: typeof axe) =>
    (button!.props as { 'aria-pressed'?: boolean })['aria-pressed']
  expect([pressed(axe), pressed(sphinx)]).toEqual([true, false])
  axe!.props.onClick()
  sphinx!.props.onClick()
  done!.props.onClick()
  expect(calls).toEqual([0, 1, 'done'])
  for (const state of ['read-only', 'waiting'] as const) {
    const inert = buttons(
      OpeningHandPrompt({
        view: { ...view, waiting: state === 'waiting' },
        controls: state === 'read-only' ? null : controls,
      }),
    )
    expect(inert.every((button) => button.props.disabled)).toBe(true)
  }
})

test('each row carries its card for the hover and focus preview, beside the ability text; no card art', () => {
  const [axe, sphinx] = buttons(OpeningHandPrompt({ view, controls: null }))
  expect([axe!.props['data-instance-id'], sphinx!.props['data-instance-id']]).toEqual([101, 102])
  const html = renderToStaticMarkup(<OpeningHandPrompt view={view} controls={null} />)
  expect(html).toContain('<strong>Leyline Axe</strong>')
  expect(html).toContain('Reveal this card from your opening hand.')
  expect(html).not.toContain('<img')
})
