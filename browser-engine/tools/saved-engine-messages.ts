// Records the messages the engine sends the page up to a prompt, for page tests (docs/saved-engine-messages.md):
//   bun run engine:messages [--check] [--engine dir] [scenario ...]
// With --check it saves nothing: it fails when the engine's messages no longer have the saved shape.
// The page's own match store plays the moves. The package script bundles this file, because Node cannot load
// the page's modules. `node` must be 26 or later, and not the Bun that `bun run` puts in its place, which can
// crash while it plays; the script takes that one off the PATH.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { parseArgs } from 'node:util'

import { type ManaColor, ActionType, type GREToClientMessage } from '@engine/generated/gre'
import { parseGreCardMeta } from '@engine/runtime/gre-card-meta'
import { RemoteMatchSource } from '@engine/runtime/remote-match-source'
import { PriorityController } from '@engine/priority/priority'
import type { PromptBinding } from '@engine/runtime/prompts/family'
import type { PromptView } from '@engine/state/gre-prompt-types'
import { offlineGreStore } from '@engine/testing/offline-match'
import type { SavedMessages } from '@engine/testing/saved-messages'
import { shapeDifferences } from '@engine/testing/saved-messages-shape'
import { type Scenario, scenarios } from './saved-message-scenarios.ts'
import { NodeEngine } from './wasm-engine-node.ts'

const SAVED = 'client/src/engine/testing/saved-messages'
const DEFAULT_SEED = 42
const DECISION_TIMEOUT_MS = 60_000
const MAX_PASSES = 20
/** The engine may send more messages right after the one that asks. */
const QUIET_MS = 100

/** Plays one game through the page's store, as its controls do. */
export class Player {
  readonly messages: GREToClientMessage[] = []
  readonly cards: Record<string, unknown> = {}
  readonly store = offlineGreStore()
  private readonly node: NodeEngine
  private failure = ''
  private lastNews = 0

  constructor(node: NodeEngine) {
    this.node = node
  }

