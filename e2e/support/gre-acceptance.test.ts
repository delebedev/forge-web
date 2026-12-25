import { manaAction, manaSettled, manaSource } from './gre-mana'
import type { LegalAction } from '../../client/src/engine/state/gre-view-types'
import { expect, test } from 'bun:test'
import type { Locator, Page } from '@playwright/test'
import {
  ActionType,
  AllowCancel,
  AnnotationType,
  GameObjectType,
  Visibility,
  ZoneType,
  type AnnotationInfo,
} from '../../client/src/engine/generated/gre'
import type { TranscriptBundle } from '../../client/src/engine/replay/gre-transcript'
import {
  diffGameState,
  fullGameState,
  type GameStateFrameFields,
} from '../../client/src/engine/testing/gre-test-frames'
import { historicalStackResult } from './gre-resolution-history'
import { promptJournalMatches, staticChoiceLocator } from './gre-acceptance-prompt'
import { countNamedCards } from './gre-acceptance-zone-count'
import { selectionInstanceIds, selectionScope } from './gre-selection-scope'
import {
  acceptanceSide,
  annotationSeen,
  castActionButtonSelector,
  conditionsMet,
  modalIndices,
  modeSubmitName,
  resolutionContinuation,
  resolveStack,
  targetDecisionRetired,
} from './gre-acceptance'

test('cast controls correlate the named alternative with its optional ability identity', () => {
  const prefix = `[data-action-key][data-action-type="${ActionType.Cast}"]`
  expect(castActionButtonSelector('jump_start', 123)).toBe(
    `${prefix}[data-alternative-keyword="jump_start"][data-ability-grp-id="123"]`,
  )
  expect(castActionButtonSelector('generic')).toBe(`${prefix}[data-alternative-cost="true"]`)
  expect(castActionButtonSelector(undefined, 123)).toBe(`${prefix}[data-ability-grp-id="123"]`)
})

test('named cast availability requires one matching offer and cannot rule out an unresolved offer', async () => {
  const action = {
    type: 'cast',
    card: 'Test spell',
    zone: 'hand',
    alt_cost: 'dash',
    ability_grp_id: 123,
  }
  const prefix = String(ActionType.Cast)
  const dash = `${prefix}:keyword:dash:123`
  const otherOffers = [`${prefix}:keyword:dash:456`, `${prefix}:keyword:blitz:123`]
  const unknown = `${prefix}:keyword:unknown`
  otherOffers.push(unknown, `${unknown}:456`)
  const baseline = { annotationSeq: -1 }

  const pageWithOffers = (tokens: string[]) => {
    const locator = (present: boolean) => ({
      present,
      first: () => locator(present),
      or: (other: { present: boolean }) => locator(present || other.present),
      count: async () => Number(present),
      isVisible: async () => present,
    })
    return {
      locator: (selector: string) => {
        const tuple = selector.match(/data-action-tuples~="([^"]+)"/)?.[1]
        if (tuple != null) {
          return locator(tokens.includes(tuple))
        }
        return locator(selector.endsWith('[data-card]'))
      },
    } as unknown as Page
  }

  expect(await conditionsMet(pageWithOffers(otherOffers), [{ action }], baseline)).toBe(false)
  expect(await conditionsMet(pageWithOffers([...otherOffers, dash]), [{ action }], baseline)).toBe(
    true,
  )
  expect(
    await conditionsMet(pageWithOffers(otherOffers), [{ action_not_available: action }], baseline),
  ).toBe(true)
  expect(
    await conditionsMet(
      pageWithOffers([unknown]),
      [{ action_not_available: { ...action, ability_grp_id: undefined } }],
      baseline,
    ),
  ).toBe(false)
  for (const offer of [dash, `${unknown}:123`]) {
    expect(
      await conditionsMet(
        pageWithOffers([...otherOffers, offer]),
        [{ action_not_available: action }],
        baseline,
      ),
    ).toBe(false)
  }
})

