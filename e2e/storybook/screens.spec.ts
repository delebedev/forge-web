import { expect, test, type Locator, type Page } from '@playwright/test'
import { deviceProfiles } from '../../.storybook/device-profiles.mts'
import { deviceContext } from '../../tools/dev/story-browser.mts'
import { observeStory, render } from './render'

test.beforeEach(observeStory)
test.use({ actionTimeout: 10_000 })

test('starting and stopping a recap switches between the recorded and live turns', async ({
  page,
}) => {
  await page.clock.install()
  await render(page, 'motion--recap-across-turns')
  // Let the story mount normally, then hold the recorded position until Stop.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000))
  const status = page.getByRole('status', { name: 'Match status' })
  const phases = page.getByRole('navigation', { name: 'Turn phases' })
  await page.getByRole('button', { name: 'Replay resolution' }).press('Enter')
  await expect(status).toContainText('Replay · Turn 4')
  await expect(status).toContainText('Opponent’s turn')
  await expect(phases.getByText('Main 2')).toHaveAttribute('aria-current', 'step')
  await page.getByRole('button', { name: 'Stop replay' }).press('Enter')
  await expect(status).toContainText('Turn 5')
  await expect(status).not.toContainText('Replay')
  await expect(phases.getByText('Main 1')).toHaveAttribute('aria-current', 'step')
})

test.describe('Play on a phone', () => {
  test.use(deviceContext(deviceProfiles.iphone))

  test('landscape setup keeps the matchup and Start game in view', async ({ page }) => {
    const { screen, insets } = deviceProfiles.iphone
    await render(page, 'play-game-setup--matchup', { viewport: screen, deviceProfile: 'iphone' })
    const matchup = page.getByRole('complementary', { name: 'Next game' })
    const start = matchup.getByRole('button', { name: 'Start game' })
    const friend = matchup.getByRole('link', { name: 'Play with a friend' })
    await expect(start).toBeInViewport({ ratio: 1 })
    await expect(friend).toBeInViewport({ ratio: 1 })
    const friendBounds = (await friend.boundingBox())!
    expect(friendBounds.x + friendBounds.width).toBeLessThanOrEqual(screen.width - insets.right)
    expect(friendBounds.y + friendBounds.height).toBeLessThanOrEqual(screen.height - insets.bottom)

    const collection = page.getByRole('region', { name: 'Choose your deck' })
    const yourDecks = collection.getByRole('heading', { name: 'Your decks' })
    expect((await yourDecks.boundingBox())!.x).toBeGreaterThanOrEqual(insets.left)
    await expect(collection.getByRole('button', { name: 'Import deck' })).toHaveCSS(
      'min-height',
      '36px',
    )
    const matchupBounds = await matchup.boundingBox()
    await collection.getByRole('heading', { name: 'Ready-made decks' }).hover()
    await page.mouse.wheel(0, 500)
    await expect(collection.getByRole('button', { name: /Krenko.*100 cards/ })).toBeInViewport()
    expect(await matchup.boundingBox()).toEqual(matchupBounds)

    await matchup.getByRole('button', { name: 'Four players' }).tap()
    const lastSeat = matchup.getByRole('group', { name: 'Opponent 3' })
    await expect(lastSeat).toBeInViewport({ ratio: 1 })
    const brackets = matchup.getByRole('button', { name: 'Check bracket' })
    await expect(brackets).toHaveCount(4)
    for (const bracket of await brackets.all()) {
      await expect(bracket).toBeInViewport({ ratio: 1 })
    }
    const advisory = matchup.getByText(/Updating to iOS 27 helps.*improving the four-player board/)
    const seatBounds = (await lastSeat.boundingBox())!
    expect((await advisory.boundingBox())!.y).toBeGreaterThanOrEqual(
      seatBounds.y + seatBounds.height,
    )
    await lastSeat.getByRole('button', { name: 'Change: Opponent 3' }).tap()
    await expect(page.getByRole('region', { name: 'Choose a deck: Opponent 3' })).toBeVisible()
    await expect(start).toBeInViewport({ ratio: 1 })
    await lastSeat.getByRole('button', { name: 'Cancel: Opponent 3' }).tap()
    await expect(friend).toHaveAttribute('href', '/play/friends?format=commander')
    await expect(start).toBeEnabled()

    await page.setViewportSize({ width: 874, height: 340 })
    await expect(lastSeat).toBeInViewport({ ratio: 1 })
    await advisory.scrollIntoViewIfNeeded()
    await expect(advisory).toBeInViewport({ ratio: 1 })
    await expect(start).toBeInViewport({ ratio: 1 })
    await expect(friend).toBeInViewport({ ratio: 1 })

    const archenemy = matchup.getByRole('button', { name: /Archenemy.*3 vs 1/ })
    await archenemy.tap()
    await expect(archenemy).toHaveAttribute('aria-pressed', 'true')
    await expect(matchup.getByRole('group', { name: 'Teammate 1' })).toBeInViewport({ ratio: 1 })
    await expect(matchup.getByRole('group', { name: 'Teammate 2' })).toBeInViewport({ ratio: 1 })
    const boss = matchup.getByRole('group', { name: 'Archenemy' })
    await expect(boss).toBeInViewport({ ratio: 1 })
    await boss.getByRole('button', { name: 'Change: Archenemy' }).tap()
    await expect(page.getByRole('region', { name: 'Choose a deck: Archenemy' })).toBeVisible()
    await boss.getByRole('button', { name: 'Cancel: Archenemy' }).tap()
    const invite = matchup.getByRole('link', { name: 'Invite friends' })
    await expect(invite).toHaveAttribute('href', '/play/friends?format=commander-archenemy')
    await expect(invite).toBeInViewport({ ratio: 1 })
    await expect(start).toBeInViewport({ ratio: 1 })
    await expect(start).toBeEnabled()
  })

  test('a portrait phone can import from the empty deck list', async ({ page }) => {
    await render(page, 'play-game-setup--matchup', { viewport: { width: 402, height: 874 } })
    const collection = page.getByRole('region', { name: 'Choose your deck' })
    const importDeck = collection.getByRole('button', { name: 'Import deck' })
    await expect(importDeck).toHaveCSS('min-height', '36px')
    await expect(importDeck).toHaveCSS('user-select', 'none')
    await importDeck.tap()
    await expect(page.locator('textarea:visible')).toHaveCSS('user-select', 'text')
    await expect(page.getByRole('dialog', { name: 'Paste your deck list' })).toBeVisible()
  })

  test('the update notice floats over the deck picker without moving Start game', async ({
    page,
  }) => {
    const mode = { viewport: deviceProfiles.iphone.screen, deviceProfile: 'iphone' }
    await render(page, 'play-game-setup--matchup', mode)
    const start = page.getByRole('button', { name: 'Start game' })
    const startBounds = await start.boundingBox()
    expect(startBounds).not.toBeNull()

    await render(page, 'play-game-setup--reload-required', mode)
    await expect(page.getByRole('alert')).toBeInViewport({ ratio: 1 })
    expect(await start.boundingBox()).toEqual(startBounds)
    await start.tap({ trial: true })
  })

  test('Reload floats above a saved-game offer in landscape', async ({ page }) => {
    const { screen: viewport } = deviceProfiles.iphone
    await render(page, 'play-game-setup--reload-with-saved-game', {
      viewport,
      deviceProfile: 'iphone',
    })
    const update = page.getByRole('alert')
    const offer = page.getByRole('dialog', { name: 'Game in progress' })
    await expect(update).toBeInViewport({ ratio: 1 })
    const updateBounds = (await update.boundingBox())!
    expect(updateBounds.y + updateBounds.height).toBeLessThanOrEqual((await offer.boundingBox())!.y)
    await update.getByRole('button', { name: 'Reload' }).tap({ trial: true })
    await offer.getByRole('button', { name: 'Resume' }).tap({ trial: true })
    await page.getByRole('button', { name: 'Start game' }).tap({ trial: true })
  })

  for (const { mode, height, top, bottom } of [
    { mode: 'installed', height: 844, top: 59, bottom: 34 },
    { mode: 'browser', height: 700, top: 0, bottom: 0 },
  ]) {
    test(`What’s new scrolls and can be closed in ${mode} phone portrait`, async ({ page }) => {
      const session = await page.context().newCDPSession(page)
      await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top, bottom } })
      await render(page, 'shell-whats-new--updates', { viewport: { width: 390, height } })

      const dialog = page.getByRole('dialog', { name: "What's new" })
      const close = dialog.getByRole('button', { name: 'Close' })
      const panel = (await dialog.boundingBox())!
      const closeBounds = (await close.boundingBox())!
      expect(panel.y).toBeGreaterThanOrEqual(top)
      expect(panel.y + panel.height).toBeLessThanOrEqual(height - bottom)

      const feed = dialog.getByRole('region', { name: "What's new updates" })
      await feed.evaluate((element) => element.scrollTo(0, element.scrollHeight))
      await expect(
        dialog.getByRole('link', { name: /Join the Forge Web Discord/ }),
      ).toBeInViewport()
      expect(await close.boundingBox()).toEqual(closeBounds)
      await close.tap()
      await expect(dialog).toBeHidden()
    })
  }
})

