import { expect, test } from 'bun:test'
import { combatBoard, midgameBoard } from '../catalogue/fixtures'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
import { mayAttack } from './attack-hint'
import type { ById } from './dom'
import { drawControls } from './controls'
import { project } from './projection'
import { turnDecision } from './turns'

// Just enough of an element for the controls to write their copy into.
function surface() {
  const elements = new Map<string, Record<string, unknown>>()
  const byId = (id: string) => {
    let el = elements.get(id)
    if (!el) {
      el = {
        textContent: '',
        innerHTML: '',
        hidden: false,
        disabled: false,
        dataset: {},
        classList: { toggle() {} },
        setAttribute() {},
        removeAttribute() {},
        toggleAttribute() {},
        querySelectorAll: () => [],
      }
      elements.set(id, el)
    }
    return el
  }
  return byId as unknown as ById
}

function window(
  step: string,
  phaseName: string,
  options: {
    mine?: boolean
    playable?: boolean
    phase?: ReturnType<typeof turnDecision>
    on?: ById
  } = {},
) {
  const base = midgameBoard()
  const board = {
    ...base,
    stack: [],
    targetArrows: [],
    stepName: step,
    phaseName,
    canPass: true,
    activeSeatId: options.mine ? base.viewerSeatId : base.opponent!.seatId,
    legalActions: options.playable === false ? [] : base.legalActions,
  }
  const scene = project(board, options.phase ?? 'priority', '')
  const byId = options.on ?? surface()
  drawControls(byId, {
    scene,
    selected: null,
    looking: false,
    viewingBoard: false,
    layout: 'wide',
    front: false,
    find: () => {
      throw new Error('no card selected')
    },
  })
  return {
    headline: byId('headline').textContent,
    hint: byId('hint').textContent,
    pass: byId('confirm') as unknown as { innerHTML: string; disabled: boolean },
  }
}

const opponentSteps = [
  ['Upkeep', 'Beginning', 'Opponent’s upkeep.'],
  ['Draw', 'Beginning', 'Opponent’s draw step.'],
  ['', 'Main1', 'Opponent’s main phase.'],
  ['BeginCombat', 'Combat', 'Opponent’s beginning of combat.'],
  ['DeclareAttack', 'Combat', 'Opponent’s combat, after attacks.'],
  ['DeclareBlock', 'Combat', 'Opponent’s combat, before damage.'],
  ['CombatDamage', 'Combat', 'Opponent’s combat, after damage.'],
  ['EndCombat', 'Combat', 'Opponent’s end of combat.'],
  ['', 'Main2', 'Opponent’s second main phase.'],
  ['End', 'Ending', 'Opponent’s end step.'],
] as const

for (const [step, phaseName, moment] of opponentSteps) {
  test(`a priority window at the opponent's ${step || phaseName} is the player's to answer`, () => {
    const shown = window(step, phaseName)
    expect(shown.headline).toBe('Your priority')
    expect(shown.hint).toBe(moment + ' Play a card, or pass to let them continue.')
    expect(shown.pass.innerHTML).toContain('Pass')
    expect(shown.pass.disabled).toBe(false)
  })
}

test("the opponent's end step with nothing to play still says the player must pass", () => {
  const shown = window('End', 'Ending', { playable: false })
  expect(shown.headline).toBe('Your priority')
  expect(shown.hint).toBe('Opponent’s end step. Pass to let them continue.')
})

test("the opponent's turn reads as theirs when the player holds no window", () => {
  expect(window('End', 'Ending', { phase: 'watch' }).headline).toBe('Opponent’s turn')
})

test("the player's own steps name the step as theirs", () => {
  expect(window('Upkeep', 'Beginning', { mine: true }).headline).toBe('Your upkeep')
  expect(window('Draw', 'Beginning', { mine: true }).headline).toBe('Your draw step')
  expect(window('', 'Main1', { mine: true }).headline).toBe('Your main phase')
  expect(window('BeginCombat', 'Combat', { mine: true }).headline).toBe('Begin combat')
  expect(window('End', 'Ending', { mine: true }).headline).toBe('Your end step')
})

test("a pass on the opponent's turn does not hold the priority caption", () => {
  const on = surface()
  expect(window('End', 'Ending', { on }).headline).toBe('Your priority')
  expect(window('End', 'Ending', { phase: 'watch', on }).headline).toBe('Opponent’s turn')
})

test("a pass on the player's own turn holds the caption while the board catches up", () => {
  const on = surface()
  expect(window('', 'Main1', { mine: true, on }).headline).toBe('Your main phase')
  expect(window('', 'Main1', { mine: true, phase: 'watch', on }).headline).toBe('Your main phase')
})

test('the first main phase names combat on the pass control when a creature could attack', () => {
  const shown = window('', 'Main1', { mine: true })
  expect(shown.hint).toBe('Tap or drag a highlighted card to play. Go to combat to attack.')
  expect(shown.pass.innerHTML).toContain('To combat')
  expect(window('', 'Main1', { mine: true, playable: false }).hint).toBe(
    'No cards to play. Go to combat to attack.',
  )
})

