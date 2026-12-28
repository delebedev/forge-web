/**
 * Demo reel scenes. Each scene is one test: a fresh browser context plays one real game moment
 * at a human pace and leaves `<REEL_OUT>/<profile>/<NN>-<id>.webm` plus a `.json` sidecar that
 * tells tools/dev/demo-reel.ts where to trim the clip and what captions to burn in.
 *
 * Run through `bun tools/dev/demo-reel.ts`; see its header.
 */
import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Locator } from '@playwright/test'
import { authenticateShell } from '../support/gre-test'
import {
  PACE,
  PROFILES,
  beat,
  begin,
  finish,
  openScene,
  press,
  setCaption,
  snapshot,
  startMatch,
  startPuzzle,
  type Profile,
  type Scene,
} from './reel-lib'

const profile: Profile = PROFILES[(process.env['REEL_PROFILE'] ?? 'desktop') as Profile['name']]!
const OUT = process.env['REEL_OUT'] ?? 'test-results/demo-reel/.scenes'
const ONLY = process.env['REEL_SCENES']?.split(',').filter(Boolean)

type SceneDef = {
  id: string
  title: string
  run: (scene: Scene) => Promise<void>
}

function handNamed(scene: Scene, name: string) {
  return scene.page.locator(`[data-zone="hand"][data-owner="self"] [data-card="${name}"]`).first()
}
function onBattlefield(scene: Scene, name: string, owner: 'self' | 'opponent') {
  return scene.page
    .locator(`[data-zone="battlefield"][data-owner="${owner}"] [data-card="${name}"]`)
    .first()
}
const button = (scene: Scene, name: string | RegExp) =>
  scene.page.getByRole('button', { name, exact: typeof name === 'string' })

const RESULT_TIMEOUT = 20_000

/**
 * Ends a scene on the result it is named for. A result that never shows marks the scene
 * blocked, so a broken outcome cannot pass as played.
 */
async function showsResult(
  scene: Scene,
  what: string,
  target: Locator | (() => Promise<unknown>),
  state: 'visible' | 'hidden' = 'visible',
) {
  try {
    await (typeof target === 'function'
      ? target()
      : target.first().waitFor({ state, timeout: RESULT_TIMEOUT }))
  } catch (error) {
    await setCaption(scene, `Blocked: ${what} did not happen`)
    await beat(scene, 3000)
    scene.endMark = Date.now() - scene.t0
    throw error
  }
}
const lifeOf = (scene: Scene, player: 'self' | 'opponent', life: number) =>
  scene.page.locator(`[data-player="${player}"] [data-life="${life}"]`)

async function enableFullControl(scene: Scene) {
  const menu = button(scene, 'Board options')
  await press(scene, menu)
  await press(scene, button(scene, 'Full control'))
  await press(scene, menu)
}

/** A single target can submit automatically. */
async function submitTargetsIfPending(scene: Scene) {
  const submit = scene.page
    .locator('[data-prompt="targets"]')
    .getByRole('button', { name: /^Confirm(?: \(\d+\))?$/ })
  await beat(scene, 800)
  if (await submit.isVisible().catch(() => false)) {
    await press(scene, submit)
  }
}

