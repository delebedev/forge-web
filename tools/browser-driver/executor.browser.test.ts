import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { chromium, type Browser, type Locator, type Page } from '@playwright/test'
import { answerOne } from '../../e2e/support/engine-match.ts'
import { DriverFailure, executeProposal } from './executor.ts'
import { launchInput, retireActiveMatch } from './run.ts'
import { driveMatch, requestBrowserAdvice } from './runner.ts'
import type { CopilotProposal, DecisionHorizon } from './types.ts'

let browser: Browser

before(async () => {
  browser = await chromium.launch({ channel: 'chromium', headless: true })
})
after(async () => {
  await browser.close()
})

async function fixture(markup: string, horizon: DecisionHorizon): Promise<Page> {
  const page = await browser.newPage()
  await page.setContent(`<main data-board>${markup}</main>`)
  await page.evaluate((initial) => {
    const runtime = { matchId: 'match-1', horizon: initial, clicks: [] as string[] }
    Object.assign(window, {
      fixtureRuntime: runtime,
      __greState: () => ({
        matchId: runtime.matchId,
        horizon: runtime.horizon,
        prompt: { kind: runtime.horizon.kind },
        gameOver: false,
        outcome: null,
      }),
    })
    for (const button of document.querySelectorAll('button')) {
      button.addEventListener('click', () => runtime.clicks.push(button.id))
    }
  }, horizon)
  return page
}

const actionHorizon: DecisionHorizon = {
  kind: 'actions',
  promptKey: '8:11',
  gameStateId: 8,
  respId: 11,
}

function proposal(input: Partial<CopilotProposal>): CopilotProposal {
  return {
    intent: 'pass',
    promptType: 'ActionsAvailableReq_695e',
    seat: 1,
    promptKey: actionHorizon.promptKey,
    gameStateId: actionHorizon.gameStateId,
    respId: actionHorizon.respId,
    targets: [],
    targetGroups: {},
    blocks: [],
    modalGrpIds: [],
    manaTypes: [],
    distribution: [],
    combatDamageAssignments: [],
    groupAssignments: [],
    responseIds: [],
    ...input,
  }
}

void test('performs an ordinary card action by instance and action identities', async () => {
  const page = await fixture(
    `
    <button id="right" data-card="localized name" data-instance-id="42" data-action-tuples="1:0 1:ability:700 1:0:700">card</button>
    <button id="wrong" data-card="desired text" data-instance-id="43" data-action-tuples="1:0 1:ability:700 1:0:700">card</button>
  `,
    actionHorizon,
  )

  const result = await executeProposal(
    page,
    proposal({
      intent: 'cast',
      card: { instanceId: 42, kind: 'card', name: 'Different server name' },
      abilityGrpId: 700,
    }),
    { matchId: 'match-1', horizon: actionHorizon },
  )

  assert.deepEqual(
    result.actions.map((action) => action.control),
    ['card-action:42:1'],
  )
  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    ['right'],
  )
  await page.close()
})

// The board's own prompt says Choose none; the list for cards outside it says Done.
for (const label of ['Choose none', 'Done']) {
  void test(`submits an optional target prompt with no targets chosen (${label})`, async () => {
    const horizon: DecisionHorizon = {
      kind: 'targets',
      promptKey: '9:20',
      gameStateId: 9,
      respId: 20,
    }
    const page = await fixture(
      `<section data-prompt="targets">
      <button id="cancel">Cancel</button>
      <button id="none">${label}</button>
    </section>`,
      horizon,
    )

    await executeProposal(
      page,
      proposal({
        intent: 'submit_targets',
        promptKey: horizon.promptKey,
        gameStateId: horizon.gameStateId,
        respId: horizon.respId,
      }),
      { matchId: 'match-1', horizon },
    )

    assert.deepEqual(
      await page.evaluate(
        () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
      ),
      ['none'],
    )
    await page.close()
  })
}

void test('pays an optional cost when the advice is to tap automatically', async () => {
  const horizon: DecisionHorizon = {
    kind: 'payCosts',
    promptKey: '9:20',
    gameStateId: 9,
    respId: 20,
  }
  const page = await fixture(
    `<section data-prompt="payCosts">
      <button id="decline">Don’t pay</button>
      <button id="pay">Pay {2}</button>
    </section>`,
    horizon,
  )

  await executeProposal(
    page,
    proposal({
      intent: 'auto_tap',
      promptKey: horizon.promptKey,
      gameStateId: horizon.gameStateId,
      respId: horizon.respId,
    }),
    { matchId: 'match-1', horizon },
  )

  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    ['pay'],
  )
  await page.close()
})

void test('applies one pending blocker from a complete multi-block proposal', async () => {
  const horizon: DecisionHorizon = {
    kind: 'blockers',
    promptKey: '9:20',
    gameStateId: 9,
    respId: 20,
  }
  const page = await fixture(
    `<section data-prompt="blockers">
      <button id="selected" data-piece="blocker" data-instance-id="100" data-blocking="200" aria-pressed="true">Block A</button>
      <button id="source" data-piece="blocker" data-instance-id="101" aria-pressed="false">Block B</button>
      <button id="pending" data-piece="attacker" data-instance-id="201" aria-pressed="false">Attacker</button>
      <button id="submit">Confirm</button>
    </section>`,
    horizon,
  )

  const result = await executeProposal(
    page,
    proposal({
      intent: 'block',
      promptKey: horizon.promptKey,
      gameStateId: horizon.gameStateId,
      respId: horizon.respId,
      blocks: [
        {
          blocker: { instanceId: 100, kind: 'card' },
          attacker: { instanceId: 200, kind: 'card' },
        },
        {
          blocker: { instanceId: 101, kind: 'card' },
          attacker: { instanceId: 201, kind: 'card' },
        },
      ],
    }),
    { matchId: 'match-1', horizon },
  )

  assert.deepEqual(
    result.actions.map((action) => action.control),
    ['blocker:101', 'block:101:201'],
  )
  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    ['source', 'pending'],
  )
  await page.close()
})