test('only the first main phase promises an attack, and only for a creature that is ready', () => {
  expect(window('', 'Main2', { mine: true }).pass.innerHTML).toContain('Pass')
  expect(window('', 'Main2', { mine: true }).hint).not.toContain('combat')
  expect(window('', 'Main1').hint).not.toContain('combat')
  const board = { ...midgameBoard(), phaseName: 'Main1', stack: [] } as BoardSnapshot
  const scene = project(board, 'priority', '')
  const creature = scene.blockers[0]!
  expect(mayAttack({ ...scene, myTurn: true }, creature)).toBe(true)
  expect(mayAttack({ ...scene, myTurn: true }, { ...creature, sick: true })).toBe(false)
  expect(mayAttack({ ...scene, myTurn: true }, { ...creature, tapped: true })).toBe(false)
})

function declaring(selected: boolean, owed?: string) {
  const board = combatBoard()
  const row = board.prompt!.kind === 'attackers' ? board.prompt!.attackers[0]! : undefined
  // A second creature that has to attack and is not selected refuses the declaration.
  const required = owed
    ? [{ ...row!, attackerInstanceId: 999, name: owed, selected: false, mustAttack: true }]
    : []
  const prompt = {
    ...board.prompt!,
    attackers: [{ ...row!, selected }, ...required],
    canSubmit: !owed,
  }
  const scene = project({ ...board, prompt } as BoardSnapshot, turnDecision(board, 'play'), '')
  const byId = surface()
  drawControls(byId, {
    scene,
    selected: null,
    looking: false,
    viewingBoard: false,
    layout: 'wide',
    front: false,
    find: () => {
      throw new Error('no card selected')
    },
  })
  const text = (id: string) => (byId(id) as unknown as { textContent: string }).textContent
  const other = byId('decline') as unknown as { hidden: boolean }
  return {
    hint: text('hint'),
    primary: (byId('confirm') as unknown as { innerHTML: string }).innerHTML.replace(
      /<[^>]*>/g,
      '',
    ),
    other: other.hidden ? '' : text('decline'),
  }
}

test('declare attackers says what to tap and offers more than No attacks', () => {
  expect(declaring(false)).toEqual({
    hint: 'Choose attackers, then confirm.',
    primary: 'No attacks',
    other: 'Select all',
  })
})

test('with an attacker chosen the window says how to change it and confirms the count', () => {
  const chosen = declaring(true)
  expect(chosen.hint).toBe('Select again to remove an attacker.')
  expect(chosen.other).toBe('Cancel attacks')
  expect(chosen.primary).toBe('Attack with 1')
})

test('a refused attack names the creature that still has to attack', () => {
  expect(declaring(true, 'Bloodrock Cyclops').hint).toContain('Bloodrock Cyclops')
})

test('a distributing ability says what choosing no targets gives up, until one is chosen', () => {
  const progress = (selected: number, distributes?: string) =>
    project(
      {
        ...midgameBoard(),
        prompt: {
          kind: 'targets',
          interactionKey: 5,
          message: 'Choose targets',
          canSubmit: true,
          candidates: [],
          targetGroups: [{ index: 1, min: 0, max: 4, selected }],
          abilityText: 'Distribute up to that many +1/+1 counters.',
          distributes,
        },
      },
      'target',
      '',
    ).targetProgress
  const none = 'Choosing none distributes no +1/+1 counters.'
  expect(progress(0, '+1/+1 counters')).toBe(
    `0 of up to 4 targets chosen. ${none} Distribute up to that many +1/+1 counters.`,
  )
  const chosen = progress(1, '+1/+1 counters')
  expect(chosen).toStartWith('1 of up to 4 targets chosen.')
  expect(chosen).toEndWith('Distribute up to that many +1/+1 counters.')
  expect(chosen).not.toContain('Choosing none')
  expect(progress(0)).not.toContain('Choosing none')
})

test('the attack that cannot be confirmed says why beside the button', () => {
  const board = combatBoard()
  if (board.prompt?.kind !== 'attackers') {
    throw new Error('expected an attack')
  }
  const id = board.prompt.attackers[0]!.attackerInstanceId
  board.prompt = {
    ...board.prompt,
    canSubmit: false,
    required: [{ attackerInstanceId: id, name: 'Raging Goblin', met: false, recipients: [] }],
  }
  const byId = surface()
  const scene = project(board, 'attack', '')
  drawControls(byId, {
    scene,
    selected: null,
    looking: false,
    viewingBoard: false,
    layout: 'wide',
    front: false,
    find: () => {
      throw new Error('no card selected')
    },
  })
  expect(byId('hint').textContent).toBe('Raging Goblin must attack.')
  expect(scene.requirements.get(id)).toEqual({
    met: false,
    text: 'must attack',
    label: 'Must attack',
  })
})
