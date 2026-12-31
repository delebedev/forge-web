import { expect, spyOn, test } from 'bun:test'
import { featureGates } from '@shared/release/feature-gates'
import { liveRelease } from '@shared/release/live-release'
import { gameStartCheck } from './game-start-check'

test('a start settles the feature gates of its game beside the release check, whose answer counts', async () => {
  const gates = spyOn(featureGates, 'beforeGame').mockResolvedValue()
  const release = spyOn(liveRelease, 'reloadBeforeStart')
  try {
    for (const older of [true, false]) {
      release.mockResolvedValue(older)
      expect(await gameStartCheck.reloadBeforeStart('game')).toBe(older)
    }
    expect(gates.mock.calls).toEqual([['game'], ['game']])
  } finally {
    gates.mockRestore()
    release.mockRestore()
  }
})
