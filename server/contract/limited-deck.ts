export const LIMITED_MINIMUM = 40
export const BASIC_LANDS = ['Plains', 'Island', 'Swamp', 'Mountain', 'Forest'] as const

/** Only the canonical list emitted by the pod builder. Imported decks use the engine's parser. */
export function readPodDeck(list: string, pool: readonly string[]) {
  const left = new Map<string, number>()
  for (const name of pool) {
    left.set(name, (left.get(name) ?? 0) + 1)
  }
  for (const name of BASIC_LANDS) {
    left.set(name, Infinity)
  }
  const main = new Map<string, number>()
  const side = new Map<string, number>()
  let section = main
  let size = 0
  const lines = list.split('\n')
  if (lines.shift() !== '[Deck]') {
    return
  }
  for (const line of lines) {
    if (line === '[Sideboard]' && section === main) {
      section = side
      continue
    }
    const match = /^([1-9]\d*) (.+)$/.exec(line)
    if (!match) {
      return
    }
    const quantity = Number(match[1])
    const name = match[2]!
    const available = left.get(name) ?? 0
    if (!Number.isSafeInteger(quantity) || quantity > available || section.has(name)) {
      return
    }
    left.set(name, available - quantity)
    section.set(name, quantity)
    if (section === main) {
      size += quantity
    }
  }
  return size >= LIMITED_MINIMUM ? { main, side } : undefined
}
