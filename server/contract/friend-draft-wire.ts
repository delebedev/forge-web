import { z } from 'zod'

export const FRIEND_DRAFT_PATH = '/api/friend-drafts'

export const FriendDraftRoomSchema = z.object({
  code: z.string().regex(/^[a-f0-9]{32}$/),
  host: z.boolean(),
  seat: z.number().int().min(1).max(8).nullable(),
  people: z.array(z.string()).max(8),
  limit: z.number().int().min(2).max(8),
  bots: z.number().int().min(0).max(7),
  packSets: z.tuple([z.string(), z.string(), z.string()]),
  started: z.boolean(),
  matchTable: z
    .string()
    .regex(/^[a-f0-9]{32}$/)
    .nullish(),
  draft: z
    .object({
      round: z.number().int().min(0).max(2),
      pick: z.number().int().nonnegative(),
      turn: z.number().int().nonnegative(),
      packId: z.number().int().nonnegative().nullable(),
      pack: z.array(z.string()),
      pool: z.array(z.string()),
      sidePicks: z.array(z.string()),
      waiting: z.boolean(),
      finished: z.boolean(),
    })
    .nullable(),
})

export type FriendDraftRoom = z.infer<typeof FriendDraftRoomSchema>