  async start(name: string, scenario: Scenario): Promise<void> {
    const { engine } = this.node
    const matchId = `saved-messages-${name}`
    let pending = Promise.resolve()
    const source = new RemoteMatchSource(
      (bytes) => {
        pending = pending
          .then(async () => {
            await engine.receive(new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength), 1)
          })
          .catch((error: unknown) => {
            this.failure = String(error)
          })
      },
      (messages) => {
        this.lastNews = performance.now()
        this.messages.push(...structuredClone(messages))
      },
    )
    this.node.onFrame = (id, payload) => {
      if (id === matchId) {
        source.receiveFrame(new Uint8Array(Buffer.from(payload, 'base64')))
      }
    }
    this.node.onEvent = (event, data) => {
      if (event === 'error' || event === 'match-error') {
        this.failure = data
      }
    }
    const started = await engine.start(
      '',
      '',
      scenario.seed ?? DEFAULT_SEED,
      matchId,
      'puzzle',
      name,
      readFileSync(scenario.puzzle, 'utf8'),
      600,
      '1',
      false,
      '',
      '[]',
    )
    if (!started) {
      throw new Error(`the game did not start: ${this.failure}`)
    }
    this.store.connectSource(source, {
      matchId,
      gameType: 'puzzle',
      privateMatch: true,
      fetchCardMeta: async (ids) => {
        const cards = JSON.parse(await engine.metadata(ids.join(','))) as Record<string, unknown>
        Object.assign(this.cards, cards)
        return parseGreCardMeta(cards)
      },
    })
    await this.decision()
  }

  /** Waits until the engine asks for a decision and the names of its cards have arrived. */
  async decision(): Promise<void> {
    const deadline = performance.now() + DECISION_TIMEOUT_MS
    const asked = () =>
      this.store.prompt ? !this.store.prompt.waiting : this.store.legalActions.length > 0
    // The store's own lists of cards it has yet to ask for and to hear about: a pause proves neither.
    const named = () =>
      this.store['pendingMeta'].size === 0 && this.store['inFlightMeta'].size === 0
    const settled = () => named() && performance.now() - this.lastNews > QUIET_MS
    while (!asked() || !settled()) {
      if (this.failure || this.store.gameOver || performance.now() > deadline) {
        throw new Error(
          this.failure || (this.store.gameOver ? 'the game ended' : 'the engine asked nothing'),
        )
      }
      await delay(5)
    }
  }

  async cast(cardName: string): Promise<void> {
    const offers = this.store.legalActions
    const action = offers.find(
      (offer) => offer.actionType === ActionType.Cast && offer.cardName === cardName,
    )
    if (!action) {
      throw new Error(`cannot cast ${cardName}; offered: ${offers.map((o) => o.label).join(', ')}`)
    }
    await this.store.performLegalAction(action)
    await this.decision()
  }

  async activate(cardName: string, ability = 0): Promise<void> {
    const offers = this.store.legalActions
    const action = offers.filter(
      (offer) => offer.actionType === ActionType.Activate && offer.cardName === cardName,
    )[ability]
    if (!action) {
      throw new Error(
        `cannot activate ${cardName}; offered: ${offers.map((o) => o.label).join(', ')}`,
      )
    }
    await this.store.performLegalAction(action)
    await this.decision()
  }

  /** Turns Full control on, so the player keeps priority with their own spell on the stack. */
  async fullControl(): Promise<void> {
    await new PriorityController(this.store).setFullControl(true)
  }

  /** Passes priority once. */
  async pass(): Promise<void> {
    await this.store.passPriority()
    await this.decision()
  }

  /** Pays each choice between colours with `color`, where it offers that colour. */
  async payWith(color: ManaColor): Promise<void> {
    const { view, controls } = this.prompt('castingOptions')
    for (const option of view.castingOptions) {
      if (option.manaColors.includes(color)) {
        controls.selectManaType(option, color)
      }
    }
    await this.prompt('castingOptions').controls.submitManaTypes()
    await this.decision()
  }

  /** Chooses the named entry of a list and confirms it. */
  async choose(name: string): Promise<void> {
    const { view } = this.prompt('selectN')
    const candidate = view.selectNCandidates.find((offered) => offered.name === name)
    if (!candidate) {
      throw new Error(
        `cannot choose ${name}; offered: ${view.selectNCandidates.map((c) => c.name)}`,
      )
    }
    this.prompt('selectN').controls.toggle(candidate)
    await this.prompt('selectN').controls.submit()
    await this.decision()
  }

  async accept(): Promise<void> {
    await this.prompt('optionalAction').controls.respond(true)
    await this.decision()
  }

  /** Chooses every permanent that can help pay, one request at a time. */
  async payWithEveryHelper(): Promise<void> {
    for (;;) {
      const { view, controls } = this.prompt('payCosts')
      const helper = view.payCostCandidates?.find(
        ({ actionType }) => actionType === ActionType.MakePayment,
      )
      if (!helper) {
        return
      }
      await controls.pay(helper)
      await this.decision()
    }
  }

  /** Chooses each target by name, and confirms if the engine still waits for that. */
  async target(...names: string[]): Promise<void> {
    for (const name of names) {
      const { view, controls } = this.prompt('targets')
      const candidate = view.candidates.find((offered) => offered.name === name)
      if (!candidate) {
        throw new Error(`cannot target ${name}; offered: ${view.candidates.map((c) => c.name)}`)
      }
      await controls.choose(candidate)
      await this.decision()
    }
    if (this.store.prompt?.kind === 'targets') {
      await this.prompt('targets').controls.submit()
      await this.decision()
    }
  }

  async attack(attackerName: string): Promise<void> {
    await this.passUntil('attackers')
    const { view, controls } = this.prompt('attackers')
    const attacker = view.attackers.find((candidate) => candidate.name === attackerName)
    if (!attacker) {
      throw new Error(`${attackerName} cannot attack`)
    }
    await controls.choose(attacker)
    await this.decision()
    await this.prompt('attackers').controls.submit()
    await this.decision()
  }

  /** Passes, and attacks with nothing, until the engine asks for a `kind` prompt. */
  async passUntil(kind: PromptView['kind']): Promise<void> {
    for (let passes = 0; this.store.prompt?.kind !== kind; passes++) {
      const at = this.store.prompt?.kind ?? 'priority'
      if (passes === MAX_PASSES || (at !== 'priority' && at !== 'attackers')) {
        throw new Error(`no ${kind} prompt; at ${at}`)
      }
      await (at === 'attackers'
        ? this.prompt('attackers').controls.submit()
        : this.store.passPriority())
      await this.decision()
    }
  }

  async block(blockerName: string, attackerName: string): Promise<void> {
    const { view, controls } = this.prompt('blockers')
    const blocker = view.blockers.find((candidate) => candidate.blockerName === blockerName)
    const attacker = blocker?.attackers.find((candidate) => candidate.name === attackerName)
    if (!blocker || !attacker) {
      throw new Error(`${blockerName} cannot block ${attackerName}`)
    }
    await controls.choose(blocker, attacker.attackerInstanceId)
    await this.decision()
  }

  /** The current prompt and its controls, for a scenario that answers it. */
  prompt<K extends PromptBinding['kind']>(kind: K) {
    const bound = this.store.bindPrompt(this.store.prompt)
    if (bound?.kind !== kind || !bound.controls) {
      throw new Error(`no ${kind} prompt; at ${bound?.kind ?? 'priority'}`)
    }
    return bound as Extract<PromptBinding, { kind: K }> & {
      controls: NonNullable<Extract<PromptBinding, { kind: K }>['controls']>
    }
  }
}

