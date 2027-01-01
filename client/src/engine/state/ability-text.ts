const ABILITY_PLACEHOLDER = /\bABILITY\b/

/** The catalog may give only the effect. Match it to a single printed activation. */
export function printedActivationCost(effect: string | undefined, rulesText?: string | null) {
  if (!effect) {
    return undefined
  }
  const lines = rulesText?.split(/\\n|\r?\n/).filter((line) => line.endsWith(': ' + effect))
  return lines?.length === 1 ? lines[0]!.split(':')[0] : undefined
}

export function printedTapCost(effect: string | undefined, rulesText?: string | null): boolean {
  return printedActivationCost(effect, rulesText)?.includes('{T}') ?? false
}

/** A trigger's introductory clause also labels its modal choice group. */
export function abilityLead(text: string): string {
  const marker = text.search(ABILITY_PLACEHOLDER)
  return marker < 0
    ? text
    : text
        .slice(0, marker)
        .trimEnd()
        .replace(/[,;:]$/, '')
}

/** Use the printed introduction only when it heads these specific catalog modes. */
export function stackAbilityRules(
  text: string,
  modes: readonly { text: string }[] = [],
  printedRules?: string | null,
): string {
  const marker = text.search(ABILITY_PLACEHOLDER)
  if (marker < 0) {
    return text
  }
  if (modes.length === 0) {
    // Nonmodal triggers can carry the same template placeholder. Keep
    // their trigger clause, without choosing a different printed ability.
    return abilityLead(text)
  }
  const lines = modes.map((mode) => `• ${mode.text}`)
  const prefix = text.slice(0, marker)
  const printed = printedRules?.split('\n').map((line) => line.trim()) ?? []
  const introduction = printed.find(
    (line, index) =>
      prefix.trim() &&
      line.startsWith(prefix) &&
      lines.every((mode, n) => printed[index + 1 + n] === mode),
  )
  return [introduction ?? abilityLead(text), ...lines].filter(Boolean).join('\n')
}

const DISTRIBUTED_COUNTERS = /\bdistribute\b[^.]*?\s(\S+ counters?) among\b/i
const DIVIDED_DAMAGE = /\bdamage\b[^.]*?\bdivided as you choose\b/i

/** What an ability's own text divides among its targets: a kind of counters, or damage. */
export function distributedUnit(text: string): string | undefined {
  const counters = DISTRIBUTED_COUNTERS.exec(text)?.[1]
  if (counters) {
    return counters.endsWith('s') ? counters : counters + 's'
  }
  return DIVIDED_DAMAGE.test(text) ? 'damage' : undefined
}
