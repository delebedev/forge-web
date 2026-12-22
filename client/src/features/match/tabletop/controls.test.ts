import { expect, test } from 'bun:test'
import { midgameBoard } from '../catalogue/fixtures'
import type { ById } from './dom'
import { drawControls } from './controls'
import { project } from './projection'
import type { turnDecision } from './turns'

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