async function moveTo(page: Page, card: Locator) {
  const target = (await card.boundingBox())!
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2)
}

async function dragTowards(page: Page, from: Locator, to: Locator) {
  await from.hover()
  await page.mouse.down()
  await moveTo(page, to)
}

for (const drop of [
  'before the reply',
  'during the first block’s move',
  'after a press crosses the reply',
] as const) {
  test(`a second block dropped ${drop} is kept`, async ({ page }) => {
    const pressCrossesReply = drop === 'after a press crosses the reply'
    if (pressCrossesReply) {
      await page.clock.install()
    }
    await render(page, 'engine-prompts--blocking-while-confirming')
    const battlefields = page.locator('[data-zone="battlefield"]')
    const first = battlefields.getByRole('button', { name: /^Walking Corpse/ })
    const second = battlefields.getByRole('button', { name: /^Grizzly Bears/ })
    const attacker = battlefields.getByRole('button', { name: /^Phyrexian Fleshgorger/ })
    const board = page.locator('[data-phase="block"]')
    const assignments = page.getByRole('complementary', { name: 'Combat assignments' })
    const reply = (index: number) =>
      page
        .getByRole('button', { name: `Deliver block ${index}` })
        .evaluate((button: HTMLButtonElement) => button.click())

    await expect(assignments).toContainText('Unblocked')
    // Hold the normal movement open so one frame suffices on a loaded runner.
    await page.locator('[data-tabletop]').evaluate((table: HTMLElement) => {
      table.style.setProperty('--speed', '2s')
    })
    await first.click()
    await attacker.click()
    await expect(board).toHaveAttribute('data-busy', 'true')
    await second.hover()
    if (pressCrossesReply) {
      // Runner delays between commands must not turn a quick press into a long press.
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000))
    }
    await page.mouse.down()
    if (pressCrossesReply) {
      await reply(1)
      await page.clock.runFor(32)
      await expect(assignments).toContainText('1 blocker')
    }
    await moveTo(page, attacker)
    if (drop === 'during the first block’s move') {
      await reply(1)
      await expect(first).toHaveAttribute('data-moving', '')
    }
    await page.mouse.up()
    if (pressCrossesReply) {
      await page.clock.resume()
    }
    if (drop === 'before the reply') {
      await expect(assignments).toContainText('Unblocked')
      await reply(1)
    }
    await expect(assignments).toContainText('1 blocker')
    await expect(board).toHaveAttribute('data-busy', 'true')
    await reply(2)
    await expect(assignments).toContainText('2 blockers')
  })
}

