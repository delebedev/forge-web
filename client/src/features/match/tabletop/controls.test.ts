import { expect, test } from 'bun:test'
import { combatBoard, midgameBoard } from '../catalogue/fixtures'
import type { BoardSnapshot } from '@engine/runtime/snapshot'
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
        prepend() {},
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

const words = (html: string) => html.replace('<small', ' <small').replace(/<[^>]*>/g, '')

function window(
  step: string,
  phaseName: string,
  options: {
    desktop?: boolean
    mine?: boolean
    playable?: boolean
    next?: string | undefined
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
    nextStepName: options.next,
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
    layout: options.desktop ? 'table' : 'reach',
    front: false,
    find: () => {
      throw new Error('no card selected')
    },
  })
  const button = byId('confirm')
  return {
    headline: words(byId('headline').innerHTML),
    button: words(button.innerHTML),
    tone: button.dataset['tone'],
    disabled: (button as HTMLButtonElement).disabled,
  }
}

const opponentSteps = [
  ['Upkeep', 'Beginning', 'Draw', 'upkeep', ''],
  ['Draw', 'Beginning', 'Main1', 'draw step', 'To main phase'],
  ['', 'Main1', 'BeginCombat', 'main phase', 'To combat'],
  ['BeginCombat', 'Combat', 'DeclareAttack', 'beginning of combat', 'To attackers'],
  ['DeclareAttack', 'Combat', 'DeclareBlock', 'combat, after attacks', 'To blockers'],
  ['DeclareBlock', 'Combat', 'CombatDamage', 'combat, before damage', 'To damage'],
  ['CombatDamage', 'Combat', 'EndCombat', 'combat, after damage', 'To end of combat'],
  ['EndCombat', 'Combat', 'Main2', 'end of combat', 'To main phase'],
  ['', 'Main2', 'End', 'second main phase', 'To end step'],
  ['End', 'Ending', 'Cleanup', 'end step', ''],
] as const

for (const [step, phaseName, next, moment, caption] of opponentSteps) {
  test(`a priority window at the opponent's ${step || phaseName} is the player's to answer`, () => {
    expect(window(step, phaseName, { next })).toMatchObject({
      headline: 'Opponent’s turn, Your priority, ' + moment,
      button: ('Pass ' + caption).trim(),
      tone: 'let',
      disabled: false,
    })
  })
}

const ownSteps = [
  ['', 'Main1', 'BeginCombat', 'Next To combat', 'go'],
  ['DeclareAttack', 'Combat', 'DeclareBlock', 'Next To blockers', 'go'],
  ['DeclareBlock', 'Combat', 'FirstStrikeDamage', 'Next To damage', 'fight'],
  ['FirstStrikeDamage', 'Combat', 'CombatDamage', 'Next To damage', 'fight'],
  ['', 'Main2', 'BeginCombat', 'Next To combat', 'go'],
  ['', 'Main2', 'End', 'End turn', 'go'],
  ['End', 'Ending', 'Cleanup', 'End turn', 'go'],
  // An engine that names no next step gets no direction.
  ['', 'Main1', '-', 'Pass', 'go'],
  ['DeclareBlock', 'Combat', undefined, 'Pass', 'go'],
] as const

for (const [step, phaseName, next, button, tone] of ownSteps) {
  test(`on the player's ${step || phaseName} with ${next} next the button reads ${button}`, () => {
    expect(window(step, phaseName, { mine: true, next })).toMatchObject({ button, tone })
  })
}

test('a playable card changes neither the word nor the colour', () => {
  const at = { mine: true, next: 'BeginCombat' }
  expect(window('', 'Main1', { ...at, playable: false })).toEqual(window('', 'Main1', at))
})

test('the combat strip marks where the fight stands and leaves with it', () => {
  const on = surface()
  const strip = on('fight')
  window('DeclareBlock', 'Combat', { mine: true, on })
  expect([strip.hidden, strip.dataset['at']]).toEqual([false, 'block'])
  window('FirstStrikeDamage', 'Combat', { mine: true, on })
  expect(strip.dataset['at']).toBe('damage')
  window('', 'Main2', { mine: true, on })
  expect(strip.hidden).toBe(true)
})

