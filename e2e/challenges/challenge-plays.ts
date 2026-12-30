import { expect, type Frame, type Locator, type Page } from '@playwright/test'

/**
 * One gesture through the visible board controls. `click` presses the button with that exact
 * accessible name (in the open prompt when `prompt` is set); `attack` selects the named attackers
 * and submits; `block` assigns each blocker to an attacker and submits.
 */
export type PlayStep =
  | { click: string; prompt?: boolean }
  | { attack: string[] }
  | { block: [blocker: string, attacker: string][] }

/** How each bundled puzzle is solved, and the tempting line that must not solve it. */
export type ChallengePlay = { solution: PlayStep[]; miss: PlayStep[] }

const cast = (card: string): PlayStep => ({ click: `Cast ${card}` })
const choose = (option: string): PlayStep => ({ click: option, prompt: true })

export const CHALLENGE_PLAYS: Record<string, ChallengePlay> = {
  'bolt-at-three-v1': {
    solution: [cast('Lightning Bolt'), choose('Target opponent')],
    miss: [],
  },
  'grow-for-lethal-v1': {
    solution: [cast('Giant Growth'), choose('Grizzly Bears'), { attack: ['Grizzly Bears'] }],
    miss: [{ attack: ['Grizzly Bears'] }],
  },
  'clear-the-way-v1': {
    solution: [
      cast('Pacifism'),
      choose('Wall of Omens'),
      { attack: ['Centaur Courser', 'Centaur Courser'] },
    ],
    miss: [{ attack: ['Centaur Courser', 'Centaur Courser'] }],
  },
  'growth-curve-v1': {
    solution: [cast('Memnite'), cast('Runeclaw Bear'), { attack: ['Cloudfin Raptor'] }],
    miss: [cast('Runeclaw Bear'), cast('Memnite'), { attack: ['Cloudfin Raptor'] }],
  },
  'lead-from-the-front-v1': {
    solution: [
      cast('Scale Up'),
      choose('Wild Beastmaster'),
      { attack: ['Wild Beastmaster', 'Eager Cadet', "Mons's Goblin Raiders"] },
    ],
    miss: [
      cast('Scale Up'),
      choose('Eager Cadet'),
      { attack: ['Wild Beastmaster', 'Eager Cadet', "Mons's Goblin Raiders"] },
    ],
  },
  'the-last-page-v1': {
    solution: [cast('Divination'), cast('Words of Wisdom')],
    miss: [cast('Words of Wisdom'), cast('Divination')],
  },
  'open-mana-v1': {
    solution: [cast('Defense Grid'), cast('Sizzle')],
    miss: [cast('Sizzle'), cast('Defense Grid')],
  },
  'one-more-turn-v1': {
    solution: [cast('Lone Missionary'), { block: [['Wall of Omens', 'Colossal Dreadmaw']] }],
    miss: [cast('Swords to Plowshares'), choose('Colossal Dreadmaw')],
  },
  'fresh-ground-v1': {
    solution: [
      { click: 'Play Evolving Wilds' },
      {
        click:
          'Evolving Wilds — Search your library for a basic land card, put it onto the battlefield tapped, then shuffle.',
      },
      choose('Plains'),
      choose('Confirm (1)'),
      { attack: ['Steppe Lynx'] },
    ],
    miss: [{ click: 'Play Plains' }, { attack: ['Steppe Lynx'] }],
  },
  'hot-start-v1': {
    solution: [
      cast('Monastery Swiftspear'),
      cast('Shock'),
      choose('Target opponent'),
      { attack: ['Monastery Swiftspear'] },
    ],
    miss: [
      cast('Shock'),
      choose('Target opponent'),
      cast('Monastery Swiftspear'),
      { attack: ['Monastery Swiftspear'] },
    ],
  },
  'hold-the-wall-v1': {
    solution: [
      { click: 'Pass turn' },
      { block: [['Wall of Wood', 'Colossal Dreadmaw']] },
      cast('Titanic Growth'),
      choose('Wall of Wood'),
    ],
    miss: [
      cast('Titanic Growth'),
      choose('Wall of Wood'),
      { block: [['Wall of Wood', 'Colossal Dreadmaw']] },
    ],
  },
  'small-bite-v1': {
    solution: [
      cast('Prey Upon'),
      choose('Typhoid Rats'),
      choose('Colossal Dreadmaw'),
      { attack: ['Hill Giant'] },
    ],
    miss: [
      cast('Prey Upon'),
      choose('Hill Giant'),
      choose('Colossal Dreadmaw'),
      { attack: ['Typhoid Rats'] },
    ],
  },
  'all-in-v1': {
    solution: [
      cast('Seething Song'),
      cast('Lightning Bolt'),
      choose('Target opponent'),
      cast('Blaze'),
      choose('Increase X'),
      choose('Increase X'),
      choose('Increase X'),
      choose('Choose X = 3'),
      choose('Target opponent'),
    ],
    miss: [
      cast('Lightning Bolt'),
      choose('Target opponent'),
      cast('Blaze'),
      choose('Increase X'),
      choose('Choose X = 1'),
      choose('Target opponent'),
    ],
  },
  'last-rites-v1': {
    solution: [cast('Pyroclasm')],
    miss: [{ attack: ['Zulaport Cutthroat', "Mons's Goblin Raiders", "Mons's Goblin Raiders"] }],
  },
  'borrowed-strength-v1': {
    solution: [
      cast('Act of Treason'),
      choose('Colossal Dreadmaw'),
      cast('Fling'),
      choose('Target opponent'),
      choose('Colossal Dreadmaw'),
      choose('Sacrifice'),
    ],
    miss: [
      cast('Act of Treason'),
      choose('Colossal Dreadmaw'),
      { attack: ['Colossal Dreadmaw', 'Grizzly Bears'] },
    ],
  },
  'one-is-enough-v1': {
    solution: [
      cast('Basilisk Collar'),
      { click: 'Basilisk Collar — Equip {2}' },
      choose('Colossal Dreadmaw'),
      { attack: ['Colossal Dreadmaw'] },
      choose('Assign damage'),
    ],
    miss: [
      cast('Giant Growth'),
      choose('Colossal Dreadmaw'),
      { attack: ['Colossal Dreadmaw'] },
      choose('Assign damage'),
    ],
  },
}