test('a later drop replaces an unsent block for the same creature', async ({ page }) => {
  await render(page, 'engine-prompts--correcting-pending-block')
  const battlefields = page.locator('[data-zone="battlefield"]')
  const blocker = battlefields.getByRole('button', { name: /^Grizzly Bears/ })
  const goblin = battlefields.getByRole('button', { name: /^Raging Goblin/ })
  const giant = battlefields.getByRole('button', { name: /^Hill Giant/ })
  const assignments = page.getByRole('complementary', { name: 'Combat assignments' })
  await expect(assignments).toContainText('Hill Giant · Unblocked')
  await dragTowards(page, blocker, goblin)
  await page.mouse.up()
  await dragTowards(page, blocker, giant)
  await page
    .getByRole('button', { name: 'Finish confirming' })
    .evaluate((button: HTMLButtonElement) => button.click())
  await expect(page.locator('[data-phase="block"]')).toHaveAttribute('data-busy', 'false')
  await page.mouse.up()
  await expect(assignments).toContainText('Hill Giant · 1 blocker')
  await expect(assignments).toContainText('Raging Goblin · Unblocked')
})

test('releasing a press started during confirmation does not undo that block', async ({ page }) => {
  await render(page, 'engine-prompts--blocking-while-confirming')
  const battlefields = page.locator('[data-zone="battlefield"]')
  const blocker = battlefields.getByRole('button', { name: /^Walking Corpse/ })
  const attacker = battlefields.getByRole('button', { name: /^Phyrexian Fleshgorger/ })
  const board = page.locator('[data-phase="block"]')
  const assignments = page.getByRole('complementary', { name: 'Combat assignments' })
  await expect(assignments).toContainText('Unblocked')
  await page.locator('[data-tabletop]').evaluate((table: HTMLElement) => {
    table.style.setProperty('--speed', '2s')
  })
  await blocker.click()
  await attacker.click()
  await expect(board).toHaveAttribute('data-busy', 'true')
  await blocker.hover()
  await page.mouse.down()
  await page
    .getByRole('button', { name: 'Deliver block 1' })
    .evaluate((button: HTMLButtonElement) => button.click())
  await expect(assignments).toContainText('1 blocker')
  await page.mouse.up()
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
  await expect(board).toHaveAttribute('data-busy', 'false')
})

// Only a fresh page proves the guest editor kept the changes outside its live session.
test('an unfinished guest deck survives reload and waits for fresh validation', async ({
  page,
}) => {
  const startup: string[] = []
  page.on('worker', (worker) => startup.push(worker.url()))
  page.on('request', (request) => {
    if (/\.wasm|\/release\.json/.test(request.url())) {
      startup.push(request.url())
    }
  })
  // Advance past the save and legality debounces without resolving the pending check.
  await page.clock.install()
  const advanceDebounces = () => page.clock.fastForward(1_000)
  await render(page, 'decks-saved-deck--unfinished')
  // Storybook needs animation frames to report the initial render.
  await page.clock.pauseAt(Date.now() + 60_000)
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const play = button('Play')
  const accept = button('Accept validation')
  const saved = page.getByText('Constructed · saved')
  const deck = page.getByRole('region', { name: 'Later', exact: true })
  async function validate(count: string) {
    await expect(deck).toContainText(count)
    await expect(accept).toHaveCount(0)
    if (count === '60 cards') {
      await play.click()
      await expect(button('Checking…')).toBeDisabled()
    } else {
      await expect(play).toBeDisabled()
    }
    await advanceDebounces()
    await expect(accept).toBeVisible()
    await expect(saved).toBeVisible()
    await expect(deck).toContainText('Plays: 0')
    await accept.click()
    if (count === '60 cards') {
      await expect(deck).toContainText('Plays: 1')
    }
  }

  await expect(page.getByText('42/60', { exact: true })).toBeVisible()
  await expect(saved).toBeVisible()
  // A fresh copy of the fixture would have the same count, but not this name.
  await button('Woodland: deck actions').click()
  await page.getByText('Rename', { exact: true }).click()
  await page.getByRole('textbox', { name: 'Deck name' }).fill('Later')
  await button('Save name').click()
  await advanceDebounces()
  await expect(saved).toBeVisible()

  await page.reload()
  await validate('42/60')
  await button('Add cards').click()
  await expect(play).toBeDisabled()
  await page.getByRole('button', { name: /^Fill with lands/ }).click()
  await play.click()
  await expect(button('Checking…')).toBeDisabled()
  // A 61-card list is still playable. Only the edit cancels the first press.
  await button('Add Forest').click()
  await expect(deck).toContainText('61 cards')
  await advanceDebounces()
  await accept.click()
  await expect(play).toBeEnabled()
  await expect(deck).toContainText('Plays: 0')

  await page.getByRole('button', { name: /^Take out Forest/ }).click()
  await play.click()
  await expect(button('Checking…')).toBeDisabled()
  await button('← Decks').click()
  await expect(deck).toContainText('Backs: 1')
  await advanceDebounces()
  await accept.click()
  await expect(play).toBeEnabled()
  await expect(deck).toContainText('Plays: 0')

  await page.reload()
  await play.click()
  await expect(button('Checking…')).toBeDisabled()
  await button('Later: deck actions').click()
  await page.getByText('Delete', { exact: true }).click()
  await advanceDebounces()
  await accept.click()
  await button('Fail delete').click()
  await expect(play).toBeEnabled()
  await expect(deck).toContainText('Plays: 0')

  await page.reload()
  await validate('60 cards')
  await expect(play).toBeEnabled()
  expect(startup).toEqual([])
})

test('mode costs keep names and faces aligned on a landscape phone', async ({ page }) => {
  await render(page, 'decisions--ice-magic', {
    viewport: deviceProfiles.iphone.screen,
    deviceProfile: 'iphone',
  })
  for (const selector of ['.cast-label > span:first-child', '.cast-face']) {
    const choices = page.locator(selector)
    await expect(choices).toHaveCount(3)
    const tops = await choices.evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().top),
    )
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(1)
  }
  await expect(page.locator('.cast-face').nth(1)).toContainText('top or bottom')
})

