import { expect, test } from 'bun:test'
import type { DeckDetail } from '@shared/api/contracts'
import { starterDecks } from '../../../../content/decks/bun-starter-decks'
import { playablePicks, podLineup, replacePick } from './pod-lineup'

const KRENKO = 'Krenko, Mob Boss'
const decks = starterDecks
  .filter(({ request }) => request.format === 'Commander')
  .map(({ request }) => {
    const name = request.commandZone[0]!.cardName
    return { id: name, commandZone: [{ name, quantity: 1, colors: [], cmc: 0 }] }
  })
const commanders = decks.map(({ id }) => id)
const seated = (player: string | undefined, picks: Record<number, string> = {}) =>
  podLineup(
    decks,
    player,
    Object.fromEntries(
      Object.entries(picks).map(([seat, id]) => [seat, decks.find((deck) => deck.id === id)!]),
    ),
  ).map(({ id }) => id)

test('no four-player game seats Krenko unless the player picks it', () => {
  expect(seated('A commander of their own')).toEqual([
    "Atraxa, Praetors' Voice",
    'Giada, Font of Hope',
    'Teval, the Balanced Scale',
  ])
  for (const player of [...commanders, undefined]) {
    // Changing one opponent can move another ready-made deck into a seat left alone.
    const others = commanders.filter((name) => name !== KRENKO)
    const changes = others.flatMap((pick) => [0, 1, 2].map((seat) => ({ [seat]: pick })))
    for (const picks of [{}, ...changes]) {
      const lineup = seated(player, picks)
      expect(new Set(lineup).size).toBe(3)
      expect(lineup).not.toContain(KRENKO)
    }
  }
})

test('Krenko takes the seat the player picks it for', () => {
  for (const seat of [0, 1, 2]) {
    const lineup = seated("Atraxa, Praetors' Voice", { [seat]: KRENKO })
    expect(lineup[seat]).toBe(KRENKO)
    expect(lineup.filter((name) => name === KRENKO)).toHaveLength(1)
  }
})

test('a saved list takes its chosen seat and displaces a matching default commander', () => {
  const saved = { ...decks[0]!, id: 'saved' }
  for (const seat of [0, 1, 2]) {
    const pod = podLineup(decks, undefined, { [seat]: saved })
    expect(pod[seat]).toBe(saved)
    expect(pod).not.toContain(decks[0]!)
    expect(pod).toHaveLength(3)
  }
})

test('an edited deck changes on every seat that holds it, and waits while it does not fit', () => {
  const commanderDeck = (id: string) =>
    ({ id, hasCommander: true, stats: { totalCards: 100 } }) as Partial<DeckDetail> as DeckDetail
  const [saved, other] = [commanderDeck('saved'), commanderDeck('other')]
  const picks = { 0: saved, 1: other, 2: saved }
  const short = { ...saved, stats: { ...saved.stats, totalCards: 99 } }
  const edited = replacePick(picks, short)
  expect(edited).toEqual({ 0: short, 1: other, 2: short })
  expect(playablePicks(edited, [])).toEqual({ 1: other })
  expect(playablePicks(picks, [{ id: 'saved', cardCount: 99, hasCommander: true }])).toEqual({
    1: other,
  })
  expect(playablePicks(replacePick(edited, saved), [])).toEqual(picks)
})
