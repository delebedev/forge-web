/** Turns a pasted deck list into a deck, fixing what it can and leaving the rest to the player. */
import type { deckImportHealth } from '@engine/runtime/game-health'
import { printedName } from '@shared/cards/printed-name'
import { loadCardIndex, type CardIndex } from '@shared/cards/card-index'
import {
  pastedDeckLink,
  type DeckLinkHost,
  type PastedDeckLink,
} from '@shared/cards/decklist-dialect'
import {
  DECKLIST_RETRY,
  decklistRejectionCauses,
  type DecklistRowResolution,
  type DecklistUnavailable,
} from '@shared/cards/decklist-rejection'
import {
  parseDecklist,
  plainDecklist,
  sideboardLeads,
  type DecklistChecker,
  type ParseDecklistResult,
  type ParsedImportRow,
} from '@shared/cards/parse-decklist'
import {
  listedName,
  namedCopies,
  removeCardLines,
  replaceCardName,
  suggestedName,
  unresolvedCardNames,
} from '@shared/cards/unresolved-card-names'
import { hydratedCard, importedContent, type LibraryCard } from './deck-value'
import { lead, mainCount, DECK_SIZES, deckKind } from './deck-changes'
import { changeCardQuantity } from './deck-editing'
import { deckProblems } from './deck-problems'
import type { SpellingFix } from './AddCards'

const NOT_A_LIST = 'That does not look like a deck list.'

function refusedLink({ host, hostname }: PastedDeckLink): string {
  switch (host) {
    case 'moxfield':
      return 'Moxfield’s terms don’t allow link imports. Paste the list as text.'
    case 'archidekt':
      return 'Archidekt’s terms don’t allow link imports. Paste the list as text.'
    default:
      return hostname
        ? `${hostname} links aren’t supported. Paste the list as text.`
        : 'Paste the deck list itself, not the link.'
  }
}

type RefusalDetails = {
  linkHost?: DeckLinkHost
  unavailable?: DecklistUnavailable
  rowResolution?: DecklistRowResolution
}

/** Why a paste did not open, in player copy, with what the engine said about it. */
export class ListRefused extends Error {
  readonly errors: string[]
  readonly details: RefusalDetails
  constructor(message = NOT_A_LIST, errors: string[] = [], details: RefusalDetails = {}) {
    super(message)
    this.errors = errors
    this.details = details
  }
}

function rowResolution(rows: ParsedImportRow[] | undefined): DecklistRowResolution | undefined {
  if (!rows?.length) {
    return undefined
  }
  const resolved = rows.filter(({ resolved }) => resolved).length
  return resolved === 0
    ? 'none_resolved'
    : resolved === rows.length
      ? 'all_resolved'
      : 'some_resolved'
}

/** A row no card matches, kept where the list had it for the player to settle. */
type MissingRow = { card: LibraryCard; section?: ParsedImportRow['section'] }

/**
 * The list to ask about again: every row as it was pasted, under the section the engine first read
 * it in, because the shorter list alone could read as another deck. A close name is corrected, any
 * other row left out.
 */
function repairParsedRows(text: string, rows: ParsedImportRow[], index: CardIndex) {
  // The parser says which line a row came from only when each line reads the same on its own.
  const lines = rows.every(({ sourceLine }) => sourceLine != null)
    ? text.split(/\r\n?|\n/)
    : undefined
  const sections: Record<ParsedImportRow['section'], string[]> = {
    commander: ['[Commander]'],
    companion: ['[Companion]'],
    main: ['[Deck]'],
    sideboard: ['[Sideboard]'],
  }
  const fixed = new Map<string, string>()
  const missing: MissingRow[] = []
  for (const { name: was, quantity, section, resolved, sourceLine, printing } of rows) {
    const original = sourceLine == null ? undefined : lines?.[sourceLine]
    const name = resolved ? was : suggestedName(index, was)
    const line =
      original === undefined
        ? name && `${quantity} ${printedName({ name, printing: printing ?? undefined })}`
        : resolved
          ? original
          : name && replaceCardName(original, was, name)
    // Do not claim a spelling fix when it cannot be made in this exact source row.
    if (!name || !line || (!resolved && line === original)) {
      missing.push({ card: hydratedCard({ cardName: was, quantity }), section })
      continue
    }
    if (!resolved) {
      fixed.set(was, name)
    }
    sections[section].push(line)
  }
  return {
    text: Object.values(sections)
      .filter((section) => section.length > 1)
      .flat()
      .join('\n'),
    fixed: [...fixed].map(([was, name]) => ({ was, name })),
    missing,
  }
}

