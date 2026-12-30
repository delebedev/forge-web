import type { Printing } from '@contract/wire-schemas'

export function printedName({ name, printing }: { name: string; printing?: Printing }) {
  return printing ? `${name} (${printing.setCode}) ${printing.collectorNumber}` : name
}
