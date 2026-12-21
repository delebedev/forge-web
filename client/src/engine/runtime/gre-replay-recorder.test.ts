import { expect, it } from 'bun:test'
import { BrowserReplayCollector } from '@engine/replay/browser-replay-collector'
import { RetiredReplayDeliveries } from '@engine/replay/retired-replay-deliveries'
import type { GREToClientMessage } from '@engine/generated/gre'
import { GreReplayRecorder } from './gre-replay-recorder'

const config = {
  execution: 'browser' as const,
  attemptId: 'attempt-1',
  matchId: 'browser-recorder',
  gameType: 'constructed' as const,
}

it('hands the delivery of a recovered match over to its rebuild', async () => {
  const signals: AbortSignal[] = []
  const reports: string[] = []
  // The first delivery's request stays in flight until something aborts it.
  const replayUpload = ((_input: RequestInfo | URL, init?: RequestInit) => {
    signals.push(init!.signal!)
    return new Promise<Response>((_, reject) =>
      init!.signal!.addEventListener('abort', () => reject(new Error('aborted'))),
    )
  }) as typeof fetch
  const recorder = new GreReplayRecorder(
    {
      replayUpload,
      report: ((message: string) => void reports.push(message)) as never,
      retiredReplays: new RetiredReplayDeliveries(),
    },
    () => {},
  )
  recorder.sourceAttached(config)
  recorder.framesFolded([{ type: 1 } as GREToClientMessage])
  const flushing = recorder.flush('interval')
  await Bun.sleep(0)
  expect(signals).toHaveLength(1)

  const recovered = new BrowserReplayCollector(config)
  recovered.markResume()
  recorder.sourceAttached(config, recovered)

  expect(signals[0]!.aborted).toBe(true)
  expect(await flushing).toBe(false)
  expect(reports).toEqual([])
})
