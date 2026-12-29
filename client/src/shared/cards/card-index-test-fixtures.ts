import type { CardImages } from './card-artwork'
import type { SealedSet } from '@shared/api/contracts'
import { CardIndex } from './card-index'

type IndexRow = { grpId: number; name: string } & Record<string, unknown>

/** The index's color columns, which an older index lacks. */
interface ColorColumns {
  colorIdentity?: string
  printedColors?: string
  offIdentity?: Record<number, number[]>
  openIdentity?: number[]
}

/** A card index in the release asset's compact form. */
export function testCardIndex(
  cards: IndexRow[],
  sets: SealedSet[] = [],
  images: CardImages = {},
  colors: ColorColumns = {},
): CardIndex {
  return new CardIndex({ catalogVersion: 'test', sets, cards, ...colors }, images)
}
