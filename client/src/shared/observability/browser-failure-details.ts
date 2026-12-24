/** What a Wasm trap or an exhausted browser throws from inside the engine. */
const ENGINE_TRAPS = new Set(['RuntimeError', 'RangeError', 'InternalError'])

/**
 * One name for the same crash in every match and build: the exception and its message without what
 * varies between matches (quoted text, addresses, ids, numbers). Without a message, the frame that threw.
 */
function crashName(exception: string, message: string, frame?: string): string {
  const what = message
    .replace(/\b\w+:\/\/\S+/g, 'URL')
    .replace(/"[^"]*"|`[^`]*`|(?<!\w)'[^']*'(?!\w)/g, '…')
    .replace(/@[\da-f]+\b/gi, '')
    .replace(/\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/gi, 'ID')
    .replace(/\d+/g, 'N')
    .replace(/\s+/g, ' ')
    .trim()
  return `${exception}${what ? `: ${what}` : frame ? ` at ${frame}` : ''}`.slice(0, 200)
}

/**
 * Extract bounded identifiers from Java cause chains. `crash`, for an engine crash only, is the one
 * that keeps any exception message, normalized.
 */
export function browserFailureDetails(error: unknown): {
  exceptionClass: string
  failingFrame?: string
  crash?: string
  projection?: { grpId: number; field: string; value: number }
} {
  const seen = new Set<unknown>()
  let text = ''
  let name = 'unknown'
  let message = ''
  while (error instanceof Error && !seen.has(error) && seen.size < 8) {
    seen.add(error)
    const stack = error.stack ?? ''
    const detail = stack.includes(error.message) ? stack : `${error.message}\n${stack}`
    text += `\n${detail}`.slice(0, 16_384)
    // A worker failure arrives as text; its leading error name identifies the thrown class.
    // Chromium puts `Uncaught ` before an error that reaches the page through `worker.onerror`.
    const firstLine = (error.message.split('\n', 1)[0] ?? '').replace(/^Uncaught /, '')
    const relayed = /^((?:[A-Z][\w$]{0,110})?(?:Error|Exception))(?::|$)/.exec(firstLine)
    message = relayed ? firstLine.slice(relayed[0].length) : firstLine
    name = relayed?.[1] ?? (/^[\w.$]{1,120}$/.test(error.name) ? error.name : 'unknown')
    error = error.cause
  }
  const causes = [
    ...text.matchAll(
      /(?:^|\n)(?:[\w.$]+:[ \t]*)?(?:Caused by:[ \t]*)?((?:[\w$]+\.)+[\w$]*(?:Exception|Error))(?=:|\s|$)/g,
    ),
  ]
  const cause = causes.at(-1)
  const frame =
    cause &&
    text
      .slice(cause.index! + cause[0].length)
      .split('\n', 2)[1]
      ?.match(/^[ \t]*at[ \t]+(?:[\w.$@-]*\/){0,2}([\w$<>.-]+)\(/)
  const failingFrame = frame?.[1]?.slice(0, 200)
  const exceptionClass = cause?.[1]?.slice(0, 120) ?? name
  if (cause) {
    message = text
      .slice(cause.index! + cause[0].length)
      .split('\n', 1)[0]!
      .replace(/^:/, '')
  }
  const projection = text.match(
    /Card projection failed: grpId=(-?\d+) field=(types|subtypes|supertypes|colors) value=(-?\d+)/,
  )
  const numeric = projection && [Number(projection[1]), Number(projection[3])]
  return {
    exceptionClass,
    failingFrame,
    crash:
      cause || ENGINE_TRAPS.has(name)
        ? crashName(exceptionClass, message, failingFrame)
        : undefined,
    projection: numeric?.every(
      (n) => Number.isInteger(n) && n >= -2_147_483_648 && n <= 2_147_483_647,
    )
      ? { grpId: numeric[0]!, field: projection![2]!, value: numeric[1]! }
      : undefined,
  }
}
