import { expect, test } from 'bun:test'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import type { TablePeople } from '@features/match/people'
import { openingWaitText } from '@features/match/board/FriendOpeningWait'
import { thinkingTable } from '@features/match/board/TableNotices'
import { thinkingLabelOf } from '@features/match/board/opponent-thinking'
import { applyGsm, EMPTY_GAME_STATE } from '@engine/state/gre-accumulator'
import { GameLog } from '@engine/state/game-log'
import { ZoneType } from '@engine/generated/gre'
import { targetingBoard } from '../catalogue/fixtures'
import { createFixture } from '../catalogue/fixture-builder'
import { COMPUTER, tableBoard, tablePeople, tableTargetBoard } from '../catalogue/table-fixtures'
import {
  awayNotice,
  commanderNames,
  nameBinding,
  nameBoard,
  playerNames,
  turnText,
} from './player-names'
import { project } from './projection'
import { controllerText } from './reader'

const people = tablePeople()
const shown = { phase: 'shown', since: 0, still: false } as const

function named(board: BoardSnapshot, who: TablePeople | null = people) {
  const names = playerNames(board, who)
  return { names: names!, board: nameBoard(board, names) }
}

test('without a table the board is the very same object and its texts stay general', () => {
  const board = tableTargetBoard()
  expect(nameBoard(board, playerNames(board, null))).toBe(board)
  expect(turnText(board)).toBe('Muldrotha, the Gravetide’s turn')
  expect(turnText({ ...board, seatBoards: undefined })).toBe('Opponent’s turn')
})

test('people and computers go by the names the table gave them', () => {
  const { names } = named(tableBoard())
  expect([...names]).toEqual([
    [2, 'Ada'],
    [3, 'Bo'],
    [4, COMPUTER],
  ])
  expect(turnText(tableBoard({ active: 3 }), names)).toBe('Bo’s turn')
  expect(turnText(tableBoard({ active: 1 }), names)).toBe('Your turn')
})

test('the same Curse names each enchanted player without becoming a spell target', () => {
  const { board, names } = named(tableBoard())
  const curse = createFixture(200).card('Curse of Exhaustion', { type: 'Enchantment — Aura Curse' })
  for (const [seatId, name] of [
    [1, 'you'],
    [2, 'Ada'],
    [3, 'Bo'],
    [4, COMPUTER],
  ] as const) {
    const attachedTo = { kind: 'player' as const, seatId }
    const state = { ...board, battlefield: [{ ...curse, attachedTo }] }
    const scene = project(state, 'priority', '', 0, undefined, false, names)
    expect(scene.playerLinks).toEqual([
      { from: curse.instanceId, to: seatId, own: true, label: `Attached to ${name}` },
    ])
    expect(scene.links).toEqual([])
    expect(scene.ownSupports[0]?.attachedTo).toBeUndefined()
  }
})

test('the log and the targets name the players', () => {
  const { board } = named(tableTargetBoard())
  expect(board.gameLog?.map((entry) => entry.text)).toEqual([
    'Ada plays Forest.',
    `Grizzly Bears deals 2 damage to ${COMPUTER}.`,
    'Bo casts Shock.',
  ])
  expect(board.prompt?.kind === 'targets' && board.prompt.candidates.map((c) => c.name)).toEqual([
    'Ada',
    'Bo',
    COMPUTER,
  ])
})

test('the binding holds the very prompt the named board shows, or it takes no answer', () => {
  const snapshot = tableTargetBoard()
  const { board } = named(snapshot)
  const { prompt } = snapshot
  if (prompt?.kind !== 'targets') {
    throw new Error('the fixture asks for a target')
  }
  const binding = { kind: 'targets' as const, view: prompt, controls: null }
  expect(nameBinding(binding, snapshot, board)?.view === board.prompt).toBe(true)
  expect(nameBinding(binding, snapshot, snapshot)).toBe(binding)
  // A binding for an earlier prompt must not become this one's.
  const stale = { ...binding, view: { ...prompt } }
  expect(nameBinding(stale, snapshot, board)).toBe(stale)
})