test('desktop modes leave the matching stack spell visible beside the row', async ({ page }) => {
  await render(page, 'decisions--ice-magic', { viewport: { width: 1280, height: 720 } })
  const source = page.getByRole('button', { name: 'Inspect source Ice Magic' })
  await expect(source.locator('[data-stack-face="spell"]')).toContainText('Blizzard')
  const last = await page.locator('.cast-face').last().boundingBox()
  expect(last!.x + last!.width).toBeLessThan((await source.boundingBox())!.x)
  await expect(page.locator('#stack')).toBeHidden()
})

test('a chosen mode draft survives both sides of a tabletop resize', async ({ page }) => {
  const wide = { width: 1280, height: 720 }
  await render(page, 'decisions--resize-draft', { viewport: wide })
  const dialog = page.getByRole('dialog', { name: /Choose 1–2 modes/ })
  await expect(dialog.locator('.cast-face')).toHaveCount(3)
  const artifact = dialog.getByRole('button', { name: /Destroy target artifact/ })
  const counter = dialog.getByRole('button', { name: /Put a \+1\/\+1 counter/ })
  await artifact.click()
  await counter.click()
  const submit = dialog.getByRole('button', { name: 'Confirm modes' })

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('dialog.casting:modal')).toBeVisible()
  await expect(artifact).toHaveAttribute('aria-pressed', 'true')
  await expect(counter).toHaveAttribute('aria-pressed', 'true')
  await expect(submit).toBeEnabled()

  await page.setViewportSize(wide)
  await expect(dialog.locator('.cast-face')).toHaveCount(3)
  await expect(artifact).toHaveAttribute('aria-pressed', 'true')
  await expect(counter).toHaveAttribute('aria-pressed', 'true')
  await submit.click()
  await expect(page.getByLabel('Submitted modes')).toHaveText('0,1')
})

test('Escape lets a solo player inspect the board and keeps a friend result open', async ({
  page,
}) => {
  await render(page, 'session--match-outcome')
  const result = page.getByRole('dialog', { name: 'Victory' })
  await expect(result).toBeVisible()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Return to result' }).click()
  await expect(result).toBeVisible()

  await render(page, 'session--friend-result')
  await expect(result).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(result).toBeVisible()
  await expect(page.getByRole('button', { name: 'Return to result' })).toHaveCount(0)
})

test('desktop inspection shows the discounted offered price', async ({ page }) => {
  await render(page, 'touch-actions--inspection-prices')
  await page.locator('[data-card^=Krenko]').first().focus()
  const price = page.locator('#lens-effects .inspection-price')
  await expect(price).toBeVisible()
  await expect(price.locator('.cost i')).toHaveClass([/\bms-1\b/, /\bms-r\b/, /\bms-r\b/])
})

test('a duel stack centres the same printed face and handle', async ({ page }) => {
  await render(page, 'live-board--spell-on-the-stack-leaves-hand-reachable', {
    viewport: { width: 1440, height: 900 },
    cardArt: 'on',
    prefersReducedMotion: 'reduce',
  })
  const spell = page.locator('#stack button[data-card="Llanowar Elves"]')
  await expect(spell).toBeInViewport({ ratio: 1 })
  const hide = page.getByRole('button', { name: 'Hide stack' })
  await expect(hide).toBeVisible()
  const face = (await spell.boundingBox())!
  const handle = (await hide.boundingBox())!
  expect(face.y + face.height / 2).toBeCloseTo(450, 0)
  expect(Math.abs(handle.x + handle.width / 2 - face.x - face.width / 2)).toBeLessThan(2)
  await hide.click()
  await expect(spell).toBeInViewport({ ratio: 0.1 })
  await expect(spell).not.toBeInViewport({ ratio: 0.15 })
  await page.getByRole('button', { name: 'Show stack' }).click()
  await expect(spell).toBeInViewport({ ratio: 1 })
})

test('Space still resolves after a mouse click on Hide stack', async ({ page }) => {
  await render(page, 'touch-actions--four-players', {
    viewport: { width: 1180, height: 820 },
    args: 'trigger:true',
    cardArt: 'on',
    prefersReducedMotion: 'reduce',
  })
  await page.getByRole('button', { name: 'Hide stack' }).click()
  await page.keyboard.press('Space')
  await expect(page.locator('#stack button')).toHaveCount(1)
  await expect(page.locator('#stack button')).toBeInViewport({ ratio: 1 })
})

