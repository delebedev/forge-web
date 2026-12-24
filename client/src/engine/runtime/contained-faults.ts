import { ReportBudget, reportDiagnostic } from '@shared/observability/reporting'
import { isRecord } from '@engine/state/gre-records'

/** The diagnostic's message; its `card` tag names the card. */
export const CONTAINED_FAULT_MESSAGE = 'Contained card listing fault'

const SENTRY_TAG_LIMIT = 200

/**
 * Reports each card whose actions the engine could not list (`contained-fault`), once per card per
 * match: a card that faults on every priority pass reports once. The game goes on without that
 * card's actions, so nothing else would tell us the card is unplayable. A question from Forge that no
 * client can answer arrives the same way, with `UnansweredInputException` as its class. The faults
 * have their own budget, so they never crowd out other diagnostics.
 */
export class ContainedFaultReporter {
  private readonly reported = new Set<string>()
  private readonly report: typeof reportDiagnostic
  private readonly budget: ReportBudget

  constructor(report: typeof reportDiagnostic = reportDiagnostic, budget = new ReportBudget()) {
    this.report = report
    this.budget = budget
  }

  receive(data: unknown): void {
    if (!isRecord(data) || typeof data['card'] !== 'string') {
      return
    }
    const card = data['card']
    const matchId = typeof data['matchId'] === 'string' ? data['matchId'] : 'unknown'
    const key = `${matchId}\u0000${card}`
    if (this.reported.has(key)) {
      return
    }
    this.reported.add(key)
    const tag = (value: unknown) =>
      typeof value === 'string' ? value.slice(0, SENTRY_TAG_LIMIT) : 'unknown'
    this.report(
      undefined,
      CONTAINED_FAULT_MESSAGE,
      {
        failure_category: 'contained-fault',
        card: tag(card),
        listing: tag(data['listing']),
        exception_class: tag(data['exceptionClass']),
        match_id: matchId,
      },
      this.budget,
    )
  }
}
