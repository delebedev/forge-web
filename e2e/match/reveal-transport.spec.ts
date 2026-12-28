import { AnnotationType, GameObjectType, Visibility } from '../../client/src/engine/generated/gre'
import { expect, test } from '../support/gre-test'

// Send both resolutions and retire the public view before the next paint.
for (const seat of [1, 2]) {
  test(`seat ${seat} can read a revealed search result after a private search`, async ({
    page,
  }) => {
    await page.route('**/api/auth/me', (route) =>
      route.fulfill({ json: { playerId: 'reader', guest: false } }),
    )
    await page.route('**/api/browser-replays/**', (route) => route.fulfill({ status: 204 }))
    await page.route('**/api/letters', (route) => route.fulfill({ json: [] }))
    await page.goto('/play/game?traffic=smoke')
    const players = [1, 2].map((systemSeatNumber) => ({ systemSeatNumber, lifeTotal: 20 }))
    const messages = [
      {
        type: 1,
        players,
        gameObjects: [
          { instanceId: 101, type: GameObjectType.Card, visibility: Visibility.Public, grpId: 201 },
          { instanceId: 102, type: GameObjectType.Card, visibility: Visibility.Public, grpId: 202 },
        ],
      },
      {
        type: 2,
        gameObjects: [
          {
            instanceId: 103,
            type: GameObjectType.RevealedCard,
            visibility: Visibility.Public,
            grpId: 203,
          },
        ],
        persistentAnnotations: [
          { id: 1, type: [AnnotationType.CardRevealed], affectorId: 101, affectedIds: [103] },
        ],
      },
      { type: 2, diffDeletedInstanceIds: [103], diffDeletedPersistentAnnotationIds: [1] },
      {
        type: 2,
        gameObjects:
          seat === 1
            ? [
                {
                  instanceId: 104,
                  type: GameObjectType.Card,
                  grpId: 204,
                  visibility: Visibility.Private,
                  viewers: [1],
                },
              ]
            : [],
        annotations: [
          {
            id: 2,
            type: [AnnotationType.ZoneTransfer],
            affectedIds: [102],
            details: [{ key: 'category', valueString: ['Resolve'] }],
          },
        ],
      },
    ].map((state, index) => ({
      type: 1,
      gameStateId: index + 1,
      gameStateMessage: {
        ...state,
        gameStateId: index + 1,
        turnInfo: { turnNumber: 3, activePlayer: 1 },
      },
    }))
    await page.evaluate(
      async ({ seat, messages }) => {
        const storePath = '/src/engine/runtime/gre-store.ts'
        const sessionPath = '/src/engine/runtime/gre-session.ts'
        const { greStore } = await import(storePath)
        const { greSession } = await import(sessionPath)
        greSession.connectBrowser = async () => 'search'
        greSession.startBrowser({
          gameType: 'puzzle',
          challengeId: 'search',
          puzzleText: '[metadata]\nName: Search',
        })
        greStore.connectSource(
          {
            canSend: true,
            isOpen: true,
            stop() {},
            async send() {},
            start(sink: { onOpen(): void; onBatch(batch: unknown): void }) {
              sink.onOpen()
              sink.onBatch({ byteLength: 0, messages })
            },
          },
          {
            execution: 'browser',
            matchId: 'search',
            viewerSeat: seat,
            fetchCardMeta: async () =>
              new Map(
                ['Lay of the Land', 'Demonic Tutor', 'Forest', 'Mountain'].map((name, i) => [
                  201 + i,
                  { grpId: 201 + i, name },
                ]),
              ),
          },
        )
      },
      { seat, messages },
    )
    const recent = page.getByLabel('Recent plays', { exact: true })
    await expect(recent).toBeVisible()
    await expect(recent).toContainText('Demonic Tutor resolves.')
    await expect(recent.getByText('Lay of the Land reveals Forest.')).toBeInViewport()
    await page.locator('#play-history').click()
    await expect(recent).not.toContainText('Mountain')
  })
}
