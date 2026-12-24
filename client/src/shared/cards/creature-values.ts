import type { CardView } from '@engine/state/gre-view-types'

type Modified = CardView['modifiedStats']

export function modificationLabel(change: Modified) {
  if (change === 'both') {
    return 'Power and toughness modified'
  }
  if (change === 'power') {
    return 'Power modified'
  }
  if (change === 'toughness') {
    return 'Toughness modified'
  }
  return ''
}

/** Inspection shows current toughness. The battlefield counts down marked damage. */
export function creatureValues(pair: string, modified?: Modified, marked = 0) {
  const [power, toughness] = pair.split('/')
  if (!power || !toughness) {
    return
  }
  const hurt = marked > 0 && Number.isFinite(Number(toughness))
  return {
    power,
    toughness: hurt ? String(Number(toughness) - marked) : toughness,
    powerChanged: modified === 'power' || modified === 'both',
    toughnessChanged: modified === 'toughness' || modified === 'both',
    hurt,
    label: [pair, modificationLabel(modified), marked ? marked + ' damage marked' : '']
      .filter(Boolean)
      .join(', '),
  }
}
