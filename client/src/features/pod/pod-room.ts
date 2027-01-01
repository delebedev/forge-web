import { assetWaitState, deviceClass } from '@engine/worker/browser-runtime'
import { BrowserEngine } from '@engine/worker/browser-engine'
import {
  POD_SOCKET,
  POD_VERSION,
  PodStateSchema,
  type PodCheckpoint,
  type PodCommand,
  type PodState,
} from '@contract/pod-wire'
import { TableCodeSchema, tableCloseReason, type TableCloseReason } from '@contract/table-wire'
import { readJson } from '@shared/api/decoding'
import { trackTableCreated } from '@shared/observability/invite-analytics'
import type { CreateTableResult } from '@features/table/session'
import { ReturnCheck, triesEvery } from '@features/table/relay-return'
import { newRelayPageId } from '@features/table/table-link'
import { DraftEngineChanged, PodHost } from './pod-host'

export async function createPod(name: string): Promise<CreateTableResult> {
  try {
    const response = await fetch('/api/friends/pods', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    })
    if (response.ok) {
      const result = await readJson(response, TableCodeSchema)
      trackTableCreated('pod')
      return result
    }
    if (response.status === 409) {
      return { problem: 'busy', ...(await readJson(response, TableCodeSchema)) }
    }
    if (response.status === 429) {
      return { problem: 'slow-down' }
    }
    if (response.status === 401) {
      return { problem: 'cookies' }
    }
    if (response.status === 503) {
      return { problem: 'capacity' }
    }
  } catch {
    // Show the same retry path as an unavailable relay.
  }
  return { problem: 'unavailable' }
}

type Snapshot = {
  state: PodState | null
  connected: boolean
  busy: boolean
  downloadWaiting?: boolean
  error: string | null
  end: TableCloseReason | 'lost' | null
}

const RETRY_MS = 1500
const MAX_RETRIES = triesEvery(RETRY_MS)
/** Names no game, so it changes nothing and the relay answers with the pod. */
const ASK: PodCommand = { type: 'return', code: '0'.repeat(32) }

function connectPod(code: string, page: string) {
  const url = new URL(POD_SOCKET + code, location.origin)
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
  url.search = new URLSearchParams({
    v: String(POD_VERSION),
    page,
    device: deviceClass(),
  }).toString()
  return new WebSocket(url)
}

/** One connection for the lifetime of the pod, including while its owner plays a duel. */
export class PodRoom {
  readonly page = newRelayPageId()
  private view: Snapshot = { state: null, connected: false, busy: false, error: null, end: null }
  private readonly listeners = new Set<() => void>()
  private socket?: WebSocket
  private timer?: ReturnType<typeof setTimeout>
  private retries = 0
  private readonly returned = new ReturnCheck(
    () => {
      this.send(ASK)
      return this.view.connected
    },
    () => {
      const socket = this.socket
      this.socket = undefined
      socket?.close(1000)
      this.dropped()
    },
  )

  private readonly code: string
  private readonly host: PodHost
  private readonly connect: typeof connectPod

  constructor(code: string, host: PodHost | undefined = undefined, connect = connectPod) {
    this.code = code
    this.host =
      host ??
      new PodHost(
        () =>
          new BrowserEngine(({ event, data }) => {
            if (event === 'asset-wait') {
              this.update({ downloadWaiting: assetWaitState(data) === 'waiting' })
            }
          }),
      )
    this.connect = connect
  }

  snapshot = () => this.view
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private update(change: Partial<Snapshot>) {
    this.view = { ...this.view, ...change }
    for (const notify of this.listeners) {
      notify()
    }
  }

  open = () => {
    this.returned.start()
    this.dial()
  }

  private readonly dial = () => {
    const socket = this.connect(this.code, this.page)
    this.socket = socket
    socket.onmessage = ({ data }: MessageEvent<string>) => {
      if (socket !== this.socket) {
        return
      }
      let state: PodState
      try {
        state = PodStateSchema.parse(JSON.parse(data))
      } catch {
        this.end('protocol')
        return
      }
      this.retries = 0
      this.returned.heard()
      const advanced = state.revision !== this.view.state?.revision
      this.update({ state, connected: true, ...(advanced && { busy: false, error: null }) })
      if (state.view?.complete) {
        this.host.dispose()
      }
      if (state.recovery?.pending.length && !this.view.busy && !this.view.error) {
        this.retry()
      }
    }
    socket.onclose = ({ code }) => {
      if (socket !== this.socket) {
        return
      }
      const reason = tableCloseReason(code)
      if (reason && !(reason === 'hosting' && this.retries < 3)) {
        return this.end(reason)
      }
      this.dropped()
    }
  }

  private dropped() {
    this.returned.heard()
    if (++this.retries > MAX_RETRIES) {
      return this.end('lost')
    }
    this.socket = undefined
    this.update({ connected: false, busy: false, error: null })
    this.timer = setTimeout(this.dial, RETRY_MS)
  }

  send = (command: PodCommand) => {
    if (this.view.connected && this.socket?.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(command))
    }
  }

  start = (sets: PodCheckpoint['packSets']) => this.resolve(sets)
  retry = () => this.resolve()

  private resolve(sets?: PodCheckpoint['packSets']) {
    const { state, connected, busy } = this.view
    const socket = this.socket
    if (!connected || busy || !state || state.host !== state.you) {
      return
    }
    this.update({ busy: true, downloadWaiting: false, error: null })
    const current = () => this.socket === socket && this.view.state?.revision === state.revision
    const proposal = sets ? this.host.open(state, sets) : this.host.advance(state)
    void proposal.then(
      (commit) => {
        if (current()) {
          this.send(commit)
        }
      },
      (error: unknown) => {
        if (!current()) {
          return
        }
        this.host.dispose()
        if (error instanceof DraftEngineChanged) {
          this.send({ type: 'close', incompatible: true })
          return
        }
        this.update({ busy: false, error: 'Could not prepare the packs. Try again.' })
      },
    )
  }

  private end(end: Snapshot['end']) {
    this.dispose()
    this.update({ end, connected: false, busy: false })
  }

  dispose = () => {
    clearTimeout(this.timer)
    this.returned.stop()
    const socket = this.socket
    this.socket = undefined
    socket?.close(1000)
    this.host.dispose()
  }
}
