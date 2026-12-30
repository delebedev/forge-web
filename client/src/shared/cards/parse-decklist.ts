import { printedName } from './printed-name'
import { PrintingSchema, type Printing } from '@contract/wire-schemas'
import { z } from 'zod'
import { browserWayOut, currentBrowserPreflight } from '@engine/worker/browser-support'
import type { ParseDecklistResponse } from '@shared/api/contracts'
import { indexDraftCard } from './catalog'
import { loadCardIndex, type CardIndex, type IndexedCard } from './card-index'
import { DECKLIST_RETRY, type DecklistUnavailable } from './decklist-rejection'
import { readPlainDecklist, type HandOver } from './plain-decklist'

/** `problems` are the commander rules a readable deck breaks; its size and copies are not checked. */
export type ParseDecklistResult =
  { ok: true; deck: ParseDecklistResponse; problems: string[] } | CheckFailure

/** `unavailable` says that nothing judged the deck; its errors only ask to try again. */
export type DecklistValidationResult =
  { ok: true } | { ok: false; errors: string[]; unavailable?: DecklistUnavailable }

const COMMANDER_DECK_SIZE = 100

/**
 * A Commander export without a commander section often lists the commander as its only
 * sideboard: 99 or 98 main-deck cards and one or two sideboard cards that can lead a deck.
 */
export function sideboardLeads(
  main: { quantity: number }[],
  sideboard: { name: string; quantity: number }[],
  canBeCommander: (name: string) => boolean,
): boolean {
  const count = (rows: { quantity: number }[]) => rows.reduce((n, row) => n + row.quantity, 0)
  const side = count(sideboard)
  return (
    side >= 1 &&
    side <= 2 &&
    count(main) + side === COMMANDER_DECK_SIZE &&
    sideboard.every((row) => row.quantity === 1 && canBeCommander(row.name))
  )
}

/** Moves such a sideboard to the command zone. Any other list is returned unchanged. */
export function commandersFromSideboard(
  deck: ParseDecklistResponse,
  canBeCommander: (name: string) => boolean,
): ParseDecklistResponse {
  const sideboard = deck.sideboard.map(({ card, quantity }) => ({ name: card.name, quantity }))
  return !deck.commandZone.length && sideboardLeads(deck.mainboard, sideboard, canBeCommander)
    ? { ...deck, sideboard: [], commandZone: deck.sideboard }
    : deck
}

export type DecklistRow = { card: { name: string; printing?: Printing }; quantity: number }

export function formatDecklist(deck: {
  mainboard: DecklistRow[]
  sideboard: DecklistRow[]
  companions?: DecklistRow[]
  commandZone: DecklistRow[]
}): string {
  const rows = (cards: DecklistRow[]) =>
    cards.map(({ card, quantity }) => `${quantity} ${printedName(card)}`).join('\n')
  return [
    ...(deck.commandZone.length ? [`[Commander]\n${rows(deck.commandZone)}`] : []),
    ...(deck.companions?.length ? [`[Companion]\n${rows(deck.companions)}`] : []),
    `[Deck]\n${rows(deck.mainboard)}`,
    ...(deck.sideboard.length ? [`[Sideboard]\n${rows(deck.sideboard)}`] : []),
  ].join('\n')
}

const CheckedRowSchema = z.object({
  printing: PrintingSchema.nullish(),
  name: z.string(),
  quantity: z.number().int().positive(),
})
const ParsedRowSchema = CheckedRowSchema.extend({
  // A partial row can still carry an arbitrary, unvalidated suffix from the pasted text.
  printing: PrintingSchema.nullish().catch(undefined),
  section: z.enum(['main', 'sideboard', 'commander', 'companion']),
  resolved: z.boolean(),
  sourceLine: z.number().int().nonnegative().nullish(),
})
const BracketSchema = z.object({
  minimum: z.number().int().min(1).max(4),
  explanation: z.string().trim().min(1),
})
export type CommanderBracket = z.output<typeof BracketSchema>

export const CheckedDecklistSchema = z.object({
  mainboard: z.array(CheckedRowSchema),
  sideboard: z.array(CheckedRowSchema),
  commandZone: z.array(CheckedRowSchema),
  companions: z.array(CheckedRowSchema).optional(),
  errors: z.array(z.string()),
  bracket: BracketSchema.nullish(),
  partial: z.array(ParsedRowSchema).optional(),
})
type CheckedDecklist = z.output<typeof CheckedDecklistSchema>
export type ParsedImportRow = z.output<typeof ParsedRowSchema>
type CheckFailure = {
  ok: false
  errors: string[]
  partial?: ParsedImportRow[]
  unavailable?: DecklistUnavailable
}
export type DecklistChecker = (
  text: string,
  gameType: string | undefined,
  isImport: boolean,
) => Promise<unknown>

/**
 * Checks run in the session's browser engine, which the next match reuses, so
 * importing, editing and launching a deck start at most one engine.
 */
