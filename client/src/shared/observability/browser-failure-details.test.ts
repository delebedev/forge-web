import { expect, test } from 'bun:test'
import { browserFailureDetails } from './browser-failure-details'

test('terminal Java cause and numeric projection context survive wrappers', () => {
  const error = new Error(`java.lang.IllegalStateException: Game loop terminated
    at leyline.match.MatchSession.receive(Unknown Source)
Caused by: java.lang.IllegalStateException: Card projection failed: grpId=42 field=subtypes value=7
    at leyline.game.data.CardProtoBuilder.buildObjectInfo(Unknown Source)
Caused by: java.lang.ArithmeticException: private message
    at example.Messages$SubType.forNumber(Unknown Source)`)
  const details = browserFailureDetails(new Error('host failure', { cause: error }))
  expect(details).toEqual({
    exceptionClass: 'java.lang.ArithmeticException',
    failingFrame: 'example.Messages$SubType.forNumber',
    crash: 'java.lang.ArithmeticException: private message',
    projection: { grpId: 42, field: 'subtypes', value: 7 },
  })
  expect(
    browserFailureDetails(new Error('java.lang.ArithmeticException: standalone')).exceptionClass,
  ).toBe('java.lang.ArithmeticException')
  expect(
    browserFailureDetails(
      new Error('Card projection failed: grpId=9999999999999999 field=types value=1'),
    ).projection,
  ).toBeUndefined()
  expect(
    browserFailureDetails(
      new Error('java.lang.ArithmeticException: mentions java.lang.IllegalStateException'),
    ).exceptionClass,
  ).toBe('java.lang.ArithmeticException')
  error.cause = error
  expect(browserFailureDetails(error)).toEqual(details)
  expect(browserFailureDetails(new TypeError('private text')).exceptionClass).toBe('TypeError')
  const relayed = (message: string) =>
    Object.assign(new Error(message), { name: 'BrowserEngineFailure' })
  expect(
    browserFailureDetails(relayed('TypeError: private text\n    at worker.js:1')).exceptionClass,
  ).toBe('TypeError')
  expect(browserFailureDetails(relayed('Error: private text')).exceptionClass).toBe('Error')
  expect(browserFailureDetails(relayed('private text')).exceptionClass).toBe('BrowserEngineFailure')
})

test('frame-only browser stacks retain Java trace messages and module-qualified frames', () => {
  const error =
    new Error(`java.lang.IllegalStateException: Card projection failed: grpId=42 field=types value=1
Caused by: java.lang.ArithmeticException
    at java.base@17.0.13/java.lang.Math.floorDiv(Math.java:1)
    at app//example.Projection.convert(Projection.java:2)`)
  error.stack = 'receive@https://example.test/app.js:1:2'
  expect(browserFailureDetails(error)).toEqual({
    exceptionClass: 'java.lang.ArithmeticException',
    failingFrame: 'java.lang.Math.floorDiv',
    crash: 'java.lang.ArithmeticException at java.lang.Math.floorDiv',
    projection: { grpId: 42, field: 'types', value: 1 },
  })
  error.message = `java.lang.ArithmeticException
    at app//example.Projection.convert(Projection.java:2)`
  expect(browserFailureDetails(error).failingFrame).toBe('example.Projection.convert')
})

test('a long trace containing its message uses the budget once', () => {
  const error = new Error(
    'java.lang.IllegalStateException: outer\n' +
      '    at example.Long.call(Unknown Source)\n'.repeat(220) +
      'Caused by: java.lang.ArithmeticException\n    at example.Messages.forNumber(Unknown Source)',
  )
  expect(browserFailureDetails(error).exceptionClass).toBe('java.lang.ArithmeticException')
})

test('primary base-class causes win over suppressed cleanup branches', () => {
  for (const exceptionClass of ['java.lang.Exception', 'java.lang.Error']) {
    const error = new Error(`java.lang.IllegalStateException: outer
    Suppressed: java.lang.IllegalArgumentException: cleanup
        at example.Cleanup.close(Unknown Source)
    Caused by: java.lang.NullPointerException: nested cleanup
        at example.Cleanup.release(Unknown Source)
Caused by: ${exceptionClass}: primary
    at example.Primary.run(Unknown Source)
    Suppressed: java.lang.ArithmeticException: later cleanup
        at example.Later.close(Unknown Source)
    Caused by: java.lang.UnsupportedOperationException: later nested cleanup
        at example.Later.release(Unknown Source)`)
    expect(browserFailureDetails(error)).toMatchObject({
      exceptionClass,
      failingFrame: 'example.Primary.run',
    })
  }
})

test('an elided primary trace never borrows a suppressed cleanup frame', () => {
  const error = new Error(`java.lang.IllegalStateException: outer
    at example.Outer.run(Unknown Source)
Caused by: java.lang.ArithmeticException: primary
    ... 3 more
    Suppressed: java.lang.Exception: cleanup
        at example.Cleanup.close(Unknown Source)`)
  expect(browserFailureDetails(error)).toMatchObject({
    exceptionClass: 'java.lang.ArithmeticException',
    failingFrame: undefined,
  })
})

test('one crash keeps one name whatever the match, and other failures have none', () => {
  const crash = (message: string, name = 'BrowserEngineFailure') =>
    browserFailureDetails(Object.assign(new Error(message), { name })).crash
  const drain = (ms: number) =>
    crash(
      `java.util.concurrent.TimeoutException: Drain of forge.Card@${ms.toString(16)} "Typed ${ms}" in browser-223933e9-1111-4222-8333-${String(ms).padStart(12, '0')} exceeded ${ms} ms\n    at a.B.c(Unknown Source)`,
    )
  expect(drain(30_000)).toBe(
    'java.util.concurrent.TimeoutException: Drain of forge.Card … in browser-ID exceeded N ms',
  )
  expect(drain(45_001)).toBe(drain(30_000)!)
  expect(crash('java.lang.NullPointerException')).toBe('java.lang.NullPointerException')
  expect(crash("RuntimeError: ref.cast failed (evaluating 'e(t,n)')")).toBe(
    'RuntimeError: ref.cast failed (evaluating …)',
  )
  expect(crash('Maximum call stack size exceeded', 'RangeError')).toBe(
    'RangeError: Maximum call stack size exceeded',
  )
  expect(crash(`java.lang.IllegalStateException: ${'long '.repeat(100)}`)).toHaveLength(200)
  expect(crash('Uncaught RuntimeError: unreachable')).toBe('RuntimeError: unreachable')
  expect(crash('Uncaught TypeError: typed text')).toBeUndefined()
  expect(crash('Asset download failed: catalog.zip (404)')).toBeUndefined()
})
