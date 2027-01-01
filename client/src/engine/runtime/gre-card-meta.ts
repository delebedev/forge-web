import { artworkFields } from '@shared/cards/card-artwork'
import { isRecord } from '@engine/state/gre-records'
import type { CardMeta } from '@engine/state/gre-view-types'

const RETRY_DELAYS_MS = [0, 1_000, 15_000]

/** An empty catalog result is definitive; unavailable IDs did not get a result at all. */
export type CardMetaAnswer =
  | Map<number, CardMeta>
  | {
      cards: Map<number, CardMeta>
      unavailable: number[]
    }

/** Show completed details promptly, with a small retry budget for what did not answer. */
export async function retryCardMeta(
  fetch: (ids: number[]) => Promise<CardMetaAnswer>,
  ids: number[],
  current: () => boolean,
  receive: (cards: Map<number, CardMeta>) => void,
) {
  for (const delay of RETRY_DELAYS_MS) {
    if (delay) {
      await new Promise<void>((resolve) => setTimeout(resolve, delay))
    }
    if (!current()) {
      return
    }
    const answer = await fetch(ids).catch(() => null)
    if (!current()) {
      return
    }
    if (answer instanceof Map) {
      receive(answer)
      return
    }
    if (answer) {
      receive(answer.cards)
      ids = answer.unavailable
      if (!ids.length) {
        return
      }
    }
  }
}

/** Default for sources that carry no catalog, such as replays without embedded card metadata. */
export async function noCardMeta(
  _grpIds: number[],
  _authToken?: string,
): Promise<Map<number, CardMeta>> {
  return new Map()
}

export function parseGreCardMeta(data: unknown): Map<number, CardMeta> {
  if (!isRecord(data)) {
    return new Map()
  }
  const cards = new Map<number, CardMeta>()
  for (const [key, value] of Object.entries(data)) {
    if (!isRecord(value)) {
      continue
    }
    const grpId = Number(key)
    cards.set(grpId, {
      grpId,
      titleId: typeof value['titleId'] === 'number' ? value['titleId'] : null,
      name: typeof value['name'] === 'string' ? value['name'] : null,
      setCode: typeof value['setCode'] === 'string' ? value['setCode'] : null,
      rarity: typeof value['rarity'] === 'string' ? value['rarity'] : null,
      manaCost: typeof value['manaCost'] === 'string' ? value['manaCost'] : null,
      power: typeof value['power'] === 'string' ? value['power'] : null,
      toughness: typeof value['toughness'] === 'string' ? value['toughness'] : null,
      loyalty: typeof value['loyalty'] === 'string' ? value['loyalty'] : null,
      defense: typeof value['defense'] === 'string' ? value['defense'] : null,
      faceLayout: typeof value['faceLayout'] === 'string' ? value['faceLayout'] : null,
      types: typeof value['types'] === 'string' ? value['types'] : null,
      subtypes: typeof value['subtypes'] === 'string' ? value['subtypes'] : null,
      rulesText: typeof value['rulesText'] === 'string' ? value['rulesText'] : null,
      ...artworkFields(value),
      keywords: Array.isArray(value['keywords'])
        ? value['keywords'].filter((k): k is string => typeof k === 'string')
        : [],
      mechanicHelp: parseMechanicHelp(value['mechanicHelp']),
      abilities: parseAbilities(value['abilities']),
      loyaltyAbilityGrpIds: parseLoyaltyAbilityGrpIds(value['loyaltyAbilityGrpIds']),
      linkedFaceGrpIds: Array.isArray(value['linkedFaceGrpIds'])
        ? value['linkedFaceGrpIds'].filter((id): id is number => Number.isInteger(id) && id > 0)
        : [],
    })
  }
  return cards
}

export function parseMechanicHelp(value: unknown): NonNullable<CardMeta['mechanicHelp']> {
  if (!Array.isArray(value)) {
    return []
  }
  return value.flatMap((candidate) => {
    if (
      !isRecord(candidate) ||
      typeof candidate['keyword'] !== 'string' ||
      typeof candidate['title'] !== 'string' ||
      typeof candidate['description'] !== 'string' ||
      (candidate['cost'] != null && typeof candidate['cost'] !== 'string') ||
      candidate['version'] !== 1 ||
      (candidate['reminderAt'] !== undefined &&
        (typeof candidate['reminderAt'] !== 'number' ||
          !Number.isSafeInteger(candidate['reminderAt']) ||
          candidate['reminderAt'] <= 0))
    ) {
      return []
    }
    return [
      {
        keyword: candidate['keyword'],
        title: candidate['title'],
        description: candidate['description'],
        cost: typeof candidate['cost'] === 'string' ? candidate['cost'] : null,
        version: 1,
        ...(typeof candidate['reminderAt'] === 'number' && { reminderAt: candidate['reminderAt'] }),
      },
    ]
  })
}

export function parseLoyaltyAbilityGrpIds(value: unknown): number[] | undefined {
  return Array.isArray(value)
    ? [
        ...new Set(
          value.filter(
            (id): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0,
          ),
        ),
      ]
    : undefined
}

function parseAbilities(value: unknown): CardMeta['abilities'] {
  if (!isRecord(value)) {
    return {}
  }
  const abilities: NonNullable<CardMeta['abilities']> = {}
  for (const [key, candidate] of Object.entries(value)) {
    const abilityGrpId = Number(key)
    if (
      !Number.isInteger(abilityGrpId) ||
      !isRecord(candidate) ||
      typeof candidate['text'] !== 'string'
    ) {
      continue
    }
    const baseId = candidate['baseId']
    const modeIds = candidate['modalChildGrpIds']
    const fabricateAmount = candidate['fabricateAmount']
    abilities[abilityGrpId] = {
      text: candidate['text'],
      ...(typeof candidate['loyaltyCost'] === 'string' && {
        loyaltyCost: candidate['loyaltyCost'],
      }),
      ...(typeof candidate['roomName'] === 'string' && { roomName: candidate['roomName'] }),
      ...(typeof candidate['keywordTitle'] === 'string' && {
        keywordTitle: candidate['keywordTitle'],
      }),
      ...(typeof candidate['modeTitle'] === 'string' && { modeTitle: candidate['modeTitle'] }),
      ...(typeof fabricateAmount === 'number' &&
        Number.isSafeInteger(fabricateAmount) &&
        fabricateAmount > 0 && { fabricateAmount }),
      ...(candidate['tapsSource'] === true && { tapsSource: true }),
      ...(typeof candidate['otherActivationCost'] === 'string' && {
        otherActivationCost: candidate['otherActivationCost'],
      }),
      ...(typeof baseId === 'number' && Number.isInteger(baseId) && baseId > 0 && { baseId }),
      ...(Array.isArray(modeIds) && {
        modalChildGrpIds: modeIds.filter((id): id is number => Number.isInteger(id) && id > 0),
      }),
      manaCost: typeof candidate['manaCost'] === 'string' ? candidate['manaCost'] : null,
      ...(typeof candidate['keyword'] === 'string' ? { keyword: candidate['keyword'] } : {}),
    }
  }
  return abilities
}
