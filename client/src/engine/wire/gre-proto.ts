import protobuf from 'protobufjs'
import {
  ClientToMatchServiceMessageType,
  type ClientToGREMessage,
  type GreMessageTypes,
} from '../generated/gre'
import messagesDescriptor from '../generated/messages.json' with { type: 'json' }

const PACKAGE = 'wotc.mtgo.gre.external.messaging'

let root: protobuf.Root | null = null

/** A decoded message of a type only known at runtime: replay, diagnostics and generic dumps. */
export type ProtoObject = Record<string, unknown>

export async function greRoot(): Promise<protobuf.Root> {
  root ??= protobuf.Root.fromJSON(messagesDescriptor as protobuf.INamespace)
  return root
}

export function enumName(enumName: string, value: number): string | null {
  root ??= protobuf.Root.fromJSON(messagesDescriptor as protobuf.INamespace)
  return root.lookupEnum(`${PACKAGE}.${enumName}`).valuesById[value] ?? null
}

export async function decodeMessage<K extends keyof GreMessageTypes>(
  typeName: K,
  bytes: Uint8Array,
): Promise<GreMessageTypes[K]>
export async function decodeMessage(typeName: string, bytes: Uint8Array): Promise<ProtoObject>
export async function decodeMessage(typeName: string, bytes: Uint8Array): Promise<ProtoObject> {
  const type = (await greRoot()).lookupType(`${PACKAGE}.${typeName}`)
  return type.toObject(type.decode(bytes), {
    defaults: false,
    enums: Number,
    longs: Number,
    bytes: Uint8Array,
  }) as ProtoObject
}

export async function encodeMessage<K extends keyof GreMessageTypes>(
  typeName: K,
  value: GreMessageTypes[K],
): Promise<Uint8Array>
export async function encodeMessage(typeName: string, value: ProtoObject): Promise<Uint8Array>
export async function encodeMessage(typeName: string, value: ProtoObject): Promise<Uint8Array> {
  const type = (await greRoot()).lookupType(`${PACKAGE}.${typeName}`)
  const err = type.verify(value)
  if (err) {
    throw new Error(`${typeName}: ${err}`)
  }
  return type.encode(type.create(value)).finish()
}

/** Name-to-number lookup for names only known at runtime; known names use the generated constants. */
export async function enumValue(enumName: string, valueName: string): Promise<number> {
  return enumValueSync(enumName, valueName)
}

/** Descriptor-backed lookup for pure response construction; encoding remains asynchronous. */
export function enumValueSync(enumName: string, valueName: string): number {
  root ??= protobuf.Root.fromJSON(messagesDescriptor as protobuf.INamespace)
  const en = root.lookupEnum(`${PACKAGE}.${enumName}`)
  const value = en.values[valueName]
  if (value == null) {
    throw new Error(`Missing enum ${enumName}.${valueName}`)
  }
  return value
}

export async function buildMatchWrapper(
  messageType: ClientToMatchServiceMessageType,
  payload: Uint8Array,
): Promise<Uint8Array> {
  return encodeMessage('ClientToMatchServiceMessage', {
    requestId: Date.now() % 1_000_000,
    timestamp: Date.now(),
    clientToMatchServiceMessageType: messageType,
    payload,
  })
}

/** `type` may come from a runtime wire-name lookup, so it is a plain number here. */
export type ClientToGREWire = Omit<ClientToGREMessage, 'type'> & { type?: number }

export async function buildGreWrapper(value: ClientToGREWire): Promise<Uint8Array> {
  const payload = await encodeMessage('ClientToGREMessage', value as ClientToGREMessage)
  return buildMatchWrapper(ClientToMatchServiceMessageType.ClientToGremessage, payload)
}