void test('applies one pending attacker from a complete multi-attack proposal', async () => {
  const horizon: DecisionHorizon = {
    kind: 'attackers',
    promptKey: '9:19',
    gameStateId: 9,
    respId: 19,
  }
  const page = await fixture(
    `<section data-prompt="attackers">
      <button id="selected" data-option-index="0" data-instance-id="100" data-recipient="1:0:2:0" aria-pressed="true">Attack A</button>
      <button id="pending" data-option-index="1" data-instance-id="101" data-recipient="1:0:2:0" aria-pressed="false">Attack B</button>
      <button id="submit">Submit attackers</button>
    </section>`,
    horizon,
  )

  const result = await executeProposal(
    page,
    proposal({
      intent: 'attack',
      promptKey: horizon.promptKey,
      gameStateId: horizon.gameStateId,
      respId: horizon.respId,
      targets: [
        { instanceId: 100, kind: 'card' },
        { instanceId: 101, kind: 'card' },
      ],
    }),
    { matchId: 'match-1', horizon },
  )

  assert.deepEqual(
    result.actions.map((action) => action.control),
    ['attack:101'],
  )
  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    ['pending'],
  )
  await page.close()
})

void test('attacks the opposing player when an attacker can also attack a planeswalker', async () => {
  const horizon: DecisionHorizon = {
    kind: 'attackers',
    promptKey: '9:19',
    gameStateId: 9,
    respId: 19,
  }
  const page = await fixture(
    `<section data-prompt="attackers">
      <button id="attacker" data-instance-id="703" data-defenders="multiple" data-recipient="1:0:2:0">Attacker</button>
      <button id="player" data-player="opponent">Opponent</button>
      <button id="planeswalker" data-instance-id="900">Planeswalker</button>
    </section>`,
    horizon,
  )

  const result = await executeProposal(
    page,
    proposal({
      intent: 'attack',
      promptKey: horizon.promptKey,
      gameStateId: horizon.gameStateId,
      respId: horizon.respId,
      targets: [{ instanceId: 703, kind: 'card' }],
    }),
    { matchId: 'match-1', horizon },
  )

  assert.deepEqual(
    result.actions.map((action) => action.control),
    ['attack:703', 'defender:2'],
  )
  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    ['attacker', 'player'],
  )
  await page.close()
})

void test('a hidden exact action fails without clicking a visible alternative control', async () => {
  const page = await fixture(
    `
    <button hidden id="required" data-card="Card" data-instance-id="42" data-action-tuples="1:1:700">required alternative</button>
    <button id="base" data-card="Card" data-instance-id="42" data-action-tuples="1:0:700">base cast</button>
    <button id="other" data-card="Card" data-instance-id="42" data-action-tuples="1:1:701">other alternative</button>
  `,
    actionHorizon,
  )

  await assert.rejects(
    executeProposal(
      page,
      proposal({
        intent: 'cast_mdfc',
        card: { instanceId: 42, kind: 'card' },
        abilityGrpId: 700,
        alternativeGrpId: 900,
      }),
      { matchId: 'match-1', horizon: actionHorizon },
    ),
    (error: unknown) => error instanceof DriverFailure && error.classification === 'ui_missing',
  )
  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    [],
  )
  await page.close()
})

void test('automatic trigger ordering is one action, without a second submission', async () => {
  const horizon: DecisionHorizon = {
    kind: 'selectN',
    promptKey: '9:12',
    gameStateId: 9,
    respId: 12,
  }
  const page = await fixture(
    '<section data-prompt="selectN"><button>Let the game order them</button><button disabled>Done</button></section>',
    horizon,
  )
  const result = await executeProposal(
    page,
    proposal({
      intent: 'select_n',
      promptType: 'SelectNreq',
      promptKey: '9:12',
      gameStateId: 9,
      respId: 12,
      targets: [],
      responseIds: [0],
    }),
    { matchId: 'match-1', horizon },
  )
  assert.deepEqual(
    result.actions.map((action) => action.observed),
    ['Let the game order them'],
  )
  await page.close()
})

void test('completes a local multi-selection before submitting the prompt', async () => {
  const promptHorizon: DecisionHorizon = {
    kind: 'selectN',
    promptKey: '9:12',
    gameStateId: 9,
    respId: 12,
  }
  const page = await fixture(
    `
    <section data-prompt="selectN">
      <button id="first" data-choice-id="101" data-instance-id="101">first</button>
      <button id="second" data-choice-id="102" data-instance-id="102">second</button>
      <button id="submit" data-selection-submit>Discard</button>
    </section>
  `,
    promptHorizon,
  )
  await page.locator('#submit').evaluate((button) =>
    button.addEventListener('click', () => {
      const runtime = (window as never as { fixtureRuntime: { horizon: DecisionHorizon } })
        .fixtureRuntime
      runtime.horizon = { kind: 'actions', promptKey: '10:13', gameStateId: 10, respId: 13 }
    }),
  )

  const result = await executeProposal(
    page,
    proposal({
      intent: 'select_n',
      promptType: 'SelectNreq',
      promptKey: '9:12',
      gameStateId: 9,
      respId: 12,
      targets: [
        { instanceId: 101, kind: 'card' },
        { instanceId: 102, kind: 'card' },
      ],
      responseIds: [101, 102],
    }),
    { matchId: 'match-1', horizon: promptHorizon },
  )

  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    ['first', 'second', 'submit'],
  )
  assert.equal(result.actions.at(-1)?.control, 'selection-submit')
  await page.close()
})

void test('a sacrifice cost uses the selection control instead of the payment label', async () => {
  const horizon: DecisionHorizon = {
    kind: 'selectN',
    promptKey: '9:12',
    gameStateId: 9,
    respId: 12,
  }
  const page = await fixture(
    `<section data-prompt="selectN">
       <button id="permanent" data-instance-id="101">Token</button>
       <button id="submit" data-selection-submit>Sacrifice</button>
     </section>`,
    horizon,
  )
  const result = await executeProposal(
    page,
    proposal({
      intent: 'pay_cost',
      promptType: 'SelectNreq',
      promptKey: '9:12',
      gameStateId: 9,
      respId: 12,
      targets: [{ instanceId: 101, kind: 'card' }],
      responseIds: [101],
    }),
    { matchId: 'match-1', horizon },
  )
  assert.equal(result.actions.at(-1)?.control, 'selection-submit')
  await page.close()
})

