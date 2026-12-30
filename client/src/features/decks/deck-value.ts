import type {
  DeckCard,
  DeckDetail,
  DeckSummary,
  DraftCard,
  GreCardMetaDto,
  ParseDecklistResponse,
} from '@shared/api/contracts'
import type { DeckView, WebDeckCard } from '@contract/wire-schemas'
import { formatDecklist } from '@shared/cards/parse-decklist'
import { cmcOf } from '@shared/cards/deck-builder'
import type { CardIndex } from '@shared/cards/card-index'

export type { DeckView }
/** A deck as card names and counts. */
export type DeckRows = Omit<DeckView, 'playerId'>
export type CardMetadata = GreCardMetaDto & {
  linkedFaces?: GreCardMetaDto[]
  colors?: string[]
  collectorNumber?: string | null
}
export type LibraryCard = DeckCard & DraftCard & { metadataAvailable: boolean }
export type DeckContent = {
  name: string
  format: string
  cards: LibraryCard[]
  sideboard: LibraryCard[]
  companions?: LibraryCard[]
  commandZone: LibraryCard[]
}
export type SavedDeck = DeckDetail & DeckContent & { coverName?: string }
/** The draft keeps the account that authorized its edit, even across a later sign-in. */

export function libraryCard(card: DraftCard, quantity: number): LibraryCard {
  return {
    ...card,
    quantity,
    cmc: cmcOf(card),
    power: card.power ?? null,
    toughness: card.toughness ?? null,
    metadataAvailable: true,
  }
}

function mergeCardQuantities(cards: LibraryCard[]): LibraryCard[] {
  const merged = new Map<string, LibraryCard>()
  for (const card of cards) {
    const existing = merged.get(card.name)
    merged.set(
      card.name,
      existing ? { ...existing, quantity: existing.quantity + card.quantity } : card,
    )
  }
  return [...merged.values()]
}

/** A Companion header can name a card already listed in the sideboard. Show that copy once. */
export function companionSections(sideboard: LibraryCard[], companions?: LibraryCard[]) {
  const choice = companions?.[0]
  return {
    sideboard: choice
      ? sideboard.filter((card) => card.name !== choice.name || card.quantity !== 1)
      : sideboard,
    ...(companions && { companions }),
  }
}

export function importedContent(
  name: string,
  deck: ParseDecklistResponse,
  format: string,
): DeckContent {
  const rows = (entries: typeof deck.mainboard) =>
    mergeCardQuantities(entries.map(({ card, quantity }) => libraryCard(card, quantity)))
  return {
    name,
    format,
    cards: rows(deck.mainboard),
    ...companionSections(rows(deck.sideboard), deck.companions && rows(deck.companions)),
    commandZone: rows(deck.commandZone),
  }
}

export function hydratedCard(row: WebDeckCard, meta?: CardMetadata): LibraryCard {
  const card: DraftCard = {
    ...(meta?.grpId ? { grpId: meta.grpId } : {}),
    name: row.cardName,
    manaCost: meta?.manaCost ?? null,
    typeLine: [meta?.types, meta?.subtypes].filter(Boolean).join(' — ') || null,
    colors: meta?.colors ?? [...new Set(meta?.manaCost?.match(/[WUBRG]/g) ?? [])],
    setCode: meta?.setCode ?? null,
    rarity: meta?.rarity ?? null,
    collectorNumber: meta?.collectorNumber ?? null,
    rulesText: meta?.rulesText ?? null,
    mechanicHelp: meta?.mechanicHelp,
    loyalty: meta?.loyalty ?? null,
    defense: meta?.defense ?? null,
    faceLayout: meta?.faceLayout ?? null,
    linkedFaces: meta?.linkedFaces,
  }
  return {
    ...libraryCard(card, row.quantity),
    ...(row.printing && { printing: row.printing, ...row.printing }),
    power: meta?.power ?? null,
    toughness: meta?.toughness ?? null,
    metadataAvailable: Boolean(meta?.name && meta.types),
  }
}

