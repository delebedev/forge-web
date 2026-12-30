/**
 * The static card index from the browser release: printed card fields, Forge's color
 * facts (color identity, face colors and each commander's color exceptions), Commander
 * eligibility and the limited set list, identified by card name. A card's `grpId`
 * belongs to the catalog build that produced the index; callers must not persist it.
 */

import { printedFace, catalogArtwork, type CardImages } from './card-artwork'
import { z } from 'zod'
import { liveRelease } from '@shared/release/live-release'
import { releaseAssetBytes } from '@engine/worker/browser-release'
import { parseMechanicHelp } from '@engine/runtime/gre-card-meta'
import { SealedSetSchema, type GreCardMetaDto, type SealedSet } from '@shared/api/contracts'
import { boundedEditDistance, cardSearchKey, suggestionLimit } from './card-search'

/** A face's colors by its mana cost or color indicator, before abilities. Undefined is unknown. */
type GreCardMeta = GreCardMetaDto & { faceColors?: readonly string[] }
export type IndexedCard = GreCardMeta & {
  name: string
  linkedFaces: GreCardMeta[]
  /** Its colors in a Commander deck. Empty is colorless; undefined is unknown. */
  colorIdentity?: readonly string[]
  hasCompanion?: boolean
  canBeCommander: boolean
}

const SEARCH_LIMIT = 20
const optionalText = z.string().nullable().default(null)
const printedFields = {
  grpId: z.number().int(),
  name: z.string(),
  setCode: optionalText,
  rarity: optionalText,
  manaCost: optionalText,
  power: optionalText,
  toughness: optionalText,
  loyalty: optionalText,
  defense: optionalText,
  faceLayout: optionalText,
  types: optionalText,
  subtypes: optionalText,
  rulesText: optionalText,
  mechanicHelp: z.unknown().transform(parseMechanicHelp),
}
/** The index omits gameplay-only metadata; the decoded value keeps the full DTO shape. */
const gameplayDefaults = {
  titleId: null,
  imageUrl: null,
  keywords: [],
  linkedFaceGrpIds: [],
  abilities: {},
}
const FaceSchema = z
  .object(printedFields)
  .transform((face): GreCardMeta => ({ ...face, ...gameplayDefaults }))
const CardSchema = z
  .object({
    ...printedFields,
    linkedFaces: z.array(FaceSchema).default([]),
    searchNames: z.array(z.string()).default([]),
    hasCompanion: z.boolean().optional(),
    canBeCommander: z.boolean().default(false),
  })
  .transform(({ searchNames, ...card }) => ({
    card: { ...card, ...gameplayDefaults } satisfies IndexedCard,
    names: [card.name, ...searchNames].map(cardSearchKey),
    aliases: searchNames,
  }))
const CardIndexSchema = z.object({
  catalogVersion: z.string(),
  sets: z.array(SealedSetSchema),
  cards: z.array(CardSchema),
  // What Forge says about color, by row: CommanderColors.kt describes the columns.
  colorIdentity: z.string().optional(),
  faceColors: z.string().optional(),
  offIdentity: z.record(z.string(), z.array(z.number().int())).optional(),
  openIdentity: z.array(z.number().int()).optional(),
})
/** Every color set, by the base-32 digit that stands for it. */
const COLOR_SETS = new Map(
  Array.from({ length: 32 }, (_, mask) => [
    mask.toString(32),
    [...'WUBRG'].filter((_, bit) => mask & (1 << bit)),
  ]),
)
const colorSet = (digits: string | undefined, at: number) => COLOR_SETS.get(digits?.[at] ?? '')
const CardImagesSchema = z.record(
  z.string(),
  z.tuple([z.string().nullable(), z.string().nullable()]),
)

function lookupKey(name: string): string {
  return name.trim().toLowerCase()
}

