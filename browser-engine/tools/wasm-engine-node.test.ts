import { describe, expect, test } from 'bun:test'

import protobuf from 'protobufjs'

import messagesDescriptor from '../../client/src/engine/generated/messages.json' with { type: 'json' }
import { InputFeed } from './wasm-engine-node.ts'

const root = protobuf.Root.fromJSON(messagesDescriptor as protobuf.INamespace)
const type = (name: string) => root.lookupType(`wotc.mtgo.gre.external.messaging.${name}`)
const value = (enumName: string, name: string) =>
  root.lookupEnum(`wotc.mtgo.gre.external.messaging.${enumName}`).values[name]
const encode = (name: string, message: Record<string, unknown>) =>
  Buffer.from(type(name).encode(type(name).create(message)).finish()).toString('base64')

/** A frame carrying GRE messages with these ids. */
const frame = (...msgIds: number[]) =>
  encode('MatchServiceToClientMessage', {
    greToClientEvent: { greToClientMessages: msgIds.map((msgId) => ({ msgId })) },
  })

const client = (name: string, payload: Uint8Array = new Uint8Array()) =>
  encode('ClientToMatchServiceMessage', {
    requestId: 1,
    clientToMatchServiceMessageType: value('ClientToMatchServiceMessageType', name),
    payload,
  })

const gre = (message: Record<string, unknown>) =>
  client(
    'ClientToGremessage',
    type('ClientToGREMessage').encode(type('ClientToGREMessage').create(message)).finish(),
  )

const authenticate = client('AuthenticateRequest_f487')
const connect = client('ClientToMatchDoorConnectRequest_f487')
const answer = (respId: number) => gre({ systemSeatId: 1, respId })
const concede = gre({ systemSeatId: 1, type: value('ClientMessageType', 'ConcedeReq_097b') })

/** Feeds frames one by one and lists, per frame, the messages that became due after it. */
function replay(feed: InputFeed, frames: string[]): string[][] {
  return frames.map((payload) => {
    feed.frame(payload)
    return feed.due().map(({ payload }) => payload)
  })
}

describe('InputFeed', () => {
  test('sends an answer once its prompt arrives, though the recorder counted one frame more', () => {
    // The recorder saw the prompt's delivery split in two, and sent the answer after frame 4. The module sends
    // that delivery as one frame and emits nothing more until the answer arrives.
    const feed = new InputFeed([
      { afterFrames: 0, payload: authenticate },
      { afterFrames: 1, payload: connect },
      { afterFrames: 4, payload: answer(7) },
    ])
    expect(feed.due().map(({ payload }) => payload)).toEqual([authenticate])
    expect(replay(feed, [frame(), frame(1), frame(5, 6, 7)])).toEqual([[connect], [], [answer(7)]])
    expect(feed.waiting()).toBe('')
  })

  test('holds an answer until its prompt arrives, whatever the frame count', () => {
    const feed = new InputFeed([{ afterFrames: 1, payload: answer(9) }])
    expect(replay(feed, [frame(3), frame(8)])).toEqual([[], []])
    expect(feed.waiting()).toBe('input 1 of 1 waits for prompt 9 (recorded after frame 1)')
    expect(replay(feed, [frame(9)])).toEqual([[answer(9)]])
  })

  test('a prompt id on the host stream cannot release the guest answer', () => {
    const input = { afterFrames: 1, payload: answer(9), seat: 2 }
    const feed = new InputFeed([input])
    feed.frame(frame(9), 1)
    expect(feed.due()).toEqual([])
    feed.frame(frame(9), 2)
    expect(feed.due()).toEqual([input])
  })

  test('keeps recorded order: an answer whose prompt came first still waits for the one before it', () => {
    const feed = new InputFeed([
      { afterFrames: 1, payload: answer(4) },
      { afterFrames: 2, payload: answer(3) },
    ])
    expect(replay(feed, [frame(3)])).toEqual([[]])
    expect(replay(feed, [frame(4)])).toEqual([[answer(4), answer(3)]])
  })

  test('a guest concede waits for the host frames, whatever the guests received', () => {
    const input = { afterFrames: 2, payload: concede, seat: 4 }
    const feed = new InputFeed([input])
    feed.frame(frame(1), 1)
    feed.frame(frame(1), 3)
    feed.frame(frame(1), 4)
    expect(feed.due()).toEqual([])
    feed.frame(frame(2), 1)
    expect(feed.due()).toEqual([input])
  })

  test('a guest message that answers no prompt waits for the message only that guest received', () => {
    // The guest changed a setting while looking at prompt 9, which the host's frames never show.
    const input = { afterFrames: 1, afterMessage: 9, payload: concede, seat: 3 }
    const feed = new InputFeed([input])
    feed.frame(frame(), 1)
    feed.frame(frame(8), 1)
    expect(feed.due()).toEqual([])
    expect(feed.waiting()).toBe('input 1 of 1 waits for message 9')
    feed.frame(frame(9), 3)
    expect(feed.due()).toEqual([input])
  })

  test('sends a message that answers no prompt after the recorded frame count', () => {
    const feed = new InputFeed([{ afterFrames: 2, payload: concede }])
    expect(replay(feed, [frame(1)])).toEqual([[]])
    expect(feed.waiting()).toBe('input 1 of 1 waits for frame 2')
    expect(replay(feed, [frame(2)])).toEqual([[concede]])
  })
})