for (const [label, picks] of [
  ['Take Lesson', [101]],
  ['Do neither', []],
] as const) {
  void test(`answers Learn with ${label}`, async () => {
    const learnHorizon: DecisionHorizon = {
      kind: 'selectN',
      promptKey: '9:12',
      gameStateId: 9,
      respId: 12,
    }
    const page = await fixture(
      `<section data-prompt="selectN">
      <button id="lesson" data-choice-id="101">Environmental Sciences · Take Lesson</button>
      <button id="submit" data-selection-submit>${label}</button>
    </section>`,
      learnHorizon,
    )
    await executeProposal(
      page,
      proposal({
        intent: 'select_n',
        promptType: 'SelectNreq',
        promptKey: '9:12',
        gameStateId: 9,
        respId: 12,
        targets: picks.map((instanceId) => ({ instanceId, kind: 'card' })),
        responseIds: [...picks],
      }),
      { matchId: 'match-1', horizon: learnHorizon },
    )
    assert.deepEqual(
      await page.evaluate(
        () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
      ),
      [...picks.map(() => 'lesson'), 'submit'],
    )
    await page.close()
  })
}

for (const label of ['Cancel', 'Don’t pay']) {
  void test(`a cancelled payment presses ${label}`, async () => {
    const page = await fixture(
      `<section data-prompt="payment"><button>${label}</button><button>Pay {4}</button></section>`,
      actionHorizon,
    )
    const result = await executeProposal(page, proposal({ intent: 'cancel' }), {
      matchId: 'match-1',
      horizon: actionHorizon,
    })
    assert.deepEqual(
      result.actions.map((action) => action.observed),
      [label],
    )
    await page.close()
  })
}

void test('a click counts when the page is busy right after it', async () => {
  const page = await fixture(
    '<section data-prompt="actions"><button id="pass" data-prompt-action="pass">Pass</button></section>',
    actionHorizon,
  )
  await page.locator('#pass').evaluate((button) =>
    button.addEventListener('click', () => {
      const until = performance.now() + 3_000
      while (performance.now() < until) {
        // Busy.
      }
    }),
  )
  const result = await executeProposal(page, proposal({}), {
    matchId: 'match-1',
    horizon: actionHorizon,
  })
  assert.equal(result.actions.length, 1)
  await page.close()
})

const targetsHorizon: DecisionHorizon = {
  kind: 'targets',
  promptKey: '9:12',
  gameStateId: 9,
  respId: 12,
}

for (const { seats, target } of [
  { seats: [2], target: 2 },
  { seats: [2, 3, 4], target: 4 },
]) {
  for (const intent of ['target', 'untarget'] as const) {
    void test(`${intent} seat ${target} through its player button in the requested target group`, async () => {
      const plates = seats.map(
        (seat) => `<button id="seat-${seat}" class="possible" data-player-seat="${seat}"
          data-target-index="1" aria-pressed="${intent === 'untarget' && seat === target}">Seat ${seat}</button>`,
      )
      const page = await fixture(
        `<section data-prompt="targets">
          <button id="other-group" class="possible" data-player-seat="${target}" data-target-index="0">Other group</button>
          ${plates.join('')}
        </section>`,
        targetsHorizon,
      )
      const result = await executeProposal(
        page,
        proposal({
          intent,
          promptType: 'SelectTargetsReq_695e',
          promptKey: targetsHorizon.promptKey,
          gameStateId: targetsHorizon.gameStateId,
          respId: targetsHorizon.respId,
          targets: [{ instanceId: target, kind: 'player' }],
          targetGroups: { 1: [target] },
        }),
        { matchId: 'match-1', horizon: targetsHorizon },
      )
      assert.deepEqual(
        await page.evaluate(
          () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
        ),
        [`seat-${target}`],
      )
      assert.deepEqual(
        result.actions.map((action) => action.control),
        [`target seat:${target}`],
      )
      await page.close()
    })
  }
}

void test('targets an opponent by name on older duel boards', async () => {
  const page = await fixture(
    `
    <button id="opponent" aria-label="Target opponent" aria-pressed="false">3</button>
    <section data-prompt="targets"></section>
  `,
    targetsHorizon,
  )

  const result = await executeProposal(
    page,
    proposal({
      intent: 'target',
      promptType: 'SelectTargetsReq_695e',
      promptKey: '9:12',
      gameStateId: 9,
      respId: 12,
      targets: [{ instanceId: 2, kind: 'player' }],
      targetGroups: { 0: [2] },
      responseIds: [2],
    }),
    { matchId: 'match-1', horizon: targetsHorizon },
  )

  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    ['opponent'],
  )
  assert.deepEqual(
    result.actions.map((action) => action.control),
    ['button:Target opponent'],
  )
  await page.close()
})

void test('moves grouped cards by exact destination identity before submitting', async () => {
  const promptHorizon: DecisionHorizon = {
    kind: 'group',
    promptKey: '9:12',
    gameStateId: 9,
    respId: 12,
  }
  const page = await fixture(
    `
    <section data-prompt="group">
      <div data-instance-id="101">
        <button id="top" data-group-zone-type="1" data-group-sub-zone-type="1" aria-pressed="true">Top</button>
        <button id="bottom" data-group-zone-type="1" data-group-sub-zone-type="2" aria-pressed="false">Bottom</button>
      </div>
      <button id="submit">Done</button>
    </section>
  `,
    promptHorizon,
  )

  const result = await executeProposal(
    page,
    proposal({
      intent: 'group',
      promptType: 'GroupReq_695e',
      promptKey: '9:12',
      gameStateId: 9,
      respId: 12,
      responseIds: [101],
      groupAssignments: [{ zoneType: 1, subZoneType: 2, instanceIds: [101] }],
    }),
    { matchId: 'match-1', horizon: promptHorizon },
  )

  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    ['bottom', 'submit'],
  )
  assert.deepEqual(
    result.actions.map((action) => action.control),
    ['group:101:1:2', 'button:/^(?:Confirm|Done)$/'],
  )
  await page.close()
})

void test('chooses a replacement effect by exact visible identity', async () => {
  const promptHorizon: DecisionHorizon = {
    kind: 'replacement',
    promptKey: '9:12',
    gameStateId: 9,
    respId: 12,
  }
  const page = await fixture(
    `
    <section data-prompt="replacement">
      <button id="first" data-replacement-effect-id="501">Fiery Temper</button>
      <button id="second" data-replacement-effect-id="502">Kitchen Imp</button>
    </section>
  `,
    promptHorizon,
  )

  const result = await executeProposal(
    page,
    proposal({
      intent: 'select_replacement',
      promptType: 'SelectReplacementReq',
      promptKey: '9:12',
      gameStateId: 9,
      respId: 12,
      replacementEffectId: 502,
    }),
    { matchId: 'match-1', horizon: promptHorizon },
  )

  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    ['second'],
  )
  assert.deepEqual(
    result.actions.map((action) => action.control),
    ['replacement:502'],
  )
  await page.close()
})

