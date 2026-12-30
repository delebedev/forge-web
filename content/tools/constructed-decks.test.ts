import { expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { deckSections } from '../decks/starter-decks'
import { constructedDeckInfo } from '../decks/constructed/inventory'
import sources from '../decks/constructed/sources.json'

const directory = new URL('../decks/constructed/', import.meta.url)

test('every ready-made Constructed deck has a list, source fingerprint, and cover from the list', () => {
  expect(constructedDeckInfo[0]?.name).toBe('Elven Rally')
  const names = constructedDeckInfo.map(({ name }) => name).sort()
  expect(new Set(names).size).toBe(names.length)
  expect(sources.map(({ name }) => name).sort()).toEqual(names)
  expect(
    readdirSync(directory)
      .filter((file) => file.endsWith('.txt'))
      .sort(),
  ).toEqual(names.map((name) => `${name}.txt`).sort())
  for (const { name, cover } of constructedDeckInfo) {
    const text = readFileSync(new URL(`${name}.txt`, directory), 'utf8')
    const { mainDeck } = deckSections(text)
    expect(mainDeck.find(({ cardName }) => cardName === cover)?.quantity, name).toBeGreaterThan(0)
    expect(createHash('sha256').update(text).digest('hex'), name).toBe(
      sources.find((source) => source.name === name)?.sha256,
    )
  }
})
