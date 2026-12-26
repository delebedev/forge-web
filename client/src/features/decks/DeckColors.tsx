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