const readingScenes: SceneDef[] = [
  {
    id: 'catalog-reading',
    title: 'Read before picking or editing',
    async run(scene) {
      const { page } = scene
      await page.goto('/play/replay')
      const cold = await page.evaluate(async () => {
        const path = '/src/shared/cards/card-index.ts'
        const { loadCardIndex } = await import(path)
        const start = performance.now()
        const index = await loadCardIndex()
        const entry = performance
          .getEntriesByType('resource')
          .find((resource) => resource.name.endsWith('card-index.json.br')) as
          PerformanceResourceTiming | undefined
        return {
          readyMs: performance.now() - start,
          present: !!index.card('Parting Gust')?.mechanicHelp?.length,
          indexDownloadMs: entry?.duration,
          transferBytes: entry?.transferSize,
          decodedBytes: entry?.decodedBodySize,
        }
      })
      console.log('Cold card index load:', JSON.stringify(cold))
      expect(cold.present).toBe(true)
      await authenticateShell(page, 'reading')
      await page.goto('/decks')
      await page.getByRole('button', { name: 'Import deck', exact: true }).click()
      await page
        .getByRole('textbox', { name: 'Paste your deck list' })
        .fill('Deck\n1 Parting Gust\n1 Octomancer\n58 Plains')
      await page.getByRole('button', { name: 'Open', exact: true }).click()
      const deck = page.getByRole('button', { name: 'Parting Gust', exact: true })
      await deck.waitFor({ timeout: 60_000 })
      await deck.focus()
      await deck.hover()
      const reading = page.getByRole('complementary', { name: 'Parting Gust inspection' })
      await expect(reading).toContainText('before its other effects.')
      await begin(scene, 'Read Parting Gust before making a deck change')
      await deck.press('i')
      await expect(reading).toBeFocused()
      await page.getByRole('button', { name: 'Octomancer', exact: true }).hover()
      await expect(reading).toBeFocused()
      await reading.press('Escape')
      await expect(deck).toBeFocused()
      await expect(reading).toBeHidden()
      const library = await page.evaluate(async () => {
        const indexPath = '/src/shared/cards/card-index.ts'
        const { loadCardIndex } = await import(indexPath)
        const begin = performance.now()
        const index = await loadCardIndex()
        return {
          warmLookupMs: performance.now() - begin,
          metadataPresent: Boolean(index.card('Parting Gust')?.mechanicHelp?.length),
          indexDownload: performance
            .getEntriesByType('resource')
            .filter((entry) => entry.name.includes('card-index.json.br'))
            .map((entry) => {
              const resource = entry as PerformanceResourceTiming
              return {
                duration: resource.duration,
                transferBytes: resource.transferSize,
                decodedBytes: resource.decodedBodySize,
              }
            }),
        }
      })
      console.log('Warm card index load:', JSON.stringify(library))
      expect(library.metadataPresent).toBe(true)
      await page.getByRole('button', { name: 'Add cards', exact: true }).click()
      const takeOut = page.getByRole('button', { name: /^Take out Parting Gust/ })
      await expect(takeOut).toBeVisible()
      await press(scene, takeOut)
      await expect(takeOut).toBeHidden()

      await page.goto('/play/limited?mode=draft')
      await page.getByRole('button', { name: 'Change set', exact: true }).click()
      await page.getByRole('textbox', { name: 'Search sets' }).fill('BLB')
      await page.getByRole('button', { name: /BLB.*Bloomburrow/ }).click()
      // Use a reproducible pack with Star Charter next to Emberheart Challenger.
      await page.evaluate(() => {
        Math.random = () => 42 / 2 ** 31
      })
      await page.getByRole('button', { name: 'Start Draft', exact: true }).click()
      const pack = page.locator('button[data-card]')
      await expect(pack.first()).toBeVisible({ timeout: 90_000 })
      const pool = page.getByRole('complementary', { name: 'Draft pool', exact: true })
      await expect(pool).toContainText('0 cards')
      const inspect = (name: string) =>
        page.getByRole('complementary', { name: `${name} inspection`, exact: true })
      const neighbor = pack.first()
      await expect(neighbor).toHaveAttribute('data-card', 'Emberheart Challenger')
      const chosen = pack.nth(1)
      const name = 'Star Charter'
      await expect(chosen).toHaveAttribute('data-card', name)
      await neighbor.hover()
      await expect(inspect('Emberheart Challenger')).toBeVisible()
      await expect(pool).toContainText('0 cards')
      await setCaption(scene, 'Inspection does not pick the card')
      await beat(scene, PACE.read)
      const box = (await chosen.boundingBox())!
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      expect(
        await chosen.evaluate((card, { x, y }) => card.contains(document.elementFromPoint(x, y)), {
          x,
          y,
        }),
        'the open reader must leave the neighboring pick center clickable',
      ).toBe(true)
      const content = async () => {
        const reader = inspect(name)
        await expect(reader).toBeVisible()
        return {
          rules: await reader.locator('[data-card-rules]').allTextContents(),
          help: await reader.locator('[data-mechanic-help]').allTextContents(),
        }
      }
      await page.mouse.move(x, y)
      const before = await content()
      expect(before.rules.join('')).toContain('look at the top four cards')
      expect(before.help.join('')).toContain(
        "can't be blocked except by creatures with flying or reach",
      )
      await setCaption(scene, 'Move straight to the next pick without the reader blocking it')
      await beat(scene, PACE.read)
      await page.mouse.click(x, y)
      await expect(pool).toContainText('1 card')
      await pool.getByText(name, { exact: true }).hover()
      expect(await content()).toEqual(before)
      await setCaption(scene, 'The chosen card has the same rules and help in the draft pool')
      await beat(scene, PACE.read)
    },
  },
  {
    id: 'card-reading',
    title: 'Read a card without playing it',
    async run(scene) {
      const { page } = scene
      await startPuzzle(page, 'card-reading')
      const inspect = (name: string) =>
        page.locator('#lens').getByRole('complementary', { name: `${name} inspection` })
      const quasit = onBattlefield(scene, 'Bothersome Quasit', 'self')
      await quasit.hover()
      await expect(
        inspect('Bothersome Quasit').getByRole('heading', { name: 'Goad' }),
      ).toBeVisible()
      await expect(
        inspect('Bothersome Quasit').getByRole('heading', { name: 'Menace' }),
      ).toBeVisible()
      await expect(inspect('Bothersome Quasit')).toContainText(
        "Goaded creatures your opponents control can't block.",
      )
      await begin(scene, 'Read the Goad action and keep the separate blocking rule')
      await beat(scene, PACE.read)

      const dense = onBattlefield(scene, 'Ice Cauldron', 'self')
      await dense.focus()
      const reader = inspect('Ice Cauldron')
      const rules = reader.locator('[data-card-rules]')
      await expect(rules).toContainText('You may exile a nonland card from your hand.')
      await expect(rules).toContainText('Spend this mana only to cast the last card exiled')
      const range = await reader.evaluate((node) => {
        const top = node.scrollTop
        const max = node.scrollHeight - node.clientHeight
        return { top, max }
      })
      expect(range.top).toBe(0)
      expect(range.max).toBeGreaterThan(0)
      await dense.press('Tab')
      await expect(reader).toBeFocused()
      await setCaption(scene, 'Scroll one reading region from the first instruction to the last')
      await reader.press('End')
      await expect
        .poll(() =>
          reader.evaluate((node) =>
            Math.abs(node.scrollHeight - node.clientHeight - node.scrollTop),
          ),
        )
        .toBeLessThan(1)
      await quasit.hover()
      await expect(reader).toBeFocused()
      await beat(scene, PACE.read)
      await reader.press('Escape')
      await expect(dense).toBeFocused()

      const gift = handNamed(scene, 'Parting Gust')
      await gift.focus()
      const gust = inspect('Parting Gust')
      await expect(gust.getByRole('heading', { name: 'Gift a tapped Fish' })).toBeVisible()
      await expect(gust).toContainText('before its other effects.')
      await expect(gust.locator('[data-card-rules]')).toContainText(
        'at the beginning of the next end step.',
      )
      await setCaption(scene, 'A promised Fish arrives before the spell’s other effects')
      await beat(scene, PACE.read)
      await handNamed(scene, 'Octomancer').focus()
      await expect(
        inspect('Octomancer').getByRole('heading', { name: 'Gift an Octopus' }),
      ).toBeVisible()
      await expect(inspect('Octomancer')).toContainText('when it enters')
      await setCaption(scene, 'A permanent gives its gift when it enters')
      await beat(scene, PACE.read)

      const replay = await page.evaluate(async () => {
        const path = '/src/engine/runtime/gre-store.ts'
        const { greStore } = await import(path)
        return greStore.browserReplaySnapshot()
      })
      if (!replay?.batches?.length) {
        throw new Error('No replay frames were retained')
      }
      const transfer = JSON.stringify(replay)
      await page.goto('/play/replay')
      await page
        .locator('input[type=file]')
        .first()
        .setInputFiles({
          name: 'card-reading.greplay.json',
          mimeType: 'application/json',
          buffer: Buffer.from(transfer),
        })
      await page.getByRole('button', { name: 'Start replay', exact: true }).click()
      const resume = page.getByRole('button', { name: 'Let it go', exact: true })
      if (await resume.isVisible()) {
        await resume.click()
      }
      await page.getByRole('slider', { name: 'Scrub' }).press('End')
      await handNamed(scene, 'Parting Gust').focus()
      await expect(
        inspect('Parting Gust').getByRole('heading', { name: 'Gift a tapped Fish' }),
      ).toBeVisible()
      await expect(page.locator('[data-board] [data-action-confirm]:enabled')).toHaveCount(0)
      await setCaption(scene, 'The same card and help read from the replay without live controls')
      console.log('Reading replay bytes:', Buffer.byteLength(transfer))
      await beat(scene, PACE.read)
    },
  },
]