function selectionCard(instanceId: number, controllerSeatId = 1) {
  return { instanceId, controllerSeatId, name: 'Forest' }
}

const selectionBoard = {
  viewerSeatId: 1,
  opponentSeatId: 2,
  hand: [selectionCard(100)],
  opponentHand: [selectionCard(101, 2)],
  battlefield: [],
  opponentBattlefield: [],
  graveyard: [selectionCard(102)],
  opponentGraveyard: [],
  exile: [],
  opponentExile: [],
  sideboard: [],
  inspectableCards: [
    selectionCard(100),
    selectionCard(101, 2),
    selectionCard(103),
    selectionCard(104, 2),
  ],
}

test('card selections require the offered instance to occupy the requested side and zone', () => {
  const choices = [
    { id: 101, zoneType: ZoneType.Hand },
    { id: 102, zoneType: ZoneType.Graveyard },
    { id: 100, zoneType: ZoneType.Hand },
  ]
  const scope = selectionScope({ zone: 'hand' })

  expect(selectionInstanceIds(selectionBoard, scope, null, choices.slice(0, 2))).toEqual([])
  expect(selectionInstanceIds(selectionBoard, scope, null, choices)).toEqual([100])
  expect(selectionInstanceIds(selectionBoard, scope, 'Forest', choices)).toEqual([100])
  expect(selectionInstanceIds(selectionBoard, scope, 'Forest', choices.slice(0, 2))).toEqual([])
  expect(selectionInstanceIds(selectionBoard, scope, 'Snow-Covered Forest', choices)).toEqual([])
  expect(selectionInstanceIds(selectionBoard, scope, 'Forest', [{ id: 0, zoneType: 0 }])).toEqual(
    [],
  )
})

test('revealed library selections require both the offered zone and the card seat', () => {
  const choices = [
    { id: 101, zoneType: ZoneType.Hand },
    { id: 103, zoneType: ZoneType.Library },
    { id: 104, zoneType: ZoneType.Library },
  ]
  const scope = selectionScope({ side: 'opponent', zone: 'library' })

  expect(selectionInstanceIds(selectionBoard, scope, 'Forest', choices)).toEqual([104])
  expect(selectionInstanceIds(selectionBoard, scope, 'Forest', choices.slice(0, 2))).toEqual([])
  expect(() => selectionScope({ side: 'opponent', zone: 'sideboard' })).toThrow(
    'Unsupported browser selection zone',
  )
})

test('resolution can stop at combat when only assertions remain', () => {
  expect(
    resolutionContinuation([
      { expect: { all: [{ opponent_life: 3 }, { stack_empty: true }] } },
      { wait: { phase: 'Combat' } },
    ]),
  ).toEqual({ checks: [{ opponent_life: 3 }, { stack_empty: true }, { phase: 'Combat' }] })
})

test('resolution only allows a compatible declared continuation', () => {
  const checks = [{ opponent_life: 3 }]
  const prefix = [{ expect: { all: checks } }]
  expect(resolutionContinuation([...prefix, { attack_all: {} }])).toEqual({
    checks,
    prompt: 'DeclareAttackersReq',
  })
  expect(resolutionContinuation([...prefix, { block: {} }])).toEqual({
    checks,
    prompt: 'DeclareBlockersReq',
  })
  expect(
    resolutionContinuation([
      ...prefix,
      { pass_until: { max_passes: 3, all: [{ prompt: { type: 'DeclareBlockersReq' } }] } },
    ]),
  ).toEqual({ checks, prompt: { type: 'DeclareBlockersReq' } })
  expect(resolutionContinuation([...prefix, { cast: 'Shock' }])).toBeUndefined()
  expect(resolutionContinuation([...prefix, { pass_until: { phase: 'Main2' } }])).toEqual({
    checks,
  })
})

