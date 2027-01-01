import { expect, mock, spyOn, test } from 'bun:test'
import type { TableTraceMessage } from '@contract/game-health'
import * as health from '@engine/runtime/game-health'
import { attemptVisibility } from '@engine/runtime/page-visibility'
import { BrowserEngineFailure } from '@engine/worker/browser-diagnostics'
import { HostRestoreProgress } from '@engine/worker/host-restore-progress'
import { HostRestoreTrace } from './host-restore-trace'

test('a second interruption does not finish or renumber the next restore', async () => {
  const complete = Promise.withResolvers<void>()
  const rows: TableTraceMessage[] = []
  const sent = spyOn(health, 'sendGameHealth').mockImplementation((row) => {
    rows.push(row as TableTraceMessage)
    if (rows.length === 10) {
      complete.resolve()
    }
  })
  let hide: (() => void) | undefined
  const unsubscribe = mock(() => {})
  const visibility = spyOn(attemptVisibility, 'onHidden').mockImplementation((listener) => {
    hide = listener
    return unsubscribe
  })
  try {
    // This page can die while storage is still opening. Its start remains visible without a game.
    new HostRestoreTrace('commander', null, 'reload')
    await Promise.resolve()
    expect(rows).toMatchObject([{ stage: 'restore-started', game_ref: undefined }])

    const first = new HostRestoreTrace('commander', null, 'reload')
    first.handover()
    first.progress.identify('saved game')
    first.progress.rebuild()
    first.progress.copying()
    hide?.()
    first.finish('unfinished', 'page-left')
    first.finish('resumed') // A worker result arriving after the room gave up is stale.

    const second = new HostRestoreTrace('commander', null, 'reload')
    second.progress.identify('saved game')
    second.progress.rebuild()
    second.progress.replaying('after-failure')
    second.progress.verified(false)
    second.finish('resumed')

    const unjoined = new HostRestoreTrace('commander', null, 'return')
    unjoined.finish('failed', 'load-failed')
    await complete.promise
    const unfinished = rows.find((row) => row.stage === 'restore-unfinished')!
    const resumed = rows.find((row) => row.stage === 'restore-resumed')!
    const failed = rows.find((row) => row.stage === 'restore-failed')!
    expect(rows.filter((row) => row.stage === 'restore-started')).toHaveLength(4)
    expect(rows).toHaveLength(10)
    expect(unfinished).toMatchObject({
      reason: 'page-left',
      restore_path: 'copy',
      seq: 4,
      hidden: false,
      was_hidden: true,
    })
    expect(resumed).toMatchObject({
      game_ref: unfinished.game_ref,
      engine_copy: 'after-failure',
      seq: 3,
    })
    expect(resumed.page_ref).not.toEqual(unfinished.page_ref)
    expect(unfinished.game_ref).toMatch(/^[a-f0-9]{32}$/)
    expect(rows.find((row) => row.stage === 'relay-handover')).toMatchObject({
      page_ref: unfinished.page_ref,
      game_ref: undefined,
    })
    expect(
      rows.find(
        (row) => row.stage === 'restore-identified' && row.page_ref === unfinished.page_ref,
      ),
    ).toMatchObject({ game_ref: unfinished.game_ref, seq: 3 })
    expect(failed).toMatchObject({ reason: 'load-failed', seq: 2 })
    expect(failed.game_ref).toBeUndefined()
    expect(unsubscribe).toHaveBeenCalledTimes(3)
    expect(JSON.stringify(rows)).not.toContain('saved game')
  } finally {
    visibility.mockRestore()
    sent.mockRestore()
  }
})

test('names a replay command timeout separately from initialization failing during fallback', async () => {
  const progress = new HostRestoreProgress(() => {})
  const error = new BrowserEngineFailure('not part of the receipt', {
    category: 'progress',
    operation: 'send',
    kind: 'timeout',
    lastStage: 'match-started',
  })
  progress.rebuild()
  progress.copying()
  progress.failed(error)
  expect(progress.failure).toBe('replay-timeout')
  progress.replaying('replay-failed')
  await progress
    .load(async () => {
      throw error
    })
    .catch(() => {})
  progress.failed(error)
  expect(progress.snapshot().restore_step).toBe('start')
  expect(progress.failure).toBe('engine-failed')
})

test('restore records partial waits and keeps the failed copy and worker restart in the totals', async () => {
  let at = 0
  const clock = spyOn(performance, 'now').mockImplementation(() => at)
  try {
    const progress = new HostRestoreProgress(() => {})
    at += 20 // Open the journal.
    await progress.load(async () => {
      at += 100
    })
    progress.rebuild()
    progress.copying()
    at += 40 // The copy fails to load.
    progress.replaying('load-failed')
    await progress.load(async () => {
      at += 30
      expect(progress.snapshot()).toMatchObject({ load_ms: 130, replay_ms: 40, duration_ms: 190 })
      at += 70
    })
    at += 200 // Replay all inputs.
    progress.verified(true)
    expect(progress.snapshot()).toMatchObject({
      restore_path: 'replay',
      engine_copy: 'load-failed',
      load_ms: 200,
      replay_ms: 240,
      duration_ms: 460,
      saved_decision_reached: true,
    })
  } finally {
    clock.mockRestore()
  }
})
