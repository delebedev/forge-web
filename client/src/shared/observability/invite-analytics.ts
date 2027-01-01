import { sendAnalyticsEvent } from './analytics-send'

export type InviteKind = 'table' | 'pod'

export function trackTableCreated(kind: InviteKind): void {
  sendAnalyticsEvent('table-created', { kind })
}

export function trackInviteAction(kind: InviteKind, method: 'copy' | 'share' | 'qr'): void {
  sendAnalyticsEvent('invite-action', { kind, method })
}

/** Only browser-owned tables tell the guest that this is a new seat. */
export function trackGuestJoined(): void {
  sendAnalyticsEvent('guest-joined', { kind: 'table' })
}
