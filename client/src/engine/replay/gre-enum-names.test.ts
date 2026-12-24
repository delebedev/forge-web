import { expect, test } from 'bun:test'
import protobuf from 'protobufjs'
import { greNormalizer } from './gre-enum-names'
import { parseTranscriptBundle, transcriptFrames } from './gre-transcript'
import { ActionType, ControllerType, GameStateType, SelectionContext } from '@engine/generated/gre'
import { greRoot } from '@engine/wire/gre-proto'

const BUNDLE_URL = new URL(
  '../../../public/replays/cloud-atraxa-vivi-hearthhull-v1.greplay.json',
  import.meta.url,
)

test('a type-name-prefixed enum resolves to the same number as the bare name', async () => {
  const normalizer = await greNormalizer()

  const prefixed = normalizer.normalizeAs('GameStateMessage', {
    type: 'GameStateType_Full',
    annotations: [{ id: 1, type: ['AnnotationType_PhaseOrStepModified'] }],
  })
  const bare = normalizer.normalizeAs('GameStateMessage', {
    type: 'Full',
    annotations: [{ id: 1, type: ['PhaseOrStepModified'] }],
  })

  expect(prefixed.misses).toEqual([])
  expect(bare.misses).toEqual([])
  expect(prefixed.message['type']).toBe(GameStateType.Full)
  expect(prefixed.message).toEqual(bare.message)
})

test('PhaseOrStepModified normalizes to 8, not the 0 a silent miss would produce', async () => {
  const normalizer = await greNormalizer()
  const { message, misses } = normalizer.normalizeAs('GameStateMessage', {
    annotations: [{ id: 1, type: ['AnnotationType_PhaseOrStepModified'] }],
  })

  // 0 is AnnotationType.None_af5a — a legal value, which is exactly why an
  // unmatched name must never be defaulted to it.
  expect(misses).toEqual([])
  expect((message['annotations'] as { type: number[] }[])[0]!.type).toEqual([8])
})

test('an unknown enum name is reported, never guessed', async () => {
  const normalizer = await greNormalizer()
  const { message, misses } = normalizer.normalizeAs('GameStateMessage', {
    annotations: [{ id: 1, type: ['AnnotationType_NotARealAnnotation'] }],
  })

  expect(misses).toEqual([
    {
      path: 'GameStateMessage.annotations[0].type[0]',
      enumName: 'AnnotationType',
      value: 'AnnotationType_NotARealAnnotation',
    },
  ])
  expect((message['annotations'] as { type: unknown[] }[])[0]!.type).toEqual([
    'AnnotationType_NotARealAnnotation',
  ])
})

test('underscored action, controller and selection names resolve to descriptor values', async () => {
  const normalizer = await greNormalizer()
  const { message, misses } = normalizer.normalizeAs('ActionsAvailableReq', {
    actions: [
      { actionType: 'ActionType_Activate_Mana' },
      { actionType: 'ActionType_Special_TurnFaceUp' },
      { actionType: 'ActionType_Make_Payment' },
    ],
  })

  expect(misses).toEqual([])
  expect(message['actions']).toEqual([
    { actionType: ActionType.ActivateMana },
    { actionType: ActionType.SpecialTurnFaceUp },
    { actionType: ActionType.MakePayment },
  ])
  expect(
    normalizer.normalizeAs('PlayerInfo', { controllerType: 'ControllerType_AI_Goldfish' }),
  ).toEqual({
    message: { controllerType: ControllerType.AiGoldfish },
    misses: [],
  })
  expect(
    normalizer.normalizeAs('SelectNReq', { context: 'SelectionContext_NonMana_Payment' }),
  ).toEqual({
    message: { context: SelectionContext.NonManaPayment },
    misses: [],
  })
})

test('an unsupported failure reason stays distinct from the broader restriction reason', async () => {
  const normalizer = await greNormalizer()
  const reason = 'FailureReason_CombatRestrictionViolated'
  expect(normalizer.normalizeAs('IllegalRequestMessage', { reason })).toEqual({
    message: { reason },
    misses: [{ path: 'IllegalRequestMessage.reason', enumName: 'FailureReason', value: reason }],
  })
})

test('a shared compact alias is ambiguous while exact enum names still resolve', async () => {
  const schema = (await greRoot()).lookupType('wotc.mtgo.gre.external.messaging.Action').parent!
  const values = new protobuf.Enum('TestAliasKind', { Multi_Word: 1, Mul_tiWord: 2 })
  const fixture = new protobuf.Type('TestAliasMessage').add(
    new protobuf.Field('kind', 1, values.name),
  )
  schema.add(values).add(fixture)
  try {
    const normalizer = await greNormalizer()
    const alias = 'TestAliasKind_MultiWord'
    expect(normalizer.normalizeAs(fixture.name, { kind: alias })).toEqual({
      message: { kind: alias },
      misses: [{ path: 'TestAliasMessage.kind', enumName: 'TestAliasKind', value: alias }],
    })
    expect(normalizer.normalizeAs(fixture.name, { kind: 'Multi_Word' })).toEqual({
      message: { kind: 1 },
      misses: [],
    })
  } finally {
    schema.remove(fixture).remove(values)
  }
})

test('fields the descriptor does not know pass through instead of being dropped', async () => {
  const normalizer = await greNormalizer()
  const { message } = normalizer.normalizeAs('GameStateMessage', {
    gameStateId: 3,
    notAField: 'kept',
  })

  expect(message['gameStateId']).toBe(3)
  expect(message['notAField']).toBe('kept')
})

test('every enum name in the curated transcript resolves', async () => {
  const bundle = parseTranscriptBundle(await Bun.file(BUNDLE_URL).json())
  const normalizer = await greNormalizer()
  const frames = transcriptFrames(bundle)

  const misses = frames.flatMap((frame) => normalizer.normalize(frame.message).misses)
  const distinct = [...new Set(misses.map((miss) => `${miss.enumName}.${miss.value}`))]

  // A transcript that normalizes with misses still renders — it renders wrongly,
  // with enum-keyed reads landing on defaults. This assertion is the guard.
  expect(distinct).toEqual([])
  expect(frames.length).toBeGreaterThan(100)
})

test('the curated transcript folds to numeric enums the store can read', async () => {
  const bundle = parseTranscriptBundle(await Bun.file(BUNDLE_URL).json())
  const normalizer = await greNormalizer()

  const annotationTypes = new Set<unknown>()
  for (const frame of transcriptFrames(bundle)) {
    const gsm = normalizer.normalize(frame.message).message['gameStateMessage']
    if (typeof gsm !== 'object' || gsm === null) {
      continue
    }
    for (const annotation of ((gsm as Record<string, unknown>)['annotations'] as
      { type?: unknown[] }[] | undefined) ?? []) {
      for (const type of annotation.type ?? []) {
        annotationTypes.add(type)
      }
    }
  }

  expect(annotationTypes.size).toBeGreaterThan(3)
  for (const type of annotationTypes) {
    expect(typeof type).toBe('number')
  }
  // ZoneTransfer, the type animation dwell keys off, must actually be present.
  expect(annotationTypes.has(1)).toBe(true)
})