for (const [value, noun] of [
  ['Amount', 'amount'],
  ['+1/+1 counters', '+1/+1 counters'],
] as const) {
  void test(`steps a count of ${noun} by its own controls and submits it`, async () => {
    const horizon: DecisionHorizon = {
      kind: 'numericInput',
      promptKey: '9:14',
      gameStateId: 9,
      respId: 14,
    }
    const page = await fixture(
      `
    <section data-prompt="numericInput">
      <button id="decrease" aria-label="Decrease ${noun}">-</button>
      <strong id="value" aria-label="${value} is 1">1</strong>
      <button id="increase" aria-label="Increase ${noun}">+</button>
      <button id="submit">Choose 1</button>
    </section>
  `,
      horizon,
    )
    await page.evaluate((label) => {
      let value = 1
      document.querySelector('#increase')!.addEventListener('click', () => {
        value += 1
        document.querySelector('#value')!.setAttribute('aria-label', `${label} is ${value}`)
        document.querySelector('#submit')!.textContent = `Choose ${value}`
      })
    }, value)

    await executeProposal(
      page,
      proposal({
        intent: 'numeric',
        promptType: 'NumericInputReq_695e',
        promptKey: horizon.promptKey,
        gameStateId: horizon.gameStateId,
        respId: horizon.respId,
        numericValue: 3,
      }),
      { matchId: 'match-1', horizon },
    )

    assert.deepEqual(
      await page.evaluate(
        () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
      ),
      ['increase', 'increase', 'submit'],
    )
    await page.close()
  })
}

void test('rejects a stale proposal before any visible interaction', async () => {
  const page = await fixture('<button id="pass">Pass</button>', actionHorizon)

  await assert.rejects(
    executeProposal(page, proposal({ promptKey: '7:10', gameStateId: 7, respId: 10 }), {
      matchId: 'match-1',
      horizon: { kind: 'actions', promptKey: '7:10', gameStateId: 7, respId: 10 },
    }),
    (error: unknown) =>
      error instanceof DriverFailure && error.classification === 'advisor_unavailable',
  )
  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    [],
  )
  await page.close()
})

void test('decision loop requires an accepted horizon change and records terminal loss distinctly', async () => {
  const first: DecisionHorizon = { kind: 'actions', promptKey: '1:1', gameStateId: 1, respId: 1 }
  const page = await fixture('<button id="pass">Pass</button>', first)
  await page.locator('#pass').evaluate((button) =>
    button.addEventListener('click', () => {
      const runtime = (
        window as never as {
          fixtureRuntime: {
            horizon: DecisionHorizon
            clicks: string[]
            gameOver?: boolean
            outcome?: { title: string; result: string }
          }
        }
      ).fixtureRuntime
      if (runtime.horizon.promptKey === '1:1') {
        runtime.horizon = { kind: 'actions', promptKey: '2:2', gameStateId: 2, respId: 2 }
      } else {
        runtime.gameOver = true
        runtime.outcome = { title: 'Defeat', result: 'loss' }
      }
      Object.assign(window, {
        __greState: () => ({
          matchId: 'match-1',
          horizon: runtime.horizon,
          prompt: { kind: runtime.horizon.kind },
          gameOver: runtime.gameOver ?? false,
          outcome: runtime.outcome ?? null,
        }),
      })
    }),
  )
  const proposals = [
    proposal({ promptKey: '1:1', gameStateId: 1, respId: 1 }),
    proposal({ promptKey: '2:2', gameStateId: 2, respId: 2 }),
  ]

  const result = await driveMatch(page, {
    maxActions: 3,
    timeoutMs: 2_000,
    progressTimeoutMs: 200,
    stallLimit: 1,
    getAdvice: async () => proposals.shift()!,
  })

  assert.equal(
    result.terminal.kind,
    'loss',
    JSON.stringify({
      terminal: result.terminal,
      runtime: await page.evaluate(
        () => (window as never as { fixtureRuntime: unknown }).fixtureRuntime,
      ),
    }),
  )
  assert.deepEqual(result.finalState?.outcome, { title: 'Defeat', result: 'loss' })
  assert.equal(result.finalState?.gameOver, true)
  assert.equal(result.decisions.length, 2)
  assert.deepEqual(
    result.decisions.map((decision) => decision.before.horizon?.promptKey),
    ['1:1', '2:2'],
  )
  await page.close()
})

void test('reobserves a terminal board when the runtime retires before advice', async () => {
  const page = await fixture('<button id="pass">Pass</button>', actionHorizon)

  const result = await driveMatch(page, {
    maxActions: 1,
    timeoutMs: 1_000,
    progressTimeoutMs: 100,
    stallLimit: 1,
    getAdvice: async () => {
      await page.evaluate(() => {
        ;(window as never as { __greState: () => unknown }).__greState = () => ({
          matchId: 'match-1',
          horizon: null,
          prompt: null,
          gameOver: true,
          outcome: { title: 'Defeat', result: 'loss' },
        })
      })
      throw new Error('No active browser game')
    },
  })

  assert.equal(result.terminal.kind, 'loss')
  assert.equal(result.decisions.length, 0)
  await page.close()
})

void test('surfaces a visible runtime failure when advice loses the active game', async () => {
  const page = await fixture(
    '<div id="failure" role="alert" style="display:none">Browser game stopped: engine detail</div><button id="pass">Pass</button>',
    actionHorizon,
  )

  const result = await driveMatch(page, {
    maxActions: 1,
    timeoutMs: 1_000,
    progressTimeoutMs: 100,
    stallLimit: 1,
    getAdvice: async () => {
      await page.locator('#failure').evaluate((alert) => {
        alert.style.display = 'block'
      })
      throw new Error('No active browser game')
    },
  })

  assert.equal(result.terminal.kind, 'failure')
  assert.equal(result.terminal.classification, 'environment')
  assert.match(result.terminal.message ?? '', /engine detail/)
  await page.close()
})

