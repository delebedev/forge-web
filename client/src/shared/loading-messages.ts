import {
  LoadingMessagesSchema,
  type LoadingMessage,
  type LoadingMessageWhen,
} from '@contract/wire-schemas'

const REFRESH_MS = 5 * 60_000
const RETRY_MS = 60_000
const TIMEOUT_MS = 5_000
const SILENCE_CHANCE = 0.2
const PRIORITIES = ['notice', 'featured', 'regular'] as const
const FILTERS = ['format', 'device', 'os', 'browser', 'mode'] as const

type LoadingContext = Partial<Record<(typeof FILTERS)[number], string>> & {
  when: LoadingMessageWhen
}

export function createLoadingMessages(
  request: (url: string, options: RequestInit) => Promise<Response> = (...args) => fetch(...args),
  now = Date.now,
  random = Math.random,
) {
  const shown = new Set<string>()
  let messages: LoadingMessage[] = []
  let nextLoad = 0
  let pending: Promise<void> | undefined

  async function fetchMessages(): Promise<void> {
    try {
      const response = await request('/api/loading-messages', {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        priority: 'low',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      messages = response.ok ? LoadingMessagesSchema.parse(await response.json()) : []
    } catch {
      messages = []
    }
  }

  return {
    load(): Promise<void> | undefined {
      if (pending) {
        return pending
      }
      if (now() < nextLoad) {
        return
      }
      nextLoad = now() + RETRY_MS
      pending = fetchMessages().finally(() => {
        pending = undefined
      })
      return pending
    },
    choose(context: LoadingContext) {
      if (random() < SILENCE_CHANCE) {
        return null
      }
      const time = now()
      const eligible = messages.filter(
        (message) =>
          !shown.has(message.id) &&
          (message.until === undefined || Date.parse(message.until) > time) &&
          (message.when === undefined || message.when.includes(context.when)) &&
          FILTERS.every((key) => message[key] === undefined || message[key] === context[key]),
      )
      for (const priority of PRIORITIES) {
        const choices = eligible.filter((message) => (message.priority ?? 'regular') === priority)
        if (choices.length === 0) {
          continue
        }
        const { id, text } = choices[Math.floor(random() * choices.length)]!
        shown.add(id)
        return { id, text, priority }
      }
      return null
    },
  }
}

export const loadingMessages = createLoadingMessages()

/** Keep the public feed warm on its own schedule, even at a table that stays on the same route. */
export function followLoadingMessages(): () => void {
  const refresh = () => {
    if (document.visibilityState === 'visible') {
      void loadingMessages.load()
    }
  }
  refresh()
  const timer = window.setInterval(refresh, REFRESH_MS)
  document.addEventListener('visibilitychange', refresh)
  return () => {
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', refresh)
  }
}