/** A written name without case or accents, with a straight apostrophe and one form of ellipsis. */
function writtenKey(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replaceAll('’', "'")
    .replace(/…|\s*\.(?:\s*\.)+/g, '...')
}

export class CardIndex {
  readonly sets: SealedSet[]
  readonly cards: IndexedCard[]
  /** Per card of `cards`, the keys of its catalog names: its own, its faces', other printed ones. */
  readonly searchNames: string[][]
  private readonly byName = new Map<string, IndexedCard>()
  private readonly byGrpId = new Map<number, IndexedCard>()
  private readonly images: CardImages
  private readonly aliases: string[][]
  private readonly offIdentity: Record<string, number[]> | undefined
  private readonly openIdentity: ReadonlySet<number> | undefined

  constructor(raw: unknown, images: unknown = {}) {
    const index = CardIndexSchema.parse(raw)
    this.sets = index.sets
    this.cards = index.cards.map(({ card }) => card)
    this.searchNames = index.cards.map(({ names }) => names)
    this.aliases = index.cards.map(({ aliases }) => aliases)
    this.images = CardImagesSchema.parse(images)
    this.offIdentity = index.offIdentity
    this.openIdentity = index.openIdentity && new Set(index.openIdentity)
    let face = 0
    for (const [row, card] of this.cards.entries()) {
      card.colorIdentity = colorSet(index.colorIdentity, row)
      for (const side of [card, ...card.linkedFaces]) {
        side.faceColors = colorSet(index.faceColors, face++)
      }
      this.byName.set(lookupKey(card.name), card)
      this.byGrpId.set(card.grpId, card)
    }
  }

  card(name: string): IndexedCard | undefined {
    return this.byName.get(lookupKey(name))
  }

  private written: Map<string, IndexedCard | null>[] | null = null

  /** Cards by their own names, then by their other catalog names. Null marks a name cards share. */
  private writtenNames(): Map<string, IndexedCard | null>[] {
    this.written ??= [this.cards.map((card) => [card.name]), this.aliases].map((names) => {
      const byName = new Map<string, IndexedCard | null>()
      names.forEach((written, row) => {
        const card = this.cards[row]!
        for (const key of written.map(writtenKey)) {
          const known = byName.get(key)
          byName.set(key, known === undefined || known === card ? card : null)
        }
      })
      return byName
    })
    return this.written
  }

  /**
   * The one card a decklist means by [written]: a card's own name first, then a face, combined or
   * flavor name that only one card has. `A/B` and `A//B` are the combined name `A // B`.
   */
  named(written: string): IndexedCard | 'unknown_name' | 'shared_name' {
    for (const name of [written, written.replace(/\s*\/\/?\s*/g, ' // ')]) {
      const key = writtenKey(name)
      const card = this.writtenNames()
        .map((names) => names.get(key))
        .find((found) => found !== undefined)
      if (card !== undefined) {
        return card ?? 'shared_name'
      }
    }
    return 'unknown_name'
  }

  /** True when [written] is one of the catalog names of the card called [name]. */
  isCalled(name: string, written: string): boolean {
    const card = this.card(name)
    return !!card && this.searchNames[this.cards.indexOf(card)]!.includes(cardSearchKey(written))
  }

  /**
   * The names of the cards outside this commander's color identity that its deck may still have.
   * Null when the index does not say, or when the answer depends on the rest of the deck.
   */
  offIdentityCards(commander: IndexedCard): string[] | null {
    const row = this.cards.indexOf(commander)
    if (!this.offIdentity || !this.openIdentity || this.openIdentity.has(row)) {
      return null
    }
    let at = 0
    return (this.offIdentity[row] ?? []).map((step) => this.cards[(at += step)]!.name)
  }

  /** Resolves an identity issued by the deck and limited APIs of the same release. */
  cardById(grpId: number): IndexedCard | undefined {
    return this.byGrpId.get(grpId)
  }

