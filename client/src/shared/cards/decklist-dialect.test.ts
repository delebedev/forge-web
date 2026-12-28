import { describe, expect, it } from 'bun:test'
import { decklistDialect, pastedDeckLink } from './decklist-dialect'

describe('decklist dialect', () => {
  it.each([
    ['forge .dck', '[metadata]\nName=Burn\n[Main]\n4 Lightning Bolt|M10\n20 Mountain', 'forge'],
    ['forge sections', '[Commander]\n1 Krenko, Mob Boss\n[Deck]\n99 Mountain', 'forge'],
    [
      'tagged category',
      '1x Sol Ring (cmr) 472 [Ramp]\n1x Command Tower (cmr) 350 [Land]',
      'tagged',
    ],
    ['tagged caret', '1 Sol Ring ^Have,#37d67a^\n1 Arcane Signet', 'tagged'],
    ['tagged commander marker', '1x Krenko, Mob Boss *CMDR*\n99x Mountain', 'tagged'],
    ['arena headers', 'Deck\n4 Lightning Bolt\n20 Mountain\n\nSideboard\n2 Negate', 'arena'],
    ['arena commander', 'Commander\n1 Krenko, Mob Boss\n\nDeck\n99 Mountain', 'arena'],
    ['arena printings', '4 Lightning Bolt (M10) 146\n20 Mountain (ANA) 3', 'arena'],
    ['moxfield foil', '1 Sol Ring (CMR) 472 *F*\n1 Arcane Signet (CMR) 297', 'arena'],
    ['x-count', '4x Lightning Bolt\n20x Mountain', 'x-count'],
    ['mtgo', '4 Lightning Bolt\n20 Mountain\n\n2 Negate', 'mtgo'],
    ['mtgo sideboard', '4 Lightning Bolt\nSIDEBOARD:\n2 Negate', 'mtgo'],
    ['names only', 'Lightning Bolt\nMountain', 'other'],
  ] as const)('%s is %s', (_, text, dialect) => {
    expect(decklistDialect(text)).toBe(dialect)
  })
})

describe('pasted link host', () => {
  it.each([
    ['https://www.moxfield.com/decks/abc123', 'moxfield'],
    ['  https://archidekt.com/decks/123/burn  \n', 'archidekt'],
    ['http://www.mtggoldfish.com/deck/123', 'mtggoldfish'],
    ['https://tappedout.net/mtg-decks/burn/', 'tappedout'],
    ['https://scryfall.com/@someone/decks/abc', 'scryfall'],
    ['https://deckstats.net/decks/1/2-burn/en', 'deckstats'],
    ['https://aetherhub.com/Deck/Public/1', 'aetherhub'],
    ['https://www.mtgtop8.com/event?e=1&d=2', 'mtgtop8'],
    ['https://manabox.app/decks/abc', 'manabox'],
    ['moxfield.com/decks/abc123', 'moxfield'],
    ['https://example.com/my-deck', 'other'],
    ['https://moxfield.com/decks/a\nhttps://archidekt.com/decks/1', 'moxfield'],
  ] as const)('%s is %s', (text, host) => {
    expect(pastedDeckLink(text)?.host).toBe(host)
  })

  it.each([
    ['https://demo:code@www.list.example:8443/private?secret=no#hidden', 'other', 'list.example'],
    ['lists.example/deck', 'other', 'lists.example'],
    ['https://moxfield.com.fake.example/a', 'other', 'moxfield.com.fake.example'],
    ['https://moxfield.com@fake.example/a', 'other', 'fake.example'],
    ['https://WWW.ARCHIDEKT.COM.:443/decks/a', 'archidekt', 'archidekt.com'],
    ['http://127.0.0.1:4100/private', 'other', null],
  ] as const)('keeps only a display hostname for %s', (text, host, hostname) => {
    expect(pastedDeckLink(text)).toEqual({ host, hostname })
  })

  it('is null for a deck list, even one that mentions a link', () => {
    expect(pastedDeckLink('4 Lightning Bolt\n20 Mountain')).toBeNull()
    expect(pastedDeckLink('https://moxfield.com/decks/abc\n4 Lightning Bolt')).toBeNull()
    expect(pastedDeckLink('https://moxfield.com/decks/abc\nSol Ring\nArcane Signet')).toBeNull()
    expect(pastedDeckLink('https://moxfield.com/decks/abc\n1,Sol Ring')).toBeNull()
    expect(pastedDeckLink('example.com')).toBeNull()
    expect(pastedDeckLink('')).toBeNull()
  })
})
