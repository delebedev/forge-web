// Product HTTP contract shared by the product server and the browser. See docs/http-contract.md.
import { z } from 'zod'

const int32 = z.number().int().min(-2147483648).max(2147483647)

export const AuthViewSchema = z.object({
  playerId: z.string().nullable(),
  guest: z.boolean(),
})
export type AuthView = z.infer<typeof AuthViewSchema>

export const RequestLoginCodeRequestInputSchema = z.object({ email: z.string() })
export type RequestLoginCodeRequest = z.infer<typeof RequestLoginCodeRequestInputSchema>

export const VerifyLoginCodeRequestInputSchema = z.object({ email: z.string(), code: z.string() })
export type VerifyLoginCodeRequest = z.infer<typeof VerifyLoginCodeRequestInputSchema>

export const LoginResponseSchema = z.object({
  playerId: z.string(),
  email: z.string(),
  /** This login created the account. */
  newAccount: z.boolean(),
})
export type LoginResponse = z.infer<typeof LoginResponseSchema>

export const RoadmapItemSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  status: z.string(),
  note: z.string().nullable(),
  statusUpdatedAt: z.string().nullable(),
  votes: int32,
  voted: z.boolean(),
})
export type RoadmapItem = z.infer<typeof RoadmapItemSchema>

/** A letter as its player gets it. Every field is plain text. */
export const PlayerLetterSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  flavor: z.string(),
})
export type PlayerLetter = z.infer<typeof PlayerLetterSchema>

const letterText = (max: number) => z.string().trim().min(1).max(max)
/** The limits keep the letter readable on the smallest phone without scrolling. */
export const SendLetterRequestInputSchema = z.object({
  playerId: z.string(),
  title: letterText(40),
  body: letterText(240),
  flavor: letterText(100),
})
export type SendLetterRequest = z.infer<typeof SendLetterRequestInputSchema>

/** What an operator sees of a letter that was sent. */
export const LetterReceiptSchema = z.object({
  id: z.string(),
  playerId: z.string(),
  createdAt: z.string(),
  readAt: z.string().nullable(),
})
export type LetterReceipt = z.infer<typeof LetterReceiptSchema>

export const CourseRecordSchema = z.object({
  eventName: z.string(),
  revision: int32,
  document: z.string(),
})
export type CourseRecord = z.infer<typeof CourseRecordSchema>

export const SaveCourseRecordRequestInputSchema = z.object({
  revision: int32,
  document: z.string(),
})
export type SaveCourseRecordRequest = z.infer<typeof SaveCourseRecordRequestInputSchema>

export const WebDeckCardSchema = z.object({
  cardName: z.string(),
  quantity: int32,
})
export type WebDeckCard = z.infer<typeof WebDeckCardSchema>

export const DeckViewSchema = z.object({
  id: z.string(),
  playerId: z.string(),
  name: z.string(),
  format: z.string(),
  mainDeck: z.array(WebDeckCardSchema),
  sideboard: z.array(WebDeckCardSchema),
  commandZone: z.array(WebDeckCardSchema),
})
export type DeckView = z.infer<typeof DeckViewSchema>

export const WebDeckCardInputSchema = WebDeckCardSchema

export const MAX_DECK_NAME_LENGTH = 200

/** Omitted sections are empty and an omitted format is Standard. */
export const CreateDeckRequestInputSchema = z.object({
  playerId: z.string(),
  name: z.string(),
  format: z.string().optional(),
  mainDeck: z.array(WebDeckCardInputSchema),
  sideboard: z.array(WebDeckCardInputSchema).optional(),
  commandZone: z.array(WebDeckCardInputSchema).optional(),
})
export type CreateDeckRequest = z.infer<typeof CreateDeckRequestInputSchema>

/** `replaces` is the deck the page last saw. A save based on an older one is answered 409. */
export const UpdateDeckRequestInputSchema = CreateDeckRequestInputSchema.extend({
  replaces: DeckViewSchema.omit({ id: true, playerId: true }).optional(),
})
export type UpdateDeckRequest = z.infer<typeof UpdateDeckRequestInputSchema>

export const ParseDecklistErrorResponseSchema = z.object({ errors: z.array(z.string()) })
export type ParseDecklistErrorResponse = z.infer<typeof ParseDecklistErrorResponseSchema>

export const FriendAvailabilitySchema = z.object({ enabled: z.boolean() })
export const FriendStatusSchema = z.object({ enabled: z.literal(true) })
export const FriendRoomSchema = z.object({
  code: z.string().regex(/^[0-9a-f]{32}$/),
  expiresAt: z.number().int().positive(),
})
export type FriendRoom = z.infer<typeof FriendRoomSchema>

export const FriendRelayEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready'), role: z.enum(['host', 'guest']) }),
  z.object({ type: z.literal('peer-joined') }),
  z.object({ type: z.literal('peer-left') }),
  z.object({ type: z.literal('guest-expired') }),
])
export type FriendRelayEvent = z.infer<typeof FriendRelayEventSchema>

