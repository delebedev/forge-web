import {
  ClientMessageType,
  ClientToMatchServiceMessageType,
  type ClientToGREMessage,
  type GREToClientMessage,
} from '@engine/generated/gre'
import { parseGreCardMeta } from '@engine/runtime/gre-card-meta'
import type { GreFrameSink, GreFrameSource } from '@engine/runtime/gre-frame-source'
import type { GreStore } from '@engine/runtime/gre-store'
import type { PromptView } from '@engine/state/gre-prompt-types'
import { decodeMessage } from '@engine/wire/gre-proto'

/**
 * What the engine sent the page up to one prompt, as `bun run engine:messages` saves it in
 * `saved-messages/`. Never edit a file by hand: change its scenario and record it again.
 */
export type SavedMessages = {
  prompt: PromptView['kind'] | 'priority'
  /** The engine's answer about each card the page asked for, by grpId. */
  cards: Record<string, unknown>
  /** Every message from the first to the prompt, which is the last. */
  messages: GREToClientMessage[]
}

/** The game message in `bytes` the page sent; null for its connection handshake. */
async function gameMessage(bytes: Uint8Array): Promise<ClientToGREMessage | null> {
  const { clientToMatchServiceMessageType: type, payload } = await decodeMessage(
    'ClientToMatchServiceMessage',
    bytes,
  )
  if (type !== ClientToMatchServiceMessageType.ClientToGremessage || !payload) {
    return null
  }
  const message = await decodeMessage('ClientToGREMessage', payload)
  return message.type === ClientMessageType.ConnectReq ? null : message
}

/**
 * Plays saved messages into `store` as a live match, so that it shows the prompt and can answer it.
 * `answers()` resolves to what the page has sent since. Nothing replies on its own.
 *
 * With `beforeReply`, the match opens at the player's last priority that the engine replied to, and
 * `reply()` plays that reply: for a page that must see the board change, or that remembers the card
 * pressed before a prompt.
 */
export function openSavedMessages(
  store: GreStore,
  saved: SavedMessages,
  { beforeReply = false } = {},
) {
  let sink: GreFrameSink | undefined
  const sent: Uint8Array[] = []
  const source: GreFrameSource = {
    canSend: true,
    get isOpen() {
      return sink !== undefined
    },
    start(next) {
      sink = next
      next.onOpen()
    },
    stop() {
      sink = undefined
    },
    send: (bytes) => void sent.push(bytes),
  }
  // A private match uploads and saves nothing.
  store.connectSource(source, {
    matchId: 'saved-messages',
    gameType: 'puzzle',
    privateMatch: true,
    fetchCardMeta: async () => new Map(),
  })
  store.seedCardMeta(parseGreCardMeta(saved.cards))
  // The store takes ownership of what it folds, and a file may be opened more than once.
  const messages = structuredClone(saved.messages)
  const priority = messages.map(
    (message, at) => !!message.actionsAvailableReq && at < messages.length - 1,
  )
  const held = beforeReply ? messages.splice(priority.lastIndexOf(true) + 1) : []
  sink?.onBatch({ byteLength: 0, messages })
  return {
    reply: () => sink?.onBatch({ byteLength: 0, messages: held }),
    answers: async () =>
      (await Promise.all(sent.map(gameMessage))).filter((message) => message !== null),
  }
}
