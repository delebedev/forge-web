import { expect, test } from 'bun:test'
import {
  parseTranscriptBundle,
  transcriptCardMeta,
  TranscriptFrameSource,
} from '@engine/replay/gre-transcript'
import { GreStore } from '@engine/runtime/gre-store'
import { LANDING_GAME } from './curated-replays'

test('the landing game opens on four full boards, pictures every card and ends with everyone playing', async () => {
  const file = new URL(`../../../public${LANDING_GAME.url}`, import.meta.url)
  const bundle = parseTranscriptBundle(await Bun.file(file).json())
  expect(bundle.source).toBe('Authored Forge game')
  expect(bundle.events).toEqual([])
  expect(bundle.context).toBeUndefined()
  const plain = Object.values(bundle.cards).filter((card) => !card.imageUrl)
  expect(plain).toEqual([])

  const store = new GreStore()
  store.seedCardMeta(transcriptCardMeta(bundle))
  const source = new TranscriptFrameSource(bundle)
  await source.ready()
  store.setViewerSeat(bundle.viewerSeatId)
  store.attachSource(source)

  // The first message only seats the players.
  source.seek(2)
  const opening = store.snapshot()
  expect(opening.seatBoards).toHaveLength(4)
  for (const seat of opening.seatBoards!) {
    const permanents = seat.battlefield.filter((card) => !/\bland\b/i.test(card.typeLine ?? ''))
    expect(permanents.length).toBeGreaterThanOrEqual(3)
  }

  source.seek(source.frames.length)
  expect(source.misses).toEqual([])
  const last = store.snapshot()
  expect(last.gameOver).toBe(false)
  for (const seat of last.seatBoards!) {
    expect(seat.player.lifeTotal).toBeGreaterThan(0)
  }
  source.stop()
})
