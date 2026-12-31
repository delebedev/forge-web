import { seatMarkers } from '@engine/state/seat-state'
/** A private table of four: Ada and Bo are people, the last player is the computer. The viewer is player 1. */
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { PromptView } from '@engine/state/gre-prompt-types'
import type { TablePeople } from '@features/match/people'
import { targetingInstruction } from '@engine/runtime/prompts/targeting'
import {
  AnnotationType,
  GameObjectType,
  GameStateType,
  Phase,
  Visibility,
  ZoneType,
} from '@engine/generated/gre'
import { applyGsm, EMPTY_GAME_STATE } from '@engine/state/gre-accumulator'
import { buildBoardProjection } from '@engine/state/gre-projection'
import type { CardMeta } from '@engine/state/gre-view-types'
import { createFixture } from './fixture-builder'
import { openingHandBoard } from './fixtures'

const SEATS = [1, 2, 3, 4]
export const COMPUTER = 'Tymna'

const META = new Map<number, CardMeta>([
  [701, { grpId: 701, name: "Atraxa, Praetors' Voice", types: 'Creature' }],
  [702, { grpId: 702, name: "Kraum, Ludevic's Opus", types: 'Creature' }],
  [703, { grpId: 703, name: 'Muldrotha, the Gravetide', types: 'Creature' }],
  [704, { grpId: 704, name: 'Tymna the Weaver', types: 'Creature' }],
  [500, { grpId: 500, name: 'Grizzly Bears', types: 'Creature', power: '2', toughness: '2' }],
])

export function tablePeople(options: { away?: number[]; computer?: number[] } = {}): TablePeople {
  const computers = new Set(options.computer ?? [4])
  const names = new Map([
    [1, 'Denny'],
    [2, 'Ada'],
    [3, 'Bo'],
    [4, computers.has(4) ? COMPUTER : 'Cleo'],
  ])
  return { names, computers, away: new Set(options.away) }
}

export function tableBoard(
  options: { active?: number; out?: number[]; phase?: Phase } = {},
): BoardSnapshot {
  const { active = 3, out = [], phase = Phase.Main1 } = options
  const state = applyGsm(EMPTY_GAME_STATE, {
    gameStateId: 20,
    type: GameStateType.Full,
    turnInfo: { turnNumber: 9, phase, activePlayer: active, priorityPlayer: active },
    persistentAnnotations: SEATS.map((seat) => ({
      id: 1000 + seat,
      type: [AnnotationType.Designation],
      affectorId: seat,
      affectedIds: [seat],
      details: [
        { key: 'DesignationType', valueInt32: [1] },
        { key: 'grpid', valueInt32: [700 + seat] },
      ],
    })),
    players: SEATS.map((seat) => ({
      systemSeatNumber: seat,
      teamId: seat,
      lifeTotal: 41 - seat,
      status: out.includes(seat) ? 2 : 1,
    })),
    zones: [
      {
        zoneId: 28,
        type: ZoneType.Battlefield,
        objectInstanceIds: SEATS.filter((s) => !out.includes(s)).map((s) => 100 + s),
      },
      {
        zoneId: 26,
        type: ZoneType.Command,
        objectInstanceIds: SEATS.map((seat) => 300 + seat),
      },
    ],
    gameObjects: SEATS.flatMap((seat) => [
      {
        instanceId: 100 + seat,
        grpId: 500,
        type: GameObjectType.Card,
        zoneId: 28,
        ownerSeatId: seat,
        controllerSeatId: seat,
        visibility: Visibility.Public,
      },
      {
        instanceId: 300 + seat,
        grpId: 700 + seat,
        type: GameObjectType.Card,
        zoneId: 26,
        ownerSeatId: seat,
        controllerSeatId: seat,
        visibility: Visibility.Public,
      },
    ]),
  })
  return {
    ...createFixture().board(),
    ...buildBoardProjection(state, META, false),
    turnNumber: 9,
    phaseName: phase === Phase.Combat ? 'Combat' : 'Main1',
    stepName: phase === Phase.Combat ? 'DeclareAttack' : '-',
    nextStepName: phase === Phase.Combat ? 'DeclareBlock' : 'BeginCombat',
    activeSeatId: active,
    prioritySeatId: active,
    decisionSeatId: active,
    legalActions: [],
    canPass: false,
    gameLog: [
      { id: 0, turn: 8, text: 'Seat 2 plays Forest.' },
      { id: 1, turn: 8, text: 'Grizzly Bears deals 2 damage to seat 4.' },
      { id: 2, turn: 9, text: 'Seat 3 casts Shock.' },
    ],
  }
}

