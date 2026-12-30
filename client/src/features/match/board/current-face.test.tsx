import { PileView } from '../tabletop/zone-piles'
import { project } from '../tabletop/projection'
import { midgameBoard } from '../catalogue/fixtures'
import { currentFace, printedFace } from '@shared/cards/card-faces'
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { ComposedCardBodyModel } from '@shared/cards/ComposedCardBody'
import { CardPreviewFace, CardPreview } from './CardPreview'

const front = {
  grpId: 1,
  name: 'Traveler',
  manaCost: '{W}',
  typeLine: 'Creature',
  powerToughness: '1/1',
  rulesText: 'First strike',
  artwork: { imageUrl: 'https://cards.scryfall.io/normal/front/a/b/card.jpg' },
}
const other = {
  ...front,
  grpId: 2,
  name: 'Journey',
  typeLine: 'Instant',
  powerToughness: '',
  rulesText: 'Draw a card.',
}
const base = { ...front, frame: 'white', material: 'ordinary', stateLabels: [] } as const
const print = (body: ComposedCardBodyModel) => renderToStaticMarkup(<CardPreviewFace body={body} />)

test('Adventure shares art in hand and presents only the creature for a later cast', () => {
  const body: ComposedCardBodyModel = {
    ...base,
    stateLabels: [],
    layout: 'split',
    mode: 'Adventure',
    faces: [front, other],
  }
  const hand = print(body)
  expect(hand.match(/<img /g)).toHaveLength(1)
  expect(hand).toContain('Draw a card.')
  expect(hand).toContain('First strike')
  const exile = print(currentFace(body))
  expect(exile).toContain('First strike')
  expect(exile).not.toContain('Draw a card.')
})

test('either face can be current without printing the linked rules or replacing the offered price', () => {
  for (const [active, linked] of [
    [front, other],
    [other, front],
  ]) {
    const body: ComposedCardBodyModel = {
      ...base,
      ...active,
      stateLabels: [],
      layout: 'two-faced',
      manaCost: '{1}{W}',
      reverseFace: linked,
      reverseFaceRules: linked.rulesText,
    }
    const shown = currentFace(body)
    expect(shown.manaCost).toBe('{1}{W}')
    expect(print(shown)).toContain(active.rulesText)
    expect(print(shown)).not.toContain(linked.rulesText)
  }
})

test('inline inspection keeps linked rules and the full reader only expands a unique reverse', () => {
  const card = {
    ...midgameBoard().battlefield[0]!,
    ...front,
    faceLayout: 'Transform',
    linkedFaces: [other],
  }
  expect(renderToStaticMarkup(<CardPreview card={card} inline replay />)).toContain(other.rulesText)
  expect(renderToStaticMarkup(<CardPreview card={card} />)).toContain('<summary>Journey</summary>')
  const known = { ...card, faceDown: true, hiddenFace: { ...card, faceLayout: 'Adventure' } }
  expect(renderToStaticMarkup(<CardPreview card={known} />)).toContain(other.rulesText)
  const many = {
    ...card,
    faceLayout: 'Specialize',
    linkedFaces: [other, { ...other, grpId: 3, name: 'Return' }],
  }
  expect(renderToStaticMarkup(<CardPreview card={many} />)).not.toContain(other.rulesText)
})

test('a linked planeswalker keeps its starting loyalty', () => {
  const walker = {
    ...other,
    typeLine: 'Legendary Planeswalker',
    loyalty: '4',
    rulesText: '+1: Draw a card.',
  }
  const face = printedFace({ ...base, stateLabels: [], layout: 'ordinary' }, walker)
  expect(print(face)).toContain('Loyalty')
  expect(face).toMatchObject({ layout: 'planeswalker', loyalty: '4' })
})

test('the graveyard drawer prints only the current face', () => {
  const board = midgameBoard()
  const card = { ...board.battlefield[0]!, ...front, faceLayout: 'Transform', linkedFaces: [other] }
  const { piles } = project({ ...board, graveyard: [card] }, 'priority', '')
  const pile = piles.find((p) => p.own && p.name === 'Graveyard')!
  const html = renderToStaticMarkup(
    <PileView pile={pile} piles={piles} inspect={() => {}} open={() => {}} hideArt />,
  )
  expect(html).toContain(front.rulesText)
  expect(html).not.toContain(other.rulesText)
})
