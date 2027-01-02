import { expect, test } from 'bun:test'
import { greInput } from './browser-match-recovery'
import { HostReplay, hostFrame } from './host-journal-replay'
import { buildGreWrapper, decodeMessage, encodeMessage } from '@engine/wire/gre-proto'
import { ClientMessageType, FailureReason, GREMessageType } from '@engine/generated/gre'

test('replays seat inputs and detach in order, preserving an unflushed answer', async () => {
  const replay = new HostReplay()
  const sends: number[] = []
  await replay.replay(
    [
      { seat: 2, bytes: await encodeMessage('ClientToMatchServiceMessage', { requestId: 1 }) },
      { seat: 1, digest: 'host' },
      { random: 9 },
      { seat: 2 },
      { seat: 2, digest: 'private' },
      { seat: 2, bytes: await encodeMessage('ClientToMatchServiceMessage', { requestId: 3 }) },
    ],
    async (op) => {
      const id =
        op.bytes && (await decodeMessage('ClientToMatchServiceMessage', op.bytes)).requestId
      sends.push(id ?? -op.seat)
      if (id === 1) {
        // Delivery to each seat is ordered. One seat can get ahead of another during recovery.
        replay.frame({ seat: 2, digest: 'private' })
        replay.frame({ seat: 1, digest: 'host' })
        return 9
      }
      if (id === 3) {
        replay.frame({ seat: 1, digest: 'next' })
      }
      return undefined
    },
  )
  expect(sends).toEqual([1, -2, 3])
  expect(replay.tail()).toEqual([{ seat: 1, digest: 'next' }])
})

test('refuses a changed guest projection before submitting the next answer', async () => {
  const replay = new HostReplay()
  replay.frame({ seat: 1, digest: 'same' })
  replay.frame({ seat: 4, digest: 'different' })
  let answered = false
  expect(
    replay.replay(
      [
        { seat: 4, digest: 'original' },
        { seat: 1, digest: 'same' },
        { seat: 4, bytes: Uint8Array.of(4) },
      ],
      async () => {
        answered = true
        return undefined
      },
    ),
  ).rejects.toThrow('differs')
  expect(answered).toBe(false)
})

test.each([GREMessageType.ActionsAvailableReq, GREMessageType.StringInputReq])(
  'only a matched durable request (%s) after the last input verifies the saved decision',
  async (type) => {
    const bytes = await encodeMessage('MatchServiceToClientMessage', {
      greToClientEvent: {
        greToClientMessages: [
          {
            type,
            msgId: 9,
            actionsAvailableReq: { actions: [{ actionType: 5 }] },
          },
        ],
      },
    })
    const saved = (await hostFrame(3, bytes))!
    const rebuilt = (await hostFrame(3, bytes, true))!
    expect(saved.decision).toBeUndefined()
    for (const durable of [true, false]) {
      const replay = new HostReplay()
      replay.frame(rebuilt)
      expect(
        await replay.replay(
          durable ? [saved] : [saved, { seat: 3, bytes: await buildGreWrapper({ respId: 9 }) }],
          async () => undefined,
        ),
      ).toBe(durable)
    }
  },
)

test('checks recorded random position even without any frames', async () => {
  expect(
    new HostReplay().replay(
      [{ seat: 1, bytes: await buildGreWrapper({ respId: 8 }) }, { random: 8 }],
      async () => 0,
    ),
  ).rejects.toThrow('random stream')
})

test('changing a stop during an AI turn may renumber output but cannot change a hand or request', async () => {
  const settings = await buildGreWrapper({
    type: ClientMessageType.SetSettingsReq,
    setSettingsReq: { settings: {} },
  })
  const ack = await encodeMessage('MatchServiceToClientMessage', {
    greToClientEvent: { greToClientMessages: [{ msgId: 7, setSettingsResp: {} }] },
  })
  expect(await hostFrame(1, ack)).toBeUndefined()
  const projection = async (msgId: number, grpId = 17, request = 22) =>
    (await hostFrame(
      2,
      await encodeMessage('MatchServiceToClientMessage', {
        greToClientEvent: {
          greToClientMessages: [
            { msgId, gameStateId: 5, gameStateMessage: { gameObjects: [{ grpId }] } },
            {
              msgId: msgId + 1,
              gameStateId: 5,
              systemSeatIds: [2],
              actionsAvailableReq: { actions: [{ grpId: request }] },
            },
          ],
        },
      }),
    ))!
  const journal = [{ seat: 1, bytes: settings }, { random: 4 }, await projection(9)]
  const play = async (frame: Awaited<ReturnType<typeof projection>>) => {
    const replay = new HostReplay()
    await replay.replay(journal, async () => {
      replay.frame(frame)
      return 12
    })
  }
  await play(await projection(8))
  expect(play(await projection(8, 18))).rejects.toThrow('differs')
  expect(play(await projection(8, 17, 23))).rejects.toThrow('differs')
})

