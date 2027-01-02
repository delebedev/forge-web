// Product HTTP contract shared by the product server and the browser. See docs/http-contract.md.
import { z } from 'zod'
import { DeviceIdSchema } from './device-id.ts'

const int32 = z.number().int().min(-2147483648).max(2147483647)

export const AuthViewSchema = z.object({
  playerId: z.string().nullable(),
  guest: z.boolean(),
})
export type AuthView = z.infer<typeof AuthViewSchema>

export const RequestLoginCodeRequestInputSchema = z.object({ email: z.string() })

export const VerifyLoginCodeRequestInputSchema = z.object({ email: z.string(), code: z.string() })

export const LoginResponseSchema = z.object({
  playerId: z.string(),
  email: z.string(),
  /** This login created the account. */
  newAccount: z.boolean(),
})
export type LoginResponse = z.infer<typeof LoginResponseSchema>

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
  recipient: z.union([
    z.strictObject({ playerId: z.string() }),
    z.strictObject({ deviceId: DeviceIdSchema }),
  ]),
  title: letterText(40),
  body: letterText(240),
  flavor: letterText(100),
  /** From then on the letter is not delivered. Without it the letter waits until it is read. */
  expiresAt: z.iso.datetime().optional(),
})
export type SendLetterRequest = z.infer<typeof SendLetterRequestInputSchema>

/** What an operator sees of a letter that was sent. */
export const LetterReceiptSchema = z.object({
  id: z.string(),
  recipient: z.union([
    z.strictObject({ playerId: z.string() }),
    z.strictObject({ deviceId: z.string() }),
  ]),
  createdAt: z.string(),
  expiresAt: z.string().nullable(),
  readAt: z.string().nullable(),
  /** `read` also when the letter has expired since. */
  state: z.enum(['waiting', 'read', 'expired']),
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

export const PrintingSchema = z.object({
  setCode: z.string().regex(/^[A-Z0-9]{1,12}$/),
  collectorNumber: z
    .string()
    .max(32)
    .regex(/^[^\s()]+$/),
})
export type Printing = z.infer<typeof PrintingSchema>

const WebDeckCardSchema = z.object({
  cardName: z.string(),
  quantity: int32,
  printing: PrintingSchema.optional(),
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
  companions: z.array(WebDeckCardSchema).optional(),
})
export type DeckView = z.infer<typeof DeckViewSchema>

export const MAX_DECK_NAME_LENGTH = 200
export const MAX_DECKS = 200

/** Omitted sections are empty and an omitted format is Standard. */
export const CreateDeckRequestInputSchema = z.object({
  playerId: z.string(),
  name: z.string(),
  format: z.string().optional(),
  mainDeck: z.array(WebDeckCardSchema),
  sideboard: z.array(WebDeckCardSchema).optional(),
  commandZone: z.array(WebDeckCardSchema).optional(),
  companions: z.array(WebDeckCardSchema).optional(),
})
export type CreateDeckRequest = z.infer<typeof CreateDeckRequestInputSchema>

/**
 * `replaces` is the deck the page last saw. A save based on an older one is answered 409.
 * With `create` a deck that is not there yet is made under the id in the path, a UUID the page
 * chose, so a save whose answer was lost can be sent again. Older servers answer that with 404.
 */
export const UpdateDeckRequestInputSchema = CreateDeckRequestInputSchema.extend({
  replaces: DeckViewSchema.omit({ id: true, playerId: true }).optional(),
  create: z.boolean().optional(),
})
export type UpdateDeckRequest = z.infer<typeof UpdateDeckRequestInputSchema>

export const ParseDecklistErrorResponseSchema = z.object({ errors: z.array(z.string()) })
export type ParseDecklistErrorResponse = z.infer<typeof ParseDecklistErrorResponseSchema>

export const FriendAvailabilitySchema = z.object({ enabled: z.boolean() })
export const FriendStatusSchema = z.object({ enabled: z.literal(true) })

export const GateNameSchema = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/)
const GateShareSchema = z.number().int().min(0).max(100)
/** The share of browsers, in percent, that has each gated feature. */
export const GateSharesSchema = z.record(GateNameSchema, GateShareSchema)
export type GateShares = z.infer<typeof GateSharesSchema>
export const SetGateRequestSchema = z.object({ share: GateShareSchema })

const LoadingMessageWhen = z.enum(['start', 'resume', 'friends'])
export type LoadingMessageWhen = z.infer<typeof LoadingMessageWhen>
const LoadingMessagePriority = z.enum(['regular', 'featured', 'notice'])
const LoadingMessageFormat = z.enum(['constructed', 'commander', 'draft', 'sealed', 'puzzle'])
const LoadingMessageSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/),
    text: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .refine((text) => !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(text), {
        message: 'Expected a single line of plain text',
      }),
    when: z.array(LoadingMessageWhen).min(1).max(3).optional(),
    format: LoadingMessageFormat.optional(),
    device: z.enum(['desktop', 'phone', 'tablet']).optional(),
    os: z.enum(['android', 'ios', 'macos', 'windows', 'chromeos', 'linux']).optional(),
    browser: z.enum(['edge', 'opera', 'firefox', 'chrome', 'safari']).optional(),
    mode: z.enum(['browser', 'pwa']).optional(),
    priority: LoadingMessagePriority.optional(),
    until: z.iso.datetime().optional(),
  })
  .refine(({ priority, until }) => priority !== 'notice' || until !== undefined, {
    path: ['until'],
    message: 'A notice needs a UTC expiration time',
  })