void test('decision loop classifies unchanged prompt identity as a stall', async () => {
  const page = await fixture('<button id="pass">Pass</button>', actionHorizon)

  const result = await driveMatch(page, {
    maxActions: 2,
    timeoutMs: 2_000,
    progressTimeoutMs: 25,
    stallLimit: 1,
    getAdvice: async () => proposal({}),
  })

  assert.equal(result.terminal.classification, 'stalled')
  assert.equal(result.decisions.length, 1)
  await page.close()
})

void test('reconsults after the browser horizon moves before any visible interaction', async () => {
  const page = await fixture('<button id="pass">Pass</button>', actionHorizon)
  const second: DecisionHorizon = { ...actionHorizon, kind: 'targets' }
  const third: DecisionHorizon = {
    kind: 'actions',
    promptKey: '10:13',
    gameStateId: 10,
    respId: 13,
  }
  await page.locator('#pass').evaluate(
    (button, next) =>
      button.addEventListener('click', () => {
        ;(
          window as never as { fixtureRuntime: { horizon: DecisionHorizon } }
        ).fixtureRuntime.horizon = next
      }),
    third,
  )
  let calls = 0

  const result = await driveMatch(page, {
    maxActions: 2,
    timeoutMs: 2_000,
    progressTimeoutMs: 200,
    stallLimit: 2,
    getAdvice: async () => {
      if (calls++ === 0) {
        await page.evaluate((next) => {
          ;(
            window as never as { fixtureRuntime: { horizon: DecisionHorizon } }
          ).fixtureRuntime.horizon = next
        }, second)
        return proposal({})
      }
      return proposal({
        promptKey: second.promptKey,
        gameStateId: second.gameStateId,
        respId: second.respId,
      })
    },
  })

  assert.equal(result.terminal.kind, 'budget')
  assert.equal(result.decisions[0]?.rejection?.classification, 'advisor_unavailable')
  assert.deepEqual(result.decisions[0]?.interactions, [])
  assert.equal(result.decisions[0]?.after?.horizon?.promptKey, second.promptKey)
  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    ['pass'],
  )
  await page.close()
})

void test('reconsults when a visible control becomes unavailable before activation', async () => {
  const page = await fixture('<button id="pass">Pass</button>', actionHorizon)
  const next: DecisionHorizon = {
    kind: 'actions',
    promptKey: '10:13',
    gameStateId: 10,
    respId: 13,
  }
  await page.locator('#pass').evaluate(
    (button, horizon) =>
      button.addEventListener('click', () => {
        ;(
          window as never as { fixtureRuntime: { horizon: DecisionHorizon } }
        ).fixtureRuntime.horizon = horizon
      }),
    next,
  )
  let calls = 0

  const result = await driveMatch(page, {
    maxActions: 2,
    timeoutMs: 5_000,
    progressTimeoutMs: 200,
    stallLimit: 2,
    getAdvice: async () => {
      calls += 1
      await page.locator('#pass').evaluate((button, unavailable) => {
        button.style.pointerEvents = unavailable ? 'none' : 'auto'
      }, calls === 1)
      return proposal({})
    },
  })

  assert.equal(result.terminal.kind, 'budget')
  assert.equal(result.decisions[0]?.rejection?.classification, 'advisor_unavailable')
  assert.deepEqual(result.decisions[0]?.interactions, [])
  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    ['pass'],
  )
  await page.close()
})

void test('stops repeated reconsults when the same visible control stays unavailable', async () => {
  const page = await fixture(
    '<button id="pass" style="pointer-events:none">Pass</button>',
    actionHorizon,
  )

  const result = await driveMatch(page, {
    maxActions: 20,
    timeoutMs: 10_000,
    progressTimeoutMs: 200,
    stallLimit: 2,
    getAdvice: async () => proposal({}),
  })

  assert.equal(result.terminal.classification, 'advisor_unavailable')
  assert.match(String(result.terminal.details?.['cause']), /locator\.click:/)
  assert.equal(result.decisions.length, 3)
  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    [],
  )
  await page.close()
})

void test('bounds browser advice by the remaining run budget', async () => {
  const page = await browser.newPage()
  await page.setContent('<main data-board></main>')
  await page.evaluate(() => {
    window.__greBrowserAdvice = () => new Promise(() => undefined)
  })

  await assert.rejects(requestBrowserAdvice(page, 25), (error: unknown) => {
    assert.ok(error instanceof DriverFailure)
    assert.equal(error.classification, 'budget_exhausted')
    return true
  })
  await page.close()
})

void test('keeps an answer when garbage is collected before Chromium reads it', async () => {
  const collecting = await chromium.launch({
    channel: 'chromium',
    headless: true,
    args: ['--js-flags=--expose-gc'],
  })
  try {
    const page = await collecting.newPage()
    await page.evaluate((value) => {
      const collect = (window as unknown as { gc: () => void }).gc
      window.__greBrowserAdvice = () =>
        new Promise((resolve) => {
          setTimeout(() => {
            // These microtasks run after the answer settles and before Chromium's own callback.
            let left = 12
            const churn = () => {
              collect()
              if (--left > 0) {
                queueMicrotask(churn)
              }
            }
            resolve(value)
            queueMicrotask(churn)
          }, 10)
        })
    }, proposal({}))
    assert.deepEqual(await requestBrowserAdvice(page, 5_000), proposal({}))
  } finally {
    await collecting.close()
  }
})

void test('waits for the visible presentation before consulting advice', async () => {
  const page = await fixture('<button id="pass">Pass</button>', actionHorizon)
  const next: DecisionHorizon = {
    kind: 'actions',
    promptKey: '9:12',
    gameStateId: 9,
    respId: 12,
  }
  await page.evaluate((nextHorizon) => {
    const runtime = (
      window as never as {
        fixtureRuntime: { horizon: DecisionHorizon; presentationLagging?: boolean; gsId?: number }
      }
    ).fixtureRuntime
    runtime.presentationLagging = true
    runtime.gsId = 1
    const current = window.__greState!
    window.__greState = () => ({
      ...current()!,
      presentationLagging: runtime.presentationLagging,
      gsId: runtime.gsId,
    })
    setTimeout(() => {
      runtime.gsId = 2
    }, 10)
    setTimeout(() => {
      runtime.presentationLagging = false
    }, 50)
    document.querySelector('#pass')?.addEventListener('click', () => {
      runtime.horizon = nextHorizon
    })
  }, next)
  let calls = 0

  const result = await driveMatch(page, {
    maxActions: 1,
    timeoutMs: 2_000,
    progressTimeoutMs: 200,
    stallLimit: 2,
    getAdvice: async () => {
      calls += 1
      return proposal({})
    },
  })

  assert.equal(result.terminal.kind, 'budget')
  assert.equal(calls, 1)
  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    ['pass'],
  )
  await page.close()
})

