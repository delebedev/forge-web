import { expect, test } from 'bun:test'
import { pastedDeckId, withoutPastedName } from './pasted-deck-id'

const LIST = '[Commander]\n1 Krenko, Mob Boss\n[Deck]\n98 Mountain\n1 Shock'

test('the same list has the same id in any order, and another list has another', () => {
  expect(pastedDeckId(LIST)).toMatch(/^pasted:[0-9a-f]{16}$/)
  expect(
    pastedDeckId('[Commander]\r\n1 Krenko, Mob Boss\r\n[Deck]\r\n1 Shock\r\n98 Mountain\r\n'),
  ).toBe(pastedDeckId(LIST))
  expect(pastedDeckId(LIST.replace('98', '97'))).not.toBe(pastedDeckId(LIST))
  expect(pastedDeckId('[Deck]\n1 Krenko, Mob Boss\n98 Mountain\n1 Shock')).not.toBe(
    pastedDeckId(LIST),
  )
})

test('an id stored with a deck name becomes the id of its list; other ids stay', () => {
  expect(withoutPastedName('pasted:My secret brew', LIST)).toBe(pastedDeckId(LIST))
  expect(withoutPastedName('pasted:', LIST)).toBe(pastedDeckId(LIST))
  expect(withoutPastedName(pastedDeckId(LIST), LIST)).toBe(pastedDeckId(LIST))
  expect(withoutPastedName('precon:Krenko', LIST)).toBe('precon:Krenko')
})