/** Bo's spell on the stack aims at Ada, and the viewer picks a target for their own. */
export function tableTargetBoard(target: 'seats' | 'spell' | 'creature' = 'seats'): BoardSnapshot {
  const board = tableBoard()
  const { card } = createFixture(2000)
  const shock = { ...card('Shock', { mana: '{R}', type: 'Instant' }), controllerSeatId: 3 }
  const view: Extract<PromptView, { kind: 'targets' }> = {
    interactionKey: 1,
    kind: 'targets',
    message: 'SelectTargetsReq',
    source: { instanceId: 9000, name: target === 'spell' ? 'Counterspell' : 'Lightning Bolt' },
    targetGroups: [{ index: 1, min: 1, max: 1, selected: 0 }],
    candidates: (target === 'seats'
      ? [2, 3, 4]
      : [target === 'spell' ? shock.instanceId : 104]
    ).map((id) => ({
      targetInstanceId: id,
      isPlayer: target === 'seats',
      targetIdx: 0,
      legalAction: 1,
      name: target === 'seats' ? 'Seat ' + id : target === 'spell' ? shock.name : 'Grizzly Bears',
      grpId: 0,
      selected: false,
    })),
    canSubmit: false,
    waiting: false,
  }
  return {
    ...board,
    stack: [shock],
    stackCount: 1,
    targetArrows: [{ id: 'shock', from: String(shock.instanceId), to: '2', kind: 'targetSpec' }],
    prompt: { ...view, instruction: targetingInstruction(view) },
  }
}

/** Everybody still has to answer for their opening hand. */
export function tableOpeningBoard(): BoardSnapshot {
  const table = tableBoard()
  const opening = openingHandBoard()
  const seatBoards = table.seatBoards!.map((seat) => ({
    ...seat,
    battlefield: [],
    player: { ...seat.player, isActive: false, handCount: 7, lifeTotal: 40 },
  }))
  return { ...opening, seatBoards, opponent: seatBoards[1]!.player, prompt: null, gameLog: [] }
}

/** The game is over and Ada has won it. */
export function tableResultBoard(viewerWon = false): BoardSnapshot {
  const winner = viewerWon ? 1 : 2
  return {
    ...tableBoard({ active: winner, out: SEATS.filter((seat) => seat !== winner) }),
    currentGameType: 'commander',
    gameOver: true,
    outcome: {
      resultType: 3,
      reason: 1,
      winningTeamId: winner,
      viewerTeamId: 1,
      viewerResult: viewerWon ? 'win' : 'loss',
      title: viewerWon ? 'Victory' : 'Defeat',
      detail: '',
    },
  }
}

/** A commander reached the limit against every opponent. */
export function commanderFinishBoard(): BoardSnapshot {
  const board = tableResultBoard(true)
  const markers = seatMarkers(
    [],
    META,
    [31, 26, 28].map((damage, index) => ({
      commanderSeatId: 1,
      grpId: 701,
      recipientSeatId: index + 2,
      damage,
    })),
    SEATS,
  )
  const seatBoards = board.seatBoards!.map((seat) => ({
    ...seat,
    player: { ...seat.player, markers: markers.get(seat.player.seatId) },
  }))
  return { ...board, currentGameType: 'commander', seatBoards, opponent: seatBoards[1]!.player }
}
