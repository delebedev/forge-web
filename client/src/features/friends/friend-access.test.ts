import { expect, test } from 'bun:test'
import { friendAccess } from './friend-access'

test('only a transport outage offers a local return, never explicit denial or a malformed status', async () => {
  const original = globalThis.fetch
  const signal = new AbortController().signal
  try {
    for (const path of ['availability', 'status'] as const) {
      for (const [response, expected] of [
        [Response.json({ enabled: true }), true],
        [new Response('{'), false],
        [
          new Response(
            new ReadableStream({
              start(controller) {
                controller.error(new TypeError('Offline'))
              },
            }),
          ),
          'unreachable',
        ],
        [new Response(null, { status: 404 }), false],
        [Response.json({ enabled: false }), false],
        [Response.json({ enabled: 'invalid' }), false],
        [new Response(null, { status: 503 }), 'unreachable'],
        [undefined, 'unreachable'],
      ] as const) {
        globalThis.fetch = Object.assign(
          async () => {
            if (!response) {
              throw new TypeError('Offline')
            }
            return response
          },
          { preconnect: original.preconnect },
        )
        expect(await friendAccess(path, signal)).toBe(expected)
      }
    }
  } finally {
    globalThis.fetch = original
  }
})
