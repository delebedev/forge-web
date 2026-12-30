import {
  getBrowserRelease,
  getEarlierRelease,
  type BrowserRelease,
} from '@engine/worker/browser-release'
import type { OwnEngineLoss } from '@shared/observability/analytics'

/** Which engine files a rebuilt game runs on: those it began on while they still work, else today's. */
export class GameReleases {
  private readonly earlier = new Map<string, Promise<BrowserRelease | null>>()
  private readonly lost = new Map<string, OwnEngineLoss>()
  private readonly live: () => Promise<Pick<BrowserRelease, 'releaseId'>>
  private readonly find: (releaseId: string) => Promise<BrowserRelease | null>

  constructor(
    live: () => Promise<Pick<BrowserRelease, 'releaseId'>> = getBrowserRelease,
    find: (releaseId: string) => Promise<BrowserRelease | null> = getEarlierRelease,
  ) {
    this.live = live
    this.find = find
  }

  /** Throws when it cannot find out, so a lost connection never moves a game to another engine. */
  async releaseFor(engineBuild: string | undefined): Promise<BrowserRelease> {
    const live = (await this.live()) as BrowserRelease
    if (
      !engineBuild ||
      engineBuild === live.releaseId ||
      this.lost.get(engineBuild) === 'protocol-differs'
    ) {
      return live
    }
    let own = this.earlier.get(engineBuild)
    if (!own) {
      own = this.find(engineBuild)
      this.earlier.set(engineBuild, own)
      own.catch(() => this.earlier.delete(engineBuild))
    }
    const release = await own
    if (!release) {
      this.lost.set(engineBuild, 'files-gone')
    }
    return release ?? live
  }

  /** That engine speaks another protocol than this page: its games go to today's. */
  refuse(engineBuild: string): void {
    this.lost.set(engineBuild, 'protocol-differs')
  }

  /** Why a game does not run on its own engine. */
  lossOf(engineBuild: string | undefined): OwnEngineLoss | undefined {
    return engineBuild ? this.lost.get(engineBuild) : undefined
  }
}
