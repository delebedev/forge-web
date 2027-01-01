import { ENGINE_COMMANDS } from '@engine/worker/engine-commands'

/** Payload-free context retained locally and exported only after an engine failure. */
export type BrowserFailureSnapshot = {
  commandId?: number
  commandPhase?: 'dispatch' | 'execution'
  failureOperation?: string
  failureKind?: string
  atMs?: number
  commands: {
    id: number
    operation: string
    event: string
    atMs: number
    type?: number
    gameStateId?: number
    respId?: number
  }[]
  lastOutput?: { type?: number; gameStateId?: number; msgId?: number; atMs: number }
  runtimeVersion?: string
  runtime: 'available' | 'unavailable' | 'timed-out'
  receivePhase?: string
  phaseElapsedMs?: number
  receiveElapsedMs?: number
  heapUsed?: number
  heapTotal?: number
  heapMax?: number
  /** Stack frames of the uncaught error that stopped the worker: its first and last ones. */
  crashStack?: string
  initialization?: InitializationObservation
}

export type InitializationObservation = {
  commandId: number
  generation: number
  releaseId: string
  budgetMs: number
  hostElapsedMs?: number
  nominalBudgetRemainingMs?: number
  marks: {
    stage: string
    workerElapsedMs: number
    hostElapsedMs: number
    nominalBudgetRemainingMs: number
  }[]
  resources?: {
    started: number
    completed: number
    /** Downloads that failed transiently and were fetched again. */
    retried?: number
    firstFailure?: {
      path: string
      kind: string
      status?: number
      received?: number
      workerElapsedMs: number
    }
  }
}

/** Initialization marks in order. */
export const INITIALIZATION_STAGES = ['initializing', 'facade-ready']

/** Only release asset paths, never arbitrary URLs. */
function resourcePath(value: unknown): string | undefined {
  return typeof value === 'string' &&
    value.length <= 240 &&
    /^\/(web|catalog|wasm)\/[a-zA-Z0-9_./-]+$/.test(value) &&
    !value.split('/').includes('..')
    ? value
    : undefined
}

function initializationObservation(value: unknown): InitializationObservation | undefined {
  if (!record(value)) {
    return
  }
  const { commandId, generation, budgetMs, releaseId } = value
  if (
    integer(commandId) === undefined ||
    integer(generation) === undefined ||
    integer(budgetMs) === undefined ||
    typeof releaseId !== 'string' ||
    !/^[a-zA-Z0-9_-]{1,80}$/.test(releaseId)
  ) {
    return
  }
  const result: InitializationObservation = {
    commandId: commandId as number,
    generation: generation as number,
    budgetMs: budgetMs as number,
    releaseId,
    hostElapsedMs: integer(value['hostElapsedMs']),
    nominalBudgetRemainingMs: integer(value['nominalBudgetRemainingMs']),
    marks: Array.isArray(value['marks'])
      ? value['marks']
          .filter(record)
          .slice(0, 4)
          .filter(
            (m) =>
              typeof m['stage'] === 'string' &&
              INITIALIZATION_STAGES.includes(m['stage']) &&
              integer(m['workerElapsedMs']) !== undefined &&
              integer(m['hostElapsedMs']) !== undefined &&
              integer(m['nominalBudgetRemainingMs']) !== undefined,
          )
          .map((m) => ({
            stage: String(m['stage']),
            workerElapsedMs: m['workerElapsedMs'] as number,
            hostElapsedMs: m['hostElapsedMs'] as number,
            nominalBudgetRemainingMs: m['nominalBudgetRemainingMs'] as number,
          }))
      : [],
  }
  const resources = value['resources']
  if (record(resources)) {
    result.resources = {
      started: integer(resources['started']) ?? 0,
      completed: integer(resources['completed']) ?? 0,
      retried: integer(resources['retried']),
    }
    const failure = resources['firstFailure']
    if (record(failure)) {
      const path = resourcePath(failure['path'])
      if (path && integer(failure['workerElapsedMs']) !== undefined) {
        const status = integer(failure['status'])
        result.resources.firstFailure = {
          path,
          kind: allowed(failure['kind'], [
            'manifest',
            'fetch',
            'stall',
            'http',
            'integrity',
            'decode',
          ]),
          status: status && status >= 100 && status <= 599 ? status : undefined,
          received: integer(failure['received']),
          workerElapsedMs: failure['workerElapsedMs'] as number,
        }
      }
    }
  }
  return result
}