test('legacy stack resolution leaves the next declared blockers open', async () => {
  let stackReads = 0
  let submitted = 0
  const blockerButton = {
    isVisible: async () => true,
    elementHandle: async () => ({
      click: async () => {
        submitted += 1
      },
      dispose: async () => {},
    }),
  }
  const invisible = {
    and: () => invisible,
    getByRole: () => invisible,
    filter: () => invisible,
    first: () => invisible,
    isVisible: async () => false,
    isEnabled: async () => false,
  }
  class Locator {
    first() {
      return this
    }
    async _expect() {
      return { matches: true }
    }
    async getAttribute() {
      return ++stackReads <= 2 ? '1' : '0'
    }
    getByRole() {
      return invisible
    }
  }
  const board = new Locator()
  const page = {
    locator: (selector: string) =>
      selector.startsWith('[data-board]')
        ? board
        : selector === '[data-prompt="blockers"]'
          ? { getByRole: () => blockerButton }
          : invisible,
    getByRole: () => invisible,
  } as unknown as Page

  await resolveStack(page, [{ pass_until: { prompt: 'DeclareBlockersReq', max_passes: 15 } }])

  expect(submitted).toBe(0)

  stackReads = 0
  await resolveStack(page)
  expect(submitted).toBe(1)
})

test('the journal excuses one hand absence only when a visible redraw explains it', () => {
  const hand = { zoneId: 1, ownerSeatId: 1, type: ZoneType.Hand }
  const battlefield = { zoneId: 2, type: ZoneType.Battlefield }
  const stack = { zoneId: 3, type: ZoneType.Stack }
  const library = { zoneId: 4, ownerSeatId: 1, type: ZoneType.Library }
  const parent = {
    instanceId: 100,
    grpId: 10,
    type: GameObjectType.Card,
    ownerSeatId: 1,
    controllerSeatId: 1,
    visibility: Visibility.Private,
    viewers: [1],
  }
  const soldier = {
    instanceId: 101,
    grpId: 11,
    ownerSeatId: 1,
    controllerSeatId: 1,
    type: GameObjectType.Token,
  }
  const baseline = fullGameState(5, {
    gameObjects: [parent],
    zones: [{ ...hand, objectInstanceIds: [100] }, battlefield, stack, library],
  })
  const cast = diffGameState(6, {
    zones: [
      { ...hand, objectInstanceIds: [] },
      { ...stack, objectInstanceIds: [100] },
    ],
  })
  const resolve = diffGameState(7, {
    gameObjects: [soldier],
    zones: [
      stack,
      { ...battlefield, objectInstanceIds: [101] },
      { ...library, objectInstanceIds: [103] },
    ],
  })
  const drawnCard = { ...parent, instanceId: 104 }
  const idChange = {
    type: [AnnotationType.ObjectIdChanged],
    details: [
      { key: 'orig_id', valueInt32: [103] },
      { key: 'new_id', valueInt32: [104] },
    ],
  }
  const transfer: AnnotationInfo = {
    type: [AnnotationType.ZoneTransfer],
    affectedIds: [104],
    details: [
      { key: 'zone_src', valueInt32: [library.zoneId] },
      { key: 'zone_dest', valueInt32: [hand.zoneId] },
      { key: 'category', valueString: ['Draw'] },
    ],
  }
  const drawFields = {
    gameObjects: [drawnCard],
    zones: [library, { ...hand, objectInstanceIds: [104] }],
    annotations: [idChange, transfer],
  }
  const draw = diffGameState(8, drawFields)
  const journal: TranscriptBundle = {
    version: 2,
    label: 'Omen',
    source: 'forge-web-browser',
    viewerSeatId: 1,
    batches: [{ messages: [baseline, cast, resolve, draw] }],
    cards: { '10': { name: 'Riling Dawnbreaker' }, '11': { name: 'Soldier Token' } },
  }
  const checks = [
    { zone_contains: { side: 'ours', zone: 'battlefield', card: 'Soldier Token' } },
    { zone_not_contains: { side: 'ours', zone: 'hand', card: 'Riling Dawnbreaker' } },
    { stack_empty: true },
  ]

  const history = historicalStackResult(checks)!
  expect(history.absence).toBe(checks[1]!)
  const otherAbsence = { side: 'ours', zone: 'graveyard', card: 'Plains' }
  const withOtherAbsence = historicalStackResult([...checks, { zone_not_contains: otherAbsence }])!
  expect(withOtherAbsence.absence).toBe(checks[1]!)
  const plains = { ...parent, instanceId: 105, grpId: 12, visibility: Visibility.Public }
  const plainsInGraveyard = diffGameState(7, {
    gameObjects: [soldier, plains],
    zones: [
      ...resolve.gameStateMessage.zones,
      { zoneId: 5, type: ZoneType.Graveyard, ownerSeatId: 1, objectInstanceIds: [105] },
    ],
  })
  expect(
    withOtherAbsence.observed(
      {
        ...journal,
        cards: { ...journal.cards, '12': { name: 'Plains' } },
        batches: [{ messages: [baseline, cast, plainsInGraveyard, draw] }],
      },
      5,
      8,
    ),
  ).toBe(true)
  expect(
    historicalStackResult([...checks, { zone_not_contains: { ...otherAbsence, zone: 'hand' } }]),
  ).toBeNull()
  const result = history.observed
  expect(
    historicalStackResult([
      ...checks,
      { zone_not_contains: { side: 'ours', zone: 'hand', card: 'Plains', after: 3 } },
    ]),
  ).toBeNull()

  expect(result(journal, 5, 8)).toBe(true)
  expect(result(journal, 5, 6)).toBe(false)
  expect(result(journal, 7, 8)).toBe(false)
  const withDrawFields = (fields: GameStateFrameFields) => ({
    ...journal,
    batches: [{ messages: [baseline, cast, resolve, diffGameState(8, fields)] }],
  })
  expect(result(withDrawFields({ ...drawFields, annotations: [] }), 5, 8)).toBe(false)
  expect(result(withDrawFields({ ...drawFields, annotations: [transfer] }), 5, 8)).toBe(false)
  expect(
    result(
      withDrawFields({
        ...drawFields,
        zones: [
          { ...library, objectInstanceIds: [103] },
          { ...hand, objectInstanceIds: [104] },
        ],
      }),
      5,
      8,
    ),
  ).toBe(false)

  expect(
    result(
      withDrawFields({
        ...drawFields,
        annotations: [idChange, { ...transfer, temporarilyExcludedSeatIds: [1] }],
      }),
      5,
      8,
    ),
  ).toBe(false)
  expect(
    result(
      withDrawFields({
        ...drawFields,
        gameObjects: [{ ...drawnCard, visibility: Visibility.Hidden }],
      }),
      5,
      8,
    ),
  ).toBe(false)
  expect(
    result(
      {
        ...journal,
        batches: [
          {
            messages: [
              baseline,
              cast,
              resolve,
              draw,
              diffGameState(9, { zones: [hand] }),
              diffGameState(10, { zones: [{ ...hand, objectInstanceIds: [104] }] }),
            ],
          },
        ],
      },
      5,
      10,
    ),
  ).toBe(false)
  const duplicate = { ...parent, instanceId: 102 }
  const duplicatesBaseline = fullGameState(5, {
    gameObjects: [parent, duplicate],
    zones: [{ ...hand, objectInstanceIds: [100, 102] }, battlefield, stack],
  })
  const duplicatesCast = diffGameState(6, {
    zones: [
      { ...hand, objectInstanceIds: [102] },
      { ...stack, objectInstanceIds: [100] },
    ],
  })
  expect(
    result(
      { ...journal, batches: [{ messages: [duplicatesBaseline, duplicatesCast, resolve, draw] }] },
      5,
      8,
    ),
  ).toBe(false)
  const drainsWithoutResult = diffGameState(7, { zones: [stack] })
  const unrelatedCast = diffGameState(9, cast.gameStateMessage)
  const unrelatedResolution = diffGameState(10, resolve.gameStateMessage)
  expect(
    result(
      {
        ...journal,
        batches: [
          {
            messages: [
              baseline,
              cast,
              drainsWithoutResult,
              draw,
              unrelatedCast,
              unrelatedResolution,
            ],
          },
        ],
      },
      5,
      10,
    ),
  ).toBe(false)
})