void test('assigns exact combat damage by assigner and recipient identities before submitting', async () => {
  const damageHorizon: DecisionHorizon = {
    kind: 'assignDamage',
    promptKey: '9:12',
    gameStateId: 9,
    respId: 12,
  }
  const page = await fixture(
    `<section data-prompt="assignDamage">
    <div data-damage-assigner-id="100">
      <div data-damage-recipient-id="200" data-assigned-damage="2"><button id="remove-200" aria-label="Remove 1 damage from Bear">-</button><button id="add-200" aria-label="Assign 1 damage to Bear">+</button></div>
      <div data-damage-recipient-id="2" data-assigned-damage="0"><button id="remove-2" aria-label="Remove 1 damage from Opponent">-</button><button id="add-2" aria-label="Assign 1 damage to Opponent" disabled>+</button></div>
    </div>
    <button id="submit">Assign damage</button>
  </section>`,
    damageHorizon,
  )
  await page.locator('[data-damage-recipient-id] button').evaluateAll((buttons) => {
    for (const button of buttons) {
      button.addEventListener('click', () => {
        const row = button.closest('[data-damage-recipient-id]')!
        const current = Number(row.getAttribute('data-assigned-damage'))
        row.setAttribute(
          'data-assigned-damage',
          String(current + (button.getAttribute('aria-label')?.startsWith('Assign ') ? 1 : -1)),
        )
        const total = [...document.querySelectorAll('[data-damage-recipient-id]')].reduce(
          (sum, candidate) => sum + Number(candidate.getAttribute('data-assigned-damage')),
          0,
        )
        ;(document.querySelector('#add-2') as HTMLButtonElement).disabled = total >= 2
      })
    }
  })

  const result = await executeProposal(
    page,
    proposal({
      intent: 'assign_damage',
      promptType: 'AssignDamageReq',
      promptKey: '9:12',
      gameStateId: 9,
      respId: 12,
      combatDamageAssignments: [
        {
          assignerId: 100,
          recipients: [
            { recipientId: 2, amount: 1 },
            { recipientId: 200, amount: 1 },
          ],
        },
      ],
    }),
    { matchId: 'match-1', horizon: damageHorizon },
  )

  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    ['remove-200', 'add-2', 'submit'],
  )
  assert.deepEqual(
    result.actions.map((action) => action.control),
    ['combat-damage:100:200:-1', 'combat-damage:100:2:+1', 'button:Assign damage'],
  )
  await page.close()
})

void test('does not submit combat damage when advisor assignments are absent', async () => {
  const damageHorizon: DecisionHorizon = {
    kind: 'assignDamage',
    promptKey: '9:12',
    gameStateId: 9,
    respId: 12,
  }
  const page = await fixture(
    '<section data-prompt="assignDamage"><button id="submit">Assign damage</button></section>',
    damageHorizon,
  )
  await assert.rejects(
    executeProposal(
      page,
      proposal({
        intent: 'assign_damage',
        promptType: 'AssignDamageReq',
        promptKey: '9:12',
        gameStateId: 9,
        respId: 12,
      }),
      { matchId: 'match-1', horizon: damageHorizon },
    ),
    (error: unknown) =>
      error instanceof DriverFailure && error.classification === 'driver_unsupported',
  )
  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    [],
  )
  await page.close()
})

void test('does not treat a missing visible combat-damage amount as zero', async () => {
  const damageHorizon: DecisionHorizon = {
    kind: 'assignDamage',
    promptKey: '9:12',
    gameStateId: 9,
    respId: 12,
  }
  const page = await fixture(
    `<section data-prompt="assignDamage">
    <div data-damage-assigner-id="100"><div data-damage-recipient-id="2"><button aria-label="Assign 1 damage to Opponent">+</button></div></div>
    <button id="submit">Assign damage</button>
  </section>`,
    damageHorizon,
  )
  await assert.rejects(
    executeProposal(
      page,
      proposal({
        intent: 'assign_damage',
        promptType: 'AssignDamageReq',
        promptKey: '9:12',
        gameStateId: 9,
        respId: 12,
        combatDamageAssignments: [{ assignerId: 100, recipients: [{ recipientId: 2, amount: 1 }] }],
      }),
      { matchId: 'match-1', horizon: damageHorizon },
    ),
    (error: unknown) => error instanceof DriverFailure && error.classification === 'ui_missing',
  )
  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    [],
  )
  await page.close()
})

void test('reports an unrecognized game-over outcome as a failure with final state', async () => {
  const page = await browser.newPage()
  await page.setContent('<main data-board></main>')
  for (const outcome of [
    null,
    { title: 'Pending', result: 'pending_win' },
    { title: 'Withdrawn', result: 'withdrawn' },
  ]) {
    await page.evaluate(
      (outcome) =>
        Object.assign(window, {
          __greState: () => ({
            matchId: 'match-1',
            horizon: null,
            prompt: { kind: 'gameOver' },
            gameOver: true,
            outcome,
          }),
        }),
      outcome,
    )

    const result = await driveMatch(page, {
      maxActions: 2,
      timeoutMs: 2_000,
      progressTimeoutMs: 25,
      stallLimit: 1,
      getAdvice: async () => proposal({}),
    })

    assert.equal(result.terminal.kind, 'failure')
    assert.equal(result.terminal.classification, 'environment')
    assert.equal(result.terminal.details?.['state'], result.finalState)
  }
  await page.close()
})

