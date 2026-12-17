import { expect, spyOn, test } from 'bun:test'
import { resendEmailSender } from './email.ts'

test('the sign-in code email names Forge Web', async () => {
  const fetch = spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 200 }))
  try {
    await resendEmailSender(
      're_key',
      'Forge Web <login@example.test>',
    )({
      to: 'player@example.test',
      code: '123456',
      expiresInMinutes: 10,
      idempotencyKey: 'key',
    })
    const [url, init] = fetch.mock.calls[0]!
    expect(url).toBe('https://api.resend.com/emails')
    expect(JSON.parse(String(init?.body))).toEqual({
      from: 'Forge Web <login@example.test>',
      to: ['player@example.test'],
      subject: 'Your Forge Web sign-in code',
      text: 'Your Forge Web sign-in code is 123456. It expires in 10 minutes.',
    })
  } finally {
    fetch.mockRestore()
  }
})