function result(page: Page | Frame): Locator {
  return page.getByRole('dialog').getByRole('heading', { name: /^(Solved|Not solved yet)$/ })
}

async function press(scope: Page | Frame | Locator, name: string): Promise<void> {
  const button = scope.getByRole('button', { name, exact: true }).first()
  await expect(button).toBeEnabled({ timeout: 60_000 })
  await expect(button).not.toHaveAttribute('data-moving', '')
  await button.click()
}

/** A prompt option: the button named exactly `name`, else the one whose name starts with it (a card row). */
async function pick(prompt: Locator, name: string): Promise<void> {
  const exact = prompt.getByRole('button', { name, exact: true })
  const row = prompt.getByRole('button', { name: new RegExp(`^${RegExp.escape(name)}`) })
  // Other permanents remain inspectable between target groups. Wait for
  // the actual offer, not just a visible button with the same card name.
  const actionable = prompt.locator('button:not([data-piece]), button[aria-pressed]')
  const option = exact.or(row).and(actionable).first()
  await expect(option).toBeEnabled({ timeout: 60_000 })
  await expect(option).not.toHaveAttribute('data-moving', '')
  await option.click()
}

/** Presses Pass until the declaration prompt shows; the opponent's turn can take a while to reach it. */
async function passUntil(page: Page | Frame, declare: Locator): Promise<void> {
  await expect(async () => {
    if (!(await declare.isVisible())) {
      const pass = page.getByRole('button', { name: /^(?:Pass|Next|End turn)$/ })
      if ((await pass.isVisible()) && (await pass.isEnabled({ timeout: 500 }).catch(() => false))) {
        await pass.click()
      }
    }
    await expect(declare).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 90_000, intervals: [500] })
}