test('a long effect fits the printed stack card while choosing a target', async ({ page }) => {
  await render(page, 'engine-prompts--trigger-target', {
    viewport: { width: 1080, height: 720 },
    prefersReducedMotion: 'reduce',
  })
  const stack = page.getByRole('complementary', { name: 'Stack' })
  const entry = stack.getByRole('button', { name: /^Electropotence/ })
  const effect = entry.locator('[data-stack-face=ability]').getByText(/power to any target/)
  await expect(effect).toBeVisible()
  expect(await effect.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(
    true,
  )
  await expect(page.getByRole('button', { name: 'Hide stack' })).toBeInViewport({ ratio: 1 })
  await expect(page.locator('#hint')).toHaveText('Tap a card or a life total.')

  const memnite = page
    .locator('[data-zone="battlefield"]')
    .getByRole('button', { name: /^Memnite/ })
  await expect(memnite).toHaveAttribute('aria-pressed', 'false')
  await memnite.click()
  await expect(page.locator('[data-phase="target"]')).toHaveAttribute('data-busy', 'true')
})

test.describe('Illustrated pod stack', () => {
  test.use({ hasTouch: true, isMobile: true })
  for (const target of ['spell', 'creature']) {
    test('targeting a ' + target + ' keeps the legal target exposed', async ({ page }) => {
      await render(page, 'touch-actions--four-players', {
        viewport: { width: 1180, height: 820 },
        args: 'targeting:true',
        cardArt: 'on',
        prefersReducedMotion: 'reduce',
      })
      const hide = page.getByRole('button', { name: 'Hide stack' })
      await expect(hide).toBeVisible()
      if (target === 'spell') {
        await hide.tap()
      }
      await page.getByRole('button', { name: 'Target ' + target }).tap()
      await expect(page.locator('#stack-toggle')).toBeHidden()
      await expect(page.locator('#stack')).toHaveJSProperty('inert', false)
      const candidate = page.locator(
        target === 'spell' ? '#stack button.possible' : '#opponent-fields .row .possible',
      )
      await expect(candidate).toBeInViewport({ ratio: 1 })
      await candidate.tap()
      await expect(page.locator('output')).toHaveText(
        target === 'spell' ? 'Shock' : 'Grizzly Bears',
      )
    })
  }
  for (const viewport of [
    { width: 1180, height: 820 },
    { width: 1024, height: 744 },
  ]) {
    test(`an ability over a spell leaves the whole effect and both cards reachable at ${viewport.width}px`, async ({
      page,
    }) => {
      await render(page, 'touch-actions--four-players', {
        viewport,
        args: 'trigger:true',
        cardArt: 'on',
        prefersReducedMotion: 'reduce',
      })
      const stack = page.getByRole('complementary', { name: 'Stack' })
      const ability = stack.getByRole('button', { name: /^City of Brass/ })
      const spell = stack.getByRole('button', { name: /^Ingenious Prodigy/ })
      const text = ability
        .locator('[data-stack-face=ability]')
        .getByText('Whenever City of Brass becomes tapped, it deals 1 damage to you.', {
          exact: true,
        })
      await expect(text).toBeVisible()
      await expect(text).toHaveCSS('font-size', '14px')
      expect(await text.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true)
      const hand = await page
        .locator('.printed-hand-face')
        .first()
        .evaluate((el) => (el as HTMLElement).offsetWidth)
      const face = (await ability.boundingBox())!
      expect(face.width).toBeGreaterThanOrEqual(hand)
      expect(face.height).toBeCloseTo((face.width * 88) / 63, 0)
      const rear = (await spell.boundingBox())!
      expect((rear.y + face.y + face.height) / 2).toBeCloseTo(viewport.height / 2, 0)
      const hide = page.getByRole('button', { name: 'Hide stack' })
      const button = (await hide.boundingBox())!
      expect(button.y + button.height).toBeLessThanOrEqual(rear.y)
      const resolve = page.getByRole('button', { name: 'Resolve', exact: true })
      expect(face.y + face.height).toBeLessThan((await resolve.boundingBox())!.y)
      await hide.tap()
      const edge = (await page.locator('#stack button').first().boundingBox())!
      const visible = (viewport.width - edge.x) / edge.width
      expect(visible).toBeGreaterThanOrEqual(0.1)
      expect(visible).toBeLessThanOrEqual(0.15)
      await resolve.tap({ trial: true })
      await page.getByRole('button', { name: 'Show stack' }).tap()
      await ability.tap({ trial: true })
      await spell.tap()
      await expect(page.getByRole('dialog', { name: 'Card details' })).toContainText(
        'Ingenious Prodigy',
      )
      await page.getByRole('button', { name: 'Return to table' }).tap()
      await hide.tap()
      await resolve.tap()
      await expect(spell).toBeInViewport({ ratio: 1 })
      await expect(ability).toHaveCount(0)
      const single = (await spell.boundingBox())!
      expect(single.y + single.height / 2).toBeCloseTo(viewport.height / 2, 0)
    })
  }
})

for (const [story, card, ability] of [
  ['priority', 'Raugrin Triome', 'Cycling {3}'],
  ['hand-mana', 'Simian Spirit Guide', 'Exile Simian Spirit Guide from your hand: Add {R}.'],
] as const) {
  test(`dropping ${card} asks before using its hand ability`, async ({ page }) => {
    await render(page, `touch-actions--${story}`, { prefersReducedMotion: 'reduce' })
    const action = `${card} — ${ability}`
    const piece = page.getByRole('button', { name: action, exact: true })
    const box = (await piece.boundingBox())!
    const x = box.x + box.width / 2
    await page.mouse.move(x, box.y + 20)
    await page.mouse.down()
    await page.mouse.move(x, 250, { steps: 4 })
    await expect(page.getByText('Release to choose an action')).toBeVisible()
    await page.mouse.up()

    const menu = page.getByRole('dialog', { name: `Choose an action for ${card}` })
    const submitted = page.getByLabel('Submitted actions')
    await expect(menu).toBeVisible()
    await expect(submitted).toBeEmpty()
    const name = story === 'priority' ? action : /Exile Simian Spirit Guide/
    await menu.getByRole('button', { name }).click()
    await expect(submitted).toHaveText(action)
  })
}

test.describe('Touch battlefield', () => {
  test.use(deviceContext(deviceProfiles['phone-browser']))

  test('a short phone can zoom and read either graveyard without losing the table', async ({
    page,
  }) => {
    await render(page, 'touch-actions--priority', {
      viewport: { width: 852, height: 285 },
      prefersReducedMotion: 'reduce',
    })
    const zoom = page.getByRole('button', { name: 'Zoom battlefield' })
    const width = () =>
      page
        .getByRole('region', { name: 'Battlefield lanes' })
        .evaluate((el) => el.getBoundingClientRect().width)
    const original = await width()
    await zoom.tap()
    await expect.poll(width).toBeCloseTo(original * 2, 0)
    await expect(page.getByText('Pinch to zoom')).toBeVisible()
    await page.getByRole('button', { name: 'Reset battlefield zoom' }).tap()
    await expect.poll(width).toBeCloseTo(original, 0)
    for (const [name, card] of [
      [/^Your zones/, 'Giant Growth'],
      [/^Opponent zones/, 'Opt'],
    ] as const) {
      await page.getByRole('button', { name }).tap()
      const zones = page.getByRole('dialog', { name: /zones$/ })
      await zones.getByRole('button', { name: /^Graveyard/ }).tap()
      await zones.getByRole('button', { name: card }).tap()
      await page.getByRole('button', { name: 'Back to zones' }).tap()
      await zones.getByRole('button', { name: 'Return to table' }).tap()
      await expect(zoom).toBeVisible()
    }
  })

  test('only the offered action on an inspected card submits it', async ({ page }) => {
    await render(page, 'touch-actions--priority', {
      viewport: deviceProfiles['phone-browser'].screen,
      prefersReducedMotion: 'reduce',
    })
    await expect(page.getByRole('group', { name: 'Your floating mana' })).toBeInViewport()
    await expect(page.getByRole('button', { name: 'Take special action' })).toBeInViewport()
    const log = page.getByLabel('Submitted actions')
    await page.getByRole('button', { name: 'Zoom battlefield' }).tap()
    await expect(page.getByRole('complementary', { name: 'Stack' })).toBeInViewport()
    const forest = page.getByRole('button', { name: 'Play Forest', exact: true })
    const box = (await forest.boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + 20)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2, 150, { steps: 4 })
    await expect(page.getByText('Release to play Forest')).toBeVisible()
    await page.mouse.move(box.x + box.width / 2, box.y + 20, { steps: 4 })
    await expect(page.getByText('Release to cancel')).toBeVisible()
    await page.mouse.up()
    await expect(log).toBeEmpty()
    await page.getByRole('button', { name: 'Reset battlefield zoom' }).tap()
    const dialog = page.getByRole('dialog')
    await page.locator('#hand [data-card="Beast Within"]').tap()
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button')).toHaveCount(1)
    await dialog.getByRole('button', { name: 'Return to table' }).tap()
    for (const [selector, label] of [
      ['#hand [data-card="Forest"]', 'Play Forest'],
      ['#lands [data-card="Mountain"]', 'Use Mountain'],
    ] as const) {
      await page.locator(selector).tap()
      await expect(log).not.toContainText(label)
      await dialog.getByRole('button', { name: label, exact: true }).tap()
      await expect(log).toContainText(label)
    }
    await expect(log).toHaveText('Play Forest, Use Mountain')
  })

  test('phone landscape shows borrowed control and expiry on first inspection', async ({
    page,
  }) => {
    await render(page, 'live-board--permanent-effects', {
      viewport: deviceProfiles.iphone.screen,
      deviceProfile: 'iphone',
      prefersReducedMotion: 'reduce',
    })
    const dialog = page.getByRole('dialog', { name: 'Card details' })
    // The story ends by opening a different permanent's attachment.
    const back = dialog.getByRole('button', { name: 'Return to table' })
    await back.tap()
    await page.getByRole('button', { name: /^Hopeful Initiate,/ }).tap()

    const face = dialog.getByRole('complementary', { name: 'Hopeful Initiate inspection' })
    const owner = dialog.getByText('Owned by Opponent', { exact: true })
    const controller = dialog.getByText('Controlled by you', { exact: true })
    const source = dialog.getByText('Claim the Firstborn', { exact: true })
    const duration = dialog.getByText(/until end of turn/)
    for (const detail of [owner, controller, source, duration, back]) {
      await expect(detail).toBeInViewport({ ratio: 1 })
    }
    const card = (await face.boundingBox())!
    const effect = (await duration.boundingBox())!
    const dismiss = (await back.boundingBox())!
    expect(effect.x).toBeGreaterThan(card.x + card.width)
    expect(effect.y + effect.height).toBeLessThan(dismiss.y)
    expect(dismiss.x + dismiss.width).toBeLessThanOrEqual(
      deviceProfiles.iphone.screen.width - deviceProfiles.iphone.insets.right,
    )
    await back.tap()
    await expect(dialog).toBeHidden()
  })

  for (const [price, symbols] of [
    ['discount', [/\bms-1\b/, /\bms-r\b/, /\bms-r\b/]],
    ['commander tax', [/\bms-4\b/, /\bms-r\b/, /\bms-r\b/]],
    ['missing cost', []],
  ] as const) {
    test(`touch inspection renders the offered price for ${price}`, async ({ page }) => {
      await render(page, 'touch-actions--inspection-prices', {
        viewport: deviceProfiles.iphone.screen,
        deviceProfile: 'iphone',
        args: `price:${price}`,
      })
      await page.locator('[data-card^=Krenko]').first().tap()
      const use = page.locator('#use-card')
      await expect(use).toBeVisible()
      await expect(use).toHaveText('Cast')
      await expect(use.locator('.cost i')).toHaveClass([...symbols])
    })
  }

  test('the hand action chooser leaves the Channel price reachable on a short phone', async ({
    page,
  }) => {
    await render(page, 'touch-actions--inspection-prices', {
      viewport: { width: 667, height: 320 },
      args: 'price:channel',
    })
    await page.locator('[data-card^=Otawara]').first().tap()
    const menu = page.getByRole('dialog', { name: 'Choose an action for Otawara, Soaring City' })
    const use = menu.getByRole('button', { name: /Return target artifact/ })
    await expect(use).toContainText('Return target artifact')
    const price = use.locator('.cast-mana')
    await expect(price.locator('i')).toHaveClass([/\bms-2\b/, /\bms-u\b/])
    await expect(price).toBeInViewport({ ratio: 1 })
    await expect(use).toBeInViewport({ ratio: 1 })
    const cost = (await price.boundingBox())!
    const button = (await use.boundingBox())!
    expect(cost.y + cost.height).toBeLessThanOrEqual(button.y + button.height)
    await use.tap({ trial: true })
  })

  test('a long mana price fits below Cast on a short phone', async ({ page }) => {
    await render(page, 'touch-actions--inspection-prices', {
      viewport: { width: 667, height: 320 },
      args: 'price:ten pips',
    })
    await page.getByRole('button', { name: 'Cast Progenitus', exact: true }).tap()
    const use = page.getByRole('dialog', { name: 'Card details' }).getByRole('button', {
      name: /^Cast Progenitus ·/,
    })
    const label = use.getByText('Cast', { exact: true })
    const price = use.getByRole('img', { name: '{W}{W}{U}{U}{B}{B}{R}{R}{G}{G}' })
    await expect(label).toBeInViewport({ ratio: 1 })
    await expect(price).toBeInViewport({ ratio: 1 })
    const title = (await label.boundingBox())!
    const cost = (await price.boundingBox())!
    const button = (await use.boundingBox())!
    expect(title.y + title.height).toBeLessThanOrEqual(cost.y)
    expect(cost.x + cost.width).toBeLessThanOrEqual(button.x + button.width)
    await use.tap({ trial: true })
  })

  test('dismissing the rotate suggestion lasts across games', async ({ page }) => {
    const options = {
      viewport: { width: 390, height: 844 },
      prefersReducedMotion: 'reduce',
    } as const
    await render(page, 'touch-actions--priority', options)
    const rotate = page.getByRole('button', { name: /Turn sideways/ })
    await rotate.tap()
    await render(page, 'touch-actions--four-players', options)
    await expect(page.getByRole('button', { name: 'Zoom battlefield' })).toBeVisible()
    await expect(rotate).toHaveCount(0)
  })
})