  /** Substring match over each card's catalog names that ignores case, punctuation and spacing, in catalog order. */
  search(query: string, limit = SEARCH_LIMIT): IndexedCard[] {
    const needle = cardSearchKey(query)
    const results: IndexedCard[] = []
    if (needle.length === 0) {
      return results
    }
    for (let row = 0; row < this.cards.length && results.length < limit; row++) {
      if (this.searchNames[row]!.some((name) => name.includes(needle))) {
        results.push(this.cards[row]!)
      }
    }
    return results
  }

  /**
   * The card a mistyped name most likely means: the fewest edits under the search
   * comparison, within a limit that grows with the name's length, else the only card
   * whose names contain it. A card's own name outranks a face or flavor name at the
   * same distance. Null when nothing is close or two cards tie.
   */
  closestName(query: string): string | null {
    const needle = cardSearchKey(query)
    if (needle.length === 0) {
      return null
    }
    const limit = suggestionLimit(needle)
    // Rank 2 * edits, plus one when only a face or flavor name is that close.
    let best: string | null = null
    let bestRank = 2 * limit + 2
    let tied = false
    for (let length = needle.length - limit; length <= needle.length + limit; length++) {
      for (const { row, key, alias } of this.searchKeysByLength().get(length) ?? []) {
        const rank = 2 * boundedEditDistance(needle, key, limit) + (alias ? 1 : 0)
        const name = this.cards[row]!.name
        if (rank < bestRank) {
          best = name
          bestRank = rank
          tied = false
        } else if (rank === bestRank && best !== null && best !== name) {
          tied = true
        }
      }
    }
    if (best !== null) {
      return tied ? null : best
    }
    const containing = new Set(this.search(query, 3).map((card) => card.name))
    return containing.size === 1 ? [...containing][0]! : null
  }

  private keysByLength: Map<number, { row: number; key: string; alias: boolean }[]> | null = null

  /** Search keys grouped by length, so a suggestion compares only names within its edit limit. */
  private searchKeysByLength(): Map<number, { row: number; key: string; alias: boolean }[]> {
    if (!this.keysByLength) {
      const byLength = new Map<number, { row: number; key: string; alias: boolean }[]>()
      this.searchNames.forEach((keys, row) =>
        keys.forEach((key, index) => {
          const bucket = byLength.get(key.length) ?? []
          bucket.push({ row, key, alias: index > 0 })
          byLength.set(key.length, bucket)
        }),
      )
      this.keysByLength = byLength
    }
    return this.keysByLength
  }

  printing(
    name: string,
    reference: { setCode: string; collectorNumber: string },
    back = false,
    linkedName?: string,
  ) {
    return printedFace(
      this.images,
      linkedName ?? name,
      reference.setCode,
      reference.collectorNumber,
      back,
      !!linkedName,
    )?.artwork
  }

  artwork(name: string, back = false) {
    return catalogArtwork(this.images, name, back)
  }
}

let loaded: CardIndex | null = null
let loading: Promise<CardIndex> | null = null

async function releaseJson(path: string): Promise<unknown> {
  return JSON.parse(new TextDecoder().decode(await releaseAssetBytes(path)))
}

/** Loads the index once per page; a failed load is retried by the next caller. */
export function loadCardIndex(): Promise<CardIndex> {
  loading ??= Promise.all([
    releaseJson('catalog/card-index.json.br'),
    releaseJson('catalog/card-images.json.br'),
  ])
    .then(([index, images]) => (loaded = new CardIndex(index, images)))
    .catch((error: unknown) => {
      loading = null
      // An older page may not find or read the live card files; it then asks for a reload.
      void liveRelease.pageFailed()
      throw error
    })
  return loading
}

/** The index when a card surface has already loaded it. */
export function loadedCardIndex(): CardIndex | null {
  return loaded
}

export function installCardIndexForTest(index: CardIndex | null): void {
  loaded = index
  loading = index ? Promise.resolve(index) : null
}