test('priority conditions accept only declared player sides', () => {
  expect(acceptanceSide('ours', 'priority')).toBe('ours')
  expect(acceptanceSide('opponent', 'priority')).toBe('opponent')
  for (const value of ['our', 'opponents', '', 1, null]) {
    expect(() => acceptanceSide(value, 'priority')).toThrow('Unsupported priority side')
  }
})

type Annotation = NonNullable<ReturnType<Window['__greState']>>['annotations'][number]

function annotationPage(annotations: Annotation[], enumValue = 99): Page {
  return {
    evaluate: async (_callback: unknown, argument?: unknown) =>
      argument == null ? annotations : enumValue,
  } as unknown as Page
}

test('direct annotation expectations inspect current scenario telemetry', async () => {
  const page = annotationPage([
    { seq: 4, gsId: 10, phase: 'Main1', turn: 1, types: ['TargetSpec'], details: {} },
    { seq: 6, gsId: 12, phase: 'Main1', turn: 1, types: ['ManaPaid'], details: {} },
  ])

  expect(await annotationSeen(page, 'TargetSpec', { annotationSeq: -1 })).toBe(true)
  expect(await annotationSeen(page, 'ManaPaid', { annotationSeq: -1 })).toBe(true)
})

test('pass-until annotation expectations require telemetry newer than the wait baseline', async () => {
  const beforeEcho = annotationPage([
    { seq: 8, gsId: 20, phase: 'Main1', turn: 2, types: ['CounterAdded'], details: {} },
  ])
  const afterEcho = annotationPage([
    { seq: 8, gsId: 20, phase: 'Main1', turn: 2, types: ['CounterAdded'], details: {} },
    { seq: 9, gsId: 21, phase: 'Main1', turn: 2, types: ['CounterAdded'], details: {} },
  ])

  expect(await annotationSeen(beforeEcho, 'CounterAdded', { annotationSeq: 8 })).toBe(false)
  expect(await annotationSeen(afterEcho, 'CounterAdded', { annotationSeq: 8 })).toBe(true)
})