void test('classifies a prompt without an executable horizon as unsupported', async () => {
  const page = await browser.newPage()
  await page.setContent(
    '<main data-board><section data-prompt="unsupported">Unsupported choice</section></main>',
  )
  await page.evaluate(() =>
    Object.assign(window, {
      __greState: () => ({
        matchId: 'match-1',
        horizon: null,
        prompt: { kind: 'unsupported' },
        gameOver: false,
        outcome: null,
      }),
    }),
  )

  const result = await driveMatch(page, {
    maxActions: 2,
    timeoutMs: 2_000,
    progressTimeoutMs: 25,
    stallLimit: 1,
    getAdvice: async () => proposal({}),
  })

  assert.equal(result.terminal.classification, 'driver_unsupported')
  assert.equal(result.matchId, 'match-1')
  assert.equal(result.finalState?.matchId, 'match-1')
  assert.equal(
    (result.terminal.details?.['state'] as { prompt?: { kind?: string } })?.prompt?.kind,
    'unsupported',
  )
  await page.close()
})

void test('decision loop retains a failed proposal when its required control is missing', async () => {
  const page = await fixture('<button id="pass">Pass</button>', actionHorizon)
  const missing = proposal({ intent: 'cast', card: { instanceId: 404, kind: 'card' } })

  const result = await driveMatch(page, {
    maxActions: 2,
    timeoutMs: 2_000,
    progressTimeoutMs: 25,
    stallLimit: 1,
    getAdvice: async () => missing,
  })

  assert.equal(result.terminal.classification, 'ui_missing')
  assert.equal(result.terminal.details?.['description'], 'card-action:404:1')
  assert.ok(Array.isArray(result.terminal.details?.['visibleControls']))
  assert.equal(result.decisions.length, 1)
  assert.equal(result.decisions[0]?.proposal.card?.instanceId, 404)
  assert.deepEqual(result.decisions[0]?.interactions, [])
  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    [],
  )
  await page.close()
})

void test('decision loop reports a visible match-start failure instead of timing out', async () => {
  const page = await browser.newPage()
  await page.setContent(
    '<section role="alert"><strong>Match could not start</strong><p>Start game failed: 403</p></section>',
  )

  const result = await driveMatch(page, {
    maxActions: 2,
    timeoutMs: 2_000,
    progressTimeoutMs: 25,
    stallLimit: 1,
    getAdvice: async () => proposal({}),
  })

  assert.equal(result.terminal.classification, 'environment')
  assert.match(result.terminal.message ?? '', /403/)
  await page.close()
})

void test('candidate validation launches local play without a separate trial', async () => {
  const page = await browser.newPage()
  await page.route('http://driver.test/challenges', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `
      <label for="candidate">Puzzle text</label><textarea id="candidate"></textarea>
      <button id="validate">Validate puzzle</button>
      <button id="play">Play candidate</button>
      <div id="results"></div>
      <script>
        document.getElementById('validate').onclick = () => { document.getElementById('results').innerHTML = '<section aria-label="Engine validation"><strong>Position loaded by the engine</strong><p>Candidate · 1 cards. Ready.</p></section>' }

        document.getElementById('play').onclick = () => history.pushState(null, '', '/match/candidate')
      </script>
    `,
    }),
  )

  const result = await launchInput(
    page,
    'http://driver.test',
    {
      kind: 'candidate',
      sourcePath: '/tmp/candidate.pzl',
      puzzleText: 'candidate',
      tryEngine: true,
    },
    Date.now() + 1000,
  )

  assert.equal(result?.engineTrial.attempted, false)
  assert.equal(result?.engineTrial.solved, null)
  assert.match(page.url(), /\/match\/candidate$/)
  await page.close()
})

void test('visible match cleanup waits for the product Return transition', async () => {
  const page = await browser.newPage()
  await page.route('http://driver.test/match/one', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<button onclick="setTimeout(() => location.href=\'/challenges\', 20)">← Return to Challenges</button>',
    }),
  )
  await page.route('http://driver.test/challenges', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<h1>Challenges</h1>' }),
  )
  await page.goto('http://driver.test/match/one')

  await retireActiveMatch(page, 500)

  assert.equal(new URL(page.url()).pathname, '/challenges')
  await page.close()
})

void test('visible match cleanup opens Game menu and leaves the result after End match', async () => {
  const page = await browser.newPage()
  try {
    await page.route('http://driver.test/match/constructed', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: `
          <button aria-expanded="false" onclick="this.setAttribute('aria-expanded','true');this.nextElementSibling.hidden=false">Game menu</button>
          <button hidden onclick="document.querySelector('dialog').showModal()">End match</button>
          <dialog aria-label="Defeat">
            <button onclick="location.href='/play/game'">Back to Play</button>
          </dialog>`,
      }),
    )
    await page.route('http://driver.test/play/game', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<h1>Play</h1>' }),
    )
    await page.goto('http://driver.test/match/constructed')

    await retireActiveMatch(page, 1500)

    assert.equal(new URL(page.url()).pathname, '/play/game')
  } finally {
    await page.close()
  }
})

