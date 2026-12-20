import { expect, test } from 'bun:test'
import { midgameBoard, openingHandBoard } from '../catalogue/fixtures'
import { formatWait, waitingForFriendOpening } from './FriendOpeningWait'

const friendDeciding = { ...openingHandBoard(), prompt: null }

test('the friend is deciding while the viewer holds a dealt hand before the first turn with nothing to answer', () => {
  expect(waitingForFriendOpening(friendDeciding)).toBe(true)
})

test('no wait while the viewer is asked, before the deal, once play starts, or when the match is not live', () => {
  expect(waitingForFriendOpening(openingHandBoard())).toBe(false)
  expect(waitingForFriendOpening({ ...friendDeciding, hand: [] })).toBe(false)
  expect(
    waitingForFriendOpening({ ...midgameBoard(), canPass: false, legalActions: [], prompt: null }),
  ).toBe(false)
  expect(waitingForFriendOpening({ ...friendDeciding, connected: false })).toBe(false)
  expect(waitingForFriendOpening({ ...friendDeciding, gameOver: true })).toBe(false)
})

test('waiting time reads as minutes and seconds', () => {
  expect(formatWait(0)).toBe('0:00')
  expect(formatWait(9)).toBe('0:09')
  expect(formatWait(75)).toBe('1:15')
})