test('detail-bearing annotation expectations require exact values', async () => {
  const page = annotationPage([
    {
      seq: 3,
      gsId: 7,
      phase: 'Main1',
      turn: 1,
      types: ['AbilityWordActive'],
      details: { AbilityWordName: ['Devotion'], value: [5], threshold: [5] },
    },
  ])

  expect(
    await annotationSeen(
      page,
      {
        type: 'AbilityWordActive',
        details: { AbilityWordName: 'Devotion', value: 5, threshold: 5 },
      },
      { annotationSeq: -1 },
    ),
  ).toBe(true)
  expect(
    await annotationSeen(
      page,
      {
        type: 'AbilityWordActive',
        details: { AbilityWordName: 'Descend' },
      },
      { annotationSeq: -1 },
    ),
  ).toBe(false)
})

test('target selection echoes do not retire the target decision', () => {
  const targetEcho = {
    request: 12,
    gameStateId: 10,
    matchId: 'match',
    decision: '{"kind":"targets","gameStateId":10,"respId":12}',
    kind: 'targets',
    interaction: 7,
    stack: 1,
    waiting: false,
    lagging: false,
    terminal: false,
    connected: true,
    errors: 0,
  }
  expect(targetDecisionRetired(targetEcho, 7)).toBe(false)
  expect(
    targetDecisionRetired({ ...targetEcho, request: 13, decision: 'new-target-echo' }, 7),
  ).toBe(false)
  expect(targetDecisionRetired({ ...targetEcho, kind: 'actions', waiting: true }, 7)).toBe(false)
  expect(targetDecisionRetired({ ...targetEcho, kind: 'actions', lagging: true }, 7)).toBe(false)
  expect(targetDecisionRetired({ ...targetEcho, kind: 'actions', decision: null }, 7)).toBe(false)
  expect(targetDecisionRetired({ ...targetEcho, kind: 'actions' }, 7)).toBe(true)
  expect(targetDecisionRetired({ ...targetEcho, terminal: true }, 7)).toBe(true)
  expect(targetDecisionRetired({ ...targetEcho, interaction: 8 }, 7)).toBe(true)
  expect(targetDecisionRetired({ ...targetEcho, interaction: 8, waiting: true }, 7)).toBe(false)
})

