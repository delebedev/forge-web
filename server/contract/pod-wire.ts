/** A pod keeps its seat numbers (0..7) through the draft. A duel has its own two table seats. */
import { z } from 'zod'
import { TableCodeSchema, TableDeckSchema, TableNameSchema } from './table-wire.ts'

export const POD_SIZE = 8
export const POD_SOCKET = '/api/friends/socket/pod/'
export const POD_VERSION = 1
export const CreatePodSchema = z.object({ name: TableNameSchema })
const seat = z
  .number()
  .int()
  .min(0)
  .max(POD_SIZE - 1)
const count = z.number().int().nonnegative().max(512)
const card = z.string().min(1).max(256)
const set = z.string().regex(/^[A-Z0-9]{2,8}$/)
const packSets = z.tuple([set, set, set])
const code = TableCodeSchema.shape.code

export const PodPickSchema = z.object({
  turn: count,
  packId: count,
  slot: count,
  card,
  sideboard: z.boolean(),
})
export type PodPick = z.infer<typeof PodPickSchema>
const choice = PodPickSchema.extend({ seat })
export type PodChoice = z.infer<typeof choice>

/** The command accepted by the host's worker. Keep the seed and pick history on the host link. */
export const PodCheckpointSchema = z.object({
  releaseId: z.string().min(1).max(256),
  catalogVersion: z.string().min(1).max(256),
  seed: z.number().int().nonnegative().max(0x7fffffff),
  packSets,
  humans: z.array(seat).min(2).max(POD_SIZE),
  picks: z.array(choice).max(1024),
  /** Of every player's view after `picks`. With it, another engine can show that it rebuilds them. */
  viewsDigest: z.string().min(1).max(256).optional(),
})
export type PodCheckpoint = z.infer<typeof PodCheckpointSchema>

export const PodViewSchema = z.object({
  seat,
  round: count,
  pick: count,
  turn: count,
  packId: count.nullable(),
  pack: z.array(card).max(64),
  pool: z.array(card).max(128),
  sidePicks: z.array(card).max(128),
  complete: z.boolean(),
})
export type PodView = z.infer<typeof PodViewSchema>
export const PodViewsSchema = z.array(PodViewSchema).min(2).max(POD_SIZE)

const participant = z.object({
  seat,
  name: TableNameSchema,
  connected: z.boolean(),
  waiting: z.boolean(),
  ready: z.boolean(),
  challenging: seat.nullable(),
  playing: z.boolean(),
})
export type PodPerson = z.infer<typeof participant>

export const PodStateSchema = z.object({
  revision: z.number().int().nonnegative(),
  you: seat,
  host: seat,
  people: z.array(participant).max(POD_SIZE),
  packSets: packSets.nullable(),
  view: PodViewSchema.nullable(),
  submitted: z.boolean(),
  deck: TableDeckSchema.nullable(),
  duel: z.object({ code, host: z.boolean() }).nullable(),
  /** Only the host receives this. Pending picks survive a host reload before commit. */
  recovery: z
    .object({
      checkpoint: PodCheckpointSchema,
      pending: z.array(choice).max(POD_SIZE),
    })
    .nullable(),
})
export type PodState = z.infer<typeof PodStateSchema>

export const PodCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('name'), name: TableNameSchema }),
  z.object({ type: z.literal('swap'), from: seat, to: seat }),
  z.object({ type: z.literal('remove'), seat }),
  z.object({ type: z.literal('leave') }),
  z.object({ type: z.literal('close'), incompatible: z.literal(true).optional() }),
  z.object({ type: z.literal('pick'), pick: PodPickSchema }),
  z.object({
    type: z.literal('commit'),
    revision: z.number().int().nonnegative(),
    checkpoint: PodCheckpointSchema,
    views: PodViewsSchema,
  }),
  z.object({ type: z.literal('deck'), deck: TableDeckSchema.nullable() }),
  z.object({ type: z.literal('challenge'), seat: seat.nullable() }),
  z.object({ type: z.literal('return'), code }),
])
export type PodCommand = z.infer<typeof PodCommandSchema>