export async function readList(input: string, format?: string, checker?: DecklistChecker) {
  let text = input.trim()
  const link = pastedDeckLink(text)
  if (link) {
    throw new ListRefused(refusedLink(link), [], { linkHost: link.host })
  }
  if (!text) {
    throw new ListRefused(NOT_A_LIST, ['Decklist is blank'])
  }
  const index = await loadCardIndex().catch(() => {
    throw new ListRefused(DECKLIST_RETRY.catalog, [DECKLIST_RETRY.catalog], {
      unavailable: 'catalog_load_failed',
    })
  })
  const fixed: SpellingFix[] = []
  const missing: MissingRow[] = []
  const plain = plainDecklist(text, index, format)
  const handOver = typeof plain === 'string' ? plain : undefined
  let result: ParseDecklistResult =
    typeof plain === 'string'
      ? await parseDecklist(text, checker, format)
      : { ok: true, deck: plain, problems: [] }
  const resolution = result.ok ? undefined : rowResolution(result.partial)
  for (let pass = 0; !result.ok && pass < 4; pass++) {
    if (result.partial) {
      const unknownChoice = result.partial.find(
        (row) => row.section === 'companion' && !row.resolved,
      )
      if (unknownChoice) {
        throw new ListRefused(
          `Unknown companion “${unknownChoice.name}”. Check its name or remove the Companion section.`,
          result.errors,
        )
      }
      const repaired = repairParsedRows(text, result.partial, index)
      if (text === repaired.text) {
        break
      }
      text = repaired.text
      fixed.push(...repaired.fixed)
      missing.push(...repaired.missing)
      result = await parseDecklist(text, checker, format)
      continue
    }
    const previous = text
    for (const error of result.errors) {
      const line =
        /^(?:Unrecognized line|Invalid quantity on line|Missing card name on line): (.+)$/.exec(
          error,
        )?.[1]
      if (line && text.split('\n').some((raw) => raw.trim() === line)) {
        missing.push({ card: hydratedCard({ cardName: line, quantity: 1 }) })
        text = text
          .split('\n')
          .filter((raw) => raw.trim() !== line)
          .join('\n')
      }
    }
    // Older workers report unknown names only as error strings.
    const names = unresolvedCardNames(result.errors)
    for (const was of new Set(names)) {
      const quantity = namedCopies(text, [was])
      if (!quantity) {
        continue
      }
      const name = suggestedName(index, was)
      if (name) {
        text = replaceCardName(text, was, name)
        fixed.push({ was, name })
      } else {
        missing.push({ card: hydratedCard({ cardName: was, quantity }) })
        text = removeCardLines(text, [was])
      }
    }
    if (!text.trim() || text === previous) {
      break
    }
    result = await parseDecklist(text, checker, format)
  }
  if (!result.ok && result.unavailable) {
    throw new ListRefused(result.errors[0], result.errors, {
      unavailable: result.unavailable,
      rowResolution: resolution,
    })
  }
  if (!result.ok || !(result.deck.mainboard.length || result.deck.commandZone.length)) {
    throw new ListRefused(
      !result.ok && /companion/i.test(input) ? result.errors[0] : NOT_A_LIST,
      result.ok ? [] : result.errors,
      {
        rowResolution: resolution,
      },
    )
  }
  let deck = importedContent(
    'Imported deck',
    result.deck,
    format === 'Limited' ? 'Limited' : 'Timeless',
  )
  for (const { card, section } of missing) {
    const place = section === 'sideboard' ? 'sideboard' : 'cards'
    deck[place] = changeCardQuantity(deck[place], card, card.quantity)
  }
  // An unknown name in the command zone is for the player to settle; no other card takes its place.
  const leaderUnknown = missing.some(({ section }) => section === 'commander')
  // With the unknown names back in place, a lone sideboard commander may complete the 100.
  if (
    missing.length &&
    !leaderUnknown &&
    format !== 'Limited' &&
    !deck.commandZone.length &&
    sideboardLeads(deck.cards, deck.sideboard, (name) => !!index.card(name)?.canBeCommander)
  ) {
    deck = { ...deck, commandZone: deck.sideboard, sideboard: [] }
  }
  const count = deck.cards.reduce((n, c) => n + c.quantity, 0)
  const legends = deck.cards.filter((c) => index.card(c.name)?.canBeCommander)
  const first = listedName(input.trim().split('\n')[0]!)
  const leader = legends.find(
    (c) => index.isCalled(c.name, first) || fixed.some((f) => f.was === first && f.name === c.name),
  )
  if (
    deck.commandZone.length ||
    (format ? format === 'Commander' : count >= 90 || /^commander\s*$/im.test(input))
  ) {
    deck.format = 'Commander'
    const candidate = leader ?? (legends.length === 1 ? legends[0] : undefined)
    if (!deck.commandZone.length && !leaderUnknown && candidate) {
      deck = lead(deck, candidate)
    }
    deck.name = deck.commandZone[0]?.name ?? 'Imported Commander deck'
  }
  const problems = deckProblems(deck, result.problems, index)
  const startsOpen = !!(
    fixed.length ||
    problems.count ||
    problems.partners.length ||
    mainCount(deck) < DECK_SIZES[deckKind(deck)]
  )
  return {
    deck,
    fixed,
    startsOpen,
    leftOut: new Set(missing.map(({ card }) => card.name)).size,
    problems: result.problems,
    /** Why the engine read the list. Without it the page did, and no commander rule was checked. */
    handOver,
  }
}

/** What a failed import is on the health page. An unsupported browser sends its own message. */
export function importFailure(error: unknown): Parameters<typeof deckImportHealth> | null {
  if (!(error instanceof ListRefused)) {
    return ['broke', 'exception']
  }
  const { linkHost, unavailable } = error.details
  if (linkHost) {
    return ['link']
  }
  if (unavailable) {
    return unavailable === 'browser_unsupported' ? null : ['broke', unavailable]
  }
  // The engine knows the card and the page does not.
  return decklistRejectionCauses(error.errors).card_details_missing
    ? ['broke', 'card_details_missing']
    : ['refused']
}