const targetRequest = { gameStateId: 10, respId: 12 }
const targetJournal = {
  batches: [
    {
      messages: [
        { gameStateId: 9, msgId: 12, selectTargetsReq: {}, prompt: { promptId: 78 } },
        {
          gameStateId: 10,
          msgId: 12,
          selectTargetsReq: {},
          prompt: { promptId: 77 },
          allowCancel: AllowCancel.No,
        },
        {
          gameStateId: 10,
          msgId: 13,
          selectTargetsReq: {},
          prompt: { promptId: 78 },
          allowCancel: AllowCancel.Abort,
        },
      ],
    },
  ],
}

test('prompt constraints match the current GRE request and its outer prompt ID', () => {
  const expected = { type: 'SelectTargetsReq', prompt_id: 77, allow_cancel: false }
  expect(promptJournalMatches(targetJournal, targetRequest, expected)).toBe(true)
  expect(promptJournalMatches(targetJournal, targetRequest, { ...expected, prompt_id: 78 })).toBe(
    false,
  )
  expect(promptJournalMatches(targetJournal, targetRequest, { ...expected, prompt_id: 12 })).toBe(
    false,
  )
  expect(
    promptJournalMatches(targetJournal, targetRequest, { ...expected, allow_cancel: true }),
  ).toBe(false)
  expect(
    promptJournalMatches(targetJournal, targetRequest, { ...expected, type: 'SelectNReq' }),
  ).toBe(false)
  expect(() => promptJournalMatches(null, targetRequest, expected)).toThrow(
    'requires an available, untruncated replay journal',
  )
})

test('the prompt predicate requires the rendered cancel affordance to agree with the request', async () => {
  const prompt = { type: 'SelectTargetsReq', prompt_id: 77, allow_cancel: false }
  const testPage = (showCancel: boolean, canCancel: boolean, enabled = showCancel) => {
    let reads = 0
    return {
      locator: (selector: string) => {
        expect(selector).toBe('[data-prompt="targets"]')
        return {
          isVisible: async () => true,
          getByRole: (role: string, options: unknown) => {
            expect(role).toBe('button')
            expect(options).toEqual({ name: 'Cancel', exact: true })
            return { isVisible: async () => showCancel, isEnabled: async () => enabled }
          },
        }
      },
      evaluate: async () => {
        reads += 1
        if (reads === 1) {
          return { horizon: { kind: 'targets', promptKey: '10:12', ...targetRequest } }
        }
        if (reads === 2) {
          const message = {
            gameStateId: 10,
            msgId: 12,
            selectTargetsReq: {},
            prompt: { promptId: 77 },
            allowCancel: canCancel ? AllowCancel.Abort : AllowCancel.No,
          }
          return { batches: [{ messages: [message] }] }
        }
        return true
      },
    } as unknown as Page
  }
  const baseline = { annotationSeq: -1 }
  expect(await conditionsMet(testPage(false, false), [{ prompt }], baseline)).toBe(true)
  expect(await conditionsMet(testPage(true, false), [{ prompt }], baseline)).toBe(false)
  expect(await conditionsMet(testPage(true, false, false), [{ prompt }], baseline)).toBe(false)
  expect(
    await conditionsMet(
      testPage(true, true),
      [{ prompt: { ...prompt, allow_cancel: true } }],
      baseline,
    ),
  ).toBe(true)
  expect(
    await conditionsMet(
      testPage(false, true),
      [{ prompt: { ...prompt, allow_cancel: true } }],
      baseline,
    ),
  ).toBe(false)
})