test('automatic play clears the previous action and leaves the turn in the compact heading', () => {
  const on = surface()
  window('DeclareBlock', 'Combat', { mine: true, next: 'CombatDamage', on })
  expect(window('CombatDamage', 'Combat', { mine: true, phase: 'watch', on })).toMatchObject({
    headline: 'Your turn',
    button: '',
    disabled: true,
  })
  expect(on('confirm').hidden).toBe(false)
  expect(window('End', 'Ending', { phase: 'watch', on })).toMatchObject({
    headline: 'Opponent’s turn',
    button: '',
    disabled: true,
  })
})

test('desktop waiting leaves the action area clear until the player has priority', () => {
  const on = surface()
  const desktop = { desktop: true, on }
  window('', 'Main1', { ...desktop, phase: 'watch' })
  expect(on('confirm').hidden).toBe(true)
  expect(on('headline').innerHTML).toBe('<span class="spoken">Opponent’s turn</span>')
  expect(window('', 'Main1', desktop)).toMatchObject({ button: 'Pass', disabled: false })
  expect(on('confirm').hidden).toBe(false)
  expect(on('headline').innerHTML).toBe('<span class="spoken">Your priority, main phase</span>')
  window('DeclareBlock', 'Combat', { ...desktop, phase: 'block' })
  expect(on('headline').innerHTML).toBe('<span class="spoken">Declare blockers</span>')
})

test('the compact replay heading shows whose turn it is', () => {
  const byId = surface()
  drawControls(byId, {
    scene: { ...project(midgameBoard(), 'watch', ''), readOnly: true },
    selected: null,
    looking: false,
    viewingBoard: false,
    layout: 'reach',
    front: false,
    find: () => {
      throw new Error('no card selected')
    },
  })
  expect(byId('confirm').hidden).toBe(true)
  expect(byId('headline').innerHTML).toBe('Your turn')
})

function declaring(selected: boolean, owed?: string) {
  const board = combatBoard()
  const row = board.prompt!.kind === 'attackers' ? board.prompt!.attackers[0]! : undefined
  const prompt = {
    ...board.prompt!,
    attackers: [{ ...row!, selected }],
    // A creature that has to attack and is not selected refuses the declaration.
    required: owed ? [{ attackerInstanceId: 999, name: owed, met: false, recipients: [] }] : [],
    canSubmit: !owed,
  }
  const scene = project(
    { ...board, nextStepName: 'EndCombat', prompt } as BoardSnapshot,
    turnDecision(board, 'play'),
    '',
  )
  const byId = surface()
  drawControls(byId, {
    scene,
    selected: null,
    looking: false,
    viewingBoard: false,
    layout: 'table',
    front: false,
    find: () => {
      throw new Error('no card selected')
    },
  })
  const text = (id: string) => (byId(id) as unknown as { textContent: string }).textContent
  const other = byId('decline') as unknown as { hidden: boolean }
  return {
    hint: text('hint'),
    primary: words(byId('confirm').innerHTML),
    tone: byId('confirm').dataset['tone'],
    other: other.hidden ? '' : text('decline'),
  }
}

test('declare attackers offers no attacks first and all attack beside it', () => {
  expect(declaring(false)).toEqual({
    hint: '',
    primary: 'No attacks',
    tone: 'let',
    other: 'All attack',
  })
})

test('with an attacker chosen the button counts the attack and leads to blockers', () => {
  expect(declaring(true)).toMatchObject({
    primary: 'Attack with 1 To blockers',
    tone: 'fight',
    other: 'Cancel attacks',
  })
})

test('a refused attack names the creature that still has to attack', () => {
  expect(declaring(true, 'Bloodrock Cyclops').hint).toBe('Bloodrock Cyclops must attack.')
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