test.describe('Touch tablet', () => {
  test.use(deviceContext(deviceProfiles.ipad))

  test('combat links follow the cards revealed by scrolling either lane', async ({ page }) => {
    await render(page, 'decisions--crowded-defence', {
      viewport: deviceProfiles.ipad.screen,
      deviceProfile: 'ipad',
      prefersReducedMotion: 'reduce',
    })
    const far = page.getByRole('region', { name: 'Opponent creatures' })
    const near = page.getByRole('region', { name: 'Your creatures' })
    const summary = page.getByRole('complementary', { name: 'Combat assignments' })
    const soldier = await far
      .getByRole('button', { name: /^Soldier/ })
      .last()
      .getAttribute('data-instance-id')
    const bears = await near
      .getByRole('button', { name: /^Grizzly Bears/ })
      .getAttribute('data-instance-id')
    const incoming = page.locator(`[data-from="${soldier}"][data-to="self"]`)
    const block = page.locator(`[data-from="${bears}"][data-to]`)
    const scrollEnd = (lane: Locator) =>
      lane.evaluate((el) => {
        el.scrollLeft = el.scrollWidth
      })

    await expect(summary).toContainText('Soldier ×6 · Unblocked')
    await expect(incoming).toHaveCount(0)
    await expect(block).toHaveCount(1)

    await scrollEnd(near)
    await expect(block).toHaveCount(0)
    await expect(summary).toContainText('Hill Giant · 2 blockers')
    await near.evaluate((el) => {
      el.scrollLeft = 0
    })
    await expect(block).toHaveCount(1)

    await scrollEnd(far)
    await expect(incoming).toHaveCount(1)
    await expect(block).toHaveCount(0)
    await expect(summary).toContainText('Soldier ×6 · Unblocked')
  })

  test('touch deck editing keeps selection in the name field', async ({ page }) => {
    await render(page, 'decks-saved-deck--unfinished', { viewport: deviceProfiles.ipad.screen })
    await expect(page.locator('[data-deck-screen]')).toHaveCSS('user-select', 'none')
    await page.getByRole('button', { name: 'Woodland: deck actions' }).tap()
    await page.getByText('Rename', { exact: true }).tap()
    await expect(page.getByRole('textbox', { name: 'Deck name' })).toHaveCSS('user-select', 'text')
  })

  test('tablet inspection keeps help beside the card and dismissal in reach', async ({ page }) => {
    await render(page, 'board--midgame', {
      viewport: deviceProfiles.ipad.screen,
      deviceProfile: 'ipad',
      prefersReducedMotion: 'reduce',
    })
    // The Midgame story ends with the graveyard open.
    await page.getByRole('button', { name: 'Return to table' }).tap()
    await page.locator('[data-card^=Questing]').first().tap()
    const dialog = page.getByRole('dialog', { name: 'Card details' })
    const help = dialog.getByRole('complementary', { name: 'Card mechanics' })
    await expect(help).toBeInViewport({ ratio: 1 })
    const panel = (await help.boundingBox())!
    const card = (await dialog.locator('[data-reading-size=readable]').first().boundingBox())!
    expect(panel.x + panel.width).toBeLessThan(card.x)
    expect(card.x + card.width / 2).toBeCloseTo(deviceProfiles.ipad.screen.width / 2, 0)
    const back = dialog.getByRole('button', { name: 'Return to table' })
    await expect(back).toBeInViewport({ ratio: 1 })
    expect((await back.boundingBox())!.x).toBeGreaterThan(card.x + card.width)
    await back.tap()
    await expect(dialog).toBeHidden()
  })

  test('tablet attachments open beside the face and leave combat reachable', async ({ page }) => {
    await render(page, 'objects--attachments', {
      viewport: { width: 1024, height: 768 },
      prefersReducedMotion: 'reduce',
    })
    await page.locator('[data-card^=Ajani]').first().tap()
    const dialog = page.getByRole('dialog', { name: 'Card details' })
    const boots = dialog.getByRole('button', { name: /Swiftfoot Boots/ })
    await expect(boots).toBeInViewport({ ratio: 1 })
    const card = (await dialog.locator('[data-reading-size=readable]').first().boundingBox())!
    expect((await boots.boundingBox())!.x).toBeGreaterThan(card.x + card.width)
    await dialog.getByRole('button', { name: 'Go to combat' }).tap({ trial: true })
    await boots.tap()
    await expect(
      dialog.getByRole('complementary', { name: 'Swiftfoot Boots inspection' }),
    ).toBeVisible()
    await page.touchscreen.tap(20, 40)
    await expect(dialog).toBeHidden()
  })

  test('tablet commands stay clear of the four-player stack during zoom', async ({ page }) => {
    await render(page, 'touch-actions--four-players', {
      viewport: deviceProfiles.ipad.screen,
      deviceProfile: 'ipad',
      prefersReducedMotion: 'reduce',
      cardArt: 'on',
    })
    const hide = page.getByRole('button', { name: 'Hide stack' })
    await hide.tap()
    const width = async () => (await page.locator('#field').boundingBox())!.width
    const initial = await width()
    await page.getByRole('button', { name: 'Zoom battlefield' }).tap()
    await expect.poll(width).toBeGreaterThan(initial)
    await expect(page.locator('#stack-toggle')).toBeHidden()
    await expect(page.locator('#stack')).toHaveJSProperty('inert', false)
    const spell = page.getByRole('complementary', { name: 'Stack' }).getByRole('button').first()
    const resolve = page.getByRole('button', { name: /^Resolve/ }).first()
    await expect(spell).toBeInViewport()
    await expect(resolve).toBeInViewport()
    const box = (await spell.boundingBox())!
    expect(box.y + box.height).toBeLessThanOrEqual((await resolve.boundingBox())!.y)
    await resolve.tap({ trial: true })
    await page.getByRole('button', { name: 'Reset battlefield zoom' }).tap()
    await expect.poll(width).toBeCloseTo(initial)
    await expect(hide).toBeVisible()
  })
})

