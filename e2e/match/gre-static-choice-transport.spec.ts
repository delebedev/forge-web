import { writeFileSync } from 'node:fs'
import type { Page } from '@playwright/test'
import { test, readyForVideo, recordDemos } from '../support/demo-test'
import { expect } from '../support/gre-test'

type ChoiceFixture = {
  request: (id: number, staticChoices?: boolean) => void
  responses: unknown[]
}

test('static choice filtering preserves hidden selections and resets for a replacement prompt', async ({
  page,
}, info) => {
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({ json: { playerId: 'static-choice-player', guest: false } }),
  )
  await page.route('**/api/browser-replays/**', (route) => route.fulfill({ status: 204 }))
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  await page.goto('/play/game?traffic=smoke')
  await page.evaluate(async () => {
    const storePath = '/src/engine/runtime/gre-store.ts'
    const sessionPath = '/src/engine/runtime/gre-session.ts'
    const protoPath = '/src/engine/wire/gre-proto.ts'
    const { greStore } = await import(storePath)
    const { greSession } = await import(sessionPath)
    const { decodeMessage, enumValue } = await import(protoPath)
    const greType = await enumValue('ClientToMatchServiceMessageType', 'ClientToGremessage')
    const responses: unknown[] = []
    let sink: { onOpen: () => void; onBatch: (batch: unknown) => void } | undefined
    greSession.connectBrowser = async () => 'static-choice-proof'
    greSession.startBrowser({
      gameType: 'puzzle',
      challengeId: 'static-choice-proof',
      puzzleText: '[metadata]\nName: Static choice proof',
    })
    greStore.connectSource(
      {
        canSend: true,
        isOpen: true,
        start(value: typeof sink) {
          sink = value
          sink!.onOpen()
        },
        stop() {},
        async send(bytes: Uint8Array) {
          const wrapper = await decodeMessage('ClientToMatchServiceMessage', bytes)
          if (wrapper.clientToMatchServiceMessageType === greType && wrapper.payload) {
            const response = await decodeMessage('ClientToGREMessage', wrapper.payload)
            if (response.selectNResp) {
              responses.push(response)
            }
          }
        },
      },
      { execution: 'browser', matchId: 'static-choice-proof', fetchCardMeta: async () => ({}) },
    )
    const names = [
      'Advisor',
      'Angel',
      'Artificer',
      'Assassin',
      'Beast',
      'Bird',
      'Cat',
      'Cleric',
      'Construct',
      'Demon',
      'Dragon',
      'Druid',
      'Dwarf',
      'Elemental',
      'Elf',
      'Faerie',
      'Goblin',
      'Human',
      'Knight',
      'Merfolk',
      'Rogue',
      'Shaman',
      'Soldier',
      'Spirit',
      'Vampire',
      'Warrior',
      'Wizard',
      'Zombie',
    ]
    const request = (id: number, staticChoices = true) =>
      sink!.onBatch({
        byteLength: 0,
        messages: [
          {
            type: 22,
            gameStateId: 40,
            msgId: id,
            selectNReq: {
              listType: staticChoices ? 2 : 0,
              idType: staticChoices ? 2 : 0,
              ids: names.map((_, index) => index + 1),
              minSel: 2,
              maxSel: 2,
              prompt: { parameters: names.map((stringValue) => ({ type: 1, stringValue })) },
            },
          },
        ],
      })
    Object.assign(window, { staticChoiceFixture: { request, responses } })
    sink!.onBatch({
      byteLength: 0,
      messages: [
        {
          type: 1,
          gameStateId: 40,
          gameStateMessage: {
            type: 1,
            gameStateId: 40,
            players: [
              { systemSeatNumber: 1, lifeTotal: 20 },
              { systemSeatNumber: 2, lifeTotal: 20 },
            ],
          },
        },
      ],
    })
    request(7)
  })
  const prompt = page.locator('[data-prompt="selectN"]')
  const query = prompt.getByRole('searchbox', { name: 'Filter choices' })
  const submit = prompt.getByRole('button', { name: /^(?:Done|Confirm \(\d+\))$/ })
  await expect(prompt.getByRole('button', { name: 'Elf', exact: true })).toBeVisible()
  await expect(page.locator('[data-board]')).toHaveAttribute('data-card-art', 'off')
  readyForVideo.add(page)
  await expect(query).toBeVisible()
  if (recordDemos) {
    await page.waitForTimeout(1200)
  }
  await expect(submit).toBeDisabled()
  await query.fill('  eLF  ')
  await expect(prompt.locator('[data-choice-id]')).toHaveCount(1)
  await prompt.getByRole('button', { name: 'Elf', exact: true }).click()
  await expect(submit).toBeDisabled()
  await query.fill('')
  await query.pressSequentially('wizard')
  await expect(prompt.getByRole('button', { name: 'Elf', exact: true })).toHaveCount(0)
  await prompt.getByRole('button', { name: 'Wizard', exact: true }).click()
  await expect(submit).toBeEnabled()
  await query.press('Enter')
  await expect(prompt).toBeVisible()
  await page.screenshot({ path: info.outputPath('filtered-selected.png') })
  if (recordDemos) {
    await page.waitForTimeout(1200)
  }
  await query.fill('not-a-creature-type')
  await expect(prompt.getByRole('status')).toHaveText(
    'No matching choices. Clear the filter to see all choices.',
  )
  await expect(submit).toBeEnabled()
  await page.screenshot({ path: info.outputPath('no-match-selection-retained.png') })
  if (recordDemos) {
    await page.waitForTimeout(1200)
  }
  await prompt.getByRole('button', { name: 'Clear filter', exact: true }).click()
  await expect(query).toHaveValue('')
  await expect(prompt.locator('[data-choice-id]')).toHaveCount(28)
  if (recordDemos) {
    await page.waitForTimeout(1200)
  }
  await expect(prompt.getByRole('button', { name: 'Elf', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await expect(prompt.getByRole('button', { name: 'Wizard', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  await prompt.getByRole('button', { name: 'Angel', exact: true }).click()
  await expect(submit).toBeDisabled()
  await prompt.getByRole('button', { name: 'Angel', exact: true }).click()
  await query.fill('not-a-creature-type')
  await submit.click()
  await expect(prompt).toBeHidden()
  const responses = () =>
    page.evaluate(
      () =>
        (window as unknown as { staticChoiceFixture: ChoiceFixture }).staticChoiceFixture.responses,
    )
  await expect.poll(responses).toEqual([
    expect.objectContaining({
      gameStateId: 40,
      respId: 7,
      selectNResp: { ids: [15, 27] },
    }),
  ])
  const request = (id: number, staticChoices = true) =>
    page.evaluate(
      ({ id, staticChoices }) =>
        (window as unknown as { staticChoiceFixture: ChoiceFixture }).staticChoiceFixture.request(
          id,
          staticChoices,
        ),
      { id, staticChoices },
    )
  await request(8)
  await expect(query).toHaveValue('')
  await expect(prompt.locator('[data-choice-id]')).toHaveCount(28)
  await query.fill('goblin')
  await request(9)
  await expect(query).toHaveValue('')
  await expect(prompt.locator('[data-choice-id]')).toHaveCount(28)
  await request(10, false)
  await expect(query).toHaveCount(0)
  writeFileSync(
    info.outputPath('static-choice-responses.json'),
    JSON.stringify(await responses(), null, 2),
  )
})

// The wheel over a short list in the narrow choice column: only a real layout
// shows which box it scrolls and which choices stay clipped.
const columnSizes = [
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
]

async function askBesideStack(page: Page, selectNReq: object) {
  await page.route('**/api/auth/me', (route) =>
    route.fulfill({ json: { playerId: 'static-choice-player', guest: false } }),
  )
  await page.route('**/api/browser-replays/**', (route) => route.fulfill({ status: 204 }))
  await page.addInitScript(() =>
    localStorage.setItem('forge:gre:priority-flag:hideCardArt', 'true'),
  )
  await page.goto('/play/game?traffic=smoke')
  await page.evaluate(async (selectNReq) => {
    const storePath = '/src/engine/runtime/gre-store.ts'
    const sessionPath = '/src/engine/runtime/gre-session.ts'
    const { greStore } = await import(storePath)
    const { greSession } = await import(sessionPath)
    greSession.connectBrowser = async () => 'column-choice-proof'
    greSession.startBrowser({
      gameType: 'puzzle',
      challengeId: 'column-choice-proof',
      puzzleText: '[metadata]\nName: Column choice proof',
    })
    greStore.connectSource(
      {
        canSend: true,
        isOpen: true,
        start(sink: { onOpen: () => void; onBatch: (batch: unknown) => void }) {
          sink.onOpen()
          // Four seats and two objects on the stack leave the question the least room.
          sink.onBatch({
            byteLength: 0,
            messages: [
              {
                type: 1,
                gameStateId: 40,
                gameStateMessage: {
                  type: 1,
                  gameStateId: 40,
                  players: [1, 2, 3, 4].map((seat) => ({
                    systemSeatNumber: seat,
                    lifeTotal: 40,
                  })),
                  zones: [{ zoneId: 27, type: 4, objectInstanceIds: [101, 102] }],
                  gameObjects: [101, 102].map((instanceId) => ({
                    instanceId,
                    grpId: instanceId,
                    zoneId: 27,
                    type: 1,
                    ownerSeatId: 1,
                    controllerSeatId: 1,
                  })),
                },
              },
              { type: 22, gameStateId: 40, msgId: 7, selectNReq },
            ],
          })
        },
        stop() {},
        async send() {},
      },
      { execution: 'browser', matchId: 'column-choice-proof', fetchCardMeta: async () => ({}) },
    )
  }, selectNReq)
  await expect(page.locator('#stack button')).toHaveCount(2)
}

/** Turns the wheel over the first choice, then clicks the last one where it lies. */
async function wheelToLastChoice(page: Page) {
  const choices = page.locator('[data-prompt="selectN"] button.pick-face')
  await choices.first().hover()
  await page.mouse.wheel(0, 2000)
  const last = choices.last()
  // A locator click would scroll the list itself and hide a dead wheel.
  await expect(last).toBeInViewport({ ratio: 1 })
  const box = (await last.boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
  await expect(last).toHaveAttribute('aria-pressed', 'true')
}

for (const viewport of columnSizes) {
  test(`every colour shows and the last can be picked at ${viewport.width}x${viewport.height}`, async ({
    page,
  }, info) => {
    await page.setViewportSize(viewport)
    await askBesideStack(page, {
      listType: 1,
      staticList: 6,
      context: 3,
      validationType: 1,
      minSel: 1,
      maxSel: 1,
    })
    const choices = page.locator('[data-prompt="selectN"] button.pick-face')
    await expect(choices).toHaveText(['White', 'Blue', 'Black', 'Red', 'Green'])
    await page.screenshot({ path: info.outputPath(`colours-${viewport.width}.png`) })
    await wheelToLastChoice(page)
    for (const choice of await choices.all()) {
      await expect(choice).toBeInViewport({ ratio: 1 })
    }
  })

  test(`the wheel scrolls long text choices at ${viewport.width}x${viewport.height}`, async ({
    page,
  }, info) => {
    await page.setViewportSize(viewport)
    const options = Array.from(
      { length: 8 },
      (_, index) =>
        `Option ${index + 1}: each opponent sacrifices a creature of their choice, then discards a card.`,
    )
    await askBesideStack(page, {
      listType: 2,
      idType: 2,
      ids: options.map((_, index) => index + 1),
      minSel: 1,
      maxSel: 1,
      prompt: { parameters: options.map((stringValue) => ({ type: 1, stringValue })) },
    })
    const choices = page.locator('[data-prompt="selectN"] button.pick-face')
    await expect(choices).toHaveCount(8)
    await expect(choices.last()).not.toBeInViewport()
    await page.screenshot({ path: info.outputPath(`long-text-${viewport.width}.png`) })
    await wheelToLastChoice(page)
  })
}
