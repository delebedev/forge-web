/** For a new guest, the in-person scans exchange the fingerprints for the direct channel.
 * The private seat ticket travels only on that channel after it opens. */
import { z } from 'zod'
import { ForwardCodeSchema } from '@contract/forward-wire'
import { CodeReader, makeInviteFrames, newCodeId, readInviteFrames } from './nearby-code'
import {
  NearbyExchange,
  type AdoptNearbyChannel,
  type PairAttempt,
  type PairProgress,
} from './nearby-pair'

export type StartInvite = (
  show: (progress: PairProgress) => void,
  connected: () => void,
) => PairAttempt | undefined

const Offer = z.object({ table: ForwardCodeSchema, sdp: z.string().min(1) })

export function offerNearbyInvite(
  table: string,
  show: (progress: PairProgress) => void,
  adopt: AdoptNearbyChannel,
): PairAttempt {
  const reader = new CodeReader('FNA1')
  const id = newCodeId()
  return new NearbyExchange({
    purpose: 'join',
    host: true,
    show,
    adopt,
    read: (text) => reader.read(text, id),
    encode: (sdp) => makeInviteFrames('FNO1', id, JSON.stringify(Offer.parse({ table, sdp }))),
    decode: async (code) => ({ sdp: await readInviteFrames(code) }),
  })
}

export function scanNearbyInvite(
  show: (progress: PairProgress) => void,
  prepare: (table: string) => Promise<AdoptNearbyChannel | undefined>,
): PairAttempt {
  const reader = new CodeReader('FNO1')
  let offerId = ''
  return new NearbyExchange({
    purpose: 'join',
    host: false,
    show,
    read: (text) => reader.read(text),
    encode: (sdp) => makeInviteFrames('FNA1', offerId, sdp),
    async decode(code) {
      const { table, sdp } = Offer.parse(JSON.parse(await readInviteFrames(code)))
      offerId = code.id
      return { sdp, prepare: () => prepare(table) }
    },
  })
}