/** Plays `steps`, then passes until the puzzle ends; returns the result heading. */
export async function playChallenge(
  page: Page | Frame,
  steps: PlayStep[],
  log?: (step: PlayStep) => void | Promise<void>,
): Promise<string> {
  const prompt = page.locator('[data-prompt]')
  for (const step of steps) {
    await log?.(step)
    if ('click' in step) {
      // A cast offer can wait for the previous spell to resolve.
      if (!step.prompt && step.click.startsWith('Cast ')) {
        const offer = page.getByRole('button', { name: step.click, exact: true }).first()
        const resolve = page.getByRole('button', { name: /^Resolve(?: all)?$/ }).first()
        await expect(offer.or(resolve).first()).toBeVisible({ timeout: 60_000 })
        if (!(await offer.isVisible()) && (await resolve.isVisible())) {
          await resolve.click()
        }
      }
      if (step.click === 'Pass turn') {
        // A pass sent while the board is still settling can be dropped; repeat it until the turn moves.
        await expect(async () => {
          await press(page, 'Pass turn')
          await expect(page.locator('[data-board][data-turn="1"]')).toHaveCount(0, {
            timeout: 3_000,
          })
        }).toPass({ timeout: 60_000 })
      } else {
        await (step.prompt ? pick(prompt, step.click) : press(page, step.click))
      }
    } else if ('attack' in step) {
      // With nothing left to cast first, Pass moves the turn on to combat.
      await passUntil(page, prompt.filter({ hasText: 'Declare attackers' }))
      const chosen = new Set<string>()
      for (const name of step.attack) {
        const options = prompt
          .getByRole('region', { name: 'Your creatures' })
          .locator('[aria-pressed][data-card="' + name + '"]')
        const count = await options.count()
        let picked = false
        for (let i = 0; i < count && !picked; i++) {
          const option = options.nth(i)
          const key = `${await option.getAttribute('data-instance-id')}`
          if (!chosen.has(key) && (await option.getAttribute('aria-pressed')) !== 'true') {
            await expect(option).not.toHaveAttribute('data-moving', '')
            await option.click()
            await expect(option).toHaveAttribute('aria-pressed', 'true')
            chosen.add(key)
            picked = true
          }
        }
        if (!picked) {
          throw new Error(`No attacker option for ${name}`)
        }
      }
      await press(prompt, 'Attack with ' + step.attack.length).catch(async (error: unknown) => {
        // A lethal attack can end the puzzle before the submit settles.
        if (!(await result(page).isVisible())) {
          throw error
        }
      })
    } else {
      // On the opponent's turn an instant in hand stops each step; pass until blocks are asked for.
      await passUntil(page, prompt.filter({ hasText: 'Declare blockers' }))
      for (const [blocker, attacker] of step.block) {
        await prompt
          .getByRole('region', { name: 'Your creatures' })
          .locator('[data-card="' + blocker + '"]')
          .click()
        const target = prompt.locator('[data-choice]').filter({ hasText: attacker })
        if (await target.isVisible()) {
          await target.click()
        } else {
          await prompt
            .getByRole('region', { name: 'Opponent creatures' })
            .locator('[data-card="' + attacker + '"]')
            .click()
        }
      }
      await press(prompt, `Block with ${step.block.length}`)
    }
  }
  // Pass priority, empty combat steps and the turn until the puzzle reports a result.
  const heading = result(page)
  const deadline = Date.now() + 120_000
  while (!(await heading.isVisible())) {
    if (Date.now() > deadline) {
      throw new Error('The puzzle reported no result')
    }
    for (const name of [
      'Resolve all',
      'Resolve',
      'No blocks',
      'No attacks',
      'Pass turn',
      'Pass',
      'Next',
      'End turn',
    ]) {
      const button = page.getByRole('button', { name, exact: true }).first()
      if (
        (await button.isVisible()) &&
        (await button.isEnabled({ timeout: 500 }).catch(() => false))
      ) {
        await button.click().catch(() => {})
        break
      }
    }
    await page.waitForTimeout(250)
  }
  return (await heading.textContent()) ?? ''
}