const MAX_COMMANDS = 32
const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null
const integer = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
// The engine's commands, and the host's own steps around them.
const OPERATIONS = [
  'worker-load',
  'initialize',
  ...Object.keys(ENGINE_COMMANDS),
  'heartbeat',
  'match',
]
const allowed = (value: unknown, choices: string[]): string =>
  typeof value === 'string' && choices.includes(value) ? value : 'unknown'

/** Allowlist at the worker and reporting boundaries; never pass through arbitrary fields. */
export function sanitizeBrowserFailureSnapshot(value: unknown): BrowserFailureSnapshot | undefined {
  if (!record(value)) {
    return undefined
  }
  const result: BrowserFailureSnapshot = {
    initialization: initializationObservation(value['initialization']),
    runtime:
      value['runtime'] === 'available'
        ? 'available'
        : value['runtime'] === 'timed-out'
          ? 'timed-out'
          : 'unavailable',
    commands: Array.isArray(value['commands'])
      ? value['commands']
          .filter(record)
          .slice(-MAX_COMMANDS)
          .map((c) => ({
            id: integer(c['id']) ?? 0,
            operation: allowed(c['operation'], OPERATIONS),
            event: allowed(c['event'], ['enqueue', 'start', 'lookup-start', 'reply', 'error']),
            atMs: integer(c['atMs']) ?? 0,
            type: integer(c['type']),
            gameStateId: integer(c['gameStateId']),
            respId: integer(c['respId']),
          }))
      : [],
  }
  if (
    typeof value['runtimeVersion'] === 'string' &&
    /^\d+(?:\.\d+){1,3}$/.test(value['runtimeVersion']) &&
    value['runtimeVersion'].length <= 32
  ) {
    result.runtimeVersion = value['runtimeVersion']
  }
  if (
    typeof value['receivePhase'] === 'string' &&
    [
      'Idle',
      'Decoding',
      'LockWait',
      'ActionProcessing',
      'HorizonWait',
      'CoordinatorWait',
      'OutputDelivery',
      'Companion',
    ].includes(value['receivePhase'])
  ) {
    result.receivePhase = value['receivePhase']
  }
  for (const key of [
    'commandId',
    'atMs',
    'phaseElapsedMs',
    'receiveElapsedMs',
    'heapUsed',
    'heapTotal',
    'heapMax',
  ] as const) {
    result[key] = integer(value[key])
  }
  if (value['commandPhase'] === 'dispatch' || value['commandPhase'] === 'execution') {
    result.commandPhase = value['commandPhase']
  }
  if (typeof value['failureOperation'] === 'string') {
    result.failureOperation = allowed(value['failureOperation'], [...OPERATIONS, 'recovery'])
  }
  if (typeof value['failureKind'] === 'string') {
    result.failureKind = allowed(value['failureKind'], [
      'timeout',
      'command-error',
      'worker-error',
      'message-error',
      'post-message',
      'engine-error',
      'unexpected',
      'replay-error',
      'compile-timeout',
      'stale-page',
    ])
  }
  if (typeof value['crashStack'] === 'string') {
    result.crashStack = value['crashStack'].slice(0, 6_000)
  }
  const output = value['lastOutput']
  if (record(output)) {
    result.lastOutput = {
      type: integer(output['type']),
      gameStateId: integer(output['gameStateId']),
      msgId: integer(output['msgId']),
      atMs: integer(output['atMs']) ?? 0,
    }
  }
  return result
}