test('a wait for a recorded frame ends as soon as the worker stops', async () => {
  const replay = new HostReplay()
  const worker = new AbortController()
  const waiting = replay.replay([{ seat: 1, digest: 'host' }], async () => undefined, worker.signal)
  replay.busy()
  worker.abort()
  expect(await waiting.catch((error: unknown) => error)).toHaveProperty(
    'message',
    'The engine stopped before the saved decision',
  )
})

test('a seat answers the renumbered request it actually received', async () => {
  const prompt = async (seat: number, msgId: number) =>
    (await hostFrame(
      seat,
      await encodeMessage('MatchServiceToClientMessage', {
        greToClientEvent: {
          greToClientMessages: [
            {
              msgId,
              gameStateId: 5,
              systemSeatIds: [seat],
              actionsAvailableReq: { actions: [{ actionType: 5 }] },
            },
          ],
        },
      }),
    ))!
  const answer = {
    respId: 9,
    gameStateId: 5,
    performActionResp: { actions: [{ actionType: 5 as const }] },
  }
  const bytes = await buildGreWrapper(answer)
  const replay = new HostReplay()
  replay.frame(await prompt(1, 8))
  replay.frame(await prompt(2, 10))
  const replies: unknown[] = []
  await replay.replay(
    [await prompt(1, 9), await prompt(2, 9), { seat: 1, bytes }, { seat: 2, bytes }],
    async (op) => {
      replies.push(await greInput(op.bytes!))
      return undefined
    },
  )
  expect(replies).toEqual([
    { ...answer, respId: 8 },
    { ...answer, respId: 10 },
  ])
  expect(await greInput(bytes)).toEqual(answer)
})

test('a refused answer can be renumbered but must have the same reason and contents', async () => {
  const refusal = async (respId: number, reason: FailureReason, choice = 4) =>
    (await hostFrame(
      1,
      await encodeMessage('MatchServiceToClientMessage', {
        greToClientEvent: {
          greToClientMessages: [
            {
              msgId: respId + 1,
              illegalRequestMessage: {
                reason,
                invalidMessage: { respId, gameStateId: 5, selectNResp: { ids: [choice] } },
              },
            },
          ],
        },
      }),
    ))!
  const saved = await refusal(9, FailureReason.ReqRespMismatch)
  const compare = async (reason: FailureReason, choice?: number) => {
    const replay = new HostReplay()
    replay.frame(await refusal(8, reason, choice))
    await replay.replay([saved], async () => undefined)
  }
  await compare(FailureReason.ReqRespMismatch)
  expect(compare(FailureReason.ActionInvalid)).rejects.toThrow('differs')
  expect(compare(FailureReason.ReqRespMismatch, 6)).rejects.toThrow('differs')
})

test.each(['newer decision', 'refusal', 'refused duplicate'] as const)(
  'a host can restore with a stale answer: %s',
  async (scenario) => {
    const replay = new HostReplay()
    const answer = {
      respId: 8,
      gameStateId: 5,
      performActionResp: { actions: [{ actionType: 5 as const }] },
    }
    const bytes = await buildGreWrapper(answer)
    const publish = async (message: Parameters<typeof encodeMessage>[1]) =>
      replay.frame(
        (await hostFrame(
          1,
          await encodeMessage('MatchServiceToClientMessage', {
            greToClientEvent: { greToClientMessages: [message] },
          }),
          true,
        ))!,
      )
    const next = () =>
      publish({
        type: GREMessageType.ActionsAvailableReq,
        msgId: 12,
        actionsAvailableReq: { actions: [{ actionType: 5 }] },
      })
    if (scenario === 'newer decision') {
      await next()
    }
    const input = { seat: 1, bytes }
    const duplicate = scenario === 'refused duplicate'
    let sends = 0
    await replay.replay(duplicate ? [input, input] : [input], async () => {
      if (++sends === (duplicate ? 2 : 1) && scenario !== 'newer decision') {
        await publish({
          type: GREMessageType.IllegalRequest,
          msgId: duplicate ? 9 : 13,
          illegalRequestMessage: { reason: FailureReason.ReqRespMismatch, invalidMessage: answer },
        })
      }
      return undefined
    })
    let settled = false
    const result = replay.settle(AbortSignal.timeout(100)).then(() => (settled = true))
    if (duplicate) {
      await new Promise<void>((resolve) => setImmediate(resolve))
      expect(settled).toBe(false)
      await next()
    }
    await result
  },
)
