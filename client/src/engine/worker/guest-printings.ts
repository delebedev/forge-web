import { decodeMessage } from '../wire/gre-proto'

// Leyline ForgePrintings reserves 16 consecutive IDs for one catalog slot and its faces.
const slot = (id: number) => (id >= 250_000_000 && id < 300_000_000 ? Math.floor(id / 16) : null)

/**
 * An ordinary definition is public. A registered printing also says that someone
 * brought it. A guest can ask the host for that row only after seeing it in GRE.
 * Keep the history for reconnects, scoped to one seat in one match.
 */
export class GuestPrintings {
  private readonly shown = new Set<number>()
  private pending = Promise.resolve()

  observe(frame: Uint8Array) {
    const add = (id?: number) => {
      const printing = slot(id ?? 0)
      if (printing !== null) {
        this.shown.add(printing)
      }
    }
    this.pending = this.pending
      .then(async () => {
        const wrapper = await decodeMessage('MatchServiceToClientMessage', frame)
        for (const msg of wrapper.greToClientEvent?.greToClientMessages ?? []) {
          for (const obj of msg.gameStateMessage?.gameObjects ?? []) {
            add(obj.grpId)
            add(obj.overlayGrpId)
            add(obj.objectSourceGrpId)
          }
          for (const row of msg.gameStateMessage?.actions ?? []) {
            add(row.action?.grpId)
          }
          for (const action of msg.actionsAvailableReq?.actions ?? []) {
            add(action.grpId)
          }
        }
      })
      .catch(() => {
        /* An unreadable frame authorizes no additional lookups. */
      })
  }

  async visible(ids: number[]) {
    await this.pending
    return ids.filter((id) => {
      const printing = slot(id)
      return printing === null || this.shown.has(printing)
    })
  }
}