async function record(node: NodeEngine, name: string, scenario: Scenario): Promise<SavedMessages> {
  const player = new Player(node)
  try {
    await player.start(name, scenario)
    await scenario.play(player)
    if ((player.store.prompt?.kind ?? 'priority') !== scenario.prompt) {
      throw new Error(`ended at ${player.store.prompt?.kind ?? 'priority'}, not ${scenario.prompt}`)
    }
    return { prompt: scenario.prompt, cards: player.cards, messages: player.messages }
  } finally {
    player.store.clearSession()
    await node.engine.close()
  }
}

/** One card and one message a line, so that a changed file reads as a diff. */
function format({ prompt, cards, messages }: SavedMessages): string {
  const line = (value: unknown) => JSON.stringify(value)
  const cardLines = Object.entries(cards).map(([id, card]) => `    ${line(id)}: ${line(card)}`)
  const messageLines = messages.map((message) => `    ${line(message)}`)
  return `{
  "prompt": ${line(prompt)},
  "cards": {
${cardLines.join(',\n')}
  },
  "messages": [
${messageLines.join(',\n')}
  ]
}
`
}

async function main(): Promise<number> {
  if (process.versions.bun) {
    console.error('This needs Node 26, and Bun ran it. Use `bun run engine:messages`.')
    return 1
  }
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      check: { type: 'boolean', default: false },
      // What `bun run browser:assets` builds, and CI's `runtime-browser` artifact.
      engine: { type: 'string', default: 'client/public/browser-engine' },
    },
  })
  const names = positionals.length ? positionals : Object.keys(scenarios)
  const unknown = names.filter((name) => !scenarios[name])
  if (unknown.length) {
    console.error(
      `Unknown scenario ${unknown.join(', ')}; have ${Object.keys(scenarios).join(', ')}`,
    )
    return 1
  }
  const node = await NodeEngine.load(
    path.join(values.engine, 'wasm'),
    path.join(values.engine, 'catalog'),
  )
  let failed = 0
  for (const name of names) {
    const file = path.join(SAVED, `${name}.json`)
    const started = performance.now()
    let problems: string[] = []
    try {
      const recorded = JSON.parse(
        format(await record(node, name, scenarios[name])),
      ) as SavedMessages
      if (!values.check) {
        writeFileSync(file, format(recorded))
      } else if (existsSync(file)) {
        const saved = JSON.parse(readFileSync(file, 'utf8')) as SavedMessages
        problems = await shapeDifferences(saved, recorded)
      } else {
        problems = ['not saved yet']
      }
    } catch (error) {
      problems = [error instanceof Error ? error.message : String(error)]
    }
    const seconds = ((performance.now() - started) / 1000).toFixed(1)
    if (problems.length) {
      failed++
      console.error(`${file}: FAILED (${seconds} s)`)
      problems.forEach((problem) => console.error(`  ${problem}`))
    } else {
      console.log(`${file}: ${values.check ? 'unchanged' : 'saved'} (${seconds} s)`)
    }
  }
  if (failed && values.check) {
    console.error(
      `\nIf the engine meant to change this, record again with \`bun run engine:messages\` and review the page tests that use the file.`,
    )
  }
  return failed ? 1 : 0
}

// The store's page modules keep Node alive, so end the process.
process.exit(await main())