test('named zone counts distinguish matching tokens, same-name nontokens, and other cards', async () => {
  const cards = [
    { name: 'Rhino', objectType: GameObjectType.Token },
    { name: 'Rhino', objectType: GameObjectType.Card },
    { name: 'Rhino Warrior', objectType: GameObjectType.Token },
    { name: 'Plains', objectType: GameObjectType.Card },
  ]
  expect(countNamedCards(cards, 'Rhino Token')).toBe(1)
  expect(countNamedCards([{ ...cards[0], count: 3 }], 'Rhino Token')).toBe(3)
  expect(countNamedCards([{ name: 'Card' }], 'Rhino Token')).toBeNull()
  const page = {
    locator: () => ({
      evaluateAll: async () => cards.map(({ name }, id) => ({ name, id, count: 1 })),
    }),
    evaluate: async () => cards.map((card, instanceId) => ({ ...card, instanceId })),
  } as unknown as Page
  const baseline = { annotationSeq: -1 }
  const spec = { side: 'ours', zone: 'battlefield', card: 'Rhino Token', count: 1 }
  expect(await conditionsMet(page, [{ zone_count: spec }], baseline)).toBe(true)
  expect(
    await conditionsMet(page, [{ zone_count_at_least: { ...spec, count: 2 } }], baseline),
  ).toBe(false)
})

test('library totals are observable but hidden identities cannot satisfy even a zero count', async () => {
  const page = {
    locator: () => ({ getAttribute: async (attr: string) => (attr === 'data-count' ? '7' : null) }),
  } as unknown as Page
  const baseline = { annotationSeq: -1 }
  const spec = { side: 'opponent', zone: 'library', count: 7 }
  expect(await conditionsMet(page, [{ zone_count: spec }], baseline)).toBe(true)
  expect(
    await conditionsMet(page, [{ zone_count_at_least: { ...spec, count: 8 } }], baseline),
  ).toBe(false)
  const result = await conditionsMet(
    page,
    [{ zone_count: { ...spec, card: 'Plains', count: 0 } }],
    baseline,
  ).catch((error: Error) => error.message)
  expect(result).toContain('Unsupported browser acceptance zone count')
})

test('static choices require one control to match the supplied ID and exact label', () => {
  type Item = { id: number; label: string; static: boolean }
  const items = [
    { id: 3, label: 'Black', static: true },
    { id: 4, label: 'Red', static: true },
    { id: 5, label: 'Red', static: false },
  ]
  const prompt = {
    locator: (selector: string) => {
      const id = /button\[data-choice-id="(\d+)"\]:not\(\[data-instance-id\]\)/.exec(selector)?.[1]
      const candidates = items.filter((item) => item.static && item.id === Number(id))
      return Object.assign(candidates, {
        and: (labelCandidates: Item[]) =>
          candidates.filter((item) => labelCandidates.includes(item)),
      })
    },
    getByRole: (role: string, { name, exact }: { name: string; exact: boolean }) => {
      expect(role).toBe('button')
      expect(exact).toBe(true)
      return items.filter((item) => item.label === name)
    },
  } as unknown as Locator
  const matches = (id: number, label: string) =>
    staticChoiceLocator(prompt, { id, label }) as unknown as Item[]
  expect(matches(4, 'Red')).toEqual([items[1]])
  expect(matches(3, 'Red')).toEqual([])
  expect(matches(4, 'Re')).toEqual([])
  expect(matches(5, 'Red')).toEqual([])
})

