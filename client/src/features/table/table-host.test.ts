import { expect, mock, spyOn, test } from 'bun:test'
import type { GateName } from '@contract/feature-gates'
import { endCopies } from '@engine/runtime/match-copies'
import { greStore } from '@engine/runtime/gre-store'
import { BrowserEngine } from '@engine/worker/browser-engine'
import { HostJournal } from '@engine/worker/host-journal'
import { localStore } from '@shared/browser-storage'
import { featureGates, GateAnswers } from '@shared/release/feature-gates'
import { TableHost, type Deal } from './table-host'

const deal: Deal = {
  type: 'deal',
  game: 1,
  format: 'constructed',
  players: [1, 2].map((seat) => ({
    seat,
    person: true,
    deck: { name: 'Red', list: '60 Mountain' },
  })),
}

for (const scenario of ['gate stopped', 'copy interrupted', 'resume with copies', 'slow copy']) {
  test(`host worker selection after a deck check: ${scenario}`, async () => {
    const on = new GateAnswers<GateName>(new Map([['match_copies_3', { on: true, sent: 'on' }]]))
    const next = spyOn(featureGates, 'nextGame').mockReturnValue(on)
    const resume = scenario !== 'gate stopped'
    const enabled = scenario === 'resume with copies'
    const canLoad = enabled || scenario === 'slow copy'
    const gate = spyOn(featureGates, 'forGame').mockImplementation((id) =>
      resume && id === 'stats-current' ? on : new GateAnswers(),
    )
    const marker = new Map<string, string>()
    const read = spyOn(localStore, 'getItem').mockImplementation((key) => marker.get(key) ?? null)
    const write = spyOn(localStore, 'setItem').mockImplementation((key, value) => {
      marker.set(key, value)
      return true
    })
    if (scenario === 'copy interrupted') {
      marker.set('forge:gre:copying:table', 'stats-original')
    }
    if (scenario === 'slow copy') {
      endCopies('stats-original', 'too-slow', 'table')
    }
    const enableCopies = mock(() => {})
    const skipCopies = mock(() => {})
    const open = spyOn(HostJournal, 'open').mockImplementation(
      async (_code, setup) =>
        ({
          setup: { ...setup, attemptId: resume ? 'original' : setup.attemptId },
          savedEngine: resume ? 'saved-build' : undefined,
          close: () => {},
          enableCopies,
          skipCopies,
        }) as unknown as HostJournal,
    )
    const connect = spyOn(greStore, 'connectSource').mockImplementation(() => {})
    const engines: boolean[] = []
    const host = new TableHost(
      () => {},
      () => {},
      (_crash, images) => {
        const engine = new BrowserEngine(
          () => {},
          undefined,
          undefined,
          undefined,
          undefined,
          images,
        )
        engines.push(engine.images)
        engine.checkDecklist = () => Promise.resolve({ ok: true }) as never
        engine.createFriendMatch = async () => ({ matchId: 'match' }) as never
        return engine
      },
      'a'.repeat(40),
    )
    try {
      await host.checkDeck('60 Mountain', false)
      expect(engines).toEqual([true])
      expect(
        await host.start({ ...deal, ...(resume && { resume: true }) }, 'match', 'current'),
      ).toBe('started')
      expect(engines).toEqual([true, canLoad])
      expect(skipCopies).toHaveBeenCalledTimes(canLoad ? 0 : 1)
      if (!canLoad) {
        expect(skipCopies).toHaveBeenCalledWith(resume ? 'after-failure' : 'disabled')
      }
      expect(enableCopies).toHaveBeenCalledTimes(enabled ? 1 : 0)
      if (enabled) {
        expect(enableCopies).toHaveBeenCalledWith(
          'stats-original',
          expect.any(Function),
          expect.any(Function),
        )
      }
    } finally {
      host.dispose()
      for (const spy of [next, gate, read, write, open, connect]) {
        spy.mockRestore()
      }
    }
  })
}

for (const code of ['a'.repeat(40), undefined]) {
  test(`a table ${code ? 'fixes its gates before the save and the engine' : 'that keeps no game here meets no gate'}`, async () => {
    const order: unknown[] = []
    const start = spyOn(featureGates, 'startGame').mockImplementation((game) => {
      order.push(game)
    })
    const open = spyOn(HostJournal, 'open').mockImplementation(async (_code, setup) => {
      order.push('save')
      return { setup, close: () => {}, skipCopies: () => {} } as unknown as HostJournal
    })
    const host = new TableHost(
      () => {},
      () => {},
      () => {
        order.push('engine')
        throw new Error('Stop here')
      },
      code,
    )
    try {
      await host.start(deal, 'match', 'current')
      expect(order).toEqual(code ? ['stats-current', 'save', 'engine'] : [undefined, 'engine'])
    } finally {
      host.dispose()
      start.mockRestore()
      open.mockRestore()
    }
  })
}
