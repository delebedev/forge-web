import { describe, expect, spyOn, test } from 'bun:test'
import { createHmac } from 'node:crypto'
import { devEmailSender, resendEmailSender, type LoginCodeEmail } from './email.ts'
import { javaInstant } from '../platform/db.ts'
import { Logger } from '../platform/log.ts'
import { InMemoryRateLimiter } from '../platform/rate-limit.ts'
import { TEST_LOGIN_CODE, TEST_SECRET, testAuth, testDatabase } from '../test/test-support.ts'

const hmac = (value: string) => createHmac('sha256', TEST_SECRET).update(value).digest('hex')
const DAY_MS = 86_400_000

describe('WebAuth', () => {
  test('stores HMAC hashes and Instant text the previous server reads', async () => {
    const db = testDatabase()
    const now = Date.parse('2026-11-25T14:52:56Z')
    const auth = testAuth({ db, now: () => now })
    expect(await auth.requestCode(' Player@Example.test ', '127.0.0.1', 'agent')).toBe('sent')
    const challenge = db.query('SELECT * FROM web_login_challenges').get() as Record<
      string,
      unknown
    >
    expect(challenge).toMatchObject({
      email: 'player@example.test',
      code_hash: hmac(`player@example.test:${TEST_LOGIN_CODE}`),
      created_at: '2026-11-25T14:52:56Z',
      expires_at: '2026-11-25T15:02:56Z',
      request_ip_hash: hmac('opaque:127.0.0.1'),
      user_agent: 'agent',
    })
    const result = auth.verify('player@example.test', TEST_LOGIN_CODE, '127.0.0.1', null)
    if (result.kind !== 'success') {
      throw new Error(result.kind)
    }
    expect(result.created).toBe(true)
    expect(result.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(
      db.query('SELECT token_hash, idle_expires_at, absolute_expires_at FROM web_sessions').get(),
    ).toEqual({
      token_hash: hmac(`session:${result.token}`),
      idle_expires_at: javaInstant(now + 30 * DAY_MS),
      absolute_expires_at: javaInstant(now + 90 * DAY_MS),
    })
  })

  test('sessions slide for 30 idle days up to the 90-day cap, and logout revokes them', async () => {
    const db = testDatabase()
    let now = Date.parse('2026-01-01T00:00:00Z')
    const auth = testAuth({ db, now: () => now })
    await auth.requestCode('player@example.test', 'ip', null)
    const result = auth.verify('player@example.test', TEST_LOGIN_CODE, 'ip', null)
    if (result.kind !== 'success') {
      throw new Error(result.kind)
    }
    for (let day = 29; day <= 87; day += 29) {
      now = Date.parse('2026-01-01T00:00:00Z') + day * DAY_MS
      expect(auth.validate(result.token)?.email).toBe('player@example.test')
    }
    const absolute = (
      db.query('SELECT absolute_expires_at AS value FROM web_sessions').get() as { value: string }
    ).value
    expect(
      (db.query('SELECT idle_expires_at AS value FROM web_sessions').get() as { value: string })
        .value,
    ).toBe(absolute)
    now = Date.parse('2026-01-01T00:00:00Z') + 90 * DAY_MS + 1
    expect(auth.validate(result.token)).toBeNull()

    now = Date.parse('2026-06-01T00:00:00Z')
    await auth.requestCode('player@example.test', 'ip', null)
    const next = auth.verify('player@example.test', TEST_LOGIN_CODE, 'ip', null)
    if (next.kind !== 'success') {
      throw new Error(next.kind)
    }
    // The second login finds the account the first one created.
    expect(next.created).toBe(false)
    now += 31 * DAY_MS
    expect(auth.validate(next.token)).toBeNull()
    now -= 31 * DAY_MS
    auth.logout(next.token)
    expect(auth.validate(next.token)).toBeNull()
  })

  test('a resend waits 30 seconds and retires the earlier code', async () => {
    let now = Date.parse('2026-01-01T00:00:00Z')
    const sent: LoginCodeEmail[] = []
    const tracked = testAuth({
      now: () => now,
      fixedLoginCode: null,
      sendEmail: async (email) => {
        sent.push(email)
      },
    })
    expect(await tracked.requestCode('player@example.test', 'ip', null)).toBe('sent')
    now += 29_000
    expect(await tracked.requestCode('player@example.test', 'ip', null)).toBe('cooldown')
    now += 1_000
    expect(await tracked.requestCode('player@example.test', 'ip', null)).toBe('sent')
    expect(sent).toHaveLength(2)
    expect(sent[0]!.idempotencyKey).toMatch(/^web-login\/[0-9a-f-]{36}$/)
    expect(tracked.verify('player@example.test', sent[0]!.code, 'ip', null).kind).toBe(
      'invalid_or_expired',
    )
    expect(tracked.verify('player@example.test', sent[1]!.code, 'ip', null).kind).toBe('success')
  })

  test('five wrong codes lock the challenge', async () => {
    const auth = testAuth()
    await auth.requestCode('player@example.test', 'ip', null)
    for (let i = 0; i < 5; i++) {
      expect(auth.verify('player@example.test', '000000', 'ip', null).kind).toBe(
        'invalid_or_expired',
      )
    }
    expect(auth.verify('player@example.test', TEST_LOGIN_CODE, 'ip', null).kind).toBe(
      'too_many_attempts',
    )
  })

  test('a failed send consumes its code', async () => {
    const auth = testAuth({
      sendEmail: async () => {
        throw new Error('down')
      },
    })
    expect(await auth.requestCode('player@example.test', 'ip', null)).toBe('email_send_failed')
    expect(auth.verify('player@example.test', TEST_LOGIN_CODE, 'ip', null).kind).toBe(
      'invalid_or_expired',
    )
  })

  test('a failed send logs its status and error class, never the address or code', async () => {
    const warn = spyOn(Logger.prototype, 'warn').mockImplementation(() => {})
    const fetch = spyOn(globalThis, 'fetch').mockResolvedValue(new Response('', { status: 422 }))
    try {
      const auth = testAuth({
        sendEmail: resendEmailSender('re_key', 'Leyline <login@example.test>'),
      })
      expect(await auth.requestCode('player@example.test', 'ip', null)).toBe('email_send_failed')
      const unreachable = testAuth({
        sendEmail: async () => {
          throw Object.assign(new TypeError('fetch failed for player@example.test'), {
            code: 'ConnectionRefused',
          })
        },
      })
      expect(await unreachable.requestCode('other@example.test', 'ip', null)).toBe(
        'email_send_failed',
      )
      expect(warn.mock.calls).toEqual([
        [
          'Login email send failed',
          {
            event: 'sign-in.email-failed',
            status: 422,
            errorClass: 'EmailSendError',
            errorCode: undefined,
          },
        ],
        [
          'Login email send failed',
          {
            event: 'sign-in.email-failed',
            status: 'none',
            errorClass: 'TypeError',
            errorCode: 'ConnectionRefused',
          },
        ],
      ])
      expect(JSON.stringify(warn.mock.calls)).not.toMatch(/example\.test|re_key|\d{6}/)
    } finally {
      fetch.mockRestore()
      warn.mockRestore()
    }
  })

  test('each outcome writes one line that says nothing about who signs in', async () => {
    let now = Date.parse('2026-01-01T00:00:00Z')
    const auth = testAuth({ now: () => now })
    const info = spyOn(Logger.prototype, 'info').mockImplementation(() => {})
    try {
      const verify = (code: string) => auth.verify('player@example.test', code, 'ip', null)
      await auth.requestCode('player@example.test', 'ip', null)
      // The page asks to wait: nothing was sent.
      await auth.requestCode('player@example.test', 'ip', null)
      verify('000000')
      verify(TEST_LOGIN_CODE)
      now += 60_000
      await auth.requestCode('player@example.test', 'ip', null)
      verify(TEST_LOGIN_CODE)
      now += 60_000
      await auth.requestCode('player@example.test', 'ip', null)
      for (let attempt = 0; attempt < 6; attempt++) {
        verify('000000')
      }
      expect(info.mock.calls).toEqual(
        [
          ...['code-sent', 'wrong-code', 'new-account', 'code-sent', 'returning', 'code-sent'],
          ...Array<string>(5).fill('wrong-code'),
          'limited',
        ].map((outcome) => ['Sign-in', { event: `sign-in.${outcome}` }]),
      )
      const keyless = testAuth({ sendEmail: devEmailSender })
      info.mockClear()
      await keyless.requestCode('player@example.test', 'ip', null)
      expect(info.mock.calls).toEqual([['Sign-in', { event: 'sign-in.email-off' }]])
    } finally {
      info.mockRestore()
    }
  })

  test('new accounts are counted for the last seven days and the seven before', async () => {
    let now = Date.parse('2026-01-01T00:00:00Z')
    const auth = testAuth({ now: () => now })
    const join = async (name: string) => {
      await auth.requestCode(`${name}@example.test`, 'ip', null)
      auth.verify(`${name}@example.test`, TEST_LOGIN_CODE, 'ip', null)
    }
    await join('oldest')
    now += 2 * DAY_MS
    await join('older')
    now += 8 * DAY_MS
    await join('new')
    await join('newer')
    now += 5 * DAY_MS
    expect(auth.newAccounts()).toEqual({ week: 2, weekBefore: 1 })
  })

  test('a failed send still retires its code when logging throws', async () => {
    const warn = spyOn(Logger.prototype, 'warn').mockImplementation(() => {
      throw new Error('stdout closed')
    })
    try {
      const auth = testAuth({
        sendEmail: async () => {
          throw new Error('down')
        },
      })
      expect(await auth.requestCode('player@example.test', 'ip', null)).toBe('email_send_failed')
      expect(warn).toHaveBeenCalledTimes(1)
      expect(auth.verify('player@example.test', TEST_LOGIN_CODE, 'ip', null).kind).toBe(
        'invalid_or_expired',
      )
    } finally {
      warn.mockRestore()
    }
  })

  test('a send that fails after a resend retires only its own code', async () => {
    let now = Date.parse('2026-01-01T00:00:00Z')
    const sent: LoginCodeEmail[] = []
    let failFirst: (error: Error) => void = () => {}
    const db = testDatabase()
    const auth = testAuth({
      db,
      now: () => now,
      fixedLoginCode: null,
      sendEmail: (email) => {
        sent.push(email)
        return sent.length === 1
          ? new Promise((_, reject) => (failFirst = reject))
          : Promise.resolve()
      },
    })
    const first = auth.requestCode('player@example.test', 'ip', null)
    now += 30_000
    expect(await auth.requestCode('player@example.test', 'ip', null)).toBe('sent')
    failFirst(new Error('down'))
    expect(await first).toBe('email_send_failed')
    expect(
      db.query('SELECT attempt_count FROM web_login_challenges WHERE used_at IS NULL').all(),
    ).toEqual([{ attempt_count: 0 }])
    expect(auth.verify('player@example.test', sent[1]!.code, 'ip', null).kind).toBe('success')
  })

  test('cleanup at a whole second keeps a code that expires later in that second', async () => {
    const expiry = Date.parse('2026-01-01T00:10:00Z')
    let now = expiry + 500 - 10 * 60_000
    const auth = testAuth({ now: () => now })
    await auth.requestCode('player@example.test', 'ip', null)
    now = expiry
    await auth.requestCode('other@example.test', 'ip', null)
    expect(auth.verify('player@example.test', TEST_LOGIN_CODE, 'ip', null).kind).toBe('success')
  })

  test('login requests are limited per email', async () => {
    let now = 0
    const auth = testAuth({
      rateLimit: { enabled: true, loginLimit: 2, loginWindowMs: 60_000 },
      rateLimiter: new InMemoryRateLimiter(() => now),
      now: () => Date.parse('2026-01-01T00:00:00Z') + now,
    })
    expect(await auth.requestCode('player@example.test', 'ip', null)).toBe('sent')
    now += 30_000
    expect(await auth.requestCode('player@example.test', 'ip', null)).toBe('sent')
    now += 30_000
    expect(await auth.requestCode('player@example.test', 'ip', null)).toBe('rate_limited')
  })

  test('invalid email addresses are rejected', async () => {
    const auth = testAuth()
    expect(auth.requestCode('not-an-email', 'ip', null)).rejects.toThrow('Invalid email address')
    expect(auth.requestCode('a b@example.test', 'ip', null)).rejects.toThrow(
      'Invalid email address',
    )
  })
})