test.describe('Storybook iPhone profile', () => {
  const { screen, insets, chrome } = deviceProfiles.iphone
  test.use(deviceContext(deviceProfiles.iphone))

  test('iPhone chrome flips independently of the reported insets', async ({ page }) => {
    const preview = { viewport: screen, deviceProfile: 'iphone' }
    const game = page.locator('#game')
    const surface = page.locator('.tabletop-surface')
    const cutout = page.locator('[data-device-cutout]')
    const hit = (x: number) =>
      page.evaluate(
        ({ x, y }) => document.elementFromPoint(x, y)?.hasAttribute('data-device-cutout'),
        { x, y: screen.height / 2 },
      )
    await render(page, 'touch-actions--priority', preview)
    expect(
      await page.evaluate(() => ({
        coarse: matchMedia('(pointer: coarse)').matches,
        noHover: matchMedia('(hover: none)').matches,
        touch: navigator.maxTouchPoints > 0,
      })),
    ).toEqual({ coarse: true, noHover: true, touch: true })
    await expect(surface).toHaveAttribute('data-installed', 'true')
    const boardLanes = page.locator('#table')
    await expect(boardLanes).toHaveCSS('margin-left', `${insets.left + 8}px`)
    await expect(boardLanes).toHaveCSS('margin-right', `${insets.right + 8}px`)
    await expect(game).toHaveCSS('padding-bottom', `${insets.bottom}px`)
    await expect(page.locator('[data-device-corners]')).toHaveCSS(
      'border-radius',
      `${chrome.corner}px`,
    )
    await expect(page.locator('[data-device-home]')).toBeVisible()
    expect((await cutout.boundingBox())!.x).toBe(0)
    expect(await hit(4)).toBe(true)
    expect(await hit(screen.width - 4)).toBe(false)
    await page.getByRole('button', { name: 'Zoom battlefield' }).tap()
    await expect(page.getByRole('button', { name: 'Reset battlefield zoom' })).toBeVisible()

    await render(page, 'touch-actions--priority', {
      ...preview,
      deviceCutout: 'right',
      deviceView: 'debug',
    })
    await expect(page.locator('[data-device-safe-rect]')).toHaveCSS('left', `${insets.left}px`)
    expect((await cutout.boundingBox())!.x).toBe(screen.width - chrome.cutout.width)
    expect(await hit(4)).toBe(false)
    expect(await hit(screen.width - 4)).toBe(true)

    await render(page, 'touch-actions--priority', { ...preview, deviceView: 'unobstructed' })
    await expect(cutout).toHaveCount(0)
    await expect(game).toHaveCSS('padding-bottom', `${insets.bottom}px`)
    await expect(surface).toHaveAttribute('data-installed', 'true')

    await render(page, 'touch-actions--priority', { viewport: screen })
    await expect(surface).toHaveAttribute('data-installed', 'false')
    await expect(cutout).toHaveCount(0)
  })
  test('iPhone device chrome stays out of Docs', async ({ page }) => {
    await page.goto(
      '/iframe.html?viewMode=docs&id=decisions--docs&globals=deviceProfile:iphone;cardArt:off',
    )
    const table = page.locator('#storybook-docs .tabletop-surface').first()
    await expect(table).toHaveAttribute('data-installed', 'false')
    await expect(page.locator('.device-chrome')).toHaveCount(0)
  })
})