/**
 * The close code a host browser uses when it closes its own table. The close reason reads
 * `<stage> <cause> <games>`: where the table was, why the host closed it, and how many games
 * started there. The relay logs these three fields and nothing else from the close.
 */
export const FRIEND_HOST_CLOSE = 4000
export const FriendHostCloseSchema = z.object({
  stage: z.enum(['lobby', 'loading', 'playing', 'finished']),
  cause: z.enum(['close', 'left', 'guest-left', 'claimed', 'away', 'failed', 'protocol']),
  games: z.number().int().min(0).max(999),
})
export type FriendHostClose = z.infer<typeof FriendHostCloseSchema>

/**
 * Peer packets between the two browsers: a kind byte, then a JSON control (0) or a GRE frame
 * after its big-endian 32-bit round (1).
 */
export const FRIEND_CONTROL_PACKET = 0
export const FRIEND_FRAME_PACKET = 1
export const FRIEND_FRAME_HEADER = 5

type FriendStage = FriendHostClose['stage']
const STAGE_CONTROL = /^\0\{"kind":"(loading|start|finished|vote|reset)"/
const STAGE_OF_CONTROL: Record<string, FriendStage> = {
  loading: 'loading',
  start: 'playing',
  finished: 'finished',
  vote: 'finished',
  reset: 'lobby',
}

/**
 * What one peer packet says about where its table is, for the relay's log: a game frame's round,
 * or the stage a `loading`, `start`, `finished`, `vote` or `reset` control moves the table to.
 * It reads the kind byte, the round and a control's leading `kind`, never more.
 */
export function friendPacketStage(bytes: Uint8Array): { round?: number; stage?: FriendStage } {
  if (bytes[0] === FRIEND_FRAME_PACKET && bytes.byteLength >= FRIEND_FRAME_HEADER) {
    return { round: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(1) }
  }
  if (bytes[0] !== FRIEND_CONTROL_PACKET) {
    return {}
  }
  const head = String.fromCharCode(...bytes.subarray(0, 24))
  const kind = STAGE_CONTROL.exec(head)?.[1]
  return kind === undefined ? {} : { stage: STAGE_OF_CONTROL[kind] }
}

export function hostCloseReason({ stage, cause, games }: FriendHostClose): string {
  return `${stage} ${cause} ${games}`
}

/** The host's own account of where its table was when it closed, if it said. */
export function readHostClose(code: number, reason: string): FriendHostClose | undefined {
  const [stage, cause, games, ...rest] = reason.split(' ')
  if (code !== FRIEND_HOST_CLOSE || rest.length > 0 || !/^\d{1,3}$/.test(games ?? '')) {
    return undefined
  }
  const parsed = FriendHostCloseSchema.safeParse({ stage, cause, games: Number(games) })
  return parsed.success ? parsed.data : undefined
}

/** JSON response bodies by endpoint and status. Empty and text responses have no entry. */
export const responseSchemas = {
  'GET /api/friends/availability': { '200': FriendAvailabilitySchema },
  'GET /api/friends/status': { '200': FriendStatusSchema },
  'POST /api/friends/rooms': { '201': FriendRoomSchema },
  'GET /api/auth/me': { '200': AuthViewSchema },
  'POST /api/auth/request-code': {},
  'POST /api/auth/verify': { '200': LoginResponseSchema },
  'POST /api/auth/logout': {},
  'GET /api/roadmap': { '200': z.array(RoadmapItemSchema) },
  'PUT /api/roadmap/{itemId}/vote': {},
  'DELETE /api/roadmap/{itemId}/vote': {},
  'PUT /api/operator/letters/{id}': {},
  'GET /api/operator/letters/{id}': { '200': LetterReceiptSchema },
  'DELETE /api/operator/letters/{id}': {},
  'GET /api/letters': { '200': z.array(PlayerLetterSchema) },
  'POST /api/letters/{id}/read': {},
  'GET /api/public/cards/image': {},
  'GET /api/course-records': { '200': z.array(CourseRecordSchema) },
  'PUT /api/course-records/{eventName}': { '200': CourseRecordSchema },
  'DELETE /api/course-records/{eventName}': {},
  'GET /api/course-records/{eventName}': { '200': CourseRecordSchema },
  'POST /api/decks': { '200': DeckViewSchema, '400': ParseDecklistErrorResponseSchema },
  'GET /api/decks': { '200': z.array(DeckViewSchema) },
  'PUT /api/decks/{deckId}': {
    '200': DeckViewSchema,
    '400': ParseDecklistErrorResponseSchema,
    '409': DeckViewSchema,
  },
  'DELETE /api/decks/{deckId}': {},
  'GET /api/decks/{deckId}': { '200': DeckViewSchema },
} as const
