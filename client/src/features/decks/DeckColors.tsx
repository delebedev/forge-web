import styles from './DeckColors.module.css'

export const COLOR_NAMES: Record<string, string> = {
  W: 'White',
  U: 'Blue',
  B: 'Black',
  R: 'Red',
  G: 'Green',
}

export function DeckColors({ id, colors }: { id?: string; colors: string[] }) {
  return (
    <span
      className={styles.colors}
      id={id}
      role="img"
      aria-label={`Colors: ${colors.map((color) => COLOR_NAMES[color] ?? color).join(', ')}`}
    >
      {colors.map((color) => (
        <i
          aria-hidden="true"
          key={color}
          className={`ms ms-cost ms-${color.toLowerCase()}`}
          title={COLOR_NAMES[color]}
        />
      ))}
    </span>
  )
}

export function ColorFilter({
  choices,
  selected,
  onToggle,
}: {
  choices: readonly string[]
  selected: ReadonlySet<string>
  onToggle: (color: string) => void
}) {
  return (
    <div className={styles.filter} role="group" aria-label="Colors">
      {choices.map((color) => (
        <button
          key={color}
          type="button"
          aria-label={COLOR_NAMES[color] ?? 'Colorless'}
          aria-pressed={selected.has(color)}
          onClick={() => onToggle(color)}
        >
          <i className={`ms ms-cost ms-${color.toLowerCase()}`} aria-hidden="true" />
        </button>
      ))}
    </div>
  )
}