test('a spell on the stack says whose it is and whom it aims at', () => {
  const { board, names } = named(tableTargetBoard())
  const [spell] = project(board, 'target', '', 0, undefined, false, names).stack
  expect(spell).toMatchObject({ player: 'Bo', seat: undefined })
  expect(spell?.caption).toContain('Ada')
  const [plain] = project(tableTargetBoard(), 'target', '').stack
  expect(plain).toMatchObject({ seat: 'Seat 3', player: undefined })
})

test('a creature that must attack a person says their name in full', () => {
  const board: BoardSnapshot = {
    ...tableBoard(),
    prompt: {
      kind: 'attackers',
      interactionKey: 1,
      message: '',
      canSubmit: false,
      attackers: [],
      required: [
        {
          attackerInstanceId: 100,
          name: 'Ox',
          met: false,
          recipients: [{ seatId: 2, name: 'Seat 2' }],
        },
      ],
    },
  }
  const who = { ...people, names: new Map([...people.names, [2, 'Ada, again']]) }
  const { names, board: shown } = named(board, who)
  const scene = project(shown, 'attack', '', 0, undefined, false, names)
  expect(scene.refusal).toBe('Ox must attack Ada, again.')
  expect(scene.requirements.get(100)?.label).toBe('Attack Ada, again')
})

test('a card offered from another hand says whose hand', () => {
  const board = tableBoard()
  const { card, action: offer } = createFixture(3000)
  const held = { ...card('Shock'), controllerSeatId: 3 }
  const action = { ...offer('Shock', { card: held }), zoneType: ZoneType.Hand }
  const offered = { ...board, nonHandActionCards: [{ action, card: held }] }
  const zones = (names?: ReadonlyMap<number, string>) =>
    project(offered, 'priority', '', 0, undefined, false, names).outside.map((c) => c.zone)
  expect(zones(named(board).names)).toContain('Bo’s hand')
  expect(zones()).toContain('Opponent hand')
})

test('every line the game log writes about a player gets the name', () => {
  const start = applyGsm(EMPTY_GAME_STATE, {
    type: 1,
    gameStateId: 1,
    players: [1, 2, 3, 4].map((seat) => ({ systemSeatNumber: seat, lifeTotal: 40 })),
    gameObjects: [{ instanceId: 100, grpId: 900, visibility: 1 }],
    zones: [
      { zoneId: 11, type: ZoneType.Graveyard, ownerSeatId: 3 },
      { zoneId: 12, type: ZoneType.Hand, ownerSeatId: 3 },
    ],
    turnInfo: { turnNumber: 1 },
  })
  const next = applyGsm(start, {
    gameStateId: 2,
    players: [{ systemSeatNumber: 2, lifeTotal: 38 }],
    annotations: [
      {
        type: [73],
        affectorId: 3,
        affectedIds: [100],
        details: [{ key: 'actionType', valueInt32: [1] }],
      },
      {
        type: [3],
        affectorId: 100,
        affectedIds: [2],
        details: [{ key: 'damage', valueInt32: [2] }],
      },
      {
        type: [1],
        affectedIds: [100],
        details: [
          { key: 'zone_src', valueInt32: [11] },
          { key: 'zone_dest', valueInt32: [12] },
          { key: 'category', valueString: ['Return'] },
        ],
      },
    ],
  })
  const log = new GameLog()
  log.append(start, next, false)
  const gameLog = log.snapshot(new Map([[900, { grpId: 900, name: 'Shock' }]]))
  expect(gameLog.map((entry) => entry.text).join()).toContain('Seat 3')
  expect(named({ ...tableBoard(), gameLog }).board.gameLog?.map((entry) => entry.text)).toEqual([
    'Bo casts Shock.',
    'Shock deals 2 damage to Ada.',
    'Bo puts Shock into their hand.',
    'Ada loses 2 life (40 → 38).',
  ])
})

