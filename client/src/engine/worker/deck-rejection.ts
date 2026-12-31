import { isRecord } from '@engine/state/gre-records'

/** The engine refused a launch deck. The engine stays healthy and no match exists. */
export class BrowserDeckRejected extends Error {
  readonly seat: number
  readonly problem: 'no-commander' | 'invalid'

  constructor(seat: number, problem: 'no-commander' | 'invalid', detail: string) {
    super(deckRejectionMessage(seat, problem, detail))
    this.name = 'BrowserDeckRejected'
    this.seat = seat
    this.problem = problem
  }
}

function deckRejectionMessage(seat: number, problem: string, detail: string): string {
  if (problem === 'no-commander') {
    return seat === 1
      ? 'Your deck has no commander. Open it in Decks and choose a commander, or pick another deck.'
      : 'The opponent deck has no commander. Choose a Commander deck for your opponent.'
  }
  const reason = detail.replace(/\.$/, '')
  return seat === 1
    ? `Your deck can't be played in this game: ${reason}. Open it in Decks to fix it, or pick another deck.`
    : `The opponent deck can't be played in this game: ${reason}. Choose another opponent deck.`
}

export function deckRejectionOf(launch: Record<string, unknown>): BrowserDeckRejected | null {
  const rejected = launch['deckRejected']
  if (!isRecord(rejected)) {
    return null
  }
  const seat = Number(rejected['seat'])
  const problem = rejected['problem'] === 'no-commander' ? 'no-commander' : 'invalid'
  return new BrowserDeckRejected(seat, problem, String(rejected['detail'] ?? ''))
}
