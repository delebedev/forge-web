import { buildMatchWrapper, encodeMessage, greRoot } from './gre-proto'
import { ClientMessageType, ClientToMatchServiceMessageType } from '../generated/gre'

export async function loadGreProto(): Promise<void> {
  await greRoot()
}

export async function buildBootstrapMessages(
  matchId: string,
  viewerSeatId: number,
): Promise<Uint8Array[]> {
  const authPayload = await encodeMessage('AuthenticateRequest', {
    clientId: 'forge-web-gre-1',
    playerName: 'Web Player',
    inactivityTimeoutMs: 0,
  })

  const connectGre = await encodeMessage('ClientToGREMessage', {
    type: ClientMessageType.ConnectReq,
    systemSeatId: viewerSeatId,
    connectReq: {},
  })
  const connectPayload = await encodeMessage('ClientToMatchDoorConnectRequest', {
    matchId,
    clientToGreMessageBytes: connectGre,
  })

  return [
    await buildMatchWrapper(ClientToMatchServiceMessageType.AuthenticateRequest, authPayload),
    await buildMatchWrapper(
      ClientToMatchServiceMessageType.ClientToMatchDoorConnectRequest,
      connectPayload,
    ),
  ]
}