test('the log leaves the viewer and card names alone', () => {
  const texts = ['You cast Opponent Seat 2.', 'Seat 20 deals 1 damage to Seat 2 Relic.']
  const board = { ...tableBoard(), gameLog: texts.map((text, id) => ({ id, turn: 1, text })) }
  expect(named(board).board.gameLog?.map((entry) => entry.text)).toEqual(texts)
})

test('at a table of two the one other person replaces the opponent', () => {
  const { board, names } = named(targetingBoard())
  expect(turnText({ ...board, activeSeatId: 2 }, names)).toBe('Ada’s turn')
  expect(board.prompt?.kind === 'targets' && board.prompt.candidates.map((c) => c.name)).toEqual([
    'Raging Goblin',
    'You',
    'Ada',
  ])
})

test('the away notice names people still in the game', () => {
  expect(awayNotice(tableBoard(), people)).toBeNull()
  expect(awayNotice(tableBoard(), tablePeople({ away: [2] }))).toBe(
    'Ada is away. The game will wait for them.',
  )
  expect(awayNotice(tableBoard(), tablePeople({ away: [2, 3] }))).toBe(
    'Ada and Bo are away. The game will wait for them.',
  )
  expect(awayNotice(tableBoard({ out: [2] }), tablePeople({ away: [2] }))).toBeNull()
  // Only Ada is left to act.
  expect(awayNotice(tableBoard({ out: [3, 4] }), tablePeople({ away: [2] }))).toBe(
    'Ada is away. The game waits for them.',
  )
  // The table waits for the viewer, not for Ada.
  expect(awayNotice({ ...tableBoard(), canPass: true }, tablePeople({ away: [2] }))).toBe(
    'Ada is away.',
  )
  const moving = { ...tableBoard({ out: [3, 4] }), presentation: { lagging: true, seq: 1 } }
  expect(awayNotice(moving as BoardSnapshot, tablePeople({ away: [2] }))).toBe('Ada is away.')
})

test('a wait names a player only when one other is left', () => {
  const label = (board: BoardSnapshot) =>
    thinkingLabelOf(shown, thinkingTable(board, named(board).names))
  expect(label(tableBoard())).toBe('An opponent is thinking')
  expect(label(tableBoard({ out: [3, 4] }))).toBe('Ada is thinking')
})

test('the opening wait reads right for one, two and three others', () => {
  expect(openingWaitText(false, ['Ada'])).toEqual({
    heading: 'Ada is choosing their opening hand',
    detail: 'You choose yours next.',
  })
  for (const others of [
    ['Ada', 'Bo'],
    ['Ada', 'Bo', 'Cleo'],
  ]) {
    expect(openingWaitText(true, others)).toEqual({
      heading: 'The other players are choosing their opening hands',
      detail: 'The game starts when everyone is done.',
    })
  }
})

test('a watched game calls every player, the near one too, by their commander', () => {
  for (const active of [1, 3]) {
    const board = tableBoard({ active })
    const names = commanderNames(board)
    const scene = project(nameBoard(board, names), 'watch', '', 0, undefined, true, names)
    expect([...names.values()]).toEqual(['Atraxa', 'Kraum', 'Muldrotha', 'Tymna the Weaver'])
    expect(scene.viewerName).toBe('Atraxa')
    expect(JSON.stringify([scene.rival, scene.piles, scene.stack])).not.toMatch(
      /\b(You|Your|Opponent|Near side|Far side)\b/,
    )
  }
})

test('a watched game counts the near hand it leaves out, and a match counts the cards it shows', () => {
  const board = tableBoard()
  const dealt = { ...board, hand: [], viewer: { ...board.viewer, handCount: 5 } }
  const watched = commanderNames(dealt)
  expect(project(dealt, 'watch', '', 0, undefined, true, watched).ownHandCount).toBe(5)
  expect(project(board, 'priority', '', 0).ownHandCount).toBe(board.hand.length)
})

