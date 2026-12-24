const MAX_REASONS = 3
const MAX_NAMES = 3

/** "Ox", "2 × Goblin and Ox", "Ox, Elk, Cat and 2 more". */
function creatureList(names: string[]): string {
  const counts = new Map<string, number>()
  for (const name of names) {
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  const all = [...counts].map(([name, count]) => ({
    text: count > 1 ? `${count} × ${name}` : name,
    count,
  }))
  const rest = all.slice(MAX_NAMES).reduce((sum, { count }) => sum + count, 0)
  const parts = [
    ...all.slice(0, MAX_NAMES).map(({ text }) => text),
    ...(rest ? [`${rest} more`] : []),
  ]
  const last = parts.pop()!
  return parts.length ? `${parts.join(', ')} and ${last}` : last
}

/** Each unmet requirement: "Ox must attack Krenko. 2 × Goblin must attack." `rest` words the ones left out. */
export function requirementReasons(
  requirements: { name: string; text: string }[],
  rest: string,
): string {
  // One sentence for everything with the same requirement.
  const reasons = new Map<string, string[]>()
  for (const { name, text } of requirements) {
    reasons.set(text, [...(reasons.get(text) ?? []), name])
  }
  const all = [...reasons]
  const more = all.slice(MAX_REASONS).reduce((sum, [, names]) => sum + names.length, 0)
  return [
    ...all.slice(0, MAX_REASONS).map(([text, names]) => `${creatureList(names)} ${text}.`),
    ...(more ? [`${more} more ${rest}.`] : []),
  ].join(' ')
}