void test('visible match cleanup reports a failed Return transition', async () => {
  const page = await browser.newPage()
  await page.route('http://driver.test/match/two', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<button id="return-control">← Return to Challenges</button><script>document.getElementById('return-control').onclick = () => document.body.insertAdjacentHTML('beforeend', '<section role="alert"><strong>Could not leave the match</strong><p>server failed</p></section>')</script>`,
    }),
  )
  await page.goto('http://driver.test/match/two')

  await assert.rejects(
    retireActiveMatch(page, 500),
    (error: unknown) =>
      error instanceof DriverFailure &&
      error.classification === 'environment' &&
      /server failed/.test(error.message),
  )
  assert.equal(new URL(page.url()).pathname, '/match/two')
  await page.close()
})

void test('match cleanup stops when no visible lifecycle control exists', async () => {
  const page = await browser.newPage()
  await page.route('http://driver.test/match/three', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<main data-board><button>Pass</button></main>',
    }),
  )
  await page.goto('http://driver.test/match/three')

  await assert.rejects(
    retireActiveMatch(page, 50),
    (error: unknown) => error instanceof DriverFailure && error.classification === 'ui_missing',
  )
  assert.equal(new URL(page.url()).pathname, '/match/three')
  await page.close()
})

void test('ordinary launch chooses a ready-made opponent directly from the setup picker', async () => {
  const page = await browser.newPage()
  await page.route('http://driver.test/play/game', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `
        <button aria-pressed="true">Constructed</button>
        <button id="change">Choose: Opponent&rsquo;s deck</button>
        <section id="tiles" hidden>
          <h2>Choose a deck</h2>
          <button>Elven Rally 60 cards</button>
          <button>Boros Burn 60 cards</button>
        </section>
        <button id="start">Start game</button>
        <script>
          let opponent = 'random'
          change.onclick = () => { tiles.hidden = false }
          tiles.onclick = (event) => {
            opponent = event.target.textContent
            tiles.hidden = true
          }
          start.onclick = () => {
            history.pushState(null, '', '/match/constructed')
            window.__greState = () => ({matchId: 'browser-' + opponent})
          }
        </script>`,
    }),
  )
  await launchInput(
    page,
    'http://driver.test',
    {
      kind: 'ordinary',
      format: 'constructed',
      opponentDeck: 'Boros Burn',
    },
    Date.now() + 2000,
  )
  assert.equal(
    await page.evaluate(() => window.__greState?.()?.matchId),
    'browser-Boros Burn 60 cards',
  )
  await page.close()
})

void test('ordinary launch defaults to the browser control and rejects an explicit retired host', async () => {
  const page = await browser.newPage()
  await page.route('http://driver.test/play/game', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `
    <button aria-pressed="true">Constructed</button><button id="start">Start game</button>
    <script>document.getElementById('start').onclick = () => { history.pushState(null, '', '/match/constructed'); window.__greState = () => ({ matchId: 'browser-default' }) }</script>`,
    }),
  )
  await launchInput(
    page,
    'http://driver.test',
    { kind: 'ordinary', format: 'constructed' },
    Date.now() + 2000,
  )
  assert.match(page.url(), /\/match\/constructed$/)
  await assert.rejects(
    launchInput(
      page,
      'http://driver.test',
      { kind: 'ordinary', format: 'constructed', execution: 'server' } as never,
      Date.now() + 2000,
    ),
    (error) => error instanceof DriverFailure && error.classification === 'invalid_input',
  )
  await page.close()
})

void test('decision loop obtains local browser advice by default', async () => {
  const page = await fixture('<button id="pass">Pass</button>', actionHorizon)
  await page.evaluate((value) => {
    window.__greBrowserAdvice = async () => value
    document.getElementById('pass')!.addEventListener('click', () => {
      const runtime = (window as unknown as { fixtureRuntime: { horizon: DecisionHorizon } })
        .fixtureRuntime
      runtime.horizon = { kind: 'actions', promptKey: '9:12', gameStateId: 9, respId: 12 }
    })
  }, proposal({}))
  const result = await driveMatch(page, {
    maxActions: 1,
    timeoutMs: 2000,
    progressTimeoutMs: 1000,
    stallLimit: 1,
  })
  assert.equal(result.decisions.length, 1)
  assert.deepEqual(
    await page.evaluate(
      () => (window as unknown as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    ['pass'],
  )
  await page.close()
})

async function offerAdvice(page: Page, advice: CopilotProposal): Promise<void> {
  await page.evaluate((value) => {
    window.__greBrowserAdvice = async () => value
  }, advice)
}

void test('an engine journey fails on a prompt the advisor cannot answer', async () => {
  const page = await fixture('<button id="pass">Pass</button>', actionHorizon)
  await offerAdvice(page, proposal({ intent: 'unrealizable' }))

  await assert.rejects(
    answerOne(page, undefined, 200),
    /could not answer: actions \(unrealizable\)/,
  )
  await page.close()
})

void test('an engine journey names a card itself', async () => {
  const page = await fixture(
    `<section data-prompt="cardNameInput">
      <label>Card name <input role="combobox" /></label>
      <button id="name">Name card</button>
    </section>`,
    { ...actionHorizon, kind: 'cardNameInput' },
  )
  await page.evaluate(() => {
    const runtime = (
      window as never as { fixtureRuntime: { horizon: DecisionHorizon; clicks: string[] } }
    ).fixtureRuntime
    document.querySelector('#name')!.addEventListener('click', () => {
      runtime.clicks.push(document.querySelector('input')!.value)
      runtime.horizon = { kind: 'actions', promptKey: '9:12', gameStateId: 9, respId: 12 }
    })
  })

  await answerOne(page, undefined, 2_000)

  assert.deepEqual(
    await page.evaluate(
      () => (window as never as { fixtureRuntime: { clicks: string[] } }).fixtureRuntime.clicks,
    ),
    ['name', 'Grizzly Bears'],
  )
  await page.close()
})

void test('an engine journey fails when the board never takes the answer', async () => {
  const page = await fixture('<button id="pass">Pass</button>', actionHorizon)
  await offerAdvice(page, proposal({}))

  await assert.rejects(answerOne(page, undefined, 200), /could not answer: .*did not advance/)
  await page.close()
})

const PASS_BUTTON = '<button id="pass">Pass</button>'
const ATTACKER = `<section data-prompt="attackers">
  <button id="pass" data-instance-id="703" data-recipient="1:0:2:0">Attacker</button>
</section>`

for (const [intent, body, read] of [
  ['pass', PASS_BUTTON, 'isVisible'],
  ['pass', PASS_BUTTON, 'isEnabled'],
  ['pass', PASS_BUTTON, 'getAttribute'],
  ['pass', PASS_BUTTON, 'textContent'],
  ['attack', ATTACKER, 'isEnabled'],
] as const) {
  void test(`${intent}: a button that goes away after ${read} is a stale answer, not an endless wait`, async (t) => {
    const page = await fixture(body, actionHorizon)
    const locators = Object.getPrototypeOf(page.locator('button')) as Locator
    const original = locators[read] as (...args: unknown[]) => Promise<unknown>
    t.mock.method(locators, read, async function (this: Locator, ...args: unknown[]) {
      const value = await original.apply(this, args)
      await page.evaluate(() => {
        const runtime = (window as unknown as { fixtureRuntime: { horizon: DecisionHorizon } })
          .fixtureRuntime
        runtime.horizon = { kind: 'actions', promptKey: '9:12', gameStateId: 9, respId: 12 }
        document.getElementById('pass')?.remove()
      })
      return value
    })

    const outcome = await Promise.race([
      executeProposal(page, proposal({ intent, targets: [{ instanceId: 703, kind: 'card' }] }), {
        matchId: 'match-1',
        horizon: actionHorizon,
      }),
      new Promise((resolve) => setTimeout(resolve, 8000, 'hung')),
    ]).catch((error: unknown) => error)
    assert.ok(outcome instanceof DriverFailure, String(outcome))
    assert.equal(outcome.classification, 'advisor_unavailable')
    await page.close()
  })
}