test('an attachment on a watched board names the near player, who is "You" in a match', () => {
  const near = { mine: true, controller: 1 }
  expect(controllerText(near, new Map([[1, 'Cloud']]))).toBe('Cloud controls')
  expect(controllerText(near, new Map([[2, 'Ada']]))).toBe('You control')
  expect(controllerText(near)).toBe('You control')
  expect(controllerText({ mine: false, controller: 2 })).toBe('Opponent controls')
})

test('compact plate labels distinguish commanders with the same short name', () => {
  const board = tableBoard({ out: [2] })
  const seatBoards = board.seatBoards!.map((seat) => {
    if (seat.player.seatId === 2) {
      return { ...seat, commanderNames: ["Atraxa, Praetors' Voice"] }
    }
    if (seat.player.seatId === 3) {
      return { ...seat, commanderNames: ['Atraxa, Grand Unifier'] }
    }
    return seat
  })
  const scene = project({ ...board, seatBoards }, 'priority', '')
  expect(scene.seats.map((s) => s.compactName)).toEqual([
    'You',
    'Seat 2',
    'Seat 3',
    'Tymna the Weaver',
  ])
})

test('a teammate shares the turn while keeping a separate seat and decision', () => {
  const board = tableBoard({ active: 2 })
  const seatBoards = board.seatBoards!.map((s) => ({
    ...s,
    player: { ...s.player, teamId: s.player.seatId <= 2 ? 1 : 2 },
  }))
  const paired = { ...board, seatBoards }
  const scene = project(paired, 'priority', '')
  expect(scene.allies).toEqual([2])
  expect(scene.myTurn).toBe(true)
  expect(scene.turnTitle).toBe('Our turn')
  expect(turnText({ ...paired, activeSeatId: 4 })).toBe('Their turn')
  expect(project(board, 'priority', '').allies).toEqual([])
})

test('solo team play distinguishes computer opponents with the same short commander name', () => {
  const fixture = tableTargetBoard()
  const seatBoards = fixture.seatBoards!.map((seat) => {
    const { seatId } = seat.player
    return {
      ...seat,
      player: { ...seat.player, teamId: seatId <= 2 ? 1 : 2 },
      commanderNames:
        seatId === 3
          ? ["Atraxa, Praetors' Voice"]
          : seatId === 4
            ? ['Atraxa, Grand Unifier']
            : seat.commanderNames,
    }
  })
  const { board, names } = named({ ...fixture, seatBoards }, null)
  expect(board.gameLog?.map((entry) => entry.text)).toEqual([
    'Kraum plays Forest.',
    'Grizzly Bears deals 2 damage to Seat 4.',
    'Seat 3 casts Shock.',
  ])
  const scene = project(board, 'target', '', 0, undefined, false, names)
  expect(scene.seats.map((seat) => seat.compactName)).toEqual(['You', 'Kraum', 'Seat 3', 'Seat 4'])
})

test('both other heroes share the turn and the archenemy plays alone', () => {
  const board = tableBoard({ active: 3 })
  const seatBoards = board.seatBoards!.map((s) => ({
    ...s,
    player: { ...s.player, teamId: s.player.seatId === 4 ? 2 : 1 },
  }))
  const heroes = { ...board, seatBoards }
  const scene = project(heroes, 'priority', '')
  expect(scene.allies).toEqual([2, 3])
  expect(scene.myTurn).toBe(true)
  expect(scene.turnTitle).toBe('Our turn')
  const boss = project({ ...heroes, activeSeatId: 4 }, 'priority', '')
  expect(boss.myTurn).toBe(false)
  expect(boss.turnTitle).toBe('Archenemy’s turn')
})