/** Card details for every name in the decks; a name the index lacks keeps only its identity. */
export function cardMetadata(
  decks: DeckRows[],
  index: CardIndex | null,
): ReadonlyMap<string, LibraryCard> | null {
  if (!index) {
    return null
  }
  const metadata = new Map<string, LibraryCard>()
  for (const deck of decks) {
    for (const row of [
      ...deck.mainDeck,
      ...deck.sideboard,
      ...deck.commandZone,
      ...(deck.companions ?? []),
    ]) {
      const card = index.card(row.cardName)
      if (card && !metadata.has(row.cardName)) {
        metadata.set(row.cardName, hydratedCard({ cardName: row.cardName, quantity: 1 }, card))
      }
    }
  }
  return metadata
}

/** Without the card index, [metadata] is null and nothing is said about any card being missing. */
export function savedDeck(
  deck: DeckRows,
  metadata: ReadonlyMap<string, LibraryCard> | null,
): SavedDeck {
  const hydrate = (rows: DeckView['mainDeck']) =>
    mergeCardQuantities(
      rows.map((row) => {
        const card = metadata?.get(row.cardName)
        return card
          ? {
              ...card,
              quantity: row.quantity,
              ...(row.printing && { printing: row.printing, ...row.printing }),
            }
          : hydratedCard(row)
      }),
    )
  const cards = hydrate(deck.mainDeck)
  const sideboard = hydrate(deck.sideboard)
  const commandZone = hydrate(deck.commandZone ?? [])
  const companions = hydrate(deck.companions ?? [])
  const counted = [...cards, ...commandZone]
  const nonlands = counted.filter((card) => !card.typeLine?.includes('Land'))
  const count = (rows: LibraryCard[]) => rows.reduce((sum, card) => sum + card.quantity, 0)
  const creatures = count(nonlands.filter((card) => card.typeLine?.includes('Creature')))
  const manaCurve: Record<string, number> = {}
  for (const card of nonlands) {
    const bucket = String(Math.min(6, card.cmc))
    manaCurve[bucket] = (manaCurve[bucket] ?? 0) + card.quantity
  }
  const rows = (cards: LibraryCard[]) => cards.map((card) => ({ card, quantity: card.quantity }))
  return {
    id: deck.id,
    name: deck.name,
    format: deck.format,
    description: deck.format,
    set: null,
    cards,
    sideboard,
    commandZone,
    ...(companions.length && { companions }),
    colors: [...new Set(counted.flatMap((card) => card.colors))],
    hasCommander: commandZone.length > 0,
    userOwned: true,
    metadataComplete: metadata
      ? [...counted, ...sideboard, ...companions].every((card) => card.metadataAvailable)
      : undefined,
    stats: {
      totalCards: count(counted),
      creatures,
      nonCreatures: count(nonlands) - creatures,
      lands: count(counted) - count(nonlands),
      manaCurve,
      averageCmc: count(nonlands)
        ? nonlands.reduce((sum, card) => sum + card.quantity * card.cmc, 0) / count(nonlands)
        : 0,
    },
    content: formatDecklist({
      mainboard: rows(cards),
      sideboard: rows(sideboard),
      commandZone: rows(commandZone),
      companions: rows(companions),
    }),
  }
}

export function deckSummary(deck: SavedDeck): DeckSummary {
  const cover = deck.coverName
    ? undefined
    : [...deck.commandZone, ...deck.cards].find((card) => card.metadataAvailable)
  return {
    id: deck.id,
    name: deck.name,
    metadataComplete: deck.metadataComplete,
    description: deck.description,
    format: deck.format,
    coverName: deck.coverName ?? cover?.name,
    ...(cover?.printing && { coverPrinting: cover.printing }),
    set: null,
    colors: deck.colors,
    cardCount: [...deck.cards, ...deck.commandZone].reduce(
      (count, c) =>
        count + (c.metadataAvailable || deck.metadataComplete === undefined ? c.quantity : 0),
      0,
    ),
    content: deck.content,
    hasCommander: deck.hasCommander,
    userOwned: deck.userOwned,
  }
}

/** Whether a deck matches the library's search text and holds every chosen colour. */
export function matchesFilters(
  deck: DeckSummary,
  { searchQuery, colorFilter }: { searchQuery: string; colorFilter: ReadonlySet<string> },
): boolean {
  const query = searchQuery.toLowerCase().trim()
  return (
    (deck.name.toLowerCase().includes(query) ||
      (deck.description?.toLowerCase().includes(query) ?? false)) &&
    [...colorFilter].every((color) => deck.colors.includes(color))
  )
}
