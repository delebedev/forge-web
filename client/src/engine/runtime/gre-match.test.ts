import { pastedDeckId } from '@shared/cards/pasted-deck-id'
import { afterEach, describe, expect, it } from 'bun:test'
import { forgetPageWritesForTest } from '@shared/browser-storage'
import { replaceBrowserStorage, STORAGE_FAILURES } from '@shared/testing/storage-failures'
import { loadGreMatchConfig, parseGreMatchConfig, saveGreMatchConfig } from './gre-match'
import { browserLaunch } from './browser-launch'
import type { GreStartConfig } from './start'

it('restores authored local puzzle context for an honest restart', () => {
  const config: GreStartConfig = {
    execution: 'browser',
    attemptId: 'attempt-1',
    matchId: 'browser-1',
    challengeId: 'bolt-face',
    gameType: 'puzzle',
    puzzleText: '[metadata]\nName: Find lethal',
    returnPath: '/challenges',
    label: 'Find lethal',
    objective: 'Win this turn.',
  }
  expect(parseGreMatchConfig(JSON.stringify(config))).toEqual(config)
  // A tab from an earlier release stored the engine runtime too; it restores without it.
  expect(parseGreMatchConfig(JSON.stringify({ ...config, engineRuntime: 'wasm' }))).toEqual(config)
})

it('restores local course decks and the course game', () => {
  const config: GreStartConfig = {
    execution: 'browser',
    attemptId: 'attempt-2',
    matchId: 'browser-2',
    courseEvent: 'QuickDraft_FDN_20260223',
    courseSeed: 41,
    courseGame: 2,
    gameType: 'draft',
    seat1Deck: '40 Plains',
    seat2Deck: '40 Forest',
  }
  expect(parseGreMatchConfig(JSON.stringify(config))).toEqual(config)
})

it('rejects historical server matches and live spectator configurations', () => {
  for (const config of [
    { matchId: 'course-1', wireMatchId: 'wire-1', gameType: 'draft' },
    { execution: 'server', matchId: 'match-1' },
    { execution: 'browser', matchId: 'match-1' },
    { execution: 'browser', attemptId: 'attempt-1', spectatorMode: true },
  ]) {
    expect(parseGreMatchConfig(JSON.stringify(config))).toBeNull()
  }
})

it('normalizes an embedded local puzzle identity without changing its authored text', () => {
  const puzzleText = '[metadata]\nName: Find lethal\n[state]\nhumanhand=Lightning Bolt'
  const restored = parseGreMatchConfig(
    JSON.stringify({ execution: 'browser', puzzle: 'find-lethal', puzzleText }),
  )
  expect(restored).toEqual({ execution: 'browser', challengeId: 'find-lethal', puzzleText })
  expect(
    parseGreMatchConfig(
      JSON.stringify({ execution: 'browser', puzzle: 'old-name', challengeId: 'current-name' }),
    ),
  ).toEqual({ execution: 'browser', challengeId: 'current-name' })
})

it('retires a historical local puzzle without embedded content', () => {
  for (const puzzleText of [undefined, '', '   ']) {
    expect(
      parseGreMatchConfig(
        JSON.stringify({
          execution: 'browser',
          attemptId: 'attempt-1',
          matchId: 'browser-1',
          puzzle: 'missing-content',
          puzzleText,
        }),
      ),
    ).toBeNull()
  }
})

describe('match config without browser storage', () => {
  let restore = () => {}
  afterEach(() => {
    restore()
    forgetPageWritesForTest()
  })

  for (const [failure, open] of Object.entries(STORAGE_FAILURES)) {
    it(`hands the match config to the game route when ${failure}`, () => {
      restore = replaceBrowserStorage(open)
      saveGreMatchConfig({
        execution: 'browser',
        seat1Deck: '20 Mountain',
        gameType: 'constructed',
      })
      expect(loadGreMatchConfig()?.seat1Deck).toBe('20 Mountain')
    })
  }
})

it('restores all four decks and rejects an incomplete Commander pod', () => {
  const config: GreStartConfig = {
    execution: 'browser',
    gameType: 'commander',
    seat1Deck: 'A',
    seat2Deck: 'B',
    additionalAiDecks: ['C', 'D'],
  }
  expect(parseGreMatchConfig(JSON.stringify(config))).toEqual(config)
  const heroes = { ...config, archenemy: true }
  const restored = parseGreMatchConfig(JSON.stringify(heroes))
  expect(restored).toEqual(heroes)
  expect(browserLaunch(restored!)[3]).toBe('commander-archenemy')
  expect(parseGreMatchConfig(JSON.stringify({ ...heroes, twoHeadedGiant: true }))).toBeNull()
  expect(
    parseGreMatchConfig(JSON.stringify({ ...heroes, additionalAiDecks: undefined })),
  ).toBeNull()
  const teams = { ...config, twoHeadedGiant: true }
  const saved = parseGreMatchConfig(JSON.stringify(teams))
  expect(saved).toEqual(teams)
  expect(browserLaunch(saved!)[3]).toBe('commander-2hg')
  expect(browserLaunch(config)[3]).toBe('commander')
  expect(parseGreMatchConfig(JSON.stringify({ ...teams, additionalAiDecks: undefined }))).toBeNull()
  expect(parseGreMatchConfig(JSON.stringify({ ...config, additionalAiDecks: ['C'] }))).toBeNull()
})

it('a saved match loses the deck name older versions kept in its deck id', () => {
  const saved = { execution: 'browser', seat1Deck: '60 Mountain', deckId: 'pasted:My secret brew' }
  expect(parseGreMatchConfig(JSON.stringify(saved))?.deckId).toBe(pastedDeckId('60 Mountain'))
})