const castEffectScenes: SceneDef[] = ['kicker', 'bargain'].flatMap((mechanic) =>
  [false, true].map((paid): SceneDef => ({
    id: `${mechanic}-${paid ? 'paid' : 'plain'}`,
    title: `${paid ? 'Pay' : 'Decline'} ${mechanic}`,
    async run(scene) {
      const { page } = scene
      const kicker = mechanic === 'kicker'
      const spell = kicker ? 'Burst Lightning' : 'Torch the Tower'
      await startPuzzle(page, `compare-fixed-${mechanic}`)
      await enableFullControl(scene)
      await press(scene, handNamed(scene, spell))
      const prompt = page.locator('[data-prompt="castingOptions"]')
      const choose = (id: number) => prompt.locator(`button[data-cto-id="${id}"]`)
      const effects = prompt.locator('[data-cast-effect]')
      await expect(effects).toHaveText([kicker ? '4 damage' : '3 damage · Scry 1', '2 damage'])
      const shared = kicker ? 'to any target' : 'would die this turn, exile it instead.'
      await expect(choose(0)).toContainText(shared)
      await expect(choose(1)).toContainText(shared)
      await begin(scene, `${spell}: compare each offered effect with its added cost`)
      await beat(scene, PACE.read)
      await press(scene, choose(paid ? 1 : 0))

      const targetPrompt = page.locator('[data-prompt="targets"]')
      const payPrompt = page.locator('[data-prompt="selectN"]').filter({
        has: page.getByRole('button', { name: 'Pay cost', exact: true }),
      })
      const artifact = onBattlefield(scene, 'Ornithopter', 'self')
      const victim = onBattlefield(scene, 'Centaur Courser', 'opponent')
      const target = kicker ? page.locator('[data-player="opponent"]') : victim
      async function payArtifact() {
        await setCaption(scene, 'Bargain pays with the offered artifact')
        await press(scene, artifact)
        await press(scene, payPrompt.getByRole('button', { name: 'Pay cost', exact: true }))
      }
      await expect(targetPrompt.or(payPrompt).first()).toBeVisible()
      if (!kicker && paid && (await payPrompt.isVisible())) {
        await payArtifact()
      }
      await expect(targetPrompt).toBeVisible()
      await press(scene, target)
      await submitTargetsIfPending(scene)
      if (!kicker && paid && (await artifact.isVisible())) {
        await payPrompt.waitFor({ state: 'visible', timeout: 8_000 })
        await payArtifact()
      }
      const resolve = button(scene, 'Resolve')
      await expect(resolve).toBeVisible()
      await setCaption(scene, `Resolve ${spell}`)
      await press(scene, resolve)
      if (kicker) {
        await expect(lifeOf(scene, 'opponent', paid ? 16 : 18)).toBeVisible()
      } else if (paid) {
        const scry = page.locator('[data-prompt="group"]')
        await expect(scry).toBeVisible()
        await press(scene, scry.getByRole('button', { name: 'Done', exact: true }))
        await expect(artifact).toBeHidden()
        await expect(victim).toBeHidden()
        await expect(page.getByRole('button', { name: /^Opponent exile, 1\b/ })).toBeVisible()
      } else {
        await expect(victim).toBeVisible()
        await expect(artifact).toBeVisible()
        await expect(page.locator('[data-prompt="group"]')).toBeHidden()
      }
      await setCaption(scene, paid ? 'The modified cast resolved' : 'The ordinary cast resolved')
      await beat(scene, PACE.read)
    },
  })),
)

