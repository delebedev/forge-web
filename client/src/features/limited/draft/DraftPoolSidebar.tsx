/**
 * Picked cards grouped by color with hover inspection callbacks.
 */

import type { DraftCard, SealedSet } from '@shared/api/contracts'
import { parseManaSymbols } from '@shared/cards/mana'
import { ColorPips, leaningTheme, poolColors } from '../SetGuide'
import { MANA_VALUES, manaValueKey } from '@shared/cards/deck-builder'
import { mainPickIndices } from '../draft-deck'
import styles from './DraftPoolSidebar.module.css'

const COLOR_LABELS: Record<string, string> = {
  W: 'White',
  U: 'Blue',
  B: 'Black',
  R: 'Red',
  G: 'Green',
  M: 'Multi',
  C: 'Colorless',
  L: 'Land',
}

function groupByColor(pool: DraftCard[]): Record<string, DraftCard[]> {
  const groups: Record<string, DraftCard[]> = {
    W: [],
    U: [],
    B: [],
    R: [],
    G: [],
    M: [],
    C: [],
    L: [],
  }
  for (const card of pool) {
    if (card.typeLine?.toLowerCase().includes('land')) {
      groups['L']!.push(card)
    } else if ((card.colors?.length ?? 0) > 1) {
      groups['M']!.push(card)
    } else if (card.colors?.length === 1) {
      const c = card.colors[0]!
      if (groups[c]) {
        groups[c]!.push(card)
      } else {
        groups['C']!.push(card)
      }
    } else {
      groups['C']!.push(card)
    }
  }
  return groups
}

export function DraftPoolSidebar({
  set,
  sidePicks = [],
  sideboard,
  onToggleSideboard,
  autoPicking,
  pool,
  onCardHover,
  onCardLeave,
}: {
  set?: SealedSet
  sidePicks?: string[]
  sideboard?: boolean
  onToggleSideboard?: () => void
  autoPicking: boolean
  pool: DraftCard[]
  onCardHover: (card: DraftCard, y: number) => void
  onCardLeave: () => void
}) {
  const mainIndices = mainPickIndices(pool, sidePicks)
  const main = pool.filter((_, index) => mainIndices.has(index))
  const side = pool.filter((_, index) => !mainIndices.has(index))
  const poolByColor = { ...groupByColor(main), Sideboard: side }
  const lean = set && leaningTheme(set, main)
  const buckets = main.map(manaValueKey)
  const curve = MANA_VALUES.map((cost) => buckets.filter((bucket) => bucket === cost).length)
  const curveMax = Math.max(...curve, 1)

  return (
    <aside className={styles.poolSidebar} aria-label="Draft pool">
      <div className={styles.poolHeader}>
        <span className={styles.poolTitle}>Pool</span>
        <span className={styles.poolCount}>
          {pool.length} {pool.length === 1 ? 'card' : 'cards'}
        </span>
      </div>
      <div className={styles.colors}>
        {poolColors(main).map(({ color, count }) => (
          <span key={color}>
            <ColorPips colors={color} /> {count}
          </span>
        ))}
      </div>
      <div className={styles.curve} aria-label="Mana curve">
        {MANA_VALUES.map((cost, index) => (
          <div key={cost}>
            <span>{curve[index] || ''}</span>
            <div style={{ height: (curve[index]! * 36) / curveMax }} />
            {cost}
          </div>
        ))}
      </div>
      {lean && (
        <div className={styles.lean}>
          <ColorPips colors={lean.pair} />
          {lean.name}
        </div>
      )}
      {onToggleSideboard && (
        <button
          className={styles.destination}
          type="button"
          disabled={autoPicking}
          aria-label="Pick to sideboard"
          aria-pressed={!!sideboard && !autoPicking}
          onClick={onToggleSideboard}
        >
          {sideboard && !autoPicking ? '✓ ' : ''}Pick to sideboard
        </button>
      )}
      <div className={styles.poolGroups} role="list">
        {Object.entries(poolByColor).map(
          ([color, cards]) =>
            cards.length > 0 && (
              <div key={color} className={styles.poolGroup}>
                <div className={styles.poolGroupHeader}>
                  <span className={styles.poolColorLabel}>{COLOR_LABELS[color] ?? color}</span>
                  <span className={styles.poolGroupCount}>{cards.length}</span>
                </div>
                {cards.map((card, i) => (
                  <div
                    key={card.name + i}
                    className={styles.poolCard}
                    role="listitem"
                    onMouseEnter={(e) =>
                      onCardHover(card, e.currentTarget.getBoundingClientRect().top)
                    }
                    onMouseLeave={onCardLeave}
                  >
                    <span className={styles.poolCardMana}>
                      {parseManaSymbols(card.manaCost ?? '').map((sym, j) => (
                        <i key={j} className={sym.classes} title={sym.label} />
                      ))}
                    </span>
                    <span className={styles.poolCardName}>{card.name}</span>
                  </div>
                ))}
              </div>
            ),
        )}
      </div>
    </aside>
  )
}
