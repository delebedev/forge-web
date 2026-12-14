import { Tooltip } from '@base-ui/react/tooltip'
import { ManaColor } from '@engine/generated/gre'
import { manaColorLabel } from '@engine/state/gre-labels'
import type { FloatingMana } from '@engine/state/gre-view-types'
import styles from './ManaPool.module.css'

const MANA_GLYPHS: Partial<Record<ManaColor, string>> = {
  [ManaColor.White]: 'ms-w',
  [ManaColor.Blue]: 'ms-u',
  [ManaColor.Black]: 'ms-b',
  [ManaColor.Red]: 'ms-r',
  [ManaColor.Green]: 'ms-g',
  [ManaColor.Colorless]: 'ms-c',
}

const MAX_INDIVIDUAL_PIPS = 3
const PERSISTENT = 'Stays as steps and phases end'
const RESTRICTED = 'Spending restrictions apply'

export function ManaPool({ owner, pool }: { owner: string; pool?: FloatingMana[] }) {
  if (!pool?.length) {
    return null
  }

  return (
    <div
      data-mana-pool
      className={styles.manaPool}
      role="group"
      aria-label={`${owner} floating mana`}
    >
      <span className={styles.label} aria-hidden="true">
        Mana
      </span>
      <div className={styles.entries}>
        {pool.map((mana, index) => (
          <ManaEntry
            key={`${mana.manaId ?? `entry-${index}`}:${mana.color}:${mana.sourceName ?? ''}`}
            mana={mana}
          />
        ))}
      </div>
    </div>
  )
}

function ManaEntry({ mana }: { mana: FloatingMana }) {
  const color = manaColorLabel(mana.color)
  const glyph = MANA_GLYPHS[mana.color]
  const amount = `${mana.count} ${color === 'Mana' ? 'mana' : `${color.toLowerCase()} mana`}`
  const compact = mana.count > MAX_INDIVIDUAL_PIPS
  const description = [
    mana.sourceName && `From ${mana.sourceName}`,
    mana.persistent && PERSISTENT,
    mana.restricted && RESTRICTED,
  ]
    .filter(Boolean)
    .join('. ')
  return (
    <Tooltip.Root>
      <Tooltip.Trigger
        className={styles.entry}
        aria-label={amount}
        aria-description={description || undefined}
        data-mana-color={color}
        data-mana-count={mana.count}
        data-mana-persistent={mana.persistent || undefined}
        data-mana-restricted={mana.restricted || undefined}
      >
        {Array.from({ length: compact ? 1 : mana.count }, (_, index) =>
          glyph ? (
            <i key={index} className={`ms ms-cost ${glyph}`} aria-hidden="true" />
          ) : (
            <span key={index} className={styles.unknown} aria-hidden="true">
              ?
            </span>
          ),
        )}
        {compact && <span aria-hidden="true">×{mana.count}</span>}
        {mana.persistent && (
          <span className={styles.qualifier} aria-hidden="true">
            Kept
          </span>
        )}
        {mana.restricted && (
          <span className={styles.qualifier} aria-hidden="true">
            Restricted
          </span>
        )}
      </Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Positioner className={styles.positioner} side="right" sideOffset={8}>
          <Tooltip.Popup className={styles.tooltip}>
            {mana.sourceName ? `${amount} from ${mana.sourceName}` : amount}
            {mana.persistent && <span>{PERSISTENT}</span>}
            {mana.restricted && <span>{RESTRICTED}</span>}
          </Tooltip.Popup>
        </Tooltip.Positioner>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}