const scenes: SceneDef[] = [
  {
    id: 'opening-hand',
    title: 'Opening hand',
    async run(scene) {
      const { page } = scene
      await startMatch(page, {
        seat1Deck:
          '14 Forest\n10 Mountain\n8 Grizzly Bears\n8 Lightning Bolt\n8 Hill Giant\n8 Centaur Courser\n4 Giant Growth',
        seat2Deck: '60 Plains',
      })
      const opening = page.locator('[data-prompt="mulligan"]')
      await opening.waitFor({ state: 'visible', timeout: 60_000 })
      await begin(scene, 'Opening hand: keep or mulligan')
      await snapshot(scene, 'opening')
      await press(scene, opening.getByRole('button', { name: 'Mulligan', exact: true }), {
        read: 3500,
      })
      await snapshot(scene, 'redrawn')
      await press(scene, opening.getByRole('button', { name: 'Keep hand', exact: true }), {
        read: 3000,
      })
      await snapshot(scene, 'kept')
      const grouping = page.locator('[data-prompt="group"]')
      await grouping.waitFor({ state: 'visible', timeout: 15_000 })
      await setCaption(scene, 'Mulligan: choose a card for the bottom')
      await press(scene, grouping.locator('[data-instance-id]').first())
      await press(scene, grouping.getByRole('button', { name: 'Confirm', exact: true }))
      await showsResult(scene, 'Keeping six cards', () =>
        expect(page.locator('[data-zone="hand"][data-owner="self"] [data-card]')).toHaveCount(6, {
          timeout: RESULT_TIMEOUT,
        }),
      )
      await beat(scene, 2000)
    },
  },
  {
    id: 'land-and-creature',
    title: 'Play a land, cast a creature',
    async run(scene) {
      await startPuzzle(scene.page, 'demo-land-creature')
      await begin(scene, 'Play a land')
      await press(scene, handNamed(scene, 'Mountain'))
      await setCaption(scene, 'Cast a creature: lands pay for it')
      await press(scene, handNamed(scene, 'Hill Giant'))
      await showsResult(scene, 'Hill Giant entering', onBattlefield(scene, 'Hill Giant', 'self'))
      await beat(scene, 2500)
    },
  },
  {
    id: 'target',
    title: 'Targeted spell',
    async run(scene) {
      const { page } = scene
      await startPuzzle(page, 'demo-bolt-creature')
      await begin(scene, 'Full control: spells wait on the stack')
      await enableFullControl(scene)
      await setCaption(scene, 'Targeted spell')
      await press(scene, handNamed(scene, 'Lightning Bolt'))
      const prompt = page.locator('[data-prompt="targets"]')
      await prompt.waitFor({ state: 'visible', timeout: 15_000 })
      await setCaption(scene, 'Choose a target')
      await press(scene, onBattlefield(scene, 'Centaur Courser', 'opponent'), { read: 2500 })
      await submitTargetsIfPending(scene)
      await setCaption(scene, 'Spell on the stack, target marked')
      await snapshot(scene, 'on-stack')
      await beat(scene, 3500)
      await press(scene, button(scene, 'Resolve'))
      await showsResult(
        scene,
        'Centaur Courser dying',
        onBattlefield(scene, 'Centaur Courser', 'opponent'),
        'hidden',
      )
      await beat(scene, 2000)
    },
  },
  {
    id: 'scry',
    title: 'Scry',
    async run(scene) {
      const { page } = scene
      await startPuzzle(page, 'scry-wall-of-runes')
      await begin(scene, 'Scry')
      await press(scene, handNamed(scene, 'Wall of Runes'))
      const grouping = page.locator('[data-prompt="group"]')
      await grouping.waitFor({ state: 'visible', timeout: 15_000 })
      await snapshot(scene, 'group')
      await press(scene, grouping.getByRole('button', { name: 'Bottom of library' }), {
        read: 3000,
      })
      await press(scene, grouping.getByRole('button', { name: 'Done', exact: true }))
      await showsResult(scene, 'Finishing the scry', grouping, 'hidden')
      await showsResult(
        scene,
        'Wall of Runes entering',
        onBattlefield(scene, 'Wall of Runes', 'self'),
      )
    },
  },
  {
    id: 'modal',
    title: 'Modal spell',
    async run(scene) {
      const { page } = scene
      await startPuzzle(page, 'modal-etb')
      await begin(scene, 'Modal spell: choose a mode')
      await press(scene, handNamed(scene, 'Trufflesnout'))
      await press(
        scene,
        page.locator('[data-prompt="castingOptions"]').getByRole('button', { name: /gain 4 life/ }),
        { read: 3500 },
      )
      await snapshot(scene, 'after-mode')
      await showsResult(scene, 'Gaining 4 life', lifeOf(scene, 'self', 24))
      await beat(scene, 2500)
    },
  },
  {
    id: 'search',
    title: 'Library search',
    async run(scene) {
      const { page } = scene
      await startPuzzle(page, 'mystical-teachings-flat-search')
      await begin(scene, 'Library search')
      await press(scene, handNamed(scene, 'Mystical Teachings'))
      const prompt = page.locator('[data-prompt="search"]')
      await prompt.waitFor({ state: 'visible', timeout: 15_000 })
      await press(scene, prompt.getByRole('button', { name: 'Lightning Bolt' }), { read: 3500 })
      await press(scene, prompt.getByRole('button', { name: 'Confirm (1)' }))
      await showsResult(
        scene,
        'Lightning Bolt reaching the hand',
        handNamed(scene, 'Lightning Bolt'),
      )
      await beat(scene, 2000)
    },
  },
  {
    id: 'choose-cards',
    title: 'Choose cards',
    async run(scene) {
      const { page } = scene
      await startPuzzle(page, 'core-cleanup-discard')
      await begin(scene, 'Choose cards to discard')
      await press(scene, handNamed(scene, 'Divination'))
      await beat(scene, 2000)
      await press(scene, button(scene, 'Pass turn'))
      const prompt = page.locator('[data-prompt="selectN"]')
      await prompt.waitFor({ state: 'visible', timeout: 15_000 })
      await snapshot(scene, 'cleanup')
      await press(scene, prompt.getByRole('button', { name: 'Mountain', exact: true }), {
        read: 3500,
      })
      await snapshot(scene, 'picked')
      await press(scene, prompt.getByRole('button', { name: /^Confirm(?: \(1\))?$/ }))
      await showsResult(scene, 'Discarding the Mountain', handNamed(scene, 'Mountain'), 'hidden')
      await beat(scene, 1500)
    },
  },
  {
    id: 'pay-x',
    title: 'Pay X',
    async run(scene) {
      const { page } = scene
      await startPuzzle(page, 'greedy-x-cost-payable')
      await begin(scene, 'Pay X')
      await press(scene, handNamed(scene, 'Light Up the Night'))
      const prompt = page.locator('[data-prompt="numericInput"]')
      await prompt.waitFor({ state: 'visible', timeout: 15_000 })
      await press(scene, button(scene, 'Increase X'), { read: 2500 })
      await press(scene, button(scene, 'Increase X'))
      await press(scene, button(scene, /^Choose X = 2/))
      await press(scene, button(scene, 'Target opponent'))
      await submitTargetsIfPending(scene)
      await snapshot(scene, 'after-x')
      await showsResult(scene, 'Two damage winning the game', page.locator('[data-outcome="win"]'))
      await beat(scene, 2500)
    },
  },
  {
    id: 'optional',
    title: 'Optional yes/no',
    async run(scene) {
      const { page } = scene
      await startPuzzle(page, 'commander-return-self-bolt')
      await begin(scene, 'Optional choice: return a commander?')
      await press(scene, handNamed(scene, 'Lightning Bolt'))
      const prompt = page.locator('[data-prompt="targets"]')
      await prompt.waitFor({ state: 'visible', timeout: 15_000 })
      await press(scene, onBattlefield(scene, 'Arabella, Abandoned Doll', 'self'), { read: 2000 })
      await submitTargetsIfPending(scene)
      const optional = page.locator('[data-prompt="optionalAction"]')
      await optional.waitFor({ state: 'visible', timeout: 15_000 })
      await press(scene, optional.getByRole('button', { name: 'Command zone', exact: true }), {
        read: 3500,
      })
      await showsResult(
        scene,
        'The commander returning to the command zone',
        page.getByRole('region', { name: 'Cards outside your hand' }).getByRole('button', {
          name: /^Cast Arabella, Abandoned Doll from command zone, costs /,
        }),
      )
      await beat(scene, 2500)
    },
  },
  {
    id: 'attack',
    title: 'Declare attackers, damage assignment',
    async run(scene) {
      const { page } = scene
      await startPuzzle(page, 'double-block-damage-assign')
      await begin(scene, 'Declare attackers')
      const prompt = page.locator('[data-prompt="attackers"]')
      await press(scene, onBattlefield(scene, 'Craw Wurm', 'self'), {
        read: 3000,
      })
      await press(scene, prompt.getByRole('button', { name: 'Attack with 1', exact: true }))
      const assign = page.locator('[data-prompt="assignDamage"]')
      await assign.waitFor({ state: 'visible', timeout: 15_000 })
      await setCaption(scene, 'Combat damage assignment: split six damage')
      await beat(scene, 3500)
      const submit = assign.getByRole('button', { name: 'Assign damage', exact: true })
      for (const blocker of [
        'Grizzly Bears',
        'Runeclaw Bear',
        'Grizzly Bears',
        'Runeclaw Bear',
        'Grizzly Bears',
        'Runeclaw Bear',
      ]) {
        if (await submit.isEnabled()) {
          break
        }
        await press(scene, assign.getByRole('button', { name: `Assign 1 damage to ${blocker}` }), {
          read: PACE.step,
        })
      }
      await press(scene, submit, { read: 2500 })
      for (const blocker of ['Grizzly Bears', 'Runeclaw Bear']) {
        await showsResult(
          scene,
          `${blocker} dying`,
          onBattlefield(scene, blocker, 'opponent'),
          'hidden',
        )
      }
      await beat(scene, 2500)
    },
  },
  {
    id: 'blockers',
    title: 'Declare blockers',
    async run(scene) {
      const { page } = scene
      await startPuzzle(page, 'declare-blockers')
      await begin(scene, 'Declare blockers')
      const prompt = page.locator('[data-prompt="blockers"]')
      const blockers = prompt
        .getByRole('region', { name: 'Your creatures' })
        .getByRole('button', { name: /^Centaur Courser/ })
      const attacker = onBattlefield(scene, 'Juggernaut', 'opponent')
      await expect(blockers).toHaveCount(2)
      for (const blocker of await blockers.all()) {
        await press(scene, blocker, { read: PACE.step })
        await press(scene, attacker, { read: PACE.step })
      }
      await press(scene, prompt.getByRole('button', { name: 'Block with 2', exact: true }))
      await snapshot(scene, 'after-block')
      await showsResult(
        scene,
        'Juggernaut dying in combat',
        onBattlefield(scene, 'Juggernaut', 'opponent'),
        'hidden',
      )
      await beat(scene, 3000)
    },
  },
  {
    id: 'stack',
    title: 'The stack',
    async run(scene) {
      const { page } = scene
      await startPuzzle(page, 'counterspell-response')
      await begin(scene, 'A spell is on the stack: respond')
      await enableFullControl(scene)
      await press(scene, handNamed(scene, 'Counterspell'))
      const prompt = page.locator('[data-prompt="targets"]')
      await prompt.waitFor({ state: 'visible', timeout: 15_000 })
      await press(scene, prompt.getByRole('button', { name: 'Lightning Bolt' }), { read: 2500 })
      await submitTargetsIfPending(scene)
      await setCaption(scene, 'Two spells on the stack: resolve the top one')
      await snapshot(scene, 'two-on-stack')
      await beat(scene, 3500)
      await press(scene, button(scene, 'Resolve'))
      await showsResult(scene, 'Emptying the stack', page.locator('[data-board][data-stack="0"]'))
      await showsResult(scene, 'Surviving at 3 life', lifeOf(scene, 'self', 3))
      await beat(scene, 2500)
    },
  },
  {
    id: 'outcome',
    title: 'Match outcome',
    async run(scene) {
      const { page } = scene
      await startPuzzle(page, 'gre-game-over-bolt')
      await begin(scene, 'Match outcome')
      await press(scene, handNamed(scene, 'Lightning Bolt'))
      const prompt = page.locator('[data-prompt="targets"]')
      await prompt.waitFor({ state: 'visible', timeout: 15_000 })
      await press(scene, button(scene, 'Target opponent'))
      await submitTargetsIfPending(scene)
      await snapshot(scene, 'after-target')
      await showsResult(scene, 'The match outcome', page.locator('[data-outcome="win"]'))
      await beat(scene, 4000)
    },
  },
]

