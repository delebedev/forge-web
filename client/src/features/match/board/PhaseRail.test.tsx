import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { PhaseRail, PHASES } from './PhaseRail'

test('the phase bar reports progress and leaves the eleven timing choices to the menu', () => {
  const html = renderToStaticMarkup(
    <PhaseRail seat="self" taking phaseName="Beginning" stepName="Upkeep" />,
  )
  expect(html).not.toContain('<button')
  expect(html.match(/<span /g)).toHaveLength(5)
  expect(html).toContain('aria-current="step"')
  const steps = PHASES.flatMap((p) => p.steps.map(([k]) => k))
  expect(steps).toEqual([
    'upkeep',
    'draw',
    'main1',
    'begincombat',
    'declareattack',
    'declareblock',
    'firststrike',
    'combatdamage',
    'endcombat',
    'main2',
    'end',
  ])
})
