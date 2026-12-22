/**
 * Compares two recordings of one prompt by what a page test relies on. The prompt, its message and what
 * the page makes of it, must match field by field. The messages before it must carry the same kinds
 * of message with the same fields; how many there are, and their values, may differ. Ids never count.
 */
import type protobuf from 'protobufjs'
import { greRoot } from '@engine/wire/gre-proto'
import { offlineGreStore } from './offline-match'
import { openSavedMessages, type SavedMessages } from './saved-messages'

type Json = null | boolean | number | string | Json[] | { [key: string]: Json }

const ID = '(an id)'
/** A prompt id names the prompt's text, so it is not an id that varies. `numberValue` often holds an id. */
const isId = (key: string) =>
  !/promptId$/i.test(key) && /(^id|Ids?|Zcid|Key|^numberValue)$/.test(key)

/** `value` with ids masked and, for a wire message, enum numbers as their names. */
function plain(value: unknown, key: string, type?: protobuf.ReflectionObject | null): Json {
  if (Array.isArray(value)) {
    return value.map((entry) => plain(entry, key, type))
  }
  if (typeof value === 'object' && value !== null) {
    const fields = (type as protobuf.Type | undefined)?.fields
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .map(([name, entry]) => [name, plain(entry, name, fields?.[name]?.resolvedType)]),
    )
  }
  if (typeof value === 'number') {
    const enumName = (type as protobuf.Enum | undefined)?.valuesById?.[value]
    return enumName ?? (isId(key) ? ID : value)
  }
  return value as Json
}

const isObject = (value: Json | undefined): value is { [key: string]: Json } =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const shown = (value: Json) => {
  const text = JSON.stringify(value)
  return text.length > 80 ? `${text.slice(0, 77)}...` : text
}

function differences(path: string, saved: Json | undefined, now: Json | undefined): string[] {
  if (saved === undefined || now === undefined) {
    return now === undefined
      ? [`${path}: saved, but the engine no longer sends it`]
      : [`${path}: not saved, but the engine now sends ${shown(now)}`]
  }
  if (Array.isArray(saved) && Array.isArray(now)) {
    if (saved.length !== now.length) {
      return [`${path}: saved with ${saved.length} entries, the engine now sends ${now.length}`]
    }
    return saved.flatMap((entry, index) => differences(`${path}[${index}]`, entry, now[index]))
  }
  if (isObject(saved) && isObject(now)) {
    return [...new Set([...Object.keys(saved), ...Object.keys(now)])].flatMap((key) =>
      differences(`${path}.${key}`, saved[key], now[key]),
    )
  }
  return saved === now
    ? []
    : [`${path}: saved as ${shown(saved)}, the engine now sends ${shown(now)}`]
}

/** Every field path `value` carries, list positions left out. */
function fieldPaths(value: Json, path: string, paths: Set<string>): Set<string> {
  if (Array.isArray(value)) {
    value.forEach((entry) => fieldPaths(entry, `${path}[]`, paths))
  } else if (isObject(value)) {
    Object.entries(value).forEach(([key, entry]) => fieldPaths(entry, `${path}.${key}`, paths))
  } else {
    paths.add(path)
  }
  return paths
}

/** What the store makes of the prompt: its kind, options, labels and limits. */
function promptView(saved: SavedMessages): Json {
  const store = offlineGreStore()
  openSavedMessages(store, saved)
  const view = plain(store.prompt, '')
  store.clearSession()
  return view
}

/** One line for each difference, naming the field; empty when the shape is unchanged. */
export async function shapeDifferences(saved: SavedMessages, now: SavedMessages) {
  const type = (await greRoot())
    .resolveAll()
    .lookupType('wotc.mtgo.gre.external.messaging.GREToClientMessage')
  const wire = (messages: SavedMessages['messages']) =>
    messages.map((message) => plain(message, '', type))
  const history = (messages: Json[]) =>
    messages
      .slice(0, -1)
      .reduce<Set<string>>(
        (paths, message) => fieldPaths(message, String((message as { type?: Json }).type), paths),
        new Set(),
      )
  const [before, after] = [wire(saved.messages), wire(now.messages)]
  const [had, has] = [history(before), history(after)]
  return [
    ...differences('prompt', saved.prompt, now.prompt),
    ...differences(`messages[${before.length - 1}]`, before.at(-1), after.at(-1)),
    ...differences('prompt as shown', promptView(saved), promptView(now)),
    ...[...had]
      .filter((path) => !has.has(path))
      .map(
        (path) => `messages before the prompt: ${path}: saved, but the engine no longer sends it`,
      ),
    ...[...has]
      .filter((path) => !had.has(path))
      .map((path) => `messages before the prompt: ${path}: not saved, but the engine now sends it`),
  ]
}