for (const [index, def] of [
  ...scenes,
  ...(profile.name === 'desktop' ? [...readingScenes, ...castEffectScenes] : []),
].entries()) {
  if (ONLY && !ONLY.includes(def.id)) {
    continue
  }
  test(`${String(index + 1).padStart(2, '0')} ${def.id}`, async ({ browser }) => {
    const dir = join(OUT, profile.name)
    mkdirSync(dir, { recursive: true })
    const scene = await openScene(
      browser,
      def.id === 'card-reading' ? { ...profile, viewport: { width: 1280, height: 640 } } : profile,
      join(dir, '.video'),
    )
    let failure: unknown
    try {
      await def.run(scene)
    } catch (error) {
      failure = error
      await snapshot(scene, 'failure')
      if (scene.startMark !== null && scene.endMark === null) {
        await setCaption(scene, `Blocked: ${def.title} could not continue`)
        await beat(scene, 3000)
        scene.endMark = Date.now() - scene.t0
      }
    }
    const video = await finish(scene)
    const base = `${String(index + 1).padStart(2, '0')}-${def.id}`
    renameSync(video, join(dir, `${base}.webm`))
    writeFileSync(
      join(dir, `${base}.json`),
      JSON.stringify({
        id: def.id,
        title: def.title,
        profile: profile.name,
        startMs: scene.startMark,
        endMs: scene.endMark,
        captions: scene.captions,
        failed: failure ? String(failure) : null,
      }),
    )
    if (failure) {
      throw failure instanceof Error ? failure : new Error(String(failure))
    }
  })
}
