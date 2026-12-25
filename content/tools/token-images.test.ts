import { expect, test } from 'bun:test'
import { tokenImages, tokenPrintings } from './token-images'

type Face = { colors?: string[]; power?: string; toughness?: string; oracle_text?: string }

const printing = (name: string, type: string, normal: string, face: Face = {}) =>
  tokenPrintings({
    id: normal,
    layout: 'token',
    released_at: '2026-01-01',
    name,
    type_line: `Token ${type}`,
    image_uris: { normal },
    ...face,
  })

const script = (name: string, types: string, rest = '') =>
  `Name:${name}\nManaCost:no cost\nTypes:${types}\n${rest}`

const choose = (source: string, printings: ReturnType<typeof printing>, card?: string) =>
  tokenImages(new Map([['script', source]]), printings, () => card ?? null).get('script')

test('tokens that share a name take the printing with their own colour, size and rules', () => {
  const zombie = 'Creature — Zombie'
  const zombies = [
    ...printing('Zombie', zombie, 'black', { colors: ['B'], power: '2', toughness: '2' }),
    ...printing('Zombie', zombie, 'decayed', {
      colors: ['B'],
      power: '2',
      toughness: '2',
      oracle_text: "Decayed (This creature can't block.)",
    }),
    ...printing('Zombie', zombie, 'blue', { colors: ['U'], power: '3', toughness: '3' }),
  ]
  const make = (rest: string) => script('Zombie Token', 'Creature Zombie', rest)
  expect(choose(make('Colors:black\nPT:2/2\nOracle:'), zombies)).toBe('black')
  expect(choose(make('Colors:black\nPT:2/2\nOracle:Decayed'), zombies)).toBe('decayed')
  expect(choose(make('Colors:blue\nPT:3/3\nOracle:'), zombies)).toBe('blue')
  // A size nobody printed still shows a Zombie of its colour.
  expect(choose(make('Colors:blue\nPT:9/9\nOracle:'), zombies)).toBe('blue')
})

test('a token takes its own printing before the card of that name, and the card before nothing', () => {
  const scrap = script('Scrap', 'Artifact', 'Oracle:')
  expect(choose(scrap, printing('Scrap', 'Artifact', 'token'), 'card')).toBe('token')
  expect(choose(scrap, [], 'card')).toBe('card')
  expect(choose(scrap, [])).toBeNull()
})

test('both faces of a two-token card are printings, and an ordinary card is none', () => {
  const faces = ['Clue', 'Food'].map((name) => ({
    name,
    type_line: `Token Artifact — ${name}`,
    image_uris: { normal: name },
  }))
  const both = tokenPrintings({ layout: 'double_faced_token', card_faces: faces })
  expect(choose(script('Food Token', 'Artifact Food'), both)).toBe('Food')
  expect(tokenPrintings({ layout: 'normal', name: 'Food', image_uris: { normal: 'x' } })).toEqual(
    [],
  )
})