async function checkInEngine(
  text: string,
  gameType: string | undefined,
  isImport: boolean,
): Promise<unknown> {
  const { greSession } = await import('@engine/runtime/gre-session')
  return greSession.checkDecklist(text, gameType, isImport)
}

async function check(
  text: string,
  gameType: string | undefined,
  isImport: boolean,
  checker: DecklistChecker,
): Promise<{ ok: true; deck: CheckedDecklist } | CheckFailure> {
  let reply: unknown
  try {
    reply = await checker(text, gameType, isImport)
  } catch {
    // Trying again cannot help a browser that cannot run the engine; the message says what can.
    const unsupported = typeof window === 'undefined' ? null : currentBrowserPreflight()
    if (unsupported) {
      return { ok: false, errors: [unsupported.message], unavailable: 'browser_unsupported' }
    }
    return {
      ok: false,
      errors: [`${DECKLIST_RETRY.checker} If this browser keeps failing, ${browserWayOut()}`],
      unavailable: 'checker_failed',
    }
  }
  const parsed = CheckedDecklistSchema.safeParse(reply)
  if (!parsed.success) {
    // A table's guest gets here when the host's browser failed, so theirs is not to blame.
    return { ok: false, errors: [DECKLIST_RETRY.checker], unavailable: 'checker_invalid_reply' }
  }
  const deck = parsed.data
  const readable = isImport && (deck.mainboard.length > 0 || deck.commandZone.length > 0)
  if (!deck.errors.length || readable) {
    return { ok: true, deck }
  }
  const { errors, partial } = deck
  return {
    ok: false,
    errors,
    ...(isImport && partial?.length && { partial }),
  }
}

/** A missing report (including an older engine) says nothing about the deck's power. */
export async function commanderBracket(
  text: string,
  checker: DecklistChecker = checkInEngine,
): Promise<CommanderBracket | null> {
  const result = await check(text, 'commander', false, checker)
  return result.ok ? (result.deck.bracket ?? null) : null
}

const deckRow = (card: IndexedCard, quantity: number, printing?: Printing | null) => ({
  grpId: card.grpId,
  quantity,
  card: {
    ...indexDraftCard(card),
    ...(printing && { printing, ...printing }),
    grpId: card.grpId,
    score: null,
  },
})

const withCommanders = (deck: ParseDecklistResponse, index: CardIndex, format?: string) =>
  format === 'Limited'
    ? deck
    : commandersFromSideboard(deck, (name) => !!index.card(name)?.canBeCommander)

/** A plain pasted list as a deck, or why the engine has to read it. Nothing judges the deck here. */
export function plainDecklist(
  text: string,
  index: CardIndex,
  format?: string,
): ParseDecklistResponse | HandOver {
  const read = readPlainDecklist(text, index, (name, printing) => !!index.printing(name, printing))
  if (typeof read === 'string') {
    return read
  }
  const rows = (entries: typeof read.mainboard) =>
    entries.map(({ card, quantity, printing }) => deckRow(card, quantity, printing))
  return withCommanders(
    {
      mainboard: rows(read.mainboard),
      sideboard: rows(read.sideboard),
      commandZone: rows(read.commandZone),
    },
    index,
    format,
  )
}

/** Resolves a pasted decklist with the engine's rules; card fields come from the card index. */
export async function parseDecklist(
  text: string,
  checker: DecklistChecker = checkInEngine,
  format?: string,
): Promise<ParseDecklistResult> {
  const [result, index] = await Promise.all([
    check(text, undefined, true, checker),
    loadCardIndex().catch(() => null),
  ])
  if (!result.ok) {
    return result
  }
  if (!index) {
    return { ok: false, errors: [DECKLIST_RETRY.catalog], unavailable: 'catalog_load_failed' }
  }
  const missing: string[] = []
  const rows = (entries: CheckedDecklist['mainboard']) =>
    entries.flatMap(({ name, quantity, printing }) => {
      const card = index.card(name)
      if (!card) {
        missing.push(name)
        return []
      }
      return [deckRow(card, quantity, printing && index.printing(name, printing) ? printing : null)]
    })
  const deck = {
    mainboard: rows(result.deck.mainboard),
    sideboard: rows(result.deck.sideboard),
    commandZone: rows(result.deck.commandZone),
    ...(result.deck.companions?.length && { companions: rows(result.deck.companions) }),
  }
  return missing.length
    ? { ok: false, errors: missing.map((name) => `Card details are unavailable: ${name}`) }
    : {
        ok: true,
        deck: withCommanders(deck, index, format),
        problems: result.deck.errors,
      }
}

/** Validates a decklist for a game type with the engine's rules. */
export async function validateDecklist(
  text: string,
  gameType?: string,
  checker: DecklistChecker = checkInEngine,
): Promise<DecklistValidationResult> {
  const result = await check(text, gameType, false, checker)
  return result.ok
    ? { ok: true }
    : {
        ok: false,
        errors: result.errors,
        ...(result.unavailable && { unavailable: result.unavailable }),
      }
}