export type LoadingMessage = z.infer<typeof LoadingMessageSchema>
export const LoadingMessagesSchema = z
  .array(LoadingMessageSchema)
  .max(100)
  .refine((messages) => new Set(messages.map(({ id }) => id)).size === messages.length, {
    message: 'Each message needs a unique id',
  })

export const PuzzleDateSchema = z.iso.date()
export const PuzzleIdSchema = z
  .string()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .max(80)
const puzzleLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u)
const PuzzleCardSchema = z.object({
  id: PuzzleIdSchema,
  name: puzzleLine(80),
  mission: puzzleLine(120),
  cover: puzzleLine(120),
  theme: puzzleLine(80),
  difficulty: puzzleLine(40),
})
export type PuzzleCard = z.infer<typeof PuzzleCardSchema>
const PuzzlePositionSchema = z
  .string()
  .max(16_384)
  .superRefine((position, ctx) => {
    const [heading, ...lines] = position.split(/\r?\n/)
    const state = lines.map((line) => line.trim()).filter((line) => line && !line.startsWith('#'))
    const keys = new Set(state.map((line) => line.split('=', 1)[0]!.toLowerCase()))
    if (
      heading !== '[state]' ||
      state.some((line) => !/^[a-z][a-z0-9]*=/i.test(line)) ||
      keys.size !== state.length ||
      !state.some((line) => /^activeplayer=(human|p0)$/i.test(line)) ||
      !state.some((line) => /^activephase=main1$/i.test(line)) ||
      (keys.has('turn') && !state.some((line) => /^turn=1$/i.test(line)))
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'Expected unique [state] assignments starting with Human in Main1 of turn 1',
      })
      return
    }
    const invalid = state.find((line) => {
      const [key, value = ''] = line.split(/=(.*)/s, 2)
      return (
        /(?:life|landsplayed|numringtemptedyou|speed)$/i.test(key!) &&
        (!/^[+-]?\d+$/.test(value) || !int32.safeParse(Number(value)).success)
      )
    })
    if (invalid) {
      ctx.addIssue({
        code: 'custom',
        message: `Expected a whole number for ${invalid.split('=', 1)[0]}`,
      })
    }
  })
export const PuzzleContentSchema = z.strictObject({
  ...PuzzleCardSchema.omit({ id: true }).shape,
  description: puzzleLine(500),
  solution: puzzleLine(500),
  order: int32.positive(),
  goal: puzzleLine(40).refine(
    (value) => ['win', 'survive', "win before opponent's next turn"].includes(value.toLowerCase()),
    'Expected a supported Forge puzzle goal',
  ),
  turns: z.int().min(1).max(99),
  showBrief: z.boolean(),
  position: PuzzlePositionSchema,
})
export type PuzzleContent = z.infer<typeof PuzzleContentSchema>
export const SavePuzzleInputSchema = PuzzleContentSchema.extend({ date: PuzzleDateSchema })
export const PuzzleSchema = SavePuzzleInputSchema.extend({ id: PuzzleIdSchema })
export type Puzzle = z.infer<typeof PuzzleSchema>
export const PuzzleCatalogSchema = z
  .object({
    date: PuzzleDateSchema,
    asOf: z.iso.datetime(),
    dailyId: PuzzleIdSchema.nullable(),
    puzzles: z.array(PuzzleCardSchema),
  })
  .refine(
    ({ dailyId, puzzles }) =>
      dailyId === null ? puzzles.length === 0 : puzzles.some(({ id }) => id === dailyId),
    'The daily must be in the catalog unless it is empty',
  )
export type PuzzleCatalog = z.infer<typeof PuzzleCatalogSchema>
export const PuzzleAssignmentSchema = z.object({ date: PuzzleDateSchema, id: PuzzleIdSchema })
export const PuzzleQueueSchema = z.object({
  date: PuzzleDateSchema,
  assignments: z.array(PuzzleAssignmentSchema),
})
export type PuzzleQueue = z.infer<typeof PuzzleQueueSchema>

/** JSON response bodies by endpoint and status. Empty and text responses have no entry. */
export const responseSchemas = {
  'GET /api/friends/availability': { '200': FriendAvailabilitySchema },
  'GET /api/friends/status': { '200': FriendStatusSchema },
  'GET /api/auth/me': { '200': AuthViewSchema },
  'POST /api/auth/request-code': {},
  'POST /api/auth/verify': { '200': LoginResponseSchema },
  'POST /api/auth/logout': {},
  'PUT /api/operator/letters/{id}': {},
  'GET /api/operator/letters/{id}': { '200': LetterReceiptSchema },
  'DELETE /api/operator/letters/{id}': {},
  'GET /api/gates': { '200': GateSharesSchema },
  'GET /api/operator/gates': { '200': GateSharesSchema },
  'PUT /api/operator/gates/{name}': { '200': GateSharesSchema },
  'DELETE /api/operator/gates/{name}': { '200': GateSharesSchema },
  'GET /api/loading-messages': { '200': LoadingMessagesSchema },
  'PUT /api/operator/loading-messages': {},
  'GET /api/puzzles': { '200': PuzzleCatalogSchema },
  'GET /api/puzzles/{id}': { '200': PuzzleSchema },
  'PUT /api/operator/puzzles/{id}': { '200': PuzzleAssignmentSchema },
  'DELETE /api/operator/puzzles/{id}': {},
  'GET /api/operator/puzzles/queue': { '200': PuzzleQueueSchema },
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
