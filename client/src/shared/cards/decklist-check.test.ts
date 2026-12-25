import { afterEach, describe, expect, it } from 'bun:test'
import { installCardIndexForTest } from './card-index'
import { testCardIndex } from './card-index-test-fixtures'
import { cardSearchKey } from './card-search'
import { listedName } from './unresolved-card-names'
import { DecklistCheck, PASTED_LINK_MESSAGE } from './decklist-check'
import type { DecklistChecker } from './parse-decklist'

type Event = { name: string; data?: Record<string, string | number | boolean> }

let restoreWindow: (() => void) | null = null

afterEach(() => {
  installCardIndexForTest(null)
  restoreWindow?.()
  restoreWindow = null
})

/** Records tracker calls; restores the previous `window` after the test. */
function captureEvents(): Event[] {
  const events: Event[] = []
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { href: 'https://forgeweb.app/' },
      sessionStorage: { getItem: () => null },
      umami: {
        track: (name: string, data?: Event['data']) => events.push({ name, data }),
        identify: () => undefined,
      },
    },
  })
  restoreWindow = () => {
    if (previous) {
      Object.defineProperty(globalThis, 'window', previous)
    } else {
      Reflect.deleteProperty(globalThis, 'window')
    }
  }
  return events
}

/** An engine stand-in that knows only the indexed cards and counts its calls. */
function engine(): DecklistChecker & { calls: number } {
  const known = new Set(['Lightning Bolt', 'Mountain'])
  const checker = async (text: string) => {
    checker.calls += 1
    const rows = text.split('\n').flatMap((line) => {
      const [, quantity, name] = /^(\d+) (.+?)(?: \(|$)/.exec(line.trim()) ?? []
      return name ? [{ name, quantity: Number(quantity) }] : []
    })
    return {
      mainboard: rows.filter(({ name }) => known.has(name)),
      sideboard: [],
      commandZone: [],
      errors: rows
        .filter(({ name }) => !known.has(name))
        .map(({ name }) => `Card not found: ${name}`),
    }
  }
  checker.calls = 0
  return checker
}

function indexCards(): void {
  installCardIndexForTest(
    testCardIndex([
      { grpId: 1, name: 'Lightning Bolt' },
      { grpId: 2, name: 'Mountain', types: 'Basic Land' },
    ]),
  )
}

const deckNames = (events: Event[]) => events.map(({ name }) => name)

describe('decklist check', () => {
  it('fixes a misspelled name in place and reports the paste once, with its source and dialect', async () => {
    indexCards()
    const events = captureEvents()
    const check = new DecklistCheck('setup', engine())
    check.setText('4 Lightnig Bolt (M10) 146\n56 Mountain')

    expect(await check.check()).toBeNull()
    const { unresolved } = check.getState()
    expect(unresolved).toEqual([
      { name: 'Lightnig Bolt', suggestion: 'Lightning Bolt', kind: 'close_match' },
    ])
    expect(check.getState().errors).toEqual([])

    const deck = await check.acceptSuggestions(unresolved)
    expect(deck?.mainboard.map(({ card, quantity }) => [card.name, quantity])).toEqual([
      ['Lightning Bolt', 4],
      ['Mountain', 56],
    ])
    expect(check.getState().text).toBe('4 Lightning Bolt (M10) 146\n56 Mountain')

    let committed = 0
    await check.submit('Timeless', () => {
      committed += 1
    })
    expect(committed).toBe(1)
    expect(deckNames(events)).toEqual([
      'deck-import-rejected',
      'deck-import-unresolved',
      'deck-paste',
    ])
    expect(events[0]?.data).toMatchObject({
      source: 'setup',
      stage: 'parse',
      cause: 'card_not_found',
      unresolved_close_match: 1,
    })
    expect(events[1]?.data).toMatchObject({ source: 'setup', action: 'suggestion', count: 1 })
    expect(events[2]?.data).toMatchObject({
      source: 'setup',
      format: 'arena',
      cardCount: 60,
      suggestionsAccepted: 1,
    })
    expect(JSON.stringify(events)).not.toMatch(/Lightn|Mountain/)
  })

  it('shows a recheck refusal without reporting it again, then leaves the name out', async () => {
    indexCards()
    const events = captureEvents()
    const check = new DecklistCheck('setup', engine())
    check.setText('4 Lightnig Bolt\n2 Not A Card\n56 Mountain')
    await check.check()
    const [misspelled] = check.getState().unresolved

    expect(await check.acceptSuggestions([misspelled!])).toBeNull()
    expect(check.getState().unresolved.map(({ name }) => name)).toEqual(['Not A Card'])
    const deck = await check.continueWithout()

    expect(deck?.mainboard.map(({ quantity }) => quantity)).toEqual([4, 56])
    expect(check.getState()).toMatchObject({ leftOut: ['Not A Card'], suggestionsAccepted: 1 })
    expect(check.getState().text).toBe('4 Lightning Bolt\n56 Mountain')
    expect(deckNames(events)).toEqual([
      'deck-import-rejected',
      'deck-import-unresolved',
      'deck-import-unresolved',
    ])
    expect(events[2]?.data).toMatchObject({ source: 'setup', action: 'without', kind_other: 1 })
  })

  it('refuses a pasted link without asking the engine and reports only its site', async () => {
    const events = captureEvents()
    const checker = engine()
    const check = new DecklistCheck('decks', checker)
    check.setText('https://www.moxfield.com/decks/secret-deck-id')

    expect(await check.check()).toBeNull()
    expect(checker.calls).toBe(0)
    expect(check.getState()).toMatchObject({ errors: [PASTED_LINK_MESSAGE], checking: false })
    expect(events).toEqual([
      {
        name: 'deck-import-rejected',
        data: expect.objectContaining({
          source: 'decks',
          stage: 'parse',
          cause: 'link',
          cause_link: 1,
          link_host: 'moxfield',
          errorCount: 1,
        }),
      },
    ])
    expect(JSON.stringify(events)).not.toContain('secret')
  })

  it('refuses a deck that breaks the format before validating it', async () => {
    indexCards()
    const events = captureEvents()
    const checker = engine()
    const check = new DecklistCheck('setup', checker)
    check.setText('20 Mountain')
    await check.check()
    const calls = checker.calls

    await check.submit('Timeless', () => {
      throw new Error('not committed')
    })
    expect(checker.calls).toBe(calls)
    expect(check.getState().errors).toEqual([
      'Constructed decks need at least 60 main-deck cards. Sideboard cards do not count.',
    ])
    expect(events.at(-1)?.data).toMatchObject({
      source: 'setup',
      stage: 'prepare',
      cause: 'deck_size',
    })
  })

  it('shows a failed commit in place and reports it by size alone', async () => {
    indexCards()
    const events = captureEvents()
    const check = new DecklistCheck('decks', engine())
    check.setText('60 Mountain')
    await check.check()

    await check.submit(undefined, () => {
      throw new Error('Could not save your deck.')
    })
    expect(check.getState()).toMatchObject({
      errors: ['Could not save your deck.'],
      saving: false,
      checking: false,
    })
    expect(deckNames(events)).toEqual(['deck-paste', 'deck-import-rejected'])
    expect(events[0]?.data).toMatchObject({ source: 'decks', format: 'mtgo', cardCount: 60 })
    expect(events[1]?.data).toMatchObject({ source: 'decks', stage: 'exception' })
  })

  it('drops a check the player edited past', async () => {
    indexCards()
    const check = new DecklistCheck('setup', engine())
    check.setText('60 Mountain')
    const pending = check.check()
    check.setText('59 Mountain')

    expect(await pending).toBeNull()
    expect(check.getState()).toMatchObject({ deck: null, checking: false, text: '59 Mountain' })
  })

  it('drops the checked deck when the text changes', async () => {
    indexCards()
    const check = new DecklistCheck('setup', engine())
    check.setText('20 Mountain')
    expect(await check.check()).not.toBeNull()
    expect(check.getState().deck).not.toBeNull()

    check.setText('60 Mountain')
    expect(check.getState().deck).toBeNull()
  })
})

// The commander first and the rest alphabetical, with no heading.
const HEADINGLESS = '1 Zurgo Helmsmasher\n1 Akroma, Angel of Fury\n98 Mountain'

describe('commander preselection', () => {
  const legends = ['Akroma, Angel of Fury', 'Zurgo Helmsmasher']

  function indexLegends(): void {
    installCardIndexForTest(
      testCardIndex([
        ...legends.map((name, i) => ({ grpId: i + 1, name, canBeCommander: true })),
        { grpId: 8, name: 'Lightning Bolt' },
        { grpId: 9, name: 'Mountain', types: 'Basic Land' },
      ]),
    )
  }

  /** Reads `N Name` lines, and `SB:` or `CMDR:` ones into their sections. */
  const reader: DecklistChecker = async (text) => {
    const known = [...legends, 'Lightning Bolt', 'Mountain']
    const rows = text.split('\n').flatMap((line) => {
      const [, section, quantity, written] = /^(SB: |CMDR: )?(\d+)x? ([^(]+)/.exec(line) ?? []
      if (!written) {
        return []
      }
      const name = known.find((card) => cardSearchKey(card) === cardSearchKey(written)) ?? written
      return [{ section, name, quantity: Number(quantity) }]
    })
    const of = (wanted?: string) =>
      rows
        .filter(({ section, name }) => section === wanted && known.includes(name))
        .map(({ name, quantity }) => ({ name, quantity }))
    return {
      mainboard: of(),
      sideboard: of('SB: '),
      commandZone: of('CMDR: '),
      errors: rows
        .filter(({ name }) => !known.includes(name))
        .map(({ name }) => `Card not found: ${name}`),
    }
  }

  async function chosen(text: string, format?: 'Commander' | 'Timeless'): Promise<string> {
    indexLegends()
    const check = new DecklistCheck('decks', reader, format)
    check.setText(text)
    await check.check()
    return check.getState().commanderIndex
  }

  it('offers the first line of a Commander list and imports it as the commander', async () => {
    indexLegends()
    const check = new DecklistCheck('setup', reader, 'Commander')
    check.setText(`\n${HEADINGLESS}`)
    await check.check()
    expect(check.getState()).toMatchObject({ commanderIndex: '0', partnerIndex: '' })

    let zone: string[] = []
    await check.submit('Commander', (deck) => {
      zone = deck.commandZone.map((row) => row.card.name)
    })
    expect(zone).toEqual(['Zurgo Helmsmasher'])
  })

  it('offers it for an open format only when the list has 100 cards', async () => {
    expect(await chosen(HEADINGLESS)).toBe('0')
    expect(await chosen('1 Zurgo Helmsmasher\n59 Mountain')).toBe('')
    expect(await chosen(HEADINGLESS, 'Timeless')).toBe('')
  })

  it('leaves the choice empty when the first line cannot lead the deck', async () => {
    for (const text of [
      '1 Lightning Bolt\n1 Zurgo Helmsmasher\n98 Mountain',
      '2 Zurgo Helmsmasher\n98 Mountain',
      'SB: 1 Zurgo Helmsmasher\n1 Akroma, Angel of Fury\n99 Mountain',
      'CMDR: 1 Akroma, Angel of Fury\n1 Zurgo Helmsmasher\n98 Mountain',
    ]) {
      expect(await chosen(text, 'Commander')).toBe('')
    }
  })

  it('counts left-out cards, and offers no other line once the first is left out', async () => {
    indexLegends()
    const later = new DecklistCheck('decks', reader)
    later.setText('1 Zurgo Helmsmasher\n2 Not A Card\n97 Mountain')
    await later.check()
    await later.continueWithout()
    expect(later.getState().commanderIndex).toBe('0')

    const first = new DecklistCheck('setup', reader, 'Commander')
    first.setText('1 Not A Card\n1 Zurgo Helmsmasher\n98 Mountain')
    await first.check()
    await first.continueWithout()
    expect(first.getState()).toMatchObject({ commanderIndex: '', leftOut: ['Not A Card'] })
    expect(first.getState().deck).not.toBeNull()
  })

  it('offers nothing when a later section lost a line', async () => {
    indexLegends()
    const check = new DecklistCheck('decks', reader)
    check.setText('1 Zurgo Helmsmasher\n98 Mountain\n\n1 Not A Card')
    await check.check()
    await check.continueWithout()
    expect(check.getState().commanderIndex).toBe('')
  })

  it('reads the first line as loosely as the engine does', async () => {
    for (const line of ['1 Akroma Angel of Fury', '1x Akroma, Angel of Fúry (LEG) 5 *F*']) {
      expect(await chosen(`${line}\n99 Mountain`, 'Commander')).toBe('0')
    }
    for (const row of ['1,"Akroma, Angel of Fury",LEG', '1,Zurgo Helmsmasher,KTK']) {
      expect(listedName(row)).toBe(row.includes('Akroma') ? legends[0]! : legends[1]!)
    }
  })
})