test('mana ability index counts offers before expanding their color controls', () => {
  const offer = (uniqueAbilityId: number, manaColor: number) =>
    ({
      actionType: 4,
      instanceId: 110,
      cardName: 'Treasure Token',
      uniqueAbilityId,
      manaColor,
    }) as LegalAction
  const actions = [offer(7, 2), offer(7, 4), offer(8, 2), offer(8, 4)]
  const spec = { card: 'Treasure Token', ability_index: 1, color: 'red' }
  expect(manaAction(actions, spec)).toBe(actions[3])
  expect(() => manaAction(actions, { ...spec, color: 'white' })).toThrow('Expected one')
  expect(() => manaAction(actions, { card: spec.card })).toThrow('Expected one')
  expect(() => manaAction(actions, { ...spec, ability_index: 2 })).toThrow('No mana offer')
  const single = { ...actions[0]!, manaColor: undefined, label: 'Tap (Blue)' }
  expect(manaAction([single], { card: spec.card, color: 'blue' })).toBe(single)
  expect(() => manaAction([single], { card: spec.card, color: 'red' })).toThrow('Expected one')
})

test('canonical annotation names match numeric evidence even when wire names carry a suffix', async () => {
  const page = annotationPage(
    [{ seq: 4, gsId: 10, phase: 'Main1', turn: 1, types: [1], details: {} }],
    1,
  )
  const baseline = { annotationSeq: -1 }
  expect(await annotationSeen(page, 'ZoneTransfer', baseline)).toBe(true)
  expect(await annotationSeen(page, 'ZoneTransfer_af5a', baseline)).toBe(true)
  expect(await annotationSeen(page, 'Counter', baseline)).toBe(false)
})

test('mana activation requires settled advancement without a rejection', () => {
  const before = {
    kind: 'actions',
    decision: 'main',
    request: 1,
    gameStateId: 1,
    matchId: 'match',
    stack: 0,
    errors: 0,
    terminal: false,
    connected: true,
    waiting: false,
    lagging: false,
  }
  const next = { ...before, decision: 'next', request: 2 }
  expect(manaSettled(before, before)).toBe(false)
  expect(manaSettled(before, { ...next, lagging: true })).toBe(false)
  expect(manaSettled(before, { ...next, waiting: true })).toBe(false)
  expect(manaSettled(before, next)).toBe(true)
  expect(() => manaSettled(before, { ...next, errors: 1 })).toThrow('rejected')
})

test('mana availability follows a source onto the non-hand action rail', () => {
  const page = { locator: (selector: string) => selector } as unknown as Page
  expect(manaSource(page, 'Elvish Spirit Guide', 'exile') as unknown as string).toContain(
    '[data-non-hand-action][data-source-zone="6"]',
  )
  const lookup = manaSource(page, 'Elvish Spirit Guide') as unknown as string
  expect(lookup).toContain(
    '[data-non-hand-action] [data-card="Elvish Spirit Guide"][data-action-types~="4"]',
  )
})

test('modal choices preserve order and repetitions without defaulting a missing index to zero', () => {
  expect(modalIndices({ index: 2 })).toEqual([2])
  expect(modalIndices({ indices: [0, 1, 0] })).toEqual([0, 1, 0])
  expect(() => modalIndices({ indices: [] })).toThrow('Unsupported')
  expect(() => modalIndices({ index: -1 })).toThrow('Unsupported')
})

test('a mode choice that needs several modes is recognised before any mode is chosen', () => {
  for (const label of [
    'Select modes',
    'Submit modes',
    'Submit modes (2)',
    'Continue without modes',
    'Continue with no mode',
  ]) {
    expect(label).toMatch(modeSubmitName)
  }
  expect('Mode 1').not.toMatch(modeSubmitName)
})