test.describe('Storybook iPad profile', () => {
  const profile = deviceProfiles.ipad
  const { screen, insets, chrome } = profile
  test.use(deviceContext(profile))

  test('iPad screen height and status-bar insets survive a zero-offset control', async ({
    page,
  }) => {
    const preview = { viewport: screen, deviceProfile: 'ipad' }
    const table = page.locator('.tabletop-surface')
    const status = page.locator('[data-device-status]')
    await render(page, 'touch-actions--four-players', preview)
    expect(await page.evaluate(() => ({ height: innerHeight, ua: navigator.userAgent }))).toEqual({
      height: screen.height,
      ua: expect.stringContaining('iPad'),
    })
    await expect(table).toHaveAttribute('data-installed', 'true')
    await expect(status).toHaveCSS('height', `${chrome.status}px`)
    await expect(status).toHaveCSS('backdrop-filter', 'blur(8px)')
    const options = page.getByRole('button', { name: 'Game menu' })
    expect((await options.boundingBox())!.y).toBeGreaterThanOrEqual(
      profile.heightOffset + insets.top,
    )
    expect(await table.boundingBox()).toMatchObject({
      y: profile.heightOffset,
      height: screen.height - profile.heightOffset,
    })

    await render(page, 'touch-actions--four-players', { ...preview, deviceOffset: 'zero' })
    expect(await table.boundingBox()).toMatchObject({ y: 0, height: screen.height })
    await expect(status).toHaveCSS('height', `${chrome.status}px`)
    expect((await options.boundingBox())!.y).toBeGreaterThanOrEqual(insets.top)

    await render(page, 'play-game-setup--matchup', preview)
    await expect(page.getByRole('button', { name: 'Start game' })).toBeVisible()
    expect((await page.locator('#app').boundingBox())!.y).toBe(0)
  })
})
